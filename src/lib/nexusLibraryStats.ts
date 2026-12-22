/**
 * Full-Screen Library Stats Page for NEXUS #1 (Songs & Videos).
 * Displays:
 *   - Donut chart: Songs by format (MP3, FLAC, M4A, WAV, OGG, OPUS, etc.)
 *   - Donut chart: Videos by format (MP4, WEBM, MATROSKA/MKV, MP2TS, MOV, AVI, etc.)
 *   - Smooth area timeline chart by year (filterable: All / Songs / Videos & Release/File Year vs Added Year)
 *   - Total library size (GB/MB/KB) & total runtime (HH:MM:SS) split by songs & videos
 *   - Coverage progress bars (Cover Art, Lyrics, Favorites)
 *   - Top Folders ranked list with colored pill badges, share %, and expandable song/video/size/duration details
 *   - One-tap Stats JSON export
 */

export interface StatsEntryInput {
  id: string;
  name: string;
  folderPath?: string;
  size: number;
  lastModified: number;
  extension?: string;
  mimeType?: string;
  durationSec?: number;
}

export interface StatsTrackMetaInput {
  id: string;
  duration?: number;
  year?: number;
  coverUrl?: string;
  hasCustomCover?: boolean;
  coverBlob?: Blob;
  lyrics?: string;
  isFavorite?: boolean;
  addedAt?: number;
  importedAt?: number;
}

export interface StatsVideoMetaInput {
  id: string;
  duration?: number;
  videoWidth?: number;
  videoHeight?: number;
  coverUrl?: string;
}

export interface LibraryStatsSnapshot {
  audioEntries: StatsEntryInput[];
  videoEntries: StatsEntryInput[];
  trackMetaMap: Record<string, StatsTrackMetaInput>;
  videoMetaMap: Record<string, StatsVideoMetaInput>;
  isVideoFavorite?: (id: string) => boolean;
  saveAndroidDownloads?: (fileName: string, content: string) => Promise<{ saved: boolean; location?: string }>;
  onToast?: (msg: string) => void;
}

export interface FormatSlice {
  label: string;
  count: number;
  color: string;
}

export interface FolderStatRow {
  name: string;
  songs: number;
  videos: number;
  totalItems: number;
  sizeBytes: number;
  durationSec: number;
  sharePct: number;
  color: string;
}

export interface ComputedLibraryStats {
  totalSongs: number;
  totalVideos: number;
  totalItems: number;
  songFormats: FormatSlice[];
  videoFormats: FormatSlice[];
  songSizeBytes: number;
  videoSizeBytes: number;
  totalSizeBytes: number;
  songDurationSec: number;
  videoDurationSec: number;
  totalDurationSec: number;
  songsWithCover: number;
  songsWithLyrics: number;
  favoriteSongs: number;
  favoriteVideos: number;
  yearSeries: Array<{ year: number; songs: number; videos: number; total: number }>;
  addedYearSeries: Array<{ year: number; songs: number; videos: number; total: number }>;
  folders: FolderStatRow[];
}

const PAGE_ID = 'nexus-library-stats-page';
const STYLE_ID = 'nexus-library-stats-styles';

const SONG_COLORS = ['#4ade80', '#38bdf8', '#fb923c', '#2dd4bf', '#e879f9', '#fbbf24', '#94a3b8'];
const VIDEO_COLORS = ['#42a5f5', '#60a5fa', '#84cc16', '#f97316', '#c084fc', '#2dd4bf', '#94a3b8'];
const FOLDER_COLORS = ['#22c55e', '#c084fc', '#fb7185', '#38bdf8', '#fbbf24', '#2dd4bf', '#f97316', '#818cf8'];

let hostSnapshotGetter: (() => LibraryStatsSnapshot | null) | null = null;
let stylesInjected = false;
const mountedHosts = new Set<HTMLElement>();

export function setLibraryStatsProvider(getter: () => LibraryStatsSnapshot | null): void {
  hostSnapshotGetter = getter;
  refreshMountedCards();
}

export function normalizeAudioFormat(ext?: string, name?: string, mime?: string): string {
  const e = String(ext || (name || '').split('.').pop() || '').replace(/^\./, '').trim().toUpperCase();
  const m = String(mime || '').toLowerCase();
  if (e === 'MP3' || e === 'MPEG' || m.includes('audio/mpeg')) return 'MP3';
  if (e === 'FLAC' || e === 'FLA' || m.includes('flac')) return 'FLAC';
  if (e === 'M4A' || e === 'MP4' || e === 'ALAC' || m.includes('audio/mp4')) return 'M4A';
  if (e === 'WAV' || e === 'WAVE' || m.includes('wav')) return 'WAV';
  if (e === 'OGG' || e === 'OGA' || m.includes('ogg')) return 'OGG';
  if (e === 'OPUS' || m.includes('opus')) return 'OPUS';
  if (e === 'AAC' || m.includes('aac')) return 'AAC';
  if (e === 'WMA') return 'WMA';
  if (e === 'AIFF' || e === 'AIF') return 'AIFF';
  return e && e.length <= 8 ? e : 'AUDIO';
}

export function normalizeVideoFormat(ext?: string, name?: string, mime?: string): string {
  const e = String(ext || (name || '').split('.').pop() || '').replace(/^\./, '').trim().toUpperCase();
  const m = String(mime || '').toLowerCase();
  if (e === 'MP4' || e === 'M4V' || m.includes('video/mp4')) return 'MP4';
  if (e === 'WEBM' || m.includes('webm')) return 'WEBM';
  if (e === 'MKV' || m.includes('matroska')) return 'MATROSKA';
  if (e === 'TS' || e === 'M2TS' || e === 'MTS' || m.includes('mp2t')) return 'MP2TS';
  if (e === 'MOV' || e === 'QT' || m.includes('quicktime')) return 'MOV';
  if (e === 'AVI' || m.includes('x-msvideo')) return 'AVI';
  if (e === 'WMV') return 'WMV';
  if (e === '3GP') return '3GP';
  if (e === 'FLV') return 'FLV';
  return e && e.length <= 8 ? e : 'VIDEO';
}

function buildFormatSlices(counts: Map<string, number>, palette: string[]): FormatSlice[] {
  const sorted = Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
  const slices: FormatSlice[] = [];
  let other = 0;
  sorted.forEach(([label, count], idx) => {
    if (idx < palette.length - 1 || sorted.length <= palette.length) {
      slices.push({ label, count, color: palette[idx % palette.length] });
    } else {
      other += count;
    }
  });
  if (other > 0) {
    slices.push({ label: 'OTHER', count: other, color: palette[palette.length - 1] });
  }
  return slices;
}

function normalizeFolderLabel(folderPath?: string): string {
  const clean = String(folderPath || '').trim().replace(/^\/+|\/+$/g, '');
  if (!clean) return 'Main Library';
  const parts = clean.split('/').filter(Boolean);
  return parts[parts.length - 1] || clean;
}

function safeYearFromTs(ts?: number): number | null {
  if (typeof ts !== 'number' || !Number.isFinite(ts) || ts <= 0) return null;
  const y = new Date(ts).getFullYear();
  if (y >= 1970 && y <= new Date().getFullYear() + 1) return y;
  return null;
}

export function computeLibraryStats(snap: LibraryStatsSnapshot): ComputedLibraryStats {
  const audio = Array.isArray(snap.audioEntries) ? snap.audioEntries : [];
  const videos = Array.isArray(snap.videoEntries) ? snap.videoEntries : [];
  const tMeta = snap.trackMetaMap || {};
  const vMeta = snap.videoMetaMap || {};

  const songFormatMap = new Map<string, number>();
  const videoFormatMap = new Map<string, number>();
  const yearMap = new Map<number, { songs: number; videos: number }>();
  const addedYearMap = new Map<number, { songs: number; videos: number }>();
  const folderMap = new Map<string, { songs: number; videos: number; sizeBytes: number; durationSec: number }>();

  const bumpYear = (map: Map<number, { songs: number; videos: number }>, year: number | null, kind: 'songs' | 'videos') => {
    if (!year) return;
    const row = map.get(year) || { songs: 0, videos: 0 };
    row[kind] += 1;
    map.set(year, row);
  };

  let songSizeBytes = 0;
  let videoSizeBytes = 0;
  let songDurationSec = 0;
  let videoDurationSec = 0;
  let songsWithCover = 0;
  let songsWithLyrics = 0;
  let favoriteSongs = 0;
  let favoriteVideos = 0;

  for (const e of audio) {
    const m = tMeta[e.id];
    const fmt = normalizeAudioFormat(e.extension, e.name, e.mimeType);
    songFormatMap.set(fmt, (songFormatMap.get(fmt) || 0) + 1);
    const sz = Math.max(0, Number(e.size) || 0);
    const dur = Math.max(0, Number(m?.duration || e.durationSec || 0));
    songSizeBytes += sz;
    songDurationSec += dur;

    if (m?.coverUrl || m?.coverBlob || m?.hasCustomCover) songsWithCover++;
    if (m?.lyrics && m.lyrics.trim().length > 0) songsWithLyrics++;
    if (m?.isFavorite) favoriteSongs++;

    const tagYear =
      typeof m?.year === 'number' && m.year >= 1970 && m.year <= new Date().getFullYear() + 1
        ? m.year
        : safeYearFromTs(e.lastModified) || safeYearFromTs(m?.addedAt);
    const addYear = safeYearFromTs(m?.importedAt || m?.addedAt || e.lastModified);
    bumpYear(yearMap, tagYear, 'songs');
    bumpYear(addedYearMap, addYear, 'songs');

    const fl = normalizeFolderLabel(e.folderPath);
    const fRow = folderMap.get(fl) || { songs: 0, videos: 0, sizeBytes: 0, durationSec: 0 };
    fRow.songs += 1;
    fRow.sizeBytes += sz;
    fRow.durationSec += dur;
    folderMap.set(fl, fRow);
  }

  for (const e of videos) {
    const m = vMeta[e.id];
    const fmt = normalizeVideoFormat(e.extension, e.name, e.mimeType);
    videoFormatMap.set(fmt, (videoFormatMap.get(fmt) || 0) + 1);
    const sz = Math.max(0, Number(e.size) || 0);
    const dur = Math.max(0, Number(m?.duration || e.durationSec || 0));
    videoSizeBytes += sz;
    videoDurationSec += dur;
    if (snap.isVideoFavorite?.(e.id)) favoriteVideos++;

    const y = safeYearFromTs(e.lastModified);
    bumpYear(yearMap, y, 'videos');
    bumpYear(addedYearMap, y, 'videos');

    const fl = normalizeFolderLabel(e.folderPath);
    const fRow = folderMap.get(fl) || { songs: 0, videos: 0, sizeBytes: 0, durationSec: 0 };
    fRow.videos += 1;
    fRow.sizeBytes += sz;
    fRow.durationSec += dur;
    folderMap.set(fl, fRow);
  }

  const totalSongs = audio.length;
  const totalVideos = videos.length;
  const totalItems = totalSongs + totalVideos;

  const toSeries = (map: Map<number, { songs: number; videos: number }>) =>
    Array.from(map.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([year, row]) => ({
        year,
        songs: row.songs,
        videos: row.videos,
        total: row.songs + row.videos,
      }));

  const folders: FolderStatRow[] = Array.from(folderMap.entries())
    .map(([name, row]) => {
      const items = row.songs + row.videos;
      return {
        name,
        songs: row.songs,
        videos: row.videos,
        totalItems: items,
        sizeBytes: row.sizeBytes,
        durationSec: row.durationSec,
        sharePct: totalItems > 0 ? Math.round((items / totalItems) * 100) : 0,
        color: '#22c55e',
      };
    })
    .sort((a, b) => b.totalItems - a.totalItems)
    .map((f, idx) => ({ ...f, color: FOLDER_COLORS[idx % FOLDER_COLORS.length] }));

  return {
    totalSongs,
    totalVideos,
    totalItems,
    songFormats: buildFormatSlices(songFormatMap, SONG_COLORS),
    videoFormats: buildFormatSlices(videoFormatMap, VIDEO_COLORS),
    songSizeBytes,
    videoSizeBytes,
    totalSizeBytes: songSizeBytes + videoSizeBytes,
    songDurationSec,
    videoDurationSec,
    totalDurationSec: songDurationSec + videoDurationSec,
    songsWithCover,
    songsWithLyrics,
    favoriteSongs,
    favoriteVideos,
    yearSeries: toSeries(yearMap),
    addedYearSeries: toSeries(addedYearMap),
    folders,
  };
}

export function formatBytes(bytes: number): string {
  const b = Math.max(0, Number.isFinite(bytes) ? bytes : 0);
  if (b >= 1024 ** 3) return `${(b / 1024 ** 3).toFixed(2)} GB`;
  if (b >= 1024 ** 2) return `${(b / 1024 ** 2).toFixed(1)} MB`;
  if (b >= 1024) return `${Math.round(b / 1024)} KB`;
  return `${Math.round(b)} B`;
}

export function formatHms(seconds: number): string {
  const s = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  return `${hrs}:${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

function fmtNum(n: number): string {
  return Math.max(0, Math.round(n)).toLocaleString('en-US');
}

function escapeHtml(s: string): string {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildDonutSvg(slices: FormatSlice[], total: number, centerKind: 'song' | 'video'): string {
  const size = 156;
  const cx = size / 2;
  const cy = size / 2;
  const r = 61;
  const stroke = 20;
  const circ = 2 * Math.PI * r;

  let arcs = '';
  if (total <= 0 || slices.length === 0) {
    arcs = `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="rgba(255,255,255,0.12)" stroke-width="${stroke}" />`;
  } else {
    const gap = slices.length > 1 ? 2.5 : 0;
    let offset = 0;
    for (const sl of slices) {
      const len = Math.max(2, (sl.count / total) * circ - gap);
      arcs += `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${sl.color}" stroke-width="${stroke}" stroke-dasharray="${len.toFixed(2)} ${(circ - len).toFixed(2)}" stroke-dashoffset="${(-offset).toFixed(2)}" transform="rotate(-90 ${cx} ${cy})" />`;
      offset += (sl.count / total) * circ;
    }
  }

  const icon =
    centerKind === 'song'
      ? `<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#f4f4f5" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>`
      : `<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#f4f4f5" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="6" width="20" height="14" rx="2"/><path d="M2 10h20"/><path d="m7 6 2 4"/><path d="m13 6 2 4"/></svg>`;

  return `
    <div class="nxst-donut-wrap">
      <svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" aria-hidden="true">${arcs}</svg>
      <div class="nxst-donut-center">
        ${icon}
        <span class="nxst-donut-total">${fmtNum(total)}</span>
      </div>
    </div>
  `;
}

function buildTimelineSvg(
  series: Array<{ year: number; songs: number; videos: number; total: number }>,
  filter: 'all' | 'songs' | 'videos',
  selectedYear: number | null,
): { html: string; points: Array<{ year: number; val: number; songs: number; videos: number }> } {
  const w = 360;
  const h = 190;
  const padL = 42;
  const padR = 14;
  const padT = 16;
  const padB = 28;
  const iw = w - padL - padR;
  const ih = h - padT - padB;

  const pts = series
    .map((p) => ({
      year: p.year,
      val: filter === 'songs' ? p.songs : filter === 'videos' ? p.videos : p.total,
      songs: p.songs,
      videos: p.videos,
    }))
    .filter((p) => p.val > 0);

  if (pts.length === 0) {
    return {
      html: `<div class="nxst-empty-chart">No year data available yet for this filter.</div>`,
      points: [],
    };
  }

  const maxVal = Math.max(2, ...pts.map((p) => p.val));
  const yMax = Math.ceil(maxVal / (maxVal > 100 ? 100 : maxVal > 20 ? 10 : 2)) * (maxVal > 100 ? 100 : maxVal > 20 ? 10 : 2);
  const minYear = pts[0].year;
  const maxYear = pts[pts.length - 1].year;
  const yearSpan = Math.max(1, maxYear - minYear);

  const xy = pts.map((p) => ({
    ...p,
    x: pts.length === 1 ? padL + iw / 2 : padL + ((p.year - minYear) / yearSpan) * iw,
    y: padT + ih - (p.val / yMax) * ih,
  }));

  // Smooth cubic bezier line
  let lineD = `M ${xy[0].x.toFixed(1)} ${xy[0].y.toFixed(1)}`;
  for (let i = 1; i < xy.length; i++) {
    const prev = xy[i - 1];
    const cur = xy[i];
    const cx = (prev.x + cur.x) / 2;
    lineD += ` C ${cx.toFixed(1)} ${prev.y.toFixed(1)}, ${cx.toFixed(1)} ${cur.y.toFixed(1)}, ${cur.x.toFixed(1)} ${cur.y.toFixed(1)}`;
  }
  const baseY = padT + ih;
  const areaD = `${lineD} L ${xy[xy.length - 1].x.toFixed(1)} ${baseY.toFixed(1)} L ${xy[0].x.toFixed(1)} ${baseY.toFixed(1)} Z`;

  const yTicks = [0, Math.round(yMax / 2), yMax];
  const gridLines = yTicks
    .map((t) => {
      const yy = padT + ih - (t / yMax) * ih;
      return `
        <line x1="${padL}" y1="${yy.toFixed(1)}" x2="${w - padR}" y2="${yy.toFixed(1)}" stroke="rgba(255,255,255,0.1)" stroke-width="1"/>
        <text x="${padL - 8}" y="${(yy + 4).toFixed(1)}" text-anchor="end" fill="#a1a1aa" font-size="11">${t > 0 ? fmtNum(t) : ''}</text>
      `;
    })
    .join('');

  // Pick up to 5 evenly spaced X labels
  const xLabelYears: number[] = [];
  if (xy.length <= 5) {
    for (const p of xy) xLabelYears.push(p.year);
  } else {
    const step = Math.max(1, Math.floor((xy.length - 1) / 4));
    for (let i = 0; i < xy.length; i += step) xLabelYears.push(xy[i].year);
    if (!xLabelYears.includes(maxYear)) xLabelYears.push(maxYear);
  }
  const xLabels = xLabelYears
    .map((yr) => {
      const xx = pts.length === 1 ? padL + iw / 2 : padL + ((yr - minYear) / yearSpan) * iw;
      return `<text x="${xx.toFixed(1)}" y="${h - 8}" text-anchor="middle" fill="#e4e4e7" font-size="11">${yr}</text>`;
    })
    .join('');

  const lineColor = filter === 'songs' ? '#34d399' : '#6380ff';
  const fillId = `nxst-grad-${filter}`;
  const dots = xy
    .map((p) => {
      const isSel = selectedYear === p.year;
      return `<circle class="nxst-dot" data-year="${p.year}" cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${isSel ? 6.5 : 4.5}" fill="#17191f" stroke="${isSel ? '#ffffff' : '#e4e4e7'}" stroke-width="${isSel ? 3 : 2.2}" style="cursor:pointer"/>`;
    })
    .join('');

  return {
    html: `
      <svg viewBox="0 0 ${w} ${h}" class="nxst-line-svg" role="img" aria-label="Library items by year">
        <defs>
          <linearGradient id="${fillId}" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="${lineColor}" stop-opacity="0.45"/>
            <stop offset="100%" stop-color="${lineColor}" stop-opacity="0.03"/>
          </linearGradient>
        </defs>
        ${gridLines}
        <path d="${areaD}" fill="url(#${fillId})"/>
        <path d="${lineD}" fill="none" stroke="${lineColor}" stroke-width="2.5" stroke-linejoin="round"/>
        ${dots}
        ${xLabels}
      </svg>
    `,
    points: pts,
  };
}

function injectStyles(): void {
  if (stylesInjected || typeof document === 'undefined') return;
  stylesInjected = true;
  const st = document.createElement('style');
  st.id = STYLE_ID;
  st.textContent = `
    .nxst-page {
      position: fixed;
      inset: 0;
      z-index: 99985;
      background: #1a1c1f;
      color: #f4f4f5;
      display: flex;
      flex-direction: column;
      overflow: hidden;
      font-family: system-ui, -apple-system, sans-serif;
    }
    .nxst-topbar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: calc(env(safe-area-inset-top, 0px) + 12px) 16px 12px;
      background: #1a1c1f;
      border-bottom: 1px solid rgba(255, 255, 255, 0.08);
      flex-shrink: 0;
    }
    .nxst-top-left {
      display: flex;
      align-items: center;
      gap: 14px;
    }
    .nxst-icon-btn {
      width: 40px;
      height: 40px;
      border-radius: 50%;
      border: none;
      background: transparent;
      color: #f4f4f5;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      padding: 0;
    }
    .nxst-icon-btn:active { background: rgba(255, 255, 255, 0.12); }
    .nxst-page-title {
      font-size: 19px;
      font-weight: 500;
      letter-spacing: 0.06em;
      text-transform: uppercase;
      color: #ffffff;
    }
    .nxst-scroll {
      flex: 1;
      overflow-y: auto;
      padding: 20px 18px calc(env(safe-area-inset-bottom, 0px) + 40px);
      max-width: 680px;
      width: 100%;
      margin: 0 auto;
      box-sizing: border-box;
      display: flex;
      flex-direction: column;
      gap: 28px;
    }
    .nxst-donut-section {
      display: flex;
      align-items: center;
      gap: 24px;
      flex-wrap: wrap;
    }
    .nxst-donut-wrap {
      position: relative;
      width: 156px;
      height: 156px;
      flex-shrink: 0;
    }
    .nxst-donut-center {
      position: absolute;
      inset: 0;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 4px;
    }
    .nxst-donut-total {
      font-size: 15px;
      font-weight: 600;
      color: #f4f4f5;
      font-variant-numeric: tabular-nums;
    }
    .nxst-legend {
      flex: 1;
      min-width: 140px;
      display: flex;
      flex-direction: column;
      gap: 9px;
    }
    .nxst-legend-row {
      display: flex;
      align-items: center;
      gap: 10px;
      font-size: 14px;
      letter-spacing: 0.03em;
    }
    .nxst-legend-dot {
      width: 14px;
      height: 14px;
      border-radius: 50%;
      flex-shrink: 0;
    }
    .nxst-legend-name {
      color: #f4f4f5;
      font-weight: 500;
      min-width: 82px;
    }
    .nxst-legend-cnt {
      color: #a1a1aa;
      font-variant-numeric: tabular-nums;
    }
    .nxst-chip-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      flex-wrap: wrap;
      margin-bottom: 10px;
    }
    .nxst-chips {
      display: flex;
      gap: 6px;
      flex-wrap: wrap;
    }
    .nxst-chip {
      border: 1px solid rgba(255, 255, 255, 0.14);
      background: rgba(255, 255, 255, 0.05);
      color: #d4d4d8;
      border-radius: 999px;
      padding: 5px 12px;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
    }
    .nxst-chip[data-active="true"] {
      background: rgba(99, 128, 255, 0.24);
      border-color: rgba(129, 140, 248, 0.7);
      color: #ffffff;
    }
    .nxst-line-svg {
      width: 100%;
      height: auto;
      display: block;
    }
    .nxst-empty-chart {
      padding: 28px 14px;
      text-align: center;
      color: #71717a;
      font-size: 13px;
      border: 1px dashed rgba(255, 255, 255, 0.12);
      border-radius: 14px;
    }
    .nxst-year-readout {
      margin-top: 8px;
      font-size: 12px;
      color: #a1a1aa;
      text-align: center;
      min-height: 18px;
    }
    .nxst-summary-list {
      display: flex;
      flex-direction: column;
      gap: 14px;
    }
    .nxst-summary-row {
      display: flex;
      align-items: center;
      gap: 14px;
    }
    .nxst-summary-ic {
      width: 28px;
      height: 28px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      color: #f4f4f5;
      flex-shrink: 0;
    }
    .nxst-summary-main {
      font-size: 16px;
      font-weight: 500;
      color: #ffffff;
      font-variant-numeric: tabular-nums;
    }
    .nxst-summary-sub {
      font-size: 12px;
      color: #a1a1aa;
      margin-top: 2px;
    }
    .nxst-cov-bar-wrap {
      flex: 1;
      height: 22px;
      border-radius: 999px;
      background: #27292e;
      position: relative;
      overflow: hidden;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .nxst-cov-fill {
      position: absolute;
      left: 0;
      top: 0;
      bottom: 0;
      background: linear-gradient(90deg, #3b82f6, #6366f1);
      border-radius: 999px;
    }
    .nxst-cov-label {
      position: relative;
      z-index: 1;
      font-size: 12px;
      font-weight: 600;
      color: #ffffff;
    }
    .nxst-sec-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      margin-bottom: 14px;
      cursor: pointer;
    }
    .nxst-sec-title {
      font-size: 16px;
      font-weight: 500;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      color: #f4f4f5;
    }
    .nxst-folder-list {
      display: flex;
      flex-direction: column;
      gap: 12px;
    }
    .nxst-folder-item {
      border: none;
      background: transparent;
      color: inherit;
      padding: 0;
      width: 100%;
      cursor: pointer;
      text-align: left;
    }
    .nxst-folder-row {
      display: grid;
      grid-template-columns: minmax(112px, 1.05fr) 1fr auto;
      align-items: center;
      gap: 12px;
    }
    .nxst-folder-pill {
      display: inline-flex;
      align-items: center;
      gap: 7px;
      padding: 7px 12px;
      border-radius: 999px;
      border: 2px solid #22c55e;
      color: #f4f4f5;
      font-size: 13px;
      font-weight: 500;
      max-width: 100%;
      overflow: hidden;
      box-sizing: border-box;
    }
    .nxst-folder-pill span {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .nxst-folder-track {
      height: 22px;
      border-radius: 999px;
      background: #2b2d32;
      overflow: hidden;
      position: relative;
      display: flex;
      align-items: center;
    }
    .nxst-folder-fill {
      height: 100%;
      border-radius: 999px;
      display: flex;
      align-items: center;
      padding-left: 8px;
      box-sizing: border-box;
      min-width: 0;
    }
    .nxst-folder-pct {
      font-size: 12px;
      font-weight: 600;
      color: #ffffff;
      text-shadow: 0 1px 4px rgba(0, 0, 0, 0.7);
      position: relative;
      z-index: 1;
      padding-left: 8px;
    }
    .nxst-folder-cnt {
      font-size: 14px;
      color: #e4e4e7;
      font-variant-numeric: tabular-nums;
      min-width: 44px;
      text-align: right;
    }
    .nxst-folder-detail {
      margin: 8px 4px 2px;
      padding: 10px 12px;
      border-radius: 12px;
      background: rgba(255, 255, 255, 0.05);
      border: 1px solid rgba(255, 255, 255, 0.09);
      font-size: 12px;
      color: #d4d4d8;
      display: flex;
      flex-wrap: wrap;
      gap: 10px 16px;
    }

    /* Compact Settings Card */
    .nxst-card {
      border-radius: 14px;
      border: 1px solid rgba(56, 189, 248, 0.28);
      background: rgba(16, 22, 32, 0.92);
      padding: 12px 14px;
      margin-top: 0;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
    }
    .nxst-card-lead {
      display: flex;
      align-items: center;
      gap: 10px;
      min-width: 0;
    }
    .nxst-card-ic {
      width: 34px;
      height: 34px;
      border-radius: 10px;
      background: rgba(56, 189, 248, 0.14);
      border: 1px solid rgba(56, 189, 248, 0.3);
      color: #7dd3fc;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }
    .nxst-card-title {
      font-size: 13px;
      font-weight: 600;
      color: #f4f4f5;
    }
    .nxst-card-sub {
      font-size: 11px;
      color: #a1a1aa;
      margin-top: 2px;
    }
    .nxst-card-btn {
      min-height: 36px;
      padding: 0 14px;
      border-radius: 10px;
      border: 1px solid rgba(99, 128, 255, 0.5);
      background: rgba(99, 128, 255, 0.2);
      color: #e0e7ff;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
      white-space: nowrap;
      flex-shrink: 0;
    }
  `;
  document.head.appendChild(st);
}

async function exportStatsReport(snap: LibraryStatsSnapshot, stats: ComputedLibraryStats): Promise<void> {
  const dateStr = new Date().toISOString().slice(0, 10);
  const fileName = `nexus-library-stats-${dateStr}.json`;
  const payload = JSON.stringify(
    {
      app: 'NEXUS #1',
      exportedAt: new Date().toISOString(),
      totals: {
        songs: stats.totalSongs,
        videos: stats.totalVideos,
        items: stats.totalItems,
        sizeFormatted: formatBytes(stats.totalSizeBytes),
        sizeBytes: stats.totalSizeBytes,
        durationFormatted: formatHms(stats.totalDurationSec),
        durationSec: Math.round(stats.totalDurationSec),
        songsWithCover: stats.songsWithCover,
        songsWithLyrics: stats.songsWithLyrics,
        favoriteSongs: stats.favoriteSongs,
        favoriteVideos: stats.favoriteVideos,
      },
      songFormats: stats.songFormats.map((s) => ({ format: s.label, count: s.count })),
      videoFormats: stats.videoFormats.map((v) => ({ format: v.label, count: v.count })),
      timelineByYear: stats.yearSeries,
      topFolders: stats.folders.map((f) => ({
        folder: f.name,
        songs: f.songs,
        videos: f.videos,
        totalItems: f.totalItems,
        sharePct: f.sharePct,
        sizeFormatted: formatBytes(f.sizeBytes),
        durationFormatted: formatHms(f.durationSec),
      })),
    },
    null,
    2,
  );

  if (snap.saveAndroidDownloads) {
    try {
      const r = await snap.saveAndroidDownloads(fileName, payload);
      if (r?.saved) {
        snap.onToast?.(`Saved ${fileName} to Downloads`);
        return;
      }
    } catch {
      // fall through to browser download
    }
  }
  try {
    const blob = new Blob([payload], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    snap.onToast?.(`Exported ${fileName}`);
  } catch {
    snap.onToast?.('Could not export stats report');
  }
}

export function closeLibraryStatsPage(): void {
  const el = document.getElementById(PAGE_ID);
  if (el) el.remove();
}

export function openLibraryStatsPage(): void {
  injectStyles();
  closeLibraryStatsPage();

  const snap = hostSnapshotGetter?.();
  if (!snap) return;
  const stats = computeLibraryStats(snap);

  let timelineFilter: 'all' | 'songs' | 'videos' = 'all';
  let timelineSource: 'year' | 'added' = 'year';
  let selectedYear: number | null = null;
  let showAllFolders = false;
  let expandedFolder: string | null = null;
  let coverageMode: 'cover' | 'lyrics' | 'favorites' = 'cover';

  const page = document.createElement('div');
  page.id = PAGE_ID;
  page.className = 'nxst-page';
  page.setAttribute('role', 'dialog');
  page.setAttribute('aria-modal', 'true');
  page.setAttribute('aria-label', 'Library Stats');

  const topbar = document.createElement('div');
  topbar.className = 'nxst-topbar';
  const topLeft = document.createElement('div');
  topLeft.className = 'nxst-top-left';
  const backBtn = document.createElement('button');
  backBtn.type = 'button';
  backBtn.className = 'nxst-icon-btn';
  backBtn.setAttribute('aria-label', 'Back');
  backBtn.innerHTML = `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m15 18-6-6 6-6"/></svg>`;
  backBtn.onclick = () => closeLibraryStatsPage();

  const titleEl = document.createElement('div');
  titleEl.className = 'nxst-page-title';
  titleEl.textContent = 'Stats';
  topLeft.append(backBtn, titleEl);

  const exportBtn = document.createElement('button');
  exportBtn.type = 'button';
  exportBtn.className = 'nxst-icon-btn';
  exportBtn.setAttribute('aria-label', 'Export stats report');
  exportBtn.innerHTML = `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><path d="M12 18v-6"/><path d="m9 15 3-3 3 3"/></svg>`;
  exportBtn.onclick = () => void exportStatsReport(snap, stats);
  topbar.append(topLeft, exportBtn);

  const scroll = document.createElement('div');
  scroll.className = 'nxst-scroll';

  const renderBody = () => {
    scroll.innerHTML = '';

    // 1. Songs by format donut
    const songSec = document.createElement('div');
    songSec.className = 'nxst-donut-section';
    const songLegend =
      stats.songFormats.length > 0
        ? stats.songFormats
            .map(
              (s) =>
                `<div class="nxst-legend-row"><span class="nxst-legend-dot" style="background:${s.color}"></span><span class="nxst-legend-name">${escapeHtml(s.label)}</span><span class="nxst-legend-cnt">${fmtNum(s.count)}</span></div>`,
            )
            .join('')
        : `<div class="nxst-legend-row"><span class="nxst-legend-cnt">No songs loaded yet</span></div>`;
    songSec.innerHTML = `${buildDonutSvg(stats.songFormats, stats.totalSongs, 'song')}<div class="nxst-legend">${songLegend}</div>`;
    scroll.appendChild(songSec);

    // 2. Videos by format donut
    const videoSec = document.createElement('div');
    videoSec.className = 'nxst-donut-section';
    const videoLegend =
      stats.videoFormats.length > 0
        ? stats.videoFormats
            .map(
              (s) =>
                `<div class="nxst-legend-row"><span class="nxst-legend-dot" style="background:${s.color}"></span><span class="nxst-legend-name">${escapeHtml(s.label)}</span><span class="nxst-legend-cnt">${fmtNum(s.count)}</span></div>`,
            )
            .join('')
        : `<div class="nxst-legend-row"><span class="nxst-legend-cnt">No videos loaded yet</span></div>`;
    videoSec.innerHTML = `${buildDonutSvg(stats.videoFormats, stats.totalVideos, 'video')}<div class="nxst-legend">${videoLegend}</div>`;
    scroll.appendChild(videoSec);

    // 3. Year timeline area chart
    const timeSec = document.createElement('div');
    const chipRow = document.createElement('div');
    chipRow.className = 'nxst-chip-row';
    const filterChips = document.createElement('div');
    filterChips.className = 'nxst-chips';
    for (const [val, label] of [
      ['all', 'All'],
      ['songs', 'Songs'],
      ['videos', 'Videos'],
    ] as const) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'nxst-chip';
      b.dataset.active = String(timelineFilter === val);
      b.textContent = label;
      b.onclick = () => {
        timelineFilter = val;
        selectedYear = null;
        renderBody();
      };
      filterChips.appendChild(b);
    }
    const srcBtn = document.createElement('button');
    srcBtn.type = 'button';
    srcBtn.className = 'nxst-chip';
    srcBtn.dataset.active = 'true';
    srcBtn.textContent = timelineSource === 'year' ? 'Release / File Year' : 'Added Year';
    srcBtn.onclick = () => {
      timelineSource = timelineSource === 'year' ? 'added' : 'year';
      selectedYear = null;
      renderBody();
    };
    chipRow.append(filterChips, srcBtn);
    timeSec.appendChild(chipRow);

    const activeSeries = timelineSource === 'year' ? stats.yearSeries : stats.addedYearSeries;
    const chartWrap = document.createElement('div');
    const built = buildTimelineSvg(activeSeries, timelineFilter, selectedYear);
    chartWrap.innerHTML = built.html;
    chartWrap.querySelectorAll('.nxst-dot').forEach((dot) => {
      dot.addEventListener('click', () => {
        const y = Number((dot as SVGElement).dataset.year);
        selectedYear = selectedYear === y ? null : y;
        renderBody();
      });
    });
    timeSec.appendChild(chartWrap);

    const readout = document.createElement('div');
    readout.className = 'nxst-year-readout';
    if (selectedYear !== null) {
      const pt = built.points.find((p) => p.year === selectedYear);
      if (pt) {
        readout.textContent = `${pt.year}: ${fmtNum(pt.songs)} song${pt.songs === 1 ? '' : 's'} · ${fmtNum(pt.videos)} video${pt.videos === 1 ? '' : 's'} (${fmtNum(pt.songs + pt.videos)} total)`;
      }
    } else if (built.points.length > 0) {
      readout.textContent = 'Tap any dot on the chart to inspect that year.';
    }
    timeSec.appendChild(readout);
    scroll.appendChild(timeSec);

    // 4. Totals summary (Size, Duration, Coverage %)
    const sumSec = document.createElement('div');
    sumSec.className = 'nxst-summary-list';

    const covTotal = coverageMode === 'favorites' ? stats.totalItems : stats.totalSongs;
    const covCount =
      coverageMode === 'cover'
        ? stats.songsWithCover
        : coverageMode === 'lyrics'
          ? stats.songsWithLyrics
          : stats.favoriteSongs + stats.favoriteVideos;
    const covPct = covTotal > 0 ? Math.round((covCount / covTotal) * 100) : 0;
    const covCaption =
      coverageMode === 'cover'
        ? `${fmtNum(stats.songsWithCover)} of ${fmtNum(stats.totalSongs)} songs with cover art (tap to switch)`
        : coverageMode === 'lyrics'
          ? `${fmtNum(stats.songsWithLyrics)} of ${fmtNum(stats.totalSongs)} songs with lyrics (tap to switch)`
          : `${fmtNum(stats.favoriteSongs)} favorite songs · ${fmtNum(stats.favoriteVideos)} favorite videos (tap to switch)`;

    sumSec.innerHTML = `
      <div class="nxst-summary-row">
        <div class="nxst-summary-ic"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 1 9 9" stroke="#38bdf8"/></svg></div>
        <div>
          <div class="nxst-summary-main">${formatBytes(stats.totalSizeBytes)}</div>
          <div class="nxst-summary-sub">Songs: ${formatBytes(stats.songSizeBytes)} · Videos: ${formatBytes(stats.videoSizeBytes)}</div>
        </div>
      </div>
      <div class="nxst-summary-row">
        <div class="nxst-summary-ic"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><polygon points="10 8 16 12 10 16 10 8" fill="currentColor" stroke="none"/></svg></div>
        <div>
          <div class="nxst-summary-main">${formatHms(stats.totalDurationSec)}</div>
          <div class="nxst-summary-sub">Songs: ${formatHms(stats.songDurationSec)} · Videos: ${formatHms(stats.videoDurationSec)}</div>
        </div>
      </div>
    `;

    const covRow = document.createElement('div');
    covRow.style.cursor = 'pointer';
    covRow.onclick = () => {
      coverageMode = coverageMode === 'cover' ? 'lyrics' : coverageMode === 'lyrics' ? 'favorites' : 'cover';
      renderBody();
    };
    covRow.innerHTML = `
      <div class="nxst-summary-row">
        <div class="nxst-summary-ic"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2 15 9l7 .5-5.3 4.8L18.4 22 12 18.2 5.6 22l1.7-7.7L2 9.5 9 9z"/></svg></div>
        <div class="nxst-cov-bar-wrap">
          <div class="nxst-cov-fill" style="width:${covPct}%"></div>
          <span class="nxst-cov-label">${covPct}%</span>
        </div>
      </div>
      <div class="nxst-summary-sub" style="text-align:center;margin-top:6px">${covCaption}</div>
    `;
    sumSec.appendChild(covRow);
    scroll.appendChild(sumSec);

    // 5. Top Folders (colored outlined pills + progress bars + counts)
    const folSec = document.createElement('div');
    const secHead = document.createElement('div');
    secHead.className = 'nxst-sec-head';
    secHead.innerHTML = `<span class="nxst-sec-title">Top Folders</span><span style="color:#d4d4d8;font-size:18px">${showAllFolders ? '⌄' : '›'}</span>`;
    secHead.onclick = () => {
      showAllFolders = !showAllFolders;
      renderBody();
    };
    folSec.appendChild(secHead);

    const list = document.createElement('div');
    list.className = 'nxst-folder-list';
    const visible = showAllFolders ? stats.folders : stats.folders.slice(0, 6);
    if (visible.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'nxst-empty-chart';
      empty.textContent = 'Add folders with songs or videos to see folder rankings.';
      list.appendChild(empty);
    } else {
      for (const f of visible) {
        const item = document.createElement('button');
        item.type = 'button';
        item.className = 'nxst-folder-item';
        const isOpen = expandedFolder === f.name;
        item.innerHTML = `
          <div class="nxst-folder-row">
            <div class="nxst-folder-pill" style="border-color:${f.color}">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="flex-shrink:0"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>
              <span>${escapeHtml(f.name)}</span>
            </div>
            <div class="nxst-folder-track">
              <div class="nxst-folder-fill" style="width:${Math.max(f.sharePct > 0 ? 10 : 0, f.sharePct)}%;background:${f.color}">
                <span class="nxst-folder-pct" style="padding-left:0">${f.sharePct}%</span>
              </div>
              ${f.sharePct < 10 ? `<span class="nxst-folder-pct">${f.sharePct}%</span>` : ''}
            </div>
            <div class="nxst-folder-cnt">${fmtNum(f.totalItems)}</div>
          </div>
          ${
            isOpen
              ? `<div class="nxst-folder-detail">
                  <span>Songs: <strong>${fmtNum(f.songs)}</strong></span>
                  <span>Videos: <strong>${fmtNum(f.videos)}</strong></span>
                  <span>Size: <strong>${formatBytes(f.sizeBytes)}</strong></span>
                  <span>Duration: <strong>${formatHms(f.durationSec)}</strong></span>
                </div>`
              : ''
          }
        `;
        item.onclick = () => {
          expandedFolder = expandedFolder === f.name ? null : f.name;
          renderBody();
        };
        list.appendChild(item);
      }
    }
    folSec.appendChild(list);
    scroll.appendChild(folSec);
  };

  const onKey = (ev: KeyboardEvent) => {
    if (ev.key === 'Escape') {
      window.removeEventListener('keydown', onKey);
      closeLibraryStatsPage();
    }
  };
  window.addEventListener('keydown', onKey);

  page.append(topbar, scroll);
  document.body.appendChild(page);
  renderBody();
}

function renderCardInto(host: HTMLElement): void {
  injectStyles();
  const snap = hostSnapshotGetter?.();
  const stats = snap ? computeLibraryStats(snap) : null;
  host.innerHTML = '';
  const card = document.createElement('div');
  card.className = 'nxst-card';
  const lead = document.createElement('div');
  lead.className = 'nxst-card-lead';
  const ic = document.createElement('div');
  ic.className = 'nxst-card-ic';
  ic.innerHTML = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3v18h18"/><path d="M18 17V9"/><path d="M13 17V5"/><path d="M8 17v-3"/></svg>`;
  const info = document.createElement('div');
  info.style.minWidth = '0';
  const t = document.createElement('div');
  t.className = 'nxst-card-title';
  t.textContent = 'Stats';
  const s = document.createElement('div');
  s.className = 'nxst-card-sub';
  s.textContent = stats
    ? `${fmtNum(stats.totalSongs)} songs · ${fmtNum(stats.totalVideos)} videos · ${formatBytes(stats.totalSizeBytes)}`
    : 'Format charts, timeline, runtime & top folders';
  info.append(t, s);
  lead.append(ic, info);

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'nxst-card-btn';
  btn.textContent = 'Open';
  btn.onclick = () => openLibraryStatsPage();

  card.append(lead, btn);
  host.appendChild(card);
}

function refreshMountedCards(): void {
  for (const host of Array.from(mountedHosts)) {
    if (!host.isConnected) {
      mountedHosts.delete(host);
      continue;
    }
    renderCardInto(host);
  }
}

export function mountLibraryStatsSettingsCard(host: HTMLElement | null): void {
  if (!host) return;
  mountedHosts.add(host);
  renderCardInto(host);
}
