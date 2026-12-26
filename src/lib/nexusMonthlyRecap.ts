/**
 * Monthly Listening Recap & End-of-Month Reminder for NEXUS #1.
 * Tracks per-month:
 *   - Total time spent in the player (appSeconds)
 *   - Total time spent listening to songs (songSeconds)
 *   - Time spent per folder (folderSeconds) -> highlights top folder
 *   - Number of added songs during the month (addedSongIds)
 *   - Top songs listened to during the month (trackSeconds)
 *
 * Triggers a real reminder at the end of every month (last day of the month,
 * or on the first open of the next month if the last day was missed) via:
 *   - Android native notification (nexus_monthly_recap channel)
 *   - Electron PC notification
 *   - Browser Web Notification (when granted)
 *   - Persistent dismissible in-app recap banner with a "View Recap" button
 */

export const MONTHLY_RECAP_KEY = 'nexus_monthly_recap_v1';
const BANNER_ID = 'nexus-monthly-recap-banner';
const MODAL_ID = 'nexus-monthly-recap-modal';
const STYLE_ID = 'nexus-monthly-recap-styles';
const TICK_INTERVAL_MS = 5000;
const CHECK_INTERVAL_MS = 30 * 60 * 1000; // check every 30 min while open
const MAX_DELTA_SEC = 30; // guard against device sleep jumps inflating totals

export interface MonthlyBucket {
  monthKey: string; // YYYY-MM
  appSeconds: number;
  songSeconds: number;
  folderSeconds: Record<string, number>;
  trackSeconds: Record<string, number>;
  trackLabels: Record<string, string>;
  addedSongIds: string[];
}

export interface MonthlyRecapStore {
  enabled: boolean;
  lastNotifiedMonth: string; // YYYY-MM already reminded
  lastRemindedAt: number;
  baselineInitialized: boolean;
  knownSongIds: string[];
  months: Record<string, MonthlyBucket>;
}

export interface MonthlyRecapTrackRef {
  id: string;
  title: string;
  artist?: string;
  folderPath?: string;
  addedAt?: number;
}

export interface MonthlyRecapHostBridge {
  getCurrentTrack: () => MonthlyRecapTrackRef | null;
  isPlaying: () => boolean;
  getAudioEntries: () => MonthlyRecapTrackRef[];
  onToast?: (msg: string) => void;
}

interface MediaNotificationRecapPlugin {
  showMonthlyRecapNotification?: (opts: { title: string; body: string; monthKey?: string }) => Promise<{ shown?: boolean }>;
}

let cachedStore: MonthlyRecapStore | null = null;
let hostBridge: MonthlyRecapHostBridge | null = null;
let tickTimer: number | null = null;
let checkTimer: number | null = null;
let lastTickAt = 0;
let dirtySinceSave = false;
let saveTicks = 0;
let stylesInjected = false;
const mountedHosts = new Set<HTMLElement>();

function getRecapPlugin(): MediaNotificationRecapPlugin | null {
  if (typeof window === 'undefined') return null;
  try {
    const cap = (window as unknown as {
      Capacitor?: {
        isNativePlatform?: () => boolean;
        Plugins?: { MediaNotification?: MediaNotificationRecapPlugin };
      };
    }).Capacitor;
    if (!cap?.Plugins?.MediaNotification) return null;
    if (typeof cap.isNativePlatform === 'function' && !cap.isNativePlatform()) return null;
    return cap.Plugins.MediaNotification;
  } catch {
    return null;
  }
}

export function getMonthKey(date: Date | number = new Date()): string {
  const d = date instanceof Date ? date : new Date(date);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export function getPreviousMonthKey(date: Date | number = new Date()): string {
  const d = date instanceof Date ? new Date(date.getTime()) : new Date(date);
  d.setDate(1);
  d.setMonth(d.getMonth() - 1);
  return getMonthKey(d);
}

export function isLastDayOfMonth(date: Date | number = new Date()): boolean {
  const d = date instanceof Date ? new Date(date.getTime()) : new Date(date);
  const next = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1);
  return next.getDate() === 1;
}

export function formatMonthLabel(monthKey: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec(monthKey);
  if (!m) return monthKey;
  const names = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December',
  ];
  const idx = Math.max(0, Math.min(11, parseInt(m[2], 10) - 1));
  return `${names[idx]} ${m[1]}`;
}

export function formatDurationHours(seconds: number): string {
  const s = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  if (hrs === 0 && mins === 0) return s > 0 ? `${s}s` : '0m';
  if (hrs === 0) return `${mins}m`;
  if (mins === 0) return `${hrs} hour${hrs === 1 ? '' : 's'}`;
  return `${hrs}h ${mins}m`;
}

export function formatHoursDecimal(seconds: number): string {
  const hrs = Math.max(0, Number.isFinite(seconds) ? seconds : 0) / 3600;
  if (hrs === 0) return '0 hrs';
  if (hrs < 0.1) return `${Math.max(1, Math.round(seconds / 60))} min`;
  return `${hrs.toFixed(1)} hrs`;
}

function emptyBucket(monthKey: string): MonthlyBucket {
  return {
    monthKey,
    appSeconds: 0,
    songSeconds: 0,
    folderSeconds: {},
    trackSeconds: {},
    trackLabels: {},
    addedSongIds: [],
  };
}

function sanitizeStore(raw: unknown): MonthlyRecapStore {
  const s = (raw && typeof raw === 'object' ? raw : {}) as Partial<MonthlyRecapStore>;
  const months: Record<string, MonthlyBucket> = {};
  if (s.months && typeof s.months === 'object') {
    for (const [k, v] of Object.entries(s.months)) {
      if (!/^\d{4}-\d{2}$/.test(k) || !v || typeof v !== 'object') continue;
      const b = v as Partial<MonthlyBucket>;
      months[k] = {
        monthKey: k,
        appSeconds: typeof b.appSeconds === 'number' && Number.isFinite(b.appSeconds) ? Math.max(0, b.appSeconds) : 0,
        songSeconds: typeof b.songSeconds === 'number' && Number.isFinite(b.songSeconds) ? Math.max(0, b.songSeconds) : 0,
        folderSeconds: b.folderSeconds && typeof b.folderSeconds === 'object' ? { ...b.folderSeconds } : {},
        trackSeconds: b.trackSeconds && typeof b.trackSeconds === 'object' ? { ...b.trackSeconds } : {},
        trackLabels: b.trackLabels && typeof b.trackLabels === 'object' ? { ...b.trackLabels } : {},
        addedSongIds: Array.isArray(b.addedSongIds) ? b.addedSongIds.filter((x): x is string => typeof x === 'string') : [],
      };
    }
  }
  return {
    enabled: typeof s.enabled === 'boolean' ? s.enabled : true,
    lastNotifiedMonth: typeof s.lastNotifiedMonth === 'string' ? s.lastNotifiedMonth : '',
    lastRemindedAt: typeof s.lastRemindedAt === 'number' && Number.isFinite(s.lastRemindedAt) ? s.lastRemindedAt : 0,
    baselineInitialized: Boolean(s.baselineInitialized),
    knownSongIds: Array.isArray(s.knownSongIds)
      ? s.knownSongIds.filter((x): x is string => typeof x === 'string').slice(-5000)
      : [],
    months,
  };
}

function getStore(): MonthlyRecapStore {
  if (cachedStore) return cachedStore;
  if (typeof localStorage === 'undefined') {
    cachedStore = sanitizeStore(null);
    return cachedStore;
  }
  try {
    const raw = localStorage.getItem(MONTHLY_RECAP_KEY);
    cachedStore = raw ? sanitizeStore(JSON.parse(raw)) : sanitizeStore(null);
  } catch {
    cachedStore = sanitizeStore(null);
  }
  return cachedStore;
}

function saveStore(): void {
  if (!cachedStore || typeof localStorage === 'undefined') return;
  try {
    // Keep last 24 months so storage stays tiny on low-RAM phones
    const keys = Object.keys(cachedStore.months).sort();
    while (keys.length > 24) {
      const old = keys.shift();
      if (old) delete cachedStore.months[old];
    }
    if (cachedStore.knownSongIds.length > 5000) {
      cachedStore.knownSongIds = cachedStore.knownSongIds.slice(-5000);
    }
    localStorage.setItem(MONTHLY_RECAP_KEY, JSON.stringify(cachedStore));
    dirtySinceSave = false;
  } catch {
    // ignore storage errors
  }
}

function ensureBucket(store: MonthlyRecapStore, monthKey: string): MonthlyBucket {
  if (!store.months[monthKey]) {
    store.months[monthKey] = emptyBucket(monthKey);
  }
  return store.months[monthKey];
}

function normalizeFolderName(folderPath?: string): string {
  const clean = String(folderPath || '').trim().replace(/^\/+|\/+$/g, '');
  if (!clean) return 'Root / Main Library';
  const parts = clean.split('/').filter(Boolean);
  return parts.length > 0 ? parts[parts.length - 1] : clean;
}

export function getTopFolder(bucket: MonthlyBucket): { name: string; seconds: number; sharePct: number } | null {
  const entries = Object.entries(bucket.folderSeconds).filter(([, sec]) => sec > 0);
  if (entries.length === 0) return null;
  entries.sort((a, b) => b[1] - a[1]);
  const total = entries.reduce((sum, [, sec]) => sum + sec, 0);
  const [name, seconds] = entries[0];
  return {
    name,
    seconds,
    sharePct: total > 0 ? Math.round((seconds / total) * 100) : 0,
  };
}

export function getTopFolders(bucket: MonthlyBucket, limit = 6): Array<{ name: string; seconds: number; sharePct: number }> {
  const entries = Object.entries(bucket.folderSeconds).filter(([, sec]) => sec > 0);
  entries.sort((a, b) => b[1] - a[1]);
  const total = entries.reduce((sum, [, sec]) => sum + sec, 0);
  return entries.slice(0, limit).map(([name, seconds]) => ({
    name,
    seconds,
    sharePct: total > 0 ? Math.round((seconds / total) * 100) : 0,
  }));
}

export function getTopTracks(bucket: MonthlyBucket, limit = 5): Array<{ id: string; label: string; seconds: number }> {
  const entries = Object.entries(bucket.trackSeconds).filter(([, sec]) => sec > 0);
  entries.sort((a, b) => b[1] - a[1]);
  return entries.slice(0, limit).map(([id, seconds]) => ({
    id,
    label: bucket.trackLabels[id] || id,
    seconds,
  }));
}

export function getMonthlyRecapData(monthKey: string = getMonthKey()): MonthlyBucket {
  const store = getStore();
  return store.months[monthKey] ? { ...store.months[monthKey] } : emptyBucket(monthKey);
}

export function getAvailableMonths(): string[] {
  const store = getStore();
  const keys = new Set<string>([...Object.keys(store.months), getMonthKey()]);
  return Array.from(keys).sort();
}

export interface MonthlyTimeStatEntry {
  monthKey: string; // YYYY-MM
  year: number;
  monthIndex: number; // 0..11
  shortLabel: string; // Jan..Dec
  monthYearLabel: string; // Jan 2026
  fullLabel: string; // January 2026
  isCurrentMonth: boolean;
  appSeconds: number;
  songSeconds: number;
  totalSeconds: number;
  addedCount: number;
  topFolder: { name: string; seconds: number; sharePct: number } | null;
  topFolders: Array<{ name: string; seconds: number; sharePct: number }>;
  topTracks: Array<{ id: string; label: string; seconds: number }>;
  sharePct: number;
}

export interface TwelveMonthTimeSummary {
  mode: 'year' | 'rolling';
  year: number;
  rangeLabel: string;
  months: MonthlyTimeStatEntry[];
  totalAppSeconds: number;
  totalSongSeconds: number;
  totalSeconds: number;
  averageMonthlySeconds: number;
  totalAddedSongs: number;
  activeMonthsCount: number;
  peakMonth: MonthlyTimeStatEntry | null;
  currentMonthKey: string;
  availableYears: number[];
}

const SHORT_MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function getAvailableRecapYears(): number[] {
  const store = getStore();
  const curYear = new Date().getFullYear();
  const years = new Set<number>([curYear]);
  for (const key of Object.keys(store.months)) {
    const m = /^(\d{4})-\d{2}$/.exec(key);
    if (m) years.add(parseInt(m[1], 10));
  }
  return Array.from(years).sort((a, b) => a - b);
}

export function getTwelveMonthTimeStats(
  mode: 'year' | 'rolling' = 'year',
  targetYear?: number,
  now: Date | number = new Date(),
): TwelveMonthTimeSummary {
  const store = getStore();
  const d = now instanceof Date ? new Date(now.getTime()) : new Date(now);
  const currentMonthKey = getMonthKey(d);
  const currentYear = d.getFullYear();
  const availableYears = getAvailableRecapYears();
  const resolvedYear = typeof targetYear === 'number' && Number.isFinite(targetYear) ? Math.floor(targetYear) : currentYear;

  const monthKeys: string[] = [];
  if (mode === 'rolling') {
    const cursor = new Date(d.getFullYear(), d.getMonth() - 11, 1);
    for (let i = 0; i < 12; i++) {
      monthKeys.push(getMonthKey(cursor));
      cursor.setMonth(cursor.getMonth() + 1);
    }
  } else {
    for (let m = 1; m <= 12; m++) {
      monthKeys.push(`${resolvedYear}-${String(m).padStart(2, '0')}`);
    }
  }

  let totalAppSeconds = 0;
  let totalSongSeconds = 0;
  let totalSeconds = 0;
  let totalAddedSongs = 0;
  let activeMonthsCount = 0;

  const months: MonthlyTimeStatEntry[] = monthKeys.map((monthKey) => {
    const match = /^(\d{4})-(\d{2})$/.exec(monthKey);
    const yr = match ? parseInt(match[1], 10) : resolvedYear;
    const monthIndex = match ? Math.max(0, Math.min(11, parseInt(match[2], 10) - 1)) : 0;
    const shortLabel = SHORT_MONTH_NAMES[monthIndex];
    const bucket = store.months[monthKey] || emptyBucket(monthKey);
    const appSeconds = Math.max(0, Math.floor(bucket.appSeconds || 0));
    const songSeconds = Math.max(0, Math.floor(bucket.songSeconds || 0));
    const mTotal = Math.max(appSeconds, songSeconds);
    const addedCount = Array.isArray(bucket.addedSongIds) ? bucket.addedSongIds.length : 0;

    totalAppSeconds += appSeconds;
    totalSongSeconds += songSeconds;
    totalSeconds += mTotal;
    totalAddedSongs += addedCount;
    if (mTotal > 0 || addedCount > 0) activeMonthsCount++;

    return {
      monthKey,
      year: yr,
      monthIndex,
      shortLabel,
      monthYearLabel: `${shortLabel} ${yr}`,
      fullLabel: formatMonthLabel(monthKey),
      isCurrentMonth: monthKey === currentMonthKey,
      appSeconds,
      songSeconds,
      totalSeconds: mTotal,
      addedCount,
      topFolder: getTopFolder(bucket),
      topFolders: getTopFolders(bucket, 4),
      topTracks: getTopTracks(bucket, 4),
      sharePct: 0,
    };
  });

  let peakMonth: MonthlyTimeStatEntry | null = null;
  for (const m of months) {
    m.sharePct = totalSeconds > 0 ? Math.round((m.totalSeconds / totalSeconds) * 100) : 0;
    if (m.totalSeconds > 0 && (!peakMonth || m.totalSeconds > peakMonth.totalSeconds)) {
      peakMonth = m;
    }
  }

  const rangeLabel =
    mode === 'rolling' && months.length === 12
      ? `${months[0].monthYearLabel} – ${months[11].monthYearLabel}`
      : String(resolvedYear);

  return {
    mode,
    year: resolvedYear,
    rangeLabel,
    months,
    totalAppSeconds,
    totalSongSeconds,
    totalSeconds,
    averageMonthlySeconds: Math.round(totalSeconds / 12),
    totalAddedSongs,
    activeMonthsCount,
    peakMonth,
    currentMonthKey,
    availableYears,
  };
}

export function getMonthlyRecapEnabled(): boolean {
  return getStore().enabled;
}

export function setMonthlyRecapEnabled(enabled: boolean): boolean {
  const store = getStore();
  store.enabled = Boolean(enabled);
  saveStore();
  refreshMountedCards();
  return store.enabled;
}

export function reloadMonthlyRecapCache(): void {
  cachedStore = null;
  getStore();
  refreshMountedCards();
}

/**
 * Determines which month (if any) is due for an end-of-month reminder right now.
 * - On the last day of a month (e.g. Dec 31), reminds for the current month.
 * - On any other day, if the previous month was never reminded AND has tracked data,
 *   reminds for that previous month once.
 */
export function getDueRecapMonthKey(now: Date | number = new Date()): string | null {
  const store = getStore();
  if (!store.enabled) return null;
  const d = now instanceof Date ? now : new Date(now);
  const curKey = getMonthKey(d);
  if (isLastDayOfMonth(d)) {
    if (store.lastNotifiedMonth !== curKey) return curKey;
    return null;
  }
  const prevKey = getPreviousMonthKey(d);
  const prev = store.months[prevKey];
  if (
    prev &&
    (prev.appSeconds > 0 || prev.songSeconds > 0 || prev.addedSongIds.length > 0) &&
    store.lastNotifiedMonth !== prevKey &&
    store.lastNotifiedMonth !== curKey
  ) {
    return prevKey;
  }
  return null;
}

export function buildRecapSummaryText(bucket: MonthlyBucket): { title: string; body: string } {
  const label = formatMonthLabel(bucket.monthKey);
  const totalTime = formatDurationHours(Math.max(bucket.appSeconds, bucket.songSeconds));
  const songTime = formatDurationHours(bucket.songSeconds);
  const topFolder = getTopFolder(bucket);
  const added = bucket.addedSongIds.length;
  const folderPart = topFolder
    ? `Top folder: ${topFolder.name} (${formatDurationHours(topFolder.seconds)})`
    : 'Top folder: none yet';
  return {
    title: `${label} Player Recap`,
    body: `${totalTime} in total this month (${songTime} in songs). ${folderPart}. Added ${added} song${added === 1 ? '' : 's'}.`,
  };
}

function recordLibrarySongs(entries: MonthlyRecapTrackRef[]): void {
  if (!Array.isArray(entries) || entries.length === 0) return;
  const store = getStore();
  const curKey = getMonthKey();
  const bucket = ensureBucket(store, curKey);
  const addedSet = new Set(bucket.addedSongIds);
  const knownSet = new Set(store.knownSongIds);
  const now = new Date();
  const monthStartMs = new Date(now.getFullYear(), now.getMonth(), 1).getTime();

  let changed = false;
  if (!store.baselineInitialized) {
    // First-time baseline: count only songs whose addedAt is genuinely this month
    for (const e of entries) {
      if (!e?.id) continue;
      if (!knownSet.has(e.id)) {
        knownSet.add(e.id);
        store.knownSongIds.push(e.id);
      }
      if (typeof e.addedAt === 'number' && e.addedAt >= monthStartMs && !addedSet.has(e.id)) {
        addedSet.add(e.id);
        bucket.addedSongIds.push(e.id);
      }
    }
    store.baselineInitialized = true;
    changed = true;
  } else {
    for (const e of entries) {
      if (!e?.id) continue;
      if (!knownSet.has(e.id)) {
        knownSet.add(e.id);
        store.knownSongIds.push(e.id);
        if (!addedSet.has(e.id)) {
          addedSet.add(e.id);
          bucket.addedSongIds.push(e.id);
        }
        changed = true;
      }
    }
  }
  if (changed) {
    saveStore();
    refreshMountedCards();
  }
}

export function recordTick(deltaSec: number, isAppVisible: boolean, isPlaying: boolean, track: MonthlyRecapTrackRef | null): void {
  const safeDelta = Math.max(0, Math.min(MAX_DELTA_SEC, Math.floor(deltaSec)));
  if (safeDelta <= 0) return;
  const store = getStore();
  const bucket = ensureBucket(store, getMonthKey());

  if (isAppVisible || isPlaying) {
    bucket.appSeconds += safeDelta;
    dirtySinceSave = true;
  }
  if (isPlaying) {
    bucket.songSeconds += safeDelta;
    if (track) {
      const folder = normalizeFolderName(track.folderPath);
      bucket.folderSeconds[folder] = (bucket.folderSeconds[folder] || 0) + safeDelta;
      if (track.id) {
        bucket.trackSeconds[track.id] = (bucket.trackSeconds[track.id] || 0) + safeDelta;
        bucket.trackLabels[track.id] = track.artist && track.artist !== '<unknown>'
          ? `${track.title} — ${track.artist}`
          : track.title || track.id;
      }
    }
    dirtySinceSave = true;
  }
}

function runTick(): void {
  const now = Date.now();
  if (lastTickAt <= 0) {
    lastTickAt = now;
    return;
  }
  const deltaSec = Math.round((now - lastTickAt) / 1000);
  lastTickAt = now;
  if (deltaSec <= 0) return;

  const isVisible = typeof document === 'undefined' ? true : document.visibilityState === 'visible';
  const playing = Boolean(hostBridge?.isPlaying?.());
  const track = hostBridge?.getCurrentTrack?.() || null;

  recordTick(deltaSec, isVisible, playing, track);
  saveTicks++;
  if (dirtySinceSave && (saveTicks >= 3 || !isVisible)) {
    saveTicks = 0;
    saveStore();
    refreshMountedCards();
  }
}

function injectStyles(): void {
  if (stylesInjected || typeof document === 'undefined') return;
  stylesInjected = true;
  const st = document.createElement('style');
  st.id = STYLE_ID;
  st.textContent = `
    .nxmr-card {
      border-radius: 16px;
      border: 1px solid rgba(255, 255, 255, 0.1);
      background: rgba(18, 20, 26, 0.85);
      padding: 12px 14px;
      margin-top: 10px;
      display: flex;
      flex-direction: column;
      gap: 10px;
    }
    .nxmr-card-top {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
    }
    .nxmr-card-title {
      font-size: 13px;
      font-weight: 600;
      color: #f4f4f5;
      line-height: 1.25;
    }
    .nxmr-card-sub {
      font-size: 11px;
      color: #a1a1aa;
      margin-top: 2px;
      line-height: 1.35;
    }
    .nxmr-card-actions {
      display: flex;
      gap: 8px;
    }
    .nxmr-btn {
      flex: 1;
      min-height: 36px;
      border-radius: 10px;
      border: 1px solid rgba(255, 255, 255, 0.14);
      background: rgba(255, 255, 255, 0.06);
      color: #f4f4f5;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
      padding: 0 12px;
    }
    .nxmr-btn:active { transform: scale(0.98); }
    .nxmr-btn-accent {
      background: rgba(16, 185, 129, 0.2);
      border-color: rgba(52, 211, 153, 0.5);
      color: #d1fae5;
    }
    .nxmr-switch {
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
    .nxmr-switch[data-on="true"] { background: #10b981; }
    .nxmr-switch::after {
      content: '';
      position: absolute;
      top: 3px;
      left: 3px;
      width: 18px;
      height: 18px;
      border-radius: 50%;
      background: #fff;
      transition: transform 0.18s ease;
    }
    .nxmr-switch[data-on="true"]::after { transform: translateX(20px); }

    .nxmr-banner {
      position: fixed;
      left: 12px;
      right: 12px;
      bottom: calc(env(safe-area-inset-bottom, 0px) + 78px);
      z-index: 99980;
      max-width: 460px;
      margin: 0 auto;
      border-radius: 16px;
      border: 1px solid rgba(52, 211, 153, 0.45);
      background: rgba(10, 14, 16, 0.96);
      color: #f4f4f5;
      padding: 12px 14px;
      box-shadow: 0 18px 42px rgba(0, 0, 0, 0.65);
      display: flex;
      flex-direction: column;
      gap: 8px;
      font-family: system-ui, -apple-system, sans-serif;
    }
    .nxmr-banner-title {
      font-size: 13px;
      font-weight: 700;
      color: #6ee7b7;
    }
    .nxmr-banner-body {
      font-size: 12px;
      color: #e4e4e7;
      line-height: 1.4;
    }
    .nxmr-banner-actions {
      display: flex;
      gap: 8px;
    }

    .nxmr-backdrop {
      position: fixed;
      inset: 0;
      z-index: 99995;
      background: rgba(0, 0, 0, 0.78);
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 16px;
      box-sizing: border-box;
      font-family: system-ui, -apple-system, sans-serif;
    }
    .nxmr-modal {
      width: 100%;
      max-width: 440px;
      max-height: min(90vh, 720px);
      overflow-y: auto;
      background: #14161b;
      color: #f4f4f5;
      border-radius: 20px;
      border: 1px solid rgba(255, 255, 255, 0.12);
      padding: 20px;
      box-sizing: border-box;
      box-shadow: 0 24px 64px rgba(0, 0, 0, 0.72);
    }
    .nxmr-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      margin-bottom: 14px;
    }
    .nxmr-month-nav {
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .nxmr-nav-btn {
      width: 32px;
      height: 32px;
      border-radius: 8px;
      border: 1px solid rgba(255, 255, 255, 0.14);
      background: rgba(255, 255, 255, 0.06);
      color: #fff;
      cursor: pointer;
      font-size: 14px;
    }
    .nxmr-nav-btn:disabled { opacity: 0.35; cursor: not-allowed; }
    .nxmr-hero {
      border-radius: 16px;
      background: linear-gradient(135deg, rgba(16, 185, 129, 0.22), rgba(59, 130, 246, 0.12));
      border: 1px solid rgba(52, 211, 153, 0.35);
      padding: 16px;
      text-align: center;
      margin-bottom: 14px;
    }
    .nxmr-hero-val {
      font-size: 32px;
      font-weight: 800;
      color: #ffffff;
      line-height: 1.1;
    }
    .nxmr-hero-lbl {
      font-size: 12px;
      color: #a7f3d0;
      margin-top: 4px;
    }
    .nxmr-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 10px;
      margin-bottom: 16px;
    }
    .nxmr-stat {
      border-radius: 12px;
      border: 1px solid rgba(255, 255, 255, 0.08);
      background: rgba(255, 255, 255, 0.04);
      padding: 10px 12px;
    }
    .nxmr-stat-lbl {
      font-size: 11px;
      color: #a1a1aa;
    }
    .nxmr-stat-val {
      font-size: 15px;
      font-weight: 700;
      color: #f4f4f5;
      margin-top: 3px;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .nxmr-sec-title {
      font-size: 12px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: #a1a1aa;
      margin: 12px 0 8px;
    }
    .nxmr-bar-row {
      display: flex;
      flex-direction: column;
      gap: 4px;
      margin-bottom: 8px;
    }
    .nxmr-bar-meta {
      display: flex;
      justify-content: space-between;
      font-size: 12px;
      color: #e4e4e7;
      gap: 8px;
    }
    .nxmr-bar-track {
      height: 7px;
      border-radius: 999px;
      background: rgba(255, 255, 255, 0.08);
      overflow: hidden;
    }
    .nxmr-bar-fill {
      height: 100%;
      border-radius: 999px;
      background: linear-gradient(90deg, #10b981, #34d399);
    }
    .nxmr-track-row {
      display: flex;
      justify-content: space-between;
      gap: 10px;
      font-size: 12px;
      color: #d4d4d8;
      padding: 6px 0;
      border-bottom: 1px solid rgba(255, 255, 255, 0.06);
    }
    .nxmr-track-row:last-child { border-bottom: none; }
  `;
  document.head.appendChild(st);
}

function showInAppBanner(bucket: MonthlyBucket): void {
  injectStyles();
  const prev = document.getElementById(BANNER_ID);
  if (prev) prev.remove();
  const { title, body } = buildRecapSummaryText(bucket);

  const el = document.createElement('div');
  el.id = BANNER_ID;
  el.className = 'nxmr-banner';

  const t = document.createElement('div');
  t.className = 'nxmr-banner-title';
  t.textContent = title;
  const b = document.createElement('div');
  b.className = 'nxmr-banner-body';
  b.textContent = body;

  const actions = document.createElement('div');
  actions.className = 'nxmr-banner-actions';
  const viewBtn = document.createElement('button');
  viewBtn.type = 'button';
  viewBtn.className = 'nxmr-btn nxmr-btn-accent';
  viewBtn.textContent = 'View Recap';
  viewBtn.onclick = () => {
    el.remove();
    openMonthlyRecapModal(bucket.monthKey);
  };
  const disBtn = document.createElement('button');
  disBtn.type = 'button';
  disBtn.className = 'nxmr-btn';
  disBtn.textContent = 'Dismiss';
  disBtn.onclick = () => el.remove();
  actions.append(viewBtn, disBtn);

  el.append(t, b, actions);
  document.body.appendChild(el);
}

export async function sendMonthlyRecapNotification(monthKey: string = getMonthKey(), forceToast = false): Promise<void> {
  const bucket = getMonthlyRecapData(monthKey);
  const { title, body } = buildRecapSummaryText(bucket);

  showInAppBanner(bucket);

  // 1. Android native notification channel
  const p = getRecapPlugin();
  if (p?.showMonthlyRecapNotification) {
    try {
      await p.showMonthlyRecapNotification({ title, body, monthKey });
    } catch {
      // ignore
    }
  }

  // 2. Electron PC desktop notification
  try {
    const desk = (window as unknown as {
      __NEXUS_DESKTOP__?: { showNotification?: (t: string, b: string) => void };
    }).__NEXUS_DESKTOP__;
    if (desk?.showNotification) {
      desk.showNotification(title, body);
    }
  } catch {
    // ignore
  }

  // 3. Browser Web Notification (if already granted)
  try {
    if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
      new Notification(title, { body });
    }
  } catch {
    // ignore
  }

  if (forceToast) {
    hostBridge?.onToast?.(`${title} sent`);
  }
}

export async function checkAndTriggerMonthlyRecap(): Promise<boolean> {
  const dueKey = getDueRecapMonthKey();
  if (!dueKey) return false;
  const store = getStore();
  store.lastNotifiedMonth = dueKey;
  store.lastRemindedAt = Date.now();
  saveStore();
  await sendMonthlyRecapNotification(dueKey, false);
  refreshMountedCards();
  return true;
}

export function closeMonthlyRecapModal(): void {
  const el = document.getElementById(MODAL_ID);
  if (el) el.remove();
}

export function openMonthlyRecapModal(initialMonthKey?: string): void {
  injectStyles();
  closeMonthlyRecapModal();

  const months = getAvailableMonths();
  let curKey = initialMonthKey && months.includes(initialMonthKey) ? initialMonthKey : getMonthKey();

  const backdrop = document.createElement('div');
  backdrop.id = MODAL_ID;
  backdrop.className = 'nxmr-backdrop';
  backdrop.setAttribute('role', 'dialog');
  backdrop.setAttribute('aria-modal', 'true');
  backdrop.setAttribute('aria-label', 'Monthly Listening Recap');
  backdrop.onclick = (ev) => {
    if (ev.target === backdrop) closeMonthlyRecapModal();
  };

  const modal = document.createElement('div');
  modal.className = 'nxmr-modal';

  const render = () => {
    const idx = months.indexOf(curKey);
    const bucket = getMonthlyRecapData(curKey);
    const topFolder = getTopFolder(bucket);
    const topFolders = getTopFolders(bucket, 6);
    const topTracks = getTopTracks(bucket, 5);
    const totalSec = Math.max(bucket.appSeconds, bucket.songSeconds);

    modal.innerHTML = '';

    const head = document.createElement('div');
    head.className = 'nxmr-head';
    const nav = document.createElement('div');
    nav.className = 'nxmr-month-nav';
    const prevBtn = document.createElement('button');
    prevBtn.type = 'button';
    prevBtn.className = 'nxmr-nav-btn';
    prevBtn.textContent = '‹';
    prevBtn.disabled = idx <= 0;
    prevBtn.onclick = () => {
      if (idx > 0) {
        curKey = months[idx - 1];
        render();
      }
    };
    const mTitle = document.createElement('span');
    mTitle.style.cssText = 'font-size:15px;font-weight:700;color:#fff;min-width:128px;text-align:center;';
    mTitle.textContent = formatMonthLabel(curKey);
    const nextBtn = document.createElement('button');
    nextBtn.type = 'button';
    nextBtn.className = 'nxmr-nav-btn';
    nextBtn.textContent = '›';
    nextBtn.disabled = idx < 0 || idx >= months.length - 1;
    nextBtn.onclick = () => {
      if (idx < months.length - 1) {
        curKey = months[idx + 1];
        render();
      }
    };
    nav.append(prevBtn, mTitle, nextBtn);

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'nxmr-nav-btn';
    closeBtn.textContent = '×';
    closeBtn.onclick = closeMonthlyRecapModal;
    head.append(nav, closeBtn);
    modal.appendChild(head);

    const hero = document.createElement('div');
    hero.className = 'nxmr-hero';
    hero.innerHTML = `
      <div class="nxmr-hero-val">${formatDurationHours(totalSec)}</div>
      <div class="nxmr-hero-lbl">Total in player · ${formatMonthLabel(curKey)}</div>
    `;
    modal.appendChild(hero);

    const grid = document.createElement('div');
    grid.className = 'nxmr-grid';
    const stats = [
      { lbl: 'Time in Songs', val: formatDurationHours(bucket.songSeconds) },
      { lbl: 'Time in Player', val: formatDurationHours(bucket.appSeconds) },
      { lbl: 'Top Folder', val: topFolder ? topFolder.name : '—' },
      { lbl: 'Songs Added', val: `${bucket.addedSongIds.length} song${bucket.addedSongIds.length === 1 ? '' : 's'}` },
    ];
    for (const s of stats) {
      const box = document.createElement('div');
      box.className = 'nxmr-stat';
      box.innerHTML = `<div class="nxmr-stat-lbl">${escapeHtml(s.lbl)}</div><div class="nxmr-stat-val" title="${escapeHtml(s.val)}">${escapeHtml(s.val)}</div>`;
      grid.appendChild(box);
    }
    modal.appendChild(grid);

    const fTitle = document.createElement('div');
    fTitle.className = 'nxmr-sec-title';
    fTitle.textContent = 'Most Time by Folder';
    modal.appendChild(fTitle);

    if (topFolders.length === 0) {
      const empty = document.createElement('div');
      empty.style.cssText = 'font-size:12px;color:#71717a;padding:4px 0 8px;';
      empty.textContent = 'Play some songs this month to see folder stats here.';
      modal.appendChild(empty);
    } else {
      for (const f of topFolders) {
        const row = document.createElement('div');
        row.className = 'nxmr-bar-row';
        row.innerHTML = `
          <div class="nxmr-bar-meta">
            <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escapeHtml(f.name)}</span>
            <span style="flex-shrink:0;color:#6ee7b7">${formatDurationHours(f.seconds)} · ${f.sharePct}%</span>
          </div>
          <div class="nxmr-bar-track"><div class="nxmr-bar-fill" style="width:${Math.max(4, f.sharePct)}%"></div></div>
        `;
        modal.appendChild(row);
      }
    }

    if (topTracks.length > 0) {
      const tTitle = document.createElement('div');
      tTitle.className = 'nxmr-sec-title';
      tTitle.textContent = 'Most Played Songs (by time)';
      modal.appendChild(tTitle);
      for (const tr of topTracks) {
        const row = document.createElement('div');
        row.className = 'nxmr-track-row';
        row.innerHTML = `
          <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escapeHtml(tr.label)}</span>
          <span style="flex-shrink:0;color:#a1a1aa">${formatDurationHours(tr.seconds)}</span>
        `;
        modal.appendChild(row);
      }
    }

    const actions = document.createElement('div');
    actions.style.cssText = 'display:flex;gap:8px;margin-top:18px;padding-top:14px;border-top:1px solid rgba(255,255,255,0.08);';
    const testBtn = document.createElement('button');
    testBtn.type = 'button';
    testBtn.className = 'nxmr-btn';
    testBtn.textContent = 'Send Reminder';
    testBtn.onclick = () => void sendMonthlyRecapNotification(curKey, true);
    const doneBtn = document.createElement('button');
    doneBtn.type = 'button';
    doneBtn.className = 'nxmr-btn nxmr-btn-accent';
    doneBtn.textContent = 'Done';
    doneBtn.onclick = closeMonthlyRecapModal;
    actions.append(testBtn, doneBtn);
    modal.appendChild(actions);
  };

  render();
  backdrop.appendChild(modal);
  document.body.appendChild(backdrop);
}

function escapeHtml(s: string): string {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderCardInto(host: HTMLElement): void {
  injectStyles();
  const store = getStore();
  const bucket = getMonthlyRecapData(getMonthKey());
  const topFolder = getTopFolder(bucket);
  const totalTxt = formatDurationHours(Math.max(bucket.appSeconds, bucket.songSeconds));
  const songTxt = formatDurationHours(bucket.songSeconds);

  host.innerHTML = '';
  const card = document.createElement('div');
  card.className = 'nxmr-card';

  const top = document.createElement('div');
  top.className = 'nxmr-card-top';
  const info = document.createElement('div');
  const title = document.createElement('div');
  title.className = 'nxmr-card-title';
  title.textContent = 'Monthly Recap Reminder';
  const sub = document.createElement('div');
  sub.className = 'nxmr-card-sub';
  sub.textContent = `${totalTxt} in player (${songTxt} in songs)${topFolder ? ` · Top: ${topFolder.name}` : ''} · +${bucket.addedSongIds.length} added`;
  info.append(title, sub);

  const sw = document.createElement('button');
  sw.type = 'button';
  sw.className = 'nxmr-switch';
  sw.dataset.on = String(store.enabled);
  sw.setAttribute('role', 'switch');
  sw.setAttribute('aria-checked', String(store.enabled));
  sw.onclick = () => {
    const next = setMonthlyRecapEnabled(!getMonthlyRecapEnabled());
    hostBridge?.onToast?.(next ? 'End-of-month recap reminder turned on' : 'Monthly recap reminder paused');
  };
  top.append(info, sw);

  const actions = document.createElement('div');
  actions.className = 'nxmr-card-actions';
  const viewBtn = document.createElement('button');
  viewBtn.type = 'button';
  viewBtn.className = 'nxmr-btn nxmr-btn-accent';
  viewBtn.textContent = 'View Recap';
  viewBtn.onclick = () => openMonthlyRecapModal();
  const testBtn = document.createElement('button');
  testBtn.type = 'button';
  testBtn.className = 'nxmr-btn';
  testBtn.textContent = 'Test Reminder';
  testBtn.onclick = () => void sendMonthlyRecapNotification(getMonthKey(), true);
  actions.append(viewBtn, testBtn);

  card.append(top, actions);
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

export function mountMonthlyRecapSettingsCard(host: HTMLElement | null): void {
  if (!host) return;
  mountedHosts.add(host);
  renderCardInto(host);
}

export function syncMonthlyRecapHost(bridge: MonthlyRecapHostBridge): void {
  hostBridge = bridge;
  try {
    recordLibrarySongs(bridge.getAudioEntries());
  } catch {
    // ignore
  }
  if (tickTimer === null && typeof window !== 'undefined') {
    lastTickAt = Date.now();
    tickTimer = window.setInterval(runTick, TICK_INTERVAL_MS);
    window.addEventListener('beforeunload', () => {
      runTick();
      saveStore();
    });
    document.addEventListener('visibilitychange', () => {
      runTick();
      if (document.visibilityState === 'hidden') {
        saveStore();
      } else {
        void checkAndTriggerMonthlyRecap();
      }
    });
  }
  if (checkTimer === null && typeof window !== 'undefined') {
    void checkAndTriggerMonthlyRecap();
    checkTimer = window.setInterval(() => {
      void checkAndTriggerMonthlyRecap();
    }, CHECK_INTERVAL_MS);
  }
}
