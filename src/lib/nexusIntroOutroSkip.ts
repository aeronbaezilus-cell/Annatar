/**
 * Per-Song Intro/Outro Skip Markers for NEXUS #1.
 * Skip long video intros or dead outro silence automatically without modifying the audio file.
 * Persists markers + toggle in 'nexus_intro_outro_v1'.
 * Zero backdrop-filter, zero window.alert/confirm/open.
 */

export interface IoAudioEntryLike {
  id: string;
  name: string;
  durationSec?: number;
}

export interface IoTrackMetaLike {
  id: string;
  title?: string;
  artist?: string;
  duration?: number;
}

export interface IntroOutroDeps {
  getAudioEntries: () => IoAudioEntryLike[];
  getTrackMetaMap: () => Record<string, IoTrackMetaLike>;
  getCurrentTrackId: () => string | null;
  getCurrentTime: () => number;
  getDuration: () => number;
  isPlaying: () => boolean;
  seekTo: (sec: number) => void;
  nextTrack: (opts?: { gaplessAdvance?: boolean }) => void;
  playAudioTrack: (id: string) => void;
  showToast: (msg: string) => void;
}

export interface TrackSkipMarker {
  startSec: number; // 0 = no intro skip
  endSec: number; // 0 = play to end; otherwise stop/skip when currentTime >= endSec
}

interface IntroOutroStore {
  enabled: boolean;
  markers: Record<string, TrackSkipMarker>;
}

const STORE_KEY = 'nexus_intro_outro_v1';
const STYLE_ID = 'nexus-intro-outro-styles';
const MODAL_ID = 'nexus-intro-outro-modal';

let deps: IntroOutroDeps | null = null;
let cachedStore: IntroOutroStore | null = null;
let watcherTimer: number | null = null;
let introSkippedForTrack: string | null = null;
let outroTriggeredForTrack: string | null = null;

function esc(s: string): string {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fmtSec(sec: number): string {
  const s = Math.max(0, Math.floor(Number.isFinite(sec) ? sec : 0));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${String(rem).padStart(2, '0')}`;
}

function loadStore(): IntroOutroStore {
  if (cachedStore) return cachedStore;
  const markers: Record<string, TrackSkipMarker> = {};
  let enabled = true;
  try {
    const raw = JSON.parse(localStorage.getItem(STORE_KEY) || 'null');
    if (raw && typeof raw === 'object') {
      enabled = raw.enabled !== false;
      if (raw.markers && typeof raw.markers === 'object') {
        for (const [id, v] of Object.entries(raw.markers as Record<string, any>)) {
          if (!v || typeof v !== 'object') continue;
          const startSec = Math.max(0, Number(v.startSec) || 0);
          const endSec = Math.max(0, Number(v.endSec) || 0);
          if (startSec > 0 || endSec > 0) {
            markers[id] = { startSec, endSec };
          }
        }
      }
    }
  } catch {}
  cachedStore = { enabled, markers };
  return cachedStore;
}

function saveStore(): void {
  if (!cachedStore) return;
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(cachedStore));
  } catch {}
}

export function reloadIntroOutroCache(): void {
  cachedStore = null;
  loadStore();
}

export function isIntroOutroEnabled(): boolean {
  return loadStore().enabled;
}

export function getIntroOutroMarkerCount(): number {
  return Object.keys(loadStore().markers).length;
}

export function getIntroOutroLabel(): string {
  const st = loadStore();
  if (!st.enabled) return 'Off';
  const n = Object.keys(st.markers).length;
  return n > 0 ? `${n} set` : 'On';
}

export function getTrackSkipMarker(trackId: string): TrackSkipMarker {
  const m = loadStore().markers[trackId];
  return m ? { ...m } : { startSec: 0, endSec: 0 };
}

export function setTrackSkipMarker(trackId: string, marker: TrackSkipMarker): void {
  if (!trackId) return;
  const st = loadStore();
  const s = Math.max(0, Math.round((Number(marker.startSec) || 0) * 10) / 10);
  const e = Math.max(0, Math.round((Number(marker.endSec) || 0) * 10) / 10);
  if (s <= 0 && e <= 0) {
    delete st.markers[trackId];
  } else {
    st.markers[trackId] = { startSec: s, endSec: e > s ? e : 0 };
  }
  saveStore();
  introSkippedForTrack = null;
  outroTriggeredForTrack = null;
}

export function setIntroOutroDeps(next: IntroOutroDeps): void {
  deps = next;
  startWatcher();
}

function startWatcher(): void {
  if (typeof window === 'undefined' || watcherTimer !== null) return;
  watcherTimer = window.setInterval(() => {
    if (!deps || !deps.isPlaying()) return;
    const st = loadStore();
    if (!st.enabled) return;
    const curId = deps.getCurrentTrackId();
    if (!curId) return;
    const marker = st.markers[curId];
    if (!marker) {
      introSkippedForTrack = null;
      outroTriggeredForTrack = null;
      return;
    }

    const pos = deps.getCurrentTime();
    const dur = deps.getDuration();

    if (introSkippedForTrack && introSkippedForTrack !== curId) introSkippedForTrack = null;
    if (outroTriggeredForTrack && outroTriggeredForTrack !== curId) outroTriggeredForTrack = null;

    // Auto-skip intro if playing from the start (pos < startSec - 0.5)
    if (
      marker.startSec > 0.5 &&
      introSkippedForTrack !== curId &&
      pos < Math.max(1.8, marker.startSec - 0.5) &&
      (dur <= 0 || marker.startSec < dur - 1)
    ) {
      introSkippedForTrack = curId;
      deps.seekTo(marker.startSec);
      return;
    }

    // Auto-skip outro when reaching endSec
    if (
      marker.endSec > 1 &&
      marker.endSec > marker.startSec + 1 &&
      outroTriggeredForTrack !== curId &&
      pos >= marker.endSec &&
      (dur <= 0 || marker.endSec < dur - 0.5)
    ) {
      outroTriggeredForTrack = curId;
      deps.nextTrack({ gaplessAdvance: true });
    }
  }, 450);
}

function injectStyles(): void {
  if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    .nxio-backdrop {
      position: fixed; inset: 0; z-index: 98;
      background: rgba(5, 7, 11, 0.89);
      display: flex; align-items: flex-end; justify-content: center;
      font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      color: #f4f4f5;
    }
    @media (min-width: 640px) {
      .nxio-backdrop { align-items: center; padding: 16px; }
      .nxio-sheet { border-radius: 20px !important; max-height: min(88dvh, 720px) !important; }
    }
    .nxio-sheet {
      width: 100%; max-width: 520px; max-height: 89dvh;
      display: flex; flex-direction: column;
      background: #10131c; border: 1px solid #262e42;
      border-radius: 20px 20px 0 0; overflow: hidden; box-sizing: border-box;
    }
    .nxio-head {
      display: flex; align-items: center; justify-content: space-between; gap: 10px;
      padding: 14px 16px 12px; border-bottom: 1px solid #1e2433;
    }
    .nxio-title { font-size: 16px; font-weight: 700; color: #fafafa; }
    .nxio-sub { font-size: 11.5px; color: #94a3b8; margin-top: 2px; }
    .nxio-close {
      width: 36px; height: 36px; border-radius: 9999px;
      border: 1px solid #2f384e; background: #181e2c; color: #e2e8f0;
      display: inline-flex; align-items: center; justify-content: center; cursor: pointer;
    }
    .nxio-body {
      flex: 1; overflow-y: auto; padding: 14px 16px 20px;
      display: flex; flex-direction: column; gap: 12px;
    }
    .nxio-card {
      border: 1px solid #232b3d; background: #151a26;
      border-radius: 14px; padding: 12px;
      display: flex; flex-direction: column; gap: 10px;
    }
    .nxio-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
    .nxio-lbl { font-size: 12.5px; font-weight: 600; color: #e2e8f0; }
    .nxio-hint { font-size: 11px; color: #94a3b8; }
    .nxio-grid2 { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
    .nxio-btn {
      min-height: 38px; padding: 0 12px; border-radius: 10px;
      border: 1px solid #303a52; background: #1b2232; color: #f1f5f9;
      font-size: 12px; font-weight: 600; cursor: pointer;
    }
    .nxio-btn.is-accent { background: #0e7490; border-color: #22d3ee; color: #ffffff; }
    .nxio-btn.is-danger { background: #3f1d28; border-color: #9f1239; color: #fecdd3; }
    .nxio-chip {
      min-height: 30px; padding: 0 9px; border-radius: 8px;
      border: 1px solid #2d364d; background: #171e2d; color: #cbd5e1;
      font-size: 11px; font-weight: 600; cursor: pointer;
    }
    .nxio-toggle {
      min-height: 32px; padding: 0 12px; border-radius: 9999px;
      border: 1px solid #334155; background: #1e293b; color: #cbd5e1;
      font-size: 11.5px; font-weight: 700; cursor: pointer;
    }
    .nxio-toggle.is-on { background: #0e7490; border-color: #22d3ee; color: #ffffff; }
    .nxio-item {
      display: flex; align-items: center; justify-content: space-between; gap: 8px;
      padding: 9px 10px; border-radius: 10px; border: 1px solid #222a3c; background: #101521;
    }
    .nxio-name { font-size: 12.5px; font-weight: 600; color: #f4f4f5; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .nxio-input {
      width: 100%; min-height: 36px; border-radius: 10px;
      border: 1px solid #2e3850; background: #0c1019; color: #f4f4f5;
      padding: 0 10px; font-size: 12.5px; box-sizing: border-box;
    }
  `;
  document.head.appendChild(style);
}

export function closeIntroOutroModal(): void {
  document.getElementById(MODAL_ID)?.remove();
}

export function openIntroOutroModal(opts?: { trackId?: string }): void {
  if (typeof document === 'undefined' || !deps) return;
  injectStyles();
  closeIntroOutroModal();

  let selectedId = opts?.trackId || deps.getCurrentTrackId() || '';
  const backdrop = document.createElement('div');
  backdrop.id = MODAL_ID;
  backdrop.className = 'nxio-backdrop';
  const sheet = document.createElement('div');
  sheet.className = 'nxio-sheet';
  backdrop.appendChild(sheet);

  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) closeIntroOutroModal();
  });

  const render = () => {
    if (!deps) return;
    const st = loadStore();
    const entries = deps.getAudioEntries();
    const metaMap = deps.getTrackMetaMap();
    if (!selectedId && entries[0]) selectedId = entries[0].id;
    const entry = entries.find((e) => e.id === selectedId);
    const meta = entry ? metaMap[entry.id] : undefined;
    const title = entry ? meta?.title || entry.name.replace(/\.[^/.]+$/, '') : 'No song selected';
    const dur =
      selectedId && selectedId === deps.getCurrentTrackId()
        ? deps.getDuration() || Number(meta?.duration) || Number(entry?.durationSec) || 0
        : Number(meta?.duration) || Number(entry?.durationSec) || 0;
    const curMarker = selectedId ? getTrackSkipMarker(selectedId) : { startSec: 0, endSec: 0 };
    const isNowPlaying = Boolean(selectedId && selectedId === deps.getCurrentTrackId());
    const curPos = isNowPlaying ? deps.getCurrentTime() : 0;

    const savedRows = Object.entries(st.markers)
      .map(([id, m]) => {
        const e = entries.find((x) => x.id === id);
        if (!e) return null;
        const mm = metaMap[id];
        return {
          id,
          name: mm?.title || e.name.replace(/\.[^/.]+$/, ''),
          marker: m,
          dur: Number(mm?.duration) || Number(e.durationSec) || 0,
        };
      })
      .filter(Boolean) as Array<{ id: string; name: string; marker: TrackSkipMarker; dur: number }>;

    sheet.innerHTML = `
      <div class="nxio-head">
        <div>
          <div class="nxio-title">Intro / Outro Skip</div>
          <div class="nxio-sub">Skip long intros &amp; silence automatically (keeps file untouched)</div>
        </div>
        <button type="button" class="nxio-close" data-nxio-close aria-label="Close">✕</button>
      </div>
      <div class="nxio-body">
        <div class="nxio-card">
          <div class="nxio-row">
            <div>
              <div class="nxio-lbl">Auto-Skip Markers</div>
              <div class="nxio-hint">${savedRows.length} song${savedRows.length === 1 ? '' : 's'} with custom start/end times</div>
            </div>
            <button type="button" class="nxio-toggle ${st.enabled ? 'is-on' : ''}" data-nxio-toggle>${st.enabled ? 'ON' : 'OFF'}</button>
          </div>
        </div>

        <div class="nxio-card">
          <div class="nxio-row">
            <div style="min-width:0;flex:1;">
              <div class="nxio-name">${esc(title)}</div>
              <div class="nxio-hint">Length: ${dur > 0 ? fmtSec(dur) : 'Unknown'}${isNowPlaying ? ` · Playing at ${fmtSec(curPos)}` : ''}</div>
            </div>
          </div>

          <div class="nxio-grid2">
            <div>
              <div class="nxio-hint" style="margin-bottom:4px;">Skip Intro (start sec)</div>
              <input type="number" min="0" step="1" class="nxio-input" data-nxio-start value="${Math.floor(curMarker.startSec)}" />
            </div>
            <div>
              <div class="nxio-hint" style="margin-bottom:4px;">Skip Outro (end sec, 0=full)</div>
              <input type="number" min="0" step="1" class="nxio-input" data-nxio-end value="${Math.floor(curMarker.endSec)}" />
            </div>
          </div>

          ${
            isNowPlaying
              ? `
            <div class="nxio-grid2">
              <button type="button" class="nxio-btn" data-nxio-use-start>Start = Now (${fmtSec(curPos)})</button>
              <button type="button" class="nxio-btn" data-nxio-use-end>End = Now (${fmtSec(curPos)})</button>
            </div>
          `
              : ''
          }

          <div style="display:flex;flex-wrap:wrap;gap:6px;align-items:center;">
            <span class="nxio-hint">Quick trim:</span>
            ${[5, 10, 15, 30]
              .map(
                (sec) =>
                  `<button type="button" class="nxio-chip" data-nxio-qstart="${sec}">Skip +${sec}s intro</button>`,
              )
              .join('')}
            ${
              dur > 20
                ? [5, 10, 15]
                    .map(
                      (sec) =>
                        `<button type="button" class="nxio-chip" data-nxio-qend="${sec}">Cut last ${sec}s</button>`,
                    )
                    .join('')
                : ''
            }
          </div>

          <div class="nxio-grid2">
            <button type="button" class="nxio-btn is-accent" data-nxio-save>Save Marker</button>
            <button type="button" class="nxio-btn is-danger" data-nxio-clear>Clear Song</button>
          </div>
        </div>

        <div class="nxio-card">
          <div class="nxio-lbl">Saved Skip Markers (${savedRows.length})</div>
          ${
            savedRows.length === 0
              ? `<div class="nxio-hint">No markers saved yet. Pick a song and tap Save Marker.</div>`
              : savedRows
                  .map(
                    (row) => `
                  <div class="nxio-item">
                    <div style="min-width:0;flex:1;">
                      <div class="nxio-name">${esc(row.name)}</div>
                      <div class="nxio-hint">${row.marker.startSec > 0 ? `Start ${fmtSec(row.marker.startSec)}` : 'Start 0:00'} → ${row.marker.endSec > 0 ? `End ${fmtSec(row.marker.endSec)}` : row.dur > 0 ? fmtSec(row.dur) : 'Full'}</div>
                    </div>
                    <div style="display:flex;gap:5px;">
                      <button type="button" class="nxio-chip" data-nxio-play="${esc(row.id)}">Play</button>
                      <button type="button" class="nxio-chip" data-nxio-del="${esc(row.id)}">✕</button>
                    </div>
                  </div>`,
                  )
                  .join('')
          }
        </div>
      </div>
    `;

    sheet.querySelector('[data-nxio-close]')?.addEventListener('click', closeIntroOutroModal);
    sheet.querySelector('[data-nxio-toggle]')?.addEventListener('click', () => {
      const s = loadStore();
      s.enabled = !s.enabled;
      saveStore();
      deps?.showToast(s.enabled ? 'Intro/Outro Skip ON' : 'Intro/Outro Skip OFF');
      render();
    });
    const startInp = sheet.querySelector<HTMLInputElement>('[data-nxio-start]');
    const endInp = sheet.querySelector<HTMLInputElement>('[data-nxio-end]');
    sheet.querySelector('[data-nxio-use-start]')?.addEventListener('click', () => {
      if (startInp && deps) startInp.value = String(Math.floor(deps.getCurrentTime()));
    });
    sheet.querySelector('[data-nxio-use-end]')?.addEventListener('click', () => {
      if (endInp && deps) endInp.value = String(Math.floor(deps.getCurrentTime()));
    });
    sheet.querySelectorAll<HTMLButtonElement>('[data-nxio-qstart]').forEach((b) => {
      b.addEventListener('click', () => {
        if (startInp) startInp.value = String(Number(b.dataset.nxioQstart) || 0);
      });
    });
    sheet.querySelectorAll<HTMLButtonElement>('[data-nxio-qend]').forEach((b) => {
      b.addEventListener('click', () => {
        const cut = Number(b.dataset.nxioQend) || 0;
        if (endInp && dur > cut + 2) endInp.value = String(Math.floor(dur - cut));
      });
    });
    sheet.querySelector('[data-nxio-save]')?.addEventListener('click', () => {
      if (!selectedId) return;
      const startSec = Number(startInp?.value) || 0;
      const endSec = Number(endInp?.value) || 0;
      if (endSec > 0 && endSec <= startSec + 1) {
        deps?.showToast('End time must be after Start time');
        return;
      }
      setTrackSkipMarker(selectedId, { startSec, endSec });
      deps?.showToast('Saved intro/outro skip marker');
      render();
    });
    sheet.querySelector('[data-nxio-clear]')?.addEventListener('click', () => {
      if (!selectedId) return;
      setTrackSkipMarker(selectedId, { startSec: 0, endSec: 0 });
      deps?.showToast('Cleared marker for this song');
      render();
    });
    sheet.querySelectorAll<HTMLButtonElement>('[data-nxio-play]').forEach((b) => {
      b.addEventListener('click', () => {
        const id = b.dataset.nxioPlay || '';
        if (id) {
          selectedId = id;
          deps?.playAudioTrack(id);
          render();
        }
      });
    });
    sheet.querySelectorAll<HTMLButtonElement>('[data-nxio-del]').forEach((b) => {
      b.addEventListener('click', () => {
        const id = b.dataset.nxioDel || '';
        if (id) {
          setTrackSkipMarker(id, { startSec: 0, endSec: 0 });
          render();
        }
      });
    });
  };

  render();
  document.body.appendChild(backdrop);
}
