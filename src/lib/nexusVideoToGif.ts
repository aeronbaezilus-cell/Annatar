/**
 * 100% Offline Pure-TypeScript Video -> Animated GIF Converter for NEXUS #1.
 * Uses a fast median-cut color quantizer + open-addressing hash-table LZW GIF89a encoder.
 * Zero external dependencies, zero WASM downloads, zero backdrop-filter (smooth on Tecno Spark Go 1).
 */

import { saveBlobToDevice } from './nexusMediaSaver';

export interface VideoToGifEntry {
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

export interface VideoToGifDeps {
  getVideoEntries: () => VideoToGifEntry[];
  getVideoDuration?: (id: string) => number;
  getVideoFile?: (entry: VideoToGifEntry) => Promise<File | Blob | null>;
  onToast?: (msg: string) => void;
}

const STYLE_ID = 'nexus-v2gif-styles';
const MODAL_ID = 'nexus-v2gif-modal';
const MAX_CLIP_SEC = 20;

interface GifResult {
  file: File;
  objectUrl: string;
  width: number;
  height: number;
  frameCount: number;
  sizeBytes: number;
}

/* ==========================================================================
   Fast Spec-Compliant GIF89a Encoder (Median-Cut Palette + LZW Hash Table)
   ========================================================================== */

class ByteWriter {
  private chunks: Uint8Array[] = [];
  private buf = new Uint8Array(65536);
  private pos = 0;

  writeByte(b: number): void {
    if (this.pos >= this.buf.length) this.flush();
    this.buf[this.pos++] = b & 0xff;
  }

  writeBytes(arr: Uint8Array | number[]): void {
    for (let i = 0; i < arr.length; i++) this.writeByte(arr[i]);
  }

  writeU16LE(v: number): void {
    this.writeByte(v & 0xff);
    this.writeByte((v >> 8) & 0xff);
  }

  writeAscii(s: string): void {
    for (let i = 0; i < s.length; i++) this.writeByte(s.charCodeAt(i));
  }

  private flush(): void {
    if (this.pos > 0) {
      this.chunks.push(this.buf.slice(0, this.pos));
      this.pos = 0;
    }
  }

  toUint8Array(): Uint8Array {
    this.flush();
    let total = 0;
    for (const c of this.chunks) total += c.length;
    const out = new Uint8Array(total);
    let off = 0;
    for (const c of this.chunks) {
      out.set(c, off);
      off += c.length;
    }
    return out;
  }
}

interface ColorBox {
  start: number;
  end: number;
  rMin: number;
  rMax: number;
  gMin: number;
  gMax: number;
  bMin: number;
  bMax: number;
}

function buildMedianCutPalette(samples: Uint8Array, maxColors: number): {
  palette: Uint8Array;
  colorBits: number;
  tableSize: number;
} {
  let colorBits = 1;
  while ((1 << colorBits) < maxColors && colorBits < 8) colorBits++;
  const tableSize = 1 << colorBits;
  const count = Math.floor(samples.length / 3);
  if (count === 0) {
    return { palette: new Uint8Array(tableSize * 3), colorBits, tableSize };
  }

  // Copy RGB samples into mutable array of packed indices sorted by channel
  const idx = new Int32Array(count);
  for (let i = 0; i < count; i++) idx[i] = i;

  const makeBox = (start: number, end: number): ColorBox => {
    let rMin = 255, rMax = 0, gMin = 255, gMax = 0, bMin = 255, bMax = 0;
    for (let i = start; i < end; i++) {
      const o = idx[i] * 3;
      const r = samples[o], g = samples[o + 1], b = samples[o + 2];
      if (r < rMin) rMin = r;
      if (r > rMax) rMax = r;
      if (g < gMin) gMin = g;
      if (g > gMax) gMax = g;
      if (b < bMin) bMin = b;
      if (b > bMax) bMax = b;
    }
    return { start, end, rMin, rMax, gMin, gMax, bMin, bMax };
  };

  const boxes: ColorBox[] = [makeBox(0, count)];
  while (boxes.length < tableSize) {
    let bestIdx = -1;
    let bestScore = -1;
    for (let i = 0; i < boxes.length; i++) {
      const b = boxes[i];
      if (b.end - b.start <= 1) continue;
      const range = Math.max(b.rMax - b.rMin, b.gMax - b.gMin, b.bMax - b.bMin);
      const score = range * Math.sqrt(b.end - b.start);
      if (score > bestScore) {
        bestScore = score;
        bestIdx = i;
      }
    }
    if (bestIdx === -1) break;
    const box = boxes[bestIdx];
    const rR = box.rMax - box.rMin;
    const gR = box.gMax - box.gMin;
    const bR = box.bMax - box.bMin;
    const ch = rR >= gR && rR >= bR ? 0 : gR >= bR ? 1 : 2;

    // Radix / counting sort bucket by channel (0..255) — O(n) & super fast
    const buckets = new Int32Array(256);
    for (let i = box.start; i < box.end; i++) {
      buckets[samples[idx[i] * 3 + ch]]++;
    }
    const offs = new Int32Array(256);
    for (let c = 1; c < 256; c++) offs[c] = offs[c - 1] + buckets[c - 1];
    const sorted = new Int32Array(box.end - box.start);
    for (let i = box.start; i < box.end; i++) {
      const v = samples[idx[i] * 3 + ch];
      sorted[offs[v]++] = idx[i];
    }
    for (let i = 0; i < sorted.length; i++) idx[box.start + i] = sorted[i];

    const mid = (box.start + box.end) >> 1;
    if (mid <= box.start || mid >= box.end) break;
    boxes.splice(bestIdx, 1, makeBox(box.start, mid), makeBox(mid, box.end));
  }

  const palette = new Uint8Array(tableSize * 3);
  for (let i = 0; i < boxes.length && i < tableSize; i++) {
    const b = boxes[i];
    let rSum = 0, gSum = 0, bSum = 0;
    const n = Math.max(1, b.end - b.start);
    for (let j = b.start; j < b.end; j++) {
      const o = idx[j] * 3;
      rSum += samples[o];
      gSum += samples[o + 1];
      bSum += samples[o + 2];
    }
    palette[i * 3] = Math.round(rSum / n);
    palette[i * 3 + 1] = Math.round(gSum / n);
    palette[i * 3 + 2] = Math.round(bSum / n);
  }
  return { palette, colorBits, tableSize };
}

function quantizeFrame(
  rgba: Uint8ClampedArray,
  palette: Uint8Array,
  tableSize: number,
  cache: Int16Array,
): Uint8Array {
  const pxCount = rgba.length >> 2;
  const out = new Uint8Array(pxCount);
  for (let i = 0; i < pxCount; i++) {
    const o = i << 2;
    const r = rgba[o];
    const g = rgba[o + 1];
    const b = rgba[o + 2];
    // 15-bit RGB cache key (5 bits per channel) for ultra-fast lookup
    const key = ((r & 0xf8) << 7) | ((g & 0xf8) << 2) | (b >> 3);
    let best = cache[key];
    if (best === -1) {
      let bestDist = 0x7fffffff;
      best = 0;
      for (let p = 0; p < tableSize; p++) {
        const po = p * 3;
        const dr = r - palette[po];
        const dg = g - palette[po + 1];
        const db = b - palette[po + 2];
        const d = dr * dr * 3 + dg * dg * 4 + db * db * 2;
        if (d < bestDist) {
          bestDist = d;
          best = p;
          if (d === 0) break;
        }
      }
      cache[key] = best;
    }
    out[i] = best;
  }
  return out;
}

function writeLzwData(out: ByteWriter, indexed: Uint8Array, colorBits: number): void {
  const minCodeSize = Math.max(2, colorBits);
  out.writeByte(minCodeSize);

  const clearCode = 1 << minCodeSize;
  const endCode = clearCode + 1;
  const HASH_SIZE = 9001;
  const hashKeys = new Int32Array(HASH_SIZE);
  const hashVals = new Int32Array(HASH_SIZE);

  const subBlock = new Uint8Array(256);
  let subLen = 0;
  let curAccum = 0;
  let curBits = 0;

  const emitSub = (b: number) => {
    subBlock[subLen++] = b & 0xff;
    if (subLen === 255) {
      out.writeByte(255);
      for (let i = 0; i < 255; i++) out.writeByte(subBlock[i]);
      subLen = 0;
    }
  };

  let codeSize = minCodeSize + 1;
  let nextCode = endCode + 1;

  const emitCode = (code: number) => {
    curAccum |= code << curBits;
    curBits += codeSize;
    while (curBits >= 8) {
      emitSub(curAccum & 0xff);
      curAccum >>>= 8;
      curBits -= 8;
    }
  };

  const resetTable = () => {
    hashKeys.fill(0);
    nextCode = endCode + 1;
    codeSize = minCodeSize + 1;
  };

  emitCode(clearCode);
  if (indexed.length > 0) {
    let ent = indexed[0];
    for (let i = 1; i < indexed.length; i++) {
      const c = indexed[i];
      const key = ((ent << 8) | c) + 1; // +1 so 0 is empty slot
      let slot = ((key * 2654435761) >>> 0) % HASH_SIZE;
      let found = -1;
      while (hashKeys[slot] !== 0) {
        if (hashKeys[slot] === key) {
          found = hashVals[slot];
          break;
        }
        slot = slot + 1;
        if (slot === HASH_SIZE) slot = 0;
      }
      if (found !== -1) {
        ent = found;
      } else {
        emitCode(ent);
        if (nextCode < 4096) {
          hashKeys[slot] = key;
          hashVals[slot] = nextCode;
          if (nextCode >= (1 << codeSize) && codeSize < 12) {
            codeSize++;
          }
          nextCode++;
        } else {
          emitCode(clearCode);
          resetTable();
        }
        ent = c;
      }
    }
    emitCode(ent);
  }
  emitCode(endCode);

  if (curBits > 0) {
    emitSub(curAccum & 0xff);
  }
  if (subLen > 0) {
    out.writeByte(subLen);
    for (let i = 0; i < subLen; i++) out.writeByte(subBlock[i]);
  }
  out.writeByte(0); // block terminator
}

export function encodeAnimatedGif(
  frames: Uint8ClampedArray[],
  width: number,
  height: number,
  delayCs: number,
  maxColors = 128,
): Uint8Array {
  // Sample up to ~20,000 pixels evenly across frames for fast accurate median-cut palette
  const totalPx = frames.length * width * height;
  const stride = Math.max(1, Math.floor(totalPx / 20000));
  const sampleList: number[] = [];
  let pxCounter = 0;
  for (const frame of frames) {
    const pxCount = frame.length >> 2;
    for (let i = 0; i < pxCount; i++) {
      if (pxCounter % stride === 0) {
        const o = i << 2;
        sampleList.push(frame[o], frame[o + 1], frame[o + 2]);
      }
      pxCounter++;
    }
  }
  const { palette, colorBits, tableSize } = buildMedianCutPalette(
    new Uint8Array(sampleList),
    Math.max(16, Math.min(256, maxColors)),
  );
  const cache = new Int16Array(32768);
  cache.fill(-1);

  const out = new ByteWriter();
  // Header
  out.writeAscii('GIF89a');
  // Logical Screen Descriptor
  out.writeU16LE(width);
  out.writeU16LE(height);
  const packed = 0x80 | ((colorBits - 1) << 4) | (colorBits - 1);
  out.writeByte(packed);
  out.writeByte(0); // background color index
  out.writeByte(0); // pixel aspect ratio
  // Global Color Table
  out.writeBytes(palette);
  // NETSCAPE2.0 Infinite Looping Application Extension
  out.writeBytes([0x21, 0xff, 0x0b]);
  out.writeAscii('NETSCAPE2.0');
  out.writeBytes([0x03, 0x01, 0x00, 0x00, 0x00]);

  const safeDelay = Math.max(2, Math.min(6000, Math.round(delayCs)));
  for (const frame of frames) {
    // Graphic Control Extension
    out.writeBytes([0x21, 0xf9, 0x04, 0x04]); // disposal=1 (do not dispose)
    out.writeU16LE(safeDelay);
    out.writeByte(0x00); // transparent color index
    out.writeByte(0x00); // terminator
    // Image Descriptor
    out.writeByte(0x2c);
    out.writeU16LE(0);
    out.writeU16LE(0);
    out.writeU16LE(width);
    out.writeU16LE(height);
    out.writeByte(0x00); // use global color table
    // LZW Image Data
    const indexed = quantizeFrame(frame, palette, tableSize, cache);
    writeLzwData(out, indexed, colorBits);
  }
  out.writeByte(0x3b); // trailer
  return out.toUint8Array();
}

/* ==========================================================================
   Modal UI & Video Frame Extraction (Zero backdrop-filter)
   ========================================================================== */

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatSec(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

function injectStyles(): void {
  if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    .nv2g-backdrop {
      position: fixed;
      inset: 0;
      z-index: 96;
      background: rgba(5, 6, 10, 0.88);
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 12px;
      color: #f4f4f5;
      font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      box-sizing: border-box;
    }
    .nv2g-panel {
      width: 100%;
      max-width: 540px;
      max-height: min(92dvh, 780px);
      display: flex;
      flex-direction: column;
      border-radius: 20px;
      border: 1px solid #2b2f3d;
      background: #12141b;
      overflow: hidden;
      box-sizing: border-box;
    }
    .nv2g-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 13px 15px;
      border-bottom: 1px solid #222634;
      flex-shrink: 0;
    }
    .nv2g-head-left {
      display: flex;
      align-items: center;
      gap: 10px;
      min-width: 0;
    }
    .nv2g-icon {
      width: 36px;
      height: 36px;
      border-radius: 10px;
      border: 1px solid #3c2f5e;
      background: #1f1930;
      color: #c4b5fd;
      display: flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }
    .nv2g-title {
      font-size: 15.5px;
      font-weight: 700;
      margin: 0;
      color: #ffffff;
    }
    .nv2g-sub {
      font-size: 11.5px;
      margin: 1px 0 0;
      color: #a1a1aa;
    }
    .nv2g-close {
      width: 36px;
      height: 36px;
      border-radius: 10px;
      border: 1px solid #2e3342;
      background: #1b1f29;
      color: #e4e4e7;
      font-size: 18px;
      line-height: 1;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }
    .nv2g-body {
      flex: 1 1 auto;
      overflow-y: auto;
      padding: 14px 15px 18px;
      display: flex;
      flex-direction: column;
      gap: 12px;
    }
    .nv2g-label {
      font-size: 10.5px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      color: #9ca3af;
      margin: 0 0 6px;
    }
    .nv2g-card {
      border-radius: 14px;
      border: 1px solid #252a38;
      background: #171a24;
      padding: 12px;
      display: flex;
      flex-direction: column;
      gap: 9px;
    }
    .nv2g-src-list {
      max-height: 170px;
      overflow-y: auto;
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .nv2g-src-item {
      width: 100%;
      min-height: 44px;
      padding: 8px 11px;
      border-radius: 10px;
      border: 1px solid #262b3a;
      background: #12151d;
      color: #f4f4f5;
      text-align: left;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      cursor: pointer;
      box-sizing: border-box;
    }
    .nv2g-src-item[data-sel="1"] {
      border-color: #8b5cf6;
      background: #23193b;
    }
    .nv2g-btn {
      min-height: 42px;
      border-radius: 11px;
      border: 1px solid #303647;
      background: #1d212e;
      color: #f4f4f5;
      font-size: 12.5px;
      font-weight: 600;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
      padding: 0 12px;
      cursor: pointer;
    }
    .nv2g-btn-primary {
      background: #7c3aed;
      border-color: #8b5cf6;
      color: #ffffff;
    }
    .nv2g-btn-emerald {
      background: #059669;
      border-color: #10b981;
      color: #ffffff;
    }
    .nv2g-btn:disabled {
      opacity: 0.55;
      cursor: not-allowed;
    }
    .nv2g-preview-wrap {
      width: 100%;
      border-radius: 12px;
      overflow: hidden;
      background: #090a0e;
      border: 1px solid #262b3a;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .nv2g-video, .nv2g-img {
      width: 100%;
      max-height: 220px;
      object-fit: contain;
      display: block;
    }
    .nv2g-row-2 {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 8px;
    }
    .nv2g-chips {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
    }
    .nv2g-chip {
      min-height: 32px;
      padding: 0 10px;
      border-radius: 8px;
      border: 1px solid #2c3142;
      background: #12151e;
      color: #a1a1aa;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 11px;
      font-weight: 600;
      cursor: pointer;
    }
    .nv2g-chip[data-active="1"] {
      border-color: #8b5cf6;
      background: #281b47;
      color: #ddd6fe;
    }
    .nv2g-range {
      width: 100%;
      accent-color: #8b5cf6;
      margin: 0;
    }
    .nv2g-bar {
      width: 100%;
      height: 8px;
      border-radius: 999px;
      background: #232836;
      overflow: hidden;
    }
    .nv2g-bar-fill {
      height: 100%;
      width: 0%;
      background: #8b5cf6;
      transition: width 0.12s linear;
    }
    .nv2g-err {
      font-size: 12px;
      color: #fca5a5;
      background: #2a1417;
      border: 1px solid #5d2228;
      border-radius: 10px;
      padding: 9px 11px;
    }
    html[data-nx-hud="on"] .nv2g-panel {
      border-radius: 4px;
      background: #0a0f1a;
      border-color: color-mix(in srgb, var(--nx-c2, #22d3ee) 55%, #1e293b);
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    }
    html[data-nx-hud="on"] .nv2g-card,
    html[data-nx-hud="on"] .nv2g-btn,
    html[data-nx-hud="on"] .nv2g-chip,
    html[data-nx-hud="on"] .nv2g-src-item {
      border-radius: 2px;
    }
    html[data-nx-hud="on"] .nv2g-btn-primary {
      background: var(--nx-c1, #ffe600);
      border-color: var(--nx-c1, #ffe600);
      color: #05070b;
    }
    html[data-nx-bg="oled"] .nv2g-backdrop,
    html[data-nx-bg="oled-hc"] .nv2g-backdrop {
      background: rgba(0, 0, 0, 0.96);
    }
    html[data-nx-bg="oled"] .nv2g-panel,
    html[data-nx-bg="oled-hc"] .nv2g-panel,
    html[data-nx-bg="oled"] .nv2g-card,
    html[data-nx-bg="oled-hc"] .nv2g-card,
    html[data-nx-bg="oled"] .nv2g-src-item,
    html[data-nx-bg="oled-hc"] .nv2g-src-item {
      background: #000000;
      border-color: #27272a;
    }
  `;
  document.head.appendChild(style);
}

export function closeVideoToGifModal(): void {
  const existing = document.getElementById(MODAL_ID);
  if (existing) {
    existing.dispatchEvent(new CustomEvent('nv2g:cleanup'));
    existing.remove();
  }
}

async function resolveVideoUrl(
  entry: VideoToGifEntry,
  deps: VideoToGifDeps,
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
    const cap = (window as any).Capacitor;
    if (cap && typeof cap.convertFileSrc === 'function') {
      return { url: cap.convertFileSrc(entry.nativePath), revoke: false };
    }
  }
  throw new Error('Could not load video file from storage.');
}

function seekVideo(video: HTMLVideoElement, timeSec: number): Promise<void> {
  return new Promise((resolve) => {
    const target = Math.max(0, Math.min(video.duration || timeSec, timeSec));
    if (Math.abs(video.currentTime - target) < 0.02 && video.readyState >= 2) {
      resolve();
      return;
    }
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      video.removeEventListener('seeked', finish);
      clearTimeout(timer);
      resolve();
    };
    const timer = window.setTimeout(finish, 1800);
    video.addEventListener('seeked', finish, { once: true });
    try {
      video.currentTime = target;
    } catch {
      finish();
    }
  });
}

export function openVideoToGifModal(
  deps: VideoToGifDeps,
  initialEntry?: VideoToGifEntry | null,
): void {
  injectStyles();
  closeVideoToGifModal();

  const backdrop = document.createElement('div');
  backdrop.id = MODAL_ID;
  backdrop.className = 'nv2g-backdrop';

  const panel = document.createElement('div');
  panel.className = 'nv2g-panel';
  backdrop.appendChild(panel);

  let selected: VideoToGifEntry | null = initialEntry || null;
  let sourceUrl = '';
  let sourceRevoke = false;
  let duration = 0;
  let startSec = 0;
  let endSec = 4;
  let fps = 10;
  let targetWidth = 320;
  let maxColors = 128;
  let busy = false;
  let cancelled = false;
  let progressPct = 0;
  let progressMsg = '';
  let errorMsg = '';
  let result: GifResult | null = null;
  let previewVideoEl: HTMLVideoElement | null = null;

  const revokeSource = () => {
    if (sourceUrl && sourceRevoke) {
      try {
        URL.revokeObjectURL(sourceUrl);
      } catch {
        // ignore
      }
    }
    sourceUrl = '';
    sourceRevoke = false;
  };
  const revokeResult = () => {
    if (result?.objectUrl) {
      try {
        URL.revokeObjectURL(result.objectUrl);
      } catch {
        // ignore
      }
    }
    result = null;
  };

  backdrop.addEventListener('nv2g:cleanup', () => {
    cancelled = true;
    revokeSource();
    revokeResult();
  });
  backdrop.addEventListener('click', (ev) => {
    if (ev.target === backdrop && !busy) closeVideoToGifModal();
  });

  const loadSelectedVideo = async (entry: VideoToGifEntry) => {
    selected = entry;
    errorMsg = '';
    revokeResult();
    revokeSource();
    render();
    try {
      const resolved = await resolveVideoUrl(entry, deps);
      sourceUrl = resolved.url;
      sourceRevoke = resolved.revoke;
      duration = entry.durationSec || deps.getVideoDuration?.(entry.id) || 0;
      startSec = 0;
      endSec = duration > 0 ? Math.min(duration, 4) : 4;
      render();
    } catch (e) {
      errorMsg = e instanceof Error ? e.message : 'Unable to open video.';
      render();
    }
  };

  const runConvert = async () => {
    if (!sourceUrl || !selected || busy) return;
    errorMsg = '';
    revokeResult();
    busy = true;
    cancelled = false;
    progressPct = 2;
    progressMsg = 'Preparing video frames…';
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
            clearTimeout(timer);
            resolve();
          },
          { once: true },
        );
        hiddenVid.addEventListener(
          'error',
          () => {
            clearTimeout(timer);
            reject(new Error('This video format cannot be decoded directly by this browser. Try MP4/WebM.'));
          },
          { once: true },
        );
      });

      const realDur = Number.isFinite(hiddenVid.duration) && hiddenVid.duration > 0 ? hiddenVid.duration : duration || 4;
      const safeStart = Math.max(0, Math.min(realDur - 0.1, startSec));
      const safeEnd = Math.max(safeStart + 0.3, Math.min(realDur, safeStart + MAX_CLIP_SEC, endSec));
      const clipSec = safeEnd - safeStart;

      const srcW = hiddenVid.videoWidth || 640;
      const srcH = hiddenVid.videoHeight || 360;
      const outW = Math.max(120, Math.min(targetWidth, srcW));
      const outH = Math.max(90, Math.round((srcH / srcW) * outW) & ~1);

      const frameCount = Math.max(2, Math.min(200, Math.round(clipSec * fps)));
      const canvas = document.createElement('canvas');
      canvas.width = outW;
      canvas.height = outH;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) throw new Error('Canvas 2D not available.');

      const frames: Uint8ClampedArray[] = [];
      for (let i = 0; i < frameCount; i++) {
        if (cancelled) throw new Error('Cancelled');
        const t = safeStart + (i / Math.max(1, frameCount - 1)) * clipSec;
        await seekVideo(hiddenVid, t);
        ctx.drawImage(hiddenVid, 0, 0, outW, outH);
        const img = ctx.getImageData(0, 0, outW, outH);
        frames.push(new Uint8ClampedArray(img.data));
        progressPct = Math.round(((i + 1) / frameCount) * 72);
        progressMsg = `Capturing frame ${i + 1} / ${frameCount}…`;
        updateProgressUI();
        await new Promise((r) => setTimeout(r, 0));
      }

      if (cancelled) throw new Error('Cancelled');
      progressPct = 78;
      progressMsg = `Optimizing ${maxColors}-color palette & encoding GIF…`;
      updateProgressUI();
      await new Promise((r) => setTimeout(r, 10));

      const delayCs = Math.max(2, Math.round(100 / fps));
      const bytes = encodeAnimatedGif(frames, outW, outH, delayCs, maxColors);
      const baseName = selected.name.replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9._-]+/g, '_') || 'nexus_clip';
      const gifFile = new File([bytes.buffer as ArrayBuffer], `${baseName}.gif`, { type: 'image/gif' });
      const objectUrl = URL.createObjectURL(gifFile);

      result = {
        file: gifFile,
        objectUrl,
        width: outW,
        height: outH,
        frameCount: frames.length,
        sizeBytes: gifFile.size,
      };
      progressPct = 100;
      progressMsg = 'Done!';
      busy = false;
      deps.onToast?.(`GIF ready (${formatSize(gifFile.size)})`);
      render();
    } catch (e) {
      busy = false;
      const msg = e instanceof Error ? e.message : 'GIF conversion failed.';
      if (msg !== 'Cancelled') errorMsg = msg;
      render();
    } finally {
      try {
        hiddenVid.removeAttribute('src');
        hiddenVid.load();
      } catch {
        // ignore
      }
    }
  };

  const updateProgressUI = () => {
    const fill = panel.querySelector('[data-nv2g-fill]') as HTMLElement | null;
    const text = panel.querySelector('[data-nv2g-msg]');
    if (fill) fill.style.width = `${progressPct}%`;
    if (text) text.textContent = progressMsg;
  };

  const downloadResult = async () => {
    if (!result) return;
    const res = await saveBlobToDevice(result.file, result.file.name, {
      target: 'gallery',
      subfolder: 'NEXUS Media',
      mimeType: 'image/gif',
    });
    if (res.ok) {
      deps.onToast?.(
        res.nativeSaved
          ? `Saved ${result.file.name} to ${res.locationLabel}`
          : `Saved ${result.file.name}`,
      );
    } else {
      deps.onToast?.(res.error || `Could not save ${result.file.name}`);
    }
  };

  const shareResult = async () => {
    if (!result) return;
    try {
      if (navigator.share && navigator.canShare && navigator.canShare({ files: [result.file] })) {
        await navigator.share({ files: [result.file], title: result.file.name });
        return;
      }
    } catch {
      // fall through to download
    }
    void downloadResult();
  };

  const render = () => {
    const videos = deps.getVideoEntries() || [];
    const clipLen = Math.max(0.3, endSec - startSec);
    const estFrames = Math.max(2, Math.min(200, Math.round(clipLen * fps)));

    panel.innerHTML = `
      <div class="nv2g-head">
        <div class="nv2g-head-left">
          <div class="nv2g-icon">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="4" width="20" height="16" rx="2"/><text x="12" y="15" text-anchor="middle" fill="currentColor" stroke="none" font-size="7.5" font-weight="800" font-family="system-ui">GIF</text></svg>
          </div>
          <div>
            <h2 class="nv2g-title">Video to GIF</h2>
            <p class="nv2g-sub">100% offline · converts right on your device</p>
          </div>
        </div>
        <button type="button" class="nv2g-close" data-nv2g-close aria-label="Close Video to GIF">×</button>
      </div>

      <div class="nv2g-body">
        ${errorMsg ? `<div class="nv2g-err">${errorMsg}</div>` : ''}

        ${
          result
            ? `
          <div class="nv2g-card">
            <p class="nv2g-label">Animated GIF Ready</p>
            <div class="nv2g-preview-wrap">
              <img class="nv2g-img" src="${result.objectUrl}" alt="Converted GIF preview" />
            </div>
            <div style="display:flex;justify-content:space-between;font-size:12px;color:#a1a1aa;font-family:ui-monospace,monospace">
              <span>${result.width}×${result.height} · ${result.frameCount} frames</span>
              <span style="color:#6ee7b7;font-weight:700">${formatSize(result.sizeBytes)}</span>
            </div>
            <div class="nv2g-row-2">
              <button type="button" class="nv2g-btn nv2g-btn-emerald" data-nv2g-download>Save / Download GIF</button>
              <button type="button" class="nv2g-btn" data-nv2g-share>Share GIF</button>
            </div>
            <button type="button" class="nv2g-btn" data-nv2g-reset>Convert Another Clip</button>
          </div>
        `
            : `
          <div class="nv2g-card">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
              <p class="nv2g-label" style="margin:0">1. Choose Video</p>
              <button type="button" class="nv2g-btn" style="min-height:32px;font-size:11.5px;padding:0 10px" data-nv2g-pick>From Device</button>
            </div>
            ${
              videos.length > 0
                ? `<div class="nv2g-src-list">${videos
                    .slice(0, 60)
                    .map(
                      (v) =>
                        `<button type="button" class="nv2g-src-item" data-nv2g-vid="${v.id}" data-sel="${selected?.id === v.id ? '1' : '0'}">
                          <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12.5px;font-weight:500">${v.name.replace(/</g, '&lt;')}</span>
                          <span style="font-size:10.5px;color:#9ca3af;flex-shrink:0;font-family:ui-monospace,monospace">${formatSize(v.size)}</span>
                        </button>`,
                    )
                    .join('')}</div>`
                : `<p style="font-size:12px;color:#9ca3af;margin:0">No saved videos yet — tap <strong>From Device</strong> to pick any video.</p>`
            }
          </div>

          ${
            sourceUrl
              ? `
            <div class="nv2g-card">
              <p class="nv2g-label">2. Trim Clip (max ${MAX_CLIP_SEC}s)</p>
              <div class="nv2g-preview-wrap">
                <video class="nv2g-video" data-nv2g-video src="${sourceUrl}" controls playsinline muted preload="metadata"></video>
              </div>
              <div style="display:flex;justify-content:space-between;font-size:11.5px;color:#d4d4d8;font-family:ui-monospace,monospace">
                <span>Start: <strong data-nv2g-start-txt>${formatSec(startSec)}</strong></span>
                <span>End: <strong data-nv2g-end-txt>${formatSec(endSec)}</strong> (${clipLen.toFixed(1)}s)</span>
              </div>
              <div class="nv2g-row-2">
                <label style="font-size:11px;color:#9ca3af">Start
                  <input type="range" class="nv2g-range" data-nv2g-start min="0" max="${Math.max(1, duration || 60).toFixed(1)}" step="0.1" value="${startSec.toFixed(1)}" />
                </label>
                <label style="font-size:11px;color:#9ca3af">End
                  <input type="range" class="nv2g-range" data-nv2g-end min="0.5" max="${Math.max(1, duration || 60).toFixed(1)}" step="0.1" value="${endSec.toFixed(1)}" />
                </label>
              </div>
              <div class="nv2g-chips">
                <button type="button" class="nv2g-chip" data-nv2g-usecur>Set Start = Current</button>
                ${[2, 4, 6, 10]
                  .map((s) => `<button type="button" class="nv2g-chip" data-nv2g-len="${s}">${s}s clip</button>`)
                  .join('')}
              </div>
            </div>

            <div class="nv2g-card">
              <p class="nv2g-label">3. Quality (${estFrames} frames)</p>
              <div style="display:flex;flex-direction:column;gap:8px">
                <div>
                  <span style="font-size:11px;color:#9ca3af;display:block;margin-bottom:4px">Width</span>
                  <div class="nv2g-chips">
                    ${[240, 320, 480, 640]
                      .map((w) => `<button type="button" class="nv2g-chip" data-nv2g-w="${w}" data-active="${targetWidth === w ? '1' : '0'}">${w}px</button>`)
                      .join('')}
                  </div>
                </div>
                <div>
                  <span style="font-size:11px;color:#9ca3af;display:block;margin-bottom:4px">FPS</span>
                  <div class="nv2g-chips">
                    ${[6, 8, 10, 12, 15]
                      .map((f) => `<button type="button" class="nv2g-chip" data-nv2g-fps="${f}" data-active="${fps === f ? '1' : '0'}">${f} fps</button>`)
                      .join('')}
                  </div>
                </div>
                <div>
                  <span style="font-size:11px;color:#9ca3af;display:block;margin-bottom:4px">Colors</span>
                  <div class="nv2g-chips">
                    ${[64, 128, 256]
                      .map((c) => `<button type="button" class="nv2g-chip" data-nv2g-col="${c}" data-active="${maxColors === c ? '1' : '0'}">${c} colors</button>`)
                      .join('')}
                  </div>
                </div>
              </div>
            </div>

            ${
              busy
                ? `
              <div class="nv2g-card">
                <div style="display:flex;justify-content:space-between;font-size:12px">
                  <span data-nv2g-msg>${progressMsg}</span>
                  <span style="font-family:ui-monospace,monospace;color:#c4b5fd">${progressPct}%</span>
                </div>
                <div class="nv2g-bar"><div class="nv2g-bar-fill" data-nv2g-fill style="width:${progressPct}%"></div></div>
                <button type="button" class="nv2g-btn" data-nv2g-cancel>Cancel</button>
              </div>
            `
                : `<button type="button" class="nv2g-btn nv2g-btn-primary" data-nv2g-go>Create Animated GIF</button>`
            }
          `
              : ''
          }
        `
        }
      </div>
    `;

    panel.querySelector('[data-nv2g-close]')?.addEventListener('click', () => {
      if (busy) cancelled = true;
      closeVideoToGifModal();
    });
    panel.querySelector('[data-nv2g-download]')?.addEventListener('click', () => void downloadResult());
    panel.querySelector('[data-nv2g-share]')?.addEventListener('click', () => void shareResult());
    panel.querySelector('[data-nv2g-reset]')?.addEventListener('click', () => {
      revokeResult();
      render();
    });
    panel.querySelector('[data-nv2g-cancel]')?.addEventListener('click', () => {
      cancelled = true;
    });
    panel.querySelector('[data-nv2g-go]')?.addEventListener('click', () => void runConvert());

    panel.querySelector('[data-nv2g-pick]')?.addEventListener('click', () => {
      const inp = document.createElement('input');
      inp.type = 'file';
      inp.accept = 'video/*,.mp4,.webm,.mov,.mkv,.avi';
      inp.style.display = 'none';
      inp.addEventListener('change', () => {
        const f = inp.files?.[0];
        if (f) {
          void loadSelectedVideo({
            id: `device:${Date.now()}`,
            name: f.name,
            size: f.size,
            lastModified: f.lastModified,
            mimeType: f.type,
            file: f,
          });
        }
        inp.remove();
      });
      document.body.appendChild(inp);
      inp.click();
    });

    panel.querySelectorAll('[data-nv2g-vid]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = (btn as HTMLElement).dataset.nv2gVid;
        const found = videos.find((v) => v.id === id);
        if (found) void loadSelectedVideo(found);
      });
    });

    previewVideoEl = panel.querySelector('[data-nv2g-video]') as HTMLVideoElement | null;
    if (previewVideoEl) {
      previewVideoEl.addEventListener('loadedmetadata', () => {
        if (previewVideoEl && Number.isFinite(previewVideoEl.duration) && previewVideoEl.duration > 0) {
          const d = previewVideoEl.duration;
          if (Math.abs(d - duration) > 0.2) {
            duration = d;
            if (endSec > d || endSec <= startSec) endSec = Math.min(d, startSec + 4);
            render();
          }
        }
      });
    }

    const startInp = panel.querySelector('[data-nv2g-start]') as HTMLInputElement | null;
    const endInp = panel.querySelector('[data-nv2g-end]') as HTMLInputElement | null;
    startInp?.addEventListener('input', () => {
      startSec = Number(startInp.value) || 0;
      if (endSec <= startSec + 0.3) endSec = Math.min(duration || 60, startSec + 2);
      if (endSec - startSec > MAX_CLIP_SEC) endSec = startSec + MAX_CLIP_SEC;
      const stEl = panel.querySelector('[data-nv2g-start-txt]');
      const enEl = panel.querySelector('[data-nv2g-end-txt]');
      if (stEl) stEl.textContent = formatSec(startSec);
      if (enEl) enEl.textContent = formatSec(endSec);
      if (previewVideoEl) previewVideoEl.currentTime = startSec;
    });
    endInp?.addEventListener('input', () => {
      endSec = Number(endInp.value) || 4;
      if (endSec <= startSec + 0.3) startSec = Math.max(0, endSec - 0.5);
      if (endSec - startSec > MAX_CLIP_SEC) startSec = endSec - MAX_CLIP_SEC;
      const stEl = panel.querySelector('[data-nv2g-start-txt]');
      const enEl = panel.querySelector('[data-nv2g-end-txt]');
      if (stEl) stEl.textContent = formatSec(startSec);
      if (enEl) enEl.textContent = formatSec(endSec);
      if (previewVideoEl) previewVideoEl.currentTime = endSec;
    });

    panel.querySelector('[data-nv2g-usecur]')?.addEventListener('click', () => {
      if (!previewVideoEl) return;
      startSec = Math.max(0, previewVideoEl.currentTime || 0);
      endSec = Math.min(duration || startSec + 4, startSec + 4);
      render();
    });
    panel.querySelectorAll('[data-nv2g-len]').forEach((b) => {
      b.addEventListener('click', () => {
        const len = Number((b as HTMLElement).dataset.nv2gLen) || 4;
        endSec = Math.min(duration || startSec + len, startSec + len);
        render();
      });
    });
    panel.querySelectorAll('[data-nv2g-w]').forEach((b) => {
      b.addEventListener('click', () => {
        targetWidth = Number((b as HTMLElement).dataset.nv2gW) || 320;
        render();
      });
    });
    panel.querySelectorAll('[data-nv2g-fps]').forEach((b) => {
      b.addEventListener('click', () => {
        fps = Number((b as HTMLElement).dataset.nv2gFps) || 10;
        render();
      });
    });
    panel.querySelectorAll('[data-nv2g-col]').forEach((b) => {
      b.addEventListener('click', () => {
        maxColors = Number((b as HTMLElement).dataset.nv2gCol) || 128;
        render();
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
