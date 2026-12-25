/**
 * 100% Offline 4K Photo Capture (4 Frames) for NEXUS #1.
 * Captures 4 crisp full-resolution frames (up to 3840px 4K UHD) from any video
 * using low-RAM sequential seeking, small grid thumbnails, and on-demand Blob export.
 * Zero external dependencies and zero CSS backdrop-filter (smooth on Tecno Spark Go 1).
 */

import { saveBlobToDevice } from './nexusMediaSaver';

export interface Capture4kEntry {
  id: string;
  name: string;
  size: number;
  lastModified: number;
  mimeType?: string;
  extension?: string;
  folderPath?: string;
  nativePath?: string;
  nativeUrl?: string;
  durationSec?: number;
  file?: File;
}

export interface Capture4kDeps {
  getVideoEntries: () => Capture4kEntry[];
  getVideoDuration?: (id: string) => number;
  getVideoFile?: (entry: Capture4kEntry) => Promise<File | Blob | null>;
  onToast?: (msg: string) => void;
}

type ResPreset = '4k' | '2k' | '1080p' | 'orig';
type ImgFormat = 'png' | 'jpeg';
type SpreadMode = 'full' | '0.5' | '1' | '2';

interface CapturedSlot {
  index: number; // 0..3
  timeSec: number;
  width: number;
  height: number;
  format: ImgFormat;
  sizeBytes: number;
  file: File;
  objectUrl: string;
  thumbUrl: string;
}

const STYLE_ID = 'nexus-4kcap-styles';
const MODAL_ID = 'nexus-4kcap-modal';
const SLOT_COUNT = 4;

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatSec(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00.0';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  const d = Math.floor((sec - Math.floor(sec)) * 10);
  return `${m}:${String(s).padStart(2, '0')}.${d}`;
}

function stripExt(name: string): string {
  return name.replace(/\.[^.]+$/, '') || 'video';
}

function sanitizeFilename(name: string): string {
  return stripExt(name)
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60) || 'video';
}

function escHtml(s: string): string {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function computeTargetDims(
  srcW: number,
  srcH: number,
  preset: ResPreset,
): { width: number; height: number } {
  const safeW = Math.max(2, Math.round(srcW || 1280));
  const safeH = Math.max(2, Math.round(srcH || 720));
  if (preset === 'orig') {
    return {
      width: safeW % 2 === 0 ? safeW : safeW + 1,
      height: safeH % 2 === 0 ? safeH : safeH + 1,
    };
  }
  const longEdge = preset === '4k' ? 3840 : preset === '2k' ? 2560 : 1920;
  const maxSrc = Math.max(safeW, safeH);
  const scale = longEdge / maxSrc;
  const w = Math.max(2, Math.round((safeW * scale) / 2) * 2);
  const h = Math.max(2, Math.round((safeH * scale) / 2) * 2);
  return { width: w, height: h };
}

/**
 * Low-RAM rolling 3-row unsharp filter (~48 KB working buffer even at 4K 3840x2160).
 */
function applyLightSharpen(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  if (w < 4 || h < 4) return;
  const imgData = ctx.getImageData(0, 0, w, h);
  const data = imgData.data;
  const stride = w * 4;
  const prevRow = new Uint8ClampedArray(stride);
  const currRow = new Uint8ClampedArray(stride);
  const nextRow = new Uint8ClampedArray(stride);

  currRow.set(data.subarray(0, stride));
  nextRow.set(data.subarray(stride, stride * 2));

  const amount = 0.42;
  for (let y = 1; y < h - 1; y++) {
    prevRow.set(currRow);
    currRow.set(nextRow);
    nextRow.set(data.subarray((y + 1) * stride, (y + 2) * stride));
    const rowOff = y * stride;
    for (let x = 1; x < w - 1; x++) {
      const i = x * 4;
      const o = rowOff + i;
      for (let c = 0; c < 3; c++) {
        const center = currRow[i + c];
        const neighbors =
          currRow[i - 4 + c] +
          currRow[i + 4 + c] +
          prevRow[i + c] +
          nextRow[i + c];
        const sharp = center + amount * (center - neighbors * 0.25);
        data[o + c] = sharp < 0 ? 0 : sharp > 255 ? 255 : sharp;
      }
    }
  }
  ctx.putImageData(imgData, 0, 0);
}

function injectStyles(): void {
  if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    .n4k-backdrop {
      position: fixed;
      inset: 0;
      z-index: 96;
      background: rgba(5, 6, 10, 0.9);
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 12px;
      color: #f4f4f5;
      font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      box-sizing: border-box;
    }
    .n4k-panel {
      width: 100%;
      max-width: 580px;
      max-height: min(94dvh, 840px);
      display: flex;
      flex-direction: column;
      border-radius: 20px;
      border: 1px solid #2b2f3d;
      background: #12141b;
      overflow: hidden;
      box-sizing: border-box;
    }
    .n4k-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 13px 15px;
      border-bottom: 1px solid #222634;
      flex-shrink: 0;
    }
    .n4k-head-left {
      display: flex;
      align-items: center;
      gap: 10px;
      min-width: 0;
    }
    .n4k-badge-4k {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      min-width: 34px;
      height: 26px;
      padding: 0 7px;
      border-radius: 8px;
      background: #7c3aed;
      color: #ffffff;
      font-size: 11px;
      font-weight: 800;
      letter-spacing: 0.04em;
      flex-shrink: 0;
    }
    .n4k-title {
      font-size: 15px;
      font-weight: 700;
      color: #fafafa;
      line-height: 1.2;
    }
    .n4k-sub {
      font-size: 11.5px;
      color: #a1a1aa;
      margin-top: 1px;
    }
    .n4k-close {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 36px;
      height: 36px;
      border-radius: 9999px;
      border: 1px solid #2f3342;
      background: #1c1f29;
      color: #e4e4e7;
      cursor: pointer;
      flex-shrink: 0;
    }
    .n4k-close:hover { background: #272b39; }
    .n4k-body {
      flex: 1;
      overflow-y: auto;
      padding: 14px 15px 18px;
      display: flex;
      flex-direction: column;
      gap: 12px;
    }
    .n4k-sec-label {
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 0.06em;
      text-transform: uppercase;
      color: #a1a1aa;
      margin-bottom: 4px;
    }
    .n4k-row-between {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      flex-wrap: wrap;
    }
    .n4k-btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
      min-height: 38px;
      padding: 0 13px;
      border-radius: 11px;
      border: 1px solid #303546;
      background: #1b1e28;
      color: #f4f4f5;
      font-size: 12.5px;
      font-weight: 600;
      cursor: pointer;
      touch-action: manipulation;
    }
    .n4k-btn:hover:not(:disabled) { background: #252936; }
    .n4k-btn:disabled { opacity: 0.45; cursor: default; }
    .n4k-btn-primary {
      background: #7c3aed;
      border-color: #8b5cf6;
      color: #ffffff;
    }
    .n4k-btn-primary:hover:not(:disabled) { background: #6d28d9; }
    .n4k-btn-sm {
      min-height: 31px;
      padding: 0 9px;
      font-size: 11.5px;
      border-radius: 9px;
    }
    .n4k-list {
      display: flex;
      flex-direction: column;
      gap: 6px;
      max-height: 300px;
      overflow-y: auto;
    }
    .n4k-vid-item {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      width: 100%;
      padding: 10px 12px;
      border-radius: 12px;
      border: 1px solid #262a37;
      background: #171a23;
      color: #f4f4f5;
      text-align: left;
      cursor: pointer;
    }
    .n4k-vid-item:hover { border-color: #6d28d9; background: #1c202b; }
    .n4k-vid-name {
      font-size: 13px;
      font-weight: 600;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .n4k-vid-meta {
      font-size: 11.5px;
      color: #a1a1aa;
      margin-top: 2px;
    }
    .n4k-preview-wrap {
      border-radius: 14px;
      overflow: hidden;
      background: #090a0f;
      border: 1px solid #262a37;
    }
    .n4k-video {
      display: block;
      width: 100%;
      max-height: 220px;
      background: #000000;
    }
    .n4k-chips {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
    }
    .n4k-chip {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      min-height: 32px;
      padding: 0 11px;
      border-radius: 9999px;
      border: 1px solid #2f3444;
      background: #181b24;
      color: #d4d4d8;
      font-size: 12px;
      font-weight: 500;
      cursor: pointer;
      touch-action: manipulation;
    }
    .n4k-chip.is-active {
      background: #6d28d9;
      border-color: #a78bfa;
      color: #ffffff;
    }
    .n4k-card {
      padding: 10px 12px;
      border-radius: 14px;
      border: 1px solid #262a37;
      background: #161922;
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .n4k-progress {
      height: 8px;
      border-radius: 9999px;
      background: #232735;
      overflow: hidden;
    }
    .n4k-progress-fill {
      height: 100%;
      background: #8b5cf6;
      transition: width 120ms ease;
    }
    .n4k-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 8px;
    }
    .n4k-slot {
      border-radius: 12px;
      border: 1px solid #2a2f3e;
      background: #0e1017;
      overflow: hidden;
      display: flex;
      flex-direction: column;
    }
    .n4k-slot-img-wrap {
      position: relative;
      aspect-ratio: 16 / 9;
      background: #090a0f;
      display: flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      overflow: hidden;
    }
    .n4k-slot-img-wrap img {
      width: 100%;
      height: 100%;
      object-fit: cover;
      display: block;
    }
    .n4k-slot-num {
      position: absolute;
      top: 6px;
      left: 6px;
      padding: 2px 6px;
      border-radius: 6px;
      background: rgba(10, 12, 18, 0.85);
      border: 1px solid rgba(255, 255, 255, 0.16);
      color: #fafafa;
      font-size: 10.5px;
      font-weight: 700;
      font-variant-numeric: tabular-nums;
    }
    .n4k-slot-time {
      position: absolute;
      bottom: 6px;
      right: 6px;
      padding: 2px 6px;
      border-radius: 6px;
      background: rgba(10, 12, 18, 0.85);
      color: #e4e4e7;
      font-size: 10.5px;
      font-variant-numeric: tabular-nums;
    }
    .n4k-slot-empty {
      font-size: 11.5px;
      color: #71717a;
      text-align: center;
      padding: 8px;
    }
    .n4k-slot-foot {
      padding: 6px 8px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 4px;
      border-top: 1px solid #1f2330;
      background: #141720;
    }
    .n4k-slot-meta {
      font-size: 10.5px;
      color: #a1a1aa;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .n4k-err {
      padding: 9px 11px;
      border-radius: 10px;
      border: 1px solid rgba(248, 113, 113, 0.35);
      background: rgba(127, 29, 29, 0.25);
      color: #fca5a5;
      font-size: 12px;
    }
    .n4k-lightbox {
      position: fixed;
      inset: 0;
      z-index: 98;
      background: rgba(4, 5, 8, 0.96);
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      padding: 16px;
      gap: 12px;
      box-sizing: border-box;
    }
    .n4k-lightbox img {
      max-width: 100%;
      max-height: 76dvh;
      object-fit: contain;
      border-radius: 12px;
      border: 1px solid #2b2f3d;
      background: #000000;
    }
    html[data-nx-hud="on"] .n4k-panel {
      border-color: rgba(34, 211, 238, 0.42);
      background: #090d14;
    }
    html[data-nx-hud="on"] .n4k-badge-4k,
    html[data-nx-hud="on"] .n4k-btn-primary,
    html[data-nx-hud="on"] .n4k-chip.is-active {
      background: #0891b2;
      border-color: #22d3ee;
      color: #ffffff;
    }
    html[data-nx-hud="on"] .n4k-progress-fill {
      background: #22d3ee;
    }
    html[data-nx-hud="on"] .n4k-slot-num {
      border-color: rgba(34, 211, 238, 0.5);
      color: #a5f3fc;
    }
    html[data-nx-bg="oled"] .n4k-backdrop,
    html[data-nx-bg="oled-hc"] .n4k-backdrop {
      background: rgba(0, 0, 0, 0.96);
    }
    html[data-nx-bg="oled"] .n4k-panel,
    html[data-nx-bg="oled-hc"] .n4k-panel,
    html[data-nx-bg="oled"] .n4k-card,
    html[data-nx-bg="oled-hc"] .n4k-card,
    html[data-nx-bg="oled"] .n4k-slot,
    html[data-nx-bg="oled-hc"] .n4k-slot,
    html[data-nx-bg="oled"] .n4k-vid-item,
    html[data-nx-bg="oled-hc"] .n4k-vid-item,
    html[data-nx-bg="oled"] .n4k-lightbox,
    html[data-nx-bg="oled-hc"] .n4k-lightbox {
      background: #000000;
      border-color: #27272a;
    }
  `;
  document.head.appendChild(style);
}

async function resolveVideoUrl(
  entry: Capture4kEntry,
  deps: Capture4kDeps,
): Promise<{ url: string; revoke: boolean }> {
  if (entry.file) {
    return { url: URL.createObjectURL(entry.file), revoke: true };
  }
  if (deps.getVideoFile) {
    try {
      const f = await deps.getVideoFile(entry);
      if (f) return { url: URL.createObjectURL(f), revoke: true };
    } catch {
      // fall through
    }
  }
  if (entry.nativeUrl) return { url: entry.nativeUrl, revoke: false };
  if (entry.nativePath) {
    const cap = (window as unknown as { Capacitor?: { convertFileSrc?: (p: string) => string } }).Capacitor;
    if (cap && typeof cap.convertFileSrc === 'function') {
      return { url: cap.convertFileSrc(entry.nativePath), revoke: false };
    }
  }
  throw new Error('Could not load video file from storage.');
}

function seekVideo(video: HTMLVideoElement, timeSec: number): Promise<void> {
  return new Promise((resolve) => {
    const target = Math.max(0, Math.min(Math.max(0, (video.duration || 0) - 0.05), timeSec));
    if (Math.abs((video.currentTime || 0) - target) < 0.015 && video.readyState >= 2) {
      resolve();
      return;
    }
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      video.removeEventListener('seeked', finish);
      window.clearTimeout(timer);
      resolve();
    };
    const timer = window.setTimeout(finish, 4500);
    video.addEventListener('seeked', finish, { once: true });
    try {
      video.currentTime = target;
    } catch {
      finish();
    }
  });
}

function canvasToBlobAsync(
  canvas: HTMLCanvasElement,
  format: ImgFormat,
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const mime = format === 'png' ? 'image/png' : 'image/jpeg';
    const quality = format === 'jpeg' ? 0.95 : undefined;
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('Could not encode 4K frame image.'));
      },
      mime,
      quality,
    );
  });
}

async function savePhotoFile(
  file: File,
  onToast?: (m: string) => void,
): Promise<boolean> {
  const res = await saveBlobToDevice(file, file.name, {
    target: 'gallery',
    subfolder: 'NEXUS Media',
    mimeType: file.type || (file.name.endsWith('.png') ? 'image/png' : 'image/jpeg'),
  });
  if (res.ok) {
    onToast?.(
      res.nativeSaved
        ? `Saved ${file.name} to ${res.locationLabel}`
        : `Saved ${file.name}`,
    );
    return true;
  }
  if (!res.cancelled) {
    onToast?.(res.error || `Could not save ${file.name}`);
  }
  return false;
}

async function shareFileIfPossible(file: File, onToast?: (m: string) => void): Promise<boolean> {
  try {
    const nav = navigator as Navigator & {
      canShare?: (data: { files?: File[] }) => boolean;
    };
    if (nav.share && (!nav.canShare || nav.canShare({ files: [file] }))) {
      await nav.share({ files: [file], title: file.name });
      return true;
    }
  } catch (err) {
    if ((err as DOMException)?.name === 'AbortError') return true;
  }
  onToast?.('Share is not available on this device — use Save instead.');
  return false;
}

export function close4kCaptureModal(): void {
  const existing = document.getElementById(MODAL_ID);
  if (existing) {
    existing.dispatchEvent(new CustomEvent('n4k:cleanup'));
    existing.remove();
  }
  const lb = document.getElementById(`${MODAL_ID}-lightbox`);
  if (lb) lb.remove();
}

export function open4kCaptureModal(
  deps: Capture4kDeps,
  initialEntry?: Capture4kEntry | null,
): void {
  if (typeof document === 'undefined') return;
  close4kCaptureModal();
  injectStyles();

  const backdrop = document.createElement('div');
  backdrop.id = MODAL_ID;
  backdrop.className = 'n4k-backdrop';
  const panel = document.createElement('div');
  panel.className = 'n4k-panel';
  backdrop.appendChild(panel);

  let selected: Capture4kEntry | null = initialEntry || null;
  let sourceUrl = '';
  let sourceRevoke = false;
  let duration = 0;
  let srcWidth = 0;
  let srcHeight = 0;
  let preset: ResPreset = '4k';
  let format: ImgFormat = 'png';
  let spread: SpreadMode = 'full';
  let sharpen = false;
  let busy = false;
  let cancelled = false;
  let progressPct = 0;
  let progressMsg = '';
  let errorMsg = '';
  let previewVideoEl: HTMLVideoElement | null = null;
  const slots: Array<CapturedSlot | null> = [null, null, null, null];

  const revokeSlot = (idx: number) => {
    const s = slots[idx];
    if (s) {
      try { URL.revokeObjectURL(s.objectUrl); } catch { /* ignore */ }
      try { URL.revokeObjectURL(s.thumbUrl); } catch { /* ignore */ }
      slots[idx] = null;
    }
  };
  const revokeAllSlots = () => {
    for (let i = 0; i < SLOT_COUNT; i++) revokeSlot(i);
  };
  const revokeSource = () => {
    if (sourceUrl && sourceRevoke) {
      try { URL.revokeObjectURL(sourceUrl); } catch { /* ignore */ }
    }
    sourceUrl = '';
    sourceRevoke = false;
  };

  backdrop.addEventListener('n4k:cleanup', () => {
    cancelled = true;
    revokeAllSlots();
    revokeSource();
  });
  backdrop.addEventListener('click', (ev) => {
    if (ev.target === backdrop && !busy) close4kCaptureModal();
  });

  const openLightbox = (slot: CapturedSlot) => {
    const old = document.getElementById(`${MODAL_ID}-lightbox`);
    if (old) old.remove();
    const lb = document.createElement('div');
    lb.id = `${MODAL_ID}-lightbox`;
    lb.className = 'n4k-lightbox';
    lb.innerHTML = `
      <img src="${slot.objectUrl}" alt="Frame #${slot.index + 1}" />
      <div class="n4k-sub" style="text-align:center;color:#e4e4e7;">
        Frame #${slot.index + 1} · ${slot.width}×${slot.height} · ${formatSec(slot.timeSec)} · ${slot.format.toUpperCase()} · ${formatSize(slot.sizeBytes)}
      </div>
      <div class="n4k-row-between" style="justify-content:center;">
        <button type="button" class="n4k-btn n4k-btn-primary" data-lb-save>Save Photo</button>
        <button type="button" class="n4k-btn" data-lb-share>Share</button>
        <button type="button" class="n4k-btn" data-lb-close>Close</button>
      </div>
    `;
    lb.addEventListener('click', (ev) => {
      if (ev.target === lb) lb.remove();
    });
    lb.querySelector('[data-lb-close]')?.addEventListener('click', () => lb.remove());
    lb.querySelector('[data-lb-save]')?.addEventListener('click', () => {
      void savePhotoFile(slot.file, deps.onToast);
    });
    lb.querySelector('[data-lb-share]')?.addEventListener('click', () => {
      void shareFileIfPossible(slot.file, deps.onToast);
    });
    document.body.appendChild(lb);
  };

  const captureFromVideoElement = async (
    vid: HTMLVideoElement,
    slotIndex: number,
    timeSec: number,
  ): Promise<CapturedSlot> => {
    const rawW = vid.videoWidth || srcWidth || 1280;
    const rawH = vid.videoHeight || srcHeight || 720;
    const { width, height } = computeTargetDims(rawW, rawH, preset);

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('Canvas 2D is unavailable.');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(vid, 0, 0, width, height);

    if (sharpen) {
      applyLightSharpen(ctx, width, height);
    }

    const blob = await canvasToBlobAsync(canvas, format);
    const ext = format === 'png' ? 'png' : 'jpg';
    const base = sanitizeFilename(selected?.name || 'video');
    const file = new File(
      [blob],
      `${base}_${preset}_frame${slotIndex + 1}.${ext}`,
      { type: format === 'png' ? 'image/png' : 'image/jpeg' },
    );

    // Small thumbnail for the 2x2 grid to keep RAM low on Tecno Spark Go 1
    const thumbW = 480;
    const thumbH = Math.max(2, Math.round((height / width) * thumbW));
    const tCanvas = document.createElement('canvas');
    tCanvas.width = thumbW;
    tCanvas.height = thumbH;
    const tCtx = tCanvas.getContext('2d', { alpha: false });
    if (tCtx) {
      tCtx.imageSmoothingEnabled = true;
      tCtx.imageSmoothingQuality = 'high';
      tCtx.drawImage(canvas, 0, 0, thumbW, thumbH);
    }
    const thumbBlob = await canvasToBlobAsync(tCanvas, 'jpeg');

    // Release large canvas backing stores immediately
    canvas.width = 0;
    canvas.height = 0;
    tCanvas.width = 0;
    tCanvas.height = 0;

    return {
      index: slotIndex,
      timeSec,
      width,
      height,
      format,
      sizeBytes: blob.size,
      file,
      objectUrl: URL.createObjectURL(blob),
      thumbUrl: URL.createObjectURL(thumbBlob),
    };
  };

  const loadSelectedVideo = async (entry: Capture4kEntry) => {
    selected = entry;
    errorMsg = '';
    revokeAllSlots();
    revokeSource();
    srcWidth = 0;
    srcHeight = 0;
    render();
    try {
      const resolved = await resolveVideoUrl(entry, deps);
      sourceUrl = resolved.url;
      sourceRevoke = resolved.revoke;
      duration = entry.durationSec || deps.getVideoDuration?.(entry.id) || 0;
      render();
    } catch (e) {
      errorMsg = e instanceof Error ? e.message : 'Unable to open video.';
      render();
    }
  };

  const captureSingleSlot = async (slotIndex: number) => {
    if (!previewVideoEl || !selected || busy) return;
    if (previewVideoEl.readyState < 2) {
      errorMsg = 'Wait a moment for the video preview to load.';
      render();
      return;
    }
    errorMsg = '';
    busy = true;
    progressPct = 40;
    progressMsg = `Capturing frame #${slotIndex + 1} (${preset.toUpperCase()})…`;
    render();
    try {
      const t = previewVideoEl.currentTime || 0;
      const cap = await captureFromVideoElement(previewVideoEl, slotIndex, t);
      revokeSlot(slotIndex);
      slots[slotIndex] = cap;
      deps.onToast?.(`Captured frame #${slotIndex + 1} (${cap.width}×${cap.height})`);
    } catch (e) {
      errorMsg = e instanceof Error ? e.message : 'Frame capture failed.';
    } finally {
      busy = false;
      progressPct = 0;
      progressMsg = '';
      render();
    }
  };

  const captureAll4Frames = async () => {
    if (!sourceUrl || !selected || busy) return;
    errorMsg = '';
    busy = true;
    cancelled = false;
    progressPct = 5;
    progressMsg = 'Preparing video for 4-frame capture…';
    const curStart = previewVideoEl?.currentTime || 0;
    render();

    const hiddenVid = document.createElement('video');
    hiddenVid.muted = true;
    hiddenVid.playsInline = true;
    hiddenVid.crossOrigin = 'anonymous';
    hiddenVid.preload = 'auto';
    hiddenVid.src = sourceUrl;

    try {
      await new Promise<void>((resolve, reject) => {
        const timer = window.setTimeout(() => reject(new Error('Timed out loading video.')), 12000);
        hiddenVid.addEventListener(
          'loadedmetadata',
          () => {
            window.clearTimeout(timer);
            resolve();
          },
          { once: true },
        );
        hiddenVid.addEventListener(
          'error',
          () => {
            window.clearTimeout(timer);
            reject(new Error('Video codec cannot be decoded for frame capture.'));
          },
          { once: true },
        );
      });

      const dur = hiddenVid.duration || duration || 10;
      duration = dur;
      srcWidth = hiddenVid.videoWidth || srcWidth;
      srcHeight = hiddenVid.videoHeight || srcHeight;

      const times: number[] = [];
      if (spread === 'full') {
        const fracs = [0.15, 0.38, 0.62, 0.85];
        for (const f of fracs) times.push(Math.max(0, Math.min(dur - 0.1, dur * f)));
      } else {
        const step = Number(spread) || 1;
        for (let i = 0; i < SLOT_COUNT; i++) {
          times.push(Math.max(0, Math.min(dur - 0.08, curStart + i * step)));
        }
      }

      revokeAllSlots();
      for (let i = 0; i < SLOT_COUNT; i++) {
        if (cancelled) break;
        progressPct = Math.round(((i + 0.3) / SLOT_COUNT) * 100);
        progressMsg = `Capturing photo ${i + 1} of 4 at ${formatSec(times[i])}…`;
        render();

        await seekVideo(hiddenVid, times[i]);
        // Give hardware decoder one frame paint tick
        await new Promise((r) => window.setTimeout(r, 80));
        if (cancelled) break;

        const cap = await captureFromVideoElement(hiddenVid, i, times[i]);
        slots[i] = cap;
        progressPct = Math.round(((i + 1) / SLOT_COUNT) * 100);
        progressMsg = `Captured ${i + 1} of 4 photos (${cap.width}×${cap.height})`;
        render();
        await new Promise((r) => window.setTimeout(r, 30));
      }

      if (!cancelled) {
        deps.onToast?.('Captured 4 crisp photos ready to save!');
      }
    } catch (e) {
      errorMsg = e instanceof Error ? e.message : 'Failed to capture 4 frames.';
    } finally {
      try {
        hiddenVid.pause();
        hiddenVid.removeAttribute('src');
        hiddenVid.load();
      } catch {
        // ignore
      }
      busy = false;
      progressPct = 0;
      progressMsg = '';
      render();
    }
  };

  const saveAll4 = async () => {
    const ready = slots.filter((s): s is CapturedSlot => !!s);
    if (ready.length === 0) return;
    let saved = 0;
    let lastLoc = '';
    let lastErr = '';
    let cancelledAny = false;
    for (let i = 0; i < ready.length; i++) {
      const res = await saveBlobToDevice(ready[i].file, ready[i].file.name, {
        target: 'gallery',
        subfolder: 'NEXUS Media',
        mimeType: ready[i].file.type,
      });
      if (res.ok) {
        saved++;
        lastLoc = res.locationLabel;
      } else if (res.cancelled) {
        cancelledAny = true;
        break;
      } else if (res.error) {
        lastErr = res.error;
      }
      if (!res.nativeSaved && i < ready.length - 1) {
        await new Promise((r) => window.setTimeout(r, 320));
      }
    }
    if (saved > 0) {
      deps.onToast?.(
        lastLoc && lastLoc !== 'Downloads'
          ? `Saved ${saved} photos to ${lastLoc}`
          : `Saved ${saved} photo${saved === 1 ? '' : 's'}!`,
      );
    } else if (!cancelledAny) {
      deps.onToast?.(lastErr || 'Could not save photos to device.');
    }
  };

  const saveCollage4k = async () => {
    const ready = slots.filter((s): s is CapturedSlot => !!s);
    if (ready.length === 0) return;
    try {
      const sample = ready[0];
      const outW = sample.width >= sample.height ? computeTargetDims(sample.width, sample.height, preset).width : 2160;
      const outH = Math.round((outW * sample.height) / sample.width / 2) * 2;
      const gap = Math.max(8, Math.round(outW * 0.004));
      const cellW = Math.floor((outW - gap * 3) / 2);
      const cellH = Math.floor((outH - gap * 3) / 2);

      const canvas = document.createElement('canvas');
      canvas.width = outW;
      canvas.height = outH;
      const ctx = canvas.getContext('2d', { alpha: false });
      if (!ctx) throw new Error('Canvas unavailable.');
      ctx.fillStyle = '#08090d';
      ctx.fillRect(0, 0, outW, outH);

      for (let i = 0; i < SLOT_COUNT; i++) {
        const s = slots[i];
        if (!s) continue;
        const img = await new Promise<HTMLImageElement>((resolve, reject) => {
          const el = new Image();
          el.onload = () => resolve(el);
          el.onerror = () => reject(new Error('Failed to load frame for collage.'));
          el.src = s.objectUrl;
        });
        const col = i % 2;
        const row = Math.floor(i / 2);
        const dx = gap + col * (cellW + gap);
        const dy = gap + row * (cellH + gap);
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, dx, dy, cellW, cellH);
      }

      const fmtMime = format === 'png' ? 'image/png' : 'image/jpeg';
      const blob = await canvasToBlobAsync(canvas, format === 'png' ? 'png' : 'jpeg');
      canvas.width = 0;
      canvas.height = 0;
      const ext = format === 'png' ? 'png' : 'jpg';
      const base = sanitizeFilename(selected?.name || 'video');
      const gridName = `${base}_${preset}_4frame_grid.${ext}`;
      const res = await saveBlobToDevice(blob, gridName, {
        target: 'gallery',
        subfolder: 'NEXUS Media',
        mimeType: fmtMime,
      });
      if (res.ok) {
        deps.onToast?.(
          res.nativeSaved
            ? `Saved 4-frame grid (${outW}×${outH}) to ${res.locationLabel}`
            : `Saved 4-frame grid (${outW}×${outH})`,
        );
      } else {
        deps.onToast?.(res.error || 'Could not save grid.');
      }
    } catch (e) {
      deps.onToast?.(e instanceof Error ? e.message : 'Could not build collage.');
    }
  };

  const render = () => {
    const capturedCount = slots.filter(Boolean).length;
    const savedPrevTime = previewVideoEl?.currentTime || 0;

    if (!selected) {
      const vids = deps.getVideoEntries();
      panel.innerHTML = `
        <div class="n4k-head">
          <div class="n4k-head-left">
            <span class="n4k-badge-4k">4K</span>
            <div>
              <div class="n4k-title">4K Photo Capture</div>
              <div class="n4k-sub">Capture 4 high-resolution photos from any video</div>
            </div>
          </div>
          <button type="button" class="n4k-close" data-n4k-close aria-label="Close">✕</button>
        </div>
        <div class="n4k-body">
          <div class="n4k-row-between">
            <span class="n4k-sec-label" style="margin:0;">Pick a Video</span>
            <button type="button" class="n4k-btn n4k-btn-sm" data-n4k-pick-file>Choose from Device</button>
          </div>
          ${errorMsg ? `<div class="n4k-err">${escHtml(errorMsg)}</div>` : ''}
          ${
            vids.length === 0
              ? `<div class="n4k-card" style="text-align:center;color:#a1a1aa;font-size:12.5px;">No library videos yet. Tap <strong>Choose from Device</strong> above to capture 4K photos from any video file.</div>`
              : `<div class="n4k-list">
                  ${vids
                    .map((v) => {
                      const d = v.durationSec || deps.getVideoDuration?.(v.id) || 0;
                      return `
                        <button type="button" class="n4k-vid-item" data-n4k-vid="${escHtml(v.id)}">
                          <div style="min-width:0;flex:1;">
                            <div class="n4k-vid-name">${escHtml(v.name)}</div>
                            <div class="n4k-vid-meta">${[d > 0 ? formatSec(d) : '', v.size > 0 ? formatSize(v.size) : ''].filter(Boolean).join(' · ') || 'Video file'}</div>
                          </div>
                          <span class="n4k-badge-4k" style="background:#1f2332;border:1px solid #303546;">4×</span>
                        </button>
                      `;
                    })
                    .join('')}
                </div>`
          }
        </div>
      `;

      panel.querySelector('[data-n4k-close]')?.addEventListener('click', close4kCaptureModal);
      panel.querySelector('[data-n4k-pick-file]')?.addEventListener('click', () => {
        const inp = document.createElement('input');
        inp.type = 'file';
        inp.accept = 'video/*';
        inp.onchange = () => {
          const f = inp.files?.[0];
          if (!f) return;
          void loadSelectedVideo({
            id: `local:${Date.now()}`,
            name: f.name,
            size: f.size,
            lastModified: f.lastModified,
            mimeType: f.type,
            file: f,
          });
        };
        inp.click();
      });
      panel.querySelectorAll('[data-n4k-vid]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const id = (btn as HTMLElement).dataset.n4kVid;
          const found = vids.find((x) => x.id === id);
          if (found) void loadSelectedVideo(found);
        });
      });
      return;
    }

    const outDims = srcWidth > 0 && srcHeight > 0 ? computeTargetDims(srcWidth, srcHeight, preset) : null;
    const resLabel = outDims ? `${outDims.width}×${outDims.height}` : preset.toUpperCase();

    panel.innerHTML = `
      <div class="n4k-head">
        <div class="n4k-head-left">
          <span class="n4k-badge-4k">4K</span>
          <div style="min-width:0;">
            <div class="n4k-title">4K Photo Capture</div>
            <div class="n4k-sub" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:340px;">${escHtml(selected.name)}</div>
          </div>
        </div>
        <div style="display:flex;align-items:center;gap:6px;">
          <button type="button" class="n4k-btn n4k-btn-sm" data-n4k-change ${busy ? 'disabled' : ''}>Change</button>
          <button type="button" class="n4k-close" data-n4k-close ${busy ? 'disabled' : ''} aria-label="Close">✕</button>
        </div>
      </div>
      <div class="n4k-body">
        ${errorMsg ? `<div class="n4k-err">${escHtml(errorMsg)}</div>` : ''}

        ${
          sourceUrl
            ? `<div class="n4k-preview-wrap">
                 <video class="n4k-video" data-n4k-preview src="${escHtml(sourceUrl)}" controls playsinline preload="metadata"></video>
               </div>`
            : `<div class="n4k-card" style="text-align:center;color:#a1a1aa;font-size:12.5px;">Loading video preview…</div>`
        }

        <div class="n4k-card">
          <div class="n4k-row-between">
            <span class="n4k-sec-label" style="margin:0;">Resolution</span>
            <span style="font-size:11.5px;color:#c4b5fd;font-variant-numeric:tabular-nums;">${escHtml(resLabel)}</span>
          </div>
          <div class="n4k-chips">
            <button type="button" class="n4k-chip ${preset === '4k' ? 'is-active' : ''}" data-n4k-res="4k" ${busy ? 'disabled' : ''}>4K UHD</button>
            <button type="button" class="n4k-chip ${preset === '2k' ? 'is-active' : ''}" data-n4k-res="2k" ${busy ? 'disabled' : ''}>2K QHD</button>
            <button type="button" class="n4k-chip ${preset === '1080p' ? 'is-active' : ''}" data-n4k-res="1080p" ${busy ? 'disabled' : ''}>1080p</button>
            <button type="button" class="n4k-chip ${preset === 'orig' ? 'is-active' : ''}" data-n4k-res="orig" ${busy ? 'disabled' : ''}>Original</button>
          </div>

          <div class="n4k-row-between" style="margin-top:2px;">
            <span class="n4k-sec-label" style="margin:0;">Format &amp; Crispness</span>
          </div>
          <div class="n4k-chips">
            <button type="button" class="n4k-chip ${format === 'png' ? 'is-active' : ''}" data-n4k-fmt="png" ${busy ? 'disabled' : ''}>PNG (Lossless)</button>
            <button type="button" class="n4k-chip ${format === 'jpeg' ? 'is-active' : ''}" data-n4k-fmt="jpeg" ${busy ? 'disabled' : ''}>JPEG (95%)</button>
            <button type="button" class="n4k-chip ${sharpen ? 'is-active' : ''}" data-n4k-sharp ${busy ? 'disabled' : ''}>Sharpen: ${sharpen ? 'ON' : 'OFF'}</button>
          </div>

          <div class="n4k-row-between" style="margin-top:2px;">
            <span class="n4k-sec-label" style="margin:0;">4-Frame Spacing</span>
          </div>
          <div class="n4k-chips">
            <button type="button" class="n4k-chip ${spread === 'full' ? 'is-active' : ''}" data-n4k-spread="full" ${busy ? 'disabled' : ''}>Full Video</button>
            <button type="button" class="n4k-chip ${spread === '0.5' ? 'is-active' : ''}" data-n4k-spread="0.5" ${busy ? 'disabled' : ''}>Burst +0.5s</button>
            <button type="button" class="n4k-chip ${spread === '1' ? 'is-active' : ''}" data-n4k-spread="1" ${busy ? 'disabled' : ''}>Burst +1s</button>
            <button type="button" class="n4k-chip ${spread === '2' ? 'is-active' : ''}" data-n4k-spread="2" ${busy ? 'disabled' : ''}>Burst +2s</button>
          </div>

          <div class="n4k-row-between" style="margin-top:4px;">
            <button type="button" class="n4k-btn n4k-btn-primary" style="flex:1;" data-n4k-auto ${busy || !sourceUrl ? 'disabled' : ''}>
              ${busy ? 'Capturing…' : 'Capture 4 Photos (4K)'}
            </button>
            ${
              busy
                ? `<button type="button" class="n4k-btn" data-n4k-cancel>Cancel</button>`
                : ''
            }
          </div>

          ${
            busy
              ? `<div>
                   <div class="n4k-progress"><div class="n4k-progress-fill" style="width:${progressPct}%"></div></div>
                   <div style="font-size:11.5px;color:#c4b5fd;margin-top:5px;">${escHtml(progressMsg)}</div>
                 </div>`
              : ''
          }
        </div>

        <div class="n4k-row-between">
          <span class="n4k-sec-label" style="margin:0;">Captured Photos (${capturedCount} / 4)</span>
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            ${
              capturedCount > 0
                ? `<button type="button" class="n4k-btn n4k-btn-sm" data-n4k-collage ${busy ? 'disabled' : ''}>Save 2×2 Grid</button>
                   <button type="button" class="n4k-btn n4k-btn-sm n4k-btn-primary" data-n4k-saveall ${busy ? 'disabled' : ''}>Save All (${capturedCount})</button>`
                : `<span style="font-size:11px;color:#71717a;">Scrub video &amp; tap Snap #1–#4 for exact moments</span>`
            }
          </div>
        </div>

        <div class="n4k-grid">
          ${Array.from({ length: SLOT_COUNT }, (_, idx) => {
            const s = slots[idx];
            if (!s) {
              return `
                <div class="n4k-slot">
                  <div class="n4k-slot-img-wrap" data-n4k-snap="${idx}" title="Capture current video frame">
                    <span class="n4k-slot-num">#${idx + 1}</span>
                    <div class="n4k-slot-empty">Empty slot<br/>Tap to snap frame</div>
                  </div>
                  <div class="n4k-slot-foot">
                    <span class="n4k-slot-meta">Not captured</span>
                    <button type="button" class="n4k-btn n4k-btn-sm" data-n4k-snap="${idx}" ${busy || !sourceUrl ? 'disabled' : ''}>Snap #${idx + 1}</button>
                  </div>
                </div>
              `;
            }
            return `
              <div class="n4k-slot">
                <div class="n4k-slot-img-wrap" data-n4k-view="${idx}" title="View full photo">
                  <img src="${s.thumbUrl}" alt="Frame #${idx + 1}" />
                  <span class="n4k-slot-num">#${idx + 1}</span>
                  <span class="n4k-slot-time">${formatSec(s.timeSec)}</span>
                </div>
                <div class="n4k-slot-foot">
                  <span class="n4k-slot-meta">${s.width}×${s.height} · ${formatSize(s.sizeBytes)}</span>
                  <div style="display:flex;gap:4px;">
                    <button type="button" class="n4k-btn n4k-btn-sm" data-n4k-snap="${idx}" title="Retake from current frame" ${busy ? 'disabled' : ''}>↻</button>
                    <button type="button" class="n4k-btn n4k-btn-sm" data-n4k-share="${idx}" title="Share or save to Photos" aria-label="Share photo #${idx + 1}">↗</button>
                    <button type="button" class="n4k-btn n4k-btn-sm n4k-btn-primary" data-n4k-save="${idx}" title="Save photo">Save</button>
                  </div>
                </div>
              </div>
            `;
          }).join('')}
        </div>
      </div>
    `;

    previewVideoEl = panel.querySelector('[data-n4k-preview]') as HTMLVideoElement | null;
    if (previewVideoEl) {
      previewVideoEl.addEventListener('loadedmetadata', () => {
        if (!previewVideoEl) return;
        const nextW = previewVideoEl.videoWidth || 0;
        const nextH = previewVideoEl.videoHeight || 0;
        const nextDur = previewVideoEl.duration || duration;
        if (savedPrevTime > 0 && savedPrevTime < nextDur) {
          try { previewVideoEl.currentTime = savedPrevTime; } catch { /* ignore */ }
        }
        if (nextW !== srcWidth || nextH !== srcHeight || Math.abs(nextDur - duration) > 0.2) {
          srcWidth = nextW;
          srcHeight = nextH;
          duration = nextDur;
          const resEl = panel.querySelector('.n4k-card .n4k-row-between span:last-child');
          if (resEl && srcWidth > 0 && srcHeight > 0) {
            const d = computeTargetDims(srcWidth, srcHeight, preset);
            resEl.textContent = `${d.width}×${d.height}`;
          }
        }
      });
    }

    panel.querySelector('[data-n4k-close]')?.addEventListener('click', () => {
      if (!busy) close4kCaptureModal();
    });
    panel.querySelector('[data-n4k-change]')?.addEventListener('click', () => {
      if (busy) return;
      revokeAllSlots();
      revokeSource();
      selected = null;
      errorMsg = '';
      render();
    });
    panel.querySelectorAll('[data-n4k-res]').forEach((b) => {
      b.addEventListener('click', () => {
        preset = ((b as HTMLElement).dataset.n4kRes as ResPreset) || '4k';
        render();
      });
    });
    panel.querySelectorAll('[data-n4k-fmt]').forEach((b) => {
      b.addEventListener('click', () => {
        format = ((b as HTMLElement).dataset.n4kFmt as ImgFormat) || 'png';
        render();
      });
    });
    panel.querySelector('[data-n4k-sharp]')?.addEventListener('click', () => {
      sharpen = !sharpen;
      render();
    });
    panel.querySelectorAll('[data-n4k-spread]').forEach((b) => {
      b.addEventListener('click', () => {
        spread = ((b as HTMLElement).dataset.n4kSpread as SpreadMode) || 'full';
        render();
      });
    });
    panel.querySelector('[data-n4k-auto]')?.addEventListener('click', () => {
      void captureAll4Frames();
    });
    panel.querySelector('[data-n4k-cancel]')?.addEventListener('click', () => {
      cancelled = true;
    });
    panel.querySelector('[data-n4k-saveall]')?.addEventListener('click', () => {
      void saveAll4();
    });
    panel.querySelector('[data-n4k-collage]')?.addEventListener('click', () => {
      void saveCollage4k();
    });
    panel.querySelectorAll('[data-n4k-snap]').forEach((el) => {
      el.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const idx = Number((el as HTMLElement).dataset.n4kSnap);
        if (idx >= 0 && idx < SLOT_COUNT) void captureSingleSlot(idx);
      });
    });
    panel.querySelectorAll('[data-n4k-view]').forEach((el) => {
      el.addEventListener('click', () => {
        const idx = Number((el as HTMLElement).dataset.n4kView);
        const s = slots[idx];
        if (s) openLightbox(s);
      });
    });
    panel.querySelectorAll('[data-n4k-share]').forEach((el) => {
      el.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const idx = Number((el as HTMLElement).dataset.n4kShare);
        const s = slots[idx];
        if (s) {
          void shareFileIfPossible(s.file, deps.onToast);
        }
      });
    });
    panel.querySelectorAll('[data-n4k-save]').forEach((el) => {
      el.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const idx = Number((el as HTMLElement).dataset.n4kSave);
        const s = slots[idx];
        if (s) {
          void savePhotoFile(s.file, deps.onToast);
        }
      });
    });
  };

  document.body.appendChild(backdrop);
  if (selected) {
    void loadSelectedVideo(selected);
  } else {
    render();
  }
}
