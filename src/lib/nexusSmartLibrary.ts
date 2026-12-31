/**
 * Smart Library Utilities for NEXUS #1:
 *  4. Auto-Generated Smart Playlists (`openSmartPlaylistsModal`)
 *  5. Duplicate Track Finder & Cleaner (`openDuplicateCleanerModal`)
 *
 * Reads live library entries, metadata maps, and `nexus_play_log_v1`
 * without extra storage overhead or backdrop-filter blur. Zero window.alert/confirm.
 */

export interface SmartLibEntryLike {
  id: string;
  name: string;
  folderPath?: string;
  size: number;
  lastModified: number;
  category?: string;
  extension?: string;
  durationSec?: number;
}

export interface SmartLibTrackMetaLike {
  id: string;
  title?: string;
  artist?: string;
  album?: string;
  duration?: number;
  isFavorite?: boolean;
  playCount?: number;
  lastPlayedAt?: number;
  addedAt?: number;
  importedAt?: number;
}

export interface SmartLibVideoMetaLike {
  id: string;
  duration?: number;
}

export interface SmartLibraryDeps {
  getAudioEntries: () => SmartLibEntryLike[];
  getVideoEntries: () => SmartLibEntryLike[];
  getTrackMetaMap: () => Record<string, SmartLibTrackMetaLike>;
  getVideoMetaMap: () => Record<string, SmartLibVideoMetaLike>;
  playAudioTrack: (id: string, queueIds?: string[]) => void;
  createPlaylistWithTracks: (name: string, trackIds: string[]) => void;
  deleteEntries: (entries: SmartLibEntryLike[]) => Promise<void>;
  showToast: (msg: string) => void;
}

const STYLE_ID = 'nexus-smart-library-styles';
const SP_MODAL_ID = 'nexus-smart-playlists-modal';
const DUP_MODAL_ID = 'nexus-duplicate-cleaner-modal';
const PLAY_LOG_KEY = 'nexus_play_log_v1';

let deps: SmartLibraryDeps | null = null;

export function setSmartLibraryDeps(d: SmartLibraryDeps): void {
  deps = d;
}

function fmtDur(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '0:00';
  const s = Math.floor(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  const p = (n: number) => (n < 10 ? `0${n}` : String(n));
  return h > 0 ? `${h}h ${m}m` : `${m}:${p(r)}`;
}

function fmtBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function injectStyles(): void {
  if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return;
  const st = document.createElement('style');
  st.id = STYLE_ID;
  st.textContent = `
    .nxsl-backdrop {
      position: fixed;
      inset: 0;
      z-index: 106;
      background: rgba(5, 6, 10, 0.9);
      display: flex;
      align-items: flex-end;
      justify-content: center;
      padding: 0;
      box-sizing: border-box;
      font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      color: #f4f4f5;
    }
    @media (min-width: 640px) {
      .nxsl-backdrop { align-items: center; padding: 16px; }
      .nxsl-modal { border-radius: 22px !important; max-height: min(90dvh, 760px) !important; }
    }
    .nxsl-modal {
      width: 100%;
      max-width: 560px;
      max-height: 92dvh;
      display: flex;
      flex-direction: column;
      background: #10131b;
      border: 1px solid #2b3144;
      border-radius: 22px 22px 0 0;
      overflow: hidden;
      box-sizing: border-box;
    }
    .nxsl-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 14px 16px;
      border-bottom: 1px solid #202536;
      flex-shrink: 0;
    }
    .nxsl-title { font-size: 16px; font-weight: 700; color: #fff; }
    .nxsl-sub { font-size: 11.5px; color: #9ca3af; margin-top: 2px; }
    .nxsl-close {
      width: 36px; height: 36px; border-radius: 9999px;
      border: 1px solid #2f3444; background: #191d28; color: #e4e4e7;
      cursor: pointer; display: inline-flex; align-items: center; justify-content: center;
      flex-shrink: 0;
    }
    .nxsl-body {
      flex: 1; overflow-y: auto; padding: 14px 16px 20px;
      display: flex; flex-direction: column; gap: 11px;
    }
    .nxsl-card {
      border-radius: 15px;
      border: 1px solid #242938;
      background: #151924;
      padding: 12px 13px;
      display: flex;
      flex-direction: column;
      gap: 9px;
    }
    .nxsl-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      flex-wrap: wrap;
    }
    .nxsl-badge {
      padding: 2px 8px;
      border-radius: 9999px;
      font-size: 10.5px;
      font-weight: 700;
      border: 1px solid #353b50;
      background: #202432;
      color: #d4d4d8;
      white-space: nowrap;
    }
    .nxsl-badge.accent {
      background: #1e1b4b;
      border-color: #818cf8;
      color: #e0e7ff;
    }
    .nxsl-badge.keep {
      background: #064e3b;
      border-color: #10b981;
      color: #a7f3d0;
    }
    .nxsl-badge.dup {
      background: #450a0a;
      border-color: #f87171;
      color: #fecaca;
    }
    .nxsl-btn {
      min-height: 36px;
      padding: 6px 12px;
      border-radius: 10px;
      border: 1px solid #30374c;
      background: #1b202d;
      color: #f4f4f5;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
      touch-action: manipulation;
    }
    .nxsl-btn:disabled { opacity: 0.45; cursor: not-allowed; }
    .nxsl-btn.pri { background: #312e81; border-color: #6366f1; color: #eef2ff; }
    .nxsl-btn.sky { background: #0c354c; border-color: #38bdf8; color: #e0f2fe; }
    .nxsl-btn.danger { background: #7f1d1d; border-color: #ef4444; color: #fee2e2; }
    .nxsl-track-list {
      display: flex;
      flex-direction: column;
      gap: 4px;
      padding-top: 6px;
      border-top: 1px solid #222736;
      max-height: 220px;
      overflow-y: auto;
    }
    .nxsl-track-btn {
      width: 100%;
      text-align: left;
      padding: 7px 9px;
      border-radius: 9px;
      border: 1px solid #212636;
      background: #171c28;
      color: #f4f4f5;
      font-size: 12px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      cursor: pointer;
    }
    .nxsl-mode-bar {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 6px;
    }
    .nxsl-mode-btn {
      min-height: 36px;
      border-radius: 10px;
      border: 1px solid #2b3144;
      background: #171b26;
      color: #cbd5e1;
      font-size: 11px;
      font-weight: 700;
      padding: 4px 6px;
      cursor: pointer;
    }
    .nxsl-mode-btn.active {
      background: #0c354c;
      border-color: #38bdf8;
      color: #e0f2fe;
    }
    .nxsl-dup-item {
      display: flex;
      align-items: center;
      gap: 9px;
      padding: 8px 9px;
      border-radius: 10px;
      border: 1px solid #232838;
      background: #171b26;
      cursor: pointer;
    }
    .nxsl-dup-item.selected {
      border-color: #ef4444;
      background: #2b1215;
    }
    .nxsl-foot {
      padding: 10px 16px 14px;
      border-top: 1px solid #202536;
      background: #0e1118;
      display: flex;
      flex-direction: column;
      gap: 8px;
      flex-shrink: 0;
    }
    html[data-nx-bg="oled"] .nxsl-modal,
    html[data-nx-bg="oled-hc"] .nxsl-modal,
    html[data-nx-bg="oled"] .nxsl-card,
    html[data-nx-bg="oled-hc"] .nxsl-card,
    html[data-nx-bg="oled"] .nxsl-foot,
    html[data-nx-bg="oled-hc"] .nxsl-foot {
      background: #000000 !important;
      border-color: #27272a !important;
    }
  `;
  document.head.appendChild(st);
}

// =========================================================================
// 4. AUTO-GENERATED SMART PLAYLISTS
// =========================================================================

interface SmartPlaylistBucket {
  id: string;
  name: string;
  subtitle: string;
  tracks: SmartLibEntryLike[];
  totalDur: number;
}

function readWeeklyPlayCounts(): Record<string, number> {
  const counts: Record<string, number> = {};
  const cutoff = Date.now() - 7 * 24 * 60 * 60 * 1000;
  try {
    const raw = localStorage.getItem(PLAY_LOG_KEY);
    if (!raw) return counts;
    const parsed = JSON.parse(raw) as Record<string, { timestamps?: number[]; syncedAudioCount?: number }>;
    for (const [id, rec] of Object.entries(parsed || {})) {
      if (!rec) continue;
      let wk = 0;
      if (Array.isArray(rec.timestamps)) {
        for (const ts of rec.timestamps) {
          if (typeof ts === 'number' && ts >= cutoff) wk++;
        }
      }
      counts[id] = wk;
    }
  } catch {
    // ignore storage errors
  }
  return counts;
}

function buildSmartPlaylists(
  audioEntries: SmartLibEntryLike[],
  metaMap: Record<string, SmartLibTrackMetaLike>,
): SmartPlaylistBucket[] {
  const weekly = readWeeklyPlayCounts();
  const getDur = (e: SmartLibEntryLike) => metaMap[e.id]?.duration || e.durationSec || 0;
  const getAdded = (e: SmartLibEntryLike) => metaMap[e.id]?.addedAt || metaMap[e.id]?.importedAt || e.lastModified || 0;
  const sumDur = (arr: SmartLibEntryLike[]) => arr.reduce((acc, e) => acc + getDur(e), 0);

  const recentlyAdded = [...audioEntries]
    .sort((a, b) => getAdded(b) - getAdded(a))
    .slice(0, 50);

  const mostWeek = audioEntries
    .filter((e) => (weekly[e.id] || 0) > 0)
    .sort((a, b) => {
      const diff = (weekly[b.id] || 0) - (weekly[a.id] || 0);
      return diff !== 0 ? diff : (metaMap[b.id]?.playCount || 0) - (metaMap[a.id]?.playCount || 0);
    })
    .slice(0, 50);

  const neverPlayed = audioEntries.filter((e) => {
    const m = metaMap[e.id];
    const pc = m?.playCount || 0;
    const wk = weekly[e.id] || 0;
    return pc <= 0 && wk <= 0 && !(m?.lastPlayedAt && m.lastPlayedAt > 0);
  });

  const quickPicks = audioEntries.filter((e) => {
    const d = getDur(e);
    return d > 5 && d < 180;
  });

  const longMixes = audioEntries.filter((e) => getDur(e) >= 600);

  const favTracks = audioEntries.filter((e) => Boolean(metaMap[e.id]?.isFavorite));
  const favSet = new Set(favTracks.map((e) => e.id));
  const topCompanions = [...audioEntries]
    .filter((e) => !favSet.has(e.id) && (metaMap[e.id]?.playCount || 0) > 0)
    .sort((a, b) => (metaMap[b.id]?.playCount || 0) - (metaMap[a.id]?.playCount || 0))
    .slice(0, Math.max(0, 35 - favTracks.length));
  const favoritesMix = [...favTracks, ...topCompanions];

  return [
    {
      id: 'recent',
      name: 'Recently Added',
      subtitle: 'Newest songs imported into your library',
      tracks: recentlyAdded,
      totalDur: sumDur(recentlyAdded),
    },
    {
      id: 'week',
      name: 'Most Replayed This Week',
      subtitle: 'Your hottest tracks over the last 7 days',
      tracks: mostWeek,
      totalDur: sumDur(mostWeek),
    },
    {
      id: 'unplayed',
      name: 'Never Played',
      subtitle: 'Fresh songs waiting for their first spin',
      tracks: neverPlayed,
      totalDur: sumDur(neverPlayed),
    },
    {
      id: 'quick',
      name: 'Quick Picks (< 3 min)',
      subtitle: 'Fast, punchy songs under 3 minutes',
      tracks: quickPicks,
      totalDur: sumDur(quickPicks),
    },
    {
      id: 'long',
      name: 'Deep Cuts & Long Mixes (10m+)',
      subtitle: 'Extended sets, podcasts & live mixes',
      tracks: longMixes,
      totalDur: sumDur(longMixes),
    },
    {
      id: 'favmix',
      name: 'Favorites Mix',
      subtitle: 'Hearted songs blended with top replays',
      tracks: favoritesMix,
      totalDur: sumDur(favoritesMix),
    },
  ];
}

export function closeSmartPlaylistsModal(): void {
  document.getElementById(SP_MODAL_ID)?.remove();
}

export function openSmartPlaylistsModal(): void {
  if (typeof document === 'undefined') return;
  closeSmartPlaylistsModal();
  injectStyles();

  const audioEntries = deps?.getAudioEntries() || [];
  const metaMap = deps?.getTrackMetaMap() || {};
  const buckets = buildSmartPlaylists(audioEntries, metaMap);
  const expanded = new Set<string>();

  const backdrop = document.createElement('div');
  backdrop.id = SP_MODAL_ID;
  backdrop.className = 'nxsl-backdrop';
  backdrop.addEventListener('click', (ev) => {
    if (ev.target === backdrop) closeSmartPlaylistsModal();
  });

  const modal = document.createElement('div');
  modal.className = 'nxsl-modal';
  backdrop.appendChild(modal);

  const render = () => {
    modal.innerHTML = `
      <div class="nxsl-head">
        <div>
          <div class="nxsl-title">Smart Playlists</div>
          <div class="nxsl-sub">Auto-built live from your ${audioEntries.length} songs</div>
        </div>
        <button type="button" class="nxsl-close" data-sp-close aria-label="Close">✕</button>
      </div>
      <div class="nxsl-body">
        ${buckets
          .map((b) => {
            const isOpen = expanded.has(b.id);
            const hasTracks = b.tracks.length > 0;
            return `
              <div class="nxsl-card">
                <div class="nxsl-row">
                  <div style="min-width:0;flex:1;">
                    <div style="font-size:14px;font-weight:700;color:#fff;">${b.name}</div>
                    <div style="font-size:11.5px;color:#9ca3af;margin-top:2px;">${b.subtitle}</div>
                  </div>
                  <span class="nxsl-badge accent">${b.tracks.length} tracks${b.totalDur > 0 ? ` · ${fmtDur(b.totalDur)}` : ''}</span>
                </div>
                <div class="nxsl-row">
                  <div style="display:flex;gap:6px;flex-wrap:wrap;">
                    <button type="button" class="nxsl-btn sky" data-sp-play="${b.id}" ${hasTracks ? '' : 'disabled'}>▶ Play</button>
                    <button type="button" class="nxsl-btn" data-sp-shuf="${b.id}" ${b.tracks.length > 1 ? '' : 'disabled'}>Shuffle</button>
                    <button type="button" class="nxsl-btn pri" data-sp-save="${b.id}" ${hasTracks ? '' : 'disabled'}>Save Playlist</button>
                  </div>
                  ${
                    hasTracks
                      ? `<button type="button" class="nxsl-btn" data-sp-exp="${b.id}">${isOpen ? 'Hide' : 'Tracks'}</button>`
                      : ''
                  }
                </div>
                ${
                  isOpen && hasTracks
                    ? `
                  <div class="nxsl-track-list">
                    ${b.tracks
                      .slice(0, 45)
                      .map((t) => {
                        const title = metaMap[t.id]?.title || t.name.replace(/\.[^.]+$/, '');
                        const art = metaMap[t.id]?.artist;
                        const d = metaMap[t.id]?.duration || t.durationSec || 0;
                        return `
                          <button type="button" class="nxsl-track-btn" data-sp-one="${b.id}:${t.id}">
                            <span style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${title.replace(/</g, '&lt;')}${art && art !== '<unknown>' ? ` · <span style="color:#9ca3af">${art.replace(/</g, '&lt;')}</span>` : ''}</span>
                            <span style="font-family:monospace;font-size:11px;color:#9ca3af;flex-shrink:0;">${d > 0 ? fmtDur(d) : ''}</span>
                          </button>
                        `;
                      })
                      .join('')}
                  </div>
                `
                    : ''
                }
              </div>
            `;
          })
          .join('')}
      </div>
    `;

    modal.querySelector('[data-sp-close]')?.addEventListener('click', closeSmartPlaylistsModal);

    modal.querySelectorAll<HTMLButtonElement>('[data-sp-play]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const b = buckets.find((x) => x.id === btn.dataset.spPlay);
        if (!b || b.tracks.length === 0) return;
        const ids = b.tracks.map((t) => t.id);
        deps?.playAudioTrack(ids[0], ids);
        deps?.showToast(`Playing "${b.name}" (${ids.length} tracks)`);
        closeSmartPlaylistsModal();
      });
    });

    modal.querySelectorAll<HTMLButtonElement>('[data-sp-shuf]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const b = buckets.find((x) => x.id === btn.dataset.spShuf);
        if (!b || b.tracks.length === 0) return;
        const ids = b.tracks.map((t) => t.id);
        for (let i = ids.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          const tmp = ids[i];
          ids[i] = ids[j];
          ids[j] = tmp;
        }
        deps?.playAudioTrack(ids[0], ids);
        deps?.showToast(`Shuffling "${b.name}"`);
        closeSmartPlaylistsModal();
      });
    });

    modal.querySelectorAll<HTMLButtonElement>('[data-sp-save]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const b = buckets.find((x) => x.id === btn.dataset.spSave);
        if (!b || b.tracks.length === 0) return;
        deps?.createPlaylistWithTracks(
          b.name,
          b.tracks.map((t) => t.id),
        );
      });
    });

    modal.querySelectorAll<HTMLButtonElement>('[data-sp-exp]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.spExp || '';
        if (expanded.has(id)) expanded.delete(id);
        else expanded.add(id);
        render();
      });
    });

    modal.querySelectorAll<HTMLButtonElement>('[data-sp-one]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const [bId, ...rest] = (btn.dataset.spOne || '').split(':');
        const tId = rest.join(':');
        const b = buckets.find((x) => x.id === bId);
        if (!b || !tId) return;
        deps?.playAudioTrack(
          tId,
          b.tracks.map((t) => t.id),
        );
        closeSmartPlaylistsModal();
      });
    });
  };

  render();
  document.body.appendChild(backdrop);
}

// =========================================================================
// 5. DUPLICATE TRACK & MEDIA CLEANER
// =========================================================================

type DupMatchMode = 'smart' | 'exact' | 'title';

interface DuplicateGroup {
  key: string;
  label: string;
  items: SmartLibEntryLike[];
  keepId: string;
}

function normalizeBaseName(name: string): string {
  return name
    .replace(/\.[^.]+$/, '')
    .replace(/\s*\(\d+\)\s*$/g, '')
    .replace(/\s*-\s*copy(?:\s*\d*)?$/gi, '')
    .replace(/[_\s]+/g, ' ')
    .trim()
    .toLowerCase();
}

function scanDuplicates(
  audioEntries: SmartLibEntryLike[],
  videoEntries: SmartLibEntryLike[],
  trackMeta: Record<string, SmartLibTrackMetaLike>,
  videoMeta: Record<string, SmartLibVideoMetaLike>,
  mode: DupMatchMode,
): DuplicateGroup[] {
  const all = [...audioEntries, ...videoEntries];
  const map = new Map<string, SmartLibEntryLike[]>();

  for (const e of all) {
    const isVid = e.category === 'video';
    const normName = normalizeBaseName(e.name);
    const metaTitle = !isVid ? normalizeBaseName(trackMeta[e.id]?.title || '') : '';
    const titleKey = metaTitle && metaTitle !== '<unknown>' ? metaTitle : normName;
    const dur = Math.round(isVid ? (videoMeta[e.id]?.duration || e.durationSec || 0) : (trackMeta[e.id]?.duration || e.durationSec || 0));

    let bucketKey = '';
    if (mode === 'exact') {
      bucketKey = `${e.category || 'file'}:${e.name.trim().toLowerCase()}:${e.size}`;
    } else if (mode === 'title') {
      bucketKey = `${e.category || 'file'}:${titleKey}`;
    } else {
      // Smart: match by normalized base name + (duration bucket 2s if known else size bucket 2%)
      const sizeBucket = Math.round((e.size || 0) / Math.max(1024, Math.floor((e.size || 0) * 0.02)));
      const durBucket = dur > 0 ? `d${Math.round(dur / 2)}` : `s${sizeBucket}`;
      bucketKey = `${e.category || 'file'}:${normName}:${durBucket}`;
    }

    if (!bucketKey) continue;
    const arr = map.get(bucketKey);
    if (arr) arr.push(e);
    else map.set(bucketKey, [e]);
  }

  const groups: DuplicateGroup[] = [];
  for (const [key, items] of map.entries()) {
    if (items.length < 2) continue;
    // Prefer keeping favorite, rich metadata, or oldest clean filename
    const sorted = [...items].sort((a, b) => {
      const aFav = trackMeta[a.id]?.isFavorite ? 1 : 0;
      const bFav = trackMeta[b.id]?.isFavorite ? 1 : 0;
      if (aFav !== bFav) return bFav - aFav;
      const aCopy = /\(\d+\)\.[^.]+$/.test(a.name) ? 1 : 0;
      const bCopy = /\(\d+\)\.[^.]+$/.test(b.name) ? 1 : 0;
      if (aCopy !== bCopy) return aCopy - bCopy;
      return (b.size || 0) - (a.size || 0);
    });
    const keep = sorted[0];
    groups.push({
      key,
      label: keep.name,
      items: sorted,
      keepId: keep.id,
    });
  }

  groups.sort((a, b) => {
    const aBytes = a.items.slice(1).reduce((s, e) => s + (e.size || 0), 0);
    const bBytes = b.items.slice(1).reduce((s, e) => s + (e.size || 0), 0);
    return bBytes - aBytes;
  });

  return groups;
}

export function closeDuplicateCleanerModal(): void {
  document.getElementById(DUP_MODAL_ID)?.remove();
}

export function openDuplicateCleanerModal(): void {
  if (typeof document === 'undefined') return;
  closeDuplicateCleanerModal();
  injectStyles();

  let mode: DupMatchMode = 'smart';
  let groups: DuplicateGroup[] = [];
  const selectedIds = new Set<string>();
  let confirmArmed = false;
  let busy = false;

  const recompute = () => {
    const audio = deps?.getAudioEntries() || [];
    const videos = deps?.getVideoEntries() || [];
    const tMeta = deps?.getTrackMetaMap() || {};
    const vMeta = deps?.getVideoMetaMap() || {};
    groups = scanDuplicates(audio, videos, tMeta, vMeta, mode);
    selectedIds.clear();
    for (const g of groups) {
      for (const item of g.items) {
        if (item.id !== g.keepId) selectedIds.add(item.id);
      }
    }
    confirmArmed = false;
  };

  recompute();

  const backdrop = document.createElement('div');
  backdrop.id = DUP_MODAL_ID;
  backdrop.className = 'nxsl-backdrop';
  backdrop.addEventListener('click', (ev) => {
    if (ev.target === backdrop && !busy) closeDuplicateCleanerModal();
  });

  const modal = document.createElement('div');
  modal.className = 'nxsl-modal';
  backdrop.appendChild(modal);

  const render = () => {
    const allItems = new Map<string, SmartLibEntryLike>();
    for (const g of groups) {
      for (const it of g.items) allItems.set(it.id, it);
    }
    let selectedBytes = 0;
    selectedIds.forEach((id) => {
      selectedBytes += allItems.get(id)?.size || 0;
    });

    const extraTotal = groups.reduce((acc, g) => acc + Math.max(0, g.items.length - 1), 0);

    modal.innerHTML = `
      <div class="nxsl-head">
        <div>
          <div class="nxsl-title">Duplicate Finder &amp; Cleaner</div>
          <div class="nxsl-sub">${
            groups.length > 0
              ? `${groups.length} group(s) · ${extraTotal} duplicate copy(s) found`
              : 'No duplicate tracks or videos detected'
          }</div>
        </div>
        <button type="button" class="nxsl-close" data-dup-close aria-label="Close" ${busy ? 'disabled' : ''}>✕</button>
      </div>
      <div class="nxsl-body">
        <div class="nxsl-mode-bar">
          <button type="button" class="nxsl-mode-btn ${mode === 'smart' ? 'active' : ''}" data-dup-mode="smart">Smart Match</button>
          <button type="button" class="nxsl-mode-btn ${mode === 'exact' ? 'active' : ''}" data-dup-mode="exact">Exact Size</button>
          <button type="button" class="nxsl-mode-btn ${mode === 'title' ? 'active' : ''}" data-dup-mode="title">Same Title</button>
        </div>

        ${
          groups.length === 0
            ? `
          <div class="nxsl-card" style="text-align:center;padding:24px 16px;">
            <div style="font-size:14.5px;font-weight:700;">Your library is clean!</div>
            <div style="font-size:12px;color:#9ca3af;margin-top:4px;">No duplicate audio or video files matched "${mode}" mode. Try "Same Title" to catch different formats of the same song.</div>
          </div>
        `
            : groups
                .map((g) => {
                  return `
                  <div class="nxsl-card">
                    <div class="nxsl-row">
                      <span style="font-size:13px;font-weight:700;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:75%;">${g.label.replace(/</g, '&lt;')}</span>
                      <span class="nxsl-badge">${g.items.length} copies</span>
                    </div>
                    <div style="display:flex;flex-direction:column;gap:5px;">
                      ${g.items
                        .map((item) => {
                          const isKeep = item.id === g.keepId;
                          const isSel = selectedIds.has(item.id);
                          const fld = item.folderPath || 'Library';
                          return `
                            <div class="nxsl-dup-item ${isSel ? 'selected' : ''}" data-dup-item="${item.id}" role="checkbox" aria-checked="${isSel}">
                              <input type="checkbox" ${isSel ? 'checked' : ''} style="width:16px;height:16px;accent-color:#ef4444;flex-shrink:0;pointer-events:none;" />
                              <div style="min-width:0;flex:1;">
                                <div style="font-size:12.5px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${item.name.replace(/</g, '&lt;')}</div>
                                <div style="font-size:11px;color:#9ca3af;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${fld.replace(/</g, '&lt;')} · ${fmtBytes(item.size)}</div>
                              </div>
                              <span class="nxsl-badge ${isKeep ? 'keep' : 'dup'}">${isKeep ? 'Keep' : 'Duplicate'}</span>
                            </div>
                          `;
                        })
                        .join('')}
                    </div>
                  </div>
                `;
                })
                .join('')
        }
      </div>
      ${
        groups.length > 0
          ? `
        <div class="nxsl-foot">
          <div class="nxsl-row">
            <div style="display:flex;gap:6px;">
              <button type="button" class="nxsl-btn" data-dup-all ${busy ? 'disabled' : ''}>Select Extras</button>
              <button type="button" class="nxsl-btn" data-dup-none ${busy ? 'disabled' : ''}>Clear</button>
            </div>
            <span style="font-size:12px;font-weight:700;color:#fca5a5;">${selectedIds.size} selected · ${fmtBytes(selectedBytes)}</span>
          </div>
          ${
            confirmArmed
              ? `
            <div style="display:flex;gap:8px;align-items:center;">
              <button type="button" class="nxsl-btn danger" data-dup-confirm style="flex:1;min-height:42px;" ${busy ? 'disabled' : ''}>${busy ? 'Deleting…' : `Confirm Delete ${selectedIds.size} Copy(s)`}</button>
              <button type="button" class="nxsl-btn" data-dup-cancel ${busy ? 'disabled' : ''}>Cancel</button>
            </div>
          `
              : `<button type="button" class="nxsl-btn danger" data-dup-del style="width:100%;min-height:42px;" ${selectedIds.size === 0 || busy ? 'disabled' : ''}>Delete Selected Duplicates (${fmtBytes(selectedBytes)})</button>`
          }
        </div>
      `
          : ''
      }
    `;

    modal.querySelector('[data-dup-close]')?.addEventListener('click', () => !busy && closeDuplicateCleanerModal());

    modal.querySelectorAll<HTMLButtonElement>('[data-dup-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (busy) return;
        mode = (btn.dataset.dupMode as DupMatchMode) || 'smart';
        recompute();
        render();
      });
    });

    modal.querySelectorAll<HTMLElement>('[data-dup-item]').forEach((row) => {
      row.addEventListener('click', () => {
        if (busy) return;
        const id = row.dataset.dupItem || '';
        if (!id) return;
        if (selectedIds.has(id)) selectedIds.delete(id);
        else selectedIds.add(id);
        confirmArmed = false;
        render();
      });
    });

    modal.querySelector('[data-dup-all]')?.addEventListener('click', () => {
      selectedIds.clear();
      for (const g of groups) {
        for (const it of g.items) {
          if (it.id !== g.keepId) selectedIds.add(it.id);
        }
      }
      confirmArmed = false;
      render();
    });

    modal.querySelector('[data-dup-none]')?.addEventListener('click', () => {
      selectedIds.clear();
      confirmArmed = false;
      render();
    });

    modal.querySelector('[data-dup-del]')?.addEventListener('click', () => {
      if (selectedIds.size === 0) return;
      confirmArmed = true;
      render();
    });

    modal.querySelector('[data-dup-cancel]')?.addEventListener('click', () => {
      confirmArmed = false;
      render();
    });

    modal.querySelector('[data-dup-confirm]')?.addEventListener('click', async () => {
      if (busy || selectedIds.size === 0) return;
      const toDelete = Array.from(selectedIds)
        .map((id) => allItems.get(id))
        .filter((x): x is SmartLibEntryLike => Boolean(x));
      if (toDelete.length === 0) return;
      busy = true;
      render();
      try {
        await deps?.deleteEntries(toDelete);
        recompute();
      } catch (err) {
        deps?.showToast(err instanceof Error ? err.message : 'Failed to delete duplicates');
      } finally {
        busy = false;
        render();
      }
    });
  };

  render();
  document.body.appendChild(backdrop);
}
