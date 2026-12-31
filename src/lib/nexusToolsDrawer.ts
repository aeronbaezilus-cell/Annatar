/**
 * Clean Tools Drawer for NEXUS #1.
 * Consolidates creative converters (4K Photo, GIF, MP3), playback tuning
 * (Slowed + Reverb, Hardware Video Decoding), and phone/library utilities
 * into one lightweight, zero-backdrop-filter drawer optimized for Tecno Spark Go 1.
 */

export interface ToolsDrawerActions {
  open4kCapture: () => void;
  openVideoToGif: () => void;
  openVideoToMp3: () => void;
  openAudioTrimmer?: () => void;
  openAbBookmarks?: () => void;
  getAbLoopLabel?: () => string;
  isAbLoopOn?: () => boolean;
  openCrossfadeModal?: () => void;
  getCrossfadeLabel?: () => string;
  isCrossfadeOn?: () => boolean;
  openSmartPlaylists?: () => void;
  openDuplicateCleaner?: () => void;
  openVolumeLeveler?: () => void;
  getVolumeLevelerLabel?: () => string;
  isVolumeLevelerOn?: () => boolean;
  openLyricsStudio?: () => void;
  openStorageBreakdown?: () => void;
  openSmartQueue?: () => void;
  getSmartQueueLabel?: () => string;
  isSmartQueueOn?: () => boolean;
  openSpatialBalance?: () => void;
  getSpatialBalanceLabel?: () => string;
  isSpatialBalanceOn?: () => boolean;
  openBatchTagCleaner?: () => void;
  openPlaylistShare?: () => void;
  openStreaks?: () => void;
  openPodcastMode?: () => void;
  getPodcastModeLabel?: () => string;
  isPodcastModeOn?: () => boolean;
  openIntroOutroSkip?: () => void;
  getIntroOutroLabel?: () => string;
  isIntroOutroOn?: () => boolean;
  openMoodRatings?: () => void;
  getMoodRatingsLabel?: () => string;
  openQueueSnapshots?: () => void;
  getQueueSnapshotsCount?: () => number;
  openTimeCapsule?: () => void;
  openComicReader?: () => void;
  openImageOcr?: () => void;
  toggleScreenLens?: () => boolean;
  isScreenLensOn?: () => boolean;
  openCyberEq?: () => void;
  getCyberEqLabel?: () => string;
  isCyberEqOn?: () => boolean;
  openSlowedReverb: () => void;
  getSlowedReverbLabel: () => string;
  isSlowedReverbOn: () => boolean;
  getHwDecodeEnabled: () => boolean;
  toggleHwDecode: () => boolean;
  openBatchVideoImport: () => void;
  openSongsOfYear: () => void;
  openLibraryStats: () => void;
  openMonthlyRecap: () => void;
  freeMemory: () => void;
}

const STYLE_ID = 'nexus-tools-drawer-styles';
const MODAL_ID = 'nexus-tools-drawer';

const ICONS = {
  wrench: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/></svg>`,
  camera: `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>`,
  gif: `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="4" width="20" height="16" rx="2"/><text x="12" y="15" text-anchor="middle" fill="currentColor" stroke="none" font-size="7.5" font-weight="800">GIF</text></svg>`,
  music: `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>`,
  chip: `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="6" y="6" width="12" height="12" rx="2"/><rect x="9" y="9" width="6" height="6"/><line x1="9" y1="2" x2="9" y2="6"/><line x1="15" y1="2" x2="15" y2="6"/><line x1="9" y1="18" x2="9" y2="22"/><line x1="15" y1="18" x2="15" y2="22"/></svg>`,
  upload: `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>`,
  spark: `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l1.9 5.8H20l-4.9 3.6 1.9 5.8L12 14.6 7 18.2l1.9-5.8L4 8.8h6.1z"/></svg>`,
  stats: `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3v18h18"/><path d="M18 17V9"/><path d="M13 17V5"/><path d="M8 17v-3"/></svg>`,
  cal: `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>`,
  bolt: `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>`,
  eq: `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><line x1="5" y1="20" x2="5" y2="10"/><line x1="10" y1="20" x2="10" y2="4"/><line x1="15" y1="20" x2="15" y2="13"/><line x1="20" y1="20" x2="20" y2="7"/></svg>`,
  scissors: `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><line x1="20" y1="4" x2="8.12" y2="15.88"/><line x1="14.47" y1="14.48" x2="20" y2="20"/><line x1="8.12" y1="8.12" x2="12" y2="12"/></svg>`,
  loop: `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="17 1 21 5 17 9"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><polyline points="7 23 3 19 7 15"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/></svg>`,
  crossfade: `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 3h5v5"/><path d="M4 20L21 3"/><path d="M21 16v5h-5"/><path d="M15 15l6 6"/><path d="M4 4l5 5"/></svg>`,
  layers: `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/></svg>`,
  clean: `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>`,
  volume: `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>`,
  lyrics: `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6h16"/><path d="M4 12h12"/><path d="M4 18h8"/><circle cx="18" cy="17" r="2.5"/><path d="M20.5 17V10l-3 1"/></svg>`,
  storage: `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M21 12c0 1.66-4 3-9 3s-9-1.34-9-3"/><path d="M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5"/></svg>`,
  queue: `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/></svg>`,
  balance: `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 18v-6a9 9 0 0 1 18 0v6"/><path d="M21 19a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3zM3 19a2 2 0 0 0 2 2h1a2 2 0 0 0 2-2v-3a2 2 0 0 0-2-2H3z"/></svg>`,
  tag: `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"/><line x1="7" y1="7" x2="7.01" y2="7"/></svg>`,
  poster: `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>`,
  flame: `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z"/></svg>`,
  mic: `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" y1="19" x2="12" y2="23"/></svg>`,
  skip: `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="5 4 15 12 5 20 5 4"/><line x1="19" y1="5" x2="19" y2="19"/></svg>`,
  star: `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>`,
  history: `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="1 4 1 10 7 10"/><path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10"/><polyline points="12 7 12 12 15 15"/></svg>`,
  hourglass: `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 22h14"/><path d="M5 2h14"/><path d="M17 22v-4.172a2 2 0 0 0-.586-1.414L12 12l-4.414 4.414A2 2 0 0 0 7 17.828V22"/><path d="M7 2v4.172a2 2 0 0 0 .586 1.414L12 12l4.414-4.414A2 2 0 0 0 17 6.172V2"/></svg>`,
  book: `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"/><path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/></svg>`,
  ocr: `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7V5a2 2 0 0 1 2-2h2"/><path d="M17 3h2a2 2 0 0 1 2 2v2"/><path d="M21 17v2a2 2 0 0 1-2 2h-2"/><path d="M7 21H5a2 2 0 0 1-2-2v-2"/><line x1="7" y1="9" x2="17" y2="9"/><line x1="7" y1="13" x2="17" y2="13"/><line x1="7" y1="17" x2="13" y2="17"/></svg>`,
  lens: `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/><circle cx="11" cy="11" r="2.5"/></svg>`,
};

function injectStyles(): void {
  if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    .nxtd-backdrop {
      position: fixed;
      inset: 0;
      z-index: 95;
      background: rgba(5, 6, 10, 0.86);
      display: flex;
      align-items: flex-end;
      justify-content: center;
      padding: 0;
      box-sizing: border-box;
      font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      color: #f4f4f5;
    }
    @media (min-width: 640px) {
      .nxtd-backdrop {
        align-items: center;
        padding: 16px;
      }
      .nxtd-sheet {
        border-radius: 22px !important;
        max-height: min(88dvh, 720px) !important;
      }
    }
    .nxtd-sheet {
      width: 100%;
      max-width: 520px;
      max-height: 88dvh;
      display: flex;
      flex-direction: column;
      background: #11131a;
      border: 1px solid #2a2e3d;
      border-radius: 22px 22px 0 0;
      overflow: hidden;
      box-sizing: border-box;
    }
    .nxtd-handle {
      width: 40px;
      height: 4px;
      border-radius: 9999px;
      background: #353a4d;
      margin: 8px auto 2px;
      flex-shrink: 0;
    }
    .nxtd-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 10px 16px 12px;
      border-bottom: 1px solid #202432;
      flex-shrink: 0;
    }
    .nxtd-head-left {
      display: flex;
      align-items: center;
      gap: 10px;
    }
    .nxtd-head-ic {
      width: 34px;
      height: 34px;
      border-radius: 10px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      background: #231c38;
      border: 1px solid #44356b;
      color: #c4b5fd;
    }
    .nxtd-title {
      font-size: 15.5px;
      font-weight: 700;
      color: #fafafa;
      line-height: 1.2;
    }
    .nxtd-sub {
      font-size: 11.5px;
      color: #a1a1aa;
      margin-top: 1px;
    }
    .nxtd-close {
      width: 36px;
      height: 36px;
      border-radius: 9999px;
      border: 1px solid #2f3444;
      background: #1a1d27;
      color: #e4e4e7;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
    }
    .nxtd-close:hover { background: #262a38; }
    .nxtd-body {
      flex: 1;
      overflow-y: auto;
      padding: 12px 14px 20px;
      display: flex;
      flex-direction: column;
      gap: 14px;
    }
    .nxtd-sec-label {
      font-size: 10.5px;
      font-weight: 700;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      color: #8f95a8;
      padding: 0 4px 6px;
    }
    .nxtd-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 8px;
    }
    .nxtd-card-btn {
      display: flex;
      flex-direction: column;
      align-items: flex-start;
      gap: 8px;
      padding: 12px;
      border-radius: 14px;
      border: 1px solid #252938;
      background: #171a23;
      color: #f4f4f5;
      text-align: left;
      cursor: pointer;
      touch-action: manipulation;
      transition: background-color 90ms, border-color 90ms;
    }
    .nxtd-card-btn:hover { background: #1e222e; border-color: #3a4056; }
    .nxtd-card-btn:active { transform: scale(0.98); }
    .nxtd-card-top {
      width: 100%;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
    }
    .nxtd-ic-box {
      width: 34px;
      height: 34px;
      border-radius: 10px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }
    .nxtd-ic-fuchsia { background: #2d1834; border: 1px solid #592a66; color: #f0abfc; }
    .nxtd-ic-pink { background: #2f1829; border: 1px solid #632853; color: #f9a8d4; }
    .nxtd-ic-violet { background: #211938; border: 1px solid #443173; color: #c4b5fd; }
    .nxtd-ic-sky { background: #142636; border: 1px solid #224a6e; color: #7dd3fc; }
    .nxtd-ic-emerald { background: #142a22; border: 1px solid #235743; color: #6ee7b7; }
    .nxtd-ic-amber { background: #2e2413; border: 1px solid #5e4720; color: #fcd34d; }
    .nxtd-badge {
      padding: 2px 7px;
      border-radius: 9999px;
      font-size: 10px;
      font-weight: 700;
      letter-spacing: 0.03em;
      background: #232736;
      color: #d4d4d8;
      border: 1px solid #353b50;
      white-space: nowrap;
    }
    .nxtd-badge.is-on {
      background: #4c1d95;
      border-color: #8b5cf6;
      color: #f5f3ff;
    }
    .nxtd-name {
      font-size: 13px;
      font-weight: 700;
      color: #fafafa;
      line-height: 1.2;
    }
    .nxtd-desc {
      font-size: 11px;
      color: #9ca3af;
      line-height: 1.3;
    }
    .nxtd-list {
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .nxtd-row-btn {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      width: 100%;
      padding: 10px 12px;
      border-radius: 13px;
      border: 1px solid #252938;
      background: #171a23;
      color: #f4f4f5;
      text-align: left;
      cursor: pointer;
      touch-action: manipulation;
    }
    .nxtd-row-btn:hover { background: #1e222e; border-color: #3a4056; }
    .nxtd-row-left {
      display: flex;
      align-items: center;
      gap: 10px;
      min-width: 0;
    }
    .nxtd-row-text {
      min-width: 0;
    }
    html[data-nx-hud="on"] .nxtd-sheet {
      background: #080c14;
      border-color: rgba(34, 211, 238, 0.42);
    }
    html[data-nx-hud="on"] .nxtd-head-ic,
    html[data-nx-hud="on"] .nxtd-badge.is-on {
      background: rgba(8, 145, 178, 0.25);
      border-color: rgba(34, 211, 238, 0.55);
      color: #a5f3fc;
    }
    html[data-nx-bg="oled"] .nxtd-backdrop,
    html[data-nx-bg="oled-hc"] .nxtd-backdrop {
      background: rgba(0, 0, 0, 0.94);
    }
    html[data-nx-bg="oled"] .nxtd-sheet,
    html[data-nx-bg="oled-hc"] .nxtd-sheet,
    html[data-nx-bg="oled"] .nxtd-card-btn,
    html[data-nx-bg="oled-hc"] .nxtd-card-btn,
    html[data-nx-bg="oled"] .nxtd-row-btn,
    html[data-nx-bg="oled-hc"] .nxtd-row-btn,
    html[data-nx-bg="oled"] .nxtd-close,
    html[data-nx-bg="oled-hc"] .nxtd-close,
    html[data-nx-bg="oled"] [data-nxtd-back],
    html[data-nx-bg="oled-hc"] [data-nxtd-back] {
      background: #000000 !important;
      border-color: #27272a !important;
    }
    html[data-nx-bg="oled"] .nxtd-sheet > div:last-child,
    html[data-nx-bg="oled-hc"] .nxtd-sheet > div:last-child {
      background: #000000 !important;
      border-top-color: #27272a !important;
    }
  `;
  document.head.appendChild(style);
}

export function closeToolsDrawer(): void {
  const el = document.getElementById(MODAL_ID);
  if (el) el.remove();
}

export function openToolsDrawer(actions: ToolsDrawerActions): void {
  if (typeof document === 'undefined') return;
  closeToolsDrawer();
  injectStyles();

  const backdrop = document.createElement('div');
  backdrop.id = MODAL_ID;
  backdrop.className = 'nxtd-backdrop';

  const sheet = document.createElement('div');
  sheet.className = 'nxtd-sheet';
  backdrop.appendChild(sheet);

  backdrop.addEventListener('click', (ev) => {
    if (ev.target === backdrop) closeToolsDrawer();
  });

  const render = () => {
    const srOn = actions.isSlowedReverbOn();
    const srLbl = actions.getSlowedReverbLabel();
    const eqOn = actions.isCyberEqOn ? actions.isCyberEqOn() : false;
    const eqLbl = actions.getCyberEqLabel ? actions.getCyberEqLabel() : 'OFF';
    const cfOn = actions.isCrossfadeOn ? actions.isCrossfadeOn() : false;
    const cfLbl = actions.getCrossfadeLabel ? actions.getCrossfadeLabel() : 'Off';
    const abOn = actions.isAbLoopOn ? actions.isAbLoopOn() : false;
    const abLbl = actions.getAbLoopLabel ? actions.getAbLoopLabel() : 'Off';
    const vlOn = actions.isVolumeLevelerOn ? actions.isVolumeLevelerOn() : false;
    const vlLbl = actions.getVolumeLevelerLabel ? actions.getVolumeLevelerLabel() : 'Off';
    const sqOn = actions.isSmartQueueOn ? actions.isSmartQueueOn() : false;
    const sqLbl = actions.getSmartQueueLabel ? actions.getSmartQueueLabel() : 'Off';
    const sbOn = actions.isSpatialBalanceOn ? actions.isSpatialBalanceOn() : false;
    const sbLbl = actions.getSpatialBalanceLabel ? actions.getSpatialBalanceLabel() : 'Stereo';
    const podOn = actions.isPodcastModeOn ? actions.isPodcastModeOn() : true;
    const podLbl = actions.getPodcastModeLabel ? actions.getPodcastModeLabel() : 'On';
    const ioOn = actions.isIntroOutroOn ? actions.isIntroOutroOn() : true;
    const ioLbl = actions.getIntroOutroLabel ? actions.getIntroOutroLabel() : 'On';
    const mrLbl = actions.getMoodRatingsLabel ? actions.getMoodRatingsLabel() : 'Tag';
    const qsCount = actions.getQueueSnapshotsCount ? actions.getQueueSnapshotsCount() : 0;
    const hwOn = actions.getHwDecodeEnabled();

    sheet.innerHTML = `
      <div class="nxtd-handle"></div>
      <div class="nxtd-head">
        <div class="nxtd-head-left">
          <span class="nxtd-head-ic">${ICONS.wrench}</span>
          <div>
            <div class="nxtd-title">Tools</div>
            <div class="nxtd-sub">Converters, audio cutter, playback &amp; library cleanup</div>
          </div>
        </div>
        <button type="button" class="nxtd-close" data-nxtd-close aria-label="Close">✕</button>
      </div>
      <div class="nxtd-body">
        <div>
          <div class="nxtd-sec-label">Create &amp; Capture</div>
          <div class="nxtd-grid">
            <button type="button" class="nxtd-card-btn" data-nxtd="trimmer">
              <div class="nxtd-card-top">
                <span class="nxtd-ic-box nxtd-ic-amber">${ICONS.scissors}</span>
                <span class="nxtd-badge">CUT</span>
              </div>
              <div>
                <div class="nxtd-name">Audio Trimmer</div>
                <div class="nxtd-desc">Cut ringtones &amp; alarm clips from any song</div>
              </div>
            </button>
            <button type="button" class="nxtd-card-btn" data-nxtd="mp3">
              <div class="nxtd-card-top">
                <span class="nxtd-ic-box nxtd-ic-violet">${ICONS.music}</span>
                <span class="nxtd-badge">MP3</span>
              </div>
              <div>
                <div class="nxtd-name">Video to MP3</div>
                <div class="nxtd-desc">Extract audio to Music folder or library</div>
              </div>
            </button>
            <button type="button" class="nxtd-card-btn" data-nxtd="gif">
              <div class="nxtd-card-top">
                <span class="nxtd-ic-box nxtd-ic-pink">${ICONS.gif}</span>
                <span class="nxtd-badge">GIF</span>
              </div>
              <div>
                <div class="nxtd-name">Video to GIF</div>
                <div class="nxtd-desc">Trim a clip &amp; save animated GIF to Gallery</div>
              </div>
            </button>
            <button type="button" class="nxtd-card-btn" data-nxtd="4k">
              <div class="nxtd-card-top">
                <span class="nxtd-ic-box nxtd-ic-fuchsia">${ICONS.camera}</span>
                <span class="nxtd-badge">4K</span>
              </div>
              <div>
                <div class="nxtd-name">4K Photo Capture</div>
                <div class="nxtd-desc">Save 4 crisp frames or a 2×2 grid to Gallery</div>
              </div>
            </button>
            <button type="button" class="nxtd-card-btn" data-nxtd="batch" style="grid-column:span 2;">
              <div class="nxtd-card-top">
                <span class="nxtd-ic-box nxtd-ic-emerald">${ICONS.upload}</span>
                <span class="nxtd-badge">1 GB</span>
              </div>
              <div>
                <div class="nxtd-name">Batch Video Import</div>
                <div class="nxtd-desc">Add large video batches safely without freezing</div>
              </div>
            </button>
          </div>
        </div>

        <div>
          <div class="nxtd-sec-label">Playback &amp; Performance</div>
          <div class="nxtd-list">
            <button type="button" class="nxtd-row-btn" data-nxtd="crossfade">
              <span class="nxtd-row-left">
                <span class="nxtd-ic-box nxtd-ic-sky">${ICONS.crossfade}</span>
                <span class="nxtd-row-text">
                  <div class="nxtd-name">Crossfade &amp; Gapless</div>
                  <div class="nxtd-desc">Smooth 0–12s track fade &amp; gapless transitions</div>
                </span>
              </span>
              <span class="nxtd-badge ${cfOn ? 'is-on' : ''}">${cfLbl}</span>
            </button>
            <button type="button" class="nxtd-row-btn" data-nxtd="abloop">
              <span class="nxtd-row-left">
                <span class="nxtd-ic-box nxtd-ic-violet">${ICONS.loop}</span>
                <span class="nxtd-row-text">
                  <div class="nxtd-name">A–B Loop &amp; Bookmarks</div>
                  <div class="nxtd-desc">Loop any section &amp; save timestamp notes</div>
                </span>
              </span>
              <span class="nxtd-badge ${abOn ? 'is-on' : ''}">${abLbl}</span>
            </button>
            <button type="button" class="nxtd-row-btn" data-nxtd="cybereq">
              <span class="nxtd-row-left">
                <span class="nxtd-ic-box nxtd-ic-sky">${ICONS.eq}</span>
                <span class="nxtd-row-text">
                  <div class="nxtd-name">Cyber Equalizer</div>
                  <div class="nxtd-desc">Spectrum bars, presets &amp; 5-band tuning</div>
                </span>
              </span>
              <span class="nxtd-badge ${eqOn ? 'is-on' : ''}">${eqLbl}</span>
            </button>
            <button type="button" class="nxtd-row-btn" data-nxtd="leveler">
              <span class="nxtd-row-left">
                <span class="nxtd-ic-box nxtd-ic-emerald">${ICONS.volume}</span>
                <span class="nxtd-row-text">
                  <div class="nxtd-name">Auto Volume Leveling</div>
                  <div class="nxtd-desc">Balance loudness across tracks &amp; Night Mode</div>
                </span>
              </span>
              <span class="nxtd-badge ${vlOn ? 'is-on' : ''}">${vlLbl}</span>
            </button>
            <button type="button" class="nxtd-row-btn" data-nxtd="lyrics">
              <span class="nxtd-row-left">
                <span class="nxtd-ic-box nxtd-ic-sky">${ICONS.lyrics}</span>
                <span class="nxtd-row-text">
                  <div class="nxtd-name">Synced Lyrics Studio (.LRC)</div>
                  <div class="nxtd-desc">Karaoke scroll, tap-sync timing &amp; .lrc import/export</div>
                </span>
              </span>
              <span class="nxtd-badge">LRC</span>
            </button>
            <button type="button" class="nxtd-row-btn" data-nxtd="smartqueue">
              <span class="nxtd-row-left">
                <span class="nxtd-ic-box nxtd-ic-violet">${ICONS.queue}</span>
                <span class="nxtd-row-text">
                  <div class="nxtd-name">Smart Queue &amp; Clip Filter</div>
                  <div class="nxtd-desc">Skip short audio clips &amp; save Up Next queues</div>
                </span>
              </span>
              <span class="nxtd-badge ${sqOn ? 'is-on' : ''}">${sqLbl}</span>
            </button>
            <button type="button" class="nxtd-row-btn" data-nxtd="spatialbal">
              <span class="nxtd-row-left">
                <span class="nxtd-ic-box nxtd-ic-sky">${ICONS.balance}</span>
                <span class="nxtd-row-text">
                  <div class="nxtd-name">Mono, Balance &amp; Focus Sounds</div>
                  <div class="nxtd-desc">1-earbud mono, L/R balance, 8D pan &amp; rain noise</div>
                </span>
              </span>
              <span class="nxtd-badge ${sbOn ? 'is-on' : ''}">${sbLbl}</span>
            </button>
            <button type="button" class="nxtd-row-btn" data-nxtd="podcast">
              <span class="nxtd-row-left">
                <span class="nxtd-ic-box nxtd-ic-emerald">${ICONS.mic}</span>
                <span class="nxtd-row-text">
                  <div class="nxtd-name">Podcast &amp; Audiobook Mode</div>
                  <div class="nxtd-desc">Auto-resume, pause rewind, -15s/+30s &amp; voice speeds</div>
                </span>
              </span>
              <span class="nxtd-badge ${podOn ? 'is-on' : ''}">${podLbl}</span>
            </button>
            <button type="button" class="nxtd-row-btn" data-nxtd="introoutro">
              <span class="nxtd-row-left">
                <span class="nxtd-ic-box nxtd-ic-sky">${ICONS.skip}</span>
                <span class="nxtd-row-text">
                  <div class="nxtd-name">Intro / Outro Skip</div>
                  <div class="nxtd-desc">Skip long intros &amp; trailing silence per song</div>
                </span>
              </span>
              <span class="nxtd-badge ${ioOn ? 'is-on' : ''}">${ioLbl}</span>
            </button>
            <button type="button" class="nxtd-row-btn" data-nxtd="queuesnaps">
              <span class="nxtd-row-left">
                <span class="nxtd-ic-box nxtd-ic-violet">${ICONS.history}</span>
                <span class="nxtd-row-text">
                  <div class="nxtd-name">Queue Snapshots &amp; History</div>
                  <div class="nxtd-desc">Save/restore Up Next queues &amp; replay history</div>
                </span>
              </span>
              <span class="nxtd-badge">${qsCount > 0 ? `${qsCount} saved` : 'Save'}</span>
            </button>
            <button type="button" class="nxtd-row-btn" data-nxtd="slowed">
              <span class="nxtd-row-left">
                <span class="nxtd-ic-box nxtd-ic-violet">${ICONS.music}</span>
                <span class="nxtd-row-text">
                  <div class="nxtd-name">Slowed + Reverb</div>
                  <div class="nxtd-desc">Speed, hall reverb &amp; vinyl pitch drop</div>
                </span>
              </span>
              <span class="nxtd-badge ${srOn ? 'is-on' : ''}">${srLbl}</span>
            </button>
            <button type="button" class="nxtd-row-btn" data-nxtd="hw">
              <span class="nxtd-row-left">
                <span class="nxtd-ic-box nxtd-ic-sky">${ICONS.chip}</span>
                <span class="nxtd-row-text">
                  <div class="nxtd-name">Hardware Video Decoding</div>
                  <div class="nxtd-desc">Smooth MKV/HEVC playback on Tecno Spark Go 1</div>
                </span>
              </span>
              <span class="nxtd-badge ${hwOn ? 'is-on' : ''}">${hwOn ? 'HW ON' : 'SW'}</span>
            </button>
            <button type="button" class="nxtd-row-btn" data-nxtd="freemem">
              <span class="nxtd-row-left">
                <span class="nxtd-ic-box nxtd-ic-amber">${ICONS.bolt}</span>
                <span class="nxtd-row-text">
                  <div class="nxtd-name">Free Memory</div>
                  <div class="nxtd-desc">Quickly clear cached views without losing state</div>
                </span>
              </span>
              <span class="nxtd-badge">Clean</span>
            </button>
          </div>
        </div>

        <div>
          <div class="nxtd-sec-label">Library &amp; Insights</div>
          <div class="nxtd-list">
            <button type="button" class="nxtd-row-btn" data-nxtd="smartpl">
              <span class="nxtd-row-left">
                <span class="nxtd-ic-box nxtd-ic-violet">${ICONS.layers}</span>
                <span class="nxtd-row-text">
                  <div class="nxtd-name">Smart Playlists</div>
                  <div class="nxtd-desc">Recently Added, Never Played, Quick Picks &amp; Week Top</div>
                </span>
              </span>
              <span class="nxtd-badge">Auto</span>
            </button>
            <button type="button" class="nxtd-row-btn" data-nxtd="dups">
              <span class="nxtd-row-left">
                <span class="nxtd-ic-box nxtd-ic-pink">${ICONS.clean}</span>
                <span class="nxtd-row-text">
                  <div class="nxtd-name">Duplicate Track Cleaner</div>
                  <div class="nxtd-desc">Scan &amp; remove duplicate songs or videos safely</div>
                </span>
              </span>
              <span class="nxtd-badge">Scan</span>
            </button>
            <button type="button" class="nxtd-row-btn" data-nxtd="tagclean">
              <span class="nxtd-row-left">
                <span class="nxtd-ic-box nxtd-ic-sky">${ICONS.tag}</span>
                <span class="nxtd-row-text">
                  <div class="nxtd-name">Batch Tag &amp; Title Cleaner</div>
                  <div class="nxtd-desc">Strip [Official Video] junk &amp; auto-split Artist/Title</div>
                </span>
              </span>
              <span class="nxtd-badge">Clean</span>
            </button>
            <button type="button" class="nxtd-row-btn" data-nxtd="plshare">
              <span class="nxtd-row-left">
                <span class="nxtd-ic-box nxtd-ic-violet">${ICONS.poster}</span>
                <span class="nxtd-row-text">
                  <div class="nxtd-name">Playlist Poster &amp; .M3U</div>
                  <div class="nxtd-desc">Make shareable poster cards or import/export .m3u</div>
                </span>
              </span>
              <span class="nxtd-badge">PNG/M3U</span>
            </button>
            <button type="button" class="nxtd-row-btn" data-nxtd="storage">
              <span class="nxtd-row-left">
                <span class="nxtd-ic-box nxtd-ic-amber">${ICONS.storage}</span>
                <span class="nxtd-row-text">
                  <div class="nxtd-name">Storage Breakdown</div>
                  <div class="nxtd-desc">Space used by folders &amp; heaviest files</div>
                </span>
              </span>
              <span class="nxtd-badge">Size</span>
            </button>
            <button type="button" class="nxtd-row-btn" data-nxtd="streaks">
              <span class="nxtd-row-left">
                <span class="nxtd-ic-box nxtd-ic-emerald">${ICONS.flame}</span>
                <span class="nxtd-row-text">
                  <div class="nxtd-name">Streaks &amp; Milestones</div>
                  <div class="nxtd-desc">28-day listening heatmap, goals &amp; badges</div>
                </span>
              </span>
              <span class="nxtd-badge">Streak</span>
            </button>
            <button type="button" class="nxtd-row-btn" data-nxtd="moods">
              <span class="nxtd-row-left">
                <span class="nxtd-ic-box nxtd-ic-amber">${ICONS.star}</span>
                <span class="nxtd-row-text">
                  <div class="nxtd-name">Mood Tags &amp; Star Ratings</div>
                  <div class="nxtd-desc">Rate songs 1–5★, add moods &amp; shuffle mixes</div>
                </span>
              </span>
              <span class="nxtd-badge">${mrLbl}</span>
            </button>
            <button type="button" class="nxtd-row-btn" data-nxtd="capsule">
              <span class="nxtd-row-left">
                <span class="nxtd-ic-box nxtd-ic-pink">${ICONS.hourglass}</span>
                <span class="nxtd-row-text">
                  <div class="nxtd-name">Forgotten Favorites &amp; Capsule</div>
                  <div class="nxtd-desc">Rediscover songs you loved weeks ago</div>
                </span>
              </span>
              <span class="nxtd-badge">Past</span>
            </button>
            <button type="button" class="nxtd-row-btn" data-nxtd="comicreader">
              <span class="nxtd-row-left">
                <span class="nxtd-ic-box nxtd-ic-sky">${ICONS.book}</span>
                <span class="nxtd-row-text">
                  <div class="nxtd-name">Comic &amp; Manga Reader</div>
                  <div class="nxtd-desc">.CBZ, .ZIP &amp; .PDF · Webtoon scroll &amp; RTL Manga</div>
                </span>
              </span>
              <span class="nxtd-badge">CBZ/PDF</span>
            </button>
            <button type="button" class="nxtd-row-btn" data-nxtd="imgocr">
              <span class="nxtd-row-left">
                <span class="nxtd-ic-box nxtd-ic-emerald">${ICONS.ocr}</span>
                <span class="nxtd-row-text">
                  <div class="nxtd-name">Image Text Reader (OCR)</div>
                  <div class="nxtd-desc">Scan comic bubbles, photos &amp; screenshots to read aloud</div>
                </span>
              </span>
              <span class="nxtd-badge">OCR</span>
            </button>
            <button type="button" class="nxtd-row-btn" data-nxtd="screenlens">
              <span class="nxtd-row-left">
                <span class="nxtd-ic-box nxtd-ic-sky">${ICONS.lens}</span>
                <span class="nxtd-row-text">
                  <div class="nxtd-name">Magnifying Lens (All Screens)</div>
                  <div class="nxtd-desc">Hold any spot on PDFs, lyrics or lists—or toggle drag mode</div>
                </span>
              </span>
              <span class="nxtd-badge ${actions.isScreenLensOn?.() ? 'is-on' : ''}">${actions.isScreenLensOn?.() ? 'ON' : 'Hold'}</span>
            </button>
            <button type="button" class="nxtd-row-btn" data-nxtd="soty">
              <span class="nxtd-row-left">
                <span class="nxtd-ic-box nxtd-ic-amber">${ICONS.spark}</span>
                <span class="nxtd-row-text">
                  <div class="nxtd-name">Songs of the Year</div>
                  <div class="nxtd-desc">Yearly favorites collection</div>
                </span>
              </span>
            </button>
            <button type="button" class="nxtd-row-btn" data-nxtd="stats">
              <span class="nxtd-row-left">
                <span class="nxtd-ic-box nxtd-ic-emerald">${ICONS.stats}</span>
                <span class="nxtd-row-text">
                  <div class="nxtd-name">Library Stats</div>
                  <div class="nxtd-desc">Storage, formats &amp; top listening stats</div>
                </span>
              </span>
            </button>
            <button type="button" class="nxtd-row-btn" data-nxtd="recap">
              <span class="nxtd-row-left">
                <span class="nxtd-ic-box nxtd-ic-pink">${ICONS.cal}</span>
                <span class="nxtd-row-text">
                  <div class="nxtd-name">Monthly Recap</div>
                  <div class="nxtd-desc">Your monthly audio &amp; video summary</div>
                </span>
              </span>
            </button>
          </div>
        </div>
      </div>
      <div style="padding:10px 14px 12px;border-top:1px solid #202432;background:#11131a;flex-shrink:0;">
        <button type="button" data-nxtd-back style="display:flex;align-items:center;justify-content:center;gap:8px;width:100%;min-height:44px;border-radius:12px;border:1px solid #353b50;background:#1b1f2b;color:#ffffff;font-size:13.5px;font-weight:600;cursor:pointer;">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 12H5"/><polyline points="12 19 5 12 12 5"/></svg>
          <span>Back to Player</span>
        </button>
      </div>
    `;

    sheet.querySelector('[data-nxtd-close]')?.addEventListener('click', closeToolsDrawer);
    sheet.querySelector('[data-nxtd-back]')?.addEventListener('click', closeToolsDrawer);
    const run = (sel: string, fn: () => void, stayOpen = false) => {
      sheet.querySelector(sel)?.addEventListener('click', () => {
        if (!stayOpen) closeToolsDrawer();
        fn();
      });
    };

    run('[data-nxtd="trimmer"]', () => actions.openAudioTrimmer?.());
    run('[data-nxtd="4k"]', () => actions.open4kCapture());
    run('[data-nxtd="gif"]', () => actions.openVideoToGif());
    run('[data-nxtd="mp3"]', () => actions.openVideoToMp3());
    run('[data-nxtd="batch"]', () => actions.openBatchVideoImport());
    run('[data-nxtd="crossfade"]', () => actions.openCrossfadeModal?.());
    run('[data-nxtd="abloop"]', () => actions.openAbBookmarks?.());
    run('[data-nxtd="leveler"]', () => actions.openVolumeLeveler?.());
    run('[data-nxtd="lyrics"]', () => actions.openLyricsStudio?.());
    run('[data-nxtd="smartqueue"]', () => actions.openSmartQueue?.());
    run('[data-nxtd="spatialbal"]', () => actions.openSpatialBalance?.());
    run('[data-nxtd="cybereq"]', () => actions.openCyberEq?.());
    run('[data-nxtd="slowed"]', () => actions.openSlowedReverb());
    run('[data-nxtd="hw"]', () => {
      actions.toggleHwDecode();
      render();
    }, true);
    run('[data-nxtd="freemem"]', () => actions.freeMemory());
    run('[data-nxtd="smartpl"]', () => actions.openSmartPlaylists?.());
    run('[data-nxtd="dups"]', () => actions.openDuplicateCleaner?.());
    run('[data-nxtd="tagclean"]', () => actions.openBatchTagCleaner?.());
    run('[data-nxtd="plshare"]', () => actions.openPlaylistShare?.());
    run('[data-nxtd="storage"]', () => actions.openStorageBreakdown?.());
    run('[data-nxtd="streaks"]', () => actions.openStreaks?.());
    run('[data-nxtd="podcast"]', () => actions.openPodcastMode?.());
    run('[data-nxtd="introoutro"]', () => actions.openIntroOutroSkip?.());
    run('[data-nxtd="queuesnaps"]', () => actions.openQueueSnapshots?.());
    run('[data-nxtd="moods"]', () => actions.openMoodRatings?.());
    run('[data-nxtd="capsule"]', () => actions.openTimeCapsule?.());
    run('[data-nxtd="comicreader"]', () => actions.openComicReader?.());
    run('[data-nxtd="imgocr"]', () => actions.openImageOcr?.());
    run('[data-nxtd="screenlens"]', () => {
      actions.toggleScreenLens?.();
    });
    run('[data-nxtd="soty"]', () => actions.openSongsOfYear());
    run('[data-nxtd="stats"]', () => actions.openLibraryStats());
    run('[data-nxtd="recap"]', () => actions.openMonthlyRecap());
  };

  render();
  document.body.appendChild(backdrop);
}
