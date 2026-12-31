/**
 * Queue Snapshots & Recent Playback History for NEXUS #1.
 * Shares 'nexus_queue_snapshots_v1' with Smart Queue so saved queues appear everywhere.
 * Tracks timestamped recent playback history in 'nexus_play_history_v1'.
 * Zero backdrop-filter, zero window.alert/confirm/open.
 */

export interface QsAudioEntryLike {
  id: string;
  name: string;
  durationSec?: number;
}

export interface QsTrackMetaLike {
  id: string;
  title?: string;
  artist?: string;
  duration?: number;
  lastPlayedAt?: number;
}

export interface QueueSnapshotsDeps {
  getAudioEntries: () => QsAudioEntryLike[];
  getTrackMetaMap: () => Record<string, QsTrackMetaLike>;
  getQueueIds: () => string[];
  setQueueIds: (ids: string[]) => void;
  getCurrentTrackId: () => string | null;
  playAudioTrack: (id: string, queueIds?: string[]) => void;
  createPlaylistWithTracks: (name: string, trackIds: string[]) => void;
  showToast: (msg: string) => void;
}

export interface SavedQueueSnapshot {
  id: string;
  name: string;
  trackIds: string[];
  createdAt: number;
  totalDurationSec: number;
}

export interface HistoryPlayEntry {
  trackId: string;
  playedAt: number;
}

const SNAP_KEY = 'nexus_queue_snapshots_v1';
const HIST_KEY = 'nexus_play_history_v1';
const STYLE_ID = 'nexus-queue-snap-styles';
const MODAL_ID = 'nexus-queue-snap-modal';
const MAX_SNAPS = 25;
const MAX_HIST = 80;

let deps: QueueSnapshotsDeps | null = null;
let watchTimer: number | null = null;
let lastSeenTrackId: string | null = null;
let lastUndoQueue: string[] | null = null;

function esc(s: string): string {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fmtDur(sec: number): string {
  const s = Math.max(0, Math.floor(Number.isFinite(sec) ? sec : 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

function fmtAgo(ts: number): string {
  const diff = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diff < 60) return 'Just now';
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  const days = Math.floor(diff / 86400);
  if (days === 1) return 'Yesterday';
  if (days < 30) return `${days}d ago`;
  return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function loadSnaps(): SavedQueueSnapshot[] {
  try {
    const raw = JSON.parse(localStorage.getItem(SNAP_KEY) || '[]');
    if (Array.isArray(raw)) {
      return raw.filter((x) => x && typeof x.id === 'string' && Array.isArray(x.trackIds));
    }
  } catch {}
  return [];
}

function saveSnaps(list: SavedQueueSnapshot[]): void {
  try {
    localStorage.setItem(SNAP_KEY, JSON.stringify(list.slice(0, MAX_SNAPS)));
  } catch {}
}

function loadHistory(): HistoryPlayEntry[] {
  try {
    const raw = JSON.parse(localStorage.getItem(HIST_KEY) || '[]');
    if (Array.isArray(raw)) {
      return raw.filter((x) => x && typeof x.trackId === 'string' && typeof x.playedAt === 'number');
    }
  } catch {}
  return [];
}

function saveHistory(list: HistoryPlayEntry[]): void {
  try {
    localStorage.setItem(HIST_KEY, JSON.stringify(list.slice(0, MAX_HIST)));
  } catch {}
}

function recordTrackPlay(trackId: string): void {
  if (!trackId) return;
  const hist = loadHistory();
  if (hist[0] && hist[0].trackId === trackId && Date.now() - hist[0].playedAt < 30000) return;
  const next = [{ trackId, playedAt: Date.now() }, ...hist].slice(0, MAX_HIST);
  saveHistory(next);
}

export function setQueueSnapshotsDeps(next: QueueSnapshotsDeps): void {
  deps = next;
  if (typeof window !== 'undefined' && watchTimer === null) {
    watchTimer = window.setInterval(() => {
      if (!deps) return;
      const cur = deps.getCurrentTrackId();
      if (cur && cur !== lastSeenTrackId) {
        lastSeenTrackId = cur;
        recordTrackPlay(cur);
      }
    }, 1500);
  }
}

export function getQueueSnapshotsCount(): number {
  return loadSnaps().length;
}

function injectStyles(): void {
  if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    .nxqs-backdrop {
      position: fixed; inset: 0; z-index: 98;
      background: rgba(5, 7, 11, 0.89);
      display: flex; align-items: flex-end; justify-content: center;
      font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      color: #f4f4f5;
    }
    @media (min-width: 640px) {
      .nxqs-backdrop { align-items: center; padding: 16px; }
      .nxqs-sheet { border-radius: 20px !important; max-height: min(88dvh, 720px) !important; }
    }
    .nxqs-sheet {
      width: 100%; max-width: 540px; max-height: 89dvh;
      display: flex; flex-direction: column;
      background: #10131c; border: 1px solid #262e42;
      border-radius: 20px 20px 0 0; overflow: hidden; box-sizing: border-box;
    }
    .nxqs-head {
      display: flex; align-items: center; justify-content: space-between; gap: 10px;
      padding: 14px 16px 12px; border-bottom: 1px solid #1e2433;
    }
    .nxqs-title { font-size: 16px; font-weight: 700; color: #fafafa; }
    .nxqs-sub { font-size: 11.5px; color: #94a3b8; margin-top: 2px; }
    .nxqs-close {
      width: 36px; height: 36px; border-radius: 9999px;
      border: 1px solid #2f384e; background: #181e2c; color: #e2e8f0;
      display: inline-flex; align-items: center; justify-content: center; cursor: pointer;
    }
    .nxqs-body {
      flex: 1; overflow-y: auto; padding: 14px 16px 20px;
      display: flex; flex-direction: column; gap: 12px;
    }
    .nxqs-card {
      border: 1px solid #232b3d; background: #151a26;
      border-radius: 14px; padding: 12px;
      display: flex; flex-direction: column; gap: 10px;
    }
    .nxqs-lbl { font-size: 12.5px; font-weight: 600; color: #e2e8f0; }
    .nxqs-hint { font-size: 11px; color: #94a3b8; }
    .nxqs-input {
      flex: 1; min-height: 36px; border-radius: 10px;
      border: 1px solid #2e3850; background: #0c1019; color: #f4f4f5;
      padding: 0 10px; font-size: 12.5px; box-sizing: border-box;
    }
    .nxqs-btn {
      min-height: 36px; padding: 0 12px; border-radius: 10px;
      border: 1px solid #303a52; background: #1b2232; color: #f1f5f9;
      font-size: 12px; font-weight: 600; cursor: pointer;
    }
    .nxqs-btn.is-accent { background: #0e7490; border-color: #22d3ee; color: #ffffff; }
    .nxqs-chip {
      min-height: 30px; padding: 0 9px; border-radius: 8px;
      border: 1px solid #2d364d; background: #171e2d; color: #cbd5e1;
      font-size: 11px; font-weight: 600; cursor: pointer;
    }
    .nxqs-chip.is-play { background: #155e75; border-color: #22d3ee; color: #ecfeff; }
    .nxqs-item {
      display: flex; align-items: center; justify-content: space-between; gap: 8px;
      padding: 9px 10px; border-radius: 10px; border: 1px solid #222a3c; background: #101521;
    }
    .nxqs-name { font-size: 12.5px; font-weight: 600; color: #f4f4f5; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .nxqs-tabs { display: flex; gap: 6px; }
  `;
  document.head.appendChild(style);
}

export function closeQueueSnapshotsModal(): void {
  document.getElementById(MODAL_ID)?.remove();
}

export function openQueueSnapshotsModal(opts?: { tab?: 'snaps' | 'history' }): void {
  if (typeof document === 'undefined' || !deps) return;
  injectStyles();
  closeQueueSnapshotsModal();

  let tab: 'snaps' | 'history' = opts?.tab || 'snaps';
  const backdrop = document.createElement('div');
  backdrop.id = MODAL_ID;
  backdrop.className = 'nxqs-backdrop';
  const sheet = document.createElement('div');
  sheet.className = 'nxqs-sheet';
  backdrop.appendChild(sheet);

  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) closeQueueSnapshotsModal();
  });

  const render = () => {
    if (!deps) return;
    const entries = deps.getAudioEntries();
    const entryMap = new Map(entries.map((e) => [e.id, e]));
    const metaMap = deps.getTrackMetaMap();
    const liveQueue = deps.getQueueIds().filter((id) => entryMap.has(id));
    const snaps = loadSnaps();

    // Combine exact play history with fallback from meta.lastPlayedAt
    let history = loadHistory().filter((h) => entryMap.has(h.trackId));
    if (history.length === 0) {
      history = Object.values(metaMap)
        .filter((m) => m && m.lastPlayedAt && m.lastPlayedAt > 0 && entryMap.has(m.id))
        .sort((a, b) => (b.lastPlayedAt || 0) - (a.lastPlayedAt || 0))
        .slice(0, 40)
        .map((m) => ({ trackId: m.id, playedAt: m.lastPlayedAt || 0 }));
    }

    const totalQueueDur = liveQueue.reduce(
      (sum, id) => sum + (Number(metaMap[id]?.duration) || Number(entryMap.get(id)?.durationSec) || 0),
      0,
    );

    const getName = (id: string) => {
      const e = entryMap.get(id);
      return metaMap[id]?.title || e?.name.replace(/\.[^/.]+$/, '') || 'Unknown track';
    };

    sheet.innerHTML = `
      <div class="nxqs-head">
        <div>
          <div class="nxqs-title">Queue Snapshots &amp; History</div>
          <div class="nxqs-sub">Save/restore your Up Next queue &amp; replay past tracks</div>
        </div>
        <button type="button" class="nxqs-close" data-nxqs-close aria-label="Close">✕</button>
      </div>
      <div class="nxqs-body">
        <div class="nxqs-tabs">
          <button type="button" class="nxqs-btn ${tab === 'snaps' ? 'is-accent' : ''}" data-nxqs-tab="snaps" style="flex:1;">Queue Snapshots (${snaps.length})</button>
          <button type="button" class="nxqs-btn ${tab === 'history' ? 'is-accent' : ''}" data-nxqs-tab="history" style="flex:1;">History (${history.length})</button>
        </div>

        ${
          tab === 'snaps'
            ? `
          <div class="nxqs-card">
            <div class="nxqs-lbl">Current Live Queue · ${liveQueue.length} track${liveQueue.length === 1 ? '' : 's'}${totalQueueDur > 0 ? ` (${fmtDur(totalQueueDur)})` : ''}</div>
            <div style="display:flex;gap:6px;">
              <input type="text" class="nxqs-input" data-nxqs-name placeholder="Snapshot name (e.g. Late Night Mix)" maxlength="48" />
              <button type="button" class="nxqs-btn is-accent" data-nxqs-save ${liveQueue.length === 0 ? 'disabled' : ''}>Save</button>
            </div>
            <div style="display:flex;gap:6px;flex-wrap:wrap;">
              <button type="button" class="nxqs-chip" data-nxqs-aspl ${liveQueue.length === 0 ? 'disabled' : ''}>Save as Playlist</button>
              ${
                lastUndoQueue && lastUndoQueue.length > 0
                  ? `<button type="button" class="nxqs-chip is-play" data-nxqs-undo>Undo Last Switch (${lastUndoQueue.length})</button>`
                  : ''
              }
            </div>
          </div>

          <div class="nxqs-card">
            <div class="nxqs-lbl">Saved Snapshots</div>
            ${
              snaps.length === 0
                ? `<div class="nxqs-hint">No saved queues yet. Name your current queue above and tap Save.</div>`
                : snaps
                    .map(
                      (s) => `
                  <div class="nxqs-item">
                    <div style="min-width:0;flex:1;">
                      <div class="nxqs-name">${esc(s.name)}</div>
                      <div class="nxqs-hint">${s.trackIds.length} tracks${s.totalDurationSec > 0 ? ` · ${fmtDur(s.totalDurationSec)}` : ''} · ${fmtAgo(s.createdAt)}</div>
                    </div>
                    <div style="display:flex;gap:5px;flex-shrink:0;">
                      <button type="button" class="nxqs-chip is-play" data-nxqs-restore="${esc(s.id)}">Restore</button>
                      <button type="button" class="nxqs-chip" data-nxqs-pl="${esc(s.id)}">+PL</button>
                      <button type="button" class="nxqs-chip" data-nxqs-del="${esc(s.id)}">✕</button>
                    </div>
                  </div>`,
                    )
                    .join('')
            }
          </div>
        `
            : `
          <div class="nxqs-card">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
              <div class="nxqs-lbl">Recently Played</div>
              ${history.length > 0 ? `<button type="button" class="nxqs-chip" data-nxqs-clearhist>Clear</button>` : ''}
            </div>
            ${
              history.length === 0
                ? `<div class="nxqs-hint">Songs you play will appear here with timestamps so you can quickly jump back.</div>`
                : history
                    .map(
                      (h) => `
                  <div class="nxqs-item">
                    <div style="min-width:0;flex:1;">
                      <div class="nxqs-name">${esc(getName(h.trackId))}</div>
                      <div class="nxqs-hint">${esc(metaMap[h.trackId]?.artist || '')}${metaMap[h.trackId]?.artist ? ' · ' : ''}${fmtAgo(h.playedAt)}</div>
                    </div>
                    <div style="display:flex;gap:5px;flex-shrink:0;">
                      <button type="button" class="nxqs-chip is-play" data-nxqs-play="${esc(h.trackId)}">Play</button>
                      <button type="button" class="nxqs-chip" data-nxqs-addq="${esc(h.trackId)}">+Q</button>
                    </div>
                  </div>`,
                    )
                    .join('')
            }
          </div>
        `
        }
      </div>
    `;

    sheet.querySelector('[data-nxqs-close]')?.addEventListener('click', closeQueueSnapshotsModal);
    sheet.querySelectorAll<HTMLButtonElement>('[data-nxqs-tab]').forEach((b) => {
      b.addEventListener('click', () => {
        tab = b.dataset.nxqsTab === 'history' ? 'history' : 'snaps';
        render();
      });
    });
    sheet.querySelector('[data-nxqs-save]')?.addEventListener('click', () => {
      if (liveQueue.length === 0) return;
      const inp = sheet.querySelector<HTMLInputElement>('[data-nxqs-name]');
      const label =
        inp?.value.trim() ||
        `Queue ${new Date().toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`;
      const list = loadSnaps();
      list.unshift({
        id: `qsnap_${Date.now()}`,
        name: label,
        trackIds: [...liveQueue],
        createdAt: Date.now(),
        totalDurationSec: totalQueueDur,
      });
      saveSnaps(list);
      deps?.showToast(`Saved queue “${label}”`);
      render();
    });
    sheet.querySelector('[data-nxqs-aspl]')?.addEventListener('click', () => {
      if (liveQueue.length === 0) return;
      const inp = sheet.querySelector<HTMLInputElement>('[data-nxqs-name]');
      const label =
        inp?.value.trim() ||
        `Saved Queue ${new Date().toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`;
      deps?.createPlaylistWithTracks(label, liveQueue);
      deps?.showToast(`Created playlist “${label}”`);
    });
    sheet.querySelector('[data-nxqs-undo]')?.addEventListener('click', () => {
      if (!lastUndoQueue || lastUndoQueue.length === 0) return;
      const prev = lastUndoQueue;
      lastUndoQueue = null;
      deps?.setQueueIds(prev);
      deps?.showToast(`Restored previous queue (${prev.length} tracks)`);
      render();
    });
    sheet.querySelectorAll<HTMLButtonElement>('[data-nxqs-restore]').forEach((b) => {
      b.addEventListener('click', () => {
        const id = b.dataset.nxqsRestore || '';
        const snap = snaps.find((x) => x.id === id);
        if (!snap) return;
        const valid = snap.trackIds.filter((tid) => entryMap.has(tid));
        if (valid.length === 0) {
          deps?.showToast('Songs from this snapshot are no longer in library');
          return;
        }
        lastUndoQueue = [...liveQueue];
        deps?.setQueueIds(valid);
        deps?.playAudioTrack(valid[0], valid);
        deps?.showToast(`Restored “${snap.name}” (${valid.length} tracks)`);
        closeQueueSnapshotsModal();
      });
    });
    sheet.querySelectorAll<HTMLButtonElement>('[data-nxqs-pl]').forEach((b) => {
      b.addEventListener('click', () => {
        const id = b.dataset.nxqsPl || '';
        const snap = snaps.find((x) => x.id === id);
        if (!snap) return;
        const valid = snap.trackIds.filter((tid) => entryMap.has(tid));
        if (valid.length === 0) return;
        deps?.createPlaylistWithTracks(snap.name, valid);
        deps?.showToast(`Converted “${snap.name}” to playlist`);
      });
    });
    sheet.querySelectorAll<HTMLButtonElement>('[data-nxqs-del]').forEach((b) => {
      b.addEventListener('click', () => {
        const id = b.dataset.nxqsDel || '';
        saveSnaps(snaps.filter((x) => x.id !== id));
        render();
      });
    });
    sheet.querySelector('[data-nxqs-clearhist]')?.addEventListener('click', () => {
      saveHistory([]);
      deps?.showToast('Cleared recent playback history');
      render();
    });
    sheet.querySelectorAll<HTMLButtonElement>('[data-nxqs-play]').forEach((b) => {
      b.addEventListener('click', () => {
        const id = b.dataset.nxqsPlay || '';
        if (id) {
          deps?.playAudioTrack(id);
          closeQueueSnapshotsModal();
        }
      });
    });
    sheet.querySelectorAll<HTMLButtonElement>('[data-nxqs-addq]').forEach((b) => {
      b.addEventListener('click', () => {
        const id = b.dataset.nxqsAddq || '';
        if (!id || !deps) return;
        const cur = deps.getQueueIds();
        if (cur.includes(id)) {
          deps.showToast('Already in Up Next queue');
          return;
        }
        deps.setQueueIds([...cur, id]);
        deps.showToast('Added to Up Next queue');
      });
    });
  };

  render();
  document.body.appendChild(backdrop);
}
