/**
 * Podcast & Audiobook Mode for NEXUS #1.
 * Extends nexusMediaProgress with:
 *  - Auto-resume tracking for long audio files (or manually marked episodes)
 *  - Smart auto-rewind (0 / 5 / 10 / 15s) when resuming after a pause
 *  - Quick -15s / +30s skip buttons & voice playback speed presets
 *  - In-progress shelf showing remaining time, progress bar & Mark Finished
 * Persists prefs + marked IDs in 'nexus_podcast_mode_v1'.
 * Zero backdrop-filter, zero window.alert/confirm/open.
 */

import {
  clearMediaProgress,
  formatResumeTimestamp,
  getMediaProgressEntry,
  saveMediaProgress,
} from './nexusMediaProgress';

export interface PodAudioEntryLike {
  id: string;
  name: string;
  folderPath?: string;
  durationSec?: number;
  size?: number;
}

export interface PodTrackMetaLike {
  id: string;
  title?: string;
  artist?: string;
  duration?: number;
}

export interface PodcastModeDeps {
  getAudioEntries: () => PodAudioEntryLike[];
  getTrackMetaMap: () => Record<string, PodTrackMetaLike>;
  getCurrentTrackId: () => string | null;
  getCurrentTime: () => number;
  getDuration: () => number;
  isPlaying: () => boolean;
  getAudioElement: () => HTMLAudioElement | null;
  seekTo: (sec: number) => void;
  seekDelta: (deltaSec: number) => void;
  togglePlayPause: () => void;
  playAudioTrack: (id: string, queueIds?: string[]) => void;
  showToast: (msg: string) => void;
}

export interface PodcastModePref {
  enabled: boolean;
  autoRewindSec: number; // 0, 5, 10, 15
  minMinutes: number; // auto-treat tracks >= this duration as podcast/audiobook
  defaultSpeed: number; // 0.8..2.0
  pinnedIds: string[]; // manually flagged podcast/audiobook track IDs
}

const PREF_KEY = 'nexus_podcast_mode_v1';
const STYLE_ID = 'nexus-podcast-mode-styles';
const MODAL_ID = 'nexus-podcast-mode-modal';

const DEFAULT_PREF: PodcastModePref = {
  enabled: true,
  autoRewindSec: 8,
  minMinutes: 12,
  defaultSpeed: 1,
  pinnedIds: [],
};

let deps: PodcastModeDeps | null = null;
let cachedPref: PodcastModePref | null = null;
let watcherTimer: number | null = null;
let lastPauseAt = 0;
let lastPauseTrackId: string | null = null;
let wasPlaying = false;
let lastTrackId: string | null = null;
let lastSavedAt = 0;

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
  const rem = s % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  return `${m}:${String(rem).padStart(2, '0')}`;
}

function sanitizePref(raw: unknown): PodcastModePref {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_PREF, pinnedIds: [] };
  const r = raw as Partial<PodcastModePref>;
  const rew = Number(r.autoRewindSec);
  const mins = Number(r.minMinutes);
  const spd = Number(r.defaultSpeed);
  const pinned = Array.isArray(r.pinnedIds)
    ? Array.from(new Set(r.pinnedIds.filter((x): x is string => typeof x === 'string'))).slice(0, 400)
    : [];
  return {
    enabled: r.enabled !== false,
    autoRewindSec: Number.isFinite(rew) && rew >= 0 && rew <= 30 ? Math.round(rew) : DEFAULT_PREF.autoRewindSec,
    minMinutes: Number.isFinite(mins) && mins >= 2 && mins <= 180 ? Math.round(mins) : DEFAULT_PREF.minMinutes,
    defaultSpeed: Number.isFinite(spd) && spd >= 0.75 && spd <= 2.5 ? Math.round(spd * 20) / 20 : 1,
    pinnedIds: pinned,
  };
}

export function getPodcastModePref(): PodcastModePref {
  if (cachedPref) return { ...cachedPref, pinnedIds: [...cachedPref.pinnedIds] };
  try {
    const raw = JSON.parse(localStorage.getItem(PREF_KEY) || 'null');
    cachedPref = sanitizePref(raw);
  } catch {
    cachedPref = { ...DEFAULT_PREF, pinnedIds: [] };
  }
  return { ...cachedPref, pinnedIds: [...cachedPref.pinnedIds] };
}

export function reloadPodcastModeCache(): PodcastModePref {
  cachedPref = null;
  const p = getPodcastModePref();
  syncSettingsCards();
  return p;
}

export function setPodcastModePref(patch: Partial<PodcastModePref>): PodcastModePref {
  const cur = getPodcastModePref();
  const next = sanitizePref({ ...cur, ...patch });
  cachedPref = next;
  try {
    localStorage.setItem(PREF_KEY, JSON.stringify(next));
  } catch {}
  syncSettingsCards();
  return { ...next, pinnedIds: [...next.pinnedIds] };
}

export function isPodcastModeOn(): boolean {
  return getPodcastModePref().enabled;
}

export function getPodcastModeLabel(): string {
  const p = getPodcastModePref();
  if (!p.enabled) return 'Off';
  return p.autoRewindSec > 0 ? `-${p.autoRewindSec}s` : 'On';
}

export function isTrackPodcast(trackId: string, durationSec: number): boolean {
  const p = getPodcastModePref();
  if (p.pinnedIds.includes(trackId)) return true;
  return Number.isFinite(durationSec) && durationSec >= p.minMinutes * 60;
}

export function toggleTrackPodcastPin(trackId: string): boolean {
  const p = getPodcastModePref();
  const exists = p.pinnedIds.includes(trackId);
  const nextIds = exists ? p.pinnedIds.filter((id) => id !== trackId) : [trackId, ...p.pinnedIds];
  setPodcastModePref({ pinnedIds: nextIds });
  return !exists;
}

function getTrackDisplay(entry: PodAudioEntryLike, metaMap: Record<string, PodTrackMetaLike>) {
  const m = metaMap[entry.id];
  const title = (m?.title || entry.name.replace(/\.[^/.]+$/, '')).trim() || 'Untitled';
  const artist = (m?.artist || entry.folderPath || 'Audio').trim();
  const duration = Number(m?.duration) || Number(entry.durationSec) || 0;
  return { title, artist, duration };
}

export function setPodcastModeDeps(next: PodcastModeDeps): void {
  deps = next;
  startWatcher();
}

function startWatcher(): void {
  if (typeof window === 'undefined' || watcherTimer !== null) return;
  watcherTimer = window.setInterval(() => {
    if (!deps) return;
    const pref = getPodcastModePref();
    const curId = deps.getCurrentTrackId();
    const playing = deps.isPlaying();
    const now = Date.now();

    if (curId !== lastTrackId) {
      lastTrackId = curId;
      wasPlaying = playing;
      lastPauseAt = 0;
      lastPauseTrackId = null;
      return;
    }

    if (pref.enabled && curId) {
      const dur = deps.getDuration();
      const pos = deps.getCurrentTime();
      const podTrack = isTrackPodcast(curId, dur);

      // Pause -> Resume smart rewind (only if paused >= 3 seconds on a podcast/long track)
      if (wasPlaying && !playing) {
        lastPauseAt = now;
        lastPauseTrackId = curId;
        if (podTrack && pos > 2 && dur > 0) {
          saveMediaProgress(curId, 'audio', pos, dur);
        }
      } else if (!wasPlaying && playing && lastPauseTrackId === curId && lastPauseAt > 0) {
        const pausedMs = now - lastPauseAt;
        lastPauseAt = 0;
        if (podTrack && pausedMs >= 3000 && pref.autoRewindSec > 0 && pos > 1.5) {
          const target = Math.max(0, pos - pref.autoRewindSec);
          deps.seekTo(target);
        }
      }

      // Periodically persist exact timestamp for pinned or long podcast tracks
      if (playing && podTrack && dur > 0 && pos > 1 && now - lastSavedAt > 4000) {
        lastSavedAt = now;
        saveMediaProgress(curId, 'audio', pos, dur);
      }

      // Apply podcast speed when track is pinned
      if (playing && pref.pinnedIds.includes(curId) && pref.defaultSpeed !== 1) {
        const el = deps.getAudioElement();
        if (el && Math.abs(el.playbackRate - pref.defaultSpeed) > 0.02) {
          try {
            el.playbackRate = pref.defaultSpeed;
          } catch {}
        }
      }
    }

    wasPlaying = playing;
  }, 600);
}

function injectStyles(): void {
  if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    .nxpod-backdrop {
      position: fixed; inset: 0; z-index: 98;
      background: rgba(5, 7, 11, 0.89);
      display: flex; align-items: flex-end; justify-content: center;
      font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      color: #f4f4f5;
    }
    @media (min-width: 640px) {
      .nxpod-backdrop { align-items: center; padding: 16px; }
      .nxpod-sheet { border-radius: 20px !important; max-height: min(88dvh, 720px) !important; }
    }
    .nxpod-sheet {
      width: 100%; max-width: 520px; max-height: 89dvh;
      display: flex; flex-direction: column;
      background: #10131c; border: 1px solid #262e42;
      border-radius: 20px 20px 0 0; overflow: hidden; box-sizing: border-box;
    }
    .nxpod-head {
      display: flex; align-items: center; justify-content: space-between; gap: 10px;
      padding: 14px 16px 12px; border-bottom: 1px solid #1e2433;
    }
    .nxpod-title { font-size: 16px; font-weight: 700; color: #fafafa; }
    .nxpod-sub { font-size: 11.5px; color: #94a3b8; margin-top: 2px; }
    .nxpod-close {
      width: 36px; height: 36px; border-radius: 9999px;
      border: 1px solid #2f384e; background: #181e2c; color: #e2e8f0;
      display: inline-flex; align-items: center; justify-content: center; cursor: pointer;
    }
    .nxpod-body {
      flex: 1; overflow-y: auto; padding: 14px 16px 20px;
      display: flex; flex-direction: column; gap: 12px;
    }
    .nxpod-card {
      border: 1px solid #232b3d; background: #151a26;
      border-radius: 14px; padding: 12px;
      display: flex; flex-direction: column; gap: 10px;
    }
    .nxpod-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
    .nxpod-lbl { font-size: 12.5px; font-weight: 600; color: #e2e8f0; }
    .nxpod-hint { font-size: 11px; color: #94a3b8; line-height: 1.35; }
    .nxpod-chips { display: flex; flex-wrap: wrap; gap: 6px; }
    .nxpod-chip {
      min-height: 34px; padding: 0 11px; border-radius: 10px;
      border: 1px solid #2c354b; background: #1b2232; color: #cbd5e1;
      font-size: 12px; font-weight: 600; cursor: pointer;
    }
    .nxpod-chip.is-on { background: #164e63; border-color: #22d3ee; color: #ecfeff; }
    .nxpod-skip-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; }
    .nxpod-skip-btn {
      min-height: 44px; border-radius: 12px;
      border: 1px solid #2f3b54; background: #1a2233; color: #f8fafc;
      font-size: 13px; font-weight: 700; cursor: pointer;
    }
    .nxpod-skip-btn.is-primary { background: #0e7490; border-color: #22d3ee; }
    .nxpod-ep {
      display: flex; flex-direction: column; gap: 6px;
      padding: 10px; border-radius: 12px;
      border: 1px solid #222a3c; background: #111622;
    }
    .nxpod-ep-top { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
    .nxpod-ep-name { font-size: 12.5px; font-weight: 600; color: #f4f4f5; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .nxpod-ep-meta { font-size: 11px; color: #94a3b8; }
    .nxpod-bar { height: 5px; border-radius: 9999px; background: #222b3e; overflow: hidden; }
    .nxpod-bar > div { height: 100%; background: #22d3ee; border-radius: 9999px; }
    .nxpod-ep-btns { display: flex; gap: 6px; }
    .nxpod-mini-btn {
      min-height: 30px; padding: 0 10px; border-radius: 8px;
      border: 1px solid #2f3952; background: #1a2132; color: #e2e8f0;
      font-size: 11px; font-weight: 600; cursor: pointer;
    }
    .nxpod-mini-btn.is-play { background: #155e75; border-color: #22d3ee; color: #ecfeff; }
    .nxpod-empty { font-size: 12px; color: #94a3b8; text-align: center; padding: 14px 8px; }
    .nxpod-toggle {
      min-height: 32px; padding: 0 12px; border-radius: 9999px;
      border: 1px solid #334155; background: #1e293b; color: #cbd5e1;
      font-size: 11.5px; font-weight: 700; cursor: pointer;
    }
    .nxpod-toggle.is-on { background: #0e7490; border-color: #22d3ee; color: #ffffff; }
  `;
  document.head.appendChild(style);
}

export function closePodcastModeModal(): void {
  document.getElementById(MODAL_ID)?.remove();
}

export function openPodcastModeModal(): void {
  if (typeof document === 'undefined' || !deps) return;
  injectStyles();
  closePodcastModeModal();

  const backdrop = document.createElement('div');
  backdrop.id = MODAL_ID;
  backdrop.className = 'nxpod-backdrop';
  const sheet = document.createElement('div');
  sheet.className = 'nxpod-sheet';
  backdrop.appendChild(sheet);

  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) closePodcastModeModal();
  });

  const render = () => {
    if (!deps) return;
    const pref = getPodcastModePref();
    const entries = deps.getAudioEntries();
    const metaMap = deps.getTrackMetaMap();
    const curId = deps.getCurrentTrackId();
    const curDur = deps.getDuration();
    const curTime = deps.getCurrentTime();
    const curEntry = curId ? entries.find((e) => e.id === curId) : null;
    const curDisp = curEntry ? getTrackDisplay(curEntry, metaMap) : null;
    const curPinned = curId ? pref.pinnedIds.includes(curId) : false;
    const curPlaying = deps.isPlaying();

    // Build in-progress podcast/long audio list
    const episodes = entries
      .map((e) => {
        const d = getTrackDisplay(e, metaMap);
        const prog = getMediaProgressEntry(e.id);
        const isPod = isTrackPodcast(e.id, d.duration || prog?.durationSec || 0);
        const hasProg = Boolean(prog && !prog.completed && prog.positionSec >= 5);
        return { entry: e, ...d, prog, isPod, hasProg };
      })
      .filter((x) => x.hasProg || x.isPod)
      .sort((a, b) => (b.prog?.updatedAt || 0) - (a.prog?.updatedAt || 0))
      .slice(0, 40);

    sheet.innerHTML = `
      <div class="nxpod-head">
        <div>
          <div class="nxpod-title">Podcast &amp; Audiobook Mode</div>
          <div class="nxpod-sub">Auto-resume timestamps, smart rewind &amp; quick skips</div>
        </div>
        <button type="button" class="nxpod-close" data-nxpod-close aria-label="Close">✕</button>
      </div>
      <div class="nxpod-body">
        <div class="nxpod-card">
          <div class="nxpod-row">
            <div>
              <div class="nxpod-lbl">Podcast Mode</div>
              <div class="nxpod-hint">Save exact position &amp; rewind on resume for long tracks</div>
            </div>
            <button type="button" class="nxpod-toggle ${pref.enabled ? 'is-on' : ''}" data-nxpod-toggle>${pref.enabled ? 'ON' : 'OFF'}</button>
          </div>
          <div>
            <div class="nxpod-hint" style="margin-bottom:6px;">Auto-rewind after pausing (3s+ pause):</div>
            <div class="nxpod-chips">
              ${[0, 5, 8, 10, 15].map((s) => `<button type="button" class="nxpod-chip ${pref.autoRewindSec === s ? 'is-on' : ''}" data-nxpod-rew="${s}">${s === 0 ? 'Off' : `-${s}s`}</button>`).join('')}
            </div>
          </div>
          <div>
            <div class="nxpod-hint" style="margin-bottom:6px;">Auto-detect tracks longer than:</div>
            <div class="nxpod-chips">
              ${[5, 8, 12, 20, 30].map((m) => `<button type="button" class="nxpod-chip ${pref.minMinutes === m ? 'is-on' : ''}" data-nxpod-min="${m}">${m} min</button>`).join('')}
            </div>
          </div>
          <div>
            <div class="nxpod-hint" style="margin-bottom:6px;">Default voice speed (for marked podcasts):</div>
            <div class="nxpod-chips">
              ${[0.85, 1, 1.25, 1.5, 1.75, 2].map((sp) => `<button type="button" class="nxpod-chip ${Math.abs(pref.defaultSpeed - sp) < 0.02 ? 'is-on' : ''}" data-nxpod-spd="${sp}">${sp}×</button>`).join('')}
            </div>
          </div>
        </div>

        ${
          curDisp && curId
            ? `
          <div class="nxpod-card">
            <div class="nxpod-row">
              <div style="min-width:0;flex:1;">
                <div class="nxpod-ep-name">${esc(curDisp.title)}</div>
                <div class="nxpod-ep-meta">${fmtDur(curTime)} / ${fmtDur(curDur || curDisp.duration)}</div>
              </div>
              <button type="button" class="nxpod-mini-btn ${curPinned ? 'is-play' : ''}" data-nxpod-pin="${esc(curId)}">${curPinned ? '★ Podcast' : 'Mark as Podcast'}</button>
            </div>
            <div class="nxpod-skip-grid">
              <button type="button" class="nxpod-skip-btn" data-nxpod-delta="-15">↺ -15s</button>
              <button type="button" class="nxpod-skip-btn is-primary" data-nxpod-playpause>${curPlaying ? 'Pause' : 'Play'}</button>
              <button type="button" class="nxpod-skip-btn" data-nxpod-delta="30">+30s ↻</button>
            </div>
          </div>
        `
            : ''
        }

        <div class="nxpod-card">
          <div class="nxpod-row">
            <div class="nxpod-lbl">Long Tracks &amp; Episodes (${episodes.length})</div>
            <span class="nxpod-hint">Saved offline</span>
          </div>
          ${
            episodes.length === 0
              ? `<div class="nxpod-empty">No long tracks (${pref.minMinutes} min+) or marked podcasts yet. Play any song and tap “Mark as Podcast” above.</div>`
              : episodes
                  .map((ep) => {
                    const total = ep.duration || ep.prog?.durationSec || 0;
                    const pos = ep.prog?.completed ? total : ep.prog?.positionSec || 0;
                    const pct = total > 0 ? Math.min(100, Math.round((pos / total) * 100)) : 0;
                    const rem = total > 0 ? Math.max(0, total - pos) : 0;
                    return `
                    <div class="nxpod-ep">
                      <div class="nxpod-ep-top">
                        <div style="min-width:0;flex:1;">
                          <div class="nxpod-ep-name">${esc(ep.title)}</div>
                          <div class="nxpod-ep-meta">${ep.hasProg ? `At ${formatResumeTimestamp(pos)}${rem > 0 ? ` · ${fmtDur(rem)} left` : ''}` : total > 0 ? fmtDur(total) : 'Ready to start'}</div>
                        </div>
                      </div>
                      ${total > 0 ? `<div class="nxpod-bar"><div style="width:${pct}%"></div></div>` : ''}
                      <div class="nxpod-ep-btns">
                        <button type="button" class="nxpod-mini-btn is-play" data-nxpod-resume="${esc(ep.entry.id)}" data-nxpod-pos="${Math.floor(pos)}">${ep.hasProg ? 'Resume' : 'Play'}</button>
                        ${ep.hasProg ? `<button type="button" class="nxpod-mini-btn" data-nxpod-done="${esc(ep.entry.id)}">Mark Finished</button>` : ''}
                        <button type="button" class="nxpod-mini-btn" data-nxpod-unpin="${esc(ep.entry.id)}">${pref.pinnedIds.includes(ep.entry.id) ? 'Unmark' : 'Pin'}</button>
                      </div>
                    </div>`;
                  })
                  .join('')
          }
        </div>
      </div>
    `;

    sheet.querySelector('[data-nxpod-close]')?.addEventListener('click', closePodcastModeModal);
    sheet.querySelector('[data-nxpod-toggle]')?.addEventListener('click', () => {
      const next = setPodcastModePref({ enabled: !getPodcastModePref().enabled });
      deps?.showToast(next.enabled ? 'Podcast Mode ON' : 'Podcast Mode OFF');
      render();
    });
    sheet.querySelectorAll<HTMLButtonElement>('[data-nxpod-rew]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const s = Number(btn.dataset.nxpodRew) || 0;
        setPodcastModePref({ autoRewindSec: s });
        deps?.showToast(s === 0 ? 'Auto-rewind off' : `Auto-rewind set to -${s}s`);
        render();
      });
    });
    sheet.querySelectorAll<HTMLButtonElement>('[data-nxpod-min]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const m = Number(btn.dataset.nxpodMin) || 12;
        setPodcastModePref({ minMinutes: m });
        render();
      });
    });
    sheet.querySelectorAll<HTMLButtonElement>('[data-nxpod-spd]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const sp = Number(btn.dataset.nxpodSpd) || 1;
        setPodcastModePref({ defaultSpeed: sp });
        const el = deps?.getAudioElement();
        if (el) {
          try {
            el.playbackRate = sp;
          } catch {}
        }
        deps?.showToast(`Podcast speed: ${sp}×`);
        render();
      });
    });
    sheet.querySelector('[data-nxpod-pin]')?.addEventListener('click', (e) => {
      const id = (e.currentTarget as HTMLElement).dataset.nxpodPin || '';
      if (!id) return;
      const pinned = toggleTrackPodcastPin(id);
      deps?.showToast(pinned ? 'Marked as Podcast / Audiobook' : 'Removed Podcast mark');
      render();
    });
    sheet.querySelectorAll<HTMLButtonElement>('[data-nxpod-delta]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const d = Number(btn.dataset.nxpodDelta) || 0;
        deps?.seekDelta(d);
        setTimeout(render, 120);
      });
    });
    sheet.querySelector('[data-nxpod-playpause]')?.addEventListener('click', () => {
      deps?.togglePlayPause();
      setTimeout(render, 140);
    });
    sheet.querySelectorAll<HTMLButtonElement>('[data-nxpod-resume]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.nxpodResume || '';
        const pos = Number(btn.dataset.nxpodPos) || 0;
        if (!id) return;
        deps?.playAudioTrack(id);
        if (pos > 2) {
          const rewind = getPodcastModePref().enabled ? getPodcastModePref().autoRewindSec : 0;
          const target = Math.max(0, pos - rewind);
          setTimeout(() => deps?.seekTo(target), 420);
        }
        closePodcastModeModal();
      });
    });
    sheet.querySelectorAll<HTMLButtonElement>('[data-nxpod-done]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.nxpodDone || '';
        if (!id) return;
        clearMediaProgress(id);
        deps?.showToast('Episode marked finished');
        render();
      });
    });
    sheet.querySelectorAll<HTMLButtonElement>('[data-nxpod-unpin]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.nxpodUnpin || '';
        if (!id) return;
        const pinned = toggleTrackPodcastPin(id);
        deps?.showToast(pinned ? 'Pinned to Podcast list' : 'Unpinned');
        render();
      });
    });
  };

  render();
  document.body.appendChild(backdrop);
}

function syncSettingsCards(): void {
  document.querySelectorAll<HTMLElement>('[data-nxpod-settings-card="1"]').forEach((card) => {
    renderSettingsCardInto(card);
  });
}

function renderSettingsCardInto(el: HTMLElement): void {
  const pref = getPodcastModePref();
  el.setAttribute('data-nxpod-settings-card', '1');
  el.className = 'rounded-2xl border border-zinc-800 bg-zinc-900/70 p-4 space-y-2.5';
  el.innerHTML = `
    <div class="flex items-center justify-between gap-3">
      <div class="min-w-0">
        <div class="text-sm font-semibold text-zinc-100">Podcast &amp; Audiobook Mode</div>
        <div class="text-xs text-zinc-400 mt-0.5">${
          pref.enabled
            ? `Auto-rewind -${pref.autoRewindSec}s after pause · ${pref.minMinutes} min+ auto-resume`
            : 'Off — long tracks won’t auto-rewind on resume'
        }</div>
      </div>
      <button type="button" data-nxpod-card-toggle class="min-h-[34px] rounded-xl px-3 text-xs font-semibold border ${
        pref.enabled
          ? 'bg-cyan-900/60 border-cyan-500/70 text-cyan-100'
          : 'bg-zinc-800 border-zinc-700 text-zinc-300'
      }">${pref.enabled ? 'ON' : 'OFF'}</button>
    </div>
    <div class="flex flex-wrap items-center gap-2">
      <button type="button" data-nxpod-card-open class="min-h-[34px] rounded-xl border border-zinc-700 bg-zinc-800/90 px-3 text-xs font-semibold text-zinc-100 hover:bg-zinc-700">Open Episodes &amp; -15/+30s</button>
    </div>
  `;
  el.querySelector('[data-nxpod-card-toggle]')?.addEventListener('click', () => {
    const next = setPodcastModePref({ enabled: !getPodcastModePref().enabled });
    deps?.showToast(next.enabled ? 'Podcast Mode ON' : 'Podcast Mode OFF');
  });
  el.querySelector('[data-nxpod-card-open]')?.addEventListener('click', () => openPodcastModeModal());
}

export function mountPodcastModeSettingsCard(el: HTMLElement | null): void {
  if (!el) return;
  renderSettingsCardInto(el);
}
