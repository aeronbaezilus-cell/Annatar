/**
 * Full-Screen Library Stats Page for NEXUS #1 (Songs & Videos).
 * Displays:
 *   - Donut chart: Songs by format (MP3, FLAC, M4A, WAV, OGG, OPUS, etc.)
 *   - Donut chart: Videos by format (MP4, WEBM, MATROSKA/MKV, MP2TS, MOV, AVI, etc.)
 *   - Smooth area timeline chart by year (filterable: All / Songs / Videos & Release/File Year vs Added Year)
 *   - Total library size (GB/MB/KB) & total runtime (HH:MM:SS) split by songs & videos
 *   - Coverage progress bars (Cover Art, Lyrics, Favorites)
 *   - Top Folders ranked list with colored pill badges, share %, and expandable song/video/size/duration details
 *   - Time Spent (12 Months): monthly time spent, interactive 12-bar chart, & full 12-month breakdown
 *   - One-tap Stats JSON export
 */

import {
  formatDurationHours,
  getMonthKey,
  getTwelveMonthTimeStats,
  type MonthlyTimeStatEntry,
} from './nexusMonthlyRecap';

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
  originalFileDate?: number;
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

export interface MonthDownloadRow {
  month: number;
  label: string;
  songs: number;
  videos: number;
  total: number;
  sizeBytes: number;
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
  downloadMonthsByYear: Record<number, MonthDownloadRow[]>;
  addedMonthsByYear: Record<number, MonthDownloadRow[]>;
  folders: FolderStatRow[];
}

const PAGE_ID = 'nexus-library-stats-page';
const STYLE_ID = 'nexus-library-stats-styles';

const SONG_COLORS_DEFAULT = ['#4ade80', '#38bdf8', '#fb923c', '#2dd4bf', '#e879f9', '#fbbf24', '#94a3b8'];
const VIDEO_COLORS_DEFAULT = ['#42a5f5', '#60a5fa', '#84cc16', '#f97316', '#c084fc', '#2dd4bf', '#94a3b8'];
const FOLDER_COLORS_DEFAULT = ['#22c55e', '#c084fc', '#fb7185', '#38bdf8', '#fbbf24', '#2dd4bf', '#f97316', '#818cf8'];

const SONG_COLORS = ['#00f0ff', '#ffe600', '#ff2a85', '#00ff9f', '#a855f7', '#ff6b35', '#64748b'];
const VIDEO_COLORS = ['#00f0ff', '#ff2a85', '#ffe600', '#39ff14', '#c084fc', '#00d4aa', '#64748b'];
const FOLDER_COLORS = ['#00f0ff', '#ffe600', '#ff2a85', '#00ff9f', '#a855f7', '#ff6b35', '#38bdf8', '#f43f5e'];

function isCyberHudActive(): boolean {
  if (typeof document === 'undefined') return false;
  return document.documentElement.getAttribute('data-nx-hud') === 'on';
}

function activeSongColors(): string[] {
  return isCyberHudActive() ? SONG_COLORS : SONG_COLORS_DEFAULT;
}
function activeVideoColors(): string[] {
  return isCyberHudActive() ? VIDEO_COLORS : VIDEO_COLORS_DEFAULT;
}
function activeFolderColors(): string[] {
  return isCyberHudActive() ? FOLDER_COLORS : FOLDER_COLORS_DEFAULT;
}

let hostSnapshotGetter: (() => LibraryStatsSnapshot | null) | null = null;
let stylesInjected = false;
let themeObserver: MutationObserver | null = null;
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

const MONTH_SHORT_LABELS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function safeTsValue(ts?: number): number | null {
  if (typeof ts !== 'number' || !Number.isFinite(ts) || ts <= 0) return null;
  const y = new Date(ts).getFullYear();
  if (y >= 1970 && y <= new Date().getFullYear() + 1) return ts;
  return null;
}

function safeYearFromTs(ts?: number): number | null {
  const valid = safeTsValue(ts);
  return valid !== null ? new Date(valid).getFullYear() : null;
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
  const downloadMonthMap = new Map<number, MonthDownloadRow[]>();
  const addedMonthMap = new Map<number, MonthDownloadRow[]>();
  const folderMap = new Map<string, { songs: number; videos: number; sizeBytes: number; durationSec: number }>();

  const bumpYear = (map: Map<number, { songs: number; videos: number }>, year: number | null, kind: 'songs' | 'videos') => {
    if (!year) return;
    const row = map.get(year) || { songs: 0, videos: 0 };
    row[kind] += 1;
    map.set(year, row);
  };

  const bumpMonth = (
    map: Map<number, MonthDownloadRow[]>,
    ts: number | null,
    kind: 'songs' | 'videos',
    sizeBytes: number,
  ) => {
    if (ts === null) return;
    const dt = new Date(ts);
    const y = dt.getFullYear();
    const mo = dt.getMonth();
    if (mo < 0 || mo > 11) return;
    let rows = map.get(y);
    if (!rows) {
      rows = MONTH_SHORT_LABELS.map((label, month) => ({
        month,
        label,
        songs: 0,
        videos: 0,
        total: 0,
        sizeBytes: 0,
      }));
      map.set(y, rows);
    }
    rows[mo][kind] += 1;
    rows[mo].total += 1;
    rows[mo].sizeBytes += sizeBytes;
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

    const addTs = safeTsValue(m?.importedAt) || safeTsValue(m?.addedAt) || safeTsValue(e.lastModified);
    const dlTs =
      safeTsValue(m?.originalFileDate) ||
      safeTsValue(e.lastModified) ||
      safeTsValue(m?.addedAt) ||
      safeTsValue(m?.importedAt);
    const tagYear =
      typeof m?.year === 'number' && m.year >= 1970 && m.year <= new Date().getFullYear() + 1
        ? m.year
        : safeYearFromTs(e.lastModified) || safeYearFromTs(m?.addedAt);
    const addYear = addTs !== null ? new Date(addTs).getFullYear() : null;
    bumpYear(yearMap, tagYear, 'songs');
    bumpYear(addedYearMap, addYear, 'songs');
    bumpMonth(downloadMonthMap, dlTs, 'songs', sz);
    bumpMonth(addedMonthMap, addTs, 'songs', sz);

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

    const vTs = safeTsValue(e.lastModified);
    const y = vTs !== null ? new Date(vTs).getFullYear() : null;
    bumpYear(yearMap, y, 'videos');
    bumpYear(addedYearMap, y, 'videos');
    bumpMonth(downloadMonthMap, vTs, 'videos', sz);
    bumpMonth(addedMonthMap, vTs, 'videos', sz);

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

  const toMonthRecord = (map: Map<number, MonthDownloadRow[]>): Record<number, MonthDownloadRow[]> => {
    const out: Record<number, MonthDownloadRow[]> = {};
    for (const [yr, rows] of map.entries()) out[yr] = rows;
    return out;
  };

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
    downloadMonthsByYear: toMonthRecord(downloadMonthMap),
    addedMonthsByYear: toMonthRecord(addedMonthMap),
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

function formatCompactDuration(seconds: number): string {
  const s = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  if (s <= 0) return '0';
  if (s < 60) return `${s}s`;
  const mins = Math.round(s / 60);
  if (mins < 60) return `${mins}m`;
  const hrs = s / 3600;
  if (hrs >= 10) return `${Math.round(hrs)}h`;
  const fixed = hrs.toFixed(1).replace(/\.0$/, '');
  return `${fixed}h`;
}

function escapeHtml(s: string): string {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildDonutSvg(slices: FormatSlice[], total: number, centerKind: 'song' | 'video'): string {
  const size = 164;
  const cx = size / 2;
  const cy = size / 2;
  const r = 58;
  const stroke = 18;
  const circ = 2 * Math.PI * r;
  const accent = centerKind === 'song' ? 'var(--nx-c1, #ffe600)' : 'var(--nx-c2, #22d3ee)';
  const accentAlt = centerKind === 'song' ? 'var(--nx-c2, #22d3ee)' : 'var(--nx-c3, #ff2a85)';

  // Outer dashed HUD targeting reticle + inner ring (shown ONLY when data-nx-hud="on")
  const hudRings = `
    <g class="nxst-hud-reticle">
      <circle cx="${cx}" cy="${cy}" r="76" fill="none" stroke="${accentAlt}" stroke-width="1.1" stroke-dasharray="14 6 4 6" opacity="0.55" />
      <circle cx="${cx}" cy="${cy}" r="71" fill="none" stroke="${accent}" stroke-width="1" stroke-dasharray="2 8" opacity="0.45" />
      <path d="M ${cx} 2 V 10 M ${cx} ${size - 10} V ${size - 2} M 2 ${cy} H 10 M ${size - 10} ${cy} H ${size - 2}" stroke="${accent}" stroke-width="1.8" stroke-linecap="square" opacity="0.85" />
      <circle cx="${cx}" cy="${cy}" r="43" fill="none" stroke="rgba(255,255,255,0.12)" stroke-width="1" />
    </g>
  `;

  let arcs = '';
  if (total <= 0 || slices.length === 0) {
    arcs = `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="rgba(255,255,255,0.14)" stroke-width="${stroke}" />`;
  } else {
    const gap = slices.length > 1 ? 2.5 : 0;
    let offset = 0;
    for (const sl of slices) {
      const len = Math.max(2.5, (sl.count / total) * circ - gap);
      arcs += `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${sl.color}" stroke-width="${stroke}" stroke-dasharray="${len.toFixed(2)} ${(circ - len).toFixed(2)}" stroke-dashoffset="${(-offset).toFixed(2)}" transform="rotate(-90 ${cx} ${cy})" />`;
      offset += (sl.count / total) * circ;
    }
  }

  const iconCls = centerKind === 'song' ? 'nxst-donut-ic nxst-donut-ic-song' : 'nxst-donut-ic nxst-donut-ic-video';
  const icon =
    centerKind === 'song'
      ? `<svg class="${iconCls}" width="25" height="25" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>`
      : `<svg class="${iconCls}" width="25" height="25" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="6" width="20" height="14" rx="2"/><path d="M2 10h20"/><path d="m7 6 2 4"/><path d="m13 6 2 4"/></svg>`;

  return `
    <div class="nxst-donut-wrap">
      <svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" aria-hidden="true">${hudRings}${arcs}</svg>
      <div class="nxst-donut-center">
        ${icon}
        <span class="nxst-donut-total">${fmtNum(total)}</span>
        <span class="nxst-donut-kicker">${centerKind === 'song' ? 'AUDIO' : 'VIDEO'}</span>
      </div>
    </div>
  `;
}

function buildTimelineSvg(
  series: Array<{ year: number; songs: number; videos: number; total: number }>,
  filter: 'all' | 'songs' | 'videos',
  selectedYear: number | null,
  spacing: 'calendar' | 'even' = 'calendar',
): { html: string; points: Array<{ year: number; val: number; songs: number; videos: number }> } {
  const w = 360;
  const h = 196;
  const padL = 42;
  const padR = 24;
  const padT = 18;
  const padB = 30;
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
  const stepUnit = maxVal > 100 ? 100 : maxVal > 20 ? 10 : 2;
  const yMax = Math.ceil(maxVal / stepUnit) * stepUnit;
  const minYear = pts[0].year;
  const maxYear = pts[pts.length - 1].year;
  const yearSpan = Math.max(1, maxYear - minYear);

  const xy = pts.map((p, idx) => ({
    ...p,
    x:
      pts.length === 1
        ? padL + iw / 2
        : spacing === 'even'
          ? padL + (idx / (pts.length - 1)) * iw
          : padL + ((p.year - minYear) / yearSpan) * iw,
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

  const cyber = isCyberHudActive();
  const yTicks = [0, Math.round(yMax / 2), yMax];
  const gridLines = yTicks
    .map((t) => {
      const yy = padT + ih - (t / yMax) * ih;
      return `
        <line x1="${padL}" y1="${yy.toFixed(1)}" x2="${w - padR}" y2="${yy.toFixed(1)}" stroke="${cyber ? 'rgba(34,211,238,0.18)' : 'rgba(255,255,255,0.1)'}" stroke-width="1"${cyber && t !== 0 ? ' stroke-dasharray="3 4"' : ''}/>
        <text class="nxst-tl-axis" x="${padL - 8}" y="${(yy + 4).toFixed(1)}" text-anchor="end" fill="${cyber ? '#7dd3fc' : '#a1a1aa'}" font-size="${cyber ? '10.5' : '11'}">${t > 0 ? fmtNum(t) : ''}</text>
      `;
    })
    .join('');

  // Collision-free X-axis year labels using real pixel spacing
  const minLabelGap = 48;
  const tickCandidates: Array<{ year: number; x: number; anchor: 'start' | 'middle' | 'end' }> = [];
  if (xy.length === 1) {
    tickCandidates.push({ year: xy[0].year, x: xy[0].x, anchor: 'middle' });
  } else if (spacing === 'even') {
    const lastIdx = xy.length - 1;
    let lastX = -Infinity;
    const maxX = xy[lastIdx].x;
    for (let i = 0; i <= lastIdx; i++) {
      const p = xy[i];
      if (i === 0) {
        tickCandidates.push({ year: p.year, x: p.x, anchor: 'start' });
        lastX = p.x;
      } else if (i === lastIdx) {
        if (p.x - lastX < minLabelGap && tickCandidates.length > 1) {
          tickCandidates.pop();
        }
        tickCandidates.push({ year: p.year, x: p.x, anchor: 'end' });
      } else if (p.x - lastX >= minLabelGap && maxX - p.x >= minLabelGap) {
        tickCandidates.push({ year: p.year, x: p.x, anchor: 'middle' });
        lastX = p.x;
      }
    }
  } else {
    // Calendar axis: pick up to 5 evenly spaced calendar years between minYear and maxYear
    const numTicks = Math.min(5, Math.max(2, yearSpan + 1));
    const maxX = padL + iw;
    let lastX = -Infinity;
    const seen = new Set<number>();
    for (let i = 0; i < numTicks; i++) {
      const yr =
        i === 0
          ? minYear
          : i === numTicks - 1
            ? maxYear
            : Math.round(minYear + (i / (numTicks - 1)) * yearSpan);
      if (seen.has(yr)) continue;
      seen.add(yr);
      const xx = padL + ((yr - minYear) / yearSpan) * iw;
      if (i === 0) {
        tickCandidates.push({ year: yr, x: xx, anchor: 'start' });
        lastX = xx;
      } else if (i === numTicks - 1) {
        if (xx - lastX < minLabelGap && tickCandidates.length > 1) {
          tickCandidates.pop();
        }
        tickCandidates.push({ year: yr, x: xx, anchor: 'end' });
      } else if (xx - lastX >= minLabelGap && maxX - xx >= minLabelGap) {
        tickCandidates.push({ year: yr, x: xx, anchor: 'middle' });
        lastX = xx;
      }
    }
  }

  const xLabels = tickCandidates
    .map(
      (tk) =>
        `<line x1="${tk.x.toFixed(1)}" y1="${baseY.toFixed(1)}" x2="${tk.x.toFixed(1)}" y2="${(baseY + (cyber ? 5 : 4)).toFixed(1)}" stroke="${cyber ? 'var(--nx-c1, #ffe600)' : 'rgba(255,255,255,0.28)'}" stroke-width="${cyber ? '1.4' : '1'}" opacity="0.8"/>` +
        `<text class="nxst-tl-axis" x="${tk.x.toFixed(1)}" y="${h - 8}" text-anchor="${tk.anchor}" fill="${cyber ? '#e0f2fe' : '#e4e4e7'}" font-size="11" font-variant-numeric="tabular-nums">${tk.year}</text>`,
    )
    .join('');

  const lineStart = cyber
    ? filter === 'songs'
      ? '#00ff9f'
      : filter === 'videos'
        ? '#ff2a85'
        : '#22d3ee'
    : filter === 'songs'
      ? '#34d399'
      : '#6380ff';
  const lineEnd = cyber
    ? filter === 'songs'
      ? '#22d3ee'
      : '#ffe600'
    : lineStart;
  const fillId = `nxst-grad-${filter}-${cyber ? 'c' : 'd'}`;
  const lineGradId = `nxst-line-${filter}-${cyber ? 'c' : 'd'}`;
  const dots = xy
    .map((p) => {
      const isSel = selectedYear === p.year;
      return `<circle class="nxst-dot" data-year="${p.year}" cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${isSel ? 6.5 : cyber ? 4.2 : 4.5}" fill="${cyber ? '#05070d' : '#17191f'}" stroke="${isSel ? (cyber ? 'var(--nx-c1, #ffe600)' : '#ffffff') : cyber ? lineStart : '#e4e4e7'}" stroke-width="${isSel ? 3 : 2.1}" style="cursor:pointer"/>`;
    })
    .join('');

  return {
    html: `
      <svg viewBox="0 0 ${w} ${h}" class="nxst-line-svg" role="img" aria-label="Library items by year">
        <defs>
          <linearGradient id="${fillId}" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="${lineStart}" stop-opacity="${cyber ? '0.38' : '0.45'}"/>
            <stop offset="70%" stop-color="${lineStart}" stop-opacity="${cyber ? '0.08' : '0.06'}"/>
            <stop offset="100%" stop-color="${lineStart}" stop-opacity="0"/>
          </linearGradient>
          <linearGradient id="${lineGradId}" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stop-color="${lineStart}"/>
            <stop offset="100%" stop-color="${lineEnd}"/>
          </linearGradient>
        </defs>
        ${gridLines}
        <path d="${areaD}" fill="url(#${fillId})"/>
        <path d="${lineD}" fill="none" stroke="url(#${lineGradId})" stroke-width="${cyber ? '2.6' : '2.5'}" stroke-linejoin="round"/>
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
    /* ============================================================
       BASE / DEFAULT THEME (clean dark Aves-inspired Stats UI)
       ============================================================ */
    .nxst-page {
      position: fixed;
      inset: 0;
      z-index: 99985;
      background-color: #1a1c1f;
      color: #f4f4f5;
      display: flex;
      flex-direction: column;
      overflow: hidden;
      font-family: system-ui, -apple-system, sans-serif;
    }
    .nxst-topbar {
      position: relative;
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
      gap: 12px;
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
    .nxst-title-wrap {
      display: flex;
      flex-direction: column;
      line-height: 1.1;
    }
    .nxst-title-kicker { display: none; }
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
      padding: 18px 16px calc(env(safe-area-inset-bottom, 0px) + 42px);
      max-width: 680px;
      width: 100%;
      margin: 0 auto;
      box-sizing: border-box;
      display: flex;
      flex-direction: column;
      gap: 20px;
    }
    .nxst-panel {
      position: relative;
      background: transparent;
      border: none;
      padding: 4px 2px 10px;
      border-bottom: 1px solid rgba(255, 255, 255, 0.06);
    }
    .nxst-panel:last-child { border-bottom: none; }
    .nxst-panel-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      margin-bottom: 12px;
    }
    .nxst-panel-tag {
      font-size: 13px;
      font-weight: 600;
      letter-spacing: 0.06em;
      text-transform: uppercase;
      color: #d4d4d8;
    }
    .nxst-slash { display: none; }
    .nxst-panel-hash { display: none; }
    .nxst-hud-reticle { display: none; }
    .nxst-donut-section {
      display: flex;
      align-items: center;
      gap: 22px;
      flex-wrap: wrap;
    }
    .nxst-donut-wrap {
      position: relative;
      width: 164px;
      height: 164px;
      flex-shrink: 0;
    }
    .nxst-donut-center {
      position: absolute;
      inset: 0;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 3px;
    }
    .nxst-donut-ic { color: #f4f4f5; }
    .nxst-donut-total {
      font-size: 16px;
      font-weight: 600;
      color: #f4f4f5;
      font-variant-numeric: tabular-nums;
    }
    .nxst-donut-kicker { display: none; }
    .nxst-legend {
      flex: 1;
      min-width: 138px;
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .nxst-legend-row {
      display: flex;
      align-items: center;
      gap: 10px;
      font-size: 14px;
      letter-spacing: 0.02em;
    }
    .nxst-legend-dot {
      width: 13px;
      height: 13px;
      border-radius: 50%;
      flex-shrink: 0;
    }
    .nxst-legend-name {
      color: #f4f4f5;
      font-weight: 500;
      flex: 1;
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
      padding: 24px 14px;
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
    .nxst-year-strip {
      display: flex;
      gap: 6px;
      overflow-x: auto;
      padding: 8px 2px 2px;
      -webkit-overflow-scrolling: touch;
      scrollbar-width: none;
    }
    .nxst-year-strip::-webkit-scrollbar { display: none; }
    .nxst-year-pill {
      flex-shrink: 0;
      display: inline-flex;
      align-items: center;
      gap: 5px;
      padding: 4px 10px;
      border-radius: 999px;
      border: 1px solid rgba(255, 255, 255, 0.14);
      background: rgba(255, 255, 255, 0.05);
      color: #e4e4e7;
      font-size: 12px;
      font-variant-numeric: tabular-nums;
      cursor: pointer;
    }
    .nxst-year-pill span {
      color: #a1a1aa;
      font-size: 11px;
    }
    .nxst-year-pill[data-active="true"] {
      background: rgba(99, 128, 255, 0.28);
      border-color: rgba(129, 140, 248, 0.85);
      color: #ffffff;
    }
    .nxst-year-pill[data-active="true"] span { color: #e0e7ff; }
    .nxst-dl-box {
      margin-top: 12px;
      padding: 12px 10px 10px;
      border-radius: 14px;
      border: 1px solid rgba(255, 255, 255, 0.09);
      background: rgba(255, 255, 255, 0.03);
    }
    .nxst-dl-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 6px 10px;
      margin-bottom: 8px;
    }
    .nxst-dl-title {
      font-size: 12.5px;
      font-weight: 700;
      color: #f4f4f5;
      letter-spacing: 0.01em;
    }
    .nxst-dl-meta {
      font-size: 11px;
      color: #a1a1aa;
      font-variant-numeric: tabular-nums;
    }
    .nxst-dl-bar-stack {
      width: 100%;
      display: flex;
      flex-direction: column-reverse;
      align-items: stretch;
      border-radius: 6px 6px 2px 2px;
      overflow: hidden;
      min-height: 0;
    }
    .nxst-dl-seg-song {
      width: 100%;
      background: #4ade80;
    }
    .nxst-dl-seg-vid {
      width: 100%;
      background: #38bdf8;
    }
    .nxst-dl-swatch-song { background: #4ade80; }
    .nxst-dl-swatch-vid { background: #38bdf8; }
    .nxst-dl-readout {
      margin-top: 6px;
      padding: 7px 10px;
      border-radius: 10px;
      background: rgba(255, 255, 255, 0.04);
      border: 1px solid rgba(255, 255, 255, 0.07);
      font-size: 11.5px;
      color: #d4d4d8;
      display: flex;
      align-items: center;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 4px 10px;
      font-variant-numeric: tabular-nums;
    }
    .nxst-dl-readout strong { color: #ffffff; }
    .nxst-dl-note {
      margin-top: 6px;
      font-size: 11px;
      color: #a1a1aa;
      text-align: center;
    }
    .nxst-dl-empty {
      padding: 18px 10px;
      text-align: center;
      font-size: 12px;
      color: #71717a;
    }
    .nxst-summary-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 10px;
      margin-bottom: 12px;
    }
    .nxst-stat-tile {
      border-radius: 14px;
      border: 1px solid rgba(255, 255, 255, 0.08);
      background: rgba(255, 255, 255, 0.04);
      padding: 12px;
    }
    .nxst-tile-label {
      font-size: 11px;
      letter-spacing: 0.06em;
      color: #a1a1aa;
      text-transform: uppercase;
      margin-bottom: 4px;
    }
    .nxst-summary-main {
      font-size: 17px;
      font-weight: 600;
      color: #ffffff;
      font-variant-numeric: tabular-nums;
    }
    .nxst-summary-sub {
      font-size: 11.5px;
      color: #a1a1aa;
      margin-top: 3px;
      line-height: 1.35;
    }
    .nxst-cov-caption {
      text-align: center;
      margin-top: 6px;
      color: #a1a1aa;
    }
    .nxst-summary-row {
      display: flex;
      align-items: center;
      gap: 10px;
    }
    .nxst-summary-ic {
      width: 26px;
      height: 26px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      color: #f4f4f5;
      flex-shrink: 0;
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
      margin-bottom: 12px;
      cursor: pointer;
    }
    .nxst-sec-title {
      font-size: 15px;
      font-weight: 500;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      color: #f4f4f5;
    }
    .nxst-sec-toggle {
      color: #d4d4d8;
      font-size: 13px;
    }
    .nxst-folder-list {
      display: flex;
      flex-direction: column;
      gap: 11px;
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
      gap: 10px;
    }
    .nxst-folder-pill {
      display: inline-flex;
      align-items: center;
      gap: 7px;
      padding: 6px 12px;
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
      margin: 7px 4px 2px;
      padding: 10px 12px;
      border-radius: 12px;
      background: rgba(255, 255, 255, 0.05);
      border: 1px solid rgba(255, 255, 255, 0.09);
      font-size: 12px;
      color: #d4d4d8;
      display: flex;
      flex-wrap: wrap;
      gap: 8px 16px;
    }

    /* Compact Settings Card (Default Theme) */
    .nxst-card {
      position: relative;
      border-radius: 14px;
      border: 1px solid rgba(255, 255, 255, 0.12);
      background: rgba(20, 22, 28, 0.92);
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

    /* ============================================================
       TIME SPENT (12 MONTHS)
       ============================================================ */
    .nxst-tm-controls {
      display: flex;
      align-items: center;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 8px;
      margin-bottom: 12px;
    }
    .nxst-tm-year-nav {
      display: inline-flex;
      align-items: center;
      gap: 4px;
    }
    .nxst-tm-year-btn {
      min-width: 28px;
      height: 28px;
      border-radius: 999px;
      border: 1px solid rgba(255, 255, 255, 0.16);
      background: rgba(255, 255, 255, 0.05);
      color: #e4e4e7;
      font-size: 14px;
      line-height: 1;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      padding: 0;
    }
    .nxst-tm-year-btn:disabled {
      opacity: 0.32;
      cursor: default;
    }
    .nxst-tm-year-label {
      font-size: 12px;
      font-weight: 600;
      color: #f4f4f5;
      min-width: 44px;
      text-align: center;
      font-variant-numeric: tabular-nums;
    }
    .nxst-tm-chart-scroll {
      overflow-x: auto;
      padding-bottom: 2px;
      margin: 0 -2px 8px;
    }
    .nxst-tm-chart {
      display: grid;
      grid-template-columns: repeat(12, minmax(22px, 1fr));
      gap: 4px;
      align-items: end;
      min-width: 312px;
      padding: 8px 4px 6px;
      border-radius: 12px;
      background: rgba(255, 255, 255, 0.03);
      border: 1px solid rgba(255, 255, 255, 0.07);
    }
    .nxst-tm-bar-btn {
      border: 1px solid transparent;
      background: transparent;
      border-radius: 8px;
      padding: 4px 2px 5px;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 4px;
      cursor: pointer;
      color: #a1a1aa;
      min-width: 0;
      transition: background 0.14s ease, border-color 0.14s ease;
    }
    .nxst-tm-bar-btn:hover {
      background: rgba(255, 255, 255, 0.06);
    }
    .nxst-tm-bar-btn[data-active="true"] {
      background: rgba(99, 128, 255, 0.18);
      border-color: rgba(129, 140, 248, 0.78);
      color: #ffffff;
    }
    .nxst-tm-bar-val {
      font-size: 9px;
      font-weight: 600;
      line-height: 1;
      color: #a1a1aa;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
      height: 11px;
    }
    .nxst-tm-bar-btn[data-has="true"] .nxst-tm-bar-val {
      color: #e4e4e7;
    }
    .nxst-tm-bar-btn[data-active="true"] .nxst-tm-bar-val {
      color: #ffffff;
    }
    .nxst-tm-bar-track {
      width: 100%;
      max-width: 18px;
      height: 82px;
      border-radius: 6px;
      background: rgba(255, 255, 255, 0.06);
      position: relative;
      overflow: hidden;
      display: flex;
      align-items: flex-end;
    }
    .nxst-tm-bar-total {
      width: 100%;
      border-radius: 6px 6px 2px 2px;
      background: rgba(56, 189, 248, 0.58);
      position: relative;
      min-height: 0;
    }
    .nxst-tm-bar-btn[data-active="true"] .nxst-tm-bar-total {
      background: #60a5fa;
    }
    .nxst-tm-bar-song {
      position: absolute;
      left: 0;
      right: 0;
      bottom: 0;
      border-radius: 5px 5px 2px 2px;
      background: #4ade80;
    }
    .nxst-tm-bar-lbl {
      font-size: 10px;
      font-weight: 600;
      line-height: 1;
      color: #a1a1aa;
    }
    .nxst-tm-bar-btn[data-current="true"] .nxst-tm-bar-lbl {
      color: #7dd3fc;
    }
    .nxst-tm-bar-btn[data-active="true"] .nxst-tm-bar-lbl {
      color: #ffffff;
    }
    .nxst-tm-legend {
      display: flex;
      align-items: center;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 6px 12px;
      font-size: 11px;
      color: #a1a1aa;
      margin-bottom: 12px;
    }
    .nxst-tm-legend-items {
      display: inline-flex;
      align-items: center;
      gap: 12px;
    }
    .nxst-tm-legend-item {
      display: inline-flex;
      align-items: center;
      gap: 5px;
    }
    .nxst-tm-swatch {
      width: 9px;
      height: 9px;
      border-radius: 3px;
      display: inline-block;
    }
    .nxst-tm-swatch-app { background: rgba(56, 189, 248, 0.72); }
    .nxst-tm-swatch-song { background: #4ade80; }
    .nxst-tm-list-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      font-size: 11px;
      font-weight: 600;
      letter-spacing: 0.06em;
      text-transform: uppercase;
      color: #a1a1aa;
      margin: 2px 0 8px;
      padding-top: 8px;
      border-top: 1px solid rgba(255, 255, 255, 0.07);
    }
    .nxst-tm-list {
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .nxst-tm-row-btn {
      width: 100%;
      border: 1px solid rgba(255, 255, 255, 0.07);
      background: rgba(255, 255, 255, 0.03);
      border-radius: 11px;
      padding: 8px 10px;
      color: inherit;
      text-align: left;
      cursor: pointer;
      display: flex;
      flex-direction: column;
      gap: 5px;
    }
    .nxst-tm-row-btn[data-active="true"] {
      border-color: rgba(129, 140, 248, 0.78);
      background: rgba(99, 128, 255, 0.14);
    }
    .nxst-tm-row-top {
      display: grid;
      grid-template-columns: minmax(82px, 0.9fr) 1fr auto;
      align-items: center;
      gap: 8px;
    }
    .nxst-tm-row-month {
      font-size: 12.5px;
      font-weight: 600;
      color: #f4f4f5;
      display: inline-flex;
      align-items: center;
      gap: 5px;
      white-space: nowrap;
    }
    .nxst-tm-now {
      font-size: 9px;
      font-weight: 700;
      letter-spacing: 0.05em;
      color: #38bdf8;
      border: 1px solid rgba(56, 189, 248, 0.5);
      border-radius: 4px;
      padding: 1px 4px;
      line-height: 1.1;
    }
    .nxst-tm-row-track {
      height: 10px;
      border-radius: 999px;
      background: rgba(255, 255, 255, 0.08);
      overflow: hidden;
      position: relative;
    }
    .nxst-tm-row-fill {
      height: 100%;
      border-radius: 999px;
      background: linear-gradient(90deg, #38bdf8, #4ade80);
    }
    .nxst-tm-row-time {
      font-size: 12.5px;
      font-weight: 600;
      color: #ffffff;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
      text-align: right;
      min-width: 58px;
    }
    .nxst-tm-row-btn[data-has="false"] .nxst-tm-row-time {
      color: #71717a;
      font-weight: 500;
    }
    .nxst-tm-row-meta {
      display: flex;
      align-items: center;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 4px 10px;
      font-size: 11px;
      color: #a1a1aa;
    }
    .nxst-tm-detail {
      margin-top: 4px;
      padding-top: 8px;
      border-top: 1px solid rgba(255, 255, 255, 0.1);
      display: flex;
      flex-direction: column;
      gap: 7px;
      font-size: 11.5px;
      color: #d4d4d8;
    }
    .nxst-tm-detail-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 6px 10px;
    }
    .nxst-tm-detail-kv {
      display: flex;
      flex-direction: column;
      gap: 1px;
      background: rgba(0, 0, 0, 0.24);
      border: 1px solid rgba(255, 255, 255, 0.06);
      border-radius: 8px;
      padding: 6px 8px;
    }
    .nxst-tm-detail-kv span {
      font-size: 10px;
      color: #a1a1aa;
      text-transform: uppercase;
      letter-spacing: 0.05em;
    }
    .nxst-tm-detail-kv strong {
      font-size: 12.5px;
      color: #ffffff;
      font-variant-numeric: tabular-nums;
    }
    .nxst-tm-detail-group {
      display: flex;
      flex-direction: column;
      gap: 3px;
    }
    .nxst-tm-detail-title {
      font-size: 10px;
      font-weight: 700;
      letter-spacing: 0.06em;
      text-transform: uppercase;
      color: #a1a1aa;
    }
    .nxst-tm-detail-line {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      font-size: 11.5px;
      color: #e4e4e7;
    }
    .nxst-tm-detail-line span {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      min-width: 0;
    }
    .nxst-tm-detail-line strong {
      color: #7dd3fc;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
      flex-shrink: 0;
    }

    /* ============================================================
       OLED / HIGH CONTRAST / CUSTOM ACCENT / PARCHMENT / FILIGREE
       ============================================================ */
    html[data-nx-bg="oled"] .nxst-page,
    html[data-nx-bg="oled-hc"] .nxst-page {
      background-color: #000000;
    }
    html[data-nx-bg="oled"] .nxst-topbar,
    html[data-nx-bg="oled-hc"] .nxst-topbar {
      background: #000000;
    }
    html[data-nx-bg="oled"] .nxst-tm-chart,
    html[data-nx-bg="oled-hc"] .nxst-tm-chart,
    html[data-nx-bg="oled"] .nxst-tm-row-btn,
    html[data-nx-bg="oled-hc"] .nxst-tm-row-btn,
    html[data-nx-bg="oled"] .nxst-tm-detail-kv,
    html[data-nx-bg="oled-hc"] .nxst-tm-detail-kv {
      background: #000000;
      border-color: rgba(255, 255, 255, 0.14);
    }
    html[data-nx-contrast="high"] .nxst-stat-tile,
    html[data-nx-contrast="high"] .nxst-card,
    html[data-nx-contrast="high"] .nxst-tm-chart,
    html[data-nx-contrast="high"] .nxst-tm-row-btn {
      border-color: rgba(255, 255, 255, 0.55);
      background: #000000;
    }
    html[data-nx-accent="custom"]:not([data-nx-hud="on"]) .nxst-chip[data-active="true"],
    html[data-nx-accent="custom"]:not([data-nx-hud="on"]) .nxst-year-pill[data-active="true"],
    html[data-nx-accent="custom"]:not([data-nx-hud="on"]) .nxst-card-btn,
    html[data-nx-accent="custom"]:not([data-nx-hud="on"]) .nxst-tm-bar-btn[data-active="true"],
    html[data-nx-accent="custom"]:not([data-nx-hud="on"]) .nxst-tm-row-btn[data-active="true"] {
      border-color: var(--nx-c1);
      color: var(--nx-c1-hi);
      background: rgba(var(--nx-c1-rgb, 245, 158, 11), 0.16);
    }
    html[data-nx-accent="custom"]:not([data-nx-hud="on"]) .nxst-cov-fill,
    html[data-nx-accent="custom"]:not([data-nx-hud="on"]) .nxst-tm-row-fill {
      background: linear-gradient(90deg, var(--nx-c2), var(--nx-c1));
    }
    html[data-nx-accent="custom"]:not([data-nx-hud="on"]) .nxst-tm-bar-total {
      background: var(--nx-c2);
    }
    html[data-nx-accent="custom"]:not([data-nx-hud="on"]) .nxst-tm-bar-song {
      background: var(--nx-c1);
    }
    html[data-nx-accent="custom"]:not([data-nx-hud="on"]) .nxst-tm-swatch-app {
      background: var(--nx-c2);
    }
    html[data-nx-accent="custom"]:not([data-nx-hud="on"]) .nxst-tm-swatch-song {
      background: var(--nx-c1);
    }
    html[data-nx-bg="parchment"] .nxst-page,
    html[data-nx-skin="parchment"] .nxst-page {
      background-color: #16110c;
      color: #f5ebd6;
    }
    html[data-nx-bg="parchment"] .nxst-topbar,
    html[data-nx-skin="parchment"] .nxst-topbar {
      background: #1c150e;
      border-bottom-color: rgba(217, 179, 108, 0.35);
    }
    html[data-nx-bg="filigree"] .nxst-stat-tile,
    html[data-nx-skin="filigree"] .nxst-stat-tile,
    html[data-nx-bg="filigree"] .nxst-card,
    html[data-nx-skin="filigree"] .nxst-card,
    html[data-nx-bg="filigree"] .nxst-tm-chart,
    html[data-nx-skin="filigree"] .nxst-tm-chart,
    html[data-nx-bg="filigree"] .nxst-tm-row-btn,
    html[data-nx-skin="filigree"] .nxst-tm-row-btn {
      border-color: rgba(212, 175, 55, 0.45);
    }

    /* ============================================================
       CYBERPUNK DIY THEME (ONLY active when data-nx-hud="on" / ps="on")
       ============================================================ */
    html[data-nx-hud="on"] .nxst-page {
      background-color: #05070d;
      background-image:
        linear-gradient(rgba(var(--nx-c2-rgb, 34, 211, 238), 0.045) 1px, transparent 1px),
        linear-gradient(90deg, rgba(var(--nx-c2-rgb, 34, 211, 238), 0.045) 1px, transparent 1px);
      background-size: 28px 28px;
      color: #f0f9ff;
    }
    html[data-nx-hud="on"][data-nx-bg="oled"] .nxst-page,
    html[data-nx-hud="on"][data-nx-bg="oled-hc"] .nxst-page {
      background-color: #000000;
    }
    html[data-nx-hud="on"] .nxst-topbar {
      background: linear-gradient(180deg, #0b101d 0%, #060912 100%);
      border-bottom: 1.5px solid var(--nx-c2, #22d3ee);
      padding-bottom: 13px;
    }
    html[data-nx-hud="on"] .nxst-topbar::after {
      content: '';
      position: absolute;
      left: 0;
      right: 0;
      bottom: -2px;
      height: 2px;
      background: linear-gradient(90deg, var(--nx-c1, #ffe600) 0%, var(--nx-c2, #22d3ee) 55%, var(--nx-c3, #ff2a85) 100%);
      pointer-events: none;
    }
    html[data-nx-hud="on"] .nxst-icon-btn {
      border: 1.4px solid rgba(var(--nx-c2-rgb, 34, 211, 238), 0.55);
      background: rgba(11, 18, 30, 0.85);
      color: var(--nx-c2-hi, #7cfaff);
    }
    html[data-nx-hud="on"] .nxst-icon-btn:active {
      background: rgba(var(--nx-c2-rgb, 34, 211, 238), 0.22);
      border-color: var(--nx-c1, #ffe600);
      color: var(--nx-c1, #ffe600);
    }
    html[data-nx-hud="on"] .nxst-title-kicker {
      display: block;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 9.5px;
      letter-spacing: 0.2em;
      color: var(--nx-c2, #22d3ee);
      text-transform: uppercase;
    }
    html[data-nx-hud="on"] .nxst-page-title {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 20px;
      font-weight: 800;
      letter-spacing: 0.14em;
      color: var(--nx-c1, #ffe600);
      text-shadow: -1.5px 1px 0 rgba(var(--nx-c2-rgb, 34, 211, 238), 0.72);
    }
    html[data-nx-hud="on"] .nxst-scroll {
      padding: 18px 14px calc(env(safe-area-inset-bottom, 0px) + 42px);
      gap: 16px;
    }
    html[data-nx-hud="on"] .nxst-panel {
      background: linear-gradient(155deg, rgba(11, 17, 30, 0.94) 0%, rgba(6, 9, 17, 0.96) 100%);
      border: 1px solid rgba(var(--nx-c2-rgb, 34, 211, 238), 0.36);
      border-left: 3px solid var(--nx-c1, #ffe600);
      padding: 14px 14px 16px;
      clip-path: polygon(0 0, calc(100% - 14px) 0, 100% 14px, 100% 100%, 12px 100%, 0 calc(100% - 12px));
    }
    html[data-nx-hud="on"] .nxst-panel-cyan { border-left-color: var(--nx-c2, #22d3ee); }
    html[data-nx-hud="on"] .nxst-panel-mag { border-left-color: var(--nx-c3, #ff2a85); }
    html[data-nx-hud="on"] .nxst-panel-head,
    html[data-nx-hud="on"] .nxst-sec-head {
      padding-bottom: 6px;
      border-bottom: 1px dashed rgba(var(--nx-c2-rgb, 34, 211, 238), 0.24);
    }
    html[data-nx-hud="on"] .nxst-panel-tag,
    html[data-nx-hud="on"] .nxst-sec-title {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 11px;
      font-weight: 800;
      letter-spacing: 0.16em;
      color: var(--nx-c2-hi, #7cfaff);
    }
    html[data-nx-hud="on"] .nxst-slash { display: inline; }
    html[data-nx-hud="on"] .nxst-panel-hash {
      display: inline;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 10px;
      letter-spacing: 0.14em;
      color: var(--nx-c1, #ffe600);
      opacity: 0.85;
    }
    html[data-nx-hud="on"] .nxst-hud-reticle { display: block; }
    html[data-nx-hud="on"] .nxst-donut-ic-song { color: var(--nx-c1, #ffe600); }
    html[data-nx-hud="on"] .nxst-donut-ic-video { color: var(--nx-c2, #22d3ee); }
    html[data-nx-hud="on"] .nxst-donut-total {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 18px;
      font-weight: 800;
      color: #ffffff;
    }
    html[data-nx-hud="on"] .nxst-donut-kicker {
      display: block;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 8.5px;
      letter-spacing: 0.22em;
      color: var(--nx-c2, #22d3ee);
      opacity: 0.88;
    }
    html[data-nx-hud="on"] .nxst-legend-row {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 12.5px;
      letter-spacing: 0.06em;
      padding: 3px 6px;
      border-bottom: 1px solid rgba(255, 255, 255, 0.05);
    }
    html[data-nx-hud="on"] .nxst-legend-dot {
      width: 10px;
      height: 10px;
      border-radius: 0;
      transform: rotate(45deg);
    }
    html[data-nx-hud="on"] .nxst-legend-name { font-weight: 700; color: #f0f9ff; }
    html[data-nx-hud="on"] .nxst-legend-cnt { color: var(--nx-c1, #ffe600); font-weight: 700; }
    html[data-nx-hud="on"] .nxst-chip {
      border-radius: 0;
      border: 1px solid rgba(var(--nx-c2-rgb, 34, 211, 238), 0.35);
      background: rgba(8, 15, 28, 0.9);
      color: #bae6fd;
      padding: 5px 11px;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 10.5px;
      font-weight: 700;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      clip-path: polygon(6px 0, 100% 0, 100% calc(100% - 6px), calc(100% - 6px) 100%, 0 100%, 0 6px);
    }
    html[data-nx-hud="on"] .nxst-chip[data-active="true"] {
      background: rgba(var(--nx-c1-rgb, 255, 230, 0), 0.16);
      border-color: var(--nx-c1, #ffe600);
      color: var(--nx-c1-hi, #fff59d);
    }
    html[data-nx-hud="on"] .nxst-tl-axis {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    }
    html[data-nx-hud="on"] .nxst-year-readout {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 11.5px;
      color: var(--nx-c1, #ffe600);
      letter-spacing: 0.04em;
    }
    html[data-nx-hud="on"] .nxst-year-pill {
      border-radius: 0;
      border: 1px solid rgba(var(--nx-c2-rgb, 34, 211, 238), 0.32);
      background: rgba(8, 15, 28, 0.92);
      color: #e0f2fe;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 11.5px;
      font-weight: 600;
      clip-path: polygon(5px 0, 100% 0, 100% calc(100% - 5px), calc(100% - 5px) 100%, 0 100%, 0 5px);
    }
    html[data-nx-hud="on"] .nxst-year-pill span { color: var(--nx-c2, #22d3ee); }
    html[data-nx-hud="on"] .nxst-year-pill[data-active="true"] {
      background: rgba(var(--nx-c1-rgb, 255, 230, 0), 0.18);
      border-color: var(--nx-c1, #ffe600);
      color: var(--nx-c1-hi, #fff59d);
    }
    html[data-nx-hud="on"] .nxst-year-pill[data-active="true"] span { color: var(--nx-c1, #ffe600); }
    html[data-nx-hud="on"] .nxst-dl-box {
      border-radius: 0;
      border: 1px solid rgba(var(--nx-c2-rgb, 34, 211, 238), 0.34);
      background: rgba(4, 9, 18, 0.9);
      clip-path: polygon(0 0, calc(100% - 10px) 0, 100% 10px, 100% 100%, 10px 100%, 0 calc(100% - 10px));
    }
    html[data-nx-hud="on"] .nxst-dl-title,
    html[data-nx-hud="on"] .nxst-dl-meta,
    html[data-nx-hud="on"] .nxst-dl-readout,
    html[data-nx-hud="on"] .nxst-dl-note {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    }
    html[data-nx-hud="on"] .nxst-dl-title {
      color: var(--nx-c2, #22d3ee);
      text-transform: uppercase;
      letter-spacing: 0.08em;
      font-size: 11px;
    }
    html[data-nx-hud="on"] .nxst-dl-meta { color: var(--nx-c1, #ffe600); }
    html[data-nx-hud="on"] .nxst-dl-bar-stack { border-radius: 0; }
    html[data-nx-hud="on"] .nxst-dl-seg-song,
    html[data-nx-hud="on"] .nxst-dl-swatch-song { background: var(--nx-c2, #22d3ee); }
    html[data-nx-hud="on"] .nxst-dl-seg-vid,
    html[data-nx-hud="on"] .nxst-dl-swatch-vid { background: var(--nx-c3, #ff2a85); }
    html[data-nx-hud="on"] .nxst-dl-readout {
      border-radius: 0;
      border-color: rgba(var(--nx-c1-rgb, 255, 230, 0), 0.36);
      background: rgba(var(--nx-c1-rgb, 255, 230, 0), 0.08);
      color: #e0f2fe;
    }
    html[data-nx-hud="on"] .nxst-dl-readout strong { color: var(--nx-c1, #ffe600); }
    html[data-nx-hud="on"] .nxst-stat-tile {
      border-radius: 0;
      border: 1px solid rgba(var(--nx-c2-rgb, 34, 211, 238), 0.28);
      background: rgba(4, 9, 18, 0.85);
      clip-path: polygon(0 0, calc(100% - 10px) 0, 100% 10px, 100% 100%, 0 100%);
    }
    html[data-nx-hud="on"] .nxst-tile-label {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 9.5px;
      letter-spacing: 0.16em;
      color: var(--nx-c2, #22d3ee);
    }
    html[data-nx-hud="on"] .nxst-summary-main {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 18px;
      font-weight: 800;
      color: var(--nx-c1, #ffe600);
    }
    html[data-nx-hud="on"] .nxst-summary-sub {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 10.5px;
    }
    html[data-nx-hud="on"] .nxst-cov-caption { color: #7dd3fc; }
    html[data-nx-hud="on"] .nxst-summary-ic { color: var(--nx-c1, #ffe600); }
    html[data-nx-hud="on"] .nxst-cov-bar-wrap {
      border-radius: 0;
      background: #0c1424;
      border: 1px solid rgba(var(--nx-c2-rgb, 34, 211, 238), 0.35);
      clip-path: polygon(6px 0, 100% 0, calc(100% - 6px) 100%, 0 100%);
    }
    html[data-nx-hud="on"] .nxst-cov-fill {
      border-radius: 0;
      background: linear-gradient(90deg, var(--nx-c2, #22d3ee), var(--nx-c1, #ffe600));
    }
    html[data-nx-hud="on"] .nxst-cov-label {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-weight: 800;
      text-shadow: 0 1px 4px rgba(0, 0, 0, 0.9);
    }
    html[data-nx-hud="on"] .nxst-sec-toggle {
      color: var(--nx-c1, #ffe600);
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 11.5px;
    }
    html[data-nx-hud="on"] .nxst-folder-pill {
      border-radius: 0;
      border-width: 1.5px;
      background: rgba(5, 11, 22, 0.9);
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 12px;
      font-weight: 700;
      clip-path: polygon(8px 0, 100% 0, 100% calc(100% - 8px), calc(100% - 8px) 100%, 0 100%, 0 8px);
    }
    html[data-nx-hud="on"] .nxst-folder-track {
      border-radius: 0;
      height: 20px;
      background: #0c1424;
      border: 1px solid rgba(var(--nx-c2-rgb, 34, 211, 238), 0.25);
      clip-path: polygon(5px 0, 100% 0, calc(100% - 5px) 100%, 0 100%);
    }
    html[data-nx-hud="on"] .nxst-folder-fill { border-radius: 0; }
    html[data-nx-hud="on"] .nxst-folder-pct {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 11px;
      font-weight: 800;
    }
    html[data-nx-hud="on"] .nxst-folder-cnt {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-weight: 700;
      color: var(--nx-c1, #ffe600);
    }
    html[data-nx-hud="on"] .nxst-folder-detail {
      border-radius: 0;
      background: rgba(var(--nx-c2-rgb, 34, 211, 238), 0.06);
      border: 1px dashed rgba(var(--nx-c2-rgb, 34, 211, 238), 0.35);
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 11.5px;
      color: #e0f2fe;
    }
    html[data-nx-hud="on"] .nxst-folder-detail strong { color: var(--nx-c1, #ffe600); }

    /* Compact Settings Card — Cyber HUD only when Chamfer Settings (ps="on") or Cyber HUD is on */
    html[data-nx-ps="on"] .nxst-card,
    html[data-nx-hud="on"] .nxst-card {
      border-radius: 0;
      border: 1px solid rgba(var(--nx-c2-rgb, 34, 211, 238), 0.45);
      border-left: 3px solid var(--nx-c1, #ffe600);
      background: linear-gradient(135deg, rgba(11, 18, 32, 0.95) 0%, rgba(6, 10, 20, 0.96) 100%);
      clip-path: polygon(0 0, calc(100% - 12px) 0, 100% 12px, 100% 100%, 10px 100%, 0 calc(100% - 10px));
    }
    html[data-nx-ps="on"] .nxst-card-ic,
    html[data-nx-hud="on"] .nxst-card-ic {
      border-radius: 0;
      background: rgba(var(--nx-c2-rgb, 34, 211, 238), 0.12);
      border-color: var(--nx-c2, #22d3ee);
      color: var(--nx-c1, #ffe600);
      clip-path: polygon(6px 0, 100% 0, 100% calc(100% - 6px), calc(100% - 6px) 100%, 0 100%, 0 6px);
    }
    html[data-nx-ps="on"] .nxst-card-title,
    html[data-nx-hud="on"] .nxst-card-title {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-weight: 800;
      letter-spacing: 0.12em;
      text-transform: uppercase;
      color: var(--nx-c1, #ffe600);
    }
    html[data-nx-ps="on"] .nxst-card-sub,
    html[data-nx-hud="on"] .nxst-card-sub {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 10.5px;
      color: #bae6fd;
    }
    html[data-nx-ps="on"] .nxst-card-btn,
    html[data-nx-hud="on"] .nxst-card-btn {
      border-radius: 0;
      border-color: var(--nx-c2, #22d3ee);
      background: rgba(var(--nx-c2-rgb, 34, 211, 238), 0.16);
      color: var(--nx-c2-hi, #7cfaff);
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 11px;
      font-weight: 800;
      letter-spacing: 0.14em;
      text-transform: uppercase;
      clip-path: polygon(6px 0, 100% 0, 100% calc(100% - 6px), calc(100% - 6px) 100%, 0 100%, 0 6px);
    }
    html[data-nx-hud="on"] .nxst-tm-year-btn,
    html[data-nx-hud="on"] .nxst-tm-chart,
    html[data-nx-hud="on"] .nxst-tm-row-btn,
    html[data-nx-hud="on"] .nxst-tm-detail-kv {
      border-radius: 0;
      border-color: rgba(var(--nx-c2-rgb, 34, 211, 238), 0.34);
      background: rgba(4, 9, 18, 0.88);
    }
    html[data-nx-hud="on"] .nxst-tm-bar-btn {
      border-radius: 0;
    }
    html[data-nx-hud="on"] .nxst-tm-bar-btn[data-active="true"],
    html[data-nx-hud="on"] .nxst-tm-row-btn[data-active="true"] {
      border-color: var(--nx-c1, #ffe600);
      background: rgba(var(--nx-c1-rgb, 255, 230, 0), 0.12);
    }
    html[data-nx-hud="on"] .nxst-tm-bar-track,
    html[data-nx-hud="on"] .nxst-tm-bar-total,
    html[data-nx-hud="on"] .nxst-tm-bar-song,
    html[data-nx-hud="on"] .nxst-tm-row-track,
    html[data-nx-hud="on"] .nxst-tm-row-fill,
    html[data-nx-hud="on"] .nxst-tm-swatch,
    html[data-nx-hud="on"] .nxst-tm-now {
      border-radius: 0;
    }
    html[data-nx-hud="on"] .nxst-tm-bar-total,
    html[data-nx-hud="on"] .nxst-tm-swatch-app {
      background: rgba(var(--nx-c2-rgb, 34, 211, 238), 0.65);
    }
    html[data-nx-hud="on"] .nxst-tm-bar-song,
    html[data-nx-hud="on"] .nxst-tm-swatch-song {
      background: var(--nx-c1, #ffe600);
    }
    html[data-nx-hud="on"] .nxst-tm-row-fill {
      background: linear-gradient(90deg, var(--nx-c2, #22d3ee), var(--nx-c1, #ffe600));
    }
    html[data-nx-hud="on"] .nxst-tm-year-label,
    html[data-nx-hud="on"] .nxst-tm-row-month,
    html[data-nx-hud="on"] .nxst-tm-row-time,
    html[data-nx-hud="on"] .nxst-tm-bar-val,
    html[data-nx-hud="on"] .nxst-tm-bar-lbl,
    html[data-nx-hud="on"] .nxst-tm-detail-kv strong,
    html[data-nx-hud="on"] .nxst-tm-detail-line strong,
    html[data-nx-hud="on"] .nxst-tm-list-head {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    }
    html[data-nx-hud="on"] .nxst-tm-row-time,
    html[data-nx-hud="on"] .nxst-tm-detail-kv strong,
    html[data-nx-hud="on"] .nxst-tm-detail-line strong {
      color: var(--nx-c1, #ffe600);
    }
    html[data-nx-hud="on"] .nxst-tm-now {
      color: var(--nx-c2-hi, #7cfaff);
      border-color: var(--nx-c2, #22d3ee);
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
      monthlyDownloadsByYear: stats.downloadMonthsByYear,
      topFolders: stats.folders.map((f) => ({
        folder: f.name,
        songs: f.songs,
        videos: f.videos,
        totalItems: f.totalItems,
        sharePct: f.sharePct,
        sizeFormatted: formatBytes(f.sizeBytes),
        durationFormatted: formatHms(f.durationSec),
      })),
      timeSpent12Months: getTwelveMonthTimeStats('year'),
      timeSpentLast12Months: getTwelveMonthTimeStats('rolling'),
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
  if (themeObserver) {
    themeObserver.disconnect();
    themeObserver = null;
  }
  const el = document.getElementById(PAGE_ID);
  if (el) el.remove();
}

export function openLibraryStatsPage(): void {
  injectStyles();
  closeLibraryStatsPage();

  const snap = hostSnapshotGetter?.();
  if (!snap) return;
  const stats = computeLibraryStats(snap);

  let timeRangeMode: 'year' | 'rolling' = 'year';
  let timeYear = new Date().getFullYear();
  let selectedMonthKey: string | null = getMonthKey();
  let timelineFilter: 'all' | 'songs' | 'videos' = 'all';
  let timelineSource: 'year' | 'added' = 'year';
  let timelineSpacing: 'calendar' | 'even' = 'calendar';
  let selectedYear: number | null = null;
  let selectedDownloadMonth: number | null = null;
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

  const titleWrap = document.createElement('div');
  titleWrap.className = 'nxst-title-wrap';
  const kickerEl = document.createElement('div');
  kickerEl.className = 'nxst-title-kicker';
  kickerEl.textContent = 'NEXUS // TELEMETRY';
  const titleEl = document.createElement('div');
  titleEl.className = 'nxst-page-title';
  titleEl.textContent = 'STATS';
  titleWrap.append(kickerEl, titleEl);
  topLeft.append(backBtn, titleWrap);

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

    // 0. Time Spent (12 Months)
    const timeSummary = getTwelveMonthTimeStats(timeRangeMode, timeYear);
    if (!selectedMonthKey || !timeSummary.months.some((m) => m.monthKey === selectedMonthKey)) {
      selectedMonthKey =
        timeSummary.months.find((m) => m.isCurrentMonth)?.monthKey ||
        timeSummary.peakMonth?.monthKey ||
        timeSummary.months[timeSummary.months.length - 1]?.monthKey ||
        null;
    }
    const activeMonth: MonthlyTimeStatEntry | null =
      timeSummary.months.find((m) => m.monthKey === selectedMonthKey) ||
      timeSummary.months.find((m) => m.isCurrentMonth) ||
      timeSummary.months[0] ||
      null;
    const maxMonthSec = timeSummary.months.reduce((mx, m) => Math.max(mx, m.totalSeconds), 0);
    const currentCalendarYear = new Date().getFullYear();
    const minAvailableYear = Math.min(currentCalendarYear, ...(timeSummary.availableYears.length ? timeSummary.availableYears : [currentCalendarYear]));

    const tmPanel = document.createElement('div');
    tmPanel.className = 'nxst-panel';
    tmPanel.innerHTML = `<div class="nxst-panel-head"><span class="nxst-panel-tag"><span class="nxst-slash">// </span>Time Spent</span><span class="nxst-panel-hash">/// ${timeSummary.rangeLabel} · 12 MO</span></div>`;

    const tmControls = document.createElement('div');
    tmControls.className = 'nxst-tm-controls';
    const tmModeChips = document.createElement('div');
    tmModeChips.className = 'nxst-chips';
    for (const [val, label] of [
      ['year', 'This Year'],
      ['rolling', 'Last 12 Months'],
    ] as const) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'nxst-chip';
      b.dataset.active = String(timeRangeMode === val);
      b.textContent = label;
      b.onclick = () => {
        timeRangeMode = val;
        if (val === 'year') {
          timeYear = currentCalendarYear;
        }
        renderBody();
      };
      tmModeChips.appendChild(b);
    }
    tmControls.appendChild(tmModeChips);

    if (timeRangeMode === 'year') {
      const nav = document.createElement('div');
      nav.className = 'nxst-tm-year-nav';
      const prevBtn = document.createElement('button');
      prevBtn.type = 'button';
      prevBtn.className = 'nxst-tm-year-btn';
      prevBtn.setAttribute('aria-label', 'Previous year');
      prevBtn.textContent = '‹';
      prevBtn.disabled = timeYear <= minAvailableYear;
      prevBtn.onclick = () => {
        if (timeYear > minAvailableYear) {
          timeYear -= 1;
          selectedMonthKey = null;
          renderBody();
        }
      };
      const yrLbl = document.createElement('span');
      yrLbl.className = 'nxst-tm-year-label';
      yrLbl.textContent = String(timeYear);
      const nextBtn = document.createElement('button');
      nextBtn.type = 'button';
      nextBtn.className = 'nxst-tm-year-btn';
      nextBtn.setAttribute('aria-label', 'Next year');
      nextBtn.textContent = '›';
      nextBtn.disabled = timeYear >= currentCalendarYear;
      nextBtn.onclick = () => {
        if (timeYear < currentCalendarYear) {
          timeYear += 1;
          selectedMonthKey = null;
          renderBody();
        }
      };
      nav.append(prevBtn, yrLbl, nextBtn);
      tmControls.appendChild(nav);
    }
    tmPanel.appendChild(tmControls);

    // Headline tiles: Selected/Current Month + 12-Month Total
    const tmGrid = document.createElement('div');
    tmGrid.className = 'nxst-summary-grid';
    const activeLabel = activeMonth
      ? activeMonth.isCurrentMonth
        ? `This Month (${activeMonth.shortLabel})`
        : activeMonth.monthYearLabel
      : 'This Month';
    const activeTopFolderTxt = activeMonth?.topFolder
      ? `Top: ${escapeHtml(activeMonth.topFolder.name)}`
      : `${fmtNum(activeMonth?.addedCount || 0)} song${(activeMonth?.addedCount || 0) === 1 ? '' : 's'} added`;
    const peakTxt = timeSummary.peakMonth
      ? `Peak: ${timeSummary.peakMonth.shortLabel} (${formatDurationHours(timeSummary.peakMonth.totalSeconds)})`
      : 'No activity recorded yet';

    tmGrid.innerHTML = `
      <div class="nxst-stat-tile">
        <div class="nxst-tile-label">${escapeHtml(activeLabel)}</div>
        <div class="nxst-summary-main">${activeMonth ? formatDurationHours(activeMonth.totalSeconds) : '0m'}</div>
        <div class="nxst-summary-sub">Songs: ${activeMonth ? formatDurationHours(activeMonth.songSeconds) : '0m'}<br/>${activeTopFolderTxt}</div>
      </div>
      <div class="nxst-stat-tile">
        <div class="nxst-tile-label">12-Month Total</div>
        <div class="nxst-summary-main">${formatDurationHours(timeSummary.totalSeconds)}</div>
        <div class="nxst-summary-sub">Avg: ${formatDurationHours(timeSummary.averageMonthlySeconds)}/mo<br/>${escapeHtml(peakTxt)}</div>
      </div>
    `;
    tmPanel.appendChild(tmGrid);

    // Interactive 12-Month Bar Chart
    const chartScroll = document.createElement('div');
    chartScroll.className = 'nxst-tm-chart-scroll';
    const chart = document.createElement('div');
    chart.className = 'nxst-tm-chart';
    for (const m of timeSummary.months) {
      const barBtn = document.createElement('button');
      barBtn.type = 'button';
      barBtn.className = 'nxst-tm-bar-btn';
      barBtn.dataset.active = String(m.monthKey === activeMonth?.monthKey);
      barBtn.dataset.current = String(m.isCurrentMonth);
      barBtn.dataset.has = String(m.totalSeconds > 0);
      barBtn.title = `${m.fullLabel}: ${formatDurationHours(m.totalSeconds)} total (${formatDurationHours(m.songSeconds)} songs)`;
      const totalPct = maxMonthSec > 0 && m.totalSeconds > 0 ? Math.max(8, Math.round((m.totalSeconds / maxMonthSec) * 100)) : 0;
      const songRatio = m.totalSeconds > 0 ? Math.min(100, Math.round((m.songSeconds / m.totalSeconds) * 100)) : 0;
      barBtn.innerHTML = `
        <span class="nxst-tm-bar-val">${formatCompactDuration(m.totalSeconds)}</span>
        <span class="nxst-tm-bar-track">
          ${
            totalPct > 0
              ? `<span class="nxst-tm-bar-total" style="height:${totalPct}%">${
                  songRatio > 0 ? `<span class="nxst-tm-bar-song" style="height:${songRatio}%"></span>` : ''
                }</span>`
              : ''
          }
        </span>
        <span class="nxst-tm-bar-lbl">${m.shortLabel}</span>
      `;
      barBtn.onclick = () => {
        selectedMonthKey = m.monthKey;
        renderBody();
      };
      chart.appendChild(barBtn);
    }
    chartScroll.appendChild(chart);
    tmPanel.appendChild(chartScroll);

    const legend = document.createElement('div');
    legend.className = 'nxst-tm-legend';
    legend.innerHTML = `
      <span class="nxst-tm-legend-items">
        <span class="nxst-tm-legend-item"><span class="nxst-tm-swatch nxst-tm-swatch-app"></span>In Player</span>
        <span class="nxst-tm-legend-item"><span class="nxst-tm-swatch nxst-tm-swatch-song"></span>Songs</span>
      </span>
      <span>${timeSummary.activeMonthsCount}/12 active · ${fmtNum(timeSummary.totalAddedSongs)} added</span>
    `;
    tmPanel.appendChild(legend);

    // All 12 Months Breakdown List
    const listHead = document.createElement('div');
    listHead.className = 'nxst-tm-list-head';
    listHead.innerHTML = `<span>All 12 Months (${escapeHtml(timeSummary.rangeLabel)})</span><span>Tap for details</span>`;
    tmPanel.appendChild(listHead);

    const tmList = document.createElement('div');
    tmList.className = 'nxst-tm-list';
    for (const m of timeSummary.months) {
      const isSelected = m.monthKey === selectedMonthKey;
      const fillPct = maxMonthSec > 0 && m.totalSeconds > 0 ? Math.max(4, Math.round((m.totalSeconds / maxMonthSec) * 100)) : 0;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'nxst-tm-row-btn';
      btn.dataset.active = String(isSelected);
      btn.dataset.has = String(m.totalSeconds > 0);
      const metaLeft =
        m.totalSeconds > 0 || m.addedCount > 0
          ? `Songs: ${formatDurationHours(m.songSeconds)} · Added: ${fmtNum(m.addedCount)}${
              m.topFolder ? ` · Top: ${escapeHtml(m.topFolder.name)}` : ''
            }`
          : 'No time recorded';
      const detailHtml = isSelected
        ? `
          <div class="nxst-tm-detail">
            <div class="nxst-tm-detail-grid">
              <div class="nxst-tm-detail-kv"><span>In Player</span><strong>${formatHms(m.appSeconds)}</strong></div>
              <div class="nxst-tm-detail-kv"><span>Listening</span><strong>${formatHms(m.songSeconds)}</strong></div>
              <div class="nxst-tm-detail-kv"><span>Songs Added</span><strong>${fmtNum(m.addedCount)}</strong></div>
              <div class="nxst-tm-detail-kv"><span>12-Mo Share</span><strong>${m.sharePct}%</strong></div>
            </div>
            ${
              m.topFolders.length > 0
                ? `<div class="nxst-tm-detail-group">
                    <div class="nxst-tm-detail-title">Top Folders</div>
                    ${m.topFolders
                      .map(
                        (f) =>
                          `<div class="nxst-tm-detail-line"><span>${escapeHtml(f.name)} (${f.sharePct}%)</span><strong>${formatDurationHours(f.seconds)}</strong></div>`,
                      )
                      .join('')}
                  </div>`
                : ''
            }
            ${
              m.topTracks.length > 0
                ? `<div class="nxst-tm-detail-group">
                    <div class="nxst-tm-detail-title">Top Tracks</div>
                    ${m.topTracks
                      .map(
                        (t) =>
                          `<div class="nxst-tm-detail-line"><span>${escapeHtml(t.label)}</span><strong>${formatDurationHours(t.seconds)}</strong></div>`,
                      )
                      .join('')}
                  </div>`
                : ''
            }
          </div>
        `
        : '';
      btn.innerHTML = `
        <div class="nxst-tm-row-top">
          <span class="nxst-tm-row-month">${escapeHtml(m.monthYearLabel)}${m.isCurrentMonth ? '<span class="nxst-tm-now">NOW</span>' : ''}</span>
          <span class="nxst-tm-row-track">${fillPct > 0 ? `<div class="nxst-tm-row-fill" style="width:${fillPct}%"></div>` : ''}</span>
          <span class="nxst-tm-row-time">${m.totalSeconds > 0 ? formatDurationHours(m.totalSeconds) : '0m'}</span>
        </div>
        <div class="nxst-tm-row-meta">
          <span>${metaLeft}</span>
          <span>${m.sharePct}%</span>
        </div>
        ${detailHtml}
      `;
      btn.onclick = () => {
        selectedMonthKey = m.monthKey;
        renderBody();
      };
      tmList.appendChild(btn);
    }
    tmPanel.appendChild(tmList);
    scroll.appendChild(tmPanel);

    // 1. Songs by format donut
    const songPanel = document.createElement('div');
    songPanel.className = 'nxst-panel';
    songPanel.innerHTML = `<div class="nxst-panel-head"><span class="nxst-panel-tag"><span class="nxst-slash">// </span>Audio Formats</span><span class="nxst-panel-hash">/// ${fmtNum(stats.totalSongs)}</span></div>`;
    const songSec = document.createElement('div');
    songSec.className = 'nxst-donut-section';
    const sPalette = activeSongColors();
    const songFormats = stats.songFormats.map((s, i) => ({ ...s, color: sPalette[i % sPalette.length] }));
    const songLegend =
      songFormats.length > 0
        ? songFormats
            .map(
              (s) =>
                `<div class="nxst-legend-row"><span class="nxst-legend-dot" style="background:${s.color}"></span><span class="nxst-legend-name">${escapeHtml(s.label)}</span><span class="nxst-legend-cnt">${fmtNum(s.count)}</span></div>`,
            )
            .join('')
        : `<div class="nxst-legend-row"><span class="nxst-legend-cnt">No songs loaded</span></div>`;
    songSec.innerHTML = `${buildDonutSvg(songFormats, stats.totalSongs, 'song')}<div class="nxst-legend">${songLegend}</div>`;
    songPanel.appendChild(songSec);
    scroll.appendChild(songPanel);

    // 2. Videos by format donut
    const videoPanel = document.createElement('div');
    videoPanel.className = 'nxst-panel nxst-panel-cyan';
    videoPanel.innerHTML = `<div class="nxst-panel-head"><span class="nxst-panel-tag"><span class="nxst-slash">// </span>Video Formats</span><span class="nxst-panel-hash">/// ${fmtNum(stats.totalVideos)}</span></div>`;
    const videoSec = document.createElement('div');
    videoSec.className = 'nxst-donut-section';
    const vPalette = activeVideoColors();
    const videoFormats = stats.videoFormats.map((s, i) => ({ ...s, color: vPalette[i % vPalette.length] }));
    const videoLegend =
      videoFormats.length > 0
        ? videoFormats
            .map(
              (s) =>
                `<div class="nxst-legend-row"><span class="nxst-legend-dot" style="background:${s.color}"></span><span class="nxst-legend-name">${escapeHtml(s.label)}</span><span class="nxst-legend-cnt">${fmtNum(s.count)}</span></div>`,
            )
            .join('')
        : `<div class="nxst-legend-row"><span class="nxst-legend-cnt">No videos loaded</span></div>`;
    videoSec.innerHTML = `${buildDonutSvg(videoFormats, stats.totalVideos, 'video')}<div class="nxst-legend">${videoLegend}</div>`;
    videoPanel.appendChild(videoSec);
    scroll.appendChild(videoPanel);

    // 3. Year timeline area chart
    const timeSec = document.createElement('div');
    timeSec.className = 'nxst-panel nxst-panel-mag';
    const timeHead = document.createElement('div');
    timeHead.className = 'nxst-panel-head';
    timeHead.innerHTML = `<span class="nxst-panel-tag"><span class="nxst-slash">// </span>Year Timeline</span><span class="nxst-panel-hash">/// ${timelineSource === 'year' ? 'RELEASE' : 'ADDED'}</span>`;
    timeSec.appendChild(timeHead);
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
        selectedDownloadMonth = null;
        renderBody();
      };
      filterChips.appendChild(b);
    }
    const rightChips = document.createElement('div');
    rightChips.className = 'nxst-chips';
    const spacingBtn = document.createElement('button');
    spacingBtn.type = 'button';
    spacingBtn.className = 'nxst-chip';
    spacingBtn.dataset.active = String(timelineSpacing === 'even');
    spacingBtn.textContent = timelineSpacing === 'even' ? 'Spaced' : 'Calendar';
    spacingBtn.title = 'Switch between calendar spacing and evenly spaced years';
    spacingBtn.onclick = () => {
      timelineSpacing = timelineSpacing === 'calendar' ? 'even' : 'calendar';
      renderBody();
    };
    const srcBtn = document.createElement('button');
    srcBtn.type = 'button';
    srcBtn.className = 'nxst-chip';
    srcBtn.dataset.active = 'true';
    srcBtn.textContent = timelineSource === 'year' ? 'Release / File Year' : 'Added Year';
    srcBtn.onclick = () => {
      timelineSource = timelineSource === 'year' ? 'added' : 'year';
      selectedYear = null;
      selectedDownloadMonth = null;
      renderBody();
    };
    rightChips.append(spacingBtn, srcBtn);
    chipRow.append(filterChips, rightChips);
    timeSec.appendChild(chipRow);

    const activeSeries = timelineSource === 'year' ? stats.yearSeries : stats.addedYearSeries;
    const chartWrap = document.createElement('div');
    const built = buildTimelineSvg(activeSeries, timelineFilter, selectedYear, timelineSpacing);
    chartWrap.innerHTML = built.html;
    chartWrap.querySelectorAll('.nxst-dot').forEach((dot) => {
      dot.addEventListener('click', () => {
        const y = Number((dot as SVGElement).dataset.year);
        if (selectedYear === y) {
          selectedYear = null;
          selectedDownloadMonth = null;
        } else {
          selectedYear = y;
          selectedDownloadMonth = null;
        }
        renderBody();
      });
    });
    timeSec.appendChild(chartWrap);

    if (built.points.length > 0) {
      const strip = document.createElement('div');
      strip.className = 'nxst-year-strip';
      for (const pt of built.points) {
        const pill = document.createElement('button');
        pill.type = 'button';
        pill.className = 'nxst-year-pill';
        pill.dataset.active = String(selectedYear === pt.year);
        pill.innerHTML = `${pt.year} <span>${fmtNum(pt.val)}</span>`;
        pill.onclick = () => {
          if (selectedYear === pt.year) {
            selectedYear = null;
            selectedDownloadMonth = null;
          } else {
            selectedYear = pt.year;
            selectedDownloadMonth = null;
          }
          renderBody();
        };
        strip.appendChild(pill);
      }
      timeSec.appendChild(strip);
    }

    const readout = document.createElement('div');
    readout.className = 'nxst-year-readout';
    if (selectedYear !== null) {
      const pt = built.points.find((p) => p.year === selectedYear);
      if (pt) {
        readout.textContent = `[${pt.year}] ${fmtNum(pt.songs)} SONG${pt.songs === 1 ? '' : 'S'} · ${fmtNum(pt.videos)} VIDEO${pt.videos === 1 ? '' : 'S'} (${fmtNum(pt.songs + pt.videos)} TOTAL)`;
      }
    } else if (built.points.length > 0) {
      readout.textContent = 'TAP A YEAR TO VIEW DOWNLOAD STATS PER MONTH';
    }
    timeSec.appendChild(readout);

    if (selectedYear !== null) {
      const monthSource = timelineSource === 'added' ? stats.addedMonthsByYear : stats.downloadMonthsByYear;
      const monthRows =
        monthSource[selectedYear] ||
        MONTH_SHORT_LABELS.map((label, month) => ({
          month,
          label,
          songs: 0,
          videos: 0,
          total: 0,
          sizeBytes: 0,
        }));
      const getSongs = (r: MonthDownloadRow) => (timelineFilter === 'videos' ? 0 : r.songs);
      const getVids = (r: MonthDownloadRow) => (timelineFilter === 'songs' ? 0 : r.videos);
      const getVal = (r: MonthDownloadRow) => getSongs(r) + getVids(r);
      const yearDlTotal = monthRows.reduce((acc, r) => acc + getVal(r), 0);
      const yearDlBytes = monthRows.reduce((acc, r) => acc + (getVal(r) > 0 ? r.sizeBytes : 0), 0);
      const maxVal = Math.max(1, ...monthRows.map(getVal));
      let peakRow: MonthDownloadRow | null = null;
      for (const r of monthRows) {
        if (getVal(r) > 0 && (!peakRow || getVal(r) > getVal(peakRow))) peakRow = r;
      }

      const dlBox = document.createElement('div');
      dlBox.className = 'nxst-dl-box';
      const dlHead = document.createElement('div');
      dlHead.className = 'nxst-dl-head';
      dlHead.innerHTML = `<span class="nxst-dl-title">${selectedYear} · Downloads per month</span><span class="nxst-dl-meta">${fmtNum(yearDlTotal)} ${yearDlTotal === 1 ? 'file' : 'files'}${yearDlBytes > 0 ? ` · ${formatBytes(yearDlBytes)}` : ''}</span>`;
      dlBox.appendChild(dlHead);

      if (yearDlTotal === 0) {
        const emp = document.createElement('div');
        emp.className = 'nxst-dl-empty';
        emp.textContent = `No downloaded ${timelineFilter === 'all' ? 'songs or videos' : timelineFilter} dated in ${selectedYear}.`;
        dlBox.appendChild(emp);
      } else {
        const curNow = new Date();
        const chartScroll = document.createElement('div');
        chartScroll.className = 'nxst-tm-chart-scroll';
        const chart = document.createElement('div');
        chart.className = 'nxst-tm-chart';

        for (const r of monthRows) {
          const sCnt = getSongs(r);
          const vCnt = getVids(r);
          const tot = sCnt + vCnt;
          const totalPct = tot > 0 ? Math.max(6, Math.round((tot / maxVal) * 100)) : 0;
          const songShare = tot > 0 ? Math.round((sCnt / tot) * 100) : 0;
          const vidShare = tot > 0 ? 100 - songShare : 0;
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'nxst-tm-bar-btn';
          btn.dataset.active = String(selectedDownloadMonth === r.month);
          btn.dataset.has = String(tot > 0);
          btn.dataset.current = String(selectedYear === curNow.getFullYear() && r.month === curNow.getMonth());
          btn.setAttribute('aria-label', `${r.label} ${selectedYear}: ${sCnt} songs, ${vCnt} videos`);
          btn.innerHTML =
            `<span class="nxst-tm-bar-val">${tot > 0 ? fmtNum(tot) : ''}</span>` +
            `<span class="nxst-tm-bar-track">` +
            (tot > 0
              ? `<span class="nxst-dl-bar-stack" style="height:${totalPct}%">` +
                (songShare > 0 ? `<span class="nxst-dl-seg-song" style="height:${songShare}%"></span>` : '') +
                (vidShare > 0 ? `<span class="nxst-dl-seg-vid" style="height:${vidShare}%"></span>` : '') +
                `</span>`
              : '') +
            `</span>` +
            `<span class="nxst-tm-bar-lbl">${r.label}</span>`;
          btn.onclick = () => {
            selectedDownloadMonth = selectedDownloadMonth === r.month ? null : r.month;
            renderBody();
          };
          chart.appendChild(btn);
        }
        chartScroll.appendChild(chart);
        dlBox.appendChild(chartScroll);

        const legend = document.createElement('div');
        legend.className = 'nxst-tm-legend';
        legend.style.marginBottom = '6px';
        legend.innerHTML =
          `<div class="nxst-tm-legend-items">` +
          (timelineFilter !== 'videos'
            ? `<span class="nxst-tm-legend-item"><span class="nxst-tm-swatch nxst-dl-swatch-song"></span>Songs</span>`
            : '') +
          (timelineFilter !== 'songs'
            ? `<span class="nxst-tm-legend-item"><span class="nxst-tm-swatch nxst-dl-swatch-vid"></span>Videos</span>`
            : '') +
          `</div>` +
          (peakRow ? `<span>Peak: ${peakRow.label} (${fmtNum(getVal(peakRow))})</span>` : '');
        dlBox.appendChild(legend);

        const focused =
          selectedDownloadMonth !== null ? monthRows[selectedDownloadMonth] || null : peakRow;
        if (focused) {
          const fs = getSongs(focused);
          const fv = getVids(focused);
          const ft = fs + fv;
          const mRead = document.createElement('div');
          mRead.className = 'nxst-dl-readout';
          const parts: string[] = [];
          if (timelineFilter !== 'videos') parts.push(`${fmtNum(fs)} song${fs === 1 ? '' : 's'}`);
          if (timelineFilter !== 'songs') parts.push(`${fmtNum(fv)} video${fv === 1 ? '' : 's'}`);
          mRead.innerHTML =
            `<span><strong>${focused.label} ${selectedYear}</strong>${selectedDownloadMonth === null ? ' (peak)' : ''} · ${parts.join(' · ')}</span>` +
            `<span><strong>${fmtNum(ft)}</strong>${ft > 0 && focused.sizeBytes > 0 && timelineFilter === 'all' ? ` · ${formatBytes(focused.sizeBytes)}` : ''}</span>`;
          dlBox.appendChild(mRead);
        }

        const selPt = built.points.find((p) => p.year === selectedYear);
        if (timelineSource === 'year' && selPt && selPt.val !== yearDlTotal) {
          const note = document.createElement('div');
          note.className = 'nxst-dl-note';
          note.textContent = `Based on file / download date in ${selectedYear} (${fmtNum(selPt.val)} tagged ${selectedYear}).`;
          dlBox.appendChild(note);
        }
      }
      timeSec.appendChild(dlBox);
    }
    scroll.appendChild(timeSec);

    // 4. Totals summary (Size, Duration, Coverage %)
    const sumSec = document.createElement('div');
    sumSec.className = 'nxst-panel';
    const sumHead = document.createElement('div');
    sumHead.className = 'nxst-panel-head';
    sumHead.innerHTML = `<span class="nxst-panel-tag"><span class="nxst-slash">// </span>System Totals</span><span class="nxst-panel-hash">/// ${fmtNum(stats.totalItems)}</span>`;
    sumSec.appendChild(sumHead);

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
        ? `${fmtNum(stats.songsWithCover)} OF ${fmtNum(stats.totalSongs)} SONGS WITH COVER ART (TAP)`
        : coverageMode === 'lyrics'
          ? `${fmtNum(stats.songsWithLyrics)} OF ${fmtNum(stats.totalSongs)} SONGS WITH LYRICS (TAP)`
          : `${fmtNum(stats.favoriteSongs)} FAV SONGS · ${fmtNum(stats.favoriteVideos)} FAV VIDEOS (TAP)`;

    const grid = document.createElement('div');
    grid.className = 'nxst-summary-grid';
    grid.innerHTML = `
      <div class="nxst-stat-tile">
        <div class="nxst-tile-label">Total Storage</div>
        <div class="nxst-summary-main">${formatBytes(stats.totalSizeBytes)}</div>
        <div class="nxst-summary-sub">AUD: ${formatBytes(stats.songSizeBytes)}<br/>VID: ${formatBytes(stats.videoSizeBytes)}</div>
      </div>
      <div class="nxst-stat-tile">
        <div class="nxst-tile-label">Total Runtime</div>
        <div class="nxst-summary-main">${formatHms(stats.totalDurationSec)}</div>
        <div class="nxst-summary-sub">AUD: ${formatHms(stats.songDurationSec)}<br/>VID: ${formatHms(stats.videoDurationSec)}</div>
      </div>
    `;
    sumSec.appendChild(grid);

    const covRow = document.createElement('div');
    covRow.style.cursor = 'pointer';
    covRow.onclick = () => {
      coverageMode = coverageMode === 'cover' ? 'lyrics' : coverageMode === 'lyrics' ? 'favorites' : 'cover';
      renderBody();
    };
    covRow.innerHTML = `
      <div class="nxst-summary-row">
        <div class="nxst-summary-ic"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2 15 9l7 .5-5.3 4.8L18.4 22 12 18.2 5.6 22l1.7-7.7L2 9.5 9 9z"/></svg></div>
        <div class="nxst-cov-bar-wrap">
          <div class="nxst-cov-fill" style="width:${covPct}%"></div>
          <span class="nxst-cov-label">${covPct}%</span>
        </div>
      </div>
      <div class="nxst-summary-sub nxst-cov-caption">${covCaption}</div>
    `;
    sumSec.appendChild(covRow);
    scroll.appendChild(sumSec);

    // 5. Top Folders (colored outlined pills + progress bars + counts)
    const folSec = document.createElement('div');
    folSec.className = 'nxst-panel nxst-panel-cyan';
    const secHead = document.createElement('div');
    secHead.className = 'nxst-sec-head';
    secHead.innerHTML = `<span class="nxst-sec-title"><span class="nxst-slash">// </span>Top Folders</span><span class="nxst-sec-toggle">${showAllFolders ? 'ALL ⌄' : 'TOP 6 ›'}</span>`;
    secHead.onclick = () => {
      showAllFolders = !showAllFolders;
      renderBody();
    };
    folSec.appendChild(secHead);

    const fPalette = activeFolderColors();
    const list = document.createElement('div');
    list.className = 'nxst-folder-list';
    const visible = (showAllFolders ? stats.folders : stats.folders.slice(0, 6)).map((f, idx) => ({
      ...f,
      color: fPalette[idx % fPalette.length],
    }));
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

  // Live-sync SVG palettes whenever user toggles DIY Cyberpunk or switches presets
  if (typeof MutationObserver !== 'undefined') {
    themeObserver = new MutationObserver(() => {
      if (!document.getElementById(PAGE_ID)) {
        themeObserver?.disconnect();
        themeObserver = null;
        return;
      }
      renderBody();
    });
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-nx-hud', 'data-nx-ps', 'data-nx-theme', 'data-nx-preset', 'data-nx-accent', 'data-nx-bg', 'data-nx-skin', 'data-nx-contrast'],
    });
  }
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
