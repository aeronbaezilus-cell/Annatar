/**
 * Bluetooth Connect / Disconnect Playback Preferences for NEXUS #1
 * Lets users independently choose whether playback keeps playing or pauses
 * when a Bluetooth audio device connects or disconnects.
 *
 * Persisted in localStorage under `nexus_bluetooth_playback_v1` (auto-backed up
 * by the `nexus_*` backup rule) and synced live to the Android native
 * MediaNotificationService (AudioDeviceCallback + ACTION_AUDIO_BECOMING_NOISY).
 * Zero extra runtime Bluetooth permissions required on Android 12–15.
 */

export type BtPlaybackAction = 'keep' | 'pause';

export interface BluetoothPlaybackPref {
  onConnect: BtPlaybackAction;
  onDisconnect: BtPlaybackAction;
}

const STORAGE_KEY = 'nexus_bluetooth_playback_v1';

const DEFAULT_PREF: BluetoothPlaybackPref = {
  onConnect: 'keep',
  onDisconnect: 'pause',
};

let cachedPref: BluetoothPlaybackPref | null = null;
let initialized = false;
let webDeviceListenerBound = false;
let lastAudioOutputCount = -1;
let pausedByWebBtDisconnect = false;
let webDeviceChangeTimer: number | null = null;
const changeListeners = new Set<(pref: BluetoothPlaybackPref) => void>();

function normalizePref(raw: unknown): BluetoothPlaybackPref {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_PREF };
  const obj = raw as Partial<BluetoothPlaybackPref>;
  return {
    onConnect: obj.onConnect === 'pause' ? 'pause' : 'keep',
    onDisconnect: obj.onDisconnect === 'keep' ? 'keep' : 'pause',
  };
}

function getBtPlugin(): {
  setBluetoothConfig?: (opts: {
    keepOnConnect: boolean;
    keepOnDisconnect: boolean;
  }) => Promise<unknown>;
  getBluetoothConfig?: () => Promise<{
    keepOnConnect?: boolean;
    keepOnDisconnect?: boolean;
  }>;
} | null {
  try {
    const cap = (window as unknown as {
      Capacitor?: {
        Plugins?: Record<string, Record<string, unknown>>;
      };
    })?.Capacitor;
    const plugin = cap?.Plugins?.MediaNotification;
    if (!plugin || typeof plugin.setBluetoothConfig !== 'function') return null;
    return plugin as {
      setBluetoothConfig?: (opts: {
        keepOnConnect: boolean;
        keepOnDisconnect: boolean;
      }) => Promise<unknown>;
      getBluetoothConfig?: () => Promise<{
        keepOnConnect?: boolean;
        keepOnDisconnect?: boolean;
      }>;
    };
  } catch {
    return null;
  }
}

export function isNativeBluetoothControlAvailable(): boolean {
  return getBtPlugin() !== null;
}

export function getBluetoothPlaybackPref(): BluetoothPlaybackPref {
  if (cachedPref) return { ...cachedPref };
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      cachedPref = normalizePref(JSON.parse(raw));
      return { ...cachedPref };
    }
  } catch {
    // ignore storage errors
  }
  cachedPref = { ...DEFAULT_PREF };
  return { ...cachedPref };
}

function pushPrefToNative(pref: BluetoothPlaybackPref): void {
  const plugin = getBtPlugin();
  if (!plugin?.setBluetoothConfig) return;
  try {
    void plugin
      .setBluetoothConfig({
        keepOnConnect: pref.onConnect === 'keep',
        keepOnDisconnect: pref.onDisconnect === 'keep',
      })
      .catch(() => {});
  } catch {
    // ignore plugin errors
  }
}

function emitChange(pref: BluetoothPlaybackPref): void {
  changeListeners.forEach((fn) => {
    try {
      fn({ ...pref });
    } catch {
      // ignore listener errors
    }
  });
  try {
    window.dispatchEvent(
      new CustomEvent('nexus:bluetooth-pref-changed', { detail: { ...pref } }),
    );
  } catch {
    // ignore event errors
  }
}

export function setBluetoothPlaybackPref(
  patch: Partial<BluetoothPlaybackPref>,
): BluetoothPlaybackPref {
  const current = getBluetoothPlaybackPref();
  const next = normalizePref({ ...current, ...patch });
  cachedPref = next;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore storage errors
  }
  pushPrefToNative(next);
  emitChange(next);
  return { ...next };
}

export function reloadBluetoothPrefCache(): BluetoothPlaybackPref {
  cachedPref = null;
  const pref = getBluetoothPlaybackPref();
  pushPrefToNative(pref);
  emitChange(pref);
  return pref;
}

function getActiveAudioElement(): HTMLAudioElement | null {
  try {
    const audios = Array.from(document.querySelectorAll('audio'));
    const playing = audios.find((a) => !a.paused && !a.ended && (a.currentSrc || a.src));
    if (playing) return playing;
    const withSrc = audios.find((a) => a.currentSrc || a.src);
    return withSrc || null;
  } catch {
    return null;
  }
}

function bindWebDeviceChangeFallback(): void {
  if (webDeviceListenerBound || typeof navigator === 'undefined') return;
  if (isNativeBluetoothControlAvailable()) return; // Native Android handles Bluetooth natively
  const md = navigator.mediaDevices;
  if (!md || typeof md.enumerateDevices !== 'function' || typeof md.addEventListener !== 'function') {
    return;
  }
  webDeviceListenerBound = true;

  const readAudioOutputCount = async (): Promise<number> => {
    try {
      const devices = await md.enumerateDevices();
      return devices.filter((d) => d.kind === 'audiooutput').length;
    } catch {
      return -1;
    }
  };

  void readAudioOutputCount().then((cnt) => {
    if (cnt >= 0) lastAudioOutputCount = cnt;
  });

  const handleChange = () => {
    if (webDeviceChangeTimer !== null) {
      window.clearTimeout(webDeviceChangeTimer);
    }
    webDeviceChangeTimer = window.setTimeout(async () => {
      webDeviceChangeTimer = null;
      const count = await readAudioOutputCount();
      if (count < 0) return;
      const prev = lastAudioOutputCount;
      lastAudioOutputCount = count;
      if (prev < 0 || count === prev) return;

      const pref = getBluetoothPlaybackPref();
      const audio = getActiveAudioElement();
      if (!audio) return;

      if (count < prev) {
        // Audio output disconnected
        if (pref.onDisconnect === 'pause' && !audio.paused) {
          pausedByWebBtDisconnect = true;
          try {
            audio.pause();
          } catch {
            // ignore
          }
        }
      } else {
        // Audio output connected
        if (pref.onConnect === 'pause' && !audio.paused) {
          pausedByWebBtDisconnect = false;
          try {
            audio.pause();
          } catch {
            // ignore
          }
        } else if (pref.onConnect === 'keep' && pausedByWebBtDisconnect && audio.paused) {
          pausedByWebBtDisconnect = false;
          try {
            void audio.play().catch(() => {});
          } catch {
            // ignore
          }
        }
      }
    }, 180);
  };

  try {
    md.addEventListener('devicechange', handleChange);
  } catch {
    // ignore unsupported browsers
  }

  // Clear auto-resume flag when playback starts normally or user pauses
  try {
    document.addEventListener(
      'play',
      (ev) => {
        if (ev.target instanceof HTMLAudioElement) {
          pausedByWebBtDisconnect = false;
        }
      },
      true,
    );
  } catch {
    // ignore
  }
}

export function initBluetoothPlaybackPrefs(): void {
  if (typeof window === 'undefined') return;
  const pref = getBluetoothPlaybackPref();
  pushPrefToNative(pref);
  if (initialized) return;
  initialized = true;
  bindWebDeviceChangeFallback();
}

export function formatBluetoothSummary(pref: BluetoothPlaybackPref): string {
  const connText = pref.onConnect === 'keep' ? 'keep playing' : 'pause';
  const discText = pref.onDisconnect === 'keep' ? 'keep playing' : 'pause';
  return `Connect: ${connText} · Disconnect: ${discText}`;
}

export function mountBluetoothSettingsCard(
  host: HTMLElement | null,
  onToast?: (msg: string) => void,
): void {
  if (!host) return;

  const isNative = isNativeBluetoothControlAvailable();

  const render = () => {
    if (!host.isConnected) return;
    const pref = getBluetoothPlaybackPref();
    host.innerHTML = '';

    const card = document.createElement('div');
    card.className = 'nexus-ps-card nexus-ps-slate space-y-2.5 rounded-xl border border-zinc-800 bg-zinc-950 p-3.5';
    card.setAttribute('data-nxbt-card', '1');

    const header = document.createElement('div');
    header.style.display = 'flex';
    header.style.alignItems = 'flex-start';
    header.style.justifyContent = 'space-between';
    header.style.gap = '10px';

    const titleBox = document.createElement('div');
    titleBox.style.minWidth = '0';
    const title = document.createElement('p');
    title.className = 'text-sm font-medium text-zinc-100';
    title.textContent = 'Bluetooth Playback';
    const desc = document.createElement('p');
    desc.className = 'text-[11px] text-zinc-400';
    desc.textContent = isNative
      ? 'Choose whether audio keeps playing or pauses when Bluetooth connects or disconnects.'
      : 'Saved to backup & applied on Android APK and supported browser audio routes.';
    titleBox.append(title, desc);

    const badge = document.createElement('span');
    badge.className = 'font-mono text-[10px] font-semibold';
    badge.style.color = '#67e8f9';
    badge.style.flexShrink = '0';
    badge.style.marginTop = '2px';
    badge.textContent = isNative ? 'LIVE' : 'SAVED';

    header.append(titleBox, badge);
    card.appendChild(header);

    const makeToggleBtn = (
      label: string,
      active: boolean,
      accent: 'cyan' | 'amber',
      onClick: () => void,
    ): HTMLButtonElement => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = label;
      b.setAttribute('aria-pressed', active ? 'true' : 'false');
      b.style.flex = '1';
      b.style.minWidth = '0';
      b.style.padding = '7px 10px';
      b.style.borderRadius = '8px';
      b.style.fontSize = '12px';
      b.style.fontWeight = active ? '700' : '500';
      b.style.cursor = 'pointer';
      b.style.transition = 'background 140ms ease, border-color 140ms ease, color 140ms ease';
      if (active) {
        b.style.border = accent === 'cyan' ? '1px solid #22d3ee' : '1px solid #fbbf24';
        b.style.background =
          accent === 'cyan' ? 'rgba(34,211,238,0.18)' : 'rgba(251,191,36,0.16)';
        b.style.color = accent === 'cyan' ? '#a5f3fc' : '#fde68a';
      } else {
        b.style.border = '1px solid rgba(255,255,255,0.12)';
        b.style.background = 'rgba(255,255,255,0.04)';
        b.style.color = '#d4d4d8';
      }
      b.onclick = onClick;
      return b;
    };

    const makeRow = (
      label: string,
      sub: string,
      currentValue: BtPlaybackAction,
      onSelect: (val: BtPlaybackAction) => void,
    ): HTMLDivElement => {
      const row = document.createElement('div');
      row.style.display = 'flex';
      row.style.flexDirection = 'column';
      row.style.gap = '6px';
      row.style.paddingTop = '4px';

      const meta = document.createElement('div');
      meta.style.display = 'flex';
      meta.style.alignItems = 'center';
      meta.style.justifyContent = 'space-between';
      meta.style.gap = '8px';

      const lbl = document.createElement('span');
      lbl.className = 'text-xs font-medium text-zinc-200';
      lbl.textContent = label;

      const hint = document.createElement('span');
      hint.className = 'text-[10px] text-zinc-400';
      hint.textContent = sub;

      meta.append(lbl, hint);

      const seg = document.createElement('div');
      seg.style.display = 'flex';
      seg.style.gap = '6px';

      seg.append(
        makeToggleBtn('Keep Playing', currentValue === 'keep', 'cyan', () => onSelect('keep')),
        makeToggleBtn('Pause', currentValue === 'pause', 'amber', () => onSelect('pause')),
      );

      row.append(meta, seg);
      return row;
    };

    card.appendChild(
      makeRow(
        'When Bluetooth Connects',
        pref.onConnect === 'keep' ? 'Keeps or resumes audio' : 'Pauses playback',
        pref.onConnect,
        (val) => {
          setBluetoothPlaybackPref({ onConnect: val });
          onToast?.(
            val === 'keep'
              ? 'Bluetooth connect: keep playing'
              : 'Bluetooth connect: pause playback',
          );
          render();
        },
      ),
    );

    card.appendChild(
      makeRow(
        'When Bluetooth Disconnects',
        pref.onDisconnect === 'keep' ? 'Plays through speaker' : 'Pauses immediately',
        pref.onDisconnect,
        (val) => {
          setBluetoothPlaybackPref({ onDisconnect: val });
          onToast?.(
            val === 'keep'
              ? 'Bluetooth disconnect: keep playing'
              : 'Bluetooth disconnect: pause playback',
          );
          render();
        },
      ),
    );

    const foot = document.createElement('p');
    foot.className = 'text-[10px] text-zinc-500';
    foot.style.paddingTop = '2px';
    foot.textContent = formatBluetoothSummary(pref);
    card.appendChild(foot);

    host.appendChild(card);
  };

  const listener = () => {
    if (!host.isConnected) {
      changeListeners.delete(listener);
      return;
    }
    render();
  };
  changeListeners.add(listener);
  render();
}
