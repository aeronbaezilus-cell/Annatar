/**
 * NEXUS #1 Custom Lock-Screen module.
 * - Provides the full Lock-Screen Settings dialog (Background mode, Wallpaper/GIF picker,
 *   swipe gestures, queue/lyrics toggle, fast-forward/rewind toggle, Add-to-playlist vs Close,
 *   paused > 1 min rule, already-unlocked rule, keep-screen-on options).
 * - Renders an interactive Lock-Screen overlay for Web / PC preview & testing (matching the
 *   full-bleed mobile lock-screen layout with live animated GIF support).
 * - Syncs all settings, wallpaper bytes, current lyrics, and playlist names to the native
 *   Android LockScreenActivity via the MediaNotification Capacitor plugin so it works natively
 *   above the system lock-screen even when the app is cleared from Recents.
 */

export type LockScreenBackgroundMode = 'album-art' | 'amoled-black' | 'wallpaper';

export interface LockScreenPrefs {
  enabled: boolean;
  backgroundMode: LockScreenBackgroundMode;
  swipeTrackChange: boolean;
  showQueueAndLyrics: boolean;
  showSeekButtons: boolean;
  showAddToPlaylistWhenPlaying: boolean;
  hideIfPausedOver1Min: boolean;
  hideIfAlreadyUnlocked: boolean;
  keepScreenOnLockScreen: boolean;
  keepScreenOnLyrics: boolean;
  wallpaperName?: string;
  wallpaperMime?: string;
}

export interface LockScreenTrackItem {
  id: string;
  title: string;
  artist: string;
  album: string;
  durationSec: number;
  isFavorite?: boolean;
  coverUrl?: string;
  lyrics?: string;
}

export interface LockScreenPlaylistItem {
  id: string;
  name: string;
  trackIds: string[];
}

export interface LockScreenHostBridge {
  getCurrentTrack: () => LockScreenTrackItem | null;
  getQueue: () => LockScreenTrackItem[];
  getPlaybackState: () => { playing: boolean; positionSec: number; durationSec: number };
  getPlaylists: () => LockScreenPlaylistItem[];
  onTogglePlay: () => void;
  onPrev: () => void;
  onNext: () => void;
  onSeekTo: (sec: number) => void;
  onToggleFavorite: (trackId: string) => void;
  onPlayTrack: (trackId: string, queueIds?: string[]) => void;
  onAddTrackToPlaylist: (playlistId: string, trackId: string) => void;
  onCreatePlaylistWithTrack: (name: string, trackId: string) => void;
  onToast?: (msg: string) => void;
}

interface MediaNotificationLockPlugin {
  updateLockScreenPrefs?: (opts: Record<string, unknown>) => Promise<void>;
  setLockScreenWallpaper?: (opts: { base64: string; mimeType: string; name?: string }) => Promise<{ saved?: boolean }>;
  clearLockScreenWallpaper?: () => Promise<void>;
  setLockScreenLyrics?: (opts: { trackId: string; lyrics: string }) => Promise<void>;
  syncPlaylistsForLockScreen?: (opts: { playlists: Array<{ id: string; name: string }> }) => Promise<void>;
  openNativeLockScreenPreview?: () => Promise<{ opened?: boolean }>;
  consumePendingLockScreenPlaylistAdds?: () => Promise<{ items?: Array<{ playlistId: string; trackId: string }> }>;
}

const PREFS_KEY = 'nexus_lock_screen_prefs_v1';
const WALLPAPER_DB_NAME = 'nexus_lock_screen_db_v1';
const WALLPAPER_STORE = 'kv';
const WALLPAPER_KEY = 'wallpaper_blob';

const DEFAULT_PREFS: LockScreenPrefs = {
  enabled: false,
  backgroundMode: 'album-art',
  swipeTrackChange: true,
  showQueueAndLyrics: true,
  showSeekButtons: true,
  showAddToPlaylistWhenPlaying: true,
  hideIfPausedOver1Min: true,
  hideIfAlreadyUnlocked: true,
  keepScreenOnLockScreen: true,
  keepScreenOnLyrics: false,
};

let cachedPrefs: LockScreenPrefs | null = null;
let cachedWallpaperUrl: string | null = null;
let cachedWallpaperBlob: Blob | null = null;
let hostBridge: LockScreenHostBridge | null = null;
let lastSyncedLyricsKey = '';
let lastSyncedPlaylistsKey = '';
let stylesInjected = false;
let activeOverlay: HTMLElement | null = null;
let activeSettingsModal: HTMLElement | null = null;
let activeClockTimer: number | null = null;
let activeStateTimer: number | null = null;
let activeWakeLock: { release: () => Promise<void> } | null = null;
let mountedCardHosts = new Set<HTMLElement>();

function getLockPlugin(): MediaNotificationLockPlugin | null {
  if (typeof window === 'undefined') return null;
  try {
    const cap = (window as unknown as {
      Capacitor?: {
        isNativePlatform?: () => boolean;
        Plugins?: { MediaNotification?: MediaNotificationLockPlugin };
      };
    }).Capacitor;
    if (!cap?.Plugins?.MediaNotification) return null;
    if (typeof cap.isNativePlatform === 'function' && !cap.isNativePlatform()) return null;
    return cap.Plugins.MediaNotification;
  } catch {
    return null;
  }
}

export function isNativeLockScreenAvailable(): boolean {
  const p = getLockPlugin();
  return Boolean(p && typeof p.updateLockScreenPrefs === 'function');
}

function normalizePrefs(raw: Partial<LockScreenPrefs> | null | undefined): LockScreenPrefs {
  const mode: LockScreenBackgroundMode =
    raw?.backgroundMode === 'amoled-black' || raw?.backgroundMode === 'wallpaper'
      ? raw.backgroundMode
      : 'album-art';
  return {
    enabled: Boolean(raw?.enabled),
    backgroundMode: mode,
    swipeTrackChange: raw?.swipeTrackChange !== false,
    showQueueAndLyrics: raw?.showQueueAndLyrics !== false,
    showSeekButtons: raw?.showSeekButtons !== false,
    showAddToPlaylistWhenPlaying: raw?.showAddToPlaylistWhenPlaying !== false,
    hideIfPausedOver1Min: raw?.hideIfPausedOver1Min !== false,
    hideIfAlreadyUnlocked: raw?.hideIfAlreadyUnlocked !== false,
    keepScreenOnLockScreen: raw?.keepScreenOnLockScreen !== false,
    keepScreenOnLyrics: Boolean(raw?.keepScreenOnLyrics),
    wallpaperName: typeof raw?.wallpaperName === 'string' ? raw.wallpaperName : undefined,
    wallpaperMime: typeof raw?.wallpaperMime === 'string' ? raw.wallpaperMime : undefined,
  };
}

export function getLockScreenPrefs(): LockScreenPrefs {
  if (cachedPrefs) return { ...cachedPrefs };
  if (typeof localStorage === 'undefined') return { ...DEFAULT_PREFS };
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    cachedPrefs = raw ? normalizePrefs(JSON.parse(raw)) : { ...DEFAULT_PREFS };
  } catch {
    cachedPrefs = { ...DEFAULT_PREFS };
  }
  return { ...cachedPrefs };
}

export function reloadLockScreenCache(): void {
  cachedPrefs = null;
  const p = getLockScreenPrefs();
  pushPrefsToNative(p);
  refreshMountedCards();
}

export function setLockScreenPrefs(patch: Partial<LockScreenPrefs>): LockScreenPrefs {
  const next = normalizePrefs({ ...getLockScreenPrefs(), ...patch });
  cachedPrefs = next;
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(next));
  } catch {
    // ignore storage errors
  }
  pushPrefsToNative(next);
  refreshMountedCards();
  return { ...next };
}

function pushPrefsToNative(prefs: LockScreenPrefs): void {
  const p = getLockPlugin();
  if (!p?.updateLockScreenPrefs) return;
  try {
    void p.updateLockScreenPrefs({
      enabled: prefs.enabled,
      backgroundMode: prefs.backgroundMode,
      swipeTrackChange: prefs.swipeTrackChange,
      showQueueAndLyrics: prefs.showQueueAndLyrics,
      showSeekButtons: prefs.showSeekButtons,
      showAddToPlaylistWhenPlaying: prefs.showAddToPlaylistWhenPlaying,
      hideIfPausedOver1Min: prefs.hideIfPausedOver1Min,
      hideIfAlreadyUnlocked: prefs.hideIfAlreadyUnlocked,
      keepScreenOnLockScreen: prefs.keepScreenOnLockScreen,
      keepScreenOnLyrics: prefs.keepScreenOnLyrics,
    }).catch(() => {
      // ignore native sync failures
    });
  } catch {
    // ignore
  }
}

function openWallpaperDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(WALLPAPER_DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(WALLPAPER_STORE)) {
        db.createObjectStore(WALLPAPER_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open wallpaper DB'));
  });
}

async function saveWallpaperBlobLocal(blob: Blob): Promise<void> {
  if (cachedWallpaperUrl) {
    try {
      URL.revokeObjectURL(cachedWallpaperUrl);
    } catch {
      // ignore
    }
  }
  cachedWallpaperBlob = blob;
  cachedWallpaperUrl = URL.createObjectURL(blob);
  try {
    const db = await openWallpaperDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(WALLPAPER_STORE, 'readwrite');
      tx.objectStore(WALLPAPER_STORE).put(blob, WALLPAPER_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Failed to store wallpaper'));
    });
    db.close();
  } catch {
    // ignore IDB error
  }
}

async function loadWallpaperUrl(): Promise<string | null> {
  if (cachedWallpaperUrl) return cachedWallpaperUrl;
  try {
    const db = await openWallpaperDb();
    const blob = await new Promise<Blob | null>((resolve) => {
      const tx = db.transaction(WALLPAPER_STORE, 'readonly');
      const req = tx.objectStore(WALLPAPER_STORE).get(WALLPAPER_KEY);
      req.onsuccess = () => resolve(req.result instanceof Blob ? req.result : null);
      req.onerror = () => resolve(null);
    });
    db.close();
    if (blob) {
      cachedWallpaperBlob = blob;
      cachedWallpaperUrl = URL.createObjectURL(blob);
      return cachedWallpaperUrl;
    }
  } catch {
    // ignore
  }
  return null;
}

async function clearWallpaperBlobLocal(): Promise<void> {
  if (cachedWallpaperUrl) {
    try {
      URL.revokeObjectURL(cachedWallpaperUrl);
    } catch {
      // ignore
    }
  }
  cachedWallpaperUrl = null;
  cachedWallpaperBlob = null;
  try {
    const db = await openWallpaperDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(WALLPAPER_STORE, 'readwrite');
      tx.objectStore(WALLPAPER_STORE).delete(WALLPAPER_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
    db.close();
  } catch {
    // ignore
  }
}

function sniffImageMime(bytes: Uint8Array, fallback: string): string {
  if (bytes.length >= 6) {
    if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) return 'image/gif';
    if (bytes[0] === 0xff && bytes[1] === 0xd8) return 'image/jpeg';
    if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png';
    if (
      bytes.length >= 12 &&
      bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
      bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
    ) {
      return 'image/webp';
    }
  }
  const f = (fallback || '').toLowerCase().trim();
  return f.startsWith('image/') ? f : 'image/jpeg';
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

async function applyWallpaperFile(file: File): Promise<void> {
  const ab = await file.arrayBuffer();
  const bytes = new Uint8Array(ab);
  const mime = sniffImageMime(bytes, file.type);
  const blob = new Blob([bytes], { type: mime });
  await saveWallpaperBlobLocal(blob);
  setLockScreenPrefs({
    backgroundMode: 'wallpaper',
    wallpaperName: file.name || (mime === 'image/gif' ? 'wallpaper.gif' : 'wallpaper.jpg'),
    wallpaperMime: mime,
  });
  const p = getLockPlugin();
  if (p?.setLockScreenWallpaper) {
    // Cap at 6 MB so low-RAM Android Go won't run out of memory
    if (bytes.byteLength <= 6 * 1024 * 1024) {
      try {
        await p.setLockScreenWallpaper({
          base64: bytesToBase64(bytes),
          mimeType: mime,
          name: file.name || 'wallpaper',
        });
      } catch {
        // ignore native mirror error
      }
    } else {
      hostBridge?.onToast?.('Wallpaper saved locally (over 6 MB, skipped Android lock-screen copy)');
    }
  }
}

async function drainPendingPlaylistAdds(): Promise<void> {
  const p = getLockPlugin();
  if (!p?.consumePendingLockScreenPlaylistAdds || !hostBridge) return;
  try {
    const res = await p.consumePendingLockScreenPlaylistAdds();
    const items = res?.items;
    if (Array.isArray(items) && items.length > 0) {
      for (const it of items) {
        if (it && it.playlistId && it.trackId) {
          hostBridge.onAddTrackToPlaylist(it.playlistId, it.trackId);
        }
      }
      hostBridge.onToast?.(`Added ${items.length} song${items.length === 1 ? '' : 's'} from Lock-Screen`);
    }
  } catch {
    // ignore
  }
}

export function syncLockScreenHost(bridge: LockScreenHostBridge): void {
  hostBridge = bridge;
  const prefs = getLockScreenPrefs();
  pushPrefsToNative(prefs);

  const p = getLockPlugin();
  if (p) {
    const cur = bridge.getCurrentTrack();
    const lyr = cur?.lyrics || '';
    const lKey = `${cur?.id || ''}:${lyr.length}:${lyr.slice(0, 24)}`;
    if (p.setLockScreenLyrics && lKey !== lastSyncedLyricsKey) {
      lastSyncedLyricsKey = lKey;
      void p.setLockScreenLyrics({ trackId: cur?.id || '', lyrics: lyr }).catch(() => {
        // ignore
      });
    }
    const pls = bridge.getPlaylists().map((x) => ({ id: x.id, name: x.name }));
    const pKey = JSON.stringify(pls);
    if (p.syncPlaylistsForLockScreen && pKey !== lastSyncedPlaylistsKey) {
      lastSyncedPlaylistsKey = pKey;
      void p.syncPlaylistsForLockScreen({ playlists: pls }).catch(() => {
        // ignore
      });
    }
    void drainPendingPlaylistAdds();
  }
}

async function requestWakeLock(): Promise<void> {
  try {
    if (activeWakeLock) return;
    const nav = navigator as unknown as {
      wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> };
    };
    if (nav?.wakeLock?.request) {
      activeWakeLock = await nav.wakeLock.request('screen');
    }
  } catch {
    // ignore unsupported or blocked wake lock
  }
}

async function releaseWakeLock(): Promise<void> {
  if (!activeWakeLock) return;
  try {
    await activeWakeLock.release();
  } catch {
    // ignore
  }
  activeWakeLock = null;
}

function fmtTime(sec: number): string {
  const s = Math.max(0, Math.floor(Number.isFinite(sec) ? sec : 0));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, '0')}`;
}

function fmtRemaining(pos: number, dur: number): string {
  const rem = Math.max(0, Math.floor((Number.isFinite(dur) ? dur : 0) - (Number.isFinite(pos) ? pos : 0)));
  return `-${fmtTime(rem)}`;
}

function fmtClockParts(d: Date): { time: string; date: string } {
  const h = d.getHours();
  const h12 = h % 12 || 12;
  const min = String(d.getMinutes()).padStart(2, '0');
  const ampm = h >= 12 ? 'PM' : 'AM';
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  return {
    time: `${h12}:${min} ${ampm}`,
    date: `${months[d.getMonth()]} ${d.getDate()}, ${days[d.getDay()]}`,
  };
}

function injectStyles(): void {
  if (stylesInjected || typeof document === 'undefined') return;
  stylesInjected = true;
  const st = document.createElement('style');
  st.id = 'nexus-lock-screen-styles';
  st.textContent = `
    .nxls-card {
      border-radius: 16px;
      border: 1px solid rgba(255, 255, 255, 0.1);
      background: rgba(18, 20, 26, 0.85);
      padding: 12px 14px;
      margin-top: 10px;
      display: flex;
      flex-direction: column;
      gap: 10px;
    }
    .nxls-card-top {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
    }
    .nxls-card-title {
      font-size: 13px;
      font-weight: 600;
      color: #f4f4f5;
      line-height: 1.25;
    }
    .nxls-card-sub {
      font-size: 11px;
      color: #a1a1aa;
      margin-top: 2px;
      line-height: 1.3;
    }
    .nxls-card-actions {
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .nxls-btn {
      flex: 1;
      min-height: 36px;
      border-radius: 10px;
      border: 1px solid rgba(255, 255, 255, 0.14);
      background: rgba(255, 255, 255, 0.06);
      color: #f4f4f5;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
      padding: 0 12px;
    }
    .nxls-btn:active { transform: scale(0.98); }
    .nxls-btn-accent {
      background: rgba(124, 58, 237, 0.25);
      border-color: rgba(167, 139, 250, 0.55);
      color: #ede9fe;
    }
    .nxls-switch {
      position: relative;
      width: 44px;
      height: 24px;
      border-radius: 999px;
      background: #3f3f46;
      border: none;
      cursor: pointer;
      padding: 0;
      flex-shrink: 0;
      transition: background 0.18s ease;
    }
    .nxls-switch[data-on="true"] {
      background: #7c3aed;
    }
    .nxls-switch::after {
      content: '';
      position: absolute;
      top: 3px;
      left: 3px;
      width: 18px;
      height: 18px;
      border-radius: 50%;
      background: #ffffff;
      transition: transform 0.18s ease;
    }
    .nxls-switch[data-on="true"]::after {
      transform: translateX(20px);
    }

    /* Settings Dialog */
    .nxls-modal-backdrop {
      position: fixed;
      inset: 0;
      z-index: 99990;
      background: rgba(0, 0, 0, 0.72);
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 16px;
      box-sizing: border-box;
    }
    .nxls-modal {
      width: 100%;
      max-width: 420px;
      max-height: min(90vh, 760px);
      overflow-y: auto;
      background: #232326;
      color: #f4f4f5;
      border-radius: 18px;
      border: 1px solid rgba(255, 255, 255, 0.1);
      padding: 20px;
      box-sizing: border-box;
      box-shadow: 0 24px 64px rgba(0, 0, 0, 0.65);
      font-family: system-ui, -apple-system, sans-serif;
    }
    .nxls-desc {
      font-size: 13px;
      color: #e4e4e7;
      line-height: 1.45;
      margin: 0 0 10px;
    }
    .nxls-note {
      font-size: 12px;
      color: #a1a1aa;
      line-height: 1.4;
      margin: 0 0 16px;
    }
    .nxls-main-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      margin-bottom: 18px;
    }
    .nxls-main-label {
      font-size: 16px;
      font-weight: 700;
      color: #ffffff;
    }
    .nxls-section-label {
      font-size: 13px;
      color: #a1a1aa;
      margin-bottom: 8px;
    }
    .nxls-radio-group {
      display: flex;
      flex-direction: column;
      gap: 10px;
      padding-left: 8px;
      margin-bottom: 14px;
    }
    .nxls-radio-row {
      display: flex;
      align-items: center;
      gap: 12px;
      font-size: 15px;
      color: #f4f4f5;
      cursor: pointer;
    }
    .nxls-radio-row input {
      width: 18px;
      height: 18px;
      accent-color: #7c3aed;
      cursor: pointer;
    }
    .nxls-wp-row {
      display: flex;
      align-items: center;
      gap: 10px;
      margin: 0 0 18px;
      flex-wrap: wrap;
    }
    .nxls-wp-btn {
      min-height: 38px;
      padding: 0 16px;
      border-radius: 6px;
      border: 1px solid rgba(255, 255, 255, 0.22);
      background: transparent;
      color: #a78bfa;
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
    }
    .nxls-wp-thumb {
      width: 38px;
      height: 38px;
      border-radius: 6px;
      object-fit: cover;
      border: 1px solid rgba(255, 255, 255, 0.2);
    }
    .nxls-wp-name {
      font-size: 11px;
      color: #a1a1aa;
      max-width: 140px;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .nxls-check-list {
      display: flex;
      flex-direction: column;
      gap: 14px;
    }
    .nxls-check-row {
      display: flex;
      align-items: flex-start;
      gap: 12px;
      cursor: pointer;
      font-size: 14px;
      color: #f4f4f5;
      line-height: 1.35;
    }
    .nxls-check-row[data-disabled="true"] {
      opacity: 0.42;
      cursor: not-allowed;
    }
    .nxls-check-row input {
      width: 18px;
      height: 18px;
      margin-top: 2px;
      accent-color: #7c3aed;
      flex-shrink: 0;
      cursor: inherit;
    }
    .nxls-check-help {
      display: block;
      font-size: 12px;
      color: #a1a1aa;
      line-height: 1.35;
      margin-top: 4px;
    }
    .nxls-divider {
      height: 1px;
      background: rgba(255, 255, 255, 0.14);
      margin: 16px 0;
    }
    .nxls-modal-footer {
      display: flex;
      gap: 10px;
      margin-top: 20px;
      padding-top: 14px;
      border-top: 1px solid rgba(255, 255, 255, 0.1);
    }

    /* Fullscreen Lock-Screen Overlay */
    .nxls-screen {
      position: fixed;
      inset: 0;
      z-index: 99999;
      background: #000000;
      color: #ffffff;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      overflow: hidden;
      user-select: none;
      touch-action: pan-x;
      font-family: system-ui, -apple-system, sans-serif;
      padding: calc(env(safe-area-inset-top, 12px) + 12px) 20px calc(env(safe-area-inset-bottom, 12px) + 18px);
      box-sizing: border-box;
    }
    .nxls-bg-img {
      position: absolute;
      inset: 0;
      width: 100%;
      height: 100%;
      object-fit: cover;
      pointer-events: none;
      z-index: 0;
    }
    .nxls-bg-scrim {
      position: absolute;
      inset: 0;
      background: linear-gradient(180deg, rgba(0,0,0,0.52) 0%, rgba(0,0,0,0.34) 40%, rgba(0,0,0,0.72) 82%, rgba(0,0,0,0.88) 100%);
      pointer-events: none;
      z-index: 1;
    }
    .nxls-layer {
      position: relative;
      z-index: 2;
    }
    .nxls-top {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 12px;
    }
    .nxls-icon-btn {
      width: 44px;
      height: 44px;
      border-radius: 50%;
      border: none;
      background: transparent;
      color: rgba(255, 255, 255, 0.9);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      padding: 0;
      flex-shrink: 0;
    }
    .nxls-icon-btn:active {
      background: rgba(255, 255, 255, 0.16);
    }
    .nxls-clock-wrap {
      text-align: center;
      flex: 1;
    }
    .nxls-clock {
      font-size: clamp(32px, 8.5vw, 44px);
      font-weight: 300;
      letter-spacing: 0.01em;
      color: rgba(255, 255, 255, 0.95);
      line-height: 1.05;
    }
    .nxls-date {
      font-size: 14px;
      color: rgba(255, 255, 255, 0.78);
      margin-top: 8px;
    }
    .nxls-bottom-stack {
      display: flex;
      flex-direction: column;
      gap: 18px;
      margin-top: auto;
      padding-bottom: 18px;
    }
    .nxls-title {
      font-size: clamp(19px, 5vw, 24px);
      font-weight: 700;
      text-align: center;
      color: #ffffff;
      padding: 0 12px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      text-shadow: 0 2px 12px rgba(0, 0, 0, 0.65);
    }
    .nxls-meta-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      margin-top: -8px;
    }
    .nxls-meta-center {
      flex: 1;
      min-width: 0;
      text-align: center;
    }
    .nxls-artist {
      font-size: 14px;
      color: rgba(255, 255, 255, 0.85);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .nxls-album {
      font-size: 13px;
      color: rgba(255, 255, 255, 0.68);
      margin-top: 2px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .nxls-seek-row {
      display: flex;
      align-items: center;
      gap: 12px;
    }
    .nxls-time {
      font-size: 12px;
      font-variant-numeric: tabular-nums;
      color: rgba(255, 255, 255, 0.85);
      min-width: 38px;
      text-align: center;
    }
    .nxls-slider {
      flex: 1;
      accent-color: #ffffff;
      height: 4px;
      cursor: pointer;
    }
    .nxls-controls {
      display: flex;
      align-items: center;
      justify-content: space-around;
      padding: 6px 4px;
    }
    .nxls-play-btn {
      width: 60px;
      height: 60px;
      border-radius: 50%;
      border: none;
      background: rgba(255, 255, 255, 0.08);
      color: #ffffff;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
    }
    .nxls-play-btn:active {
      background: rgba(255, 255, 255, 0.22);
    }
    .nxls-footer {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 0 8px;
      margin-top: 6px;
    }
    .nxls-brand {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      font-size: 12px;
      color: rgba(255, 255, 255, 0.72);
      font-weight: 500;
    }
    .nxls-sheet {
      position: absolute;
      inset: 0;
      z-index: 5;
      background: rgba(12, 12, 16, 0.94);
      display: flex;
      flex-direction: column;
      padding: calc(env(safe-area-inset-top, 12px) + 12px) 18px calc(env(safe-area-inset-bottom, 12px) + 18px);
      box-sizing: border-box;
    }
    .nxls-sheet-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding-bottom: 12px;
      border-bottom: 1px solid rgba(255, 255, 255, 0.12);
      margin-bottom: 10px;
    }
    .nxls-sheet-title {
      font-size: 16px;
      font-weight: 700;
      color: #ffffff;
    }
    .nxls-sheet-body {
      flex: 1;
      overflow-y: auto;
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .nxls-queue-item {
      display: flex;
      flex-direction: column;
      align-items: flex-start;
      text-align: left;
      border: 1px solid transparent;
      background: rgba(255, 255, 255, 0.04);
      border-radius: 10px;
      padding: 10px 12px;
      color: #f4f4f5;
      cursor: pointer;
    }
    .nxls-queue-item[data-active="true"] {
      border-color: rgba(167, 139, 250, 0.6);
      background: rgba(124, 58, 237, 0.18);
    }
    .nxls-lyrics-text {
      white-space: pre-wrap;
      font-size: 15px;
      line-height: 1.75;
      color: rgba(255, 255, 255, 0.92);
      padding: 6px 2px 32px;
    }
    .nxls-pl-input-row {
      display: flex;
      gap: 8px;
      margin-bottom: 12px;
    }
    .nxls-pl-input {
      flex: 1;
      min-height: 38px;
      border-radius: 8px;
      border: 1px solid rgba(255, 255, 255, 0.2);
      background: rgba(255, 255, 255, 0.08);
      color: #fff;
      padding: 0 12px;
      font-size: 13px;
    }
  `;
  document.head.appendChild(st);
}

function svgIcon(pathMarkup: string, size = 24, filled = false): string {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="${filled ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${pathMarkup}</svg>`;
}

const ICONS = {
  queue: svgIcon('<path d="M21 15V6"/><path d="M18.5 18a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z"/><path d="M12 12H3"/><path d="M16 6H3"/><path d="M12 18H3"/>', 24),
  lyrics: svgIcon('<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 9h10"/><path d="M7 13h6"/><path d="M7 17h4"/>', 24),
  rew: svgIcon('<polygon points="11 19 2 12 11 5 11 19"/><polygon points="22 19 13 12 22 5 22 19"/>', 22, true),
  ff: svgIcon('<polygon points="13 19 22 12 13 5 13 19"/><polygon points="2 19 11 12 2 5 2 19"/>', 22, true),
  heart: svgIcon('<path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/>', 24, false),
  heartFill: svgIcon('<path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/>', 24, true),
  prev: svgIcon('<polygon points="19 20 9 12 19 4 19 20"/><line x1="5" y1="19" x2="5" y2="5"/>', 26, true),
  next: svgIcon('<polygon points="5 4 15 12 5 20 5 4"/><line x1="19" y1="5" x2="19" y2="19"/>', 26, true),
  play: svgIcon('<polygon points="6 4 20 12 6 20 6 4"/>', 34, true),
  pause: svgIcon('<rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/>', 34, true),
  playlistAdd: svgIcon('<path d="M11 12H3"/><path d="M16 6H3"/><path d="M16 18H3"/><path d="M18 9v6"/><path d="M21 12h-6"/>', 24),
  close: svgIcon('<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>', 24),
  lock: svgIcon('<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>', 22, true),
  brandPlay: svgIcon('<polygon points="5 3 19 12 5 21 5 3"/>', 13, true),
};

export function closeLockScreenOverlay(): void {
  if (activeClockTimer !== null) {
    window.clearInterval(activeClockTimer);
    activeClockTimer = null;
  }
  if (activeStateTimer !== null) {
    window.clearInterval(activeStateTimer);
    activeStateTimer = null;
  }
  if (activeOverlay) {
    activeOverlay.remove();
    activeOverlay = null;
  }
  void releaseWakeLock();
}

export async function openLockScreenPreview(): Promise<void> {
  // On Android APK, show the real native LockScreenActivity so the user tests exact phone behavior.
  const p = getLockPlugin();
  if (p?.openNativeLockScreenPreview) {
    try {
      const res = await p.openNativeLockScreenPreview();
      if (res?.opened) return;
    } catch {
      // fall through to web overlay preview
    }
  }
  await openLockScreenOverlay();
}

export async function openLockScreenOverlay(): Promise<void> {
  injectStyles();
  closeLockScreenOverlay();

  const prefs = getLockScreenPrefs();
  const wpUrl = prefs.backgroundMode === 'wallpaper' ? await loadWallpaperUrl() : null;

  const screen = document.createElement('div');
  screen.className = 'nxls-screen';
  screen.setAttribute('role', 'dialog');
  screen.setAttribute('aria-label', 'NEXUS #1 Lock-Screen');

  const bgImg = document.createElement('img');
  bgImg.className = 'nxls-bg-img';
  bgImg.alt = '';
  bgImg.decoding = 'auto';
  bgImg.referrerPolicy = 'no-referrer';
  screen.appendChild(bgImg);

  const scrim = document.createElement('div');
  scrim.className = 'nxls-bg-scrim';
  screen.appendChild(scrim);

  // Top bar
  const top = document.createElement('div');
  top.className = 'nxls-layer nxls-top';

  const queueBtn = document.createElement('button');
  queueBtn.type = 'button';
  queueBtn.className = 'nxls-icon-btn';
  queueBtn.setAttribute('aria-label', 'Currently playing queue');
  queueBtn.innerHTML = ICONS.queue;

  const clockWrap = document.createElement('div');
  clockWrap.className = 'nxls-clock-wrap';
  const clockEl = document.createElement('div');
  clockEl.className = 'nxls-clock';
  const dateEl = document.createElement('div');
  dateEl.className = 'nxls-date';
  clockWrap.append(clockEl, dateEl);

  const lyricsBtn = document.createElement('button');
  lyricsBtn.type = 'button';
  lyricsBtn.className = 'nxls-icon-btn';
  lyricsBtn.setAttribute('aria-label', 'Lyrics');
  lyricsBtn.innerHTML = ICONS.lyrics;

  if (!prefs.showQueueAndLyrics) {
    queueBtn.style.visibility = 'hidden';
    lyricsBtn.style.visibility = 'hidden';
  }
  top.append(queueBtn, clockWrap, lyricsBtn);
  screen.appendChild(top);

  // Bottom stack
  const bottom = document.createElement('div');
  bottom.className = 'nxls-layer nxls-bottom-stack';

  const titleEl = document.createElement('div');
  titleEl.className = 'nxls-title';

  const metaRow = document.createElement('div');
  metaRow.className = 'nxls-meta-row';

  const rewBtn = document.createElement('button');
  rewBtn.type = 'button';
  rewBtn.className = 'nxls-icon-btn';
  rewBtn.setAttribute('aria-label', 'Rewind 10 seconds');
  rewBtn.innerHTML = ICONS.rew;

  const metaCenter = document.createElement('div');
  metaCenter.className = 'nxls-meta-center';
  const artistEl = document.createElement('div');
  artistEl.className = 'nxls-artist';
  const albumEl = document.createElement('div');
  albumEl.className = 'nxls-album';
  metaCenter.append(artistEl, albumEl);

  const ffBtn = document.createElement('button');
  ffBtn.type = 'button';
  ffBtn.className = 'nxls-icon-btn';
  ffBtn.setAttribute('aria-label', 'Fast-forward 10 seconds');
  ffBtn.innerHTML = ICONS.ff;

  if (!prefs.showSeekButtons) {
    rewBtn.style.visibility = 'hidden';
    ffBtn.style.visibility = 'hidden';
  }
  metaRow.append(rewBtn, metaCenter, ffBtn);

  // Seek row
  const seekRow = document.createElement('div');
  seekRow.className = 'nxls-seek-row';
  const remEl = document.createElement('div');
  remEl.className = 'nxls-time';
  const slider = document.createElement('input');
  slider.type = 'range';
  slider.className = 'nxls-slider';
  slider.min = '0';
  slider.max = '100';
  slider.step = '0.5';
  slider.value = '0';
  const durEl = document.createElement('div');
  durEl.className = 'nxls-time';
  seekRow.append(remEl, slider, durEl);

  // Main controls row
  const controls = document.createElement('div');
  controls.className = 'nxls-controls';
  const favBtn = document.createElement('button');
  favBtn.type = 'button';
  favBtn.className = 'nxls-icon-btn';
  favBtn.setAttribute('aria-label', 'Favorite');

  const prevBtn = document.createElement('button');
  prevBtn.type = 'button';
  prevBtn.className = 'nxls-icon-btn';
  prevBtn.setAttribute('aria-label', 'Previous song');
  prevBtn.innerHTML = ICONS.prev;

  const playBtn = document.createElement('button');
  playBtn.type = 'button';
  playBtn.className = 'nxls-play-btn';
  playBtn.setAttribute('aria-label', 'Play or pause');

  const nextBtn = document.createElement('button');
  nextBtn.type = 'button';
  nextBtn.className = 'nxls-icon-btn';
  nextBtn.setAttribute('aria-label', 'Next song');
  nextBtn.innerHTML = ICONS.next;

  const rightBtn = document.createElement('button');
  rightBtn.type = 'button';
  rightBtn.className = 'nxls-icon-btn';

  controls.append(favBtn, prevBtn, playBtn, nextBtn, rightBtn);

  // Footer
  const footer = document.createElement('div');
  footer.className = 'nxls-footer';
  const lockBtn = document.createElement('button');
  lockBtn.type = 'button';
  lockBtn.className = 'nxls-icon-btn';
  lockBtn.setAttribute('aria-label', 'Close lock-screen');
  lockBtn.innerHTML = ICONS.lock;
  const brand = document.createElement('div');
  brand.className = 'nxls-brand';
  brand.innerHTML = `${ICONS.brandPlay}<span>#NEXUS #1</span>`;
  footer.append(lockBtn, brand);

  bottom.append(titleEl, metaRow, seekRow, controls, footer);
  screen.appendChild(bottom);

  let activeSheet: HTMLElement | null = null;
  let draggingSeek = false;

  const closeSheet = () => {
    if (activeSheet) {
      activeSheet.remove();
      activeSheet = null;
    }
    if (!prefs.keepScreenOnLockScreen) {
      void releaseWakeLock();
    }
  };

  const openSheet = (title: string, buildBody: (body: HTMLElement) => void, keepAwakeForLyrics = false) => {
    closeSheet();
    const sheet = document.createElement('div');
    sheet.className = 'nxls-sheet';
    const head = document.createElement('div');
    head.className = 'nxls-sheet-head';
    const t = document.createElement('div');
    t.className = 'nxls-sheet-title';
    t.textContent = title;
    const x = document.createElement('button');
    x.type = 'button';
    x.className = 'nxls-icon-btn';
    x.innerHTML = ICONS.close;
    x.onclick = closeSheet;
    head.append(t, x);

    const body = document.createElement('div');
    body.className = 'nxls-sheet-body';
    buildBody(body);
    sheet.append(head, body);
    screen.appendChild(sheet);
    activeSheet = sheet;

    if (keepAwakeForLyrics && prefs.keepScreenOnLyrics) {
      void requestWakeLock();
    }
  };

  const updateClock = () => {
    const parts = fmtClockParts(new Date());
    clockEl.textContent = parts.time;
    dateEl.textContent = parts.date;
  };

  let lastBgSrc = '';
  const updateState = () => {
    const track = hostBridge?.getCurrentTrack() || null;
    const pb = hostBridge?.getPlaybackState() || { playing: false, positionSec: 0, durationSec: 0 };
    const dur = pb.durationSec > 0 ? pb.durationSec : track?.durationSec || 0;
    const pos = Math.max(0, Math.min(dur > 0 ? dur : pb.positionSec, pb.positionSec));

    titleEl.textContent = track?.title || 'No song playing';
    artistEl.textContent = track?.artist || '<unknown>';
    albumEl.textContent = track?.album || 'NEXUS #1';
    favBtn.innerHTML = track?.isFavorite ? ICONS.heartFill : ICONS.heart;
    favBtn.style.color = track?.isFavorite ? '#f43f5e' : 'rgba(255,255,255,0.9)';
    playBtn.innerHTML = pb.playing ? ICONS.pause : ICONS.play;

    if (!draggingSeek) {
      slider.max = String(Math.max(1, dur));
      slider.value = String(pos);
      remEl.textContent = fmtRemaining(pos, dur);
      durEl.textContent = fmtTime(dur);
    }

    const showAdd = pb.playing && prefs.showAddToPlaylistWhenPlaying;
    rightBtn.innerHTML = showAdd ? ICONS.playlistAdd : ICONS.close;
    rightBtn.setAttribute('aria-label', showAdd ? 'Add to playlist' : 'Close lock-screen');
    rightBtn.dataset.mode = showAdd ? 'playlist' : 'close';

    // Background mode (only update src when it changes so animated GIFs keep playing smoothly!)
    let nextSrc = '';
    if (prefs.backgroundMode === 'amoled-black') {
      nextSrc = '';
      scrim.style.background = '#000000';
    } else if (prefs.backgroundMode === 'wallpaper' && wpUrl) {
      nextSrc = wpUrl;
      scrim.style.background =
        'linear-gradient(180deg, rgba(0,0,0,0.48) 0%, rgba(0,0,0,0.32) 40%, rgba(0,0,0,0.72) 82%, rgba(0,0,0,0.88) 100%)';
    } else if (track?.coverUrl) {
      nextSrc = track.coverUrl;
      scrim.style.background =
        'linear-gradient(180deg, rgba(0,0,0,0.52) 0%, rgba(0,0,0,0.36) 40%, rgba(0,0,0,0.74) 82%, rgba(0,0,0,0.88) 100%)';
    } else {
      nextSrc = '';
      scrim.style.background =
        'radial-gradient(circle at 50% 30%, #271a3a 0%, #09090d 72%, #000000 100%)';
    }
    if (nextSrc !== lastBgSrc) {
      lastBgSrc = nextSrc;
      if (nextSrc) {
        bgImg.src = nextSrc;
        bgImg.style.display = 'block';
      } else {
        bgImg.removeAttribute('src');
        bgImg.style.display = 'none';
      }
    }
  };

  rewBtn.onclick = () => {
    const pb = hostBridge?.getPlaybackState();
    if (pb) hostBridge?.onSeekTo(Math.max(0, pb.positionSec - 10));
    updateState();
  };
  ffBtn.onclick = () => {
    const pb = hostBridge?.getPlaybackState();
    const tr = hostBridge?.getCurrentTrack();
    const dur = (pb && pb.durationSec) || tr?.durationSec || 0;
    if (pb) hostBridge?.onSeekTo(dur > 0 ? Math.min(dur, pb.positionSec + 10) : pb.positionSec + 10);
    updateState();
  };
  slider.oninput = () => {
    draggingSeek = true;
    const v = Number(slider.value) || 0;
    const d = Number(slider.max) || 0;
    remEl.textContent = fmtRemaining(v, d);
  };
  slider.onchange = () => {
    draggingSeek = false;
    hostBridge?.onSeekTo(Number(slider.value) || 0);
    updateState();
  };
  favBtn.onclick = () => {
    const tr = hostBridge?.getCurrentTrack();
    if (tr?.id) hostBridge?.onToggleFavorite(tr.id);
    setTimeout(updateState, 80);
  };
  prevBtn.onclick = () => {
    hostBridge?.onPrev();
    setTimeout(updateState, 120);
  };
  nextBtn.onclick = () => {
    hostBridge?.onNext();
    setTimeout(updateState, 120);
  };
  playBtn.onclick = () => {
    hostBridge?.onTogglePlay();
    setTimeout(updateState, 80);
  };
  rightBtn.onclick = () => {
    if (rightBtn.dataset.mode === 'close') {
      closeLockScreenOverlay();
      return;
    }
    const tr = hostBridge?.getCurrentTrack();
    if (!tr?.id) return;
    openSheet('Add to playlist', (body) => {
      const row = document.createElement('div');
      row.className = 'nxls-pl-input-row';
      const inp = document.createElement('input');
      inp.className = 'nxls-pl-input';
      inp.placeholder = 'New playlist name...';
      const addBtn = document.createElement('button');
      addBtn.type = 'button';
      addBtn.className = 'nxls-btn nxls-btn-accent';
      addBtn.style.flex = '0 0 auto';
      addBtn.textContent = 'Create';
      addBtn.onclick = () => {
        const name = inp.value.trim();
        if (!name) return;
        hostBridge?.onCreatePlaylistWithTrack(name, tr.id);
        hostBridge?.onToast?.(`Added to "${name}"`);
        closeSheet();
      };
      row.append(inp, addBtn);
      body.appendChild(row);

      const pls = hostBridge?.getPlaylists() || [];
      if (pls.length === 0) {
        const empty = document.createElement('div');
        empty.style.cssText = 'color:#a1a1aa;font-size:13px;padding:12px 4px;';
        empty.textContent = 'No playlists yet. Create one above.';
        body.appendChild(empty);
      } else {
        for (const pl of pls) {
          const item = document.createElement('button');
          item.type = 'button';
          item.className = 'nxls-queue-item';
          const already = pl.trackIds.includes(tr.id);
          item.innerHTML = `<span style="font-size:14px;font-weight:600">${escapeHtml(pl.name)}</span><span style="font-size:11px;color:#a1a1aa">${pl.trackIds.length} songs${already ? ' · Already added' : ''}</span>`;
          item.onclick = () => {
            hostBridge?.onAddTrackToPlaylist(pl.id, tr.id);
            hostBridge?.onToast?.(`Added to "${pl.name}"`);
            closeSheet();
          };
          body.appendChild(item);
        }
      }
    });
  };

  queueBtn.onclick = () => {
    const queue = hostBridge?.getQueue() || [];
    const cur = hostBridge?.getCurrentTrack();
    openSheet('Currently playing queue', (body) => {
      if (queue.length === 0) {
        const empty = document.createElement('div');
        empty.style.cssText = 'color:#a1a1aa;font-size:13px;padding:12px 4px;';
        empty.textContent = 'Queue is empty.';
        body.appendChild(empty);
        return;
      }
      const qIds = queue.map((q) => q.id);
      for (const q of queue) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'nxls-queue-item';
        btn.dataset.active = String(cur?.id === q.id);
        btn.innerHTML = `<span style="font-size:14px;font-weight:600;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escapeHtml(q.title)}</span><span style="font-size:12px;color:#a1a1aa">${escapeHtml(q.artist || '<unknown>')} · ${fmtTime(q.durationSec)}</span>`;
        btn.onclick = () => {
          hostBridge?.onPlayTrack(q.id, qIds);
          closeSheet();
          setTimeout(updateState, 120);
        };
        body.appendChild(btn);
      }
    });
  };

  lyricsBtn.onclick = () => {
    const cur = hostBridge?.getCurrentTrack();
    openSheet(
      cur?.title ? `Lyrics — ${cur.title}` : 'Lyrics',
      (body) => {
        const txt = document.createElement('div');
        txt.className = 'nxls-lyrics-text';
        txt.textContent = cur?.lyrics?.trim() || 'No lyrics saved for this song yet.';
        body.appendChild(txt);
      },
      true,
    );
  };

  lockBtn.onclick = () => closeLockScreenOverlay();

  // Swipe up (next song) / swipe down (previous song)
  let touchStartY = 0;
  let touchStartX = 0;
  let trackingSwipe = false;
  screen.addEventListener('touchstart', (ev) => {
    if (!prefs.swipeTrackChange || activeSheet) return;
    if (ev.target === slider) return;
    const t = ev.touches[0];
    if (!t) return;
    touchStartY = t.clientY;
    touchStartX = t.clientX;
    trackingSwipe = true;
  }, { passive: true });
  screen.addEventListener('touchend', (ev) => {
    if (!trackingSwipe || !prefs.swipeTrackChange || activeSheet) return;
    trackingSwipe = false;
    const t = ev.changedTouches[0];
    if (!t) return;
    const dy = t.clientY - touchStartY;
    const dx = Math.abs(t.clientX - touchStartX);
    if (Math.abs(dy) >= 85 && Math.abs(dy) > dx * 1.4) {
      if (dy < 0) hostBridge?.onNext();
      else hostBridge?.onPrev();
      setTimeout(updateState, 120);
    }
  }, { passive: true });

  const onKeyDown = (ev: KeyboardEvent) => {
    if (!activeOverlay) {
      window.removeEventListener('keydown', onKeyDown);
      return;
    }
    if (ev.key === 'Escape') {
      if (activeSheet) closeSheet();
      else closeLockScreenOverlay();
    } else if (ev.key === ' ' && (ev.target as HTMLElement)?.tagName !== 'INPUT') {
      ev.preventDefault();
      hostBridge?.onTogglePlay();
      setTimeout(updateState, 80);
    } else if (ev.key === 'ArrowUp') {
      hostBridge?.onNext();
      setTimeout(updateState, 100);
    } else if (ev.key === 'ArrowDown') {
      hostBridge?.onPrev();
      setTimeout(updateState, 100);
    } else if (ev.key === 'ArrowLeft') {
      rewBtn.click();
    } else if (ev.key === 'ArrowRight') {
      ffBtn.click();
    }
  };
  window.addEventListener('keydown', onKeyDown);

  document.body.appendChild(screen);
  activeOverlay = screen;
  updateClock();
  updateState();

  activeClockTimer = window.setInterval(updateClock, 10000);
  activeStateTimer = window.setInterval(updateState, 500);

  if (prefs.keepScreenOnLockScreen) {
    void requestWakeLock();
  }
}

function escapeHtml(s: string): string {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function closeLockScreenSettingsModal(): void {
  if (activeSettingsModal) {
    activeSettingsModal.remove();
    activeSettingsModal = null;
  }
}

export function openLockScreenSettingsModal(): void {
  injectStyles();
  closeLockScreenSettingsModal();

  const backdrop = document.createElement('div');
  backdrop.className = 'nxls-modal-backdrop';
  backdrop.setAttribute('role', 'dialog');
  backdrop.setAttribute('aria-modal', 'true');
  backdrop.setAttribute('aria-label', 'NEXUS #1 Lock-Screen Settings');
  backdrop.addEventListener('click', (ev) => {
    if (ev.target === backdrop) closeLockScreenSettingsModal();
  });

  const modal = document.createElement('div');
  modal.className = 'nxls-modal';

  const fileInput = document.createElement('input');
  fileInput.type = 'file';
  fileInput.accept = 'image/gif,image/png,image/jpeg,image/webp';
  fileInput.style.display = 'none';

  const render = async () => {
    const prefs = getLockScreenPrefs();
    const wpUrl = await loadWallpaperUrl();
    modal.innerHTML = '';

    const desc = document.createElement('p');
    desc.className = 'nxls-desc';
    desc.textContent = 'NEXUS #1 Lock-Screen enables basic music controls above your default lock screen.';
    const note = document.createElement('p');
    note.className = 'nxls-note';
    note.textContent = "Note: Unlocking NEXUS #1 Lock-Screen doesn't unlock your default lock-screen.";

    const mainRow = document.createElement('div');
    mainRow.className = 'nxls-main-row';
    const mainLabel = document.createElement('span');
    mainLabel.className = 'nxls-main-label';
    mainLabel.textContent = 'NEXUS #1 Lock-Screen';
    const mainSwitch = document.createElement('button');
    mainSwitch.type = 'button';
    mainSwitch.className = 'nxls-switch';
    mainSwitch.dataset.on = String(prefs.enabled);
    mainSwitch.setAttribute('role', 'switch');
    mainSwitch.setAttribute('aria-checked', String(prefs.enabled));
    mainSwitch.onclick = () => {
      setLockScreenPrefs({ enabled: !getLockScreenPrefs().enabled });
      void render();
    };
    mainRow.append(mainLabel, mainSwitch);

    const bgLabel = document.createElement('div');
    bgLabel.className = 'nxls-section-label';
    bgLabel.textContent = 'Background';

    const radioGroup = document.createElement('div');
    radioGroup.className = 'nxls-radio-group';
    const modes: Array<{ value: LockScreenBackgroundMode; label: string }> = [
      { value: 'album-art', label: 'Album art' },
      { value: 'amoled-black', label: 'Black (AMOLED)' },
      { value: 'wallpaper', label: 'Wallpaper' },
    ];
    for (const m of modes) {
      const lbl = document.createElement('label');
      lbl.className = 'nxls-radio-row';
      const r = document.createElement('input');
      r.type = 'radio';
      r.name = 'nxls-bg-mode';
      r.value = m.value;
      r.checked = prefs.backgroundMode === m.value;
      r.onchange = () => {
        setLockScreenPrefs({ backgroundMode: m.value });
        void render();
      };
      const sp = document.createElement('span');
      sp.textContent = m.label;
      lbl.append(r, sp);
      radioGroup.appendChild(lbl);
    }

    const wpRow = document.createElement('div');
    wpRow.className = 'nxls-wp-row';
    const wpBtn = document.createElement('button');
    wpBtn.type = 'button';
    wpBtn.className = 'nxls-wp-btn';
    wpBtn.textContent = 'Wallpaper';
    wpBtn.onclick = () => fileInput.click();
    wpRow.appendChild(wpBtn);

    if (wpUrl) {
      const img = document.createElement('img');
      img.className = 'nxls-wp-thumb';
      img.src = wpUrl;
      img.alt = 'Selected lock-screen wallpaper';
      wpRow.appendChild(img);
      const name = document.createElement('span');
      name.className = 'nxls-wp-name';
      name.textContent = prefs.wallpaperName || 'Custom wallpaper';
      wpRow.appendChild(name);
      const clr = document.createElement('button');
      clr.type = 'button';
      clr.className = 'nxls-wp-btn';
      clr.style.color = '#f87171';
      clr.style.borderColor = 'rgba(248,113,113,0.35)';
      clr.textContent = 'Clear';
      clr.onclick = async () => {
        await clearWallpaperBlobLocal();
        const p = getLockPlugin();
        if (p?.clearLockScreenWallpaper) {
          await p.clearLockScreenWallpaper().catch(() => {});
        }
        setLockScreenPrefs({
          backgroundMode: prefs.backgroundMode === 'wallpaper' ? 'album-art' : prefs.backgroundMode,
          wallpaperName: undefined,
          wallpaperMime: undefined,
        });
        void render();
      };
      wpRow.appendChild(clr);
    }

    const checkList = document.createElement('div');
    checkList.className = 'nxls-check-list';

    const addCheck = (
      key: keyof LockScreenPrefs,
      label: string,
      help?: string,
      disabled = false,
    ) => {
      const lbl = document.createElement('label');
      lbl.className = 'nxls-check-row';
      lbl.dataset.disabled = String(disabled);
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = Boolean(prefs[key]);
      cb.disabled = disabled;
      cb.onchange = () => {
        setLockScreenPrefs({ [key]: cb.checked } as Partial<LockScreenPrefs>);
        void render();
      };
      const wrap = document.createElement('span');
      wrap.textContent = label;
      if (help) {
        const h = document.createElement('span');
        h.className = 'nxls-check-help';
        h.textContent = help;
        wrap.appendChild(h);
      }
      lbl.append(cb, wrap);
      checkList.appendChild(lbl);
    };

    addCheck('swipeTrackChange', 'Swipe-up for next song and swipe-down for previous song');
    addCheck('showQueueAndLyrics', 'Show currently playing queue and Lyrics');
    addCheck('showSeekButtons', 'Fast-forward and rewind buttons');
    addCheck('showAddToPlaylistWhenPlaying', 'Show "Add to playlists" instead of "Close button" when music is playing');
    addCheck('hideIfPausedOver1Min', "Don't show Lock-Screen if audio is paused for more than 1 minute.");
    addCheck(
      'hideIfAlreadyUnlocked',
      "Don't show Lock-Screen if device is already unlocked when display is turned on.",
      "(If device is unlocked with fingerprint or face-unlock, Or when you haven't set any system lockscreen at all; then in such cases your device is already unlocked when display is turned on. Enable this setting if you don't want to see the lockscreen in such cases.)",
    );

    const div = document.createElement('div');
    div.className = 'nxls-divider';

    const keepList = document.createElement('div');
    keepList.className = 'nxls-check-list';
    const addKeep = (key: 'keepScreenOnLockScreen' | 'keepScreenOnLyrics', label: string, disabled = false) => {
      const lbl = document.createElement('label');
      lbl.className = 'nxls-check-row';
      lbl.dataset.disabled = String(disabled);
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = Boolean(prefs[key]);
      cb.disabled = disabled;
      cb.onchange = () => {
        setLockScreenPrefs({ [key]: cb.checked });
        void render();
      };
      const sp = document.createElement('span');
      sp.textContent = label;
      lbl.append(cb, sp);
      keepList.appendChild(lbl);
    };
    addKeep('keepScreenOnLockScreen', 'Keep screen on, when Lock-Screen is being shown');
    addKeep('keepScreenOnLyrics', 'Keep screen on, when lyrics are being shown', !prefs.showQueueAndLyrics);

    const footer = document.createElement('div');
    footer.className = 'nxls-modal-footer';
    const previewBtn = document.createElement('button');
    previewBtn.type = 'button';
    previewBtn.className = 'nxls-btn nxls-btn-accent';
    previewBtn.textContent = 'Preview Lock-Screen';
    previewBtn.onclick = () => {
      closeLockScreenSettingsModal();
      void openLockScreenPreview();
    };
    const doneBtn = document.createElement('button');
    doneBtn.type = 'button';
    doneBtn.className = 'nxls-btn';
    doneBtn.textContent = 'Done';
    doneBtn.onclick = () => closeLockScreenSettingsModal();
    footer.append(previewBtn, doneBtn);

    modal.append(desc, note, mainRow, bgLabel, radioGroup, wpRow, checkList, div, keepList, footer, fileInput);
  };

  fileInput.onchange = async () => {
    const file = fileInput.files?.[0];
    fileInput.value = '';
    if (!file) return;
    await applyWallpaperFile(file);
    hostBridge?.onToast?.(`Lock-Screen wallpaper set to "${file.name}"`);
    void render();
  };

  backdrop.appendChild(modal);
  document.body.appendChild(backdrop);
  activeSettingsModal = backdrop;
  void render();
}

function renderCardInto(host: HTMLElement): void {
  injectStyles();
  const prefs = getLockScreenPrefs();
  const modeLabel =
    prefs.backgroundMode === 'amoled-black'
      ? 'Black (AMOLED)'
      : prefs.backgroundMode === 'wallpaper'
        ? 'Wallpaper'
        : 'Album art';

  host.innerHTML = '';
  const card = document.createElement('div');
  card.className = 'nxls-card';

  const top = document.createElement('div');
  top.className = 'nxls-card-top';
  const info = document.createElement('div');
  const title = document.createElement('div');
  title.className = 'nxls-card-title';
  title.textContent = 'NEXUS #1 Lock-Screen';
  const sub = document.createElement('div');
  sub.className = 'nxls-card-sub';
  sub.textContent = prefs.enabled
    ? `On · ${modeLabel}${prefs.swipeTrackChange ? ' · Swipe tracks' : ''}`
    : 'Off · Music controls above your system lock-screen';
  info.append(title, sub);

  const sw = document.createElement('button');
  sw.type = 'button';
  sw.className = 'nxls-switch';
  sw.dataset.on = String(prefs.enabled);
  sw.setAttribute('role', 'switch');
  sw.setAttribute('aria-checked', String(prefs.enabled));
  sw.onclick = () => {
    const next = setLockScreenPrefs({ enabled: !getLockScreenPrefs().enabled });
    hostBridge?.onToast?.(
      next.enabled ? 'NEXUS #1 Lock-Screen enabled' : 'NEXUS #1 Lock-Screen disabled',
    );
  };
  top.append(info, sw);

  const actions = document.createElement('div');
  actions.className = 'nxls-card-actions';
  const cfgBtn = document.createElement('button');
  cfgBtn.type = 'button';
  cfgBtn.className = 'nxls-btn';
  cfgBtn.textContent = 'Settings';
  cfgBtn.onclick = () => openLockScreenSettingsModal();

  const prevBtn = document.createElement('button');
  prevBtn.type = 'button';
  prevBtn.className = 'nxls-btn nxls-btn-accent';
  prevBtn.textContent = 'Preview';
  prevBtn.onclick = () => void openLockScreenPreview();
  actions.append(cfgBtn, prevBtn);

  card.append(top, actions);
  host.appendChild(card);
}

function refreshMountedCards(): void {
  for (const host of Array.from(mountedCardHosts)) {
    if (!host.isConnected) {
      mountedCardHosts.delete(host);
      continue;
    }
    renderCardInto(host);
  }
}

export function mountLockScreenSettingsCard(host: HTMLElement | null): void {
  if (!host) return;
  mountedCardHosts.add(host);
  renderCardInto(host);
}
