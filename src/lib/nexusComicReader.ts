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
      cachedPrefs = {
        defaultLayout: layout,
        defaultDirection: direction,
        brightness: Number.isFinite(br) ? Math.min(1, Math.max(0.35, br)) : 1,
        pageGapPx: Number.isFinite(gap) ? Math.min(24, Math.max(0, Math.round(gap))) : 0,
      };
      return { ...cachedPrefs };
    }
  } catch {}
  cachedPrefs = { defaultLayout: 'single', defaultDirection: 'ltr', brightness: 1, pageGapPx: 0 };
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
      background: rgba(5, 7, 11, 0.9);
      display: flex; align-items: flex-end; justify-content: center;
      font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      color: #f4f4f5;
    }
    @media (min-width: 640px) {
      .nxcm-shelf-backdrop { align-items: center; padding: 16px; }
      .nxcm-shelf-sheet { border-radius: 20px !important; max-height: min(88dvh, 720px) !important; }
    }
    .nxcm-shelf-sheet {
      width: 100%; max-width: 540px; max-height: 89dvh;
      display: flex; flex-direction: column;
      background: #0f131b; border: 1px solid #262e42;
      border-radius: 20px 20px 0 0; overflow: hidden; box-sizing: border-box;
    }
    .nxcm-head {
      display: flex; align-items: center; justify-content: space-between; gap: 10px;
      padding: 14px 16px 12px; border-bottom: 1px solid #1e2433;
    }
    .nxcm-title { font-size: 16px; font-weight: 700; color: #fafafa; }
    .nxcm-sub { font-size: 11.5px; color: #94a3b8; margin-top: 2px; }
    .nxcm-close {
      width: 36px; height: 36px; border-radius: 9999px;
      border: 1px solid #2f384e; background: #181e2c; color: #e2e8f0;
      display: inline-flex; align-items: center; justify-content: center; cursor: pointer;
    }
    .nxcm-body {
      flex: 1; overflow-y: auto; padding: 14px 16px 20px;
      display: flex; flex-direction: column; gap: 12px;
    }
    .nxcm-card {
      border: 1px solid #232b3d; background: #141925;
      border-radius: 14px; padding: 12px; display: flex; flex-direction: column; gap: 10px;
    }
    .nxcm-lbl { font-size: 12.5px; font-weight: 600; color: #e2e8f0; }
    .nxcm-hint { font-size: 11px; color: #94a3b8; line-height: 1.35; }
    .nxcm-btn {
      min-height: 40px; padding: 0 13px; border-radius: 11px;
      border: 1px solid #303a52; background: #1b2232; color: #f1f5f9;
      font-size: 12.5px; font-weight: 600; cursor: pointer;
    }
    .nxcm-btn.is-accent { background: #0e7490; border-color: #22d3ee; color: #ffffff; }
    .nxcm-chips { display: flex; flex-wrap: wrap; gap: 6px; }
    .nxcm-chip {
      min-height: 31px; padding: 0 10px; border-radius: 9px;
      border: 1px solid #2d364d; background: #171e2d; color: #cbd5e1;
      font-size: 11.5px; font-weight: 600; cursor: pointer;
    }
    .nxcm-chip.is-on { background: #155e75; border-color: #22d3ee; color: #ecfeff; }
    .nxcm-item {
      display: flex; align-items: center; justify-content: space-between; gap: 8px;
      padding: 10px; border-radius: 11px; border: 1px solid #222a3c; background: #101521;
    }
    .nxcm-name { font-size: 12.5px; font-weight: 600; color: #f4f4f5; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

    /* Fullscreen Comic Viewer */
    .nxcm-viewer {
      position: fixed; inset: 0; z-index: 120;
      background: #050609; color: #f8fafc;
      display: flex; flex-direction: column;
      font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      user-select: none; -webkit-user-select: none;
    }
    .nxcm-v-bar {
      position: absolute; left: 0; right: 0; z-index: 5;
      background: rgba(8, 10, 16, 0.94);
      padding: 10px 12px;
      transition: transform 160ms ease, opacity 160ms ease;
    }
    .nxcm-v-top {
      top: 0; display: flex; align-items: center; gap: 8px;
      border-bottom: 1px solid #1f2738;
      padding-top: max(10px, env(safe-area-inset-top));
    }
    .nxcm-v-bot {
      bottom: 0; display: flex; flex-direction: column; gap: 8px;
      border-top: 1px solid #1f2738;
      padding-bottom: max(12px, env(safe-area-inset-bottom));
    }
    .nxcm-viewer.bars-hidden .nxcm-v-top { transform: translateY(-100%); opacity: 0; pointer-events: none; }
    .nxcm-viewer.bars-hidden .nxcm-v-bot { transform: translateY(100%); opacity: 0; pointer-events: none; }
    .nxcm-v-title { font-size: 13.5px; font-weight: 700; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: 1; }
    .nxcm-v-iconbtn {
      min-width: 36px; height: 36px; padding: 0 10px; border-radius: 10px;
      border: 1px solid #2e384e; background: #161c29; color: #f1f5f9;
      font-size: 12px; font-weight: 700; cursor: pointer;
      display: inline-flex; align-items: center; justify-content: center;
    }
    .nxcm-v-stage {
      flex: 1; width: 100%; height: 100%;
      overflow: auto; -webkit-overflow-scrolling: touch;
      display: flex; align-items: center; justify-content: center;
      position: relative; background: #050609;
    }
    .nxcm-v-stage.is-webtoon {
      display: block; overflow-y: auto; overflow-x: hidden;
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
      background: #0b0e15; min-height: 220px; position: relative;
    }
    .nxcm-wt-page img {
      width: 100%; height: auto; display: block;
    }
    .nxcm-wt-ph {
      position: absolute; inset: 0; display: flex; align-items: center; justify-content: center;
      color: #475569; font-size: 12px; font-weight: 600;
    }
    .nxcm-v-slider {
      width: 100%; accent-color: #22d3ee; height: 22px; cursor: pointer;
    }
    .nxcm-v-row {
      display: flex; align-items: center; justify-content: space-between; gap: 6px; flex-wrap: wrap;
    }
    .nxcm-v-pill {
      min-height: 30px; padding: 0 9px; border-radius: 8px;
      border: 1px solid #2b354b; background: #141a26; color: #cbd5e1;
      font-size: 11px; font-weight: 700; cursor: pointer;
    }
    .nxcm-v-pill.is-on { background: #155e75; border-color: #22d3ee; color: #ecfeff; }
    .nxcm-v-loading {
      position: absolute; inset: 0; display: flex; flex-direction: column;
      align-items: center; justify-content: center; gap: 10px;
      color: #cbd5e1; font-size: 13px; text-align: center; padding: 20px;
    }
    .nxcm-v-badge {
      position: fixed; bottom: max(14px, env(safe-area-inset-bottom)); right: 14px;
      z-index: 4; padding: 4px 9px; border-radius: 9999px;
      background: rgba(8, 10, 16, 0.85); border: 1px solid #253047;
      color: #e2e8f0; font-size: 11px; font-weight: 700; pointer-events: none;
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

  const root = document.createElement('div');
  root.id = VIEWER_ID;
  root.className = 'nxcm-viewer';
  root.innerHTML = `
    <div class="nxcm-v-bar nxcm-v-top">
      <button type="button" class="nxcm-v-iconbtn" data-nxcm-back aria-label="Back">←</button>
      <div class="nxcm-v-title">${esc(entry.name.replace(/\.(cbz|zip|pdf)$/i, ''))}</div>
      <span style="font-size:11.5px;color:#94a3b8;font-weight:700;" data-nxcm-topcount>…</span>
    </div>
    <div class="nxcm-v-stage" data-nxcm-stage>
      <div class="nxcm-v-loading" data-nxcm-loading>Opening comic…</div>
    </div>
    <div class="nxcm-v-badge" data-nxcm-corner>1 / ?</div>
    <div class="nxcm-v-bar nxcm-v-bot">
      <div class="nxcm-v-row">
        <span style="font-size:11.5px;font-weight:700;color:#e2e8f0;min-width:54px;" data-nxcm-pglabel>1 / ?</span>
        <input type="range" class="nxcm-v-slider" min="1" max="1" value="1" data-nxcm-slider style="flex:1;" />
      </div>
      <div class="nxcm-v-row">
        <div style="display:flex;gap:4px;flex-wrap:wrap;">
          <button type="button" class="nxcm-v-pill" data-nxcm-mode="single">Single</button>
          <button type="button" class="nxcm-v-pill" data-nxcm-mode="spread">2-Page</button>
          <button type="button" class="nxcm-v-pill" data-nxcm-mode="webtoon">Webtoon</button>
          <button type="button" class="nxcm-v-pill" data-nxcm-dir>LTR →</button>
        </div>
        <div style="display:flex;gap:4px;align-items:center;">
          <button type="button" class="nxcm-v-pill" data-nxcm-ocr title="Read text on this page">🔊 Read</button>
          <button type="button" class="nxcm-v-pill" data-nxcm-zoom>1×</button>
          <button type="button" class="nxcm-v-pill" data-nxcm-dim>☀</button>
        </div>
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
  const dirBtn = root.querySelector<HTMLButtonElement>('[data-nxcm-dir]')!;
  const zoomBtn = root.querySelector<HTMLButtonElement>('[data-nxcm-zoom]')!;
  const dimBtn = root.querySelector<HTMLButtonElement>('[data-nxcm-dim]')!;
  const ocrBtn = root.querySelector<HTMLButtonElement>('[data-nxcm-ocr]')!;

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
  let barsHidden = false;
  let renderGen = 0;

  const zoomSteps = [1, 1.35, 1.75, 2.25];
  const dimSteps = [1, 0.8, 0.62, 0.45];

  const updateHud = () => {
    const label = `${currentPage} / ${totalPages || '?'}`;
    topCount.textContent = label;
    pgLabel.textContent = label;
    cornerBadge.textContent = label;
    slider.max = String(Math.max(1, totalPages || 1));
    slider.value = String(Math.min(Math.max(1, currentPage), Math.max(1, totalPages || 1)));
    root.querySelectorAll<HTMLButtonElement>('[data-nxcm-mode]').forEach((b) => {
      b.classList.toggle('is-on', b.dataset.nxcmMode === layout);
    });
    dirBtn.textContent = direction === 'rtl' ? '← Manga' : 'LTR →';
    dirBtn.classList.toggle('is-on', direction === 'rtl');
    zoomBtn.textContent = `${zoom}×`;
    dimBtn.textContent = brightness >= 0.99 ? '☀' : `${Math.round(brightness * 100)}%`;
    stage.style.filter = brightness < 0.99 ? `brightness(${brightness})` : '';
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
    barsHidden = hidden;
    root.classList.toggle('bars-hidden', barsHidden);
  };

  const renderCurrent = async () => {
    if (disposed || !source) return;
    const myGen = ++renderGen;
    if (webtoonObserver) {
      webtoonObserver.disconnect();
      webtoonObserver = null;
    }
    updateHud();
    persist();

    const width = Math.max(320, stage.clientWidth || window.innerWidth);

    if (layout === 'webtoon') {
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
          div.innerHTML = `<img src="${url}" alt="Page ${pg}" decoding="async" />`;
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

      // Scroll to saved page cleanly
      const targetDiv = pageDivs[currentPage - 1];
      if (targetDiv) {
        void loadPageInto(targetDiv);
        if (pageDivs[currentPage]) void loadPageInto(pageDivs[currentPage]);
        requestAnimationFrame(() => targetDiv.scrollIntoView({ behavior: 'auto', block: 'start' }));
      }
      return;
    }

    stage.style.width = '100%';
    stage.className = 'nxcm-v-stage';

    try {
      if (layout === 'spread' && currentPage < totalPages) {
        const p1 = currentPage;
        const p2 = currentPage + 1;
        const [u1, u2] = await Promise.all([
          source.getPageUrl(p1, Math.round((width / 2) * zoom)),
          source.getPageUrl(p2, Math.round((width / 2) * zoom)),
        ]);
        if (disposed || myGen !== renderGen) return;
        const first = direction === 'rtl' ? u2 : u1;
        const second = direction === 'rtl' ? u1 : u2;
        stage.innerHTML = `<div class="nxcm-v-spread" style="${zoom > 1 ? `transform:scale(${zoom});transform-origin:center center;` : ''}"><img src="${first}" alt="Page" decoding="async" /><img src="${second}" alt="Page" decoding="async" /></div>`;
        // Prefetch next spread
        if (p2 + 1 <= totalPages) void source.getPageUrl(p2 + 1, Math.round(width / 2));
        if (p2 + 2 <= totalPages) void source.getPageUrl(p2 + 2, Math.round(width / 2));
      } else {
        const url = await source.getPageUrl(currentPage, Math.round(width * zoom));
        if (disposed || myGen !== renderGen) return;
        stage.innerHTML = `<img class="nxcm-v-img" src="${url}" alt="Page ${currentPage}" decoding="async" style="${
          zoom > 1 ? `max-width:none;max-height:none;width:${Math.round(zoom * 100)}%;` : ''
        }" />`;
        // Prefetch next & previous pages for instant flipping
        if (currentPage < totalPages) void source.getPageUrl(currentPage + 1, width);
        if (currentPage > 1) void source.getPageUrl(currentPage - 1, width);
      }
      stage.scrollTop = 0;
    } catch (err) {
      if (disposed || myGen !== renderGen) return;
      stage.innerHTML = `<div class="nxcm-v-loading">${esc(err instanceof Error ? err.message : 'Failed to render page')}</div>`;
    }
  };

  const stepPage = (delta: number) => {
    if (!totalPages) return;
    const step = layout === 'spread' ? delta * 2 : delta;
    const next = Math.min(totalPages, Math.max(1, currentPage + step));
    if (next !== currentPage) {
      currentPage = next;
      void renderCurrent();
    }
  };

  // Tap navigation: left edge / center toggle / right edge (reversed for Manga RTL)
  let touchStartX = 0;
  let touchStartY = 0;
  let lastTapAt = 0;

  stage.addEventListener('touchstart', (e) => {
    const t = e.touches[0];
    if (t) {
      touchStartX = t.clientX;
      touchStartY = t.clientY;
    }
  }, { passive: true });

  stage.addEventListener('touchend', (e) => {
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

  stage.addEventListener('click', (e) => {
    const now = Date.now();
    if (now - lastTapAt < 280) {
      // Double-tap toggles quick 1× / 1.75× zoom
      zoom = zoom > 1.05 ? 1 : 1.75;
      void renderCurrent();
      lastTapAt = 0;
      return;
    }
    lastTapAt = now;

    if (layout === 'webtoon') {
      setBarsHidden(!barsHidden);
      return;
    }
    if (zoom > 1.05) {
      setBarsHidden(!barsHidden);
      return;
    }
    const rect = stage.getBoundingClientRect();
    const xPct = (e.clientX - rect.left) / Math.max(1, rect.width);
    if (xPct < 0.28) {
      stepPage(direction === 'rtl' ? 1 : -1);
    } else if (xPct > 0.72) {
      stepPage(direction === 'rtl' ? -1 : 1);
    } else {
      setBarsHidden(!barsHidden);
    }
  });

  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      closeComicViewer();
      return;
    }
    if (layout === 'webtoon') return;
    if (e.key === 'ArrowRight') stepPage(direction === 'rtl' ? -1 : 1);
    else if (e.key === 'ArrowLeft') stepPage(direction === 'rtl' ? 1 : -1);
  };
  window.addEventListener('keydown', onKey);

  root.querySelector('[data-nxcm-back]')?.addEventListener('click', closeComicViewer);
  slider.addEventListener('input', () => {
    const p = Number(slider.value) || 1;
    pgLabel.textContent = `${p} / ${totalPages}`;
    cornerBadge.textContent = `${p} / ${totalPages}`;
  });
  slider.addEventListener('change', () => {
    currentPage = Math.min(totalPages, Math.max(1, Number(slider.value) || 1));
    void renderCurrent();
  });
  root.querySelectorAll<HTMLButtonElement>('[data-nxcm-mode]').forEach((b) => {
    b.addEventListener('click', () => {
      const m = b.dataset.nxcmMode as ComicLayoutMode;
      layout = m === 'webtoon' || m === 'spread' ? m : 'single';
      saveComicPrefs({ defaultLayout: layout });
      void renderCurrent();
    });
  });
  dirBtn.addEventListener('click', () => {
    direction = direction === 'rtl' ? 'ltr' : 'rtl';
    saveComicPrefs({ defaultDirection: direction });
    deps?.showToast(direction === 'rtl' ? 'Manga mode (Right → Left)' : 'Comic mode (Left → Right)');
    void renderCurrent();
  });
  zoomBtn.addEventListener('click', () => {
    const idx = zoomSteps.indexOf(zoom);
    zoom = zoomSteps[(idx + 1) % zoomSteps.length];
    void renderCurrent();
  });
  dimBtn.addEventListener('click', () => {
    const idx = dimSteps.findIndex((d) => Math.abs(d - brightness) < 0.05);
    brightness = dimSteps[(idx + 1) % dimSteps.length];
    saveComicPrefs({ brightness });
    updateHud();
  });
  ocrBtn.addEventListener('click', () => {
    if (!source) {
      deps?.showToast('Page is still loading…');
      return;
    }
    const cleanTitle = entry.name.replace(/\.(cbz|zip|pdf)$/i, '');
    const srcRef = source;
    const pg = currentPage;
    const dir = direction;
    void openImageTextOverlay({
      title: `${cleanTitle} · Page ${pg}`,
      subtitle: dir === 'rtl' ? 'Manga RTL bubble order' : 'Comic LTR bubble order',
      getImageSource: () => srcRef.getPageUrl(pg, 1400),
      mode: 'comic',
      direction: dir,
      cacheKey: `comic:${entry.id}:p${pg}:${dir}`,
      onToast: (m) => deps?.showToast(m),
    });
  });

  activeCleanup = () => {
    disposed = true;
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
      <div class="nxcm-head">
        <div>
          <div class="nxcm-title">Comic &amp; Manga Reader</div>
          <div class="nxcm-sub">.CBZ, .ZIP &amp; .PDF comics · Webtoon scroll &amp; RTL Manga</div>
        </div>
        <button type="button" class="nxcm-close" data-nxcm-sclose aria-label="Close">✕</button>
      </div>
      <div class="nxcm-body">
        <div class="nxcm-card">
          <button type="button" class="nxcm-btn is-accent" data-nxcm-pick style="width:100%;">Open .CBZ / .ZIP / .PDF from Device</button>
          <div class="nxcm-hint">Reads .CBZ pages on demand (low memory for big issues). For .PDF comics, switch between Single Page, 2-Page Spread, Webtoon Scroll, and Manga RTL inside the reader.</div>
        </div>

        <div class="nxcm-card">
          <div class="nxcm-lbl">Default Reading Mode</div>
          <div class="nxcm-chips">
            <button type="button" class="nxcm-chip ${prefs.defaultLayout === 'single' ? 'is-on' : ''}" data-nxcm-dl="single">Single Page</button>
            <button type="button" class="nxcm-chip ${prefs.defaultLayout === 'spread' ? 'is-on' : ''}" data-nxcm-dl="spread">2-Page Spread</button>
            <button type="button" class="nxcm-chip ${prefs.defaultLayout === 'webtoon' ? 'is-on' : ''}" data-nxcm-dl="webtoon">Webtoon Scroll</button>
          </div>
          <div class="nxcm-chips">
            <button type="button" class="nxcm-chip ${prefs.defaultDirection === 'ltr' ? 'is-on' : ''}" data-nxcm-dd="ltr">Western (Left → Right)</button>
            <button type="button" class="nxcm-chip ${prefs.defaultDirection === 'rtl' ? 'is-on' : ''}" data-nxcm-dd="rtl">Manga (Right → Left)</button>
          </div>
        </div>

        <div class="nxcm-card">
          <div class="nxcm-lbl">Library Comics &amp; PDFs (${comics.length})</div>
          ${
            comics.length === 0
              ? `<div class="nxcm-hint">No .CBZ or .PDF comics scanned yet. Tap “Open .CBZ / .ZIP / .PDF from Device” above to read one right away.</div>`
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
                      <button type="button" class="nxcm-chip is-on" data-nxcm-open="${esc(c.id)}">${p && p.page > 1 ? 'Resume' : 'Read'}</button>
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
