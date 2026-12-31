/**
 * Cyberpunk Visual Audio Equalizer for NEXUS #1.
 * Features live frequency spectrum bars (Bars / Mirror / Wave modes) powered by
 * the shared Web Audio AnalyserNode + 5-band BiquadFilterNode EQ, chamfered
 * Edgerunners HUD aesthetic (zero backdrop-filter for low-RAM Android Go), and
 * instant preset toggles persisted in localStorage ('nexus_cyber_eq_v1').
 */

import {
  applyEqToSharedAudioGraph,
  getActiveAudioElement,
  getSharedAudioAnalyser,
} from './nexusSlowedReverb';

export type CyberEqPresetId =
  | 'flat'
  | 'cyber'
  | 'synth'
  | 'night'
  | 'vocal'
  | 'club'
  | 'cinema'
  | 'slowed'
  | 'custom';

export type CyberEqVizMode = 'bars' | 'mirror' | 'wave';

export interface CyberEqState {
  enabled: boolean;
  preset: CyberEqPresetId;
  gains: [number, number, number, number, number];
  vizMode: CyberEqVizMode;
}

export interface CyberEqPresetDef {
  id: Exclude<CyberEqPresetId, 'custom'>;
  label: string;
  gains: [number, number, number, number, number];
}

export const CYBER_EQ_BANDS = [
  { freq: 60, label: '60Hz', short: 'SUB' },
  { freq: 230, label: '230Hz', short: 'BASS' },
  { freq: 910, label: '910Hz', short: 'MID' },
  { freq: 3600, label: '3.6kHz', short: 'HIGH' },
  { freq: 14000, label: '14kHz', short: 'AIR' },
] as const;

export const CYBER_EQ_PRESETS: CyberEqPresetDef[] = [
  { id: 'flat', label: 'Flat', gains: [0, 0, 0, 0, 0] },
  { id: 'cyber', label: 'Cyber Bass', gains: [6, 3.5, -1, 2.5, 4.5] },
  { id: 'synth', label: 'Synthwave', gains: [4.5, 2, -0.5, 4, 5.5] },
  { id: 'night', label: 'Night City', gains: [5, 1.5, 0, 3, 2] },
  { id: 'vocal', label: 'Vocal', gains: [-2, 1.5, 5, 4, 1] },
  { id: 'club', label: 'Club', gains: [7, 4.5, 0, 2, 3.5] },
  { id: 'cinema', label: 'Cinema', gains: [3.5, 1.5, -1, 2.5, 4] },
  { id: 'slowed', label: 'Slowed', gains: [4.5, 2, -1, -2.5, -3] },
];

const STORAGE_KEY = 'nexus_cyber_eq_v1';
const STYLE_ID = 'nexus-cyber-eq-styles';
const MODAL_ID = 'nexus-cyber-eq-modal';

const DEFAULT_STATE: CyberEqState = {
  enabled: false,
  preset: 'cyber',
  gains: [6, 3.5, -1, 2.5, 4.5],
  vizMode: 'bars',
};

let cachedState: CyberEqState | null = null;
let stylesInjected = false;
let activeRafId = 0;

function clampDb(v: unknown, fallback = 0): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.round(Math.max(-12, Math.min(12, n)) * 2) / 2;
}

function sanitizeGains(raw: unknown): [number, number, number, number, number] {
  if (Array.isArray(raw) && raw.length === 5) {
    return [
      clampDb(raw[0], 0),
      clampDb(raw[1], 0),
      clampDb(raw[2], 0),
      clampDb(raw[3], 0),
      clampDb(raw[4], 0),
    ];
  }
  return [...DEFAULT_STATE.gains] as [number, number, number, number, number];
}

function matchPresetId(gains: [number, number, number, number, number]): CyberEqPresetId {
  for (const p of CYBER_EQ_PRESETS) {
    if (p.gains.every((g, i) => Math.abs(g - gains[i]) < 0.01)) {
      return p.id;
    }
  }
  return 'custom';
}

function formatDb(val: number): string {
  if (Math.abs(val) < 0.05) return '0.0';
  return `${val > 0 ? '+' : ''}${val.toFixed(1)}`;
}

export function getCyberEqState(): CyberEqState {
  if (cachedState) return { ...cachedState, gains: [...cachedState.gains] as CyberEqState['gains'] };
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
    if (raw && typeof raw === 'object') {
      const gains = sanitizeGains(raw.gains);
      const validPreset =
        CYBER_EQ_PRESETS.some((p) => p.id === raw.preset) || raw.preset === 'custom'
          ? (raw.preset as CyberEqPresetId)
          : matchPresetId(gains);
      const vizMode: CyberEqVizMode =
        raw.vizMode === 'mirror' || raw.vizMode === 'wave' ? raw.vizMode : 'bars';
      cachedState = {
        enabled: Boolean(raw.enabled),
        preset: validPreset,
        gains,
        vizMode,
      };
      return { ...cachedState, gains: [...cachedState.gains] as CyberEqState['gains'] };
    }
  } catch {
    // ignore storage errors
  }
  cachedState = { ...DEFAULT_STATE, gains: [...DEFAULT_STATE.gains] as CyberEqState['gains'] };
  return { ...cachedState, gains: [...cachedState.gains] as CyberEqState['gains'] };
}

export function reloadCyberEqCache(): CyberEqState {
  cachedState = null;
  const st = getCyberEqState();
  applyEqToSharedAudioGraph(st.gains, st.enabled, false);
  return st;
}

export function isCyberEqEnabled(): boolean {
  return getCyberEqState().enabled;
}

export function getCyberEqLabel(): string {
  const st = getCyberEqState();
  if (!st.enabled) return 'OFF';
  if (st.preset === 'custom') return 'ON · Custom';
  const found = CYBER_EQ_PRESETS.find((p) => p.id === st.preset);
  return found ? `ON · ${found.label}` : 'ON';
}

export function syncCyberEqAudio(forceInit = false): AnalyserNode | null {
  const st = getCyberEqState();
  return applyEqToSharedAudioGraph(st.gains, st.enabled, forceInit);
}

function saveAndEmit(next: CyberEqState): void {
  cachedState = { ...next, gains: [...next.gains] as CyberEqState['gains'] };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(cachedState));
  } catch {
    // ignore storage errors
  }
  applyEqToSharedAudioGraph(cachedState.gains, cachedState.enabled, false);
  try {
    window.dispatchEvent(
      new CustomEvent('nexus:cyber-eq-changed', {
        detail: { ...cachedState, gains: [...cachedState.gains] },
      }),
    );
  } catch {
    // ignore
  }
}

export function setCyberEqState(patch: Partial<CyberEqState>): CyberEqState {
  const cur = getCyberEqState();
  const gains = patch.gains ? sanitizeGains(patch.gains) : [...cur.gains] as CyberEqState['gains'];
  const preset = patch.preset ?? (patch.gains ? matchPresetId(gains) : cur.preset);
  const next: CyberEqState = {
    enabled: patch.enabled !== undefined ? Boolean(patch.enabled) : cur.enabled,
    preset,
    gains,
    vizMode: patch.vizMode ?? cur.vizMode,
  };
  saveAndEmit(next);
  return next;
}

export function applyCyberEqPreset(presetId: Exclude<CyberEqPresetId, 'custom'>): CyberEqState {
  const def = CYBER_EQ_PRESETS.find((p) => p.id === presetId) || CYBER_EQ_PRESETS[0];
  return setCyberEqState({
    enabled: true,
    preset: def.id,
    gains: [...def.gains] as CyberEqState['gains'],
  });
}

function injectStyles(): void {
  if (typeof document === 'undefined') return;
  if (stylesInjected && document.getElementById(STYLE_ID)) return;
  stylesInjected = true;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    .nxeq-backdrop {
      position: fixed;
      inset: 0;
      z-index: 98;
      background: rgba(2, 6, 12, 0.88);
      display: flex;
      align-items: flex-end;
      justify-content: center;
      padding: 0;
      box-sizing: border-box;
      font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      color: #e6fbff;
    }
    @media (min-width: 640px) {
      .nxeq-backdrop {
        align-items: center;
        padding: 16px;
      }
      .nxeq-sheet {
        max-height: min(90dvh, 720px) !important;
      }
    }
    .nxeq-sheet {
      position: relative;
      width: 100%;
      max-width: 520px;
      max-height: 92dvh;
      overflow-y: auto;
      background:
        linear-gradient(180deg, rgba(8, 15, 28, 0.99) 0%, rgba(5, 9, 17, 0.99) 100%);
      border: 1px solid rgba(34, 211, 238, 0.55);
      box-shadow: 0 24px 64px rgba(0, 0, 0, 0.82), inset 0 0 0 1px rgba(255, 42, 133, 0.14);
      clip-path: polygon(16px 0, 100% 0, 100% calc(100% - 16px), calc(100% - 16px) 100%, 0 100%, 0 16px);
      padding: 16px 16px 20px;
      box-sizing: border-box;
      display: flex;
      flex-direction: column;
      gap: 13px;
    }
    .nxeq-sheet::before {
      content: "";
      position: absolute;
      inset: 0;
      pointer-events: none;
      background-image:
        linear-gradient(rgba(34, 211, 238, 0.045) 1px, transparent 1px),
        linear-gradient(90deg, rgba(34, 211, 238, 0.045) 1px, transparent 1px);
      background-size: 22px 22px;
      z-index: 0;
    }
    .nxeq-sheet > * {
      position: relative;
      z-index: 1;
    }
    .nxeq-top-stripe {
      position: absolute !important;
      top: 0;
      left: 18px;
      right: 0;
      height: 3px;
      background: linear-gradient(90deg, #fcee09 0%, #22d3ee 48%, #ff2a85 100%);
      z-index: 2 !important;
    }
    .nxeq-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding-bottom: 10px;
      border-bottom: 1px solid rgba(34, 211, 238, 0.22);
    }
    .nxeq-title-wrap {
      min-width: 0;
      flex: 1;
    }
    .nxeq-kicker {
      font-family: "JetBrains Mono", ui-monospace, SFMono-Regular, monospace;
      font-size: 10px;
      font-weight: 700;
      letter-spacing: 0.14em;
      text-transform: uppercase;
      color: #fcee09;
      margin-bottom: 2px;
    }
    .nxeq-title {
      margin: 0;
      font-size: 18px;
      font-weight: 800;
      letter-spacing: 0.04em;
      text-transform: uppercase;
      color: #ffffff;
      text-shadow: 0 0 12px rgba(34, 211, 238, 0.45);
      line-height: 1.15;
    }
    .nxeq-sub {
      margin: 2px 0 0;
      font-size: 11px;
      color: #8eb4c6;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .nxeq-head-actions {
      display: flex;
      align-items: center;
      gap: 7px;
      flex-shrink: 0;
    }
    .nxeq-power {
      min-height: 34px;
      padding: 0 12px;
      border: 1px solid rgba(148, 163, 184, 0.35);
      background: rgba(15, 23, 42, 0.9);
      color: #94a3b8;
      font-family: "JetBrains Mono", ui-monospace, monospace;
      font-size: 11px;
      font-weight: 800;
      letter-spacing: 0.08em;
      cursor: pointer;
      clip-path: polygon(7px 0, 100% 0, calc(100% - 7px) 100%, 0 100%);
      transition: background 140ms ease, color 140ms ease, border-color 140ms ease;
    }
    .nxeq-power[data-on="1"] {
      border-color: #22d3ee;
      background: rgba(34, 211, 238, 0.22);
      color: #ecfeff;
      box-shadow: 0 0 14px rgba(34, 211, 238, 0.28);
    }
    .nxeq-close {
      width: 34px;
      height: 34px;
      border: 1px solid rgba(255, 42, 133, 0.45);
      background: rgba(255, 42, 133, 0.12);
      color: #fda4af;
      font-size: 19px;
      line-height: 1;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      clip-path: polygon(6px 0, 100% 0, 100% calc(100% - 6px), calc(100% - 6px) 100%, 0 100%, 0 6px);
    }
    .nxeq-close:hover {
      background: rgba(255, 42, 133, 0.26);
      color: #ffffff;
    }
    .nxeq-viz-card {
      background: #040812;
      border: 1px solid rgba(34, 211, 238, 0.36);
      padding: 10px 10px 8px;
      clip-path: polygon(10px 0, 100% 0, 100% calc(100% - 10px), calc(100% - 10px) 100%, 0 100%, 0 10px);
    }
    .nxeq-viz-top {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      margin-bottom: 8px;
    }
    .nxeq-signal {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      font-family: "JetBrains Mono", ui-monospace, monospace;
      font-size: 10px;
      font-weight: 700;
      letter-spacing: 0.08em;
      color: #67e8f9;
      text-transform: uppercase;
    }
    .nxeq-signal[data-state="idle"] {
      color: #64748b;
    }
    .nxeq-signal[data-state="reactive"] {
      color: #fcee09;
    }
    .nxeq-viz-tabs {
      display: inline-flex;
      align-items: center;
      gap: 4px;
    }
    .nxeq-viz-tab {
      min-height: 26px;
      padding: 0 9px;
      border: 1px solid rgba(34, 211, 238, 0.22);
      background: rgba(15, 23, 42, 0.7);
      color: #94a3b8;
      font-family: "JetBrains Mono", ui-monospace, monospace;
      font-size: 10px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      cursor: pointer;
    }
    .nxeq-viz-tab[data-active="1"] {
      border-color: #fcee09;
      background: rgba(252, 238, 9, 0.16);
      color: #fef08a;
    }
    .nxeq-canvas-wrap {
      position: relative;
      width: 100%;
      height: 152px;
      background: #02050c;
      border: 1px solid rgba(34, 211, 238, 0.16);
      overflow: hidden;
    }
    .nxeq-canvas {
      display: block;
      width: 100%;
      height: 100%;
    }
    .nxeq-viz-axis {
      display: flex;
      justify-content: space-between;
      margin-top: 5px;
      padding: 0 2px;
      font-family: "JetBrains Mono", ui-monospace, monospace;
      font-size: 9px;
      color: #5b788b;
      letter-spacing: 0.04em;
    }
    .nxeq-sec-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      margin-bottom: 6px;
    }
    .nxeq-sec-lbl {
      font-family: "JetBrains Mono", ui-monospace, monospace;
      font-size: 10.5px;
      font-weight: 700;
      letter-spacing: 0.12em;
      text-transform: uppercase;
      color: #7dd3fc;
    }
    .nxeq-reset-btn {
      min-height: 26px;
      padding: 0 9px;
      border: 1px solid rgba(255, 42, 133, 0.38);
      background: rgba(255, 42, 133, 0.08);
      color: #f9a8d4;
      font-family: "JetBrains Mono", ui-monospace, monospace;
      font-size: 10px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      cursor: pointer;
    }
    .nxeq-presets {
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: 6px;
    }
    @media (max-width: 360px) {
      .nxeq-presets {
        grid-template-columns: repeat(2, minmax(0, 1fr));
      }
    }
    .nxeq-preset-btn {
      min-height: 36px;
      padding: 0 6px;
      border: 1px solid rgba(34, 211, 238, 0.24);
      background: rgba(8, 16, 30, 0.9);
      color: #cbd5e1;
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 0.02em;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      cursor: pointer;
      clip-path: polygon(6px 0, 100% 0, 100% calc(100% - 6px), calc(100% - 6px) 100%, 0 100%, 0 6px);
      transition: border-color 140ms ease, background 140ms ease, color 140ms ease;
    }
    .nxeq-preset-btn:hover {
      border-color: rgba(34, 211, 238, 0.55);
      color: #ffffff;
    }
    .nxeq-preset-btn[data-active="1"] {
      border-color: #fcee09;
      background: rgba(252, 238, 9, 0.16);
      color: #fef08a;
      box-shadow: inset 0 0 10px rgba(252, 238, 9, 0.16);
    }
    .nxeq-bands {
      display: grid;
      grid-template-columns: repeat(5, minmax(0, 1fr));
      gap: 6px;
      background: rgba(4, 9, 18, 0.9);
      border: 1px solid rgba(34, 211, 238, 0.24);
      padding: 12px 8px 10px;
      clip-path: polygon(10px 0, 100% 0, 100% calc(100% - 10px), calc(100% - 10px) 100%, 0 100%, 0 10px);
    }
    .nxeq-band {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 6px;
    }
    .nxeq-band-db {
      font-family: "JetBrains Mono", ui-monospace, monospace;
      font-size: 11px;
      font-weight: 700;
      font-variant-numeric: tabular-nums;
      color: #22d3ee;
      min-height: 15px;
    }
    .nxeq-band-db[data-pos="1"] {
      color: #fcee09;
    }
    .nxeq-band-db[data-neg="1"] {
      color: #ff6aa8;
    }
    .nxeq-slider-box {
      position: relative;
      height: 116px;
      width: 34px;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .nxeq-slider-mid {
      position: absolute;
      left: 5px;
      right: 5px;
      top: 50%;
      height: 1px;
      background: rgba(252, 238, 9, 0.28);
      pointer-events: none;
    }
    .nxeq-vrange {
      -webkit-appearance: none;
      appearance: none;
      width: 108px;
      height: 28px;
      background: transparent;
      transform: rotate(-90deg);
      cursor: pointer;
      touch-action: none;
      margin: 0;
    }
    .nxeq-vrange::-webkit-slider-runnable-track {
      height: 5px;
      background: linear-gradient(90deg, #ff2a85 0%, #22d3ee 50%, #fcee09 100%);
      border-radius: 2px;
    }
    .nxeq-vrange::-webkit-slider-thumb {
      -webkit-appearance: none;
      appearance: none;
      width: 16px;
      height: 16px;
      margin-top: -5.5px;
      background: #071222;
      border: 2px solid #22d3ee;
      box-shadow: 0 0 8px rgba(34, 211, 238, 0.7);
      border-radius: 2px;
    }
    .nxeq-vrange::-moz-range-track {
      height: 5px;
      background: linear-gradient(90deg, #ff2a85 0%, #22d3ee 50%, #fcee09 100%);
      border-radius: 2px;
    }
    .nxeq-vrange::-moz-range-thumb {
      width: 14px;
      height: 14px;
      background: #071222;
      border: 2px solid #22d3ee;
      border-radius: 2px;
    }
    .nxeq-band-hz {
      font-family: "JetBrains Mono", ui-monospace, monospace;
      font-size: 10.5px;
      font-weight: 700;
      color: #e2e8f0;
      line-height: 1.1;
    }
    .nxeq-band-tag {
      font-family: "JetBrains Mono", ui-monospace, monospace;
      font-size: 9px;
      letter-spacing: 0.08em;
      color: #64748b;
    }
    .nxeq-foot {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      font-size: 11px;
      color: #7ea0b3;
      padding-top: 2px;
    }
    .nxeq-done-btn {
      min-height: 36px;
      padding: 0 18px;
      border: 1px solid #22d3ee;
      background: rgba(34, 211, 238, 0.16);
      color: #ecfeff;
      font-family: "JetBrains Mono", ui-monospace, monospace;
      font-size: 11px;
      font-weight: 800;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      cursor: pointer;
      clip-path: polygon(7px 0, 100% 0, calc(100% - 7px) 100%, 0 100%);
    }
  `;
  document.head.appendChild(style);
}

export function closeCyberEqModal(): void {
  if (activeRafId) {
    cancelAnimationFrame(activeRafId);
    activeRafId = 0;
  }
  const existing = document.getElementById(MODAL_ID);
  if (existing) existing.remove();
}

export function openCyberEqModal(opts?: {
  onToast?: (msg: string) => void;
  getNowPlayingLabel?: () => string;
}): void {
  injectStyles();
  closeCyberEqModal();

  const backdrop = document.createElement('div');
  backdrop.id = MODAL_ID;
  backdrop.className = 'nxeq-backdrop';
  backdrop.setAttribute('data-nexus-modal', 'true');
  backdrop.setAttribute('role', 'dialog');
  backdrop.setAttribute('aria-modal', 'true');
  backdrop.setAttribute('aria-label', 'Cyberpunk Audio Equalizer');

  const sheet = document.createElement('div');
  sheet.className = 'nxeq-sheet';
  sheet.addEventListener('click', (ev) => ev.stopPropagation());
  backdrop.appendChild(sheet);

  const onKey = (ev: KeyboardEvent) => {
    if (ev.key === 'Escape') cleanup();
  };
  const cleanup = () => {
    window.removeEventListener('keydown', onKey);
    closeCyberEqModal();
  };
  backdrop.addEventListener('click', (ev) => {
    if (ev.target === backdrop) cleanup();
  });
  window.addEventListener('keydown', onKey);

  const st0 = getCyberEqState();
  const trackLabel = opts?.getNowPlayingLabel?.() || 'Real-time spectrum & 5-band tuning';

  sheet.innerHTML = `
    <div class="nxeq-top-stripe" aria-hidden="true"></div>
    <div class="nxeq-head">
      <div class="nxeq-title-wrap">
        <div class="nxeq-kicker">Audio Spectrum Engine</div>
        <h3 class="nxeq-title">Cyber Equalizer</h3>
        <p class="nxeq-sub" data-nxeq-sub></p>
      </div>
      <div class="nxeq-head-actions">
        <button type="button" class="nxeq-power" data-nxeq-power data-on="${st0.enabled ? '1' : '0'}" aria-label="Toggle Equalizer">
          ${st0.enabled ? 'EQ ON' : 'EQ OFF'}
        </button>
        <button type="button" class="nxeq-close" data-nxeq-close aria-label="Close">×</button>
      </div>
    </div>

    <div class="nxeq-viz-card">
      <div class="nxeq-viz-top">
        <span class="nxeq-signal" data-nxeq-signal data-state="idle">Standby</span>
        <div class="nxeq-viz-tabs" role="tablist" aria-label="Spectrum style">
          <button type="button" class="nxeq-viz-tab" data-nxeq-viz="bars" data-active="${st0.vizMode === 'bars' ? '1' : '0'}">Bars</button>
          <button type="button" class="nxeq-viz-tab" data-nxeq-viz="mirror" data-active="${st0.vizMode === 'mirror' ? '1' : '0'}">Mirror</button>
          <button type="button" class="nxeq-viz-tab" data-nxeq-viz="wave" data-active="${st0.vizMode === 'wave' ? '1' : '0'}">Wave</button>
        </div>
      </div>
      <div class="nxeq-canvas-wrap">
        <canvas class="nxeq-canvas" data-nxeq-canvas></canvas>
      </div>
      <div class="nxeq-viz-axis" aria-hidden="true">
        <span>32 Hz</span>
        <span>125 Hz</span>
        <span>500 Hz</span>
        <span>2 kHz</span>
        <span>8 kHz</span>
        <span>16 kHz</span>
      </div>
    </div>

    <div>
      <div class="nxeq-sec-row">
        <span class="nxeq-sec-lbl" data-nxeq-preset-lbl>Presets</span>
        <button type="button" class="nxeq-reset-btn" data-nxeq-reset>Reset Flat</button>
      </div>
      <div class="nxeq-presets">
        ${CYBER_EQ_PRESETS.map(
          (p) =>
            `<button type="button" class="nxeq-preset-btn" data-nxeq-preset="${p.id}" data-active="${st0.enabled && st0.preset === p.id ? '1' : '0'}">${p.label}</button>`,
        ).join('')}
      </div>
    </div>

    <div>
      <div class="nxeq-sec-row">
        <span class="nxeq-sec-lbl">5-Band Frequency Gain</span>
        <span class="nxeq-sec-lbl" style="color:#64748b">-12 dB to +12 dB</span>
      </div>
      <div class="nxeq-bands">
        ${CYBER_EQ_BANDS.map(
          (b, i) => `
          <div class="nxeq-band">
            <span class="nxeq-band-db" data-nxeq-db="${i}">${formatDb(st0.gains[i])}</span>
            <div class="nxeq-slider-box">
              <div class="nxeq-slider-mid" aria-hidden="true"></div>
              <input
                type="range"
                class="nxeq-vrange"
                data-nxeq-band="${i}"
                min="-12"
                max="12"
                step="0.5"
                value="${st0.gains[i]}"
                aria-label="${b.label} gain in decibels"
              />
            </div>
            <span class="nxeq-band-hz">${b.label}</span>
            <span class="nxeq-band-tag">${b.short}</span>
          </div>`,
        ).join('')}
      </div>
    </div>

    <div class="nxeq-foot">
      <span>Saved automatically in backups</span>
      <button type="button" class="nxeq-done-btn" data-nxeq-done>Done</button>
    </div>
  `;

  const subEl = sheet.querySelector('[data-nxeq-sub]') as HTMLElement | null;
  if (subEl) subEl.textContent = trackLabel;

  const powerBtn = sheet.querySelector('[data-nxeq-power]') as HTMLButtonElement | null;
  const signalEl = sheet.querySelector('[data-nxeq-signal]') as HTMLElement | null;
  const presetLbl = sheet.querySelector('[data-nxeq-preset-lbl]') as HTMLElement | null;
  const canvas = sheet.querySelector('[data-nxeq-canvas]') as HTMLCanvasElement | null;

  const syncUiFromState = (cur: CyberEqState) => {
    if (powerBtn) {
      powerBtn.dataset.on = cur.enabled ? '1' : '0';
      powerBtn.textContent = cur.enabled ? 'EQ ON' : 'EQ OFF';
    }
    if (presetLbl) {
      presetLbl.textContent =
        cur.enabled && cur.preset === 'custom' ? 'Presets · Custom Active' : 'Presets';
    }
    sheet.querySelectorAll('[data-nxeq-preset]').forEach((el) => {
      const btn = el as HTMLElement;
      btn.dataset.active = cur.enabled && btn.dataset.nxeqPreset === cur.preset ? '1' : '0';
    });
    sheet.querySelectorAll('[data-nxeq-viz]').forEach((el) => {
      const btn = el as HTMLElement;
      btn.dataset.active = btn.dataset.nxeqViz === cur.vizMode ? '1' : '0';
    });
    for (let i = 0; i < 5; i++) {
      const val = cur.gains[i];
      const inp = sheet.querySelector(`[data-nxeq-band="${i}"]`) as HTMLInputElement | null;
      if (inp && Math.abs(Number(inp.value) - val) > 0.01) inp.value = String(val);
      const dbEl = sheet.querySelector(`[data-nxeq-db="${i}"]`) as HTMLElement | null;
      if (dbEl) {
        dbEl.textContent = formatDb(val);
        dbEl.dataset.pos = val > 0.05 ? '1' : '0';
        dbEl.dataset.neg = val < -0.05 ? '1' : '0';
      }
    }
  };

  syncUiFromState(st0);

  sheet.querySelector('[data-nxeq-close]')?.addEventListener('click', cleanup);
  sheet.querySelector('[data-nxeq-done]')?.addEventListener('click', cleanup);

  powerBtn?.addEventListener('click', () => {
    const cur = getCyberEqState();
    const next = setCyberEqState({ enabled: !cur.enabled });
    syncCyberEqAudio(next.enabled);
    syncUiFromState(next);
    opts?.onToast?.(next.enabled ? `Cyber EQ ON (${next.preset === 'custom' ? 'Custom' : CYBER_EQ_PRESETS.find((p) => p.id === next.preset)?.label || 'Active'})` : 'Cyber EQ OFF');
  });

  sheet.querySelector('[data-nxeq-reset]')?.addEventListener('click', () => {
    const next = applyCyberEqPreset('flat');
    syncUiFromState(next);
    opts?.onToast?.('Equalizer reset to Flat');
  });

  sheet.querySelectorAll('[data-nxeq-preset]').forEach((el) => {
    el.addEventListener('click', () => {
      const id = (el as HTMLElement).dataset.nxeqPreset as Exclude<CyberEqPresetId, 'custom'>;
      const next = applyCyberEqPreset(id);
      syncCyberEqAudio(true);
      syncUiFromState(next);
    });
  });

  sheet.querySelectorAll('[data-nxeq-viz]').forEach((el) => {
    el.addEventListener('click', () => {
      const mode = (el as HTMLElement).dataset.nxeqViz as CyberEqVizMode;
      const next = setCyberEqState({ vizMode: mode });
      syncUiFromState(next);
    });
  });

  for (let i = 0; i < 5; i++) {
    const inp = sheet.querySelector(`[data-nxeq-band="${i}"]`) as HTMLInputElement | null;
    if (!inp) continue;
    inp.addEventListener('input', () => {
      const cur = getCyberEqState();
      const nextGains = [...cur.gains] as CyberEqState['gains'];
      nextGains[i] = clampDb(inp.value, 0);
      const next = setCyberEqState({
        enabled: true,
        gains: nextGains,
        preset: matchPresetId(nextGains),
      });
      syncUiFromState(next);
    });
    inp.addEventListener('dblclick', () => {
      const cur = getCyberEqState();
      const nextGains = [...cur.gains] as CyberEqState['gains'];
      nextGains[i] = 0;
      const next = setCyberEqState({
        enabled: true,
        gains: nextGains,
        preset: matchPresetId(nextGains),
      });
      syncUiFromState(next);
    });
  }

  document.body.appendChild(backdrop);

  // Start live canvas spectrum animation (stops automatically on modal close)
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const BAR_COUNT = 28;
  const levels = new Float32Array(BAR_COUNT);
  const peaks = new Float32Array(BAR_COUNT);
  let fftBuf: Uint8Array<ArrayBuffer> = new Uint8Array(new ArrayBuffer(64));
  let timeBuf: Uint8Array<ArrayBuffer> = new Uint8Array(new ArrayBuffer(128));
  let tPhase = 0;

  // Try connecting analyser smoothly if an audio element is already playing
  const initialAudio = getActiveAudioElement();
  if (initialAudio && !initialAudio.paused) {
    syncCyberEqAudio(true);
  }

  const resizeCanvas = () => {
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.max(120, Math.floor(rect.width * dpr));
    const h = Math.max(80, Math.floor(rect.height * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
  };
  resizeCanvas();

  const interpEqCurve = (normIdx: number, gains: number[]): number => {
    const pos = normIdx * (gains.length - 1);
    const lo = Math.floor(pos);
    const hi = Math.min(gains.length - 1, lo + 1);
    const f = pos - lo;
    return gains[lo] * (1 - f) + gains[hi] * f;
  };

  let lastSignalState = '';

  const drawFrame = () => {
    if (!backdrop.isConnected) {
      activeRafId = 0;
      return;
    }
    resizeCanvas();
    const w = canvas.width;
    const h = canvas.height;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const st = getCyberEqState();
    const el = getActiveAudioElement();
    const nativePlaying = Boolean((window as any).__NX_NATIVE_AUDIO_ACTIVE__);
    const isPlaying = Boolean((el && !el.paused && !el.ended) || nativePlaying);

    let analyser = getSharedAudioAnalyser(false);
    if (!analyser && el && !el.paused && st.enabled) {
      analyser = syncCyberEqAudio(true);
    }

    let gotRealSignal = false;
    if (analyser && isPlaying && !nativePlaying) {
      if (fftBuf.length !== analyser.frequencyBinCount) {
        fftBuf = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));
      }
      analyser.getByteFrequencyData(fftBuf);
      let energy = 0;
      for (let i = 0; i < fftBuf.length; i++) energy += fftBuf[i];
      if (energy > 40) {
        gotRealSignal = true;
      }
    }

    const sigState = gotRealSignal ? 'live' : isPlaying ? 'reactive' : 'idle';
    if (signalEl && sigState !== lastSignalState) {
      lastSignalState = sigState;
      signalEl.dataset.state = sigState;
      signalEl.textContent =
        sigState === 'live' ? 'Live Spectrum' : sigState === 'reactive' ? 'Active Audio' : 'Standby';
    }

    tPhase += isPlaying ? 0.085 : 0.02;

    // Update smoothed bar levels & peak holds
    for (let i = 0; i < BAR_COUNT; i++) {
      const norm = i / (BAR_COUNT - 1);
      const eqBoost = st.enabled ? interpEqCurve(norm, st.gains) / 24 : 0;
      let target = 0.04;

      if (gotRealSignal && fftBuf.length > 0) {
        const binIdx = Math.min(
          fftBuf.length - 1,
          Math.floor(Math.pow(norm, 1.45) * (fftBuf.length * 0.85)),
        );
        const nextBin = Math.min(fftBuf.length - 1, binIdx + 1);
        const raw = (fftBuf[binIdx] * 0.72 + fftBuf[nextBin] * 0.28) / 255;
        target = Math.max(0.03, Math.min(1, raw * 1.12 + eqBoost * 0.22));
      } else if (isPlaying) {
        // Audio-reactive fallback while playing on native Android audio service
        const bassEnv = Math.sin(tPhase * 1.85) * 0.5 + 0.5;
        const beat = Math.pow(bassEnv, 2.2) * (1 - norm * 0.72);
        const midWave = (Math.sin(tPhase * 2.9 + i * 0.52) * 0.5 + 0.5) * 0.42;
        const airShimmer = (Math.sin(tPhase * 5.4 - i * 0.91) * 0.5 + 0.5) * 0.22 * (0.4 + norm * 0.6);
        target = Math.max(0.06, Math.min(0.96, 0.12 + beat * 0.55 + midWave + airShimmer + eqBoost * 0.45));
      } else {
        // Calm idle horizon biased by current EQ curve
        const breathe = Math.sin(tPhase + i * 0.34) * 0.025 + 0.03;
        target = Math.max(0.04, Math.min(0.55, 0.11 + breathe + (st.enabled ? Math.max(-0.07, eqBoost * 0.4) : 0)));
      }

      const speed = target > levels[i] ? 0.38 : 0.16;
      levels[i] += (target - levels[i]) * speed;
      if (levels[i] > peaks[i]) {
        peaks[i] = levels[i];
      } else {
        peaks[i] = Math.max(0.03, peaks[i] - 0.0085);
      }
    }

    // Clear & draw subtle cyber horizon grid
    ctx.fillStyle = '#02050c';
    ctx.fillRect(0, 0, w, h);

    ctx.strokeStyle = 'rgba(34, 211, 238, 0.1)';
    ctx.lineWidth = Math.max(1, dpr * 0.8);
    for (let r = 1; r <= 4; r++) {
      const gy = (h / 5) * r;
      ctx.beginPath();
      ctx.moveTo(0, gy);
      ctx.lineTo(w, gy);
      ctx.stroke();
    }

    const padX = Math.floor(8 * dpr);
    const padY = Math.floor(8 * dpr);
    const plotW = w - padX * 2;
    const plotH = h - padY * 2;

    if (st.vizMode === 'wave') {
      // Waveform oscilloscope line + glowing EQ contour
      const midY = padY + plotH * 0.5;
      if (analyser && gotRealSignal) {
        if (timeBuf.length !== analyser.fftSize) {
          timeBuf = new Uint8Array(new ArrayBuffer(analyser.fftSize));
        }
        analyser.getByteTimeDomainData(timeBuf);
      }

      const grad = ctx.createLinearGradient(padX, 0, padX + plotW, 0);
      grad.addColorStop(0, '#22d3ee');
      grad.addColorStop(0.5, '#ff2a85');
      grad.addColorStop(1, '#fcee09');

      // Baseline fill curve from levels
      ctx.beginPath();
      ctx.moveTo(padX, padY + plotH);
      for (let i = 0; i < BAR_COUNT; i++) {
        const x = padX + (i / (BAR_COUNT - 1)) * plotW;
        const y = padY + plotH - levels[i] * plotH * 0.92;
        ctx.lineTo(x, y);
      }
      ctx.lineTo(padX + plotW, padY + plotH);
      ctx.closePath();
      ctx.fillStyle = 'rgba(34, 211, 238, 0.12)';
      ctx.fill();

      // Main neon trace
      ctx.beginPath();
      ctx.strokeStyle = grad;
      ctx.lineWidth = Math.max(2, dpr * 2.2);
      const pts = gotRealSignal ? Math.min(64, timeBuf.length) : 56;
      for (let i = 0; i < pts; i++) {
        const nx = i / (pts - 1);
        const x = padX + nx * plotW;
        let y = midY;
        if (gotRealSignal) {
          const idx = Math.floor(nx * (timeBuf.length - 1));
          const v = (timeBuf[idx] - 128) / 128;
          y = midY + v * plotH * 0.44;
        } else {
          const env = Math.sin(nx * Math.PI);
          const lv = levels[Math.min(BAR_COUNT - 1, Math.floor(nx * (BAR_COUNT - 1)))];
          y =
            midY +
            Math.sin(tPhase * 3.1 + nx * 12) * lv * plotH * 0.42 * (0.45 + 0.55 * env);
        }
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();

      // EQ gain curve overlay
      if (st.enabled) {
        ctx.beginPath();
        ctx.strokeStyle = 'rgba(252, 238, 9, 0.65)';
        ctx.lineWidth = Math.max(1.2, dpr * 1.3);
        ctx.setLineDash([4 * dpr, 4 * dpr]);
        for (let i = 0; i < BAR_COUNT; i++) {
          const nx = i / (BAR_COUNT - 1);
          const x = padX + nx * plotW;
          const g = interpEqCurve(nx, st.gains);
          const y = midY - (g / 12) * (plotH * 0.42);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
        ctx.setLineDash([]);
      }
    } else {
      // Bars or Mirror segmented LED spectrum
      const gap = Math.max(2, Math.floor(3 * dpr));
      const barW = Math.max(3, Math.floor((plotW - gap * (BAR_COUNT - 1)) / BAR_COUNT));
      const totalUsed = barW * BAR_COUNT + gap * (BAR_COUNT - 1);
      const startX = padX + Math.floor((plotW - totalUsed) / 2);
      const segH = Math.max(3, Math.floor(5 * dpr));
      const segGap = Math.max(1.5, Math.floor(2 * dpr));
      const stepY = segH + segGap;

      for (let i = 0; i < BAR_COUNT; i++) {
        const bx = startX + i * (barW + gap);
        const lv = levels[i];
        const pk = peaks[i];

        if (st.vizMode === 'mirror') {
          const midY = padY + plotH / 2;
          const halfMax = plotH / 2 - 2;
          const activeH = Math.max(segH, lv * halfMax);
          const numSegs = Math.max(1, Math.floor(activeH / stepY));
          for (let s = 0; s < numSegs; s++) {
            const ratio = s / Math.max(1, Math.floor(halfMax / stepY));
            ctx.fillStyle =
              ratio > 0.78 ? '#fcee09' : ratio > 0.46 ? '#ff2a85' : '#22d3ee';
            const oy = s * stepY;
            ctx.fillRect(bx, midY - oy - segH, barW, segH);
            ctx.fillRect(bx, midY + oy, barW, segH);
          }
        } else {
          const maxSegs = Math.max(4, Math.floor(plotH / stepY));
          const litSegs = Math.max(1, Math.round(lv * maxSegs));
          for (let s = 0; s < litSegs; s++) {
            const ratio = s / maxSegs;
            ctx.fillStyle =
              ratio > 0.78 ? '#fcee09' : ratio > 0.48 ? '#ff2a85' : '#22d3ee';
            const by = padY + plotH - (s + 1) * stepY + segGap;
            ctx.fillRect(bx, by, barW, segH);
          }
          // Falling peak-hold LED cap
          const pkSeg = Math.min(maxSegs - 1, Math.max(0, Math.round(pk * maxSegs) - 1));
          const pkY = padY + plotH - (pkSeg + 1) * stepY + segGap;
          ctx.fillStyle = '#fef08a';
          ctx.fillRect(bx, Math.max(padY, pkY - 2), barW, Math.max(2, Math.floor(2.2 * dpr)));
        }
      }

      // Draw subtle dashed EQ curve overlay on top of bars
      if (st.enabled) {
        ctx.beginPath();
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
        ctx.lineWidth = Math.max(1.2, dpr * 1.25);
        for (let i = 0; i < BAR_COUNT; i++) {
          const nx = i / (BAR_COUNT - 1);
          const x = startX + i * (barW + gap) + barW / 2;
          const g = interpEqCurve(nx, st.gains);
          const y = padY + plotH * 0.5 - (g / 12) * (plotH * 0.4);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
      }
    }

    activeRafId = requestAnimationFrame(drawFrame);
  };

  activeRafId = requestAnimationFrame(drawFrame);
}
