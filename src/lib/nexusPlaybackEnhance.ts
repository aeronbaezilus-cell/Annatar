/**
 * Playback Enhancements for NEXUS #1:
 *  1. Crossfade & Gapless Playback (`nexus_crossfade_v1`)
 *  2. A–B Loop & Timestamp Bookmarks (`nexus_ab_bookmarks_v1`)
 *
 * Lightweight, Tecno Spark Go 1 friendly (zero backdrop-filter, zero window.alert/confirm).
 * All localStorage keys start with `nexus_` so they are automatically included in backups.
 */

export interface CrossfadePref {
  enabled: boolean;
  crossfadeSec: number; // 0 .. 12 seconds (0 = pure gapless)
  gapless: boolean;
}

export interface TimestampBookmark {
  id: string;
  timeSec: number;
  label: string;
  createdAt: number;
}

export interface TrackAbBookmarkStore {
  bookmarks: TimestampBookmark[];
  abA: number | null;
  abB: number | null;
}

export interface ActiveAbLoopState {
  trackId: string | null;
  aSec: number | null;
  bSec: number | null;
  active: boolean;
  isVideo?: boolean;
}

export interface PlaybackEnhanceDeps {
  getAudioElement: () => HTMLAudioElement | null;
  getPlaybackInfo: () => { currentTrackId: string | null; isPlaying: boolean; title: string; artist: string };
  getCurrentTime: () => number;
  getDuration: () => number;
  seekTo: (sec: number) => void;
  nextTrack: (opts?: { gaplessAdvance?: boolean }) => void;
  getTargetVolume: () => number;
  getAudioEntries: () => Array<{ id: string; name: string; folderPath?: string; durationSec?: number }>;
  getTrackMetaMap: () => Record<string, { title?: string; artist?: string; duration?: number }>;
  playAudioTrack: (id: string, queueIds?: string[]) => void;
  openAudioTrimmer?: (opts?: { trackId?: string; startSec?: number; endSec?: number }) => void;
  showToast: (msg: string) => void;
}

const CROSSFADE_KEY = 'nexus_crossfade_v1';
const BOOKMARKS_KEY = 'nexus_ab_bookmarks_v1';
const STYLE_ID = 'nexus-playback-enhance-styles';
const CF_MODAL_ID = 'nexus-crossfade-modal';
const AB_MODAL_ID = 'nexus-ab-bookmarks-modal';

const DEFAULT_CROSSFADE: CrossfadePref = {
  enabled: false,
  crossfadeSec: 4,
  gapless: true,
};

let deps: PlaybackEnhanceDeps | null = null;
let cachedCf: CrossfadePref | null = null;
let cachedStore: Record<string, TrackAbBookmarkStore> | null = null;

let activeAb: ActiveAbLoopState = {
  trackId: null,
  aSec: null,
  bSec: null,
  active: false,
  isVideo: false,
};

let monitorTimer: number | null = null;
let abTickTimer: number | null = null;
let cfTriggeredForTrack: string | null = null;
let cfFadingOutTrack: string | null = null;
let cfFadeInRaf: number | null = null;
let cfLastTrackId: string | null = null;
let cfTargetRestorePending = false;

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

export function fmtTimePrecise(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const total = Math.max(0, sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = Math.floor(total % 60);
  const tenths = Math.floor((total - Math.floor(total)) * 10);
  const pad = (n: number) => (n < 10 ? `0${n}` : String(n));
  const base = h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
  return tenths > 0 ? `${base}.${tenths}` : base;
}

export function fmtTimeShort(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const total = Math.floor(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => (n < 10 ? `0${n}` : String(n));
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

// =========================================================================
// 1. CROSSFADE & GAPLESS PLAYBACK
// =========================================================================

function normalizeCrossfade(raw: unknown): CrossfadePref {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_CROSSFADE };
  const r = raw as Partial<CrossfadePref>;
  const sec = typeof r.crossfadeSec === 'number' && Number.isFinite(r.crossfadeSec) ? clamp(Math.round(r.crossfadeSec * 2) / 2, 0, 12) : 4;
  return {
    enabled: Boolean(r.enabled),
    crossfadeSec: sec,
    gapless: r.gapless === undefined ? true : Boolean(r.gapless),
  };
}

export function getCrossfadePref(): CrossfadePref {
  if (cachedCf) return { ...cachedCf };
  try {
    const raw = localStorage.getItem(CROSSFADE_KEY);
    if (raw) {
      cachedCf = normalizeCrossfade(JSON.parse(raw));
      return { ...cachedCf };
    }
  } catch {
    // ignore storage errors
  }
  cachedCf = { ...DEFAULT_CROSSFADE };
  return { ...cachedCf };
}

export function reloadCrossfadeCache(): CrossfadePref {
  cachedCf = null;
  const pref = getCrossfadePref();
  syncCrossfadeCards();
  return pref;
}

export function isCrossfadeOrGaplessActive(): boolean {
  const cf = getCrossfadePref();
  return cf.enabled || cf.gapless;
}

export function getCrossfadeLabel(): string {
  const cf = getCrossfadePref();
  if (cf.enabled && cf.crossfadeSec > 0) return `${cf.crossfadeSec}s`;
  if (cf.gapless) return 'Gapless';
  return 'Off';
}

export function setCrossfadePref(patch: Partial<CrossfadePref>, opts?: { silent?: boolean }): CrossfadePref {
  const cur = getCrossfadePref();
  const next = normalizeCrossfade({ ...cur, ...patch });
  cachedCf = next;
  try {
    localStorage.setItem(CROSSFADE_KEY, JSON.stringify(next));
  } catch {
    // ignore storage errors
  }

  // Restore volume cleanly if crossfade turned off mid-fade
  if (!next.enabled) {
    restoreAudioVolume();
  }

  syncCrossfadeCards();
  try {
    window.dispatchEvent(new CustomEvent('nexus:crossfade-changed', { detail: { ...next } }));
  } catch {
    // ignore
  }
  if (!opts?.silent && deps) {
    if (next.enabled && next.crossfadeSec > 0) {
      deps.showToast(`Crossfade ON (${next.crossfadeSec}s smooth transition)`);
    } else if (next.gapless) {
      deps.showToast('Gapless playback ON (zero gap between songs)');
    } else {
      deps.showToast('Crossfade & Gapless OFF');
    }
  }
  return { ...next };
}

function restoreAudioVolume(): void {
  if (cfFadeInRaf !== null) {
    cancelAnimationFrame(cfFadeInRaf);
    cfFadeInRaf = null;
  }
  cfFadingOutTrack = null;
  cfTargetRestorePending = false;
  const audio = deps?.getAudioElement();
  const target = clamp(deps?.getTargetVolume() ?? 1, 0, 1);
  if (audio && Number.isFinite(target) && Math.abs(audio.volume - target) > 0.01) {
    audio.volume = target;
  }
}

function rampAudioVolumeIn(durationMs: number): void {
  const audio = deps?.getAudioElement();
  if (!audio) return;
  if (cfFadeInRaf !== null) {
    cancelAnimationFrame(cfFadeInRaf);
    cfFadeInRaf = null;
  }
  const target = clamp(deps?.getTargetVolume() ?? 1, 0.05, 1);
  if (durationMs <= 80 || target <= 0.05) {
    audio.volume = target;
    return;
  }
  const startVol = Math.min(target * 0.25, Math.max(0.02, audio.volume));
  audio.volume = startVol;
  const startedAt = performance.now();
  const step = (now: number) => {
    const el = deps?.getAudioElement();
    if (!el || el.paused) {
      cfFadeInRaf = null;
      return;
    }
    const desired = clamp(deps?.getTargetVolume() ?? target, 0, 1);
    const t = clamp((now - startedAt) / durationMs, 0, 1);
    // Ease-out curve for transparent listening
    const eased = 1 - Math.pow(1 - t, 2);
    el.volume = startVol + (desired - startVol) * eased;
    if (t < 1) {
      cfFadeInRaf = requestAnimationFrame(step);
    } else {
      cfFadeInRaf = null;
      el.volume = desired;
    }
  };
  cfFadeInRaf = requestAnimationFrame(step);
}

// =========================================================================
// 2. A–B LOOP & TIMESTAMP BOOKMARKS
// =========================================================================

function loadBookmarkStore(): Record<string, TrackAbBookmarkStore> {
  if (cachedStore) return cachedStore;
  try {
    const raw = localStorage.getItem(BOOKMARKS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        cachedStore = parsed as Record<string, TrackAbBookmarkStore>;
        return cachedStore;
      }
    }
  } catch {
    // ignore storage errors
  }
  cachedStore = {};
  return cachedStore;
}

function saveBookmarkStore(): void {
  if (!cachedStore) return;
  try {
    localStorage.setItem(BOOKMARKS_KEY, JSON.stringify(cachedStore));
  } catch {
    // ignore quota errors
  }
}

export function reloadBookmarksCache(): void {
  cachedStore = null;
  loadBookmarkStore();
}

export function getTrackBookmarks(trackId: string): TimestampBookmark[] {
  if (!trackId) return [];
  const store = loadBookmarkStore();
  const entry = store[trackId];
  return Array.isArray(entry?.bookmarks) ? [...entry.bookmarks].sort((a, b) => a.timeSec - b.timeSec) : [];
}

export function addTrackBookmark(trackId: string, timeSec: number, label?: string): TimestampBookmark | null {
  if (!trackId || !Number.isFinite(timeSec) || timeSec < 0) return null;
  const store = loadBookmarkStore();
  if (!store[trackId]) store[trackId] = { bookmarks: [], abA: null, abB: null };
  const cleanLabel = (label || '').trim() || `Mark @ ${fmtTimeShort(timeSec)}`;
  const item: TimestampBookmark = {
    id: `bm_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    timeSec: Math.round(timeSec * 10) / 10,
    label: cleanLabel,
    createdAt: Date.now(),
  };
  store[trackId].bookmarks = [...(store[trackId].bookmarks || []), item]
    .sort((a, b) => a.timeSec - b.timeSec)
    .slice(0, 60);
  saveBookmarkStore();
  return item;
}

export function removeTrackBookmark(trackId: string, bookmarkId: string): void {
  if (!trackId) return;
  const store = loadBookmarkStore();
  if (!store[trackId]) return;
  store[trackId].bookmarks = (store[trackId].bookmarks || []).filter((b) => b.id !== bookmarkId);
  saveBookmarkStore();
}

export function getActiveAbLoopState(): ActiveAbLoopState {
  return { ...activeAb };
}

export function isAbLoopActive(): boolean {
  return Boolean(activeAb.active && activeAb.aSec !== null && activeAb.bSec !== null && activeAb.bSec > activeAb.aSec + 0.25);
}

export function getAbLoopBadgeText(): string {
  if (isAbLoopActive() && activeAb.aSec !== null && activeAb.bSec !== null) {
    return `${fmtTimeShort(activeAb.aSec)}–${fmtTimeShort(activeAb.bSec)}`;
  }
  if (activeAb.aSec !== null) return `A ${fmtTimeShort(activeAb.aSec)}`;
  return 'Off';
}

function getActiveMediaPosition(): { id: string | null; pos: number; dur: number; isVideo: boolean } {
  const videoEl = document.querySelector('video') as HTMLVideoElement | null;
  if (videoEl && !videoEl.paused && Number.isFinite(videoEl.duration) && videoEl.duration > 0) {
    return {
      id: `video:${videoEl.currentSrc || 'active'}`,
      pos: videoEl.currentTime || 0,
      dur: videoEl.duration || 0,
      isVideo: true,
    };
  }
  const info = deps?.getPlaybackInfo();
  return {
    id: info?.currentTrackId || null,
    pos: deps?.getCurrentTime() || 0,
    dur: deps?.getDuration() || 0,
    isVideo: false,
  };
}

function seekActiveMedia(sec: number, isVideo: boolean): void {
  if (isVideo) {
    const videoEl = document.querySelector('video') as HTMLVideoElement | null;
    if (videoEl) {
      videoEl.currentTime = Math.max(0, sec);
      return;
    }
  }
  deps?.seekTo(Math.max(0, sec));
}

export function setAbPointA(sec?: number): ActiveAbLoopState {
  const cur = getActiveMediaPosition();
  const trackId = cur.id || activeAb.trackId;
  if (!trackId) {
    deps?.showToast('Play a song or video first to set Point A');
    return getActiveAbLoopState();
  }
  const val = Math.max(0, Math.round((sec ?? cur.pos) * 10) / 10);
  if (activeAb.trackId !== trackId) {
    activeAb = { trackId, aSec: val, bSec: null, active: false, isVideo: cur.isVideo };
  } else {
    activeAb.aSec = val;
    if (activeAb.bSec !== null && activeAb.bSec <= val + 0.3) {
      activeAb.bSec = null;
      activeAb.active = false;
    }
    activeAb.isVideo = cur.isVideo;
  }
  const store = loadBookmarkStore();
  if (!store[trackId]) store[trackId] = { bookmarks: [], abA: val, abB: activeAb.bSec };
  else store[trackId].abA = val;
  saveBookmarkStore();
  deps?.showToast(`Loop Point A set at ${fmtTimePrecise(val)}`);
  return getActiveAbLoopState();
}

export function setAbPointB(sec?: number): ActiveAbLoopState {
  const cur = getActiveMediaPosition();
  const trackId = cur.id || activeAb.trackId;
  if (!trackId) {
    deps?.showToast('Play a song or video first to set Point B');
    return getActiveAbLoopState();
  }
  const val = Math.max(0.5, Math.round((sec ?? cur.pos) * 10) / 10);
  let a = activeAb.trackId === trackId ? activeAb.aSec : 0;
  if (a === null) a = 0;
  if (val <= a + 0.3) {
    deps?.showToast('Point B must be after Point A');
    return getActiveAbLoopState();
  }
  activeAb = {
    trackId,
    aSec: a,
    bSec: val,
    active: true,
    isVideo: cur.isVideo,
  };
  const store = loadBookmarkStore();
  if (!store[trackId]) store[trackId] = { bookmarks: [], abA: a, abB: val };
  else {
    store[trackId].abA = a;
    store[trackId].abB = val;
  }
  saveBookmarkStore();
  deps?.showToast(`A–B Loop ON (${fmtTimeShort(a)} → ${fmtTimeShort(val)})`);
  return getActiveAbLoopState();
}

export function toggleAbLoopActive(): ActiveAbLoopState {
  if (activeAb.aSec !== null && activeAb.bSec !== null && activeAb.bSec > activeAb.aSec + 0.25) {
    activeAb.active = !activeAb.active;
    deps?.showToast(activeAb.active ? `A–B Loop resumed` : `A–B Loop paused`);
  }
  return getActiveAbLoopState();
}

export function clearAbLoop(): ActiveAbLoopState {
  activeAb = { trackId: null, aSec: null, bSec: null, active: false, isVideo: false };
  deps?.showToast('A–B Loop cleared');
  return getActiveAbLoopState();
}

// =========================================================================
// LIVE BACKGROUND TICKER (handles A–B Loop + Crossfade + Gapless cleanly)
// =========================================================================

function startMonitorLoop(): void {
  if (monitorTimer !== null || typeof window === 'undefined') return;
  monitorTimer = window.setInterval(() => {
    if (!deps) return;

    // 1. Track switches: restore volume & clear one-shot trigger
    const info = deps.getPlaybackInfo();
    const curTrackId = info.currentTrackId;
    if (curTrackId !== cfLastTrackId) {
      const prevId = cfLastTrackId;
      cfLastTrackId = curTrackId;
      cfTriggeredForTrack = null;

      // Clear active audio A-B loop if switched to another song
      if (activeAb.active && !activeAb.isVideo && activeAb.trackId && curTrackId && activeAb.trackId !== curTrackId) {
        activeAb.active = false;
      }

      const cf = getCrossfadePref();
      if (prevId && curTrackId && (cfTargetRestorePending || cfFadingOutTrack === prevId)) {
        cfFadingOutTrack = null;
        cfTargetRestorePending = false;
        if (cf.enabled && cf.crossfadeSec > 0) {
          rampAudioVolumeIn(Math.min(Math.max(500, cf.crossfadeSec * 650), 3500));
        } else {
          restoreAudioVolume();
        }
      } else {
        cfFadingOutTrack = null;
        cfTargetRestorePending = false;
      }
    }

    // 2. Enforce active A–B loop
    if (isAbLoopActive() && activeAb.aSec !== null && activeAb.bSec !== null) {
      const media = getActiveMediaPosition();
      const matchingTrack = activeAb.isVideo
        ? media.isVideo
        : (!media.isVideo && (!activeAb.trackId || media.id === activeAb.trackId));
      if (matchingTrack && media.dur > 0) {
        if (media.pos >= activeAb.bSec || media.pos < activeAb.aSec - 1.2) {
          seekActiveMedia(activeAb.aSec, Boolean(activeAb.isVideo));
          return;
        }
      }
    }

    // 3. Crossfade & Gapless monitor for active HTMLAudioElement
    const audio = deps.getAudioElement();
    if (!audio || audio.paused || !curTrackId) return;
    if (isAbLoopActive() && !activeAb.isVideo && activeAb.trackId === curTrackId) return;

    const cf = getCrossfadePref();
    if (!cf.enabled && !cf.gapless) {
      if (cfFadingOutTrack === curTrackId) restoreAudioVolume();
      return;
    }

    const dur = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : deps.getDuration();
    if (!dur || dur < 4) return;
    const pos = audio.currentTime || 0;
    const rem = dur - pos;

    // Crossfade curve
    if (cf.enabled && cf.crossfadeSec > 0 && dur > cf.crossfadeSec + 3) {
      if (rem <= cf.crossfadeSec && rem >= 0) {
        cfFadingOutTrack = curTrackId;
        const target = clamp(deps.getTargetVolume(), 0, 1);
        const ratio = clamp(rem / cf.crossfadeSec, 0, 1);
        audio.volume = target * ratio;

        if (rem <= 0.28 && cfTriggeredForTrack !== curTrackId) {
          cfTriggeredForTrack = curTrackId;
          cfTargetRestorePending = true;
          deps.nextTrack({ gaplessAdvance: true });
        }
        return;
      } else if (cfFadingOutTrack === curTrackId && rem > cf.crossfadeSec + 0.5) {
        // User scrubbed backward before fade region
        restoreAudioVolume();
      }
    } else if (cf.gapless && rem <= 0.09 && rem >= 0 && cfTriggeredForTrack !== curTrackId) {
      // Gapless zero-fade transition right before track end
      cfTriggeredForTrack = curTrackId;
      deps.nextTrack({ gaplessAdvance: true });
    }
  }, 160);
}

export function initPlaybackEnhance(d: PlaybackEnhanceDeps): void {
  deps = d;
  getCrossfadePref();
  loadBookmarkStore();
  startMonitorLoop();
}

// =========================================================================
// STYLES
// =========================================================================

function injectStyles(): void {
  if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return;
  const st = document.createElement('style');
  st.id = STYLE_ID;
  st.textContent = `
    .nxpe-card {
      border-radius: 16px;
      border: 1px solid #262938;
      background: #141720;
      padding: 13px 14px;
      color: #f4f4f5;
      display: flex;
      flex-direction: column;
      gap: 10px;
      box-sizing: border-box;
      font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    }
    .nxpe-card-top {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
    }
    .nxpe-card-left {
      display: flex;
      align-items: center;
      gap: 10px;
      min-width: 0;
    }
    .nxpe-ic {
      width: 34px;
      height: 34px;
      border-radius: 10px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      background: #172736;
      border: 1px solid #244b6b;
      color: #38bdf8;
      flex-shrink: 0;
    }
    .nxpe-title {
      font-size: 13.5px;
      font-weight: 700;
      color: #fafafa;
      line-height: 1.25;
    }
    .nxpe-sub {
      font-size: 11px;
      color: #9ca3af;
      margin-top: 2px;
      line-height: 1.3;
    }
    .nxpe-badge {
      padding: 2px 8px;
      border-radius: 9999px;
      font-size: 10.5px;
      font-weight: 700;
      border: 1px solid #353b50;
      background: #202432;
      color: #d4d4d8;
      white-space: nowrap;
      flex-shrink: 0;
    }
    .nxpe-badge.on {
      background: #123648;
      border-color: #0ea5e9;
      color: #7dd3fc;
    }
    .nxpe-actions-row {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }
    .nxpe-pill-btn {
      flex: 1;
      min-width: 110px;
      min-height: 36px;
      padding: 6px 12px;
      border-radius: 10px;
      border: 1px solid #32384c;
      background: #1b1f2c;
      color: #e4e4e7;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
      touch-action: manipulation;
    }
    .nxpe-pill-btn.active {
      background: #0c354c;
      border-color: #38bdf8;
      color: #e0f2fe;
    }

    /* Modals */
    .nxpe-backdrop {
      position: fixed;
      inset: 0;
      z-index: 105;
      background: rgba(5, 6, 10, 0.88);
      display: flex;
      align-items: flex-end;
      justify-content: center;
      padding: 0;
      box-sizing: border-box;
      font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      color: #f4f4f5;
    }
    @media (min-width: 640px) {
      .nxpe-backdrop { align-items: center; padding: 16px; }
      .nxpe-modal { border-radius: 22px !important; max-height: min(88dvh, 720px) !important; }
    }
    .nxpe-modal {
      width: 100%;
      max-width: 520px;
      max-height: 90dvh;
      display: flex;
      flex-direction: column;
      background: #10131b;
      border: 1px solid #2b3042;
      border-radius: 22px 22px 0 0;
      overflow: hidden;
      box-sizing: border-box;
    }
    .nxpe-mhead {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 14px 16px;
      border-bottom: 1px solid #202534;
      flex-shrink: 0;
    }
    .nxpe-mtitle {
      font-size: 15.5px;
      font-weight: 700;
      color: #fff;
    }
    .nxpe-msub {
      font-size: 11.5px;
      color: #9ca3af;
      margin-top: 2px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      max-width: 310px;
    }
    .nxpe-close {
      width: 36px;
      height: 36px;
      border-radius: 9999px;
      border: 1px solid #2f3444;
      background: #191d28;
      color: #e4e4e7;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }
    .nxpe-mbody {
      flex: 1;
      overflow-y: auto;
      padding: 14px 16px 20px;
      display: flex;
      flex-direction: column;
      gap: 14px;
    }
    .nxpe-box {
      border-radius: 14px;
      border: 1px solid #242938;
      background: #151924;
      padding: 12px 13px;
      display: flex;
      flex-direction: column;
      gap: 10px;
    }
    .nxpe-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
    }
    .nxpe-switch {
      width: 44px;
      height: 24px;
      border-radius: 9999px;
      border: 1px solid #353c50;
      background: #232736;
      position: relative;
      cursor: pointer;
      transition: background-color 120ms, border-color 120ms;
      flex-shrink: 0;
    }
    .nxpe-switch[aria-checked="true"] {
      background: #0284c7;
      border-color: #38bdf8;
    }
    .nxpe-switch::after {
      content: "";
      position: absolute;
      top: 2px;
      left: 2px;
      width: 18px;
      height: 18px;
      border-radius: 9999px;
      background: #fff;
      transition: transform 120ms;
    }
    .nxpe-switch[aria-checked="true"]::after {
      transform: translateX(20px);
    }
    .nxpe-range {
      width: 100%;
      accent-color: #38bdf8;
      height: 28px;
      cursor: pointer;
    }
    .nxpe-preset-grid {
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: 6px;
    }
    .nxpe-preset {
      min-height: 36px;
      border-radius: 10px;
      border: 1px solid #2c3144;
      background: #1b202e;
      color: #d4d4d8;
      font-size: 11.5px;
      font-weight: 700;
      cursor: pointer;
      padding: 4px 6px;
    }
    .nxpe-preset.active {
      background: #0c354c;
      border-color: #38bdf8;
      color: #e0f2fe;
    }
    .nxpe-ab-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 8px;
    }
    .nxpe-ab-btn {
      min-height: 44px;
      border-radius: 12px;
      border: 1px solid #30374c;
      background: #1b202d;
      color: #f4f4f5;
      font-size: 13px;
      font-weight: 700;
      cursor: pointer;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 2px;
      padding: 8px;
    }
    .nxpe-ab-btn.has-pt {
      border-color: #38bdf8;
      background: #102b3d;
      color: #e0f2fe;
    }
    .nxpe-nudge-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
    }
    .nxpe-mini-btn {
      padding: 5px 9px;
      border-radius: 8px;
      border: 1px solid #2f3548;
      background: #1d2230;
      color: #e4e4e7;
      font-size: 11px;
      font-weight: 600;
      cursor: pointer;
    }
    .nxpe-mini-btn.pri {
      background: #0284c7;
      border-color: #38bdf8;
      color: #ffffff;
    }
    .nxpe-mini-btn.warn {
      background: #3b1822;
      border-color: #f43f5e;
      color: #fda4af;
    }
    .nxpe-input-row {
      display: flex;
      gap: 8px;
    }
    .nxpe-inp {
      flex: 1;
      min-width: 0;
      height: 40px;
      border-radius: 10px;
      border: 1px solid #2f3548;
      background: #0d1017;
      color: #fafafa;
      padding: 0 11px;
      font-size: 13px;
      outline: none;
    }
    .nxpe-inp:focus { border-color: #38bdf8; }
    .nxpe-bm-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 9px 10px;
      border-radius: 11px;
      border: 1px solid #262b3b;
      background: #181c28;
    }
    .nxpe-bm-time {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 12px;
      font-weight: 700;
      color: #38bdf8;
      padding: 3px 7px;
      border-radius: 7px;
      background: #0e2433;
      border: 1px solid #1e4d6b;
      cursor: pointer;
    }
    html[data-nx-bg="oled"] .nxpe-card,
    html[data-nx-bg="oled-hc"] .nxpe-card,
    html[data-nx-bg="oled"] .nxpe-modal,
    html[data-nx-bg="oled-hc"] .nxpe-modal,
    html[data-nx-bg="oled"] .nxpe-box,
    html[data-nx-bg="oled-hc"] .nxpe-box,
    html[data-nx-bg="oled"] .nxpe-bm-row,
    html[data-nx-bg="oled-hc"] .nxpe-bm-row {
      background: #000000 !important;
      border-color: #27272a !important;
    }
  `;
  document.head.appendChild(st);
}

// =========================================================================
// SETTINGS CARD: CROSSFADE & GAPLESS
// =========================================================================

function updateCrossfadeCardEl(el: HTMLElement): void {
  const cf = getCrossfadePref();
  const badge = el.querySelector('[data-nxcf-badge]') as HTMLElement | null;
  const sub = el.querySelector('[data-nxcf-sub]') as HTMLElement | null;
  const cfBtn = el.querySelector('[data-nxcf-toggle]') as HTMLElement | null;
  const gapBtn = el.querySelector('[data-nxcf-gapless]') as HTMLElement | null;
  if (badge) {
    badge.textContent = getCrossfadeLabel();
    badge.className = `nxpe-badge ${cf.enabled || cf.gapless ? 'on' : ''}`;
  }
  if (sub) {
    sub.textContent = cf.enabled && cf.crossfadeSec > 0
      ? `Smooth ${cf.crossfadeSec}s fade between songs · Gapless ${cf.gapless ? 'ON' : 'OFF'}`
      : cf.gapless
        ? 'Gapless zero-silence transitions enabled'
        : 'Fade tracks smoothly or remove gaps between songs';
  }
  if (cfBtn) {
    cfBtn.className = `nxpe-pill-btn ${cf.enabled ? 'active' : ''}`;
    cfBtn.textContent = cf.enabled ? `Crossfade ${cf.crossfadeSec}s` : 'Enable Crossfade';
  }
  if (gapBtn) {
    gapBtn.className = `nxpe-pill-btn ${cf.gapless ? 'active' : ''}`;
    gapBtn.textContent = cf.gapless ? 'Gapless: ON' : 'Gapless: OFF';
  }
}

function syncCrossfadeCards(): void {
  if (typeof document === 'undefined') return;
  document.querySelectorAll('[data-nxcf-settings-card="1"]').forEach((el) => {
    updateCrossfadeCardEl(el as HTMLElement);
  });
}

export function mountCrossfadeSettingsCard(host: HTMLElement | null, onToast?: (msg: string) => void): void {
  if (!host) return;
  injectStyles();
  if (host.dataset.nxcfMounted === '1') {
    updateCrossfadeCardEl(host);
    return;
  }
  host.dataset.nxcfMounted = '1';
  host.setAttribute('data-nxcf-settings-card', '1');
  host.setAttribute('data-nxss-keys', 'crossfade gapless fade transition smooth overlap audio playback');
  host.innerHTML = `
    <div class="nxpe-card">
      <div class="nxpe-card-top">
        <div class="nxpe-card-left">
          <span class="nxpe-ic">
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 3h5v5"/><path d="M4 20L21 3"/><path d="M21 16v5h-5"/><path d="M15 15l6 6"/><path d="M4 4l5 5"/></svg>
          </span>
          <div style="min-width:0">
            <div class="nxpe-title">Crossfade &amp; Gapless Playback</div>
            <div class="nxpe-sub" data-nxcf-sub></div>
          </div>
        </div>
        <span class="nxpe-badge" data-nxcf-badge>Off</span>
      </div>
      <div class="nxpe-actions-row">
        <button type="button" class="nxpe-pill-btn" data-nxcf-toggle>Enable Crossfade</button>
        <button type="button" class="nxpe-pill-btn" data-nxcf-gapless>Gapless: ON</button>
        <button type="button" class="nxpe-pill-btn" data-nxcf-open style="flex:0 0 auto;min-width:86px;">Tune (0–12s)</button>
      </div>
    </div>
  `;

  host.querySelector('[data-nxcf-toggle]')?.addEventListener('click', () => {
    const cur = getCrossfadePref();
    const nextEnabled = !cur.enabled;
    const updated = setCrossfadePref({ enabled: nextEnabled, crossfadeSec: cur.crossfadeSec || 4 });
    if (onToast && !deps) onToast(updated.enabled ? `Crossfade ${updated.crossfadeSec}s ON` : 'Crossfade OFF');
  });
  host.querySelector('[data-nxcf-gapless]')?.addEventListener('click', () => {
    const cur = getCrossfadePref();
    setCrossfadePref({ gapless: !cur.gapless });
  });
  host.querySelector('[data-nxcf-open]')?.addEventListener('click', () => {
    openCrossfadeModal();
  });

  updateCrossfadeCardEl(host);
}

// =========================================================================
// MODAL: CROSSFADE & GAPLESS
// =========================================================================

export function closeCrossfadeModal(): void {
  document.getElementById(CF_MODAL_ID)?.remove();
}

export function openCrossfadeModal(): void {
  if (typeof document === 'undefined') return;
  closeCrossfadeModal();
  injectStyles();

  const backdrop = document.createElement('div');
  backdrop.id = CF_MODAL_ID;
  backdrop.className = 'nxpe-backdrop';
  backdrop.addEventListener('click', (ev) => {
    if (ev.target === backdrop) closeCrossfadeModal();
  });

  const modal = document.createElement('div');
  modal.className = 'nxpe-modal';
  backdrop.appendChild(modal);

  const render = () => {
    const cf = getCrossfadePref();
    modal.innerHTML = `
      <div class="nxpe-mhead">
        <div>
          <div class="nxpe-mtitle">Crossfade &amp; Gapless Playback</div>
          <div class="nxpe-msub">Smooth transitions between tracks (0–12 seconds)</div>
        </div>
        <button type="button" class="nxpe-close" data-cf-close aria-label="Close">✕</button>
      </div>
      <div class="nxpe-mbody">
        <div class="nxpe-box">
          <div class="nxpe-row">
            <div>
              <div style="font-size:13.5px;font-weight:700;">Enable Crossfade</div>
              <div style="font-size:11px;color:#9ca3af;">Fades out ending track &amp; blends in next track</div>
            </div>
            <button type="button" class="nxpe-switch" role="switch" aria-checked="${cf.enabled}" data-cf-sw></button>
          </div>
          <div>
            <div class="nxpe-row" style="margin-bottom:4px;">
              <span style="font-size:12px;font-weight:600;color:#cbd5e1;">Fade Duration</span>
              <span style="font-family:monospace;font-size:13px;font-weight:700;color:#38bdf8;" data-cf-sec-val>${cf.crossfadeSec}s</span>
            </div>
            <input type="range" class="nxpe-range" min="0" max="12" step="0.5" value="${cf.crossfadeSec}" data-cf-slider />
          </div>
          <div class="nxpe-preset-grid">
            ${[
              { label: 'Off', sec: 0, en: false, gap: false },
              { label: 'Gapless 0s', sec: 0, en: false, gap: true },
              { label: 'Smooth 3s', sec: 3, en: true, gap: true },
              { label: 'Club 8s', sec: 8, en: true, gap: true },
            ]
              .map((p) => {
                const active = cf.enabled === p.en && cf.crossfadeSec === p.sec && cf.gapless === p.gap;
                return `<button type="button" class="nxpe-preset ${active ? 'active' : ''}" data-cf-pre="${p.sec}:${p.en ? 1 : 0}:${p.gap ? 1 : 0}">${p.label}</button>`;
              })
              .join('')}
          </div>
        </div>

        <div class="nxpe-box">
          <div class="nxpe-row">
            <div>
              <div style="font-size:13.5px;font-weight:700;">Gapless Transition</div>
              <div style="font-size:11px;color:#9ca3af;">Eliminate dead air on live albums &amp; mixes even when fade is 0s</div>
            </div>
            <button type="button" class="nxpe-switch" role="switch" aria-checked="${cf.gapless}" data-cf-gap></button>
          </div>
        </div>

        <button type="button" class="nxpe-pill-btn active" data-cf-done style="min-height:42px;">Done</button>
      </div>
    `;

    modal.querySelector('[data-cf-close]')?.addEventListener('click', closeCrossfadeModal);
    modal.querySelector('[data-cf-done]')?.addEventListener('click', closeCrossfadeModal);
    modal.querySelector('[data-cf-sw]')?.addEventListener('click', () => {
      const cur = getCrossfadePref();
      setCrossfadePref({ enabled: !cur.enabled, crossfadeSec: !cur.enabled && cur.crossfadeSec === 0 ? 4 : cur.crossfadeSec }, { silent: true });
      render();
    });
    modal.querySelector('[data-cf-gap]')?.addEventListener('click', () => {
      const cur = getCrossfadePref();
      setCrossfadePref({ gapless: !cur.gapless }, { silent: true });
      render();
    });
    const slider = modal.querySelector('[data-cf-slider]') as HTMLInputElement | null;
    slider?.addEventListener('input', () => {
      const val = parseFloat(slider.value) || 0;
      const lbl = modal.querySelector('[data-cf-sec-val]');
      if (lbl) lbl.textContent = `${val}s`;
      setCrossfadePref({ enabled: val > 0, crossfadeSec: val }, { silent: true });
    });
    slider?.addEventListener('change', () => render());
    modal.querySelectorAll<HTMLButtonElement>('[data-cf-pre]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const [s, e, g] = (btn.dataset.cfPre || '0:0:1').split(':');
        setCrossfadePref({ crossfadeSec: parseFloat(s) || 0, enabled: e === '1', gapless: g === '1' });
        render();
      });
    });
  };

  render();
  document.body.appendChild(backdrop);
}

// =========================================================================
// MODAL: A–B LOOP & TIMESTAMP BOOKMARKS
// =========================================================================

export function closeAbBookmarksModal(): void {
  if (abTickTimer !== null) {
    clearInterval(abTickTimer);
    abTickTimer = null;
  }
  document.getElementById(AB_MODAL_ID)?.remove();
}

export function openAbBookmarksModal(opts?: { trackId?: string }): void {
  if (typeof document === 'undefined') return;
  closeAbBookmarksModal();
  injectStyles();

  const media = getActiveMediaPosition();
  const trackMeta = deps?.getTrackMetaMap() || {};
  const entries = deps?.getAudioEntries() || [];
  let targetId = opts?.trackId || media.id || activeAb.trackId || entries[0]?.id || '';

  const getTrackTitle = (id: string): string => {
    if (id.startsWith('video:')) return 'Current Playing Video';
    const meta = trackMeta[id];
    const ent = entries.find((e) => e.id === id);
    return meta?.title || ent?.name.replace(/\.[^.]+$/, '') || deps?.getPlaybackInfo().title || 'Select or Play a Song';
  };

  const backdrop = document.createElement('div');
  backdrop.id = AB_MODAL_ID;
  backdrop.className = 'nxpe-backdrop';
  backdrop.addEventListener('click', (ev) => {
    if (ev.target === backdrop) closeAbBookmarksModal();
  });

  const modal = document.createElement('div');
  modal.className = 'nxpe-modal';
  backdrop.appendChild(modal);

  const render = () => {
    const curMedia = getActiveMediaPosition();
    const isPlayingThis = Boolean(targetId && curMedia.id === targetId);
    const abSame = activeAb.trackId === targetId || (!activeAb.trackId && Boolean(targetId));
    const aSec = abSame ? activeAb.aSec : null;
    const bSec = abSame ? activeAb.bSec : null;
    const loopOn = Boolean(abSame && isAbLoopActive());
    const bookmarks = targetId ? getTrackBookmarks(targetId) : [];

    modal.innerHTML = `
      <div class="nxpe-mhead">
        <div style="min-width:0">
          <div class="nxpe-mtitle">A–B Loop &amp; Bookmarks</div>
          <div class="nxpe-msub">${getTrackTitle(targetId).replace(/</g, '&lt;')}</div>
        </div>
        <button type="button" class="nxpe-close" data-ab-close aria-label="Close">✕</button>
      </div>
      <div class="nxpe-mbody">
        <div class="nxpe-box">
          <div class="nxpe-row">
            <span style="font-size:12px;font-weight:700;color:#cbd5e1;">Live Position</span>
            <span style="font-family:monospace;font-size:13.5px;font-weight:700;color:#38bdf8;" data-ab-pos>
              ${isPlayingThis ? fmtTimePrecise(curMedia.pos) : 'Not active'}
              ${isPlayingThis && curMedia.dur > 0 ? ` / ${fmtTimeShort(curMedia.dur)}` : ''}
            </span>
          </div>

          <div class="nxpe-ab-grid">
            <button type="button" class="nxpe-ab-btn ${aSec !== null ? 'has-pt' : ''}" data-ab-set-a>
              <span>Set Point A</span>
              <span style="font-family:monospace;font-size:11.5px;opacity:0.85;">${aSec !== null ? fmtTimePrecise(aSec) : 'Tap at start'}</span>
            </button>
            <button type="button" class="nxpe-ab-btn ${bSec !== null ? 'has-pt' : ''}" data-ab-set-b>
              <span>Set Point B</span>
              <span style="font-family:monospace;font-size:11.5px;opacity:0.85;">${bSec !== null ? fmtTimePrecise(bSec) : 'Tap at end'}</span>
            </button>
          </div>

          ${
            aSec !== null || bSec !== null
              ? `
            <div class="nxpe-nudge-row">
              <div style="display:flex;gap:4px;">
                <button type="button" class="nxpe-mini-btn" data-ab-na="-1">A −1s</button>
                <button type="button" class="nxpe-mini-btn" data-ab-na="1">A +1s</button>
              </div>
              <div style="display:flex;gap:4px;">
                <button type="button" class="nxpe-mini-btn" data-ab-nb="-1">B −1s</button>
                <button type="button" class="nxpe-mini-btn" data-ab-nb="1">B +1s</button>
              </div>
            </div>
          `
              : ''
          }

          <div class="nxpe-actions-row">
            <button type="button" class="nxpe-pill-btn ${loopOn ? 'active' : ''}" data-ab-toggle ${aSec !== null && bSec !== null ? '' : 'disabled style="opacity:0.5"'}>
              ${loopOn ? 'Loop Active: ON' : 'Loop A↔B'}
            </button>
            <button type="button" class="nxpe-pill-btn" data-ab-clear>Clear Loop</button>
            ${
              deps?.openAudioTrimmer && targetId && !targetId.startsWith('video:') && aSec !== null && bSec !== null && bSec > aSec + 0.3
                ? `<button type="button" class="nxpe-pill-btn active" data-ab-trim>Cut in Trimmer</button>`
                : ''
            }
          </div>
        </div>

        <div class="nxpe-box">
          <div style="font-size:13px;font-weight:700;">Timestamp Bookmarks (${bookmarks.length})</div>
          <div class="nxpe-input-row">
            <input type="text" class="nxpe-inp" placeholder="Label (e.g. Chorus, Guitar solo…)" maxlength="50" data-bm-label />
            <button type="button" class="nxpe-mini-btn pri" data-bm-add style="padding:0 13px;font-size:12px;">+ Bookmark</button>
          </div>
          <div style="display:flex;flex-direction:column;gap:6px;" data-bm-list>
            ${
              bookmarks.length === 0
                ? `<p style="font-size:12px;color:#8e95a8;margin:6px 0;">No bookmarks yet on this track. Tap + Bookmark at any moment while listening.</p>`
                : bookmarks
                    .map(
                      (b) => `
                  <div class="nxpe-bm-row">
                    <div style="display:flex;align-items:center;gap:8px;min-width:0;flex:1;">
                      <button type="button" class="nxpe-bm-time" data-bm-jump="${b.timeSec}">${fmtTimeShort(b.timeSec)}</button>
                      <span style="font-size:12.5px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${b.label.replace(/</g, '&lt;')}</span>
                    </div>
                    <div style="display:flex;gap:4px;flex-shrink:0;">
                      <button type="button" class="nxpe-mini-btn" data-bm-a="${b.timeSec}" title="Set as A">A</button>
                      <button type="button" class="nxpe-mini-btn" data-bm-b="${b.timeSec}" title="Set as B">B</button>
                      <button type="button" class="nxpe-mini-btn warn" data-bm-del="${b.id}" title="Delete">✕</button>
                    </div>
                  </div>
                `,
                    )
                    .join('')
            }
          </div>
        </div>
      </div>
    `;

    modal.querySelector('[data-ab-close]')?.addEventListener('click', closeAbBookmarksModal);
    modal.querySelector('[data-ab-set-a]')?.addEventListener('click', () => {
      if (!targetId) {
        deps?.showToast('Play a song or video first');
        return;
      }
      if (getActiveMediaPosition().id !== targetId && !targetId.startsWith('video:')) {
        deps?.playAudioTrack(targetId);
      }
      setAbPointA();
      render();
    });
    modal.querySelector('[data-ab-set-b]')?.addEventListener('click', () => {
      if (!targetId) {
        deps?.showToast('Play a song or video first');
        return;
      }
      setAbPointB();
      render();
    });
    modal.querySelector('[data-ab-toggle]')?.addEventListener('click', () => {
      toggleAbLoopActive();
      render();
    });
    modal.querySelector('[data-ab-clear]')?.addEventListener('click', () => {
      clearAbLoop();
      render();
    });
    modal.querySelector('[data-ab-trim]')?.addEventListener('click', () => {
      closeAbBookmarksModal();
      deps?.openAudioTrimmer?.({
        trackId: targetId,
        startSec: aSec ?? 0,
        endSec: bSec ?? 30,
      });
    });

    modal.querySelectorAll<HTMLButtonElement>('[data-ab-na]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const delta = parseFloat(btn.dataset.abNa || '0');
        const curA = activeAb.aSec ?? 0;
        setAbPointA(Math.max(0, curA + delta));
        render();
      });
    });
    modal.querySelectorAll<HTMLButtonElement>('[data-ab-nb]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const delta = parseFloat(btn.dataset.abNb || '0');
        const curB = activeAb.bSec ?? 1;
        setAbPointB(Math.max((activeAb.aSec ?? 0) + 0.5, curB + delta));
        render();
      });
    });

    const lblInp = modal.querySelector('[data-bm-label]') as HTMLInputElement | null;
    modal.querySelector('[data-bm-add]')?.addEventListener('click', () => {
      const m = getActiveMediaPosition();
      const id = m.id || targetId;
      if (!id) {
        deps?.showToast('Play a track first to bookmark a timestamp');
        return;
      }
      targetId = id;
      const added = addTrackBookmark(id, m.pos, lblInp?.value);
      if (added) deps?.showToast(`Bookmarked @ ${fmtTimeShort(added.timeSec)}`);
      render();
    });

    modal.querySelectorAll<HTMLButtonElement>('[data-bm-jump]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const sec = parseFloat(btn.dataset.bmJump || '0');
        const m = getActiveMediaPosition();
        if (targetId && !targetId.startsWith('video:') && m.id !== targetId) {
          deps?.playAudioTrack(targetId);
          setTimeout(() => deps?.seekTo(sec), 280);
        } else {
          seekActiveMedia(sec, Boolean(m.isVideo && targetId.startsWith('video:')));
        }
        deps?.showToast(`Jumped to ${fmtTimeShort(sec)}`);
      });
    });
    modal.querySelectorAll<HTMLButtonElement>('[data-bm-a]').forEach((btn) => {
      btn.addEventListener('click', () => {
        setAbPointA(parseFloat(btn.dataset.bmA || '0'));
        render();
      });
    });
    modal.querySelectorAll<HTMLButtonElement>('[data-bm-b]').forEach((btn) => {
      btn.addEventListener('click', () => {
        setAbPointB(parseFloat(btn.dataset.bmB || '0'));
        render();
      });
    });
    modal.querySelectorAll<HTMLButtonElement>('[data-bm-del]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (targetId) removeTrackBookmark(targetId, btn.dataset.bmDel || '');
        render();
      });
    });
  };

  render();
  document.body.appendChild(backdrop);

  abTickTimer = window.setInterval(() => {
    const el = modal.querySelector('[data-ab-pos]');
    if (!el || !document.body.contains(backdrop)) return;
    const m = getActiveMediaPosition();
    if (m.id === targetId) {
      el.textContent = `${fmtTimePrecise(m.pos)}${m.dur > 0 ? ` / ${fmtTimeShort(m.dur)}` : ''}`;
    }
  }, 220);
}
