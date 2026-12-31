/**
 * Offline Mood Tags & 1–5 Star Ratings for NEXUS #1.
 * Tag any song with moods (Chill, Gym, Drive, Sad, Focus, Party, Sleep, Happy)
 * and star ratings, filter your library, and launch an instant shuffle queue or playlist.
 * Persists in 'nexus_mood_ratings_v1'.
 * Zero backdrop-filter, zero window.alert/confirm/open.
 */

export const MOOD_PRESETS = [
  'Chill',
  'Gym',
  'Drive',
  'Sad',
  'Focus',
  'Party',
  'Sleep',
  'Happy',
] as const;

export type MoodTag = (typeof MOOD_PRESETS)[number];

export interface MrAudioEntryLike {
  id: string;
  name: string;
  folderPath?: string;
}

export interface MrTrackMetaLike {
  id: string;
  title?: string;
  artist?: string;
}

export interface MoodRatingsDeps {
  getAudioEntries: () => MrAudioEntryLike[];
  getTrackMetaMap: () => Record<string, MrTrackMetaLike>;
  getCurrentTrackId: () => string | null;
  playAudioTrack: (id: string, queueIds?: string[]) => void;
  createPlaylistWithTracks: (name: string, trackIds: string[]) => void;
  showToast: (msg: string) => void;
}

export interface TrackMoodRating {
  rating: number; // 0..5
  moods: string[];
  updatedAt: number;
}

const STORE_KEY = 'nexus_mood_ratings_v1';
const STYLE_ID = 'nexus-mood-ratings-styles';
const MODAL_ID = 'nexus-mood-ratings-modal';

let deps: MoodRatingsDeps | null = null;
let cachedMap: Record<string, TrackMoodRating> | null = null;

function esc(s: string): string {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function loadMap(): Record<string, TrackMoodRating> {
  if (cachedMap) return cachedMap;
  const out: Record<string, TrackMoodRating> = {};
  try {
    const raw = JSON.parse(localStorage.getItem(STORE_KEY) || '{}');
    if (raw && typeof raw === 'object') {
      for (const [id, val] of Object.entries(raw as Record<string, any>)) {
        if (!val || typeof val !== 'object') continue;
        const rating = Math.max(0, Math.min(5, Math.floor(Number(val.rating) || 0)));
        const rawMoods: string[] = Array.isArray(val.moods)
          ? val.moods.filter((m: unknown): m is string => typeof m === 'string' && m.trim().length > 0)
          : [];
        const moods: string[] = Array.from(new Set(rawMoods)).slice(0, 8);
        if (rating > 0 || moods.length > 0) {
          out[id] = { rating, moods, updatedAt: Number(val.updatedAt) || 0 };
        }
      }
    }
  } catch {}
  cachedMap = out;
  return out;
}

function saveMap(): void {
  if (!cachedMap) return;
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(cachedMap));
  } catch {}
}

export function reloadMoodRatingsCache(): void {
  cachedMap = null;
  loadMap();
}

export function getMoodRatingCount(): number {
  return Object.keys(loadMap()).length;
}

export function getMoodRatingsLabel(): string {
  const n = getMoodRatingCount();
  return n > 0 ? `${n} tagged` : 'Tag';
}

export function getTrackMoodRating(trackId: string): TrackMoodRating {
  const m = loadMap()[trackId];
  return m ? { rating: m.rating, moods: [...m.moods], updatedAt: m.updatedAt } : { rating: 0, moods: [], updatedAt: 0 };
}

export function setTrackRating(trackId: string, rating: number): TrackMoodRating {
  const map = loadMap();
  const cur = getTrackMoodRating(trackId);
  const nextRating = Math.max(0, Math.min(5, Math.floor(rating)));
  const next: TrackMoodRating = {
    rating: cur.rating === nextRating ? 0 : nextRating,
    moods: cur.moods,
    updatedAt: Date.now(),
  };
  if (next.rating === 0 && next.moods.length === 0) delete map[trackId];
  else map[trackId] = next;
  saveMap();
  return next;
}

export function toggleTrackMood(trackId: string, mood: string): TrackMoodRating {
  const map = loadMap();
  const cur = getTrackMoodRating(trackId);
  const has = cur.moods.includes(mood);
  const moods = has ? cur.moods.filter((x) => x !== mood) : [...cur.moods, mood].slice(0, 8);
  const next: TrackMoodRating = { rating: cur.rating, moods, updatedAt: Date.now() };
  if (next.rating === 0 && next.moods.length === 0) delete map[trackId];
  else map[trackId] = next;
  saveMap();
  return next;
}

export function setMoodRatingsDeps(next: MoodRatingsDeps): void {
  deps = next;
}

function shuffle<T>(arr: T[]): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function injectStyles(): void {
  if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    .nxmr-backdrop {
      position: fixed; inset: 0; z-index: 98;
      background: rgba(5, 7, 11, 0.89);
      display: flex; align-items: flex-end; justify-content: center;
      font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      color: #f4f4f5;
    }
    @media (min-width: 640px) {
      .nxmr-backdrop { align-items: center; padding: 16px; }
      .nxmr-sheet { border-radius: 20px !important; max-height: min(88dvh, 720px) !important; }
    }
    .nxmr-sheet {
      width: 100%; max-width: 540px; max-height: 89dvh;
      display: flex; flex-direction: column;
      background: #10131c; border: 1px solid #262e42;
      border-radius: 20px 20px 0 0; overflow: hidden; box-sizing: border-box;
    }
    .nxmr-head {
      display: flex; align-items: center; justify-content: space-between; gap: 10px;
      padding: 14px 16px 12px; border-bottom: 1px solid #1e2433;
    }
    .nxmr-title { font-size: 16px; font-weight: 700; color: #fafafa; }
    .nxmr-sub { font-size: 11.5px; color: #94a3b8; margin-top: 2px; }
    .nxmr-close {
      width: 36px; height: 36px; border-radius: 9999px;
      border: 1px solid #2f384e; background: #181e2c; color: #e2e8f0;
      display: inline-flex; align-items: center; justify-content: center; cursor: pointer;
    }
    .nxmr-body {
      flex: 1; overflow-y: auto; padding: 14px 16px 20px;
      display: flex; flex-direction: column; gap: 12px;
    }
    .nxmr-card {
      border: 1px solid #232b3d; background: #151a26;
      border-radius: 14px; padding: 12px;
      display: flex; flex-direction: column; gap: 10px;
    }
    .nxmr-lbl { font-size: 12.5px; font-weight: 600; color: #e2e8f0; }
    .nxmr-hint { font-size: 11px; color: #94a3b8; }
    .nxmr-stars { display: flex; gap: 6px; }
    .nxmr-star {
      width: 38px; height: 38px; border-radius: 10px;
      border: 1px solid #2d364d; background: #1a2132; color: #64748b;
      font-size: 19px; line-height: 1; cursor: pointer;
      display: inline-flex; align-items: center; justify-content: center;
    }
    .nxmr-star.is-on { color: #fbbf24; border-color: #d97706; background: #3b260b; }
    .nxmr-chips { display: flex; flex-wrap: wrap; gap: 6px; }
    .nxmr-chip {
      min-height: 31px; padding: 0 10px; border-radius: 9999px;
      border: 1px solid #2d364d; background: #182030; color: #cbd5e1;
      font-size: 11.5px; font-weight: 600; cursor: pointer;
    }
    .nxmr-chip.is-on { background: #155e75; border-color: #22d3ee; color: #ecfeff; }
    .nxmr-btn {
      min-height: 36px; padding: 0 12px; border-radius: 10px;
      border: 1px solid #303a52; background: #1b2232; color: #f1f5f9;
      font-size: 12px; font-weight: 600; cursor: pointer;
    }
    .nxmr-btn.is-accent { background: #0e7490; border-color: #22d3ee; color: #ffffff; }
    .nxmr-item {
      display: flex; align-items: center; justify-content: space-between; gap: 8px;
      padding: 9px 10px; border-radius: 10px; border: 1px solid #222a3c; background: #101521;
    }
    .nxmr-name { font-size: 12.5px; font-weight: 600; color: #f4f4f5; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .nxmr-tabs { display: flex; gap: 6px; }
  `;
  document.head.appendChild(style);
}

export function closeMoodRatingsModal(): void {
  document.getElementById(MODAL_ID)?.remove();
}

export function openMoodRatingsModal(opts?: { trackId?: string }): void {
  if (typeof document === 'undefined' || !deps) return;
  injectStyles();
  closeMoodRatingsModal();

  let activeFilter: string = 'all';
  let activeTab: 'rate' | 'browse' = opts?.trackId ? 'rate' : deps.getCurrentTrackId() ? 'rate' : 'browse';
  let targetTrackId = opts?.trackId || deps.getCurrentTrackId() || '';

  const backdrop = document.createElement('div');
  backdrop.id = MODAL_ID;
  backdrop.className = 'nxmr-backdrop';
  const sheet = document.createElement('div');
  sheet.className = 'nxmr-sheet';
  backdrop.appendChild(sheet);

  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) closeMoodRatingsModal();
  });

  const render = () => {
    if (!deps) return;
    const entries = deps.getAudioEntries();
    const metaMap = deps.getTrackMetaMap();
    const map = loadMap();
    if (!targetTrackId && entries[0]) targetTrackId = entries[0].id;
    const targetEntry = entries.find((e) => e.id === targetTrackId);
    const targetMeta = targetEntry ? metaMap[targetEntry.id] : undefined;
    const targetTitle = targetEntry ? targetMeta?.title || targetEntry.name.replace(/\.[^/.]+$/, '') : 'No song selected';
    const targetArtist = targetMeta?.artist || targetEntry?.folderPath || '';
    const targetMR = targetTrackId ? getTrackMoodRating(targetTrackId) : { rating: 0, moods: [], updatedAt: 0 };

    const getName = (e: MrAudioEntryLike) => metaMap[e.id]?.title || e.name.replace(/\.[^/.]+$/, '');

    const filtered = entries.filter((e) => {
      const mr = map[e.id];
      if (activeFilter === 'all') return Boolean(mr);
      if (activeFilter === '5star') return (mr?.rating || 0) >= 5;
      if (activeFilter === '4star') return (mr?.rating || 0) >= 4;
      if (activeFilter === 'unrated') return !mr || mr.rating === 0;
      return Boolean(mr && mr.moods.includes(activeFilter));
    });

    const filterLabel =
      activeFilter === 'all'
        ? 'All Tagged'
        : activeFilter === '5star'
        ? '5★ Favorites'
        : activeFilter === '4star'
        ? '4★+ Top Rated'
        : activeFilter === 'unrated'
        ? 'Unrated'
        : `${activeFilter} Mix`;

    sheet.innerHTML = `
      <div class="nxmr-head">
        <div>
          <div class="nxmr-title">Mood Tags &amp; Star Ratings</div>
          <div class="nxmr-sub">Offline moods, ratings &amp; instant mix queues</div>
        </div>
        <button type="button" class="nxmr-close" data-nxmr-close aria-label="Close">✕</button>
      </div>
      <div class="nxmr-body">
        <div class="nxmr-tabs">
          <button type="button" class="nxmr-btn ${activeTab === 'rate' ? 'is-accent' : ''}" data-nxmr-tab="rate" style="flex:1;">Tag &amp; Rate Song</button>
          <button type="button" class="nxmr-btn ${activeTab === 'browse' ? 'is-accent' : ''}" data-nxmr-tab="browse" style="flex:1;">Mood Mixer (${Object.keys(map).length})</button>
        </div>

        ${
          activeTab === 'rate'
            ? `
          <div class="nxmr-card">
            <div>
              <div class="nxmr-name">${esc(targetTitle)}</div>
              <div class="nxmr-hint">${esc(targetArtist || 'Select a song to rate & tag')}</div>
            </div>
            <div>
              <div class="nxmr-hint" style="margin-bottom:6px;">Star Rating (tap again to clear)</div>
              <div class="nxmr-stars">
                ${[1, 2, 3, 4, 5]
                  .map(
                    (n) =>
                      `<button type="button" class="nxmr-star ${targetMR.rating >= n ? 'is-on' : ''}" data-nxmr-star="${n}" aria-label="${n} stars">★</button>`,
                  )
                  .join('')}
              </div>
            </div>
            <div>
              <div class="nxmr-hint" style="margin-bottom:6px;">Mood Tags</div>
              <div class="nxmr-chips">
                ${MOOD_PRESETS.map(
                  (m) =>
                    `<button type="button" class="nxmr-chip ${targetMR.moods.includes(m) ? 'is-on' : ''}" data-nxmr-mood="${m}">${m}</button>`,
                ).join('')}
              </div>
            </div>
          </div>

          <div class="nxmr-card">
            <div class="nxmr-lbl">Quick Switch Song</div>
            <div style="display:flex;flex-direction:column;gap:6px;max-height:220px;overflow-y:auto;">
              ${entries
                .slice(0, 50)
                .map((e) => {
                  const mr = map[e.id];
                  const active = e.id === targetTrackId;
                  return `<button type="button" class="nxmr-item" data-nxmr-pick="${esc(e.id)}" style="text-align:left;cursor:pointer;${active ? 'border-color:#22d3ee;' : ''}">
                    <div style="min-width:0;flex:1;">
                      <div class="nxmr-name">${esc(getName(e))}</div>
                      <div class="nxmr-hint">${mr?.rating ? '★'.repeat(mr.rating) : 'No stars'}${mr?.moods?.length ? ` · ${esc(mr.moods.join(', '))}` : ''}</div>
                    </div>
                  </button>`;
                })
                .join('')}
            </div>
          </div>
        `
            : `
          <div class="nxmr-card">
            <div class="nxmr-chips">
              <button type="button" class="nxmr-chip ${activeFilter === 'all' ? 'is-on' : ''}" data-nxmr-flt="all">All Tagged</button>
              <button type="button" class="nxmr-chip ${activeFilter === '5star' ? 'is-on' : ''}" data-nxmr-flt="5star">5★</button>
              <button type="button" class="nxmr-chip ${activeFilter === '4star' ? 'is-on' : ''}" data-nxmr-flt="4star">4★+</button>
              ${MOOD_PRESETS.map(
                (m) =>
                  `<button type="button" class="nxmr-chip ${activeFilter === m ? 'is-on' : ''}" data-nxmr-flt="${m}">${m}</button>`,
              ).join('')}
              <button type="button" class="nxmr-chip ${activeFilter === 'unrated' ? 'is-on' : ''}" data-nxmr-flt="unrated">Unrated</button>
            </div>
            <div style="display:flex;gap:8px;flex-wrap:wrap;">
              <button type="button" class="nxmr-btn is-accent" data-nxmr-shuffle style="flex:1;" ${filtered.length === 0 ? 'disabled' : ''}>Shuffle ${esc(filterLabel)} (${filtered.length})</button>
              <button type="button" class="nxmr-btn" data-nxmr-savepl ${filtered.length === 0 ? 'disabled' : ''}>Save Playlist</button>
            </div>
          </div>

          <div class="nxmr-card">
            ${
              filtered.length === 0
                ? `<div class="nxmr-hint">No songs match “${esc(filterLabel)}” yet. Switch to Tag &amp; Rate Song to add ratings or moods.</div>`
                : filtered
                    .slice(0, 60)
                    .map((e) => {
                      const mr = map[e.id];
                      return `<div class="nxmr-item">
                        <div style="min-width:0;flex:1;">
                          <div class="nxmr-name">${esc(getName(e))}</div>
                          <div class="nxmr-hint">${mr?.rating ? '★'.repeat(mr.rating) : 'Unrated'}${mr?.moods?.length ? ` · ${esc(mr.moods.join(', '))}` : ''}</div>
                        </div>
                        <div style="display:flex;gap:5px;">
                          <button type="button" class="nxmr-chip" data-nxmr-edit="${esc(e.id)}">Tag</button>
                          <button type="button" class="nxmr-chip is-on" data-nxmr-play="${esc(e.id)}">Play</button>
                        </div>
                      </div>`;
                    })
                    .join('')
            }
          </div>
        `
        }
      </div>
    `;

    sheet.querySelector('[data-nxmr-close]')?.addEventListener('click', closeMoodRatingsModal);
    sheet.querySelectorAll<HTMLButtonElement>('[data-nxmr-tab]').forEach((b) => {
      b.addEventListener('click', () => {
        activeTab = b.dataset.nxmrTab === 'browse' ? 'browse' : 'rate';
        render();
      });
    });
    sheet.querySelectorAll<HTMLButtonElement>('[data-nxmr-star]').forEach((b) => {
      b.addEventListener('click', () => {
        if (!targetTrackId) return;
        const n = Number(b.dataset.nxmrStar) || 0;
        const res = setTrackRating(targetTrackId, n);
        deps?.showToast(res.rating > 0 ? `Rated ${res.rating}★` : 'Rating cleared');
        render();
      });
    });
    sheet.querySelectorAll<HTMLButtonElement>('[data-nxmr-mood]').forEach((b) => {
      b.addEventListener('click', () => {
        if (!targetTrackId) return;
        const mood = b.dataset.nxmrMood || '';
        if (!mood) return;
        const res = toggleTrackMood(targetTrackId, mood);
        deps?.showToast(res.moods.includes(mood) ? `Added mood: ${mood}` : `Removed mood: ${mood}`);
        render();
      });
    });
    sheet.querySelectorAll<HTMLButtonElement>('[data-nxmr-pick]').forEach((b) => {
      b.addEventListener('click', () => {
        targetTrackId = b.dataset.nxmrPick || '';
        render();
      });
    });
    sheet.querySelectorAll<HTMLButtonElement>('[data-nxmr-flt]').forEach((b) => {
      b.addEventListener('click', () => {
        activeFilter = b.dataset.nxmrFlt || 'all';
        render();
      });
    });
    sheet.querySelector('[data-nxmr-shuffle]')?.addEventListener('click', () => {
      if (filtered.length === 0) return;
      const ids = shuffle(filtered.map((e) => e.id));
      deps?.playAudioTrack(ids[0], ids);
      deps?.showToast(`Playing ${filterLabel} (${ids.length})`);
      closeMoodRatingsModal();
    });
    sheet.querySelector('[data-nxmr-savepl]')?.addEventListener('click', () => {
      if (filtered.length === 0) return;
      deps?.createPlaylistWithTracks(filterLabel, filtered.map((e) => e.id));
      deps?.showToast(`Saved playlist “${filterLabel}”`);
    });
    sheet.querySelectorAll<HTMLButtonElement>('[data-nxmr-edit]').forEach((b) => {
      b.addEventListener('click', () => {
        targetTrackId = b.dataset.nxmrEdit || '';
        activeTab = 'rate';
        render();
      });
    });
    sheet.querySelectorAll<HTMLButtonElement>('[data-nxmr-play]').forEach((b) => {
      b.addEventListener('click', () => {
        const id = b.dataset.nxmrPlay || '';
        if (!id) return;
        deps?.playAudioTrack(
          id,
          filtered.map((e) => e.id),
        );
        closeMoodRatingsModal();
      });
    });
  };

  render();
  document.body.appendChild(backdrop);
}
