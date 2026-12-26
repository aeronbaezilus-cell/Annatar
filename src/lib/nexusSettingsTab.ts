/**
 * Dedicated Settings Workspace Tab for NEXUS #1
 * Sits in the bottom navigation bar alongside Audio, PDFs, Files & Wallpapers
 * so the Player Settings wheel isn't overcrowded.
 * Includes a prominent one-tap "Reload App" button to reclaim RAM when lagging
 * after large video/song uploads, without losing any saved library or settings.
 */

import { getDiyTheme, setDiyTheme, type DiyBackdropStyle } from './nexusDiyTheme';

export interface SettingsTabActions {
  getAudioCount: () => number;
  getVideoCount: () => number;
  getPdfCount: () => number;
  getGestureLockEnabled: () => boolean;
  getBatchStatusLabel: () => string;
  getThemeLabel: () => string;
  getLockScreenEnabled: () => boolean;
  openPlayerSettingsWheel: () => void;
  openLibraryStats: () => void;
  openMonthlyRecap: () => void;
  openVideoBatch: () => void;
  openVideoToMp3: () => void;
  openVideoToGif: () => void;
  open4kCapture: () => void;
  openDiyThemes: () => void;
  openLockScreenSettings: () => void;
  openLetterColor: () => void;
  openLineColor: () => void;
  openDataSaver: () => void;
  openPcWorkflow: () => void;
  openPermissions: () => void;
  getVoicePermissionLabel?: () => string;
  requestVoicePermission?: () => void;
  openVoiceAppSettings?: () => void;
  openGestureSecurity: () => void;
  exportBackup: () => void;
  importBackupFile: (file: File) => void;
  downloadOfflineHtml: () => void;
  mountBackgroundCard?: (el: HTMLElement | null) => void;
  mountSongResumeCard?: (el: HTMLElement | null) => void;
  mountAutoBackupCard?: (el: HTMLElement | null) => void;
  softRefresh: () => void;
  showToast: (msg: string) => void;
  openUploadToFolder?: () => void;
  openRemoveAllVideos?: () => void;
}

const STYLE_ID = 'nexus-settings-tab-styles';
const HW_DECODE_KEY = 'nexus_hw_video_decode_v1';
const DECODER_MODE_KEY = 'nexus_video_decoder_mode_v1';
const PREV_BACKDROP_KEY = 'nexus_prev_backdrop_v1';

let actions: SettingsTabActions | null = null;
let activeHost: HTMLElement | null = null;
let stylesInjected = false;
let themeObserver: MutationObserver | null = null;
let hwListenerBound = false;
let oledListenerBound = false;
let hwProbeDone = false;
let quotaCache: { usage: number; quota: number } | null = null;
let reloadingNow = false;

export function isOledModeEnabled(): boolean {
  try {
    const bg = getDiyTheme().backdropStyle;
    return bg === 'oled' || bg === 'oled-hc';
  } catch {
    return false;
  }
}

export function setOledModeEnabled(enabled: boolean, opts?: { silent?: boolean }): boolean {
  const nextOn = Boolean(enabled);
  try {
    const current = getDiyTheme().backdropStyle;
    if (nextOn) {
      if (current !== 'oled' && current !== 'oled-hc') {
        try {
          localStorage.setItem(PREV_BACKDROP_KEY, current);
        } catch {
          // ignore
        }
      }
      setDiyTheme({ backdropStyle: 'oled' });
    } else {
      let restore: DiyBackdropStyle = 'dark';
      try {
        const saved = localStorage.getItem(PREV_BACKDROP_KEY);
        if (
          saved === 'dark' ||
          saved === 'grid' ||
          saved === 'obsidian' ||
          saved === 'parchment' ||
          saved === 'filigree'
        ) {
          restore = saved;
        }
      } catch {
        // ignore
      }
      setDiyTheme({ backdropStyle: restore });
    }
  } catch {
    // ignore
  }

  document.querySelectorAll('[data-nxst-oled-root]').forEach((el) => {
    syncOledToggleUI(el as HTMLElement);
  });

  if (!opts?.silent) {
    try {
      actions?.showToast(
        nextOn
          ? 'True-Black OLED Mode ON (#000000 battery saver)'
          : 'True-Black OLED Mode OFF',
      );
    } catch {
      // ignore
    }
  }
  return nextOn;
}

function syncOledToggleUI(container: HTMLElement): void {
  const enabled = isOledModeEnabled();
  const sw = container.querySelector('[data-act="toggle-oled"]') as HTMLButtonElement | null;
  if (sw) {
    sw.setAttribute('aria-checked', enabled ? 'true' : 'false');
    sw.dataset.oledOn = enabled ? '1' : '0';
  }
  const badge = container.querySelector('[data-nxst-oled-badge]') as HTMLElement | null;
  if (badge) {
    badge.textContent = enabled ? '#000000' : 'Off';
    badge.dataset.oledOn = enabled ? '1' : '0';
  }
  const desc = container.querySelector('[data-nxst-oled-desc]');
  if (desc) {
    desc.textContent = enabled
      ? 'Pure #000000 black active across player, bars & menus to save OLED battery.'
      : 'Turns backgrounds pure #000000 black to save battery on OLED/AMOLED screens.';
  }
}

function bindOledEventsOnce(): void {
  if (oledListenerBound || typeof window === 'undefined') return;
  oledListenerBound = true;
  const syncAll = () => {
    document.querySelectorAll('[data-nxst-oled-root]').forEach((el) => {
      syncOledToggleUI(el as HTMLElement);
    });
  };
  window.addEventListener('nexus:diy-theme-changed', syncAll);
}

function renderOledToggleCardHtml(): string {
  const enabled = isOledModeEnabled();
  return `
    <div class="nxset-hw-card nxset-oled-card" data-nxst-oled-root="1">
      <button type="button" class="nxset-hw-btn nxset-oled-btn" role="switch" aria-checked="${enabled ? 'true' : 'false'}" data-oled-on="${enabled ? '1' : '0'}" data-act="toggle-oled">
        <span class="nxset-row-left">
          <span class="nxset-row-ic oled-ic">${ICONS.moon}</span>
          <span class="nxset-row-text">
            <span class="nxset-row-name">True-Black OLED Mode</span>
            <span class="nxset-row-sub nxset-hw-sub" data-nxst-oled-desc>${
              enabled
                ? 'Pure #000000 black active across player, bars &amp; menus to save OLED battery.'
                : 'Turns backgrounds pure #000000 black to save battery on OLED/AMOLED screens.'
            }</span>
          </span>
        </span>
        <span class="nxset-hw-right">
          <span class="nxset-badge nxset-oled-badge" data-nxst-oled-badge data-oled-on="${enabled ? '1' : '0'}">${enabled ? '#000000' : 'Off'}</span>
          <span class="nxset-switch-track" aria-hidden="true"><span class="nxset-switch-thumb"></span></span>
        </span>
      </button>
    </div>
  `;
}

export function getHwVideoDecodeEnabled(): boolean {
  try {
    return localStorage.getItem(HW_DECODE_KEY) !== '0';
  } catch {
    return true;
  }
}

export function getSavedVideoDecoderMode(): 'HW' | 'HW+' | 'SW' {
  if (!getHwVideoDecodeEnabled()) return 'SW';
  try {
    const saved = localStorage.getItem(DECODER_MODE_KEY);
    if (saved === 'HW+') return 'HW+';
  } catch {
    // ignore
  }
  return 'HW';
}

export function setHwVideoDecodeEnabled(
  enabled: boolean,
  opts?: { silent?: boolean; fromPlayer?: boolean; mode?: 'HW' | 'HW+' | 'SW' },
): boolean {
  const nextEnabled = Boolean(enabled);
  const nextMode: 'HW' | 'HW+' | 'SW' = nextEnabled
    ? opts?.mode === 'HW+'
      ? 'HW+'
      : 'HW'
    : 'SW';
  try {
    localStorage.setItem(HW_DECODE_KEY, nextEnabled ? '1' : '0');
    localStorage.setItem(DECODER_MODE_KEY, nextMode);
  } catch {
    // ignore storage errors
  }

  if (!opts?.fromPlayer) {
    try {
      const vc = (window as any).__NEXUS_VIDEO_PLAYER_CONTROLS__;
      if (vc && typeof vc.setDecoderMode === 'function') {
        vc.setDecoderMode(nextMode);
      }
    } catch {
      // ignore
    }
  }

  try {
    window.dispatchEvent(
      new CustomEvent('nexus:hw-video-decode-changed', {
        detail: { enabled: nextEnabled, mode: nextMode, fromPlayer: Boolean(opts?.fromPlayer) },
      }),
    );
  } catch {
    // ignore
  }

  document.querySelectorAll('[data-nxst-hw-root]').forEach((el) => {
    syncHwToggleUI(el as HTMLElement);
  });

  if (!opts?.silent) {
    try {
      actions?.showToast(
        nextEnabled
          ? 'Hardware Video Decoding ON (MKV / HEVC smooth playback)'
          : 'Hardware Video Decoding OFF (SW fallback decoder)',
      );
    } catch {
      // ignore
    }
  }
  return nextEnabled;
}

function getHwDecodeStatusText(enabled: boolean): string {
  if (!enabled) {
    return 'SW fallback active · Best if a file shows green frames or glitches.';
  }
  const info = (typeof window !== 'undefined' && (window as any).__NEXUS_HW_DECODE_INFO__) || null;
  if (info && info.hevcHardwareSupported) {
    return 'HEVC HW ready · Uses phone GPU decoder for smooth large MKV/HEVC videos.';
  }
  if (info && info.hardwareAccelerated) {
    return 'GPU HW ready · Uses hardware decoding for smooth large MKV/HEVC videos.';
  }
  return 'Uses phone GPU decoder for smooth large MKV/HEVC videos. Turn off if glitches appear.';
}

function syncHwToggleUI(container: HTMLElement): void {
  const enabled = getHwVideoDecodeEnabled();
  const mode = getSavedVideoDecoderMode();
  const sw = container.querySelector('[data-act="toggle-hw-decode"]') as HTMLButtonElement | null;
  if (sw) {
    sw.setAttribute('aria-checked', enabled ? 'true' : 'false');
    sw.dataset.hwOn = enabled ? '1' : '0';
  }
  const badge = container.querySelector('[data-nxst-hw-badge]');
  if (badge) {
    badge.textContent = enabled ? `${mode} ON` : 'SW';
    (badge as HTMLElement).dataset.hwOn = enabled ? '1' : '0';
  }
  const desc = container.querySelector('[data-nxst-hw-desc]');
  if (desc) {
    desc.textContent = getHwDecodeStatusText(enabled);
  }
}

async function probeHwCodecInfoOnce(): Promise<void> {
  if (hwProbeDone) return;
  hwProbeDone = true;
  try {
    const cap = (window as any).Capacitor?.Plugins?.InternalStorage;
    if (cap && typeof cap.requestHardwareAcceleration === 'function') {
      const res = await cap.requestHardwareAcceleration({
        keepScreenOn: false,
        preferHighRes: getHwVideoDecodeEnabled(),
      });
      if (res && typeof res === 'object') {
        (window as any).__NEXUS_HW_DECODE_INFO__ = {
          ...(window as any).__NEXUS_HW_DECODE_INFO__,
          hardwareAccelerated: Boolean(
            res.windowHardwareAccelerated || res.webViewHardwareAccelerated || res.layerTypeHardware,
          ),
          hevcHardwareSupported: Boolean(
            res.hevcHardwareSupported || res.supports4kHardwareDecoding,
          ),
          preferredHevcDecoder:
            typeof res.preferredHevcDecoder === 'string'
              ? res.preferredHevcDecoder
              : typeof res.preferredDecoder === 'string'
                ? res.preferredDecoder
                : '',
        };
        document.querySelectorAll('[data-nxst-hw-root]').forEach((el) => {
          syncHwToggleUI(el as HTMLElement);
        });
        return;
      }
    }
    if (typeof navigator !== 'undefined' && (navigator as any).mediaCapabilities?.decodingInfo) {
      const hevcRes = await (navigator as any).mediaCapabilities.decodingInfo({
        type: 'file',
        video: {
          contentType: 'video/mp4; codecs="hvc1.1.6.L120.90"',
          width: 1920,
          height: 1080,
          bitrate: 8000000,
          framerate: 30,
        },
      });
      if (hevcRes && hevcRes.supported) {
        (window as any).__NEXUS_HW_DECODE_INFO__ = {
          ...(window as any).__NEXUS_HW_DECODE_INFO__,
          hardwareAccelerated: Boolean(hevcRes.powerEfficient || hevcRes.smooth),
          hevcHardwareSupported: Boolean(hevcRes.powerEfficient),
        };
        document.querySelectorAll('[data-nxst-hw-root]').forEach((el) => {
          syncHwToggleUI(el as HTMLElement);
        });
      }
    }
  } catch {
    // ignore capability probe errors
  }
}

function bindHwEventsOnce(): void {
  if (hwListenerBound || typeof window === 'undefined') return;
  hwListenerBound = true;
  const syncAll = () => {
    document.querySelectorAll('[data-nxst-hw-root]').forEach((el) => {
      syncHwToggleUI(el as HTMLElement);
    });
  };
  window.addEventListener('nexus:hw-video-decode-changed', syncAll);
  window.addEventListener('nexus:hw-codec-info', syncAll);
}

function renderHwDecodeCardHtml(): string {
  const enabled = getHwVideoDecodeEnabled();
  const mode = getSavedVideoDecoderMode();
  return `
    <div class="nxset-hw-card" data-nxst-hw-root="1">
      <button type="button" class="nxset-hw-btn" role="switch" aria-checked="${enabled ? 'true' : 'false'}" data-hw-on="${enabled ? '1' : '0'}" data-act="toggle-hw-decode">
        <span class="nxset-row-left">
          <span class="nxset-row-ic emerald">${ICONS.chip}</span>
          <span class="nxset-row-text">
            <span class="nxset-row-name">Hardware Video Decoding</span>
            <span class="nxset-row-sub nxset-hw-sub" data-nxst-hw-desc>${getHwDecodeStatusText(enabled)}</span>
          </span>
        </span>
        <span class="nxset-hw-right">
          <span class="nxset-badge nxset-hw-badge" data-nxst-hw-badge data-hw-on="${enabled ? '1' : '0'}">${enabled ? `${mode} ON` : 'SW'}</span>
          <span class="nxset-switch-track" aria-hidden="true"><span class="nxset-switch-thumb"></span></span>
        </span>
      </button>
    </div>
  `;
}

export function setSettingsTabActions(next: SettingsTabActions): void {
  actions = next;
  if (activeHost && document.body.contains(activeHost)) {
    updateDynamicValues(activeHost);
  }
}

export function triggerAppReload(showToast?: (msg: string) => void): void {
  if (reloadingNow) return;
  reloadingNow = true;
  try {
    showToast?.('Reloading app — all saved files stay safe…');
  } catch {
    // ignore
  }
  try {
    window.dispatchEvent(new CustomEvent('nexus:before-reload'));
  } catch {
    // ignore
  }
  window.setTimeout(() => {
    try {
      window.location.reload();
    } catch {
      window.location.href = window.location.href;
    }
  }, 140);
}

function formatGb(bytes: number): string {
  const b = Math.max(0, Number(bytes) || 0);
  if (b >= 1024 * 1024 * 1024) return `${(b / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  if (b >= 1024 * 1024) return `${(b / (1024 * 1024)).toFixed(1)} MB`;
  if (b >= 1024) return `${Math.round(b / 1024)} KB`;
  return `${b} B`;
}

async function fetchStorageQuota(host: HTMLElement): Promise<void> {
  try {
    if (typeof navigator !== 'undefined' && navigator.storage && navigator.storage.estimate) {
      const est = await navigator.storage.estimate();
      if (typeof est.quota === 'number' && est.quota > 0) {
        quotaCache = { usage: Number(est.usage) || 0, quota: est.quota };
        updateStorageReadout(host);
      }
    }
  } catch {
    // ignore
  }
}

function updateStorageReadout(host: HTMLElement): void {
  const textEl = host.querySelector('[data-nxst-quota-text]');
  const fillEl = host.querySelector('[data-nxst-quota-fill]') as HTMLElement | null;
  if (!textEl || !fillEl) return;
  if (!quotaCache) {
    textEl.textContent = 'Storage usage ready when supported by device';
    fillEl.style.width = '0%';
    return;
  }
  const free = Math.max(0, quotaCache.quota - quotaCache.usage);
  const pct = Math.min(100, Math.max(1, Math.round((quotaCache.usage / quotaCache.quota) * 100)));
  textEl.textContent = `${formatGb(quotaCache.usage)} used · ${formatGb(free)} free`;
  fillEl.style.width = `${pct}%`;
}

function updateDynamicValues(host: HTMLElement): void {
  if (!actions) return;
  const setTxt = (sel: string, val: string) => {
    const el = host.querySelector(sel);
    if (el && el.textContent !== val) el.textContent = val;
  };
  const songs = actions.getAudioCount();
  const vids = actions.getVideoCount();
  setTxt('[data-nxset-sub-stats]', `${songs} songs · ${vids} videos`);
  setTxt('[data-nxset-badge-batch]', actions.getBatchStatusLabel());
  setTxt('[data-nxset-badge-theme]', actions.getThemeLabel());
  setTxt('[data-nxset-badge-lock]', actions.getLockScreenEnabled() ? 'On' : 'Off');
  setTxt('[data-nxset-badge-vault]', actions.getGestureLockEnabled() ? 'On' : 'Off');
  setTxt('[data-nxset-badge-voice]', actions.getVoicePermissionLabel ? actions.getVoicePermissionLabel() : 'Ask');
  setTxt('[data-nxset-badge-lib]', `${songs + vids + actions.getPdfCount()} files`);
  syncHwToggleUI(host);
  syncOledToggleUI(host);
  updateStorageReadout(host);
}

function injectStyles(): void {
  if (stylesInjected && document.getElementById(STYLE_ID)) return;
  stylesInjected = true;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    /* Clean default dark styling (zero backdrop-filter for low-RAM Android Go) */
    .nxset-root {
      width: 100%;
      max-width: 720px;
      margin: 0 auto;
      padding: 16px 14px 116px;
      box-sizing: border-box;
      display: flex;
      flex-direction: column;
      gap: 14px;
      color: #f4f4f5;
      font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    }
    .nxset-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 2px 2px 8px;
      border-bottom: 1px solid #222630;
    }
    .nxset-kicker {
      font-size: 10px;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.09em;
      color: #9ca3af;
    }
    .nxset-slash { display: none; }
    .nxset-title {
      font-size: 20px;
      font-weight: 700;
      color: #ffffff;
      margin: 1px 0 0;
    }
    .nxset-hdr-reload {
      min-height: 38px;
      padding: 0 12px;
      border-radius: 10px;
      border: 1px solid #334155;
      background: #1b2230;
      color: #93c5fd;
      font-size: 12px;
      font-weight: 700;
      display: inline-flex;
      align-items: center;
      gap: 6px;
      cursor: pointer;
      flex-shrink: 0;
    }
    .nxset-hdr-reload:active { background: #263146; }
    .nxset-reload-card {
      background: #151922;
      border: 1px solid #2a3346;
      border-radius: 16px;
      padding: 14px;
      display: flex;
      flex-direction: column;
      gap: 10px;
    }
    .nxset-reload-top {
      display: flex;
      align-items: flex-start;
      gap: 10px;
    }
    .nxset-reload-ic {
      width: 38px;
      height: 38px;
      border-radius: 11px;
      background: #1d2940;
      border: 1px solid #32476e;
      color: #60a5fa;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }
    .nxset-reload-heading {
      font-size: 14px;
      font-weight: 700;
      color: #ffffff;
      margin: 0;
    }
    .nxset-reload-desc {
      font-size: 12px;
      color: #a1a1aa;
      margin: 2px 0 0;
      line-height: 1.4;
    }
    .nxset-reload-actions {
      display: grid;
      grid-template-columns: 1.4fr 1fr;
      gap: 8px;
    }
    .nxset-btn-reload {
      min-height: 44px;
      border-radius: 12px;
      border: 1px solid #3b82f6;
      background: #2563eb;
      color: #ffffff;
      font-size: 13px;
      font-weight: 700;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 7px;
      cursor: pointer;
    }
    .nxset-btn-reload:active { background: #1d4ed8; }
    .nxset-btn-reload:disabled { opacity: 0.65; cursor: wait; }
    .nxset-btn-soft {
      min-height: 44px;
      border-radius: 12px;
      border: 1px solid #303746;
      background: #1d212b;
      color: #e4e4e7;
      font-size: 12px;
      font-weight: 600;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
      cursor: pointer;
    }
    .nxset-btn-soft:active { background: #292f3d; }
    .nxset-quota-row {
      display: flex;
      flex-direction: column;
      gap: 5px;
      font-size: 11px;
      color: #a1a1aa;
    }
    .nxset-bar {
      width: 100%;
      height: 6px;
      border-radius: 999px;
      background: #242936;
      overflow: hidden;
    }
    .nxset-bar-fill {
      height: 100%;
      width: 0%;
      border-radius: 999px;
      background: #3b82f6;
      transition: width 0.2s ease;
    }
    .nxset-section {
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .nxset-sec-title {
      font-size: 11px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.08em;
      color: #9ca3af;
      padding: 4px 2px 0;
    }
    .nxset-row {
      width: 100%;
      min-height: 54px;
      background: #14171e;
      border: 1px solid #242935;
      border-radius: 13px;
      padding: 10px 12px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      text-align: left;
      color: #f4f4f5;
      cursor: pointer;
      box-sizing: border-box;
    }
    .nxset-row:active { background: #1d212c; }
    .nxset-row-left {
      display: flex;
      align-items: center;
      gap: 11px;
      min-width: 0;
      flex: 1;
    }
    .nxset-row-ic {
      width: 34px;
      height: 34px;
      border-radius: 10px;
      background: #1e232f;
      border: 1px solid #2d3445;
      color: #93c5fd;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }
    .nxset-row-ic.amber { color: #fcd34d; background: #262013; border-color: #493b1a; }
    .nxset-row-ic.emerald { color: #6ee7b7; background: #11241f; border-color: #1f4b3e; }
    .nxset-row-ic.violet { color: #c4b5fd; background: #1f1930; border-color: #3c2f5e; }
    .nxset-row-ic.pink { color: #f9a8d4; background: #291623; border-color: #542847; }
    .nxset-row-text { min-width: 0; flex: 1; }
    .nxset-row-name {
      display: block;
      font-size: 13.5px;
      font-weight: 600;
      color: #ffffff;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .nxset-row-sub {
      display: block;
      font-size: 11px;
      color: #9ca3af;
      margin-top: 1px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .nxset-badge {
      font-size: 11px;
      font-weight: 600;
      padding: 3px 8px;
      border-radius: 999px;
      background: #202532;
      border: 1px solid #303748;
      color: #cbd5e1;
      flex-shrink: 0;
      white-space: nowrap;
    }
    .nxset-grid-2 {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 8px;
    }
    .nxset-mini-btn {
      min-height: 46px;
      border-radius: 12px;
      border: 1px solid #262c38;
      background: #14171e;
      color: #f4f4f5;
      font-size: 12.5px;
      font-weight: 600;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 7px;
      cursor: pointer;
      padding: 0 10px;
    }
    .nxset-mini-btn:active { background: #1e232e; }
    .nxset-mini-btn.emerald { border-color: #1f5443; background: #10241d; color: #86efac; }
    .nxset-mini-btn.amber { border-color: #5c4318; background: #261d0d; color: #fcd34d; }
    .nxset-mount-stack {
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .nxset-hw-card {
      background: #14171e;
      border: 1px solid #242935;
      border-radius: 13px;
      overflow: hidden;
    }
    .nxset-hw-btn {
      width: 100%;
      min-height: 58px;
      background: transparent;
      border: none;
      padding: 10px 12px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      text-align: left;
      color: #f4f4f5;
      cursor: pointer;
      box-sizing: border-box;
    }
    .nxset-hw-btn:active { background: #1d212c; }
    .nxset-hw-sub {
      white-space: normal;
      line-height: 1.32;
    }
    .nxset-hw-right {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      flex-shrink: 0;
    }
    .nxset-hw-badge[data-hw-on="1"] {
      background: #102a21;
      border-color: #1f6b51;
      color: #6ee7b7;
    }
    .nxset-hw-badge[data-hw-on="0"] {
      background: #2b2110;
      border-color: #6a4d19;
      color: #fcd34d;
    }
    .nxset-switch-track {
      width: 42px;
      height: 24px;
      border-radius: 999px;
      background: #2f3545;
      border: 1px solid #444d63;
      padding: 2px;
      box-sizing: border-box;
      display: inline-flex;
      align-items: center;
      transition: background-color 0.16s ease, border-color 0.16s ease;
    }
    .nxset-switch-thumb {
      width: 18px;
      height: 18px;
      border-radius: 999px;
      background: #e4e4e7;
      transform: translateX(0);
      transition: transform 0.16s ease, background-color 0.16s ease;
    }
    .nxset-hw-btn[data-hw-on="1"] .nxset-switch-track {
      background: #10b981;
      border-color: #34d399;
    }
    .nxset-hw-btn[data-hw-on="1"] .nxset-switch-thumb {
      transform: translateX(18px);
      background: #052e16;
    }
    .nxset-row-ic.oled-ic {
      color: #f4f4f5;
      background: #09090b;
      border-color: #3f3f46;
    }
    .nxset-oled-badge[data-oled-on="1"] {
      background: #000000;
      border-color: #ffffff;
      color: #ffffff;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    }
    .nxset-oled-btn[data-oled-on="1"] .nxset-switch-track {
      background: #ffffff;
      border-color: #ffffff;
    }
    .nxset-oled-btn[data-oled-on="1"] .nxset-switch-thumb {
      transform: translateX(18px);
      background: #000000;
    }

    /* True-Black #000000 OLED / Parchment / High Contrast / Custom Accent */
    html[data-nx-bg="oled"],
    html[data-nx-bg="oled-hc"],
    html[data-nx-bg="oled"] body,
    html[data-nx-bg="oled-hc"] body,
    html[data-nx-bg="oled"] #root,
    html[data-nx-bg="oled-hc"] #root,
    html[data-nx-bg="oled"] .nxset-root,
    html[data-nx-bg="oled-hc"] .nxset-root,
    html[data-nx-bg="oled"] .nxset-header,
    html[data-nx-bg="oled-hc"] .nxset-header,
    html[data-nx-bg="oled"] .nexus-ps-inline,
    html[data-nx-bg="oled-hc"] .nexus-ps-inline,
    html[data-nx-bg="oled"] .nexus-ps-dialog,
    html[data-nx-bg="oled-hc"] .nexus-ps-dialog,
    html[data-nx-bg="oled"] .nexus-vid-modal,
    html[data-nx-bg="oled-hc"] .nexus-vid-modal {
      background-color: #000000 !important;
      background-image: none !important;
    }
    html[data-nx-bg="oled"] .bg-zinc-950,
    html[data-nx-bg="oled-hc"] .bg-zinc-950,
    html[data-nx-bg="oled"] .bg-zinc-900,
    html[data-nx-bg="oled-hc"] .bg-zinc-900,
    html[data-nx-bg="oled"] .bg-neutral-950,
    html[data-nx-bg="oled-hc"] .bg-neutral-950,
    html[data-nx-bg="oled"] .bg-neutral-900,
    html[data-nx-bg="oled-hc"] .bg-neutral-900,
    html[data-nx-bg="oled"] .bg-\[\#0b0b0e\],
    html[data-nx-bg="oled-hc"] .bg-\[\#0b0b0e\],
    html[data-nx-bg="oled"] .bg-\[\#09090b\],
    html[data-nx-bg="oled-hc"] .bg-\[\#09090b\],
    html[data-nx-bg="oled"] .bg-\[\#121216\],
    html[data-nx-bg="oled-hc"] .bg-\[\#121216\],
    html[data-nx-bg="oled"] .bg-\[\#141418\],
    html[data-nx-bg="oled-hc"] .bg-\[\#141418\],
    html[data-nx-bg="oled"] .bg-\[\#16161b\],
    html[data-nx-bg="oled-hc"] .bg-\[\#16161b\],
    html[data-nx-bg="oled"] .bg-\[\#0d0d11\],
    html[data-nx-bg="oled-hc"] .bg-\[\#0d0d11\] {
      background-color: #000000 !important;
    }
    html[data-nx-bg="oled"] .nxset-reload-card,
    html[data-nx-bg="oled-hc"] .nxset-reload-card,
    html[data-nx-bg="oled"] .nxset-row,
    html[data-nx-bg="oled-hc"] .nxset-row,
    html[data-nx-bg="oled"] .nxset-mini-btn,
    html[data-nx-bg="oled-hc"] .nxset-mini-btn,
    html[data-nx-bg="oled"] .nxset-hw-card,
    html[data-nx-bg="oled-hc"] .nxset-hw-card,
    html[data-nx-bg="oled"] .nxset-hdr-reload,
    html[data-nx-bg="oled-hc"] .nxset-hdr-reload,
    html[data-nx-bg="oled"] .nxset-btn-soft,
    html[data-nx-bg="oled-hc"] .nxset-btn-soft {
      background: #000000;
      border-color: #27272a;
    }
    html[data-nx-bg="oled"] .nxset-header,
    html[data-nx-bg="oled-hc"] .nxset-header {
      border-bottom-color: #1f1f24;
    }
    html[data-nx-bg="parchment"] .nxset-reload-card,
    html[data-nx-bg="parchment"] .nxset-row,
    html[data-nx-bg="parchment"] .nxset-mini-btn,
    html[data-nx-bg="parchment"] .nxset-hw-card {
      background: #1b1610;
      border-color: #463a2a;
    }
    html[data-nx-contrast="high"] .nxset-reload-card,
    html[data-nx-contrast="high"] .nxset-row,
    html[data-nx-contrast="high"] .nxset-mini-btn,
    html[data-nx-contrast="high"] .nxset-hw-card {
      border-width: 1.5px;
      border-color: #52525b;
    }
    html[data-nx-accent="custom"]:not([data-nx-hud="on"]) .nxset-btn-reload {
      background: var(--nx-accent, #2563eb);
      border-color: var(--nx-accent, #60a5fa);
    }

    /* ============================================================
       CYBERPUNK DIY THEME (ONLY active when data-nx-hud="on")
       ============================================================ */
    html[data-nx-hud="on"] .nxset-root {
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    }
    html[data-nx-hud="on"] .nxset-header {
      border-bottom-color: color-mix(in srgb, var(--nx-c2, #22d3ee) 45%, #1e293b);
    }
    html[data-nx-hud="on"] .nxset-slash { display: inline; color: var(--nx-c1, #ffe600); }
    html[data-nx-hud="on"] .nxset-kicker,
    html[data-nx-hud="on"] .nxset-sec-title {
      color: var(--nx-c2, #22d3ee);
      letter-spacing: 0.14em;
    }
    html[data-nx-hud="on"] .nxset-title {
      color: var(--nx-c1, #ffe600);
      text-transform: uppercase;
      letter-spacing: 0.05em;
    }
    html[data-nx-hud="on"] .nxset-reload-card,
    html[data-nx-hud="on"] .nxset-row,
    html[data-nx-hud="on"] .nxset-mini-btn,
    html[data-nx-hud="on"] .nxset-hw-card,
    html[data-nx-hud="on"] .nxset-hdr-reload {
      border-radius: 3px;
      background: #0a0f1a;
      border-color: color-mix(in srgb, var(--nx-c2, #22d3ee) 35%, #1e293b);
    }
    html[data-nx-hud="on"][data-nx-bg="oled"] .nxset-reload-card,
    html[data-nx-hud="on"][data-nx-bg="oled-hc"] .nxset-reload-card,
    html[data-nx-hud="on"][data-nx-bg="oled"] .nxset-row,
    html[data-nx-hud="on"][data-nx-bg="oled-hc"] .nxset-row,
    html[data-nx-hud="on"][data-nx-bg="oled"] .nxset-hw-card,
    html[data-nx-hud="on"][data-nx-bg="oled-hc"] .nxset-hw-card {
      background: #000000;
    }
    html[data-nx-hud="on"] .nxset-reload-card {
      border-left: 3px solid var(--nx-c1, #ffe600);
    }
    html[data-nx-hud="on"] .nxset-row,
    html[data-nx-hud="on"] .nxset-hw-card {
      border-left: 2.5px solid color-mix(in srgb, var(--nx-c2, #22d3ee) 70%, transparent);
    }
    html[data-nx-hud="on"] .nxset-btn-reload {
      border-radius: 2px;
      background: var(--nx-c1, #ffe600);
      border-color: var(--nx-c1, #ffe600);
      color: #05070b;
    }
    html[data-nx-hud="on"] .nxset-hw-btn[data-hw-on="1"] .nxset-switch-track {
      background: var(--nx-c1, #ffe600);
      border-color: var(--nx-c1, #ffe600);
      border-radius: 2px;
    }
    html[data-nx-hud="on"] .nxset-switch-track,
    html[data-nx-hud="on"] .nxset-switch-thumb,
    html[data-nx-hud="on"] .nxset-btn-soft,
    html[data-nx-hud="on"] .nxset-row-ic,
    html[data-nx-hud="on"] .nxset-reload-ic,
    html[data-nx-hud="on"] .nxset-badge,
    html[data-nx-hud="on"] .nxset-bar,
    html[data-nx-hud="on"] .nxset-bar-fill {
      border-radius: 2px;
    }
    html[data-nx-hud="on"] .nxset-bar-fill { background: var(--nx-c1, #ffe600); }
    html[data-nx-hud="on"] .nxset-hdr-reload {
      border-color: var(--nx-c1, #ffe600);
      color: var(--nx-c1, #ffe600);
    }

    /* ============================================================
       SEARCH SETTINGS BAR (Zero backdrop-filter, low-RAM smooth)
       ============================================================ */
    .nxss-wrap {
      position: sticky;
      top: 0;
      z-index: 25;
      padding: 6px 0 8px;
      background: #141418;
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .nxss-wrap.is-tab {
      background: #09090b;
      padding: 4px 0 8px;
    }
    .nxss-bar {
      display: flex;
      align-items: center;
      gap: 8px;
      min-height: 44px;
      padding: 0 10px 0 12px;
      border-radius: 12px;
      border: 1px solid #2e3444;
      background: #0e1015;
      transition: border-color 0.14s ease;
    }
    .nxss-bar:focus-within {
      border-color: #60a5fa;
    }
    .nxss-ic {
      color: #9ca3af;
      display: inline-flex;
      align-items: center;
      flex-shrink: 0;
    }
    .nxss-input {
      flex: 1;
      min-width: 0;
      border: none;
      outline: none;
      background: transparent;
      color: #ffffff;
      font-size: 13.5px;
      padding: 9px 0;
      font-family: inherit;
    }
    .nxss-input::placeholder {
      color: #71717a;
    }
    .nxss-count {
      font-size: 11px;
      font-weight: 600;
      color: #93c5fd;
      background: #162238;
      border: 1px solid #263d66;
      padding: 2px 7px;
      border-radius: 999px;
      white-space: nowrap;
      flex-shrink: 0;
    }
    .nxss-clear {
      width: 28px;
      height: 28px;
      border-radius: 999px;
      border: 1px solid #303748;
      background: #1c212c;
      color: #e4e4e7;
      font-size: 16px;
      line-height: 1;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      flex-shrink: 0;
    }
    .nxss-clear:active { background: #293040; }
    .nxss-jumps {
      display: flex;
      flex-direction: column;
      gap: 6px;
      margin-bottom: 4px;
    }
    .nxss-jumps-label {
      font-size: 10.5px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.08em;
      color: #9ca3af;
      padding: 2px 2px 0;
    }
    .nxss-jump-row {
      width: 100%;
      min-height: 46px;
      background: #141824;
      border: 1px solid #2a3450;
      border-radius: 12px;
      padding: 8px 12px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      text-align: left;
      color: #f4f4f5;
      cursor: pointer;
      box-sizing: border-box;
    }
    .nxss-jump-row:active { background: #1d2438; }
    .nxss-empty {
      border: 1px dashed #323848;
      border-radius: 14px;
      background: #101319;
      padding: 18px 14px;
      text-align: center;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 8px;
    }
    .nxss-empty-title {
      font-size: 13.5px;
      font-weight: 600;
      color: #e4e4e7;
      margin: 0;
    }
    .nxss-empty-sub {
      font-size: 11.5px;
      color: #9ca3af;
      margin: 0;
      line-height: 1.4;
    }
    .nxss-reset-btn {
      min-height: 36px;
      padding: 0 14px;
      border-radius: 10px;
      border: 1px solid #334155;
      background: #1b2230;
      color: #93c5fd;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
    }
    [data-nxss-hidden="1"] {
      display: none !important;
    }
    .nxset-grid-2[data-nxss-single="1"] {
      grid-template-columns: 1fr !important;
    }
    [data-nxss-hit="1"] {
      outline: 1px solid rgba(96, 165, 250, 0.32);
      outline-offset: -1px;
    }
    html[data-nx-bg="oled"] .nxss-wrap,
    html[data-nx-bg="oled-hc"] .nxss-wrap {
      background: #000000 !important;
    }
    html[data-nx-bg="oled"] .nxss-bar,
    html[data-nx-bg="oled-hc"] .nxss-bar,
    html[data-nx-bg="oled"] .nxss-jump-row,
    html[data-nx-bg="oled-hc"] .nxss-jump-row,
    html[data-nx-bg="oled"] .nxss-empty,
    html[data-nx-bg="oled-hc"] .nxss-empty {
      background: #000000;
      border-color: #27272a;
    }
    html[data-nx-bg="oled"] .nxss-bar:focus-within,
    html[data-nx-bg="oled-hc"] .nxss-bar:focus-within {
      border-color: #ffffff;
    }
    html[data-nx-hud="on"] .nxss-bar,
    html[data-nx-hud="on"] .nxss-jump-row,
    html[data-nx-hud="on"] .nxss-empty,
    html[data-nx-hud="on"] .nxss-reset-btn {
      border-radius: 2px;
      border-color: color-mix(in srgb, var(--nx-c2, #22d3ee) 45%, #1e293b);
    }
    html[data-nx-hud="on"] .nxss-bar:focus-within {
      border-color: var(--nx-c1, #ffe600);
    }
    html[data-nx-hud="on"] .nxss-count {
      border-radius: 2px;
      color: var(--nx-c1, #ffe600);
      background: #0a0f1a;
      border-color: color-mix(in srgb, var(--nx-c1, #ffe600) 55%, #1e293b);
    }
  `;
  document.head.appendChild(style);
}

const ICONS = {
  reload: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><polyline points="21 3 21 9 15 9"/></svg>`,
  spark: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l1.9 5.8H20l-4.9 3.6 1.9 5.8L12 14.6 7 18.2l1.9-5.8L4 8.8h6.1z"/></svg>`,
  upload: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>`,
  stats: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3v18h18"/><path d="M18 17V9"/><path d="M13 17V5"/><path d="M8 17v-3"/></svg>`,
  cal: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>`,
  music: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>`,
  sliders: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="4" y1="21" x2="4" y2="14"/><line x1="4" y1="10" x2="4" y2="3"/><line x1="12" y1="21" x2="12" y2="12"/><line x1="12" y1="8" x2="12" y2="3"/><line x1="20" y1="21" x2="20" y2="16"/><line x1="20" y1="12" x2="20" y2="3"/><line x1="1" y1="14" x2="7" y2="14"/><line x1="9" y1="8" x2="15" y2="8"/><line x1="17" y1="16" x2="23" y2="16"/></svg>`,
  palette: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="13.5" cy="6.5" r=".5" fill="currentColor"/><circle cx="17.5" cy="10.5" r=".5" fill="currentColor"/><circle cx="8.5" cy="7.5" r=".5" fill="currentColor"/><circle cx="6.5" cy="12.5" r=".5" fill="currentColor"/><path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.9 0 1.6-.8 1.6-1.7 0-.4-.2-.8-.4-1.1-.3-.3-.4-.7-.4-1.1 0-.9.8-1.7 1.7-1.7H16c3.3 0 6-2.7 6-6 0-5-4.5-8.4-10-8.4z"/></svg>`,
  phoneLock: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="2" width="14" height="20" rx="2"/><circle cx="12" cy="11" r="2"/><path d="M12 13v2"/></svg>`,
  shield: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>`,
  folder: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>`,
  download: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>`,
  kb: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20V10"/><path d="M18 20V4"/><path d="M6 20v-4"/></svg>`,
  desktop: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="3" width="20" height="14" rx="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/></svg>`,
  chip: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="6" y="6" width="12" height="12" rx="2"/><rect x="9" y="9" width="6" height="6"/><line x1="9" y1="2" x2="9" y2="6"/><line x1="15" y1="2" x2="15" y2="6"/><line x1="9" y1="18" x2="9" y2="22"/><line x1="15" y1="18" x2="15" y2="22"/><line x1="2" y1="9" x2="6" y2="9"/><line x1="2" y1="15" x2="6" y2="15"/><line x1="18" y1="9" x2="22" y2="9"/><line x1="18" y1="15" x2="22" y2="15"/></svg>`,
  camera: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>`,
  moon: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>`,
  mic: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" y1="19" x2="12" y2="23"/><line x1="8" y1="23" x2="16" y2="23"/></svg>`,
  search: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>`,
};

interface SettingAliasRule {
  match: string[];
  aliases: string;
}

const SETTING_ALIAS_RULES: SettingAliasRule[] = [
  { match: ['reload', 'free memory'], aliases: 'lag slow freeze crash ram memory cache refresh restart speed clear boost fix' },
  { match: ['hardware video decoding', 'hw'], aliases: 'hw sw gpu hevc mkv h265 4k codec green frame glitch decoder video performance smooth' },
  { match: ['true-black oled', 'oled'], aliases: 'black dark amoled #000000 battery power saver night mode contrast screen theme' },
  { match: ['batch video import'], aliases: '1gb bulk upload 100 videos multiple add import large' },
  { match: ['video to mp3'], aliases: 'mp3 extract audio convert music sound track tool' },
  { match: ['video to gif'], aliases: 'gif animate clip loop meme convert tool' },
  { match: ['4k photo'], aliases: '4k photo frame screenshot picture image collage 2x2 grid snap capture gallery' },
  { match: ['pc shortcuts'], aliases: 'keyboard keys desktop electron hotkeys workflow controls' },
  { match: ['library stats'], aliases: 'stats analytics count size hours formats chart timeline top folder storage' },
  { match: ['monthly listening recap', 'monthly recap'], aliases: 'recap month wrapped hours summary added songs history' },
  { match: ['themes & accent', 'diy themes'], aliases: 'theme color studio preset cyber hud parchment filigree oled hc glow logo wordmark ring border appearance dark black custom' },
  { match: ['ignore song art'], aliases: 'album cover artwork hide disable image placeholder art' },
  { match: ['device dimension'], aliases: 'phone tablet pc mobile desktop layout screen width responsive size' },
  { match: ['sort library', 'sort by'], aliases: 'order alphabetical name date size newest oldest recent sort' },
  { match: ['smart pick'], aliases: 'select many multi batch delete move playlist pick bulk' },
  { match: ['scan phone songs'], aliases: 'rescan refresh detect local storage folders music index scan' },
  { match: ['sleep timer'], aliases: 'sleep timer auto stop off bed night countdown minutes fade' },
  { match: ['background ambience'], aliases: 'ambience ambient rain fireplace noise mix volume loop background sound' },
  { match: ['background wallpaper'], aliases: 'wallpaper visual dim dimming blur opacity follow song 4k image picture backdrop' },
  { match: ['modify audio artwork', 'artwork & tags'], aliases: 'tags metadata id3 title artist album cover edit artwork rename' },
  { match: ['upload music folder'], aliases: 'add directory import songs local folder music upload' },
  { match: ['letter color'], aliases: 'text font typography color words letter' },
  { match: ['line color'], aliases: 'border divider stroke outline accent line' },
  { match: ['flexible data saver', 'data saver'], aliases: 'bandwidth memory low ram mobile data saver' },
  { match: ['main opener'], aliases: 'default app pdf audio video open with associate' },
  { match: ['gesture lock', 'folder vault'], aliases: 'pin password vault private sensitive folder security hide protect lock' },
  { match: ['download standalone html', 'download offline html'], aliases: 'offline html export self contained nexus-1.html portable' },
  { match: ['export backup', 'export library backup'], aliases: 'backup export save json copy library' },
  { match: ['restore backup', 'restore library backup'], aliases: 'restore import backup load json recover' },
  { match: ['keep playing after clear all'], aliases: 'background playback battery optimization exempt kill swipe recent clear all' },
  { match: ['remember song position'], aliases: 'resume timestamp position remember where left off progress bookmark minutes' },
  { match: ['auto-backup'], aliases: 'auto backup notify reminder days schedule automatic save notification alert' },
  { match: ['lock-screen'], aliases: 'lock screen wallpaper swipe controls above lockscreen notification' },
  { match: ['permissions', 'all files'], aliases: 'storage permission all files access allow gallery downloads music photos videos display over other apps' },
  { match: ['voice', 'microphone', 'live captions'], aliases: 'voice permission microphone audio speech recognition live captions cc record_audio allow' },
];

function enhanceTextWithAliases(raw: string): string {
  const lower = raw.toLowerCase();
  let out = lower;
  for (let i = 0; i < SETTING_ALIAS_RULES.length; i++) {
    const rule = SETTING_ALIAS_RULES[i];
    if (rule.match.some((m) => lower.includes(m))) {
      out += ' ' + rule.aliases;
    }
  }
  return out;
}

interface DeepSettingJump {
  id: string;
  title: string;
  sub: string;
  badge: string;
  icon: keyof typeof ICONS;
  keywords: string;
  modalOnly?: boolean; // Show even inside .nexus-ps-dialog because it lives inside a modal/drawer
  run: () => void;
}

function getDeepSettingsCatalog(): DeepSettingJump[] {
  const openHub = () => (window as any).__NEXUS_HUB__;
  return [
    {
      id: 'slowed-reverb',
      title: 'Slowed + Reverb',
      sub: 'Speed, pitch, echo, bass & dreamy reverb controls',
      badge: 'Audio',
      icon: 'music',
      keywords: 'slowed reverb speed pitch echo bass dreamy tempo nightcore audio effect',
      modalOnly: true,
      run: () => {
        const hub = openHub();
        if (hub?.openSlowedReverbModal) hub.openSlowedReverbModal({ onToast: actions?.showToast });
      },
    },
    {
      id: 'tools-drawer',
      title: 'All Tools Drawer',
      sub: '4K Photo, GIF, MP3, Batch Import, Slowed+Reverb & Stats',
      badge: 'Tools',
      icon: 'spark',
      keywords: 'tools drawer hub converter mp3 gif 4k batch slowed reverb transcript stats recap free memory',
      modalOnly: true,
      run: () => {
        const hub = openHub();
        if (hub?.openToolsDrawer) hub.openToolsDrawer();
      },
    },
    {
      id: 'diy-logo',
      title: 'Wordmark Logo (Classic / Cyber)',
      sub: 'Switch header NEXUS logo style in Theme Studio',
      badge: 'Theme',
      icon: 'palette',
      keywords: 'wordmark logo classic cyber title header nexus brand',
      modalOnly: true,
      run: () => actions?.openDiyThemes(),
    },
    {
      id: 'diy-glow-hud',
      title: 'HUD Glow Intensity & Frames',
      sub: 'Song cover rings, PCB tabs, seekbar HUD & chamfer cards',
      badge: 'HUD',
      icon: 'palette',
      keywords: 'glow intensity octagon cover ring pcb tabs seekbar chamfer frame cyber hud neon',
      modalOnly: true,
      run: () => actions?.openDiyThemes(),
    },
    {
      id: 'diy-accent-pickers',
      title: 'Custom Accent Color Pickers',
      sub: 'Primary, trim & slash hex pickers + color swatches',
      badge: 'Colors',
      icon: 'palette',
      keywords: 'accent primary trim slash hex picker color swatch cobalt emerald violet crimson amber gold cyan white',
      modalOnly: true,
      run: () => actions?.openDiyThemes(),
    },
    {
      id: 'diy-oled-hc',
      title: 'OLED High Contrast Preset',
      sub: 'Pure #000000 black with crisp white borders',
      badge: 'OLED',
      icon: 'moon',
      keywords: 'oled hc high contrast crisp white border pure black amoled battery',
      modalOnly: true,
      run: () => actions?.openDiyThemes(),
    },
    {
      id: 'diy-ornate-skins',
      title: 'Parchment Archive & Gothic Filigree',
      sub: 'Walnut, velvet & ornate brass theme skins',
      badge: 'Skins',
      icon: 'palette',
      keywords: 'parchment archive gothic filigree walnut velvet brass ornate vintage skin',
      modalOnly: true,
      run: () => actions?.openDiyThemes(),
    },
    {
      id: 'toggle-oled-quick',
      title: 'True-Black OLED Mode',
      sub: 'Toggle #000000 pure black battery-saving background',
      badge: isOledModeEnabled() ? 'ON' : 'OFF',
      icon: 'moon',
      keywords: 'oled true black #000000 amoled dark battery power saver',
      run: () => {
        setOledModeEnabled(!isOledModeEnabled());
      },
    },
    {
      id: 'toggle-hw-quick',
      title: 'Hardware Video Decoding',
      sub: 'Toggle GPU HW / SW decoder for MKV & HEVC playback',
      badge: getHwVideoDecodeEnabled() ? 'HW ON' : 'SW',
      icon: 'chip',
      keywords: 'hardware video decoding hw sw gpu hevc mkv h265 codec green glitch decoder',
      run: () => {
        setHwVideoDecodeEnabled(!getHwVideoDecodeEnabled());
      },
    },
    {
      id: 'lock-screen-deep',
      title: 'Lock-Screen Player',
      sub: 'Lock-screen controls, wallpaper & swipe gestures',
      badge: 'Open',
      icon: 'phoneLock',
      keywords: 'lock screen player wallpaper swipe gestures controls notification',
      run: () => actions?.openLockScreenSettings(),
    },
    {
      id: 'letter-color-deep',
      title: 'Letter Color',
      sub: 'Customize app text & font color',
      badge: 'Color',
      icon: 'palette',
      keywords: 'letter text font typography color words',
      run: () => actions?.openLetterColor(),
    },
    {
      id: 'line-color-deep',
      title: 'Line Color',
      sub: 'Customize borders & divider line color',
      badge: 'Color',
      icon: 'palette',
      keywords: 'line border divider stroke outline accent',
      run: () => actions?.openLineColor(),
    },
    {
      id: 'data-saver-deep',
      title: 'Flexible Data Saver',
      sub: 'Lower bandwidth and memory overhead',
      badge: 'Open',
      icon: 'kb',
      keywords: 'data saver flexible bandwidth low ram mobile',
      run: () => actions?.openDataSaver(),
    },
    {
      id: 'permissions-deep',
      title: 'Storage & Permissions',
      sub: 'Manage phone folders, scan & All Files access',
      badge: 'Manage',
      icon: 'folder',
      keywords: 'permissions storage all files access gallery downloads music photos videos display over other apps',
      run: () => actions?.openPermissions(),
    },
    {
      id: 'voice-permission-deep',
      title: 'Voice & Microphone Permission',
      sub: 'Allow microphone & voice access for Live Captions',
      badge: actions?.getVoicePermissionLabel ? actions.getVoicePermissionLabel() : 'Voice',
      icon: 'mic',
      keywords: 'voice permission microphone speech live captions cc audio record allow',
      modalOnly: true,
      run: () => {
        const cur = actions?.getVoicePermissionLabel?.();
        const hub = openHub();
        if (cur === 'Blocked' && hub?.openVoiceAppSettings) {
          void Promise.resolve(hub.openVoiceAppSettings()).then((opened) => {
            if (!opened) actions?.requestVoicePermission?.();
          });
        } else {
          actions?.requestVoicePermission?.();
        }
      },
    },
    {
      id: 'vault-deep',
      title: 'Gesture Lock & Folder Vault',
      sub: 'Protect private folders and PDF reader',
      badge: 'Lock',
      icon: 'shield',
      keywords: 'gesture lock pin password vault private sensitive folder security hide',
      run: () => actions?.openGestureSecurity(),
    },
    {
      id: 'stats-deep',
      title: 'Library Stats',
      sub: 'Formats, sizes, timeline & top folders',
      badge: 'Stats',
      icon: 'stats',
      keywords: 'library stats analytics count size hours formats chart timeline top folder',
      run: () => actions?.openLibraryStats(),
    },
    {
      id: 'recap-deep',
      title: 'Monthly Listening Recap',
      sub: 'Total hours, top folder & added songs reminder',
      badge: 'Recap',
      icon: 'cal',
      keywords: 'monthly listening recap wrapped hours summary added songs',
      run: () => actions?.openMonthlyRecap(),
    },
    {
      id: 'capture-4k-deep',
      title: '4K Photo Capture (4 Frames)',
      sub: 'Capture 4 sharp photos or 2×2 grid from any video',
      badge: '4K',
      icon: 'camera',
      keywords: '4k photo capture frame screenshot picture image collage 2x2 grid snap gallery',
      run: () => actions?.open4kCapture(),
    },
    {
      id: 'gif-deep',
      title: 'Video to GIF Converter',
      sub: 'Trim any clip & export animated GIF offline',
      badge: 'GIF',
      icon: 'chip',
      keywords: 'video to gif animate clip loop meme convert',
      run: () => actions?.openVideoToGif(),
    },
    {
      id: 'mp3-deep',
      title: 'Video to MP3 Converter',
      sub: 'Extract audio offline from saved videos',
      badge: 'MP3',
      icon: 'music',
      keywords: 'video to mp3 extract audio convert music sound',
      run: () => actions?.openVideoToMp3(),
    },
    {
      id: 'batch-deep',
      title: 'Batch Video Import (1 GB each)',
      sub: 'Add 100+ videos safely without freezing',
      badge: 'Batch',
      icon: 'upload',
      keywords: 'batch video import 1gb bulk upload multiple add',
      run: () => actions?.openVideoBatch(),
    },
    {
      id: 'pc-shortcuts-deep',
      title: 'PC Shortcuts & Workflow',
      sub: 'Keyboard shortcuts and desktop controls',
      badge: 'Keys',
      icon: 'desktop',
      keywords: 'pc shortcuts keyboard keys desktop electron hotkeys workflow',
      run: () => actions?.openPcWorkflow(),
    },
    {
      id: 'offline-html-deep',
      title: 'Download Offline HTML',
      sub: 'Save self-contained nexus-1.html to your device',
      badge: 'Save',
      icon: 'download',
      keywords: 'download offline standalone html nexus-1.html portable',
      run: () => actions?.downloadOfflineHtml(),
    },
    {
      id: 'export-backup-deep',
      title: 'Export Library Backup',
      sub: 'Save a JSON backup of playlists, folders & settings',
      badge: 'Export',
      icon: 'download',
      keywords: 'export backup save json copy library',
      run: () => actions?.exportBackup(),
    },
    {
      id: 'reload-deep',
      title: 'Reload App (Fix Lag)',
      sub: 'Clear memory lag without losing saved files',
      badge: 'Reload',
      icon: 'reload',
      keywords: 'reload app refresh restart lag slow freeze crash ram memory cache',
      run: () => triggerAppReload(actions?.showToast),
    },
    {
      id: 'wheel-extra-deep',
      title: 'Sleep Timer, Ambience, Wallpaper & Tags',
      sub: 'Open Player Settings for sort, dimension, dim/blur & art',
      badge: 'Player',
      icon: 'sliders',
      keywords: 'sleep timer ambience rain volume wallpaper dimming blur follow song ignore song art device dimension sort library smart pick scan phone songs modify audio artwork tags metadata id3 upload music folder main opener',
      run: () => actions?.openPlayerSettingsWheel(),
    },
    {
      id: 'upload-to-folder-deep',
      title: 'Upload Videos to Folder',
      sub: 'Choose or create a folder and upload videos directly into it',
      badge: 'Folder',
      icon: 'folder',
      keywords: 'upload to folder video folder upload here add videos new folder',
      modalOnly: true,
      run: () => {
        if (actions?.openUploadToFolder) actions.openUploadToFolder();
      },
    },
    {
      id: 'remove-all-videos-deep',
      title: 'Remove All Uploaded Videos (App Only)',
      sub: 'Eliminate all videos inside NEXUS #1 without deleting Windows files',
      badge: 'Clear',
      icon: 'reload',
      keywords: 'remove all videos delete all videos eliminate videos clear videos wipe videos app only not windows',
      modalOnly: true,
      run: () => {
        if (actions?.openRemoveAllVideos) actions.openRemoveAllVideos();
      },
    },
  ];
}

function renderSearchBarHtml(isTab: boolean): string {
  return `
    <div class="nxss-wrap${isTab ? ' is-tab' : ''}" data-nxss-wrap="1">
      <div class="nxss-bar">
        <span class="nxss-ic" aria-hidden="true">${ICONS.search}</span>
        <input
          type="search"
          class="nxss-input"
          data-nxss-input="1"
          placeholder="Search every setting (OLED, sleep, GIF, reverb, backup…)"
          aria-label="Search settings"
          autocomplete="off"
          autocorrect="off"
          spellcheck="false"
        />
        <span class="nxss-count" data-nxss-count="1" style="display:none"></span>
        <button type="button" class="nxss-clear" data-nxss-clear="1" aria-label="Clear settings search" style="display:none">×</button>
      </div>
      <div class="nxss-jumps" data-nxss-jumps="1" style="display:none"></div>
      <div class="nxss-empty" data-nxss-empty="1" style="display:none">
        <p class="nxss-empty-title">No settings matched "<span data-nxss-empty-q></span>"</p>
        <p class="nxss-empty-sub">Try words like OLED, HW, GIF, 4K, sleep, reverb, backup, lock, color, or scan.</p>
        <button type="button" class="nxss-reset-btn" data-nxss-reset="1">Clear search</button>
      </div>
    </div>
  `;
}

function matchesAllTokens(haystack: string, tokens: string[]): boolean {
  for (let i = 0; i < tokens.length; i++) {
    if (!haystack.includes(tokens[i])) return false;
  }
  return true;
}

function escAttr(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function wireSettingsSearch(host: HTMLElement, mode: 'quick-card' | 'tab'): void {
  const input = host.querySelector('[data-nxss-input]') as HTMLInputElement | null;
  const clearBtn = host.querySelector('[data-nxss-clear]') as HTMLButtonElement | null;
  const countEl = host.querySelector('[data-nxss-count]') as HTMLElement | null;
  const jumpsEl = host.querySelector('[data-nxss-jumps]') as HTMLElement | null;
  const emptyEl = host.querySelector('[data-nxss-empty]') as HTMLElement | null;
  const emptyQEl = host.querySelector('[data-nxss-empty-q]') as HTMLElement | null;
  const resetBtn = host.querySelector('[data-nxss-reset]') as HTMLButtonElement | null;
  if (!input || !clearBtn || !countEl || !jumpsEl || !emptyEl || !emptyQEl || !resetBtn) return;

  let textCache = new WeakMap<Element, string>();

  const getIndexText = (el: Element): string => {
    const cached = textCache.get(el);
    if (cached !== undefined) return cached;
    const raw = (el.getAttribute('data-nxss-keys') || '') + ' ' + (el.textContent || '');
    const enhanced = enhanceTextWithAliases(raw);
    textCache.set(el, enhanced);
    return enhanced;
  };

  const applyFilter = () => {
    const rawQ = input.value.trim();
    const q = rawQ.toLowerCase();
    const tokens = q.split(/\s+/).filter(Boolean);
    const hasQuery = tokens.length > 0;

    clearBtn.style.display = hasQuery ? 'inline-flex' : 'none';

    let visibleCount = 0;
    const matchedTitles: string[] = [];

    if (mode === 'quick-card') {
      // 1) Filter individual controls inside mountSettingsQuickCard
      const innerItems = host.querySelectorAll('[data-nxss-item="1"]');
      innerItems.forEach((el) => {
        if (!hasQuery) {
          el.removeAttribute('data-nxss-hidden');
          el.removeAttribute('data-nxss-hit');
          return;
        }
        const ok = matchesAllTokens(getIndexText(el), tokens);
        if (ok) {
          el.removeAttribute('data-nxss-hidden');
          el.setAttribute('data-nxss-hit', '1');
          visibleCount++;
          matchedTitles.push((el.textContent || '').toLowerCase());
        } else {
          el.setAttribute('data-nxss-hidden', '1');
          el.removeAttribute('data-nxss-hit');
        }
      });

      // Handle 2-column quick rows cleanly
      host.querySelectorAll('.nxset-grid-2').forEach((grid) => {
        if (!hasQuery) {
          grid.removeAttribute('data-nxss-hidden');
          grid.removeAttribute('data-nxss-single');
          return;
        }
        const children = Array.from(grid.children).filter((c) => c.hasAttribute('data-nxss-item'));
        const shown = children.filter((c) => c.getAttribute('data-nxss-hidden') !== '1').length;
        if (shown === 0) {
          grid.setAttribute('data-nxss-hidden', '1');
          grid.removeAttribute('data-nxss-single');
        } else {
          grid.removeAttribute('data-nxss-hidden');
          if (shown === 1) grid.setAttribute('data-nxss-single', '1');
          else grid.removeAttribute('data-nxss-single');
        }
      });

      // 2) Filter EVERY sibling setting card inside the enclosing .nexus-ps-dialog
      const dialog = host.closest('.nexus-ps-dialog');
      if (dialog) {
        const siblings = Array.from(dialog.children);
        for (let i = 0; i < siblings.length; i++) {
          const sib = siblings[i];
          if (sib === host || sib.contains(host)) continue;
          // Always keep header ("Settings") visible
          if (i === 0) continue;

          if (!hasQuery) {
            sib.removeAttribute('data-nxss-hidden');
            sib.removeAttribute('data-nxss-hit');
            sib.querySelectorAll('[data-nxss-hidden="1"]').forEach((c) => {
              c.removeAttribute('data-nxss-hidden');
            });
            continue;
          }

          // Skip completely empty mount placeholder divs
          if (!(sib.textContent || '').trim()) {
            sib.setAttribute('data-nxss-hidden', '1');
            continue;
          }

          // If sibling is a 2-button grid (e.g. Export/Restore Backup), filter individual buttons
          if (sib.classList.contains('grid') && sib.children.length > 1) {
            let subShown = 0;
            Array.from(sib.children).forEach((sub) => {
              const okSub = matchesAllTokens(getIndexText(sub), tokens);
              if (okSub) {
                sub.removeAttribute('data-nxss-hidden');
                subShown++;
                visibleCount++;
                matchedTitles.push((sub.textContent || '').toLowerCase());
              } else {
                sub.setAttribute('data-nxss-hidden', '1');
              }
            });
            if (subShown > 0) {
              sib.removeAttribute('data-nxss-hidden');
              sib.setAttribute('data-nxss-hit', '1');
            } else {
              sib.setAttribute('data-nxss-hidden', '1');
              sib.removeAttribute('data-nxss-hit');
            }
            continue;
          }

          const ok = matchesAllTokens(getIndexText(sib), tokens);
          if (ok) {
            sib.removeAttribute('data-nxss-hidden');
            sib.setAttribute('data-nxss-hit', '1');
            visibleCount++;
            matchedTitles.push((sib.textContent || '').toLowerCase());
          } else {
            sib.setAttribute('data-nxss-hidden', '1');
            sib.removeAttribute('data-nxss-hit');
          }
        }
      }
    } else {
      // Standalone mountSettingsTab mode
      const root = host.querySelector('.nxset-root');
      if (root) {
        const items = root.querySelectorAll('.nxset-reload-card, .nxset-row, .nxset-hw-card, .nxset-mini-btn, [data-nxset-mount] > *');
        items.forEach((el) => {
          if (!hasQuery) {
            el.removeAttribute('data-nxss-hidden');
            el.removeAttribute('data-nxss-hit');
            return;
          }
          const ok = matchesAllTokens(getIndexText(el), tokens);
          if (ok) {
            el.removeAttribute('data-nxss-hidden');
            el.setAttribute('data-nxss-hit', '1');
            visibleCount++;
            matchedTitles.push((el.textContent || '').toLowerCase());
          } else {
            el.setAttribute('data-nxss-hidden', '1');
            el.removeAttribute('data-nxss-hit');
          }
        });

        root.querySelectorAll('.nxset-grid-2').forEach((grid) => {
          if (!hasQuery) {
            grid.removeAttribute('data-nxss-hidden');
            grid.removeAttribute('data-nxss-single');
            return;
          }
          const shown = Array.from(grid.children).filter(
            (c) => c.getAttribute('data-nxss-hidden') !== '1',
          ).length;
          if (shown === 0) {
            grid.setAttribute('data-nxss-hidden', '1');
            grid.removeAttribute('data-nxss-single');
          } else {
            grid.removeAttribute('data-nxss-hidden');
            if (shown === 1) grid.setAttribute('data-nxss-single', '1');
            else grid.removeAttribute('data-nxss-single');
          }
        });

        root.querySelectorAll('.nxset-section').forEach((sec) => {
          if (!hasQuery) {
            sec.removeAttribute('data-nxss-hidden');
            return;
          }
          const hasVisible =
            sec.querySelector('.nxset-row:not([data-nxss-hidden="1"]), .nxset-hw-card:not([data-nxss-hidden="1"]), .nxset-mini-btn:not([data-nxss-hidden="1"]), [data-nxset-mount] > :not([data-nxss-hidden="1"])') !==
            null;
          if (hasVisible) sec.removeAttribute('data-nxss-hidden');
          else sec.setAttribute('data-nxss-hidden', '1');
        });
      }
    }

    // 3) Deep sub-settings quick-jump results (settings inside modals, drawers & Theme Studio)
    if (!hasQuery) {
      jumpsEl.style.display = 'none';
      jumpsEl.innerHTML = '';
      countEl.style.display = 'none';
      emptyEl.style.display = 'none';
      return;
    }

    const catalog = getDeepSettingsCatalog();
    const matchedJumps = catalog.filter((entry) => {
      const hay = (entry.title + ' ' + entry.sub + ' ' + entry.keywords).toLowerCase();
      if (!matchesAllTokens(hay, tokens)) return false;
      if (mode === 'quick-card' && !entry.modalOnly) {
        const titleLow = entry.title.toLowerCase();
        // Skip duplicate jump if the real card is already shown on screen
        if (visibleCount > 0 && matchedTitles.some((t) => t.includes(titleLow.split(' ')[0]))) {
          return false;
        }
      }
      if (mode === 'tab' && entry.id !== 'wheel-extra-deep' && !entry.modalOnly) {
        const titleLow = entry.title.toLowerCase();
        if (visibleCount > 0 && matchedTitles.some((t) => t.includes(titleLow.split(' ')[0]))) {
          return false;
        }
      }
      return true;
    }).slice(0, 8);

    if (matchedJumps.length > 0) {
      jumpsEl.style.display = 'flex';
      jumpsEl.innerHTML = `
        <div class="nxss-jumps-label">${visibleCount > 0 ? 'More Matching Settings' : 'Matching Settings'}</div>
        ${matchedJumps
          .map(
            (e) => `
          <button type="button" class="nxss-jump-row" data-nxss-jump="${escAttr(e.id)}">
            <span class="nxset-row-left">
              <span class="nxset-row-ic">${ICONS[e.icon]}</span>
              <span class="nxset-row-text">
                <span class="nxset-row-name">${escAttr(e.title)}</span>
                <span class="nxset-row-sub">${escAttr(e.sub)}</span>
              </span>
            </span>
            <span class="nxset-badge">${escAttr(e.badge)}</span>
          </button>
        `,
          )
          .join('')}
      `;
      jumpsEl.querySelectorAll('[data-nxss-jump]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const id = (btn as HTMLElement).dataset.nxssJump;
          const found = matchedJumps.find((x) => x.id === id);
          if (found) found.run();
        });
      });
    } else {
      jumpsEl.style.display = 'none';
      jumpsEl.innerHTML = '';
    }

    const total = visibleCount + matchedJumps.length;
    countEl.textContent = `${total} found`;
    countEl.style.display = 'inline-block';

    if (total === 0) {
      emptyQEl.textContent = rawQ;
      emptyEl.style.display = 'flex';
    } else {
      emptyEl.style.display = 'none';
    }
  };

  let debounceId: number | null = null;
  const scheduleFilter = () => {
    if (debounceId !== null) window.clearTimeout(debounceId);
    debounceId = window.setTimeout(() => {
      debounceId = null;
      applyFilter();
    }, 45);
  };

  input.addEventListener('focus', () => {
    // Refresh cache on focus so dynamically mounted cards (e.g. Auto-Backup) are indexed
    textCache = new WeakMap<Element, string>();
  });
  input.addEventListener('input', scheduleFilter);
  input.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape' && input.value) {
      ev.stopPropagation();
      input.value = '';
      applyFilter();
    } else if (ev.key === 'Enter') {
      input.blur();
    }
  });
  const reset = () => {
    input.value = '';
    textCache = new WeakMap<Element, string>();
    applyFilter();
    input.focus();
  };
  clearBtn.addEventListener('click', reset);
  resetBtn.addEventListener('click', reset);
}

export function mountSettingsTab(host: HTMLElement | null): void {
  if (!host) return;
  if (activeHost === host && host.dataset.nxsetReady === '1') {
    updateDynamicValues(host);
    return;
  }
  injectStyles();
  activeHost = host;
  host.dataset.nxsetReady = '1';

  host.innerHTML = `
    <div class="nxset-root">
      <div class="nxset-header">
        <div>
          <div class="nxset-kicker"><span class="nxset-slash">// </span><span>NEXUS #1 Control Hub</span></div>
          <h2 class="nxset-title">Settings</h2>
        </div>
        <button type="button" class="nxset-hdr-reload" data-act="reload" aria-label="Reload App">
          ${ICONS.reload}
          <span>Reload</span>
        </button>
      </div>

      ${renderSearchBarHtml(true)}

      <div class="nxset-reload-card">
        <div class="nxset-reload-top">
          <div class="nxset-reload-ic">${ICONS.reload}</div>
          <div style="min-width:0;flex:1">
            <p class="nxset-reload-heading">Reload App (Fix Lag)</p>
            <p class="nxset-reload-desc">Tap when the player feels slow after uploading videos or songs. Clears memory lag while keeping all saved files, folders, playlists &amp; progress safe.</p>
          </div>
        </div>
        <div class="nxset-reload-actions">
          <button type="button" class="nxset-btn-reload" data-act="reload">
            ${ICONS.reload}
            <span>Reload App Now</span>
          </button>
          <button type="button" class="nxset-btn-soft" data-act="soft-refresh">
            ${ICONS.spark}
            <span>Free Memory</span>
          </button>
        </div>
        <div class="nxset-quota-row">
          <div style="display:flex;justify-content:space-between;gap:8px">
            <span data-nxst-quota-text>Checking storage…</span>
            <span data-nxset-badge-lib></span>
          </div>
          <div class="nxset-bar"><div class="nxset-bar-fill" data-nxst-quota-fill></div></div>
        </div>
      </div>

      <div class="nxset-section">
        <div class="nxset-sec-title"><span class="nxset-slash">// </span>Video Performance</div>
        ${renderHwDecodeCardHtml()}
      </div>

      <div class="nxset-section">
        <div class="nxset-sec-title"><span class="nxset-slash">// </span>Tools &amp; Stats</div>
        <button type="button" class="nxset-row" data-act="batch-video">
          <span class="nxset-row-left">
            <span class="nxset-row-ic">${ICONS.upload}</span>
            <span class="nxset-row-text">
              <span class="nxset-row-name">Batch Video Import (1 GB each)</span>
              <span class="nxset-row-sub">Add 100+ videos safely per GB without freezing</span>
            </span>
          </span>
          <span class="nxset-badge" data-nxset-badge-batch>1 GB</span>
        </button>

        <button type="button" class="nxset-row" data-act="upload-to-folder">
          <span class="nxset-row-left">
            <span class="nxset-row-ic">${ICONS.upload}</span>
            <span class="nxset-row-text">
              <span class="nxset-row-name">Upload Videos to Folder</span>
              <span class="nxset-row-sub">Pick any folder (or create one) and upload videos straight into it</span>
            </span>
          </span>
          <span class="nxset-badge">Folders</span>
        </button>

        <button type="button" class="nxset-row" data-act="remove-all-videos">
          <span class="nxset-row-left">
            <span class="nxset-row-ic" style="background:rgba(239,68,68,.16);color:#fca5a5;border-color:rgba(248,113,113,.3)">${ICONS.reload}</span>
            <span class="nxset-row-text">
              <span class="nxset-row-name" style="color:#fecaca">Remove All Uploaded Videos (App Only)</span>
              <span class="nxset-row-sub">Clears videos from NEXUS #1 only — never deletes Windows files</span>
            </span>
          </span>
          <span class="nxset-badge" style="color:#fca5a5;border-color:rgba(248,113,113,.32)">Clear</span>
        </button>

        <button type="button" class="nxset-row" data-act="stats">
          <span class="nxset-row-left">
            <span class="nxset-row-ic emerald">${ICONS.stats}</span>
            <span class="nxset-row-text">
              <span class="nxset-row-name">Library Stats (Songs &amp; Videos)</span>
              <span class="nxset-row-sub" data-nxset-sub-stats>Formats, sizes, timeline &amp; top folders</span>
            </span>
          </span>
          <span class="nxset-badge">Open</span>
        </button>

        <button type="button" class="nxset-row" data-act="recap">
          <span class="nxset-row-left">
            <span class="nxset-row-ic amber">${ICONS.cal}</span>
            <span class="nxset-row-text">
              <span class="nxset-row-name">Monthly Listening Recap</span>
              <span class="nxset-row-sub">Total hours, top folder &amp; added songs reminder</span>
            </span>
          </span>
          <span class="nxset-badge">View</span>
        </button>

        <button type="button" class="nxset-row" data-act="mp3">
          <span class="nxset-row-left">
            <span class="nxset-row-ic violet">${ICONS.music}</span>
            <span class="nxset-row-text">
              <span class="nxset-row-name">Video to MP3 Converter</span>
              <span class="nxset-row-sub">Extract audio offline from saved videos</span>
            </span>
          </span>
          <span class="nxset-badge">Tool</span>
        </button>

        <button type="button" class="nxset-row" data-act="gif">
          <span class="nxset-row-left">
            <span class="nxset-row-ic pink">${ICONS.chip}</span>
            <span class="nxset-row-text">
              <span class="nxset-row-name">Video to GIF Converter</span>
              <span class="nxset-row-sub">Trim any clip &amp; export an animated GIF offline</span>
            </span>
          </span>
          <span class="nxset-badge">GIF</span>
        </button>

        <button type="button" class="nxset-row" data-act="capture4k">
          <span class="nxset-row-left">
            <span class="nxset-row-ic violet">${ICONS.camera}</span>
            <span class="nxset-row-text">
              <span class="nxset-row-name">4K Photo Capture (4 Frames)</span>
              <span class="nxset-row-sub">Capture 4 crisp 4K photos or a 2×2 grid from any video</span>
            </span>
          </span>
          <span class="nxset-badge">4K</span>
        </button>
      </div>

      <div class="nxset-section">
        <div class="nxset-sec-title"><span class="nxset-slash">// </span>Player &amp; Appearance</div>
        ${renderOledToggleCardHtml()}
        <button type="button" class="nxset-row" data-act="player-wheel">
          <span class="nxset-row-left">
            <span class="nxset-row-ic amber">${ICONS.sliders}</span>
            <span class="nxset-row-text">
              <span class="nxset-row-name">Full Player Settings (Wheel)</span>
              <span class="nxset-row-sub">Sleep timer, ambience, song art &amp; tags, sort, layout</span>
            </span>
          </span>
          <span class="nxset-badge">More</span>
        </button>

        <button type="button" class="nxset-row" data-act="themes">
          <span class="nxset-row-left">
            <span class="nxset-row-ic pink">${ICONS.palette}</span>
            <span class="nxset-row-text">
              <span class="nxset-row-name">DIY Themes &amp; Accent Colors</span>
              <span class="nxset-row-sub">OLED black, Parchment, Filigree or Cyber HUD</span>
            </span>
          </span>
          <span class="nxset-badge" data-nxset-badge-theme>Default</span>
        </button>

        <button type="button" class="nxset-row" data-act="lock-screen">
          <span class="nxset-row-left">
            <span class="nxset-row-ic">${ICONS.phoneLock}</span>
            <span class="nxset-row-text">
              <span class="nxset-row-name">Lock-Screen Player</span>
              <span class="nxset-row-sub">Controls, wallpaper &amp; swipe gestures above lock screen</span>
            </span>
          </span>
          <span class="nxset-badge" data-nxset-badge-lock>Off</span>
        </button>

        <div class="nxset-grid-2">
          <button type="button" class="nxset-mini-btn" data-act="letter-color">Letter Color</button>
          <button type="button" class="nxset-mini-btn" data-act="line-color">Line Color</button>
        </div>

        <button type="button" class="nxset-row" data-act="data-saver">
          <span class="nxset-row-left">
            <span class="nxset-row-ic emerald">${ICONS.kb}</span>
            <span class="nxset-row-text">
              <span class="nxset-row-name">Flexible Data Saver</span>
              <span class="nxset-row-sub">Lower bandwidth and memory overhead</span>
            </span>
          </span>
          <span class="nxset-badge">Open</span>
        </button>

        <button type="button" class="nxset-row" data-act="pc-workflow">
          <span class="nxset-row-left">
            <span class="nxset-row-ic violet">${ICONS.desktop}</span>
            <span class="nxset-row-text">
              <span class="nxset-row-name">PC Shortcuts &amp; Workflow</span>
              <span class="nxset-row-sub">Keyboard shortcuts and desktop controls</span>
            </span>
          </span>
          <span class="nxset-badge">Keys</span>
        </button>
      </div>

      <div class="nxset-section">
        <div class="nxset-sec-title"><span class="nxset-slash">// </span>Storage, Security &amp; Backup</div>
        <button type="button" class="nxset-row" data-act="permissions">
          <span class="nxset-row-left">
            <span class="nxset-row-ic emerald">${ICONS.folder}</span>
            <span class="nxset-row-text">
              <span class="nxset-row-name">Storage &amp; Permissions</span>
              <span class="nxset-row-sub">Manage phone folders, scan &amp; permissions</span>
            </span>
          </span>
          <span class="nxset-badge">Manage</span>
        </button>

        <button type="button" class="nxset-row" data-act="voice-permission">
          <span class="nxset-row-left">
            <span class="nxset-row-ic">${ICONS.mic}</span>
            <span class="nxset-row-text">
              <span class="nxset-row-name">Voice &amp; Microphone Permission</span>
              <span class="nxset-row-sub">Allow voice &amp; speech recognition for Live Captions</span>
            </span>
          </span>
          <span class="nxset-badge" data-nxset-badge-voice>${actions?.getVoicePermissionLabel ? actions.getVoicePermissionLabel() : 'Ask'}</span>
        </button>

        <button type="button" class="nxset-row" data-act="vault">
          <span class="nxset-row-left">
            <span class="nxset-row-ic amber">${ICONS.shield}</span>
            <span class="nxset-row-text">
              <span class="nxset-row-name">Gesture Lock &amp; Folder Vault</span>
              <span class="nxset-row-sub">Protect private folders and PDF reader</span>
            </span>
          </span>
          <span class="nxset-badge" data-nxset-badge-vault>Off</span>
        </button>

        <div class="nxset-grid-2">
          <button type="button" class="nxset-mini-btn emerald" data-act="export-backup">${ICONS.download}<span>Export Backup</span></button>
          <button type="button" class="nxset-mini-btn amber" data-act="restore-backup">${ICONS.upload}<span>Restore Backup</span></button>
        </div>

        <button type="button" class="nxset-row" data-act="offline-html">
          <span class="nxset-row-left">
            <span class="nxset-row-ic">${ICONS.download}</span>
            <span class="nxset-row-text">
              <span class="nxset-row-name">Download Offline HTML</span>
              <span class="nxset-row-sub">Save self-contained nexus-1.html to your device</span>
            </span>
          </span>
          <span class="nxset-badge">Save</span>
        </button>
      </div>

      <div class="nxset-section">
        <div class="nxset-sec-title"><span class="nxset-slash">// </span>Audio &amp; Auto-Backup Controls</div>
        <div class="nxset-mount-stack">
          <div data-nxset-mount="bg"></div>
          <div data-nxset-mount="resume"></div>
          <div data-nxset-mount="backup"></div>
        </div>
      </div>
    </div>
  `;

  const bind = (sel: string, fn: () => void) => {
    host.querySelectorAll(sel).forEach((el) => {
      el.addEventListener('click', () => fn());
    });
  };

  bind('[data-act="reload"]', () => {
    host.querySelectorAll('[data-act="reload"]').forEach((b) => {
      (b as HTMLButtonElement).disabled = true;
    });
    triggerAppReload(actions?.showToast);
  });
  bind('[data-act="soft-refresh"]', () => {
    actions?.softRefresh();
    void fetchStorageQuota(host);
    updateDynamicValues(host);
  });
  bind('[data-act="toggle-hw-decode"]', () => {
    setHwVideoDecodeEnabled(!getHwVideoDecodeEnabled());
  });
  bind('[data-act="toggle-oled"]', () => {
    setOledModeEnabled(!isOledModeEnabled());
  });
  bind('[data-act="batch-video"]', () => actions?.openVideoBatch());
  bind('[data-act="upload-to-folder"]', () => actions?.openUploadToFolder?.());
  bind('[data-act="remove-all-videos"]', () => actions?.openRemoveAllVideos?.());
  bind('[data-act="stats"]', () => actions?.openLibraryStats());
  bind('[data-act="recap"]', () => actions?.openMonthlyRecap());
  bind('[data-act="mp3"]', () => actions?.openVideoToMp3());
  bind('[data-act="gif"]', () => actions?.openVideoToGif());
  bind('[data-act="capture4k"]', () => actions?.open4kCapture());
  bind('[data-act="player-wheel"]', () => actions?.openPlayerSettingsWheel());
  bind('[data-act="themes"]', () => actions?.openDiyThemes());
  bind('[data-act="lock-screen"]', () => actions?.openLockScreenSettings());
  bind('[data-act="letter-color"]', () => actions?.openLetterColor());
  bind('[data-act="line-color"]', () => actions?.openLineColor());
  bind('[data-act="data-saver"]', () => actions?.openDataSaver());
  bind('[data-act="pc-workflow"]', () => actions?.openPcWorkflow());
  bind('[data-act="permissions"]', () => actions?.openPermissions());
  bind('[data-act="voice-permission"]', () => {
    const cur = actions?.getVoicePermissionLabel?.();
    const hub = (window as any).__NEXUS_HUB__;
    if (cur === 'Blocked' && hub?.openVoiceAppSettings) {
      void Promise.resolve(hub.openVoiceAppSettings()).then((opened) => {
        if (!opened) actions?.requestVoicePermission?.();
      });
    } else {
      actions?.requestVoicePermission?.();
    }
  });
  bind('[data-act="vault"]', () => actions?.openGestureSecurity());
  bind('[data-act="export-backup"]', () => actions?.exportBackup());
  bind('[data-act="restore-backup"]', () => {
    const inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = '.json,application/json,text/plain';
    inp.style.display = 'none';
    inp.addEventListener('change', () => {
      const f = inp.files && inp.files[0];
      if (f) actions?.importBackupFile(f);
      inp.remove();
    });
    document.body.appendChild(inp);
    inp.click();
  });
  bind('[data-act="offline-html"]', () => actions?.downloadOfflineHtml());

  const bgSlot = host.querySelector('[data-nxset-mount="bg"]') as HTMLElement | null;
  const resumeSlot = host.querySelector('[data-nxset-mount="resume"]') as HTMLElement | null;
  const backupSlot = host.querySelector('[data-nxset-mount="backup"]') as HTMLElement | null;
  try {
    actions?.mountBackgroundCard?.(bgSlot);
    actions?.mountSongResumeCard?.(resumeSlot);
    actions?.mountAutoBackupCard?.(backupSlot);
  } catch {
    // ignore optional card mount issues
  }

  if (!themeObserver && typeof MutationObserver !== 'undefined') {
    themeObserver = new MutationObserver(() => {
      if (activeHost && document.body.contains(activeHost)) {
        updateDynamicValues(activeHost);
      }
    });
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-nx-hud', 'data-nx-bg', 'data-nx-accent', 'data-nx-contrast'],
    });
  }

  bindHwEventsOnce();
  bindOledEventsOnce();
  if (typeof window !== 'undefined' && !(host as any).__nxVoicePermBound) {
    (host as any).__nxVoicePermBound = true;
    window.addEventListener('nexus:voice-perm-updated', () => {
      if (activeHost && document.body.contains(activeHost)) {
        updateDynamicValues(activeHost);
      }
    });
  }
  wireSettingsSearch(host, 'tab');
  updateDynamicValues(host);
  void fetchStorageQuota(host);
  void probeHwCodecInfoOnce();
}

export function mountSettingsQuickCard(host: HTMLElement | null): void {
  if (!host) return;
  if (host.dataset.nxsqReady === '1') {
    updateDynamicValues(host);
    void fetchStorageQuota(host);
    return;
  }
  injectStyles();
  activeHost = host;
  host.dataset.nxsqReady = '1';

  host.innerHTML = `
    <div style="display:flex;flex-direction:column;gap:8px">
      ${renderSearchBarHtml(false)}

      <div class="nxset-reload-card" data-nxss-item="1" data-nxss-keys="reload app fix lag free memory refresh restart ram cache">
        <div class="nxset-reload-top">
          <div class="nxset-reload-ic">${ICONS.reload}</div>
          <div style="min-width:0;flex:1">
            <p class="nxset-reload-heading">Reload App (Fix Lag)</p>
            <p class="nxset-reload-desc">Tap when the player slows down after uploading videos or songs. All saved files, folders, playlists &amp; progress stay safe.</p>
          </div>
        </div>
        <div class="nxset-reload-actions">
          <button type="button" class="nxset-btn-reload" data-act="reload">
            ${ICONS.reload}
            <span>Reload App Now</span>
          </button>
          <button type="button" class="nxset-btn-soft" data-act="soft-refresh">
            ${ICONS.spark}
            <span>Free Memory</span>
          </button>
        </div>
        <div class="nxset-quota-row">
          <div style="display:flex;justify-content:space-between;gap:8px">
            <span data-nxst-quota-text>Checking storage…</span>
            <span data-nxset-badge-lib></span>
          </div>
          <div class="nxset-bar"><div class="nxset-bar-fill" data-nxst-quota-fill></div></div>
        </div>
      </div>

      <div data-nxss-item="1" data-nxss-keys="hardware video decoding hw sw gpu hevc mkv h265 4k codec green glitch decoder">
        ${renderHwDecodeCardHtml()}
      </div>
      <div data-nxss-item="1" data-nxss-keys="true-black oled mode #000000 black dark amoled battery power saver night screen">
        ${renderOledToggleCardHtml()}
      </div>

      <button type="button" class="nxset-row" data-act="batch-video" data-nxss-item="1" data-nxss-keys="batch video import 1gb bulk upload 100 videos">
        <span class="nxset-row-left">
          <span class="nxset-row-ic">${ICONS.upload}</span>
          <span class="nxset-row-text">
            <span class="nxset-row-name">Batch Video Import (1 GB each)</span>
            <span class="nxset-row-sub">Add 100+ videos safely per GB without freezing</span>
          </span>
        </span>
        <span class="nxset-badge" data-nxset-badge-batch>1 GB</span>
      </button>

      <div class="nxset-grid-2">
        <button type="button" class="nxset-mini-btn" data-act="mp3" data-nxss-item="1" data-nxss-keys="video to mp3 extract audio convert music">${ICONS.music}<span>Video to MP3</span></button>
        <button type="button" class="nxset-mini-btn" data-act="gif" data-nxss-item="1" data-nxss-keys="video to gif animate clip loop meme convert">${ICONS.chip}<span>Video to GIF</span></button>
      </div>
      <div class="nxset-grid-2">
        <button type="button" class="nxset-mini-btn" data-act="capture4k" data-nxss-item="1" data-nxss-keys="4k photo capture frame screenshot picture image collage 2x2 grid">${ICONS.camera}<span>4K Photo (4×)</span></button>
        <button type="button" class="nxset-mini-btn" data-act="pc-workflow" data-nxss-item="1" data-nxss-keys="pc shortcuts keyboard keys desktop hotkeys workflow">${ICONS.desktop}<span>PC Shortcuts</span></button>
      </div>
    </div>
  `;

  const bind = (sel: string, fn: () => void) => {
    host.querySelectorAll(sel).forEach((el) => {
      el.addEventListener('click', () => fn());
    });
  };

  bind('[data-act="reload"]', () => {
    host.querySelectorAll('[data-act="reload"]').forEach((b) => {
      (b as HTMLButtonElement).disabled = true;
    });
    triggerAppReload(actions?.showToast);
  });
  bind('[data-act="soft-refresh"]', () => {
    actions?.softRefresh();
    void fetchStorageQuota(host);
    updateDynamicValues(host);
  });
  bind('[data-act="toggle-hw-decode"]', () => {
    setHwVideoDecodeEnabled(!getHwVideoDecodeEnabled());
  });
  bind('[data-act="toggle-oled"]', () => {
    setOledModeEnabled(!isOledModeEnabled());
  });
  bind('[data-act="batch-video"]', () => actions?.openVideoBatch());
  bind('[data-act="mp3"]', () => actions?.openVideoToMp3());
  bind('[data-act="gif"]', () => actions?.openVideoToGif());
  bind('[data-act="capture4k"]', () => actions?.open4kCapture());
  bind('[data-act="pc-workflow"]', () => actions?.openPcWorkflow());

  if (!themeObserver && typeof MutationObserver !== 'undefined') {
    themeObserver = new MutationObserver(() => {
      if (activeHost && document.body.contains(activeHost)) {
        updateDynamicValues(activeHost);
      }
    });
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-nx-hud', 'data-nx-bg', 'data-nx-accent', 'data-nx-contrast'],
    });
  }

  bindHwEventsOnce();
  bindOledEventsOnce();
  wireSettingsSearch(host, 'quick-card');
  updateDynamicValues(host);
  void fetchStorageQuota(host);
  void probeHwCodecInfoOnce();
}

