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
  mountBluetoothCard?: (el: HTMLElement | null) => void;
  mountClockCard?: (el: HTMLElement | null) => void;
  mountAlarmCard?: (el: HTMLElement | null) => void;
  mountCrossfadeCard?: (el: HTMLElement | null) => void;
  mountVolumeLevelerCard?: (el: HTMLElement | null) => void;
  mountSmartQueueCard?: (el: HTMLElement | null) => void;
  mountSpatialBalanceCard?: (el: HTMLElement | null) => void;
  mountPodcastModeCard?: (el: HTMLElement | null) => void;
  mountSongResumeCard?: (el: HTMLElement | null) => void;
  mountAutoBackupCard?: (el: HTMLElement | null) => void;
  softRefresh: () => void;
  showToast: (msg: string) => void;
  openUploadToFolder?: () => void;
  openRemoveAllVideos?: () => void;
  openAudioTrimmer?: () => void;
  openAbBookmarks?: () => void;
  openSmartPlaylists?: () => void;
  openDuplicateCleaner?: () => void;
  openVolumeLeveler?: () => void;
  openLyricsStudio?: () => void;
  openStorageBreakdown?: () => void;
  openSmartQueue?: () => void;
  openSpatialBalance?: () => void;
  openBatchTagCleaner?: () => void;
  openPlaylistShare?: () => void;
  openStreaks?: () => void;
  openPodcastMode?: () => void;
  openIntroOutroSkip?: () => void;
  openMoodRatings?: () => void;
  openQueueSnapshots?: () => void;
  openTimeCapsule?: () => void;
  openComicReader?: () => void;
  openImageOcr?: () => void;
  toggleScreenLens?: () => boolean;
  isScreenLensOn?: () => boolean;
  openSongsOfYear?: () => void;
  openCyberEq?: () => void;
  openSlowedReverb?: () => void;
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
  setTxt('[data-nxset-badge-lib]', `${songs + vids + actions.getPdfCount()} files`);
  const lensBadge = host.querySelector('[data-nxset-badge-lens]') as HTMLElement | null;
  if (lensBadge) {
    const lensOn = Boolean(actions.isScreenLensOn?.());
    lensBadge.textContent = lensOn ? 'ON' : 'Hold';
    lensBadge.classList.toggle('is-on', lensOn);
  }
  const hub = (window as any).__NEXUS_HUB__;
  const eqBadge = host.querySelector('[data-nxset-badge-eq]') as HTMLElement | null;
  if (eqBadge && hub?.getCyberEqLabel) {
    const eqOn = Boolean(hub.isCyberEqEnabled?.());
    eqBadge.textContent = hub.getCyberEqLabel();
    eqBadge.classList.toggle('is-on', eqOn);
  }
  const srBadge = host.querySelector('[data-nxset-badge-slowed]') as HTMLElement | null;
  if (srBadge && hub) {
    const srState = hub.getSlowedReverbState?.();
    const srOn = Boolean(hub.isSlowedReverbEnabled?.() ?? srState?.enabled);
    const srTxt =
      hub.getSlowedReverbLabel?.() ??
      (srState?.enabled ? `ON · ${Number(srState.speed || 0.85).toFixed(2)}×` : 'OFF');
    srBadge.textContent = srTxt;
    srBadge.classList.toggle('is-on', srOn);
  }
  const abBadge = host.querySelector('[data-nxset-badge-ab]') as HTMLElement | null;
  if (abBadge && hub?.getAbLoopBadgeText) {
    const txt = hub.getAbLoopBadgeText();
    const abOn = Boolean(hub.isAbLoopActive?.() ?? (txt && txt.toLowerCase() !== 'off'));
    abBadge.textContent = txt;
    abBadge.classList.toggle('is-on', abOn);
  }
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
    .nxset-row-ic.danger { color: #fca5a5; background: #2b1418; border-color: #5a232b; }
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
    .nxset-row-name.danger { color: #fecaca; }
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
    .nxset-badge.is-on {
      background: rgba(56, 189, 248, 0.16);
      border-color: rgba(56, 189, 248, 0.55);
      color: #bae6fd;
    }
    .nxset-badge.danger {
      color: #fca5a5;
      border-color: rgba(248, 113, 113, 0.35);
      background: rgba(127, 29, 29, 0.25);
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
    .nexus-ps-dialog.nxsg-ready .nxss-wrap {
      display: contents !important;
    }
    .nxss-sticky {
      position: sticky;
      top: 0;
      z-index: 25;
      padding: 4px 0 6px;
      background: #141418;
      order: 2;
    }
    .nexus-ps-dialog.nexus-ps-inline .nxss-sticky {
      background: #09090b;
    }
    .nxss-wrap.is-tab .nxss-sticky {
      position: static;
      padding: 0;
      background: transparent;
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
      order: 800;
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
      order: 4;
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
    [data-nxss-hidden="1"],
    [data-nxss-folder-hidden="1"] {
      display: none !important;
    }
    .nxset-grid-2[data-nxss-single="1"] {
      grid-template-columns: 1fr !important;
    }
    [data-nxss-hit="1"] {
      outline: 1px solid rgba(96, 165, 250, 0.32);
      outline-offset: -1px;
    }
    .nxsg-folder[data-nxss-folder-hit="1"] {
      border-color: rgba(96, 165, 250, 0.55);
    }
    html[data-nx-bg="oled"] .nxss-wrap,
    html[data-nx-bg="oled-hc"] .nxss-wrap,
    html[data-nx-bg="oled"] .nxss-sticky,
    html[data-nx-bg="oled-hc"] .nxss-sticky {
      background: #000000 !important;
    }
    html[data-nx-bg="parchment"] .nxss-sticky {
      background: #14100b;
    }
    html[data-nx-hud="on"] .nxss-sticky {
      background: #060911;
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

    /* ============================================================
       SETTINGS UNIVERSE FOLDERS (React-safe via display:contents + order)
       ============================================================ */
    .nexus-ps-dialog.nxsg-ready {
      display: flex !important;
      flex-direction: column !important;
      gap: 8px !important;
    }
    .nexus-ps-dialog.nxsg-ready > * {
      margin-top: 0 !important;
      margin-bottom: 0 !important;
    }
    .nxsg-contents,
    .nexus-ps-dialog.nxsg-ready [data-nxsg-wrap="1"] {
      display: contents !important;
    }
    .nexus-ps-dialog.nxsg-ready [data-nxsg-wrap="1"] > * {
      margin-top: 0 !important;
      margin-bottom: 0 !important;
    }
    .nxsg-toolbar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 6px 2px 2px;
      order: 5;
    }
    .nxsg-toolbar-label {
      font-size: 11px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.08em;
      color: #cbd5e1;
      text-shadow: 0 1px 3px rgba(0, 0, 0, 0.85);
    }
    .nxsg-toolbar-btn {
      min-height: 28px;
      padding: 0 10px;
      border-radius: 999px;
      border: 1px solid #2e3444;
      background: #14171e;
      color: #cbd5e1;
      font-size: 11px;
      font-weight: 600;
      cursor: pointer;
      white-space: nowrap;
    }
    .nxsg-toolbar-btn:active {
      background: #1e2430;
    }
    .nxsg-folder {
      width: 100%;
      min-height: 60px;
      padding: 11px 12px;
      border-radius: 14px;
      border: 1px solid #262c3a;
      background: #14171f;
      color: #f4f4f5;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      text-align: left;
      cursor: pointer;
      box-sizing: border-box;
      transition: background-color 0.14s ease, border-color 0.14s ease;
    }
    .nxsg-folder:active {
      background: #1b202b;
    }
    .nxsg-folder[data-nxsg-open="1"] {
      background: #171c27;
      border-color: #3b465e;
    }
    .nxsg-folder[data-nxsg-folder="artwork"][data-nxsg-open="1"] {
      border-color: rgba(244, 114, 182, 0.55);
    }
    .nxsg-folder[data-nxsg-folder="playback"][data-nxsg-open="1"] {
      border-color: rgba(56, 189, 248, 0.55);
    }
    .nxsg-folder[data-nxsg-folder="library"][data-nxsg-open="1"] {
      border-color: rgba(52, 211, 153, 0.55);
    }
    .nxsg-folder[data-nxsg-folder="tools"][data-nxsg-open="1"] {
      border-color: rgba(167, 139, 250, 0.55);
    }
    .nxsg-folder[data-nxsg-folder="stats"][data-nxsg-open="1"] {
      border-color: rgba(251, 191, 36, 0.55);
    }
    .nxsg-folder[data-nxsg-folder="storage"][data-nxsg-open="1"] {
      border-color: rgba(52, 211, 153, 0.45);
    }
    .nxsg-folder-left {
      display: flex;
      align-items: center;
      gap: 11px;
      min-width: 0;
      flex: 1;
    }
    .nxsg-folder-ic {
      width: 38px;
      height: 38px;
      border-radius: 11px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
      border: 1px solid #2e3546;
      background: #1d2230;
      color: #93c5fd;
    }
    .nxsg-folder-ic.artwork {
      color: #f9a8d4;
      background: #2b1626;
      border-color: #5b294d;
    }
    .nxsg-folder-ic.playback {
      color: #7dd3fc;
      background: #112432;
      border-color: #1e4b6a;
    }
    .nxsg-folder-ic.library {
      color: #6ee7b7;
      background: #10251f;
      border-color: #1e4f41;
    }
    .nxsg-folder-ic.tools {
      color: #c4b5fd;
      background: #1f1933;
      border-color: #3e3168;
    }
    .nxsg-folder-ic.stats {
      color: #fcd34d;
      background: #292012;
      border-color: #544019;
    }
    .nxsg-folder-ic.storage {
      color: #86efac;
      background: #12241a;
      border-color: #214e36;
    }
    .nxsg-folder-text {
      min-width: 0;
      flex: 1;
    }
    .nxsg-folder-title {
      display: block;
      font-size: 14px;
      font-weight: 700;
      color: #ffffff;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .nxsg-folder-sub {
      display: block;
      font-size: 11.5px;
      color: #9ca3af;
      margin-top: 1px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .nxsg-folder-right {
      display: inline-flex;
      align-items: center;
      gap: 7px;
      flex-shrink: 0;
    }
    .nxsg-count {
      min-width: 22px;
      height: 22px;
      padding: 0 7px;
      border-radius: 999px;
      background: #202634;
      border: 1px solid #323b4f;
      color: #cbd5e1;
      font-size: 11px;
      font-weight: 700;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      font-variant-numeric: tabular-nums;
    }
    .nxsg-chev {
      color: #9ca3af;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      transition: transform 0.16s ease, color 0.14s ease;
    }
    .nxsg-folder[data-nxsg-open="1"] .nxsg-chev {
      transform: rotate(180deg);
      color: #ffffff;
    }
    .nexus-ps-dialog.nxsg-ready [data-nxsg-collapsed="1"],
    .nexus-ps-dialog.nxsg-ready [data-nxsg-empty-slot="1"] {
      display: none !important;
    }
    .nexus-ps-dialog.nxsg-ready [data-nxsg-item][data-nxsg-collapsed="0"] {
      margin-left: 8px !important;
      width: calc(100% - 8px) !important;
      box-sizing: border-box;
      position: relative;
    }
    .nexus-ps-dialog.nxsg-ready [data-nxsg-item="artwork"][data-nxsg-collapsed="0"] {
      border-left: 2px solid rgba(244, 114, 182, 0.55) !important;
    }
    .nexus-ps-dialog.nxsg-ready [data-nxsg-item="playback"][data-nxsg-collapsed="0"] {
      border-left: 2px solid rgba(56, 189, 248, 0.55) !important;
    }
    .nexus-ps-dialog.nxsg-ready [data-nxsg-item="library"][data-nxsg-collapsed="0"] {
      border-left: 2px solid rgba(52, 211, 153, 0.55) !important;
    }
    .nexus-ps-dialog.nxsg-ready [data-nxsg-item="tools"][data-nxsg-collapsed="0"] {
      border-left: 2px solid rgba(167, 139, 250, 0.55) !important;
    }
    .nexus-ps-dialog.nxsg-ready [data-nxsg-item="stats"][data-nxsg-collapsed="0"] {
      border-left: 2px solid rgba(251, 191, 36, 0.55) !important;
    }
    .nexus-ps-dialog.nxsg-ready [data-nxsg-item="storage"][data-nxsg-collapsed="0"] {
      border-left: 2px solid rgba(74, 222, 128, 0.5) !important;
    }
    .nexus-ps-dialog.nxsg-ready [data-nxsg-item][data-nxsg-collapsed="0"].nxset-grid-2,
    .nexus-ps-dialog.nxsg-ready [data-nxsg-item][data-nxsg-collapsed="0"].grid {
      border-left: none !important;
      padding-left: 6px;
    }
    .nexus-ps-dialog.nxsg-ready div[data-nxsg-quick][data-nxsg-collapsed="0"] {
      padding-left: 6px;
      border-radius: 0;
    }
    html[data-nx-bg="oled"] .nxsg-folder,
    html[data-nx-bg="oled-hc"] .nxsg-folder,
    html[data-nx-bg="oled"] .nxsg-toolbar-btn,
    html[data-nx-bg="oled-hc"] .nxsg-toolbar-btn {
      background: #000000;
      border-color: #27272a;
    }
    html[data-nx-bg="oled"] .nxsg-folder[data-nxsg-open="1"],
    html[data-nx-bg="oled-hc"] .nxsg-folder[data-nxsg-open="1"] {
      background: #050507;
    }
    html[data-nx-bg="parchment"] .nxsg-folder,
    html[data-nx-bg="parchment"] .nxsg-toolbar-btn {
      background: #1b1610;
      border-color: #463a2a;
    }
    html[data-nx-contrast="high"] .nxsg-folder {
      border-width: 1.5px;
      border-color: #52525b;
    }
    html[data-nx-hud="on"] .nxsg-folder {
      border-radius: 3px;
      background: #0a0f1a;
      border-color: color-mix(in srgb, var(--nx-c2, #22d3ee) 40%, #1e293b);
      border-left: 3px solid var(--nx-c2, #22d3ee);
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    }
    html[data-nx-hud="on"][data-nx-bg="oled"] .nxsg-folder,
    html[data-nx-hud="on"][data-nx-bg="oled-hc"] .nxsg-folder {
      background: #000000;
    }
    html[data-nx-hud="on"] .nxsg-folder[data-nxsg-open="1"] {
      border-color: var(--nx-c1, #ffe600);
      border-left-color: var(--nx-c1, #ffe600);
      background: #0d1322;
    }
    html[data-nx-hud="on"] .nxsg-folder-title {
      color: var(--nx-c1, #ffe600);
      text-transform: uppercase;
      letter-spacing: 0.04em;
      font-size: 13px;
    }
    html[data-nx-hud="on"] .nxsg-folder-ic,
    html[data-nx-hud="on"] .nxsg-count,
    html[data-nx-hud="on"] .nxsg-toolbar-btn {
      border-radius: 2px;
    }
    html[data-nx-hud="on"] .nxsg-toolbar-label {
      color: var(--nx-c2, #22d3ee);
      letter-spacing: 0.14em;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    }
    html[data-nx-hud="on"] .nxsg-toolbar-btn {
      background: #0a0f1a;
      border-color: color-mix(in srgb, var(--nx-c1, #ffe600) 55%, #1e293b);
      color: var(--nx-c1, #ffe600);
    }
    html[data-nx-hud="on"] .nxsg-count {
      background: #080c15;
      border-color: color-mix(in srgb, var(--nx-c2, #22d3ee) 50%, #1e293b);
      color: var(--nx-c2, #22d3ee);
    }
    .nxsg-slash { display: none; }
    html[data-nx-hud="on"] .nxsg-slash { display: inline; color: var(--nx-c1, #ffe600); }
    html[data-nx-hud="on"] .nexus-ps-dialog.nxsg-ready [data-nxsg-item][data-nxsg-collapsed="0"] {
      border-left-color: var(--nx-c1, #ffe600) !important;
    }

    /* ============================================================
       SETTINGS VIEW MODE BAR (List / Compact / Grid View / Theater)
       ============================================================ */
    .nxsg-viewbar {
      display: flex;
      align-items: center;
      gap: 6px;
      overflow-x: auto;
      padding: 2px 1px 4px;
      order: 6;
      scrollbar-width: none;
      -ms-overflow-style: none;
    }
    .nxsg-viewbar::-webkit-scrollbar {
      display: none;
    }
    .nxsg-vpill {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      height: 34px;
      padding: 0 13px;
      border-radius: 999px;
      border: 1px solid #2a3040;
      background: #0d1016;
      color: #d4d4d8;
      font-size: 12px;
      font-weight: 600;
      white-space: nowrap;
      flex-shrink: 0;
      cursor: pointer;
      transition: background-color 0.14s ease, border-color 0.14s ease, color 0.14s ease;
    }
    .nxsg-vpill:active {
      background: #1a2030;
    }
    .nxsg-vpill[aria-pressed="true"] {
      background: #7da2f7;
      border: 2px solid #f59e0b;
      color: #ffffff;
      box-shadow: 0 0 0 1.5px #ffffff;
      padding: 0 12px;
    }
    .nxsg-vpill svg {
      flex-shrink: 0;
    }

    /* Full-width non-folder items in Grid View */
    .nexus-ps-dialog.nxsg-ready[data-nxsg-view="grid"] {
      display: grid !important;
      grid-template-columns: repeat(2, minmax(0, 1fr)) !important;
      gap: 8px !important;
      align-items: stretch !important;
    }
    .nexus-ps-dialog.nxsg-ready[data-nxsg-view="grid"] > *,
    .nexus-ps-dialog.nxsg-ready[data-nxsg-view="grid"] .nxsg-contents > *,
    .nexus-ps-dialog.nxsg-ready[data-nxsg-view="grid"] .nxss-wrap > *,
    .nexus-ps-dialog.nxsg-ready[data-nxsg-view="grid"] [data-nxsg-wrap="1"] > *,
    .nexus-ps-dialog.nxsg-ready[data-nxsg-view="grid"] [data-nxsg-item],
    .nexus-ps-dialog.nxsg-ready[data-nxsg-view="grid"] .nxss-wrap,
    .nexus-ps-dialog.nxsg-ready[data-nxsg-view="grid"] .nxss-sticky,
    .nexus-ps-dialog.nxsg-ready[data-nxsg-view="grid"] .nxss-empty,
    .nexus-ps-dialog.nxsg-ready[data-nxsg-view="grid"] .nxss-jumps,
    .nexus-ps-dialog.nxsg-ready[data-nxsg-view="grid"] .nxset-reload-card,
    .nexus-ps-dialog.nxsg-ready[data-nxsg-view="grid"] .nxsg-toolbar,
    .nexus-ps-dialog.nxsg-ready[data-nxsg-view="grid"] .nxsg-viewbar {
      grid-column: 1 / -1 !important;
    }
    .nexus-ps-dialog.nxsg-ready[data-nxsg-view="grid"] .nxsg-folder {
      grid-column: span 1 !important;
      flex-direction: column;
      align-items: flex-start;
      justify-content: space-between;
      min-height: 116px;
      padding: 12px;
      gap: 10px;
      position: relative;
    }
    .nexus-ps-dialog.nxsg-ready[data-nxsg-view="grid"] .nxsg-folder[data-nxsg-open="1"] {
      grid-column: 1 / -1 !important;
      flex-direction: row;
      align-items: center;
      min-height: 58px;
      padding: 10px 12px;
    }
    .nexus-ps-dialog.nxsg-ready[data-nxsg-view="grid"] .nxsg-folder:not([data-nxsg-open="1"]) .nxsg-folder-left {
      flex-direction: column;
      align-items: flex-start;
      gap: 8px;
      width: 100%;
    }
    .nexus-ps-dialog.nxsg-ready[data-nxsg-view="grid"] .nxsg-folder:not([data-nxsg-open="1"]) .nxsg-folder-title {
      white-space: normal;
      line-height: 1.25;
      font-size: 13px;
    }
    .nexus-ps-dialog.nxsg-ready[data-nxsg-view="grid"] .nxsg-folder:not([data-nxsg-open="1"]) .nxsg-folder-sub {
      white-space: normal;
      line-height: 1.28;
      font-size: 10.5px;
      display: -webkit-box;
      -webkit-line-clamp: 2;
      -webkit-box-orient: vertical;
      overflow: hidden;
    }
    .nexus-ps-dialog.nxsg-ready[data-nxsg-view="grid"] .nxsg-folder:not([data-nxsg-open="1"]) .nxsg-folder-right {
      position: absolute;
      top: 10px;
      right: 10px;
      gap: 4px;
    }

    /* Compact View */
    .nexus-ps-dialog.nxsg-ready[data-nxsg-view="compact"] {
      gap: 5px !important;
    }
    .nexus-ps-dialog.nxsg-ready[data-nxsg-view="compact"] .nxsg-folder {
      min-height: 44px;
      padding: 7px 10px;
      border-radius: 10px;
    }
    .nexus-ps-dialog.nxsg-ready[data-nxsg-view="compact"] .nxsg-folder-ic {
      width: 28px;
      height: 28px;
      border-radius: 8px;
    }
    .nexus-ps-dialog.nxsg-ready[data-nxsg-view="compact"] .nxsg-folder-ic svg {
      width: 14px;
      height: 14px;
    }
    .nexus-ps-dialog.nxsg-ready[data-nxsg-view="compact"] .nxsg-folder-title {
      font-size: 13px;
    }
    .nexus-ps-dialog.nxsg-ready[data-nxsg-view="compact"] .nxsg-folder-sub {
      display: none;
    }
    .nexus-ps-dialog.nxsg-ready[data-nxsg-view="compact"] .nxsg-count {
      min-width: 20px;
      height: 20px;
      font-size: 10.5px;
      padding: 0 6px;
    }
    .nexus-ps-dialog.nxsg-ready[data-nxsg-view="compact"]:not([data-nxss-searching="1"]) [data-nxsg-item][data-nxsg-collapsed="0"],
    .nexus-ps-dialog.nxsg-ready[data-nxsg-view="compact"] [data-nxsg-item][data-nxsg-collapsed="0"] {
      padding-top: 7px !important;
      padding-bottom: 7px !important;
      min-height: 40px !important;
    }

    /* Theater View (Large showcase cards) */
    .nexus-ps-dialog.nxsg-ready[data-nxsg-view="theater"] {
      gap: 11px !important;
    }
    .nexus-ps-dialog.nxsg-ready[data-nxsg-view="theater"] .nxsg-folder {
      flex-direction: column;
      align-items: flex-start;
      justify-content: space-between;
      min-height: 118px;
      padding: 15px 15px 14px;
      border-radius: 16px;
      position: relative;
      overflow: hidden;
      gap: 12px;
    }
    .nexus-ps-dialog.nxsg-ready[data-nxsg-view="theater"] .nxsg-folder[data-nxsg-folder="artwork"] {
      background: linear-gradient(135deg, #21121e 0%, #14171f 68%);
      border-color: rgba(244, 114, 182, 0.32);
    }
    .nexus-ps-dialog.nxsg-ready[data-nxsg-view="theater"] .nxsg-folder[data-nxsg-folder="playback"] {
      background: linear-gradient(135deg, #10202d 0%, #14171f 68%);
      border-color: rgba(56, 189, 248, 0.32);
    }
    .nexus-ps-dialog.nxsg-ready[data-nxsg-view="theater"] .nxsg-folder[data-nxsg-folder="library"] {
      background: linear-gradient(135deg, #10221c 0%, #14171f 68%);
      border-color: rgba(52, 211, 153, 0.32);
    }
    .nexus-ps-dialog.nxsg-ready[data-nxsg-view="theater"] .nxsg-folder[data-nxsg-folder="tools"] {
      background: linear-gradient(135deg, #1b162d 0%, #14171f 68%);
      border-color: rgba(167, 139, 250, 0.32);
    }
    .nexus-ps-dialog.nxsg-ready[data-nxsg-view="theater"] .nxsg-folder[data-nxsg-folder="stats"] {
      background: linear-gradient(135deg, #241b0f 0%, #14171f 68%);
      border-color: rgba(251, 191, 36, 0.32);
    }
    .nexus-ps-dialog.nxsg-ready[data-nxsg-view="theater"] .nxsg-folder[data-nxsg-folder="storage"] {
      background: linear-gradient(135deg, #112117 0%, #14171f 68%);
      border-color: rgba(74, 222, 128, 0.3);
    }
    .nexus-ps-dialog.nxsg-ready[data-nxsg-view="theater"] .nxsg-folder-left {
      flex-direction: column;
      align-items: flex-start;
      gap: 10px;
      width: 100%;
    }
    .nexus-ps-dialog.nxsg-ready[data-nxsg-view="theater"] .nxsg-folder-ic {
      width: 46px;
      height: 46px;
      border-radius: 13px;
    }
    .nexus-ps-dialog.nxsg-ready[data-nxsg-view="theater"] .nxsg-folder-ic svg {
      width: 21px;
      height: 21px;
    }
    .nexus-ps-dialog.nxsg-ready[data-nxsg-view="theater"] .nxsg-folder-title {
      font-size: 16px;
      white-space: normal;
      line-height: 1.2;
    }
    .nexus-ps-dialog.nxsg-ready[data-nxsg-view="theater"] .nxsg-folder-sub {
      font-size: 12.5px;
      white-space: normal;
      line-height: 1.38;
      margin-top: 3px;
    }
    .nexus-ps-dialog.nxsg-ready[data-nxsg-view="theater"] .nxsg-folder-right {
      position: absolute;
      top: 14px;
      right: 14px;
    }
    .nexus-ps-dialog.nxsg-ready[data-nxsg-view="theater"] .nxsg-count {
      height: 24px;
      padding: 0 9px;
      font-size: 11.5px;
    }

    /* Theme overrides for View Mode bar & Theater */
    html[data-nx-bg="oled"] .nxsg-vpill:not([aria-pressed="true"]),
    html[data-nx-bg="oled-hc"] .nxsg-vpill:not([aria-pressed="true"]) {
      background: #000000;
      border-color: #27272a;
    }
    html[data-nx-bg="oled"] .nexus-ps-dialog.nxsg-ready[data-nxsg-view="theater"] .nxsg-folder,
    html[data-nx-bg="oled-hc"] .nexus-ps-dialog.nxsg-ready[data-nxsg-view="theater"] .nxsg-folder {
      background: #000000 !important;
      border-color: #3f3f46;
    }
    html[data-nx-hud="on"] .nxsg-vpill {
      border-radius: 2px;
      background: #0a0f1a;
      border-color: color-mix(in srgb, var(--nx-c2, #22d3ee) 45%, #1e293b);
      color: var(--nx-c2, #22d3ee);
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      text-transform: uppercase;
      font-size: 11px;
      letter-spacing: 0.05em;
    }
    html[data-nx-hud="on"] .nxsg-vpill[aria-pressed="true"] {
      background: var(--nx-c1, #ffe600);
      border: 1.5px solid var(--nx-c1, #ffe600);
      box-shadow: none;
      color: #05070b;
    }
    html[data-nx-hud="on"] .nexus-ps-dialog.nxsg-ready[data-nxsg-view="theater"] .nxsg-folder {
      background: #0a0f1a !important;
      border-radius: 3px;
      border-left: 4px solid var(--nx-c2, #22d3ee);
    }
    html[data-nx-hud="on"] .nexus-ps-dialog.nxsg-ready[data-nxsg-view="theater"] .nxsg-folder[data-nxsg-open="1"] {
      border-left-color: var(--nx-c1, #ffe600);
    }
    html[data-nx-hud="on"][data-nx-bg="oled"] .nexus-ps-dialog.nxsg-ready[data-nxsg-view="theater"] .nxsg-folder,
    html[data-nx-hud="on"][data-nx-bg="oled-hc"] .nexus-ps-dialog.nxsg-ready[data-nxsg-view="theater"] .nxsg-folder {
      background: #000000 !important;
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
  chevron: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>`,
  tools: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/></svg>`,
  viewList: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><circle cx="4" cy="6" r="1"/><circle cx="4" cy="12" r="1"/><circle cx="4" cy="18" r="1"/></svg>`,
  viewCompact: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/><line x1="3" y1="14" x2="21" y2="14"/><line x1="3" y1="18" x2="21" y2="18"/></svg>`,
  viewGrid: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>`,
  viewTheater: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="7" rx="1.5"/><rect x="3" y="13" width="18" height="7" rx="1.5"/></svg>`,
  clock: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15.5 14"/></svg>`,
  bell: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>`,
  eq: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round"><line x1="5" y1="20" x2="5" y2="10"/><line x1="10" y1="20" x2="10" y2="4"/><line x1="15" y1="20" x2="15" y2="13"/><line x1="20" y1="20" x2="20" y2="7"/></svg>`,
  scissors: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><line x1="20" y1="4" x2="8.12" y2="15.88"/><line x1="14.47" y1="14.48" x2="20" y2="20"/><line x1="8.12" y1="8.12" x2="12" y2="12"/></svg>`,
  loop: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="17 1 21 5 17 9"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><polyline points="7 23 3 19 7 15"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/></svg>`,
  lyrics: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6h16"/><path d="M4 12h12"/><path d="M4 18h8"/><circle cx="18" cy="17" r="2.5"/><path d="M20.5 17V10l-3 1"/></svg>`,
  skip: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="5 4 15 12 5 20 5 4"/><line x1="19" y1="5" x2="19" y2="19"/></svg>`,
  history: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="1 4 1 10 7 10"/><path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10"/><polyline points="12 7 12 12 15 15"/></svg>`,
  layers: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/></svg>`,
  star: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>`,
  tag: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"/><line x1="7" y1="7" x2="7.01" y2="7"/></svg>`,
  clean: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>`,
  poster: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>`,
  book: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"/><path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/></svg>`,
  ocr: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7V5a2 2 0 0 1 2-2h2"/><path d="M17 3h2a2 2 0 0 1 2 2v2"/><path d="M21 17v2a2 2 0 0 1-2 2h-2"/><path d="M7 21H5a2 2 0 0 1-2-2v-2"/><line x1="7" y1="9" x2="17" y2="9"/><line x1="7" y1="13" x2="17" y2="13"/><line x1="7" y1="17" x2="13" y2="17"/></svg>`,
  lens: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/><circle cx="11" cy="11" r="2.5"/></svg>`,
  flame: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z"/></svg>`,
  hourglass: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 22h14"/><path d="M5 2h14"/><path d="M17 22v-4.172a2 2 0 0 0-.586-1.414L12 12l-4.414 4.414A2 2 0 0 0 7 17.828V22"/><path d="M7 2v4.172a2 2 0 0 0 .586 1.414L12 12l4.414-4.414A2 2 0 0 0 17 6.172V2"/></svg>`,
  storage: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M21 12c0 1.66-4 3-9 3s-9-1.34-9-3"/><path d="M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5"/></svg>`,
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
  { match: ['bluetooth playback', 'when bluetooth connects'], aliases: 'bluetooth bt connect disconnect headphones earbuds speaker auto pause keep playing resume noisy' },
  { match: ['clock', 'desk clock'], aliases: 'clock time date desk clock 12h 24h seconds full screen' },
  { match: ['music alarms', 'alarms'], aliases: 'alarm wake schedule morning snooze chime song queue' },
  { match: ['crossfade', 'gapless'], aliases: 'crossfade gapless transition fade blend smooth overlap silence' },
  { match: ['a-b loop', 'bookmarks'], aliases: 'ab loop repeat section bookmark timestamp mark jump chorus' },
  { match: ['audio trimmer', 'cutter'], aliases: 'trim cut crop clip ringtone alarm mp3 wav slice' },
  { match: ['smart playlists'], aliases: 'smart playlist auto never played recently added quick picks week favorites' },
  { match: ['duplicate', 'cleaner'], aliases: 'duplicate dedup cleaner remove copies extra storage free space' },
  { match: ['volume leveling', 'night mode'], aliases: 'volume normalize loudness replaygain leveler night mode compressor quiet loud steady' },
  { match: ['synced lyrics', 'lrc'], aliases: 'lrc karaoke synced lyrics tap sync timestamps import export edit' },
  { match: ['storage breakdown', 'heavy'], aliases: 'storage breakdown folder size heavy largest files cleanup space gb mb' },
  { match: ['short-clip', 'queue rules'], aliases: 'short clip auto skip queue snapshot save load voice notes' },
  { match: ['mono downmix', 'balance'], aliases: 'mono single earbud left right stereo balance 8d orbit rain brown noise wind focus' },
  { match: ['batch tag', 'title cleaner'], aliases: 'batch tag filename cleaner strip official video unknown artist album' },
  { match: ['playlist poster', 'm3u'], aliases: 'playlist poster png card share m3u m3u8 import export mixtape' },
  { match: ['streaks', 'milestones'], aliases: 'streaks heatmap daily goal listening badges achievements stats' },
  { match: ['remember song position'], aliases: 'resume timestamp position remember where left off progress bookmark minutes' },
  { match: ['auto-backup'], aliases: 'auto backup notify reminder days schedule automatic save notification alert' },
  { match: ['lock-screen'], aliases: 'lock screen wallpaper swipe controls above lockscreen notification' },
  { match: ['permissions', 'all files'], aliases: 'storage permission all files access allow gallery downloads music photos videos display over other apps' },
  { match: ['magnifying lens', 'screen lens'], aliases: 'lens magnifier zoom amplify hold text pdf reader' },
  { match: ['cyber equalizer', 'spectrum'], aliases: 'eq equalizer bars spectrum frequency bass preset synthwave club vocal' },
  { match: ['slowed + reverb', 'slowed+reverb'], aliases: 'slowed reverb pitch tempo speed dreamy nightcore echo' },
  { match: ['intro / outro', 'skip markers'], aliases: 'intro outro skip silence start end marker' },
  { match: ['mood tags', 'star ratings'], aliases: 'mood rating stars favorite chill gym drive focus' },
  { match: ['queue snapshots'], aliases: 'queue history snapshot save restore undo up next' },
  { match: ['comic & manga', 'comic reader'], aliases: 'comic manga cbz cbr zip pdf webtoon rtl spread marvel' },
  { match: ['image text reader', 'ocr'], aliases: 'ocr scan comic speech bubble photo text read aloud speech' },
  { match: ['songs of the year'], aliases: 'wrapped yearly top songs year summary awards' },
  { match: ['time capsule', 'forgotten favorites'], aliases: 'time capsule forgotten favorites throwback past rediscover' },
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
      id: 'desk-clock',
      title: 'Clock',
      sub: 'Live time, 12h/24h format, seconds & full-screen desk clock',
      badge: 'Time',
      icon: 'clock',
      keywords: 'clock time date desk full screen 12 hour 24 hour seconds',
      modalOnly: true,
      run: () => {
        const hub = openHub();
        if (hub?.openClockModal) hub.openClockModal();
      },
    },
    {
      id: 'music-alarms',
      title: 'Music Alarms',
      sub: 'Scheduled alarms, wake-up songs & snooze controls',
      badge: 'Alarm',
      icon: 'bell',
      keywords: 'alarm alarms wake morning schedule snooze chime song queue timer',
      modalOnly: true,
      run: () => {
        const hub = openHub();
        if (hub?.openAlarmModal) hub.openAlarmModal();
      },
    },
    {
      id: 'crossfade-gapless',
      title: 'Crossfade & Gapless Playback',
      sub: 'Smooth 0–12s fade transitions & zero-silence gapless mode',
      badge: 'Fade',
      icon: 'music',
      keywords: 'crossfade gapless transition fade blend smooth overlap silence',
      modalOnly: true,
      run: () => {
        const hub = openHub();
        if (hub?.openCrossfadeModal) hub.openCrossfadeModal();
      },
    },
    {
      id: 'ab-bookmarks',
      title: 'A–B Loop & Timestamp Bookmarks',
      sub: 'Loop A→B sections & save jumpable timestamp notes on songs/videos',
      badge: 'A–B',
      icon: 'loop',
      keywords: 'ab loop repeat section bookmark timestamp mark jump chorus',
      run: () => {
        const hub = openHub();
        if (hub?.openAbBookmarksModal) hub.openAbBookmarksModal();
      },
    },
    {
      id: 'audio-trimmer',
      title: 'Audio Trimmer & Alarm Cutter',
      sub: 'Cut ringtones & alarm clips from any song offline',
      badge: 'Cut',
      icon: 'scissors',
      keywords: 'audio trimmer cut ringtone alarm cutter slice mp3 wav clip',
      run: () => {
        if (actions?.openAudioTrimmer) actions.openAudioTrimmer();
      },
    },
    {
      id: 'smart-playlists',
      title: 'Smart Playlists',
      sub: 'Recently Added, Most Replayed This Week, Never Played & Quick Picks',
      badge: 'Auto',
      icon: 'spark',
      keywords: 'smart playlists auto recently added never played quick picks favorites mix week',
      run: () => {
        if (actions?.openSmartPlaylists) actions.openSmartPlaylists();
      },
    },
    {
      id: 'duplicate-cleaner',
      title: 'Duplicate Track Finder & Cleaner',
      sub: 'Find and safely delete duplicate songs or videos',
      badge: 'Clean',
      icon: 'clean',
      keywords: 'duplicate track finder cleaner dedup extra copies remove storage reclaim',
      run: () => {
        if (actions?.openDuplicateCleaner) actions.openDuplicateCleaner();
      },
    },
    {
      id: 'volume-leveler',
      title: 'Auto Volume Leveling & Night Mode',
      sub: 'Keep quiet and loud songs balanced & tame sudden peaks at night',
      badge: 'Level',
      icon: 'music',
      keywords: 'volume leveling normalize loudness replaygain night mode compressor boost quiet',
      run: () => {
        if (actions?.openVolumeLeveler) actions.openVolumeLeveler();
      },
    },
    {
      id: 'lyrics-studio',
      title: 'Synced Lyrics Studio (.LRC)',
      sub: 'Karaoke player, tap-sync timestamps & .lrc file import/export',
      badge: 'LRC',
      icon: 'lyrics',
      keywords: 'lrc karaoke synced lyrics tap sync timestamps import export text edit',
      run: () => {
        if (actions?.openLyricsStudio) actions.openLyricsStudio();
      },
    },
    {
      id: 'storage-breakdown',
      title: 'Storage & Heavy File Breakdown',
      sub: 'See space used per folder & quickly delete oversized files',
      badge: 'Size',
      icon: 'storage',
      keywords: 'storage breakdown folder space size heavy largest files delete cleanup',
      run: () => {
        if (actions?.openStorageBreakdown) actions.openStorageBreakdown();
      },
    },
    {
      id: 'smart-queue',
      title: 'Smart Queue & Short-Clip Filter',
      sub: 'Skip short audio clips automatically & save Up Next snapshots',
      badge: 'Queue',
      icon: 'tools',
      keywords: 'smart queue rules short clip auto skip snapshot save load up next',
      run: () => {
        if (actions?.openSmartQueue) actions.openSmartQueue();
      },
    },
    {
      id: 'spatial-balance',
      title: 'Mono Downmix, L/R Balance & Focus Sounds',
      sub: '1-earbud mono mode, stereo pan, 8D orbit & rain/brown noise',
      badge: 'Stereo',
      icon: 'music',
      keywords: 'mono downmix earbud left right balance 8d orbit pan rain brown noise wind focus sleep',
      run: () => {
        if (actions?.openSpatialBalance) actions.openSpatialBalance();
      },
    },
    {
      id: 'batch-tag-cleaner',
      title: 'Batch Tag & Filename Cleaner',
      sub: 'Strip [Official Video] junk, split Artist – Title & tag folders',
      badge: 'Tags',
      icon: 'tag',
      keywords: 'batch tag filename cleaner strip official video unknown artist album split metadata',
      run: () => {
        if (actions?.openBatchTagCleaner) actions.openBatchTagCleaner();
      },
    },
    {
      id: 'playlist-share',
      title: 'Playlist Poster & .M3U Import/Export',
      sub: 'Render high-res Gallery poster PNGs or move .m3u playlists',
      badge: 'M3U',
      icon: 'poster',
      keywords: 'playlist poster png card share m3u m3u8 import export mixtape artwork',
      run: () => {
        if (actions?.openPlaylistShare) actions.openPlaylistShare();
      },
    },
    {
      id: 'listening-streaks',
      title: 'Listening Streaks & Milestones',
      sub: '28-day heatmap, daily listening goal & unlockable badges',
      badge: 'Streak',
      icon: 'flame',
      keywords: 'streaks heatmap daily goal listening badges achievements milestones',
      run: () => {
        if (actions?.openStreaks) actions.openStreaks();
      },
    },
    {
      id: 'podcast-mode',
      title: 'Podcast & Audiobook Mode',
      sub: 'Auto-resume timestamps, smart pause rewind & -15s/+30s skip',
      badge: 'Pod',
      icon: 'music',
      keywords: 'podcast audiobook long track auto resume rewind pause skip 15 30 speed voice',
      run: () => {
        if (actions?.openPodcastMode) actions.openPodcastMode();
      },
    },
    {
      id: 'intro-outro-skip',
      title: 'Intro / Outro Skip Markers',
      sub: 'Skip long intros & silence automatically per song',
      badge: 'Skip',
      icon: 'skip',
      keywords: 'intro outro skip silence start end marker trim per song',
      run: () => {
        if (actions?.openIntroOutroSkip) actions.openIntroOutroSkip();
      },
    },
    {
      id: 'mood-ratings',
      title: 'Mood Tags & Star Ratings',
      sub: 'Rate songs 1–5★, add mood tags & launch instant mood mixes',
      badge: 'Mood',
      icon: 'star',
      keywords: 'mood tag star rating chill gym drive sad focus party sleep happy mix',
      run: () => {
        if (actions?.openMoodRatings) actions.openMoodRatings();
      },
    },
    {
      id: 'queue-snapshots',
      title: 'Queue Snapshots & History',
      sub: 'Save/restore Up Next queues, undo switches & replay history',
      badge: 'Queue',
      icon: 'history',
      keywords: 'queue snapshot save restore undo up next history recently played',
      run: () => {
        if (actions?.openQueueSnapshots) actions.openQueueSnapshots();
      },
    },
    {
      id: 'time-capsule',
      title: 'Forgotten Favorites & Time Capsule',
      sub: 'Rediscover songs you loved weeks ago & past highlights',
      badge: 'Past',
      icon: 'hourglass',
      keywords: 'forgotten favorites time capsule rediscover on this day throwback',
      run: () => {
        if (actions?.openTimeCapsule) actions.openTimeCapsule();
      },
    },
    {
      id: 'songs-of-year',
      title: 'Songs of the Year',
      sub: 'Your yearly top played songs & listening highlights',
      badge: 'Year',
      icon: 'star',
      keywords: 'songs of the year wrapped yearly top hits replay highlights',
      run: () => {
        if (actions?.openSongsOfYear) actions.openSongsOfYear();
        else openHub()?.openSongsOfYearModal?.();
      },
    },
    {
      id: 'comic-reader',
      title: 'Comic & Manga Reader (.CBZ / .PDF)',
      sub: 'Webtoon continuous scroll, RTL Manga & 2-page comic spreads',
      badge: 'Comic',
      icon: 'book',
      keywords: 'comic manga cbz zip cbr pdf webtoon scroll rtl spread reader marvel',
      run: () => {
        if (actions?.openComicReader) actions.openComicReader();
      },
    },
    {
      id: 'image-ocr',
      title: 'Image Text Reader (OCR)',
      sub: 'Scan text from comic speech bubbles, screenshots & photos to read aloud',
      badge: 'OCR',
      icon: 'ocr',
      keywords: 'image text reader ocr scan comic bubbles manga screenshot photo read aloud speech voice',
      run: () => {
        if (actions?.openImageOcr) actions.openImageOcr();
      },
    },
    {
      id: 'screen-lens',
      title: 'Magnifying Lens (PDF Reader)',
      sub: 'Press & hold any spot on a PDF page—or toggle drag mode',
      badge: 'Lens',
      icon: 'lens',
      keywords: 'lens magnifier zoom amplify hold text pdf reader',
      run: () => {
        actions?.toggleScreenLens?.();
      },
    },
    {
      id: 'cyber-eq',
      title: 'Cyber Equalizer & Spectrum',
      sub: 'Live frequency bars, presets & 5-band audio tuning',
      badge: 'EQ',
      icon: 'eq',
      keywords: 'cyber equalizer eq spectrum visualizer bars wave mirror preset bass synthwave night city vocal club cinema 5 band frequency audio',
      run: () => {
        if (actions?.openCyberEq) actions.openCyberEq();
        else openHub()?.openCyberEqModal?.({ onToast: actions?.showToast });
      },
    },
    {
      id: 'slowed-reverb',
      title: 'Slowed + Reverb',
      sub: 'Speed, pitch, echo, bass & dreamy reverb controls',
      badge: 'Audio',
      icon: 'moon',
      keywords: 'slowed reverb speed pitch echo bass dreamy tempo nightcore audio effect',
      run: () => {
        if (actions?.openSlowedReverb) actions.openSlowedReverb();
        else openHub()?.openSlowedReverbModal?.({ onToast: actions?.showToast });
      },
    },
    {
      id: 'tools-drawer',
      title: 'All Tools Drawer',
      sub: '4K Photo, GIF, MP3, Batch Import, Slowed+Reverb & Stats',
      badge: 'Tools',
      icon: 'spark',
      keywords: 'tools drawer hub converter mp3 gif 4k batch slowed reverb stats recap free memory',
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
      <div class="nxss-sticky">
        <div class="nxss-bar">
          <span class="nxss-ic" aria-hidden="true">${ICONS.search}</span>
          <input
            type="search"
            class="nxss-input"
            data-nxss-input="1"
            placeholder="Filter folders &amp; settings (artwork, OLED, GIF, sleep, backup…)"
            aria-label="Filter settings folders"
            autocomplete="off"
            autocorrect="off"
            spellcheck="false"
          />
          <span class="nxss-count" data-nxss-count="1" style="display:none"></span>
          <button type="button" class="nxss-clear" data-nxss-clear="1" aria-label="Clear settings filter" style="display:none">×</button>
        </div>
      </div>
      <div class="nxss-empty" data-nxss-empty="1" style="display:none">
        <p class="nxss-empty-title">No settings folders matched "<span data-nxss-empty-q></span>"</p>
        <p class="nxss-empty-sub">Try artwork, playback, library, tools, stats, storage, OLED, HW, GIF, 4K, sleep, or backup.</p>
        <button type="button" class="nxss-reset-btn" data-nxss-reset="1">Clear filter</button>
      </div>
      <div class="nxss-jumps" data-nxss-jumps="1" style="display:none"></div>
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
  let lastQueryStr = '';

  const getIndexText = (el: Element): string => {
    const cached = textCache.get(el);
    if (cached !== undefined) return cached;
    const raw = (el.getAttribute('data-nxss-keys') || '') + ' ' + (el.textContent || '');
    const enhanced = enhanceTextWithAliases(raw);
    textCache.set(el, enhanced);
    return enhanced;
  };

  const dialogForQuick = mode === 'quick-card' ? (host.closest('.nexus-ps-dialog') as HTMLElement | null) : null;

  const applyFilter = () => {
    const rawQ = input.value.trim();
    const q = rawQ.toLowerCase();
    const tokens = q.split(/\s+/).filter(Boolean);
    const hasQuery = tokens.length > 0;
    const dialog = dialogForQuick || (mode === 'quick-card' ? (host.closest('.nexus-ps-dialog') as HTMLElement | null) : null);

    if (dialog && q !== lastQueryStr) {
      dialogSearchCollapsed.set(dialog, new Set<SettingsFolderId>());
    }
    lastQueryStr = q;

    clearBtn.style.display = hasQuery ? 'inline-flex' : 'none';

    let visibleCount = 0;
    let matchedFolderCount = 0;
    const matchedTitles: string[] = [];

    if (mode === 'quick-card') {
      if (dialog) {
        if (hasQuery) dialog.setAttribute('data-nxss-searching', '1');
        else dialog.removeAttribute('data-nxss-searching');

        const reloadCard = host.querySelector('.nxset-reload-card') as HTMLElement | null;
        if (reloadCard) {
          if (!hasQuery) {
            reloadCard.removeAttribute('data-nxss-hidden');
            reloadCard.removeAttribute('data-nxss-hit');
          } else if (matchesAllTokens(getIndexText(reloadCard), tokens)) {
            reloadCard.removeAttribute('data-nxss-hidden');
            reloadCard.setAttribute('data-nxss-hit', '1');
            visibleCount++;
            matchedTitles.push((reloadCard.textContent || '').toLowerCase());
          } else {
            reloadCard.setAttribute('data-nxss-hidden', '1');
            reloadCard.removeAttribute('data-nxss-hit');
          }
        }

        const folderItems = new Map<SettingsFolderId, HTMLElement[]>();
        for (const def of SETTINGS_FOLDER_DEFS) folderItems.set(def.id, []);

        dialog.querySelectorAll<HTMLElement>('[data-nxsg-item]').forEach((el) => {
          const fid = el.getAttribute('data-nxsg-item') as SettingsFolderId | null;
          if (fid && folderItems.has(fid)) {
            folderItems.get(fid)!.push(el);
          }
        });

        const searchCollapsed = dialogSearchCollapsed.get(dialog) || new Set<SettingsFolderId>();

        if (!hasQuery) {
          dialog.querySelectorAll<HTMLElement>('[data-nxsg-hdr]').forEach((hdr) => {
            hdr.removeAttribute('data-nxss-folder-hidden');
            hdr.removeAttribute('data-nxss-folder-hit');
          });
          dialog.querySelectorAll<HTMLElement>('[data-nxsg-item]').forEach((el) => {
            el.removeAttribute('data-nxss-hidden');
            el.removeAttribute('data-nxss-hit');
            el.removeAttribute('data-nxss-single');
            el.querySelectorAll('[data-nxss-hidden="1"], [data-nxss-hit="1"]').forEach((c) => {
              c.removeAttribute('data-nxss-hidden');
              c.removeAttribute('data-nxss-hit');
            });
          });
          syncDialogFolders(dialog, host, { skipSearchReapply: true });
        } else {
          for (const def of SETTINGS_FOLDER_DEFS) {
            const items = folderItems.get(def.id) || [];
            const hdr = dialog.querySelector(`[data-nxsg-hdr="${def.id}"]`) as HTMLButtonElement | null;
            const folderText = enhanceTextWithAliases(`${def.title} ${def.sub} ${def.keywords}`);
            const folderSelfMatch = matchesAllTokens(folderText, tokens);

            let totalInFolder = 0;
            let directMatchesInFolder = 0;
            const itemResults: Array<{ el: HTMLElement; matched: boolean; childCount: number }> = [];

            for (const el of items) {
              const isGrid =
                el.classList.contains('nxset-grid-2') || (el.classList.contains('grid') && el.children.length > 1);
              if (isGrid) {
                const children = Array.from(el.children) as HTMLElement[];
                totalInFolder += children.length;
                let subShown = 0;
                for (const sub of children) {
                  if (matchesAllTokens(getIndexText(sub), tokens)) {
                    sub.removeAttribute('data-nxss-hidden');
                    sub.setAttribute('data-nxss-hit', '1');
                    subShown++;
                    directMatchesInFolder++;
                    matchedTitles.push((sub.textContent || '').toLowerCase());
                  } else {
                    sub.setAttribute('data-nxss-hidden', '1');
                    sub.removeAttribute('data-nxss-hit');
                  }
                }
                if (subShown > 0) {
                  el.removeAttribute('data-nxss-hidden');
                  el.setAttribute('data-nxss-hit', '1');
                  if (subShown === 1) el.setAttribute('data-nxss-single', '1');
                  else el.removeAttribute('data-nxss-single');
                } else {
                  el.setAttribute('data-nxss-hidden', '1');
                  el.removeAttribute('data-nxss-hit');
                  el.removeAttribute('data-nxss-single');
                }
                itemResults.push({ el, matched: subShown > 0, childCount: children.length });
              } else {
                totalInFolder += 1;
                const ok = Boolean((el.textContent || '').trim()) && matchesAllTokens(getIndexText(el), tokens);
                if (ok) {
                  el.removeAttribute('data-nxss-hidden');
                  el.setAttribute('data-nxss-hit', '1');
                  directMatchesInFolder++;
                  matchedTitles.push((el.textContent || '').toLowerCase());
                } else {
                  el.setAttribute('data-nxss-hidden', '1');
                  el.removeAttribute('data-nxss-hit');
                }
                itemResults.push({ el, matched: ok, childCount: 1 });
              }
            }

            const folderMatched = totalInFolder > 0 && (directMatchesInFolder > 0 || folderSelfMatch);

            if (!folderMatched) {
              if (hdr) {
                hdr.setAttribute('data-nxss-folder-hidden', '1');
                hdr.removeAttribute('data-nxss-folder-hit');
              }
              for (const r of itemResults) {
                r.el.setAttribute('data-nxss-hidden', '1');
                r.el.setAttribute('data-nxsg-collapsed', '1');
              }
              continue;
            }

            matchedFolderCount++;
            // If only folder title/category matched (0 individual item hits), reveal all items inside that matched folder
            const showAllInFolder = directMatchesInFolder === 0 && folderSelfMatch;
            const shownInFolder = showAllInFolder ? totalInFolder : directMatchesInFolder;
            visibleCount += shownInFolder;

            const isExpanded = !searchCollapsed.has(def.id);
            if (hdr) {
              hdr.removeAttribute('data-nxss-folder-hidden');
              hdr.setAttribute('data-nxss-folder-hit', '1');
              hdr.style.display = 'flex';
              hdr.setAttribute('data-nxsg-open', isExpanded ? '1' : '0');
              hdr.setAttribute('aria-expanded', isExpanded ? 'true' : 'false');
              const badge = hdr.querySelector(`[data-nxsg-count="${def.id}"]`);
              const badgeTxt =
                shownInFolder < totalInFolder ? `${shownInFolder}/${totalInFolder}` : String(totalInFolder);
              if (badge && badge.textContent !== badgeTxt) badge.textContent = badgeTxt;
            }

            for (const r of itemResults) {
              if (showAllInFolder) {
                r.el.removeAttribute('data-nxss-hidden');
                r.el.removeAttribute('data-nxss-hit');
                r.el.removeAttribute('data-nxss-single');
                r.el.querySelectorAll('[data-nxss-hidden="1"], [data-nxss-hit="1"]').forEach((c) => {
                  c.removeAttribute('data-nxss-hidden');
                  c.removeAttribute('data-nxss-hit');
                });
                matchedTitles.push((r.el.textContent || '').toLowerCase());
              }
              r.el.setAttribute('data-nxsg-collapsed', isExpanded ? '0' : '1');
            }
          }

          // Update toolbar during search to reflect filtered folders
          const toolbarLabel = dialog.querySelector('.nxsg-toolbar-label');
          if (toolbarLabel) {
            toolbarLabel.innerHTML = `<span class="nxsg-slash">// </span>Matching Folders (${matchedFolderCount})`;
          }
          const toggleAllBtn = dialog.querySelector('[data-nxsg-toggle-all]') as HTMLButtonElement | null;
          if (toggleAllBtn) {
            const visibleFolders = SETTINGS_FOLDER_DEFS.filter((f) => {
              const hdr = dialog.querySelector(`[data-nxsg-hdr="${f.id}"]`) as HTMLElement | null;
              return hdr && !hdr.hasAttribute('data-nxss-folder-hidden');
            });
            const anyCollapsed = visibleFolders.some((f) => searchCollapsed.has(f.id));
            toggleAllBtn.style.display = visibleFolders.length > 0 ? '' : 'none';
            toggleAllBtn.textContent = anyCollapsed ? 'Expand all' : 'Collapse all';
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
    if (mode === 'quick-card' && matchedFolderCount > 0) {
      countEl.textContent = `${matchedFolderCount} ${matchedFolderCount === 1 ? 'folder' : 'folders'} · ${visibleCount}`;
    } else {
      countEl.textContent = `${total} found`;
    }
    countEl.style.display = 'inline-block';

    if (total === 0) {
      emptyQEl.textContent = rawQ;
      emptyEl.style.display = 'flex';
    } else {
      emptyEl.style.display = 'none';
    }
  };

  if (dialogForQuick) {
    dialogSearchCallbacks.set(dialogForQuick, applyFilter);
  } else if (mode === 'quick-card') {
    const d = host.closest('.nexus-ps-dialog') as HTMLElement | null;
    if (d) dialogSearchCallbacks.set(d, applyFilter);
  }

  let rafFilterId: number | null = null;
  const scheduleFilter = () => {
    if (rafFilterId !== null) window.cancelAnimationFrame(rafFilterId);
    rafFilterId = window.requestAnimationFrame(() => {
      rafFilterId = null;
      applyFilter();
    });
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
        <div class="nxset-sec-title"><span class="nxset-slash">// </span>Artwork, Themes &amp; Visuals</div>
        ${renderOledToggleCardHtml()}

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

        <button type="button" class="nxset-row" data-act="screen-lens">
          <span class="nxset-row-left">
            <span class="nxset-row-ic pink">${ICONS.lens}</span>
            <span class="nxset-row-text">
              <span class="nxset-row-name">Magnifying Lens (PDF Reader)</span>
              <span class="nxset-row-sub">Press &amp; hold any spot in PDFs to zoom—or toggle drag mode</span>
            </span>
          </span>
          <span class="nxset-badge" data-nxset-badge-lens>Hold</span>
        </button>

        <div class="nxset-grid-2">
          <button type="button" class="nxset-mini-btn" data-act="letter-color">Letter Color</button>
          <button type="button" class="nxset-mini-btn" data-act="line-color">Line Color</button>
        </div>

        <div class="nxset-mount-stack">
          <div data-nxset-mount="clock"></div>
        </div>
      </div>

      <div class="nxset-section">
        <div class="nxset-sec-title"><span class="nxset-slash">// </span>Playback &amp; Audio</div>
        <button type="button" class="nxset-row" data-act="cyber-eq">
          <span class="nxset-row-left">
            <span class="nxset-row-ic">${ICONS.eq}</span>
            <span class="nxset-row-text">
              <span class="nxset-row-name">Cyber Equalizer &amp; Spectrum</span>
              <span class="nxset-row-sub">5-band frequency bars, bass boost &amp; audio presets</span>
            </span>
          </span>
          <span class="nxset-badge" data-nxset-badge-eq>Off</span>
        </button>

        <button type="button" class="nxset-row" data-act="slowed-reverb">
          <span class="nxset-row-left">
            <span class="nxset-row-ic violet">${ICONS.moon}</span>
            <span class="nxset-row-text">
              <span class="nxset-row-name">Slowed + Reverb</span>
              <span class="nxset-row-sub">Speed, pitch, echo, bass &amp; dreamy reverb controls</span>
            </span>
          </span>
          <span class="nxset-badge" data-nxset-badge-slowed>OFF</span>
        </button>

        <button type="button" class="nxset-row" data-act="ab-bookmarks">
          <span class="nxset-row-left">
            <span class="nxset-row-ic">${ICONS.loop}</span>
            <span class="nxset-row-text">
              <span class="nxset-row-name">A–B Loop &amp; Timestamp Bookmarks</span>
              <span class="nxset-row-sub">Repeat A→B sections &amp; jump to saved timestamps</span>
            </span>
          </span>
          <span class="nxset-badge" data-nxset-badge-ab>Off</span>
        </button>

        <button type="button" class="nxset-row" data-act="intro-outro">
          <span class="nxset-row-left">
            <span class="nxset-row-ic amber">${ICONS.skip}</span>
            <span class="nxset-row-text">
              <span class="nxset-row-name">Intro / Outro Skip Markers</span>
              <span class="nxset-row-sub">Automatically skip long intros &amp; trailing silence</span>
            </span>
          </span>
          <span class="nxset-badge">Skip</span>
        </button>

        <button type="button" class="nxset-row" data-act="lyrics-studio">
          <span class="nxset-row-left">
            <span class="nxset-row-ic">${ICONS.lyrics}</span>
            <span class="nxset-row-text">
              <span class="nxset-row-name">Synced Lyrics Studio (.LRC)</span>
              <span class="nxset-row-sub">Karaoke viewer, tap-sync timestamps &amp; .lrc files</span>
            </span>
          </span>
          <span class="nxset-badge">LRC</span>
        </button>

        <button type="button" class="nxset-row" data-act="audio-trimmer">
          <span class="nxset-row-left">
            <span class="nxset-row-ic amber">${ICONS.scissors}</span>
            <span class="nxset-row-text">
              <span class="nxset-row-name">Audio Trimmer / Cut for Alarm</span>
              <span class="nxset-row-sub">Cut ringtones &amp; wake-up clips from any song offline</span>
            </span>
          </span>
          <span class="nxset-badge">Cut</span>
        </button>

        <button type="button" class="nxset-row" data-act="queue-snapshots">
          <span class="nxset-row-left">
            <span class="nxset-row-ic violet">${ICONS.history}</span>
            <span class="nxset-row-text">
              <span class="nxset-row-name">Queue Snapshots &amp; History</span>
              <span class="nxset-row-sub">Save or restore Up Next queues &amp; undo switches</span>
            </span>
          </span>
          <span class="nxset-badge">Queue</span>
        </button>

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

        <div class="nxset-mount-stack">
          <div data-nxset-mount="resume"></div>
          <div data-nxset-mount="crossfade"></div>
          <div data-nxset-mount="leveler"></div>
          <div data-nxset-mount="smartqueue"></div>
          <div data-nxset-mount="spatialbal"></div>
          <div data-nxset-mount="podcastmode"></div>
          <div data-nxset-mount="bg"></div>
          <div data-nxset-mount="bluetooth"></div>
          <div data-nxset-mount="alarms"></div>
        </div>
      </div>

      <div class="nxset-section">
        <div class="nxset-sec-title"><span class="nxset-slash">// </span>Library, Scan &amp; Layout</div>
        <button type="button" class="nxset-row" data-act="smart-playlists">
          <span class="nxset-row-left">
            <span class="nxset-row-ic emerald">${ICONS.layers}</span>
            <span class="nxset-row-text">
              <span class="nxset-row-name">Smart Playlists</span>
              <span class="nxset-row-sub">Recently Added, Most Replayed, Never Played &amp; Quick Picks</span>
            </span>
          </span>
          <span class="nxset-badge">Auto</span>
        </button>

        <button type="button" class="nxset-row" data-act="mood-ratings">
          <span class="nxset-row-left">
            <span class="nxset-row-ic amber">${ICONS.star}</span>
            <span class="nxset-row-text">
              <span class="nxset-row-name">Mood Tags &amp; Star Ratings</span>
              <span class="nxset-row-sub">Rate songs 1–5★, add mood tags &amp; launch instant mixes</span>
            </span>
          </span>
          <span class="nxset-badge">Mood</span>
        </button>

        <button type="button" class="nxset-row" data-act="tag-cleaner">
          <span class="nxset-row-left">
            <span class="nxset-row-ic emerald">${ICONS.tag}</span>
            <span class="nxset-row-text">
              <span class="nxset-row-name">Batch Tag &amp; Filename Cleaner</span>
              <span class="nxset-row-sub">Strip [Official Video] junk &amp; split Artist – Title</span>
            </span>
          </span>
          <span class="nxset-badge">Tags</span>
        </button>

        <button type="button" class="nxset-row" data-act="dup-cleaner">
          <span class="nxset-row-left">
            <span class="nxset-row-ic emerald">${ICONS.clean}</span>
            <span class="nxset-row-text">
              <span class="nxset-row-name">Duplicate Track Cleaner</span>
              <span class="nxset-row-sub">Find and safely remove duplicate songs or videos</span>
            </span>
          </span>
          <span class="nxset-badge">Clean</span>
        </button>

        <button type="button" class="nxset-row" data-act="playlist-share">
          <span class="nxset-row-left">
            <span class="nxset-row-ic emerald">${ICONS.poster}</span>
            <span class="nxset-row-text">
              <span class="nxset-row-name">Playlist Poster &amp; .M3U</span>
              <span class="nxset-row-sub">Render high-res Gallery posters or import/export .m3u</span>
            </span>
          </span>
          <span class="nxset-badge">M3U</span>
        </button>
      </div>

      <div class="nxset-section">
        <div class="nxset-sec-title"><span class="nxset-slash">// </span>Video &amp; Media Tools</div>
        ${renderHwDecodeCardHtml()}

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

        <button type="button" class="nxset-row" data-act="comic-reader">
          <span class="nxset-row-left">
            <span class="nxset-row-ic violet">${ICONS.book}</span>
            <span class="nxset-row-text">
              <span class="nxset-row-name">Comic &amp; Manga Reader (.CBZ / .PDF)</span>
              <span class="nxset-row-sub">Webtoon scroll, RTL Manga &amp; 2-page comic spreads</span>
            </span>
          </span>
          <span class="nxset-badge">Comic</span>
        </button>

        <button type="button" class="nxset-row" data-act="image-ocr">
          <span class="nxset-row-left">
            <span class="nxset-row-ic violet">${ICONS.ocr}</span>
            <span class="nxset-row-text">
              <span class="nxset-row-name">Image Text Reader (OCR)</span>
              <span class="nxset-row-sub">Read speech bubbles, screenshots &amp; photo text aloud</span>
            </span>
          </span>
          <span class="nxset-badge">OCR</span>
        </button>

        <button type="button" class="nxset-row" data-act="remove-all-videos">
          <span class="nxset-row-left">
            <span class="nxset-row-ic danger">${ICONS.clean}</span>
            <span class="nxset-row-text">
              <span class="nxset-row-name danger">Remove All Uploaded Videos (App Only)</span>
              <span class="nxset-row-sub">Clears videos from NEXUS #1 only — never deletes Windows files</span>
            </span>
          </span>
          <span class="nxset-badge danger">Clear</span>
        </button>
      </div>

      <div class="nxset-section">
        <div class="nxset-sec-title"><span class="nxset-slash">// </span>Stats &amp; Recaps</div>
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

        <button type="button" class="nxset-row" data-act="soty">
          <span class="nxset-row-left">
            <span class="nxset-row-ic amber">${ICONS.star}</span>
            <span class="nxset-row-text">
              <span class="nxset-row-name">Songs of the Year</span>
              <span class="nxset-row-sub">Your yearly top played songs &amp; replay awards</span>
            </span>
          </span>
          <span class="nxset-badge">Year</span>
        </button>

        <button type="button" class="nxset-row" data-act="streaks">
          <span class="nxset-row-left">
            <span class="nxset-row-ic amber">${ICONS.flame}</span>
            <span class="nxset-row-text">
              <span class="nxset-row-name">Listening Streaks &amp; Milestones</span>
              <span class="nxset-row-sub">28-day heatmap, daily listening goal &amp; badges</span>
            </span>
          </span>
          <span class="nxset-badge">Streak</span>
        </button>

        <button type="button" class="nxset-row" data-act="time-capsule">
          <span class="nxset-row-left">
            <span class="nxset-row-ic amber">${ICONS.hourglass}</span>
            <span class="nxset-row-text">
              <span class="nxset-row-name">Forgotten Favorites &amp; Time Capsule</span>
              <span class="nxset-row-sub">Rediscover songs you loved weeks ago</span>
            </span>
          </span>
          <span class="nxset-badge">Past</span>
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

        <button type="button" class="nxset-row" data-act="storage-breakdown">
          <span class="nxset-row-left">
            <span class="nxset-row-ic emerald">${ICONS.storage}</span>
            <span class="nxset-row-text">
              <span class="nxset-row-name">Storage Breakdown</span>
              <span class="nxset-row-sub">Inspect space used per folder &amp; heavy files</span>
            </span>
          </span>
          <span class="nxset-badge">Size</span>
        </button>

        <div class="nxset-grid-2">
          <button type="button" class="nxset-mini-btn emerald" data-act="export-backup">${ICONS.download}<span>Export Backup</span></button>
          <button type="button" class="nxset-mini-btn amber" data-act="restore-backup">${ICONS.upload}<span>Restore Backup</span></button>
        </div>
        <p style="margin:2px 2px 6px;font-size:11px;color:#8e95a8;">Backups include playlists, tracks, PDFs, notes, to-dos, folders, EQ &amp; themes.</p>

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

        <div class="nxset-mount-stack">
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
  bind('[data-act="themes"]', () => actions?.openDiyThemes());
  bind('[data-act="lock-screen"]', () => actions?.openLockScreenSettings());
  bind('[data-act="screen-lens"]', () => {
    actions?.toggleScreenLens?.();
    updateDynamicValues(host);
  });
  bind('[data-act="letter-color"]', () => actions?.openLetterColor());
  bind('[data-act="line-color"]', () => actions?.openLineColor());
  bind('[data-act="cyber-eq"]', () => actions?.openCyberEq?.());
  bind('[data-act="slowed-reverb"]', () => actions?.openSlowedReverb?.());
  bind('[data-act="ab-bookmarks"]', () => actions?.openAbBookmarks?.());
  bind('[data-act="intro-outro"]', () => actions?.openIntroOutroSkip?.());
  bind('[data-act="lyrics-studio"]', () => actions?.openLyricsStudio?.());
  bind('[data-act="audio-trimmer"]', () => actions?.openAudioTrimmer?.());
  bind('[data-act="queue-snapshots"]', () => actions?.openQueueSnapshots?.());
  bind('[data-act="player-wheel"]', () => actions?.openPlayerSettingsWheel());
  bind('[data-act="smart-playlists"]', () => actions?.openSmartPlaylists?.());
  bind('[data-act="mood-ratings"]', () => actions?.openMoodRatings?.());
  bind('[data-act="tag-cleaner"]', () => actions?.openBatchTagCleaner?.());
  bind('[data-act="dup-cleaner"]', () => actions?.openDuplicateCleaner?.());
  bind('[data-act="playlist-share"]', () => actions?.openPlaylistShare?.());
  bind('[data-act="batch-video"]', () => actions?.openVideoBatch());
  bind('[data-act="upload-to-folder"]', () => actions?.openUploadToFolder?.());
  bind('[data-act="mp3"]', () => actions?.openVideoToMp3());
  bind('[data-act="gif"]', () => actions?.openVideoToGif());
  bind('[data-act="capture4k"]', () => actions?.open4kCapture());
  bind('[data-act="pc-workflow"]', () => actions?.openPcWorkflow());
  bind('[data-act="comic-reader"]', () => actions?.openComicReader?.());
  bind('[data-act="image-ocr"]', () => actions?.openImageOcr?.());
  bind('[data-act="remove-all-videos"]', () => actions?.openRemoveAllVideos?.());
  bind('[data-act="stats"]', () => actions?.openLibraryStats());
  bind('[data-act="recap"]', () => actions?.openMonthlyRecap());
  bind('[data-act="soty"]', () => actions?.openSongsOfYear?.());
  bind('[data-act="streaks"]', () => actions?.openStreaks?.());
  bind('[data-act="time-capsule"]', () => actions?.openTimeCapsule?.());
  bind('[data-act="permissions"]', () => actions?.openPermissions());
  bind('[data-act="vault"]', () => actions?.openGestureSecurity());
  bind('[data-act="data-saver"]', () => actions?.openDataSaver());
  bind('[data-act="storage-breakdown"]', () => actions?.openStorageBreakdown?.());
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

  const clockSlot = host.querySelector('[data-nxset-mount="clock"]') as HTMLElement | null;
  const alarmsSlot = host.querySelector('[data-nxset-mount="alarms"]') as HTMLElement | null;
  const crossfadeSlot = host.querySelector('[data-nxset-mount="crossfade"]') as HTMLElement | null;
  const levelerSlot = host.querySelector('[data-nxset-mount="leveler"]') as HTMLElement | null;
  const smartQueueSlot = host.querySelector('[data-nxset-mount="smartqueue"]') as HTMLElement | null;
  const spatialBalSlot = host.querySelector('[data-nxset-mount="spatialbal"]') as HTMLElement | null;
  const podcastSlot = host.querySelector('[data-nxset-mount="podcastmode"]') as HTMLElement | null;
  const bgSlot = host.querySelector('[data-nxset-mount="bg"]') as HTMLElement | null;
  const btSlot = host.querySelector('[data-nxset-mount="bluetooth"]') as HTMLElement | null;
  const resumeSlot = host.querySelector('[data-nxset-mount="resume"]') as HTMLElement | null;
  const backupSlot = host.querySelector('[data-nxset-mount="backup"]') as HTMLElement | null;
  try {
    actions?.mountClockCard?.(clockSlot);
    actions?.mountAlarmCard?.(alarmsSlot);
    actions?.mountCrossfadeCard?.(crossfadeSlot);
    actions?.mountVolumeLevelerCard?.(levelerSlot);
    actions?.mountSmartQueueCard?.(smartQueueSlot);
    actions?.mountSpatialBalanceCard?.(spatialBalSlot);
    actions?.mountPodcastModeCard?.(podcastSlot);
    actions?.mountBackgroundCard?.(bgSlot);
    actions?.mountBluetoothCard?.(btSlot);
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
  wireSettingsSearch(host, 'tab');
  updateDynamicValues(host);
  void fetchStorageQuota(host);
  void probeHwCodecInfoOnce();
}

type SettingsFolderId = 'artwork' | 'playback' | 'library' | 'tools' | 'stats' | 'storage';

interface SettingsFolderDef {
  id: SettingsFolderId;
  title: string;
  sub: string;
  keywords: string;
  icon: keyof typeof ICONS;
  headerOrder: number;
}

const FOLDERS_STORAGE_KEY = 'nexus_settings_folders_open_v1';

const SETTINGS_FOLDER_DEFS: SettingsFolderDef[] = [
  {
    id: 'artwork',
    title: 'Artwork, Themes & Visuals',
    sub: 'DIY themes, OLED, song art, wallpapers, tags & clock',
    keywords: 'artwork themes visuals diy studio oled black amoled song art album cover wallpaper background dimming blur tags id3 metadata 4k gif letter text font line border color lock screen clock time desk 12h 24h seconds magnifying lens zoom amplify',
    icon: 'palette',
    headerOrder: 100,
  },
  {
    id: 'playback',
    title: 'Playback & Audio',
    sub: 'Equalizer, slowed+reverb, alarms, sleep timer & loop',
    keywords: 'playback audio equalizer eq spectrum cyber bass synthwave slowed reverb speed shuffle repeat remember song position resume sleep timer alarm alarms wake snooze ambience ambient rain loop background clear all keep playing bluetooth bt headphones earbuds speaker crossfade gapless leveling night mode mono spatial podcast audiobook ab loop bookmarks intro outro skip lyrics lrc trimmer queue snapshots',
    icon: 'music',
    headerOrder: 200,
  },
  {
    id: 'library',
    title: 'Library, Scan & Layout',
    sub: 'Scan folders, rescan tags, sort, smart pick & layout',
    keywords: 'library scan phone songs rescan tags folders names upload music sort order alphabetical smart pick select device dimension tablet pc screen layout mode main file opener smart playlists mood ratings stars batch tag filename cleaner duplicate dedup playlist poster m3u',
    icon: 'folder',
    headerOrder: 300,
  },
  {
    id: 'tools',
    title: 'Video & Media Tools',
    sub: 'HW decoder, batch import, MP3, GIF, 4K photo & keys',
    keywords: 'video media tools hw sw hardware decoding hevc mkv h265 batch import 1gb upload folder remove clear mp3 extract gif animate 4k photo capture collage pc shortcuts keyboard hotkeys comic manga cbz pdf webtoon image text reader ocr speech',
    icon: 'tools',
    headerOrder: 400,
  },
  {
    id: 'stats',
    title: 'Stats & Recaps',
    sub: 'Library breakdown & monthly listening recap',
    keywords: 'stats analytics library recap monthly wrapped hours summary added songs formats size timeline songs of the year streaks milestones heatmap forgotten favorites time capsule',
    icon: 'stats',
    headerOrder: 500,
  },
  {
    id: 'storage',
    title: 'Storage, Security & Backup',
    sub: 'Permissions, folder vault, data saver, notes & backup',
    keywords: 'storage permissions all files security gesture lock pin vault folder flexible data saver storage breakdown heavy files auto backup notify export restore json offline html install app',
    icon: 'shield',
    headerOrder: 600,
  },
];

const dialogObservers = new WeakMap<HTMLElement, MutationObserver>();
const dialogSearchCallbacks = new WeakMap<HTMLElement, () => void>();
const dialogSearchCollapsed = new WeakMap<HTMLElement, Set<SettingsFolderId>>();

function loadOpenFolders(): Set<SettingsFolderId> {
  try {
    const raw = localStorage.getItem(FOLDERS_STORAGE_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    const valid = new Set<SettingsFolderId>(SETTINGS_FOLDER_DEFS.map((f) => f.id));
    return new Set(parsed.filter((x): x is SettingsFolderId => typeof x === 'string' && valid.has(x as SettingsFolderId)));
  } catch {
    return new Set();
  }
}

function saveOpenFolders(openSet: Set<SettingsFolderId>): void {
  try {
    localStorage.setItem(FOLDERS_STORAGE_KEY, JSON.stringify(Array.from(openSet)));
  } catch {
    // ignore storage errors
  }
}

function classifySettingElement(el: HTMLElement): { folder: SettingsFolderId; order: number } | null {
  const qTag = el.getAttribute('data-nxsg-quick');
  if (qTag === 'oled') return { folder: 'artwork', order: 102 };
  if (qTag === 'screen-lens') return { folder: 'artwork', order: 111 };

  if (qTag === 'cyber-eq') return { folder: 'playback', order: 201 };
  if (qTag === 'slowed-reverb') return { folder: 'playback', order: 202 };
  if (qTag === 'ab-bookmarks') return { folder: 'playback', order: 213 };
  if (qTag === 'intro-outro') return { folder: 'playback', order: 214 };
  if (qTag === 'lyrics-studio') return { folder: 'playback', order: 215 };
  if (qTag === 'audio-trimmer') return { folder: 'playback', order: 216 };
  if (qTag === 'queue-snapshots') return { folder: 'playback', order: 217 };

  if (qTag === 'smart-playlists') return { folder: 'library', order: 309 };
  if (qTag === 'mood-ratings') return { folder: 'library', order: 310 };
  if (qTag === 'tag-cleaner') return { folder: 'library', order: 311 };
  if (qTag === 'dup-cleaner') return { folder: 'library', order: 312 };
  if (qTag === 'playlist-share') return { folder: 'library', order: 313 };

  if (qTag === 'hw') return { folder: 'tools', order: 401 };
  if (qTag === 'batch') return { folder: 'tools', order: 402 };
  if (qTag === 'upload-to-folder') return { folder: 'tools', order: 403 };
  if (qTag === 'grid-mp3-gif') return { folder: 'tools', order: 404 };
  if (qTag === 'grid-4k-pc') return { folder: 'tools', order: 405 };
  if (qTag === 'comic-reader') return { folder: 'tools', order: 406 };
  if (qTag === 'image-ocr') return { folder: 'tools', order: 407 };
  if (qTag === 'remove-all-videos') return { folder: 'tools', order: 408 };

  if (qTag === 'soty') return { folder: 'stats', order: 503 };
  if (qTag === 'streaks') return { folder: 'stats', order: 504 };
  if (qTag === 'time-capsule') return { folder: 'stats', order: 505 };

  if (qTag === 'storage-breakdown') return { folder: 'storage', order: 604 };

  const txt = (el.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase();
  if (!txt) return null;

  // Artwork, Themes & Visuals (101–199)
  if (txt.includes('themes & accent') || txt.includes('diy theme')) return { folder: 'artwork', order: 101 };
  if (txt.includes('ignore song art')) return { folder: 'artwork', order: 103 };
  if (txt.includes('background wallpaper')) return { folder: 'artwork', order: 104 };
  if (txt.includes('modify audio artwork')) return { folder: 'artwork', order: 105 };
  if (txt.includes('4k / gif wallpapers')) return { folder: 'artwork', order: 106 };
  if (txt.includes('letter color')) return { folder: 'artwork', order: 107 };
  if (txt.includes('line color')) return { folder: 'artwork', order: 108 };
  if (txt.includes('lock-screen') || txt.includes('lock screen')) return { folder: 'artwork', order: 109 };
  if (el.getAttribute('data-nxclk-settings-card') === '1' || el.querySelector('[data-nxclk-settings-card]')) return { folder: 'artwork', order: 110 };

  // Playback & Audio (201–299)
  if (el.getAttribute('data-nxalm-settings-card') === '1' || el.querySelector('[data-nxalm-settings-card]') || txt.includes('music alarms')) return { folder: 'playback', order: 203 };
  if (txt.includes('sleep timer')) return { folder: 'playback', order: 204 };
  if (txt.includes('playback speed') || (txt.includes('shuffle') && txt.includes('repeat'))) return { folder: 'playback', order: 205 };
  if (txt.includes('remember song position')) return { folder: 'playback', order: 206 };
  if (txt.includes('background ambience')) return { folder: 'playback', order: 207 };
  if (el.getAttribute('data-nxcf-settings-card') === '1' || el.querySelector('[data-nxcf-settings-card]') || txt.includes('crossfade')) return { folder: 'playback', order: 208 };
  if (el.getAttribute('data-nxvl-settings-card') === '1' || el.querySelector('[data-nxvl-settings-card]') || txt.includes('auto volume leveling')) return { folder: 'playback', order: 209 };
  if (el.getAttribute('data-nxsq-settings-card') === '1' || el.querySelector('[data-nxsq-settings-card]') || txt.includes('short-clip auto-skip')) return { folder: 'playback', order: 210 };
  if (el.getAttribute('data-nxsb-settings-card') === '1' || el.querySelector('[data-nxsb-settings-card]') || txt.includes('mono downmix')) return { folder: 'playback', order: 211 };
  if (el.getAttribute('data-nxpod-settings-card') === '1' || el.querySelector('[data-nxpod-settings-card]') || txt.includes('podcast & audiobook')) return { folder: 'playback', order: 212 };
  if (txt.includes('keep playing') || txt.includes('clear all')) return { folder: 'playback', order: 218 };
  if (txt.includes('bluetooth playback') || txt.includes('bluetooth connects')) return { folder: 'playback', order: 219 };

  // Storage, Security & Backup (check before Library 'reconing' trap)
  if (txt.includes('storage & permissions')) return { folder: 'storage', order: 601 };

  // Library, Scan & Layout (301–399)
  if (txt.includes('scan phone songs')) return { folder: 'library', order: 301 };
  if (txt.includes('rescan songs')) return { folder: 'library', order: 302 };
  if (txt.includes('upload music folder')) return { folder: 'library', order: 303 };
  if (txt.includes('sort library')) return { folder: 'library', order: 304 };
  if (txt.includes('smart pick')) return { folder: 'library', order: 305 };
  if (txt.includes('device dimension')) return { folder: 'library', order: 306 };
  if (txt.includes('screen layout mode')) return { folder: 'library', order: 307 };
  if (txt.includes('main file opener')) return { folder: 'library', order: 308 };

  // Video & Media Tools (401–499)
  if (txt.includes('hardware video decoding')) return { folder: 'tools', order: 401 };
  if (txt.includes('batch video import')) return { folder: 'tools', order: 402 };
  if (txt.includes('upload videos to folder')) return { folder: 'tools', order: 403 };
  if (txt.includes('video to mp3')) return { folder: 'tools', order: 404 };
  if (txt.includes('video to gif')) return { folder: 'tools', order: 404 };
  if (txt.includes('4k photo')) return { folder: 'tools', order: 405 };
  if (txt.includes('pc shortcuts')) return { folder: 'tools', order: 405 };

  // Stats & Recaps (501–599)
  if (el.querySelector('.nxst-card') || txt === 'stats' || txt.startsWith('stats ') || txt.includes('library stats') || txt.includes('format charts')) {
    return { folder: 'stats', order: 501 };
  }
  if (txt.includes('monthly') && txt.includes('recap')) return { folder: 'stats', order: 502 };

  // Remaining Storage, Security & Backup (602–699)
  if (txt.includes('gesture lock') || txt.includes('folder vault')) return { folder: 'storage', order: 602 };
  if (txt.includes('flexible data saver') || txt.includes('data saver')) return { folder: 'storage', order: 603 };
  if (txt.includes('auto-backup')) return { folder: 'storage', order: 605 };
  if (txt.includes('export backup') || txt.includes('restore backup')) return { folder: 'storage', order: 606 };
  if (txt.includes('download offline html')) return { folder: 'storage', order: 607 };
  if (txt.includes('install nexus') || txt.includes('install app on device') || txt.includes('install on iphone')) {
    return { folder: 'storage', order: 608 };
  }

  return null;
}

function countSettingItems(el: HTMLElement): number {
  if (el.classList.contains('nxset-grid-2')) return el.children.length || 1;
  if (el.classList.contains('grid') && el.children.length > 1) return el.children.length;
  return 1;
}

type SettingsViewMode = 'list' | 'compact' | 'grid' | 'theater';
const SETTINGS_VIEW_KEY = 'nexus_settings_view_mode_v2';

const SETTINGS_VIEW_OPTIONS: Array<{ id: SettingsViewMode; label: string; icon: keyof typeof ICONS }> = [
  { id: 'list', label: 'List', icon: 'viewList' },
  { id: 'compact', label: 'Compact', icon: 'viewCompact' },
  { id: 'grid', label: 'Grid View', icon: 'viewGrid' },
  { id: 'theater', label: 'Theater', icon: 'viewTheater' },
];

function loadSettingsViewMode(): SettingsViewMode {
  try {
    const raw = localStorage.getItem(SETTINGS_VIEW_KEY);
    if (raw === 'compact' || raw === 'grid' || raw === 'theater' || raw === 'list') return raw;
  } catch {
    // ignore storage errors
  }
  return 'grid';
}

function saveSettingsViewMode(mode: SettingsViewMode): void {
  try {
    localStorage.setItem(SETTINGS_VIEW_KEY, mode);
  } catch {
    // ignore storage errors
  }
}

function syncDialogFolders(dialog: HTMLElement, quickHost: HTMLElement, opts?: { skipSearchReapply?: boolean }): void {
  dialog.classList.add('nxsg-ready');
  const isSearching = dialog.getAttribute('data-nxss-searching') === '1';
  const openSet = loadOpenFolders();
  const viewMode = loadSettingsViewMode();
  if (dialog.getAttribute('data-nxsg-view') !== viewMode) {
    dialog.setAttribute('data-nxsg-view', viewMode);
  }

  // Ensure toolbar exists once at end (positioned with CSS order: 5)
  let toolbar = dialog.querySelector('[data-nxsg-toolbar="1"]') as HTMLElement | null;
  if (!toolbar) {
    toolbar = document.createElement('div');
    toolbar.className = 'nxsg-toolbar';
    toolbar.setAttribute('data-nxsg-toolbar', '1');
    toolbar.innerHTML = `
      <span class="nxsg-toolbar-label"><span class="nxsg-slash">// </span>Settings Folders</span>
      <button type="button" class="nxsg-toolbar-btn" data-nxsg-toggle-all="1">Expand all</button>
    `;
    const toggleAllBtn = toolbar.querySelector('[data-nxsg-toggle-all]') as HTMLButtonElement | null;
    toggleAllBtn?.addEventListener('click', () => {
      if (dialog.getAttribute('data-nxss-searching') === '1') {
        const sc = dialogSearchCollapsed.get(dialog) || new Set<SettingsFolderId>();
        const visibleIds = SETTINGS_FOLDER_DEFS.filter((f) => {
          const hdr = dialog.querySelector(`[data-nxsg-hdr="${f.id}"]`) as HTMLElement | null;
          return hdr && !hdr.hasAttribute('data-nxss-folder-hidden');
        }).map((f) => f.id);
        const anyCollapsed = visibleIds.some((id) => sc.has(id));
        const nextSc = anyCollapsed ? new Set<SettingsFolderId>() : new Set<SettingsFolderId>(visibleIds);
        dialogSearchCollapsed.set(dialog, nextSc);
        dialogSearchCallbacks.get(dialog)?.();
        return;
      }
      const cur = loadOpenFolders();
      const allOpen = SETTINGS_FOLDER_DEFS.every((f) => cur.has(f.id));
      const next = allOpen ? new Set<SettingsFolderId>() : new Set<SettingsFolderId>(SETTINGS_FOLDER_DEFS.map((f) => f.id));
      saveOpenFolders(next);
      syncDialogFolders(dialog, quickHost);
    });
    dialog.appendChild(toolbar);
  }

  // Ensure View Mode pill bar exists once at end (positioned with CSS order: 6)
  let viewBar = dialog.querySelector('[data-nxsg-viewbar="1"]') as HTMLElement | null;
  if (!viewBar) {
    viewBar = document.createElement('div');
    viewBar.className = 'nxsg-viewbar';
    viewBar.setAttribute('data-nxsg-viewbar', '1');
    viewBar.setAttribute('role', 'group');
    viewBar.setAttribute('aria-label', 'Settings layout view');
    viewBar.innerHTML = SETTINGS_VIEW_OPTIONS.map(
      (opt) => `
        <button type="button" class="nxsg-vpill" data-nxsg-vbtn="${opt.id}" aria-pressed="${viewMode === opt.id ? 'true' : 'false'}">
          ${ICONS[opt.icon]}
          <span>${opt.label}</span>
        </button>
      `,
    ).join('');
    viewBar.querySelectorAll<HTMLButtonElement>('[data-nxsg-vbtn]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextMode = btn.getAttribute('data-nxsg-vbtn') as SettingsViewMode | null;
        if (!nextMode) return;
        saveSettingsViewMode(nextMode);
        syncDialogFolders(dialog, quickHost);
      });
    });
    dialog.appendChild(viewBar);
  } else {
    viewBar.querySelectorAll<HTMLButtonElement>('[data-nxsg-vbtn]').forEach((btn) => {
      const id = btn.getAttribute('data-nxsg-vbtn');
      const active = id === viewMode ? 'true' : 'false';
      if (btn.getAttribute('aria-pressed') !== active) btn.setAttribute('aria-pressed', active);
    });
  }

  // Ensure each folder header button exists once at end (positioned with CSS order)
  const headerEls = new Map<SettingsFolderId, HTMLButtonElement>();
  for (const def of SETTINGS_FOLDER_DEFS) {
    let hdr = dialog.querySelector(`[data-nxsg-hdr="${def.id}"]`) as HTMLButtonElement | null;
    if (!hdr) {
      hdr = document.createElement('button');
      hdr.type = 'button';
      hdr.className = 'nxsg-folder';
      hdr.setAttribute('data-nxsg-hdr', def.id);
      hdr.setAttribute('data-nxsg-folder', def.id);
      hdr.setAttribute('aria-expanded', 'false');
      hdr.style.order = String(def.headerOrder);
      hdr.innerHTML = `
        <span class="nxsg-folder-left">
          <span class="nxsg-folder-ic ${def.id}">${ICONS[def.icon]}</span>
          <span class="nxsg-folder-text">
            <span class="nxsg-folder-title">${def.title}</span>
            <span class="nxsg-folder-sub">${def.sub}</span>
          </span>
        </span>
        <span class="nxsg-folder-right">
          <span class="nxsg-count" data-nxsg-count="${def.id}">0</span>
          <span class="nxsg-chev" aria-hidden="true">${ICONS.chevron}</span>
        </span>
      `;
      hdr.addEventListener('click', () => {
        if (dialog.getAttribute('data-nxss-searching') === '1') {
          const sc = dialogSearchCollapsed.get(dialog) || new Set<SettingsFolderId>();
          if (sc.has(def.id)) sc.delete(def.id);
          else sc.add(def.id);
          dialogSearchCollapsed.set(dialog, sc);
          dialogSearchCallbacks.get(dialog)?.();
          return;
        }
        const cur = loadOpenFolders();
        if (cur.has(def.id)) cur.delete(def.id);
        else cur.add(def.id);
        saveOpenFolders(cur);
        syncDialogFolders(dialog, quickHost);
      });
      dialog.appendChild(hdr);
    }
    if (hdr.style.order !== String(def.headerOrder)) {
      hdr.style.order = String(def.headerOrder);
    }
    headerEls.set(def.id, hdr);
  }

  // Pin quick-card search bar & reload card right above folders
  const searchEl = quickHost.querySelector('.nxss-wrap') as HTMLElement | null;
  if (searchEl) searchEl.style.order = '2';
  const reloadEl = quickHost.querySelector('.nxset-reload-card') as HTMLElement | null;
  if (reloadEl) reloadEl.style.order = '3';

  const counts = new Map<SettingsFolderId, number>();
  for (const def of SETTINGS_FOLDER_DEFS) counts.set(def.id, 0);

  const applyItem = (el: HTMLElement) => {
    const isEmptyPlaceholder = el.tagName === 'DIV' && el.children.length === 0 && !(el.textContent || '').trim();
    if (isEmptyPlaceholder) {
      el.setAttribute('data-nxsg-empty-slot', '1');
      el.removeAttribute('data-nxsg-item');
      el.removeAttribute('data-nxsg-collapsed');
      return;
    }
    el.removeAttribute('data-nxsg-empty-slot');
    const info = classifySettingElement(el);
    if (!info) {
      el.removeAttribute('data-nxsg-item');
      el.removeAttribute('data-nxsg-collapsed');
      el.style.order = '700';
      return;
    }
    el.setAttribute('data-nxsg-item', info.folder);
    el.style.order = String(info.order);
    if (!isSearching) {
      const isOpen = openSet.has(info.folder);
      el.setAttribute('data-nxsg-collapsed', isOpen ? '0' : '1');
    }
    counts.set(info.folder, (counts.get(info.folder) || 0) + countSettingItems(el));
  };

  // 1) Classify our quick-card items inside quickHost
  quickHost.querySelectorAll<HTMLElement>('[data-nxsg-quick]').forEach((el) => {
    applyItem(el);
  });

  // 2) Classify React-managed direct children of dialog (and unpack space-y-1.5 wrapper via display:contents)
  const children = Array.from(dialog.children) as HTMLElement[];
  for (let i = 0; i < children.length; i++) {
    const child = children[i];
    if (child === quickHost || child.contains(quickHost)) continue;
    if (child.hasAttribute('data-nxsg-hdr') || child.hasAttribute('data-nxsg-toolbar') || child.hasAttribute('data-nxsg-viewbar')) continue;

    // Top ticks SVG
    if (child.tagName.toLowerCase() === 'svg') {
      child.style.order = '0';
      continue;
    }
    // Dialog "Settings" header row
    if (
      child.classList.contains('nexus-ps-header') ||
      (child.querySelector('h2,h3') && (child.textContent || '').trim().toLowerCase().startsWith('settings'))
    ) {
      child.style.order = '1';
      continue;
    }
    // React's space-y-1.5 container holding settings rows & mount wrappers
    const txtLower = (child.textContent || '').toLowerCase();
    if (
      child.hasAttribute('data-nxsg-wrap') ||
      (child.classList.contains('space-y-1.5') && (txtLower.includes('sort library') || txtLower.includes('scan phone songs')))
    ) {
      child.setAttribute('data-nxsg-wrap', '1');
      Array.from(child.children).forEach((sub) => {
        applyItem(sub as HTMLElement);
      });
      continue;
    }

    // Direct card sibling (LibraryStats, Themes, Ignore Song Art, SongResume, Device Dimension, Volume/Shuffle/Repeat)
    applyItem(child);
  }

  if (isSearching && !opts?.skipSearchReapply) {
    dialogSearchCallbacks.get(dialog)?.();
    return;
  }

  // Update folder headers with live counts & open state (when not actively filtering)
  const toolbarLabel = toolbar.querySelector('.nxsg-toolbar-label');
  if (toolbarLabel) {
    toolbarLabel.innerHTML = `<span class="nxsg-slash">// </span>Settings Folders`;
  }
  let anyClosed = false;
  for (const def of SETTINGS_FOLDER_DEFS) {
    const hdr = headerEls.get(def.id);
    if (!hdr) continue;
    const isOpen = openSet.has(def.id);
    const cnt = counts.get(def.id) || 0;
    if (!isOpen && cnt > 0) anyClosed = true;
    hdr.setAttribute('data-nxsg-open', isOpen ? '1' : '0');
    hdr.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
    hdr.style.display = cnt > 0 ? 'flex' : 'none';
    const badge = hdr.querySelector(`[data-nxsg-count="${def.id}"]`);
    const nextCnt = String(cnt);
    if (badge && badge.textContent !== nextCnt) badge.textContent = nextCnt;
  }

  const toggleAllBtn = toolbar.querySelector('[data-nxsg-toggle-all]') as HTMLButtonElement | null;
  if (toggleAllBtn) {
    toggleAllBtn.style.display = '';
    const nextLabel = anyClosed ? 'Expand all' : 'Collapse all';
    if (toggleAllBtn.textContent !== nextLabel) {
      toggleAllBtn.textContent = nextLabel;
    }
  }
}

function wireDialogFolders(quickHost: HTMLElement): void {
  const dialog = quickHost.closest('.nexus-ps-dialog') as HTMLElement | null;
  if (!dialog) return;

  syncDialogFolders(dialog, quickHost);

  if (!dialogObservers.has(dialog) && typeof MutationObserver !== 'undefined') {
    let rafId: number | null = null;
    const schedule = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        if (!document.body.contains(dialog)) {
          dialogObservers.get(dialog)?.disconnect();
          dialogObservers.delete(dialog);
          return;
        }
        syncDialogFolders(dialog, quickHost);
      });
    };
    const obs = new MutationObserver((mutations) => {
      for (let i = 0; i < mutations.length; i++) {
        const m = mutations[i];
        const t = m.target as HTMLElement | null;
        if (t && (t.closest?.('[data-nxsg-hdr],[data-nxsg-toolbar],[data-nxsg-viewbar],[data-nxss-wrap]') || quickHost.contains(t))) {
          continue;
        }
        // Ignore our own added headers & view bar
        if (m.addedNodes.length > 0) {
          const allOurs = Array.from(m.addedNodes).every((n) => {
            const el = n as HTMLElement;
            return (
              el.nodeType === 1 &&
              (el.hasAttribute?.('data-nxsg-hdr') ||
                el.hasAttribute?.('data-nxsg-toolbar') ||
                el.hasAttribute?.('data-nxsg-viewbar'))
            );
          });
          if (allOurs) continue;
        }
        schedule();
        break;
      }
    });
    obs.observe(dialog, { childList: true, subtree: true });
    dialogObservers.set(dialog, obs);
  }
}

export function mountSettingsQuickCard(host: HTMLElement | null): void {
  if (!host) return;
  if (host.dataset.nxsqReady === '1') {
    updateDynamicValues(host);
    wireDialogFolders(host);
    void fetchStorageQuota(host);
    return;
  }
  injectStyles();
  activeHost = host;
  host.classList.add('nxsg-contents');

  host.innerHTML = `
    <div class="nxsg-contents">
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

      <!-- Folder 1: Artwork, Themes & Visuals extras -->
      <div data-nxsg-quick="oled" data-nxss-item="1" data-nxss-keys="true-black oled mode #000000 black dark amoled battery power saver night screen">
        ${renderOledToggleCardHtml()}
      </div>

      <button type="button" class="nxset-row" data-act="screen-lens" data-nxsg-quick="screen-lens" data-nxss-item="1" data-nxss-keys="magnifying lens zoom amplify hold text pdf reader">
        <span class="nxset-row-left">
          <span class="nxset-row-ic pink">${ICONS.lens}</span>
          <span class="nxset-row-text">
            <span class="nxset-row-name">Magnifying Lens (PDF Reader)</span>
            <span class="nxset-row-sub">Press &amp; hold any spot in PDFs to zoom—or toggle drag mode</span>
          </span>
        </span>
        <span class="nxset-badge" data-nxset-badge-lens>Hold</span>
      </button>

      <!-- Folder 2: Playback & Audio extras -->
      <button type="button" class="nxset-row" data-act="cyber-eq" data-nxsg-quick="cyber-eq" data-nxss-item="1" data-nxss-keys="cyber equalizer eq spectrum visualizer bars preset bass synthwave club vocal audio">
        <span class="nxset-row-left">
          <span class="nxset-row-ic">${ICONS.eq}</span>
          <span class="nxset-row-text">
            <span class="nxset-row-name">Cyber Equalizer &amp; Spectrum</span>
            <span class="nxset-row-sub">5-band frequency bars, bass boost &amp; audio presets</span>
          </span>
        </span>
        <span class="nxset-badge" data-nxset-badge-eq>Off</span>
      </button>

      <button type="button" class="nxset-row" data-act="slowed-reverb" data-nxsg-quick="slowed-reverb" data-nxss-item="1" data-nxss-keys="slowed reverb speed pitch echo bass dreamy tempo nightcore audio">
        <span class="nxset-row-left">
          <span class="nxset-row-ic violet">${ICONS.moon}</span>
          <span class="nxset-row-text">
            <span class="nxset-row-name">Slowed + Reverb</span>
            <span class="nxset-row-sub">Speed, pitch, echo, bass &amp; dreamy reverb controls</span>
          </span>
        </span>
        <span class="nxset-badge" data-nxset-badge-slowed>OFF</span>
      </button>

      <button type="button" class="nxset-row" data-act="ab-bookmarks" data-nxsg-quick="ab-bookmarks" data-nxss-item="1" data-nxss-keys="ab loop repeat section bookmark timestamp mark jump chorus">
        <span class="nxset-row-left">
          <span class="nxset-row-ic">${ICONS.loop}</span>
          <span class="nxset-row-text">
            <span class="nxset-row-name">A–B Loop &amp; Timestamp Bookmarks</span>
            <span class="nxset-row-sub">Repeat A→B sections &amp; jump to saved timestamps</span>
          </span>
        </span>
        <span class="nxset-badge" data-nxset-badge-ab>Off</span>
      </button>

      <button type="button" class="nxset-row" data-act="intro-outro" data-nxsg-quick="intro-outro" data-nxss-item="1" data-nxss-keys="intro outro skip silence start end marker per song">
        <span class="nxset-row-left">
          <span class="nxset-row-ic amber">${ICONS.skip}</span>
          <span class="nxset-row-text">
            <span class="nxset-row-name">Intro / Outro Skip Markers</span>
            <span class="nxset-row-sub">Automatically skip long intros &amp; trailing silence</span>
          </span>
        </span>
        <span class="nxset-badge">Skip</span>
      </button>

      <button type="button" class="nxset-row" data-act="lyrics-studio" data-nxsg-quick="lyrics-studio" data-nxss-item="1" data-nxss-keys="synced lyrics studio lrc karaoke tap sync timestamps import export">
        <span class="nxset-row-left">
          <span class="nxset-row-ic">${ICONS.lyrics}</span>
          <span class="nxset-row-text">
            <span class="nxset-row-name">Synced Lyrics Studio (.LRC)</span>
            <span class="nxset-row-sub">Karaoke viewer, tap-sync timestamps &amp; .lrc files</span>
          </span>
        </span>
        <span class="nxset-badge">LRC</span>
      </button>

      <button type="button" class="nxset-row" data-act="audio-trimmer" data-nxsg-quick="audio-trimmer" data-nxss-item="1" data-nxss-keys="audio trimmer cut ringtone alarm cutter slice mp3 wav clip">
        <span class="nxset-row-left">
          <span class="nxset-row-ic amber">${ICONS.scissors}</span>
          <span class="nxset-row-text">
            <span class="nxset-row-name">Audio Trimmer / Cut for Alarm</span>
            <span class="nxset-row-sub">Cut ringtones &amp; wake-up clips from any song offline</span>
          </span>
        </span>
        <span class="nxset-badge">Cut</span>
      </button>

      <button type="button" class="nxset-row" data-act="queue-snapshots" data-nxsg-quick="queue-snapshots" data-nxss-item="1" data-nxss-keys="queue snapshots save restore undo up next history recently played">
        <span class="nxset-row-left">
          <span class="nxset-row-ic violet">${ICONS.history}</span>
          <span class="nxset-row-text">
            <span class="nxset-row-name">Queue Snapshots &amp; History</span>
            <span class="nxset-row-sub">Save or restore Up Next queues &amp; undo switches</span>
          </span>
        </span>
        <span class="nxset-badge">Queue</span>
      </button>

      <!-- Folder 3: Library, Scan & Layout extras -->
      <button type="button" class="nxset-row" data-act="smart-playlists" data-nxsg-quick="smart-playlists" data-nxss-item="1" data-nxss-keys="smart playlists auto recently added never played quick picks favorites mix">
        <span class="nxset-row-left">
          <span class="nxset-row-ic emerald">${ICONS.layers}</span>
          <span class="nxset-row-text">
            <span class="nxset-row-name">Smart Playlists</span>
            <span class="nxset-row-sub">Recently Added, Most Replayed, Never Played &amp; Quick Picks</span>
          </span>
        </span>
        <span class="nxset-badge">Auto</span>
      </button>

      <button type="button" class="nxset-row" data-act="mood-ratings" data-nxsg-quick="mood-ratings" data-nxss-item="1" data-nxss-keys="mood tags star rating chill gym drive focus party sleep mix">
        <span class="nxset-row-left">
          <span class="nxset-row-ic amber">${ICONS.star}</span>
          <span class="nxset-row-text">
            <span class="nxset-row-name">Mood Tags &amp; Star Ratings</span>
            <span class="nxset-row-sub">Rate songs 1–5★, add mood tags &amp; launch instant mixes</span>
          </span>
        </span>
        <span class="nxset-badge">Mood</span>
      </button>

      <button type="button" class="nxset-row" data-act="tag-cleaner" data-nxsg-quick="tag-cleaner" data-nxss-item="1" data-nxss-keys="batch tag filename cleaner strip official video unknown artist split">
        <span class="nxset-row-left">
          <span class="nxset-row-ic emerald">${ICONS.tag}</span>
          <span class="nxset-row-text">
            <span class="nxset-row-name">Batch Tag &amp; Filename Cleaner</span>
            <span class="nxset-row-sub">Strip [Official Video] junk &amp; split Artist – Title</span>
          </span>
        </span>
        <span class="nxset-badge">Tags</span>
      </button>

      <button type="button" class="nxset-row" data-act="dup-cleaner" data-nxsg-quick="dup-cleaner" data-nxss-item="1" data-nxss-keys="duplicate track finder cleaner dedup extra copies remove storage">
        <span class="nxset-row-left">
          <span class="nxset-row-ic emerald">${ICONS.clean}</span>
          <span class="nxset-row-text">
            <span class="nxset-row-name">Duplicate Track Cleaner</span>
            <span class="nxset-row-sub">Find and safely remove duplicate songs or videos</span>
          </span>
        </span>
        <span class="nxset-badge">Clean</span>
      </button>

      <button type="button" class="nxset-row" data-act="playlist-share" data-nxsg-quick="playlist-share" data-nxss-item="1" data-nxss-keys="playlist poster png card share m3u m3u8 import export mixtape">
        <span class="nxset-row-left">
          <span class="nxset-row-ic emerald">${ICONS.poster}</span>
          <span class="nxset-row-text">
            <span class="nxset-row-name">Playlist Poster &amp; .M3U</span>
            <span class="nxset-row-sub">Render high-res Gallery posters or import/export .m3u</span>
          </span>
        </span>
        <span class="nxset-badge">M3U</span>
      </button>

      <!-- Folder 4: Video & Media Tools -->
      <div data-nxsg-quick="hw" data-nxss-item="1" data-nxss-keys="hardware video decoding hw sw gpu hevc mkv h265 4k codec green glitch decoder">
        ${renderHwDecodeCardHtml()}
      </div>

      <button type="button" class="nxset-row" data-act="batch-video" data-nxsg-quick="batch" data-nxss-item="1" data-nxss-keys="batch video import 1gb bulk upload 100 videos">
        <span class="nxset-row-left">
          <span class="nxset-row-ic">${ICONS.upload}</span>
          <span class="nxset-row-text">
            <span class="nxset-row-name">Batch Video Import (1 GB each)</span>
            <span class="nxset-row-sub">Add 100+ videos safely per GB without freezing</span>
          </span>
        </span>
        <span class="nxset-badge" data-nxset-badge-batch>1 GB</span>
      </button>

      <button type="button" class="nxset-row" data-act="upload-to-folder" data-nxsg-quick="upload-to-folder" data-nxss-item="1" data-nxss-keys="upload videos folder add directory create video folder">
        <span class="nxset-row-left">
          <span class="nxset-row-ic">${ICONS.folder}</span>
          <span class="nxset-row-text">
            <span class="nxset-row-name">Upload Videos to Folder</span>
            <span class="nxset-row-sub">Pick any folder (or create one) and upload videos straight into it</span>
          </span>
        </span>
        <span class="nxset-badge">Folders</span>
      </button>

      <div class="nxset-grid-2" data-nxsg-quick="grid-mp3-gif">
        <button type="button" class="nxset-mini-btn" data-act="mp3" data-nxss-item="1" data-nxss-keys="video to mp3 extract audio convert music">${ICONS.music}<span>Video to MP3</span></button>
        <button type="button" class="nxset-mini-btn" data-act="gif" data-nxss-item="1" data-nxss-keys="video to gif animate clip loop meme convert">${ICONS.chip}<span>Video to GIF</span></button>
      </div>

      <div class="nxset-grid-2" data-nxsg-quick="grid-4k-pc">
        <button type="button" class="nxset-mini-btn" data-act="capture4k" data-nxss-item="1" data-nxss-keys="4k photo capture frame screenshot picture image collage 2x2 grid">${ICONS.camera}<span>4K Photo (4×)</span></button>
        <button type="button" class="nxset-mini-btn" data-act="pc-workflow" data-nxss-item="1" data-nxss-keys="pc shortcuts keyboard keys desktop hotkeys workflow">${ICONS.desktop}<span>PC Shortcuts</span></button>
      </div>

      <button type="button" class="nxset-row" data-act="comic-reader" data-nxsg-quick="comic-reader" data-nxss-item="1" data-nxss-keys="comic manga cbz cbr zip pdf webtoon scroll rtl spread reader marvel">
        <span class="nxset-row-left">
          <span class="nxset-row-ic violet">${ICONS.book}</span>
          <span class="nxset-row-text">
            <span class="nxset-row-name">Comic &amp; Manga Reader (.CBZ / .PDF)</span>
            <span class="nxset-row-sub">Webtoon scroll, RTL Manga &amp; 2-page comic spreads</span>
          </span>
        </span>
        <span class="nxset-badge">Comic</span>
      </button>

      <button type="button" class="nxset-row" data-act="image-ocr" data-nxsg-quick="image-ocr" data-nxss-item="1" data-nxss-keys="image text reader ocr scan comic bubbles manga screenshot photo read aloud">
        <span class="nxset-row-left">
          <span class="nxset-row-ic violet">${ICONS.ocr}</span>
          <span class="nxset-row-text">
            <span class="nxset-row-name">Image Text Reader (OCR)</span>
            <span class="nxset-row-sub">Read speech bubbles, screenshots &amp; photo text aloud</span>
          </span>
        </span>
        <span class="nxset-badge">OCR</span>
      </button>

      <button type="button" class="nxset-row" data-act="remove-all-videos" data-nxsg-quick="remove-all-videos" data-nxss-item="1" data-nxss-keys="remove all uploaded videos clear delete app only">
        <span class="nxset-row-left">
          <span class="nxset-row-ic danger">${ICONS.clean}</span>
          <span class="nxset-row-text">
            <span class="nxset-row-name danger">Remove All Uploaded Videos (App Only)</span>
            <span class="nxset-row-sub">Clears videos from NEXUS #1 only — never deletes device files</span>
          </span>
        </span>
        <span class="nxset-badge danger">Clear</span>
      </button>

      <!-- Folder 5: Stats & Recaps extras -->
      <button type="button" class="nxset-row" data-act="soty" data-nxsg-quick="soty" data-nxss-item="1" data-nxss-keys="songs of the year wrapped top hits yearly replay awards">
        <span class="nxset-row-left">
          <span class="nxset-row-ic amber">${ICONS.star}</span>
          <span class="nxset-row-text">
            <span class="nxset-row-name">Songs of the Year</span>
            <span class="nxset-row-sub">Your yearly top played songs &amp; replay awards</span>
          </span>
        </span>
        <span class="nxset-badge">Year</span>
      </button>

      <button type="button" class="nxset-row" data-act="streaks" data-nxsg-quick="streaks" data-nxss-item="1" data-nxss-keys="listening streaks milestones heatmap daily goal badges achievements">
        <span class="nxset-row-left">
          <span class="nxset-row-ic amber">${ICONS.flame}</span>
          <span class="nxset-row-text">
            <span class="nxset-row-name">Listening Streaks &amp; Milestones</span>
            <span class="nxset-row-sub">28-day heatmap, daily listening goal &amp; badges</span>
          </span>
        </span>
        <span class="nxset-badge">Streak</span>
      </button>

      <button type="button" class="nxset-row" data-act="time-capsule" data-nxsg-quick="time-capsule" data-nxss-item="1" data-nxss-keys="forgotten favorites time capsule rediscover on this day throwback past">
        <span class="nxset-row-left">
          <span class="nxset-row-ic amber">${ICONS.hourglass}</span>
          <span class="nxset-row-text">
            <span class="nxset-row-name">Forgotten Favorites &amp; Time Capsule</span>
            <span class="nxset-row-sub">Rediscover songs you loved weeks ago</span>
          </span>
        </span>
        <span class="nxset-badge">Past</span>
      </button>

      <!-- Folder 6: Storage, Security & Backup extras -->
      <button type="button" class="nxset-row" data-act="storage-breakdown" data-nxsg-quick="storage-breakdown" data-nxss-item="1" data-nxss-keys="storage breakdown folder space size heavy largest files cleanup">
        <span class="nxset-row-left">
          <span class="nxset-row-ic emerald">${ICONS.storage}</span>
          <span class="nxset-row-text">
            <span class="nxset-row-name">Storage Breakdown</span>
            <span class="nxset-row-sub">Inspect space used per folder &amp; heavy files</span>
          </span>
        </span>
        <span class="nxset-badge">Size</span>
      </button>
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
  bind('[data-act="screen-lens"]', () => {
    actions?.toggleScreenLens?.();
    updateDynamicValues(host);
  });
  bind('[data-act="cyber-eq"]', () => actions?.openCyberEq?.());
  bind('[data-act="slowed-reverb"]', () => actions?.openSlowedReverb?.());
  bind('[data-act="ab-bookmarks"]', () => actions?.openAbBookmarks?.());
  bind('[data-act="intro-outro"]', () => actions?.openIntroOutroSkip?.());
  bind('[data-act="lyrics-studio"]', () => actions?.openLyricsStudio?.());
  bind('[data-act="audio-trimmer"]', () => actions?.openAudioTrimmer?.());
  bind('[data-act="queue-snapshots"]', () => actions?.openQueueSnapshots?.());
  bind('[data-act="smart-playlists"]', () => actions?.openSmartPlaylists?.());
  bind('[data-act="mood-ratings"]', () => actions?.openMoodRatings?.());
  bind('[data-act="tag-cleaner"]', () => actions?.openBatchTagCleaner?.());
  bind('[data-act="dup-cleaner"]', () => actions?.openDuplicateCleaner?.());
  bind('[data-act="playlist-share"]', () => actions?.openPlaylistShare?.());
  bind('[data-act="batch-video"]', () => actions?.openVideoBatch());
  bind('[data-act="upload-to-folder"]', () => actions?.openUploadToFolder?.());
  bind('[data-act="mp3"]', () => actions?.openVideoToMp3());
  bind('[data-act="gif"]', () => actions?.openVideoToGif());
  bind('[data-act="capture4k"]', () => actions?.open4kCapture());
  bind('[data-act="pc-workflow"]', () => actions?.openPcWorkflow());
  bind('[data-act="comic-reader"]', () => actions?.openComicReader?.());
  bind('[data-act="image-ocr"]', () => actions?.openImageOcr?.());
  bind('[data-act="remove-all-videos"]', () => actions?.openRemoveAllVideos?.());
  bind('[data-act="soty"]', () => actions?.openSongsOfYear?.());
  bind('[data-act="streaks"]', () => actions?.openStreaks?.());
  bind('[data-act="time-capsule"]', () => actions?.openTimeCapsule?.());
  bind('[data-act="storage-breakdown"]', () => actions?.openStorageBreakdown?.());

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
  wireDialogFolders(host);
  updateDynamicValues(host);
  host.dataset.nxsqReady = '1';
  void fetchStorageQuota(host);
  void probeHwCodecInfoOnce();
}

