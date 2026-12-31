import { GoogleGenAI } from '@google/genai';
import type { Request, Response } from 'express';

const PRIMARY_OCR_MODEL = 'gemini-helium';
const FALLBACK_OCR_MODEL = 'gemini-3.5-flash-lite';

const ALLOWED_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);

function createGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY is missing on the server. Add your free GEMINI_API_KEY in Settings > Secrets to read text from images.',
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function isTransientError(err: unknown): boolean {
  const raw = err instanceof Error ? err.message : String(err || '');
  return /\b(503|502|504|429)\b|UNAVAILABLE|RESOURCE_EXHAUSTED|high demand|overloaded|try again later|ECONNRESET|ETIMEDOUT/i.test(
    raw,
  );
}

function formatOcrError(err: unknown): { status: number; message: string } {
  const raw = err instanceof Error ? err.message : String(err || 'OCR request failed');
  if (/GEMINI_API_KEY is missing/i.test(raw)) {
    return { status: 503, message: raw };
  }
  if (/API_KEY_INVALID|PERMISSION_DENIED|\b403\b|\b401\b/i.test(raw)) {
    return {
      status: 403,
      message: 'Your Gemini API key was rejected. Check GEMINI_API_KEY in Settings > Secrets.',
    };
  }
  if (/RESOURCE_EXHAUSTED|\b429\b|quota/i.test(raw)) {
    return {
      status: 429,
      message: 'Gemini image OCR quota reached right now. Wait a few seconds and try again.',
    };
  }
  if (isTransientError(err)) {
    return {
      status: 503,
      message: 'Image OCR service is busy right now. Wait a couple seconds and try again.',
    };
  }
  return { status: 502, message: raw.slice(0, 220) || 'Failed to read text from image.' };
}

function cleanExtractedText(raw: string): string {
  let txt = String(raw || '').trim();
  // Strip accidental markdown code fences if returned
  txt = txt.replace(/^```[a-zA-Z]*\s*/i, '').replace(/\s*```$/i, '').trim();
  if (/^\[?\s*(no readable text|no text found|none)\s*\]?\.?$/i.test(txt)) {
    return '';
  }
  return txt;
}

export async function handleImageOcr(req: Request, res: Response): Promise<void> {
  let ai: GoogleGenAI;
  try {
    ai = createGeminiClient();
  } catch (err) {
    const info = formatOcrError(err);
    res.status(info.status).json({ error: info.message });
    return;
  }

  let rawBase64 = typeof req.body?.imageBase64 === 'string' ? req.body.imageBase64.trim() : '';
  let mimeType = typeof req.body?.mimeType === 'string' ? req.body.mimeType.trim().toLowerCase() : 'image/jpeg';

  const dataUrlMatch = rawBase64.match(/^data:(image\/[a-z0-9.+-]+);base64,([\s\S]+)$/i);
  if (dataUrlMatch) {
    mimeType = dataUrlMatch[1].toLowerCase();
    rawBase64 = dataUrlMatch[2].trim();
  }
  if (mimeType === 'image/jpg') mimeType = 'image/jpeg';
  if (!ALLOWED_MIMES.has(mimeType)) mimeType = 'image/jpeg';

  if (!rawBase64 || rawBase64.length < 32) {
    res.status(400).json({ error: 'No image data provided for text reading.' });
    return;
  }
  if (rawBase64.length > 12 * 1024 * 1024) {
    res.status(413).json({ error: 'Image is too large for OCR. Try a smaller image.' });
    return;
  }

  const mode = req.body?.mode === 'comic' ? 'comic' : 'document';
  const direction = req.body?.direction === 'rtl' ? 'rtl' : 'ltr';

  const orderRule =
    direction === 'rtl'
      ? 'Read comic panels and speech bubbles in Manga Right-to-Left, top-to-bottom order.'
      : 'Read comic panels and speech bubbles in Western Left-to-Right, top-to-bottom order.';

  const systemInstruction =
    mode === 'comic'
      ? `You transcribe text from comic book and manga pages so it can be read aloud by a narrator.
Rules:
- ${orderRule}
- Extract every speech bubble, narration caption box, and important visible text in natural reading order.
- Format cleanly as plain readable lines separated by blank lines between bubbles/panels.
- Fix all-caps comic lettering into natural sentence case when helpful, without changing any words.
- Do NOT describe artwork, add commentary, add panel numbers, or wrap output in quotes/markdown.
- If there is truly no readable text on the image, reply with exact string: [NO_TEXT]`
      : `You are an accurate OCR reader extracting visible text from an image or scanned page so it can be read aloud.
Rules:
- Extract all visible printed or handwritten text accurately in top-to-bottom, left-to-right reading order.
- Preserve paragraph breaks cleanly.
- Output ONLY the extracted text — no commentary, no intro, no markdown fences.
- If there is no readable text in the image, reply with exact string: [NO_TEXT]`;

  const promptText =
    mode === 'comic'
      ? `Transcribe all speech bubbles, captions, and readable text from this comic page in ${direction === 'rtl' ? 'right-to-left manga' : 'left-to-right comic'} order.`
      : 'Extract all readable text from this image in natural reading order.';

  const attempts = [PRIMARY_OCR_MODEL, FALLBACK_OCR_MODEL];
  let lastErr: unknown = null;

  for (const model of attempts) {
    try {
      const interaction = await ai.interactions.create({
        model,
        system_instruction: systemInstruction,
        input: [
          {
            type: 'image',
            mime_type: mimeType,
            data: rawBase64,
          },
          {
            type: 'text',
            text: promptText,
          },
        ],
        ...(model === PRIMARY_OCR_MODEL ? { generation_config: { thinking_level: 'low' } } : {}),
        store: false,
      });

      const rawOut = interaction.output_text ?? '';
      const cleaned = rawOut.includes('[NO_TEXT]') ? '' : cleanExtractedText(rawOut);
      res.json({
        ok: true,
        text: cleaned,
        model,
        source: 'gemini-vision',
      });
      return;
    } catch (err) {
      lastErr = err;
      if (!isTransientError(err)) break;
    }
  }

  const info = formatOcrError(lastErr);
  res.status(info.status).json({ error: info.message });
}
