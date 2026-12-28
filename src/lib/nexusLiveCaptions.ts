/**
 * Windows-11-grade Live Captions Engine for NEXUS #1 Video Player.
 *
 * Capture priority in "Auto (Best)" mode:
 *   1. Direct Video Audio -> Gemini Live (gemini-3.5-transcribe-live) over WebSocket
 *      - Captures playing <video> audio directly via captureStream() (works with headphones,
 *        zero mic permission needed, zero speaker echo, auto-punctuation & high accuracy)
 *   2. Microphone -> Gemini Live (gemini-3.5-transcribe-live) over WebSocket
 *      - Used when a video/WebView doesn't expose captureStream() audio tracks
 *   3. Device / Android Native SpeechRecognition (Offline fallback, zero quota)
 *
 * Features:
 *   - Smooth 2- or 3-line rolling caption bar (Windows 11 style)
 *   - Finger/mouse vertical drag to place captions anywhere on screen
 *   - Timestamped live transcript with tap-to-seek back in the video
 *   - Copy transcript & one-tap .SRT export
 *   - Full theme awareness (Dark, OLED #000000, Cyberpunk HUD)
 *   - ZERO CSS backdrop-filter (low-RAM Android WebView friendly)
 */

import { getServerCandidates, isExternalAppContext, normalizeServerUrl } from './apkBridge';

export type LiveCaptionSize = 'sm' | 'md' | 'lg' | 'xl';
export type LiveCaptionPosition = 'bottom' | 'top';
export type LiveCaptionBg = 'box' | 'solid' | 'shadow';
export type LiveCaptionSourcePref = 'auto' | 'video-ai' | 'mic-ai' | 'device';
export type LiveCaptionActiveEngine = 'none' | 'video-ai' | 'mic-ai' | 'device';

export interface LiveCaptionPrefs {
  lang: string; // 'auto' or BCP-47 like 'en-US'
  size: LiveCaptionSize;
  position: LiveCaptionPosition;
  bg: LiveCaptionBg;
  source: LiveCaptionSourcePref;
  lines: 2 | 3;
  customTopPct: number | null; // vertical drag override (6..90)
}

export interface LiveCaptionCue {
  startSec: number;
  endSec: number;
  text: string;
}

export interface LiveCaptionOptions {
  getVideoElement?: () => HTMLVideoElement | null;
  getVideoTitle?: () => string;
  getContainer?: () => HTMLElement | null;
  onToast?: (msg: string) => void;
}

interface SpeechRecognitionAltLike {
  transcript?: string;
}

interface SpeechRecognitionResultLike {
  isFinal?: boolean;
  length: number;
  [index: number]: SpeechRecognitionAltLike;
}

interface SpeechRecognitionEventLike {
  resultIndex?: number;
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionErrorEventLike {
  error?: string;
  message?: string;
}

interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  maxAlternatives: number;
  onstart: (() => void) | null;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  onerror: ((ev: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

type CaptureableVideoElement = HTMLVideoElement & {
  mozCaptureStream?: () => MediaStream;
  webkitCaptureStream?: () => MediaStream;
};

const PREFS_KEY = 'nexus_live_captions_v1';
const STYLE_ID = 'nexus-live-captions-styles';
const OVERLAY_ID = 'nexus-live-caption-overlay';
const PANEL_ID = 'nexus-live-captions-panel';
const STATE_EVENT = 'nexus:live-captions-state';

const DEFAULT_PREFS: LiveCaptionPrefs = {
  lang: 'auto',
  size: 'md',
  position: 'bottom',
  bg: 'box',
  source: 'auto',
  lines: 2,
  customTopPct: null,
};

const LANG_OPTIONS: Array<{ code: string; label: string }> = [
  { code: 'auto', label: 'Auto (Detect Language)' },
  { code: 'en-US', label: 'English (US)' },
  { code: 'en-GB', label: 'English (UK)' },
  { code: 'es-ES', label: 'Español (ES)' },
  { code: 'es-MX', label: 'Español (MX)' },
  { code: 'fr-FR', label: 'Français' },
  { code: 'de-DE', label: 'Deutsch' },
  { code: 'pt-BR', label: 'Português (BR)' },
  { code: 'it-IT', label: 'Italiano' },
  { code: 'ja-JP', label: '日本語 (Japanese)' },
  { code: 'ko-KR', label: '한국어 (Korean)' },
  { code: 'zh-CN', label: '中文 (Simplified)' },
  { code: 'hi-IN', label: 'हिन्दी (Hindi)' },
  { code: 'ar-SA', label: 'العربية (Arabic)' },
];

let prefsCache: LiveCaptionPrefs | null = null;
let stylesInjected = false;
let recognition: SpeechRecognitionLike | null = null;
let isDesiredOn = false;
let isStarting = false;
let isListening = false;
let activeEngine: LiveCaptionActiveEngine = 'none';
let restartTimer: number | null = null;
let clearFadeTimer: number | null = null;
let consecutiveErrors = 0;
let sessionFinalCount = 0;
let lastStatusText = '';
let rollingFinalLines: string[] = [];
let lastInterimText = '';
let activeCueStartSec: number | null = null;
let cues: LiveCaptionCue[] = [];
let activeOpts: LiveCaptionOptions = {};
let cachedVideoEl: HTMLVideoElement | null = null;

// AI Live WebSocket state
let aiWs: WebSocket | null = null;
let aiAudioCtx: AudioContext | null = null;
let aiOwnsAudioCtx = true;
let aiSharedTapNode: AudioNode | null = null;
let aiSourceNode: MediaStreamAudioSourceNode | null = null;
let aiProcessorNode: ScriptProcessorNode | null = null;
let aiSilentGain: GainNode | null = null;
let aiCapturedStream: MediaStream | null = null;
let aiStopStreamTracks = false;
let aiReady = false;
let aiPingTimer: number | null = null;
let serverStatusCache: { available: boolean; baseUrl: string; checkedAt: number } | null = null;
let activeLiveCaptionsBaseHttp = '';

type VideoAudioTapApi = {
  getTap?: (ensure?: boolean) => {
    ctx?: AudioContext | null;
    node?: AudioNode | null;
    swAudio?: boolean;
    video?: HTMLVideoElement | null;
  } | null;
};

type CapturedVideoAudioSource =
  | { kind: 'stream'; stream: MediaStream; stopOnCleanup: boolean }
  | { kind: 'node'; ctx: AudioContext; node: AudioNode };

// Overlay DOM refs
let overlayNodes: {
  root: HTMLElement;
  bar: HTMLDivElement;
  meta: HTMLDivElement;
  badgeText: Text;
  textWrap: HTMLDivElement;
  finalSpan: HTMLSpanElement;
  gapNode: Text;
  interimSpan: HTMLSpanElement;
} | null = null;

export type VoicePermissionStatus = 'granted' | 'prompt' | 'denied' | 'unsupported';

interface MediaNotificationVoicePlugin {
  checkVoicePermission?: () => Promise<{ granted?: boolean; state?: string; speechAvailable?: boolean }>;
  requestVoicePermission?: () => Promise<{ granted?: boolean; state?: string; speechAvailable?: boolean }>;
  openVoiceAppSettings?: () => Promise<{ opened?: boolean }>;
  startNativeSpeech?: (opts: { lang?: string }) => Promise<{ started?: boolean; reason?: string }>;
  stopNativeSpeech?: () => Promise<{ stopped?: boolean }>;
  addListener?: (
    event: string,
    cb: (ev: Record<string, unknown>) => void,
  ) => Promise<{ remove?: () => void }> | { remove?: () => void };
}

const VOICE_PERM_KEY = 'nexus_voice_perm_state_v1';
export const VOICE_PERM_EVENT = 'nexus:voice-perm-updated';

let voicePermCache: VoicePermissionStatus = (() => {
  try {
    if (typeof localStorage !== 'undefined') {
      const s = localStorage.getItem(VOICE_PERM_KEY);
      if (s === 'granted' || s === 'prompt' || s === 'denied' || s === 'unsupported') return s;
    }
  } catch {
    // ignore
  }
  return 'prompt';
})();

let nativeSpeechListeners: Array<{ remove?: () => void }> = [];
let usingNativeSpeech = false;

function getVoicePlugin(): MediaNotificationVoicePlugin | null {
  if (typeof window === 'undefined') return null;
  try {
    const cap = (window as unknown as {
      Capacitor?: {
        isNativePlatform?: () => boolean;
        Plugins?: { MediaNotification?: MediaNotificationVoicePlugin };
      };
    }).Capacitor;
    if (!cap?.Plugins?.MediaNotification) return null;
    if (typeof cap.isNativePlatform === 'function' && !cap.isNativePlatform()) return null;
    return cap.Plugins.MediaNotification;
  } catch {
    return null;
  }
}

function hasNativeAndroidSpeech(): boolean {
  const p = getVoicePlugin();
  return Boolean(p && typeof p.startNativeSpeech === 'function');
}

function normalizeVoiceState(raw?: string | null, granted?: boolean): VoicePermissionStatus {
  if (granted) return 'granted';
  const s = String(raw || '').toLowerCase().trim();
  if (s === 'granted') return 'granted';
  if (s === 'denied') return 'denied';
  if (s === 'unsupported') return 'unsupported';
  return 'prompt';
}

function setCachedVoicePerm(next: VoicePermissionStatus): void {
  const changed = voicePermCache !== next;
  voicePermCache = next;
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(VOICE_PERM_KEY, next);
    }
  } catch {
    // ignore
  }
  if (changed && typeof window !== 'undefined') {
    try {
      window.dispatchEvent(new CustomEvent(VOICE_PERM_EVENT, { detail: { state: next } }));
    } catch {
      // ignore
    }
  }
}

export function getCachedVoicePermission(): VoicePermissionStatus {
  return voicePermCache;
}

export function getVoicePermissionLabel(state: VoicePermissionStatus = voicePermCache): string {
  if (state === 'granted') return 'Allowed';
  if (state === 'denied') return 'Blocked';
  if (state === 'unsupported') return 'Unavailable';
  return 'Ask';
}

export async function checkVoicePermission(): Promise<VoicePermissionStatus> {
  const nativePlugin = getVoicePlugin();
  if (nativePlugin && typeof nativePlugin.checkVoicePermission === 'function') {
    try {
      const res = await nativePlugin.checkVoicePermission();
      const st = normalizeVoiceState(res?.state, Boolean(res?.granted));
      setCachedVoicePerm(st);
      return st;
    } catch {
      // fallback below
    }
  }
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.permissions?.query === 'function') {
      const status = await navigator.permissions.query({ name: 'microphone' as PermissionName });
      const st = normalizeVoiceState(status.state, status.state === 'granted');
      setCachedVoicePerm(st);
      return st;
    }
  } catch {
    // some WebViews/browsers don't support querying 'microphone'
  }
  if (typeof navigator !== 'undefined' && typeof navigator.mediaDevices?.getUserMedia === 'function') {
    return voicePermCache;
  }
  if (!getSpeechCtor() && !hasNativeAndroidSpeech()) {
    setCachedVoicePerm('unsupported');
    return 'unsupported';
  }
  return voicePermCache;
}

export async function openVoiceAppSettings(): Promise<boolean> {
  const nativePlugin = getVoicePlugin();
  if (nativePlugin && typeof nativePlugin.openVoiceAppSettings === 'function') {
    try {
      const res = await nativePlugin.openVoiceAppSettings();
      return Boolean(res?.opened);
    } catch {
      return false;
    }
  }
  return false;
}

export async function requestVoicePermission(opts?: {
  silent?: boolean;
  onToast?: (msg: string) => void;
}): Promise<{ granted: boolean; state: VoicePermissionStatus }> {
  const toast = opts?.onToast || activeOpts.onToast;
  const nativePlugin = getVoicePlugin();

  if (nativePlugin && typeof nativePlugin.requestVoicePermission === 'function') {
    try {
      const res = await nativePlugin.requestVoicePermission();
      const st = normalizeVoiceState(res?.state, Boolean(res?.granted));
      setCachedVoicePerm(st);
      if (st === 'granted') {
        if (!opts?.silent) toast?.('Voice & microphone permission allowed');
        return { granted: true, state: 'granted' };
      }
      if (!opts?.silent) {
        toast?.(
          st === 'denied'
            ? 'Microphone blocked in Android settings — open App Settings > Permissions to allow'
            : 'Voice & microphone permission is required for mic captions',
        );
      }
      return { granted: false, state: st };
    } catch {
      // fall through
    }
  }

  if (typeof navigator !== 'undefined' && typeof navigator.mediaDevices?.getUserMedia === 'function') {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      try {
        stream.getTracks().forEach((t) => t.stop());
      } catch {
        // ignore
      }
      setCachedVoicePerm('granted');
      if (!opts?.silent) toast?.('Voice & microphone permission allowed');
      return { granted: true, state: 'granted' };
    } catch (err) {
      const name = String((err as { name?: string })?.name || '');
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') {
        setCachedVoicePerm('denied');
        if (!opts?.silent) {
          toast?.('Microphone blocked by browser/app permissions — allow Microphone in site or system settings');
        }
        return { granted: false, state: 'denied' };
      }
      if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
        setCachedVoicePerm('prompt');
        if (!opts?.silent) toast?.('No microphone input detected on this device');
        return { granted: false, state: 'prompt' };
      }
    }
  }

  const probed = await checkVoicePermission();
  return { granted: probed === 'granted', state: probed };
}

function getSpeechCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

function getActiveVideoElement(): HTMLVideoElement | null {
  try {
    const provided = activeOpts.getVideoElement?.() || null;
    if (provided && provided.isConnected) {
      cachedVideoEl = provided;
      return provided;
    }
    if (cachedVideoEl && cachedVideoEl.isConnected) return cachedVideoEl;
    const found = document.querySelector('video');
    if (found) cachedVideoEl = found;
    return found || null;
  } catch {
    return null;
  }
}

function canCaptureVideoAudio(video: HTMLVideoElement | null): boolean {
  const tapApi = (window as unknown as { __NX_VIDEO_AUDIO_TAP__?: VideoAudioTapApi }).__NX_VIDEO_AUDIO_TAP__;
  if (tapApi && typeof tapApi.getTap === 'function') return true;
  if (!video) return false;
  const v = video as CaptureableVideoElement;
  return (
    typeof v.captureStream === 'function' ||
    typeof v.mozCaptureStream === 'function' ||
    typeof v.webkitCaptureStream === 'function'
  );
}

function getLiveCaptionsCandidates(): string[] {
  if (typeof window === 'undefined') return [];
  const out: string[] = [];
  const add = (raw: string) => {
    const norm = normalizeServerUrl(raw);
    if (norm && !out.includes(norm)) out.push(norm);
  };
  if (!isExternalAppContext()) {
    add(window.location.origin);
    return out;
  }
  try {
    const saved = localStorage.getItem('nexus_server_url_v1') || '';
    if (saved) add(saved);
  } catch {
    // ignore
  }
  if (activeLiveCaptionsBaseHttp) add(activeLiveCaptionsBaseHttp);
  for (const c of getServerCandidates()) {
    add(c);
  }
  return out;
}

function resolveLiveCaptionsWsUrl(lang: string): string | null {
  const baseHttp = activeLiveCaptionsBaseHttp || getLiveCaptionsCandidates()[0] || '';
  if (!baseHttp || !/^https?:\/\//i.test(baseHttp)) return null;
  const wsBase = baseHttp.replace(/^https:/i, 'wss:').replace(/^http:/i, 'ws:');
  const qs = lang && lang !== 'auto' ? `?lang=${encodeURIComponent(lang)}` : '';
  return `${wsBase}/ws/live-captions${qs}`;
}

async function checkAiLiveCaptionsAvailable(force = false): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
  if (
    !force &&
    serverStatusCache &&
    Date.now() - serverStatusCache.checkedAt < (serverStatusCache.available ? 60_000 : 12_000)
  ) {
    if (serverStatusCache.available && serverStatusCache.baseUrl) {
      activeLiveCaptionsBaseHttp = serverStatusCache.baseUrl;
    }
    return serverStatusCache.available;
  }
  const candidates = getLiveCaptionsCandidates();
  if (candidates.length === 0) return false;

  for (const base of candidates) {
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = window.setTimeout(() => ctrl?.abort(), 3500);
    try {
      const res = await fetch(`${base}/api/live-captions/status`, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        cache: 'no-store',
        signal: ctrl?.signal,
      });
      if (!res.ok) continue;
      const ct = (res.headers.get('content-type') || '').toLowerCase();
      if (!ct.includes('application/json')) continue;
      const data = (await res.json().catch(() => null)) as { ok?: boolean; available?: boolean } | null;
      if (data?.ok && data?.available) {
        activeLiveCaptionsBaseHttp = base;
        serverStatusCache = { available: true, baseUrl: base, checkedAt: Date.now() };
        return true;
      }
    } catch {
      // try next candidate
    } finally {
      window.clearTimeout(timer);
    }
  }

  activeLiveCaptionsBaseHttp = '';
  serverStatusCache = { available: false, baseUrl: '', checkedAt: Date.now() };
  return false;
}

export function isLiveCaptionsSupported(): boolean {
  if (typeof window === 'undefined') return false;
  const hasWebSocket = typeof WebSocket === 'function';
  const hasAudioCtx =
    typeof AudioContext === 'function' ||
    typeof (window as unknown as { webkitAudioContext?: unknown }).webkitAudioContext === 'function';
  return (hasWebSocket && hasAudioCtx) || getSpeechCtor() !== null || hasNativeAndroidSpeech();
}

export function isLiveCaptionsActive(): boolean {
  return isDesiredOn;
}

export function getLiveCaptionActiveEngine(): LiveCaptionActiveEngine {
  return activeEngine;
}

function getEngineLabel(engine: LiveCaptionActiveEngine): string {
  if (engine === 'video-ai') return 'LIVE · VIDEO AI';
  if (engine === 'mic-ai') return 'LIVE · MIC AI';
  if (engine === 'device') return 'LIVE · DEVICE';
  return 'LIVE CC';
}

export function getLiveCaptionPrefs(): LiveCaptionPrefs {
  if (prefsCache) return prefsCache;
  try {
    if (typeof localStorage === 'undefined') {
      prefsCache = { ...DEFAULT_PREFS };
      return prefsCache;
    }
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) {
      prefsCache = { ...DEFAULT_PREFS };
      return prefsCache;
    }
    const obj = JSON.parse(raw) as Partial<LiveCaptionPrefs>;
    prefsCache = {
      lang: typeof obj.lang === 'string' && obj.lang.trim() ? obj.lang.trim() : 'auto',
      size: obj.size === 'sm' || obj.size === 'md' || obj.size === 'lg' || obj.size === 'xl' ? obj.size : 'md',
      position: obj.position === 'top' ? 'top' : 'bottom',
      bg: obj.bg === 'solid' || obj.bg === 'shadow' ? obj.bg : 'box',
      source:
        obj.source === 'video-ai' || obj.source === 'mic-ai' || obj.source === 'device'
          ? obj.source
          : 'auto',
      lines: obj.lines === 3 ? 3 : 2,
      customTopPct:
        typeof obj.customTopPct === 'number' && Number.isFinite(obj.customTopPct)
          ? Math.max(6, Math.min(88, obj.customTopPct))
          : null,
    };
    return prefsCache;
  } catch {
    prefsCache = { ...DEFAULT_PREFS };
    return prefsCache;
  }
}

export function setLiveCaptionPrefs(patch: Partial<LiveCaptionPrefs>): LiveCaptionPrefs {
  const prev = getLiveCaptionPrefs();
  const next: LiveCaptionPrefs = {
    lang: typeof patch.lang === 'string' && patch.lang.trim() ? patch.lang.trim() : prev.lang,
    size: patch.size === 'sm' || patch.size === 'md' || patch.size === 'lg' || patch.size === 'xl' ? patch.size : prev.size,
    position: patch.position === 'top' || patch.position === 'bottom' ? patch.position : prev.position,
    bg: patch.bg === 'box' || patch.bg === 'solid' || patch.bg === 'shadow' ? patch.bg : prev.bg,
    source:
      patch.source === 'auto' || patch.source === 'video-ai' || patch.source === 'mic-ai' || patch.source === 'device'
        ? patch.source
        : prev.source,
    lines: patch.lines === 2 || patch.lines === 3 ? patch.lines : prev.lines,
    customTopPct:
      patch.customTopPct === null
        ? null
        : typeof patch.customTopPct === 'number' && Number.isFinite(patch.customTopPct)
          ? Math.max(6, Math.min(88, patch.customTopPct))
          : prev.customTopPct,
  };
  // Explicitly changing Top/Bottom clears any custom vertical drag offset
  if ((patch.position === 'top' || patch.position === 'bottom') && !('customTopPct' in patch)) {
    next.customTopPct = null;
  }
  prefsCache = next;
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(PREFS_KEY, JSON.stringify(next));
    }
  } catch {
    // ignore
  }
  updateOverlay();

  const needsRestart =
    isDesiredOn &&
    ((patch.lang !== undefined && patch.lang !== prev.lang) ||
      (patch.source !== undefined && patch.source !== prev.source));
  if (needsRestart) {
    void startLiveCaptions(activeOpts);
  } else {
    emitState();
  }
  return next;
}

function getCurrentVideoTime(): number {
  const v = getActiveVideoElement();
  if (v && Number.isFinite(v.currentTime) && v.currentTime >= 0) {
    return v.currentTime;
  }
  return 0;
}

function formatClockTime(sec: number): string {
  const s = Math.max(0, Math.floor(Number.isFinite(sec) ? sec : 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return h > 0
    ? `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`
    : `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

function formatSrtTime(sec: number): string {
  const safe = Math.max(0, Number.isFinite(sec) ? sec : 0);
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = Math.floor(safe % 60);
  const ms = Math.round((safe - Math.floor(safe)) * 1000);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(Math.min(999, ms)).padStart(3, '0')}`;
}

export function getLiveCaptionCueCount(): number {
  return cues.length;
}

export function clearLiveCaptionTranscript(): void {
  cues = [];
  rollingFinalLines = [];
  lastInterimText = '';
  activeCueStartSec = null;
  updateOverlay();
  emitState();
}

export function buildLiveCaptionsSrt(): string {
  return cues
    .map((c, idx) => {
      const start = formatSrtTime(c.startSec);
      const end = formatSrtTime(Math.max(c.startSec + 0.8, c.endSec));
      return `${idx + 1}\n${start} --> ${end}\n${c.text.trim()}\n`;
    })
    .join('\n');
}

export function copyLiveCaptionsText(): boolean {
  if (cues.length === 0) {
    activeOpts.onToast?.('No captured captions to copy yet');
    return false;
  }
  const text = cues.map((c) => `[${formatClockTime(c.startSec)}] ${c.text.trim()}`).join('\n');
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      void navigator.clipboard.writeText(text);
    } else {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0;';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    activeOpts.onToast?.(`Copied ${cues.length} caption line${cues.length === 1 ? '' : 's'}`);
    return true;
  } catch {
    activeOpts.onToast?.('Could not copy captions');
    return false;
  }
}

export function exportLiveCaptionsSrt(): boolean {
  if (cues.length === 0) {
    activeOpts.onToast?.('No captured captions to save yet');
    return false;
  }
  const srt = buildLiveCaptionsSrt();
  const rawTitle = (activeOpts.getVideoTitle?.() || 'live-captions')
    .replace(/\.[a-zA-Z0-9]{1,8}$/, '')
    .replace(/[^a-zA-Z0-9-_ ]+/g, '_')
    .trim()
    .slice(0, 60);
  const fileName = `${rawTitle || 'live-captions'}.live.srt`;
  try {
    const blob = new Blob([srt], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    activeOpts.onToast?.(`Saved ${fileName} (${cues.length} lines)`);
    return true;
  } catch {
    activeOpts.onToast?.('Could not export .SRT file');
    return false;
  }
}

function emitState(): void {
  if (typeof window === 'undefined') return;
  try {
    window.dispatchEvent(
      new CustomEvent(STATE_EVENT, {
        detail: {
          active: isDesiredOn,
          listening: isListening,
          engine: activeEngine,
          supported: isLiveCaptionsSupported(),
          cueCount: cues.length,
          status: lastStatusText,
          voicePermission: voicePermCache,
        },
      }),
    );
  } catch {
    // ignore
  }
}

function injectStyles(): void {
  if (stylesInjected || typeof document === 'undefined') return;
  stylesInjected = true;
  const st = document.createElement('style');
  st.id = STYLE_ID;
  st.textContent = `
    #${OVERLAY_ID} {
      position: fixed;
      left: 50%;
      transform: translateX(-50%);
      z-index: 9992;
      width: min(94vw, 680px);
      pointer-events: none;
      box-sizing: border-box;
      display: none;
      touch-action: none;
    }
    #${OVERLAY_ID}[data-visible="true"] {
      display: block;
    }
    #${OVERLAY_ID}[data-pos="bottom"] {
      bottom: calc(env(safe-area-inset-bottom, 0px) + 84px);
    }
    #${OVERLAY_ID}[data-pos="top"] {
      top: calc(env(safe-area-inset-top, 0px) + 64px);
    }
    #${OVERLAY_ID}[data-custom-pos="true"] {
      bottom: auto;
      top: 50%;
    }
    .nxlc-bar {
      pointer-events: auto;
      display: flex;
      flex-direction: column;
      gap: 4px;
      width: 100%;
      box-sizing: border-box;
      border-radius: 12px;
      padding: 8px 13px 10px;
      color: #f8fafc;
      cursor: grab;
      -webkit-user-select: none;
      user-select: none;
      touch-action: none;
    }
    .nxlc-bar.nxlc-dragging {
      cursor: grabbing;
      border-color: rgba(56, 189, 248, 0.72) !important;
      box-shadow: 0 10px 30px rgba(0, 0, 0, 0.65);
    }
    #${OVERLAY_ID}[data-bg="box"] .nxlc-bar {
      background: rgba(16, 18, 22, 0.90);
      border: 1px solid rgba(255, 255, 255, 0.14);
      box-shadow: 0 8px 24px rgba(0, 0, 0, 0.52);
    }
    #${OVERLAY_ID}[data-bg="solid"] .nxlc-bar {
      background: #000000;
      border: 1px solid rgba(255, 255, 255, 0.24);
      box-shadow: 0 8px 24px rgba(0, 0, 0, 0.72);
    }
    #${OVERLAY_ID}[data-bg="shadow"] .nxlc-bar {
      background: transparent;
      border: 1px solid transparent;
      padding: 4px 8px;
      box-shadow: none;
      text-shadow: 0 2px 4px #000, 0 0 10px #000, 1px 1px 2px #000, -1px -1px 2px #000;
    }
    .nxlc-meta {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      min-height: 14px;
    }
    #${OVERLAY_ID}[data-bg="shadow"] .nxlc-meta {
      opacity: 0.75;
    }
    .nxlc-pill {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 9.5px;
      font-weight: 700;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      color: #7dd3fc;
    }
    .nxlc-dot {
      width: 6px;
      height: 6px;
      border-radius: 999px;
      background: #38bdf8;
      display: inline-block;
    }
    .nxlc-pill[data-engine="video-ai"] {
      color: #6ee7b7;
    }
    .nxlc-pill[data-engine="video-ai"] .nxlc-dot {
      background: #34d399;
    }
    .nxlc-pill[data-engine="device"] {
      color: #fcd34d;
    }
    .nxlc-pill[data-engine="device"] .nxlc-dot {
      background: #fbbf24;
    }
    .nxlc-grip {
      font-size: 11px;
      line-height: 1;
      letter-spacing: 1px;
      color: rgba(255, 255, 255, 0.35);
      padding-left: 6px;
    }
    .nxlc-text-wrap {
      font-weight: 500;
      line-height: 1.38;
      letter-spacing: 0.005em;
      color: #ffffff;
      word-break: break-word;
      overflow: hidden;
      display: -webkit-box;
      -webkit-box-orient: vertical;
      text-align: left;
    }
    #${OVERLAY_ID}[data-lines="2"] .nxlc-text-wrap {
      -webkit-line-clamp: 2;
      min-height: 1.38em;
    }
    #${OVERLAY_ID}[data-lines="3"] .nxlc-text-wrap {
      -webkit-line-clamp: 3;
      min-height: 1.38em;
    }
    #${OVERLAY_ID}[data-size="sm"] .nxlc-text-wrap { font-size: 14px; }
    #${OVERLAY_ID}[data-size="md"] .nxlc-text-wrap { font-size: 16.5px; }
    #${OVERLAY_ID}[data-size="lg"] .nxlc-text-wrap { font-size: 20px; }
    #${OVERLAY_ID}[data-size="xl"] .nxlc-text-wrap { font-size: 24px; }
    .nxlc-interim {
      color: rgba(203, 213, 225, 0.85);
    }
    html[data-nx-hud="on"] #${OVERLAY_ID}[data-bg="box"] .nxlc-bar {
      border-radius: 2px;
      border-color: var(--nx-c2, #22d3ee);
      background: rgba(4, 9, 18, 0.94);
    }

    /* Settings sheet */
    #${PANEL_ID} {
      position: fixed;
      inset: 0;
      z-index: 10020;
      display: flex;
      align-items: flex-end;
      justify-content: center;
      background: rgba(0, 0, 0, 0.78);
      padding: 0;
      box-sizing: border-box;
    }
    @media (min-width: 640px) {
      #${PANEL_ID} {
        align-items: center;
        padding: 16px;
      }
    }
    .nxlc-sheet {
      width: 100%;
      max-width: 460px;
      max-height: 86vh;
      overflow-y: auto;
      border-radius: 22px 22px 0 0;
      border: 1px solid rgba(255, 255, 255, 0.14);
      background: #141519;
      color: #f4f4f5;
      padding: 18px 18px calc(env(safe-area-inset-bottom, 0px) + 20px);
      display: flex;
      flex-direction: column;
      gap: 13px;
      box-sizing: border-box;
      -webkit-overflow-scrolling: touch;
    }
    @media (min-width: 640px) {
      .nxlc-sheet {
        border-radius: 20px;
        padding: 20px;
      }
    }
    html[data-nx-bg="oled"] .nxlc-sheet,
    html[data-nx-bg="oled-hc"] .nxlc-sheet {
      background: #000000;
      border-color: rgba(255, 255, 255, 0.22);
    }
    html[data-nx-hud="on"] .nxlc-sheet {
      border-radius: 2px;
      border-color: var(--nx-c2, #22d3ee);
      background: #060a14;
    }
    .nxlc-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
    }
    .nxlc-title {
      font-size: 16px;
      font-weight: 700;
      color: #ffffff;
    }
    .nxlc-close {
      min-width: 36px;
      height: 36px;
      border-radius: 999px;
      border: 1px solid rgba(255, 255, 255, 0.16);
      background: rgba(255, 255, 255, 0.06);
      color: #e4e4e7;
      font-size: 18px;
      line-height: 1;
      cursor: pointer;
    }
    .nxlc-toggle-btn {
      min-height: 44px;
      width: 100%;
      border-radius: 12px;
      border: 1px solid rgba(56, 189, 248, 0.55);
      background: rgba(56, 189, 248, 0.2);
      color: #e0f2fe;
      font-size: 14px;
      font-weight: 700;
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 8px;
    }
    .nxlc-toggle-btn[data-active="true"] {
      border-color: rgba(248, 113, 113, 0.65);
      background: rgba(239, 68, 68, 0.22);
      color: #fecaca;
    }
    .nxlc-toggle-btn:disabled {
      opacity: 0.5;
      cursor: default;
    }
    .nxlc-note {
      font-size: 11.5px;
      line-height: 1.45;
      color: #a1a1aa;
      border-radius: 10px;
      border: 1px solid rgba(255, 255, 255, 0.09);
      background: rgba(255, 255, 255, 0.04);
      padding: 9px 11px;
    }
    .nxlc-field {
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .nxlc-label {
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 0.06em;
      text-transform: uppercase;
      color: #a1a1aa;
    }
    .nxlc-select {
      width: 100%;
      min-height: 38px;
      border-radius: 10px;
      border: 1px solid rgba(255, 255, 255, 0.16);
      background: #0e1015;
      color: #f4f4f5;
      padding: 0 10px;
      font-size: 13px;
    }
    .nxlc-chips {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
    }
    .nxlc-chip {
      min-height: 34px;
      padding: 0 11px;
      border-radius: 10px;
      border: 1px solid rgba(255, 255, 255, 0.14);
      background: rgba(255, 255, 255, 0.05);
      color: #e4e4e7;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
    }
    .nxlc-chip[data-active="true"] {
      border-color: #38bdf8;
      background: rgba(56, 189, 248, 0.24);
      color: #ffffff;
    }
    .nxlc-transcript {
      max-height: 150px;
      overflow-y: auto;
      border-radius: 10px;
      border: 1px solid rgba(255, 255, 255, 0.1);
      background: rgba(0, 0, 0, 0.45);
      padding: 6px;
      display: flex;
      flex-direction: column;
      gap: 3px;
    }
    .nxlc-cue-row {
      display: flex;
      align-items: flex-start;
      gap: 8px;
      text-align: left;
      width: 100%;
      background: transparent;
      border: none;
      border-radius: 7px;
      padding: 5px 6px;
      color: #e4e4e7;
      font-size: 12px;
      line-height: 1.35;
      cursor: pointer;
    }
    .nxlc-cue-row:hover {
      background: rgba(255, 255, 255, 0.08);
    }
    .nxlc-cue-time {
      flex-shrink: 0;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 10.5px;
      color: #7dd3fc;
      padding-top: 1px;
    }
    .nxlc-actions {
      display: flex;
      gap: 8px;
    }
    .nxlc-actions button {
      flex: 1;
      min-height: 36px;
      border-radius: 10px;
      border: 1px solid rgba(255, 255, 255, 0.16);
      background: rgba(255, 255, 255, 0.06);
      color: #f4f4f5;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
    }
    .nxlc-actions button:disabled {
      opacity: 0.4;
      cursor: default;
    }
    .nxlc-inline-card {
      border-radius: 14px;
      border: 1px solid rgba(56, 189, 248, 0.28);
      background: rgba(14, 18, 28, 0.88);
      padding: 12px;
      margin-bottom: 12px;
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .nxlc-inline-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      flex-wrap: wrap;
    }
    .nxlc-inline-title {
      font-size: 13px;
      font-weight: 700;
      color: #f0f9ff;
    }
    .nxlc-inline-sub {
      font-size: 11px;
      color: #a1a1aa;
    }
    .nxlc-inline-btns {
      display: flex;
      gap: 6px;
    }
    .nxlc-inline-btn {
      min-height: 34px;
      padding: 0 11px;
      border-radius: 9px;
      border: 1px solid rgba(255, 255, 255, 0.16);
      background: rgba(255, 255, 255, 0.06);
      color: #f4f4f5;
      font-size: 11.5px;
      font-weight: 600;
      cursor: pointer;
      white-space: nowrap;
    }
    .nxlc-inline-btn[data-active="true"] {
      border-color: #38bdf8;
      background: rgba(56, 189, 248, 0.25);
      color: #ffffff;
    }
    .nxlc-perm-card {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      border-radius: 12px;
      border: 1px solid rgba(255, 255, 255, 0.12);
      background: rgba(255, 255, 255, 0.04);
      padding: 10px 12px;
    }
    .nxlc-perm-badge {
      display: inline-block;
      font-size: 10.5px;
      font-weight: 700;
      padding: 2px 8px;
      border-radius: 999px;
      border: 1px solid rgba(255, 255, 255, 0.16);
      background: rgba(255, 255, 255, 0.06);
      color: #e4e4e7;
    }
    .nxlc-perm-badge[data-state="granted"] {
      border-color: rgba(52, 211, 153, 0.45);
      background: rgba(16, 185, 129, 0.16);
      color: #6ee7b7;
    }
    .nxlc-perm-badge[data-state="denied"] {
      border-color: rgba(248, 113, 113, 0.45);
      background: rgba(239, 68, 68, 0.16);
      color: #fca5a5;
    }
    .nxlc-perm-badge[data-state="prompt"] {
      border-color: rgba(251, 191, 36, 0.45);
      background: rgba(245, 158, 11, 0.16);
      color: #fcd34d;
    }
  `;
  document.head.appendChild(st);
}

function attachOverlayDrag(root: HTMLElement, bar: HTMLDivElement): void {
  let dragging = false;
  let moved = false;
  let startY = 0;
  let startTopPx = 0;
  let pointerId: number | null = null;

  bar.addEventListener('pointerdown', (e) => {
    if (e.button !== undefined && e.button !== 0 && e.pointerType === 'mouse') return;
    dragging = true;
    moved = false;
    pointerId = e.pointerId;
    startY = e.clientY;
    startTopPx = root.getBoundingClientRect().top;
    bar.classList.add('nxlc-dragging');
    try {
      bar.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  });

  bar.addEventListener('pointermove', (e) => {
    if (!dragging || (pointerId !== null && e.pointerId !== pointerId)) return;
    const dy = e.clientY - startY;
    if (Math.abs(dy) > 4) moved = true;
    if (!moved) return;
    e.preventDefault();
    const vh = window.innerHeight || document.documentElement.clientHeight || 640;
    const pct = Math.max(6, Math.min(88, ((startTopPx + dy) / vh) * 100));
    root.dataset.customPos = 'true';
    root.style.top = `${pct.toFixed(1)}vh`;
    root.style.bottom = 'auto';
  });

  const endDrag = (e: PointerEvent) => {
    if (!dragging || (pointerId !== null && e.pointerId !== pointerId)) return;
    dragging = false;
    pointerId = null;
    bar.classList.remove('nxlc-dragging');
    try {
      bar.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    if (moved) {
      const vh = window.innerHeight || document.documentElement.clientHeight || 640;
      const pct = Math.max(6, Math.min(88, (root.getBoundingClientRect().top / vh) * 100));
      setLiveCaptionPrefs({ customTopPct: Math.round(pct * 10) / 10 });
    } else {
      // Quick tap opens caption style / transcript drawer like Windows Live Captions
      openLiveCaptionsPanel(activeOpts);
    }
  };

  bar.addEventListener('pointerup', endDrag);
  bar.addEventListener('pointercancel', endDrag);
}

function ensureOverlayNodes(): NonNullable<typeof overlayNodes> | null {
  if (typeof document === 'undefined') return null;
  injectStyles();
  if (overlayNodes && overlayNodes.root.isConnected) return overlayNodes;

  let root = document.getElementById(OVERLAY_ID);
  if (!root) {
    root = document.createElement('div');
    root.id = OVERLAY_ID;
    root.setAttribute('aria-live', 'off');
    document.body.appendChild(root);
  } else {
    root.innerHTML = '';
    root.setAttribute('aria-live', 'off');
  }

  const bar = document.createElement('div');
  bar.className = 'nxlc-bar';
  bar.setAttribute('title', 'Drag vertically to move · Tap for caption settings & transcript');

  const meta = document.createElement('div');
  meta.className = 'nxlc-meta';
  const pill = document.createElement('span');
  pill.className = 'nxlc-pill';
  const dot = document.createElement('span');
  dot.className = 'nxlc-dot';
  const badgeText = document.createTextNode('LIVE CC');
  pill.append(dot, badgeText);
  const grip = document.createElement('span');
  grip.className = 'nxlc-grip';
  grip.setAttribute('aria-hidden', 'true');
  grip.textContent = '⋮⋮';
  meta.append(pill, grip);

  const textWrap = document.createElement('div');
  textWrap.className = 'nxlc-text-wrap';
  const finalSpan = document.createElement('span');
  const gapNode = document.createTextNode(' ');
  const interimSpan = document.createElement('span');
  interimSpan.className = 'nxlc-interim';
  textWrap.append(finalSpan, gapNode, interimSpan);

  bar.append(meta, textWrap);
  root.appendChild(bar);
  attachOverlayDrag(root, bar);

  overlayNodes = { root, bar, meta, badgeText, textWrap, finalSpan, gapNode, interimSpan };
  return overlayNodes;
}

function tailText(s: string, maxChars: number): string {
  if (s.length <= maxChars) return s;
  const sliced = s.slice(-(maxChars - 1));
  const firstSpace = sliced.indexOf(' ');
  return firstSpace > 0 && firstSpace < 24 ? `…${sliced.slice(firstSpace + 1)}` : `…${sliced.trimStart()}`;
}

function updateOverlay(): void {
  const nodes = ensureOverlayNodes();
  if (!nodes) return;
  const prefs = getLiveCaptionPrefs();

  nodes.root.dataset.size = prefs.size;
  nodes.root.dataset.pos = prefs.position;
  nodes.root.dataset.bg = prefs.bg;
  nodes.root.dataset.lines = String(prefs.lines);
  if (prefs.customTopPct !== null) {
    nodes.root.dataset.customPos = 'true';
    nodes.root.style.top = `${prefs.customTopPct}vh`;
    nodes.root.style.bottom = 'auto';
  } else {
    nodes.root.dataset.customPos = 'false';
    nodes.root.style.top = '';
    nodes.root.style.bottom = '';
  }

  const pillEl = nodes.meta.querySelector('.nxlc-pill') as HTMLElement | null;
  if (pillEl) pillEl.dataset.engine = activeEngine;
  const label = getEngineLabel(activeEngine);
  if (nodes.badgeText.nodeValue !== label) nodes.badgeText.nodeValue = label;

  if (!isDesiredOn || (isStarting && activeEngine === 'none')) {
    nodes.root.dataset.visible = 'false';
    return;
  }

  nodes.root.dataset.visible = 'true';

  const maxFinalChars = prefs.lines === 3 ? 190 : 125;
  const combinedFinal = rollingFinalLines.join(' ').trim();
  const combinedInterim = lastInterimText.trim();

  if (!combinedFinal && !combinedInterim) {
    const st = lastStatusText || 'Ready to caption…';
    if (nodes.finalSpan.textContent !== '') nodes.finalSpan.textContent = '';
    if (nodes.gapNode.nodeValue !== '') nodes.gapNode.nodeValue = '';
    if (nodes.interimSpan.textContent !== st) nodes.interimSpan.textContent = st;
    return;
  }

  const showFinal = combinedFinal ? tailText(combinedFinal, Math.max(40, maxFinalChars - Math.min(combinedInterim.length, 65))) : '';
  const showInterim = combinedInterim ? tailText(combinedInterim, 110) : '';

  if (nodes.finalSpan.textContent !== showFinal) nodes.finalSpan.textContent = showFinal;
  const wantGap = showFinal.length > 0 && showInterim.length > 0;
  if (nodes.gapNode.nodeValue !== (wantGap ? ' ' : '')) nodes.gapNode.nodeValue = wantGap ? ' ' : '';
  if (nodes.interimSpan.textContent !== showInterim) nodes.interimSpan.textContent = showInterim;
}

function clearRestartTimer(): void {
  if (restartTimer !== null) {
    window.clearTimeout(restartTimer);
    restartTimer = null;
  }
}

function scheduleFadeClear(): void {
  if (clearFadeTimer !== null) window.clearTimeout(clearFadeTimer);
  // Windows 11 Live Captions holds the last line comfortably so you can finish reading
  clearFadeTimer = window.setTimeout(() => {
    rollingFinalLines = [];
    lastInterimText = '';
    if (isDesiredOn) {
      lastStatusText = activeEngine === 'video-ai' ? 'Listening to video audio…' : 'Listening…';
      updateOverlay();
    }
  }, 5500);
}

function handleRecognizedPhrase(txtRaw: string, isFinal: boolean): void {
  const txt = String(txtRaw || '').replace(/\s+/g, ' ').trim();
  if (!txt) return;
  if (isFinal) {
    sessionFinalCount++;
    const nowSec = getCurrentVideoTime();
    const cueStart = activeCueStartSec !== null ? activeCueStartSec : Math.max(0, nowSec - 1.8);
    // Avoid exact back-to-back duplicates when recognition restarts
    const prevCue = cues[cues.length - 1];
    if (!prevCue || prevCue.text.toLowerCase() !== txt.toLowerCase() || nowSec - prevCue.endSec > 1.5) {
      cues.push({
        startSec: cueStart,
        endSec: Math.max(cueStart + 0.8, nowSec),
        text: txt,
      });
      if (cues.length > 5000) cues = cues.slice(-5000);
      rollingFinalLines.push(txt);
      if (rollingFinalLines.length > 4) rollingFinalLines = rollingFinalLines.slice(-4);
    }
    activeCueStartSec = null;
    lastInterimText = '';
    scheduleFadeClear();
    updateOverlay();
    emitState();
  } else {
    if (activeCueStartSec === null) {
      activeCueStartSec = getCurrentVideoTime();
    }
    if (clearFadeTimer !== null) {
      window.clearTimeout(clearFadeTimer);
      clearFadeTimer = null;
    }
    lastInterimText = txt;
    updateOverlay();
  }
}

// =========================================================================
//  AI Live Transcription Engine (Direct Video Audio OR Mic -> Gemini Live)
// =========================================================================

function downsampleToInt16Pcm(input: Float32Array, inputSampleRate: number, targetRate = 16000): ArrayBuffer {
  if (targetRate === inputSampleRate) {
    const out = new Int16Array(input.length);
    for (let i = 0; i < input.length; i++) {
      const s = Math.max(-1, Math.min(1, input[i]));
      out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
    return out.buffer;
  }
  const ratio = inputSampleRate / targetRate;
  const outLen = Math.max(1, Math.floor(input.length / ratio));
  const out = new Int16Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const idx = i * ratio;
    const lo = Math.floor(idx);
    const hi = Math.min(input.length - 1, lo + 1);
    const frac = idx - lo;
    const sample = input[lo] * (1 - frac) + input[hi] * frac;
    const s = Math.max(-1, Math.min(1, sample));
    out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  return out.buffer;
}

function stopAiLiveSession(): void {
  aiReady = false;
  if (aiPingTimer !== null) {
    window.clearInterval(aiPingTimer);
    aiPingTimer = null;
  }
  if (aiSharedTapNode && aiProcessorNode) {
    try {
      aiSharedTapNode.disconnect(aiProcessorNode);
    } catch {
      // ignore if already disconnected
    }
  }
  aiSharedTapNode = null;
  if (aiProcessorNode) {
    try {
      aiProcessorNode.onaudioprocess = null;
      aiProcessorNode.disconnect();
    } catch {
      // ignore
    }
    aiProcessorNode = null;
  }
  if (aiSourceNode) {
    try {
      aiSourceNode.disconnect();
    } catch {
      // ignore
    }
    aiSourceNode = null;
  }
  if (aiSilentGain) {
    try {
      aiSilentGain.disconnect();
    } catch {
      // ignore
    }
    aiSilentGain = null;
  }
  if (aiAudioCtx) {
    if (aiOwnsAudioCtx) {
      try {
        void aiAudioCtx.close();
      } catch {
        // ignore
      }
    }
    aiAudioCtx = null;
  }
  aiOwnsAudioCtx = true;
  if (aiCapturedStream && aiStopStreamTracks) {
    try {
      aiCapturedStream.getTracks().forEach((t) => t.stop());
    } catch {
      // ignore
    }
  }
  aiCapturedStream = null;
  aiStopStreamTracks = false;
  if (aiWs) {
    const ws = aiWs;
    aiWs = null;
    try {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'stop' }));
      }
      ws.close();
    } catch {
      // ignore
    }
  }
}

function getTapApi(): VideoAudioTapApi | null {
  if (typeof window === 'undefined') return null;
  return (window as unknown as { __NX_VIDEO_AUDIO_TAP__?: VideoAudioTapApi }).__NX_VIDEO_AUDIO_TAP__ || null;
}

function isSameOriginOrCorsVideo(video: HTMLVideoElement | null): boolean {
  if (!video) return false;
  const src = String(video.currentSrc || video.src || '').trim();
  if (!src) return true;
  if (/^(blob:|data:|file:)/i.test(src)) return true;
  if (video.crossOrigin === 'anonymous' || video.crossOrigin === 'use-credentials') return true;
  try {
    return new URL(src, window.location.href).origin === window.location.origin;
  } catch {
    return false;
  }
}

async function acquireVideoAudioSource(): Promise<CapturedVideoAudioSource | null> {
  const video = getActiveVideoElement() as CaptureableVideoElement | null;
  const tapApi = getTapApi();

  // 1) If software MKV audio (E-AC3 / DTS) or WebAudio EQ is active, tap that AudioNode directly
  const existingTap = tapApi?.getTap?.(false);
  if (existingTap?.ctx && existingTap?.node && (existingTap.swAudio || video?.muted)) {
    return { kind: 'node', ctx: existingTap.ctx, node: existingTap.node };
  }

  // 2) Non-intrusive captureStream() from playing <video> (zero disruption, works with headphones)
  if (video) {
    try {
      const fn = video.captureStream || video.mozCaptureStream || video.webkitCaptureStream;
      if (typeof fn === 'function') {
        const raw = fn.call(video);
        if (raw) {
          let audioTracks = raw.getAudioTracks().filter((t) => t.readyState !== 'ended');
          if (audioTracks.length === 0 && !video.paused) {
            await new Promise<void>((resolve) => {
              let done = false;
              const finish = () => {
                if (done) return;
                done = true;
                raw.removeEventListener?.('addtrack', onAdd);
                window.clearTimeout(timer);
                resolve();
              };
              const onAdd = () => finish();
              const timer = window.setTimeout(finish, 350);
              raw.addEventListener?.('addtrack', onAdd);
            });
            audioTracks = raw.getAudioTracks().filter((t) => t.readyState !== 'ended');
          }
          if (audioTracks.length > 0) {
            return { kind: 'stream', stream: new MediaStream(audioTracks), stopOnCleanup: false };
          }
        }
      }
    } catch {
      // fall through to WebAudio tap
    }
  }

  // 3) Fallback: passive WebAudio node tap on player output (routes sound normally to headphones too)
  if (existingTap?.ctx && existingTap?.node) {
    return { kind: 'node', ctx: existingTap.ctx, node: existingTap.node };
  }
  if (tapApi && typeof tapApi.getTap === 'function' && isSameOriginOrCorsVideo(video)) {
    const ensured = tapApi.getTap(true);
    if (ensured?.ctx && ensured?.node) {
      return { kind: 'node', ctx: ensured.ctx, node: ensured.node };
    }
  }

  return null;
}

async function startAiLiveSession(
  mode: 'video-ai' | 'mic-ai',
  allowFallbackToDevice: boolean,
): Promise<boolean> {
  const prefs = getLiveCaptionPrefs();
  const wsUrl = resolveLiveCaptionsWsUrl(prefs.lang);
  if (!wsUrl) return false;

  let captured: CapturedVideoAudioSource | null = null;
  if (mode === 'video-ai') {
    captured = await acquireVideoAudioSource();
    if (!captured) {
      return false;
    }
  } else {
    if (voicePermCache !== 'granted') {
      const req = await requestVoicePermission({ onToast: activeOpts.onToast });
      if (!req.granted) {
        if (!allowFallbackToDevice) {
          lastStatusText = req.state === 'denied' ? 'Microphone permission blocked' : 'Allow voice permission to start';
        }
        return false;
      }
    }
    let micStream: MediaStream | null = null;
    let lastMicErr: unknown = null;
    try {
      micStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
    } catch (err) {
      lastMicErr = err;
      const errName = String((err as { name?: string })?.name || '');
      if (
        errName === 'OverconstrainedError' ||
        errName === 'TypeError' ||
        errName === 'NotReadableError' ||
        errName === 'AbortError'
      ) {
        try {
          micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
          lastMicErr = null;
        } catch (err2) {
          lastMicErr = err2;
        }
      }
    }
    if (!micStream) {
      const errName = String((lastMicErr as { name?: string })?.name || '');
      const hasNative = Boolean(getVoicePlugin());
      const nativeStatus = hasNative ? await checkVoicePermission() : null;
      if (nativeStatus === 'granted') {
        if (!allowFallbackToDevice) {
          lastStatusText = 'WebView mic capture unavailable — use Video Audio (headphones OK) or Offline Mic';
          activeOpts.onToast?.(lastStatusText);
        }
        return false;
      }
      if (
        errName === 'NotAllowedError' ||
        errName === 'PermissionDeniedError' ||
        errName === 'SecurityError'
      ) {
        setCachedVoicePerm('denied');
        lastStatusText = 'Microphone permission blocked';
        if (!allowFallbackToDevice) activeOpts.onToast?.(lastStatusText);
      } else if (errName === 'NotFoundError' || errName === 'DevicesNotFoundError') {
        lastStatusText = 'No microphone detected on this device';
        if (!allowFallbackToDevice) activeOpts.onToast?.(lastStatusText);
      } else if (!allowFallbackToDevice) {
        lastStatusText = 'Could not open microphone for AI captions';
        activeOpts.onToast?.(lastStatusText);
      }
      return false;
    }
    captured = { kind: 'stream', stream: micStream, stopOnCleanup: true };
  }

  stopAiLiveSession();
  if (captured.kind === 'stream') {
    aiCapturedStream = captured.stream;
    aiStopStreamTracks = captured.stopOnCleanup;
    aiOwnsAudioCtx = true;
  } else {
    aiCapturedStream = null;
    aiStopStreamTracks = false;
    aiOwnsAudioCtx = false;
    aiAudioCtx = captured.ctx;
    aiSharedTapNode = captured.node;
  }
  isStarting = false;
  activeEngine = mode;
  lastStatusText = mode === 'video-ai' ? 'Connecting video audio…' : 'Connecting AI captions…';
  updateOverlay();
  emitState();

  return new Promise<boolean>((resolve) => {
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      resolve(ok);
    };

    let ws: WebSocket;
    try {
      ws = new WebSocket(wsUrl);
      ws.binaryType = 'arraybuffer';
    } catch {
      stopAiLiveSession();
      finish(false);
      return;
    }
    aiWs = ws;

    const connectTimeout = window.setTimeout(() => {
      if (!aiReady && aiWs === ws) {
        stopAiLiveSession();
        finish(false);
      }
    }, 8000);

    const startAudioPump = () => {
      try {
        let ctx: AudioContext | null = null;
        let inputNode: AudioNode | null = null;

        if (captured?.kind === 'node') {
          ctx = captured.ctx;
          inputNode = captured.node;
          aiAudioCtx = ctx;
          aiOwnsAudioCtx = false;
          aiSharedTapNode = inputNode;
        } else {
          const AudioCtxCtor =
            window.AudioContext ||
            (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
          if (!AudioCtxCtor || !aiCapturedStream) {
            stopAiLiveSession();
            finish(false);
            return;
          }
          ctx = new AudioCtxCtor();
          aiAudioCtx = ctx;
          aiOwnsAudioCtx = true;
          const src = ctx.createMediaStreamSource(aiCapturedStream);
          aiSourceNode = src;
          inputNode = src;
        }

        if (ctx.state === 'suspended') {
          void ctx.resume().catch(() => {});
        }

        // 2048 frames = ~42ms @ 48kHz -> responsive live words with low CPU overhead
        const proc = ctx.createScriptProcessor(2048, 1, 1);
        aiProcessorNode = proc;
        const silent = ctx.createGain();
        silent.gain.value = 0;
        aiSilentGain = silent;

        proc.onaudioprocess = (ev) => {
          if (!isDesiredOn || !aiReady || !aiWs || aiWs.readyState !== WebSocket.OPEN) return;
          const ch = ev.inputBuffer.getChannelData(0);
          if (!ch || ch.length === 0) return;
          // Skip near-silent chunks to save quota and bandwidth (keep threshold low for soft headphone volume)
          let energy = 0;
          for (let i = 0; i < ch.length; i += 8) {
            energy += Math.abs(ch[i]);
          }
          if (energy / (ch.length / 8) < 0.0002) return;
          const pcm = downsampleToInt16Pcm(ch, ctx!.sampleRate, 16000);
          try {
            aiWs.send(pcm);
          } catch {
            // ignore send race
          }
        };

        inputNode.connect(proc);
        proc.connect(silent);
        silent.connect(ctx.destination);

        aiPingTimer = window.setInterval(() => {
          if (aiWs && aiWs.readyState === WebSocket.OPEN) {
            try {
              aiWs.send(JSON.stringify({ type: 'ping' }));
            } catch {
              // ignore
            }
          }
        }, 20_000);
      } catch {
        stopAiLiveSession();
        finish(false);
      }
    };

    ws.onmessage = (ev) => {
      if (aiWs !== ws || !isDesiredOn) return;
      try {
        const msg = JSON.parse(String(ev.data || '{}')) as {
          type?: string;
          text?: string;
          message?: string;
          code?: string;
        };
        if (msg.type === 'ready') {
          window.clearTimeout(connectTimeout);
          aiReady = true;
          isListening = true;
          consecutiveErrors = 0;
          lastStatusText = mode === 'video-ai' ? 'Listening to video audio…' : 'Listening…';
          startAudioPump();
          updateOverlay();
          emitState();
          finish(true);
          return;
        }
        if (msg.type === 'interim' && msg.text) {
          handleRecognizedPhrase(msg.text, false);
          return;
        }
        if (msg.type === 'final' && msg.text) {
          handleRecognizedPhrase(msg.text, true);
          return;
        }
        if (msg.type === 'error') {
          window.clearTimeout(connectTimeout);
          const errMsg = msg.message || 'Live AI caption connection dropped.';
          stopAiLiveSession();
          if (!settled) {
            activeOpts.onToast?.(errMsg);
            finish(false);
            return;
          }
          if (isDesiredOn && allowFallbackToDevice && !getActiveVideoElement() && (getSpeechCtor() || hasNativeAndroidSpeech())) {
            activeOpts.onToast?.(errMsg);
            void fallbackToDeviceSpeech();
          } else {
            isDesiredOn = false;
            isStarting = false;
            isListening = false;
            activeEngine = 'none';
            lastStatusText = errMsg;
            activeOpts.onToast?.(errMsg);
            updateOverlay();
            emitState();
          }
        }
      } catch {
        // ignore malformed message
      }
    };

    ws.onerror = () => {
      window.clearTimeout(connectTimeout);
      if (aiWs !== ws) return;
      stopAiLiveSession();
      if (!settled) {
        finish(false);
      } else if (isDesiredOn && allowFallbackToDevice && !getActiveVideoElement()) {
        void fallbackToDeviceSpeech();
      }
    };

    ws.onclose = () => {
      window.clearTimeout(connectTimeout);
      if (aiWs !== ws) return;
      const wasReady = aiReady;
      stopAiLiveSession();
      if (!settled) {
        finish(false);
        return;
      }
      if (isDesiredOn && wasReady) {
        isListening = false;
        if (allowFallbackToDevice && !getActiveVideoElement() && (getSpeechCtor() || hasNativeAndroidSpeech())) {
          void fallbackToDeviceSpeech();
        } else {
          isDesiredOn = false;
          isStarting = false;
          activeEngine = 'none';
          lastStatusText = 'Live CC disconnected';
          updateOverlay();
          emitState();
        }
      }
    };
  });
}

// =========================================================================
//  Device / Native SpeechRecognition Fallback (Offline, Zero Quota)
// =========================================================================

function destroyRecognitionInstance(): void {
  if (!recognition) return;
  try {
    recognition.onstart = null;
    recognition.onresult = null;
    recognition.onerror = null;
    recognition.onend = null;
    recognition.stop();
  } catch {
    try {
      recognition.abort();
    } catch {
      // ignore
    }
  }
  recognition = null;
  isListening = false;
}

async function clearNativeSpeechListeners(): Promise<void> {
  const old = nativeSpeechListeners;
  nativeSpeechListeners = [];
  for (const h of old) {
    try {
      h?.remove?.();
    } catch {
      // ignore
    }
  }
}

async function stopNativeSpeechSession(): Promise<void> {
  usingNativeSpeech = false;
  await clearNativeSpeechListeners();
  const plugin = getVoicePlugin();
  if (plugin && typeof plugin.stopNativeSpeech === 'function') {
    try {
      await plugin.stopNativeSpeech();
    } catch {
      // ignore
    }
  }
}

async function fallbackToDeviceSpeech(): Promise<boolean> {
  if (!isDesiredOn) return false;
  if (voicePermCache !== 'granted') {
    const req = await requestVoicePermission({ onToast: activeOpts.onToast });
    if (!req.granted) {
      isDesiredOn = false;
      isStarting = false;
      isListening = false;
      activeEngine = 'none';
      lastStatusText = req.state === 'denied' ? 'Microphone permission blocked' : 'Allow voice permission to start';
      updateOverlay();
      emitState();
      return false;
    }
  }
  isStarting = false;
  activeEngine = 'device';
  if (hasNativeAndroidSpeech()) {
    await beginNativeSpeechSession();
  } else {
    beginRecognitionSession();
  }
  return isDesiredOn;
}

async function beginNativeSpeechSession(): Promise<void> {
  const plugin = getVoicePlugin();
  if (!plugin || typeof plugin.startNativeSpeech !== 'function') {
    isDesiredOn = false;
    isListening = false;
    activeEngine = 'none';
    lastStatusText = 'Live Captions not supported here';
    updateOverlay();
    emitState();
    return;
  }

  destroyRecognitionInstance();
  await clearNativeSpeechListeners();
  usingNativeSpeech = true;
  activeEngine = 'device';

  if (typeof plugin.addListener === 'function') {
    try {
      const h1 = await Promise.resolve(
        plugin.addListener('liveCaptionResult', (ev) => {
          if (!isDesiredOn) return;
          const text = typeof ev?.text === 'string' ? ev.text : '';
          const isFinal = Boolean(ev?.isFinal);
          handleRecognizedPhrase(text, isFinal);
        }),
      );
      if (h1) nativeSpeechListeners.push(h1);

      const h2 = await Promise.resolve(
        plugin.addListener('liveCaptionError', (ev) => {
          const err = String(ev?.error || '');
          if (err === 'speech-service-not-allowed') {
            isDesiredOn = false;
            isStarting = false;
            isListening = false;
            activeEngine = 'none';
            lastStatusText = 'Google / Speech Services mic is blocked — allow it in phone Settings';
            activeOpts.onToast?.(lastStatusText);
            void stopNativeSpeechSession();
            updateOverlay();
            emitState();
            return;
          }
          if (err === 'not-allowed') {
            void checkVoicePermission().then((st) => {
              if (st !== 'granted') {
                setCachedVoicePerm('denied');
                lastStatusText = 'Microphone permission denied';
              } else {
                lastStatusText = 'Google / Speech Services mic is blocked — allow it in phone Settings';
              }
              isDesiredOn = false;
              isStarting = false;
              isListening = false;
              activeEngine = 'none';
              activeOpts.onToast?.(lastStatusText);
              void stopNativeSpeechSession();
              updateOverlay();
              emitState();
            });
            return;
          }
          if (err === 'not-available') {
            isDesiredOn = false;
            isStarting = false;
            isListening = false;
            activeEngine = 'none';
            lastStatusText = 'Speech recognition service unavailable on device';
            activeOpts.onToast?.('Enable Google / Android Speech Services for offline captions');
            void stopNativeSpeechSession();
            updateOverlay();
            emitState();
            return;
          }
          isDesiredOn = false;
          isStarting = false;
          isListening = false;
          activeEngine = 'none';
          lastStatusText = 'Live CC paused (speech service error)';
          activeOpts.onToast?.(lastStatusText);
          void stopNativeSpeechSession();
          updateOverlay();
          emitState();
        }),
      );
      if (h2) nativeSpeechListeners.push(h2);
    } catch {
      // ignore
    }
  }

  try {
    const prefs = getLiveCaptionPrefs();
    const res = await plugin.startNativeSpeech({ lang: prefs.lang || 'auto' });
    if (res?.started) {
      isStarting = false;
      isListening = true;
      consecutiveErrors = 0;
      lastStatusText = 'Listening (offline device)…';
      updateOverlay();
      emitState();
      return;
    }
    const reason = String(res?.reason || '');
    if (reason === 'not-allowed') {
      const st = await checkVoicePermission();
      if (st !== 'granted') {
        setCachedVoicePerm('denied');
        lastStatusText = 'Microphone permission denied';
      } else {
        lastStatusText = 'Google / Speech Services mic is blocked — allow it in phone Settings';
      }
    } else if (reason === 'not-available') {
      lastStatusText = 'Android Speech Service not available on this device';
    } else {
      lastStatusText = 'Could not start Live Captions';
    }
    isDesiredOn = false;
    isListening = false;
    activeEngine = 'none';
    activeOpts.onToast?.(lastStatusText);
    await clearNativeSpeechListeners();
    usingNativeSpeech = false;
    updateOverlay();
    emitState();
  } catch {
    isDesiredOn = false;
    isListening = false;
    activeEngine = 'none';
    usingNativeSpeech = false;
    lastStatusText = 'Could not start Live Captions';
    activeOpts.onToast?.(lastStatusText);
    updateOverlay();
    emitState();
  }
}

function restartRecognitionSoon(delayMs = 250, forceReset = false): void {
  clearRestartTimer();
  if (!isDesiredOn || activeEngine !== 'device') return;
  if (usingNativeSpeech) {
    restartTimer = window.setTimeout(() => {
      restartTimer = null;
      if (isDesiredOn && activeEngine === 'device') {
        void stopNativeSpeechSession().then(() => {
          if (isDesiredOn && activeEngine === 'device') void beginNativeSpeechSession();
        });
      }
    }, delayMs);
    return;
  }
  if (forceReset) destroyRecognitionInstance();
  restartTimer = window.setTimeout(() => {
    restartTimer = null;
    if (isDesiredOn && activeEngine === 'device') beginRecognitionSession();
  }, delayMs);
}

function beginRecognitionSession(): void {
  const Ctor = getSpeechCtor();
  if (!Ctor) {
    isDesiredOn = false;
    activeEngine = 'none';
    lastStatusText = 'Offline speech captions not supported here';
    activeOpts.onToast?.(lastStatusText);
    updateOverlay();
    emitState();
    return;
  }

  destroyRecognitionInstance();
  activeEngine = 'device';

  try {
    const rec = new Ctor();
    const prefs = getLiveCaptionPrefs();
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    if (prefs.lang && prefs.lang !== 'auto') {
      rec.lang = prefs.lang;
    } else if (typeof navigator !== 'undefined' && navigator.language) {
      rec.lang = navigator.language;
    }

    rec.onstart = () => {
      isListening = true;
      consecutiveErrors = 0;
      sessionFinalCount = 0;
      lastStatusText = 'Listening (device speech)…';
      updateOverlay();
      emitState();
    };

    rec.onresult = (ev) => {
      const startIdx = typeof ev.resultIndex === 'number' ? ev.resultIndex : 0;
      let interim = '';
      let gotFinal = false;
      for (let i = startIdx; i < ev.results.length; i++) {
        const res = ev.results[i];
        const txt = String(res?.[0]?.transcript || '').trim();
        if (!txt) continue;
        if (res.isFinal) {
          gotFinal = true;
          handleRecognizedPhrase(txt, true);
        } else {
          interim = interim ? `${interim} ${txt}` : txt;
        }
      }
      if (interim) {
        handleRecognizedPhrase(interim, false);
      }
      if (gotFinal && (sessionFinalCount >= 20 || ev.results.length > 35)) {
        restartRecognitionSoon(40, true);
      }
    };

    rec.onerror = (ev) => {
      const err = String(ev?.error || '');
      if (err === 'no-speech' || err === 'aborted') return;
      if (err === 'not-allowed' || err === 'service-not-allowed' || err === 'audio-capture') {
        const finalizeErr = (statusMsg: string) => {
          isDesiredOn = false;
          isStarting = false;
          isListening = false;
          activeEngine = 'none';
          lastStatusText = statusMsg;
          activeOpts.onToast?.(lastStatusText);
          destroyRecognitionInstance();
          updateOverlay();
          emitState();
        };
        if (err === 'audio-capture') {
          finalizeErr('No microphone found');
          return;
        }
        if (getVoicePlugin()) {
          void checkVoicePermission().then((st) => {
            if (st !== 'granted') {
              setCachedVoicePerm('denied');
              finalizeErr('Microphone permission denied');
            } else {
              finalizeErr('Speech service blocked mic — check phone Settings');
            }
          });
          return;
        }
        setCachedVoicePerm('denied');
        finalizeErr('Microphone permission denied');
        return;
      }
      consecutiveErrors++;
      if (consecutiveErrors >= 5) {
        isDesiredOn = false;
        isListening = false;
        activeEngine = 'none';
        lastStatusText = 'Live CC paused (connection error)';
        activeOpts.onToast?.('Live Captions stopped due to speech service error');
        destroyRecognitionInstance();
        updateOverlay();
        emitState();
      }
    };

    rec.onend = () => {
      isListening = false;
      recognition = null;
      if (isDesiredOn && activeEngine === 'device') {
        const delay = consecutiveErrors > 0 ? Math.min(2000, 300 * consecutiveErrors) : 40;
        restartRecognitionSoon(delay, false);
      } else {
        updateOverlay();
        emitState();
      }
    };

    recognition = rec;
    rec.start();
  } catch {
    consecutiveErrors++;
    if (consecutiveErrors < 4 && isDesiredOn) {
      restartRecognitionSoon(600, true);
    } else {
      isDesiredOn = false;
      activeEngine = 'none';
      lastStatusText = 'Could not start Live Captions';
      activeOpts.onToast?.(lastStatusText);
      updateOverlay();
      emitState();
    }
  }
}

// =========================================================================
//  Public Start / Stop / Toggle API
// =========================================================================

export async function startLiveCaptions(opts: LiveCaptionOptions = {}): Promise<boolean> {
  activeOpts = { ...activeOpts, ...opts };
  if (!isLiveCaptionsSupported()) {
    activeOpts.onToast?.('Live Captions are not supported in this browser/WebView');
    emitState();
    return false;
  }

  // Stop any previous session cleanly before switching engines
  stopAiLiveSession();
  destroyRecognitionInstance();
  clearRestartTimer();
  if (usingNativeSpeech) {
    await stopNativeSpeechSession();
  }

  injectStyles();
  isDesiredOn = true;
  isStarting = true;
  activeEngine = 'none';
  consecutiveErrors = 0;
  lastStatusText = '';
  updateOverlay();
  emitState();

  const prefs = getLiveCaptionPrefs();

  // Explicit Device Offline mode
  if (prefs.source === 'device') {
    const ok = await fallbackToDeviceSpeech();
    if (ok) activeOpts.onToast?.('Live Captions On (offline device voice)');
    return ok;
  }

  const aiAvailable = await checkAiLiveCaptionsAvailable();
  const videoEl = getActiveVideoElement();

  // 1) Try Direct Video Audio -> Gemini Live (internal player audio: works with headphones, zero mic, zero interruption)
  if (aiAvailable && (prefs.source === 'auto' || prefs.source === 'video-ai')) {
    if (canCaptureVideoAudio(videoEl)) {
      const ok = await startAiLiveSession('video-ai', false);
      if (ok) {
        activeOpts.onToast?.('Live Captions On · Video Audio (Headphones OK, No Mic)');
        return true;
      }
      if (prefs.source === 'video-ai' || videoEl) {
        isDesiredOn = false;
        isStarting = false;
        activeEngine = 'none';
        lastStatusText = 'Could not tap internal video audio — make sure video is playing with sound, or pick Mic in Options.';
        activeOpts.onToast?.(lastStatusText);
        updateOverlay();
        emitState();
        return false;
      }
    } else if (prefs.source === 'video-ai' || videoEl) {
      isDesiredOn = false;
      isStarting = false;
      activeEngine = 'none';
      lastStatusText = 'Direct video audio capture not supported on this video — pick Mic in Options.';
      activeOpts.onToast?.(lastStatusText);
      updateOverlay();
      emitState();
      return false;
    }
  }

  // Never hijack microphone or noisy Android SpeechRecognizer automatically while a video is open!
  if ((prefs.source === 'auto' || prefs.source === 'video-ai') && videoEl) {
    isDesiredOn = false;
    isStarting = false;
    isListening = false;
    activeEngine = 'none';
    lastStatusText = !aiAvailable
      ? 'Live AI server unreachable — connect live server URL for Video Audio captions (mic skipped so headphones & video keep working).'
      : 'Could not start internal video audio captions.';
    activeOpts.onToast?.(lastStatusText);
    updateOverlay();
    emitState();
    return false;
  }

  // 2) Mic -> Gemini Live (only when user explicitly picked Mic · AI, or no video player is active)
  if (aiAvailable && (prefs.source === 'auto' || prefs.source === 'mic-ai')) {
    const ok = await startAiLiveSession('mic-ai', prefs.source === 'auto');
    if (ok) {
      activeOpts.onToast?.('Live Captions On · AI Mic');
      return true;
    }
    if (prefs.source === 'mic-ai') {
      isDesiredOn = false;
      isStarting = false;
      activeEngine = 'none';
      if (!lastStatusText || lastStatusText.startsWith('Starting')) {
        lastStatusText = 'Could not connect AI Live Captions.';
      }
      updateOverlay();
      emitState();
      return false;
    }
  }

  // 3) Seamless offline fallback to Device Speech (only when explicitly in Device mode or no video active)
  if (hasNativeAndroidSpeech() || getSpeechCtor()) {
    const ok = await fallbackToDeviceSpeech();
    if (ok) {
      activeOpts.onToast?.(
        aiAvailable ? 'Live Captions On (device speech)' : 'Live Captions On (offline device speech)',
      );
    }
    return ok;
  }

  isDesiredOn = false;
  isStarting = false;
  isListening = false;
  activeEngine = 'none';
  lastStatusText = 'Live AI captions server unreachable and offline speech is unavailable.';
  activeOpts.onToast?.(lastStatusText);
  updateOverlay();
  emitState();
  return false;
}

export function stopLiveCaptions(silent = false): void {
  const wasOn = isDesiredOn || isListening;
  isDesiredOn = false;
  isStarting = false;
  isListening = false;
  activeEngine = 'none';
  clearRestartTimer();
  if (clearFadeTimer !== null) {
    window.clearTimeout(clearFadeTimer);
    clearFadeTimer = null;
  }
  stopAiLiveSession();
  destroyRecognitionInstance();
  if (usingNativeSpeech || hasNativeAndroidSpeech()) {
    void stopNativeSpeechSession();
  }
  rollingFinalLines = [];
  lastInterimText = '';
  activeCueStartSec = null;
  updateOverlay();
  emitState();
  if (wasOn && !silent) {
    activeOpts.onToast?.('Live Captions Off');
  }
}

export async function toggleLiveCaptions(opts: LiveCaptionOptions = {}): Promise<boolean> {
  if (opts && Object.keys(opts).length > 0) {
    activeOpts = { ...activeOpts, ...opts };
  }
  if (isDesiredOn) {
    stopLiveCaptions();
    return false;
  }
  return startLiveCaptions(opts);
}

// =========================================================================
//  Settings Sheet & Live Transcript Drawer
// =========================================================================

export function closeLiveCaptionsPanel(): void {
  const el = document.getElementById(PANEL_ID);
  if (el) el.remove();
}

export function openLiveCaptionsPanel(opts: LiveCaptionOptions = {}): void {
  if (opts && Object.keys(opts).length > 0) {
    activeOpts = { ...activeOpts, ...opts };
  }
  injectStyles();
  closeLiveCaptionsPanel();

  const backdrop = document.createElement('div');
  backdrop.id = PANEL_ID;
  backdrop.setAttribute('role', 'dialog');
  backdrop.setAttribute('aria-modal', 'true');
  backdrop.setAttribute('aria-label', 'Live Captions');
  backdrop.onclick = (e) => {
    if (e.target === backdrop) closeLiveCaptionsPanel();
  };

  const sheet = document.createElement('div');
  sheet.className = 'nxlc-sheet';

  const renderSheet = () => {
    const prefs = getLiveCaptionPrefs();
    const supported = isLiveCaptionsSupported();
    sheet.innerHTML = '';

    const head = document.createElement('div');
    head.className = 'nxlc-head';
    const title = document.createElement('div');
    title.className = 'nxlc-title';
    title.textContent = isDesiredOn
      ? `Live Captions · ${getEngineLabel(activeEngine)}`
      : 'Live Captions (CC)';
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'nxlc-close';
    closeBtn.setAttribute('aria-label', 'Close Live Captions');
    closeBtn.textContent = '×';
    closeBtn.onclick = () => closeLiveCaptionsPanel();
    head.append(title, closeBtn);
    sheet.appendChild(head);

    const toggleBtn = document.createElement('button');
    toggleBtn.type = 'button';
    toggleBtn.className = 'nxlc-toggle-btn';
    toggleBtn.dataset.active = String(isDesiredOn);
    toggleBtn.disabled = !supported;
    toggleBtn.textContent = !supported
      ? 'Not supported in this browser / WebView'
      : isDesiredOn
        ? 'Stop Live Captions'
        : 'Start Live Captions';
    toggleBtn.onclick = () => {
      void toggleLiveCaptions().then(() => renderSheet());
    };
    sheet.appendChild(toggleBtn);

    const note = document.createElement('div');
    note.className = 'nxlc-note';
    note.textContent =
      'Auto mode captures internal video audio directly (works even with headphones / audífonos, zero mic, never interrupts videos). Switch to Mic only if you want room audio.';
    sheet.appendChild(note);

    // Engine / Audio Source selector
    const srcField = document.createElement('div');
    srcField.className = 'nxlc-field';
    const srcLbl = document.createElement('div');
    srcLbl.className = 'nxlc-label';
    srcLbl.textContent = 'Caption Engine & Source';
    const srcChips = document.createElement('div');
    srcChips.className = 'nxlc-chips';
    for (const [val, label] of [
      ['auto', 'Auto (Video Audio · No Mic)'],
      ['video-ai', 'Video Audio · AI'],
      ['mic-ai', 'Mic · AI (Room)'],
      ['device', 'Mic · Offline'],
    ] as const) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'nxlc-chip';
      b.dataset.active = String(prefs.source === val);
      b.textContent = label;
      b.onclick = () => {
        setLiveCaptionPrefs({ source: val });
        renderSheet();
      };
      srcChips.appendChild(b);
    }
    srcField.append(srcLbl, srcChips);
    sheet.appendChild(srcField);

    // Language
    const langField = document.createElement('div');
    langField.className = 'nxlc-field';
    const langLbl = document.createElement('label');
    langLbl.className = 'nxlc-label';
    langLbl.textContent = 'Language';
    const sel = document.createElement('select');
    sel.className = 'nxlc-select';
    for (const opt of LANG_OPTIONS) {
      const o = document.createElement('option');
      o.value = opt.code;
      o.textContent = opt.label;
      if (prefs.lang === opt.code) o.selected = true;
      sel.appendChild(o);
    }
    sel.onchange = () => {
      setLiveCaptionPrefs({ lang: sel.value });
      renderSheet();
    };
    langField.append(langLbl, sel);
    sheet.appendChild(langField);

    // Visible lines + Size
    const sizeField = document.createElement('div');
    sizeField.className = 'nxlc-field';
    const sizeLbl = document.createElement('div');
    sizeLbl.className = 'nxlc-label';
    sizeLbl.textContent = 'Text Size & Lines';
    const sizeChips = document.createElement('div');
    sizeChips.className = 'nxlc-chips';
    for (const [val, label] of [
      ['sm', 'Small'],
      ['md', 'Medium'],
      ['lg', 'Large'],
      ['xl', 'XL'],
    ] as const) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'nxlc-chip';
      b.dataset.active = String(prefs.size === val);
      b.textContent = label;
      b.onclick = () => {
        setLiveCaptionPrefs({ size: val });
        renderSheet();
      };
      sizeChips.appendChild(b);
    }
    for (const ln of [2, 3] as const) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'nxlc-chip';
      b.dataset.active = String(prefs.lines === ln);
      b.textContent = `${ln} lines`;
      b.onclick = () => {
        setLiveCaptionPrefs({ lines: ln });
        renderSheet();
      };
      sizeChips.appendChild(b);
    }
    sizeField.append(sizeLbl, sizeChips);
    sheet.appendChild(sizeField);

    // Position
    const posField = document.createElement('div');
    posField.className = 'nxlc-field';
    const posLbl = document.createElement('div');
    posLbl.className = 'nxlc-label';
    posLbl.textContent = prefs.customTopPct !== null ? 'Position (Custom Drag)' : 'Position';
    const posChips = document.createElement('div');
    posChips.className = 'nxlc-chips';
    for (const [val, label] of [
      ['bottom', 'Bottom'],
      ['top', 'Top'],
    ] as const) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'nxlc-chip';
      b.dataset.active = String(prefs.customTopPct === null && prefs.position === val);
      b.textContent = label;
      b.onclick = () => {
        setLiveCaptionPrefs({ position: val, customTopPct: null });
        renderSheet();
      };
      posChips.appendChild(b);
    }
    posField.append(posLbl, posChips);
    sheet.appendChild(posField);

    // Background style
    const bgField = document.createElement('div');
    bgField.className = 'nxlc-field';
    const bgLbl = document.createElement('div');
    bgLbl.className = 'nxlc-label';
    bgLbl.textContent = 'Style';
    const bgChips = document.createElement('div');
    bgChips.className = 'nxlc-chips';
    for (const [val, label] of [
      ['box', 'Windows Dark'],
      ['solid', 'Solid Black'],
      ['shadow', 'Outline Only'],
    ] as const) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'nxlc-chip';
      b.dataset.active = String(prefs.bg === val);
      b.textContent = label;
      b.onclick = () => {
        setLiveCaptionPrefs({ bg: val });
        renderSheet();
      };
      bgChips.appendChild(b);
    }
    bgField.append(bgLbl, bgChips);
    sheet.appendChild(bgField);

    // Voice / Microphone permission row (compact, needed only for Mic / Offline fallback)
    const permState = getCachedVoicePermission();
    if (permState !== 'granted') {
      const permCard = document.createElement('div');
      permCard.className = 'nxlc-perm-card';
      const permLeft = document.createElement('div');
      const permTitleRow = document.createElement('div');
      permTitleRow.style.display = 'flex';
      permTitleRow.style.alignItems = 'center';
      permTitleRow.style.gap = '8px';
      const permTitle = document.createElement('span');
      permTitle.className = 'nxlc-inline-title';
      permTitle.textContent = 'Mic Permission';
      const permBadge = document.createElement('span');
      permBadge.className = 'nxlc-perm-badge';
      permBadge.dataset.state = permState;
      permBadge.textContent = getVoicePermissionLabel(permState);
      permTitleRow.append(permTitle, permBadge);
      const permSub = document.createElement('div');
      permSub.className = 'nxlc-inline-sub';
      permSub.textContent = 'Only needed for Mic / Offline fallback (Video Audio skips mic)';
      permLeft.append(permTitleRow, permSub);

      const permActions = document.createElement('div');
      permActions.className = 'nxlc-inline-btns';
      const allowBtn = document.createElement('button');
      allowBtn.type = 'button';
      allowBtn.className = 'nxlc-inline-btn';
      allowBtn.dataset.active = 'true';
      allowBtn.textContent = permState === 'denied' && getVoicePlugin()?.openVoiceAppSettings ? 'App Settings' : 'Allow';
      allowBtn.onclick = () => {
        if (permState === 'denied' && getVoicePlugin()?.openVoiceAppSettings) {
          void openVoiceAppSettings();
        } else {
          void requestVoicePermission({ onToast: activeOpts.onToast }).then(() => renderSheet());
        }
      };
      permActions.appendChild(allowBtn);
      permCard.append(permLeft, permActions);
      sheet.appendChild(permCard);
    }

    // Live Transcript log (tap any line to jump straight to that timestamp in the video!)
    const actField = document.createElement('div');
    actField.className = 'nxlc-field';
    const actLbl = document.createElement('div');
    actLbl.className = 'nxlc-label';
    actLbl.textContent = `Live Transcript (${cues.length} line${cues.length === 1 ? '' : 's'})`;
    actField.appendChild(actLbl);

    if (cues.length > 0) {
      const log = document.createElement('div');
      log.className = 'nxlc-transcript';
      for (const cue of cues.slice(-60).reverse()) {
        const row = document.createElement('button');
        row.type = 'button';
        row.className = 'nxlc-cue-row';
        const ts = document.createElement('span');
        ts.className = 'nxlc-cue-time';
        ts.textContent = formatClockTime(cue.startSec);
        const tx = document.createElement('span');
        tx.textContent = cue.text;
        row.append(ts, tx);
        row.onclick = () => {
          const v = getActiveVideoElement();
          if (v && Number.isFinite(cue.startSec)) {
            v.currentTime = Math.max(0, cue.startSec);
            activeOpts.onToast?.(`Jumped to ${formatClockTime(cue.startSec)}`);
          }
        };
        log.appendChild(row);
      }
      actField.appendChild(log);
    }

    const acts = document.createElement('div');
    acts.className = 'nxlc-actions';
    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.disabled = cues.length === 0;
    copyBtn.textContent = 'Copy';
    copyBtn.onclick = () => {
      copyLiveCaptionsText();
    };
    const exportBtn = document.createElement('button');
    exportBtn.type = 'button';
    exportBtn.disabled = cues.length === 0;
    exportBtn.textContent = 'Save .SRT';
    exportBtn.onclick = () => {
      exportLiveCaptionsSrt();
    };
    const clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.disabled = cues.length === 0;
    clearBtn.textContent = 'Clear';
    clearBtn.onclick = () => {
      clearLiveCaptionTranscript();
      renderSheet();
    };
    acts.append(copyBtn, exportBtn, clearBtn);
    actField.appendChild(acts);
    sheet.appendChild(actField);
  };

  renderSheet();
  backdrop.appendChild(sheet);
  document.body.appendChild(backdrop);
  void checkVoicePermission();

  const onState = () => {
    if (!document.getElementById(PANEL_ID)) {
      window.removeEventListener(STATE_EVENT, onState);
      window.removeEventListener(VOICE_PERM_EVENT, onState);
      return;
    }
    renderSheet();
  };
  window.addEventListener(STATE_EVENT, onState);
  window.addEventListener(VOICE_PERM_EVENT, onState);
}

/**
 * Mounts a compact Live Captions card inside the video player's Subtitles modal.
 */
export function mountLiveCaptionsModalSection(
  host: HTMLElement | null,
  opts: LiveCaptionOptions = {},
): void {
  if (!host) return;
  if (opts && Object.keys(opts).length > 0) {
    activeOpts = { ...activeOpts, ...opts };
  }
  injectStyles();

  const render = () => {
    if (!host.isConnected) return;
    host.innerHTML = '';
    const card = document.createElement('div');
    card.className = 'nxlc-inline-card';

    const row = document.createElement('div');
    row.className = 'nxlc-inline-row';

    const info = document.createElement('div');
    const title = document.createElement('div');
    title.className = 'nxlc-inline-title';
    title.textContent = 'Live Captions (AI + Offline)';
    const sub = document.createElement('div');
    sub.className = 'nxlc-inline-sub';
    sub.textContent = !isLiveCaptionsSupported()
      ? 'Not supported in this browser'
      : isDesiredOn
        ? `${getEngineLabel(activeEngine)} · ${cues.length} line${cues.length === 1 ? '' : 's'} captured`
        : 'Direct video audio AI captions, draggable bar & .SRT export';
    info.append(title, sub);

    const btns = document.createElement('div');
    btns.className = 'nxlc-inline-btns';

    const tBtn = document.createElement('button');
    tBtn.type = 'button';
    tBtn.className = 'nxlc-inline-btn';
    tBtn.dataset.active = String(isDesiredOn);
    tBtn.disabled = !isLiveCaptionsSupported();
    tBtn.textContent = isDesiredOn ? 'Stop' : 'Start';
    tBtn.onclick = () => {
      void toggleLiveCaptions(opts).then(() => render());
    };

    const sBtn = document.createElement('button');
    sBtn.type = 'button';
    sBtn.className = 'nxlc-inline-btn';
    sBtn.textContent = 'Options';
    sBtn.onclick = () => openLiveCaptionsPanel(opts);

    btns.append(tBtn, sBtn);
    row.append(info, btns);
    card.appendChild(row);
    host.appendChild(card);
  };

  render();
  void checkVoicePermission();
  const onState = () => {
    if (!host.isConnected) {
      window.removeEventListener(STATE_EVENT, onState);
      window.removeEventListener(VOICE_PERM_EVENT, onState);
      return;
    }
    render();
  };
  window.addEventListener(STATE_EVENT, onState);
  window.addEventListener(VOICE_PERM_EVENT, onState);
}
