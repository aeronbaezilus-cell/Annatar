/**
 * Real-time Live Captions Engine for NEXUS #1 Video Player.
 * Uses the device/browser Web Speech API (SpeechRecognition / webkitSpeechRecognition)
 * to display live scrolling captions on top of the playing video, with:
 *   - Language selector, font size, position (top/bottom), background style
 *   - Automatic restart on silence while active (with backoff on errors)
 *   - Timestamped transcript capture synced to video playback time
 *   - One-tap export of captured live captions to a real .SRT subtitle file
 *   - Full theme awareness (Default Dark, OLED #000000, High Contrast, Cyber HUD)
 *   - ZERO CSS backdrop-filter (low-RAM mobile friendly)
 */

export type LiveCaptionSize = 'sm' | 'md' | 'lg' | 'xl';
export type LiveCaptionPosition = 'bottom' | 'top';
export type LiveCaptionBg = 'box' | 'solid' | 'shadow';

export interface LiveCaptionPrefs {
  lang: string; // 'auto' or BCP-47 like 'en-US'
  size: LiveCaptionSize;
  position: LiveCaptionPosition;
  bg: LiveCaptionBg;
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
};

const LANG_OPTIONS: Array<{ code: string; label: string }> = [
  { code: 'auto', label: 'Auto (Device Language)' },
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
let isListening = false;
let restartTimer: number | null = null;
let clearFadeTimer: number | null = null;
let consecutiveErrors = 0;
let sessionFinalCount = 0;
let lastStatusText = '';
let lastFinalText = '';
let lastInterimText = '';
let activeCueStartSec: number | null = null;
let cues: LiveCaptionCue[] = [];
let activeOpts: LiveCaptionOptions = {};
let cachedVideoEl: HTMLVideoElement | null = null;
let overlayNodes: {
  root: HTMLElement;
  statusWrap: HTMLSpanElement;
  statusText: Text;
  bubble: HTMLDivElement;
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

  // 1) Android Capacitor APK runtime permission dialog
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
            : 'Voice & microphone permission is required for Live Captions',
        );
      }
      return { granted: false, state: st };
    } catch {
      // fall through to getUserMedia fallback
    }
  }

  // 2) Web / Electron / Preview iframe explicit getUserMedia prompt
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
        // Still allow SpeechRecognition attempt on devices with virtual/system speech input
        setCachedVoicePerm('prompt');
        if (!opts?.silent) toast?.('No microphone input detected on this device');
        return { granted: false, state: 'prompt' };
      }
    }
  }

  // 3) Fallback check if SpeechRecognition exists without navigator.mediaDevices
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

export function isLiveCaptionsSupported(): boolean {
  return getSpeechCtor() !== null || hasNativeAndroidSpeech();
}

export function isLiveCaptionsActive(): boolean {
  return isDesiredOn;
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
  };
  prefsCache = next;
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(PREFS_KEY, JSON.stringify(next));
    }
  } catch {
    // ignore storage quota errors
  }
  updateOverlay();
  // Restart recognition quickly if language changed while active
  if (isDesiredOn && patch.lang && patch.lang !== prev.lang) {
    restartRecognitionSoon(50, true);
  }
  emitState();
  return next;
}

function getCurrentVideoTime(): number {
  try {
    const provided = activeOpts.getVideoElement?.() || null;
    if (provided) cachedVideoEl = provided;
    else if (!cachedVideoEl || !cachedVideoEl.isConnected) {
      cachedVideoEl = document.querySelector('video');
    }
    if (cachedVideoEl && Number.isFinite(cachedVideoEl.currentTime) && cachedVideoEl.currentTime >= 0) {
      return cachedVideoEl.currentTime;
    }
  } catch {
    // ignore
  }
  return 0;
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
  lastFinalText = '';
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
      max-width: min(92vw, 760px);
      width: auto;
      pointer-events: none;
      text-align: center;
      padding: 0 12px;
      box-sizing: border-box;
      display: none;
    }
    #${OVERLAY_ID}[data-visible="true"] {
      display: block;
    }
    #${OVERLAY_ID}[data-pos="bottom"] {
      bottom: calc(env(safe-area-inset-bottom, 0px) + 96px);
    }
    #${OVERLAY_ID}[data-pos="top"] {
      top: calc(env(safe-area-inset-top, 0px) + 74px);
    }
    .nxlc-bubble {
      display: inline-block;
      max-width: 100%;
      border-radius: 10px;
      padding: 7px 14px;
      line-height: 1.38;
      font-weight: 600;
      color: #ffffff;
      word-break: break-word;
      letter-spacing: 0.01em;
    }
    #${OVERLAY_ID}[data-bg="box"] .nxlc-bubble {
      background: rgba(12, 14, 18, 0.82);
      border: 1px solid rgba(255, 255, 255, 0.14);
      text-shadow: 0 1px 2px rgba(0, 0, 0, 0.9);
    }
    #${OVERLAY_ID}[data-bg="solid"] .nxlc-bubble {
      background: #000000;
      border: 1px solid rgba(255, 255, 255, 0.22);
    }
    #${OVERLAY_ID}[data-bg="shadow"] .nxlc-bubble {
      background: transparent;
      border: none;
      padding: 4px 8px;
      text-shadow: 0 2px 4px #000000, 0 0 10px #000000, 1px 1px 2px #000000, -1px -1px 2px #000000;
    }
    #${OVERLAY_ID}[data-size="sm"] .nxlc-bubble { font-size: 14px; }
    #${OVERLAY_ID}[data-size="md"] .nxlc-bubble { font-size: 18px; }
    #${OVERLAY_ID}[data-size="lg"] .nxlc-bubble { font-size: 22px; }
    #${OVERLAY_ID}[data-size="xl"] .nxlc-bubble { font-size: 27px; }
    .nxlc-interim {
      color: rgba(255, 255, 255, 0.78);
      font-style: italic;
    }
    .nxlc-status {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 0.06em;
      text-transform: uppercase;
      color: #7dd3fc;
      background: rgba(10, 14, 22, 0.9);
      border: 1px solid rgba(56, 189, 248, 0.42);
      border-radius: 999px;
      padding: 4px 10px;
    }
    .nxlc-dot {
      width: 7px;
      height: 7px;
      border-radius: 999px;
      background: #38bdf8;
      display: inline-block;
    }
    html[data-nx-hud="on"] #${OVERLAY_ID}[data-bg="box"] .nxlc-bubble {
      border-radius: 0;
      border-color: var(--nx-c2, #22d3ee);
      background: rgba(4, 9, 18, 0.92);
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    }

    /* Settings panel */
    #${PANEL_ID} {
      position: fixed;
      inset: 0;
      z-index: 10020;
      display: flex;
      align-items: flex-end;
      justify-content: center;
      background: rgba(0, 0, 0, 0.76);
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
      max-width: 440px;
      max-height: 86dvh;
      overflow-y: auto;
      border-radius: 24px 24px 0 0;
      border: 1px solid rgba(255, 255, 255, 0.14);
      background: #141418;
      color: #f4f4f5;
      padding: 18px 18px calc(env(safe-area-inset-bottom, 0px) + 20px);
      display: flex;
      flex-direction: column;
      gap: 14px;
      box-sizing: border-box;
    }
    @media (min-width: 640px) {
      .nxlc-sheet {
        border-radius: 22px;
        padding: 20px;
      }
    }
    html[data-nx-bg="oled"] .nxlc-sheet,
    html[data-nx-bg="oled-hc"] .nxlc-sheet {
      background: #000000;
      border-color: rgba(255, 255, 255, 0.2);
    }
    html[data-nx-hud="on"] .nxlc-sheet {
      border-radius: 0;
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
      min-height: 46px;
      width: 100%;
      border-radius: 12px;
      border: 1px solid rgba(56, 189, 248, 0.5);
      background: rgba(56, 189, 248, 0.18);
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
      border-color: rgba(248, 113, 113, 0.6);
      background: rgba(239, 68, 68, 0.2);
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
      padding: 0 12px;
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
      background: rgba(56, 189, 248, 0.22);
      color: #ffffff;
    }
    .nxlc-actions {
      display: flex;
      gap: 8px;
    }
    .nxlc-actions button {
      flex: 1;
      min-height: 38px;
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
      background: rgba(14, 18, 28, 0.85);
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

  const statusWrap = document.createElement('span');
  statusWrap.className = 'nxlc-status';
  const dot = document.createElement('span');
  dot.className = 'nxlc-dot';
  const statusText = document.createTextNode('');
  statusWrap.append(dot, statusText);

  const bubble = document.createElement('div');
  bubble.className = 'nxlc-bubble';
  const finalSpan = document.createElement('span');
  const gapNode = document.createTextNode(' ');
  const interimSpan = document.createElement('span');
  interimSpan.className = 'nxlc-interim';
  bubble.append(finalSpan, gapNode, interimSpan);

  root.append(statusWrap, bubble);
  overlayNodes = { root, statusWrap, statusText, bubble, finalSpan, gapNode, interimSpan };
  return overlayNodes;
}

function tailText(s: string, maxChars: number): string {
  if (s.length <= maxChars) return s;
  const sliced = s.slice(-(maxChars - 1));
  const firstSpace = sliced.indexOf(' ');
  return firstSpace > 0 && firstSpace < 20 ? `…${sliced.slice(firstSpace + 1)}` : `…${sliced.trimStart()}`;
}

function updateOverlay(): void {
  const nodes = ensureOverlayNodes();
  if (!nodes) return;
  const prefs = getLiveCaptionPrefs();
  if (nodes.root.dataset.size !== prefs.size) nodes.root.dataset.size = prefs.size;
  if (nodes.root.dataset.pos !== prefs.position) nodes.root.dataset.pos = prefs.position;
  if (nodes.root.dataset.bg !== prefs.bg) nodes.root.dataset.bg = prefs.bg;

  if (!isDesiredOn) {
    if (nodes.root.dataset.visible !== 'false') nodes.root.dataset.visible = 'false';
    return;
  }

  if (nodes.root.dataset.visible !== 'true') nodes.root.dataset.visible = 'true';

  const combinedFinal = lastFinalText.trim();
  const combinedInterim = lastInterimText.trim();

  if (!combinedFinal && !combinedInterim) {
    nodes.statusWrap.style.display = 'inline-flex';
    nodes.bubble.style.display = 'none';
    const st = lastStatusText || 'Live CC listening…';
    if (nodes.statusText.nodeValue !== st) nodes.statusText.nodeValue = st;
    return;
  }

  nodes.statusWrap.style.display = 'none';
  nodes.bubble.style.display = 'inline-block';

  // When a new interim phrase grows beyond 22 chars, drop the stale previous sentence so words snap cleanly
  const showFinal = combinedFinal && combinedInterim.length <= 22 ? tailText(combinedFinal, 90) : combinedInterim ? '' : tailText(combinedFinal, 96);
  const showInterim = combinedInterim ? tailText(combinedInterim, 96) : '';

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
  clearFadeTimer = window.setTimeout(() => {
    lastFinalText = '';
    lastInterimText = '';
    if (isDesiredOn) {
      lastStatusText = 'Live CC listening…';
      updateOverlay();
    }
  }, 2400);
}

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

function handleRecognizedPhrase(txtRaw: string, isFinal: boolean): void {
  const txt = String(txtRaw || '').trim();
  if (!txt) return;
  if (isFinal) {
    sessionFinalCount++;
    const nowSec = getCurrentVideoTime();
    const cueStart = activeCueStartSec !== null ? activeCueStartSec : Math.max(0, nowSec - 1.5);
    cues.push({
      startSec: cueStart,
      endSec: Math.max(cueStart + 0.8, nowSec),
      text: txt,
    });
    if (cues.length > 5000) cues = cues.slice(-5000);
    activeCueStartSec = null;
    lastFinalText = txt;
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

async function beginNativeSpeechSession(): Promise<void> {
  const plugin = getVoicePlugin();
  if (!plugin || typeof plugin.startNativeSpeech !== 'function') {
    isDesiredOn = false;
    isListening = false;
    lastStatusText = 'Live Captions not supported here';
    updateOverlay();
    emitState();
    return;
  }

  destroyRecognitionInstance();
  await clearNativeSpeechListeners();
  usingNativeSpeech = true;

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
          if (err === 'not-allowed') {
            setCachedVoicePerm('denied');
            isDesiredOn = false;
            isListening = false;
            lastStatusText = 'Microphone permission denied';
            activeOpts.onToast?.(lastStatusText);
            void stopNativeSpeechSession();
            updateOverlay();
            emitState();
            return;
          }
          if (err === 'not-available') {
            isDesiredOn = false;
            isListening = false;
            lastStatusText = 'Speech recognition service unavailable on device';
            activeOpts.onToast?.('Enable Google / Android Speech Services for Live Captions');
            void stopNativeSpeechSession();
            updateOverlay();
            emitState();
            return;
          }
          isDesiredOn = false;
          isListening = false;
          lastStatusText = 'Live CC paused (speech service error)';
          activeOpts.onToast?.(lastStatusText);
          void stopNativeSpeechSession();
          updateOverlay();
          emitState();
        }),
      );
      if (h2) nativeSpeechListeners.push(h2);
    } catch {
      // ignore listener registration error
    }
  }

  try {
    const prefs = getLiveCaptionPrefs();
    const res = await plugin.startNativeSpeech({ lang: prefs.lang || 'auto' });
    if (res?.started) {
      isListening = true;
      consecutiveErrors = 0;
      cachedVideoEl = activeOpts.getVideoElement?.() || cachedVideoEl;
      lastStatusText = 'Live CC listening…';
      updateOverlay();
      emitState();
      return;
    }
    const reason = String(res?.reason || '');
    if (reason === 'not-allowed') {
      setCachedVoicePerm('denied');
      lastStatusText = 'Microphone permission denied';
    } else if (reason === 'not-available') {
      lastStatusText = 'Android Speech Service not available on this device';
    } else {
      lastStatusText = 'Could not start Live Captions';
    }
    isDesiredOn = false;
    isListening = false;
    activeOpts.onToast?.(lastStatusText);
    await clearNativeSpeechListeners();
    usingNativeSpeech = false;
    updateOverlay();
    emitState();
  } catch {
    isDesiredOn = false;
    isListening = false;
    usingNativeSpeech = false;
    lastStatusText = 'Could not start Live Captions';
    activeOpts.onToast?.(lastStatusText);
    updateOverlay();
    emitState();
  }
}

function restartRecognitionSoon(delayMs = 250, forceReset = false): void {
  clearRestartTimer();
  if (!isDesiredOn) return;
  if (usingNativeSpeech) {
    restartTimer = window.setTimeout(() => {
      restartTimer = null;
      if (isDesiredOn) {
        void stopNativeSpeechSession().then(() => {
          if (isDesiredOn) void beginNativeSpeechSession();
        });
      }
    }, delayMs);
    return;
  }
  if (forceReset) destroyRecognitionInstance();
  restartTimer = window.setTimeout(() => {
    restartTimer = null;
    if (isDesiredOn) beginRecognitionSession();
  }, delayMs);
}

function beginRecognitionSession(): void {
  const Ctor = getSpeechCtor();
  if (!Ctor) {
    isDesiredOn = false;
    lastStatusText = 'Live Captions not supported here';
    activeOpts.onToast?.('Live Captions are not supported in this browser/WebView');
    updateOverlay();
    emitState();
    return;
  }

  destroyRecognitionInstance();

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
      cachedVideoEl = activeOpts.getVideoElement?.() || cachedVideoEl;
      lastStatusText = 'Live CC listening…';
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
          sessionFinalCount++;
          const nowSec = getCurrentVideoTime();
          const cueStart = activeCueStartSec !== null ? activeCueStartSec : Math.max(0, nowSec - 1.5);
          cues.push({
            startSec: cueStart,
            endSec: Math.max(cueStart + 0.8, nowSec),
            text: txt,
          });
          if (cues.length > 5000) cues = cues.slice(-5000);
          activeCueStartSec = null;
          lastFinalText = txt;
          lastInterimText = '';
          scheduleFadeClear();
        } else {
          if (activeCueStartSec === null) {
            activeCueStartSec = getCurrentVideoTime();
          }
          interim = interim ? `${interim} ${txt}` : txt;
        }
      }
      if (interim) {
        if (clearFadeTimer !== null) {
          window.clearTimeout(clearFadeTimer);
          clearFadeTimer = null;
        }
        lastInterimText = interim;
      }
      updateOverlay();
      if (gotFinal) {
        emitState();
        // Gently recycle long-running SpeechRecognition sessions so Chromium's result buffer stays fast
        if (sessionFinalCount >= 20 || ev.results.length > 35) {
          restartRecognitionSoon(40, true);
        }
      }
    };

    rec.onerror = (ev) => {
      const err = String(ev?.error || '');
      if (err === 'no-speech' || err === 'aborted') {
        return;
      }
      if (err === 'not-allowed' || err === 'service-not-allowed' || err === 'audio-capture') {
        if (err === 'not-allowed' || err === 'service-not-allowed') {
          setCachedVoicePerm('denied');
        }
        isDesiredOn = false;
        isListening = false;
        lastStatusText = err === 'audio-capture' ? 'No microphone found' : 'Microphone permission denied';
        activeOpts.onToast?.(lastStatusText);
        destroyRecognitionInstance();
        updateOverlay();
        emitState();
        return;
      }
      consecutiveErrors++;
      if (consecutiveErrors >= 5) {
        isDesiredOn = false;
        isListening = false;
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
      if (isDesiredOn) {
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
      lastStatusText = 'Could not start Live Captions';
      activeOpts.onToast?.('Could not start Live Captions');
      updateOverlay();
      emitState();
    }
  }
}

export async function startLiveCaptions(opts: LiveCaptionOptions = {}): Promise<boolean> {
  activeOpts = { ...activeOpts, ...opts };
  if (!isLiveCaptionsSupported()) {
    activeOpts.onToast?.('Live Captions are not supported in this browser/WebView');
    emitState();
    return false;
  }

  // Trigger the OS / browser voice permission prompt directly on user tap before SpeechRecognition starts
  if (voicePermCache !== 'granted') {
    const req = await requestVoicePermission({ onToast: activeOpts.onToast });
    if (!req.granted) {
      isDesiredOn = false;
      isListening = false;
      lastStatusText =
        req.state === 'denied' ? 'Microphone permission blocked' : 'Allow voice permission to start';
      updateOverlay();
      emitState();
      return false;
    }
  }

  injectStyles();
  isDesiredOn = true;
  consecutiveErrors = 0;
  lastStatusText = 'Starting Live CC…';
  updateOverlay();
  emitState();

  // Prefer native Android SpeechRecognizer on Android APK (WebView lacks Web Speech API)
  if (!getSpeechCtor() && hasNativeAndroidSpeech()) {
    await beginNativeSpeechSession();
  } else {
    beginRecognitionSession();
  }
  if (isDesiredOn) {
    activeOpts.onToast?.('Live Captions On (listening via mic)');
  }
  return isDesiredOn;
}

export function stopLiveCaptions(silent = false): void {
  const wasOn = isDesiredOn || isListening;
  isDesiredOn = false;
  isListening = false;
  clearRestartTimer();
  if (clearFadeTimer !== null) {
    window.clearTimeout(clearFadeTimer);
    clearFadeTimer = null;
  }
  destroyRecognitionInstance();
  if (usingNativeSpeech || hasNativeAndroidSpeech()) {
    void stopNativeSpeechSession();
  }
  lastFinalText = '';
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
    title.textContent = 'Live Captions (CC)';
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

    // Voice / Microphone permission status + action row
    const permState = getCachedVoicePermission();
    const permCard = document.createElement('div');
    permCard.className = 'nxlc-perm-card';
    const permLeft = document.createElement('div');
    const permTitleRow = document.createElement('div');
    permTitleRow.style.display = 'flex';
    permTitleRow.style.alignItems = 'center';
    permTitleRow.style.gap = '8px';
    const permTitle = document.createElement('span');
    permTitle.className = 'nxlc-inline-title';
    permTitle.textContent = 'Voice Permission';
    const permBadge = document.createElement('span');
    permBadge.className = 'nxlc-perm-badge';
    permBadge.dataset.state = permState;
    permBadge.textContent = getVoicePermissionLabel(permState);
    permTitleRow.append(permTitle, permBadge);
    const permSub = document.createElement('div');
    permSub.className = 'nxlc-inline-sub';
    permSub.textContent =
      permState === 'granted'
        ? 'Microphone ready for live speech captions'
        : permState === 'denied'
          ? 'Blocked — tap Allow or open App Settings'
          : 'Required before speech recognition starts';
    permLeft.append(permTitleRow, permSub);

    const permActions = document.createElement('div');
    permActions.className = 'nxlc-inline-btns';
    if (permState !== 'granted') {
      const allowBtn = document.createElement('button');
      allowBtn.type = 'button';
      allowBtn.className = 'nxlc-inline-btn';
      allowBtn.dataset.active = 'true';
      allowBtn.textContent = 'Allow Voice';
      allowBtn.onclick = () => {
        void requestVoicePermission({ onToast: activeOpts.onToast }).then(() => renderSheet());
      };
      permActions.appendChild(allowBtn);
    }
    if (permState === 'denied' && getVoicePlugin()?.openVoiceAppSettings) {
      const appSetBtn = document.createElement('button');
      appSetBtn.type = 'button';
      appSetBtn.className = 'nxlc-inline-btn';
      appSetBtn.textContent = 'App Settings';
      appSetBtn.onclick = () => {
        void openVoiceAppSettings();
      };
      permActions.appendChild(appSetBtn);
    }
    permCard.append(permLeft, permActions);
    sheet.appendChild(permCard);

    const note = document.createElement('div');
    note.className = 'nxlc-note';
    note.textContent =
      'Uses device speech recognition via voice/microphone permission (~0.5–2s delay). For instant offline captions (even with headphones), turn on Windows 11 Live Captions (Win+Ctrl+L), Chrome Live Caption, or Android Live Caption.';
    sheet.appendChild(note);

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

    // Size chips
    const sizeField = document.createElement('div');
    sizeField.className = 'nxlc-field';
    const sizeLbl = document.createElement('div');
    sizeLbl.className = 'nxlc-label';
    sizeLbl.textContent = 'Text Size';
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
    sizeField.append(sizeLbl, sizeChips);
    sheet.appendChild(sizeField);

    // Position chips
    const posField = document.createElement('div');
    posField.className = 'nxlc-field';
    const posLbl = document.createElement('div');
    posLbl.className = 'nxlc-label';
    posLbl.textContent = 'Position';
    const posChips = document.createElement('div');
    posChips.className = 'nxlc-chips';
    for (const [val, label] of [
      ['bottom', 'Bottom'],
      ['top', 'Top'],
    ] as const) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'nxlc-chip';
      b.dataset.active = String(prefs.position === val);
      b.textContent = label;
      b.onclick = () => {
        setLiveCaptionPrefs({ position: val });
        renderSheet();
      };
      posChips.appendChild(b);
    }
    posField.append(posLbl, posChips);
    sheet.appendChild(posField);

    // Background style chips
    const bgField = document.createElement('div');
    bgField.className = 'nxlc-field';
    const bgLbl = document.createElement('div');
    bgLbl.className = 'nxlc-label';
    bgLbl.textContent = 'Style';
    const bgChips = document.createElement('div');
    bgChips.className = 'nxlc-chips';
    for (const [val, label] of [
      ['box', 'Dark Box'],
      ['solid', 'Solid Black'],
      ['shadow', 'Shadow Only'],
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

    // Transcript actions
    const actField = document.createElement('div');
    actField.className = 'nxlc-field';
    const actLbl = document.createElement('div');
    actLbl.className = 'nxlc-label';
    actLbl.textContent = `Captured Transcript (${cues.length} line${cues.length === 1 ? '' : 's'})`;
    const acts = document.createElement('div');
    acts.className = 'nxlc-actions';
    const exportBtn = document.createElement('button');
    exportBtn.type = 'button';
    exportBtn.disabled = cues.length === 0;
    exportBtn.textContent = 'Save as .SRT';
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
    acts.append(exportBtn, clearBtn);
    actField.append(actLbl, acts);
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

    const permState = getCachedVoicePermission();
    const info = document.createElement('div');
    const title = document.createElement('div');
    title.className = 'nxlc-inline-title';
    title.textContent = 'Live Captions (Mic Speech)';
    const sub = document.createElement('div');
    sub.className = 'nxlc-inline-sub';
    sub.textContent = !isLiveCaptionsSupported()
      ? 'Not supported in this browser'
      : isDesiredOn
        ? `On · ${cues.length} line${cues.length === 1 ? '' : 's'} captured`
        : permState === 'granted'
          ? 'Voice allowed · Ready for real-time captions'
          : permState === 'denied'
            ? 'Voice permission blocked — tap Allow Voice'
            : 'Real-time captions & .SRT export';
    info.append(title, sub);

    const btns = document.createElement('div');
    btns.className = 'nxlc-inline-btns';

    if (permState !== 'granted') {
      const pBtn = document.createElement('button');
      pBtn.type = 'button';
      pBtn.className = 'nxlc-inline-btn';
      pBtn.dataset.active = 'true';
      pBtn.textContent = permState === 'denied' && getVoicePlugin()?.openVoiceAppSettings ? 'App Settings' : 'Allow Voice Permission';
      pBtn.onclick = () => {
        if (permState === 'denied' && getVoicePlugin()?.openVoiceAppSettings) {
          void openVoiceAppSettings();
        } else {
          void requestVoicePermission({ onToast: activeOpts.onToast }).then(() => render());
        }
      };
      btns.appendChild(pBtn);
    }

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
    sBtn.textContent = 'Style';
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
