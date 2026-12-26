/**
 * Synchronous + Persistent Audio & Video Playback Progress Engine for NEXUS #1
 * Remembers exact minutes & seconds across PC app restarts, reloads, and tab closes
 * for ALL songs, audiobooks, and videos.
 */

const PROGRESS_STORAGE_KEY = 'nexus_media_progress_v1';
const LAST_MEDIA_STORAGE_KEY = 'nexus_last_media_v1';
const SONG_RESUME_PREF_KEY = 'nexus_song_resume_pref_v1';
const MAX_STORED_ENTRIES = 2500;

export type SongResumeMode = 'off' | 'min' | 'all';

export interface SongResumePref {
  mode: SongResumeMode;
  minMinutes: number;
}

const DEFAULT_SONG_RESUME_PREF: SongResumePref = {
  mode: 'min',
  minMinutes: 8,
};

let cachedSongResumePref: SongResumePref | null = null;

function sanitizeSongResumePref(raw: unknown): SongResumePref {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_SONG_RESUME_PREF };
  const obj = raw as Partial<SongResumePref>;
  const mode: SongResumeMode =
    obj.mode === 'off' || obj.mode === 'all' || obj.mode === 'min'
      ? obj.mode
      : DEFAULT_SONG_RESUME_PREF.mode;
  const minsNum = Number(obj.minMinutes);
  const minMinutes =
    Number.isFinite(minsNum) && minsNum >= 1
      ? Math.min(600, Math.round(minsNum))
      : DEFAULT_SONG_RESUME_PREF.minMinutes;
  return { mode, minMinutes };
}

export function getSongResumePref(): SongResumePref {
  if (cachedSongResumePref) return cachedSongResumePref;
  try {
    if (typeof localStorage === 'undefined') {
      cachedSongResumePref = { ...DEFAULT_SONG_RESUME_PREF };
      return cachedSongResumePref;
    }
    const raw = localStorage.getItem(SONG_RESUME_PREF_KEY);
    if (!raw) {
      cachedSongResumePref = { ...DEFAULT_SONG_RESUME_PREF };
      return cachedSongResumePref;
    }
    cachedSongResumePref = sanitizeSongResumePref(JSON.parse(raw));
    return cachedSongResumePref;
  } catch {
    cachedSongResumePref = { ...DEFAULT_SONG_RESUME_PREF };
    return cachedSongResumePref;
  }
}

export function setSongResumePref(patch: Partial<SongResumePref>): SongResumePref {
  const prev = getSongResumePref();
  const next = sanitizeSongResumePref({ ...prev, ...patch });
  cachedSongResumePref = next;
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(SONG_RESUME_PREF_KEY, JSON.stringify(next));
    }
  } catch {
    // ignore
  }
  return next;
}

export function shouldResumeSong(durationSec: number, isAudiobook = false): boolean {
  if (isAudiobook) return true;
  const pref = getSongResumePref();
  if (pref.mode === 'off') return false;
  if (pref.mode === 'all') return true;
  const dur = Number(durationSec) || 0;
  return dur >= pref.minMinutes * 60;
}

export function formatSongResumePrefSummary(pref = getSongResumePref()): string {
  if (pref.mode === 'off') {
    return 'Off — songs always start at 0:00 (videos & audiobooks still resume).';
  }
  if (pref.mode === 'all') {
    return 'All songs remember where you left off.';
  }
  return `Only songs ${pref.minMinutes} min or longer remember position (videos & audiobooks always resume).`;
}

export interface MediaProgressEntry {
  id: string;
  altKey?: string;
  kind: 'audio' | 'video';
  positionSec: number;
  durationSec: number;
  completed: boolean;
  updatedAt: number;
}

export interface LastMediaSnapshot {
  kind: 'audio' | 'video';
  id: string;
  altKey?: string;
  positionSec: number;
  updatedAt: number;
}

let cachedMap: Record<string, MediaProgressEntry> | null = null;
let cachedAltIndex: Record<string, string> = {};

function loadStore(): Record<string, MediaProgressEntry> {
  if (cachedMap) return cachedMap;
  const map: Record<string, MediaProgressEntry> = {};
  const altIdx: Record<string, string> = {};
  try {
    const raw = localStorage.getItem(PROGRESS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Record<string, Partial<MediaProgressEntry>>;
      if (parsed && typeof parsed === 'object') {
        for (const [key, val] of Object.entries(parsed)) {
          if (!val || typeof val !== 'object') continue;
          const pos = typeof val.positionSec === 'number' && Number.isFinite(val.positionSec) ? Math.max(0, val.positionSec) : 0;
          const dur = typeof val.durationSec === 'number' && Number.isFinite(val.durationSec) ? Math.max(0, val.durationSec) : 0;
          const entry: MediaProgressEntry = {
            id: String(val.id || key),
            altKey: val.altKey ? String(val.altKey) : undefined,
            kind: val.kind === 'video' ? 'video' : 'audio',
            positionSec: pos,
            durationSec: dur,
            completed: Boolean(val.completed),
            updatedAt: typeof val.updatedAt === 'number' && Number.isFinite(val.updatedAt) ? val.updatedAt : 0,
          };
          map[key] = entry;
          if (entry.altKey) {
            altIdx[entry.altKey] = key;
          }
        }
      }
    }
  } catch {
    // ignore corrupted storage
  }
  cachedMap = map;
  cachedAltIndex = altIdx;
  return cachedMap;
}

export function reloadMediaProgressCache(): Record<string, MediaProgressEntry> {
  cachedMap = null;
  cachedAltIndex = {};
  cachedSongResumePref = null;
  getSongResumePref();
  return loadStore();
}

function persistStore(map: Record<string, MediaProgressEntry>): void {
  try {
    const keys = Object.keys(map);
    if (keys.length > MAX_STORED_ENTRIES) {
      keys.sort((a, b) => (map[b]?.updatedAt || 0) - (map[a]?.updatedAt || 0));
      const trimmed: Record<string, MediaProgressEntry> = {};
      const nextAlt: Record<string, string> = {};
      for (const k of keys.slice(0, MAX_STORED_ENTRIES)) {
        const entry = map[k];
        if (!entry) continue;
        trimmed[k] = entry;
        if (entry.altKey) nextAlt[entry.altKey] = k;
      }
      cachedMap = trimmed;
      cachedAltIndex = nextAlt;
      localStorage.setItem(PROGRESS_STORAGE_KEY, JSON.stringify(trimmed));
      return;
    }
    localStorage.setItem(PROGRESS_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage quota errors
  }
}

export function getMediaProgressEntry(id: string, altKey?: string): MediaProgressEntry | null {
  if (!id && !altKey) return null;
  const map = loadStore();
  if (id && map[id]) return map[id];
  if (altKey) {
    const mappedId = cachedAltIndex[altKey];
    if (mappedId && map[mappedId]) return map[mappedId];
    for (const entry of Object.values(map)) {
      if (entry.altKey === altKey) {
        cachedAltIndex[altKey] = entry.id;
        return entry;
      }
    }
  }
  return null;
}

export function saveMediaProgress(
  id: string,
  kind: 'audio' | 'video',
  positionSec: number,
  durationSec = 0,
  completed = false,
  altKey?: string,
  isAudiobook = false,
): MediaProgressEntry | null {
  if (!id || typeof window === 'undefined') return null;
  if (!Number.isFinite(positionSec) || positionSec < 0) return null;

  const map = loadStore();
  const prev = getMediaProgressEntry(id, altKey);
  const dur =
    typeof durationSec === 'number' && Number.isFinite(durationSec) && durationSec > 0
      ? durationSec
      : prev?.durationSec || 0;

  if (kind === 'audio' && !shouldResumeSong(dur, isAudiobook)) {
    const resetEntry: MediaProgressEntry = {
      id,
      altKey: altKey || prev?.altKey,
      kind: 'audio',
      positionSec: 0,
      durationSec: dur,
      completed: Boolean(completed),
      updatedAt: Date.now(),
    };
    map[id] = resetEntry;
    if (resetEntry.altKey) {
      cachedAltIndex[resetEntry.altKey] = id;
    }
    persistStore(map);
    return resetEntry;
  }

  const isDone = Boolean(completed) || (dur > 6 && positionSec >= dur - 2.5);
  const clampedPos = isDone ? 0 : Math.max(0, Math.round(positionSec * 10) / 10);

  // Avoid overwriting an existing >2s resume position with 0 right before seek completes unless explicitly completed
  if (!isDone && clampedPos < 1 && prev && !prev.completed && prev.positionSec >= 2) {
    return prev;
  }

  const next: MediaProgressEntry = {
    id,
    altKey: altKey || prev?.altKey,
    kind,
    positionSec: clampedPos,
    durationSec: dur,
    completed: isDone,
    updatedAt: Date.now(),
  };

  map[id] = next;
  if (next.altKey) {
    cachedAltIndex[next.altKey] = id;
  }
  persistStore(map);

  if (kind === 'video' && (isDone || prev?.completed !== isDone)) {
    try {
      window.dispatchEvent(new CustomEvent('nexus:video-progress'));
    } catch {
      // ignore
    }
  }

  try {
    const lastSnap: LastMediaSnapshot = {
      kind,
      id,
      altKey: next.altKey,
      positionSec: clampedPos,
      updatedAt: next.updatedAt,
    };
    localStorage.setItem(LAST_MEDIA_STORAGE_KEY, JSON.stringify(lastSnap));
  } catch {
    // ignore
  }

  return next;
}

export function getSavedResumeSec(
  id: string,
  durationSec = 0,
  altKey?: string,
  isAudiobook = false,
): number {
  const entry = getMediaProgressEntry(id, altKey);
  if (!entry || entry.completed) return 0;
  const dur = durationSec > 0 ? durationSec : entry.durationSec;
  const isAudio = entry.kind === 'audio' || Boolean(altKey && altKey.startsWith('audio:'));
  if (isAudio && !shouldResumeSong(dur, isAudiobook)) return 0;
  if (entry.positionSec < 2) return 0;
  if (dur > 6 && entry.positionSec >= dur - 2.5) return 0;
  return entry.positionSec;
}

export interface VideoWatchProgress {
  positionSec: number;
  durationSec: number;
  percent: number; // 0..100 integer
  completed: boolean;
  hasProgress: boolean;
}

export function getVideoWatchProgress(
  id: string,
  durationSec = 0,
  altKey?: string,
): VideoWatchProgress {
  const entry = getMediaProgressEntry(id, altKey);
  const safeDur = Number.isFinite(durationSec) && durationSec > 0 ? durationSec : 0;
  if (!entry) {
    return { positionSec: 0, durationSec: safeDur, percent: 0, completed: false, hasProgress: false };
  }
  const dur = safeDur > 0 ? safeDur : entry.durationSec;
  if (entry.completed) {
    return { positionSec: dur, durationSec: dur, percent: 100, completed: true, hasProgress: true };
  }
  if (entry.positionSec < 2 || dur <= 1) {
    return { positionSec: entry.positionSec, durationSec: dur, percent: 0, completed: false, hasProgress: false };
  }
  const pct = Math.min(99, Math.max(1, Math.round((entry.positionSec / dur) * 100)));
  return {
    positionSec: entry.positionSec,
    durationSec: dur,
    percent: pct,
    completed: false,
    hasProgress: true,
  };
}

export function clearAllSavedSongPositions(): number {
  const map = loadStore();
  let cleared = 0;
  for (const [k, entry] of Object.entries(map)) {
    if (entry.kind === 'audio' && entry.positionSec > 0) {
      map[k] = { ...entry, positionSec: 0, updatedAt: Date.now() };
      cleared++;
    }
  }
  persistStore(map);
  try {
    const nh = (window as unknown as { __NEXUS_HUB__?: { clearHostSongResumeSpots?: () => number } }).__NEXUS_HUB__;
    const hostCleared = nh && typeof nh.clearHostSongResumeSpots === 'function' ? nh.clearHostSongResumeSpots() : 0;
    if (hostCleared > cleared) cleared = hostCleared;
  } catch {
    // Ignore host clear errors
  }
  return cleared;
}

export function mountSongResumeSettingsCard(
  host: HTMLElement | null,
  onToast?: (msg: string) => void,
): void {
  if (!host) return;
  const render = () => {
    const pref = getSongResumePref();
    host.innerHTML = '';

    const card = document.createElement('div');
    card.className = 'nexus-ps-card nexus-ps-slate space-y-2.5 rounded-xl border border-zinc-800 bg-zinc-950 p-3.5';

    const header = document.createElement('div');
    header.style.display = 'flex';
    header.style.alignItems = 'center';
    header.style.justifyContent = 'space-between';
    header.style.gap = '8px';

    const titleBox = document.createElement('div');
    const title = document.createElement('p');
    title.className = 'text-sm font-medium text-zinc-100';
    title.textContent = 'Remember Song Position';
    const desc = document.createElement('p');
    desc.className = 'text-[11px] text-zinc-400';
    desc.textContent = formatSongResumePrefSummary(pref);
    titleBox.append(title, desc);

    const badge = document.createElement('span');
    badge.className = 'font-mono text-[11px] font-semibold';
    badge.style.color = pref.mode === 'off' ? '#a1a1aa' : '#67e8f9';
    badge.style.flexShrink = '0';
    badge.textContent =
      pref.mode === 'off' ? 'Off' : pref.mode === 'all' ? 'All' : `${pref.minMinutes}m+`;

    header.append(titleBox, badge);
    card.appendChild(header);

    const btnRow = document.createElement('div');
    btnRow.style.display = 'flex';
    btnRow.style.flexWrap = 'wrap';
    btnRow.style.gap = '6px';

    const makePreset = (label: string, active: boolean, onClick: () => void) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = label;
      b.style.padding = '6px 10px';
      b.style.borderRadius = '8px';
      b.style.fontSize = '12px';
      b.style.fontWeight = active ? '700' : '500';
      b.style.border = active ? '1px solid #22d3ee' : '1px solid rgba(255,255,255,0.14)';
      b.style.background = active ? 'rgba(34,211,238,0.2)' : 'rgba(255,255,255,0.05)';
      b.style.color = active ? '#a5f3fc' : '#e4e4e7';
      b.style.cursor = 'pointer';
      b.onclick = () => {
        onClick();
        render();
      };
      return b;
    };

    btnRow.appendChild(
      makePreset('Off', pref.mode === 'off', () => {
        setSongResumePref({ mode: 'off' });
        onToast?.('Songs will always start at 0:00');
      }),
    );
    btnRow.appendChild(
      makePreset('All', pref.mode === 'all', () => {
        setSongResumePref({ mode: 'all' });
        onToast?.('Remembering position for all songs');
      }),
    );
    for (const mins of [5, 8, 10, 15, 30]) {
      btnRow.appendChild(
        makePreset(`${mins}m+`, pref.mode === 'min' && pref.minMinutes === mins, () => {
          setSongResumePref({ mode: 'min', minMinutes: mins });
          onToast?.(`Only songs ${mins} min or longer will remember position`);
        }),
      );
    }
    card.appendChild(btnRow);

    const customRow = document.createElement('div');
    customRow.style.display = 'flex';
    customRow.style.alignItems = 'center';
    customRow.style.justifyContent = 'space-between';
    customRow.style.gap = '8px';
    customRow.style.flexWrap = 'wrap';

    const customLeft = document.createElement('div');
    customLeft.style.display = 'flex';
    customLeft.style.alignItems = 'center';
    customLeft.style.gap = '6px';

    const customLbl = document.createElement('span');
    customLbl.className = 'text-[11px] text-zinc-400';
    customLbl.textContent = 'Custom min:';

    const inp = document.createElement('input');
    inp.type = 'number';
    inp.min = '1';
    inp.max = '600';
    inp.value = String(pref.minMinutes);
    inp.style.width = '64px';
    inp.style.height = '28px';
    inp.style.borderRadius = '7px';
    inp.style.border = '1px solid rgba(255,255,255,0.16)';
    inp.style.background = 'rgba(0,0,0,0.4)';
    inp.style.color = '#ffffff';
    inp.style.padding = '0 8px';
    inp.style.fontSize = '12px';

    const applyCustom = document.createElement('button');
    applyCustom.type = 'button';
    applyCustom.textContent = 'Set';
    applyCustom.style.height = '28px';
    applyCustom.style.padding = '0 10px';
    applyCustom.style.borderRadius = '7px';
    applyCustom.style.border = '1px solid rgba(255,255,255,0.16)';
    applyCustom.style.background = 'rgba(255,255,255,0.08)';
    applyCustom.style.color = '#f4f4f5';
    applyCustom.style.fontSize = '11.5px';
    applyCustom.style.fontWeight = '600';
    applyCustom.style.cursor = 'pointer';
    applyCustom.onclick = () => {
      const m = Math.max(1, Math.min(600, Math.round(Number(inp.value) || 8)));
      setSongResumePref({ mode: 'min', minMinutes: m });
      onToast?.(`Only songs ${m} min or longer will remember position`);
      render();
    };
    inp.onkeydown = (e) => {
      if (e.key === 'Enter') applyCustom.click();
    };
    customLeft.append(customLbl, inp, applyCustom);

    const resetBtn = document.createElement('button');
    resetBtn.type = 'button';
    resetBtn.textContent = 'Clear saved spots';
    resetBtn.style.height = '28px';
    resetBtn.style.padding = '0 10px';
    resetBtn.style.borderRadius = '7px';
    resetBtn.style.border = '1px solid rgba(248,113,113,0.32)';
    resetBtn.style.background = 'rgba(239,68,68,0.1)';
    resetBtn.style.color = '#fca5a5';
    resetBtn.style.fontSize = '11px';
    resetBtn.style.fontWeight = '600';
    resetBtn.style.cursor = 'pointer';
    resetBtn.onclick = () => {
      const n = clearAllSavedSongPositions();
      const msg = n > 0 ? `Cleared ${n} saved spot${n === 1 ? '' : 's'}` : 'No saved spots';
      onToast?.(msg);
      resetBtn.textContent = msg;
      window.setTimeout(() => {
        if (resetBtn.isConnected) resetBtn.textContent = 'Clear saved spots';
      }, 1800);
    };

    customRow.append(customLeft, resetBtn);
    card.appendChild(customRow);
    host.appendChild(card);
  };
  render();
}

export function clearMediaProgress(id: string, altKey?: string): void {
  const map = loadStore();
  const prev = getMediaProgressEntry(id, altKey);
  if (id && map[id]) {
    map[id] = { ...map[id], positionSec: 0, completed: false, updatedAt: Date.now() };
  }
  if (prev && prev.id !== id && map[prev.id]) {
    map[prev.id] = { ...map[prev.id], positionSec: 0, completed: false, updatedAt: Date.now() };
  }
  persistStore(map);
  if (typeof window !== 'undefined' && (prev?.kind === 'video' || (id && map[id]?.kind === 'video'))) {
    try {
      window.dispatchEvent(new CustomEvent('nexus:video-progress'));
    } catch {
      // ignore
    }
  }
}

export function hydrateTrackMetaMap<
  T extends { id: string; resumePositionSec?: number; duration?: number; completed?: boolean; isAudiobook?: boolean; lastPlayedAt?: number },
>(metaMap: Record<string, T>): Record<string, T> {
  if (!metaMap || typeof metaMap !== 'object') return metaMap;
  const store = loadStore();
  for (const entry of Object.values(store)) {
    if (entry.kind !== 'audio') continue;
    const existing = metaMap[entry.id];
    if (!existing) continue;
    const effDur = existing.duration && existing.duration > 0 ? existing.duration : entry.durationSec;
    const allowResume = shouldResumeSong(effDur, Boolean(existing.isAudiobook));
    if (
      entry.updatedAt > (existing.lastPlayedAt || 0) ||
      (allowResume && entry.positionSec >= 2 && (existing.resumePositionSec || 0) < 2 && !existing.completed) ||
      (!allowResume && (existing.resumePositionSec || 0) > 0)
    ) {
      metaMap[entry.id] = {
        ...existing,
        resumePositionSec: allowResume && !entry.completed ? entry.positionSec : 0,
        completed: entry.completed,
        duration: effDur,
      };
    }
  }
  return metaMap;
}

export function formatResumeTimestamp(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '0:00';
  const whole = Math.floor(sec);
  const h = Math.floor(whole / 3600);
  const m = Math.floor((whole % 3600) / 60);
  const s = whole % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${m}:${String(s).padStart(2, '0')}`;
}
