/**
 * Native Android Background Playback bridge for NEXUS #1.
 * Routes audio playback into MediaNotificationService's native android.media.MediaPlayer
 * on the Android APK so music KEEPS PLAYING (and auto-advances, responds to lockscreen/
 * notification/headset buttons) even when the user taps "Clear All" (trash can) in Recents.
 *
 * Web & PC desktop playback are completely untouched.
 */

export interface NativeQueueItem {
  id: string;
  absolutePath?: string;
  url?: string;
  title: string;
  artist: string;
  album: string;
  durationMs: number;
  isFavorite?: boolean;
}

export interface NativePlaybackState {
  active: boolean;
  playing: boolean;
  trackId: string;
  title: string;
  artist: string;
  album: string;
  positionMs: number;
  durationMs: number;
  playbackRate: number;
  queueIndex: number;
  isFavorite: boolean;
  completed?: boolean;
  error?: boolean;
}

interface MediaNotificationBgPlugin {
  nativePlayTrack?: (opts: Record<string, unknown>) => Promise<{ started?: boolean }>;
  nativeSyncQueue?: (opts: Record<string, unknown>) => Promise<void>;
  nativePause?: () => Promise<void>;
  nativeResume?: () => Promise<void>;
  nativeSeek?: (opts: { positionMs: number }) => Promise<void>;
  nativeSetVolume?: (opts: { volume: number }) => Promise<void>;
  nativeSetPlaybackRate?: (opts: { rate: number }) => Promise<void>;
  nativeSetFavorite?: (opts: { isFavorite: boolean }) => Promise<void>;
  nativeStop?: () => Promise<void>;
  nativeNext?: () => Promise<void>;
  nativePrev?: () => Promise<void>;
  getNativePlaybackState?: () => Promise<NativePlaybackState>;
  isBatteryOptimizationIgnored?: () => Promise<{ ignored?: boolean }>;
  requestIgnoreBatteryOptimizations?: () => Promise<{ requested?: boolean; ignored?: boolean }>;
  addListener?: (
    event: string,
    cb: (ev: NativePlaybackState) => void,
  ) => Promise<{ remove?: () => void }> | { remove?: () => void };
}

function getBgPlugin(): MediaNotificationBgPlugin | null {
  if (typeof window === 'undefined') return null;
  try {
    const cap = (window as unknown as {
      Capacitor?: {
        isNativePlatform?: () => boolean;
        Plugins?: { MediaNotification?: MediaNotificationBgPlugin };
      };
    }).Capacitor;
    if (!cap?.Plugins?.MediaNotification) return null;
    if (typeof cap.isNativePlatform === 'function' && !cap.isNativePlatform()) return null;
    return cap.Plugins.MediaNotification;
  } catch {
    return null;
  }
}

let activeNativeAudio = false;
let activeNativeTrackId = '';

export function isNativeBackgroundAudioAvailable(): boolean {
  const p = getBgPlugin();
  return Boolean(p && typeof p.nativePlayTrack === 'function');
}

export function isNativeAudioActive(): boolean {
  return activeNativeAudio;
}

export function getNativeTrackId(): string {
  return activeNativeTrackId;
}

export function setNativeAudioActive(active: boolean, trackId = ''): void {
  activeNativeAudio = active;
  activeNativeTrackId = active ? trackId : '';
  try {
    (window as unknown as Record<string, unknown>).__NX_NATIVE_AUDIO_ACTIVE__ = active;
    (window as unknown as Record<string, unknown>).__NX_NATIVE_TRACK_ID__ = active ? trackId : '';
  } catch {
    // ignore
  }
}

export async function startNativeTrack(opts: {
  id: string;
  absolutePath?: string;
  url?: string;
  title: string;
  artist: string;
  album: string;
  durationMs: number;
  positionMs: number;
  playbackRate: number;
  volume: number;
  isFavorite: boolean;
  queue: NativeQueueItem[];
  queueIndex: number;
  repeatMode: string;
  shuffle: boolean;
  artworkBase64?: string | null;
}): Promise<boolean> {
  const p = getBgPlugin();
  if (!p?.nativePlayTrack) return false;
  if (!opts.absolutePath && !opts.url) return false;
  try {
    const res = await p.nativePlayTrack({
      id: opts.id,
      absolutePath: opts.absolutePath || '',
      url: opts.url || '',
      title: opts.title || 'NEXUS #1',
      artist: opts.artist || '<unknown>',
      album: opts.album || 'NEXUS #1',
      durationMs: Math.max(0, Math.round(opts.durationMs || 0)),
      positionMs: Math.max(0, Math.round(opts.positionMs || 0)),
      playbackRate: opts.playbackRate > 0 ? opts.playbackRate : 1,
      volume: Math.max(0, Math.min(1, Number.isFinite(opts.volume) ? opts.volume : 1)),
      isFavorite: Boolean(opts.isFavorite),
      queueJson: JSON.stringify(opts.queue.slice(0, 400)),
      queueIndex: Math.max(0, opts.queueIndex),
      repeatMode: opts.repeatMode || 'off',
      shuffle: Boolean(opts.shuffle),
      artworkBase64: opts.artworkBase64 || undefined,
    });
    if (res?.started) {
      setNativeAudioActive(true, opts.id);
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function syncNativeQueue(opts: {
  queue: NativeQueueItem[];
  queueIndex: number;
  repeatMode: string;
  shuffle: boolean;
}): void {
  const p = getBgPlugin();
  if (!p?.nativeSyncQueue || !activeNativeAudio) return;
  void p
    .nativeSyncQueue({
      queueJson: JSON.stringify(opts.queue.slice(0, 400)),
      queueIndex: Math.max(0, opts.queueIndex),
      repeatMode: opts.repeatMode || 'off',
      shuffle: Boolean(opts.shuffle),
    })
    .catch(() => {});
}

export function pauseNativeAudio(): void {
  const p = getBgPlugin();
  if (!p?.nativePause || !activeNativeAudio) return;
  void p.nativePause().catch(() => {});
}

export function resumeNativeAudio(): void {
  const p = getBgPlugin();
  if (!p?.nativeResume || !activeNativeAudio) return;
  void p.nativeResume().catch(() => {});
}

export function seekNativeAudio(positionSec: number): void {
  const p = getBgPlugin();
  if (!p?.nativeSeek || !activeNativeAudio) return;
  void p.nativeSeek({ positionMs: Math.max(0, Math.round(positionSec * 1000)) }).catch(() => {});
}

export function setNativeVolume(volume: number): void {
  const p = getBgPlugin();
  if (!p?.nativeSetVolume || !activeNativeAudio) return;
  void p.nativeSetVolume({ volume: Math.max(0, Math.min(1, volume)) }).catch(() => {});
}

export function setNativePlaybackRate(rate: number): void {
  const p = getBgPlugin();
  if (!p?.nativeSetPlaybackRate || !activeNativeAudio) return;
  void p.nativeSetPlaybackRate({ rate: rate > 0 ? rate : 1 }).catch(() => {});
}

export function setNativeFavorite(isFavorite: boolean): void {
  const p = getBgPlugin();
  if (!p?.nativeSetFavorite || !activeNativeAudio) return;
  void p.nativeSetFavorite({ isFavorite: Boolean(isFavorite) }).catch(() => {});
}

export function stopNativeAudio(): void {
  const p = getBgPlugin();
  setNativeAudioActive(false, '');
  if (!p?.nativeStop) return;
  void p.nativeStop().catch(() => {});
}

export async function getNativePlaybackState(): Promise<NativePlaybackState | null> {
  const p = getBgPlugin();
  if (!p?.getNativePlaybackState) return null;
  try {
    const state = await p.getNativePlaybackState();
    if (state && typeof state === 'object') {
      if (state.active) {
        setNativeAudioActive(true, state.trackId || '');
      } else {
        setNativeAudioActive(false, '');
      }
      return state;
    }
    return null;
  } catch {
    return null;
  }
}

export function subscribeNativePlaybackState(cb: (state: NativePlaybackState) => void): () => void {
  const p = getBgPlugin();
  if (!p?.addListener) return () => {};
  let removed = false;
  let handle: { remove?: () => void } | null = null;
  try {
    const maybe = p.addListener('nativePlaybackState', (ev) => {
      if (removed || !ev) return;
      if (ev.active) {
        setNativeAudioActive(true, ev.trackId || '');
      } else {
        setNativeAudioActive(false, '');
      }
      cb(ev);
    });
    Promise.resolve(maybe)
      .then((h) => {
        if (removed) h?.remove?.();
        else handle = h || null;
      })
      .catch(() => {});
  } catch {
    // ignore
  }
  return () => {
    removed = true;
    try {
      handle?.remove?.();
    } catch {
      // ignore
    }
  };
}

export function mountBackgroundPlaybackSettingsCard(host: HTMLElement | null): void {
  if (!host) return;
  const p = getBgPlugin();
  // Only show the native Clear-All battery exemption card on the Android APK
  if (!p || typeof p.isBatteryOptimizationIgnored !== 'function') {
    host.innerHTML = '';
    return;
  }

  const render = async () => {
    let ignored = false;
    try {
      const res = await p.isBatteryOptimizationIgnored?.();
      ignored = Boolean(res?.ignored);
    } catch {
      ignored = false;
    }
    if (!host.isConnected) return;
    host.innerHTML = '';

    const card = document.createElement('div');
    card.className = 'nexus-ps-card nexus-ps-slate space-y-2 rounded-xl border border-zinc-800 bg-zinc-950 p-3.5';

    const row = document.createElement('div');
    row.style.display = 'flex';
    row.style.alignItems = 'center';
    row.style.justifyContent = 'space-between';
    row.style.gap = '10px';

    const left = document.createElement('div');
    const title = document.createElement('p');
    title.className = 'text-sm font-medium text-zinc-100';
    title.textContent = 'Keep Playing After Clear All';
    const desc = document.createElement('p');
    desc.className = 'text-[11px] text-zinc-400';
    desc.textContent = ignored
      ? 'Active — native background player survives Clear All in Recents.'
      : 'Allow Unrestricted battery so Android Go never stops music when you tap the trash can.';
    left.append(title, desc);

    row.appendChild(left);
    if (!ignored && typeof p.requestIgnoreBatteryOptimizations === 'function') {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = 'Allow';
      btn.style.height = '30px';
      btn.style.padding = '0 12px';
      btn.style.borderRadius = '8px';
      btn.style.flexShrink = '0';
      btn.style.border = '1px solid rgba(34,211,238,0.5)';
      btn.style.background = 'rgba(6,182,212,0.16)';
      btn.style.color = '#a5f3fc';
      btn.style.fontSize = '11px';
      btn.style.fontWeight = '600';
      btn.style.cursor = 'pointer';
      btn.onclick = async () => {
        try {
          await p.requestIgnoreBatteryOptimizations?.();
        } catch {
          // ignore
        }
        window.setTimeout(() => void render(), 1200);
      };
      row.appendChild(btn);
    } else if (ignored) {
      const badge = document.createElement('span');
      badge.textContent = 'On';
      badge.style.padding = '3px 9px';
      badge.style.borderRadius = '999px';
      badge.style.fontSize = '11px';
      badge.style.fontWeight = '700';
      badge.style.background = 'rgba(16,185,129,0.2)';
      badge.style.color = '#6ee7b7';
      badge.style.border = '1px solid rgba(52,211,153,0.45)';
      badge.style.flexShrink = '0';
      row.appendChild(badge);
    }

    card.appendChild(row);
    host.appendChild(card);
  };

  void render();
}
