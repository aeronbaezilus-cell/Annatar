/**
 * Image & Comic Text Reader (OCR) for NEXUS #1.
 *
 * Reads text inside images, screenshots, scanned PDF pages, and comic/manga panels:
 *  - Hybrid OCR: Uses Gemini Vision via `/api/ocr` when server is reachable
 *    (automatically routed through NEXUS server proxy even from offline HTML/APK),
 *    with automatic offline fallback to on-device Chromium `TextDetector` when available.
 *  - Local LRU cache (`nexus_ocr_cache_v1`) so already-scanned pages open/speak instantly.
 *  - Read-aloud via `/api/tts` natural narrator (using saved PDF voice persona) with
 *    clean offline fallback to device `window.speechSynthesis`.
 *
 * Zero backdrop-filter, zero window.alert/confirm/open.
 */

export type OcrMode = 'comic' | 'document';
export type OcrDirection = 'ltr' | 'rtl';

export interface OcrExtractOptions {
  mode?: OcrMode;
  direction?: OcrDirection;
  cacheKey?: string;
  signal?: AbortSignal;
  forceRescan?: boolean;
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

const memoryCache = new Map<string, CacheItem>();
let activeSpeechStop: (() => void) | null = null;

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
): Promise<{ base64: string; mimeType: string; bitmapOrCanvas?: ImageBitmap | HTMLCanvasElement; previewUrl: string; revokePreview: () => void }> {
  if (input instanceof HTMLCanvasElement) {
    const maxSide = 1480;
    const scale = Math.min(1, maxSide / Math.max(1, input.width, input.height));
    let target = input;
    if (scale < 0.98) {
      target = document.createElement('canvas');
      target.width = Math.max(1, Math.round(input.width * scale));
      target.height = Math.max(1, Math.round(input.height * scale));
      const ctx = target.getContext('2d');
      ctx?.drawImage(input, 0, 0, target.width, target.height);
    }
    const dataUrl = target.toDataURL('image/jpeg', 0.85);
    const base64 = dataUrl.split(',')[1] || '';
    if (target !== input) {
      target.width = 0;
      target.height = 0;
    }
    return {
      base64,
      mimeType: 'image/jpeg',
      bitmapOrCanvas: input,
      previewUrl: dataUrl,
      revokePreview: () => {},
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
    if (!Array.isArray(blocks) || blocks.length === 0) return '';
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
    return sorted
      .map((b) => String(b.rawValue || '').trim())
      .filter(Boolean)
      .join('\n');
  } catch {
    return null;
  }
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

    if (isOnline) {
      try {
        const timeoutAc = new AbortController();
        const timer = window.setTimeout(() => timeoutAc.abort(), 32000);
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
    } else {
      serverError = 'You appear to be offline';
    }

    // Fallback to on-device Chromium TextDetector if present
    const deviceText = await tryOnDeviceTextDetector(prepared.bitmapOrCanvas, direction);
    if (deviceText !== null) {
      const cleaned = deviceText.trim();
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

    throw new Error(
      serverError
        ? `${serverError}. Reading image text requires an internet connection & running NEXUS server.`
        : 'Reading text from images requires an internet connection & running NEXUS server.',
    );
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
    });
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

// =========================================================================
// SPEECH OUTPUT (Uses /api/tts natural voice when online, speechSynthesis offline)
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
}

export function speakExtractedText(
  text: string,
  opts?: {
    speed?: number;
    onState?: (state: 'loading' | 'playing' | 'idle', info?: string) => void;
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
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {}
    }
    if (activeSpeechStop === cleanup) activeSpeechStop = null;
  };
  activeSpeechStop = cleanup;

  const speakWithPhone = (notice?: string) => {
    if (stopped) return;
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      opts?.onState?.('idle', 'Speech synthesis is unavailable on this device.');
      cleanup();
      return;
    }
    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(clean);
      utter.rate = Math.min(2, Math.max(0.6, opts?.speed || 1));
      utter.onstart = () => {
        if (!stopped) opts?.onState?.('playing', notice || 'Speaking with device voice');
      };
      utter.onend = () => {
        if (!stopped) opts?.onState?.('idle');
        cleanup();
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

  const voice = getPreferredVoice();
  if (voice.useDeviceOnly || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
    speakWithPhone(typeof navigator !== 'undefined' && navigator.onLine === false ? 'Offline · using phone voice' : undefined);
    return cleanup;
  }

  opts?.onState?.('loading', 'Generating narrator voice…');

  void (async () => {
    const timer = window.setTimeout(() => ac.abort(), 28000);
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
        speakWithPhone('Server voice unavailable · using phone voice');
        return;
      }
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
        if (!stopped) opts?.onState?.('idle');
        cleanup();
      };
      audioEl.onerror = () => {
        if (!stopped) speakWithPhone('Audio format issue · using phone voice');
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
// STYLES
// =========================================================================

function injectStyles(): void {
  if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    .nxocr-backdrop {
      position: fixed; inset: 0; z-index: 140;
      background: rgba(5, 7, 11, 0.9);
      display: flex; align-items: flex-end; justify-content: center;
      font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      color: #f4f4f5;
    }
    @media (min-width: 640px) {
      .nxocr-backdrop { align-items: center; padding: 16px; }
      .nxocr-sheet { border-radius: 20px !important; max-height: min(88dvh, 720px) !important; }
    }
    .nxocr-sheet {
      width: 100%; max-width: 560px; max-height: 90dvh;
      display: flex; flex-direction: column;
      background: #0f131b; border: 1px solid #283247;
      border-radius: 20px 20px 0 0; overflow: hidden; box-sizing: border-box;
    }
    .nxocr-head {
      display: flex; align-items: center; justify-content: space-between; gap: 10px;
      padding: 13px 16px 11px; border-bottom: 1px solid #1e2536;
    }
    .nxocr-title { font-size: 15.5px; font-weight: 700; color: #fafafa; }
    .nxocr-sub { font-size: 11.5px; color: #94a3b8; margin-top: 2px; }
    .nxocr-close {
      width: 34px; height: 34px; border-radius: 9999px;
      border: 1px solid #2f384e; background: #181e2c; color: #e2e8f0;
      display: inline-flex; align-items: center; justify-content: center; cursor: pointer;
    }
    .nxocr-body {
      flex: 1; overflow-y: auto; padding: 14px 16px 20px;
      display: flex; flex-direction: column; gap: 11px;
    }
    .nxocr-card {
      border: 1px solid #242d40; background: #141a27;
      border-radius: 14px; padding: 12px; display: flex; flex-direction: column; gap: 9px;
    }
    .nxocr-row { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
    .nxocr-btn {
      min-height: 38px; padding: 0 13px; border-radius: 10px;
      border: 1px solid #303b54; background: #1b2232; color: #f1f5f9;
      font-size: 12.5px; font-weight: 600; cursor: pointer;
      display: inline-flex; align-items: center; justify-content: center; gap: 6px;
    }
    .nxocr-btn.is-primary { background: #0e7490; border-color: #22d3ee; color: #ffffff; }
    .nxocr-btn.is-play { background: #4c1d95; border-color: #8b5cf6; color: #f5f3ff; }
    .nxocr-btn:disabled { opacity: 0.55; cursor: not-allowed; }
    .nxocr-chip {
      min-height: 30px; padding: 0 10px; border-radius: 8px;
      border: 1px solid #2d374e; background: #171e2d; color: #cbd5e1;
      font-size: 11.5px; font-weight: 600; cursor: pointer;
    }
    .nxocr-chip.is-on { background: #155e75; border-color: #22d3ee; color: #ecfeff; }
    .nxocr-preview {
      max-height: 190px; width: 100%; object-fit: contain;
      border-radius: 10px; background: #080a10; border: 1px solid #222a3d;
    }
    .nxocr-text {
      width: 100%; min-height: 150px; max-height: 290px; resize: vertical;
      border-radius: 11px; border: 1px solid #2b344a; background: #0a0d14;
      color: #f4f4f5; padding: 11px; font-size: 13.5px; line-height: 1.5;
      font-family: inherit; box-sizing: border-box;
    }
    .nxocr-status { font-size: 11.5px; color: #94a3b8; line-height: 1.35; }
    .nxocr-status.is-err { color: #fca5a5; }
  `;
  document.head.appendChild(style);
}

// =========================================================================
// IN-COMIC / IN-PAGE TEXT READER OVERLAY
// =========================================================================

export async function openImageTextOverlay(opts: {
  title: string;
  subtitle?: string;
  getImageSource: () => Promise<Blob | string>;
  mode?: OcrMode;
  direction?: OcrDirection;
  cacheKey?: string;
  onToast?: (msg: string) => void;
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
  const ac = new AbortController();

  const closeOverlay = () => {
    disposed = true;
    ac.abort();
    stopImageSpeech();
    backdrop.remove();
  };

  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) closeOverlay();
  });

  sheet.innerHTML = `
    <div class="nxocr-head">
      <div style="min-width:0;flex:1;">
        <div class="nxocr-title" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(opts.title)}</div>
        <div class="nxocr-sub">${esc(opts.subtitle || 'Reading text from image…')}</div>
      </div>
      <button type="button" class="nxocr-close" data-nxocr-close aria-label="Close">✕</button>
    </div>
    <div class="nxocr-body">
      <div class="nxocr-row">
        <button type="button" class="nxocr-btn is-play" data-nxocr-speak disabled>🔊 Read Aloud</button>
        <button type="button" class="nxocr-btn" data-nxocr-copy disabled>Copy Text</button>
        <button type="button" class="nxocr-btn" data-nxocr-rescan disabled>Re-scan</button>
      </div>
      <div class="nxocr-status" data-nxocr-status>Scanning text on image…</div>
      <textarea class="nxocr-text" data-nxocr-out placeholder="Extracted text will appear here…"></textarea>
    </div>
  `;

  document.body.appendChild(backdrop);

  const speakBtn = sheet.querySelector<HTMLButtonElement>('[data-nxocr-speak]')!;
  const copyBtn = sheet.querySelector<HTMLButtonElement>('[data-nxocr-copy]')!;
  const rescanBtn = sheet.querySelector<HTMLButtonElement>('[data-nxocr-rescan]')!;
  const statusEl = sheet.querySelector<HTMLElement>('[data-nxocr-status]')!;
  const outEl = sheet.querySelector<HTMLTextAreaElement>('[data-nxocr-out]')!;

  sheet.querySelector('[data-nxocr-close]')?.addEventListener('click', closeOverlay);

  let isSpeaking = false;
  const syncSpeakUi = (state: 'loading' | 'playing' | 'idle', info?: string) => {
    if (disposed) return;
    isSpeaking = state !== 'idle';
    speakBtn.textContent =
      state === 'loading' ? '⏳ Loading voice…' : state === 'playing' ? '⏹ Stop Voice' : '🔊 Read Aloud';
    if (info) {
      statusEl.className = 'nxocr-status';
      statusEl.textContent = info;
    }
  };

  speakBtn.addEventListener('click', () => {
    if (isSpeaking) {
      stopImageSpeech();
      syncSpeakUi('idle', 'Stopped');
      return;
    }
    const textToRead = outEl.value.trim();
    if (!textToRead) return;
    speakExtractedText(textToRead, { onState: syncSpeakUi });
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

  const runScan = async (forceRescan: boolean) => {
    if (disposed) return;
    speakBtn.disabled = true;
    copyBtn.disabled = true;
    rescanBtn.disabled = true;
    statusEl.className = 'nxocr-status';
    statusEl.textContent = 'Scanning text from image…';

    try {
      const src = await opts.getImageSource();
      if (disposed) return;
      const result = await extractTextFromImage(src, {
        mode: opts.mode || 'comic',
        direction: opts.direction || 'ltr',
        cacheKey: opts.cacheKey,
        signal: ac.signal,
        forceRescan,
      });
      if (disposed) return;

      outEl.value = result.text;
      rescanBtn.disabled = false;
      if (!result.text) {
        statusEl.textContent = 'No readable text found on this page.';
        return;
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
    } catch (err) {
      if (disposed || (err instanceof DOMException && err.name === 'AbortError')) return;
      rescanBtn.disabled = false;
      statusEl.className = 'nxocr-status is-err';
      statusEl.textContent = err instanceof Error ? err.message : 'Could not read text from this image.';
    }
  };

  rescanBtn.addEventListener('click', () => {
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
    <div class="nxocr-head">
      <div>
        <div class="nxocr-title">Image Text Reader (OCR)</div>
        <div class="nxocr-sub">Scan comic panels, screenshots &amp; photos — copy or listen aloud</div>
      </div>
      <button type="button" class="nxocr-close" data-nxocr-close aria-label="Close">✕</button>
    </div>
    <div class="nxocr-body">
      <div class="nxocr-card">
        <div class="nxocr-row" style="justify-content:space-between;">
          <button type="button" class="nxocr-btn is-primary" data-nxocr-pick style="flex:1;">Choose Image / Photo / Comic Page</button>
        </div>
        <div class="nxocr-row">
          <button type="button" class="nxocr-chip is-on" data-nxocr-mode="comic">Comic / Manga Bubbles</button>
          <button type="button" class="nxocr-chip" data-nxocr-mode="document">Document / Note</button>
          <button type="button" class="nxocr-chip" data-nxocr-dir>LTR →</button>
        </div>
      </div>
      <img class="nxocr-preview" data-nxocr-img style="display:none;" alt="Selected image preview" />
      <div class="nxocr-card">
        <div class="nxocr-row">
          <button type="button" class="nxocr-btn is-play" data-nxocr-speak disabled>🔊 Read Aloud</button>
          <button type="button" class="nxocr-btn" data-nxocr-copy disabled>Copy Text</button>
          <button type="button" class="nxocr-btn" data-nxocr-scan disabled>Re-scan</button>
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
    speakBtn.textContent =
      state === 'loading' ? '⏳ Loading voice…' : state === 'playing' ? '⏹ Stop Voice' : '🔊 Read Aloud';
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
