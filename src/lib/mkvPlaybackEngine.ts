import { installApkFetchBridge, resolveApiUrl } from './apkBridge';
import { getPreferredMseLookahead, shouldAvoidRemoteVideoUpload } from './nexusDataSaver';
import { initNexusQuickHub } from './nexusQuickHub';
import {
  clearMediaSession,
  getDefaultBatmanCoverDataUrl,
  preloadDefaultBatmanCover,
  setupMediaSessionSync,
  updateMediaSessionPosition,
} from './nexusMediaSession';
import {
  initInactivitySleep,
  registerSystemSleepHandler,
} from './nexusInactivitySleep';

installApkFetchBridge();

export interface NexusRangeBlobDescriptor {
  __nexusRangeUrl: string;
  size: number;
  type: string;
}

export interface VideoEntryLike {
  id: string;
  name: string;
  size: number;
  lastModified: number;
  mimeType?: string;
  file?: File;
  nativeUrl?: string;
  nativePath?: string;
  durationSec?: number;
  videoWidth?: number;
  videoHeight?: number;
}

export interface ProgressUpdate {
  stage: 'loading' | 'probing' | 'remuxing' | 'decoding';
  codecLabel: string;
  progress: number;
}

export interface ExtractedSubtitle {
  id: string;
  videoId: string;
  label: string;
  fileName: string;
  rawText: string;
  format: 'srt' | 'vtt' | 'ass';
  createdAt: number;
}

export interface DecodedVideoResult {
  blob?: Blob;
  streamUrl?: string;
  cleanup?: () => void;
  attachVideo?: (video: HTMLVideoElement) => () => void;
  codecRaw: string;
  codecLabel: string;
  audioCodecRaw: string;
  durationSec: number;
  width: number;
  height: number;
  mode: 'remux' | 'transcode' | 'mse-server' | 'mse-wasm';
  subtitles?: ExtractedSubtitle[];
}

export interface FFmpegLike {
  loaded: boolean;
  on(event: 'log' | 'progress', fn: (ev: { message?: string; progress?: number }) => void): void;
  off(event: 'log' | 'progress', fn: (ev: { message?: string; progress?: number }) => void): void;
  createDir(path: string): Promise<void>;
  deleteDir(path: string): Promise<void>;
  mount(fsType: unknown, options: { blobs: Array<{ name: string; data: Blob }> }, mountPoint: string): Promise<void>;
  unmount(mountPoint: string): Promise<void>;
  exec(args: string[]): Promise<number>;
  readFile(path: string): Promise<Uint8Array | string>;
  deleteFile(path: string): Promise<void>;
}

export interface BridgeDeps {
  getFile: (entry: VideoEntryLike) => Promise<File | Blob | null>;
  getFFmpeg: () => Promise<FFmpegLike>;
  workerFs: unknown;
  saveSubtitles?: (videoId: string, subs: ExtractedSubtitle[]) => Promise<void>;
  getSubtitles?: (videoId: string) => Promise<ExtractedSubtitle[]>;
}

interface ProbeAudioStream {
  streamIndex: number;
  audioIndex: number;
  codec: string;
  channels: number;
  channelLayout: string;
  language: string;
  title: string;
}

interface ProbeSubtitleStream {
  streamIndex: number;
  subIndex: number;
  codec: string;
  language: string;
  title: string;
  isText: boolean;
}

export interface ProbeResponse {
  durationSec: number;
  width: number;
  height: number;
  videoCodec: string;
  videoProfile: string;
  pixFmt: string;
  audioStreams: ProbeAudioStream[];
  subtitleStreams: ProbeSubtitleStream[];
}

const CHUNK_SIZE = 8 * 1024 * 1024;
const SEG_DURATION = 6;
export const SERVER_MAX_FILE_BYTES = 4096 * 1024 * 1024; // 4 GB
const UNSUPPORTED_BROWSER_AUDIO = new Set([
  'eac3',
  'ec3',
  'ac3',
  'dts',
  'dca',
  'truehd',
  'mlp',
  'mp2',
  'mp1',
  'wmav1',
  'wmav2',
  'wmapro',
]);

const serverSessionCache = new Map<string, { sessionId: string; probe: ProbeResponse }>();
const headerProbeCache = new Map<string, ProbeResponse>();
const headerProbeInFlight = new Map<string, Promise<ProbeResponse | null>>();
const noAudioFingerprints = new Set<string>();
const registeredAudioContexts = new Set<AudioContext>();
let cachedServerAvailable: { value: boolean; at: number } | null = null;
let serverCheckInFlight: Promise<boolean> | null = null;
let sharedUnlockedCtx: AudioContext | null = null;
let gestureUnlockInstalled = false;

function installGlobalAudioUnlock() {
  if (gestureUnlockInstalled || typeof window === 'undefined') return;
  gestureUnlockInstalled = true;
  const resumeAll = () => {
    try {
      const Ctor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (Ctor && (!sharedUnlockedCtx || sharedUnlockedCtx.state === 'closed')) {
        sharedUnlockedCtx = new Ctor();
        registeredAudioContexts.add(sharedUnlockedCtx);
      }
    } catch {
      // ignore
    }
    for (const ctx of registeredAudioContexts) {
      if (ctx.state === 'suspended') {
        void ctx.resume().catch(() => {});
      }
    }
  };
  for (const evt of ['pointerdown', 'touchend', 'click', 'keydown'] as const) {
    window.addEventListener(evt, resumeAll, { passive: true, capture: true });
  }
}

export function getUnlockedAudioContext(): AudioContext | null {
  installGlobalAudioUnlock();
  try {
    const Ctor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (Ctor && (!sharedUnlockedCtx || sharedUnlockedCtx.state === 'closed')) {
      sharedUnlockedCtx = new Ctor();
      registeredAudioContexts.add(sharedUnlockedCtx);
    }
    if (sharedUnlockedCtx && sharedUnlockedCtx.state === 'suspended') {
      void sharedUnlockedCtx.resume().catch(() => {});
    }
    return sharedUnlockedCtx;
  } catch {
    return null;
  }
}

export function isSharedAudioContext(ctx: AudioContext | null | undefined): boolean {
  return Boolean(ctx && sharedUnlockedCtx && ctx === sharedUnlockedCtx);
}

export function registerAudioContext(ctx: AudioContext | null | undefined) {
  if (!ctx) return;
  installGlobalAudioUnlock();
  registeredAudioContexts.add(ctx);
  if (ctx.state === 'suspended') {
    void ctx.resume().catch(() => {});
  }
}

export function fileFingerprint(entry: VideoEntryLike): string {
  return `${entry.name}:${entry.size}:${entry.lastModified}`;
}

export function isMkvOrComplexVideo(entry: VideoEntryLike): boolean {
  const lower = entry.name.toLowerCase();
  if (/\.(mkv|ts|m2ts|mts|avi|wmv|flv|vob|mpg|mpeg|divx|xvid|hevc|h265|265|rmvb|rm)$/i.test(lower)) {
    return true;
  }
  if (/(x265|h\.?265|hevc|eac3|ec3|ddp|dd\+|ac3|dts|truehd|atmos)/i.test(lower)) {
    return true;
  }
  return false;
}

export function needsSoftwareAudioName(entry: VideoEntryLike): boolean {
  return /(eac3|ec3|ddp|dd\+|ac3|dts|truehd|atmos)/i.test(entry.name);
}

export function canBrowserPlayHevc(pixFmt?: string): boolean {
  if (typeof document === 'undefined') return false;
  const v = document.createElement('video');
  const is10Bit = Boolean(pixFmt && pixFmt.includes('10'));
  const codecs = is10Bit
    ? [
        'video/mp4; codecs="hvc1.2.4.L120.90, mp4a.40.2"',
        'video/mp4; codecs="hev1.2.4.L120.90, mp4a.40.2"',
        'video/mp4; codecs="hvc1.2.4.L120.90"',
        'video/mp4; codecs="hev1.2.4.L120.90"',
      ]
    : [
        'video/mp4; codecs="hvc1.1.6.L120.90, mp4a.40.2"',
        'video/mp4; codecs="hvc1.1.6.L93.B0, mp4a.40.2"',
        'video/mp4; codecs="hev1.1.6.L120.90, mp4a.40.2"',
        'video/mp4; codecs="hvc1.1.6.L120.90"',
        'video/mp4; codecs="hev1.1.6.L120.90"',
      ];

  if (typeof MediaSource !== 'undefined') {
    for (const mime of codecs) {
      try {
        if (MediaSource.isTypeSupported(mime)) return true;
      } catch {
        // ignore
      }
    }
  }
  for (const mime of codecs) {
    try {
      const r = v.canPlayType(mime);
      if (r === 'probably' || r === 'maybe') return true;
    } catch {
      // ignore
    }
  }
  return false;
}

export function canBrowserPlayMkvNatively(entry: VideoEntryLike): boolean {
  if (typeof document === 'undefined') return false;
  const lower = entry.name.toLowerCase();
  if (!lower.endsWith('.mkv')) return false;
  const v = document.createElement('video');
  try {
    if (v.canPlayType('video/x-matroska') !== '') return true;
    if (v.canPlayType('video/webm') !== '' && /Chrome|Android/i.test(navigator.userAgent || '')) {
      return true;
    }
  } catch {
    // ignore
  }
  return false;
}

const nativeLoopbackCache = new Map<string, { url: string; size: number }>();

function resolveNativeAbsolutePath(entry: VideoEntryLike): string | undefined {
  if (entry.nativePath) return entry.nativePath;
  if (entry.id?.startsWith('native_ext:')) return entry.id.slice('native_ext:'.length);
  if (entry.id?.startsWith('native:')) {
    const rest = entry.id.slice('native:'.length);
    if (rest.startsWith('/')) return rest;
  }
  return undefined;
}

export async function getNativeLoopbackUrl(
  entry: VideoEntryLike,
): Promise<{ url: string; size: number } | null> {
  if (typeof window === 'undefined') return null;
  const absPath = resolveNativeAbsolutePath(entry);
  if (!absPath) return null;
  const cached = nativeLoopbackCache.get(absPath);
  if (cached) return cached;

  try {
    const cap = (
      window as unknown as {
        Capacitor?: {
          Plugins?: {
            InternalStorage?: {
              getNativeStreamUrl?: (opts: {
                absolutePath: string;
              }) => Promise<{ url?: string; size?: number }>;
            };
          };
        };
      }
    ).Capacitor;
    const plugin = cap?.Plugins?.InternalStorage;
    if (plugin && typeof plugin.getNativeStreamUrl === 'function') {
      const res = await plugin.getNativeStreamUrl({ absolutePath: absPath });
      if (res?.url) {
        const info = { url: res.url, size: Number(res.size) || entry.size || 0 };
        nativeLoopbackCache.set(absPath, info);
        return info;
      }
    }
  } catch {
    // ignore
  }
  return null;
}

export async function getVideoWorkerSource(
  entry: VideoEntryLike,
  getFile: (entry: VideoEntryLike) => Promise<File | Blob | null>,
): Promise<File | Blob | NexusRangeBlobDescriptor | null> {
  if (entry.file) return entry.file;
  const loopback = await getNativeLoopbackUrl(entry);
  if (loopback) {
    return {
      __nexusRangeUrl: loopback.url,
      size: loopback.size || entry.size || 0,
      type: entry.mimeType || 'video/x-matroska',
    };
  }
  if (typeof window !== 'undefined' && entry.nativePath) {
    const desk = (
      window as unknown as {
        __NEXUS_DESKTOP__?: { resolveNativeUrl?: (p: string) => string };
      }
    ).__NEXUS_DESKTOP__;
    const freshUrl = desk?.resolveNativeUrl?.(entry.nativePath);
    if (freshUrl) {
      return getFile({ ...entry, nativeUrl: freshUrl });
    }
  }
  return getFile(entry);
}

async function readEntryByteRange(
  entry: VideoEntryLike,
  getFile: (entry: VideoEntryLike) => Promise<File | Blob | null>,
  offset: number,
  length: number,
): Promise<Uint8Array | null> {
  if (length <= 0) return null;
  if (entry.file) {
    const end = Math.min(entry.file.size, offset + length);
    if (end <= offset) return null;
    return new Uint8Array(await entry.file.slice(offset, end).arrayBuffer());
  }

  const absPath = resolveNativeAbsolutePath(entry);
  if (absPath && typeof window !== 'undefined') {
    try {
      const cap = (
        window as unknown as {
          Capacitor?: {
            Plugins?: {
              InternalStorage?: {
                readFileRange?: (opts: {
                  absolutePath: string;
                  offset: number;
                  length: number;
                }) => Promise<{ base64?: string }>;
              };
            };
          };
        }
      ).Capacitor;
      const plugin = cap?.Plugins?.InternalStorage;
      if (plugin && typeof plugin.readFileRange === 'function') {
        const res = await plugin.readFileRange({
          absolutePath: absPath,
          offset,
          length,
        });
        if (res?.base64) {
          const bin = atob(res.base64);
          const bytes = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
          return bytes;
        }
      }
    } catch {
      // fall through
    }
  }

  const loopback = await getNativeLoopbackUrl(entry);
  let rangeTargetUrl = loopback?.url;
  if (!rangeTargetUrl && typeof window !== 'undefined') {
    if (entry.nativePath) {
      const desk = (
        window as unknown as {
          __NEXUS_DESKTOP__?: { resolveNativeUrl?: (p: string) => string };
        }
      ).__NEXUS_DESKTOP__;
      const freshUrl = desk?.resolveNativeUrl?.(entry.nativePath);
      if (freshUrl) rangeTargetUrl = freshUrl;
    }
    if (!rangeTargetUrl && entry.nativeUrl && /^https?:\/\/127\.0\.0\.1/i.test(entry.nativeUrl)) {
      rangeTargetUrl = entry.nativeUrl;
    }
  }
  if (rangeTargetUrl) {
    try {
      const endByte = Math.max(offset, offset + length - 1);
      const res = await fetch(rangeTargetUrl, {
        headers: { Range: `bytes=${offset}-${endByte}` },
      });
      if (res.status === 206 || res.ok) {
        const buf = new Uint8Array(await res.arrayBuffer());
        return buf.length > length ? buf.subarray(0, length) : buf;
      }
    } catch {
      // fall through
    }
  }

  // Only read full blob fallback for small files (< 32 MB) so multi-GB files never OOM WebView
  if (entry.size > 0 && entry.size <= 32 * 1024 * 1024) {
    const file = await getFile(entry);
    if (file) {
      const end = Math.min(file.size, offset + length);
      if (end > offset) {
        return new Uint8Array(await file.slice(offset, end).arrayBuffer());
      }
    }
  }
  return null;
}

export async function checkServerVideoAvailable(): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
  const healthUrl = resolveApiUrl('/api/health');
  const proto = window.location.protocol;
  if (
    (proto === 'file:' || proto === 'capacitor:' || proto === 'content:') &&
    healthUrl.startsWith('/')
  ) {
    return false;
  }
  const now = Date.now();
  if (cachedServerAvailable && now - cachedServerAvailable.at < 20000) {
    return cachedServerAvailable.value;
  }
  if (serverCheckInFlight) return serverCheckInFlight;
  serverCheckInFlight = (async () => {
    try {
      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), 1800);
      const res = await fetch(healthUrl, { signal: controller.signal });
      window.clearTimeout(timer);
      if (!res.ok) {
        cachedServerAvailable = { value: false, at: Date.now() };
        return false;
      }
      const data = (await res.json()) as { ok?: boolean; videoStreaming?: boolean };
      const ok = Boolean(data?.ok && data?.videoStreaming);
      cachedServerAvailable = { value: ok, at: Date.now() };
      return ok;
    } catch {
      cachedServerAvailable = { value: false, at: Date.now() };
      return false;
    } finally {
      serverCheckInFlight = null;
    }
  })();
  return serverCheckInFlight;
}

export function isKnownNoAudio(entry: VideoEntryLike | null | undefined): boolean {
  if (!entry) return false;
  return noAudioFingerprints.has(fileFingerprint(entry));
}

export async function probeVideoHeaderQuick(
  entry: VideoEntryLike,
  getFile: (entry: VideoEntryLike) => Promise<File | Blob | null>,
): Promise<ProbeResponse | null> {
  const fp = fileFingerprint(entry);
  const cached = headerProbeCache.get(fp);
  if (cached) return cached;
  const pending = headerProbeInFlight.get(fp);
  if (pending) return pending;

  const task = (async (): Promise<ProbeResponse | null> => {
    try {
      const serverReady = await checkServerVideoAvailable();
      if (!serverReady) return null;
      const sampleBytes = entry.size > 0 ? Math.min(entry.size, 512 * 1024) : 512 * 1024;
      const firstSlice = await readEntryByteRange(entry, getFile, 0, sampleBytes);
      if (!firstSlice || firstSlice.byteLength === 0) return null;

      let res = await fetch(resolveApiUrl('/api/video/probe-header'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: new Blob([firstSlice as unknown as BlobPart]),
      });
      let data = res.ok ? ((await res.json()) as { probe?: ProbeResponse }) : null;
      if (
        (!data?.probe || (!data.probe.videoCodec && data.probe.audioStreams.length === 0)) &&
        (entry.size === 0 || entry.size > sampleBytes)
      ) {
        const biggerBytes = entry.size > 0 ? Math.min(entry.size, 3 * 1024 * 1024) : 3 * 1024 * 1024;
        const biggerSlice = await readEntryByteRange(entry, getFile, 0, biggerBytes);
        if (biggerSlice && biggerSlice.byteLength > firstSlice.byteLength) {
          res = await fetch(resolveApiUrl('/api/video/probe-header'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/octet-stream' },
            body: new Blob([biggerSlice as unknown as BlobPart]),
          });
          data = res.ok ? ((await res.json()) as { probe?: ProbeResponse }) : null;
        }
      }
      if (data?.probe) {
        headerProbeCache.set(fp, data.probe);
        if (!data.probe.audioStreams || data.probe.audioStreams.length === 0) {
          noAudioFingerprints.add(fp);
        }
        return data.probe;
      }
    } catch {
      // ignore quick probe errors
    } finally {
      headerProbeInFlight.delete(fp);
    }
    return null;
  })();

  headerProbeInFlight.set(fp, task);
  return task;
}

function bufContainsAscii(haystack: Uint8Array, needle: string): boolean {
  const nLen = needle.length;
  const codes = new Array<number>(nLen);
  for (let i = 0; i < nLen; i++) codes[i] = needle.charCodeAt(i);
  const limit = haystack.length - nLen;
  for (let i = 0; i <= limit; i++) {
    if (haystack[i] !== codes[0]) continue;
    let match = true;
    for (let j = 1; j < nLen; j++) {
      if (haystack[i + j] !== codes[j]) {
        match = false;
        break;
      }
    }
    if (match) return true;
  }
  return false;
}

async function detectMp4NoAudioQuick(
  entry: VideoEntryLike,
  getFile: (entry: VideoEntryLike) => Promise<File | Blob | null>,
): Promise<boolean> {
  try {
    const total = entry.size || entry.file?.size || 0;
    const headSize = total > 0 ? Math.min(total, 4 * 1024 * 1024) : 4 * 1024 * 1024;
    const headBytes = await readEntryByteRange(entry, getFile, 0, headSize);
    if (headBytes && bufContainsAscii(headBytes, 'moov') && bufContainsAscii(headBytes, 'vide')) {
      return !bufContainsAscii(headBytes, 'soun');
    }
    if (total > headSize) {
      const tailStart = Math.max(0, total - 4 * 1024 * 1024);
      const tailBytes = await readEntryByteRange(entry, getFile, tailStart, total - tailStart);
      if (tailBytes && bufContainsAscii(tailBytes, 'moov') && bufContainsAscii(tailBytes, 'vide')) {
        return !bufContainsAscii(tailBytes, 'soun');
      }
    }
  } catch {
    // ignore scan errors
  }
  return false;
}

export async function checkAudioRequirementForNativeVideo(
  entry: VideoEntryLike,
  getFile: (entry: VideoEntryLike) => Promise<File | Blob | null>,
): Promise<{
  status: 'ok' | 'needs-sw-audio' | 'no-audio-track';
  codec?: string;
}> {
  const fp = fileFingerprint(entry);
  if (noAudioFingerprints.has(fp)) {
    return { status: 'no-audio-track' };
  }
  if (needsSoftwareAudioName(entry)) {
    void probeVideoHeaderQuick(entry, getFile);
    return { status: 'needs-sw-audio', codec: 'eac3' };
  }
  const probe = await probeVideoHeaderQuick(entry, getFile);
  if (probe) {
    if (!probe.audioStreams || probe.audioStreams.length === 0) {
      noAudioFingerprints.add(fp);
      return { status: 'no-audio-track' };
    }
    const primary = (probe.audioStreams[0]?.codec || '').toLowerCase();
    if (UNSUPPORTED_BROWSER_AUDIO.has(primary) || probe.audioStreams[0]?.channels > 2) {
      return { status: 'needs-sw-audio', codec: primary };
    }
    return { status: 'ok', codec: primary };
  }
  if (/\.(mp4|m4v|mov|3gp)$/i.test(entry.name)) {
    if (await detectMp4NoAudioQuick(entry, getFile)) {
      noAudioFingerprints.add(fp);
      return { status: 'no-audio-track' };
    }
  }
  return { status: 'ok' };
}

export interface MkvAudioTrackInfo {
  audioIndex: number;
  trackNumber: number;
  language: string;
  languageLabel: string;
  name: string;
  codec: string;
  channels: number;
  isDefault: boolean;
  isForced: boolean;
  displayLabel: string;
}

const mkvAudioTracksCache = new Map<string, MkvAudioTrackInfo[]>();
const mkvAudioTracksInFlight = new Map<string, Promise<MkvAudioTrackInfo[]>>();

const ISO3_TO_ISO1: Record<string, string> = {
  eng: 'en',
  jpn: 'ja',
  spa: 'es',
  fra: 'fr',
  fre: 'fr',
  deu: 'de',
  ger: 'de',
  ita: 'it',
  por: 'pt',
  rus: 'ru',
  kor: 'ko',
  zho: 'zh',
  chi: 'zh',
  cmn: 'zh',
  yue: 'zh',
  ara: 'ar',
  hin: 'hi',
  tha: 'th',
  vie: 'vi',
  ind: 'id',
  pol: 'pl',
  nld: 'nl',
  dut: 'nl',
  tur: 'tr',
  ukr: 'uk',
  ces: 'cs',
  cze: 'cs',
  swe: 'sv',
  nor: 'no',
  dan: 'da',
  fin: 'fi',
  hun: 'hu',
  ron: 'ro',
  rum: 'ro',
  ell: 'el',
  gre: 'el',
  heb: 'he',
  msa: 'ms',
  may: 'ms',
  tgl: 'tl',
  fil: 'tl',
  cat: 'ca',
  ben: 'bn',
  tam: 'ta',
  tel: 'te',
};

const LANG_LABEL_FALLBACK: Record<string, string> = {
  en: 'English',
  ja: 'Japanese',
  es: 'Spanish',
  fr: 'French',
  de: 'German',
  it: 'Italian',
  pt: 'Portuguese',
  ru: 'Russian',
  ko: 'Korean',
  zh: 'Chinese',
  ar: 'Arabic',
  hi: 'Hindi',
  th: 'Thai',
  vi: 'Vietnamese',
  id: 'Indonesian',
  pl: 'Polish',
  nl: 'Dutch',
  tr: 'Turkish',
  uk: 'Ukrainian',
  cs: 'Czech',
  sv: 'Swedish',
  no: 'Norwegian',
  da: 'Danish',
  fi: 'Finnish',
  hu: 'Hungarian',
  ro: 'Romanian',
  el: 'Greek',
  he: 'Hebrew',
  ms: 'Malay',
  tl: 'Filipino',
  ca: 'Catalan',
  bn: 'Bengali',
  ta: 'Tamil',
  tel: 'Telugu',
  und: 'Unknown',
};

const AUDIO_LANG_PREF_KEY = 'nexus_video_audio_lang_v1';
const AUDIO_TRACK_CHOICE_KEY = 'nexus_video_audio_pref_v1';

export function normalizeAudioLang(raw?: string | null): string {
  const clean = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/_/g, '-');
  if (!clean || clean === 'und' || clean === 'unknown' || clean === 'mul' || clean === 'zxx') {
    return 'und';
  }
  const primary = clean.split('-')[0];
  if (ISO3_TO_ISO1[primary]) return ISO3_TO_ISO1[primary];
  if (/^[a-z]{2}$/.test(primary)) return primary;
  return primary;
}

export function formatAudioLanguageLabel(raw?: string | null): string {
  const code = normalizeAudioLang(raw);
  if (code === 'und') return '';
  if (LANG_LABEL_FALLBACK[code]) return LANG_LABEL_FALLBACK[code];
  try {
    if (typeof Intl !== 'undefined' && typeof Intl.DisplayNames === 'function') {
      const dn = new Intl.DisplayNames(['en'], { type: 'language' });
      const label = dn.of(code);
      if (label && label.toLowerCase() !== code.toLowerCase()) return label;
    }
  } catch {
    // ignore
  }
  return code.toUpperCase();
}

function formatMkvCodecId(codecId: string): string {
  const c = codecId.toUpperCase();
  if (c.includes('OPUS')) return 'Opus';
  if (c.includes('AAC')) return 'AAC';
  if (c.includes('EAC3')) return 'E-AC3';
  if (c.includes('AC3')) return 'AC3';
  if (c.includes('DTS')) return 'DTS';
  if (c.includes('TRUEHD')) return 'TrueHD';
  if (c.includes('FLAC')) return 'FLAC';
  if (c.includes('VORBIS')) return 'Vorbis';
  if (c.includes('MPEG/L3')) return 'MP3';
  if (c.includes('MPEG/L2')) return 'MP2';
  if (c.includes('PCM')) return 'PCM';
  return c.replace(/^A_/, '').split('/')[0] || '';
}

function readEbmlVintId(buf: Uint8Array, pos: number): { id: number; len: number } | null {
  if (pos >= buf.length) return null;
  const first = buf[pos];
  if (first === 0) return null;
  let len = 1;
  let mask = 0x80;
  while (len <= 4 && (first & mask) === 0) {
    mask >>= 1;
    len += 1;
  }
  if (len > 4 || pos + len > buf.length) return null;
  let id = 0;
  for (let i = 0; i < len; i += 1) {
    id = id * 256 + buf[pos + i];
  }
  return { id, len };
}

function readEbmlVintSize(
  buf: Uint8Array,
  pos: number,
): { size: number; len: number; unknown: boolean } | null {
  if (pos >= buf.length) return null;
  const first = buf[pos];
  if (first === 0) return null;
  let len = 1;
  let mask = 0x80;
  while (len <= 8 && (first & mask) === 0) {
    mask >>= 1;
    len += 1;
  }
  if (len > 8 || pos + len > buf.length) return null;
  let val = first & (mask - 1);
  let allOnes = val === mask - 1;
  for (let i = 1; i < len; i += 1) {
    const b = buf[pos + i];
    if (b !== 0xff) allOnes = false;
    val = val * 256 + b;
  }
  return { size: val, len, unknown: allOnes };
}

function readEbmlUint(buf: Uint8Array, start: number, len: number): number {
  let v = 0;
  const end = Math.min(buf.length, start + len);
  for (let i = start; i < end; i += 1) {
    v = v * 256 + buf[i];
  }
  return v;
}

function readEbmlString(buf: Uint8Array, start: number, len: number): string {
  const end = Math.min(buf.length, start + len);
  let actualEnd = end;
  while (actualEnd > start && buf[actualEnd - 1] === 0) actualEnd -= 1;
  try {
    return new TextDecoder('utf-8').decode(buf.subarray(start, actualEnd)).trim();
  } catch {
    let s = '';
    for (let i = start; i < actualEnd; i += 1) s += String.fromCharCode(buf[i]);
    return s.trim();
  }
}

function buildAudioDisplayLabel(
  audioIndex: number,
  languageLabel: string,
  name: string,
  codec: string,
  channels: number,
): string {
  const chText =
    channels === 6 ? '5.1' : channels === 8 ? '7.1' : channels > 0 ? `${channels}ch` : '';
  const techParts = [codec, chText].filter(Boolean).join(' ');
  const main =
    name && languageLabel && !name.toLowerCase().includes(languageLabel.toLowerCase())
      ? `${languageLabel} · ${name}`
      : name || languageLabel || `Audio Track ${audioIndex + 1}`;
  return techParts ? `${main} (${techParts})` : main;
}

function parseEbmlTracksPayload(buf: Uint8Array, start: number, end: number): MkvAudioTrackInfo[] {
  const tracks: MkvAudioTrackInfo[] = [];
  let p = start;
  const limit = Math.min(buf.length, end);

  while (p < limit) {
    const idRes = readEbmlVintId(buf, p);
    if (!idRes) break;
    const szRes = readEbmlVintSize(buf, p + idRes.len);
    if (!szRes) break;
    const dataStart = p + idRes.len + szRes.len;
    const dataEnd = szRes.unknown ? limit : Math.min(limit, dataStart + szRes.size);

    if (idRes.id === 0xae) {
      let tp = dataStart;
      let trackNumber = tracks.length + 1;
      let trackType = 0;
      let codecId = '';
      let langIso2 = '';
      let langBcp47 = '';
      let name = '';
      let channels = 0;
      let flagDefault = 1; // Matroska default is 1 if omitted
      let flagForced = 0;

      while (tp < dataEnd) {
        const cid = readEbmlVintId(buf, tp);
        if (!cid) break;
        const csz = readEbmlVintSize(buf, tp + cid.len);
        if (!csz) break;
        const cdStart = tp + cid.len + csz.len;
        const cdEnd = csz.unknown ? dataEnd : Math.min(dataEnd, cdStart + csz.size);
        const cdLen = Math.max(0, cdEnd - cdStart);

        if (cid.id === 0xd7) trackNumber = readEbmlUint(buf, cdStart, cdLen);
        else if (cid.id === 0x83) trackType = readEbmlUint(buf, cdStart, cdLen);
        else if (cid.id === 0x86) codecId = readEbmlString(buf, cdStart, cdLen);
        else if (cid.id === 0x22b59c) langIso2 = readEbmlString(buf, cdStart, cdLen);
        else if (cid.id === 0x22b59d) langBcp47 = readEbmlString(buf, cdStart, cdLen);
        else if (cid.id === 0x536e) name = readEbmlString(buf, cdStart, cdLen);
        else if (cid.id === 0x88) flagDefault = readEbmlUint(buf, cdStart, cdLen);
        else if (cid.id === 0x55aa) flagForced = readEbmlUint(buf, cdStart, cdLen);
        else if (cid.id === 0xe1) {
          let ap = cdStart;
          while (ap < cdEnd) {
            const aid = readEbmlVintId(buf, ap);
            if (!aid) break;
            const asz = readEbmlVintSize(buf, ap + aid.len);
            if (!asz) break;
            const adStart = ap + aid.len + asz.len;
            const adEnd = asz.unknown ? cdEnd : Math.min(cdEnd, adStart + asz.size);
            if (aid.id === 0x9f) {
              channels = readEbmlUint(buf, adStart, Math.max(0, adEnd - adStart));
            }
            if (adEnd <= ap) break;
            ap = adEnd;
          }
        }
        if (cdEnd <= tp) break;
        tp = cdEnd;
      }

      if (trackType === 2) {
        const idx = tracks.length;
        const language = normalizeAudioLang(langBcp47 || langIso2 || 'und');
        const languageLabel = formatAudioLanguageLabel(language);
        const codec = formatMkvCodecId(codecId);
        tracks.push({
          audioIndex: idx,
          trackNumber,
          language,
          languageLabel,
          name,
          codec,
          channels,
          isDefault: flagDefault === 1,
          isForced: flagForced === 1,
          displayLabel: buildAudioDisplayLabel(idx, languageLabel, name, codec, channels),
        });
      }
    }

    if (dataEnd <= p) break;
    p = dataEnd;
  }

  return tracks;
}

function findTracksOffsetFromSeekHead(buf: Uint8Array, start: number, end: number): number | null {
  let p = start;
  const limit = Math.min(buf.length, end);
  while (p < limit) {
    const idRes = readEbmlVintId(buf, p);
    if (!idRes) break;
    const szRes = readEbmlVintSize(buf, p + idRes.len);
    if (!szRes) break;
    const dataStart = p + idRes.len + szRes.len;
    const dataEnd = szRes.unknown ? limit : Math.min(limit, dataStart + szRes.size);

    if (idRes.id === 0x4dbb) {
      let sp = dataStart;
      let seekId = 0;
      let seekPos = -1;
      while (sp < dataEnd) {
        const sid = readEbmlVintId(buf, sp);
        if (!sid) break;
        const ssz = readEbmlVintSize(buf, sp + sid.len);
        if (!ssz) break;
        const sdStart = sp + sid.len + ssz.len;
        const sdEnd = ssz.unknown ? dataEnd : Math.min(dataEnd, sdStart + ssz.size);
        const sdLen = Math.max(0, sdEnd - sdStart);
        if (sid.id === 0x53ab) seekId = readEbmlUint(buf, sdStart, sdLen);
        else if (sid.id === 0x53ac) seekPos = readEbmlUint(buf, sdStart, sdLen);
        if (sdEnd <= sp) break;
        sp = sdEnd;
      }
      if (seekId === 0x1654ae6b && seekPos >= 0) {
        return seekPos;
      }
    }

    if (dataEnd <= p) break;
    p = dataEnd;
  }
  return null;
}

function parseEbmlSegmentBuffer(buf: Uint8Array): {
  tracks: MkvAudioTrackInfo[];
  tracksOffsetAbs: number | null;
} {
  if (
    buf.length < 16 ||
    buf[0] !== 0x1a ||
    buf[1] !== 0x45 ||
    buf[2] !== 0xdf ||
    buf[3] !== 0xa3
  ) {
    return { tracks: [], tracksOffsetAbs: null };
  }

  let p = 0;
  let segDataStart = -1;
  while (p < buf.length) {
    const idRes = readEbmlVintId(buf, p);
    if (!idRes) break;
    const szRes = readEbmlVintSize(buf, p + idRes.len);
    if (!szRes) break;
    const dataStart = p + idRes.len + szRes.len;
    if (idRes.id === 0x18538067) {
      segDataStart = dataStart;
      break;
    }
    if (szRes.unknown) break;
    const next = dataStart + szRes.size;
    if (next <= p || next > buf.length) break;
    p = next;
  }
  if (segDataStart < 0) return { tracks: [], tracksOffsetAbs: null };

  let sp = segDataStart;
  let tracksOffsetAbs: number | null = null;
  while (sp < buf.length) {
    const idRes = readEbmlVintId(buf, sp);
    if (!idRes) break;
    const szRes = readEbmlVintSize(buf, sp + idRes.len);
    if (!szRes) break;
    const dataStart = sp + idRes.len + szRes.len;
    const dataEnd = szRes.unknown ? buf.length : dataStart + szRes.size;

    if (idRes.id === 0x1654ae6b) {
      if (dataEnd <= buf.length || szRes.unknown) {
        return {
          tracks: parseEbmlTracksPayload(buf, dataStart, Math.min(buf.length, dataEnd)),
          tracksOffsetAbs: sp,
        };
      }
      return { tracks: [], tracksOffsetAbs: sp };
    }

    if (idRes.id === 0x114d9b74 && dataEnd <= buf.length && tracksOffsetAbs === null) {
      const rel = findTracksOffsetFromSeekHead(buf, dataStart, dataEnd);
      if (rel !== null) tracksOffsetAbs = segDataStart + rel;
    }

    // Stop scanning once media Cluster starts
    if (idRes.id === 0x1f43b675) break;
    if (szRes.unknown || dataEnd <= sp || dataEnd > buf.length) break;
    sp = dataEnd;
  }

  return { tracks: [], tracksOffsetAbs };
}

export async function parseMkvAudioTracksQuick(
  entry: VideoEntryLike,
  getFile: (entry: VideoEntryLike) => Promise<File | Blob | null>,
): Promise<MkvAudioTrackInfo[]> {
  if (!/\.(mkv|webm|mka)$/i.test(entry.name || '')) return [];
  const fp = fileFingerprint(entry);
  const cached = mkvAudioTracksCache.get(fp);
  if (cached) return cached;
  const inflight = mkvAudioTracksInFlight.get(fp);
  if (inflight) return inflight;

  const task = (async (): Promise<MkvAudioTrackInfo[]> => {
    try {
      const total = entry.size || entry.file?.size || 0;
      const headLen = total > 0 ? Math.min(total, 512 * 1024) : 512 * 1024;
      const head = await readEntryByteRange(entry, getFile, 0, headLen);
      if (!head || head.byteLength < 16) return [];

      let parsed = parseEbmlSegmentBuffer(head);
      if (parsed.tracks.length > 0) {
        mkvAudioTracksCache.set(fp, parsed.tracks);
        return parsed.tracks;
      }

      if (parsed.tracksOffsetAbs !== null && (total === 0 || parsed.tracksOffsetAbs < total)) {
        const readLen =
          total > 0 ? Math.min(total - parsed.tracksOffsetAbs, 512 * 1024) : 512 * 1024;
        const tBuf = await readEntryByteRange(entry, getFile, parsed.tracksOffsetAbs, readLen);
        if (tBuf && tBuf.byteLength > 8) {
          const tid = readEbmlVintId(tBuf, 0);
          const tsz = tid ? readEbmlVintSize(tBuf, tid.len) : null;
          if (tid && tsz && tid.id === 0x1654ae6b) {
            const start = tid.len + tsz.len;
            const end = tsz.unknown ? tBuf.length : Math.min(tBuf.length, start + tsz.size);
            const found = parseEbmlTracksPayload(tBuf, start, end);
            if (found.length > 0) {
              mkvAudioTracksCache.set(fp, found);
              return found;
            }
          }
        }
      }

      if (total === 0 || total > headLen) {
        const bigLen = total > 0 ? Math.min(total, 2 * 1024 * 1024) : 2 * 1024 * 1024;
        const big = await readEntryByteRange(entry, getFile, 0, bigLen);
        if (big && big.byteLength > head.byteLength) {
          parsed = parseEbmlSegmentBuffer(big);
          if (parsed.tracks.length > 0) {
            mkvAudioTracksCache.set(fp, parsed.tracks);
            return parsed.tracks;
          }
        }
      }
      return [];
    } catch {
      return [];
    } finally {
      mkvAudioTracksInFlight.delete(fp);
    }
  })();

  mkvAudioTracksInFlight.set(fp, task);
  return task;
}

export function isPcPlayerEnv(): boolean {
  if (typeof window === 'undefined') return false;
  const w = window as unknown as { __NEXUS_DESKTOP__?: unknown };
  if (w.__NEXUS_DESKTOP__) return true;
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
  if (/Electron/i.test(ua)) return true;
  if (typeof navigator !== 'undefined' && /Android|iPhone|iPad|iPod|Mobile/i.test(ua)) {
    return false;
  }
  return true;
}

export function isJapaneseAudioTrack(
  track?: { language?: string; name?: string; label?: string } | null,
): boolean {
  if (!track) return false;
  if (normalizeAudioLang(track.language) === 'ja') return true;
  const txt = `${track.name || ''} ${track.label || ''}`.toLowerCase();
  if (!txt.trim()) return false;
  return /\b(japanese|jpn|jap|jp|nihongo)\b|日本語|🇯🇵/i.test(txt);
}

export function isEnglishAudioTrack(
  track?: { language?: string; name?: string; label?: string } | null,
): boolean {
  if (!track) return false;
  if (normalizeAudioLang(track.language) === 'en') return true;
  const txt = `${track.name || ''} ${track.label || ''}`.toLowerCase();
  if (!txt.trim()) return false;
  if (isJapaneseAudioTrack({ language: track.language })) return false;
  return /\b(english|eng|en-us|en-gb|dub|dubbed)\b|🇺🇸|🇬🇧/i.test(txt);
}

export function getPreferredVideoAudioLang(): string {
  if (isPcPlayerEnv()) return 'en';
  try {
    const val = localStorage.getItem(AUDIO_LANG_PREF_KEY);
    if (val && typeof val === 'string') return val.trim().toLowerCase() || 'auto';
  } catch {
    // ignore
  }
  return 'auto';
}

export function setPreferredVideoAudioLang(lang: string): void {
  const next = isPcPlayerEnv()
    ? 'en'
    : String(lang || 'auto').trim().toLowerCase() || 'auto';
  try {
    localStorage.setItem(AUDIO_LANG_PREF_KEY, next);
  } catch {
    // ignore
  }
}

export function getSavedVideoTrackChoice(videoKey: string): number | null {
  try {
    const raw = localStorage.getItem(AUDIO_TRACK_CHOICE_KEY);
    if (!raw) return null;
    const map = JSON.parse(raw) as Record<string, number>;
    const v = map[videoKey];
    return typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : null;
  } catch {
    return null;
  }
}

export function setSavedVideoTrackChoice(videoKey: string, trackIndex: number): void {
  try {
    const raw = localStorage.getItem(AUDIO_TRACK_CHOICE_KEY);
    const map = (raw ? JSON.parse(raw) : {}) as Record<string, number>;
    map[videoKey] = trackIndex;
    const keys = Object.keys(map);
    if (keys.length > 200) {
      for (const k of keys.slice(0, keys.length - 200)) delete map[k];
    }
    localStorage.setItem(AUDIO_TRACK_CHOICE_KEY, JSON.stringify(map));
  } catch {
    // ignore
  }
}

export function pickPreferredAudioTrackIndex(
  tracks: Array<{ language?: string; name?: string; label?: string; isDefault?: boolean }>,
  preferredLang?: string,
): number {
  if (!tracks || tracks.length <= 1) return 0;
  const isPc = isPcPlayerEnv();
  const pref = isPc
    ? 'en'
    : String(preferredLang || getPreferredVideoAudioLang() || 'auto')
        .trim()
        .toLowerCase();

  const defaultIdx = (() => {
    const i = tracks.findIndex((t) => Boolean(t.isDefault));
    return i >= 0 ? i : 0;
  })();

  const isSecondary = (idx: number) => {
    const txt = `${tracks[idx]?.name || ''} ${tracks[idx]?.label || ''}`.toLowerCase();
    return /\b(commentary|description|descriptive|isolated|director|cast)\b/.test(txt);
  };

  const pickBestFromPool = (pool: number[]): number => {
    const primary = pool.filter((i) => !isSecondary(i));
    const list = primary.length > 0 ? primary : pool;
    const defMatch = list.find((i) => Boolean(tracks[i]?.isDefault));
    return defMatch !== undefined ? defMatch : list[0];
  };

  if (isPc || pref === 'en') {
    const engMatches: number[] = [];
    for (let i = 0; i < tracks.length; i += 1) {
      if (isEnglishAudioTrack(tracks[i])) engMatches.push(i);
    }
    if (engMatches.length > 0) return pickBestFromPool(engMatches);

    if (isPc) {
      const nonJaMatches: number[] = [];
      for (let i = 0; i < tracks.length; i += 1) {
        if (!isJapaneseAudioTrack(tracks[i])) nonJaMatches.push(i);
      }
      if (nonJaMatches.length > 0) return pickBestFromPool(nonJaMatches);
    }
    return defaultIdx;
  }

  if (pref === 'default') return defaultIdx;

  const targetLang =
    pref === 'auto'
      ? normalizeAudioLang(
          typeof navigator !== 'undefined' && navigator.language ? navigator.language : 'en',
        )
      : normalizeAudioLang(pref);

  if (!targetLang || targetLang === 'und') return defaultIdx;

  const matches: number[] = [];
  for (let i = 0; i < tracks.length; i += 1) {
    if (normalizeAudioLang(tracks[i]?.language) === targetLang) {
      matches.push(i);
    }
  }
  if (matches.length === 0) return defaultIdx;
  return pickBestFromPool(matches);
}

export async function decodeWasmAudioSegment(params: {
  ffmpeg: FFmpegLike;
  inputPath: string;
  outPath: string;
  startSec: number;
  lenSec: number;
  audioStreamIndex: number;
  durationSec: number;
  ctx: AudioContext;
  isDestroyed: () => boolean;
}): Promise<{ start: number; end: number; buffer: AudioBuffer } | null> {
  const { ffmpeg, inputPath, outPath, startSec, lenSec, audioStreamIndex, durationSec, ctx, isDestroyed } = params;
  const sampleRate = 48000;
  const logs: string[] = [];
  const onLog = ({ message }: { message?: string }) => {
    if (message && !message.includes('Aborted()')) logs.push(message);
  };
  ffmpeg.on('log', onLog);

  const runAttempt = async (
    fastSeek: boolean,
    useAresample: boolean,
    explicitTrackMap: boolean,
  ): Promise<Uint8Array | null> => {
    const mapSpec = explicitTrackMap ? `0:a:${audioStreamIndex}?` : '0:a?';
    const baseArgs = fastSeek
      ? [
          '-hide_banner',
          '-loglevel',
          'error',
          '-err_detect',
          'ignore_err',
          '-probesize',
          '12000000',
          '-analyzeduration',
          '4000000',
          '-ss',
          startSec.toFixed(6),
          '-i',
          inputPath,
          '-t',
          lenSec.toFixed(6),
          '-map',
          mapSpec,
          '-vn',
          '-sn',
          '-dn',
        ]
      : [
          '-hide_banner',
          '-loglevel',
          'error',
          '-err_detect',
          'ignore_err',
          '-probesize',
          '15000000',
          '-analyzeduration',
          '5000000',
          '-i',
          inputPath,
          '-ss',
          startSec.toFixed(6),
          '-t',
          lenSec.toFixed(6),
          '-map',
          mapSpec,
          '-vn',
          '-sn',
          '-dn',
        ];
    if (useAresample) {
      baseArgs.push('-af', 'aresample=async=1');
    }
    baseArgs.push('-ac', '2', '-ar', String(sampleRate), '-f', 'f32le', outPath);

    const code = await ffmpeg.exec(baseArgs);
    if (isDestroyed() || code !== 0) {
      await ffmpeg.deleteFile(outPath).catch(() => {});
      return null;
    }
    const raw = await ffmpeg.readFile(outPath);
    await ffmpeg.deleteFile(outPath).catch(() => {});
    if (!(raw instanceof Uint8Array) || raw.byteLength < 8) {
      return null;
    }
    return raw;
  };

  try {
    let data = await runAttempt(true, true, true);
    if (!data && !isDestroyed()) {
      data = await runAttempt(true, false, true);
    }
    if (!data && !isDestroyed()) {
      data = await runAttempt(true, false, false);
    }
    if (!data && !isDestroyed() && startSec < 60) {
      data = await runAttempt(false, false, true);
    }
    if (!data && !isDestroyed() && startSec < 60) {
      data = await runAttempt(false, false, false);
    }
    if (isDestroyed()) return null;

    if (!data || data.byteLength < 8) {
      if (startSec + lenSec >= (durationSec || Number.POSITIVE_INFINITY) - 0.15) {
        const frames = Math.max(1, Math.round(lenSec * sampleRate));
        return {
          start: startSec,
          end: startSec + frames / sampleRate,
          buffer: ctx.createBuffer(2, frames, sampleRate),
        };
      }
      if (logs.length > 0) {
        console.warn('[KuroDeck Audio WASM]', logs.slice(-4).join(' | '));
      }
      return null;
    }

    const floats = new Float32Array(data.byteLength >> 2);
    new Uint8Array(floats.buffer).set(data.subarray(0, floats.length * 4));
    const samples = floats.length >> 1;
    if (samples < 1) return null;
    const buffer = ctx.createBuffer(2, samples, sampleRate);
    const left = buffer.getChannelData(0);
    const right = buffer.getChannelData(1);
    for (let i = 0, j = 0; i < samples; i += 1, j += 2) {
      left[i] = floats[j];
      right[i] = floats[j + 1];
    }
    return {
      start: startSec,
      end: startSec + samples / sampleRate,
      buffer,
    };
  } catch (err) {
    if (logs.length > 0 || err) {
      console.warn('[KuroDeck Audio WASM] exception:', err, logs.slice(-4).join(' | '));
    }
    return null;
  } finally {
    ffmpeg.off('log', onLog);
    await ffmpeg.deleteFile(outPath).catch(() => {});
  }
}

async function uploadChunkWithRetry(
  sessionId: string,
  offset: number,
  chunk: Blob,
  signal?: AbortSignal,
): Promise<void> {
  let lastErr: Error | null = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
    try {
      const res = await fetch(
        resolveApiUrl(`/api/video/session/${encodeURIComponent(sessionId)}/chunk?offset=${offset}`),
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/octet-stream' },
          body: chunk,
          signal,
        },
      );
      if (res.ok) return;
      lastErr = new Error(`Chunk upload failed (${res.status})`);
    } catch (err) {
      if ((err as Error)?.name === 'AbortError' || signal?.aborted) throw err;
      lastErr = err instanceof Error ? err : new Error('Chunk upload error');
    }
    await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
  }
  throw lastErr || new Error('Chunk upload failed');
}

export async function uploadToServerSession(
  entry: VideoEntryLike,
  file: Blob,
  signal: AbortSignal | undefined,
  onProgress?: (p: ProgressUpdate) => void,
): Promise<{ sessionId: string; probe: ProbeResponse }> {
  const fp = fileFingerprint(entry);
  const cached = serverSessionCache.get(fp);
  if (cached) {
    return cached;
  }

  onProgress?.({ stage: 'loading', codecLabel: 'Connecting Stream Engine', progress: 4 });
  const initRes = await fetch(resolveApiUrl('/api/video/session'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal,
    body: JSON.stringify({
      fingerprint: fp,
      fileName: entry.name,
      size: file.size,
    }),
  });
  if (!initRes.ok) {
    throw new Error(`Upload init failed (${initRes.status})`);
  }
  const initData = (await initRes.json()) as {
    sessionId: string;
    alreadyUploaded: boolean;
    probe: ProbeResponse | null;
  };

  if (initData.alreadyUploaded && initData.probe) {
    const result = { sessionId: initData.sessionId, probe: initData.probe };
    serverSessionCache.set(fp, result);
    return result;
  }

  const total = file.size;
  const offsets: number[] = [];
  for (let off = 0; off < total; off += CHUNK_SIZE) {
    offsets.push(off);
  }
  let completedBytes = 0;
  let nextIdx = 0;
  const concurrency = Math.min(6, offsets.length || 1);

  const worker = async () => {
    while (nextIdx < offsets.length) {
      if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
      const idx = nextIdx++;
      const off = offsets[idx];
      const end = Math.min(total, off + CHUNK_SIZE);
      const chunk = file.slice(off, end);
      await uploadChunkWithRetry(initData.sessionId, off, chunk, signal);
      completedBytes += end - off;
      const pct = Math.min(55, Math.max(5, Math.round((completedBytes / total) * 50) + 5));
      onProgress?.({ stage: 'loading', codecLabel: 'Streaming File to Decoder', progress: pct });
    }
  };

  await Promise.all(Array.from({ length: concurrency }, () => worker()));

  onProgress?.({ stage: 'probing', codecLabel: 'Inspecting MKV / Codecs', progress: 58 });
  const compRes = await fetch(
    resolveApiUrl(`/api/video/session/${encodeURIComponent(initData.sessionId)}/complete`),
    { method: 'POST', signal },
  );
  if (!compRes.ok) {
    throw new Error(`Media probe failed (${compRes.status})`);
  }
  const compData = (await compRes.json()) as { probe: ProbeResponse };
  const result = { sessionId: initData.sessionId, probe: compData.probe };
  serverSessionCache.set(fp, result);
  return result;
}

async function extractServerSubtitles(
  sessionId: string,
  entryId: string,
  probe: ProbeResponse,
  signal?: AbortSignal,
): Promise<ExtractedSubtitle[]> {
  const subs: ExtractedSubtitle[] = [];
  for (const s of probe.subtitleStreams.slice(0, 6)) {
    if (!s.isText) continue;
    try {
      const res = await fetch(
        resolveApiUrl(`/api/video/session/${encodeURIComponent(sessionId)}/subtitle/${s.streamIndex}?format=srt`),
        { signal },
      );
      if (!res.ok) continue;
      const rawText = await res.text();
      if (!rawText.trim()) continue;
      const labelParts = [s.title, s.language !== 'und' ? s.language.toUpperCase() : ''].filter(Boolean);
      const label = labelParts.length > 0 ? `${labelParts.join(' · ')} (Embedded)` : `Track ${s.subIndex + 1} (Embedded)`;
      subs.push({
        id: `mkvsub:${entryId}:${s.streamIndex}`,
        videoId: entryId,
        label,
        fileName: `${label}.srt`,
        rawText,
        format: 'srt',
        createdAt: Date.now(),
      });
    } catch {
      // skip unreadable sub track
    }
  }
  return subs;
}

function formatCodecLabel(codecRaw: string): string {
  const c = codecRaw.toLowerCase();
  if (c === 'hevc' || c === 'h265') return 'H.265 / x265 (HEVC)';
  if (c === 'h264' || c === 'avc') return 'H.264 (AVC)';
  if (c === 'av1') return 'AV1';
  if (c === 'vp9') return 'VP9';
  return c ? c.toUpperCase() : 'Universal Video';
}

function createServerMseController(
  sessionId: string,
  durationSec: number,
  hevc: boolean,
  pixFmt: string,
  audioTrack: number,
): {
  streamUrl: string;
  attachVideo: (video: HTMLVideoElement) => () => void;
  cleanup: () => void;
} {
  const mediaSource = new MediaSource();
  const streamUrl = URL.createObjectURL(mediaSource);
  let destroyed = false;
  let sourceBuffer: SourceBuffer | null = null;
  let fetchAbort: AbortController | null = null;
  let pumping = false;
  let currentVideo: HTMLVideoElement | null = null;
  const loadedStarts = new Set<number>();
  const totalDuration = durationSec > 0 ? durationSec : 0;

  const hevcMime = pixFmt.includes('10')
    ? 'video/mp4; codecs="hvc1.2.4.L120.90, mp4a.40.2"'
    : 'video/mp4; codecs="hvc1.1.6.L120.90, mp4a.40.2"';

  const mimeCandidates = hevc
    ? [hevcMime, 'video/mp4; codecs="hvc1.1.6.L120.90, mp4a.40.2"', 'video/mp4; codecs="avc1.42E01E, mp4a.40.2"']
    : ['video/mp4; codecs="avc1.42E01E, mp4a.40.2"', 'video/mp4; codecs="avc1.640028, mp4a.40.2"'];

  const mimeType =
    mimeCandidates.find((m) => {
      try {
        return MediaSource.isTypeSupported(m);
      } catch {
        return false;
      }
    }) || 'video/mp4; codecs="avc1.42E01E, mp4a.40.2"';

  const waitForBufferIdle = (sb: SourceBuffer) =>
    new Promise<void>((resolve) => {
      if (!sb.updating) {
        resolve();
        return;
      }
      const onEnd = () => {
        sb.removeEventListener('updateend', onEnd);
        resolve();
      };
      sb.addEventListener('updateend', onEnd);
    });

  const isTimeBuffered = (t: number): boolean => {
    if (!sourceBuffer) return false;
    try {
      const b = sourceBuffer.buffered;
      for (let i = 0; i < b.length; i++) {
        if (t >= b.start(i) - 0.25 && t <= b.end(i) - 0.5) return true;
      }
    } catch {
      return false;
    }
    return false;
  };

  const pumpAround = async (anchorTime: number) => {
    if (destroyed || pumping || !sourceBuffer || mediaSource.readyState !== 'open') return;
    pumping = true;
    try {
      const startSlot = Math.max(0, Math.floor(anchorTime / SEG_DURATION) * SEG_DURATION);
      const lookahead = getPreferredMseLookahead();
      const slots: number[] = [];
      for (let i = 0; i < lookahead; i++) {
        slots.push(startSlot + SEG_DURATION * i);
      }

      for (const slot of slots) {
        if (destroyed || mediaSource.readyState !== 'open') break;
        if (totalDuration > 0 && slot >= totalDuration) break;
        if (loadedStarts.has(slot) && isTimeBuffered(slot + 1)) continue;

        fetchAbort = new AbortController();
        const segDur =
          totalDuration > 0 ? Math.min(SEG_DURATION, Math.max(1, totalDuration - slot)) : SEG_DURATION;
        const url = resolveApiUrl(
          `/api/video/session/${encodeURIComponent(sessionId)}/segment?start=${slot}&duration=${segDur.toFixed(2)}&hevc=${hevc ? '1' : '0'}&audioTrack=${audioTrack}`,
        );
        const res = await fetch(url, { signal: fetchAbort.signal });
        if (!res.ok) break;
        const arr = await res.arrayBuffer();
        if (destroyed || mediaSource.readyState !== 'open' || !sourceBuffer) break;

        await waitForBufferIdle(sourceBuffer);
        if (destroyed || mediaSource.readyState !== 'open') break;

        try {
          if (sourceBuffer.mode !== 'segments') {
            sourceBuffer.mode = 'segments';
          }
        } catch {
          // ignore
        }
        sourceBuffer.timestampOffset = slot;
        sourceBuffer.appendBuffer(arr);
        await waitForBufferIdle(sourceBuffer);
        loadedStarts.add(slot);

        const nowTime = currentVideo?.currentTime ?? anchorTime;
        if (nowTime > 40 && sourceBuffer && !sourceBuffer.updating) {
          try {
            const b = sourceBuffer.buffered;
            if (b.length > 0 && b.start(0) < nowTime - 32) {
              sourceBuffer.remove(b.start(0), nowTime - 28);
              await waitForBufferIdle(sourceBuffer);
            }
          } catch {
            // ignore
          }
        }
      }

      if (
        !destroyed &&
        mediaSource.readyState === 'open' &&
        totalDuration > 0 &&
        startSlot + SEG_DURATION >= totalDuration &&
        sourceBuffer &&
        !sourceBuffer.updating
      ) {
        try {
          mediaSource.endOfStream();
        } catch {
          // ignore
        }
      }
    } catch {
      // aborted or transient
    } finally {
      pumping = false;
    }
  };

  mediaSource.addEventListener('sourceopen', () => {
    if (destroyed) return;
    try {
      sourceBuffer = mediaSource.addSourceBuffer(mimeType);
      if (totalDuration > 0 && Number.isFinite(totalDuration)) {
        mediaSource.duration = totalDuration;
      }
      void pumpAround(currentVideo?.currentTime || 0);
    } catch {
      // ignore
    }
  });

  const attachVideo = (video: HTMLVideoElement) => {
    currentVideo = video;
    const onTimeOrSeek = () => {
      void pumpAround(video.currentTime || 0);
    };
    const onSeeking = () => {
      if (fetchAbort) {
        fetchAbort.abort();
        fetchAbort = null;
      }
      pumping = false;
      void pumpAround(video.currentTime || 0);
    };
    video.addEventListener('timeupdate', onTimeOrSeek);
    video.addEventListener('seeking', onSeeking);
    return () => {
      video.removeEventListener('timeupdate', onTimeOrSeek);
      video.removeEventListener('seeking', onSeeking);
    };
  };

  const cleanup = () => {
    destroyed = true;
    if (fetchAbort) {
      fetchAbort.abort();
      fetchAbort = null;
    }
    try {
      if (mediaSource.readyState === 'open') {
        mediaSource.endOfStream();
      }
    } catch {
      // ignore
    }
    URL.revokeObjectURL(streamUrl);
  };

  return { streamUrl, attachVideo, cleanup };
}

function parseClockToSec(raw: string): number {
  const parts = raw.trim().split(':');
  if (parts.length !== 3) return 0;
  return (Number(parts[0]) || 0) * 3600 + (Number(parts[1]) || 0) * 60 + (Number(parts[2]) || 0);
}

function parseProbeLogs(logs: string[]) {
  let durationSec = 0;
  let width = 0;
  let height = 0;
  let videoCodec = '';
  let pixFmt = '';
  let audioCodec = '';
  let hasAudio = false;
  const subStreams: Array<{ index: string; codec: string; lang: string }> = [];

  for (const line of logs) {
    if (durationSec <= 0) {
      const dm = line.match(/Duration:\s*(\d{2}:\d{2}:\d{2}(?:\.\d+)?)/i);
      if (dm) durationSec = parseClockToSec(dm[1]);
    }
    if (!videoCodec && /Stream\s+#\d+:\d+.*Video:/i.test(line)) {
      const cm = line.match(/Video:\s*([a-zA-Z0-9_-]+)/i);
      if (cm) videoCodec = cm[1].toLowerCase();
      const pm = line.match(/,\s*(yuv[a-z0-9]+)/i);
      if (pm) pixFmt = pm[1].toLowerCase();
      const dim = line.match(/,\s*(\d{2,5})x(\d{2,5})(?:[\s,[\]]|$)/);
      if (dim) {
        width = parseInt(dim[1], 10) || 0;
        height = parseInt(dim[2], 10) || 0;
      }
    }
    if (!hasAudio && /Stream\s+#\d+:\d+.*Audio:/i.test(line)) {
      hasAudio = true;
      const cm = line.match(/Audio:\s*([a-zA-Z0-9_-]+)/i);
      if (cm) audioCodec = cm[1].toLowerCase();
    }
    const sm = line.match(/Stream\s+#0:(\d+)(?:\(([^)]+)\))?:\s*Subtitle:\s*([a-zA-Z0-9_-]+)/i);
    if (sm) {
      subStreams.push({
        index: sm[1],
        lang: sm[2] || 'und',
        codec: sm[3].toLowerCase(),
      });
    }
  }
  return { durationSec, width, height, videoCodec, pixFmt, audioCodec, hasAudio, subStreams };
}

async function runSegmentedWasmMse(
  entry: VideoEntryLike,
  file: Blob | NexusRangeBlobDescriptor,
  deps: BridgeDeps,
  opts: {
    forceTranscode?: boolean;
    signal?: AbortSignal;
    onProgress?: (p: ProgressUpdate) => void;
  },
): Promise<DecodedVideoResult> {
  const ffmpeg = await deps.getFFmpeg();
  if (opts.signal?.aborted) throw new DOMException('Cancelled', 'AbortError');

  const ext = (entry.name.split('.').pop() || 'mkv').replace(/[^a-z0-9]/gi, '') || 'mkv';
  const mountDir = `/mse_in_${Date.now()}`;
  const inputPath = `${mountDir}/input.${ext}`;

  await ffmpeg.createDir(mountDir).catch(() => {});
  await ffmpeg.mount(
    deps.workerFs,
    { blobs: [{ name: `input.${ext}`, data: file as unknown as Blob }] },
    mountDir,
  );

  const logs: string[] = [];
  const onLog = ({ message }: { message?: string }) => {
    if (message) logs.push(message);
  };
  ffmpeg.on('log', onLog);

  opts.onProgress?.({ stage: 'probing', codecLabel: 'Inspecting Stream', progress: 12 });
  await ffmpeg.exec(['-hide_banner', '-probesize', '20000000', '-analyzeduration', '5000000', '-i', inputPath]);
  ffmpeg.off('log', onLog);

  const probe = parseProbeLogs(logs);
  if (!probe.videoCodec) {
    await ffmpeg.unmount(mountDir).catch(() => {});
    await ffmpeg.deleteDir(mountDir).catch(() => {});
    throw new Error('No decodable video stream found in this file.');
  }

  const extractedSubs: ExtractedSubtitle[] = [];
  for (const s of probe.subStreams.slice(0, 4)) {
    if (!['subrip', 'srt', 'ass', 'ssa', 'webvtt', 'mov_text'].includes(s.codec)) continue;
    const subOut = `/sub_${Date.now()}_${s.index}.srt`;
    try {
      const code = await ffmpeg.exec([
        '-hide_banner',
        '-y',
        '-i',
        inputPath,
        '-map',
        `0:${s.index}`,
        '-f',
        'srt',
        subOut,
      ]);
      if (code === 0) {
        const raw = await ffmpeg.readFile(subOut);
        const text = typeof raw === 'string' ? raw : new TextDecoder('utf-8').decode(raw);
        if (text.trim()) {
          const label =
            s.lang !== 'und'
              ? `${s.lang.toUpperCase()} (Embedded)`
              : `Embedded Track ${s.index}`;
          extractedSubs.push({
            id: `mkvsub:${entry.id}:${s.index}`,
            videoId: entry.id,
            label,
            fileName: `${label}.srt`,
            rawText: text,
            format: 'srt',
            createdAt: Date.now(),
          });
        }
      }
    } catch {
      // ignore
    } finally {
      await ffmpeg.deleteFile(subOut).catch(() => {});
    }
  }

  const canCopyHevc =
    !opts.forceTranscode &&
    (probe.videoCodec === 'h264' ||
      (probe.videoCodec === 'hevc' && canBrowserPlayHevc(probe.pixFmt)));

  const mediaSource = new MediaSource();
  const streamUrl = URL.createObjectURL(mediaSource);
  let destroyed = false;
  let sourceBuffer: SourceBuffer | null = null;
  let pumping = false;
  let currentVideo: HTMLVideoElement | null = null;
  const loadedStarts = new Set<number>();

  const hevcMime = probe.pixFmt.includes('10')
    ? 'video/mp4; codecs="hvc1.2.4.L120.90, mp4a.40.2"'
    : 'video/mp4; codecs="hvc1.1.6.L120.90, mp4a.40.2"';

  const mime =
    canCopyHevc && probe.videoCodec === 'hevc'
      ? hevcMime
      : 'video/mp4; codecs="avc1.42E01E, mp4a.40.2"';

  const waitForIdle = (sb: SourceBuffer) =>
    new Promise<void>((resolve) => {
      if (!sb.updating) {
        resolve();
        return;
      }
      const fn = () => {
        sb.removeEventListener('updateend', fn);
        resolve();
      };
      sb.addEventListener('updateend', fn);
    });

  const isBuffered = (t: number) => {
    if (!sourceBuffer) return false;
    try {
      const b = sourceBuffer.buffered;
      for (let i = 0; i < b.length; i++) {
        if (t >= b.start(i) - 0.25 && t <= b.end(i) - 0.5) return true;
      }
    } catch {
      return false;
    }
    return false;
  };

  let segCounter = 0;
  const pumpWasm = async (anchor: number) => {
    if (destroyed || pumping || !sourceBuffer || mediaSource.readyState !== 'open') return;
    pumping = true;
    try {
      const startSlot = Math.max(0, Math.floor(anchor / SEG_DURATION) * SEG_DURATION);
      const lookahead = Math.min(2, Math.max(1, getPreferredMseLookahead()));
      const slots = lookahead === 1 ? [startSlot] : [startSlot, startSlot + SEG_DURATION];
      for (const slot of slots) {
        if (destroyed || mediaSource.readyState !== 'open') break;
        if (probe.durationSec > 0 && slot >= probe.durationSec) break;
        if (loadedStarts.has(slot) && isBuffered(slot + 1)) continue;

        const outSeg = `/seg_${segCounter++}.mp4`;
        const segDur =
          probe.durationSec > 0
            ? Math.min(SEG_DURATION, Math.max(1, probe.durationSec - slot))
            : SEG_DURATION;

        const args = [
          '-hide_banner',
          '-probesize',
          '20000000',
          '-analyzeduration',
          '5000000',
          '-ss',
          slot.toFixed(3),
          '-i',
          inputPath,
          '-t',
          segDur.toFixed(3),
          '-map',
          '0:v:0',
        ];
        if (probe.hasAudio) {
          args.push('-map', '0:a:0?');
        } else {
          args.push('-an');
        }
        if (canCopyHevc) {
          args.push('-c:v', 'copy');
          if (probe.videoCodec === 'hevc') args.push('-tag:v', 'hvc1');
        } else {
          args.push(
            '-vf',
            probe.width > 1280
              ? 'scale=1280:-2,format=yuv420p'
              : 'scale=trunc(iw/2)*2:trunc(ih/2)*2,format=yuv420p',
            '-c:v',
            'libx264',
            '-preset',
            'ultrafast',
            '-crf',
            '23',
            '-pix_fmt',
            'yuv420p',
          );
        }
        if (probe.hasAudio) {
          args.push('-c:a', 'aac', '-ac', '2', '-b:a', '160k');
        }
        args.push('-f', 'mp4', '-movflags', 'frag_keyframe+empty_moov+default_base_moof', outSeg);

        const code = await ffmpeg.exec(args);
        if (code !== 0) {
          await ffmpeg.deleteFile(outSeg).catch(() => {});
          break;
        }
        const data = await ffmpeg.readFile(outSeg);
        await ffmpeg.deleteFile(outSeg).catch(() => {});
        if (!(data instanceof Uint8Array) || data.byteLength < 64) break;
        const copy = new Uint8Array(data.byteLength);
        copy.set(data);

        if (destroyed || mediaSource.readyState !== 'open' || !sourceBuffer) break;
        await waitForIdle(sourceBuffer);
        if (destroyed || mediaSource.readyState !== 'open') break;
        try {
          if (sourceBuffer.mode !== 'segments') sourceBuffer.mode = 'segments';
        } catch {
          // ignore
        }
        sourceBuffer.timestampOffset = slot;
        sourceBuffer.appendBuffer(copy.buffer);
        await waitForIdle(sourceBuffer);
        loadedStarts.add(slot);

        const nowTime = currentVideo?.currentTime ?? anchor;
        if (nowTime > 32 && sourceBuffer && !sourceBuffer.updating) {
          try {
            const b = sourceBuffer.buffered;
            if (b.length > 0 && b.start(0) < nowTime - 24) {
              sourceBuffer.remove(b.start(0), nowTime - 20);
              await waitForIdle(sourceBuffer);
            }
          } catch {
            // ignore
          }
        }
      }
    } finally {
      pumping = false;
    }
  };

  mediaSource.addEventListener('sourceopen', () => {
    if (destroyed) return;
    try {
      sourceBuffer = mediaSource.addSourceBuffer(mime);
      if (probe.durationSec > 0 && Number.isFinite(probe.durationSec)) {
        mediaSource.duration = probe.durationSec;
      }
      void pumpWasm(currentVideo?.currentTime || 0);
    } catch {
      // ignore
    }
  });

  opts.onProgress?.({ stage: 'remuxing', codecLabel: formatCodecLabel(probe.videoCodec), progress: 100 });

  return {
    streamUrl,
    codecRaw: probe.videoCodec,
    codecLabel: formatCodecLabel(probe.videoCodec),
    audioCodecRaw: probe.audioCodec,
    durationSec: probe.durationSec,
    width: probe.width,
    height: probe.height,
    mode: 'mse-wasm',
    subtitles: extractedSubs,
    attachVideo: (video: HTMLVideoElement) => {
      currentVideo = video;
      const onTick = () => void pumpWasm(video.currentTime || 0);
      const onSeek = () => {
        pumping = false;
        void pumpWasm(video.currentTime || 0);
      };
      video.addEventListener('timeupdate', onTick);
      video.addEventListener('seeking', onSeek);
      return () => {
        video.removeEventListener('timeupdate', onTick);
        video.removeEventListener('seeking', onSeek);
      };
    },
    cleanup: () => {
      destroyed = true;
      URL.revokeObjectURL(streamUrl);
      void ffmpeg.unmount(mountDir).catch(() => {});
      void ffmpeg.deleteDir(mountDir).catch(() => {});
    },
  };
}

export async function decodeOrStreamVideo(
  entry: VideoEntryLike,
  opts: {
    forceTranscode?: boolean;
    signal?: AbortSignal;
    onProgress?: (p: ProgressUpdate) => void;
  },
  deps: BridgeDeps,
): Promise<DecodedVideoResult | null> {
  const workerSource = await getVideoWorkerSource(entry, deps.getFile);
  if (!workerSource) {
    throw new Error('Could not read video file from storage.');
  }

  const isLocalNativeLoopback =
    typeof workerSource === 'object' && '__nexusRangeUrl' in workerSource;
  const serverReady = await checkServerVideoAvailable();
  const avoidUpload = shouldAvoidRemoteVideoUpload() || isLocalNativeLoopback;

  if (serverReady && !avoidUpload && workerSource instanceof Blob && workerSource.size <= SERVER_MAX_FILE_BYTES) {
    const { sessionId, probe } = await uploadToServerSession(
      entry,
      workerSource,
      opts.signal,
      opts.onProgress,
    );

    const subtitles = await extractServerSubtitles(sessionId, entry.id, probe, opts.signal);
    if (subtitles.length > 0 && deps.saveSubtitles && deps.getSubtitles) {
      const existing = await deps.getSubtitles(entry.id).catch(() => []);
      const existingIds = new Set(existing.map((s) => s.id));
      const merged = [...subtitles.filter((s) => !existingIds.has(s.id)), ...existing];
      await deps.saveSubtitles(entry.id, merged).catch(() => {});
    }

    const hevcSupported =
      !opts.forceTranscode &&
      (probe.videoCodec !== 'hevc' || canBrowserPlayHevc(probe.pixFmt));

    const codecLabel = formatCodecLabel(probe.videoCodec);
    const primaryAudioCodec = probe.audioStreams[0]?.codec || '';

    if (hevcSupported) {
      opts.onProgress?.({
        stage: 'remuxing',
        codecLabel: `${codecLabel} + Stereo AAC`,
        progress: 62,
      });

      const prepRes = await fetch(
        resolveApiUrl(`/api/video/session/${encodeURIComponent(sessionId)}/prepare-remux?hevc=1&audioTrack=0`),
        { method: 'POST', signal: opts.signal },
      );
      if (!prepRes.ok) {
        throw new Error(`Remux start failed (${prepRes.status})`);
      }

      while (true) {
        if (opts.signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
        const pollRes = await fetch(
          resolveApiUrl(`/api/video/session/${encodeURIComponent(sessionId)}/prepare-remux?hevc=1&audioTrack=0`),
          { method: 'POST', signal: opts.signal },
        );
        const pollData = (await pollRes.json()) as {
          status: 'running' | 'ready' | 'error';
          progress: number;
          url?: string;
          error?: string;
        };
        if (pollData.status === 'ready' && pollData.url) {
          opts.onProgress?.({ stage: 'remuxing', codecLabel, progress: 100 });
          return {
            streamUrl: resolveApiUrl(pollData.url),
            codecRaw: probe.videoCodec,
            codecLabel,
            audioCodecRaw: primaryAudioCodec,
            durationSec: probe.durationSec,
            width: probe.width,
            height: probe.height,
            mode: 'remux',
            subtitles,
          };
        }
        if (pollData.status === 'error') {
          throw new Error(pollData.error || 'Server remux failed');
        }
        const pct = Math.min(99, 62 + Math.round((pollData.progress || 0) * 0.37));
        opts.onProgress?.({
          stage: 'remuxing',
          codecLabel: `${codecLabel} (Copying Video · Converting Audio)`,
          progress: pct,
        });
        await new Promise((r) => setTimeout(r, 180));
      }
    }

    if (typeof MediaSource !== 'undefined') {
      opts.onProgress?.({ stage: 'decoding', codecLabel: 'H.264 Stream Engine', progress: 100 });
      const mse = createServerMseController(sessionId, probe.durationSec, false, probe.pixFmt, 0);
      return {
        streamUrl: mse.streamUrl,
        attachVideo: mse.attachVideo,
        cleanup: mse.cleanup,
        codecRaw: probe.videoCodec,
        codecLabel: `${codecLabel} → H.264`,
        audioCodecRaw: primaryAudioCodec,
        durationSec: probe.durationSec,
        width: probe.width,
        height: probe.height,
        mode: 'mse-server',
        subtitles,
      };
    }
  }

  const totalSize = workerSource.size || entry.size || 0;
  if (
    typeof MediaSource !== 'undefined' &&
    (totalSize > 32 * 1024 * 1024 || isMkvOrComplexVideo(entry))
  ) {
    const res = await runSegmentedWasmMse(entry, workerSource, deps, opts);
    if (res.subtitles && res.subtitles.length > 0 && deps.saveSubtitles && deps.getSubtitles) {
      const existing = await deps.getSubtitles(entry.id).catch(() => []);
      const existingIds = new Set(existing.map((s) => s.id));
      const merged = [...res.subtitles.filter((s) => !existingIds.has(s.id)), ...existing];
      await deps.saveSubtitles(entry.id, merged).catch(() => {});
    }
    return res;
  }

  return null;
}

export function syncActiveMediaSession(opts: Parameters<typeof setupMediaSessionSync>[0]) {
  setupMediaSessionSync(opts);
}

export function attachGlobalBridge() {
  if (typeof window === 'undefined') return;
  installGlobalAudioUnlock();
  initInactivitySleep();
  initNexusQuickHub();
  preloadDefaultBatmanCover();

  const existing = ((window as unknown as Record<string, unknown>).__KURODECK_VIDEO_BRIDGE__ ||
    {}) as Record<string, unknown>;

  (window as unknown as Record<string, unknown>).__KURODECK_VIDEO_BRIDGE__ = {
    ...existing,
    isMkvOrComplexVideo,
    needsSoftwareAudioName,
    canBrowserPlayHevc,
    canBrowserPlayMkvNatively,
    checkServerVideoAvailable,
    isKnownNoAudio,
    checkAudioRequirementForNativeVideo,
    decodeWasmAudioSegment,
    getUnlockedAudioContext,
    isSharedAudioContext,
    registerAudioContext,
    decodeOrStreamVideo,
    getVideoWorkerSource,
    getNativeLoopbackUrl,
    probeVideoHeaderQuick,
    shouldAvoidRemoteVideoUpload,
    syncActiveMediaSession,
    updateMediaSessionPosition,
    clearMediaSession,
    getDefaultCoverDataUrl: getDefaultBatmanCoverDataUrl,
    registerSystemSleepHandler,
    parseMkvAudioTracksQuick,
    normalizeAudioLang,
    formatAudioLanguageLabel,
    getPreferredVideoAudioLang,
    setPreferredVideoAudioLang,
    getSavedVideoTrackChoice,
    setSavedVideoTrackChoice,
    pickPreferredAudioTrackIndex,
    isPcPlayerEnv,
    isEnglishAudioTrack,
    isJapaneseAudioTrack,
  };
}

attachGlobalBridge();
