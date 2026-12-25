/**
 * Dedicated Settings Workspace Tab for NEXUS #1
 * Sits in the bottom navigation bar alongside Audio, PDFs, Files & Wallpapers
 * so the Player Settings wheel isn't overcrowded.
 * Includes a prominent one-tap "Reload App" button to reclaim RAM when lagging
 * after large video/song uploads, without losing any saved library or settings.
 */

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
  openGestureSecurity: () => void;
  exportBackup: () => void;
  importBackupFile: (file: File) => void;
  downloadOfflineHtml: () => void;
  mountBackgroundCard?: (el: HTMLElement | null) => void;
  mountSongResumeCard?: (el: HTMLElement | null) => void;
  mountAutoBackupCard?: (el: HTMLElement | null) => void;
  softRefresh: () => void;
  showToast: (msg: string) => void;
}

const STYLE_ID = 'nexus-settings-tab-styles';
const HW_DECODE_KEY = 'nexus_hw_video_decode_v1';
const DECODER_MODE_KEY = 'nexus_video_decoder_mode_v1';

let actions: SettingsTabActions | null = null;
let activeHost: HTMLElement | null = null;
let stylesInjected = false;
let themeObserver: MutationObserver | null = null;
let hwListenerBound = false;
let hwProbeDone = false;
let quotaCache: { usage: number; quota: number } | null = null;
let reloadingNow = false;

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
  syncHwToggleUI(host);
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

    /* OLED / Parchment / High Contrast / Custom Accent */
    html[data-nx-bg="oled"] .nxset-reload-card,
    html[data-nx-bg="oled-hc"] .nxset-reload-card,
    html[data-nx-bg="oled"] .nxset-row,
    html[data-nx-bg="oled-hc"] .nxset-row,
    html[data-nx-bg="oled"] .nxset-mini-btn,
    html[data-nx-bg="oled-hc"] .nxset-mini-btn,
    html[data-nx-bg="oled"] .nxset-hw-card,
    html[data-nx-bg="oled-hc"] .nxset-hw-card {
      background: #000000;
      border-color: #27272a;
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
};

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
  bind('[data-act="batch-video"]', () => actions?.openVideoBatch());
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
      <div class="nxset-reload-card">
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

      <div class="nxset-grid-2">
        <button type="button" class="nxset-mini-btn" data-act="mp3">${ICONS.music}<span>Video to MP3</span></button>
        <button type="button" class="nxset-mini-btn" data-act="gif">${ICONS.chip}<span>Video to GIF</span></button>
      </div>
      <div class="nxset-grid-2">
        <button type="button" class="nxset-mini-btn" data-act="capture4k">${ICONS.camera}<span>4K Photo (4×)</span></button>
        <button type="button" class="nxset-mini-btn" data-act="pc-workflow">${ICONS.desktop}<span>PC Shortcuts</span></button>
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
  updateDynamicValues(host);
  void fetchStorageQuota(host);
  void probeHwCodecInfoOnce();
}

