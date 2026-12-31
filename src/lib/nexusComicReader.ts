/**
 * Offline Comic & Manga Reader (.CBZ / .ZIP / .PDF) for NEXUS #1.
 *
 * Features:
 *  - Pure client-side ZIP Central Directory parser for .CBZ / .ZIP archives using
 *    Blob.slice() + DecompressionStream('deflate-raw') (zero external dependencies,
 *    reads only the pages you view so 100+ MB comics stay light on phone RAM).
 *  - Also opens .PDF comics (via the app's built-in PDF.js loader) directly in Comic Mode.
 *  - Reading modes: Single Page (LTR), Manga (RTL), Webtoon (Continuous Vertical Scroll),
 *    and Two-Page Spread (automatically reversed in Manga RTL mode).
 *  - Tap left/right edges to turn pages, tap center for fullscreen bars toggle, swipe L/R,
 *    double-tap zoom, pinch/slider zoom, night brightness dimmer, page scrubber.
 *  - Remembers last page & per-comic mode in 'nexus_comic_progress_v1' and global prefs
 *    in 'nexus_comic_prefs_v1' (both included in backups).
 *
 * Zero backdrop-filter, zero window.alert/confirm/open.
 */

import { openImageTextOverlay, stopImageSpeech } from './nexusImageOcr';

export interface ComicEntryLike {
  id: string;
  name: string;
  folderPath?: string;
  size?: number;
  lastModified?: number;
  category?: string;
  extension?: string;
  file?: File;
  handle?: any;
  opfsName?: string;
  nativeUrl?: string;
  nativePath?: string;
}

export interface ComicReaderDeps {
  getLibraryEntries: () => ComicEntryLike[];
  getFile: (entry: ComicEntryLike) => Promise<File | null>;
  showToast: (msg: string) => void;
}

export type ComicLayoutMode = 'single' | 'webtoon' | 'spread';
export type ComicDirection = 'ltr' | 'rtl';

export interface ComicGlobalPrefs {
  defaultLayout: ComicLayoutMode;
  defaultDirection: ComicDirection;
  brightness: number; // 0.35..1.0
  pageGapPx: number; // 0..16 for webtoon
  autoNextSec: number; // 0 = off, else seconds per page (e.g. 5, 8, 12, 20, 30)
  autoNextIssue: boolean; // auto-open next comic in library on last page
  lensPower: number; // 2, 2.5, 3
}

export interface ComicProgressEntry {
  page: number; // 1-based
  totalPages: number;
  layout?: ComicLayoutMode;
  direction?: ComicDirection;
  zoom?: number;
  updatedAt: number;
}

interface ZipImageEntry {
  name: string;
  method: number; // 0=store, 8=deflate
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
  mime: string;
}

const PREFS_KEY = 'nexus_comic_prefs_v1';
const PROG_KEY = 'nexus_comic_progress_v1';
const STYLE_ID = 'nexus-comic-reader-styles';
const SHELF_MODAL_ID = 'nexus-comic-shelf-modal';
const VIEWER_ID = 'nexus-comic-viewer';

const IMG_EXT_MIME: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  avif: 'image/avif',
  bmp: 'image/bmp',
};

let deps: ComicReaderDeps | null = null;
let cachedPrefs: ComicGlobalPrefs | null = null;
let activeCleanup: (() => void) | null = null;

function esc(s: string): string {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function getExt(name: string): string {
  const m = String(name || '').toLowerCase().match(/\.([a-z0-9]+)$/);
  return m ? m[1] : '';
}

function isCbzFile(name: string): boolean {
  const ext = getExt(name);
  return ext === 'cbz' || ext === 'zip';
}

function isCbrFile(name: string): boolean {
  return getExt(name) === 'cbr';
}

function isComicCandidate(entry: ComicEntryLike): boolean {
  const ext = (entry.extension || getExt(entry.name)).toLowerCase();
  return ext === 'cbz' || ext === 'zip' || ext === 'pdf' || entry.category === 'pdf';
}

const naturalCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

export function setComicReaderDeps(next: ComicReaderDeps): void {
  deps = next;
}

export function getComicPrefs(): ComicGlobalPrefs {
  if (cachedPrefs) return { ...cachedPrefs };
  try {
    const raw = JSON.parse(localStorage.getItem(PREFS_KEY) || 'null');
    if (raw && typeof raw === 'object') {
      const layout: ComicLayoutMode =
        raw.defaultLayout === 'webtoon' || raw.defaultLayout === 'spread' ? raw.defaultLayout : 'single';
      const direction: ComicDirection = raw.defaultDirection === 'rtl' ? 'rtl' : 'ltr';
      const br = Number(raw.brightness);
      const gap = Number(raw.pageGapPx);
      const autoSec = Number(raw.autoNextSec);
      const lp = Number(raw.lensPower);
      cachedPrefs = {
        defaultLayout: layout,
        defaultDirection: direction,
        brightness: Number.isFinite(br) ? Math.min(1, Math.max(0.35, br)) : 1,
        pageGapPx: Number.isFinite(gap) ? Math.min(24, Math.max(0, Math.round(gap))) : 0,
        autoNextSec: Number.isFinite(autoSec) && autoSec > 0 ? Math.min(60, Math.max(3, Math.round(autoSec))) : 0,
        autoNextIssue: typeof raw.autoNextIssue === 'boolean' ? raw.autoNextIssue : true,
        lensPower: lp === 2 || lp === 3 ? lp : 2.5,
      };
      return { ...cachedPrefs };
    }
  } catch {}
  cachedPrefs = {
    defaultLayout: 'single',
    defaultDirection: 'ltr',
    brightness: 1,
    pageGapPx: 0,
    autoNextSec: 0,
    autoNextIssue: true,
    lensPower: 2.5,
  };
  return { ...cachedPrefs };
}

export function saveComicPrefs(patch: Partial<ComicGlobalPrefs>): ComicGlobalPrefs {
  const cur = getComicPrefs();
  const next: ComicGlobalPrefs = {
    defaultLayout: patch.defaultLayout ?? cur.defaultLayout,
    defaultDirection: patch.defaultDirection ?? cur.defaultDirection,
    brightness:
      typeof patch.brightness === 'number'
        ? Math.min(1, Math.max(0.35, Math.round(patch.brightness * 100) / 100))
        : cur.brightness,
    pageGapPx:
      typeof patch.pageGapPx === 'number' ? Math.min(24, Math.max(0, Math.round(patch.pageGapPx))) : cur.pageGapPx,
    autoNextSec:
      typeof patch.autoNextSec === 'number'
        ? patch.autoNextSec <= 0
          ? 0
          : Math.min(60, Math.max(3, Math.round(patch.autoNextSec)))
        : cur.autoNextSec,
    autoNextIssue: typeof patch.autoNextIssue === 'boolean' ? patch.autoNextIssue : cur.autoNextIssue,
    lensPower:
      typeof patch.lensPower === 'number'
        ? patch.lensPower <= 2
          ? 2
          : patch.lensPower >= 3
            ? 3
            : 2.5
        : cur.lensPower,
  };
  cachedPrefs = next;
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(next));
  } catch {}
  return { ...next };
}

export function reloadComicCache(): void {
  cachedPrefs = null;
  getComicPrefs();
}

function loadProgressMap(): Record<string, ComicProgressEntry> {
  try {
    const raw = JSON.parse(localStorage.getItem(PROG_KEY) || '{}');
    if (raw && typeof raw === 'object') return raw as Record<string, ComicProgressEntry>;
  } catch {}
  return {};
}

export function getComicProgress(id: string): ComicProgressEntry | null {
  const m = loadProgressMap();
  return m[id] || null;
}

function saveComicProgress(id: string, entry: ComicProgressEntry): void {
  if (!id) return;
  try {
    const m = loadProgressMap();
    m[id] = entry;
    const keys = Object.keys(m);
    if (keys.length > 300) {
      keys.sort((a, b) => (m[b]?.updatedAt || 0) - (m[a]?.updatedAt || 0));
      const trimmed: Record<string, ComicProgressEntry> = {};
      for (const k of keys.slice(0, 300)) trimmed[k] = m[k];
      localStorage.setItem(PROG_KEY, JSON.stringify(trimmed));
      return;
    }
    localStorage.setItem(PROG_KEY, JSON.stringify(m));
  } catch {}
}

// =========================================================================
// PURE OFFLINE .CBZ / .ZIP PARSER (reads only Central Directory + requested page)
// =========================================================================

async function parseZipImages(blob: Blob): Promise<ZipImageEntry[]> {
  const fileSize = blob.size;
  if (fileSize < 22) throw new Error('Archive is too small to be a valid .CBZ file.');

  const tailSize = Math.min(fileSize, 65557);
  const tailStart = fileSize - tailSize;
  const tailBuf = await blob.slice(tailStart, fileSize).arrayBuffer();
  const tailView = new DataView(tailBuf);

  // Locate End of Central Directory (0x06054b50) searching backwards
  let eocdOffset = -1;
  for (let i = tailSize - 22; i >= 0; i--) {
    if (tailView.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new Error('Could not find ZIP directory. Make sure this is a valid .CBZ / .ZIP comic.');
  }

  const cdSize = tailView.getUint32(eocdOffset + 12, true);
  const cdOffset = tailView.getUint32(eocdOffset + 16, true);
  if (cdOffset === 0xffffffff || cdSize === 0xffffffff) {
    throw new Error('ZIP64 comic archives are not supported yet.');
  }
  if (cdOffset + cdSize > fileSize) {
    throw new Error('ZIP directory is truncated or corrupted.');
  }

  const cdBuf = await blob.slice(cdOffset, cdOffset + cdSize).arrayBuffer();
  const cdView = new DataView(cdBuf);
  const decoder = new TextDecoder('utf-8', { fatal: false });
  const pages: ZipImageEntry[] = [];

  let pos = 0;
  while (pos + 46 <= cdView.byteLength) {
    if (cdView.getUint32(pos, true) !== 0x02014b50) break;
    const method = cdView.getUint16(pos + 10, true);
    const compressedSize = cdView.getUint32(pos + 20, true);
    const uncompressedSize = cdView.getUint32(pos + 24, true);
    const nameLen = cdView.getUint16(pos + 28, true);
    const extraLen = cdView.getUint16(pos + 30, true);
    const commentLen = cdView.getUint16(pos + 32, true);
    const localHeaderOffset = cdView.getUint32(pos + 42, true);

    const nameBytes = new Uint8Array(cdBuf, pos + 46, nameLen);
    const rawName = decoder.decode(nameBytes);
    pos += 46 + nameLen + extraLen + commentLen;

    // Skip directories and macOS / Windows metadata files
    if (rawName.endsWith('/') || rawName.includes('__MACOSX/')) continue;
    const baseName = rawName.split('/').pop() || rawName;
    if (baseName.startsWith('.') || /^thumbs\.db$/i.test(baseName)) continue;
    const ext = getExt(baseName);
    const mime = IMG_EXT_MIME[ext];
    if (!mime) continue;
    if (method !== 0 && method !== 8) continue;

    pages.push({
      name: rawName,
      method,
      compressedSize,
      uncompressedSize,
      localHeaderOffset,
      mime,
    });
  }

  if (pages.length === 0) {
    throw new Error('No comic page images (JPG/PNG/WebP) found inside this archive.');
  }
  pages.sort((a, b) => naturalCollator.compare(a.name, b.name));
  return pages;
}

async function extractZipPageBlob(blob: Blob, entry: ZipImageEntry): Promise<Blob> {
  const lhBuf = await blob
    .slice(entry.localHeaderOffset, entry.localHeaderOffset + 30)
    .arrayBuffer();
  const lhView = new DataView(lhBuf);
  if (lhView.byteLength < 30 || lhView.getUint32(0, true) !== 0x04034b50) {
    throw new Error('Invalid page header inside .CBZ archive.');
  }
  const nameLen = lhView.getUint16(26, true);
  const extraLen = lhView.getUint16(28, true);
  const dataStart = entry.localHeaderOffset + 30 + nameLen + extraLen;
  const compBlob = blob.slice(dataStart, dataStart + entry.compressedSize);

  if (entry.method === 0) {
    return new Blob([compBlob], { type: entry.mime });
  }
  if (typeof DecompressionStream !== 'function') {
    throw new Error('This browser does not support compressed .CBZ decoding (DecompressionStream).');
  }
  const ds = new DecompressionStream('deflate-raw');
  const stream = compBlob.stream().pipeThrough(ds);
  const outBuf = await new Response(stream).arrayBuffer();
  return new Blob([outBuf], { type: entry.mime });
}

// =========================================================================
// PAGE SOURCE ABSTRACTION (CBZ/ZIP or PDF)
// =========================================================================

interface ComicSource {
  totalPages: number;
  getPageUrl: (pageNum1Based: number, targetWidth: number) => Promise<string>;
  dispose: () => void;
}

async function openCbzSource(file: File): Promise<ComicSource> {
  const pages = await parseZipImages(file);
  const urlCache = new Map<number, string>();
  const inflight = new Map<number, Promise<string>>();

  const trimCache = (keepAround: number) => {
    if (urlCache.size <= 22) return;
    const keys = Array.from(urlCache.keys()).sort(
      (a, b) => Math.abs(b - keepAround) - Math.abs(a - keepAround),
    );
    while (urlCache.size > 16 && keys.length > 0) {
      const k = keys.shift()!;
      const u = urlCache.get(k);
      if (u) {
        try {
          URL.revokeObjectURL(u);
        } catch {}
      }
      urlCache.delete(k);
    }
  };

  return {
    totalPages: pages.length,
    getPageUrl: async (pageNum) => {
      if (urlCache.has(pageNum)) return urlCache.get(pageNum)!;
      if (inflight.has(pageNum)) return inflight.get(pageNum)!;
      const p = (async () => {
        const idx = pageNum - 1;
        if (idx < 0 || idx >= pages.length) throw new Error('Page out of range');
        const b = await extractZipPageBlob(file, pages[idx]);
        const url = URL.createObjectURL(b);
        urlCache.set(pageNum, url);
        trimCache(pageNum);
        return url;
      })();
      inflight.set(pageNum, p);
      try {
        return await p;
      } finally {
        inflight.delete(pageNum);
      }
    },
    dispose: () => {
      for (const u of urlCache.values()) {
        try {
          URL.revokeObjectURL(u);
        } catch {}
      }
      urlCache.clear();
      inflight.clear();
    },
  };
}

async function openPdfComicSource(file: File): Promise<ComicSource> {
  const getter = (window as any).__NEXUS_GET_PDFJS__;
  if (typeof getter !== 'function') {
    throw new Error('PDF engine is still loading — please try again in a second.');
  }
  const pdfjs = await getter();
  let pdfBlobUrl: string | null = null;
  let doc: any = null;
  if (file.size > 6 * 1024 * 1024 && typeof URL !== 'undefined' && URL.createObjectURL) {
    try {
      pdfBlobUrl = URL.createObjectURL(file);
      doc = await pdfjs.getDocument({
        url: pdfBlobUrl,
        rangeChunkSize: 262144,
        disableAutoFetch: true,
      }).promise;
    } catch {
      if (pdfBlobUrl) {
        try {
          URL.revokeObjectURL(pdfBlobUrl);
        } catch {}
        pdfBlobUrl = null;
      }
      doc = null;
    }
  }
  if (!doc) {
    const ab = await file.arrayBuffer();
    doc = await pdfjs.getDocument({ data: new Uint8Array(ab) }).promise;
  }

  const urlCache = new Map<string, string>();
  const inflight = new Map<string, Promise<string>>();

  const trimCache = () => {
    if (urlCache.size <= 14) return;
    const keys = Array.from(urlCache.keys());
    while (urlCache.size > 10 && keys.length > 0) {
      const k = keys.shift()!;
      const u = urlCache.get(k);
      if (u && u.startsWith('blob:')) {
        try {
          URL.revokeObjectURL(u);
        } catch {}
      }
      urlCache.delete(k);
    }
  };

  return {
    totalPages: doc.numPages || 1,
    getPageUrl: async (pageNum, targetWidth) => {
      const wBucket = Math.min(1600, Math.max(480, Math.round(targetWidth / 120) * 120));
      const key = `${pageNum}:${wBucket}`;
      if (urlCache.has(key)) return urlCache.get(key)!;
      if (inflight.has(key)) return inflight.get(key)!;
      const p = (async () => {
        const page = await doc.getPage(pageNum);
        const vp1 = page.getViewport({ scale: 1 });
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        const scale = Math.min(3, (wBucket * dpr) / Math.max(1, vp1.width));
        const vp = page.getViewport({ scale });
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.floor(vp.width));
        canvas.height = Math.max(1, Math.floor(vp.height));
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('Canvas unavailable');
        await page.render({ canvasContext: ctx, viewport: vp, canvas }).promise;
        const blobOut = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/jpeg', 0.88));
        canvas.width = 0;
        canvas.height = 0;
        const url = blobOut ? URL.createObjectURL(blobOut) : '';
        if (!url) throw new Error('Could not render comic page');
        urlCache.set(key, url);
        trimCache();
        return url;
      })();
      inflight.set(key, p);
      try {
        return await p;
      } finally {
        inflight.delete(key);
      }
    },
    dispose: () => {
      for (const u of urlCache.values()) {
        if (u.startsWith('blob:')) {
          try {
            URL.revokeObjectURL(u);
          } catch {}
        }
      }
      urlCache.clear();
      inflight.clear();
      try {
        if (doc && typeof doc.destroy === 'function') doc.destroy();
      } catch {}
      if (pdfBlobUrl) {
        try {
          URL.revokeObjectURL(pdfBlobUrl);
        } catch {}
      }
    },
  };
}

// =========================================================================
// STYLES
// =========================================================================

function injectStyles(): void {
  if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    .nxcm-shelf-backdrop {
      position: fixed; inset: 0; z-index: 98;
      background: rgba(4, 4, 6, 0.88);
      display: flex; align-items: flex-end; justify-content: center;
      font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      color: #f4f4f5;
    }
    @media (min-width: 640px) {
      .nxcm-shelf-backdrop { align-items: center; padding: 16px; }
      .nxcm-shelf-sheet { border-radius: 22px !important; max-height: min(86dvh, 700px) !important; }
    }
    .nxcm-shelf-sheet {
      width: 100%; max-width: 520px; max-height: 88dvh;
      display: flex; flex-direction: column;
      background: #0c0c10; border: 1px solid rgba(255, 255, 255, 0.1);
      border-radius: 22px 22px 0 0; overflow: hidden; box-sizing: border-box;
    }
    .nxcm-handle {
      width: 36px; height: 4px; border-radius: 9999px;
      background: rgba(255, 255, 255, 0.16); margin: 9px auto 2px; flex-shrink: 0;
    }
    .nxcm-head {
      display: flex; align-items: center; justify-content: space-between; gap: 12px;
      padding: 10px 18px 13px; border-bottom: 1px solid rgba(255, 255, 255, 0.08);
    }
    .nxcm-title { font-size: 15.5px; font-weight: 700; color: #fafafa; letter-spacing: -0.01em; }
    .nxcm-sub { font-size: 11.5px; color: #8e8e98; margin-top: 2px; }
    .nxcm-close {
      width: 36px; height: 36px; border-radius: 9999px;
      border: 1px solid rgba(255, 255, 255, 0.1); background: #16161c; color: #d4d4d8;
      display: inline-flex; align-items: center; justify-content: center; cursor: pointer;
    }
    .nxcm-close:active { transform: scale(0.94); }
    .nxcm-body {
      flex: 1; overflow-y: auto; padding: 16px 18px 24px;
      display: flex; flex-direction: column; gap: 18px;
    }
    .nxcm-sec {
      display: flex; flex-direction: column; gap: 10px;
    }
    .nxcm-sec + .nxcm-sec {
      padding-top: 16px; border-top: 1px solid rgba(255, 255, 255, 0.07);
    }
    .nxcm-lbl { font-size: 12.5px; font-weight: 600; color: #e4e4e7; }
    .nxcm-hint { font-size: 11.5px; color: #8e8e98; line-height: 1.4; }
    .nxcm-cta {
      min-height: 46px; padding: 0 16px; border-radius: 12px;
      border: 0; background: #f4f4f5; color: #09090b;
      font-size: 13px; font-weight: 700; cursor: pointer;
      display: flex; align-items: center; justify-content: center; gap: 8px;
      width: 100%;
    }
    .nxcm-cta:active { opacity: 0.9; transform: scale(0.99); }
    .nxcm-seg {
      display: flex; align-items: center; gap: 3px;
      background: #14141a; border: 1px solid rgba(255, 255, 255, 0.07);
      border-radius: 11px; padding: 3px;
    }
    .nxcm-seg-btn {
      flex: 1; min-height: 36px; padding: 0 10px; border-radius: 8px;
      border: 0; background: transparent; color: #8e8e98;
      font-size: 12px; font-weight: 600; cursor: pointer; white-space: nowrap;
      transition: background 140ms ease, color 140ms ease;
    }
    .nxcm-seg-btn.is-on {
      background: #272730; color: #ffffff;
    }
    .nxcm-row-split {
      display: flex; align-items: center; justify-content: space-between; gap: 12px;
      min-height: 40px;
    }
    .nxcm-switch {
      min-height: 34px; padding: 0 12px; border-radius: 9px;
      border: 1px solid rgba(255, 255, 255, 0.1); background: #16161c; color: #a1a1aa;
      font-size: 12px; font-weight: 600; cursor: pointer; white-space: nowrap;
    }
    .nxcm-switch.is-on {
      background: #f4f4f5; border-color: #f4f4f5; color: #09090b;
    }
    .nxcm-item {
      display: flex; align-items: center; justify-content: space-between; gap: 12px;
      padding: 11px 4px; border-bottom: 1px solid rgba(255, 255, 255, 0.06);
    }
    .nxcm-item:last-child { border-bottom: 0; }
    .nxcm-name { font-size: 13px; font-weight: 600; color: #f4f4f5; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .nxcm-open-btn {
      min-height: 36px; padding: 0 14px; border-radius: 10px;
      border: 1px solid rgba(255, 255, 255, 0.12); background: #191920; color: #fafafa;
      font-size: 12px; font-weight: 600; cursor: pointer; flex-shrink: 0;
    }

    /* Fullscreen Comic Viewer */
    .nxcm-viewer {
      position: fixed; inset: 0; z-index: 120;
      background: #050507; color: #f4f4f5;
      display: flex; flex-direction: column;
      font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      user-select: none; -webkit-user-select: none;
    }
    .nxcm-v-bar {
      position: absolute; left: 0; right: 0; z-index: 5;
      background: rgba(9, 9, 12, 0.94);
      transition: transform 180ms cubic-bezier(0.16, 1, 0.3, 1), opacity 180ms ease;
    }
    .nxcm-v-top {
      top: 0; display: flex; align-items: center; gap: 10px;
      padding: max(10px, env(safe-area-inset-top)) 14px 10px;
      border-bottom: 1px solid rgba(255, 255, 255, 0.08);
    }
    .nxcm-v-bot {
      bottom: 0; display: flex; flex-direction: column; gap: 6px;
      padding: 8px 14px max(10px, env(safe-area-inset-bottom));
      border-top: 1px solid rgba(255, 255, 255, 0.08);
    }
    .nxcm-viewer.bars-hidden .nxcm-v-top { transform: translateY(-100%); opacity: 0; pointer-events: none; }
    .nxcm-viewer.bars-hidden .nxcm-v-bot { transform: translateY(100%); opacity: 0; pointer-events: none; }
    .nxcm-v-title { font-size: 13.5px; font-weight: 600; color: #fafafa; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .nxcm-v-meta { font-size: 11px; color: #8e8e98; font-variant-numeric: tabular-nums; margin-top: 1px; }
    .nxcm-v-back {
      width: 40px; height: 40px; border-radius: 11px;
      border: 0; background: rgba(255, 255, 255, 0.06); color: #f4f4f5;
      display: inline-flex; align-items: center; justify-content: center; cursor: pointer; flex-shrink: 0;
    }
    .nxcm-v-back:active { background: rgba(255, 255, 255, 0.14); }
    .nxcm-v-stage {
      flex: 1; width: 100%; height: 100%;
      overflow: auto; -webkit-overflow-scrolling: touch;
      display: flex; align-items: center; justify-content: center;
      position: relative; background: #050507;
    }
    .nxcm-v-stage.is-webtoon {
      display: block; overflow-y: auto; overflow-x: hidden;
    }
    .nxcm-v-stage.lens-active {
      touch-action: none; cursor: crosshair;
    }
    .nxcm-lens {
      position: fixed; z-index: 9; width: 184px; height: 184px;
      border-radius: 9999px; overflow: hidden; pointer-events: none;
      background: #050507; border: 1.5px solid rgba(255, 255, 255, 0.34);
      box-shadow: 0 12px 32px rgba(0, 0, 0, 0.72), inset 0 0 0 1px rgba(0, 0, 0, 0.45);
      display: none; will-change: left, top;
    }
    .nxcm-lens.is-on { display: block; }
    .nxcm-lens-img {
      position: absolute; left: 0; top: 0; max-width: none; max-height: none;
      transform-origin: 0 0; pointer-events: none; user-select: none; -webkit-user-select: none;
    }
    .nxcm-lens-reticle {
      position: absolute; left: 50%; top: 50%; width: 6px; height: 6px;
      margin: -3px 0 0 -3px; border-radius: 9999px;
      border: 1px solid rgba(255, 255, 255, 0.5); background: rgba(9, 9, 12, 0.4);
      pointer-events: none;
    }
    .nxcm-v-img {
      display: block; max-width: 100%; max-height: 100%;
      width: auto; height: auto; object-fit: contain;
      margin: 0 auto;
    }
    .nxcm-v-spread {
      display: flex; align-items: center; justify-content: center;
      gap: 2px; max-width: 100%; max-height: 100%;
    }
    .nxcm-v-spread img {
      display: block; max-width: 50%; max-height: 100dvh; object-fit: contain;
    }
    .nxcm-wt-page {
      width: 100%; display: block; margin: 0 auto;
      background: #09090c; min-height: 220px; position: relative;
    }
    .nxcm-wt-page img { width: 100%; height: auto; display: block; }
    .nxcm-wt-ph {
      position: absolute; inset: 0; display: flex; align-items: center; justify-content: center;
      color: #52525b; font-size: 12px; font-weight: 500;
    }
    /* Sleek thin scrubber */
    .nxcm-v-scrub {
      display: flex; align-items: center; gap: 10px; padding: 0 2px;
    }
    .nxcm-v-slider {
      flex: 1; -webkit-appearance: none; appearance: none; height: 3px;
      background: rgba(255, 255, 255, 0.16); border-radius: 9999px; outline: none; cursor: pointer;
      accent-color: #f4f4f5;
    }
    .nxcm-v-slider::-webkit-slider-thumb {
      -webkit-appearance: none; appearance: none; width: 14px; height: 14px; border-radius: 9999px;
      background: #ffffff; border: 0; cursor: pointer;
    }
    .nxcm-v-pgnum {
      font-size: 11px; font-weight: 600; color: #a1a1aa;
      font-variant-numeric: tabular-nums; min-width: 44px; text-align: right; white-space: nowrap;
    }
    /* Minimal 4-action bottom transport grid */
    .nxcm-v-nav {
      display: grid; grid-template-columns: repeat(4, 1fr); gap: 4px;
    }
    .nxcm-v-tool {
      min-height: 44px; padding: 4px 6px; border-radius: 11px;
      border: 0; background: transparent; color: #a1a1aa;
      display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 3px;
      font-size: 10.5px; font-weight: 600; cursor: pointer;
      transition: background 140ms ease, color 140ms ease;
    }
    .nxcm-v-tool:active { background: rgba(255, 255, 255, 0.08); }
    .nxcm-v-tool.is-on {
      background: rgba(255, 255, 255, 0.12); color: #ffffff;
    }
    .nxcm-v-loading {
      position: absolute; inset: 0; display: flex; flex-direction: column;
      align-items: center; justify-content: center; gap: 10px;
      color: #a1a1aa; font-size: 13px; text-align: center; padding: 20px;
    }
    .nxcm-v-badge {
      position: fixed; bottom: max(12px, env(safe-area-inset-bottom)); right: 12px;
      z-index: 4; padding: 3px 8px; border-radius: 8px;
      background: rgba(9, 9, 12, 0.72); border: 1px solid rgba(255, 255, 255, 0.08);
      color: #d4d4d8; font-size: 11px; font-weight: 600; font-variant-numeric: tabular-nums;
      pointer-events: none; opacity: 0; transition: opacity 160ms ease;
    }
    .nxcm-viewer.bars-hidden .nxcm-v-badge { opacity: 1; }
    .nxcm-v-autoline {
      position: fixed; top: 0; left: 0; right: 0; height: 2px;
      z-index: 6; background: rgba(255, 255, 255, 0.08); pointer-events: none; display: none;
    }
    .nxcm-v-autoline.is-on { display: block; }
    .nxcm-v-autoprogress {
      height: 100%; width: 0%; background: var(--nx-np-accent, #ffffff);
      transition: width 180ms linear;
    }
    /* Floating Reader Settings Popover */
    .nxcm-pop-wrap {
      position: fixed; inset: 0; z-index: 7; background: rgba(0, 0, 0, 0.45);
      display: none; align-items: flex-end; justify-content: center;
      padding: 0 10px calc(92px + env(safe-area-inset-bottom));
    }
    .nxcm-pop-wrap.is-open { display: flex; }
    .nxcm-pop {
      width: 100%; max-width: 440px; max-height: min(74dvh, 540px); overflow-y: auto;
      border-radius: 18px; background: #121217; border: 1px solid rgba(255, 255, 255, 0.11);
      padding: 16px; display: flex; flex-direction: column; gap: 14px;
      box-sizing: border-box;
    }
    .nxcm-pop-lbl {
      font-size: 11.5px; font-weight: 600; color: #8e8e98; margin-bottom: 6px;
    }
  `;
  document.head.appendChild(style);
}

// =========================================================================
// FULLSCREEN COMIC VIEWER
// =========================================================================

export function closeComicViewer(): void {
  stopImageSpeech();
  if (activeCleanup) {
    activeCleanup();
    activeCleanup = null;
  }
  document.getElementById(VIEWER_ID)?.remove();
}

export async function openComicViewer(entry: ComicEntryLike): Promise<void> {
  if (typeof document === 'undefined') return;
  injectStyles();
  closeComicShelfModal();
  closeComicViewer();

  if (isCbrFile(entry.name)) {
    deps?.showToast('.CBR (RAR) isn’t supported yet — convert to .CBZ or .PDF to read.');
    return;
  }

  const svgBack = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 12H5"/><polyline points="12 19 5 12 12 5"/></svg>`;
  const svgAutoPlay = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="6 4 20 12 6 20 6 4"/></svg>`;
  const svgAutoPause = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/></svg>`;
  const svgListen = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 18v-6a9 9 0 0 1 18 0v6"/><path d="M21 19a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3zM3 19a2 2 0 0 0 2 2h1a2 2 0 0 0 2-2v-3a2 2 0 0 0-2-2H3z"/></svg>`;
  const svgLens = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/><circle cx="11" cy="11" r="2.5"/></svg>`;
  const svgTune = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="4" y1="21" x2="4" y2="14"/><line x1="4" y1="10" x2="4" y2="3"/><line x1="12" y1="21" x2="12" y2="12"/><line x1="12" y1="8" x2="12" y2="3"/><line x1="20" y1="21" x2="20" y2="16"/><line x1="20" y1="12" x2="20" y2="3"/><line x1="1" y1="14" x2="7" y2="14"/><line x1="9" y1="8" x2="15" y2="8"/><line x1="17" y1="16" x2="23" y2="16"/></svg>`;

  const root = document.createElement('div');
  root.id = VIEWER_ID;
  root.className = 'nxcm-viewer';
  root.innerHTML = `
    <div class="nxcm-v-autoline" data-nxcm-autoline><div class="nxcm-v-autoprogress" data-nxcm-autoprog></div></div>
    <div class="nxcm-v-bar nxcm-v-top">
      <button type="button" class="nxcm-v-back" data-nxcm-back aria-label="Back">${svgBack}</button>
      <div style="min-width:0;flex:1;">
        <div class="nxcm-v-title">${esc(entry.name.replace(/\.(cbz|zip|pdf)$/i, ''))}</div>
        <div class="nxcm-v-meta" data-nxcm-topcount>Loading…</div>
      </div>
    </div>
    <div class="nxcm-v-stage" data-nxcm-stage>
      <div class="nxcm-v-loading" data-nxcm-loading>Opening comic…</div>
    </div>
    <div class="nxcm-lens" data-nxcm-lens>
      <img class="nxcm-lens-img" data-nxcm-lensimg alt="" />
      <div class="nxcm-lens-reticle"></div>
    </div>
    <div class="nxcm-v-badge" data-nxcm-corner>1 / ?</div>
    <div class="nxcm-pop-wrap" data-nxcm-popwrap>
      <div class="nxcm-pop" data-nxcm-pop>
        <div>
          <div class="nxcm-pop-lbl">Page Layout</div>
          <div class="nxcm-seg">
            <button type="button" class="nxcm-seg-btn" data-nxcm-mode="single">Single</button>
            <button type="button" class="nxcm-seg-btn" data-nxcm-mode="spread">2-Page</button>
            <button type="button" class="nxcm-seg-btn" data-nxcm-mode="webtoon">Webtoon</button>
          </div>
        </div>
        <div>
          <div class="nxcm-pop-lbl">Reading Direction</div>
          <div class="nxcm-seg">
            <button type="button" class="nxcm-seg-btn" data-nxcm-dir="ltr">Left to Right</button>
            <button type="button" class="nxcm-seg-btn" data-nxcm-dir="rtl">Manga (Right to Left)</button>
          </div>
        </div>
        <div>
          <div class="nxcm-pop-lbl">Magnifying Lens Power</div>
          <div class="nxcm-seg">
            <button type="button" class="nxcm-seg-btn" data-nxcm-lenspow="2">2×</button>
            <button type="button" class="nxcm-seg-btn" data-nxcm-lenspow="2.5">2.5×</button>
            <button type="button" class="nxcm-seg-btn" data-nxcm-lenspow="3">3×</button>
          </div>
        </div>
        <div>
          <div class="nxcm-pop-lbl">Page Zoom</div>
          <div class="nxcm-seg">
            <button type="button" class="nxcm-seg-btn" data-nxcm-zoomstep="1">1×</button>
            <button type="button" class="nxcm-seg-btn" data-nxcm-zoomstep="1.35">1.35×</button>
            <button type="button" class="nxcm-seg-btn" data-nxcm-zoomstep="1.75">1.75×</button>
            <button type="button" class="nxcm-seg-btn" data-nxcm-zoomstep="2.25">2.25×</button>
          </div>
        </div>
        <div>
          <div class="nxcm-pop-lbl">Auto-Next Page / Scroll Timer</div>
          <div class="nxcm-seg">
            <button type="button" class="nxcm-seg-btn" data-nxcm-speed="0">Off</button>
            <button type="button" class="nxcm-seg-btn" data-nxcm-speed="5">5s</button>
            <button type="button" class="nxcm-seg-btn" data-nxcm-speed="8">8s</button>
            <button type="button" class="nxcm-seg-btn" data-nxcm-speed="12">12s</button>
            <button type="button" class="nxcm-seg-btn" data-nxcm-speed="20">20s</button>
            <button type="button" class="nxcm-seg-btn" data-nxcm-speed="30">30s</button>
          </div>
        </div>
        <div class="nxcm-row-split">
          <div>
            <div class="nxcm-lbl">Open Next Issue at End</div>
            <div class="nxcm-hint">Automatically load next comic when finishing</div>
          </div>
          <button type="button" class="nxcm-switch" data-nxcm-nextissue>Off</button>
        </div>
        <div>
          <div class="nxcm-row-split" style="min-height:24px;">
            <span class="nxcm-pop-lbl" style="margin:0;">Screen Brightness</span>
            <span class="nxcm-v-meta" data-nxcm-dimval>100%</span>
          </div>
          <input type="range" class="nxcm-v-slider" min="35" max="100" step="5" value="100" data-nxcm-dimslider style="width:100%;margin-top:8px;" />
        </div>
      </div>
    </div>
    <div class="nxcm-v-bar nxcm-v-bot">
      <div class="nxcm-v-scrub">
        <input type="range" class="nxcm-v-slider" min="1" max="1" value="1" data-nxcm-slider />
        <span class="nxcm-v-pgnum" data-nxcm-pglabel>1 / ?</span>
      </div>
      <div class="nxcm-v-nav">
        <button type="button" class="nxcm-v-tool" data-nxcm-auto title="Toggle Auto-Next">
          <span data-nxcm-autoicon>${svgAutoPlay}</span>
          <span data-nxcm-autolbl>Auto</span>
        </button>
        <button type="button" class="nxcm-v-tool" data-nxcm-ocr title="Read text aloud">
          ${svgListen}
          <span>Listen</span>
        </button>
        <button type="button" class="nxcm-v-tool" data-nxcm-lensbtn title="Magnifying Lens (drag anywhere on page)">
          ${svgLens}
          <span data-nxcm-lenslbl>Lens</span>
        </button>
        <button type="button" class="nxcm-v-tool" data-nxcm-tune title="Reader Options">
          ${svgTune}
          <span>Options</span>
        </button>
      </div>
    </div>
  `;
  document.body.appendChild(root);

  const stage = root.querySelector<HTMLElement>('[data-nxcm-stage]')!;
  const loadingEl = root.querySelector<HTMLElement>('[data-nxcm-loading]')!;
  const topCount = root.querySelector<HTMLElement>('[data-nxcm-topcount]')!;
  const pgLabel = root.querySelector<HTMLElement>('[data-nxcm-pglabel]')!;
  const cornerBadge = root.querySelector<HTMLElement>('[data-nxcm-corner]')!;
  const slider = root.querySelector<HTMLInputElement>('[data-nxcm-slider]')!;
  const lensEl = root.querySelector<HTMLElement>('[data-nxcm-lens]')!;
  const lensImg = root.querySelector<HTMLImageElement>('[data-nxcm-lensimg]')!;
  const lensBtn = root.querySelector<HTMLButtonElement>('[data-nxcm-lensbtn]')!;
  const lensLbl = root.querySelector<HTMLElement>('[data-nxcm-lenslbl]')!;
  const ocrBtn = root.querySelector<HTMLButtonElement>('[data-nxcm-ocr]')!;
  const autoBtn = root.querySelector<HTMLButtonElement>('[data-nxcm-auto]')!;
  const autoIcon = root.querySelector<HTMLElement>('[data-nxcm-autoicon]')!;
  const autoLbl = root.querySelector<HTMLElement>('[data-nxcm-autolbl]')!;
  const tuneBtn = root.querySelector<HTMLButtonElement>('[data-nxcm-tune]')!;
  const popWrap = root.querySelector<HTMLElement>('[data-nxcm-popwrap]')!;
  const popCard = root.querySelector<HTMLElement>('[data-nxcm-pop]')!;
  const autoLine = root.querySelector<HTMLElement>('[data-nxcm-autoline]')!;
  const autoProg = root.querySelector<HTMLElement>('[data-nxcm-autoprog]')!;
  const nextIssueBtn = root.querySelector<HTMLButtonElement>('[data-nxcm-nextissue]')!;
  const dimSlider = root.querySelector<HTMLInputElement>('[data-nxcm-dimslider]')!;
  const dimVal = root.querySelector<HTMLElement>('[data-nxcm-dimval]')!;

  let disposed = false;
  let source: ComicSource | null = null;
  let webtoonObserver: IntersectionObserver | null = null;

  const globalPrefs = getComicPrefs();
  const saved = getComicProgress(entry.id);
  let currentPage = saved?.page && saved.page >= 1 ? saved.page : 1;
  let totalPages = saved?.totalPages || 0;
  let layout: ComicLayoutMode = saved?.layout || globalPrefs.defaultLayout;
  let direction: ComicDirection = saved?.direction || globalPrefs.defaultDirection;
  let zoom = saved?.zoom && saved.zoom >= 1 ? saved.zoom : 1;
  let brightness = globalPrefs.brightness;
  let autoNextSec = globalPrefs.autoNextSec;
  let lastAutoSpeed = autoNextSec > 0 ? autoNextSec : 8;
  let autoNextIssue = globalPrefs.autoNextIssue;
  let lensPower = globalPrefs.lensPower;
  let lensEnabled = false;
  let barsHidden = false;
  let optionsOpen = false;
  let renderGen = 0;

  let isPageRendering = false;
  let ocrOverlayOpen = false;
  let isTouching = false;
  let touchResumeAt = 0;
  let autoElapsedMs = 0;
  let autoTimerId: number | null = null;
  let webtoonRafId: number | null = null;
  let lastRafTs = 0;
  let webtoonScrollCarry = 0;

  const getNextComicCandidate = (): ComicEntryLike | null => {
    const list = (deps?.getLibraryEntries() || []).filter(isComicCandidate);
    if (list.length <= 1) return null;
    const sorted = [...list].sort((a, b) => naturalCollator.compare(a.name, b.name));
    const idx = sorted.findIndex((x) => x.id === entry.id || x.name === entry.name);
    if (idx < 0 || idx + 1 >= sorted.length) return null;
    return sorted[idx + 1];
  };

  const tryOpenNextIssue = (): boolean => {
    if (!autoNextIssue) return false;
    const nextEntry = getNextComicCandidate();
    if (!nextEntry) return false;
    deps?.showToast(`Auto-Next: ${nextEntry.name.replace(/\.(cbz|zip|pdf)$/i, '')}`);
    void openComicViewer(nextEntry);
    return true;
  };

  const stopAutoLoops = () => {
    if (autoTimerId !== null) {
      window.clearInterval(autoTimerId);
      autoTimerId = null;
    }
    if (webtoonRafId !== null) {
      window.cancelAnimationFrame(webtoonRafId);
      webtoonRafId = null;
    }
    lastRafTs = 0;
    webtoonScrollCarry = 0;
  };

  const syncAutoLoops = () => {
    stopAutoLoops();
    if (disposed || autoNextSec <= 0) {
      autoProg.style.width = '0%';
      return;
    }
    if (layout === 'webtoon') {
      autoProg.style.width = '100%';
      const pxPerSecMap: Record<number, number> = { 5: 80, 8: 48, 12: 32, 20: 19, 30: 12 };
      const tick = (ts: number) => {
        if (disposed || autoNextSec <= 0 || layout !== 'webtoon') return;
        if (!lastRafTs) lastRafTs = ts;
        const dt = Math.min(80, Math.max(0, ts - lastRafTs));
        lastRafTs = ts;

        if (!document.hidden && !ocrOverlayOpen && !optionsOpen && !isTouching && Date.now() >= touchResumeAt && source) {
          const pxPerSec = pxPerSecMap[autoNextSec] || Math.max(12, Math.round(380 / Math.max(3, autoNextSec)));
          webtoonScrollCarry += (pxPerSec * dt) / 1000;
          if (webtoonScrollCarry >= 1) {
            const stepPx = Math.floor(webtoonScrollCarry);
            webtoonScrollCarry -= stepPx;
            const prevTop = stage.scrollTop;
            stage.scrollTop += stepPx;
            if (stage.scrollHeight > stage.clientHeight + 20 && stage.scrollTop + stage.clientHeight >= stage.scrollHeight - 4 && stage.scrollTop === prevTop) {
              if (!tryOpenNextIssue()) {
                autoNextSec = 0;
                saveComicPrefs({ autoNextSec: 0 });
                updateHud();
                deps?.showToast('Reached end of comic');
              }
              return;
            }
          }
        }
        webtoonRafId = window.requestAnimationFrame(tick);
      };
      webtoonRafId = window.requestAnimationFrame(tick);
      return;
    }

    autoTimerId = window.setInterval(() => {
      if (disposed || autoNextSec <= 0 || layout === 'webtoon' || !totalPages) return;
      if (document.hidden || ocrOverlayOpen || optionsOpen || isTouching || isPageRendering) return;
      autoElapsedMs += 200;
      const targetMs = autoNextSec * 1000;
      autoProg.style.width = `${Math.min(100, (autoElapsedMs / targetMs) * 100).toFixed(1)}%`;
      if (autoElapsedMs >= targetMs) {
        autoElapsedMs = 0;
        autoProg.style.width = '0%';
        const step = layout === 'spread' ? 2 : 1;
        if (currentPage + step <= totalPages) {
          currentPage = Math.min(totalPages, currentPage + step);
          void renderCurrent();
        } else if (currentPage < totalPages) {
          currentPage = totalPages;
          void renderCurrent();
        } else if (!tryOpenNextIssue()) {
          autoNextSec = 0;
          saveComicPrefs({ autoNextSec: 0 });
          updateHud();
          deps?.showToast('Reached end of comic');
        }
      }
    }, 200);
  };

  const LENS_SIZE = 184;
  const LENS_HALF = LENS_SIZE / 2;
  const hiResLensUrls = new Map<number, string>();
  let holdLensActive = false;
  let lensShowing = false;
  let activeLensPg = 0;

  const hideLens = () => {
    lensShowing = false;
    lensEl.classList.remove('is-on');
  };

  const getRenderedImageBox = (img: HTMLImageElement) => {
    const r = img.getBoundingClientRect();
    const nw = img.naturalWidth || r.width;
    const nh = img.naturalHeight || r.height;
    if (!nw || !nh || !r.width || !r.height) return r;
    const scale = Math.min(r.width / nw, r.height / nh);
    const rw = nw * scale;
    const rh = nh * scale;
    return {
      left: r.left + (r.width - rw) / 2,
      top: r.top + (r.height - rh) / 2,
      width: rw,
      height: rh,
      right: r.left + (r.width + rw) / 2,
      bottom: r.top + (r.height + rh) / 2,
    };
  };

  const findTargetImageAt = (cx: number, cy: number): HTMLImageElement | null => {
    const els = document.elementsFromPoint(cx, cy);
    for (const el of els) {
      if (el instanceof HTMLImageElement && stage.contains(el) && el.src) {
        return el;
      }
    }
    const imgs = Array.from(stage.querySelectorAll<HTMLImageElement>('img'));
    let best: HTMLImageElement | null = null;
    let bestDist = Infinity;
    for (const img of imgs) {
      if (!img.src) continue;
      const box = getRenderedImageBox(img);
      const clampedX = Math.min(box.right, Math.max(box.left, cx));
      const clampedY = Math.min(box.bottom, Math.max(box.top, cy));
      const d = Math.hypot(cx - clampedX, cy - clampedY);
      if (d < bestDist && d < 64) {
        bestDist = d;
        best = img;
      }
    }
    return best;
  };

  const updateLensAt = (cx: number, cy: number, isTouchInput: boolean) => {
    const img = findTargetImageAt(cx, cy);
    if (!img) {
      hideLens();
      return;
    }
    const box = getRenderedImageBox(img);
    if (box.width < 20 || box.height < 20) {
      hideLens();
      return;
    }

    const ptX = Math.min(box.right, Math.max(box.left, cx));
    const ptY = Math.min(box.bottom, Math.max(box.top, cy));
    const relX = ptX - box.left;
    const relY = ptY - box.top;

    const pgNum = Number(img.dataset.pg) || currentPage;
    activeLensPg = pgNum;
    const hiUrl = hiResLensUrls.get(pgNum);
    const targetSrc = hiUrl || img.currentSrc || img.src;
    if (lensImg.dataset.srcRef !== targetSrc) {
      lensImg.src = targetSrc;
      lensImg.dataset.srcRef = targetSrc;
    }
    if (!hiUrl && source && pgNum > 0) {
      void source.getPageUrl(pgNum, 1320).then((u) => {
        if (disposed) return;
        hiResLensUrls.set(pgNum, u);
        if (lensShowing && activeLensPg === pgNum && lensImg.dataset.srcRef !== u) {
          lensImg.src = u;
          lensImg.dataset.srcRef = u;
        }
      }).catch(() => {});
    }

    lensImg.style.width = `${box.width * lensPower}px`;
    lensImg.style.height = `${box.height * lensPower}px`;
    lensImg.style.filter = brightness < 0.99 ? `brightness(${brightness})` : '';
    const tx = LENS_HALF - relX * lensPower;
    const ty = LENS_HALF - relY * lensPower;
    lensImg.style.transform = `translate3d(${tx}px, ${ty}px, 0)`;

    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const left = Math.min(vw - LENS_SIZE - 8, Math.max(8, cx - LENS_HALF));
    let top = isTouchInput ? cy - LENS_SIZE - 30 : cy - LENS_HALF;
    if (isTouchInput && top < 12) {
      top = Math.min(vh - LENS_SIZE - 12, cy + 36);
    } else if (!isTouchInput) {
      top = Math.min(vh - LENS_SIZE - 8, Math.max(8, top));
    }

    lensEl.style.left = `${Math.round(left)}px`;
    lensEl.style.top = `${Math.round(top)}px`;
    if (!lensShowing) {
      lensShowing = true;
      lensEl.classList.add('is-on');
    }
  };

  const setOptionsOpen = (open: boolean) => {
    optionsOpen = open;
    if (open) hideLens();
    popWrap.classList.toggle('is-open', open);
    tuneBtn.classList.toggle('is-on', open);
  };

  const updateHud = () => {
    const label = `${currentPage} / ${totalPages || '?'}`;
    const layoutText = layout === 'spread' ? '2-Page' : layout === 'webtoon' ? 'Webtoon' : 'Single';
    topCount.textContent = `${label} · ${layoutText}${direction === 'rtl' ? ' · Manga' : ''}`;
    pgLabel.textContent = label;
    cornerBadge.textContent = label;
    slider.max = String(Math.max(1, totalPages || 1));
    slider.value = String(Math.min(Math.max(1, currentPage), Math.max(1, totalPages || 1)));

    root.querySelectorAll<HTMLButtonElement>('[data-nxcm-mode]').forEach((b) => {
      b.classList.toggle('is-on', b.dataset.nxcmMode === layout);
    });
    root.querySelectorAll<HTMLButtonElement>('[data-nxcm-dir]').forEach((b) => {
      b.classList.toggle('is-on', b.dataset.nxcmDir === direction);
    });
    root.querySelectorAll<HTMLButtonElement>('[data-nxcm-lenspow]').forEach((b) => {
      b.classList.toggle('is-on', Number(b.dataset.nxcmLenspow) === lensPower);
    });
    root.querySelectorAll<HTMLButtonElement>('[data-nxcm-zoomstep]').forEach((b) => {
      b.classList.toggle('is-on', Math.abs(Number(b.dataset.nxcmZoomstep) - zoom) < 0.05);
    });
    lensBtn.classList.toggle('is-on', lensEnabled);
    lensLbl.textContent = lensEnabled ? `${lensPower}×` : 'Lens';
    stage.classList.toggle('lens-active', lensEnabled);

    const brPct = Math.round(brightness * 100);
    dimSlider.value = String(brPct);
    dimVal.textContent = `${brPct}%`;
    stage.style.filter = brightness < 0.99 ? `brightness(${brightness})` : '';

    const isAutoOn = autoNextSec > 0;
    autoBtn.classList.toggle('is-on', isAutoOn);
    autoIcon.innerHTML = isAutoOn ? svgAutoPause : svgAutoPlay;
    autoLbl.textContent = isAutoOn ? `${autoNextSec}s` : 'Auto';
    autoLine.classList.toggle('is-on', isAutoOn && layout !== 'webtoon');
    root.querySelectorAll<HTMLButtonElement>('[data-nxcm-speed]').forEach((b) => {
      b.classList.toggle('is-on', Number(b.dataset.nxcmSpeed) === autoNextSec);
    });
    nextIssueBtn.classList.toggle('is-on', autoNextIssue);
    nextIssueBtn.textContent = autoNextIssue ? 'On' : 'Off';
  };

  const persist = () => {
    if (!totalPages) return;
    saveComicProgress(entry.id, {
      page: currentPage,
      totalPages,
      layout,
      direction,
      zoom,
      updatedAt: Date.now(),
    });
  };

  const setBarsHidden = (hidden: boolean) => {
    if (hidden && optionsOpen) setOptionsOpen(false);
    barsHidden = hidden;
    root.classList.toggle('bars-hidden', barsHidden);
  };

  const renderCurrent = async () => {
    if (disposed || !source) return;
    const myGen = ++renderGen;
    autoElapsedMs = 0;
    autoProg.style.width = '0%';
    if (webtoonObserver) {
      webtoonObserver.disconnect();
      webtoonObserver = null;
    }
    updateHud();
    persist();

    const width = Math.max(320, stage.clientWidth || window.innerWidth);

    if (layout === 'webtoon') {
      isPageRendering = false;
      stage.className = 'nxcm-v-stage is-webtoon';
      stage.innerHTML = '';
      const frag = document.createDocumentFragment();
      const pageDivs: HTMLElement[] = [];

      for (let i = 1; i <= totalPages; i++) {
        const div = document.createElement('div');
        div.className = 'nxcm-wt-page';
        div.dataset.pg = String(i);
        if (globalPrefs.pageGapPx > 0) div.style.marginBottom = `${globalPrefs.pageGapPx}px`;
        div.innerHTML = `<div class="nxcm-wt-ph">Page ${i}</div>`;
        frag.appendChild(div);
        pageDivs.push(div);
      }
      stage.appendChild(frag);
      stage.style.width = zoom > 1 ? `${Math.round(zoom * 100)}%` : '100%';

      const loadPageInto = async (div: HTMLElement) => {
        if (disposed || myGen !== renderGen || !source) return;
        const pg = Number(div.dataset.pg) || 1;
        if (div.dataset.loaded === '1' || div.dataset.loading === '1') return;
        div.dataset.loading = '1';
        try {
          const url = await source.getPageUrl(pg, Math.round(width * Math.min(2, zoom)));
          if (disposed || myGen !== renderGen) return;
          div.innerHTML = `<img src="${url}" data-pg="${pg}" alt="Page ${pg}" decoding="async" />`;
          div.style.minHeight = '0';
          div.dataset.loaded = '1';
        } catch {
          div.innerHTML = `<div class="nxcm-wt-ph">Failed to load page ${pg}</div>`;
        } finally {
          div.dataset.loading = '0';
        }
      };

      webtoonObserver = new IntersectionObserver(
        (entries) => {
          if (disposed || myGen !== renderGen) return;
          for (const ent of entries) {
            const div = ent.target as HTMLElement;
            if (ent.isIntersecting) {
              void loadPageInto(div);
              const pg = Number(div.dataset.pg) || 1;
              if (ent.intersectionRatio > 0.25 && pg !== currentPage) {
                currentPage = pg;
                updateHud();
                persist();
              }
            }
          }
        },
        { root: stage, rootMargin: '800px 0px', threshold: [0, 0.35] },
      );

      for (const div of pageDivs) webtoonObserver.observe(div);

      const targetDiv = pageDivs[currentPage - 1];
      if (targetDiv) {
        void loadPageInto(targetDiv);
        if (pageDivs[currentPage]) void loadPageInto(pageDivs[currentPage]);
        requestAnimationFrame(() => targetDiv.scrollIntoView({ behavior: 'auto', block: 'start' }));
      }
      return;
    }

    stage.style.width = '100%';
    stage.className = lensEnabled ? 'nxcm-v-stage lens-active' : 'nxcm-v-stage';
    isPageRendering = true;

    try {
      if (layout === 'spread' && currentPage < totalPages) {
        const p1 = currentPage;
        const p2 = currentPage + 1;
        const [u1, u2] = await Promise.all([
          source.getPageUrl(p1, Math.round((width / 2) * zoom)),
          source.getPageUrl(p2, Math.round((width / 2) * zoom)),
        ]);
        if (disposed || myGen !== renderGen) return;
        const firstSrc = direction === 'rtl' ? u2 : u1;
        const firstPg = direction === 'rtl' ? p2 : p1;
        const secondSrc = direction === 'rtl' ? u1 : u2;
        const secondPg = direction === 'rtl' ? p1 : p2;
        stage.innerHTML = `<div class="nxcm-v-spread" style="${zoom > 1 ? `transform:scale(${zoom});transform-origin:center center;` : ''}"><img src="${firstSrc}" data-pg="${firstPg}" alt="Page ${firstPg}" decoding="async" /><img src="${secondSrc}" data-pg="${secondPg}" alt="Page ${secondPg}" decoding="async" /></div>`;
        if (p2 + 1 <= totalPages) void source.getPageUrl(p2 + 1, Math.round(width / 2));
        if (p2 + 2 <= totalPages) void source.getPageUrl(p2 + 2, Math.round(width / 2));
      } else {
        const url = await source.getPageUrl(currentPage, Math.round(width * zoom));
        if (disposed || myGen !== renderGen) return;
        stage.innerHTML = `<img class="nxcm-v-img" src="${url}" data-pg="${currentPage}" alt="Page ${currentPage}" decoding="async" style="${
          zoom > 1 ? `max-width:none;max-height:none;width:${Math.round(zoom * 100)}%;` : ''
        }" />`;
        if (currentPage < totalPages) void source.getPageUrl(currentPage + 1, width);
        if (currentPage > 1) void source.getPageUrl(currentPage - 1, width);
      }
      stage.scrollTop = 0;
    } catch (err) {
      if (disposed || myGen !== renderGen) return;
      stage.innerHTML = `<div class="nxcm-v-loading">${esc(err instanceof Error ? err.message : 'Failed to render page')}</div>`;
    } finally {
      if (myGen === renderGen) isPageRendering = false;
    }
  };

  const stepPage = (delta: number) => {
    if (!totalPages) return;
    autoElapsedMs = 0;
    autoProg.style.width = '0%';
    const step = layout === 'spread' ? delta * 2 : delta;
    const next = Math.min(totalPages, Math.max(1, currentPage + step));
    if (next !== currentPage) {
      currentPage = next;
      void renderCurrent();
    }
  };

  let touchStartX = 0;
  let touchStartY = 0;
  let lastTouchX = 0;
  let lastTouchY = 0;
  let touchStartAt = 0;
  let movedFar = false;
  let suppressClick = false;
  let lastTouchEndAt = 0;
  let holdLensTimer: number | null = null;
  let lastTapAt = 0;

  const clearHoldTimer = () => {
    if (holdLensTimer !== null) {
      window.clearTimeout(holdLensTimer);
      holdLensTimer = null;
    }
  };

  stage.addEventListener('touchstart', (e) => {
    isTouching = true;
    clearHoldTimer();
    if (e.touches.length !== 1) {
      holdLensActive = false;
      hideLens();
      return;
    }
    const t = e.touches[0];
    touchStartX = t.clientX;
    touchStartY = t.clientY;
    lastTouchX = t.clientX;
    lastTouchY = t.clientY;
    touchStartAt = Date.now();
    movedFar = false;
    suppressClick = false;

    if (optionsOpen) return;
    if (lensEnabled) {
      updateLensAt(t.clientX, t.clientY, true);
    } else {
      holdLensTimer = window.setTimeout(() => {
        holdLensTimer = null;
        if (!disposed && isTouching && !movedFar && !optionsOpen) {
          holdLensActive = true;
          suppressClick = true;
          updateLensAt(lastTouchX, lastTouchY, true);
          if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
            try {
              navigator.vibrate(8);
            } catch {}
          }
        }
      }, 280);
    }
  }, { passive: true });

  stage.addEventListener('touchmove', (e) => {
    if (e.touches.length !== 1) {
      clearHoldTimer();
      holdLensActive = false;
      hideLens();
      return;
    }
    const t = e.touches[0];
    lastTouchX = t.clientX;
    lastTouchY = t.clientY;
    const dist = Math.hypot(t.clientX - touchStartX, t.clientY - touchStartY);
    if (dist > 9) {
      movedFar = true;
      if (!lensEnabled && !holdLensActive) clearHoldTimer();
    }
    if ((lensEnabled || holdLensActive) && !optionsOpen) {
      e.preventDefault();
      suppressClick = true;
      updateLensAt(t.clientX, t.clientY, true);
    }
  }, { passive: false });

  stage.addEventListener('touchend', (e) => {
    isTouching = false;
    touchResumeAt = Date.now() + 1400;
    lastTouchEndAt = Date.now();
    clearHoldTimer();

    if (holdLensActive) {
      holdLensActive = false;
      suppressClick = true;
      hideLens();
      return;
    }
    if (lensEnabled) {
      hideLens();
      if (movedFar || Date.now() - touchStartAt >= 200) {
        suppressClick = true;
        return;
      }
    }
    if (layout === 'webtoon') return;
    const t = e.changedTouches[0];
    if (!t) return;
    const dx = t.clientX - touchStartX;
    const dy = t.clientY - touchStartY;
    if (Math.abs(dx) > 52 && Math.abs(dx) > Math.abs(dy) * 1.4 && zoom <= 1.05) {
      const goNext = dx < 0;
      stepPage(direction === 'rtl' ? (goNext ? -1 : 1) : goNext ? 1 : -1);
    }
  }, { passive: true });

  stage.addEventListener('touchcancel', () => {
    isTouching = false;
    touchResumeAt = Date.now() + 1000;
    clearHoldTimer();
    holdLensActive = false;
    hideLens();
  }, { passive: true });

  stage.addEventListener('mousemove', (e) => {
    if (!lensEnabled || optionsOpen || Date.now() - lastTouchEndAt < 700) return;
    updateLensAt(e.clientX, e.clientY, false);
  });
  stage.addEventListener('mouseleave', () => {
    if (!holdLensActive && !isTouching) hideLens();
  });

  stage.addEventListener('click', (e) => {
    if (suppressClick) {
      suppressClick = false;
      return;
    }
    if (optionsOpen) {
      setOptionsOpen(false);
      return;
    }
    const now = Date.now();
    if (!lensEnabled && now - lastTapAt < 280) {
      zoom = zoom > 1.05 ? 1 : 1.75;
      void renderCurrent();
      lastTapAt = 0;
      return;
    }
    lastTapAt = now;

    if (layout === 'webtoon' || zoom > 1.05) {
      setBarsHidden(!barsHidden);
      return;
    }
    const rect = stage.getBoundingClientRect();
    const xPct = (e.clientX - rect.left) / Math.max(1, rect.width);
    if (xPct < 0.24) {
      stepPage(direction === 'rtl' ? 1 : -1);
    } else if (xPct > 0.76) {
      stepPage(direction === 'rtl' ? -1 : 1);
    } else {
      setBarsHidden(!barsHidden);
    }
  });

  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      if (lensEnabled) {
        lensEnabled = false;
        hideLens();
        updateHud();
        return;
      }
      if (optionsOpen) {
        setOptionsOpen(false);
        return;
      }
      closeComicViewer();
      return;
    }
    if (layout === 'webtoon') return;
    if (e.key === 'ArrowRight') stepPage(direction === 'rtl' ? -1 : 1);
    else if (e.key === 'ArrowLeft') stepPage(direction === 'rtl' ? 1 : -1);
  };
  window.addEventListener('keydown', onKey);

  root.querySelector('[data-nxcm-back]')?.addEventListener('click', closeComicViewer);
  popWrap.addEventListener('click', (e) => {
    if (e.target === popWrap) setOptionsOpen(false);
  });
  popCard.addEventListener('click', (e) => e.stopPropagation());
  tuneBtn.addEventListener('click', () => setOptionsOpen(!optionsOpen));

  slider.addEventListener('input', () => {
    const p = Number(slider.value) || 1;
    pgLabel.textContent = `${p} / ${totalPages}`;
    cornerBadge.textContent = `${p} / ${totalPages}`;
  });
  slider.addEventListener('change', () => {
    autoElapsedMs = 0;
    currentPage = Math.min(totalPages, Math.max(1, Number(slider.value) || 1));
    void renderCurrent();
  });
  root.querySelectorAll<HTMLButtonElement>('[data-nxcm-mode]').forEach((b) => {
    b.addEventListener('click', () => {
      const m = b.dataset.nxcmMode as ComicLayoutMode;
      layout = m === 'webtoon' || m === 'spread' ? m : 'single';
      saveComicPrefs({ defaultLayout: layout });
      syncAutoLoops();
      void renderCurrent();
    });
  });
  root.querySelectorAll<HTMLButtonElement>('[data-nxcm-dir]').forEach((b) => {
    b.addEventListener('click', () => {
      direction = b.dataset.nxcmDir === 'rtl' ? 'rtl' : 'ltr';
      saveComicPrefs({ defaultDirection: direction });
      deps?.showToast(direction === 'rtl' ? 'Manga mode (Right to Left)' : 'Comic mode (Left to Right)');
      void renderCurrent();
    });
  });
  lensBtn.addEventListener('click', () => {
    lensEnabled = !lensEnabled;
    if (!lensEnabled) hideLens();
    else deps?.showToast(`Lens ${lensPower}× ready — slide finger on page`);
    updateHud();
  });
  root.querySelectorAll<HTMLButtonElement>('[data-nxcm-lenspow]').forEach((b) => {
    b.addEventListener('click', () => {
      const p = Number(b.dataset.nxcmLenspow) || 2.5;
      lensPower = p <= 2 ? 2 : p >= 3 ? 3 : 2.5;
      saveComicPrefs({ lensPower });
      updateHud();
    });
  });
  root.querySelectorAll<HTMLButtonElement>('[data-nxcm-zoomstep]').forEach((b) => {
    b.addEventListener('click', () => {
      const z = Number(b.dataset.nxcmZoomstep) || 1;
      zoom = z;
      void renderCurrent();
    });
  });
  dimSlider.addEventListener('input', () => {
    brightness = Math.min(1, Math.max(0.35, Number(dimSlider.value) / 100));
    dimVal.textContent = `${Math.round(brightness * 100)}%`;
    stage.style.filter = brightness < 0.99 ? `brightness(${brightness})` : '';
  });
  dimSlider.addEventListener('change', () => {
    saveComicPrefs({ brightness });
  });
  autoBtn.addEventListener('click', () => {
    if (autoNextSec > 0) {
      lastAutoSpeed = autoNextSec;
      autoNextSec = 0;
      deps?.showToast('Auto-Next paused');
    } else {
      autoNextSec = lastAutoSpeed || 8;
      autoElapsedMs = 0;
      deps?.showToast(layout === 'webtoon' ? 'Auto-Scroll on' : `Auto-Next every ${autoNextSec}s`);
    }
    saveComicPrefs({ autoNextSec });
    updateHud();
    syncAutoLoops();
  });
  root.querySelectorAll<HTMLButtonElement>('[data-nxcm-speed]').forEach((b) => {
    b.addEventListener('click', () => {
      const sec = Number(b.dataset.nxcmSpeed) || 0;
      if (sec > 0) lastAutoSpeed = sec;
      autoNextSec = sec;
      autoElapsedMs = 0;
      saveComicPrefs({ autoNextSec });
      updateHud();
      syncAutoLoops();
    });
  });
  nextIssueBtn.addEventListener('click', () => {
    autoNextIssue = !autoNextIssue;
    saveComicPrefs({ autoNextIssue });
    updateHud();
  });
  ocrBtn.addEventListener('click', () => {
    if (!source) {
      deps?.showToast('Page is still loading…');
      return;
    }
    if (optionsOpen) setOptionsOpen(false);
    const cleanTitle = entry.name.replace(/\.(cbz|zip|pdf)$/i, '');
    const srcRef = source;
    const buildPagePayload = (pgNum: number) => ({
      title: `${cleanTitle} · Page ${pgNum}`,
      subtitle: `${direction === 'rtl' ? 'Manga reading order' : 'Comic reading order'} · ${pgNum} / ${totalPages}`,
      cacheKey: `comic:${entry.id}:p${pgNum}:${direction}`,
      getImageSource: () => srcRef.getPageUrl(pgNum, 1400),
    });
    const first = buildPagePayload(currentPage);
    ocrOverlayOpen = true;
    void openImageTextOverlay({
      title: first.title,
      subtitle: first.subtitle,
      getImageSource: first.getImageSource,
      mode: 'comic',
      direction,
      cacheKey: first.cacheKey,
      onToast: (m) => deps?.showToast(m),
      hasNextPage: () => !disposed && currentPage < totalPages,
      onNextPage: async () => {
        if (disposed || currentPage >= totalPages) return null;
        currentPage += 1;
        await renderCurrent();
        return buildPagePayload(currentPage);
      },
      onClose: () => {
        ocrOverlayOpen = false;
        autoElapsedMs = 0;
      },
    });
  });

  activeCleanup = () => {
    disposed = true;
    ocrOverlayOpen = false;
    clearHoldTimer();
    hideLens();
    hiResLensUrls.clear();
    stopAutoLoops();
    persist();
    window.removeEventListener('keydown', onKey);
    if (webtoonObserver) webtoonObserver.disconnect();
    if (source) {
      source.dispose();
      source = null;
    }
  };

  try {
    const file = entry.file || (deps ? await deps.getFile(entry) : null);
    if (!file) throw new Error('Could not read comic file from device.');
    if (disposed) return;

    source = isCbzFile(file.name || entry.name)
      ? await openCbzSource(file)
      : await openPdfComicSource(file);

    if (disposed) {
      source.dispose();
      return;
    }
    totalPages = source.totalPages;
    if (currentPage > totalPages) currentPage = 1;
    loadingEl.remove();
    syncAutoLoops();
    void renderCurrent();
  } catch (err) {
    if (disposed) return;
    stage.innerHTML = `<div class="nxcm-v-loading">
      <div style="font-weight:700;color:#fca5a5;">Could not open comic</div>
      <div style="max-width:340px;font-size:12px;color:#94a3b8;">${esc(err instanceof Error ? err.message : 'Unknown error')}</div>
      <button type="button" class="nxcm-btn" data-nxcm-errclose style="margin-top:8px;">Close</button>
    </div>`;
    stage.querySelector('[data-nxcm-errclose]')?.addEventListener('click', closeComicViewer);
  }
}

// =========================================================================
// COMIC SHELF MODAL
// =========================================================================

export function closeComicShelfModal(): void {
  document.getElementById(SHELF_MODAL_ID)?.remove();
}

export function openComicShelfModal(): void {
  if (typeof document === 'undefined') return;
  injectStyles();
  closeComicShelfModal();

  const backdrop = document.createElement('div');
  backdrop.id = SHELF_MODAL_ID;
  backdrop.className = 'nxcm-shelf-backdrop';
  const sheet = document.createElement('div');
  sheet.className = 'nxcm-shelf-sheet';
  backdrop.appendChild(sheet);

  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) closeComicShelfModal();
  });

  const render = () => {
    const prefs = getComicPrefs();
    const comics = (deps?.getLibraryEntries() || []).filter(isComicCandidate);
    const progMap = loadProgressMap();

    sheet.innerHTML = `
      <div class="nxcm-handle"></div>
      <div class="nxcm-head">
        <div>
          <div class="nxcm-title">Comic &amp; Manga Reader</div>
          <div class="nxcm-sub">CBZ, ZIP &amp; PDF issues · Offline &amp; Auto-Next</div>
        </div>
        <button type="button" class="nxcm-close" data-nxcm-sclose aria-label="Close">✕</button>
      </div>
      <div class="nxcm-body">
        <div class="nxcm-sec">
          <button type="button" class="nxcm-cta" data-nxcm-pick>Open Comic from Device</button>
          <div class="nxcm-hint">Supports .CBZ, .ZIP and .PDF comics with low-memory page streaming.</div>
        </div>

        <div class="nxcm-sec">
          <div class="nxcm-lbl">Default Layout</div>
          <div class="nxcm-seg">
            <button type="button" class="nxcm-seg-btn ${prefs.defaultLayout === 'single' ? 'is-on' : ''}" data-nxcm-dl="single">Single</button>
            <button type="button" class="nxcm-seg-btn ${prefs.defaultLayout === 'spread' ? 'is-on' : ''}" data-nxcm-dl="spread">2-Page</button>
            <button type="button" class="nxcm-seg-btn ${prefs.defaultLayout === 'webtoon' ? 'is-on' : ''}" data-nxcm-dl="webtoon">Webtoon</button>
          </div>
          <div class="nxcm-seg">
            <button type="button" class="nxcm-seg-btn ${prefs.defaultDirection === 'ltr' ? 'is-on' : ''}" data-nxcm-dd="ltr">Left to Right</button>
            <button type="button" class="nxcm-seg-btn ${prefs.defaultDirection === 'rtl' ? 'is-on' : ''}" data-nxcm-dd="rtl">Manga (Right to Left)</button>
          </div>
          <div class="nxcm-lbl" style="margin-top:4px;">Auto-Next Page Timer</div>
          <div class="nxcm-seg">
            ${[0, 5, 8, 12, 20, 30]
              .map(
                (sec) =>
                  `<button type="button" class="nxcm-seg-btn ${prefs.autoNextSec === sec ? 'is-on' : ''}" data-nxcm-da="${sec}">${sec === 0 ? 'Off' : `${sec}s`}</button>`,
              )
              .join('')}
          </div>
          <div class="nxcm-row-split">
            <span class="nxcm-lbl">Open Next Issue at End</span>
            <button type="button" class="nxcm-switch ${prefs.autoNextIssue ? 'is-on' : ''}" data-nxcm-dni>${prefs.autoNextIssue ? 'On' : 'Off'}</button>
          </div>
        </div>

        <div class="nxcm-sec">
          <div class="nxcm-lbl">Library Issues (${comics.length})</div>
          ${
            comics.length === 0
              ? `<div class="nxcm-hint">No comics in your library yet. Tap “Open Comic from Device” above to read one right away.</div>`
              : comics
                  .slice(0, 60)
                  .map((c) => {
                    const p = progMap[c.id];
                    const ext = (c.extension || getExt(c.name) || 'PDF').toUpperCase();
                    const progTxt = p && p.totalPages > 0 ? `Page ${p.page} / ${p.totalPages}` : ext;
                    return `<div class="nxcm-item">
                      <div style="min-width:0;flex:1;">
                        <div class="nxcm-name">${esc(c.name.replace(/\.(cbz|zip|pdf)$/i, ''))}</div>
                        <div class="nxcm-hint">${esc(ext)} · ${esc(progTxt)}</div>
                      </div>
                      <button type="button" class="nxcm-open-btn" data-nxcm-open="${esc(c.id)}">${p && p.page > 1 ? 'Resume' : 'Read'}</button>
                    </div>`;
                  })
                  .join('')
          }
        </div>
      </div>
    `;

    sheet.querySelector('[data-nxcm-sclose]')?.addEventListener('click', closeComicShelfModal);
    sheet.querySelector('[data-nxcm-pick]')?.addEventListener('click', () => {
      const inp = document.createElement('input');
      inp.type = 'file';
      inp.accept = '.cbz,.zip,.pdf,application/x-cbz,application/zip,application/pdf';
      inp.style.display = 'none';
      inp.addEventListener('change', () => {
        const f = inp.files && inp.files[0];
        inp.remove();
        if (!f) return;
        const entry: ComicEntryLike = {
          id: `local_comic:${f.name}:${f.size}:${f.lastModified || 0}`,
          name: f.name,
          size: f.size,
          lastModified: f.lastModified || Date.now(),
          category: 'pdf',
          extension: getExt(f.name),
          file: f,
        };
        void openComicViewer(entry);
      });
      document.body.appendChild(inp);
      inp.click();
    });
    sheet.querySelectorAll<HTMLButtonElement>('[data-nxcm-dl]').forEach((b) => {
      b.addEventListener('click', () => {
        saveComicPrefs({ defaultLayout: b.dataset.nxcmDl as ComicLayoutMode });
        render();
      });
    });
    sheet.querySelectorAll<HTMLButtonElement>('[data-nxcm-dd]').forEach((b) => {
      b.addEventListener('click', () => {
        saveComicPrefs({ defaultDirection: b.dataset.nxcmDd as ComicDirection });
        render();
      });
    });
    sheet.querySelectorAll<HTMLButtonElement>('[data-nxcm-da]').forEach((b) => {
      b.addEventListener('click', () => {
        saveComicPrefs({ autoNextSec: Number(b.dataset.nxcmDa) || 0 });
        render();
      });
    });
    sheet.querySelector('[data-nxcm-dni]')?.addEventListener('click', () => {
      saveComicPrefs({ autoNextIssue: !getComicPrefs().autoNextIssue });
      render();
    });
    sheet.querySelectorAll<HTMLButtonElement>('[data-nxcm-open]').forEach((b) => {
      b.addEventListener('click', () => {
        const id = b.dataset.nxcmOpen || '';
        const target = comics.find((x) => x.id === id);
        if (target) void openComicViewer(target);
      });
    });
  };

  render();
  document.body.appendChild(backdrop);
}
