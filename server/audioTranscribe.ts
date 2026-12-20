import { GoogleGenAI } from '@google/genai';
import { execFile } from 'child_process';
import type { Request, Response } from 'express';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);

const TRANSCRIBE_MODEL = 'gemini-3.5-transcribe';
const MAX_INLINE_AUDIO_BYTES = 18 * 1024 * 1024;
const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

// Dedicated module-scope audioAi client using v1beta (required for gemini-3.5-transcribe).
const audioAi = process.env.GEMINI_API_KEY?.trim()
  ? new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY.trim(),
      apiVersion: 'v1beta',
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    })
  : null;

function getAudioClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error(
      'No Gemini API key found on the server. Add GEMINI_API_KEY in Settings > Secrets to transcribe audio.',
    );
  }
  if (audioAi) return audioAi;
  return new GoogleGenAI({
    apiKey,
    apiVersion: 'v1beta',
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function normalizeMimeType(rawMime: string, fileName: string): string {
  const mime = String(rawMime || '')
    .split(';')[0]
    .trim()
    .toLowerCase();
  const allowed = new Set([
    'audio/mpeg',
    'audio/mp3',
    'audio/wav',
    'audio/x-wav',
    'audio/ogg',
    'audio/flac',
    'audio/x-flac',
    'audio/mp4',
    'audio/x-m4a',
    'audio/m4a',
    'audio/aac',
    'audio/webm',
    'audio/opus',
  ]);
  if (allowed.has(mime)) {
    if (mime === 'audio/mpeg') return 'audio/mp3';
    if (mime === 'audio/x-wav') return 'audio/wav';
    if (mime === 'audio/x-flac') return 'audio/flac';
    if (mime === 'audio/x-m4a' || mime === 'audio/m4a') return 'audio/mp4';
    return mime;
  }

  const ext = path.extname(String(fileName || '')).toLowerCase();
  switch (ext) {
    case '.mp3':
      return 'audio/mp3';
    case '.wav':
      return 'audio/wav';
    case '.ogg':
    case '.oga':
      return 'audio/ogg';
    case '.opus':
      return 'audio/opus';
    case '.flac':
      return 'audio/flac';
    case '.m4a':
    case '.mp4':
      return 'audio/mp4';
    case '.aac':
      return 'audio/aac';
    case '.webm':
      return 'audio/webm';
    default:
      return '';
  }
}

function safeExtFromName(fileName: string): string {
  const ext = path.extname(path.basename(String(fileName || 'audio.bin'))).toLowerCase();
  return /^\.[a-z0-9]{1,8}$/.test(ext) ? ext : '.bin';
}

async function transcodeToCompactMp3(inputBuf: Buffer, fileName: string): Promise<Buffer | null> {
  if (!fs.existsSync('/usr/bin/ffmpeg')) return null;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nx-tr-'));
  const inPath = path.join(tmpDir, `input${safeExtFromName(fileName)}`);
  const outPath = path.join(tmpDir, 'output.mp3');
  try {
    fs.writeFileSync(inPath, inputBuf);
    await execFileAsync(
      '/usr/bin/ffmpeg',
      ['-y', '-i', inPath, '-vn', '-ac', '1', '-ar', '16000', '-b:a', '48k', outPath],
      { timeout: 60_000, maxBuffer: 10 * 1024 * 1024 },
    );
    if (fs.existsSync(outPath)) {
      return fs.readFileSync(outPath);
    }
    return null;
  } catch {
    return null;
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // ignore cleanup error
    }
  }
}

function formatTranscribeError(err: unknown): { status: number; message: string } {
  const raw = err instanceof Error ? err.message : String(err || 'Transcription failed');
  if (/NO GEMINI API KEY|GEMINI_API_KEY/i.test(raw)) {
    return { status: 503, message: raw };
  }
  if (/API_KEY_INVALID|PERMISSION_DENIED|403|401/i.test(raw)) {
    return {
      status: 403,
      message: 'Your Gemini API key was rejected or invalid. Check GEMINI_API_KEY in Settings > Secrets.',
    };
  }
  if (/RESOURCE_EXHAUSTED|429|quota/i.test(raw)) {
    return {
      status: 429,
      message: 'Gemini quota limit reached right now. Wait a moment and try again, or check Settings > Secrets.',
    };
  }
  if (/NOT_FOUND|404/i.test(raw)) {
    return {
      status: 502,
      message: 'Audio transcription model is unavailable right now. Please try again.',
    };
  }
  if (/503|502|504|UNAVAILABLE|overloaded|high demand/i.test(raw)) {
    return {
      status: 503,
      message: 'Transcription service is temporarily busy. Please try again in a few seconds.',
    };
  }
  return { status: 502, message: raw || 'Could not transcribe this audio file.' };
}

export async function handleTranscribeAudio(req: Request, res: Response): Promise<void> {
  let client: GoogleGenAI;
  try {
    client = getAudioClient();
  } catch (err) {
    const formatted = formatTranscribeError(err);
    res.status(formatted.status).json({ error: formatted.message });
    return;
  }

  const rawBuf = Buffer.isBuffer(req.body) ? req.body : null;
  if (!rawBuf || rawBuf.length === 0) {
    res.status(400).json({ error: 'Empty audio upload. Pick a valid audio file and try again.' });
    return;
  }
  if (rawBuf.length > MAX_UPLOAD_BYTES) {
    res.status(413).json({ error: 'Audio file is too large (max 25 MB per transcript request).' });
    return;
  }

  const rawFileNameHeader = String(req.headers['x-audio-filename'] || 'audio.mp3');
  let fileName = rawFileNameHeader;
  try {
    fileName = decodeURIComponent(rawFileNameHeader);
  } catch {
    fileName = rawFileNameHeader;
  }
  const rawMime = String(req.headers['x-audio-mime'] || req.headers['content-type'] || '');
  const withTimestamps = String(req.headers['x-audio-timestamps'] || '1') !== '0';

  let audioBuf = rawBuf;
  let mimeType = normalizeMimeType(rawMime, fileName);

  // Convert unsupported containers or large files (>18 MB) to compact mono MP3 via ffmpeg
  if (!mimeType || audioBuf.length > MAX_INLINE_AUDIO_BYTES) {
    const transcoded = await transcodeToCompactMp3(audioBuf, fileName);
    if (transcoded && transcoded.length > 0 && transcoded.length <= MAX_INLINE_AUDIO_BYTES) {
      audioBuf = transcoded;
      mimeType = 'audio/mp3';
    } else if (!mimeType) {
      res.status(415).json({
        error: 'Unsupported audio format. Please upload MP3, WAV, M4A, OGG, FLAC, AAC, or WebM audio.',
      });
      return;
    } else {
      res.status(413).json({
        error: 'Audio file is still too large after compression. Try a shorter audio clip (under 25 MB).',
      });
      return;
    }
  }

  const prompt = withTimestamps
    ? 'Transcribe this audio verbatim, capturing every exact word spoken or sung in the audio. Do not summarize or invent words. Put each phrase on its own line prefixed with its start timestamp in [MM:SS] format. If there is only music or silence with no speech or vocals, say "[No speech or vocals detected]".'
    : 'Transcribe this audio verbatim, capturing every exact word spoken or sung in the audio. Do not summarize or invent words. Break into clean lines at natural pauses. If there is only music or silence with no speech or vocals, say "[No speech or vocals detected]".';

  try {
    const interaction = await client.interactions.create({
      model: TRANSCRIBE_MODEL,
      input: [
        {
          type: 'audio',
          data: audioBuf.toString('base64'),
          mime_type: mimeType,
        },
        {
          type: 'text',
          text: prompt,
        },
      ],
      store: false,
    });

    const transcript = (interaction.output_text || '').trim();
    if (!transcript) {
      res.status(502).json({
        error: 'The transcription returned empty text. Try again or check if the audio has clear vocals/speech.',
      });
      return;
    }

    res.json({
      ok: true,
      transcript,
      model: TRANSCRIBE_MODEL,
      withTimestamps,
      fileName: path.basename(fileName),
    });
  } catch (err) {
    const formatted = formatTranscribeError(err);
    res.status(formatted.status).json({ error: formatted.message });
  }
}
