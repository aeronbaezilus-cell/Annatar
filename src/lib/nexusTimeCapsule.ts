/**
 * Forgotten Favorites & Time Capsule for NEXUS #1.
 * Finds songs you loved (high play count) but haven't heard in weeks,
 * plus "Played Around This Date" highlights from 'nexus_play_log_v1'.
 * Persists threshold preferences in 'nexus_time_capsule_v1'.
 * Zero backdrop-filter, zero window.alert/confirm/open.
 */

export interface TcAudioEntryLike {
  id: string;
  name: string;
  folderPath?: string;
}

export interface TcTrackMetaLike {
  id: string;
  title?: string;
  artist?: string;
  playCount?: number;
  lastPlayedAt?: number;
  isFavorite?: boolean;
}

export interface TimeCapsuleDeps {
  getAudioEntries: () => TcAudioEntryLike[];
  getTrackMetaMap: () => Record<string, TcTrackMetaLike>;
  playAudioTrack: (id: string, queueIds?: string[]) => void;
  createPlaylistWithTracks: (name: string, trackIds: string[]) => void;
  showToast: (msg: string) => void;
}

const PREF_KEY = 'nexus_time_capsule_v1';
const PLAY_LOG_KEY = 'nexus_play_log_v1';
const STYLE_ID = 'nexus-time-capsule-styles';
const MODAL_ID = 'nexus-time-capsule-modal';

let deps: TimeCapsuleDeps | null = null;

function esc(s: string): string {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function loadPref(): { minDays: number; minPlays: number } {
  try {
    const raw = JSON.parse(localStorage.getItem(PREF_KEY) || 'null');
    const minDays = Number(raw?.minDays);
    const minPlays = Number(raw?.minPlays);
    return {
      minDays: Number.isFinite(minDays) && minDays >= 3 && minDays <= 365 ? Math.round(minDays) : 14,
      minPlays: Number.isFinite(minPlays) && minPlays >= 1 && minPlays <= 50 ? Math.round(minPlays) : 2,
    };
  } catch {
    return { minDays: 14, minPlays: 2 };
  }
}

function savePref(p: { minDays: number; minPlays: number }): void {
  try {
    localStorage.setItem(PREF_KEY, JSON.stringify(p));
  } catch {}
}

function fmtAgo(ts: number): string {
  if (!ts) return 'Long ago';
  const days = Math.floor((Date.now() - ts) / 86400000);
  if (days < 1) return 'Today';
  if (days === 1) return 'Yesterday';
  if (days < 30) return `${days}d ago`;
  const months = Math.floor(days / 30);
  if (months < 12) return `${months}mo ago`;
  return `${Math.floor(days / 365)}y ago`;
}

export function setTimeCapsuleDeps(next: TimeCapsuleDeps): void {
  deps = next;
}

function computeCapsule(minDays: number, minPlays: number) {
  const entries = deps?.getAudioEntries() || [];
  const metaMap = deps?.getTrackMetaMap() || {};
  const entryMap = new Map(entries.map((e) => [e.id, e]));
  const now = Date.now();
  const cutoff = now - minDays * 86400000;

  // Read play log for last timestamp fallback & "Throwback Around This Day"
  const logLast = new Map<string, number>();
  const logCounts = new Map<string, number>();
  const throwbackIds = new Set<string>();
  const today = new Date();
  const todayDom = today.getDate();

  try {
    const raw = JSON.parse(localStorage.getItem(PLAY_LOG_KEY) || '{}');
    if (raw && typeof raw === 'object') {
      for (const [id, val] of Object.entries(raw as Record<string, any>)) {
        if (!val || typeof val !== 'object') continue;
        const tsList = Array.isArray(val.timestamps) ? val.timestamps : [];
        let maxTs = 0;
        for (const ts of tsList) {
          if (typeof ts !== 'number' || !Number.isFinite(ts) || ts <= 0) continue;
          if (ts > maxTs) maxTs = ts;
          const daysOld = (now - ts) / 86400000;
          if (daysOld >= 20) {
            const d = new Date(ts);
            if (Math.abs(d.getDate() - todayDom) <= 2) {
              throwbackIds.add(id);
            }
          }
        }
        if (maxTs > 0) logLast.set(id, maxTs);
        if (tsList.length > 0) logCounts.set(id, tsList.length);
      }
    }
  } catch {}

  const forgotten: Array<{
    id: string;
    title: string;
    artist: string;
    plays: number;
    lastPlayedAt: number;
    fav: boolean;
  }> = [];

  for (const e of entries) {
    const m = metaMap[e.id];
    const plays = Math.max(Number(m?.playCount) || 0, logCounts.get(e.id) || 0);
    const lastPlayedAt = Math.max(Number(m?.lastPlayedAt) || 0, logLast.get(e.id) || 0);
    const fav = Boolean(m?.isFavorite);
    if ((plays >= minPlays || fav) && lastPlayedAt > 0 && lastPlayedAt <= cutoff) {
      forgotten.push({
        id: e.id,
        title: m?.title || e.name.replace(/\.[^/.]+$/, ''),
        artist: m?.artist || e.folderPath || '',
        plays,
        lastPlayedAt,
        fav,
      });
    }
  }

  forgotten.sort((a, b) => {
    if (b.fav !== a.fav) return Number(b.fav) - Number(a.fav);
    if (b.plays !== a.plays) return b.plays - a.plays;
    return a.lastPlayedAt - b.lastPlayedAt;
  });

  const throwbacks = Array.from(throwbackIds)
    .filter((id) => entryMap.has(id))
    .map((id) => {
      const e = entryMap.get(id)!;
      const m = metaMap[id];
      return {
        id,
        title: m?.title || e.name.replace(/\.[^/.]+$/, ''),
        artist: m?.artist || e.folderPath || '',
        lastPlayedAt: Math.max(Number(m?.lastPlayedAt) || 0, logLast.get(id) || 0),
        plays: Math.max(Number(m?.playCount) || 0, logCounts.get(id) || 0),
      };
    })
    .slice(0, 20);

  return { forgotten: forgotten.slice(0, 50), throwbacks };
}

function injectStyles(): void {
  if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    .nxtc-backdrop {
      position: fixed; inset: 0; z-index: 98;
      background: rgba(5, 7, 11, 0.89);
      display: flex; align-items: flex-end; justify-content: center;
      font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      color: #f4f4f5;
    }
    @media (min-width: 640px) {
      .nxtc-backdrop { align-items: center; padding: 16px; }
      .nxtc-sheet { border-radius: 20px !important; max-height: min(88dvh, 720px) !important; }
    }
    .nxtc-sheet {
      width: 100%; max-width: 520px; max-height: 89dvh;
      display: flex; flex-direction: column;
      background: #10131c; border: 1px solid #262e42;
      border-radius: 20px 20px 0 0; overflow: hidden; box-sizing: border-box;
    }
    .nxtc-head {
      display: flex; align-items: center; justify-content: space-between; gap: 10px;
      padding: 14px 16px 12px; border-bottom: 1px solid #1e2433;
    }
    .nxtc-title { font-size: 16px; font-weight: 700; color: #fafafa; }
    .nxtc-sub { font-size: 11.5px; color: #94a3b8; margin-top: 2px; }
    .nxtc-close {
      width: 36px; height: 36px; border-radius: 9999px;
      border: 1px solid #2f384e; background: #181e2c; color: #e2e8f0;
      display: inline-flex; align-items: center; justify-content: center; cursor: pointer;
    }
    .nxtc-body {
      flex: 1; overflow-y: auto; padding: 14px 16px 20px;
      display: flex; flex-direction: column; gap: 12px;
    }
    .nxtc-card {
      border: 1px solid #232b3d; background: #151a26;
      border-radius: 14px; padding: 12px;
      display: flex; flex-direction: column; gap: 10px;
    }
    .nxtc-lbl { font-size: 12.5px; font-weight: 600; color: #e2e8f0; }
    .nxtc-hint { font-size: 11px; color: #94a3b8; line-height: 1.35; }
    .nxtc-chips { display: flex; flex-wrap: wrap; gap: 6px; }
    .nxtc-chip {
      min-height: 30px; padding: 0 10px; border-radius: 8px;
      border: 1px solid #2d364d; background: #171e2d; color: #cbd5e1;
      font-size: 11px; font-weight: 600; cursor: pointer;
    }
    .nxtc-chip.is-on { background: #155e75; border-color: #22d3ee; color: #ecfeff; }
    .nxtc-btn {
      min-height: 38px; padding: 0 12px; border-radius: 10px;
      border: 1px solid #303a52; background: #1b2232; color: #f1f5f9;
      font-size: 12px; font-weight: 600; cursor: pointer;
    }
    .nxtc-btn.is-accent { background: #0e7490; border-color: #22d3ee; color: #ffffff; }
    .nxtc-item {
      display: flex; align-items: center; justify-content: space-between; gap: 8px;
      padding: 9px 10px; border-radius: 10px; border: 1px solid #222a3c; background: #101521;
    }
    .nxtc-name { font-size: 12.5px; font-weight: 600; color: #f4f4f5; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  `;
  document.head.appendChild(style);
}

export function closeTimeCapsuleModal(): void {
  document.getElementById(MODAL_ID)?.remove();
}

export function openTimeCapsuleModal(): void {
  if (typeof document === 'undefined' || !deps) return;
  injectStyles();
  closeTimeCapsuleModal();

  const backdrop = document.createElement('div');
  backdrop.id = MODAL_ID;
  backdrop.className = 'nxtc-backdrop';
  const sheet = document.createElement('div');
  sheet.className = 'nxtc-sheet';
  backdrop.appendChild(sheet);

  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) closeTimeCapsuleModal();
  });

  const render = () => {
    if (!deps) return;
    const pref = loadPref();
    const { forgotten, throwbacks } = computeCapsule(pref.minDays, pref.minPlays);

    sheet.innerHTML = `
      <div class="nxtc-head">
        <div>
          <div class="nxtc-title">Forgotten Favorites &amp; Time Capsule</div>
          <div class="nxtc-sub">Rediscover tracks you used to replay often</div>
        </div>
        <button type="button" class="nxtc-close" data-nxtc-close aria-label="Close">✕</button>
      </div>
      <div class="nxtc-body">
        <div class="nxtc-card">
          <div>
            <div class="nxtc-hint" style="margin-bottom:6px;">Unheard for at least:</div>
            <div class="nxtc-chips">
              ${[7, 14, 30, 60, 90]
                .map(
                  (d) =>
                    `<button type="button" class="nxtc-chip ${pref.minDays === d ? 'is-on' : ''}" data-nxtc-days="${d}">${d} days</button>`,
                )
                .join('')}
            </div>
          </div>
          <div>
            <div class="nxtc-hint" style="margin-bottom:6px;">Minimum past plays:</div>
            <div class="nxtc-chips">
              ${[1, 2, 3, 5, 10]
                .map(
                  (n) =>
                    `<button type="button" class="nxtc-chip ${pref.minPlays === n ? 'is-on' : ''}" data-nxtc-plays="${n}">${n}+ plays</button>`,
                )
                .join('')}
            </div>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button type="button" class="nxtc-btn is-accent" data-nxtc-rediscover style="flex:1;" ${forgotten.length === 0 ? 'disabled' : ''}>Play Rediscover Queue (${forgotten.length})</button>
            <button type="button" class="nxtc-btn" data-nxtc-savepl ${forgotten.length === 0 ? 'disabled' : ''}>Save Playlist</button>
          </div>
        </div>

        <div class="nxtc-card">
          <div class="nxtc-lbl">Forgotten Favorites (${forgotten.length})</div>
          ${
            forgotten.length === 0
              ? `<div class="nxtc-hint">Nothing dusty right now! Try lowering the day threshold above, or check back after a couple weeks of listening.</div>`
              : forgotten
                  .map(
                    (f) => `
                <div class="nxtc-item">
                  <div style="min-width:0;flex:1;">
                    <div class="nxtc-name">${f.fav ? '♥ ' : ''}${esc(f.title)}</div>
                    <div class="nxtc-hint">${f.plays} plays · Last heard ${fmtAgo(f.lastPlayedAt)}</div>
                  </div>
                  <button type="button" class="nxtc-chip is-on" data-nxtc-play="${esc(f.id)}">Play</button>
                </div>`,
                  )
                  .join('')
          }
        </div>

        <div class="nxtc-card">
          <div class="nxtc-lbl">On This Day (Past Months) · ${throwbacks.length}</div>
          ${
            throwbacks.length === 0
              ? `<div class="nxtc-hint">As your offline listening history grows past 3 weeks, songs you replayed around this calendar day will show up here.</div>`
              : throwbacks
                  .map(
                    (t) => `
                <div class="nxtc-item">
                  <div style="min-width:0;flex:1;">
                    <div class="nxtc-name">${esc(t.title)}</div>
                    <div class="nxtc-hint">${t.plays} plays · ${fmtAgo(t.lastPlayedAt)}</div>
                  </div>
                  <button type="button" class="nxtc-chip is-on" data-nxtc-tb="${esc(t.id)}">Play</button>
                </div>`,
                  )
                  .join('')
          }
        </div>
      </div>
    `;

    sheet.querySelector('[data-nxtc-close]')?.addEventListener('click', closeTimeCapsuleModal);
    sheet.querySelectorAll<HTMLButtonElement>('[data-nxtc-days]').forEach((b) => {
      b.addEventListener('click', () => {
        savePref({ ...pref, minDays: Number(b.dataset.nxtcDays) || 14 });
        render();
      });
    });
    sheet.querySelectorAll<HTMLButtonElement>('[data-nxtc-plays]').forEach((b) => {
      b.addEventListener('click', () => {
        savePref({ ...pref, minPlays: Number(b.dataset.nxtcPlays) || 2 });
        render();
      });
    });
    sheet.querySelector('[data-nxtc-rediscover]')?.addEventListener('click', () => {
      if (forgotten.length === 0) return;
      const ids = forgotten.map((x) => x.id);
      deps?.playAudioTrack(ids[0], ids);
      deps?.showToast(`Playing Rediscover Queue (${ids.length})`);
      closeTimeCapsuleModal();
    });
    sheet.querySelector('[data-nxtc-savepl]')?.addEventListener('click', () => {
      if (forgotten.length === 0) return;
      deps?.createPlaylistWithTracks(
        `Time Capsule (${pref.minDays}d+)`,
        forgotten.map((x) => x.id),
      );
      deps?.showToast('Saved Time Capsule playlist');
    });
    sheet.querySelectorAll<HTMLButtonElement>('[data-nxtc-play]').forEach((b) => {
      b.addEventListener('click', () => {
        const id = b.dataset.nxtcPlay || '';
        if (!id) return;
        deps?.playAudioTrack(
          id,
          forgotten.map((x) => x.id),
        );
        closeTimeCapsuleModal();
      });
    });
    sheet.querySelectorAll<HTMLButtonElement>('[data-nxtc-tb]').forEach((b) => {
      b.addEventListener('click', () => {
        const id = b.dataset.nxtcTb || '';
        if (!id) return;
        deps?.playAudioTrack(
          id,
          throwbacks.map((x) => x.id),
        );
        closeTimeCapsuleModal();
      });
    });
  };

  render();
  document.body.appendChild(backdrop);
}
