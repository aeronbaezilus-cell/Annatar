import { GoogleGenAI } from '@google/genai';
import type { Request, Response } from 'express';

const PRIMARY_TTS_MODEL = 'gemini-3.8-flash-tts';
const FALLBACK_TTS_MODEL = 'gemini-3.8-flash-lite-tts';
const MAX_TEXT_CHARS = 2900;
const MAX_CACHE_ENTRIES = 18;

const VOICE_PROFILES: Record<string, { geminiVoice: string; style: string }> = {
  Arthur: {
    geminiVoice: 'Orus',
    style:
      'Deep, warm, velvety English audiobook storyteller. Calm cinematic gravitas, natural human breathing, unhurried dramatic pauses at punctuation, completely realistic and expressive — never flat or robotic.',
  },
  Clara: {
    geminiVoice: 'Sulafat',
    style:
      'Warm, intimate, emotionally alive English female audiobook narrator. Soft natural breaths, graceful expressive phrasing, gentle dramatic nuance, completely human and realistic — never flat or robotic.',
  },
  Victor: {
    geminiVoice: 'Fenrir',
    style:
      'Rich, bold, gripping dramatic English theater narrator. Powerful dynamic range, tense atmosphere, authentic human breathing and conviction — never monotone or robotic.',
  },
};

const VOICE_ALIASES: Record<string, string> = {
  arthur: 'Arthur',
  orus: 'Arthur',
  'builtin:arthur-storyteller': 'Arthur',
  clara: 'Clara',
  sulafat: 'Clara',
  'builtin:clara-narrator': 'Clara',
  victor: 'Victor',
  fenrir: 'Victor',
  'builtin:victor-theater': 'Victor',
};

interface CachedTtsEntry {
  audioDataUrl: string;
  mimeType: string;
  model: string;
  voiceName: string;
  ts: number;
}

const ttsCache = new Map<string, CachedTtsEntry>();

let cachedClient: GoogleGenAI | null = null;
let cachedKey = '';

// Audio TTS requires v1beta (@google/genai >= 3.0 defaults to v1; pinned at module scope).
function getAudioAiClient(): GoogleGenAI | null {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) return null;
  if (!cachedClient || cachedKey !== apiKey) {
    cachedClient = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
    cachedKey = apiKey;
  }
  return cachedClient;
}

function resolveVoiceName(raw: unknown): { displayName: string; geminiVoice: string } {
  const cleaned = String(raw || '')
    .replace(/^persona:/i, '')
    .trim()
    .toLowerCase();
  const displayName = VOICE_ALIASES[cleaned] || 'Arthur';
  return {
    displayName,
    geminiVoice: VOICE_PROFILES[displayName].geminiVoice,
  };
}

function resolveLanguageTag(rawLang: unknown, _text: string): string {
  const lang = String(rawLang || '').trim().toLowerCase();
  if (lang.includes('en-gb') || lang.includes('uk') || lang.includes('british')) return 'en-GB';
  return 'en-US';
}

function buildDramaticStyle(displayName: string, userStyle: unknown, _languageTag: string): string {
  const base = VOICE_PROFILES[displayName]?.style || VOICE_PROFILES.Arthur.style;
  const custom = String(userStyle || '').trim();
  const antiRobot =
    'Read aloud in natural English like a real human audiobook actor performing a gripping story — never flat, never robotic, never rushed. Vary pitch, warmth, emotion, and rhythm naturally with genuine breathing pauses at punctuation.';
  if (custom) {
    return `${custom}. ${base} ${antiRobot}`.slice(0, 600);
  }
  return `${base} ${antiRobot}`.slice(0, 600);
}

function cleanReadableText(raw: string): string {
  return raw
    .replace(/\r\n/g, '\n')
    .replace(/([a-zA-Z])-\s*\n\s*([a-zA-Z])/g, '$1$2')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, MAX_TEXT_CHARS);
}

function isRetryableModelError(err: unknown): boolean {
  const raw = err instanceof Error ? err.message : String(err || '');
  return /\b(404|429|500|502|503|504)\b|NOT_FOUND|RESOURCE_EXHAUSTED|UNAVAILABLE|overloaded|high demand|timeout|ECONNRESET/i.test(
    raw,
  );
}

function formatTtsError(err: unknown): { status: number; message: string } {
  const raw = err instanceof Error ? err.message : String(err || 'Cloud TTS failed');
  if (/API_KEY_INVALID|PERMISSION_DENIED|403|401/i.test(raw)) {
    return {
      status: 403,
      message: 'Your Gemini API key was rejected. Check GEMINI_API_KEY in Settings > Secrets.',
    };
  }
  if (/RESOURCE_EXHAUSTED|429|quota/i.test(raw)) {
    return {
      status: 429,
      message: 'Voice generation quota reached right now. Wait a few seconds and try again.',
    };
  }
  return {
    status: 502,
    message: 'Could not generate natural AI voice right now. Please try again.',
  };
}

function setCachedEntry(key: string, entry: CachedTtsEntry): void {
  if (ttsCache.has(key)) ttsCache.delete(key);
  ttsCache.set(key, entry);
  while (ttsCache.size > MAX_CACHE_ENTRIES) {
    const oldest = ttsCache.keys().next().value;
    if (!oldest) break;
    ttsCache.delete(oldest);
  }
}

async function synthesizeWithModel(
  client: GoogleGenAI,
  model: string,
  text: string,
  voiceName: string,
  languageTag: string,
  style: string,
): Promise<{ data: string; mimeType: string } | null> {
  const interaction = await client.interactions.create({
    model,
    input: [
      {
        type: 'text',
        text,
        annotations: [
          {
            type: 'speech_metadata',
            style,
          },
        ],
      },
    ],
    response_format: { type: 'audio' },
    generation_config: {
      speech_config: [
        {
          language: languageTag,
          voice: voiceName,
        },
      ],
    },
    store: false,
  });

  const audio = interaction.output_audio;
  if (!audio?.data) return null;
  return {
    data: audio.data,
    mimeType: audio.mime_type || 'audio/wav',
  };
}

export async function handleTtsRequest(req: Request, res: Response): Promise<void> {
  const client = getAudioAiClient();
  if (!client) {
    res.status(503).json({
      error: 'Cloud natural voices are unavailable on this server right now.',
    });
    return;
  }

  const body = (req.body || {}) as {
    text?: unknown;
    voiceName?: unknown;
    style?: unknown;
    language?: unknown;
  };

  const text = cleanReadableText(String(body.text || ''));
  if (!text) {
    res.status(400).json({ error: 'No readable text provided for narration.' });
    return;
  }

  const { displayName, geminiVoice } = resolveVoiceName(body.voiceName);
  const languageTag = resolveLanguageTag(body.language, text);
  const style = buildDramaticStyle(displayName, body.style, languageTag);
  const cacheKey = `${displayName}|${geminiVoice}|${languageTag}|${style.slice(0, 80)}|${text.slice(0, 120)}|${text.length}|${text.slice(-80)}`;

  const hit = ttsCache.get(cacheKey);
  if (hit) {
    res.json({
      ok: true,
      audioDataUrl: hit.audioDataUrl,
      mimeType: hit.mimeType,
      model: hit.model,
      voiceName: hit.voiceName,
      cached: true,
    });
    return;
  }

  const modelsToTry = [PRIMARY_TTS_MODEL, FALLBACK_TTS_MODEL];
  let lastErr: unknown = null;

  for (let i = 0; i < modelsToTry.length; i++) {
    const model = modelsToTry[i];
    try {
      const result = await synthesizeWithModel(client, model, text, geminiVoice, languageTag, style);
      if (!result) {
        lastErr = new Error(`No audio returned from ${model}`);
        continue;
      }
      const audioDataUrl = `data:${result.mimeType};base64,${result.data}`;
      setCachedEntry(cacheKey, {
        audioDataUrl,
        mimeType: result.mimeType,
        model,
        voiceName: displayName,
        ts: Date.now(),
      });
      res.json({
        ok: true,
        audioDataUrl,
        mimeType: result.mimeType,
        model,
        voiceName: displayName,
        cached: false,
      });
      return;
    } catch (err) {
      lastErr = err;
      console.warn(`[tts] ${model} failed:`, err instanceof Error ? err.message : err);
      if (i < modelsToTry.length - 1 && isRetryableModelError(err)) {
        continue;
      }
      break;
    }
  }

  const formatted = formatTtsError(lastErr);
  res.status(formatted.status).json({ error: formatted.message });
}
