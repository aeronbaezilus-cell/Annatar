/**
 * Image & Comic Text Reader (OCR) for NEXUS #1.
 *
 * Reads text inside images, screenshots, scanned PDF pages, and comic/manga panels:
 *  - Hybrid OCR:
 *      1. Gemini Vision via `/api/ocr` when a live server is reachable (best for stylised speech bubbles & manga RTL).
 *      2. Automatic on-device fallback: Chromium `TextDetector` when supported, else bundled offline
 *         Tesseract WASM (`./ocr/*` local APK assets with automatic CDN + IndexedDB cache fallback).
 *  - Local LRU cache (`nexus_ocr_cache_v1`) so already-scanned pages open & speak instantly.
 *  - Read-aloud via `/api/tts` natural narrator, automatically falling back to native Android Capacitor TTS
 *    (`window.__NEXUS_NATIVE_TTS__`) and browser `window.speechSynthesis` when offline or server is 404.
 *
 * Zero backdrop-filter, zero window.alert/confirm/open.
 */

import { createWorker, OEM, PSM, type Worker } from 'tesseract.js';

export type OcrMode = 'comic' | 'document';
export type OcrDirection = 'ltr' | 'rtl';

export interface OcrExtractOptions {
  mode?: OcrMode;
  direction?: OcrDirection;
  cacheKey?: string;
  signal?: AbortSignal;
  forceRescan?: boolean;
  onProgress?: (statusText: string) => void;
}

export interface OcrExtractResult {
  text: string;
  source: 'cache' | 'gemini-vision' | 'device-ocr';
  model?: string;
}

interface CacheItem {
  text: string;
  source: string;
  ts: number;
}

const OCR_CACHE_KEY = 'nexus_ocr_cache_v1';
const STYLE_ID = 'nexus-ocr-styles';
const MODAL_ID = 'nexus-ocr-modal';
const OVERLAY_ID = 'nexus-ocr-overlay';
const MAX_CACHE_ENTRIES = 32;

const CDN_WORKER_URL = 'https://cdn.jsdelivr.net/npm/tesseract.js@7.0.0/dist/worker.min.js';
const CDN_CORE_URL = 'https://cdn.jsdelivr.net/npm/tesseract.js-core@7.0.0/tesseract-core-lstm.wasm.js';
const CDN_LANG_URL = 'https://cdn.jsdelivr.net/npm/@tesseract.js-data/eng/4.0.0_best_int';

const memoryCache = new Map<string, CacheItem>();
let activeSpeechStop: (() => void) | null = null;
let serverOcrDead = false;
let serverTtsDead = false;

let ocrWorkerPromise: Promise<Worker> | null = null;
let ocrWorkerIdleTimer: number | null = null;
let activeProgressCb: ((msg: string) => void) | null = null;
let ocrTaskQueue: Promise<unknown> = Promise.resolve();

function esc(s: string): string {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function loadCacheFromStorage(): Record<string, CacheItem> {
  try {
    const raw = localStorage.getItem(OCR_CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, CacheItem>) : {};
  } catch {
    return {};
  }
}

function getCachedOcr(key?: string): CacheItem | null {
  if (!key) return null;
  if (memoryCache.has(key)) return memoryCache.get(key)!;
  const disk = loadCacheFromStorage();
  const hit = disk[key];
  if (hit && typeof hit.text === 'string') {
    memoryCache.set(key, hit);
    return hit;
  }
  return null;
}

function saveCachedOcr(key: string | undefined, item: CacheItem): void {
  if (!key || !item.text) return;
  memoryCache.set(key, item);
  try {
    const disk = loadCacheFromStorage();
    disk[key] = item;
    const entries = Object.entries(disk).sort((a, b) => (b[1]?.ts || 0) - (a[1]?.ts || 0));
    const trimmed: Record<string, CacheItem> = {};
    let totalChars = 0;
    for (const [k, v] of entries.slice(0, MAX_CACHE_ENTRIES)) {
      const len = (v?.text || '').length;
      if (totalChars + len > 100000) break;
      trimmed[k] = v;
      totalChars += len;
    }
    localStorage.setItem(OCR_CACHE_KEY, JSON.stringify(trimmed));
  } catch {
    // ignore storage quota errors
  }
}

async function toCompressedJpeg(
  input: Blob | File | HTMLCanvasElement | string,
): Promise<{
  base64: string;
  mimeType: string;
  canvas: HTMLCanvasElement;
  bitmapOrCanvas: ImageBitmap | HTMLCanvasElement;
  previewUrl: string;
  revokePreview: () => void;
}> {
  if (input instanceof HTMLCanvasElement) {
    const maxSide = 1480;
    const scale = Math.min(1, maxSide / Math.max(1, input.width, input.height));
    const target = document.createElement('canvas');
    target.width = Math.max(1, Math.round(input.width * scale));
    target.height = Math.max(1, Math.round(input.height * scale));
    const ctx = target.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, target.width, target.height);
      ctx.drawImage(input, 0, 0, target.width, target.height);
    }
    const dataUrl = target.toDataURL('image/jpeg', 0.85);
    const base64 = dataUrl.split(',')[1] || '';
    return {
      base64,
      mimeType: 'image/jpeg',
      canvas: target,
      bitmapOrCanvas: target,
      previewUrl: dataUrl,
      revokePreview: () => {
        target.width = 0;
        target.height = 0;
      },
    };
  }

  let blob: Blob;
  let ownedPreviewUrl = '';
  if (typeof input === 'string') {
    const resp = await fetch(input);
    if (!resp.ok) throw new Error('Could not load image for reading.');
    blob = await resp.blob();
    ownedPreviewUrl = input;
  } else {
    blob = input;
    ownedPreviewUrl = URL.createObjectURL(blob);
  }

  const revokePreview = () => {
    if (typeof input !== 'string' && ownedPreviewUrl.startsWith('blob:')) {
      try {
        URL.revokeObjectURL(ownedPreviewUrl);
      } catch {}
    }
  };

  let width = 0;
  let height = 0;
  let drawSrc: CanvasImageSource | null = null;
  let bmp: ImageBitmap | null = null;

  try {
    if (typeof createImageBitmap === 'function') {
      bmp = await createImageBitmap(blob);
      width = bmp.width;
      height = bmp.height;
      drawSrc = bmp;
    }
  } catch {
    bmp = null;
  }

  if (!drawSrc) {
    const imgUrl = ownedPreviewUrl || URL.createObjectURL(blob);
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not decode image.'));
      el.src = imgUrl;
    });
    width = img.naturalWidth || img.width || 1000;
    height = img.naturalHeight || img.height || 1000;
    drawSrc = img;
  }

  const maxSide = 1480;
  const scale = Math.min(1, maxSide / Math.max(1, width, height));
  const outW = Math.max(1, Math.round(width * scale));
  const outH = Math.max(1, Math.round(height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    try {
      bmp?.close();
    } catch {}
    revokePreview();
    throw new Error('Canvas unavailable for image processing.');
  }
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, outW, outH);
  ctx.drawImage(drawSrc, 0, 0, outW, outH);

  const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
  const base64 = dataUrl.split(',')[1] || '';

  return {
    base64,
    mimeType: 'image/jpeg',
    canvas,
    bitmapOrCanvas: bmp || canvas,
    previewUrl: ownedPreviewUrl || dataUrl,
    revokePreview: () => {
      canvas.width = 0;
      canvas.height = 0;
      try {
        bmp?.close();
      } catch {}
      revokePreview();
    },
  };
}

async function tryOnDeviceTextDetector(
  source: ImageBitmap | HTMLCanvasElement | undefined,
  direction: OcrDirection,
): Promise<string | null> {
  const DetectorCtor = typeof window !== 'undefined' ? (window as any).TextDetector : null;
  if (!DetectorCtor || !source) return null;
  try {
    const detector = new DetectorCtor();
    const blocks: Array<{ rawValue?: string; boundingBox?: { x: number; y: number; height: number } }> =
      await detector.detect(source);
    if (!Array.isArray(blocks) || blocks.length === 0) return null;
    const sorted = [...blocks]
      .filter((b) => String(b.rawValue || '').trim())
      .sort((a, b) => {
        const ay = a.boundingBox?.y ?? 0;
        const by = b.boundingBox?.y ?? 0;
        const rowTol = Math.max(18, Math.min(a.boundingBox?.height || 24, b.boundingBox?.height || 24));
        if (Math.abs(ay - by) > rowTol) return ay - by;
        const ax = a.boundingBox?.x ?? 0;
        const bx = b.boundingBox?.x ?? 0;
        return direction === 'rtl' ? bx - ax : ax - bx;
      });
    const out = sorted
      .map((b) => String(b.rawValue || '').trim())
      .filter(Boolean)
      .join('\n')
      .trim();
    return out || null;
  } catch {
    return null;
  }
}

async function resolveTesseractAssets(): Promise<{
  workerPath: string;
  corePath: string;
  langPath: string;
  isLocal: boolean;
}> {
  const candidates: string[] = [];
  if (typeof window !== 'undefined' && /^https?:$/i.test(window.location.protocol)) {
    try {
      const rel = new URL('./ocr', window.location.href).href.replace(/\/$/, '');
      if (rel) candidates.push(rel);
    } catch {}
    if (window.location.origin && window.location.origin !== 'null') {
      const org = `${window.location.origin}/ocr`;
      if (!candidates.includes(org)) candidates.push(org);
    }
  }

  for (const base of candidates) {
    try {
      const ac = new AbortController();
      const t = window.setTimeout(() => ac.abort(), 2500);
      try {
        const resp = await fetch(`${base}/worker.min.js`, { signal: ac.signal });
        if (resp.ok) {
          const ct = (resp.headers.get('content-type') || '').toLowerCase();
          if (!ct.includes('text/html')) {
            const head = (await resp.text()).slice(0, 64).trimStart();
            if (head && !head.startsWith('<')) {
              return {
                workerPath: `${base}/worker.min.js`,
                corePath: `${base}/tesseract-core-lstm.wasm.js`,
                langPath: base,
                isLocal: true,
              };
            }
          }
        }
      } finally {
        window.clearTimeout(t);
      }
    } catch {
      // try next base
    }
  }

  return {
    workerPath: CDN_WORKER_URL,
    corePath: CDN_CORE_URL,
    langPath: CDN_LANG_URL,
    isLocal: false,
  };
}

function scheduleWorkerIdleTerminate(): void {
  if (typeof window === 'undefined') return;
  if (ocrWorkerIdleTimer !== null) {
    window.clearTimeout(ocrWorkerIdleTimer);
    ocrWorkerIdleTimer = null;
  }
  ocrWorkerIdleTimer = window.setTimeout(() => {
    ocrWorkerIdleTimer = null;
    const p = ocrWorkerPromise;
    ocrWorkerPromise = null;
    if (p) {
      p.then((w) => w.terminate().catch(() => {})).catch(() => {});
    }
  }, 90000);
}

async function getTesseractWorker(onProgress?: (msg: string) => void): Promise<Worker> {
  if (ocrWorkerIdleTimer !== null && typeof window !== 'undefined') {
    window.clearTimeout(ocrWorkerIdleTimer);
    ocrWorkerIdleTimer = null;
  }
  if (!ocrWorkerPromise) {
    ocrWorkerPromise = (async () => {
      onProgress?.('Starting on-device OCR engine…');
      const assets = await resolveTesseractAssets();
      const logger = (m: { status?: string; progress?: number }) => {
        if (!activeProgressCb) return;
        const st = String(m?.status || '');
        const pct = typeof m?.progress === 'number' ? Math.round(m.progress * 100) : 0;
        if (st.includes('loading language')) {
          activeProgressCb(assets.isLocal ? 'Loading offline language pack…' : `Downloading language data… ${pct}%`);
        } else if (st.includes('loading tesseract') || st.includes('initializing')) {
          activeProgressCb('Preparing OCR engine…');
        } else if (st.includes('recognizing text')) {
          activeProgressCb(`Reading text from image… ${pct}%`);
        }
      };

      try {
        return await createWorker('eng', OEM.LSTM_ONLY, {
          workerPath: assets.workerPath,
          corePath: assets.corePath,
          langPath: assets.langPath,
          workerBlobURL: true,
          logger,
        });
      } catch (err) {
        if (assets.isLocal) {
          return await createWorker('eng', OEM.LSTM_ONLY, {
            workerPath: assets.workerPath,
            corePath: assets.corePath,
            langPath: assets.langPath,
            workerBlobURL: false,
            logger,
          });
        }
        throw err;
      }
    })().catch((err) => {
      ocrWorkerPromise = null;
      throw err;
    });
  }
  return ocrWorkerPromise;
}

function cleanComicTesseractBlocks(
  data: any,
  mode: OcrMode,
  direction: OcrDirection,
): string {
  const blocks = Array.isArray(data?.blocks) ? data.blocks : [];
  if (blocks.length === 0) {
    return String(data?.text || '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => /[A-Za-z0-9]{2,}/.test(l))
      .join('\n')
      .trim();
  }

  interface ExtractedLine {
    x: number;
    y: number;
    h: number;
    text: string;
  }

  const kept: ExtractedLine[] = [];
  for (const block of blocks) {
    const paragraphs = Array.isArray(block?.paragraphs) ? block.paragraphs : [];
    for (const para of paragraphs) {
      const lines = Array.isArray(para?.lines) ? para.lines : [];
      for (const line of lines) {
        const words = Array.isArray(line?.words) ? line.words : [];
        const goodWords = words.filter((w: any) => {
          const txt = String(w?.text || '').trim();
          const conf = Number(w?.confidence || 0);
          if (!txt) return false;
          if (mode === 'document') {
            return conf >= 42 && /[A-Za-z0-9]/.test(txt);
          }
          return conf >= 54 && (/[A-Za-z0-9]{2,}/.test(txt) || /^[AIai][.,!?]?$/.test(txt));
        });
        if (goodWords.length === 0) continue;

        const avgConf = goodWords.reduce((sum: number, w: any) => sum + Number(w?.confidence || 0), 0) / goodWords.length;
        const joined = goodWords.map((w: any) => String(w.text || '').trim()).join(' ');

        if (mode === 'comic') {
          if (goodWords.length === 1 && (joined.replace(/[^A-Za-z0-9]/g, '').length < 3 || avgConf < 72)) {
            continue;
          }
          if (avgConf < 58) continue;
        } else if (avgConf < 45) {
          continue;
        }

        const x0 = Number(line?.bbox?.x0 ?? 0);
        const y0 = Number(line?.bbox?.y0 ?? 0);
        const y1 = Number(line?.bbox?.y1 ?? y0 + 20);
        kept.push({ x: x0, y: y0, h: Math.max(14, y1 - y0), text: joined });
      }
    }
  }

  if (kept.length === 0) return '';

  kept.sort((a, b) => {
    const tol = Math.max(14, Math.min(a.h, b.h) * 0.8);
    if (Math.abs(a.y - b.y) > tol) return a.y - b.y;
    return direction === 'rtl' ? b.x - a.x : a.x - b.x;
  });

  // Group lines into speech bubbles / paragraphs based on vertical gaps
  const out: string[] = [];
  for (let i = 0; i < kept.length; i++) {
    const cur = kept[i];
    const prev = i > 0 ? kept[i - 1] : null;
    if (prev && cur.y - (prev.y + prev.h) > Math.max(24, prev.h * 1.4)) {
      out.push('');
    }
    out.push(cur.text);
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

async function runClientTesseractOcr(
  canvas: HTMLCanvasElement,
  mode: OcrMode,
  direction: OcrDirection,
  signal?: AbortSignal,
  onProgress?: (msg: string) => void,
): Promise<string> {
  const exec = async (): Promise<string> => {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    activeProgressCb = onProgress || null;
    try {
      const worker = await getTesseractWorker(onProgress);
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');

      await worker.setParameters({
        tessedit_pageseg_mode: mode === 'comic' ? PSM.SPARSE_TEXT : PSM.AUTO,
      });

      onProgress?.('Scanning text on image…');
      const result = await worker.recognize(canvas, {}, { text: true, blocks: true });
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');

      return cleanComicTesseractBlocks(result?.data, mode, direction);
    } finally {
      activeProgressCb = null;
      scheduleWorkerIdleTerminate();
    }
  };

  const chained = ocrTaskQueue.then(exec, exec);
  ocrTaskQueue = chained.catch(() => {});
  return chained;
}

export async function extractTextFromImage(
  input: Blob | File | HTMLCanvasElement | string,
  opts: OcrExtractOptions = {},
): Promise<OcrExtractResult> {
  const mode: OcrMode = opts.mode || 'comic';
  const direction: OcrDirection = opts.direction || 'ltr';

  if (opts.cacheKey && !opts.forceRescan) {
    const hit = getCachedOcr(opts.cacheKey);
    if (hit) {
      return {
        text: hit.text,
        source: 'cache',
      };
    }
  }

  const prepared = await toCompressedJpeg(input);
  try {
    if (opts.signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }

    let serverError = '';
    const isOnline = typeof navigator === 'undefined' || navigator.onLine !== false;
    const shouldTryServer = isOnline && (!serverOcrDead || !!opts.forceRescan);

    if (shouldTryServer) {
      opts.onProgress?.('Reading text from image…');
      try {
        const timeoutAc = new AbortController();
        const timer = window.setTimeout(() => timeoutAc.abort(), 14000);
        const onOuterAbort = () => timeoutAc.abort();
        opts.signal?.addEventListener('abort', onOuterAbort, { once: true });

        try {
          const resp = await fetch('/api/ocr', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: timeoutAc.signal,
            body: JSON.stringify({
              imageBase64: prepared.base64,
              mimeType: prepared.mimeType,
              mode,
              direction,
            }),
          });
          const data = await resp.json().catch(() => ({}));
          if (resp.ok && data && typeof data.text === 'string') {
            serverOcrDead = false;
            const cleaned = data.text.trim();
            if (opts.cacheKey && cleaned) {
              saveCachedOcr(opts.cacheKey, {
                text: cleaned,
                source: 'gemini-vision',
                ts: Date.now(),
              });
            }
            return {
              text: cleaned,
              source: 'gemini-vision',
              model: typeof data.model === 'string' ? data.model : undefined,
            };
          }
          if (resp.status === 404 || resp.status === 502 || resp.status === 503) {
            serverOcrDead = true;
          }
          serverError = (data && typeof data.error === 'string' && data.error) || `OCR server returned ${resp.status}`;
        } finally {
          window.clearTimeout(timer);
          opts.signal?.removeEventListener('abort', onOuterAbort);
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError' && opts.signal?.aborted) {
          throw err;
        }
        serverError = err instanceof Error ? err.message : 'OCR server unreachable';
      }
    }

    // Fallback 1: Chromium native TextDetector if available
    const detectorText = await tryOnDeviceTextDetector(prepared.bitmapOrCanvas, direction);
    if (detectorText !== null) {
      const cleaned = detectorText.trim();
      if (opts.cacheKey && cleaned) {
        saveCachedOcr(opts.cacheKey, {
          text: cleaned,
          source: 'device-ocr',
          ts: Date.now(),
        });
      }
      return {
        text: cleaned,
        source: 'device-ocr',
      };
    }

    // Fallback 2: Bundled offline Tesseract WASM engine (works inside Capacitor APK & browser!)
    try {
      const localText = await runClientTesseractOcr(
        prepared.canvas,
        mode,
        direction,
        opts.signal,
        opts.onProgress,
      );
      const cleaned = localText.trim();
      if (opts.cacheKey && cleaned) {
        saveCachedOcr(opts.cacheKey, {
          text: cleaned,
          source: 'device-ocr',
          ts: Date.now(),
        });
      }
      return {
        text: cleaned,
        source: 'device-ocr',
      };
    } catch (tessErr) {
      if (tessErr instanceof DOMException && tessErr.name === 'AbortError') {
        throw tessErr;
      }
      const tessMsg = tessErr instanceof Error ? tessErr.message : 'Offline OCR failed';
      throw new Error(
        serverError
          ? `On-device OCR could not start (${tessMsg}).`
          : `Could not read image text (${tessMsg}).`,
      );
    }
  } finally {
    prepared.revokePreview();
  }
}

export async function ocrPdfPage(
  pdfDoc: any,
  pageNum: number,
  opts: OcrExtractOptions = {},
): Promise<OcrExtractResult> {
  if (!pdfDoc || typeof pdfDoc.getPage !== 'function') {
    throw new Error('PDF document is not ready.');
  }
  const cacheKey = opts.cacheKey || (pdfDoc?._transport?.url ? `pdf:${pdfDoc._transport.url}:p${pageNum}` : undefined);
  if (cacheKey && !opts.forceRescan) {
    const hit = getCachedOcr(cacheKey);
    if (hit) return { text: hit.text, source: 'cache' };
  }

  const page = await pdfDoc.getPage(pageNum);
  if (opts.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  const vp1 = page.getViewport({ scale: 1 });
  const targetWidth = 1280;
  const scale = Math.min(2.6, Math.max(0.8, targetWidth / Math.max(1, vp1.width)));
  const vp = page.getViewport({ scale });

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.floor(vp.width));
  canvas.height = Math.max(1, Math.floor(vp.height));
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    canvas.width = 0;
    canvas.height = 0;
    throw new Error('Canvas unavailable for page OCR.');
  }

  try {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport: vp, canvas }).promise;
    return await extractTextFromImage(canvas, {
      mode: opts.mode || 'comic',
      direction: opts.direction || 'ltr',
      cacheKey,
      signal: opts.signal,
      forceRescan: opts.forceRescan,
      onProgress: opts.onProgress,
    });
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

// =========================================================================
// SPEECH OUTPUT (Uses /api/tts natural voice when live, else Android Native TTS / speechSynthesis)
// =========================================================================

function getPreferredVoice(): { voiceName: string; stylePrompt: string; language?: string; useDeviceOnly?: boolean } {
  try {
    const selectedId = localStorage.getItem('symphony_pdf_voice_id_v1') || 'builtin:arthur-storyteller';
    const rawVoices = JSON.parse(localStorage.getItem('symphony_pdf_voices_v1') || '[]');
    if (Array.isArray(rawVoices)) {
      const hit = rawVoices.find((v: any) => v && v.id === selectedId);
      if (hit) {
        return {
          voiceName: String(hit.voiceName || 'Orus'),
          stylePrompt: String(hit.stylePrompt || 'Clear, expressive comic & story narrator'),
          language: typeof hit.language === 'string' ? hit.language : undefined,
          useDeviceOnly: hit.engine === 'device-tts',
        };
      }
    }
  } catch {}
  return {
    voiceName: 'Orus',
    stylePrompt: 'Clear, expressive story & comic narrator',
  };
}

export function stopImageSpeech(): void {
  if (activeSpeechStop) {
    try {
      activeSpeechStop();
    } catch {}
    activeSpeechStop = null;
  }
  try {
    (window as any).__NEXUS_NATIVE_TTS__?.stop?.();
  } catch {}
}

export function speakExtractedText(
  text: string,
  opts?: {
    speed?: number;
    onState?: (state: 'loading' | 'playing' | 'idle', info?: string) => void;
    onComplete?: () => void;
  },
): () => void {
  stopImageSpeech();
  const clean = String(text || '').trim();
  if (!clean) {
    opts?.onState?.('idle', 'No text to read aloud.');
    return () => {};
  }

  let stopped = false;
  let audioEl: HTMLAudioElement | null = null;
  let audioUrl = '';
  const ac = new AbortController();

  const cleanup = () => {
    stopped = true;
    ac.abort();
    if (audioEl) {
      try {
        audioEl.pause();
        audioEl.src = '';
      } catch {}
      audioEl = null;
    }
    if (audioUrl) {
      try {
        URL.revokeObjectURL(audioUrl);
      } catch {}
      audioUrl = '';
    }
    try {
      (window as any).__NEXUS_NATIVE_TTS__?.stop?.();
    } catch {}
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {}
    }
    if (activeSpeechStop === cleanup) activeSpeechStop = null;
  };
  activeSpeechStop = cleanup;

  const voice = getPreferredVoice();

  const speakWithPhone = (notice?: string) => {
    if (stopped) return;
    const rate = Math.min(2, Math.max(0.6, opts?.speed || 1));
    const nativeTts = typeof window !== 'undefined' ? (window as any).__NEXUS_NATIVE_TTS__ : null;
    if (nativeTts && typeof nativeTts.speak === 'function') {
      try {
        nativeTts.speak({
          text: clean,
          rate,
          languageHint: voice.language,
          personaHint: voice.voiceName,
          onStart: () => {
            if (!stopped) opts?.onState?.('playing', notice || 'Speaking with device voice');
          },
          onDone: () => {
            if (!stopped) {
              opts?.onState?.('idle');
              const doneCb = opts?.onComplete;
              cleanup();
              doneCb?.();
            } else {
              cleanup();
            }
          },
          onError: (msg?: string) => {
            if (!stopped) opts?.onState?.('idle', msg || 'Phone speech playback failed.');
            cleanup();
          },
        });
        return;
      } catch {
        // fall through to window.speechSynthesis
      }
    }

    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      opts?.onState?.('idle', 'Speech synthesis is unavailable on this device.');
      cleanup();
      return;
    }
    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(clean);
      utter.rate = rate;
      utter.onstart = () => {
        if (!stopped) opts?.onState?.('playing', notice || 'Speaking with device voice');
      };
      utter.onend = () => {
        if (!stopped) {
          opts?.onState?.('idle');
          const doneCb = opts?.onComplete;
          cleanup();
          doneCb?.();
        } else {
          cleanup();
        }
      };
      utter.onerror = () => {
        if (!stopped) opts?.onState?.('idle', 'Phone speech playback failed.');
        cleanup();
      };
      opts?.onState?.('playing', notice || 'Speaking with device voice');
      window.speechSynthesis.speak(utter);
    } catch {
      opts?.onState?.('idle', 'Phone speech playback failed.');
      cleanup();
    }
  };

  if (voice.useDeviceOnly || serverTtsDead || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
    speakWithPhone(typeof navigator !== 'undefined' && navigator.onLine === false ? 'Offline · using phone voice' : undefined);
    return cleanup;
  }

  opts?.onState?.('loading', 'Generating narrator voice…');

  void (async () => {
    const timer = window.setTimeout(() => ac.abort(), 14000);
    try {
      const resp = await fetch('/api/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: ac.signal,
        body: JSON.stringify({
          text: clean.slice(0, 2900),
          voiceName: voice.voiceName,
          stylePrompt: voice.stylePrompt,
          language: voice.language,
        }),
      });
      window.clearTimeout(timer);
      if (stopped) return;
      if (!resp.ok) {
        if (resp.status === 404 || resp.status === 502 || resp.status === 503) {
          serverTtsDead = true;
        }
        speakWithPhone('Using phone voice');
        return;
      }
      serverTtsDead = false;
      const ct = (resp.headers.get('content-type') || '').toLowerCase();
      let src = '';
      if (ct.includes('application/json')) {
        const j = await resp.json();
        src = j.audioDataUrl || j.audioUrl || '';
      } else {
        const b = await resp.blob();
        audioUrl = URL.createObjectURL(b);
        src = audioUrl;
      }
      if (!src || stopped) {
        speakWithPhone();
        return;
      }
      audioEl = new Audio(src);
      audioEl.playbackRate = Math.min(2, Math.max(0.6, opts?.speed || 1));
      audioEl.onended = () => {
        if (!stopped) {
          opts?.onState?.('idle');
          const doneCb = opts?.onComplete;
          cleanup();
          doneCb?.();
        } else {
          cleanup();
        }
      };
      audioEl.onerror = () => {
        if (!stopped) speakWithPhone('Using phone voice');
      };
      await audioEl.play();
      if (!stopped) opts?.onState?.('playing', `Narrator: ${voice.voiceName}`);
    } catch {
      window.clearTimeout(timer);
      if (!stopped) speakWithPhone('Using phone voice');
    }
  })();

  return cleanup;
}

// =========================================================================
// STYLES & VECTOR ICONS
// =========================================================================

const SVG_CLOSE = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>`;
const SVG_SPEAK = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>`;
const SVG_STOP = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>`;
const SVG_LOADER = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M21 12a9 9 0 1 1-6.219-8.56"/></svg>`;
const SVG_COPY = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>`;
const SVG_REFRESH = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg>`;
const SVG_IMAGE = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>`;

function renderSpeakButtonHtml(state: 'loading' | 'playing' | 'idle'): string {
  if (state === 'loading') return `${SVG_LOADER}<span>Preparing voice…</span>`;
  if (state === 'playing') return `${SVG_STOP}<span>Stop Voice</span>`;
  return `${SVG_SPEAK}<span>Read Aloud</span>`;
}

function injectStyles(): void {
  if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    .nxocr-backdrop {
      position: fixed; inset: 0; z-index: 140;
      background: rgba(0, 0, 0, 0.72);
      display: flex; align-items: flex-end; justify-content: center;
      font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      color: #f4f4f5;
    }
    @media (min-width: 640px) {
      .nxocr-backdrop { align-items: center; padding: 16px; }
      .nxocr-sheet { border-radius: 20px !important; max-height: min(88dvh, 720px) !important; }
      .nxocr-handle { display: none !important; }
    }
    .nxocr-sheet {
      width: 100%; max-width: 560px; max-height: 90dvh;
      display: flex; flex-direction: column;
      background: #0c0c10; border: 1px solid rgba(255, 255, 255, 0.1);
      border-radius: 20px 20px 0 0; overflow: hidden; box-sizing: border-box;
    }
    .nxocr-handle {
      width: 36px; height: 4px; border-radius: 9999px;
      background: rgba(255, 255, 255, 0.18); margin: 10px auto 2px; flex-shrink: 0;
    }
    .nxocr-head {
      display: flex; align-items: center; justify-content: space-between; gap: 12px;
      padding: 8px 18px 12px; border-bottom: 1px solid rgba(255, 255, 255, 0.08);
    }
    .nxocr-title { font-size: 15px; font-weight: 700; color: #fafafa; letter-spacing: -0.01em; }
    .nxocr-sub { font-size: 11.5px; color: #8e8e98; margin-top: 2px; }
    .nxocr-close {
      width: 40px; height: 40px; border-radius: 11px; flex-shrink: 0;
      border: 0; background: rgba(255, 255, 255, 0.06); color: #a1a1aa;
      display: inline-flex; align-items: center; justify-content: center; cursor: pointer;
    }
    .nxocr-close:active { background: rgba(255, 255, 255, 0.14); color: #ffffff; }
    .nxocr-body {
      flex: 1; overflow-y: auto; padding: 14px 18px max(20px, env(safe-area-inset-bottom));
      display: flex; flex-direction: column; gap: 14px;
    }
    .nxocr-sec { display: flex; flex-direction: column; gap: 10px; }
    .nxocr-sec + .nxocr-sec {
      padding-top: 14px; border-top: 1px solid rgba(255, 255, 255, 0.07);
    }
    .nxocr-row { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
    .nxocr-btn {
      min-height: 44px; padding: 0 14px; border-radius: 12px;
      border: 1px solid rgba(255, 255, 255, 0.1); background: #16161c; color: #e4e4e7;
      font-size: 12.5px; font-weight: 600; cursor: pointer;
      display: inline-flex; align-items: center; justify-content: center; gap: 7px;
      transition: background 140ms ease, opacity 140ms ease, transform 120ms ease;
    }
    .nxocr-btn:active:not(:disabled) { transform: scale(0.98); background: #202028; }
    .nxocr-btn.is-cta,
    .nxocr-btn.is-play {
      background: #f4f4f5; border-color: #f4f4f5; color: #09090b; font-weight: 700;
    }
    .nxocr-btn.is-play.is-playing {
      background: #272730; border-color: rgba(255, 255, 255, 0.18); color: #fafafa;
    }
    .nxocr-btn:disabled { opacity: 0.42; cursor: not-allowed; }
    .nxocr-seg {
      display: flex; align-items: center; gap: 3px;
      background: #14141a; border: 1px solid rgba(255, 255, 255, 0.07);
      border-radius: 11px; padding: 3px;
    }
    .nxocr-seg-btn {
      flex: 1; min-height: 36px; padding: 0 10px; border-radius: 8px;
      border: 0; background: transparent; color: #8e8e98;
      font-size: 12px; font-weight: 600; cursor: pointer; white-space: nowrap;
      transition: background 140ms ease, color 140ms ease;
    }
    .nxocr-seg-btn.is-on { background: #272730; color: #ffffff; }
    .nxocr-split {
      display: flex; align-items: center; justify-content: space-between; gap: 12px;
      min-height: 40px; padding: 2px 0;
    }
    .nxocr-lbl { font-size: 13px; font-weight: 600; color: #f4f4f5; }
    .nxocr-hint { font-size: 11.5px; color: #71717a; margin-top: 2px; }
    .nxocr-switch {
      min-height: 34px; padding: 0 14px; border-radius: 9px;
      border: 1px solid rgba(255, 255, 255, 0.1); background: #16161c; color: #a1a1aa;
      font-size: 12px; font-weight: 600; cursor: pointer; white-space: nowrap;
    }
    .nxocr-switch.is-on {
      background: #f4f4f5; border-color: #f4f4f5; color: #09090b;
    }
    .nxocr-preview {
      max-height: 190px; width: 100%; object-fit: contain;
      border-radius: 12px; background: #070709; border: 1px solid rgba(255, 255, 255, 0.08);
    }
    .nxocr-text {
      width: 100%; min-height: 150px; max-height: 290px; resize: vertical;
      border-radius: 12px; border: 1px solid rgba(255, 255, 255, 0.08); background: #08080b;
      color: #f4f4f5; padding: 12px; font-size: 13.5px; line-height: 1.55;
      font-family: inherit; box-sizing: border-box; outline: none;
    }
    .nxocr-text:focus { border-color: rgba(255, 255, 255, 0.24); }
    .nxocr-status { font-size: 12px; color: #8e8e98; line-height: 1.4; }
    .nxocr-status.is-err { color: #fca5a5; }
  `;
  document.head.appendChild(style);
}

// =========================================================================
// IN-COMIC / IN-PAGE TEXT READER OVERLAY
// =========================================================================

const OCR_AUTONEXT_KEY = 'nexus_ocr_autonext_v1';

export interface ImageTextOverlayPage {
  title: string;
  subtitle?: string;
  cacheKey?: string;
  getImageSource: () => Promise<Blob | string>;
}

export async function openImageTextOverlay(opts: {
  title: string;
  subtitle?: string;
  getImageSource: () => Promise<Blob | string>;
  mode?: OcrMode;
  direction?: OcrDirection;
  cacheKey?: string;
  onToast?: (msg: string) => void;
  hasNextPage?: () => boolean;
  onNextPage?: () => Promise<ImageTextOverlayPage | null>;
  onClose?: () => void;
}): Promise<void> {
  if (typeof document === 'undefined') return;
  injectStyles();
  stopImageSpeech();
  document.getElementById(OVERLAY_ID)?.remove();

  const backdrop = document.createElement('div');
  backdrop.id = OVERLAY_ID;
  backdrop.className = 'nxocr-backdrop';
  const sheet = document.createElement('div');
  sheet.className = 'nxocr-sheet';
  backdrop.appendChild(sheet);

  let disposed = false;
  let ac = new AbortController();
  let nextTimer: number | null = null;
  let currentPage: ImageTextOverlayPage = {
    title: opts.title,
    subtitle: opts.subtitle,
    cacheKey: opts.cacheKey,
    getImageSource: opts.getImageSource,
  };
  let autoNext = (() => {
    try {
      const saved = localStorage.getItem(OCR_AUTONEXT_KEY);
      return saved === null ? true : saved === '1';
    } catch {
      return true;
    }
  })();

  const clearNextTimer = () => {
    if (nextTimer !== null) {
      window.clearTimeout(nextTimer);
      nextTimer = null;
    }
  };

  const closeOverlay = () => {
    if (disposed) return;
    disposed = true;
    clearNextTimer();
    ac.abort();
    stopImageSpeech();
    backdrop.remove();
    opts.onClose?.();
  };

  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) closeOverlay();
  });

  const canMultiPage = typeof opts.onNextPage === 'function';

  sheet.innerHTML = `
    <div class="nxocr-handle"></div>
    <div class="nxocr-head">
      <div style="min-width:0;flex:1;">
        <div class="nxocr-title" data-nxocr-title style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(currentPage.title)}</div>
        <div class="nxocr-sub" data-nxocr-sub>${esc(currentPage.subtitle || 'Reading text from image…')}</div>
      </div>
      <button type="button" class="nxocr-close" data-nxocr-close aria-label="Close">${SVG_CLOSE}</button>
    </div>
    <div class="nxocr-body">
      <div class="nxocr-row">
        <button type="button" class="nxocr-btn is-play" data-nxocr-speak style="flex:1;" disabled>${renderSpeakButtonHtml('idle')}</button>
        <button type="button" class="nxocr-btn" data-nxocr-copy disabled>${SVG_COPY}<span>Copy</span></button>
        <button type="button" class="nxocr-btn" data-nxocr-rescan disabled>${SVG_REFRESH}<span>Re-scan</span></button>
      </div>
      ${
        canMultiPage
          ? `<div class="nxocr-split">
              <div>
                <div class="nxocr-lbl">Auto-Next Page</div>
                <div class="nxocr-hint">Continue reading the next comic page aloud</div>
              </div>
              <button type="button" class="nxocr-switch ${autoNext ? 'is-on' : ''}" data-nxocr-autonext>${autoNext ? 'On' : 'Off'}</button>
            </div>`
          : ''
      }
      <div class="nxocr-status" data-nxocr-status>Scanning text on image…</div>
      <textarea class="nxocr-text" data-nxocr-out placeholder="Extracted text will appear here…"></textarea>
    </div>
  `;

  document.body.appendChild(backdrop);

  const titleEl = sheet.querySelector<HTMLElement>('[data-nxocr-title]')!;
  const subEl = sheet.querySelector<HTMLElement>('[data-nxocr-sub]')!;
  const speakBtn = sheet.querySelector<HTMLButtonElement>('[data-nxocr-speak]')!;
  const copyBtn = sheet.querySelector<HTMLButtonElement>('[data-nxocr-copy]')!;
  const rescanBtn = sheet.querySelector<HTMLButtonElement>('[data-nxocr-rescan]')!;
  const autoNextBtn = sheet.querySelector<HTMLButtonElement>('[data-nxocr-autonext]');
  const statusEl = sheet.querySelector<HTMLElement>('[data-nxocr-status]')!;
  const outEl = sheet.querySelector<HTMLTextAreaElement>('[data-nxocr-out]')!;

  sheet.querySelector('[data-nxocr-close]')?.addEventListener('click', closeOverlay);

  if (autoNextBtn) {
    autoNextBtn.addEventListener('click', () => {
      autoNext = !autoNext;
      autoNextBtn.classList.toggle('is-on', autoNext);
      autoNextBtn.textContent = autoNext ? 'On' : 'Off';
      try {
        localStorage.setItem(OCR_AUTONEXT_KEY, autoNext ? '1' : '0');
      } catch {}
    });
  }

  let isSpeaking = false;
  const syncSpeakUi = (state: 'loading' | 'playing' | 'idle', info?: string) => {
    if (disposed) return;
    isSpeaking = state !== 'idle';
    speakBtn.innerHTML = renderSpeakButtonHtml(state);
    speakBtn.classList.toggle('is-playing', state === 'playing');
    if (info) {
      statusEl.className = 'nxocr-status';
      statusEl.textContent = info;
    }
  };

  const advanceAndSpeak = async (blankStreak = 0): Promise<void> => {
    if (disposed || !autoNext || !opts.onNextPage) return;
    if (opts.hasNextPage && !opts.hasNextPage()) {
      statusEl.textContent = 'Finished reading all pages.';
      return;
    }
    statusEl.className = 'nxocr-status';
    statusEl.textContent = 'Turning to next page…';
    const nextPage = await opts.onNextPage();
    if (disposed) return;
    if (!nextPage) {
      statusEl.textContent = 'Finished reading all pages.';
      return;
    }
    currentPage = nextPage;
    titleEl.textContent = nextPage.title;
    subEl.textContent = nextPage.subtitle || 'Reading text from image…';

    const ok = await runScan(false);
    if (disposed) return;
    const textToRead = outEl.value.trim();
    if (ok && textToRead) {
      startSpeaking(textToRead);
    } else if (ok && !textToRead && blankStreak < 3 && autoNext && (!opts.hasNextPage || opts.hasNextPage())) {
      statusEl.textContent = 'No text on this page — skipping to next page…';
      clearNextTimer();
      nextTimer = window.setTimeout(() => {
        void advanceAndSpeak(blankStreak + 1);
      }, 650);
    }
  };

  const startSpeaking = (textToRead: string) => {
    clearNextTimer();
    speakExtractedText(textToRead, {
      onState: syncSpeakUi,
      onComplete: () => {
        if (disposed || !autoNext || !opts.onNextPage) return;
        if (opts.hasNextPage && !opts.hasNextPage()) {
          statusEl.textContent = 'Finished reading all pages.';
          return;
        }
        statusEl.textContent = 'Auto-advancing to next page…';
        clearNextTimer();
        nextTimer = window.setTimeout(() => {
          void advanceAndSpeak(0);
        }, 550);
      },
    });
  };

  speakBtn.addEventListener('click', () => {
    if (isSpeaking) {
      clearNextTimer();
      stopImageSpeech();
      syncSpeakUi('idle', 'Stopped');
      return;
    }
    const textToRead = outEl.value.trim();
    if (!textToRead) return;
    startSpeaking(textToRead);
  });

  copyBtn.addEventListener('click', async () => {
    const val = outEl.value.trim();
    if (!val) return;
    try {
      await navigator.clipboard.writeText(val);
      opts.onToast?.('Text copied to clipboard');
    } catch {
      outEl.select();
      opts.onToast?.('Select the text box to copy');
    }
  });

  const runScan = async (forceRescan: boolean): Promise<boolean> => {
    if (disposed) return false;
    ac.abort();
    ac = new AbortController();
    speakBtn.disabled = true;
    copyBtn.disabled = true;
    rescanBtn.disabled = true;
    statusEl.className = 'nxocr-status';
    statusEl.textContent = 'Scanning text from image…';

    try {
      const src = await currentPage.getImageSource();
      if (disposed) return false;
      const result = await extractTextFromImage(src, {
        mode: opts.mode || 'comic',
        direction: opts.direction || 'ltr',
        cacheKey: currentPage.cacheKey,
        signal: ac.signal,
        forceRescan,
        onProgress: (msg) => {
          if (!disposed) {
            statusEl.className = 'nxocr-status';
            statusEl.textContent = msg;
          }
        },
      });
      if (disposed) return false;

      outEl.value = result.text;
      rescanBtn.disabled = false;
      if (!result.text) {
        statusEl.textContent = 'No readable text found on this page.';
        return true;
      }
      speakBtn.disabled = false;
      copyBtn.disabled = false;
      const srcLabel =
        result.source === 'cache'
          ? 'Loaded from cache'
          : result.source === 'device-ocr'
            ? 'Read offline (on-device OCR)'
            : 'Read with AI Vision';
      statusEl.textContent = `${srcLabel} · ${result.text.length} chars ready`;
      return true;
    } catch (err) {
      if (disposed || (err instanceof DOMException && err.name === 'AbortError')) return false;
      rescanBtn.disabled = false;
      statusEl.className = 'nxocr-status is-err';
      statusEl.textContent = err instanceof Error ? err.message : 'Could not read text from this image.';
      return false;
    }
  };

  rescanBtn.addEventListener('click', () => {
    clearNextTimer();
    stopImageSpeech();
    syncSpeakUi('idle');
    void runScan(true);
  });

  await runScan(false);
}

// =========================================================================
// STANDALONE "IMAGE TEXT READER (OCR)" MODAL FOR ANY PHOTO / COMIC IMAGE
// =========================================================================

export function closeImageOcrModal(): void {
  stopImageSpeech();
  document.getElementById(MODAL_ID)?.remove();
}

export function openImageOcrModal(opts?: { onToast?: (msg: string) => void }): void {
  if (typeof document === 'undefined') return;
  injectStyles();
  closeImageOcrModal();

  const backdrop = document.createElement('div');
  backdrop.id = MODAL_ID;
  backdrop.className = 'nxocr-backdrop';
  const sheet = document.createElement('div');
  sheet.className = 'nxocr-sheet';
  backdrop.appendChild(sheet);

  let mode: OcrMode = 'comic';
  let direction: OcrDirection = 'ltr';
  let currentFile: File | null = null;
  let previewBlobUrl = '';
  let scanAc: AbortController | null = null;
  let isSpeaking = false;

  const cleanup = () => {
    scanAc?.abort();
    stopImageSpeech();
    if (previewBlobUrl) {
      try {
        URL.revokeObjectURL(previewBlobUrl);
      } catch {}
      previewBlobUrl = '';
    }
    backdrop.remove();
  };

  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) cleanup();
  });

  sheet.innerHTML = `
    <div class="nxocr-handle"></div>
    <div class="nxocr-head">
      <div>
        <div class="nxocr-title">Image Text Reader</div>
        <div class="nxocr-sub">Scan comic panels, screenshots &amp; photos to copy or listen</div>
      </div>
      <button type="button" class="nxocr-close" data-nxocr-close aria-label="Close">${SVG_CLOSE}</button>
    </div>
    <div class="nxocr-body">
      <div class="nxocr-sec">
        <button type="button" class="nxocr-btn is-cta" data-nxocr-pick style="width:100%;">${SVG_IMAGE}<span>Choose Image / Photo / Comic Page</span></button>
        <div class="nxocr-seg">
          <button type="button" class="nxocr-seg-btn is-on" data-nxocr-mode="comic">Comic Bubbles</button>
          <button type="button" class="nxocr-seg-btn" data-nxocr-mode="document">Document</button>
          <button type="button" class="nxocr-seg-btn" data-nxocr-dir>LTR →</button>
        </div>
      </div>
      <img class="nxocr-preview" data-nxocr-img style="display:none;" alt="Selected image preview" />
      <div class="nxocr-sec">
        <div class="nxocr-row">
          <button type="button" class="nxocr-btn is-play" data-nxocr-speak style="flex:1;" disabled>${renderSpeakButtonHtml('idle')}</button>
          <button type="button" class="nxocr-btn" data-nxocr-copy disabled>${SVG_COPY}<span>Copy</span></button>
          <button type="button" class="nxocr-btn" data-nxocr-scan disabled>${SVG_REFRESH}<span>Re-scan</span></button>
        </div>
        <div class="nxocr-status" data-nxocr-status>Pick an image to read its text aloud or copy it.</div>
        <textarea class="nxocr-text" data-nxocr-out placeholder="Extracted text will appear here…"></textarea>
      </div>
    </div>
  `;

  document.body.appendChild(backdrop);

  const imgEl = sheet.querySelector<HTMLImageElement>('[data-nxocr-img]')!;
  const speakBtn = sheet.querySelector<HTMLButtonElement>('[data-nxocr-speak]')!;
  const copyBtn = sheet.querySelector<HTMLButtonElement>('[data-nxocr-copy]')!;
  const scanBtn = sheet.querySelector<HTMLButtonElement>('[data-nxocr-scan]')!;
  const dirBtn = sheet.querySelector<HTMLButtonElement>('[data-nxocr-dir]')!;
  const statusEl = sheet.querySelector<HTMLElement>('[data-nxocr-status]')!;
  const outEl = sheet.querySelector<HTMLTextAreaElement>('[data-nxocr-out]')!;

  sheet.querySelector('[data-nxocr-close]')?.addEventListener('click', cleanup);

  const syncSpeakUi = (state: 'loading' | 'playing' | 'idle', info?: string) => {
    isSpeaking = state !== 'idle';
    speakBtn.innerHTML = renderSpeakButtonHtml(state);
    speakBtn.classList.toggle('is-playing', state === 'playing');
    if (info) {
      statusEl.className = 'nxocr-status';
      statusEl.textContent = info;
    }
  };

  const runFileScan = async (forceRescan = false) => {
    if (!currentFile) return;
    scanAc?.abort();
    scanAc = new AbortController();
    stopImageSpeech();
    syncSpeakUi('idle');
    speakBtn.disabled = true;
    copyBtn.disabled = true;
    scanBtn.disabled = true;
    statusEl.className = 'nxocr-status';
    statusEl.textContent = 'Scanning text on image…';

    try {
      const cacheKey = `img:${currentFile.name}:${currentFile.size}:${mode}:${direction}`;
      const res = await extractTextFromImage(currentFile, {
        mode,
        direction,
        cacheKey,
        signal: scanAc.signal,
        forceRescan,
        onProgress: (msg) => {
          statusEl.className = 'nxocr-status';
          statusEl.textContent = msg;
        },
      });
      scanBtn.disabled = false;
      outEl.value = res.text;
      if (!res.text) {
        statusEl.textContent = 'No readable text found in this image.';
        return;
      }
      speakBtn.disabled = false;
      copyBtn.disabled = false;
      statusEl.textContent =
        res.source === 'device-ocr'
          ? `Read offline (on-device OCR) · ${res.text.length} chars`
          : `Ready · ${res.text.length} chars extracted`;
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      scanBtn.disabled = false;
      statusEl.className = 'nxocr-status is-err';
      statusEl.textContent = err instanceof Error ? err.message : 'Failed to scan image.';
    }
  };

  sheet.querySelectorAll<HTMLButtonElement>('[data-nxocr-mode]').forEach((b) => {
    b.addEventListener('click', () => {
      mode = b.dataset.nxocrMode === 'document' ? 'document' : 'comic';
      sheet.querySelectorAll<HTMLButtonElement>('[data-nxocr-mode]').forEach((x) => {
        x.classList.toggle('is-on', x === b);
      });
      if (currentFile) void runFileScan(true);
    });
  });

  dirBtn.addEventListener('click', () => {
    direction = direction === 'rtl' ? 'ltr' : 'rtl';
    dirBtn.textContent = direction === 'rtl' ? '← Manga RTL' : 'LTR →';
    dirBtn.classList.toggle('is-on', direction === 'rtl');
    if (currentFile && mode === 'comic') void runFileScan(true);
  });

  sheet.querySelector('[data-nxocr-pick]')?.addEventListener('click', () => {
    const inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = 'image/*';
    inp.style.display = 'none';
    inp.addEventListener('change', () => {
      const f = inp.files && inp.files[0];
      inp.remove();
      if (!f) return;
      currentFile = f;
      if (previewBlobUrl) {
        try {
          URL.revokeObjectURL(previewBlobUrl);
        } catch {}
      }
      previewBlobUrl = URL.createObjectURL(f);
      imgEl.src = previewBlobUrl;
      imgEl.style.display = 'block';
      void runFileScan(false);
    });
    document.body.appendChild(inp);
    inp.click();
  });

  scanBtn.addEventListener('click', () => void runFileScan(true));

  speakBtn.addEventListener('click', () => {
    if (isSpeaking) {
      stopImageSpeech();
      syncSpeakUi('idle', 'Stopped');
      return;
    }
    const text = outEl.value.trim();
    if (text) speakExtractedText(text, { onState: syncSpeakUi });
  });

  copyBtn.addEventListener('click', async () => {
    const text = outEl.value.trim();
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      opts?.onToast?.('Copied text to clipboard');
    } catch {
      outEl.select();
      opts?.onToast?.('Select the text box to copy');
    }
  });
}
