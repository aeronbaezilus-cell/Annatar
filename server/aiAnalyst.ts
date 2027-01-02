import { GoogleGenAI } from '@google/genai';
import type { Request, Response } from 'express';
import fs from 'fs';

const PRIMARY_MODEL = 'gemini-helium';
const FALLBACK_MODEL = 'gemini-3.5-flash-lite';

function createGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error(
      'No Gemini API key found on the server. Add GEMINI_API_KEY in Settings > Secrets to run AI analysis.',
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

function collectServerDiagnostics() {
  const mem = process.memoryUsage();
  return {
    serverUptimeSec: Math.round(process.uptime()),
    memoryMb: {
      rss: Math.round(mem.rss / 1048576),
      heapUsed: Math.round(mem.heapUsed / 1048576),
      heapTotal: Math.round(mem.heapTotal / 1048576),
    },
    nodeVersion: process.version,
    platform: process.platform,
    ffmpegBinaryReady: fs.existsSync('/usr/bin/ffmpeg'),
    ffprobeBinaryReady: fs.existsSync('/usr/bin/ffprobe'),
  };
}

function extractReadableMessage(raw: string): string {
  let msg = raw.trim();
  for (let i = 0; i < 3; i++) {
    if (!msg.startsWith('{')) break;
    try {
      const parsed = JSON.parse(msg) as { error?: { message?: string }; message?: string };
      const inner = parsed?.error?.message || parsed?.message;
      if (typeof inner === 'string' && inner.trim()) {
        msg = inner.trim();
        continue;
      }
      break;
    } catch {
      break;
    }
  }
  return msg;
}

function isTransientDemandError(err: unknown): boolean {
  const raw = err instanceof Error ? err.message : String(err || '');
  return /\b(503|502|504)\b|UNAVAILABLE|high demand|overloaded|try again later|ECONNRESET|ETIMEDOUT/i.test(raw);
}

function formatGeminiError(err: unknown): { status: number; message: string } {
  const raw = err instanceof Error ? err.message : String(err || 'AI request failed');
  const clean = extractReadableMessage(raw);
  if (/NO GEMINI API KEY|GEMINI_API_KEY is missing/i.test(clean)) {
    return { status: 503, message: clean };
  }
  if (/API_KEY_INVALID|PERMISSION_DENIED|403|401/i.test(raw)) {
    return {
      status: 403,
      message: 'Your Gemini API key was rejected or invalid. Please check GEMINI_API_KEY in Settings > Secrets.',
    };
  }
  if (/RESOURCE_EXHAUSTED|429|quota/i.test(raw)) {
    return {
      status: 429,
      message: 'Gemini quota limit reached right now. Wait a few seconds and try again, or verify your key in Settings > Secrets.',
    };
  }
  if (/NOT_FOUND|404/i.test(raw)) {
    return {
      status: 502,
      message: 'Requested Gemini model is unavailable right now. Please try again.',
    };
  }
  if (isTransientDemandError(err)) {
    return {
      status: 503,
      message: 'Gemini is temporarily busy right now. Wait a couple seconds and tap Analyze again.',
    };
  }
  return { status: 502, message: clean || 'Unable to reach Gemini right now. Please try again.' };
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function handleAiStatus(_req: Request, res: Response): void {
  res.json({
    configured: Boolean(process.env.GEMINI_API_KEY?.trim()),
    model: PRIMARY_MODEL,
    server: collectServerDiagnostics(),
  });
}

type HistoryMessage = { role: 'user' | 'model'; text: string };

export async function handleAiAnalyze(req: Request, res: Response): Promise<void> {
  let ai: GoogleGenAI;
  try {
    ai = createGeminiClient();
  } catch (err) {
    const info = formatGeminiError(err);
    res.status(info.status).json({ error: info.message });
    return;
  }

  const rawPrompt =
    typeof req.body?.prompt === 'string' && req.body.prompt.trim()
      ? req.body.prompt.trim().slice(0, 2000)
      : 'Analyze my entire NEXUS #1 player right now. Tell me exactly how many songs, videos, PDFs, notes, and wallpapers I have, how many lags or freezes happened, what is causing any slowdown or blurry artwork, and give me a prioritized checklist of what needs to be changed.';

  const clientSnapshot =
    req.body?.snapshot && typeof req.body.snapshot === 'object' ? req.body.snapshot : {};

  const history: HistoryMessage[] = Array.isArray(req.body?.messages)
    ? req.body.messages
        .slice(-8)
        .filter(
          (m: unknown): m is HistoryMessage =>
            Boolean(m) &&
            typeof m === 'object' &&
            ((m as { role?: unknown }).role === 'user' || (m as { role?: unknown }).role === 'model') &&
            typeof (m as { text?: unknown }).text === 'string' &&
            (m as { text: string }).text.trim().length > 0,
        )
        .map((m: HistoryMessage) => ({
          role: m.role,
          text: m.text.slice(0, 2000),
        }))
    : [];

  const fullContextPayload = {
    clientPlayerDiagnostics: clientSnapshot,
    serverRuntimeDiagnostics: collectServerDiagnostics(),
  };

  const systemInstruction = `You are NEXUS AI, the built-in diagnostics and performance analyst for the NEXUS #1 media player, file manager, notes workspace, and PDF reader.
Your job is to inspect the real live diagnostic JSON provided by the app and give the user a sharp, honest, easy-to-scan breakdown:
1. **Overall Health & Verdict** (state the health score if provided, and give a crisp 1-2 sentence summary of how the player is doing right now).
2. **Library Count** (exact counts of songs, audiobooks, favorites, playlists/folders, videos, PDFs, notes, to-dos, and wallpapers — only numbers present in the JSON).
3. **Lag & Performance Report** (exact count of main-thread lag spikes/long tasks, worst lag ms, total blocked ms, live FPS, janky frames, media stalls, JS heap/memory, DOM node count, backdrop-blur/drop-shadow count, and any heavy 4K/oversized wallpapers).
4. **Artwork, Tags & Data Quality** (how many songs have original HD 1000px+ art vs medium vs low-res <500px vs missing art, missing artist/album/genre/duration, old parser versions < v5, and duplicate song titles).
5. **What Needs to Be Changed (Action Plan)** (numbered, prioritized, practical fixes citing the exact numbers and pointing the user to the matching NEXUS #1 feature like "Rescan All Artwork (Original Quality)", wallpaper settings, clearing error logs, or fixing duplicate/untagged songs).

Strict rules:
- ONLY cite real values present in the diagnostic JSON. Never invent or estimate numbers.
- If a metric is unavailable (null) or 0 (for example, AudioContext idle before first play, or 0 lag spikes), state that plainly and positively rather than calling it broken.
- Keep formatting clean with short bold headings and concise bullet points. Friendly, direct, plain English — no hype or internal code names.`;

  const snapshotBlock = `Live Player Diagnostic Snapshot:\n${JSON.stringify(fullContextPayload, null, 2)}\n\nUser Question: ${rawPrompt}`;

  const inputPayload =
    history.length > 0
      ? [
          ...history.map((m) =>
            m.role === 'user'
              ? { type: 'user_input' as const, content: [{ type: 'text' as const, text: m.text }] }
              : { type: 'model_output' as const, content: [{ type: 'text' as const, text: m.text }] },
          ),
          { type: 'user_input' as const, content: [{ type: 'text' as const, text: snapshotBlock }] },
        ]
      : snapshotBlock;

  const attemptOrder = [
    { model: PRIMARY_MODEL, delayMs: 0, thinking: true },
    { model: PRIMARY_MODEL, delayMs: 450, thinking: true },
    { model: FALLBACK_MODEL, delayMs: 250, thinking: false },
    { model: FALLBACK_MODEL, delayMs: 700, thinking: false },
  ];

  const wantsStream = req.body?.stream !== false;
  if (!wantsStream) {
    let lastErr: unknown = null;
    for (const step of attemptOrder) {
      if (step.delayMs > 0) await sleep(step.delayMs);
      try {
        const interaction = await ai.interactions.create({
          model: step.model,
          input: inputPayload,
          system_instruction: systemInstruction,
          ...(step.thinking ? { generation_config: { thinking_level: 'low' as const } } : {}),
          store: false,
        });
        res.json({
          ok: true,
          model: step.model,
          text: (interaction.output_text || '').trim(),
        });
        return;
      } catch (err) {
        lastErr = err;
        if (!isTransientDemandError(err)) break;
      }
    }
    const info = formatGeminiError(lastErr);
    res.status(info.status).json({ error: info.message });
    return;
  }

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-store');
  res.setHeader('Connection', 'keep-alive');

  let lastErr: unknown = null;
  for (const step of attemptOrder) {
    if (res.writableEnded) return;
    if (step.delayMs > 0) await sleep(step.delayMs);
    try {
      const stream = await ai.interactions.create({
        model: step.model,
        input: inputPayload,
        system_instruction: systemInstruction,
        ...(step.thinking ? { generation_config: { thinking_level: 'low' as const } } : {}),
        stream: true,
        store: false,
      });

      let emittedAny = false;
      for await (const event of stream) {
        if (res.writableEnded) return;
        if (event.event_type === 'step.delta' && event.delta?.type === 'text' && event.delta.text) {
          emittedAny = true;
          res.write(`data: ${JSON.stringify({ delta: event.delta.text })}\n\n`);
        }
      }
      if (!res.writableEnded) {
        res.write(`data: ${JSON.stringify({ done: true, model: step.model })}\n\n`);
        res.end();
      }
      if (emittedAny || !res.writableEnded) return;
      return;
    } catch (err) {
      lastErr = err;
      if (!isTransientDemandError(err)) break;
    }
  }

  const info = formatGeminiError(lastErr);
  if (!res.writableEnded) {
    res.write(`data: ${JSON.stringify({ error: info.message })}\n\n`);
    res.end();
  }
}
