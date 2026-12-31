/**
 * Spatial Balance, Single-Earbud Mono, 8D Auto-Orbit & Offline Focus Sounds for NEXUS #1.
 * All audio routing uses the shared Web Audio graph + synthesized procedural noise buffers
 * (Rain, Brown Noise, Night Wind) with zero audio files or internet required.
 * Zero backdrop-filter, zero window.alert/confirm.
 */

import { applySpatialToSharedAudioGraph } from './nexusSlowedReverb';

export type FocusNoiseKind = 'off' | 'rain' | 'brown' | 'wind';

export interface SpatialBalanceState {
  pan: number; // -1..+1
  mono: boolean;
  orbit8d: boolean;
  orbitPeriodSec: number; // 4..16
}

interface FocusMixerState {
  kind: FocusNoiseKind;
  volume: number; // 0..100
}

const STORAGE_KEY = 'nexus_spatial_balance_v1';
const STYLE_ID = 'nexus-spatial-balance-styles';
const MODAL_ID = 'nexus-spatial-balance-modal';

const DEFAULT_STATE: SpatialBalanceState = {
  pan: 0,
  mono: false,
  orbit8d: false,
  orbitPeriodSec: 8,
};

let cachedState: SpatialBalanceState | null = null;
let orbitTimer = 0;
let orbitPhase = 0;

let noiseState: FocusMixerState = { kind: 'off', volume: 28 };
let noiseCtx: AudioContext | null = null;
let noiseSource: AudioBufferSourceNode | null = null;
let noiseFilter: BiquadFilterNode | null = null;
let noiseGain: GainNode | null = null;

function clamp(v: number, min: number, max: number, fallback: number): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

export function getSpatialBalanceState(): SpatialBalanceState {
  if (cachedState) return { ...cachedState };
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
    if (raw && typeof raw === 'object') {
      cachedState = {
        pan: Math.round(clamp((raw as any).pan, -1, 1, 0) * 100) / 100,
        mono: Boolean((raw as any).mono),
        orbit8d: Boolean((raw as any).orbit8d),
        orbitPeriodSec: Math.round(clamp((raw as any).orbitPeriodSec, 4, 16, 8)),
      };
      return { ...cachedState };
    }
  } catch {
    // ignore storage errors
  }
  cachedState = { ...DEFAULT_STATE };
  return { ...cachedState };
}

export function isSpatialBalanceActive(): boolean {
  const st = getSpatialBalanceState();
  return st.mono || st.orbit8d || Math.abs(st.pan) > 0.02 || noiseState.kind !== 'off';
}

export function getSpatialBalanceLabel(): string {
  const st = getSpatialBalanceState();
  const parts: string[] = [];
  if (st.mono) parts.push('Mono');
  if (st.orbit8d) parts.push('8D');
  else if (Math.abs(st.pan) > 0.04) {
    const pct = Math.round(Math.abs(st.pan) * 100);
    parts.push(`${st.pan < 0 ? 'L' : 'R'}${pct}%`);
  }
  if (noiseState.kind !== 'off') parts.push(noiseState.kind.toUpperCase());
  return parts.length ? parts.join(' · ') : 'Stereo';
}

function stopOrbitTimer(): void {
  if (orbitTimer) {
    window.clearInterval(orbitTimer);
    orbitTimer = 0;
  }
}

function ensureOrbitTimer(): void {
  const st = getSpatialBalanceState();
  if (!st.orbit8d) {
    stopOrbitTimer();
    return;
  }
  if (orbitTimer) return;
  orbitTimer = window.setInterval(() => {
    const cur = getSpatialBalanceState();
    if (!cur.orbit8d) {
      stopOrbitTimer();
      return;
    }
    const stepRad = (2 * Math.PI * 0.085) / Math.max(4, cur.orbitPeriodSec);
    orbitPhase = (orbitPhase + stepRad) % (2 * Math.PI);
    const dynamicPan = Math.sin(orbitPhase) * 0.85;
    applySpatialToSharedAudioGraph(
      { enabled: true, pan: dynamicPan, mono: false },
      false,
    );
  }, 85);
}

export function syncSpatialBalanceAudio(forceInit = false): void {
  const st = getSpatialBalanceState();
  const enabled = st.mono || st.orbit8d || Math.abs(st.pan) > 0.01;
  applySpatialToSharedAudioGraph(
    {
      enabled,
      pan: st.orbit8d ? Math.sin(orbitPhase) * 0.85 : st.pan,
      mono: st.orbit8d ? false : st.mono,
    },
    forceInit || enabled,
  );
  if (st.orbit8d) ensureOrbitTimer();
  else stopOrbitTimer();
}

export function reloadSpatialBalanceCache(): SpatialBalanceState {
  cachedState = null;
  const st = getSpatialBalanceState();
  syncSpatialBalanceAudio(false);
  return st;
}

export function setSpatialBalanceState(patch: Partial<SpatialBalanceState>): SpatialBalanceState {
  const cur = getSpatialBalanceState();
  const next: SpatialBalanceState = {
    pan:
      patch.pan !== undefined
        ? Math.round(clamp(patch.pan, -1, 1, cur.pan) * 100) / 100
        : cur.pan,
    mono: patch.mono !== undefined ? Boolean(patch.mono) : cur.mono,
    orbit8d: patch.orbit8d !== undefined ? Boolean(patch.orbit8d) : cur.orbit8d,
    orbitPeriodSec:
      patch.orbitPeriodSec !== undefined
        ? Math.round(clamp(patch.orbitPeriodSec, 4, 16, cur.orbitPeriodSec))
        : cur.orbitPeriodSec,
  };
  cachedState = next;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore storage errors
  }
  syncSpatialBalanceAudio(next.mono || next.orbit8d || Math.abs(next.pan) > 0.01);
  try {
    window.dispatchEvent(new CustomEvent('nexus:spatial-balance-changed', { detail: next }));
  } catch {}
  return { ...next };
}

function buildProceduralNoiseBuffer(ctx: AudioContext, kind: Exclude<FocusNoiseKind, 'off'>): AudioBuffer {
  const sr = Math.max(22050, Math.min(48000, ctx.sampleRate || 44100));
  const len = sr * 4;
  const buf = ctx.createBuffer(2, len, sr);

  for (let ch = 0; ch < 2; ch++) {
    const out = buf.getChannelData(ch);
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    let brownLast = 0;
    let windLfo = ch * 1.4;

    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      if (kind === 'rain') {
        b0 = 0.99765 * b0 + white * 0.099046;
        b1 = 0.963 * b1 + white * 0.2965164;
        b2 = 0.57 * b2 + white * 1.0526913;
        out[i] = (b0 + b1 + b2 + white * 0.18) * 0.09;
      } else if (kind === 'brown') {
        brownLast = (brownLast + 0.02 * white) / 1.02;
        out[i] = brownLast * 1.85;
      } else {
        // Soft night wind with gentle swell
        brownLast = (brownLast + 0.03 * white) / 1.03;
        windLfo += 0.00018;
        const mod = 0.55 + 0.45 * Math.sin(windLfo);
        out[i] = brownLast * mod * 1.35;
      }
    }
    // Crossfade start & end 1000 samples for click-free loop
    const fade = 1000;
    for (let i = 0; i < fade; i++) {
      const t = i / fade;
      const tailIdx = len - fade + i;
      const mixed = out[i] * t + out[tailIdx] * (1 - t);
      out[i] = mixed;
      out[tailIdx] = mixed;
    }
  }
  return buf;
}

export function stopFocusNoise(): void {
  try {
    noiseSource?.stop();
    noiseSource?.disconnect();
  } catch {}
  try {
    noiseFilter?.disconnect();
    noiseGain?.disconnect();
  } catch {}
  noiseSource = null;
  noiseFilter = null;
  noiseGain = null;
  noiseState = { ...noiseState, kind: 'off' };
  try {
    window.dispatchEvent(new CustomEvent('nexus:spatial-balance-changed'));
  } catch {}
}

export function setFocusNoise(kind: FocusNoiseKind, volume?: number): void {
  const nextVol =
    volume !== undefined ? Math.round(clamp(volume, 0, 100, noiseState.volume)) : noiseState.volume;
  if (kind === 'off') {
    noiseState.volume = nextVol;
    stopFocusNoise();
    return;
  }

  const AudioCtx = (window as any).AudioContext || (window as any).webkitAudioContext;
  if (!AudioCtx) return;

  if (!noiseCtx) {
    noiseCtx = new AudioCtx();
  }
  if (noiseCtx && noiseCtx.state === 'suspended') {
    noiseCtx.resume().catch(() => {});
  }

  if (noiseSource && noiseState.kind === kind && noiseGain && noiseCtx) {
    noiseState.volume = nextVol;
    noiseGain.gain.setTargetAtTime((nextVol / 100) * 0.65, noiseCtx.currentTime, 0.04);
    try {
      window.dispatchEvent(new CustomEvent('nexus:spatial-balance-changed'));
    } catch {}
    return;
  }

  stopFocusNoise();
  if (!noiseCtx) return;

  const src = noiseCtx.createBufferSource();
  src.buffer = buildProceduralNoiseBuffer(noiseCtx, kind);
  src.loop = true;

  const flt = noiseCtx.createBiquadFilter();
  flt.type = 'lowpass';
  flt.frequency.value = kind === 'rain' ? 3200 : kind === 'wind' ? 950 : 620;
  flt.Q.value = 0.7;

  const gn = noiseCtx.createGain();
  gn.gain.value = (nextVol / 100) * 0.65;

  src.connect(flt);
  flt.connect(gn);
  gn.connect(noiseCtx.destination);
  src.start();

  noiseSource = src;
  noiseFilter = flt;
  noiseGain = gn;
  noiseState = { kind, volume: nextVol };
  try {
    window.dispatchEvent(new CustomEvent('nexus:spatial-balance-changed'));
  } catch {}
}

export function getFocusNoiseState(): FocusMixerState {
  return { ...noiseState };
}

function injectStyles(): void {
  if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    .nxsb-backdrop {
      position: fixed;
      inset: 0;
      z-index: 98;
      background: rgba(5, 7, 11, 0.88);
      display: flex;
      align-items: flex-end;
      justify-content: center;
      font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      color: #f4f4f5;
      box-sizing: border-box;
    }
    @media (min-width: 640px) {
      .nxsb-backdrop { align-items: center; padding: 16px; }
      .nxsb-sheet { border-radius: 22px !important; max-height: min(88dvh, 700px) !important; }
    }
    .nxsb-sheet {
      width: 100%;
      max-width: 480px;
      max-height: 88dvh;
      overflow-y: auto;
      background: #11141d;
      border: 1px solid #293044;
      border-radius: 22px 22px 0 0;
      padding: 16px 16px calc(20px + env(safe-area-inset-bottom, 0px));
      display: flex;
      flex-direction: column;
      gap: 13px;
      box-sizing: border-box;
    }
    .nxsb-head { display:flex; align-items:center; justify-content:space-between; gap:10px; }
    .nxsb-title { font-size:16px; font-weight:800; color:#fff; }
    .nxsb-sub { font-size:11.5px; color:#94a3b8; margin-top:2px; }
    .nxsb-close {
      width:34px; height:34px; border-radius:9999px;
      border:1px solid #30374b; background:#1a1f2c; color:#e4e4e7;
      display:inline-flex; align-items:center; justify-content:center;
      cursor:pointer; font-size:17px; flex-shrink:0;
    }
    .nxsb-box {
      background:#161b26; border:1px solid #273044; border-radius:15px;
      padding:13px; display:flex; flex-direction:column; gap:10px;
    }
    .nxsb-row { display:flex; align-items:center; justify-content:space-between; gap:10px; }
    .nxsb-range { width:100%; accent-color:#38bdf8; cursor:pointer; }
    .nxsb-switch {
      padding:6px 13px; border-radius:9999px; border:1px solid #30394f;
      background:#121620; color:#94a3b8; font-size:11.5px; font-weight:800; cursor:pointer;
    }
    .nxsb-switch[data-on="true"] {
      background:#0284c7; border-color:#38bdf8; color:#ffffff;
    }
    .nxsb-chips {
      display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:6px;
    }
    .nxsb-chip {
      padding:8px 6px; border-radius:10px; border:1px solid #2d3548;
      background:#12151f; color:#d4d4d8; font-size:11.5px; font-weight:700; cursor:pointer;
    }
    .nxsb-chip[data-active="true"] {
      background:#0284c7; border-color:#38bdf8; color:#ffffff;
    }
  `;
  document.head.appendChild(style);
}

export function closeSpatialBalanceModal(): void {
  document.getElementById(MODAL_ID)?.remove();
}

export function openSpatialBalanceModal(onToast?: (msg: string) => void): void {
  if (typeof document === 'undefined') return;
  injectStyles();
  closeSpatialBalanceModal();

  const backdrop = document.createElement('div');
  backdrop.id = MODAL_ID;
  backdrop.className = 'nxsb-backdrop';
  const sheet = document.createElement('div');
  sheet.className = 'nxsb-sheet';
  backdrop.appendChild(sheet);

  const cleanup = () => {
    window.removeEventListener('keydown', onKey);
    closeSpatialBalanceModal();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') cleanup();
  };
  window.addEventListener('keydown', onKey);
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) cleanup();
  });

  const render = () => {
    const st = getSpatialBalanceState();
    const nst = getFocusNoiseState();
    const panPct = Math.round(st.pan * 100);
    const panLabel =
      Math.abs(panPct) < 2 ? 'Center (0)' : panPct < 0 ? `Left ${Math.abs(panPct)}%` : `Right ${panPct}%`;

    sheet.innerHTML = `
      <div class="nxsb-head">
        <div>
          <div class="nxsb-title">Spatial Balance, Mono & Focus Sounds</div>
          <div class="nxsb-sub">Single-earbud mono mix, L/R balance, 8D pan & offline ambience</div>
        </div>
        <button type="button" class="nxsb-close" aria-label="Close">×</button>
      </div>

      <div class="nxsb-box">
        <div class="nxsb-row">
          <div>
            <div style="font-size:13.5px;font-weight:700;color:#fff">Single-Earbud Mono Downmix</div>
            <div style="font-size:11px;color:#94a3b8;margin-top:2px">Combines Left & Right channels cleanly when wearing one earbud</div>
          </div>
          <button type="button" class="nxsb-switch" data-sb-mono data-on="${st.mono}">${st.mono ? 'ON' : 'OFF'}</button>
        </div>
      </div>

      <div class="nxsb-box" style="${st.orbit8d ? 'opacity:.52' : ''}">
        <div class="nxsb-row">
          <span style="font-size:13px;font-weight:700">Left ↔ Right Balance</span>
          <div style="display:flex;align-items:center;gap:8px">
            <span data-sb-panlbl style="font-family:monospace;font-size:12px;color:#38bdf8;font-weight:700">${panLabel}</span>
            <button type="button" class="nxsb-switch" data-sb-center>Center</button>
          </div>
        </div>
        <input class="nxsb-range" type="range" min="-100" max="100" step="2" value="${panPct}" data-sb-pan ${st.orbit8d ? 'disabled' : ''} />
        <div style="display:flex;justify-content:space-between;font-size:10.5px;color:#71717a">
          <span>Left Only</span><span>Balanced</span><span>Right Only</span>
        </div>
      </div>

      <div class="nxsb-box">
        <div class="nxsb-row">
          <div>
            <div style="font-size:13.5px;font-weight:700;color:#fff">8D Slow Orbit Pan</div>
            <div style="font-size:11px;color:#94a3b8;margin-top:2px">Smoothly rotates stereo image around headphones (${st.orbitPeriodSec}s loop)</div>
          </div>
          <button type="button" class="nxsb-switch" data-sb-orbit data-on="${st.orbit8d}">${st.orbit8d ? 'ON' : 'OFF'}</button>
        </div>
        ${
          st.orbit8d
            ? `
          <div class="nxsb-row" style="font-size:11.5px;color:#cbd5e1">
            <span>Orbit Cycle Speed</span>
            <span data-sb-per style="font-family:monospace;color:#38bdf8">${st.orbitPeriodSec}s</span>
          </div>
          <input class="nxsb-range" type="range" min="4" max="16" step="1" value="${st.orbitPeriodSec}" data-sb-speed />
        `
            : ''
        }
      </div>

      <div class="nxsb-box">
        <div class="nxsb-row">
          <div>
            <div style="font-size:13.5px;font-weight:700;color:#fff">Offline Focus Ambience</div>
            <div style="font-size:11px;color:#94a3b8;margin-top:2px">Synthesized rain, brown noise or wind layered under music or solo</div>
          </div>
        </div>
        <div class="nxsb-chips">
          <button type="button" class="nxsb-chip" data-sb-noise="off" data-active="${nst.kind === 'off'}">Off</button>
          <button type="button" class="nxsb-chip" data-sb-noise="rain" data-active="${nst.kind === 'rain'}">Rain</button>
          <button type="button" class="nxsb-chip" data-sb-noise="brown" data-active="${nst.kind === 'brown'}">Brown</button>
          <button type="button" class="nxsb-chip" data-sb-noise="wind" data-active="${nst.kind === 'wind'}">Wind</button>
        </div>
        ${
          nst.kind !== 'off'
            ? `
          <div class="nxsb-row" style="font-size:11.5px;color:#cbd5e1">
            <span>Ambience Volume</span>
            <span data-sb-nvol style="font-family:monospace;color:#38bdf8">${nst.volume}%</span>
          </div>
          <input class="nxsb-range" type="range" min="5" max="100" step="1" value="${nst.volume}" data-sb-nrange />
        `
            : ''
        }
      </div>
    `;

    sheet.querySelector('.nxsb-close')?.addEventListener('click', cleanup);

    sheet.querySelector('[data-sb-mono]')?.addEventListener('click', () => {
      const next = setSpatialBalanceState({ mono: !st.mono, orbit8d: st.mono ? st.orbit8d : false });
      onToast?.(next.mono ? 'Mono Downmix ON (single-earbud friendly)' : 'Stereo mode restored');
      render();
    });

    sheet.querySelector('[data-sb-center]')?.addEventListener('click', () => {
      setSpatialBalanceState({ pan: 0 });
      onToast?.('Stereo balance centered');
      render();
    });

    const panEl = sheet.querySelector('[data-sb-pan]') as HTMLInputElement | null;
    const panLbl = sheet.querySelector('[data-sb-panlbl]');
    panEl?.addEventListener('input', () => {
      const v = Number(panEl.value) / 100;
      setSpatialBalanceState({ pan: v });
      const pct = Math.round(v * 100);
      if (panLbl) {
        panLbl.textContent =
          Math.abs(pct) < 2 ? 'Center (0)' : pct < 0 ? `Left ${Math.abs(pct)}%` : `Right ${pct}%`;
      }
    });

    sheet.querySelector('[data-sb-orbit]')?.addEventListener('click', () => {
      const next = setSpatialBalanceState({ orbit8d: !st.orbit8d, mono: !st.orbit8d ? false : st.mono });
      onToast?.(next.orbit8d ? '8D Auto-Orbit ON' : '8D Auto-Orbit OFF');
      render();
    });

    const spdEl = sheet.querySelector('[data-sb-speed]') as HTMLInputElement | null;
    const perLbl = sheet.querySelector('[data-sb-per]');
    spdEl?.addEventListener('input', () => {
      const s = Number(spdEl.value);
      setSpatialBalanceState({ orbitPeriodSec: s });
      if (perLbl) perLbl.textContent = `${s}s`;
    });

    sheet.querySelectorAll('[data-sb-noise]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const kind = btn.getAttribute('data-sb-noise') as FocusNoiseKind;
        setFocusNoise(kind);
        onToast?.(kind === 'off' ? 'Focus ambience stopped' : `Focus ambience: ${kind}`);
        render();
      });
    });

    const nRange = sheet.querySelector('[data-sb-nrange]') as HTMLInputElement | null;
    const nLbl = sheet.querySelector('[data-sb-nvol]');
    nRange?.addEventListener('input', () => {
      const v = Number(nRange.value);
      setFocusNoise(getFocusNoiseState().kind, v);
      if (nLbl) nLbl.textContent = `${v}%`;
    });
  };

  render();
  document.body.appendChild(backdrop);
}

export function mountSpatialBalanceSettingsCard(
  container: HTMLElement | null,
  onToast?: (msg: string) => void,
): void {
  if (!container || typeof document === 'undefined') return;
  injectStyles();

  let card = container.querySelector('[data-nxsb-settings-card]') as HTMLDivElement | null;
  if (!card) {
    card = document.createElement('div');
    card.style.cssText =
      'border:1px solid rgba(255,255,255,0.1);background:rgba(24,24,27,0.88);border-radius:16px;padding:14px;display:flex;flex-direction:column;gap:10px;margin-top:10px;';
    card.setAttribute('data-nxsb-settings-card', '1');
    container.appendChild(card);
  }

  const paint = () => {
    if (!card || !card.isConnected) return;
    const st = getSpatialBalanceState();
    card.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:10px">
        <div>
          <div style="font-size:13.5px;font-weight:700;color:#f4f4f5">Mono Downmix, L/R Balance & Focus Sounds</div>
          <div style="font-size:11px;color:#a1a1aa;margin-top:2px">Single-earbud mono audio, 8D pan & offline rain/brown noise</div>
        </div>
        <button type="button" data-nxsb-open style="padding:6px 11px;border-radius:10px;border:1px solid #30374b;background:#1a1f2c;color:#e4e4e7;font-size:11.5px;font-weight:700;cursor:pointer">Configure</button>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button type="button" class="nxsb-switch" data-nxsb-qmono data-on="${st.mono}">Mono: ${st.mono ? 'ON' : 'OFF'}</button>
        <button type="button" class="nxsb-switch" data-nxsb-q8d data-on="${st.orbit8d}">8D Orbit: ${st.orbit8d ? 'ON' : 'OFF'}</button>
      </div>
    `;
    card.querySelector('[data-nxsb-open]')?.addEventListener('click', () => openSpatialBalanceModal(onToast));
    card.querySelector('[data-nxsb-qmono]')?.addEventListener('click', () => {
      const next = setSpatialBalanceState({ mono: !st.mono, orbit8d: st.mono ? st.orbit8d : false });
      onToast?.(next.mono ? 'Mono Downmix ON' : 'Stereo mode restored');
      paint();
    });
    card.querySelector('[data-nxsb-q8d]')?.addEventListener('click', () => {
      const next = setSpatialBalanceState({ orbit8d: !st.orbit8d, mono: !st.orbit8d ? false : st.mono });
      onToast?.(next.orbit8d ? '8D Orbit ON' : '8D Orbit OFF');
      paint();
    });
  };

  paint();
  if (!(card as any)._nxsbBound) {
    (card as any)._nxsbBound = true;
    window.addEventListener('nexus:spatial-balance-changed', paint);
  }
}
