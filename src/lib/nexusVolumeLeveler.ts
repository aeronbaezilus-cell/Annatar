/**
 * Auto Volume Leveling & Night Mode Engine for NEXUS #1.
 * Dynamically levels loud/quiet tracks through the shared Web Audio DynamicsCompressorNode
 * + makeup GainNode without distorting or touching the phone's hardware volume.
 * Zero backdrop-filter, zero window.alert/confirm.
 */

import {
  applyLevelerToSharedAudioGraph,
  getSharedCompressorReductionDb,
} from './nexusSlowedReverb';

export type VolumeLevelerMode = 'off' | 'balanced' | 'strong' | 'night';

export interface VolumeLevelerState {
  mode: VolumeLevelerMode;
  gainBoostDb: number;
}

const STORAGE_KEY = 'nexus_volume_leveler_v1';
const STYLE_ID = 'nexus-volume-leveler-styles';
const MODAL_ID = 'nexus-volume-leveler-modal';

const DEFAULT_STATE: VolumeLevelerState = {
  mode: 'off',
  gainBoostDb: 0,
};

interface ModeProfile {
  id: VolumeLevelerMode;
  title: string;
  desc: string;
  threshold: number;
  knee: number;
  ratio: number;
  attack: number;
  release: number;
  baseGain: number;
}

const MODE_PROFILES: ModeProfile[] = [
  {
    id: 'off',
    title: 'Off',
    desc: 'Raw unmodified song dynamics',
    threshold: 0,
    knee: 0,
    ratio: 1,
    attack: 0.008,
    release: 0.22,
    baseGain: 1,
  },
  {
    id: 'balanced',
    title: 'Balanced Leveler',
    desc: 'Evens out quiet & loud songs gently without pumping',
    threshold: -20,
    knee: 18,
    ratio: 4,
    attack: 0.008,
    release: 0.22,
    baseGain: 1.38,
  },
  {
    id: 'strong',
    title: 'Steady Boost',
    desc: 'Strong loudness consistency for mixed download folders',
    threshold: -26,
    knee: 14,
    ratio: 7.5,
    attack: 0.005,
    release: 0.16,
    baseGain: 1.72,
  },
  {
    id: 'night',
    title: 'Night Mode',
    desc: 'Softens sudden bass hits & loud drops for late-night listening',
    threshold: -31,
    knee: 24,
    ratio: 10.5,
    attack: 0.003,
    release: 0.12,
    baseGain: 1.48,
  },
];

let cachedState: VolumeLevelerState | null = null;
let stylesInjected = false;
let meterRafId = 0;

function clampDb(v: unknown): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return 0;
  return Math.round(Math.max(-4, Math.min(6, n)) * 2) / 2;
}

function sanitizeMode(raw: unknown): VolumeLevelerMode {
  if (raw === 'balanced' || raw === 'strong' || raw === 'night') return raw;
  return 'off';
}

export function getVolumeLevelerState(): VolumeLevelerState {
  if (cachedState) return { ...cachedState };
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
    if (raw && typeof raw === 'object') {
      cachedState = {
        mode: sanitizeMode((raw as Record<string, unknown>).mode),
        gainBoostDb: clampDb((raw as Record<string, unknown>).gainBoostDb),
      };
      return { ...cachedState };
    }
  } catch {
    // ignore storage errors
  }
  cachedState = { ...DEFAULT_STATE };
  return { ...cachedState };
}

export function isVolumeLevelerEnabled(): boolean {
  return getVolumeLevelerState().mode !== 'off';
}

export function getVolumeLevelerLabel(): string {
  const st = getVolumeLevelerState();
  if (st.mode === 'off') return 'Off';
  if (st.mode === 'night') return 'Night Mode';
  if (st.mode === 'strong') return 'Steady';
  return 'Balanced';
}

function dbToLinearGain(db: number): number {
  return Math.pow(10, db / 20);
}

export function syncVolumeLevelerAudio(forceInit = false): boolean {
  const st = getVolumeLevelerState();
  const prof = MODE_PROFILES.find((p) => p.id === st.mode) || MODE_PROFILES[0];
  const enabled = st.mode !== 'off';
  const makeup = enabled
    ? Math.max(0.35, Math.min(2.8, prof.baseGain * dbToLinearGain(st.gainBoostDb)))
    : 1;
  return applyLevelerToSharedAudioGraph(
    {
      enabled,
      threshold: prof.threshold,
      knee: prof.knee,
      ratio: prof.ratio,
      attack: prof.attack,
      release: prof.release,
      makeupGain: makeup,
    },
    forceInit,
  );
}

export function reloadVolumeLevelerCache(): VolumeLevelerState {
  cachedState = null;
  const st = getVolumeLevelerState();
  syncVolumeLevelerAudio(false);
  return st;
}

export function setVolumeLevelerState(patch: Partial<VolumeLevelerState>): VolumeLevelerState {
  const cur = getVolumeLevelerState();
  const next: VolumeLevelerState = {
    mode: patch.mode !== undefined ? sanitizeMode(patch.mode) : cur.mode,
    gainBoostDb: patch.gainBoostDb !== undefined ? clampDb(patch.gainBoostDb) : cur.gainBoostDb,
  };
  cachedState = next;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore storage errors
  }
  syncVolumeLevelerAudio(next.mode !== 'off');
  try {
    window.dispatchEvent(new CustomEvent('nexus:volume-leveler-changed', { detail: next }));
  } catch {
    // ignore
  }
  return { ...next };
}

function injectStyles(): void {
  if (stylesInjected && document.getElementById(STYLE_ID)) return;
  stylesInjected = true;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    .nxvl-backdrop {
      position: fixed;
      inset: 0;
      z-index: 98;
      background: rgba(5, 7, 11, 0.86);
      display: flex;
      align-items: flex-end;
      justify-content: center;
      font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      color: #f4f4f5;
      box-sizing: border-box;
    }
    @media (min-width: 640px) {
      .nxvl-backdrop { align-items: center; padding: 16px; }
      .nxvl-sheet { border-radius: 20px !important; }
    }
    .nxvl-sheet {
      width: 100%;
      max-width: 470px;
      max-height: 88dvh;
      overflow-y: auto;
      background: #12151e;
      border: 1px solid #2b3245;
      border-radius: 20px 20px 0 0;
      padding: 16px 16px calc(20px + env(safe-area-inset-bottom, 0px));
      display: flex;
      flex-direction: column;
      gap: 13px;
      box-sizing: border-box;
    }
    .nxvl-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
    }
    .nxvl-title { font-size: 16px; font-weight: 800; color: #ffffff; }
    .nxvl-sub { font-size: 11.5px; color: #a1a1aa; margin-top: 2px; }
    .nxvl-close {
      width: 34px; height: 34px; border-radius: 9999px;
      border: 1px solid #30374b; background: #1a1e2a; color: #e4e4e7;
      display: inline-flex; align-items: center; justify-content: center;
      cursor: pointer; font-size: 17px; flex-shrink: 0;
    }
    .nxvl-meter-box {
      background: #0b0e15;
      border: 1px solid #232a3b;
      border-radius: 14px;
      padding: 11px 13px;
      display: flex;
      flex-direction: column;
      gap: 7px;
    }
    .nxvl-meter-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      font-size: 11.5px;
      color: #a1a1aa;
    }
    .nxvl-meter-val {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      color: #38bdf8;
      font-weight: 700;
    }
    .nxvl-meter-track {
      height: 8px;
      border-radius: 9999px;
      background: #1a1f2e;
      overflow: hidden;
    }
    .nxvl-meter-fill {
      height: 100%;
      width: 0%;
      background: linear-gradient(90deg, #38bdf8, #34d399, #fbbf24);
      border-radius: 9999px;
      transition: width 70ms linear;
    }
    .nxvl-modes {
      display: grid;
      grid-template-columns: 1fr;
      gap: 8px;
    }
    .nxvl-mode {
      text-align: left;
      padding: 11px 13px;
      border-radius: 14px;
      border: 1px solid #262c3d;
      background: #171b26;
      color: #e4e4e7;
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
    }
    .nxvl-mode[data-active="true"] {
      border-color: #38bdf8;
      background: #132536;
    }
    .nxvl-mode-name { font-size: 13.5px; font-weight: 700; color: #f8fafc; }
    .nxvl-mode-desc { font-size: 11px; color: #94a3b8; margin-top: 2px; line-height: 1.35; }
    .nxvl-mode-pill {
      font-size: 10.5px; font-weight: 700;
      padding: 3px 9px; border-radius: 9999px;
      border: 1px solid #30374b; color: #94a3b8; background: #12151e;
      flex-shrink: 0;
    }
    .nxvl-mode[data-active="true"] .nxvl-mode-pill {
      background: #38bdf8; color: #09131c; border-color: #38bdf8;
    }
    .nxvl-slider-box {
      background: #171b26;
      border: 1px solid #262c3d;
      border-radius: 14px;
      padding: 11px 13px;
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .nxvl-slider-top {
      display: flex; justify-content: space-between; align-items: center;
      font-size: 12.5px; font-weight: 600; color: #f4f4f5;
    }
    .nxvl-range { width: 100%; accent-color: #38bdf8; cursor: pointer; }
    .nxvl-card {
      border: 1px solid rgba(255,255,255,0.1);
      background: rgba(24,24,27,0.88);
      border-radius: 16px;
      padding: 14px;
      display: flex;
      flex-direction: column;
      gap: 10px;
      margin-top: 10px;
    }
    .nxvl-card-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
    }
    .nxvl-card-chips {
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: 6px;
    }
    .nxvl-chip {
      padding: 7px 6px;
      border-radius: 10px;
      border: 1px solid #2f3546;
      background: #181c26;
      color: #d4d4d8;
      font-size: 11px;
      font-weight: 700;
      cursor: pointer;
      text-align: center;
    }
    .nxvl-chip[data-active="true"] {
      background: #0ea5e9;
      color: #ffffff;
      border-color: #38bdf8;
    }
  `;
  document.head.appendChild(style);
}

export function closeVolumeLevelerModal(): void {
  if (meterRafId) {
    cancelAnimationFrame(meterRafId);
    meterRafId = 0;
  }
  const el = document.getElementById(MODAL_ID);
  if (el) el.remove();
}

export function openVolumeLevelerModal(onToast?: (msg: string) => void): void {
  if (typeof document === 'undefined') return;
  injectStyles();
  closeVolumeLevelerModal();

  const backdrop = document.createElement('div');
  backdrop.id = MODAL_ID;
  backdrop.className = 'nxvl-backdrop';
  backdrop.setAttribute('data-nx-volume-leveler', '1');

  const sheet = document.createElement('div');
  sheet.className = 'nxvl-sheet';
  backdrop.appendChild(sheet);

  const cleanup = () => {
    window.removeEventListener('keydown', onKey);
    closeVolumeLevelerModal();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') cleanup();
  };
  window.addEventListener('keydown', onKey);
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) cleanup();
  });

  const render = () => {
    const st = getVolumeLevelerState();
    const boostSign = st.gainBoostDb > 0 ? '+' : '';
    sheet.innerHTML = `
      <div class="nxvl-head">
        <div>
          <div class="nxvl-title">Auto Volume Leveling</div>
          <div class="nxvl-sub">Normalize loudness across songs & soften loud peaks</div>
        </div>
        <button type="button" class="nxvl-close" aria-label="Close">×</button>
      </div>

      <div class="nxvl-meter-box">
        <div class="nxvl-meter-row">
          <span>Active Limiter & Leveling</span>
          <span class="nxvl-meter-val" data-nxvl-db>${st.mode === 'off' ? 'Bypassed' : '0.0 dB'}</span>
        </div>
        <div class="nxvl-meter-track">
          <div class="nxvl-meter-fill" data-nxvl-bar></div>
        </div>
      </div>

      <div class="nxvl-modes">
        ${MODE_PROFILES.map(
          (p) => `
          <button type="button" class="nxvl-mode" data-nxvl-mode="${p.id}" data-active="${st.mode === p.id}">
            <div>
              <div class="nxvl-mode-name">${p.title}</div>
              <div class="nxvl-mode-desc">${p.desc}</div>
            </div>
            <span class="nxvl-mode-pill">${st.mode === p.id ? 'Active' : 'Select'}</span>
          </button>
        `,
        ).join('')}
      </div>

      <div class="nxvl-slider-box" style="${st.mode === 'off' ? 'opacity:.52' : ''}">
        <div class="nxvl-slider-top">
          <span>Target Loudness Trim</span>
          <span class="nxvl-meter-val" data-nxvl-boost>${boostSign}${st.gainBoostDb.toFixed(1)} dB</span>
        </div>
        <input class="nxvl-range" type="range" min="-4" max="6" step="0.5" value="${st.gainBoostDb}" data-nxvl-range ${st.mode === 'off' ? 'disabled' : ''}/>
      </div>
    `;

    sheet.querySelector('.nxvl-close')?.addEventListener('click', cleanup);
    sheet.querySelectorAll('[data-nxvl-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = sanitizeMode(btn.getAttribute('data-nxvl-mode'));
        const next = setVolumeLevelerState({ mode });
        onToast?.(
          next.mode === 'off'
            ? 'Auto Volume Leveling Off'
            : `${MODE_PROFILES.find((x) => x.id === next.mode)?.title || 'Leveler'} Active`,
        );
        render();
      });
    });

    const range = sheet.querySelector('[data-nxvl-range]') as HTMLInputElement | null;
    const boostLbl = sheet.querySelector('[data-nxvl-boost]');
    range?.addEventListener('input', () => {
      const val = clampDb(range.value);
      setVolumeLevelerState({ gainBoostDb: val });
      if (boostLbl) boostLbl.textContent = `${val > 0 ? '+' : ''}${val.toFixed(1)} dB`;
    });
  };

  render();
  document.body.appendChild(backdrop);

  const tickMeter = () => {
    if (!document.getElementById(MODAL_ID)) {
      meterRafId = 0;
      return;
    }
    const dbEl = sheet.querySelector('[data-nxvl-db]');
    const barEl = sheet.querySelector('[data-nxvl-bar]') as HTMLElement | null;
    const st = getVolumeLevelerState();
    if (st.mode === 'off') {
      if (dbEl) dbEl.textContent = 'Bypassed';
      if (barEl) barEl.style.width = '0%';
    } else {
      const red = Math.min(0, getSharedCompressorReductionDb());
      const pct = Math.max(4, Math.min(100, Math.abs(red) * 5.2));
      if (dbEl) dbEl.textContent = Math.abs(red) < 0.05 ? 'Ready (0.0 dB)' : `${red.toFixed(1)} dB`;
      if (barEl) barEl.style.width = `${pct.toFixed(1)}%`;
    }
    meterRafId = requestAnimationFrame(tickMeter);
  };
  meterRafId = requestAnimationFrame(tickMeter);
}

export function mountVolumeLevelerSettingsCard(container: HTMLElement | null): void {
  if (!container || typeof document === 'undefined') return;
  injectStyles();

  let card = container.querySelector('[data-nxvl-settings-card]') as HTMLDivElement | null;
  if (!card) {
    card = document.createElement('div');
    card.className = 'nxvl-card';
    card.setAttribute('data-nxvl-settings-card', '1');
    container.appendChild(card);
  }

  const paint = () => {
    if (!card || !card.isConnected) return;
    const st = getVolumeLevelerState();
    card.innerHTML = `
      <div class="nxvl-card-head">
        <div>
          <div style="font-size:13.5px;font-weight:700;color:#f4f4f5">Auto Volume Leveling & Night Mode</div>
          <div style="font-size:11px;color:#a1a1aa;margin-top:2px">Balances loudness between quiet and loud songs automatically</div>
        </div>
        <button type="button" data-nxvl-open style="padding:6px 11px;border-radius:10px;border:1px solid #30374b;background:#1a1f2c;color:#e4e4e7;font-size:11.5px;font-weight:700;cursor:pointer">Tune</button>
      </div>
      <div class="nxvl-card-chips">
        <button type="button" class="nxvl-chip" data-nxvl-q="off" data-active="${st.mode === 'off'}">Off</button>
        <button type="button" class="nxvl-chip" data-nxvl-q="balanced" data-active="${st.mode === 'balanced'}">Balanced</button>
        <button type="button" class="nxvl-chip" data-nxvl-q="strong" data-active="${st.mode === 'strong'}">Steady</button>
        <button type="button" class="nxvl-chip" data-nxvl-q="night" data-active="${st.mode === 'night'}">Night</button>
      </div>
    `;
    card.querySelector('[data-nxvl-open]')?.addEventListener('click', () => {
      openVolumeLevelerModal();
    });
    card.querySelectorAll('[data-nxvl-q]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = sanitizeMode(btn.getAttribute('data-nxvl-q'));
        setVolumeLevelerState({ mode });
        paint();
      });
    });
  };

  paint();
  if (!(card as any)._nxvlBound) {
    (card as any)._nxvlBound = true;
    window.addEventListener('nexus:volume-leveler-changed', paint);
  }
}
