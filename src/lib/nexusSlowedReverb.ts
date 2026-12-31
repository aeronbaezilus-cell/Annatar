/**
 * Shared Slowed + Reverb engine & compact control sheet for NEXUS #1.
 * Persists settings in localStorage ('nexus_slowed_reverb_v1') and syncs live
 * across the Video Player, Audio Player, Equalizer, and Three-Dots menus.
 * Zero backdrop-filter rules for smooth performance on Tecno Spark Go 1.
 */

export interface SlowedReverbState {
  enabled: boolean;
  speed: number;
  reverb: number;
  dropPitch: boolean;
}

interface AudioReverbGraph {
  ctx: AudioContext;
  source: MediaElementAudioSourceNode;
  eqFilters: BiquadFilterNode[];
  compressor: DynamicsCompressorNode | null;
  levelerGain: GainNode | null;
  analyser: AnalyserNode | null;
  outBus: GainNode | null;
  panner: StereoPannerNode | null;
  dryGain: GainNode;
  wetGain: GainNode;
  convolver: ConvolverNode | null;
  lowpass: BiquadFilterNode | null;
}

const EQ_BAND_FREQS = [60, 230, 910, 3600, 14000];
let lastAudioElement: HTMLAudioElement | null = null;
let pendingEqGains: number[] = [0, 0, 0, 0, 0];
let pendingEqEnabled = false;
let pendingLeveler = {
  enabled: false,
  threshold: -20,
  knee: 18,
  ratio: 4,
  attack: 0.008,
  release: 0.22,
  makeupGain: 1,
};
let pendingSpatial = {
  enabled: false,
  pan: 0,
  mono: false,
};

const STORAGE_KEY = 'nexus_slowed_reverb_v1';
const STYLE_ID = 'nexus-slowed-reverb-styles';
const MODAL_ID = 'nexus-slowed-reverb-modal';
const DEFAULT_STATE: SlowedReverbState = {
  enabled: false,
  speed: 0.85,
  reverb: 45,
  dropPitch: true,
};

const audioGraphMap = new WeakMap<HTMLAudioElement, AudioReverbGraph>();
let cachedState: SlowedReverbState | null = null;
let stylesInjected = false;
let syncListenerBound = false;

function clamp(val: number, min: number, max: number, fallback: number): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function bindExternalSyncOnce(): void {
  if (syncListenerBound || typeof window === 'undefined') return;
  syncListenerBound = true;
  window.addEventListener('nexus:slowed-reverb-changed', (ev: Event) => {
    const d = (ev as CustomEvent)?.detail;
    if (!d || typeof d !== 'object') return;
    cachedState = {
      enabled: Boolean(d.enabled),
      speed: Math.round(clamp(d.speed, 0.6, 1, DEFAULT_STATE.speed) * 100) / 100,
      reverb: Math.round(clamp(d.reverb, 0, 100, DEFAULT_STATE.reverb)),
      dropPitch: d.dropPitch !== false,
    };
  });
}

export function getSlowedReverbState(): SlowedReverbState {
  bindExternalSyncOnce();
  if (cachedState) return { ...cachedState };
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        cachedState = {
          enabled: Boolean(parsed.enabled),
          speed: Math.round(clamp(parsed.speed, 0.6, 1, DEFAULT_STATE.speed) * 100) / 100,
          reverb: Math.round(clamp(parsed.reverb, 0, 100, DEFAULT_STATE.reverb)),
          dropPitch: parsed.dropPitch !== false,
        };
        return { ...cachedState };
      }
    }
  } catch {
    // ignore storage errors
  }
  cachedState = { ...DEFAULT_STATE };
  return { ...cachedState };
}

export function isSlowedReverbEnabled(): boolean {
  return getSlowedReverbState().enabled;
}

function broadcast(state: SlowedReverbState, source?: string): void {
  try {
    window.dispatchEvent(
      new CustomEvent('nexus:slowed-reverb-changed', {
        detail: { ...state, source: source || 'hub' },
      }),
    );
  } catch {
    // ignore
  }
}

export function setSlowedReverbState(
  patch: Partial<SlowedReverbState>,
  opts?: { source?: string; silent?: boolean; onToast?: (msg: string) => void },
): SlowedReverbState {
  const prev = getSlowedReverbState();
  const next: SlowedReverbState = {
    enabled: patch.enabled !== undefined ? Boolean(patch.enabled) : prev.enabled,
    speed:
      patch.speed !== undefined
        ? Math.round(clamp(patch.speed, 0.6, 1, prev.speed) * 100) / 100
        : prev.speed,
    reverb:
      patch.reverb !== undefined
        ? Math.round(clamp(patch.reverb, 0, 100, prev.reverb))
        : prev.reverb,
    dropPitch: patch.dropPitch !== undefined ? Boolean(patch.dropPitch) : prev.dropPitch,
  };
  cachedState = next;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore storage errors
  }
  broadcast(next, opts?.source);
  if (!opts?.silent && opts?.onToast && patch.enabled !== undefined && patch.enabled !== prev.enabled) {
    opts.onToast(
      next.enabled
        ? `Slowed + Reverb ON (${next.speed.toFixed(2)}× · ${next.reverb}% reverb)`
        : 'Slowed + Reverb OFF',
    );
  }
  return { ...next };
}

export function toggleSlowedReverb(opts?: {
  source?: string;
  onToast?: (msg: string) => void;
}): SlowedReverbState {
  const cur = getSlowedReverbState();
  return setSlowedReverbState({ enabled: !cur.enabled }, opts);
}

function buildReverbImpulse(ctx: AudioContext, durSec = 2.4, decay = 2.75): AudioBuffer {
  const sr = Math.max(22050, Math.min(48000, ctx.sampleRate || 44100));
  const len = Math.max(1024, Math.floor(sr * durSec));
  const buf = ctx.createBuffer(2, len, sr);
  const fadeIn = Math.max(16, Math.floor(sr * 0.016));
  for (let ch = 0; ch < 2; ch++) {
    const data = buf.getChannelData(ch);
    let prev = 0;
    for (let i = 0; i < len; i++) {
      let env = Math.pow(1 - i / len, decay);
      if (i < fadeIn) env *= i / fadeIn;
      const white = Math.random() * 2 - 1;
      prev = prev * 0.58 + white * 0.42;
      data[i] = prev * env * 0.85;
    }
  }
  return buf;
}

function ensureAudioGraph(el: HTMLAudioElement): AudioReverbGraph | null {
  lastAudioElement = el;
  const existing = audioGraphMap.get(el);
  if (existing) return existing;
  const AudioCtx = (window as any).AudioContext || (window as any).webkitAudioContext;
  if (!AudioCtx) return null;
  try {
    const ctx: AudioContext = new AudioCtx();
    const source = ctx.createMediaElementSource(el);

    // 5-band EQ filter chain (shared with Cyberpunk Visual Equalizer)
    const eqFilters: BiquadFilterNode[] = [];
    let chainEnd: AudioNode = source;
    try {
      for (let i = 0; i < EQ_BAND_FREQS.length; i++) {
        const f = ctx.createBiquadFilter();
        f.type = i === 0 ? 'lowshelf' : i === EQ_BAND_FREQS.length - 1 ? 'highshelf' : 'peaking';
        f.frequency.value = EQ_BAND_FREQS[i];
        f.Q.value = i === 0 || i === EQ_BAND_FREQS.length - 1 ? 0.8 : 1.05;
        f.gain.value = pendingEqEnabled ? pendingEqGains[i] || 0 : 0;
        chainEnd.connect(f);
        chainEnd = f;
        eqFilters.push(f);
      }
    } catch {
      // keep chainEnd as source if EQ filter creation fails
    }

    // Dynamics compressor + makeup gain (shared with Auto Volume Leveling & Night Mode)
    let compressor: DynamicsCompressorNode | null = null;
    let levelerGain: GainNode | null = null;
    try {
      compressor = ctx.createDynamicsCompressor();
      compressor.threshold.value = pendingLeveler.enabled ? pendingLeveler.threshold : 0;
      compressor.knee.value = pendingLeveler.enabled ? pendingLeveler.knee : 0;
      compressor.ratio.value = pendingLeveler.enabled ? pendingLeveler.ratio : 1;
      compressor.attack.value = pendingLeveler.attack;
      compressor.release.value = pendingLeveler.release;
      levelerGain = ctx.createGain();
      levelerGain.gain.value = pendingLeveler.enabled ? pendingLeveler.makeupGain : 1;
      chainEnd.connect(compressor);
      compressor.connect(levelerGain);
      chainEnd = levelerGain;
    } catch {
      compressor = null;
      levelerGain = null;
    }

    // Shared real-time FFT analyser for live spectrum visualization (post-leveler)
    let analyser: AnalyserNode | null = null;
    try {
      analyser = ctx.createAnalyser();
      analyser.fftSize = 128;
      analyser.smoothingTimeConstant = 0.78;
      analyser.minDecibels = -92;
      analyser.maxDecibels = -18;
      chainEnd.connect(analyser);
      chainEnd = analyser;
    } catch {
      analyser = null;
    }

    // Output bus with optional mono downmix + stereo panner
    let outBus: GainNode | null = null;
    let panner: StereoPannerNode | null = null;
    try {
      outBus = ctx.createGain();
      outBus.channelCount = pendingSpatial.enabled && pendingSpatial.mono ? 1 : 2;
      outBus.channelCountMode = pendingSpatial.enabled && pendingSpatial.mono ? 'explicit' : 'max';
      if (typeof ctx.createStereoPanner === 'function') {
        panner = ctx.createStereoPanner();
        panner.pan.value = pendingSpatial.enabled ? pendingSpatial.pan : 0;
        outBus.connect(panner);
        panner.connect(ctx.destination);
      } else {
        outBus.connect(ctx.destination);
      }
    } catch {
      outBus = null;
      panner = null;
    }

    const finalDest: AudioNode = outBus || ctx.destination;

    const dryGain = ctx.createGain();
    const wetGain = ctx.createGain();
    dryGain.gain.value = 1;
    wetGain.gain.value = 0;
    chainEnd.connect(dryGain);
    dryGain.connect(finalDest);

    let convolver: ConvolverNode | null = null;
    let lowpass: BiquadFilterNode | null = null;
    try {
      convolver = ctx.createConvolver();
      convolver.buffer = buildReverbImpulse(ctx, 2.4, 2.75);
      lowpass = ctx.createBiquadFilter();
      lowpass.type = 'lowpass';
      lowpass.frequency.value = 3600;
      lowpass.Q.value = 0.7;
      chainEnd.connect(convolver);
      convolver.connect(lowpass);
      lowpass.connect(wetGain);
      wetGain.connect(finalDest);
    } catch {
      convolver = null;
      lowpass = null;
    }

    const graph: AudioReverbGraph = {
      ctx,
      source,
      eqFilters,
      compressor,
      levelerGain,
      analyser,
      outBus,
      panner,
      dryGain,
      wetGain,
      convolver,
      lowpass,
    };
    audioGraphMap.set(el, graph);
    return graph;
  } catch {
    return null;
  }
}

export function getActiveAudioElement(): HTMLAudioElement | null {
  if (lastAudioElement && lastAudioElement.isConnected) return lastAudioElement;
  if (typeof document === 'undefined') return null;
  const el = document.querySelector('audio') as HTMLAudioElement | null;
  if (el) lastAudioElement = el;
  return el;
}

export function applyEqToSharedAudioGraph(gainsDb: number[], enabled: boolean, forceInit = false): AnalyserNode | null {
  pendingEqGains = EQ_BAND_FREQS.map((_, i) => clamp(gainsDb[i], -12, 12, 0));
  pendingEqEnabled = Boolean(enabled);
  const el = getActiveAudioElement();
  if (!el) return null;
  const hasExisting = audioGraphMap.has(el);
  if (!hasExisting && !pendingEqEnabled && !forceInit) return null;
  const graph = ensureAudioGraph(el);
  if (!graph) return null;
  if (graph.ctx.state === 'suspended' && !el.paused) {
    graph.ctx.resume().catch(() => {});
  }
  const now = graph.ctx.currentTime;
  graph.eqFilters.forEach((f, idx) => {
    const target = pendingEqEnabled ? pendingEqGains[idx] || 0 : 0;
    try {
      f.gain.setTargetAtTime(target, now, 0.025);
    } catch {
      f.gain.value = target;
    }
  });
  return graph.analyser;
}

export function getSharedAudioAnalyser(forceInit = false): AnalyserNode | null {
  const el = getActiveAudioElement();
  if (!el) return null;
  if (!audioGraphMap.has(el) && !forceInit) return null;
  const graph = ensureAudioGraph(el);
  if (!graph) return null;
  if (graph.ctx.state === 'suspended' && !el.paused) {
    graph.ctx.resume().catch(() => {});
  }
  return graph.analyser;
}

export function applySlowedReverbToAudioElement(
  el: HTMLAudioElement | null | undefined,
  normalRate = 1,
  normalPreservePitch = true,
): void {
  const st = getSlowedReverbState();
  const targetRate = st.enabled ? st.speed : normalRate > 0 ? normalRate : 1;
  const keepPitch = st.enabled ? !st.dropPitch : normalPreservePitch;

  if (el) {
    try {
      const anyEl = el as any;
      if ('preservesPitch' in anyEl) anyEl.preservesPitch = keepPitch;
      if ('webkitPreservesPitch' in anyEl) anyEl.webkitPreservesPitch = keepPitch;
      if ('mozPreservesPitch' in anyEl) anyEl.mozPreservesPitch = keepPitch;
      el.playbackRate = targetRate;
    } catch {
      // ignore
    }

    const needGraph =
      audioGraphMap.has(el) ||
      (st.enabled && st.reverb > 0) ||
      pendingEqEnabled ||
      pendingLeveler.enabled ||
      pendingSpatial.enabled;
    if (needGraph) {
      const graph = ensureAudioGraph(el);
      if (graph) {
        if (graph.ctx.state === 'suspended' && !el.paused) {
          graph.ctx.resume().catch(() => {});
        }
        const wet = st.enabled ? Math.max(0, Math.min(1, st.reverb / 100)) : 0;
        const now = graph.ctx.currentTime;
        graph.dryGain.gain.setTargetAtTime(1 - wet * 0.28, now, 0.03);
        graph.wetGain.gain.setTargetAtTime(wet * 0.92, now, 0.03);
        if (graph.lowpass) {
          graph.lowpass.frequency.setTargetAtTime(4800 - wet * 2200, now, 0.04);
        }
        graph.eqFilters.forEach((f, idx) => {
          const target = pendingEqEnabled ? pendingEqGains[idx] || 0 : 0;
          try {
            f.gain.setTargetAtTime(target, now, 0.025);
          } catch {
            f.gain.value = target;
          }
        });
        syncGraphLeveler(graph);
        syncGraphSpatial(graph);
      }
    }
  }
}

function syncGraphLeveler(graph: AudioReverbGraph): void {
  const now = graph.ctx.currentTime;
  if (graph.compressor) {
    const t = pendingLeveler.enabled ? pendingLeveler.threshold : 0;
    const k = pendingLeveler.enabled ? pendingLeveler.knee : 0;
    const r = pendingLeveler.enabled ? pendingLeveler.ratio : 1;
    try {
      graph.compressor.threshold.setTargetAtTime(t, now, 0.03);
      graph.compressor.knee.setTargetAtTime(k, now, 0.03);
      graph.compressor.ratio.setTargetAtTime(r, now, 0.03);
      graph.compressor.attack.setTargetAtTime(pendingLeveler.attack, now, 0.03);
      graph.compressor.release.setTargetAtTime(pendingLeveler.release, now, 0.03);
    } catch {
      graph.compressor.threshold.value = t;
      graph.compressor.ratio.value = r;
    }
  }
  if (graph.levelerGain) {
    const g = pendingLeveler.enabled ? pendingLeveler.makeupGain : 1;
    try {
      graph.levelerGain.gain.setTargetAtTime(g, now, 0.03);
    } catch {
      graph.levelerGain.gain.value = g;
    }
  }
}

export function applyLevelerToSharedAudioGraph(
  cfg: {
    enabled: boolean;
    threshold: number;
    knee: number;
    ratio: number;
    attack: number;
    release: number;
    makeupGain: number;
  },
  forceInit = false,
): boolean {
  pendingLeveler = {
    enabled: Boolean(cfg.enabled),
    threshold: clamp(cfg.threshold, -60, 0, -20),
    knee: clamp(cfg.knee, 0, 40, 18),
    ratio: clamp(cfg.ratio, 1, 20, 4),
    attack: clamp(cfg.attack, 0.001, 0.25, 0.008),
    release: clamp(cfg.release, 0.02, 1, 0.22),
    makeupGain: clamp(cfg.makeupGain, 0.25, 3, 1),
  };
  const el = getActiveAudioElement();
  if (!el) return false;
  if (!audioGraphMap.has(el) && !pendingLeveler.enabled && !forceInit) return false;
  const graph = ensureAudioGraph(el);
  if (!graph) return false;
  if (graph.ctx.state === 'suspended' && !el.paused) {
    graph.ctx.resume().catch(() => {});
  }
  syncGraphLeveler(graph);
  return true;
}

export function getSharedCompressorReductionDb(): number {
  const el = getActiveAudioElement();
  if (!el) return 0;
  const graph = audioGraphMap.get(el);
  if (!graph?.compressor) return 0;
  const r = Number(graph.compressor.reduction);
  return Number.isFinite(r) ? r : 0;
}

function syncGraphSpatial(graph: AudioReverbGraph): void {
  const now = graph.ctx.currentTime;
  if (graph.outBus) {
    try {
      const useMono = pendingSpatial.enabled && pendingSpatial.mono;
      graph.outBus.channelCount = useMono ? 1 : 2;
      graph.outBus.channelCountMode = useMono ? 'explicit' : 'max';
    } catch {
      // ignore channelCount restrictions on some webviews
    }
  }
  if (graph.panner) {
    const val = pendingSpatial.enabled ? pendingSpatial.pan : 0;
    try {
      graph.panner.pan.setTargetAtTime(val, now, 0.025);
    } catch {
      graph.panner.pan.value = val;
    }
  }
}

export function applySpatialToSharedAudioGraph(
  cfg: { enabled: boolean; pan: number; mono: boolean },
  forceInit = false,
): boolean {
  pendingSpatial = {
    enabled: Boolean(cfg.enabled),
    pan: clamp(cfg.pan, -1, 1, 0),
    mono: Boolean(cfg.mono),
  };
  const el = getActiveAudioElement();
  if (!el) return false;
  if (!audioGraphMap.has(el) && !pendingSpatial.enabled && !forceInit) return false;
  const graph = ensureAudioGraph(el);
  if (!graph) return false;
  if (graph.ctx.state === 'suspended' && !el.paused) {
    graph.ctx.resume().catch(() => {});
  }
  syncGraphSpatial(graph);
  return true;
}

function injectStyles(): void {
  if (stylesInjected && document.getElementById(STYLE_ID)) return;
  stylesInjected = true;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    .nxsr-backdrop {
      position: fixed;
      inset: 0;
      z-index: 95;
      background: rgba(0, 0, 0, 0.72);
      display: flex;
      align-items: flex-end;
      justify-content: center;
      padding: 0;
      box-sizing: border-box;
    }
    @media (min-width: 640px) {
      .nxsr-backdrop {
        align-items: center;
        padding: 16px;
      }
    }
    .nxsr-sheet {
      width: 100%;
      max-width: 400px;
      background: #141418;
      border: 1px solid #2a2a36;
      border-radius: 20px 20px 0 0;
      padding: 16px 16px calc(18px + env(safe-area-inset-bottom, 0px));
      color: #f4f4f5;
      font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      display: flex;
      flex-direction: column;
      gap: 14px;
      box-sizing: border-box;
    }
    @media (min-width: 640px) {
      .nxsr-sheet {
        border-radius: 18px;
        padding: 18px;
      }
    }
    .nxsr-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
    }
    .nxsr-title {
      font-size: 15px;
      font-weight: 700;
      color: #ffffff;
      margin: 0;
    }
    .nxsr-sub {
      font-size: 11px;
      color: #a1a1aa;
      margin: 2px 0 0;
    }
    .nxsr-close {
      width: 34px;
      height: 34px;
      border-radius: 999px;
      border: 1px solid #2e2e3a;
      background: #1e1e26;
      color: #d4d4d8;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      font-size: 16px;
      line-height: 1;
    }
    .nxsr-toggle-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 12px 13px;
      border-radius: 13px;
      border: 1px solid #2a2a36;
      background: #1a1a22;
      cursor: pointer;
      width: 100%;
      box-sizing: border-box;
      color: #f4f4f5;
      text-align: left;
    }
    .nxsr-toggle-row[data-on="1"] {
      border-color: #7c3aed;
      background: #201535;
    }
    .nxsr-pill {
      padding: 5px 12px;
      border-radius: 999px;
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 0.04em;
      background: #272732;
      color: #d4d4d8;
      flex-shrink: 0;
    }
    .nxsr-toggle-row[data-on="1"] .nxsr-pill {
      background: #7c3aed;
      color: #ffffff;
    }
    .nxsr-group {
      display: flex;
      flex-direction: column;
      gap: 7px;
    }
    .nxsr-label-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      font-size: 12px;
      color: #d4d4d8;
    }
    .nxsr-val {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      color: #c4b5fd;
      font-weight: 600;
    }
    .nxsr-range {
      width: 100%;
      accent-color: #8b5cf6;
      cursor: pointer;
      margin: 0;
    }
    .nxsr-chips {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 6px;
    }
    .nxsr-chip {
      min-height: 32px;
      border-radius: 8px;
      border: 1px solid #2b2b36;
      background: #1b1b22;
      color: #a1a1aa;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 11px;
      font-weight: 600;
      cursor: pointer;
    }
    .nxsr-chip[data-active="1"] {
      border-color: #8b5cf6;
      background: #2a1c44;
      color: #ddd6fe;
    }
    .nxsr-note {
      font-size: 11px;
      color: #9ca3af;
      margin: 0;
      line-height: 1.35;
    }
    html[data-nx-hud="on"] .nxsr-sheet {
      border-radius: 4px;
      background: #0a0f1a;
      border-color: color-mix(in srgb, var(--nx-c2, #22d3ee) 55%, #1e293b);
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    }
    html[data-nx-hud="on"] .nxsr-toggle-row[data-on="1"] {
      border-color: var(--nx-c1, #ffe600);
      background: #161408;
    }
    html[data-nx-hud="on"] .nxsr-toggle-row[data-on="1"] .nxsr-pill {
      background: var(--nx-c1, #ffe600);
      color: #05070b;
      border-radius: 2px;
    }
    html[data-nx-hud="on"] .nxsr-chip,
    html[data-nx-hud="on"] .nxsr-toggle-row {
      border-radius: 2px;
    }
    html[data-nx-bg="oled"] .nxsr-backdrop,
    html[data-nx-bg="oled-hc"] .nxsr-backdrop {
      background: rgba(0, 0, 0, 0.94);
    }
    html[data-nx-bg="oled"] .nxsr-sheet,
    html[data-nx-bg="oled-hc"] .nxsr-sheet,
    html[data-nx-bg="oled"] .nxsr-chip,
    html[data-nx-bg="oled-hc"] .nxsr-chip,
    html[data-nx-bg="oled"] .nxsr-toggle-row,
    html[data-nx-bg="oled-hc"] .nxsr-toggle-row {
      background: #000000;
      border-color: #27272a;
    }
    html[data-nx-bg="oled"] .nxsr-toggle-row[data-on="1"],
    html[data-nx-bg="oled-hc"] .nxsr-toggle-row[data-on="1"] {
      border-color: #8b5cf6;
      background: #120b20;
    }
  `;
  document.head.appendChild(style);
}

export function closeSlowedReverbModal(): void {
  const existing = document.getElementById(MODAL_ID);
  if (existing) existing.remove();
}

export function openSlowedReverbModal(opts?: { onToast?: (msg: string) => void }): void {
  injectStyles();
  closeSlowedReverbModal();

  const backdrop = document.createElement('div');
  backdrop.id = MODAL_ID;
  backdrop.className = 'nxsr-backdrop';
  backdrop.addEventListener('click', (ev) => {
    if (ev.target === backdrop) closeSlowedReverbModal();
  });

  const sheet = document.createElement('div');
  sheet.className = 'nxsr-sheet';
  sheet.addEventListener('click', (ev) => ev.stopPropagation());
  backdrop.appendChild(sheet);

  const render = () => {
    const st = getSlowedReverbState();
    sheet.innerHTML = `
      <div class="nxsr-head">
        <div>
          <h3 class="nxsr-title">Slowed + Reverb</h3>
          <p class="nxsr-sub">${st.enabled ? `${st.speed.toFixed(2)}× speed · ${st.reverb}% reverb` : 'Dreamy slowed tempo & stereo hall reverb'}</p>
        </div>
        <button type="button" class="nxsr-close" data-nxsr-close aria-label="Close">×</button>
      </div>

      <button type="button" class="nxsr-toggle-row" data-nxsr-toggle data-on="${st.enabled ? '1' : '0'}">
        <div>
          <div style="font-size:13.5px;font-weight:700">Enable Slowed + Reverb</div>
          <div style="font-size:11px;color:#a1a1aa;margin-top:2px">Applies to songs &amp; videos immediately</div>
        </div>
        <span class="nxsr-pill">${st.enabled ? 'ON' : 'OFF'}</span>
      </button>

      <div class="nxsr-group">
        <div class="nxsr-label-row">
          <span>Speed</span>
          <span class="nxsr-val" data-nxsr-speed-val>${st.speed.toFixed(2)}×</span>
        </div>
        <input type="range" class="nxsr-range" data-nxsr-speed min="0.6" max="1" step="0.01" value="${st.speed}" aria-label="Slowed speed" />
        <div class="nxsr-chips">
          ${[0.75, 0.8, 0.85, 0.9]
            .map(
              (sp) =>
                `<button type="button" class="nxsr-chip" data-nxsr-chip="${sp}" data-active="${st.enabled && Math.abs(st.speed - sp) < 0.005 ? '1' : '0'}">${sp.toFixed(2)}×</button>`,
            )
            .join('')}
        </div>
      </div>

      <div class="nxsr-group">
        <div class="nxsr-label-row">
          <span>Reverb</span>
          <span class="nxsr-val" data-nxsr-rev-val>${st.reverb}%</span>
        </div>
        <input type="range" class="nxsr-range" data-nxsr-rev min="0" max="100" step="5" value="${st.reverb}" aria-label="Reverb amount" />
      </div>

      <button type="button" class="nxsr-toggle-row" data-nxsr-pitch data-on="${st.dropPitch ? '1' : '0'}">
        <div>
          <div style="font-size:13px;font-weight:600">Drop Pitch (Vinyl Feel)</div>
          <div style="font-size:11px;color:#a1a1aa;margin-top:2px">${st.dropPitch ? 'Natural deeper pitch when slowed' : 'Keeps original song pitch'}</div>
        </div>
        <span class="nxsr-pill">${st.dropPitch ? 'ON' : 'OFF'}</span>
      </button>
    `;

    sheet.querySelector('[data-nxsr-close]')?.addEventListener('click', closeSlowedReverbModal);
    sheet.querySelector('[data-nxsr-toggle]')?.addEventListener('click', () => {
      toggleSlowedReverb({ source: 'modal', onToast: opts?.onToast });
      render();
    });
    sheet.querySelector('[data-nxsr-pitch]')?.addEventListener('click', () => {
      const cur = getSlowedReverbState();
      setSlowedReverbState({ dropPitch: !cur.dropPitch }, { source: 'modal', silent: true });
      render();
    });
    sheet.querySelectorAll('[data-nxsr-chip]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const sp = Number((btn as HTMLElement).dataset.nxsrChip) || 0.85;
        setSlowedReverbState({ enabled: true, speed: sp }, { source: 'modal', silent: true });
        render();
      });
    });

    const speedInput = sheet.querySelector('[data-nxsr-speed]') as HTMLInputElement | null;
    const speedVal = sheet.querySelector('[data-nxsr-speed-val]');
    speedInput?.addEventListener('input', () => {
      const val = Number(speedInput.value) || 0.85;
      if (speedVal) speedVal.textContent = `${val.toFixed(2)}×`;
      setSlowedReverbState({ speed: val }, { source: 'modal', silent: true });
      sheet.querySelectorAll('[data-nxsr-chip]').forEach((b) => {
        const sp = Number((b as HTMLElement).dataset.nxsrChip);
        (b as HTMLElement).dataset.active =
          getSlowedReverbState().enabled && Math.abs(val - sp) < 0.005 ? '1' : '0';
      });
    });

    const revInput = sheet.querySelector('[data-nxsr-rev]') as HTMLInputElement | null;
    const revVal = sheet.querySelector('[data-nxsr-rev-val]');
    revInput?.addEventListener('input', () => {
      const val = Math.round(Number(revInput.value) || 0);
      if (revVal) revVal.textContent = `${val}%`;
      setSlowedReverbState({ reverb: val }, { source: 'modal', silent: true });
    });
  };

  render();
  document.body.appendChild(backdrop);
}
