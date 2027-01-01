/**
 * Transparent 7-Feature Quick Hub for NEXUS #1
 * Features: Video, Folders, Favorites, Downloads, History, Playlist, Private
 * Visual language: Transparent monochrome frosted dark glass, crisp strokes, zero bright colors.
 */

import {
  clearVideoPlayLog,
  recordVideoPlaySession,
  renderMostPlayedView,
  syncAudioPlayCounts,
} from './nexusMostPlayed';
import { initLineTheme, openLineColorModal } from './nexusLineTheme';
import { initLetterTheme, openLetterColorModal } from './nexusTextTheme';
import {
  ACCENT_SWATCHES,
  applyDiyPreset,
  getDiyTheme,
  initDiyTheme,
  openDiyThemeModal,
  resetDefaultTheme,
  setDiyAccentColor,
} from './nexusDiyTheme';
import { openVideoToMp3Modal } from './nexusVideoToMp3';
import { openVideoToGifModal } from './nexusVideoToGif';
import { close4kCaptureModal, open4kCaptureModal } from './nexus4kCapture';
import { closeToolsDrawer, openToolsDrawer as openToolsDrawerUi } from './nexusToolsDrawer';
import { isNativeMediaSaverAvailable, saveBlobToDevice } from './nexusMediaSaver';
import { openDataSaverModal } from './nexusDataSaver';
import { initNexusFileOpener, requestSetAsMainOpener } from './nexusFileOpener';
import { initPcWorkflow, openPcWorkflowModal } from './nexusPcWorkflow';
import {
  clearAllSavedSongPositions,
  clearMediaProgress,
  formatResumeTimestamp,
  getMediaProgressEntry,
  getSavedResumeSec,
  getSongResumePref,
  getVideoWatchProgress,
  hydrateTrackMetaMap,
  mountSongResumeSettingsCard,
  reloadMediaProgressCache,
  saveMediaProgress,
  setSongResumePref,
  shouldResumeSong,
  type VideoWatchProgress,
} from './nexusMediaProgress';
import {
  addSongsToAlarmQueue,
  addSongsToClock,
  closeAlarmModal,
  getArmedAlarmsCount,
  getClockSongsCount,
  initNexusClock,
  mountAlarmSettingsCard,
  mountClockSettingsCard,
  mountHeaderClock,
  openAlarmModal,
  openClockModal,
  openFullClockScreen,
  reloadClockCache,
} from './nexusClock';
import {
  clearSmartVideoQueue,
  getSmartVideoQueueNext,
  getSmartVideoQueuePrev,
  getSmartVideoQueueStatus,
  isPcSmartPickEnv,
  openSmartPickModal,
  setSmartVideoQueue,
} from './nexusSmartPick';
import {
  addTrackIdToActiveYear,
  closeSongsOfYearModal,
  getSotyActiveYearSummary,
  getSotyTotalCount,
  openSongsOfYearModal,
  reloadSotyCache,
  setSotyBridge,
} from './nexusSongsOfYear';
import {
  getAutoBackupPref,
  mountAutoBackupSettingsCard,
  recordBackupCompleted,
  reloadAutoBackupCache,
  runAutoBackupNow,
  setAutoBackupPref,
  syncAutoBackupHost,
} from './nexusAutoBackup';
import {
  getNativePlaybackState,
  isNativeAudioActive,
  isNativeBackgroundAudioAvailable,
  mountBackgroundPlaybackSettingsCard,
  pauseNativeAudio,
  resumeNativeAudio,
  seekNativeAudio,
  setNativeAudioActive,
  setNativeFavorite,
  setNativePlaybackRate,
  setNativeVolume,
  startNativeTrack,
  stopNativeAudio,
  subscribeNativePlaybackState,
  syncNativeQueue,
} from './nexusBackgroundAudio';
import {
  getBluetoothPlaybackPref,
  initBluetoothPlaybackPrefs,
  mountBluetoothSettingsCard,
  reloadBluetoothPrefCache,
  setBluetoothPlaybackPref,
} from './nexusBluetoothPrefs';
import {
  closeLockScreenOverlay,
  getLockScreenPrefs,
  mountLockScreenSettingsCard,
  openLockScreenPreview,
  openLockScreenSettingsModal,
  reloadLockScreenCache,
  setLockScreenPrefs,
  syncLockScreenHost,
} from './nexusLockScreen';
import {
  getMonthlyRecapData,
  mountMonthlyRecapSettingsCard,
  openMonthlyRecapModal,
  reloadMonthlyRecapCache,
  sendMonthlyRecapNotification,
  syncMonthlyRecapHost,
} from './nexusMonthlyRecap';
import {
  closeLibraryStatsPage,
  mountLibraryStatsSettingsCard,
  openLibraryStatsPage,
  setLibraryStatsProvider,
} from './nexusLibraryStats';
import {
  checkVoicePermission,
  closeLiveCaptionsPanel,
  exportLiveCaptionsSrt,
  getCachedVoicePermission,
  getVoicePermissionLabel,
  isLiveCaptionsActive,
  isLiveCaptionsSupported,
  mountLiveCaptionsModalSection,
  openLiveCaptionsPanel,
  openVoiceAppSettings,
  requestVoicePermission,
  startLiveCaptions,
  stopLiveCaptions,
  toggleLiveCaptions,
} from './nexusLiveCaptions';
import {
  closeVideoBatchModal,
  enqueueVideoBatch,
  getVideoBatchStatus,
  hasOpenVideoBatchModal,
  loadBatchPrefs,
  minimizeOrCloseVideoBatchModal,
  openVideoBatchModal,
  setVideoBatchHost,
  shouldAutoBatchVideoFiles,
  type SingleFileImportResult,
} from './nexusVideoBatchImport';
import {
  getHwVideoDecodeEnabled,
  getSavedVideoDecoderMode,
  mountSettingsTab,
  mountSettingsQuickCard,
  setHwVideoDecodeEnabled,
  setSettingsTabActions,
  triggerAppReload,
} from './nexusSettingsTab';
import {
  applySlowedReverbToAudioElement,
  closeSlowedReverbModal,
  getSlowedReverbState,
  isSlowedReverbEnabled,
  openSlowedReverbModal,
  setSlowedReverbState,
  toggleSlowedReverb,
} from './nexusSlowedReverb';
import {
  closeCyberEqModal,
  getCyberEqLabel,
  getCyberEqState,
  isCyberEqEnabled,
  openCyberEqModal,
  reloadCyberEqCache,
  syncCyberEqAudio,
} from './nexusCyberEq';
import {
  clearVideoManifest,
  closeRemoveAllVideosModal,
  closeUploadToFolderModal,
  loadCustomVideoFolders,
  loadVideoManifest,
  openRemoveAllVideosModal,
  openUploadToFolderModal,
  removeVideoManifestIds,
  saveCustomVideoFolder,
  triggerDirectVideoUploadToFolder,
  upsertVideoManifestRecords,
} from './nexusVideoTools';
import {
  clearAbLoop,
  closeAbBookmarksModal,
  closeCrossfadeModal,
  getAbLoopBadgeText,
  getActiveAbLoopState,
  getCrossfadeLabel,
  getCrossfadePref,
  initPlaybackEnhance,
  isAbLoopActive,
  isCrossfadeOrGaplessActive,
  mountCrossfadeSettingsCard,
  openAbBookmarksModal,
  openCrossfadeModal,
  reloadBookmarksCache,
  reloadCrossfadeCache,
  setAbPointA,
  setAbPointB,
  setCrossfadePref,
} from './nexusPlaybackEnhance';
import {
  closeAudioTrimmerModal,
  openAudioTrimmerModal,
  setAudioTrimmerDeps,
} from './nexusAudioTrimmer';
import {
  closeDuplicateCleanerModal,
  closeSmartPlaylistsModal,
  openDuplicateCleanerModal,
  openSmartPlaylistsModal,
  setSmartLibraryDeps,
} from './nexusSmartLibrary';
import {
  closeVolumeLevelerModal,
  getVolumeLevelerLabel,
  getVolumeLevelerState,
  isVolumeLevelerEnabled,
  mountVolumeLevelerSettingsCard,
  openVolumeLevelerModal,
  reloadVolumeLevelerCache,
  setVolumeLevelerState,
  syncVolumeLevelerAudio,
} from './nexusVolumeLeveler';
import {
  closeLyricsStudioModal,
  openLyricsStudioModal,
  setLyricsStudioDeps,
} from './nexusLyricsStudio';
import {
  closeSmartQueueModal,
  closeStorageBreakdownModal,
  getShortClipLabel,
  getSmartQueueRule,
  isShortClipFilterOn,
  mountSmartQueueSettingsCard,
  openSmartQueueModal,
  openStorageBreakdownModal,
  reloadSmartQueueCache,
  setSmartQueueRule,
  setStorageAndQueueDeps,
  shouldSkipShortTrack,
} from './nexusStorageAndQueue';
import {
  closeSpatialBalanceModal,
  getFocusNoiseState,
  getSpatialBalanceLabel,
  getSpatialBalanceState,
  isSpatialBalanceActive,
  mountSpatialBalanceSettingsCard,
  openSpatialBalanceModal,
  reloadSpatialBalanceCache,
  setFocusNoise,
  setSpatialBalanceState,
  stopFocusNoise,
  syncSpatialBalanceAudio,
} from './nexusSpatialBalance';
import {
  closeBatchTagCleanerModal,
  openBatchTagCleanerModal,
  setBatchTagCleanerDeps,
} from './nexusBatchTagCleaner';
import {
  closePlaylistShareModal,
  openPlaylistShareModal,
  setPlaylistShareDeps,
} from './nexusPlaylistShare';
import {
  closeStreaksModal,
  openStreaksModal,
  setStreaksDeps,
} from './nexusStreaks';
import {
  closePodcastModeModal,
  getPodcastModeLabel,
  getPodcastModePref,
  isPodcastModeOn,
  mountPodcastModeSettingsCard,
  openPodcastModeModal,
  reloadPodcastModeCache,
  setPodcastModeDeps,
  setPodcastModePref,
} from './nexusPodcastMode';
import {
  closeIntroOutroModal,
  getIntroOutroLabel,
  isIntroOutroEnabled,
  openIntroOutroModal,
  reloadIntroOutroCache,
  setIntroOutroDeps,
} from './nexusIntroOutroSkip';
import {
  closeMoodRatingsModal,
  getMoodRatingsLabel,
  openMoodRatingsModal,
  reloadMoodRatingsCache,
  setMoodRatingsDeps,
} from './nexusMoodRatings';
import {
  closeQueueSnapshotsModal,
  getQueueSnapshotsCount,
  openQueueSnapshotsModal,
  setQueueSnapshotsDeps,
} from './nexusQueueSnapshots';
import {
  closeTimeCapsuleModal,
  openTimeCapsuleModal,
  setTimeCapsuleDeps,
} from './nexusTimeCapsule';
import {
  closeComicShelfModal,
  closeComicViewer,
  openComicShelfModal,
  openComicViewer,
  reloadComicCache,
  setComicReaderDeps,
  type ComicEntryLike,
} from './nexusComicReader';
import {
  closeImageOcrModal,
  ocrPdfPage,
  openImageOcrModal,
} from './nexusImageOcr';
import {
  initScreenLens,
  isGlobalLensLatched,
  setScreenLensPower,
  toggleGlobalLensLatched,
} from './nexusScreenLens';

export type HubSectionId =
  | 'video'
  | 'folders'
  | 'favorites'
  | 'downloads'
  | 'history'
  | 'playlist'
  | 'private'
  | 'clock';

export interface HubFileEntry {
  id: string;
  name: string;
  relativePath?: string;
  folderPath?: string;
  size: number;
  lastModified: number;
  mimeType?: string;
  category?: string;
  extension?: string;
  nativeUrl?: string;
  nativePath?: string;
  durationSec?: number;
  file?: File;
}

export interface HubTrackMeta {
  id: string;
  title?: string;
  artist?: string;
  album?: string;
  duration?: number;
  coverUrl?: string;
  isFavorite?: boolean;
  lastPlayedAt?: number;
  playCount?: number;
  isAudiobook?: boolean;
  addedAt?: number;
  importedAt?: number;
}

export interface HubVideoMeta {
  id: string;
  videoWidth?: number;
  videoHeight?: number;
  duration?: number;
  coverUrl?: string;
}

export interface HubPdfState {
  id: string;
  starred?: boolean;
  lastOpenedAt?: number;
  lastLeftAt?: number;
  currentPage?: number;
  totalPages?: number;
}

export interface HubPlaylist {
  id: string;
  name: string;
  trackIds: string[];
  createdAt?: number;
  isSmart?: boolean;
  smartRule?: { groupBy: string; value: string };
}

export interface HubAppSnapshot {
  allEntries: HubFileEntry[];
  audioEntries: HubFileEntry[];
  videoEntries: HubFileEntry[];
  pdfEntries: HubFileEntry[];
  folders: string[];
  trackMetaMap: Record<string, HubTrackMeta>;
  videoMetaMap: Record<string, HubVideoMeta>;
  pdfStates: Record<string, HubPdfState>;
  playlists: HubPlaylist[];
  gestureLockEnabled: boolean;
  lockSensitiveFolders: boolean;
  lockedFolderPaths: string[];
  isSecurityUnlocked: boolean;
  activeWorkspace: string;
  wallpaperActive?: boolean;
  setWorkspace: (ws: string) => void;
  playAudioTrack: (id: string, queueIds?: string[]) => void;
  toggleSongFavorite: (id: string) => void;
  openPdf: (entry: HubFileEntry) => void;
  togglePdfStar: (id: string) => void;
  createPlaylist: (name: string) => void;
  createPlaylistWithTracks: (name: string, trackIds: string[]) => void;
  addTrackToPlaylist: (playlistId: string, trackId: string) => void;
  removeTrackFromPlaylist: (playlistId: string, trackId: string) => void;
  reorderPlaylistTracks?: (playlistId: string, trackIds: string[]) => void;
  deletePlaylist: (playlistId: string) => void;
  clearRecentlyPlayed: () => void;
  openGestureSecurity: () => void;
  requestUnlockFolder: (title: string, subtitle: string, onSuccess: () => void) => void;
  toggleFolderSensitive: (folderPath: string) => void;
  lockNow: () => void;
  openPermissions: () => void;
  uploadToFolder: (folderPath: string, files: FileList, opts?: { allowVideos?: boolean; __nxSkipBatch?: boolean }) => void;
  importVideoBatchChunk?: (files: File[], folderPath: string) => Promise<SingleFileImportResult>;
  createFolder: (parentPath: string, name: string) => void;
  getVideoFile?: (entry: HubFileEntry) => Promise<File | Blob | null>;
  injectAndOpenEntry?: (entry: HubFileEntry) => void;
  onExportStandaloneHtml?: () => void;
  onExportBackup?: () => void;
  onImportBackupFile?: (file: File) => void;
  openFolderPicker?: () => void;
  deleteEntries?: (entries: HubFileEntry[]) => Promise<void> | void;
  removeAllUploadedVideos?: () => Promise<number>;
  showToast: (msg: string) => void;
}

export interface HubDeControls {
  activeTab: string;
  setTab: (tab: string) => void;
  openVideo: (entry: HubFileEntry) => void;
  openFolder?: (folderPath: string) => void;
}

export interface HubEdControls {
  openFolder: (folderPath: string) => void;
  setFilter: (filter: string) => void;
  openVideo: (entry: HubFileEntry) => void;
}

interface VideoHistoryRecord {
  id: string;
  name: string;
  folderPath: string;
  relativePath: string;
  playedAt: number;
  positionSec: number;
  durationSec: number;
}

interface VideoFavoriteMeta {
  id: string;
  altKey: string;
  name: string;
  size: number;
  folderPath?: string;
  addedAt: number;
}

const VIDEO_FAVS_KEY = 'nexus_video_favorites_v1';
const VIDEO_FAVS_META_KEY = 'nexus_video_favorites_meta_v1';
const VIDEO_HISTORY_KEY = 'nexus_video_history_v1';
const COLLAPSED_KEY = 'nexus_quick_hub_collapsed_v1';

const SECTIONS: Array<{ id: HubSectionId; label: string }> = [
  { id: 'video', label: 'Video' },
  { id: 'folders', label: 'Folders' },
  { id: 'favorites', label: 'Favorites' },
  { id: 'downloads', label: 'Downloads' },
  { id: 'history', label: 'History' },
  { id: 'playlist', label: 'Playlist' },
  { id: 'private', label: 'Private' },
  { id: 'clock', label: 'Alarms' },
];

let appState: HubAppSnapshot | null = null;
let deControls: HubDeControls | null = null;
let edControls: HubEdControls | null = null;
let pendingVideoEntry: HubFileEntry | null = null;
let pendingAudioMatch: { id: string; name: string; size: number } | null = null;
let pendingEdFolder: { path: string; filter?: string } | null = null;

let activeModalSection: HubSectionId | null = null;
let modalSearchQuery = '';
let showPageSearch = false;
let modalSubFilter = 'all';
let expandedPlaylistId: string | null = null;
let showNewPlaylistForm = false;
let selectedNewPlaylistTracks = new Set<string>();
let newPlaylistFilterQuery = '';
let addSongsPlaylistId: string | null = null;
let selectedAddSongsTracks = new Set<string>();
let addSongsFilterQuery = '';
let pendingExpandPlaylistName: string | null = null;
let dragTrackState: { playlistId: string; trackId: string } | null = null;
let showNewFolderForm = false;
let activeHubFolderPath: string | null = null;
let hubFolderSort: 'numeric' | 'alpha' | 'dateAdded' = 'numeric';
let hubFolderSortDir: 'asc' | 'desc' = 'asc';

let modalRootEl: HTMLDivElement | null = null;
const mountedTileHosts = new Set<HTMLElement>();
const favChangeListeners = new Set<() => void>();
let lastHistoryRecordAt = 0;
let lastHistoryId = '';
let lastHistoryPos = -1;
let lastVideoPlaySessionId = '';
let lastVideoPlayMaxPos = 0;
let historyPersistTimer: number | null = null;
let lastStateSignature = '';

function loadJsonSet(key: string): Set<string> {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? new Set(parsed.map(String)) : new Set();
  } catch {
    return new Set();
  }
}

function saveJsonSet(key: string, set: Set<string>): void {
  try {
    localStorage.setItem(key, JSON.stringify(Array.from(set)));
  } catch {
    // ignore storage errors
  }
}

function loadVideoHistory(): VideoHistoryRecord[] {
  try {
    const raw = localStorage.getItem(VIDEO_HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveVideoHistory(items: VideoHistoryRecord[], defer = false): void {
  const flush = () => {
    try {
      localStorage.setItem(VIDEO_HISTORY_KEY, JSON.stringify(items.slice(0, 200)));
    } catch {
      // ignore storage errors
    }
  };
  if (!defer) {
    if (historyPersistTimer !== null) {
      window.clearTimeout(historyPersistTimer);
      historyPersistTimer = null;
    }
    flush();
    return;
  }
  if (historyPersistTimer !== null) {
    window.clearTimeout(historyPersistTimer);
  }
  historyPersistTimer = window.setTimeout(() => {
    historyPersistTimer = null;
    flush();
  }, 600);
}

function isHubCollapsed(): boolean {
  try {
    return localStorage.getItem(COLLAPSED_KEY) === '1';
  } catch {
    return false;
  }
}

function setHubCollapsed(val: boolean): void {
  try {
    localStorage.setItem(COLLAPSED_KEY, val ? '1' : '0');
  } catch {
    // ignore
  }
}

function makeVideoAltKey(name?: string, size?: number): string {
  const cleanName = (name || '').trim().toLowerCase();
  if (!cleanName) return '';
  const cleanSize = Number.isFinite(size) && (size as number) > 0 ? Math.floor(size as number) : 0;
  return `video:${cleanName}:${cleanSize}`;
}

function loadVideoFavsMeta(): Record<string, VideoFavoriteMeta> {
  try {
    const raw = localStorage.getItem(VIDEO_FAVS_META_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, VideoFavoriteMeta> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, any>)) {
      if (!v || typeof v !== 'object') continue;
      const name = typeof v.name === 'string' ? v.name : '';
      const size = typeof v.size === 'number' && Number.isFinite(v.size) && v.size > 0 ? Math.floor(v.size) : 0;
      const altKey = typeof v.altKey === 'string' && v.altKey ? v.altKey.toLowerCase() : makeVideoAltKey(name, size);
      out[k] = {
        id: typeof v.id === 'string' && v.id ? v.id : k,
        altKey,
        name,
        size,
        folderPath: typeof v.folderPath === 'string' ? normalizeFolderPath(v.folderPath) : undefined,
        addedAt: typeof v.addedAt === 'number' && Number.isFinite(v.addedAt) ? v.addedAt : 0,
      };
    }
    return out;
  } catch {
    return {};
  }
}

function saveVideoFavsMeta(meta: Record<string, VideoFavoriteMeta>): void {
  try {
    localStorage.setItem(VIDEO_FAVS_META_KEY, JSON.stringify(meta));
  } catch {
    // ignore storage errors
  }
}

let videoFavorites = loadJsonSet(VIDEO_FAVS_KEY);
let videoFavoritesMeta = loadVideoFavsMeta();
let videoHistory = loadVideoHistory();

function findVideoEntryById(id: string): HubFileEntry | null {
  if (!appState || !id) return null;
  for (const e of appState.videoEntries) if (e.id === id) return e;
  for (const e of appState.allEntries) if (e.id === id && e.category === 'video') return e;
  return null;
}

function getFavoriteMatchIndexes(): {
  exactAltKeys: Set<string>;
  nameOnlyKeys: Set<string>;
} {
  const exactAltKeys = new Set<string>();
  const nameOnlyKeys = new Set<string>();
  for (const favId of videoFavorites) {
    const meta = videoFavoritesMeta[favId];
    if (meta?.name) {
      const cleanName = meta.name.trim().toLowerCase();
      if (meta.size > 0) exactAltKeys.add(makeVideoAltKey(meta.name, meta.size));
      else if (cleanName) nameOnlyKeys.add(cleanName);
    } else if (meta?.altKey) {
      exactAltKeys.add(meta.altKey.toLowerCase());
    }
  }
  for (const vh of videoHistory) {
    if (!videoFavorites.has(vh.id)) continue;
    const cleanName = (vh.name || '').trim().toLowerCase();
    if (cleanName && !videoFavoritesMeta[vh.id]) {
      nameOnlyKeys.add(cleanName);
    }
  }
  return { exactAltKeys, nameOnlyKeys };
}

function isVideoFavoriteEntry(entry: HubFileEntry | null | undefined): boolean {
  if (!entry || !entry.id) return false;
  if (videoFavorites.has(entry.id)) return true;
  const { exactAltKeys, nameOnlyKeys } = getFavoriteMatchIndexes();
  if (exactAltKeys.size === 0 && nameOnlyKeys.size === 0) return false;
  const entryAlt = makeVideoAltKey(entry.name, entry.size);
  if (entryAlt && exactAltKeys.has(entryAlt)) return true;
  const entryName = (entry.name || '').trim().toLowerCase();
  if (entryName && nameOnlyKeys.has(entryName)) return true;
  return false;
}

function backfillVideoFavoriteMetaFromHistoryAndLoaded(): boolean {
  let changed = false;
  const now = Date.now();
  const histById = new Map<string, VideoHistoryRecord>();
  for (const vh of videoHistory) if (vh?.id && !histById.has(vh.id)) histById.set(vh.id, vh);
  for (const favId of videoFavorites) {
    const cur = videoFavoritesMeta[favId];
    if (cur?.name && cur.size > 0) continue;
    const live = findVideoEntryById(favId);
    if (live) {
      videoFavoritesMeta[favId] = {
        id: live.id,
        altKey: makeVideoAltKey(live.name, live.size),
        name: live.name,
        size: live.size > 0 ? Math.floor(live.size) : 0,
        folderPath: normalizeFolderPath(live.folderPath),
        addedAt: cur?.addedAt || now,
      };
      changed = true;
      continue;
    }
    if (!cur?.name) {
      const vh = histById.get(favId);
      if (vh?.name) {
        videoFavoritesMeta[favId] = {
          id: favId,
          altKey: makeVideoAltKey(vh.name, 0),
          name: vh.name,
          size: 0,
          folderPath: normalizeFolderPath(vh.folderPath),
          addedAt: cur?.addedAt || vh.playedAt || now,
        };
        changed = true;
      }
    }
  }
  if (changed) saveVideoFavsMeta(videoFavoritesMeta);
  return changed;
}

function hydrateVideoFavoritesFromManifest(manifest: unknown): void {
  if (!Array.isArray(manifest)) return;
  videoFavorites = loadJsonSet(VIDEO_FAVS_KEY);
  videoFavoritesMeta = loadVideoFavsMeta();
  let changed = false;
  const now = Date.now();
  for (const raw of manifest) {
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as Partial<HubFileEntry>;
    const id = typeof item.id === 'string' ? item.id : '';
    const name = typeof item.name === 'string' ? item.name : '';
    if (!id || !name || !videoFavorites.has(id)) continue;
    const cur = videoFavoritesMeta[id];
    const size = typeof item.size === 'number' && Number.isFinite(item.size) && item.size > 0 ? Math.floor(item.size) : 0;
    if (cur?.name && cur.size > 0) continue;
    videoFavoritesMeta[id] = {
      id,
      altKey: makeVideoAltKey(name, size),
      name,
      size,
      folderPath: normalizeFolderPath(item.folderPath),
      addedAt: cur?.addedAt || now,
    };
    changed = true;
  }
  if (changed) saveVideoFavsMeta(videoFavoritesMeta);
}

backfillVideoFavoriteMetaFromHistoryAndLoaded();

function normalizeFolderPath(p?: string): string {
  const clean = (p || '').replace(/^\/+|\/+$/g, '');
  if (!clean || clean === 'Internal Storage') return '';
  if (clean.startsWith('Internal Storage/')) return clean.slice(17);
  return clean;
}

function isEntryInLockedFolders(entry: HubFileEntry, lockedPaths: string[]): boolean {
  if (!lockedPaths.length) return false;
  const fp = normalizeFolderPath(entry.folderPath);
  const rp = normalizeFolderPath(entry.relativePath);
  for (const locked of lockedPaths) {
    const norm = normalizeFolderPath(locked);
    if (!norm) continue;
    if (fp === norm || fp.startsWith(norm + '/') || rp.startsWith(norm + '/')) {
      return true;
    }
  }
  return false;
}

function isFolderLocked(folderPath: string, lockedPaths: string[]): boolean {
  const normFolder = normalizeFolderPath(folderPath);
  if (!normFolder) return false;
  for (const locked of lockedPaths) {
    const norm = normalizeFolderPath(locked);
    if (!norm) continue;
    if (normFolder === norm || normFolder.startsWith(norm + '/')) return true;
  }
  return false;
}

function hubTitleKey(name: string, category?: string): string {
  const base = String(name || '')
    .trim()
    .replace(/\.[a-zA-Z0-9]{1,8}$/, '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
  return `${category || 'other'}:${base}`;
}

function hasHubPlayableSource(e: HubFileEntry): boolean {
  const rec = e as HubFileEntry & { opfsName?: string; handle?: unknown };
  return !!(rec.nativeUrl || rec.nativePath || rec.file || rec.opfsName || rec.handle);
}

function getAllUniqueFiles(): HubFileEntry[] {
  if (!appState) return [];
  const map = new Map<string, HubFileEntry>();
  const byTitle = new Map<string, string>();
  const add = (e: HubFileEntry) => {
    if (!e || !e.id) return;
    if (map.has(e.id)) return;
    const tk = hubTitleKey(e.name, e.category);
    const prevId = byTitle.get(tk);
    if (prevId) {
      const prev = map.get(prevId);
      if (prev && !hasHubPlayableSource(prev) && hasHubPlayableSource(e)) {
        map.delete(prevId);
      } else {
        return;
      }
    }
    map.set(e.id, e);
    byTitle.set(tk, e.id);
  };
  for (const e of appState.allEntries) add(e);
  for (const e of appState.videoEntries) add(e);
  for (const e of appState.audioEntries) add(e);
  for (const e of appState.pdfEntries) add(e);
  return Array.from(map.values());
}

function getVisibleFiles(): HubFileEntry[] {
  const all = getAllUniqueFiles();
  if (!appState) return all;
  const shouldHide =
    appState.gestureLockEnabled &&
    appState.lockSensitiveFolders &&
    !appState.isSecurityUnlocked &&
    appState.lockedFolderPaths.length > 0;
  if (!shouldHide) return all;
  return all.filter((e) => !isEntryInLockedFolders(e, appState!.lockedFolderPaths));
}

function isDownloadFile(entry: HubFileEntry): boolean {
  const target = `${entry.folderPath || ''}/${entry.relativePath || ''}`;
  return /(^|\/)downloads?(\/|$)/i.test(target);
}

function getVideoEntriesVisible(): HubFileEntry[] {
  if (!appState) return [];
  const map = new Map<string, HubFileEntry>();
  const byTitle = new Map<string, string>();
  const shouldHide =
    appState.gestureLockEnabled &&
    appState.lockSensitiveFolders &&
    !appState.isSecurityUnlocked &&
    appState.lockedFolderPaths.length > 0;
  const add = (e: HubFileEntry) => {
    if (!e || !e.id) return;
    if (shouldHide && isEntryInLockedFolders(e, appState!.lockedFolderPaths)) return;
    if (map.has(e.id)) return;
    const tk = hubTitleKey(e.name, 'video');
    const prevId = byTitle.get(tk);
    if (prevId) {
      const prev = map.get(prevId);
      if (prev && !hasHubPlayableSource(prev) && hasHubPlayableSource(e)) {
        map.delete(prevId);
      } else {
        return;
      }
    }
    map.set(e.id, e);
    byTitle.set(tk, e.id);
  };
  for (const e of appState.videoEntries) add(e);
  for (const e of appState.allEntries) {
    if (e.category === 'video') add(e);
  }
  return Array.from(map.values());
}

function getUniqueFolderList(): Array<{
  path: string;
  name: string;
  count: number;
  videoCount: number;
  audioCount: number;
  locked: boolean;
}> {
  if (!appState) return [];
  const visible = getVisibleFiles();
  const counts = new Map<string, { total: number; video: number; audio: number }>();
  const addFolder = (rawPath: string) => {
    const p = normalizeFolderPath(rawPath);
    if (!p) return;
    if (!counts.has(p)) counts.set(p, { total: 0, video: 0, audio: 0 });
  };
  for (const f of appState.folders) addFolder(f);
  try {
    for (const cf of loadCustomVideoFolders()) addFolder(cf);
  } catch {
    // ignore
  }
  for (const e of visible) {
    const p = normalizeFolderPath(e.folderPath);
    if (!p) continue;
    addFolder(p);
    const cur = counts.get(p)!;
    cur.total += 1;
    if (e.category === 'video') cur.video += 1;
    if (e.category === 'audio') cur.audio += 1;
  }
  const lockedPaths = appState.lockedFolderPaths || [];
  const hideLockedFolders =
    appState.gestureLockEnabled && appState.lockSensitiveFolders && !appState.isSecurityUnlocked;

  const out: Array<{
    path: string;
    name: string;
    count: number;
    videoCount: number;
    audioCount: number;
    locked: boolean;
  }> = [];

  for (const [p, stat] of counts.entries()) {
    const locked = isFolderLocked(p, lockedPaths);
    if (locked && hideLockedFolders && stat.total === 0) {
      // still show locked folder entry as locked so user can unlock or see count
    }
    const parts = p.split('/');
    out.push({
      path: p,
      name: parts[parts.length - 1] || p,
      count: stat.total,
      videoCount: stat.video,
      audioCount: stat.audio,
      locked,
    });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
}

function makeSongFavKey(title?: string, artist?: string): string {
  const t = (title || '').trim().toLowerCase();
  if (!t) return '';
  const rawA = (artist || '').trim().toLowerCase();
  const a = rawA === '<unknown>' || rawA === 'unknown' ? '' : rawA;
  return `${t}|${a}`;
}

function getFavoriteItems(): Array<{
  kind: 'audio' | 'video' | 'pdf';
  entry: HubFileEntry;
  title: string;
  subtitle: string;
  missingFile?: boolean;
  favSourceId?: string;
}> {
  if (!appState) return [];
  const visible = getVisibleFiles();
  const items: Array<{
    kind: 'audio' | 'video' | 'pdf';
    entry: HubFileEntry;
    title: string;
    subtitle: string;
    missingFile?: boolean;
    favSourceId?: string;
  }> = [];
  const seen = new Set<string>();
  const matchedFavAltKeys = new Set<string>();
  const matchedFavNames = new Set<string>();
  const matchedFavIds = new Set<string>();

  // Index favorite trackMeta entries so songs with changed IDs (e.g. phone vs PC) still match
  const favSongMetaByKey = new Map<string, { id: string; meta: HubTrackMeta }>();
  const favSongMetaByTitle = new Map<string, { id: string; meta: HubTrackMeta }>();
  const matchedSongFavIds = new Set<string>();
  const matchedSongFavKeys = new Set<string>();
  for (const [id, tm] of Object.entries(appState.trackMetaMap)) {
    if (!tm?.isFavorite) continue;
    const key = makeSongFavKey(tm.title, tm.artist);
    if (key && !favSongMetaByKey.has(key)) {
      favSongMetaByKey.set(key, { id: tm.id || id, meta: tm });
    }
    const titleKey = (tm.title || '').trim().toLowerCase();
    if (titleKey && !favSongMetaByTitle.has(titleKey)) {
      favSongMetaByTitle.set(titleKey, { id: tm.id || id, meta: tm });
    }
  }

  for (const e of visible) {
    if (seen.has(e.id)) continue;
    if (e.category === 'video' && isVideoFavoriteEntry(e)) {
      seen.add(e.id);
      matchedFavIds.add(e.id);
      const eAlt = makeVideoAltKey(e.name, e.size);
      if (eAlt) matchedFavAltKeys.add(eAlt);
      const eName = (e.name || '').trim().toLowerCase();
      if (eName) matchedFavNames.add(eName);
      const vm = appState.videoMetaMap[e.id];
      const dur = vm?.duration ? formatDuration(vm.duration) : '';
      items.push({
        kind: 'video',
        entry: e,
        title: stripExt(e.name),
        subtitle: ['Video', dur, formatBytes(e.size)].filter(Boolean).join(' · '),
      });
    } else if (e.category === 'audio') {
      const tm = appState.trackMetaMap[e.id];
      const exactFav = Boolean(tm?.isFavorite);
      const entryTitle = tm?.title || stripExt(e.name);
      const entryKey = makeSongFavKey(entryTitle, tm?.artist);
      const entryTitleKey = entryTitle.trim().toLowerCase();
      const rawArtist = (tm?.artist || '').trim().toLowerCase();
      const hasKnownArtist = Boolean(rawArtist && rawArtist !== '<unknown>' && rawArtist !== 'unknown');
      const fallbackMatch =
        !exactFav && entryKey
          ? favSongMetaByKey.get(entryKey) || (!hasKnownArtist ? favSongMetaByTitle.get(entryTitleKey) : undefined)
          : undefined;
      if (!exactFav && !fallbackMatch) continue;
      const sourceTm = exactFav ? tm : fallbackMatch!.meta;
      const sourceId = exactFav ? e.id : fallbackMatch!.id;
      seen.add(e.id);
      matchedSongFavIds.add(e.id);
      matchedSongFavIds.add(sourceId);
      const sourceKey = makeSongFavKey(sourceTm?.title, sourceTm?.artist);
      if (entryKey) matchedSongFavKeys.add(entryKey);
      if (sourceKey) matchedSongFavKeys.add(sourceKey);
      items.push({
        kind: 'audio',
        entry: e,
        title: sourceTm?.title || entryTitle,
        subtitle: ['Audio', sourceTm?.artist && sourceTm.artist !== '<unknown>' ? sourceTm.artist : '', sourceTm?.duration ? formatDuration(sourceTm.duration) : '']
          .filter(Boolean)
          .join(' · '),
        favSourceId: sourceId,
      });
    } else if (e.category === 'pdf' && appState.pdfStates[e.id]?.starred) {
      seen.add(e.id);
      items.push({
        kind: 'pdf',
        entry: e,
        title: stripExt(e.name),
        subtitle: ['PDF', formatBytes(e.size)].filter(Boolean).join(' · '),
      });
    }
  }

  // Also show liked songs restored from a backup whose files haven't been re-added yet
  for (const [id, tm] of Object.entries(appState.trackMetaMap)) {
    if (!tm?.isFavorite) continue;
    const favId = tm.id || id;
    if (matchedSongFavIds.has(favId) || matchedSongFavIds.has(id)) continue;
    const key = makeSongFavKey(tm.title, tm.artist);
    if (key && matchedSongFavKeys.has(key)) continue;
    matchedSongFavIds.add(favId);
    if (key) matchedSongFavKeys.add(key);
    const title = tm.title || 'Saved Song';
    const placeholder: HubFileEntry = {
      id: favId,
      name: title,
      relativePath: title,
      folderPath: '',
      size: 0,
      lastModified: tm.addedAt || tm.lastPlayedAt || 0,
      mimeType: 'audio/*',
      category: 'audio',
      extension: 'mp3',
    };
    items.push({
      kind: 'audio',
      entry: placeholder,
      title,
      subtitle: ['Audio', tm.artist && tm.artist !== '<unknown>' ? tm.artist : '', tm.duration ? formatDuration(tm.duration) : '', 'Re-add file to play']
        .filter(Boolean)
        .join(' · '),
      missingFile: true,
      favSourceId: favId,
    });
  }

  // Also show liked videos restored from a backup whose files haven't been re-added yet
  const histById = new Map<string, VideoHistoryRecord>();
  for (const vh of videoHistory) if (vh?.id && !histById.has(vh.id)) histById.set(vh.id, vh);
  for (const favId of videoFavorites) {
    if (matchedFavIds.has(favId)) continue;
    const meta = videoFavoritesMeta[favId];
    const vh = histById.get(favId);
    const name = meta?.name || vh?.name || '';
    if (!name) continue;
    const size = meta?.size || 0;
    const altKey = makeVideoAltKey(name, size);
    const cleanName = name.trim().toLowerCase();
    if (size > 0 && altKey && matchedFavAltKeys.has(altKey)) continue;
    if (size === 0 && cleanName && matchedFavNames.has(cleanName)) continue;
    if (matchedFavAltKeys.has(altKey || '') || (cleanName && matchedFavNames.has(cleanName) && size === 0)) continue;
    matchedFavIds.add(favId);
    if (size > 0 && altKey) matchedFavAltKeys.add(altKey);
    if (cleanName) matchedFavNames.add(cleanName);
    const folderPath = meta?.folderPath || vh?.folderPath || '';
    const ext = (name.split('.').pop() || 'mp4').toLowerCase();
    const placeholder: HubFileEntry = {
      id: favId,
      name,
      relativePath: folderPath ? `${folderPath}/${name}` : name,
      folderPath,
      size,
      lastModified: meta?.addedAt || vh?.playedAt || 0,
      mimeType: 'video/*',
      category: 'video',
      extension: ext,
    };
    items.push({
      kind: 'video',
      entry: placeholder,
      title: stripExt(name),
      subtitle: ['Video', size > 0 ? formatBytes(size) : '', 'Re-add file to play'].filter(Boolean).join(' · '),
      missingFile: true,
    });
  }
  return items;
}

function getHistoryItems(): Array<{
  kind: 'video' | 'audio' | 'pdf';
  id: string;
  entry: HubFileEntry | null;
  title: string;
  subtitle: string;
  playedAt: number;
}> {
  if (!appState) return [];
  const visible = getVisibleFiles();
  const byId = new Map<string, HubFileEntry>(visible.map((e) => [e.id, e]));
  const shouldHide =
    appState.gestureLockEnabled &&
    appState.lockSensitiveFolders &&
    !appState.isSecurityUnlocked &&
    appState.lockedFolderPaths.length > 0;

  const list: Array<{
    kind: 'video' | 'audio' | 'pdf';
    id: string;
    entry: HubFileEntry | null;
    title: string;
    subtitle: string;
    playedAt: number;
  }> = [];
  const seen = new Set<string>();

  for (const vh of videoHistory) {
    if (seen.has(vh.id)) continue;
    const entry = byId.get(vh.id) || null;
    if (!entry) continue;
    if (shouldHide && isEntryInLockedFolders(entry, appState.lockedFolderPaths)) continue;
    seen.add(vh.id);
    const pos = vh.positionSec > 1 ? formatDuration(vh.positionSec) : '';
    const dur = vh.durationSec > 1 ? formatDuration(vh.durationSec) : '';
    const prog = pos && dur ? `${pos} / ${dur}` : dur || pos;
    list.push({
      kind: 'video',
      id: vh.id,
      entry,
      title: stripExt(entry.name),
      subtitle: ['Video', prog, formatRelTime(vh.playedAt)].filter(Boolean).join(' · '),
      playedAt: vh.playedAt,
    });
  }

  for (const e of visible) {
    if (seen.has(e.id)) continue;
    if (e.category === 'audio') {
      const tm = appState.trackMetaMap[e.id];
      const ts = tm?.lastPlayedAt || 0;
      if (ts > 0) {
        seen.add(e.id);
        list.push({
          kind: 'audio',
          id: e.id,
          entry: e,
          title: tm?.title || stripExt(e.name),
          subtitle: ['Audio', tm?.artist && tm.artist !== '<unknown>' ? tm.artist : '', formatRelTime(ts)]
            .filter(Boolean)
            .join(' · '),
          playedAt: ts,
        });
      }
    } else if (e.category === 'pdf') {
      const ps = appState.pdfStates[e.id];
      const ts = Math.max(ps?.lastLeftAt || 0, ps?.lastOpenedAt || 0);
      if (ts > 0) {
        seen.add(e.id);
        const page = ps?.currentPage && ps.currentPage > 0 ? `p.${ps.currentPage}` : '';
        list.push({
          kind: 'pdf',
          id: e.id,
          entry: e,
          title: stripExt(e.name),
          subtitle: ['PDF', page, formatRelTime(ts)].filter(Boolean).join(' · '),
          playedAt: ts,
        });
      }
    }
  }

  return list.sort((a, b) => b.playedAt - a.playedAt);
}

function getPrivateFiles(): HubFileEntry[] {
  if (!appState || !appState.lockedFolderPaths.length) return [];
  return getAllUniqueFiles().filter((e) => isEntryInLockedFolders(e, appState!.lockedFolderPaths));
}

function computeCounts(): Record<HubSectionId, number> {
  const videos = getVideoEntriesVisible();
  const folders = getUniqueFolderList();
  const favs = getFavoriteItems();
  const downloads = getVisibleFiles().filter(isDownloadFile);
  const history = getHistoryItems();
  const playlists = appState?.playlists || [];
  const privFiles = getPrivateFiles();
  const privCount = privFiles.length > 0 ? privFiles.length : (appState?.lockedFolderPaths?.length || 0);

  return {
    video: videos.length,
    folders: folders.length,
    favorites: favs.length,
    downloads: downloads.length,
    history: history.length,
    playlist: playlists.length,
    private: privCount,
    clock: getArmedAlarmsCount(),
  };
}

function stripExt(name: string): string {
  return name.replace(/\.[^.]+$/, '');
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1048576) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1073741824) return `${(bytes / 1048576).toFixed(1)} MB`;
  return `${(bytes / 1073741824).toFixed(2)} GB`;
}

function formatDuration(sec?: number): string {
  if (!sec || !Number.isFinite(sec) || sec <= 0) return '';
  const total = Math.floor(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function formatRelTime(ts: number): string {
  if (!ts || ts <= 0) return '';
  const diff = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diff < 60) return 'Just now';
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  if (diff < 604800) return `${Math.floor(diff / 86400)}d ago`;
  try {
    return new Date(ts).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  } catch {
    return '';
  }
}

function svgIcon(id: HubSectionId | 'heart' | 'heart-filled' | 'close' | 'back' | 'plus' | 'plus-circle' | 'trash' | 'play' | 'lock' | 'unlock' | 'search' | 'upload' | 'chevron-down' | 'chevron-up' | 'arrow-up-down' | 'grip' | 'file' | 'audio' | 'pdf', size = 20): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', id === 'heart-filled' ? 'currentColor' : 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.8');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');

  const add = (tag: string, attrs: Record<string, string>) => {
    const el = document.createElementNS(ns, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    svg.appendChild(el);
  };

  switch (id) {
    case 'video':
    case 'play':
      add('polygon', { points: '6 4 20 12 6 20 6 4' });
      break;
    case 'folders':
      add('path', { d: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z' });
      break;
    case 'favorites':
    case 'heart':
    case 'heart-filled':
      add('path', { d: 'M19.5 12.572l-7.5 7.428l-7.5 -7.428a5 5 0 1 1 7.5 -6.566a5 5 0 1 1 7.5 6.572' });
      break;
    case 'downloads':
    case 'upload':
      add('path', { d: 'M12 3v12' });
      add('path', { d: id === 'upload' ? 'M17 8l-5-5-5 5' : 'M7 10l5 5 5-5' });
      add('path', { d: 'M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2' });
      break;
    case 'history':
      add('path', { d: 'M3 12a9 9 0 1 0 3-6.7L3 8' });
      add('path', { d: 'M3 3v5h5' });
      add('path', { d: 'M12 7v5l3 2' });
      break;
    case 'playlist':
      add('path', { d: 'M3 6h13' });
      add('path', { d: 'M3 12h13' });
      add('path', { d: 'M3 18h9' });
      add('polygon', { points: '17 15 22 18 17 21 17 15' });
      break;
    case 'private':
      add('path', { d: 'M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94' });
      add('path', { d: 'M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19' });
      add('path', { d: 'M14.12 14.12a3 3 0 1 1-4.24-4.24' });
      add('line', { x1: '2', y1: '2', x2: '22', y2: '22' });
      break;
    case 'clock':
      add('path', { d: 'M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9' });
      add('path', { d: 'M13.73 21a2 2 0 0 1-3.46 0' });
      break;
    case 'close':
      add('line', { x1: '18', y1: '6', x2: '6', y2: '18' });
      add('line', { x1: '6', y1: '6', x2: '18', y2: '18' });
      break;
    case 'back':
      add('polyline', { points: '15 18 9 12 15 6' });
      break;
    case 'plus':
      add('line', { x1: '12', y1: '5', x2: '12', y2: '19' });
      add('line', { x1: '5', y1: '12', x2: '19', y2: '12' });
      break;
    case 'plus-circle':
      add('circle', { cx: '12', cy: '12', r: '9' });
      add('line', { x1: '12', y1: '8', x2: '12', y2: '16' });
      add('line', { x1: '8', y1: '12', x2: '16', y2: '12' });
      break;
    case 'trash':
      add('path', { d: 'M3 6h18' });
      add('path', { d: 'M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2' });
      add('path', { d: 'M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6' });
      break;
    case 'lock':
      add('rect', { x: '4', y: '11', width: '16', height: '10', rx: '2' });
      add('path', { d: 'M8 11V7a4 4 0 0 1 8 0v4' });
      break;
    case 'unlock':
      add('rect', { x: '4', y: '11', width: '16', height: '10', rx: '2' });
      add('path', { d: 'M8 11V7a4 4 0 0 1 7.6-1.7' });
      break;
    case 'search':
      add('circle', { cx: '11', cy: '11', r: '7' });
      add('line', { x1: '21', y1: '21', x2: '16.65', y2: '16.65' });
      break;
    case 'chevron-down':
      add('polyline', { points: '6 9 12 15 18 9' });
      break;
    case 'chevron-up':
      add('polyline', { points: '18 15 12 9 6 15' });
      break;
    case 'arrow-up-down':
      add('path', { d: 'm21 16-4 4-4-4' });
      add('path', { d: 'M17 20V4' });
      add('path', { d: 'm3 8 4-4 4 4' });
      add('path', { d: 'M7 4v16' });
      break;
    case 'grip':
      add('circle', { cx: '9', cy: '6', r: '1.2', fill: 'currentColor' });
      add('circle', { cx: '15', cy: '6', r: '1.2', fill: 'currentColor' });
      add('circle', { cx: '9', cy: '12', r: '1.2', fill: 'currentColor' });
      add('circle', { cx: '15', cy: '12', r: '1.2', fill: 'currentColor' });
      add('circle', { cx: '9', cy: '18', r: '1.2', fill: 'currentColor' });
      add('circle', { cx: '15', cy: '18', r: '1.2', fill: 'currentColor' });
      break;
    case 'audio':
      add('path', { d: 'M9 18V5l12-2v13' });
      add('circle', { cx: '6', cy: '18', r: '3' });
      add('circle', { cx: '18', cy: '16', r: '3' });
      break;
    case 'pdf':
    case 'file':
      add('path', { d: 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z' });
      add('polyline', { points: '14 2 14 8 20 8' });
      break;
  }
  return svg;
}

function ensureStyles(): void {
  if (document.getElementById('nexus-quick-hub-styles')) return;
  const style = document.createElement('style');
  style.id = 'nexus-quick-hub-styles';
  style.textContent = `
    .nh-section {
      width: 100%;
    }
    .nh-header-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      margin-bottom: 8px;
      padding: 0 2px;
    }
    .nh-header-title {
      font-size: 12px;
      font-weight: 500;
      letter-spacing: 0.01em;
      color: rgba(212, 212, 216, 0.78);
    }
    .nh-collapse-btn {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      min-height: 36px;
      padding: 0 10px;
      border-radius: 10px;
      border: 1px solid var(--nexus-line-soft, rgba(34, 211, 238, 0.28));
      background: rgba(8, 22, 34, 0.72);
      color: var(--nexus-text-soft, rgba(165, 243, 252, 0.9));
      font-size: 11px;
      font-weight: 500;
      white-space: nowrap;
      flex-shrink: 0;
      cursor: pointer;
      touch-action: manipulation;
      -webkit-tap-highlight-color: transparent;
      transition: background-color 90ms cubic-bezier(0.16, 1, 0.3, 1), border-color 90ms, transform 75ms;
    }
    .nh-collapse-btn:hover {
      background: rgba(14, 36, 54, 0.88);
      border-color: var(--nexus-line-strong, rgba(250, 204, 21, 0.65));
      color: #fde047;
    }
    .nh-collapse-btn:active {
      transform: scale(0.95);
    }
    .nh-grid {
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: 8px;
    }
    @media (min-width: 640px) {
      .nh-grid {
        grid-template-columns: repeat(8, minmax(0, 1fr));
        gap: 10px;
      }
    }
    .nh-tile {
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      min-height: 92px;
      padding: 10px 4px;
      clip-path: polygon(9px 0, 100% 0, 100% calc(100% - 9px), calc(100% - 9px) 100%, 0 100%, 0 9px);
      border: 1px solid var(--nexus-line-mid, rgba(34, 211, 238, 0.32));
      background: linear-gradient(145deg, rgba(9, 22, 34, 0.84), rgba(5, 12, 20, 0.9));
      color: rgba(248, 250, 252, 0.95);
      cursor: pointer;
      user-select: none;
      touch-action: manipulation;
      -webkit-tap-highlight-color: transparent;
      contain: layout style;
      transition: background-color 90ms cubic-bezier(0.16, 1, 0.3, 1),
        border-color 90ms cubic-bezier(0.16, 1, 0.3, 1),
        transform 75ms cubic-bezier(0.16, 1, 0.3, 1);
    }
    .nh-tile:hover {
      background: linear-gradient(145deg, rgba(16, 36, 52, 0.92), rgba(8, 18, 28, 0.95));
      border-color: var(--nexus-line-strong, rgba(250, 204, 21, 0.68));
    }
    .nh-tile:active {
      transform: scale(0.95);
    }
    .nh-tile:focus-visible, .nh-btn:focus-visible, .nh-icon-btn:focus-visible, .nh-back-btn:focus-visible, .nh-empty-cta:focus-visible, .nh-seg-btn:focus-visible {
      outline: 2px solid rgba(250, 204, 21, 0.72);
      outline-offset: 2px;
    }
    .nh-icon-box {
      display: flex;
      align-items: center;
      justify-content: center;
      width: 40px;
      height: 40px;
      clip-path: polygon(6px 0, 100% 0, 100% calc(100% - 6px), calc(100% - 6px) 100%, 0 100%, 0 6px);
      border: 1px solid var(--nexus-line-mid, rgba(34, 211, 238, 0.55));
      background: rgba(34, 211, 238, 0.08);
      color: #67e8f9;
    }
    .nh-tile-label {
      margin-top: 8px;
      max-width: 100%;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      font-size: 11.5px;
      font-weight: 600;
      letter-spacing: -0.01em;
      color: rgba(248, 250, 252, 0.94);
    }
    .nh-tile-count {
      margin-top: 2px;
      font-size: 11px;
      font-variant-numeric: tabular-nums;
      color: rgba(253, 224, 71, 0.88);
    }

    /* Full-Screen Transparent Frosted Page */
    .nh-page {
      position: fixed;
      inset: 0;
      z-index: 35;
      display: flex;
      flex-direction: column;
      width: 100%;
      height: 100dvh;
      background: rgba(5, 11, 18, 0.96);
      color: #f8fafc;
      overflow: hidden;
      contain: layout style;
      transform: translateZ(0);
    }
    .nh-page-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      min-height: 58px;
      padding: 8px 14px;
      border-bottom: 1px solid var(--nexus-line-soft, rgba(255, 255, 255, 0.07));
      background: rgba(255, 255, 255, 0.02);
      flex-shrink: 0;
    }
    @media (min-width: 640px) {
      .nh-page-head {
        padding: 10px 24px;
      }
    }
    .nh-page-title-wrap {
      display: flex;
      align-items: center;
      gap: 10px;
      min-width: 0;
    }
    .nh-back-btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 44px;
      height: 44px;
      border-radius: 9999px;
      border: 1px solid var(--nexus-line-soft, rgba(255, 255, 255, 0.08));
      background: rgba(255, 255, 255, 0.05);
      color: #f4f4f5;
      cursor: pointer;
      flex-shrink: 0;
      touch-action: manipulation;
      -webkit-tap-highlight-color: transparent;
      transition: background-color 90ms, border-color 90ms, transform 75ms;
    }
    .nh-back-btn:hover {
      background: rgba(255, 255, 255, 0.11);
      border-color: var(--nexus-line-strong, rgba(255, 255, 255, 0.18));
    }
    .nh-back-btn:active {
      transform: scale(0.94);
    }
    .nh-page-title {
      font-size: 18px;
      font-weight: 600;
      letter-spacing: -0.01em;
      color: #ffffff;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .nh-head-actions {
      display: flex;
      align-items: center;
      gap: 2px;
      flex-shrink: 0;
    }
    .nh-search-bar-wrap {
      padding: 10px 16px;
      border-bottom: 1px solid var(--nexus-line-soft, rgba(255, 255, 255, 0.06));
      background: rgba(255, 255, 255, 0.015);
      flex-shrink: 0;
    }
    .nh-search-box {
      display: flex;
      align-items: center;
      gap: 8px;
      max-width: 960px;
      margin: 0 auto;
      min-height: 42px;
      padding: 0 14px;
      border-radius: 12px;
      border: 1px solid var(--nexus-line-mid, rgba(255, 255, 255, 0.1));
      background: rgba(255, 255, 255, 0.04);
    }
    .nh-search-input {
      width: 100%;
      background: transparent;
      border: none;
      color: #f4f4f5;
      font-size: 13.5px;
      outline: none;
    }
    .nh-search-input::placeholder {
      color: rgba(161, 161, 170, 0.72);
    }
    .nh-page-scroll {
      flex: 1;
      overflow-y: auto;
      overscroll-behavior: contain;
      -webkit-overflow-scrolling: touch;
      width: 100%;
    }
    .nh-page-inner {
      display: flex;
      flex-direction: column;
      width: 100%;
      max-width: 960px;
      min-height: 100%;
      margin: 0 auto;
      padding: 14px 16px 40px;
    }
    .nh-subheader-row {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 2px 4px 12px;
    }
    .nh-subheader-label {
      font-size: 13px;
      font-weight: 500;
      color: rgba(161, 161, 170, 0.92);
      font-variant-numeric: tabular-nums;
    }
    .nh-seg {
      display: inline-flex;
      align-items: center;
      gap: 2px;
      padding: 3px;
      border-radius: 11px;
      border: 1px solid var(--nexus-line-soft, rgba(255, 255, 255, 0.08));
      background: rgba(255, 255, 255, 0.025);
    }
    .nh-seg-btn {
      min-height: 32px;
      padding: 0 11px;
      border-radius: 8px;
      border: none;
      background: transparent;
      color: rgba(161, 161, 170, 0.9);
      font-size: 12px;
      font-weight: 500;
      cursor: pointer;
      white-space: nowrap;
      touch-action: manipulation;
      -webkit-tap-highlight-color: transparent;
    }
    .nh-seg-btn[data-active="true"] {
      background: rgba(255, 255, 255, 0.14);
      color: #ffffff;
    }
    .nh-btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
      min-height: 44px;
      padding: 0 16px;
      border-radius: 12px;
      border: 1px solid var(--nexus-line-mid, rgba(255, 255, 255, 0.13));
      background: rgba(255, 255, 255, 0.055);
      color: #f4f4f5;
      font-size: 13px;
      font-weight: 500;
      white-space: nowrap;
      cursor: pointer;
      touch-action: manipulation;
      -webkit-tap-highlight-color: transparent;
      transition: background-color 90ms, border-color 90ms, transform 75ms;
    }
    .nh-btn:hover {
      background: rgba(255, 255, 255, 0.11);
      border-color: var(--nexus-line-strong, rgba(255, 255, 255, 0.24));
    }
    .nh-btn:active {
      transform: scale(0.96);
    }
    .nh-btn-primary {
      background: rgba(255, 255, 255, 0.12);
      border-color: var(--nexus-line-strong, rgba(255, 255, 255, 0.22));
      color: #ffffff;
    }
    .nh-icon-btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      min-width: 44px;
      min-height: 44px;
      border-radius: 9999px;
      border: 1px solid transparent;
      background: transparent;
      color: rgba(228, 228, 231, 0.88);
      cursor: pointer;
      flex-shrink: 0;
      touch-action: manipulation;
      -webkit-tap-highlight-color: transparent;
      transition: background-color 90ms, color 90ms, transform 75ms;
    }
    .nh-icon-btn:hover {
      background: rgba(255, 255, 255, 0.08);
      color: #ffffff;
    }
    .nh-icon-btn:active {
      transform: scale(0.93);
    }
    .nh-body {
      display: flex;
      flex-direction: column;
      flex: 1;
    }
    .nh-row {
      display: flex;
      align-items: center;
      gap: 10px;
      min-height: 60px;
      padding: 6px 8px;
      border-bottom: 1px solid var(--nexus-line-soft, rgba(255, 255, 255, 0.06));
      border-radius: 12px;
      touch-action: manipulation;
      -webkit-tap-highlight-color: transparent;
      contain: layout style;
    }
    .nh-row:hover {
      background: rgba(255, 255, 255, 0.05);
    }
    .nh-row-main {
      display: flex;
      align-items: center;
      gap: 12px;
      flex: 1;
      min-width: 0;
      text-align: left;
      background: transparent;
      border: none;
      color: inherit;
      cursor: pointer;
      padding: 4px 0;
      min-height: 44px;
      touch-action: manipulation;
      -webkit-tap-highlight-color: transparent;
    }
    .nh-row-main:active {
      opacity: 0.78;
    }
    .nh-row-thumb {
      display: flex;
      align-items: center;
      justify-content: center;
      width: 44px;
      height: 44px;
      border-radius: 12px;
      border: 1px solid var(--nexus-line-mid, rgba(255, 255, 255, 0.1));
      background: rgba(255, 255, 255, 0.04);
      color: rgba(228, 228, 231, 0.9);
      flex-shrink: 0;
    }
    .nh-row-text {
      min-width: 0;
      flex: 1;
    }
    .nh-row-title {
      font-size: 14.5px;
      font-weight: 500;
      color: #f4f4f5;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .nh-row-sub {
      margin-top: 2px;
      font-size: 12px;
      font-variant-numeric: tabular-nums;
      color: rgba(161, 161, 170, 0.85);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .nh-pl-subbox {
      padding: 6px 0 10px 12px;
      margin: 0 0 8px 18px;
      border-left: 1px solid var(--nexus-line-mid, rgba(255, 255, 255, 0.12));
      display: flex;
      flex-direction: column;
      gap: 4px;
    }
    .nh-pl-toolbar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 4px 6px 6px;
      flex-wrap: wrap;
    }
    .nh-pl-hint {
      font-size: 11.5px;
      color: rgba(161, 161, 170, 0.82);
    }
    .nh-pl-add-btn {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      min-height: 32px;
      padding: 0 10px;
      border-radius: 9999px;
      border: 1px solid var(--nexus-line-mid, rgba(255, 255, 255, 0.16));
      background: rgba(255, 255, 255, 0.06);
      color: #f4f4f5;
      font-size: 12px;
      font-weight: 500;
      cursor: pointer;
      touch-action: manipulation;
    }
    .nh-pl-add-btn:hover {
      background: rgba(255, 255, 255, 0.12);
    }
    .nh-pl-addbox {
      margin: 2px 4px 8px;
      padding: 10px;
      border-radius: 12px;
      border: 1px solid var(--nexus-line-mid, rgba(255, 255, 255, 0.12));
      background: rgba(24, 24, 27, 0.92);
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .nh-pl-track-row {
      display: flex;
      align-items: center;
      gap: 6px;
      min-height: 52px;
      padding: 4px 6px;
      border-radius: 10px;
      border: 1px solid transparent;
      border-bottom: 1px solid var(--nexus-line-soft, rgba(255, 255, 255, 0.06));
      transition: background-color 90ms, opacity 90ms, border-color 90ms;
    }
    .nh-pl-track-row:hover {
      background: rgba(255, 255, 255, 0.05);
    }
    .nh-pl-track-row.is-dragging {
      opacity: 0.45;
      background: rgba(139, 92, 246, 0.12);
    }
    .nh-pl-track-row.is-drag-over {
      border-top: 2px solid #a78bfa;
      background: rgba(139, 92, 246, 0.1);
    }
    .nh-pl-grip {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 20px;
      height: 30px;
      color: rgba(161, 161, 170, 0.55);
      cursor: grab;
      flex-shrink: 0;
    }
    .nh-pl-grip:active {
      cursor: grabbing;
    }
    .nh-pl-idx {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      min-width: 22px;
      height: 22px;
      border-radius: 6px;
      background: rgba(255, 255, 255, 0.06);
      font-size: 11px;
      font-variant-numeric: tabular-nums;
      color: rgba(212, 212, 216, 0.85);
      flex-shrink: 0;
    }
    .nh-pl-actions {
      display: flex;
      align-items: center;
      gap: 2px;
      flex-shrink: 0;
    }
    .nh-pl-move-btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 32px;
      height: 32px;
      border-radius: 8px;
      border: 1px solid transparent;
      background: transparent;
      color: rgba(228, 228, 231, 0.82);
      cursor: pointer;
      touch-action: manipulation;
    }
    .nh-pl-move-btn:hover:not(:disabled) {
      background: rgba(255, 255, 255, 0.1);
      color: #ffffff;
    }
    .nh-pl-move-btn:disabled {
      opacity: 0.28;
      cursor: default;
    }
    html[data-nx-hud="on"] .nh-pl-track-row.is-drag-over {
      border-top-color: #22d3ee;
      background: rgba(34, 211, 238, 0.09);
    }
    html[data-nx-hud="on"] .nh-pl-idx {
      border: 1px solid rgba(34, 211, 238, 0.25);
      color: #67e8f9;
    }
    html[data-nx-hud="on"] .nh-pl-add-btn {
      border-color: rgba(34, 211, 238, 0.35);
      color: #a5f3fc;
    }
    .nh-empty-stage {
      flex: 1;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 24px 8px 48px;
    }
    .nh-empty-card {
      width: 100%;
      max-width: 360px;
      border-radius: 24px;
      border: 1px solid var(--nexus-line-mid, rgba(255, 255, 255, 0.09));
      background: rgba(255, 255, 255, 0.035);
      padding: 40px 24px;
      display: flex;
      flex-direction: column;
      align-items: center;
      text-align: center;
      gap: 12px;
    }
    .nh-empty-icon {
      display: flex;
      align-items: center;
      justify-content: center;
      width: 48px;
      height: 48px;
      border-radius: 14px;
      border: 1px solid var(--nexus-line-mid, rgba(255, 255, 255, 0.12));
      background: rgba(255, 255, 255, 0.055);
      color: rgba(244, 244, 245, 0.92);
      margin-bottom: 4px;
    }
    .nh-empty-title {
      font-size: 15px;
      font-weight: 500;
      color: #e4e4e7;
    }
    .nh-empty-sub {
      max-width: 260px;
      font-size: 13px;
      line-height: 1.5;
      color: rgba(161, 161, 170, 0.85);
    }
    .nh-empty-cta {
      margin-top: 8px;
      min-width: 180px;
      min-height: 44px;
      padding: 0 24px;
      border-radius: 9999px;
      border: 1px solid var(--nexus-line-mid, rgba(255, 255, 255, 0.14));
      background: rgba(255, 255, 255, 0.06);
      color: #f4f4f5;
      font-size: 13.5px;
      font-weight: 500;
      cursor: pointer;
      transition: background-color 140ms, border-color 140ms;
    }
    .nh-empty-cta:hover {
      background: rgba(255, 255, 255, 0.12);
      border-color: var(--nexus-line-strong, rgba(255, 255, 255, 0.25));
    }
    .nh-form-box {
      margin: 4px 0 16px;
      padding: 14px;
      border-radius: 16px;
      border: 1px solid var(--nexus-line-mid, rgba(255, 255, 255, 0.11));
      background: rgba(255, 255, 255, 0.035);
      display: flex;
      flex-direction: column;
      gap: 10px;
    }
    .nh-input {
      min-height: 44px;
      padding: 0 12px;
      border-radius: 11px;
      border: 1px solid var(--nexus-line-mid, rgba(255, 255, 255, 0.12));
      background: rgba(0, 0, 0, 0.25);
      color: #ffffff;
      font-size: 13.5px;
      outline: none;
    }
    .nh-input:focus {
      border-color: var(--nexus-line-active, rgba(255, 255, 255, 0.35));
    }
    @media (prefers-reduced-motion: reduce) {
      .nh-tile, .nh-collapse-btn, .nh-back-btn, .nh-btn, .nh-icon-btn, .nh-row, .nh-empty-cta {
        transition: none !important;
      }
    }

    /* High-Contrast OLED Black & Custom Accent Support */
    html[data-nx-accent="custom"] .nh-collapse-btn:hover,
    html[data-nx-accent="custom"] .nh-tile:hover {
      border-color: rgba(var(--nx-c1-rgb, 249, 115, 22), 0.78);
    }
    html[data-nx-accent="custom"] .nh-collapse-btn:hover,
    html[data-nx-accent="custom"] .nh-tile-count {
      color: var(--nx-c1-hi, #fb923c);
    }
    html[data-nx-accent="custom"] .nh-icon-box {
      border-color: rgba(var(--nx-c1-rgb, 249, 115, 22), 0.52);
      background: rgba(var(--nx-c1-rgb, 249, 115, 22), 0.14);
      color: var(--nx-c1-hi, #fb923c);
    }
    html[data-nx-accent="custom"] .nh-tile:focus-visible,
    html[data-nx-accent="custom"] .nh-btn:focus-visible,
    html[data-nx-accent="custom"] .nh-icon-btn:focus-visible,
    html[data-nx-accent="custom"] .nh-back-btn:focus-visible,
    html[data-nx-accent="custom"] .nh-empty-cta:focus-visible,
    html[data-nx-accent="custom"] .nh-seg-btn:focus-visible {
      outline-color: var(--nx-c1, #f97316);
    }
    html[data-nx-accent="custom"] .nh-seg-btn[data-active="true"],
    html[data-nx-accent="custom"] .nh-btn-primary {
      background: var(--nx-c1, #f97316);
      border-color: var(--nx-c1-hi, #fb923c);
      color: var(--nx-c1-contrast, #09090b);
      font-weight: 700;
    }

    html[data-nx-bg="oled"] .nh-tile,
    html[data-nx-bg="oled-hc"] .nh-tile {
      background: #000000 !important;
      border-color: var(--nexus-line-mid, rgba(255, 255, 255, 0.24));
      border-radius: 14px;
      clip-path: none;
    }
    html[data-nx-bg="oled-hc"] .nh-tile {
      border-width: 1.5px;
      border-color: rgba(255, 255, 255, 0.42);
    }
    html[data-nx-bg="oled"][data-nx-hud="on"] .nh-tile,
    html[data-nx-bg="oled-hc"][data-nx-hud="on"] .nh-tile {
      clip-path: polygon(9px 0, 100% 0, 100% calc(100% - 9px), calc(100% - 9px) 100%, 0 100%, 0 9px);
      border-radius: 0;
    }
    html[data-nx-bg="oled"] .nh-icon-box,
    html[data-nx-bg="oled-hc"] .nh-icon-box {
      border-radius: 10px;
      clip-path: none;
    }
    html[data-nx-bg="oled"][data-nx-hud="on"] .nh-icon-box,
    html[data-nx-bg="oled-hc"][data-nx-hud="on"] .nh-icon-box {
      clip-path: polygon(6px 0, 100% 0, 100% calc(100% - 6px), calc(100% - 6px) 100%, 0 100%, 0 6px);
      border-radius: 0;
    }
    html[data-nx-bg="oled"] .nh-collapse-btn,
    html[data-nx-bg="oled-hc"] .nh-collapse-btn,
    html[data-nx-bg="oled"] .nh-page,
    html[data-nx-bg="oled-hc"] .nh-page,
    html[data-nx-bg="oled"] .nh-empty-card,
    html[data-nx-bg="oled-hc"] .nh-empty-card,
    html[data-nx-bg="oled"] .nh-form-box,
    html[data-nx-bg="oled-hc"] .nh-form-box,
    html[data-nx-bg="oled"] .nh-search-box,
    html[data-nx-bg="oled-hc"] .nh-search-box,
    html[data-nx-bg="oled"] .nh-input,
    html[data-nx-bg="oled-hc"] .nh-input {
      background: #000000 !important;
      backdrop-filter: none !important;
      -webkit-backdrop-filter: none !important;
    }
    html[data-nx-bg="oled"] .nh-page-head,
    html[data-nx-bg="oled-hc"] .nh-page-head,
    html[data-nx-bg="oled"] .nh-search-bar-wrap,
    html[data-nx-bg="oled-hc"] .nh-search-bar-wrap {
      background: #000000 !important;
    }
    html[data-nx-bg="oled-hc"] .nh-page-head,
    html[data-nx-bg="oled-hc"] .nh-search-bar-wrap,
    html[data-nx-bg="oled-hc"] .nh-search-box,
    html[data-nx-bg="oled-hc"] .nh-row,
    html[data-nx-bg="oled-hc"] .nh-empty-card,
    html[data-nx-bg="oled-hc"] .nh-form-box,
    html[data-nx-bg="oled-hc"] .nh-input,
    html[data-nx-bg="oled-hc"] .nh-btn,
    html[data-nx-bg="oled-hc"] .nh-back-btn,
    html[data-nx-bg="oled-hc"] .nh-seg,
    html[data-nx-bg="oled-hc"] .nh-collapse-btn {
      border-color: rgba(255, 255, 255, 0.36);
    }
    html[data-nx-bg="oled-hc"] .nh-header-title,
    html[data-nx-bg="oled-hc"] .nh-subheader-label,
    html[data-nx-bg="oled-hc"] .nh-row-sub,
    html[data-nx-bg="oled-hc"] .nh-empty-sub,
    html[data-nx-bg="oled-hc"] .nh-seg-btn {
      color: #e4e4e7;
    }
    html[data-nx-bg="oled-hc"] .nh-tile-label,
    html[data-nx-bg="oled-hc"] .nh-row-title {
      color: #ffffff;
    }
  `;
  document.head.appendChild(style);
}

function playOrOpenEntry(entry: HubFileEntry): void {
  if (!appState) return;
  if (entry.category === 'video') {
    closeModal();
    if (deControls && appState.activeWorkspace === 'audio') {
      deControls.openVideo(entry);
    } else if (edControls && appState.activeWorkspace === 'files') {
      edControls.openVideo(entry);
    } else {
      pendingVideoEntry = entry;
      appState.setWorkspace('audio');
    }
    return;
  }
  if (entry.category === 'audio') {
    closeModal();
    const queue = appState.audioEntries.map((a) => a.id);
    appState.playAudioTrack(entry.id, queue.length ? queue : [entry.id]);
    appState.setWorkspace('audio');
    return;
  }
  if (entry.category === 'pdf') {
    closeModal();
    appState.openPdf(entry);
    return;
  }
  // Images / other files -> open in Files manager at folder
  const folder = normalizeFolderPath(entry.folderPath);
  closeModal();
  if (edControls && appState.activeWorkspace === 'files') {
    edControls.openFolder(folder);
  } else {
    pendingEdFolder = { path: folder };
    appState.setWorkspace('files');
  }
}

function jumpToFilesFolder(folderPath: string, filter?: string): void {
  if (!appState) return;
  const norm = normalizeFolderPath(folderPath);
  const proceed = () => {
    closeModal();
    if (edControls && appState!.activeWorkspace === 'files') {
      edControls.openFolder(norm);
      if (filter) edControls.setFilter(filter);
    } else {
      pendingEdFolder = { path: norm, filter };
      appState!.setWorkspace('files');
    }
  };
  if (
    appState.gestureLockEnabled &&
    appState.lockSensitiveFolders &&
    !appState.isSecurityUnlocked &&
    isFolderLocked(norm, appState.lockedFolderPaths)
  ) {
    appState.requestUnlockFolder('Sensitive Folder Locked', `Draw your finger gesture to access "${norm}"`, proceed);
    return;
  }
  proceed();
}

function parseHubNums(name: string): number[] | null {
  const base = String(name || '').replace(/\.[a-zA-Z0-9]{1,8}$/, '').trim();
  const m = base.match(/\d+/g);
  return m ? m.map((x) => Number(x)) : null;
}

function compareHubNamesNumeric(a: string, b: string): number {
  const sa = String(a || '').replace(/\.[a-zA-Z0-9]{1,8}$/, '').trim();
  const sb = String(b || '').replace(/\.[a-zA-Z0-9]{1,8}$/, '').trim();
  const na = parseHubNums(sa);
  const nb = parseHubNums(sb);
  if (na && !nb) return -1;
  if (!na && nb) return 1;
  if (na && nb) {
    const len = Math.min(na.length, nb.length);
    for (let i = 0; i < len; i++) {
      if (na[i] !== nb[i]) return na[i] - nb[i];
    }
    if (na.length !== nb.length) return na.length - nb.length;
  }
  return sa.localeCompare(sb, undefined, { numeric: true, sensitivity: 'base' });
}

function openHubFolder(folderPath: string): void {
  if (!appState) return;
  const norm = normalizeFolderPath(folderPath);
  const proceed = () => {
    ensureStyles();
    activeModalSection = 'folders';
    activeHubFolderPath = norm || null;
    modalSearchQuery = '';
    showPageSearch = false;
    showNewFolderForm = false;
    renderModal();
  };
  if (
    norm &&
    appState.gestureLockEnabled &&
    appState.lockSensitiveFolders &&
    !appState.isSecurityUnlocked &&
    isFolderLocked(norm, appState.lockedFolderPaths)
  ) {
    appState.requestUnlockFolder(
      'Sensitive Folder Locked',
      `Draw your finger gesture to access "${norm}"`,
      proceed,
    );
    return;
  }
  proceed();
}

function toggleVideoFavorite(entryOrId: string | HubFileEntry): boolean {
  const passedEntry = typeof entryOrId === 'string' ? null : entryOrId;
  const id = typeof entryOrId === 'string' ? entryOrId : entryOrId.id;
  if (!id) return false;
  const entry = passedEntry || findVideoEntryById(id);
  const existingMeta = videoFavoritesMeta[id];
  const refName = entry?.name || existingMeta?.name || '';
  const refSize = entry?.size || existingMeta?.size || 0;
  const refAlt = makeVideoAltKey(refName, refSize);
  const refCleanName = refName.trim().toLowerCase();
  const isCurrentlyFav = entry ? isVideoFavoriteEntry(entry) : videoFavorites.has(id);
  const next = !isCurrentlyFav;

  if (next) {
    videoFavorites.add(id);
    if (refName) {
      videoFavoritesMeta[id] = {
        id,
        altKey: refAlt,
        name: refName,
        size: refSize > 0 ? Math.floor(refSize) : 0,
        folderPath: normalizeFolderPath(entry?.folderPath || existingMeta?.folderPath),
        addedAt: Date.now(),
      };
    }
  } else {
    videoFavorites.delete(id);
    delete videoFavoritesMeta[id];
    // Also remove any alias IDs matching the same name+size (or legacy name-only entry)
    for (const favId of Array.from(videoFavorites)) {
      const m = videoFavoritesMeta[favId];
      if (!m) continue;
      const mName = (m.name || '').trim().toLowerCase();
      if (refSize > 0 && refAlt && m.size > 0 && makeVideoAltKey(m.name, m.size) === refAlt) {
        videoFavorites.delete(favId);
        delete videoFavoritesMeta[favId];
      } else if (refCleanName && mName === refCleanName && (refSize === 0 || m.size === 0)) {
        videoFavorites.delete(favId);
        delete videoFavoritesMeta[favId];
      }
    }
  }
  saveJsonSet(VIDEO_FAVS_KEY, videoFavorites);
  saveVideoFavsMeta(videoFavoritesMeta);
  for (const fn of favChangeListeners) {
    try {
      fn();
    } catch {
      // ignore
    }
  }
  refreshAllUI();
  try {
    window.dispatchEvent(new CustomEvent('nexus:video-favs-updated'));
  } catch {}
  return next;
}

function recordVideoHistory(entry: HubFileEntry | null | undefined, positionSec = 0, durationSec = 0): void {
  if (!entry || !entry.id) return;
  const now = Date.now();
  const isNewSession =
    lastVideoPlaySessionId !== entry.id ||
    (positionSec < 5 && lastVideoPlayMaxPos > 20);
  if (isNewSession) {
    lastVideoPlaySessionId = entry.id;
    lastVideoPlayMaxPos = positionSec;
    recordVideoPlaySession(entry.id);
    refreshMostPlayedPanels();
  } else if (positionSec > lastVideoPlayMaxPos) {
    lastVideoPlayMaxPos = positionSec;
  }

  const sameVideo = lastHistoryId === entry.id;
  if (sameVideo && now - lastHistoryRecordAt < 8000 && Math.abs(positionSec - lastHistoryPos) < 10) {
    return;
  }
  const firstSwitch = !sameVideo || videoHistory[0]?.id !== entry.id;
  lastHistoryId = entry.id;
  lastHistoryRecordAt = now;
  lastHistoryPos = positionSec;

  const existing = videoHistory.find((v) => v.id === entry.id);
  const nextRec: VideoHistoryRecord = {
    id: entry.id,
    name: entry.name,
    folderPath: normalizeFolderPath(entry.folderPath),
    relativePath: entry.relativePath || entry.name,
    playedAt: now,
    positionSec: Number.isFinite(positionSec) && positionSec > 0 ? positionSec : existing?.positionSec || 0,
    durationSec: Number.isFinite(durationSec) && durationSec > 0 ? durationSec : existing?.durationSec || entry.durationSec || 0,
  };
  videoHistory = [nextRec, ...videoHistory.filter((v) => v.id !== entry.id)].slice(0, 200);
  saveVideoHistory(videoHistory, true);
  if (firstSwitch || activeModalSection === 'history') {
    refreshAllUI();
  }
}

function openSection(section: HubSectionId): void {
  ensureStyles();
  if (section === 'clock') {
    openAlarmModal();
    return;
  }
  if (section === 'private' && appState) {
    if (appState.gestureLockEnabled && !appState.isSecurityUnlocked) {
      appState.requestUnlockFolder('Private Vault', 'Draw your finger gesture to access private folders & media', () => {
        activeModalSection = 'private';
        modalSearchQuery = '';
        showPageSearch = false;
        modalSubFilter = 'all';
        renderModal();
      });
      return;
    }
  }
  activeModalSection = section;
  modalSearchQuery = '';
  showPageSearch = false;
  modalSubFilter = 'all';
  expandedPlaylistId = null;
  showNewPlaylistForm = false;
  showNewFolderForm = false;
  activeHubFolderPath = null;
  selectedNewPlaylistTracks.clear();
  newPlaylistFilterQuery = '';
  addSongsPlaylistId = null;
  selectedAddSongsTracks.clear();
  addSongsFilterQuery = '';
  renderModal();
}

function openPlaylistForReorder(playlistId: string): void {
  ensureStyles();
  activeModalSection = 'playlist';
  modalSearchQuery = '';
  showPageSearch = false;
  modalSubFilter = 'all';
  expandedPlaylistId = playlistId;
  showNewPlaylistForm = false;
  showNewFolderForm = false;
  activeHubFolderPath = null;
  selectedNewPlaylistTracks.clear();
  newPlaylistFilterQuery = '';
  addSongsPlaylistId = null;
  selectedAddSongsTracks.clear();
  addSongsFilterQuery = '';
  renderModal();
}

function closeModal(): void {
  activeModalSection = null;
  activeHubFolderPath = null;
  showPageSearch = false;
  if (modalRootEl) {
    modalRootEl.remove();
    modalRootEl = null;
  }
}

function triggerHiddenUpload(folderPath: string, accept: string, allowVideos: boolean): void {
  const input = document.createElement('input');
  input.type = 'file';
  input.multiple = true;
  if (accept) input.accept = accept;
  input.style.display = 'none';
  input.addEventListener('change', () => {
    if (input.files && input.files.length > 0 && appState) {
      if (allowVideos && shouldAutoBatchVideoFiles(input.files)) {
        enqueueVideoBatch(input.files, folderPath, { openModal: true });
      } else {
        appState.uploadToFolder(folderPath, input.files, { allowVideos });
      }
    }
    input.remove();
  });
  document.body.appendChild(input);
  input.click();
}

function renderTileGridInto(host: HTMLElement): void {
  ensureStyles();
  const counts = computeCounts();
  const collapsed = isHubCollapsed();

  // Fast path: if the grid structure already exists in the same collapsed state, update counts in-place
  const existingCollapsed = host.dataset.nhCollapsed;
  if (existingCollapsed === String(collapsed)) {
    if (!collapsed) {
      for (const sec of SECTIONS) {
        const countEl = host.querySelector(`[data-nh-count="${sec.id}"]`);
        const tileEl = host.querySelector(`[data-nh-tile="${sec.id}"]`);
        const nextCount = String(counts[sec.id]);
        if (countEl && countEl.textContent !== nextCount) {
          countEl.textContent = nextCount;
        }
        if (tileEl) {
          const nextAria = `${sec.label} (${nextCount})`;
          if (tileEl.getAttribute('aria-label') !== nextAria) {
            tileEl.setAttribute('aria-label', nextAria);
          }
        }
      }
    }
    return;
  }

  host.dataset.nhCollapsed = String(collapsed);
  host.innerHTML = '';

  const wrapper = document.createElement('div');
  wrapper.className = 'nh-section';

  const header = document.createElement('div');
  header.className = 'nh-header-row';

  const title = document.createElement('span');
  title.className = 'nh-header-title';
  title.textContent = 'Library Hub';
  header.appendChild(title);

  const rightGroup = document.createElement('div');
  rightGroup.style.display = 'flex';
  rightGroup.style.alignItems = 'center';
  rightGroup.style.flexWrap = 'wrap';
  rightGroup.style.justifyContent = 'flex-end';
  rightGroup.style.gap = '6px';

  if (isPcSmartPickEnv()) {
    const smartPickBtn = document.createElement('button');
    smartPickBtn.type = 'button';
    smartPickBtn.className = 'nh-collapse-btn';
    smartPickBtn.setAttribute('data-nh-smart-pick', '1');
    smartPickBtn.setAttribute('aria-label', 'Open Smart Pick');
    smartPickBtn.title = 'Smart Pick files by name (Alt+P)';
    smartPickBtn.appendChild(svgIcon('search', 14));
    const spText = document.createElement('span');
    spText.textContent = 'Smart Pick';
    smartPickBtn.appendChild(spText);
    smartPickBtn.addEventListener('click', () => openSmartPick());
    rightGroup.appendChild(smartPickBtn);
  }

  const toggleBtn = document.createElement('button');
  toggleBtn.type = 'button';
  toggleBtn.className = 'nh-collapse-btn';
  toggleBtn.setAttribute('aria-expanded', String(!collapsed));
  toggleBtn.appendChild(svgIcon(collapsed ? 'chevron-down' : 'chevron-up', 14));
  const toggleText = document.createElement('span');
  toggleText.textContent = collapsed ? 'Show Hub' : 'Hide';
  toggleBtn.appendChild(toggleText);
  toggleBtn.addEventListener('click', () => {
    setHubCollapsed(!collapsed);
    refreshAllUI();
  });
  rightGroup.appendChild(toggleBtn);
  header.appendChild(rightGroup);
  wrapper.appendChild(header);

  if (!collapsed) {
    const grid = document.createElement('div');
    grid.className = 'nh-grid';

    for (const sec of SECTIONS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'nh-tile';
      btn.setAttribute('data-nh-tile', sec.id);
      btn.setAttribute('aria-label', `${sec.label} (${counts[sec.id]})`);
      btn.addEventListener('click', () => openSection(sec.id));

      const iconBox = document.createElement('div');
      iconBox.className = 'nh-icon-box';
      iconBox.appendChild(svgIcon(sec.id, 20));
      btn.appendChild(iconBox);

      const labelEl = document.createElement('span');
      labelEl.className = 'nh-tile-label';
      labelEl.textContent = sec.label;
      btn.appendChild(labelEl);

      const countEl = document.createElement('span');
      countEl.className = 'nh-tile-count';
      countEl.setAttribute('data-nh-count', sec.id);
      countEl.textContent = String(counts[sec.id]);
      btn.appendChild(countEl);

      grid.appendChild(btn);
    }
    wrapper.appendChild(grid);
  }

  host.appendChild(wrapper);
}

function getSectionSubheader(section: HubSectionId, count: number): string {
  switch (section) {
    case 'video':
      return count > 0 ? `Saved Videos · ${count}` : 'Saved Videos';
    case 'folders':
      return count > 0 ? `Device Folders · ${count}` : 'Device Folders';
    case 'favorites':
      return count > 0 ? `Saved Favorites · ${count}` : 'Saved Favorites';
    case 'downloads':
      return count > 0 ? `Downloads · ${count}` : 'Downloads';
    case 'history':
      return count > 0 ? `Playback History · ${count}` : 'Playback History';
    case 'playlist':
      return count > 0 ? `Created Playlists · ${count}` : 'Created Playlists';
    case 'private':
      return count > 0 ? `Private Vault · ${count}` : 'Private Vault';
    case 'clock':
      return count > 0 ? `Music Alarms · ${count} armed` : 'Music Alarms';
  }
}

function renderModal(): void {
  if (!activeModalSection) {
    if (modalRootEl) {
      modalRootEl.remove();
      modalRootEl = null;
    }
    return;
  }
  ensureStyles();

  if (!modalRootEl) {
    modalRootEl = document.createElement('div');
    modalRootEl.className = 'nh-page';
    modalRootEl.setAttribute('role', 'region');
    document.body.appendChild(modalRootEl);
  }

  const scrollBody = modalRootEl.querySelector('.nh-page-scroll') as HTMLElement | null;
  const prevScrollTop = scrollBody ? scrollBody.scrollTop : 0;

  modalRootEl.innerHTML = '';

  const counts = computeCounts();
  const secInfo = SECTIONS.find((s) => s.id === activeModalSection)!;
  modalRootEl.setAttribute('aria-label', secInfo.label);

  // Full-Page Top App Bar (Back arrow + Title on left, Search + Add/Action icons on right)
  const head = document.createElement('header');
  head.className = 'nh-page-head';

  const titleWrap = document.createElement('div');
  titleWrap.className = 'nh-page-title-wrap';

  const inHubFolder = activeModalSection === 'folders' && activeHubFolderPath !== null;
  const hubFolderTitle = inHubFolder
    ? activeHubFolderPath!.split('/').filter(Boolean).pop() || activeHubFolderPath!
    : secInfo.label;

  const backBtn = document.createElement('button');
  backBtn.type = 'button';
  backBtn.className = 'nh-back-btn';
  backBtn.setAttribute('aria-label', inHubFolder ? 'Back to Folders' : `Back from ${secInfo.label}`);
  backBtn.appendChild(svgIcon('back', 18));
  backBtn.addEventListener('click', () => {
    if (inHubFolder) {
      const parts = activeHubFolderPath!.split('/').filter(Boolean);
      activeHubFolderPath = parts.length > 1 ? parts.slice(0, -1).join('/') : null;
      modalSearchQuery = '';
      showNewFolderForm = false;
      renderModal();
      return;
    }
    closeModal();
  });
  titleWrap.appendChild(backBtn);

  const titleEl = document.createElement('h1');
  titleEl.className = 'nh-page-title';
  titleEl.textContent = hubFolderTitle;
  titleWrap.appendChild(titleEl);

  head.appendChild(titleWrap);

  const headActions = document.createElement('div');
  headActions.className = 'nh-head-actions';

  if (activeModalSection !== 'private' || (appState?.gestureLockEnabled && appState?.isSecurityUnlocked)) {
    const searchBtn = document.createElement('button');
    searchBtn.type = 'button';
    searchBtn.className = 'nh-icon-btn';
    searchBtn.setAttribute('aria-label', `Search ${secInfo.label}`);
    searchBtn.setAttribute('aria-pressed', String(showPageSearch));
    searchBtn.appendChild(svgIcon('search', 20));
    searchBtn.addEventListener('click', () => {
      showPageSearch = !showPageSearch;
      if (!showPageSearch) modalSearchQuery = '';
      renderModal();
      if (showPageSearch) {
        setTimeout(() => {
          const inp = modalRootEl?.querySelector('.nh-search-input') as HTMLInputElement | null;
          inp?.focus();
        }, 0);
      }
    });
    headActions.appendChild(searchBtn);
  }

  if (activeModalSection === 'video') {
    const mp3HdrBtn = document.createElement('button');
    mp3HdrBtn.type = 'button';
    mp3HdrBtn.className = 'nh-collapse-btn';
    mp3HdrBtn.setAttribute('aria-label', 'Convert Video to MP3');
    mp3HdrBtn.title = 'Video to MP3 Converter';
    mp3HdrBtn.style.minHeight = '36px';
    mp3HdrBtn.style.padding = '0 10px';
    mp3HdrBtn.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg><span>Video to MP3</span>`;
    mp3HdrBtn.addEventListener('click', () => openVideoToMp3());
    headActions.appendChild(mp3HdrBtn);

    const batchHdrBtn = document.createElement('button');
    batchHdrBtn.type = 'button';
    batchHdrBtn.className = 'nh-collapse-btn';
    batchHdrBtn.setAttribute('aria-label', 'Batch Import Videos per GB');
    batchHdrBtn.title = 'Batch Import 100+ Videos (1 GB each)';
    batchHdrBtn.style.minHeight = '36px';
    batchHdrBtn.style.padding = '0 10px';
    batchHdrBtn.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg><span>Batch</span>`;
    batchHdrBtn.addEventListener('click', () => openVideoBatchModal());
    headActions.appendChild(batchHdrBtn);

    const addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.className = 'nh-icon-btn';
    addBtn.setAttribute('aria-label', 'Add Video');
    addBtn.title = 'Pick Individual Videos';
    addBtn.appendChild(svgIcon('plus-circle', 21));
    addBtn.addEventListener('click', () =>
      triggerHiddenUpload('', 'video/*,.mkv,.avi,.mov,.wmv,.flv,.webm,.srt,.vtt,.ass,.ssa', true)
    );
    headActions.appendChild(addBtn);
  } else if (activeModalSection === 'folders') {
    if (activeHubFolderPath !== null) {
      const upBtn = document.createElement('button');
      upBtn.type = 'button';
      upBtn.className = 'nh-collapse-btn';
      upBtn.style.minHeight = '36px';
      upBtn.style.padding = '0 10px';
      upBtn.title = 'Upload videos into this folder';
      upBtn.textContent = '+ Upload here';
      upBtn.addEventListener('click', () => {
        if (!appState) return;
        triggerDirectVideoUploadToFolder(activeHubFolderPath || '', appState.uploadToFolder);
      });
      headActions.appendChild(upBtn);
    }
    const newBtn = document.createElement('button');
    newBtn.type = 'button';
    newBtn.className = 'nh-icon-btn';
    newBtn.setAttribute('aria-label', 'New Folder');
    newBtn.title = 'New Folder';
    newBtn.appendChild(svgIcon('plus-circle', 21));
    newBtn.addEventListener('click', () => {
      showNewFolderForm = !showNewFolderForm;
      renderModal();
    });
    headActions.appendChild(newBtn);
  } else if (activeModalSection === 'downloads') {
    const addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.className = 'nh-icon-btn';
    addBtn.setAttribute('aria-label', 'Add to Downloads');
    addBtn.title = 'Add to Downloads';
    addBtn.appendChild(svgIcon('plus-circle', 21));
    addBtn.addEventListener('click', () => triggerHiddenUpload('Downloads', '', true));
    headActions.appendChild(addBtn);
  } else if (activeModalSection === 'history') {
    if (counts.history > 0) {
      const clrBtn = document.createElement('button');
      clrBtn.type = 'button';
      clrBtn.className = 'nh-icon-btn';
      clrBtn.setAttribute('aria-label', 'Clear History');
      clrBtn.title = 'Clear History';
      clrBtn.appendChild(svgIcon('trash', 19));
      clrBtn.addEventListener('click', () => {
        videoHistory = [];
        saveVideoHistory([]);
        clearVideoPlayLog();
        appState?.clearRecentlyPlayed();
        renderModal();
        refreshMostPlayedPanels();
      });
      headActions.appendChild(clrBtn);
    }
  } else if (activeModalSection === 'playlist') {
    const newPlBtn = document.createElement('button');
    newPlBtn.type = 'button';
    newPlBtn.className = 'nh-icon-btn';
    newPlBtn.setAttribute('aria-label', 'New Playlist');
    newPlBtn.title = 'New Playlist';
    newPlBtn.appendChild(svgIcon('plus-circle', 21));
    newPlBtn.addEventListener('click', () => {
      showNewPlaylistForm = !showNewPlaylistForm;
      renderModal();
    });
    headActions.appendChild(newPlBtn);
  } else if (activeModalSection === 'private' && appState) {
    if (appState.gestureLockEnabled && appState.isSecurityUnlocked) {
      const lockBtn = document.createElement('button');
      lockBtn.type = 'button';
      lockBtn.className = 'nh-icon-btn';
      lockBtn.setAttribute('aria-label', 'Lock Now');
      lockBtn.title = 'Lock Now';
      lockBtn.appendChild(svgIcon('lock', 19));
      lockBtn.addEventListener('click', () => {
        appState?.lockNow();
        closeModal();
      });
      headActions.appendChild(lockBtn);
    }
  }

  head.appendChild(headActions);
  modalRootEl.appendChild(head);

  // Expandable search bar
  if (showPageSearch && (activeModalSection !== 'private' || (appState?.gestureLockEnabled && appState?.isSecurityUnlocked))) {
    const searchWrap = document.createElement('div');
    searchWrap.className = 'nh-search-bar-wrap';
    const searchBox = document.createElement('div');
    searchBox.className = 'nh-search-box';
    searchBox.appendChild(svgIcon('search', 16));
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'nh-search-input';
    input.value = modalSearchQuery;
    input.placeholder = `Search ${secInfo.label.toLowerCase()}...`;
    let searchDebounceTimer: number | null = null;
    input.addEventListener('input', () => {
      modalSearchQuery = input.value;
      if (searchDebounceTimer !== null) window.clearTimeout(searchDebounceTimer);
      searchDebounceTimer = window.setTimeout(() => {
        searchDebounceTimer = null;
        const bodyEl = modalRootEl?.querySelector('.nh-body') as HTMLElement | null;
        if (bodyEl) renderModalBodyInto(bodyEl);
      }, 80);
    });
    searchBox.appendChild(input);
    if (modalSearchQuery) {
      const clr = document.createElement('button');
      clr.type = 'button';
      clr.className = 'nh-icon-btn';
      clr.style.minWidth = '34px';
      clr.style.minHeight = '34px';
      clr.appendChild(svgIcon('close', 15));
      clr.addEventListener('click', () => {
        modalSearchQuery = '';
        renderModal();
      });
      searchBox.appendChild(clr);
    }
    searchWrap.appendChild(searchBox);
    modalRootEl.appendChild(searchWrap);
  }

  // Full-Page Scroll Content
  const scrollArea = document.createElement('div');
  scrollArea.className = 'nh-page-scroll';

  const inner = document.createElement('div');
  inner.className = 'nh-page-inner';

  const subRow = document.createElement('div');
  subRow.className = 'nh-subheader-row';

  const subLabel = document.createElement('span');
  subLabel.className = 'nh-subheader-label';
  subLabel.textContent = getSectionSubheader(activeModalSection, counts[activeModalSection]);
  subRow.appendChild(subLabel);

  if (activeModalSection === 'video') {
    subRow.appendChild(
      createSegmentedControl(
        [
          { id: 'all', label: 'All' },
          { id: 'favorites', label: 'Favorites' },
        ],
        modalSubFilter === 'favorites' ? 'favorites' : 'all',
        (id) => {
          modalSubFilter = id;
          renderModal();
        }
      )
    );
  } else if (activeModalSection === 'favorites') {
    subRow.appendChild(
      createSegmentedControl(
        [
          { id: 'all', label: 'All' },
          { id: 'audio', label: 'Audio' },
          { id: 'video', label: 'Video' },
          { id: 'pdf', label: 'PDF' },
        ],
        modalSubFilter,
        (id) => {
          modalSubFilter = id;
          renderModal();
        }
      )
    );
  } else if (activeModalSection === 'history') {
    subRow.appendChild(
      createSegmentedControl(
        [
          { id: 'all', label: 'Recent' },
          { id: 'most-played', label: 'Most Played' },
        ],
        modalSubFilter === 'most-played' ? 'most-played' : 'all',
        (id) => {
          modalSubFilter = id;
          renderModal();
        }
      )
    );
  }

  inner.appendChild(subRow);

  const body = document.createElement('div');
  body.className = 'nh-body';
  renderModalBodyInto(body);
  inner.appendChild(body);

  scrollArea.appendChild(inner);
  modalRootEl.appendChild(scrollArea);

  if (prevScrollTop > 0) {
    scrollArea.scrollTop = prevScrollTop;
  }
}

function createSegmentedControl(
  items: Array<{ id: string; label: string }>,
  activeId: string,
  onSelect: (id: string) => void
): HTMLElement {
  const seg = document.createElement('div');
  seg.className = 'nh-seg';
  for (const it of items) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'nh-seg-btn';
    b.setAttribute('data-active', String(it.id === activeId));
    b.textContent = it.label;
    b.addEventListener('click', () => onSelect(it.id));
    seg.appendChild(b);
  }
  return seg;
}

function renderModalBodyInto(body: HTMLElement): void {
  body.innerHTML = '';
  if (!appState || !activeModalSection) return;
  const q = modalSearchQuery.trim().toLowerCase();

  if (activeModalSection === 'video') {
    let videos = getVideoEntriesVisible();
    if (modalSubFilter === 'favorites') {
      videos = videos.filter((v) => isVideoFavoriteEntry(v));
    }
    if (q) {
      videos = videos.filter(
        (v) =>
          v.name.toLowerCase().includes(q) ||
          (v.folderPath || '').toLowerCase().includes(q)
      );
    }
    if (videos.length === 0) {
      const isFavFilter = modalSubFilter === 'favorites';
      const emptyEl = createEmptyState(
        'video',
        isFavFilter ? 'No favorite videos yet' : 'No videos found',
        isFavFilter
          ? 'Tap the heart on any video to keep it in your Favorites.'
          : 'Add individual videos, or use Batch Import (1 GB each) for 100+ videos.',
        'Add Video',
        () => {
          triggerHiddenUpload('', 'video/*,.mkv,.avi,.mov,.wmv,.flv,.webm,.srt,.vtt,.ass,.ssa', true);
        }
      );
      if (!isFavFilter) {
        const batchBtn = document.createElement('button');
        batchBtn.type = 'button';
        batchBtn.className = 'nh-empty-btn';
        batchBtn.style.marginTop = '8px';
        batchBtn.textContent = 'Batch Import (1 GB each)';
        batchBtn.addEventListener('click', () => openVideoBatchModal());
        emptyEl.appendChild(batchBtn);
      }
      body.appendChild(emptyEl);
      return;
    }

    const appendProgressBar = (row: HTMLElement, wp: VideoWatchProgress): HTMLElement => {
      if (!wp.hasProgress || wp.percent <= 0) return row;
      row.style.position = 'relative';
      row.style.overflow = 'hidden';
      const track = document.createElement('div');
      track.setAttribute('aria-label', `${wp.percent}% watched`);
      track.style.position = 'absolute';
      track.style.left = '0';
      track.style.right = '0';
      track.style.bottom = '0';
      track.style.height = '3px';
      track.style.background = 'rgba(255, 255, 255, 0.22)';
      track.style.pointerEvents = 'none';
      const fill = document.createElement('div');
      fill.style.height = '100%';
      fill.style.width = `${Math.max(2, Math.min(100, wp.percent))}%`;
      fill.style.background = wp.completed ? '#4ade80' : '#ffffff';
      track.appendChild(fill);
      row.appendChild(track);
      return row;
    };

    for (const v of videos) {
      const vm = appState.videoMetaMap[v.id];
      const res = vm?.videoHeight ? `${Math.min(vm.videoWidth || vm.videoHeight, vm.videoHeight)}p` : '';
      const dur = vm?.duration ? formatDuration(vm.duration) : '';
      const ext = (v.extension || v.name.split('.').pop() || '').toUpperCase();
      const wp = getVideoWatchProgress(v.id, vm?.duration || 0, `video:${v.name}:${v.size}`);
      const sub = [res, dur, ext, wp.hasProgress ? `${wp.percent}%` : formatBytes(v.size)].filter(Boolean).join(' · ');
      const isFav = isVideoFavoriteEntry(v);

      const mp3Btn = document.createElement('button');
      mp3Btn.type = 'button';
      mp3Btn.className = 'nh-icon-btn';
      mp3Btn.setAttribute('aria-label', 'Convert to MP3');
      mp3Btn.title = 'Convert to MP3';
      mp3Btn.style.fontSize = '11px';
      mp3Btn.style.fontWeight = '700';
      mp3Btn.style.letterSpacing = '0.03em';
      mp3Btn.textContent = 'MP3';
      mp3Btn.addEventListener('click', (e) => {
        e.stopPropagation();
        openVideoToMp3(v);
      });

      const favBtn = document.createElement('button');
      favBtn.type = 'button';
      favBtn.className = 'nh-icon-btn';
      favBtn.setAttribute('aria-label', isFav ? 'Remove from favorites' : 'Add to favorites');
      favBtn.setAttribute('aria-pressed', String(isFav));
      favBtn.appendChild(svgIcon(isFav ? 'heart-filled' : 'heart', 18));
      favBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        toggleVideoFavorite(v);
      });

      const row = createMediaRow('video', stripExt(v.name), sub, () => playOrOpenEntry(v), [mp3Btn, favBtn]);
      body.appendChild(appendProgressBar(row, wp));
    }
    return;
  }

  if (activeModalSection === 'folders') {
    const curFolder = activeHubFolderPath !== null ? normalizeFolderPath(activeHubFolderPath) : null;

    if (showNewFolderForm) {
      const form = document.createElement('form');
      form.className = 'nh-form-box';
      const inp = document.createElement('input');
      inp.type = 'text';
      inp.className = 'nh-input';
      inp.placeholder = curFolder ? `New subfolder inside "${curFolder}"...` : 'New folder name...';
      inp.required = true;
      const row = document.createElement('div');
      row.style.display = 'flex';
      row.style.justifyContent = 'flex-end';
      row.style.gap = '8px';
      const cancel = document.createElement('button');
      cancel.type = 'button';
      cancel.className = 'nh-btn';
      cancel.textContent = 'Cancel';
      cancel.addEventListener('click', () => {
        showNewFolderForm = false;
        renderModal();
      });
      const submit = document.createElement('button');
      submit.type = 'submit';
      submit.className = 'nh-btn nh-btn-primary';
      submit.textContent = 'Create Folder';
      row.appendChild(cancel);
      row.appendChild(submit);
      form.appendChild(inp);
      form.appendChild(row);
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        const name = inp.value.trim();
        if (name && appState) {
          const full = curFolder ? `${curFolder}/${name}` : name;
          saveCustomVideoFolder(full);
          appState.createFolder(curFolder || '', name);
          showNewFolderForm = false;
          renderModal();
        }
      });
      body.appendChild(form);
    }

    // Inside a specific folder: show subfolders + videos + songs/files right here (NO redirect to Internal Storage!)
    if (curFolder !== null) {
      const bar = document.createElement('div');
      bar.style.display = 'flex';
      bar.style.flexWrap = 'wrap';
      bar.style.alignItems = 'center';
      bar.style.justifyContent = 'space-between';
      bar.style.gap = '8px';
      bar.style.padding = '2px 2px 10px';
      bar.style.borderBottom = '1px solid rgba(255,255,255,0.08)';
      bar.style.marginBottom = '8px';

      const pathLabel = document.createElement('span');
      pathLabel.style.fontSize = '12px';
      pathLabel.style.color = 'rgba(212,212,216,0.78)';
      pathLabel.style.overflow = 'hidden';
      pathLabel.style.textOverflow = 'ellipsis';
      pathLabel.style.whiteSpace = 'nowrap';
      pathLabel.style.flex = '1';
      pathLabel.style.minWidth = '120px';
      pathLabel.textContent = curFolder ? `Folders / ${curFolder.split('/').join(' / ')}` : 'Folders';
      bar.appendChild(pathLabel);

      const barBtns = document.createElement('div');
      barBtns.style.display = 'flex';
      barBtns.style.alignItems = 'center';
      barBtns.style.gap = '6px';

      const sortBtn = document.createElement('button');
      sortBtn.type = 'button';
      sortBtn.className = 'nh-btn';
      sortBtn.style.minHeight = '32px';
      sortBtn.style.padding = '0 10px';
      sortBtn.style.fontSize = '11.5px';
      sortBtn.textContent =
        hubFolderSort === 'numeric' ? 'Sort: 1–99' : hubFolderSort === 'alpha' ? 'Sort: A–Z' : 'Sort: Date';
      sortBtn.title = 'Cycle sort mode (Numeric 1,2,10 / A–Z / Date)';
      sortBtn.addEventListener('click', () => {
        hubFolderSort =
          hubFolderSort === 'numeric' ? 'alpha' : hubFolderSort === 'alpha' ? 'dateAdded' : 'numeric';
        hubFolderSortDir = hubFolderSort === 'dateAdded' ? 'desc' : 'asc';
        renderModal();
      });
      barBtns.appendChild(sortBtn);

      const dirAscBtn = document.createElement('button');
      dirAscBtn.type = 'button';
      dirAscBtn.className = hubFolderSortDir === 'asc' ? 'nh-btn nh-btn-primary' : 'nh-btn';
      dirAscBtn.style.minHeight = '32px';
      dirAscBtn.style.padding = '0 8px';
      dirAscBtn.style.fontSize = '11px';
      dirAscBtn.textContent = '↑ Asc';
      dirAscBtn.title = 'Sort Ascending';
      dirAscBtn.addEventListener('click', () => {
        hubFolderSortDir = 'asc';
        renderModal();
      });
      barBtns.appendChild(dirAscBtn);

      const dirDescBtn = document.createElement('button');
      dirDescBtn.type = 'button';
      dirDescBtn.className = hubFolderSortDir === 'desc' ? 'nh-btn nh-btn-primary' : 'nh-btn';
      dirDescBtn.style.minHeight = '32px';
      dirDescBtn.style.padding = '0 8px';
      dirDescBtn.style.fontSize = '11px';
      dirDescBtn.textContent = '↓ Desc';
      dirDescBtn.title = 'Sort Descending';
      dirDescBtn.addEventListener('click', () => {
        hubFolderSortDir = 'desc';
        renderModal();
      });
      barBtns.appendChild(dirDescBtn);

      const filesBtn = document.createElement('button');
      filesBtn.type = 'button';
      filesBtn.className = 'nh-btn';
      filesBtn.style.minHeight = '32px';
      filesBtn.style.padding = '0 10px';
      filesBtn.style.fontSize = '11.5px';
      filesBtn.title = 'Open this folder in Internal Files Manager';
      filesBtn.textContent = 'Files';
      filesBtn.addEventListener('click', () => jumpToFilesFolder(curFolder));
      barBtns.appendChild(filesBtn);

      bar.appendChild(barBtns);
      body.appendChild(bar);

      const visible = getVisibleFiles();
      const prefix = curFolder ? `${curFolder}/` : '';
      const subMap = new Map<string, { path: string; name: string; total: number; videos: number; audio: number }>();
      const ensureSub = (subPath: string) => {
        if (!subMap.has(subPath)) {
          const parts = subPath.split('/');
          subMap.set(subPath, {
            path: subPath,
            name: parts[parts.length - 1] || subPath,
            total: 0,
            videos: 0,
            audio: 0,
          });
        }
        return subMap.get(subPath)!;
      };

      const folderPool = Array.from(new Set([...(appState?.folders || []), ...loadCustomVideoFolders()]));
      for (const fRaw of folderPool) {
        const fp = normalizeFolderPath(fRaw);
        if (!fp || fp === curFolder) continue;
        if (curFolder === '') {
          ensureSub(fp.split('/')[0]);
        } else if (fp.startsWith(prefix)) {
          const child = fp.slice(prefix.length).split('/')[0];
          if (child) ensureSub(`${curFolder}/${child}`);
        }
      }

      const directVideos: HubFileEntry[] = [];
      const directOther: HubFileEntry[] = [];
      for (const entry of visible) {
        const fp = normalizeFolderPath(entry.folderPath);
        if (fp === curFolder) {
          if (entry.category === 'video') directVideos.push(entry);
          else directOther.push(entry);
        } else if (curFolder === '' ? !!fp : fp.startsWith(prefix)) {
          const child = (curFolder === '' ? fp : fp.slice(prefix.length)).split('/')[0];
          if (child) {
            const subPath = curFolder ? `${curFolder}/${child}` : child;
            const st = ensureSub(subPath);
            st.total += 1;
            if (entry.category === 'video') st.videos += 1;
            if (entry.category === 'audio') st.audio += 1;
          }
        }
      }

      const dirMult = hubFolderSortDir === 'asc' ? 1 : -1;
      const sortEntry = (a: HubFileEntry, b: HubFileEntry) => {
        if (hubFolderSort === 'dateAdded') return ((a.lastModified || 0) - (b.lastModified || 0)) * dirMult;
        if (hubFolderSort === 'alpha') {
          return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) * dirMult;
        }
        return compareHubNamesNumeric(a.name, b.name) * dirMult;
      };

      const subfolders = Array.from(subMap.values())
        .filter((s) => !q || s.name.toLowerCase().includes(q) || s.path.toLowerCase().includes(q))
        .sort((a, b) => compareHubNamesNumeric(a.name, b.name) * dirMult);
      const videosInFolder = directVideos
        .filter((v) => !q || v.name.toLowerCase().includes(q))
        .sort(sortEntry);
      const otherInFolder = directOther
        .filter((x) => !q || x.name.toLowerCase().includes(q))
        .sort(sortEntry);

      if (subfolders.length === 0 && videosInFolder.length === 0 && otherInFolder.length === 0) {
        body.appendChild(
          createEmptyState(
            'video',
            q ? 'No matching items in this folder' : 'No videos or files in this folder yet',
            'Upload videos directly into this folder to watch them right here.',
            'Upload videos here',
            () => {
              if (!appState) return;
              triggerDirectVideoUploadToFolder(curFolder, appState.uploadToFolder);
            },
          ),
        );
        return;
      }

      if (subfolders.length > 0) {
        for (const sf of subfolders) {
          const metaParts = [
            `${sf.total} ${sf.total === 1 ? 'file' : 'files'}`,
            sf.videos > 0 ? `${sf.videos} video${sf.videos === 1 ? '' : 's'}` : '',
            sf.audio > 0 ? `${sf.audio} audio` : '',
          ].filter(Boolean);
          const upSub = document.createElement('button');
          upSub.type = 'button';
          upSub.className = 'nh-btn';
          upSub.style.minHeight = '32px';
          upSub.style.padding = '0 9px';
          upSub.style.fontSize = '11px';
          upSub.textContent = 'Upload here';
          upSub.addEventListener('click', (e) => {
            e.stopPropagation();
            if (!appState) return;
            triggerDirectVideoUploadToFolder(sf.path, appState.uploadToFolder);
          });
          body.appendChild(
            createMediaRow(
              'folders',
              sf.name,
              metaParts.join(' · '),
              () => openHubFolder(sf.path),
              [upSub],
            ),
          );
        }
      }

      if (videosInFolder.length > 0) {
        const vHead = document.createElement('div');
        vHead.style.padding = '10px 6px 4px';
        vHead.style.fontSize = '11.5px';
        vHead.style.fontWeight = '700';
        vHead.style.textTransform = 'uppercase';
        vHead.style.letterSpacing = '0.06em';
        vHead.style.color = 'rgba(147,197,253,0.9)';
        vHead.textContent = `Videos (${videosInFolder.length})`;
        body.appendChild(vHead);

        for (const v of videosInFolder) {
          const vm = appState.videoMetaMap[v.id];
          const res = vm?.videoHeight ? `${Math.min(vm.videoWidth || vm.videoHeight, vm.videoHeight)}p` : '';
          const dur = vm?.duration ? formatDuration(vm.duration) : '';
          const ext = (v.extension || v.name.split('.').pop() || '').toUpperCase();
          const wp = getVideoWatchProgress(v.id, vm?.duration || 0, `video:${v.name}:${v.size}`);
          const sub = [res, dur, ext, wp.hasProgress ? `${wp.percent}%` : formatBytes(v.size)].filter(Boolean).join(' · ');
          const isFav = isVideoFavoriteEntry(v);

          const mp3Btn = document.createElement('button');
          mp3Btn.type = 'button';
          mp3Btn.className = 'nh-icon-btn';
          mp3Btn.setAttribute('aria-label', 'Convert to MP3');
          mp3Btn.title = 'Convert to MP3';
          mp3Btn.style.fontSize = '11px';
          mp3Btn.style.fontWeight = '700';
          mp3Btn.textContent = 'MP3';
          mp3Btn.addEventListener('click', (e) => {
            e.stopPropagation();
            openVideoToMp3(v);
          });

          const favBtn = document.createElement('button');
          favBtn.type = 'button';
          favBtn.className = 'nh-icon-btn';
          favBtn.setAttribute('aria-label', isFav ? 'Remove from favorites' : 'Add to favorites');
          favBtn.setAttribute('aria-pressed', String(isFav));
          favBtn.appendChild(svgIcon(isFav ? 'heart-filled' : 'heart', 18));
          favBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            toggleVideoFavorite(v);
          });

          const row = createMediaRow('video', stripExt(v.name), sub, () => playOrOpenEntry(v), [mp3Btn, favBtn]);
          if (wp.hasProgress && wp.percent > 0) {
            row.style.position = 'relative';
            row.style.overflow = 'hidden';
            const track = document.createElement('div');
            track.setAttribute('aria-label', `${wp.percent}% watched`);
            track.style.position = 'absolute';
            track.style.left = '0';
            track.style.right = '0';
            track.style.bottom = '0';
            track.style.height = '3px';
            track.style.background = 'rgba(255, 255, 255, 0.22)';
            track.style.pointerEvents = 'none';
            const fill = document.createElement('div');
            fill.style.height = '100%';
            fill.style.width = `${Math.max(2, Math.min(100, wp.percent))}%`;
            fill.style.background = wp.completed ? '#4ade80' : '#ffffff';
            track.appendChild(fill);
            row.appendChild(track);
          }
          body.appendChild(row);
        }
      }

      if (otherInFolder.length > 0) {
        const oHead = document.createElement('div');
        oHead.style.padding = '12px 6px 4px';
        oHead.style.fontSize = '11.5px';
        oHead.style.fontWeight = '700';
        oHead.style.textTransform = 'uppercase';
        oHead.style.letterSpacing = '0.06em';
        oHead.style.color = 'rgba(212,212,216,0.72)';
        oHead.textContent = `Audio & Other Files (${otherInFolder.length})`;
        body.appendChild(oHead);

        for (const item of otherInFolder) {
          const icon =
            item.category === 'audio' ? 'audio' : item.category === 'pdf' ? 'pdf' : 'file';
          const ext = (item.extension || item.name.split('.').pop() || '').toUpperCase();
          const sub = [ext, formatBytes(item.size)].filter(Boolean).join(' · ');
          body.appendChild(
            createMediaRow(icon, stripExt(item.name), sub, () => playOrOpenEntry(item), []),
          );
        }
      }
      return;
    }

    let folders = getUniqueFolderList();
    if (q) {
      folders = folders.filter(
        (f) => f.name.toLowerCase().includes(q) || f.path.toLowerCase().includes(q)
      );
    }
    if (folders.length === 0 && !showNewFolderForm) {
      body.appendChild(
        createEmptyState(
          'folders',
          'No folders yet',
          'Scan internal storage, upload a folder, or create a new folder to organize videos & songs.',
          'New Folder',
          () => {
            showNewFolderForm = true;
            renderModal();
          }
        )
      );
      return;
    }

    for (const f of folders) {
      const parts = [
        `${f.count} ${f.count === 1 ? 'file' : 'files'}`,
        f.videoCount > 0 ? `${f.videoCount} video${f.videoCount === 1 ? '' : 's'}` : '',
        f.audioCount > 0 ? `${f.audioCount} audio` : '',
        f.locked ? 'Protected' : '',
        f.path !== f.name ? f.path : '',
      ].filter(Boolean);
      const trailing: HTMLElement[] = [];
      const upBtn = document.createElement('button');
      upBtn.type = 'button';
      upBtn.className = 'nh-btn';
      upBtn.style.minHeight = '32px';
      upBtn.style.padding = '0 9px';
      upBtn.style.fontSize = '11px';
      upBtn.title = `Upload videos directly into ${f.name}`;
      upBtn.textContent = 'Upload here';
      upBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (!appState) return;
        triggerDirectVideoUploadToFolder(f.path, appState.uploadToFolder);
      });
      trailing.push(upBtn);
      if (f.locked) {
        const b = document.createElement('span');
        b.className = 'nh-icon-btn';
        b.style.pointerEvents = 'none';
        b.appendChild(svgIcon('lock', 16));
        trailing.push(b);
      }
      body.appendChild(
        createMediaRow(
          'folders',
          f.name,
          parts.join(' · '),
          () => openHubFolder(f.path),
          trailing
        )
      );
    }
    return;
  }

  if (activeModalSection === 'favorites') {
    let items = getFavoriteItems();
    if (modalSubFilter !== 'all') {
      items = items.filter((it) => it.kind === modalSubFilter);
    }
    if (q) {
      items = items.filter(
        (it) =>
          it.title.toLowerCase().includes(q) || it.subtitle.toLowerCase().includes(q)
      );
    }
    if (items.length === 0) {
      body.appendChild(
        createEmptyState(
          'favorites',
          'No favorites yet',
          'Heart songs, videos, or star PDFs to collect them here in one place.'
        )
      );
      return;
    }
    for (const it of items) {
      const unfav = document.createElement('button');
      unfav.type = 'button';
      unfav.className = 'nh-icon-btn';
      unfav.setAttribute('aria-label', 'Remove from favorites');
      unfav.appendChild(svgIcon('heart-filled', 18));
      unfav.addEventListener('click', (e) => {
        e.stopPropagation();
        if (it.kind === 'video') toggleVideoFavorite(it.entry);
        else if (it.kind === 'audio') appState?.toggleSongFavorite(it.favSourceId || it.entry.id);
        else appState?.togglePdfStar(it.entry.id);
      });
      body.appendChild(
        createMediaRow(
          it.kind === 'video' ? 'video' : it.kind === 'audio' ? 'audio' : 'pdf',
          it.title,
          it.subtitle,
          () => {
            if (it.missingFile) {
              appState?.showToast?.(
                it.kind === 'audio' ? 'Re-add this song file to play it' : 'Re-add this video file to play it'
              );
              return;
            }
            playOrOpenEntry(it.entry);
          },
          [unfav]
        )
      );
    }
    return;
  }

  if (activeModalSection === 'downloads') {
    let dls = getVisibleFiles().filter(isDownloadFile);
    if (q) {
      dls = dls.filter(
        (d) =>
          d.name.toLowerCase().includes(q) ||
          (d.folderPath || '').toLowerCase().includes(q)
      );
    }
    if (dls.length === 0) {
      body.appendChild(
        createEmptyState(
          'downloads',
          'No files in Downloads yet',
          'Files inside Download / Downloads folders appear here automatically, or add files directly to Downloads.',
          'Add to Downloads',
          () => triggerHiddenUpload('Downloads', '', true)
        )
      );
      return;
    }
    for (const d of dls) {
      const iconKind: 'video' | 'audio' | 'pdf' | 'file' =
        d.category === 'video'
          ? 'video'
          : d.category === 'audio'
          ? 'audio'
          : d.category === 'pdf'
          ? 'pdf'
          : 'file';
      const sub = [
        (d.category || 'file').toUpperCase(),
        formatBytes(d.size),
        normalizeFolderPath(d.folderPath),
      ]
        .filter(Boolean)
        .join(' · ');
      body.appendChild(
        createMediaRow(iconKind, stripExt(d.name), sub, () => playOrOpenEntry(d), [])
      );
    }
    return;
  }

  if (activeModalSection === 'history') {
    if (modalSubFilter === 'most-played') {
      renderMostPlayedView(body, getMostPlayedDeps(), { hideHeading: true });
      return;
    }
    let hist = getHistoryItems();
    if (q) {
      hist = hist.filter(
        (h) =>
          h.title.toLowerCase().includes(q) || h.subtitle.toLowerCase().includes(q)
      );
    }
    if (hist.length === 0) {
      body.appendChild(
        createEmptyState(
          'history',
          'No playback history yet',
          'Any video, song, or PDF you open appears here in chronological order.'
        )
      );
      return;
    }
    for (const h of hist) {
      body.appendChild(
        createMediaRow(
          h.kind === 'video' ? 'video' : h.kind === 'audio' ? 'audio' : 'pdf',
          h.title,
          h.subtitle,
          () => {
            if (h.entry) playOrOpenEntry(h.entry);
          },
          []
        )
      );
    }
    return;
  }

  if (activeModalSection === 'playlist') {
    if (showNewPlaylistForm) {
      const form = document.createElement('form');
      form.className = 'nh-form-box';
      const inp = document.createElement('input');
      inp.type = 'text';
      inp.className = 'nh-input';
      inp.placeholder = 'Playlist name...';
      inp.required = true;
      form.appendChild(inp);

      if (appState.audioEntries.length > 0) {
        const pickNote = document.createElement('div');
        pickNote.style.fontSize = '12px';
        pickNote.style.color = 'rgba(161, 161, 170, 0.9)';
        pickNote.textContent = `Optional: select songs to include (${selectedNewPlaylistTracks.size} selected)`;
        form.appendChild(pickNote);

        const filterInp = document.createElement('input');
        filterInp.type = 'search';
        filterInp.className = 'nh-input';
        filterInp.placeholder = 'Search songs...';
        filterInp.value = newPlaylistFilterQuery;
        filterInp.style.minHeight = '36px';
        filterInp.style.fontSize = '12.5px';
        form.appendChild(filterInp);

        const listBox = document.createElement('div');
        listBox.style.maxHeight = '190px';
        listBox.style.overflowY = 'auto';
        listBox.style.display = 'flex';
        listBox.style.flexDirection = 'column';
        listBox.style.gap = '2px';

        const renderPickRows = () => {
          listBox.innerHTML = '';
          const fq = newPlaylistFilterQuery.trim().toLowerCase();
          const filtered = fq
            ? appState!.audioEntries.filter((tr) => {
                const tm = appState!.trackMetaMap[tr.id];
                return (
                  (tm?.title || '').toLowerCase().includes(fq) ||
                  (tm?.artist || '').toLowerCase().includes(fq) ||
                  tr.name.toLowerCase().includes(fq)
                );
              })
            : appState!.audioEntries;
          const visible = filtered.slice(0, 120);
          if (visible.length === 0) {
            const emptyMsg = document.createElement('div');
            emptyMsg.style.fontSize = '12px';
            emptyMsg.style.color = 'rgba(161, 161, 170, 0.7)';
            emptyMsg.style.padding = '8px 6px';
            emptyMsg.textContent = 'No matching songs found.';
            listBox.appendChild(emptyMsg);
            return;
          }
          for (const tr of visible) {
            const lbl = document.createElement('label');
            lbl.style.display = 'flex';
            lbl.style.alignItems = 'center';
            lbl.style.gap = '8px';
            lbl.style.minHeight = '36px';
            lbl.style.padding = '2px 6px';
            lbl.style.fontSize = '12.5px';
            lbl.style.cursor = 'pointer';
            const cb = document.createElement('input');
            cb.type = 'checkbox';
            cb.checked = selectedNewPlaylistTracks.has(tr.id);
            cb.addEventListener('change', () => {
              if (cb.checked) selectedNewPlaylistTracks.add(tr.id);
              else selectedNewPlaylistTracks.delete(tr.id);
              pickNote.textContent = `Optional: select songs to include (${selectedNewPlaylistTracks.size} selected)`;
            });
            const sp = document.createElement('span');
            sp.style.overflow = 'hidden';
            sp.style.textOverflow = 'ellipsis';
            sp.style.whiteSpace = 'nowrap';
            const tm = appState!.trackMetaMap[tr.id];
            sp.textContent = tm?.title || stripExt(tr.name);
            lbl.appendChild(cb);
            lbl.appendChild(sp);
            listBox.appendChild(lbl);
          }
          if (filtered.length > 120) {
            const more = document.createElement('div');
            more.style.fontSize = '11px';
            more.style.color = 'rgba(161, 161, 170, 0.72)';
            more.style.padding = '4px 6px';
            more.textContent = `Showing first 120 of ${filtered.length}. Use search to narrow down.`;
            listBox.appendChild(more);
          }
        };
        filterInp.addEventListener('input', () => {
          newPlaylistFilterQuery = filterInp.value;
          renderPickRows();
        });
        renderPickRows();
        form.appendChild(listBox);
      }

      const row = document.createElement('div');
      row.style.display = 'flex';
      row.style.justifyContent = 'flex-end';
      row.style.gap = '8px';
      const cancel = document.createElement('button');
      cancel.type = 'button';
      cancel.className = 'nh-btn';
      cancel.textContent = 'Cancel';
      cancel.addEventListener('click', () => {
        showNewPlaylistForm = false;
        selectedNewPlaylistTracks.clear();
        newPlaylistFilterQuery = '';
        renderModal();
      });
      const submit = document.createElement('button');
      submit.type = 'submit';
      submit.className = 'nh-btn nh-btn-primary';
      submit.textContent = 'Create Playlist';
      row.appendChild(cancel);
      row.appendChild(submit);
      form.appendChild(row);
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        const name = inp.value.trim();
        if (!name || !appState) return;
        const picked = Array.from(selectedNewPlaylistTracks);
        pendingExpandPlaylistName = name;
        if (picked.length > 0) {
          appState.createPlaylistWithTracks(name, picked);
        } else {
          appState.createPlaylist(name);
        }
        showNewPlaylistForm = false;
        selectedNewPlaylistTracks.clear();
        newPlaylistFilterQuery = '';
        renderModal();
      });
      body.appendChild(form);
    }

    let pls = appState.playlists || [];
    if (q) {
      pls = pls.filter((p) => p.name.toLowerCase().includes(q));
    }
    if (pls.length === 0 && !showNewPlaylistForm) {
      body.appendChild(
        createEmptyState(
          'playlist',
          'No playlists yet.',
          'Create your first one!',
          'Add',
          () => {
            showNewPlaylistForm = true;
            renderModal();
          }
        )
      );
      return;
    }

    const applyReorder = (playlistId: string, nextIds: string[]) => {
      if (!appState) return;
      if (typeof appState.reorderPlaylistTracks === 'function') {
        appState.reorderPlaylistTracks(playlistId, nextIds);
      } else {
        appState.showToast('Reordering is updating — please reload once.');
      }
    };

    const audioById = new Map(appState.audioEntries.map((a) => [a.id, a]));
    for (const pl of pls) {
      const validTracks = pl.trackIds.map((id) => audioById.get(id)).filter((x): x is HubFileEntry => !!x);
      const totalDur = validTracks.reduce((acc, t) => acc + (appState!.trackMetaMap[t.id]?.duration || 0), 0);
      const sub = [
        `${validTracks.length} ${validTracks.length === 1 ? 'track' : 'tracks'}`,
        totalDur > 0 ? formatDuration(totalDur) : '',
        pl.isSmart ? 'Smart' : '',
      ]
        .filter(Boolean)
        .join(' · ');

      const playBtn = document.createElement('button');
      playBtn.type = 'button';
      playBtn.className = 'nh-icon-btn';
      playBtn.setAttribute('aria-label', `Play ${pl.name}`);
      playBtn.appendChild(svgIcon('play', 17));
      playBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (validTracks.length > 0 && appState) {
          closeModal();
          appState.playAudioTrack(
            validTracks[0].id,
            validTracks.map((t) => t.id)
          );
          appState.setWorkspace('audio');
        } else {
          appState?.showToast('Playlist has no playable tracks yet');
        }
      });

      const plActions: HTMLElement[] = [playBtn];
      if (!pl.isSmart) {
        const reorderBtn = document.createElement('button');
        reorderBtn.type = 'button';
        reorderBtn.className = 'nh-icon-btn';
        reorderBtn.title = 'Add or reorder songs';
        reorderBtn.setAttribute('aria-label', `Reorder ${pl.name}`);
        reorderBtn.appendChild(svgIcon('arrow-up-down', 15));
        reorderBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          expandedPlaylistId = expandedPlaylistId === pl.id ? null : pl.id;
          addSongsPlaylistId = null;
          selectedAddSongsTracks.clear();
          addSongsFilterQuery = '';
          renderModal();
        });
        plActions.push(reorderBtn);
      }

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'nh-icon-btn';
      delBtn.setAttribute('aria-label', `Delete ${pl.name}`);
      delBtn.appendChild(svgIcon('trash', 16));
      delBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (expandedPlaylistId === pl.id) expandedPlaylistId = null;
        if (addSongsPlaylistId === pl.id) addSongsPlaylistId = null;
        appState?.deletePlaylist(pl.id);
      });
      plActions.push(delBtn);

      body.appendChild(
        createMediaRow(
          'playlist',
          pl.name,
          sub,
          () => {
            expandedPlaylistId = expandedPlaylistId === pl.id ? null : pl.id;
            if (expandedPlaylistId !== pl.id) {
              addSongsPlaylistId = null;
              selectedAddSongsTracks.clear();
              addSongsFilterQuery = '';
            }
            renderModal();
          },
          plActions
        )
      );

      if (expandedPlaylistId === pl.id) {
        const subBox = document.createElement('div');
        subBox.className = 'nh-pl-subbox';

        if (!pl.isSmart) {
          const toolbar = document.createElement('div');
          toolbar.className = 'nh-pl-toolbar';
          const hint = document.createElement('span');
          hint.className = 'nh-pl-hint';
          hint.textContent =
            validTracks.length >= 2 ? 'Use ↑ ↓ or drag rows to reorder' : 'Custom playlist order is saved';
          const addBtn = document.createElement('button');
          addBtn.type = 'button';
          addBtn.className = 'nh-pl-add-btn';
          addBtn.appendChild(svgIcon('plus', 13));
          const addTxt = document.createElement('span');
          addTxt.textContent = addSongsPlaylistId === pl.id ? 'Close picker' : 'Add Songs';
          addBtn.appendChild(addTxt);
          addBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            if (addSongsPlaylistId === pl.id) {
              addSongsPlaylistId = null;
              selectedAddSongsTracks.clear();
              addSongsFilterQuery = '';
            } else {
              addSongsPlaylistId = pl.id;
              selectedAddSongsTracks.clear();
              addSongsFilterQuery = '';
            }
            renderModal();
          });
          toolbar.appendChild(hint);
          toolbar.appendChild(addBtn);
          subBox.appendChild(toolbar);

          if (addSongsPlaylistId === pl.id) {
            const existingSet = new Set(pl.trackIds);
            const candidates = appState.audioEntries.filter((a) => !existingSet.has(a.id));
            const addBox = document.createElement('div');
            addBox.className = 'nh-pl-addbox';
            if (candidates.length === 0) {
              const allIn = document.createElement('div');
              allIn.style.fontSize = '12px';
              allIn.style.color = 'rgba(161, 161, 170, 0.85)';
              allIn.textContent = 'All library songs are already in this playlist.';
              addBox.appendChild(allIn);
            } else {
              const searchInp = document.createElement('input');
              searchInp.type = 'search';
              searchInp.className = 'nh-input';
              searchInp.placeholder = 'Search songs to add...';
              searchInp.value = addSongsFilterQuery;
              searchInp.style.minHeight = '36px';
              searchInp.style.fontSize = '12.5px';
              addBox.appendChild(searchInp);

              const pickList = document.createElement('div');
              pickList.style.maxHeight = '180px';
              pickList.style.overflowY = 'auto';
              pickList.style.display = 'flex';
              pickList.style.flexDirection = 'column';
              pickList.style.gap = '2px';

              const confirmBtn = document.createElement('button');
              confirmBtn.type = 'button';
              confirmBtn.className = 'nh-btn nh-btn-primary';
              confirmBtn.textContent = `Add Selected (${selectedAddSongsTracks.size})`;
              confirmBtn.disabled = selectedAddSongsTracks.size === 0;

              const renderCandidates = () => {
                pickList.innerHTML = '';
                const fq = addSongsFilterQuery.trim().toLowerCase();
                const filtered = fq
                  ? candidates.filter((tr) => {
                      const tm = appState!.trackMetaMap[tr.id];
                      return (
                        (tm?.title || '').toLowerCase().includes(fq) ||
                        (tm?.artist || '').toLowerCase().includes(fq) ||
                        tr.name.toLowerCase().includes(fq)
                      );
                    })
                  : candidates;
                if (filtered.length === 0) {
                  const none = document.createElement('div');
                  none.style.fontSize = '12px';
                  none.style.color = 'rgba(161, 161, 170, 0.72)';
                  none.style.padding = '6px';
                  none.textContent = 'No matching songs.';
                  pickList.appendChild(none);
                  return;
                }
                for (const tr of filtered.slice(0, 120)) {
                  const lbl = document.createElement('label');
                  lbl.style.display = 'flex';
                  lbl.style.alignItems = 'center';
                  lbl.style.gap = '8px';
                  lbl.style.minHeight = '34px';
                  lbl.style.padding = '2px 6px';
                  lbl.style.fontSize = '12.5px';
                  lbl.style.cursor = 'pointer';
                  const cb = document.createElement('input');
                  cb.type = 'checkbox';
                  cb.checked = selectedAddSongsTracks.has(tr.id);
                  cb.addEventListener('change', () => {
                    if (cb.checked) selectedAddSongsTracks.add(tr.id);
                    else selectedAddSongsTracks.delete(tr.id);
                    confirmBtn.textContent = `Add Selected (${selectedAddSongsTracks.size})`;
                    confirmBtn.disabled = selectedAddSongsTracks.size === 0;
                  });
                  const sp = document.createElement('span');
                  sp.style.overflow = 'hidden';
                  sp.style.textOverflow = 'ellipsis';
                  sp.style.whiteSpace = 'nowrap';
                  const tm = appState!.trackMetaMap[tr.id];
                  sp.textContent = tm?.title || stripExt(tr.name);
                  lbl.appendChild(cb);
                  lbl.appendChild(sp);
                  pickList.appendChild(lbl);
                }
              };
              searchInp.addEventListener('input', () => {
                addSongsFilterQuery = searchInp.value;
                renderCandidates();
              });
              renderCandidates();
              addBox.appendChild(pickList);

              const btnRow = document.createElement('div');
              btnRow.style.display = 'flex';
              btnRow.style.justifyContent = 'flex-end';
              btnRow.style.gap = '8px';
              const cancelAdd = document.createElement('button');
              cancelAdd.type = 'button';
              cancelAdd.className = 'nh-btn';
              cancelAdd.textContent = 'Cancel';
              cancelAdd.addEventListener('click', () => {
                addSongsPlaylistId = null;
                selectedAddSongsTracks.clear();
                addSongsFilterQuery = '';
                renderModal();
              });
              confirmBtn.addEventListener('click', () => {
                const picked = Array.from(selectedAddSongsTracks);
                if (!picked.length || !appState) return;
                for (const id of picked) appState.addTrackToPlaylist(pl.id, id);
                appState.showToast(`Added ${picked.length} ${picked.length === 1 ? 'song' : 'songs'} to ${pl.name}`);
                addSongsPlaylistId = null;
                selectedAddSongsTracks.clear();
                addSongsFilterQuery = '';
                renderModal();
              });
              btnRow.appendChild(cancelAdd);
              btnRow.appendChild(confirmBtn);
              addBox.appendChild(btnRow);
            }
            subBox.appendChild(addBox);
          }
        }

        if (validTracks.length === 0) {
          const empty = document.createElement('p');
          empty.style.padding = '8px 12px';
          empty.style.fontSize = '12px';
          empty.style.color = 'rgba(161, 161, 170, 0.8)';
          empty.textContent = pl.isSmart ? 'No songs match this smart playlist yet.' : 'No songs yet — tap "+ Add Songs" above.';
          subBox.appendChild(empty);
        } else {
          const orderedIds = validTracks.map((x) => x.id);
          validTracks.forEach((tr, idx) => {
            const tm = appState!.trackMetaMap[tr.id];
            const rowEl = document.createElement('div');
            rowEl.className = 'nh-pl-track-row';

            if (!pl.isSmart) {
              rowEl.draggable = true;
              rowEl.addEventListener('dragstart', (ev) => {
                dragTrackState = { playlistId: pl.id, trackId: tr.id };
                rowEl.classList.add('is-dragging');
                if (ev.dataTransfer) {
                  ev.dataTransfer.effectAllowed = 'move';
                  ev.dataTransfer.setData('text/plain', tr.id);
                }
              });
              rowEl.addEventListener('dragend', () => {
                dragTrackState = null;
                rowEl.classList.remove('is-dragging');
                subBox.querySelectorAll('.is-drag-over').forEach((n) => n.classList.remove('is-drag-over'));
              });
              rowEl.addEventListener('dragover', (ev) => {
                if (!dragTrackState || dragTrackState.playlistId !== pl.id || dragTrackState.trackId === tr.id) return;
                ev.preventDefault();
                if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'move';
                rowEl.classList.add('is-drag-over');
              });
              rowEl.addEventListener('dragleave', () => {
                rowEl.classList.remove('is-drag-over');
              });
              rowEl.addEventListener('drop', (ev) => {
                if (!dragTrackState || dragTrackState.playlistId !== pl.id) return;
                ev.preventDefault();
                rowEl.classList.remove('is-drag-over');
                const fromId = dragTrackState.trackId;
                dragTrackState = null;
                if (fromId === tr.id) return;
                const fromIdx = orderedIds.indexOf(fromId);
                const toIdx = orderedIds.indexOf(tr.id);
                if (fromIdx < 0 || toIdx < 0) return;
                const nextIds = orderedIds.slice();
                const [moved] = nextIds.splice(fromIdx, 1);
                nextIds.splice(toIdx, 0, moved);
                applyReorder(pl.id, nextIds);
              });

              const grip = document.createElement('span');
              grip.className = 'nh-pl-grip';
              grip.title = 'Drag to reorder';
              grip.appendChild(svgIcon('grip', 13));
              rowEl.appendChild(grip);
            }

            const idxBadge = document.createElement('span');
            idxBadge.className = 'nh-pl-idx';
            idxBadge.textContent = String(idx + 1);
            rowEl.appendChild(idxBadge);

            const mainBtn = document.createElement('button');
            mainBtn.type = 'button';
            mainBtn.className = 'nh-row-main';
            mainBtn.style.minHeight = '40px';
            mainBtn.addEventListener('click', () => {
              closeModal();
              appState?.playAudioTrack(tr.id, orderedIds);
              appState?.setWorkspace('audio');
            });
            const textWrap = document.createElement('div');
            textWrap.className = 'nh-row-text';
            const titleEl = document.createElement('div');
            titleEl.className = 'nh-row-title';
            titleEl.style.fontSize = '13.5px';
            titleEl.textContent = tm?.title || stripExt(tr.name);
            const subEl = document.createElement('div');
            subEl.className = 'nh-row-sub';
            subEl.textContent = [tm?.artist && tm.artist !== '<unknown>' ? tm.artist : '', tm?.duration ? formatDuration(tm.duration) : '']
              .filter(Boolean)
              .join(' · ');
            textWrap.appendChild(titleEl);
            if (subEl.textContent) textWrap.appendChild(subEl);
            mainBtn.appendChild(textWrap);
            rowEl.appendChild(mainBtn);

            const actions = document.createElement('div');
            actions.className = 'nh-pl-actions';

            if (!pl.isSmart) {
              const upBtn = document.createElement('button');
              upBtn.type = 'button';
              upBtn.className = 'nh-pl-move-btn';
              upBtn.title = 'Move Up';
              upBtn.setAttribute('aria-label', 'Move track up');
              upBtn.disabled = idx === 0;
              upBtn.appendChild(svgIcon('chevron-up', 15));
              upBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                if (idx <= 0) return;
                const nextIds = orderedIds.slice();
                [nextIds[idx - 1], nextIds[idx]] = [nextIds[idx], nextIds[idx - 1]];
                applyReorder(pl.id, nextIds);
              });

              const downBtn = document.createElement('button');
              downBtn.type = 'button';
              downBtn.className = 'nh-pl-move-btn';
              downBtn.title = 'Move Down';
              downBtn.setAttribute('aria-label', 'Move track down');
              downBtn.disabled = idx >= orderedIds.length - 1;
              downBtn.appendChild(svgIcon('chevron-down', 15));
              downBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                if (idx >= orderedIds.length - 1) return;
                const nextIds = orderedIds.slice();
                [nextIds[idx], nextIds[idx + 1]] = [nextIds[idx + 1], nextIds[idx]];
                applyReorder(pl.id, nextIds);
              });

              actions.appendChild(upBtn);
              actions.appendChild(downBtn);
            }

            if (!pl.isSmart) {
              const remBtn = document.createElement('button');
              remBtn.type = 'button';
              remBtn.className = 'nh-pl-move-btn';
              remBtn.title = 'Remove from playlist';
              remBtn.setAttribute('aria-label', 'Remove from playlist');
              remBtn.appendChild(svgIcon('close', 14));
              remBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                appState?.removeTrackFromPlaylist(pl.id, tr.id);
              });
              actions.appendChild(remBtn);
            }

            rowEl.appendChild(actions);
            subBox.appendChild(rowEl);
          });
        }
        body.appendChild(subBox);
      }
    }
    return;
  }

  if (activeModalSection === 'private') {
    if (!appState.gestureLockEnabled) {
      body.appendChild(
        createEmptyState(
          'lock',
          'Private Vault is off',
          'Enable Gesture Lock to protect sensitive folders, videos, and files behind a finger pattern.',
          'Set Up Gesture Lock',
          () => {
            closeModal();
            appState?.openGestureSecurity();
          }
        )
      );
      return;
    }

    if (!appState.isSecurityUnlocked) {
      body.appendChild(
        createEmptyState(
          'lock',
          'Private Vault is locked',
          'Draw your finger gesture pattern to view hidden folders and protected files.',
          'Unlock with Gesture',
          () => {
            appState?.requestUnlockFolder('Private Vault', 'Draw your finger gesture to unlock private files', () => {
              renderModal();
            });
          }
        )
      );
      return;
    }

    // Unlocked Private Vault view
    let privFiles = getPrivateFiles();
    if (q) {
      privFiles = privFiles.filter(
        (f) => f.name.toLowerCase().includes(q) || (f.folderPath || '').toLowerCase().includes(q)
      );
    }

    const secHeading = document.createElement('div');
    secHeading.style.display = 'flex';
    secHeading.style.alignItems = 'center';
    secHeading.style.justifyContent = 'space-between';
    secHeading.style.padding = '8px 6px 4px';
    const secLbl = document.createElement('span');
    secLbl.style.fontSize = '12px';
    secLbl.style.fontWeight = '600';
    secLbl.style.color = 'rgba(212, 212, 216, 0.85)';
    secLbl.textContent = `Protected Files (${privFiles.length})`;
    secHeading.appendChild(secLbl);

    const cfgBtn = document.createElement('button');
    cfgBtn.type = 'button';
    cfgBtn.className = 'nh-collapse-btn';
    cfgBtn.textContent = 'Security Settings';
    cfgBtn.addEventListener('click', () => {
      closeModal();
      appState?.openGestureSecurity();
    });
    secHeading.appendChild(cfgBtn);
    body.appendChild(secHeading);

    if (privFiles.length === 0) {
      const hint = document.createElement('p');
      hint.style.padding = '12px 8px 18px';
      hint.style.fontSize = '12.5px';
      hint.style.color = 'rgba(161, 161, 170, 0.85)';
      hint.textContent = 'No files inside protected folders yet. Toggle protection on any folder below.';
      body.appendChild(hint);
    } else {
      for (const f of privFiles) {
        const iconKind: 'video' | 'audio' | 'pdf' | 'file' =
          f.category === 'video' ? 'video' : f.category === 'audio' ? 'audio' : f.category === 'pdf' ? 'pdf' : 'file';
        body.appendChild(
          createMediaRow(
            iconKind,
            stripExt(f.name),
            [normalizeFolderPath(f.folderPath), formatBytes(f.size)].filter(Boolean).join(' · '),
            () => playOrOpenEntry(f),
            []
          )
        );
      }
    }

    // Folder privacy controls
    const allFolders = getUniqueFolderList();
    if (allFolders.length > 0) {
      const fldHeading = document.createElement('div');
      fldHeading.style.padding = '14px 6px 4px';
      fldHeading.style.fontSize = '12px';
      fldHeading.style.fontWeight = '600';
      fldHeading.style.color = 'rgba(212, 212, 216, 0.85)';
      fldHeading.textContent = 'Folder Privacy Controls';
      body.appendChild(fldHeading);

      for (const f of allFolders) {
        if (q && !f.name.toLowerCase().includes(q) && !f.path.toLowerCase().includes(q)) continue;
        const isLocked = isFolderLocked(f.path, appState.lockedFolderPaths);
        const toggleBtn = document.createElement('button');
        toggleBtn.type = 'button';
        toggleBtn.className = isLocked ? 'nh-btn nh-btn-primary' : 'nh-btn';
        toggleBtn.style.minHeight = '36px';
        toggleBtn.style.padding = '0 10px';
        toggleBtn.textContent = isLocked ? 'Protected' : 'Protect';
        toggleBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          appState?.toggleFolderSensitive(f.path);
        });
        body.appendChild(
          createMediaRow(
            'folders',
            f.name,
            `${f.count} ${f.count === 1 ? 'file' : 'files'}${f.path !== f.name ? ` · ${f.path}` : ''}`,
            () => openHubFolder(f.path),
            [toggleBtn]
          )
        );
      }
    }
  }
}

function createMediaRow(
  icon: 'video' | 'audio' | 'pdf' | 'folders' | 'playlist' | 'file',
  titleText: string,
  subText: string,
  onOpen: () => void,
  trailingButtons: HTMLElement[]
): HTMLElement {
  const row = document.createElement('div');
  row.className = 'nh-row';

  const mainBtn = document.createElement('button');
  mainBtn.type = 'button';
  mainBtn.className = 'nh-row-main';
  mainBtn.addEventListener('click', onOpen);

  const thumb = document.createElement('div');
  thumb.className = 'nh-row-thumb';
  thumb.appendChild(svgIcon(icon, 18));
  mainBtn.appendChild(thumb);

  const textWrap = document.createElement('div');
  textWrap.className = 'nh-row-text';

  const t = document.createElement('div');
  t.className = 'nh-row-title';
  t.textContent = titleText;
  textWrap.appendChild(t);

  if (subText) {
    const s = document.createElement('div');
    s.className = 'nh-row-sub';
    s.textContent = subText;
    textWrap.appendChild(s);
  }

  mainBtn.appendChild(textWrap);
  row.appendChild(mainBtn);

  for (const btn of trailingButtons) {
    row.appendChild(btn);
  }
  return row;
}

function createEmptyState(
  icon: HubSectionId | 'lock',
  titleText: string,
  subText: string,
  ctaLabel?: string,
  onCta?: () => void
): HTMLElement {
  const stage = document.createElement('div');
  stage.className = 'nh-empty-stage';

  const card = document.createElement('div');
  card.className = 'nh-empty-card';

  const box = document.createElement('div');
  box.className = 'nh-empty-icon';
  box.appendChild(svgIcon(icon, 22));
  card.appendChild(box);

  const textGroup = document.createElement('div');
  const t = document.createElement('p');
  t.className = 'nh-empty-title';
  t.textContent = titleText;
  textGroup.appendChild(t);

  const s = document.createElement('p');
  s.className = 'nh-empty-sub';
  s.style.marginTop = '4px';
  s.textContent = subText;
  textGroup.appendChild(s);
  card.appendChild(textGroup);

  if (ctaLabel && onCta) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'nh-empty-cta';
    btn.textContent = ctaLabel;
    btn.addEventListener('click', onCta);
    card.appendChild(btn);
  }

  stage.appendChild(card);
  return stage;
}

function refreshAllUI(): void {
  for (const host of Array.from(mountedTileHosts)) {
    if (!host.isConnected) {
      mountedTileHosts.delete(host);
      continue;
    }
    renderTileGridInto(host);
  }
  refreshMostPlayedPanels();
  if (activeModalSection) {
    renderModal();
  }
}

function computeSnapshotSignature(s: HubAppSnapshot): string {
  const plSig = s.playlists.map((p) => `${p.id}:${p.trackIds.join('~')}`).join(',');
  let totalPlays = 0;
  let maxLastPlayed = 0;
  for (const m of Object.values(s.trackMetaMap)) {
    totalPlays += m.playCount || 0;
    if ((m.lastPlayedAt || 0) > maxLastPlayed) maxLastPlayed = m.lastPlayedAt || 0;
  }
  return [
    s.allEntries.length,
    s.audioEntries.length,
    s.videoEntries.length,
    s.pdfEntries.length,
    s.folders.length,
    Object.keys(s.trackMetaMap).length,
    totalPlays,
    maxLastPlayed,
    Object.keys(s.videoMetaMap).length,
    Object.keys(s.pdfStates).length,
    plSig,
    s.gestureLockEnabled ? 1 : 0,
    s.lockSensitiveFolders ? 1 : 0,
    s.lockedFolderPaths.join(','),
    s.isSecurityUnlocked ? 1 : 0,
    s.activeWorkspace,
  ].join('|');
}

let lastSotyWorkspace = '';

function syncAppState(snapshot: HubAppSnapshot): void {
  if (lastSotyWorkspace && lastSotyWorkspace !== snapshot.activeWorkspace) {
    closeSongsOfYearModal();
  }
  lastSotyWorkspace = snapshot.activeWorkspace;
  appState = snapshot;
  if (pendingExpandPlaylistName) {
    const targetName = pendingExpandPlaylistName;
    const match = [...(snapshot.playlists || [])]
      .reverse()
      .find((p) => !p.isSmart && p.name === targetName);
    if (match) {
      expandedPlaylistId = match.id;
      pendingExpandPlaylistName = null;
    }
  }
  setSotyBridge({
    getAudioEntries: () => appState?.audioEntries || [],
    getTrackMeta: (id: string) => appState?.trackMetaMap?.[id] || null,
    playTrack: (id: string, queueIds?: string[]) => appState?.playAudioTrack(id, queueIds),
    showToast: (msg: string) => appState?.showToast(msg),
    onChanged: () => refreshAllUI(),
  });
  syncAudioPlayCounts(snapshot.audioEntries, snapshot.trackMetaMap);
  setLibraryStatsProvider(() =>
    appState
      ? {
          audioEntries: appState.audioEntries,
          videoEntries: appState.videoEntries,
          trackMetaMap: appState.trackMetaMap,
          videoMetaMap: appState.videoMetaMap,
          isVideoFavorite: (id: string) => videoFavorites.has(id),
          onToast: appState.showToast,
        }
      : null,
  );
  setVideoBatchHost({
    getVideoEntries: () => appState?.videoEntries || [],
    importFilesChunk: async (files: File[], folderPath: string) => {
      if (appState?.importVideoBatchChunk) {
        return appState.importVideoBatchChunk(files, folderPath);
      }
      if (!appState) return { added: 0, failed: files.length, failedNames: files.map((f) => f.name) };
      try {
        const dt = new DataTransfer();
        for (const f of files) dt.items.add(f);
        await appState.uploadToFolder(folderPath, dt.files, { allowVideos: true, __nxSkipBatch: true });
        return { added: files.length, failed: 0 };
      } catch (err) {
        const msg = String((err as Error)?.message || err || '');
        return {
          added: 0,
          failed: files.length,
          failedNames: files.map((f) => f.name),
          quotaExceeded: /quota|space|enospc/i.test(msg),
        };
      }
    },
    onToast: (msg: string) => appState?.showToast(msg),
    onBatchCommitted: () => refreshAllUI(),
  });
  setSettingsTabActions({
    getAudioCount: () => appState?.audioEntries?.length || 0,
    getVideoCount: () => appState?.videoEntries?.length || 0,
    getPdfCount: () => appState?.pdfEntries?.length || 0,
    getGestureLockEnabled: () => !!appState?.gestureLockEnabled,
    getBatchStatusLabel: () => {
      const st = getVideoBatchStatus();
      if (st.phase === 'running' || st.phase === 'cooldown' || st.phase === 'waiting-manual') {
        return `B${st.batchIndex}/${st.totalBatches}`;
      }
      const p = loadBatchPrefs();
      return p.batchSizeGb > 0 ? `${p.batchSizeGb} GB` : 'All';
    },
    getThemeLabel: () => getDiyTheme().label,
    getLockScreenEnabled: () => !!getLockScreenPrefs().enabled,
    openPlayerSettingsWheel: () => {
      if (appState?.activeWorkspace !== 'settings') {
        appState?.setWorkspace('settings');
      }
    },
    openLibraryStats: () => openLibraryStatsPage(),
    openMonthlyRecap: () => openMonthlyRecapModal(),
    openVideoBatch: () => openVideoBatchModal(),
    openVideoToMp3: () => openVideoToMp3(),
    openVideoToGif: () => openVideoToGif(),
    open4kCapture: () => open4kCapture(),
    openDiyThemes: () => openDiyThemeModal({ onToast: (msg) => appState?.showToast(msg) }),
    openLockScreenSettings: () => openLockScreenSettingsModal(),
    openLetterColor: () => openLetterColorModal(),
    openLineColor: () => openLineColorModal(),
    openDataSaver: () => openDataSaverModal((msg) => appState?.showToast(msg)),
    openPcWorkflow: () =>
      openPcWorkflowModal({
        onDownloadOfflineHtml: appState?.onExportStandaloneHtml,
        onOpenFolderPicker: appState?.openFolderPicker,
        onSetMainOpener: () => void requestSetAsMainOpener((m) => appState?.showToast(m)),
        onOpenSmartPick: isPcSmartPickEnv() ? () => openSmartPick() : undefined,
        onToast: (m: string) => appState?.showToast(m),
      }),
    openPermissions: () => appState?.openPermissions(),
    getVoicePermissionLabel: () => getVoicePermissionLabel(getCachedVoicePermission()),
    requestVoicePermission: () => {
      void requestVoicePermission({ onToast: (msg: string) => appState?.showToast(msg) });
    },
    openVoiceAppSettings: () => {
      void openVoiceAppSettings();
    },
    openGestureSecurity: () => appState?.openGestureSecurity(),
    exportBackup: () => appState?.onExportBackup?.(),
    importBackupFile: (file: File) => appState?.onImportBackupFile?.(file),
    downloadOfflineHtml: () => appState?.onExportStandaloneHtml?.(),
    mountBackgroundCard: (el) => mountBackgroundPlaybackSettingsCard(el),
    mountBluetoothCard: (el) =>
      mountBluetoothSettingsCard(el, (m) => appState?.showToast(m)),
    mountClockCard: (el) => mountClockSettingsCard(el),
    mountAlarmCard: (el) => mountAlarmSettingsCard(el),
    mountCrossfadeCard: (el) =>
      mountCrossfadeSettingsCard(el, (m) => appState?.showToast(m)),
    mountVolumeLevelerCard: (el) => mountVolumeLevelerSettingsCard(el),
    mountSmartQueueCard: (el) => mountSmartQueueSettingsCard(el),
    mountSpatialBalanceCard: (el) =>
      mountSpatialBalanceSettingsCard(el, (m) => appState?.showToast(m)),
    mountPodcastModeCard: (el) => mountPodcastModeSettingsCard(el),
    mountSongResumeCard: (el) => mountSongResumeSettingsCard(el),
    mountAutoBackupCard: (el) => mountAutoBackupSettingsCard(el),
    softRefresh: () => {
      try {
        closeModal();
        refreshAllUI();
        appState?.showToast('Refreshed memory & storage — tap Reload App if still slow');
      } catch {
        // ignore
      }
    },
    showToast: (msg: string) => appState?.showToast(msg),
    openUploadToFolder: () => openUploadToFolder(),
    openRemoveAllVideos: () => openRemoveAllVideos(),
    openAudioTrimmer: () => openAudioTrimmerModal(),
    openAbBookmarks: () => openAbBookmarksModal(),
    openSmartPlaylists: () => openSmartPlaylistsModal(),
    openDuplicateCleaner: () => openDuplicateCleanerModal(),
    openVolumeLeveler: () => openVolumeLevelerModal((m) => appState?.showToast(m)),
    openLyricsStudio: () => openLyricsStudioModal(),
    openStorageBreakdown: () => openStorageBreakdownModal(),
    openSmartQueue: () => openSmartQueueModal(),
    openSpatialBalance: () => openSpatialBalanceModal((m) => appState?.showToast(m)),
    openBatchTagCleaner: () => openBatchTagCleanerModal(),
    openPlaylistShare: () => openPlaylistShareModal(),
    openStreaks: () => openStreaksModal(),
    openPodcastMode: () => openPodcastModeModal(),
    openIntroOutroSkip: () => openIntroOutroModal(),
    openMoodRatings: () => openMoodRatingsModal(),
    openQueueSnapshots: () => openQueueSnapshotsModal(),
    openTimeCapsule: () => openTimeCapsuleModal(),
    openComicReader: () => openComicShelfModal(),
    openImageOcr: () => openImageOcrModal({ onToast: (m) => appState?.showToast(m) }),
    toggleScreenLens: () => toggleGlobalLensLatched(),
    isScreenLensOn: () => isGlobalLensLatched(),
    openSongsOfYear: () => openSongsOfYearModal(),
    openCyberEq: () =>
      openCyberEqModal({
        onToast: (m: string) => appState?.showToast(m),
        getNowPlayingLabel: () => getNowPlayingEqLabel(),
      }),
    openSlowedReverb: () =>
      openSlowedReverbModal({ onToast: (m: string) => appState?.showToast(m) }),
  });

  setAudioTrimmerDeps({
    getAudioEntries: () => appState?.audioEntries || [],
    getTrackMetaMap: () => appState?.trackMetaMap || {},
    getCurrentTrackId: () => {
      const ac = (window as any).__NEXUS_AUDIO_PLAYER_CONTROLS__;
      return ac?.getPlaybackInfo?.()?.currentTrackId || null;
    },
    getActiveAbRange: () => {
      const ab = getActiveAbLoopState();
      return { trackId: ab.trackId, aSec: ab.aSec, bSec: ab.bSec };
    },
    pauseMainPlayback: () => {
      const ac = (window as any).__NEXUS_AUDIO_PLAYER_CONTROLS__;
      ac?.pauseAudio?.();
    },
    uploadToFolder: (folder: string, files: FileList, opts?: { allowVideos?: boolean }) =>
      appState?.uploadToFolder(folder, files, opts),
    addToAlarmQueue: (trackIds: string[]) => addSongsToAlarmQueue(trackIds),
    openAlarmModal: () => openAlarmModal(),
    showToast: (msg: string) => appState?.showToast(msg),
  });

  setSmartLibraryDeps({
    getAudioEntries: () => appState?.audioEntries || [],
    getVideoEntries: () => getVideoEntriesVisible(),
    getTrackMetaMap: () => appState?.trackMetaMap || {},
    getVideoMetaMap: () => appState?.videoMetaMap || {},
    playAudioTrack: (id: string, queueIds?: string[]) => appState?.playAudioTrack(id, queueIds),
    createPlaylistWithTracks: (name: string, trackIds: string[]) => {
      appState?.createPlaylistWithTracks(name, trackIds);
      refreshAllUI();
    },
    deleteEntries: async (entries) => {
      if (appState?.deleteEntries) {
        await appState.deleteEntries(entries as HubFileEntry[]);
        refreshAllUI();
      }
    },
    showToast: (msg: string) => appState?.showToast(msg),
  });

  setLyricsStudioDeps({
    getAudioEntries: () => appState?.audioEntries || [],
    getTrackMetaMap: () => appState?.trackMetaMap || {},
    getCurrentTrackId: () =>
      (window as any).__NEXUS_AUDIO_PLAYER_CONTROLS__?.getPlaybackInfo?.()?.currentTrackId || null,
    getCurrentTime: () =>
      (window as any).__NEXUS_AUDIO_PLAYER_CONTROLS__?.getCurrentTime?.() || 0,
    getDuration: () => (window as any).__NEXUS_AUDIO_PLAYER_CONTROLS__?.getDuration?.() || 0,
    isPlaying: () =>
      Boolean((window as any).__NEXUS_AUDIO_PLAYER_CONTROLS__?.getPlaybackInfo?.()?.isPlaying),
    seekTo: (sec: number) => (window as any).__NEXUS_AUDIO_PLAYER_CONTROLS__?.seekTo?.(sec),
    togglePlayPause: () => (window as any).__NEXUS_AUDIO_PLAYER_CONTROLS__?.togglePlayPause?.(),
    playTrack: (id: string) => appState?.playAudioTrack(id),
    saveTrackLyrics: (id: string, lyrics: string) =>
      (window as any).__NEXUS_AUDIO_PLAYER_CONTROLS__?.saveTrackLyrics?.(id, lyrics),
    showToast: (msg: string) => appState?.showToast(msg),
  });

  setStorageAndQueueDeps({
    getAudioEntries: () => appState?.audioEntries || [],
    getVideoEntries: () => getVideoEntriesVisible(),
    getPdfEntries: () => appState?.pdfEntries || [],
    getTrackMetaMap: () => appState?.trackMetaMap || {},
    getQueueIds: () => (window as any).__NEXUS_AUDIO_PLAYER_CONTROLS__?.getQueueIds?.() || [],
    setQueueIds: (ids: string[]) =>
      (window as any).__NEXUS_AUDIO_PLAYER_CONTROLS__?.setQueueIds?.(ids),
    getCurrentTrackId: () =>
      (window as any).__NEXUS_AUDIO_PLAYER_CONTROLS__?.getPlaybackInfo?.()?.currentTrackId || null,
    playAudioTrack: (id: string, queueIds?: string[]) => appState?.playAudioTrack(id, queueIds),
    openVideoEntry: (entry) => playOrOpenEntry(entry as HubFileEntry),
    openPdfEntry: (entry) => {
      appState?.openPdf(entry as HubFileEntry);
      appState?.setWorkspace('pdf');
    },
    deleteEntries: async (entries) => {
      if (appState?.deleteEntries) {
        await appState.deleteEntries(entries as HubFileEntry[]);
        refreshAllUI();
      }
    },
    showToast: (msg: string) => appState?.showToast(msg),
  });

  syncVolumeLevelerAudio(false);
  syncSpatialBalanceAudio(false);

  setBatchTagCleanerDeps({
    getAudioEntries: () => appState?.audioEntries || [],
    getTrackMetaMap: () => appState?.trackMetaMap || {},
    updateTrackMeta: (id, patch) =>
      (window as any).__NEXUS_AUDIO_PLAYER_CONTROLS__?.updateTrackMeta?.(id, patch),
    showToast: (msg: string) => appState?.showToast(msg),
  });

  setPlaylistShareDeps({
    getPlaylists: () => appState?.playlists || [],
    getAudioEntries: () => appState?.audioEntries || [],
    getTrackMetaMap: () => appState?.trackMetaMap || {},
    createPlaylistWithTracks: (name: string, trackIds: string[]) => {
      appState?.createPlaylistWithTracks(name, trackIds);
      refreshAllUI();
    },
    showToast: (msg: string) => appState?.showToast(msg),
  });

  setStreaksDeps({
    getAudioEntries: () => appState?.audioEntries || [],
    getVideoEntries: () => getVideoEntriesVisible(),
    getTrackMetaMap: () => appState?.trackMetaMap || {},
    showToast: (msg: string) => appState?.showToast(msg),
  });

  setPodcastModeDeps({
    getAudioEntries: () => appState?.audioEntries || [],
    getTrackMetaMap: () => appState?.trackMetaMap || {},
    getCurrentTrackId: () =>
      (window as any).__NEXUS_AUDIO_PLAYER_CONTROLS__?.getPlaybackInfo?.()?.currentTrackId || null,
    getCurrentTime: () =>
      (window as any).__NEXUS_AUDIO_PLAYER_CONTROLS__?.getCurrentTime?.() || 0,
    getDuration: () => (window as any).__NEXUS_AUDIO_PLAYER_CONTROLS__?.getDuration?.() || 0,
    isPlaying: () =>
      Boolean((window as any).__NEXUS_AUDIO_PLAYER_CONTROLS__?.getPlaybackInfo?.()?.isPlaying),
    getAudioElement: () =>
      (window as any).__NEXUS_AUDIO_PLAYER_CONTROLS__?.getAudioElement?.() || null,
    seekTo: (sec: number) => (window as any).__NEXUS_AUDIO_PLAYER_CONTROLS__?.seekTo?.(sec),
    seekDelta: (d: number) => (window as any).__NEXUS_AUDIO_PLAYER_CONTROLS__?.seekDelta?.(d),
    togglePlayPause: () => (window as any).__NEXUS_AUDIO_PLAYER_CONTROLS__?.togglePlayPause?.(),
    playAudioTrack: (id: string, queueIds?: string[]) => appState?.playAudioTrack(id, queueIds),
    showToast: (msg: string) => appState?.showToast(msg),
  });

  setIntroOutroDeps({
    getAudioEntries: () => appState?.audioEntries || [],
    getTrackMetaMap: () => appState?.trackMetaMap || {},
    getCurrentTrackId: () =>
      (window as any).__NEXUS_AUDIO_PLAYER_CONTROLS__?.getPlaybackInfo?.()?.currentTrackId || null,
    getCurrentTime: () =>
      (window as any).__NEXUS_AUDIO_PLAYER_CONTROLS__?.getCurrentTime?.() || 0,
    getDuration: () => (window as any).__NEXUS_AUDIO_PLAYER_CONTROLS__?.getDuration?.() || 0,
    isPlaying: () =>
      Boolean((window as any).__NEXUS_AUDIO_PLAYER_CONTROLS__?.getPlaybackInfo?.()?.isPlaying),
    seekTo: (sec: number) => (window as any).__NEXUS_AUDIO_PLAYER_CONTROLS__?.seekTo?.(sec),
    nextTrack: (opts?: { gaplessAdvance?: boolean }) =>
      (window as any).__NEXUS_AUDIO_PLAYER_CONTROLS__?.nextTrack?.(opts),
    playAudioTrack: (id: string) => appState?.playAudioTrack(id),
    showToast: (msg: string) => appState?.showToast(msg),
  });

  setMoodRatingsDeps({
    getAudioEntries: () => appState?.audioEntries || [],
    getTrackMetaMap: () => appState?.trackMetaMap || {},
    getCurrentTrackId: () =>
      (window as any).__NEXUS_AUDIO_PLAYER_CONTROLS__?.getPlaybackInfo?.()?.currentTrackId || null,
    playAudioTrack: (id: string, queueIds?: string[]) => appState?.playAudioTrack(id, queueIds),
    createPlaylistWithTracks: (name: string, trackIds: string[]) => {
      appState?.createPlaylistWithTracks(name, trackIds);
      refreshAllUI();
    },
    showToast: (msg: string) => appState?.showToast(msg),
  });

  setQueueSnapshotsDeps({
    getAudioEntries: () => appState?.audioEntries || [],
    getTrackMetaMap: () => appState?.trackMetaMap || {},
    getQueueIds: () => (window as any).__NEXUS_AUDIO_PLAYER_CONTROLS__?.getQueueIds?.() || [],
    setQueueIds: (ids: string[]) =>
      (window as any).__NEXUS_AUDIO_PLAYER_CONTROLS__?.setQueueIds?.(ids),
    getCurrentTrackId: () =>
      (window as any).__NEXUS_AUDIO_PLAYER_CONTROLS__?.getPlaybackInfo?.()?.currentTrackId || null,
    playAudioTrack: (id: string, queueIds?: string[]) => appState?.playAudioTrack(id, queueIds),
    createPlaylistWithTracks: (name: string, trackIds: string[]) => {
      appState?.createPlaylistWithTracks(name, trackIds);
      refreshAllUI();
    },
    showToast: (msg: string) => appState?.showToast(msg),
  });

  setTimeCapsuleDeps({
    getAudioEntries: () => appState?.audioEntries || [],
    getTrackMetaMap: () => appState?.trackMetaMap || {},
    playAudioTrack: (id: string, queueIds?: string[]) => appState?.playAudioTrack(id, queueIds),
    createPlaylistWithTracks: (name: string, trackIds: string[]) => {
      appState?.createPlaylistWithTracks(name, trackIds);
      refreshAllUI();
    },
    showToast: (msg: string) => appState?.showToast(msg),
  });

  setComicReaderDeps({
    getLibraryEntries: () => appState?.allEntries || appState?.pdfEntries || [],
    getFile: async (entry: ComicEntryLike) => {
      if (entry.file) return entry.file;
      const bridge = (window as any).__KURODECK_VIDEO_BRIDGE__;
      if (bridge && typeof bridge.getFile === 'function') {
        try {
          return await bridge.getFile(entry);
        } catch {
          return null;
        }
      }
      return null;
    },
    showToast: (msg: string) => appState?.showToast(msg),
  });

  initNexusFileOpener({
    openPdf: (entry: HubFileEntry) => {
      closeModal();
      const existing = snapshot.pdfEntries.find(
        (p) => (entry.nativePath && p.nativePath === entry.nativePath) || (p.name === entry.name && p.size === entry.size)
      );
      if (existing) {
        snapshot.openPdf(existing);
        snapshot.setWorkspace('pdf');
        return;
      }
      if (entry.file) {
        try {
          const dt = new DataTransfer();
          dt.items.add(entry.file);
          snapshot.uploadToFolder('Opened Externally', dt.files, { allowVideos: true });
        } catch {
          // ignore DataTransfer fallback
        }
      }
      if (snapshot.injectAndOpenEntry) {
        snapshot.injectAndOpenEntry(entry);
      } else {
        snapshot.openPdf(entry);
        snapshot.setWorkspace('pdf');
      }
    },
    openAudio: (entry: HubFileEntry) => {
      closeModal();
      const existing = snapshot.audioEntries.find(
        (a) => (entry.nativePath && a.nativePath === entry.nativePath) || (a.name === entry.name && a.size === entry.size)
      );
      if (existing) {
        const queue = snapshot.audioEntries.map((a) => a.id);
        snapshot.playAudioTrack(existing.id, queue.length ? queue : [existing.id]);
        snapshot.setWorkspace('audio');
        return;
      }
      if (entry.file) {
        try {
          const dt = new DataTransfer();
          dt.items.add(entry.file);
          pendingAudioMatch = { id: entry.id, name: entry.name, size: entry.size };
          snapshot.uploadToFolder('Opened Externally', dt.files, { allowVideos: true });
          snapshot.setWorkspace('audio');
          return;
        } catch {
          // ignore
        }
      }
      if (snapshot.injectAndOpenEntry) {
        snapshot.injectAndOpenEntry(entry);
      } else {
        snapshot.playAudioTrack(entry.id, [entry.id]);
        snapshot.setWorkspace('audio');
      }
    },
    openVideo: (entry: HubFileEntry) => {
      playOrOpenEntry({ ...entry, category: 'video' });
    },
    showToast: (msg: string) => snapshot.showToast(msg),
  });

  if (pendingAudioMatch) {
    const matchTarget = pendingAudioMatch;
    const found = snapshot.audioEntries.find(
      (a) => a.id === matchTarget.id || (a.name === matchTarget.name && a.size === matchTarget.size)
    );
    if (found) {
      pendingAudioMatch = null;
      const queue = snapshot.audioEntries.map((a) => a.id);
      setTimeout(() => {
        appState?.playAudioTrack(found.id, queue.length ? queue : [found.id]);
        appState?.setWorkspace('audio');
      }, 0);
    }
  }

  const sig = computeSnapshotSignature(snapshot);
  if (sig === lastStateSignature) return;
  lastStateSignature = sig;
  refreshAllUI();
}

function syncDeControls(controls: HubDeControls): void {
  deControls = controls;
  if (pendingVideoEntry) {
    const v = pendingVideoEntry;
    pendingVideoEntry = null;
    setTimeout(() => controls.openVideo(v), 0);
  }
}

function syncEdControls(controls: HubEdControls): void {
  edControls = controls;
  if (pendingEdFolder) {
    const target = pendingEdFolder;
    pendingEdFolder = null;
    setTimeout(() => {
      controls.openFolder(target.path);
      if (target.filter) controls.setFilter(target.filter);
    }, 0);
  }
}

function mountTileGrid(el: HTMLElement | null): void {
  if (!el) return;
  mountedTileHosts.add(el);
  renderTileGridInto(el);
}

function isVideoFavorite(idOrEntry?: string | HubFileEntry): boolean {
  if (!idOrEntry) return false;
  if (typeof idOrEntry !== 'string') return isVideoFavoriteEntry(idOrEntry);
  if (videoFavorites.has(idOrEntry)) return true;
  const entry = findVideoEntryById(idOrEntry);
  return entry ? isVideoFavoriteEntry(entry) : false;
}

const mountedFavButtons = new Map<HTMLElement, HubFileEntry>();

function updateSingleFavButton(el: HTMLElement, entry: HubFileEntry): void {
  const fav = isVideoFavoriteEntry(entry);
  el.innerHTML = '';
  el.setAttribute('aria-label', fav ? 'Remove video from favorites' : 'Add video to favorites');
  el.setAttribute('aria-pressed', String(fav));
  el.setAttribute('title', fav ? 'Favorited' : 'Add to Favorites');
  el.appendChild(svgIcon(fav ? 'heart-filled' : 'heart', 18));
  el.style.color = fav ? '#ffffff' : 'rgba(212, 212, 216, 0.85)';
}

function mountVideoFavButton(el: HTMLElement | null, entry: HubFileEntry | null | undefined): void {
  if (!el || !entry) return;
  mountedFavButtons.set(el, entry);
  if (el.dataset.nhBoundId !== entry.id) {
    el.dataset.nhBoundId = entry.id;
    el.onclick = (e: MouseEvent) => {
      e.stopPropagation();
      toggleVideoFavorite(entry);
    };
  }
  updateSingleFavButton(el, entry);
}

const origFavListener = () => {
  for (const [el, entry] of Array.from(mountedFavButtons.entries())) {
    if (!el.isConnected) {
      mountedFavButtons.delete(el);
      continue;
    }
    updateSingleFavButton(el, entry);
  }
};
favChangeListeners.add(origFavListener);

const mountedMostPlayedHosts = new Set<HTMLElement>();

function getMostPlayedDeps() {
  return {
    audioEntries: appState?.audioEntries || [],
    videoEntries: getVideoEntriesVisible(),
    trackMetaMap: appState?.trackMetaMap || {},
    videoMetaMap: appState?.videoMetaMap || {},
    onPlayAudio: (id: string, queueIds: string[]) => {
      if (!appState) return;
      closeModal();
      appState.playAudioTrack(id, queueIds);
      appState.setWorkspace('audio');
    },
    onPlayVideo: (entry: HubFileEntry) => {
      playOrOpenEntry(entry);
    },
    onToast: (msg: string) => appState?.showToast(msg),
  };
}

function refreshMostPlayedPanels(): void {
  for (const el of Array.from(mountedMostPlayedHosts)) {
    if (!el.isConnected) {
      mountedMostPlayedHosts.delete(el);
      continue;
    }
    renderMostPlayedView(el, getMostPlayedDeps());
  }
}

function mountMostPlayedPanel(el: HTMLElement | null): void {
  if (!el) return;
  mountedMostPlayedHosts.add(el);
  if (el.dataset.nhMostPlayedMounted === '1') return;
  el.dataset.nhMostPlayedMounted = '1';
  renderMostPlayedView(el, getMostPlayedDeps());
}

function openVideoToMp3(initialEntry?: HubFileEntry | null): void {
  openVideoToMp3Modal(
    {
      getVideoEntries: () => getVideoEntriesVisible(),
      getVideoDuration: (id: string) => appState?.videoMetaMap[id]?.duration || 0,
      getVideoFile: appState?.getVideoFile
        ? (en) => appState!.getVideoFile!(en as HubFileEntry)
        : undefined,
      saveToSongsFolder: appState
        ? (folderName, files) => {
            appState?.uploadToFolder(folderName, files, { allowVideos: true });
          }
        : undefined,
      onToast: (msg: string) => appState?.showToast(msg),
    },
    initialEntry || null
  );
}

function openVideoToGif(initialEntry?: HubFileEntry | null): void {
  openVideoToGifModal(
    {
      getVideoEntries: () => getVideoEntriesVisible(),
      getVideoDuration: (id: string) => appState?.videoMetaMap[id]?.duration || 0,
      getVideoFile: appState?.getVideoFile
        ? (en) => appState!.getVideoFile!(en as HubFileEntry)
        : undefined,
      onToast: (msg: string) => appState?.showToast(msg),
    },
    initialEntry || null,
  );
}

function open4kCapture(initialEntry?: HubFileEntry | null): void {
  open4kCaptureModal(
    {
      getVideoEntries: () => getVideoEntriesVisible(),
      getVideoDuration: (id: string) => appState?.videoMetaMap[id]?.duration || 0,
      getVideoFile: appState?.getVideoFile
        ? (en) => appState!.getVideoFile!(en as HubFileEntry)
        : undefined,
      onToast: (msg: string) => appState?.showToast(msg),
    },
    initialEntry || null,
  );
}

function getNowPlayingEqLabel(): string {
  try {
    const curId = localStorage.getItem('symphony_last_track_id_v1') || '';
    if (!curId) return 'Real-time spectrum & 5-band tuning';
    const mt = appState?.trackMetaMap?.[curId];
    const tr = appState?.audioEntries?.find((x) => x.id === curId);
    const ttl = mt?.title || tr?.name?.replace(/\.[^.]+$/, '') || '';
    const art = mt?.artist && mt.artist !== '<unknown>' ? mt.artist : '';
    return [ttl, art].filter(Boolean).join(' · ') || 'Real-time spectrum & 5-band tuning';
  } catch {
    return 'Real-time spectrum & 5-band tuning';
  }
}

function openToolsDrawer(): void {
  openToolsDrawerUi({
    open4kCapture: () => open4kCapture(),
    openVideoToGif: () => openVideoToGif(),
    openVideoToMp3: () => openVideoToMp3(),
    openAudioTrimmer: () => openAudioTrimmerModal(),
    openAbBookmarks: () => openAbBookmarksModal(),
    getAbLoopLabel: () => getAbLoopBadgeText(),
    isAbLoopOn: () => isAbLoopActive(),
    openCrossfadeModal: () => openCrossfadeModal(),
    getCrossfadeLabel: () => getCrossfadeLabel(),
    isCrossfadeOn: () => isCrossfadeOrGaplessActive(),
    openSmartPlaylists: () => openSmartPlaylistsModal(),
    openDuplicateCleaner: () => openDuplicateCleanerModal(),
    openVolumeLeveler: () => openVolumeLevelerModal((m) => appState?.showToast(m)),
    getVolumeLevelerLabel: () => getVolumeLevelerLabel(),
    isVolumeLevelerOn: () => isVolumeLevelerEnabled(),
    openLyricsStudio: () => openLyricsStudioModal(),
    openStorageBreakdown: () => openStorageBreakdownModal(),
    openSmartQueue: () => openSmartQueueModal(),
    getSmartQueueLabel: () => getShortClipLabel(),
    isSmartQueueOn: () => isShortClipFilterOn(),
    openSpatialBalance: () => openSpatialBalanceModal((m) => appState?.showToast(m)),
    getSpatialBalanceLabel: () => getSpatialBalanceLabel(),
    isSpatialBalanceOn: () => isSpatialBalanceActive(),
    openBatchTagCleaner: () => openBatchTagCleanerModal(),
    openPlaylistShare: () => openPlaylistShareModal(),
    openStreaks: () => openStreaksModal(),
    openPodcastMode: () => openPodcastModeModal(),
    getPodcastModeLabel: () => getPodcastModeLabel(),
    isPodcastModeOn: () => isPodcastModeOn(),
    openIntroOutroSkip: () => openIntroOutroModal(),
    getIntroOutroLabel: () => getIntroOutroLabel(),
    isIntroOutroOn: () => isIntroOutroEnabled(),
    openMoodRatings: () => openMoodRatingsModal(),
    getMoodRatingsLabel: () => getMoodRatingsLabel(),
    openQueueSnapshots: () => openQueueSnapshotsModal(),
    getQueueSnapshotsCount: () => getQueueSnapshotsCount(),
    openTimeCapsule: () => openTimeCapsuleModal(),
    openComicReader: () => openComicShelfModal(),
    openImageOcr: () => openImageOcrModal({ onToast: (m) => appState?.showToast(m) }),
    toggleScreenLens: () => toggleGlobalLensLatched(),
    isScreenLensOn: () => isGlobalLensLatched(),
    openCyberEq: () =>
      openCyberEqModal({
        onToast: (m: string) => appState?.showToast(m),
        getNowPlayingLabel: () => getNowPlayingEqLabel(),
      }),
    getCyberEqLabel: () => getCyberEqLabel(),
    isCyberEqOn: () => isCyberEqEnabled(),
    openSlowedReverb: () =>
      openSlowedReverbModal({ onToast: (m: string) => appState?.showToast(m) }),
    getSlowedReverbLabel: () => {
      const st = getSlowedReverbState();
      return st.enabled ? `ON · ${st.speed.toFixed(2)}×` : 'OFF';
    },
    isSlowedReverbOn: () => isSlowedReverbEnabled(),
    getHwDecodeEnabled: () => getHwVideoDecodeEnabled(),
    toggleHwDecode: () => {
      const next = !getHwVideoDecodeEnabled();
      setHwVideoDecodeEnabled(next);
      return next;
    },
    openBatchVideoImport: () => openVideoBatchModal(),
    openSongsOfYear: () => openSongsOfYearModal(),
    openLibraryStats: () => openLibraryStatsPage(),
    openMonthlyRecap: () => openMonthlyRecapModal(),
    freeMemory: () => {
      try {
        refreshAllUI();
        appState?.showToast('Memory refreshed');
      } catch {
        // ignore
      }
    },
  });
}

function openUploadToFolder(): void {
  openUploadToFolderModal({
    getVideoEntries: () => appState?.videoEntries || [],
    getFolders: () => appState?.folders || [],
    createFolder: (parentPath: string, name: string) => appState?.createFolder(parentPath, name),
    uploadToFolder: (
      folderPath: string,
      files: FileList,
      opts?: { allowVideos?: boolean },
    ) => appState?.uploadToFolder(folderPath, files, opts),
    onToast: (msg: string) => appState?.showToast(msg),
  });
}

function openRemoveAllVideos(): void {
  openRemoveAllVideosModal({
    getVideoCount: () => appState?.videoEntries?.length || 0,
    removeAllUploadedVideos: async () =>
      appState?.removeAllUploadedVideos ? await appState.removeAllUploadedVideos() : 0,
    onToast: (msg: string) => appState?.showToast(msg),
  });
}

function openSmartPick(initialQuery = ''): void {
  if (!isPcSmartPickEnv()) return;
  openSmartPickModal(
    {
      getAllEntries: () => getVisibleFiles(),
      getTrackMetaMap: () => appState?.trackMetaMap || {},
      getVideoMetaMap: () => appState?.videoMetaMap || {},
      getPlaylists: () => appState?.playlists || [],
      playAudioQueue: (orderedIds: string[]) => {
        if (!appState || orderedIds.length === 0) return;
        closeModal();
        clearSmartVideoQueue();
        appState.playAudioTrack(orderedIds[0], orderedIds);
        appState.setWorkspace('audio');
        appState.showToast(
          `Playing ${orderedIds.length} song${orderedIds.length === 1 ? '' : 's'} in order`
        );
      },
      playVideoQueue: (orderedVideos: HubFileEntry[]) => {
        if (!appState || orderedVideos.length === 0) return;
        closeModal();
        setSmartVideoQueue(orderedVideos);
        playOrOpenEntry(orderedVideos[0]);
        appState.showToast(
          `Playing ${orderedVideos.length} video${orderedVideos.length === 1 ? '' : 's'} in order`
        );
      },
      createPlaylistWithTracks: (name: string, trackIds: string[]) => {
        if (!appState || !name.trim() || trackIds.length === 0) return;
        appState.createPlaylistWithTracks(name.trim(), trackIds);
        refreshAllUI();
      },
      addTracksToPlaylist: (playlistId: string, trackIds: string[]) => {
        if (!appState || !playlistId || trackIds.length === 0) return;
        const pl = appState.playlists.find((p) => p.id === playlistId);
        const existing = new Set(pl?.trackIds || []);
        let added = 0;
        for (const id of trackIds) {
          if (existing.has(id)) continue;
          existing.add(id);
          appState.addTrackToPlaylist(playlistId, id);
          added += 1;
        }
        const label = pl?.name || 'playlist';
        appState.showToast(
          added > 0
            ? `Added ${added} song${added === 1 ? '' : 's'} to "${label}"`
            : `All picked songs are already in "${label}"`
        );
        refreshAllUI();
      },
      deleteEntries: appState?.deleteEntries
        ? async (entries: HubFileEntry[]) => {
            await appState!.deleteEntries!(entries);
            refreshAllUI();
          }
        : undefined,
      showToast: (msg: string) => appState?.showToast(msg),
      onLibraryChanged: () => refreshAllUI(),
    },
    initialQuery
  );
}

function mountVideoMp3Button(el: HTMLElement | null, entry: HubFileEntry | null | undefined): void {
  if (!el || !entry) return;
  if (el.dataset.nhMp3Mounted !== '1') {
    el.dataset.nhMp3Mounted = '1';
    el.setAttribute('aria-label', 'Convert video to MP3');
    el.title = 'Convert to MP3';
    el.innerHTML = `<span style="font-size:10px;font-weight:700;letter-spacing:0.04em;padding:3px 6px;border-radius:7px;border:1px solid var(--nexus-line-mid, rgba(255,255,255,0.22));background:rgba(255,255,255,0.06);color:#f4f4f5;">MP3</span>`;
  }
  el.onclick = (e: MouseEvent) => {
    e.stopPropagation();
    openVideoToMp3(entry);
  };
}

function applyAndroidGoLowRamCompat(): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  try {
    const win = window as unknown as {
      NexusDevice?: { isLowRamDevice?: () => boolean; getSdkInt?: () => number };
      __NEXUS_DEVICE__?: { isLowRam?: boolean };
    };
    const nav = navigator as unknown as { deviceMemory?: number; userAgent?: string };
    const ua = String(nav.userAgent || '');
    const isAndroid = /Android/i.test(ua);
    const nativeLowRam = Boolean(
      win.__NEXUS_DEVICE__?.isLowRam ||
        (win.NexusDevice && typeof win.NexusDevice.isLowRamDevice === 'function' && win.NexusDevice.isLowRamDevice()),
    );
    const mem = typeof nav.deviceMemory === 'number' ? nav.deviceMemory : 0;
    const isTecnoGo = /SPARK Go|Go edition|TECNO\s*BG\d|TECNO\s*KL\d|TECNO\s*BF\d/i.test(ua);
    const isLowRam = nativeLowRam || isTecnoGo || (isAndroid && mem > 0 && mem <= 4);
    if (!isLowRam) return;

    document.documentElement.setAttribute('data-nx-lowram', 'true');
    if (document.getElementById('nexus-lowram-go-styles')) return;
    const st = document.createElement('style');
    st.id = 'nexus-lowram-go-styles';
    st.textContent = `
      html[data-nx-lowram="true"] *,
      html[data-nx-lowram="true"] *::before,
      html[data-nx-lowram="true"] *::after {
        backdrop-filter: none !important;
        -webkit-backdrop-filter: none !important;
      }
      html[data-nx-lowram="true"] .nh-overlay,
      html[data-nx-lowram="true"] .nds-overlay,
      html[data-nx-lowram="true"] .nx-tr-overlay {
        background: rgba(6, 7, 10, 0.96) !important;
      }
      html[data-nx-lowram="true"] .soty-page {
        background: rgba(7, 8, 12, 0.99) !important;
      }
    `;
    document.head.appendChild(st);
  } catch {
    // ignore detection errors
  }
}

export function initNexusQuickHub(): void {
  if (typeof window === 'undefined') return;
  applyAndroidGoLowRamCompat();
  initLineTheme();
  initLetterTheme();
  initDiyTheme();
  reloadCyberEqCache();
  initBluetoothPlaybackPrefs();
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (hasOpenVideoBatchModal()) {
        minimizeOrCloseVideoBatchModal();
        return;
      }
      if (activeModalSection) {
        closeModal();
      }
    }
  });

  function hasOpenModal(): boolean {
    if (activeModalSection) return true;
    if (hasOpenVideoBatchModal()) return true;
    if (typeof document !== 'undefined') {
      return !!document.querySelector('.nh-overlay, [data-nexus-modal="true"]');
    }
    return false;
  }

  initPcWorkflow({
    togglePlayPause: () => {
      const vc = (window as any).__NEXUS_VIDEO_PLAYER_CONTROLS__;
      const ac = (window as any).__NEXUS_AUDIO_PLAYER_CONTROLS__;
      if (vc?.togglePlayPause) vc.togglePlayPause();
      else ac?.togglePlayPause?.();
    },
    seekDelta: (deltaSec: number) => {
      const vc = (window as any).__NEXUS_VIDEO_PLAYER_CONTROLS__;
      const ac = (window as any).__NEXUS_AUDIO_PLAYER_CONTROLS__;
      if (vc?.seekDelta) vc.seekDelta(deltaSec);
      else ac?.seekDelta?.(deltaSec);
    },
    adjustVolume: (delta: number) => {
      const vc = (window as any).__NEXUS_VIDEO_PLAYER_CONTROLS__;
      const ac = (window as any).__NEXUS_AUDIO_PLAYER_CONTROLS__;
      if (vc?.adjustVolume) vc.adjustVolume(delta);
      else ac?.adjustVolume?.(delta);
    },
    toggleMute: () => {
      const vc = (window as any).__NEXUS_VIDEO_PLAYER_CONTROLS__;
      const ac = (window as any).__NEXUS_AUDIO_PLAYER_CONTROLS__;
      if (vc?.toggleMute) vc.toggleMute();
      else ac?.toggleMute?.();
    },
    toggleFullscreen: () => {
      const vc = (window as any).__NEXUS_VIDEO_PLAYER_CONTROLS__;
      if (vc?.toggleFullscreen) {
        vc.toggleFullscreen();
        return;
      }
      try {
        if (document.fullscreenElement) {
          void document.exitFullscreen();
        } else {
          void document.documentElement.requestFullscreen?.();
        }
      } catch {
        // ignore
      }
    },
    togglePiP: () => {
      const vc = (window as any).__NEXUS_VIDEO_PLAYER_CONTROLS__;
      vc?.togglePiP?.();
    },
    openSearch: () => {
      const ac = (window as any).__NEXUS_AUDIO_PLAYER_CONTROLS__;
      if (ac?.openSearch) ac.openSearch();
      else openSection('history');
    },
    openSmartPick: () => openSmartPick(),
    openSettings: () => appState?.openPermissions?.(),
    onImportFiles: (files: FileList | File[]) => {
      const list = Array.from(files || []);
      if (list.length === 0) return;
      try {
        const dt = new DataTransfer();
        for (const f of list) dt.items.add(f);
        appState?.uploadToFolder('', dt.files, { allowVideos: true });
      } catch {
        // ignore
      }
      if (list.length === 1) {
        const f = list[0];
        const ext = (f.name.split('.').pop() || '').toLowerCase();
        const mime = (f.type || '').toLowerCase();
        if (mime.includes('pdf') || ext === 'pdf') {
          const entry: HubFileEntry = {
            id: `local:${f.name}:${f.size}`,
            name: f.name,
            size: f.size,
            lastModified: f.lastModified || Date.now(),
            mimeType: f.type || 'application/pdf',
            category: 'pdf',
            extension: 'pdf',
            file: f,
          };
          appState?.injectAndOpenEntry ? appState.injectAndOpenEntry(entry) : appState?.openPdf(entry);
        } else if (
          mime.startsWith('video/') ||
          ['mkv', 'mp4', 'webm', 'mov', 'avi', 'm4v', 'ts'].includes(ext)
        ) {
          playOrOpenEntry({
            id: `local:${f.name}:${f.size}`,
            name: f.name,
            size: f.size,
            lastModified: f.lastModified || Date.now(),
            mimeType: f.type || 'video/mp4',
            category: 'video',
            extension: ext,
            file: f,
          });
        } else if (
          mime.startsWith('audio/') ||
          [
            'mp3', 'm4a', 'aac', 'flac', 'wav', 'ogg', 'opus', 'mka',
            'wma', 'alac', 'aiff', 'aif', 'aifc', 'amr', 'ac3', 'eac3',
            'ec3', 'dts', 'wv', 'ape', 'tta', 'weba', 'm4b', 'caf',
            'mpc', 'mid', 'midi',
          ].includes(ext)
        ) {
          pendingAudioMatch = { id: `local:${f.name}:${f.size}`, name: f.name, size: f.size };
        }
      }
    },
    showToast: (msg: string) => appState?.showToast(msg),
  });

  initNexusClock({
    getAudioEntries: () => appState?.audioEntries || [],
    getTrackMetaMap: () => appState?.trackMetaMap || {},
    getPlaybackInfo: () => {
      const ac = (window as any).__NEXUS_AUDIO_PLAYER_CONTROLS__;
      if (ac?.getPlaybackInfo) return ac.getPlaybackInfo();
      return { currentTrackId: null, isPlaying: false, title: '', artist: '' };
    },
    playAudioTrack: (id: string, queueIds?: string[]) => {
      appState?.playAudioTrack(id, queueIds);
    },
    togglePlayPause: () => {
      const ac = (window as any).__NEXUS_AUDIO_PLAYER_CONTROLS__;
      ac?.togglePlayPause?.();
    },
    pauseAudio: () => {
      const ac = (window as any).__NEXUS_AUDIO_PLAYER_CONTROLS__;
      ac?.pauseAudio?.();
    },
    prevTrack: () => {
      const ac = (window as any).__NEXUS_AUDIO_PLAYER_CONTROLS__;
      ac?.prevTrack?.();
    },
    nextTrack: () => {
      const ac = (window as any).__NEXUS_AUDIO_PLAYER_CONTROLS__;
      ac?.nextTrack?.();
    },
    setWorkspace: (ws: string) => appState?.setWorkspace(ws),
    showToast: (msg: string) => appState?.showToast(msg),
    onClockStateChange: () => refreshAllUI(),
  });

  initScreenLens({ onToast: (msg: string) => appState?.showToast(msg) });

  initPlaybackEnhance({
    getAudioElement: () => (window as any).__NEXUS_AUDIO_PLAYER_CONTROLS__?.getAudioElement?.() || null,
    getPlaybackInfo: () =>
      (window as any).__NEXUS_AUDIO_PLAYER_CONTROLS__?.getPlaybackInfo?.() || {
        currentTrackId: null,
        isPlaying: false,
        title: '',
        artist: '',
      },
    getCurrentTime: () => (window as any).__NEXUS_AUDIO_PLAYER_CONTROLS__?.getCurrentTime?.() || 0,
    getDuration: () => (window as any).__NEXUS_AUDIO_PLAYER_CONTROLS__?.getDuration?.() || 0,
    seekTo: (sec: number) => (window as any).__NEXUS_AUDIO_PLAYER_CONTROLS__?.seekTo?.(sec),
    nextTrack: (opts?: { gaplessAdvance?: boolean }) =>
      (window as any).__NEXUS_AUDIO_PLAYER_CONTROLS__?.nextTrack?.(opts),
    getTargetVolume: () => (window as any).__NEXUS_AUDIO_PLAYER_CONTROLS__?.getTargetVolume?.() ?? 1,
    getAudioEntries: () => appState?.audioEntries || [],
    getTrackMetaMap: () => appState?.trackMetaMap || {},
    playAudioTrack: (id: string, queueIds?: string[]) => appState?.playAudioTrack(id, queueIds),
    openAudioTrimmer: (opts?: { trackId?: string; startSec?: number; endSec?: number }) =>
      openAudioTrimmerModal(opts),
    showToast: (msg: string) => appState?.showToast(msg),
  });

  (window as any).__NEXUS_HUB__ = {
    syncAppState,
    syncDeControls,
    syncEdControls,
    mountTileGrid,
    mountMostPlayedPanel,
    mountHeaderClock,
    mountClockSettingsCard,
    mountAlarmSettingsCard,
    mountCrossfadeSettingsCard: (el: HTMLElement | null) =>
      mountCrossfadeSettingsCard(el, (m) => appState?.showToast(m)),
    mountVolumeLevelerSettingsCard: (el: HTMLElement | null) => mountVolumeLevelerSettingsCard(el),
    mountSmartQueueSettingsCard: (el: HTMLElement | null) => mountSmartQueueSettingsCard(el),
    mountSpatialBalanceSettingsCard: (el: HTMLElement | null) =>
      mountSpatialBalanceSettingsCard(el, (m) => appState?.showToast(m)),
    mountPodcastModeSettingsCard: (el: HTMLElement | null) => mountPodcastModeSettingsCard(el),
    openClockModal,
    openAlarmModal,
    closeAlarmModal,
    openFullClockScreen,
    addSongsToClock,
    addSongsToAlarmQueue,
    openCrossfadeModal,
    closeCrossfadeModal,
    getCrossfadePref,
    setCrossfadePref,
    getCrossfadeLabel,
    isCrossfadeOrGaplessActive,
    openAbBookmarksModal,
    closeAbBookmarksModal,
    setAbPointA,
    setAbPointB,
    clearAbLoop,
    isAbLoopActive,
    getAbLoopBadgeText,
    openAudioTrimmerModal,
    closeAudioTrimmerModal,
    openSmartPlaylistsModal,
    closeSmartPlaylistsModal,
    openDuplicateCleanerModal,
    closeDuplicateCleanerModal,
    openVolumeLevelerModal: () => openVolumeLevelerModal((m) => appState?.showToast(m)),
    closeVolumeLevelerModal,
    getVolumeLevelerState,
    setVolumeLevelerState,
    getVolumeLevelerLabel,
    isVolumeLevelerEnabled,
    syncVolumeLevelerAudio,
    openLyricsStudioModal,
    closeLyricsStudioModal,
    openStorageBreakdownModal,
    closeStorageBreakdownModal,
    openSmartQueueModal,
    closeSmartQueueModal,
    shouldSkipShortTrack,
    getSmartQueueRule,
    setSmartQueueRule,
    getShortClipLabel,
    isShortClipFilterOn,
    openSpatialBalanceModal: () => openSpatialBalanceModal((m) => appState?.showToast(m)),
    closeSpatialBalanceModal,
    getSpatialBalanceState,
    setSpatialBalanceState,
    getSpatialBalanceLabel,
    isSpatialBalanceActive,
    syncSpatialBalanceAudio,
    setFocusNoise,
    getFocusNoiseState,
    stopFocusNoise,
    openBatchTagCleanerModal,
    closeBatchTagCleanerModal,
    openPlaylistShareModal,
    closePlaylistShareModal,
    openStreaksModal,
    closeStreaksModal,
    openPodcastModeModal,
    closePodcastModeModal,
    getPodcastModePref,
    setPodcastModePref,
    getPodcastModeLabel,
    isPodcastModeOn,
    openIntroOutroModal,
    closeIntroOutroModal,
    getIntroOutroLabel,
    isIntroOutroEnabled,
    openMoodRatingsModal,
    closeMoodRatingsModal,
    getMoodRatingsLabel,
    openQueueSnapshotsModal,
    closeQueueSnapshotsModal,
    getQueueSnapshotsCount,
    openTimeCapsuleModal,
    closeTimeCapsuleModal,
    openComicShelfModal,
    closeComicShelfModal,
    openComicEntry: (entry: ComicEntryLike) => void openComicViewer(entry),
    closeComicViewer,
    openImageOcrModal: () => openImageOcrModal({ onToast: (m) => appState?.showToast(m) }),
    closeImageOcrModal,
    ocrPdfPage,
    toggleScreenLens: toggleGlobalLensLatched,
    isScreenLensOn: isGlobalLensLatched,
    setScreenLensPower,
    openLineColorModal,
    openLetterColorModal,
    openDiyThemeModal: () => openDiyThemeModal({ onToast: (msg) => appState?.showToast(msg) }),
    applyDiyPreset: (id: string) => {
      const cfg = applyDiyPreset(id);
      appState?.showToast(`Theme: ${cfg.label}`);
      return cfg;
    },
    setDiyAccentColor: (hex: string) => {
      const cfg = setDiyAccentColor(hex);
      appState?.showToast(`Accent: ${cfg.primaryHex.toUpperCase()}`);
      return cfg;
    },
    getAccentSwatches: () => ACCENT_SWATCHES,
    resetDefaultTheme: () => {
      const cfg = resetDefaultTheme();
      appState?.showToast('Restored Original Default player theme');
      return cfg;
    },
    getDiyTheme,
    mountDiyThemeLabel: (el: HTMLElement | null) => {
      if (el) el.textContent = getDiyTheme().label;
    },
    openDataSaverModal: () => openDataSaverModal((msg) => appState?.showToast(msg)),
    openPcWorkflowModal: (opts?: any) =>
      openPcWorkflowModal({
        onDownloadOfflineHtml: opts?.onDownloadOfflineHtml || appState?.onExportStandaloneHtml,
        onOpenFolderPicker: opts?.onOpenFolderPicker || appState?.openFolderPicker,
        onSetMainOpener:
          opts?.onSetMainOpener ||
          (() => void requestSetAsMainOpener((m) => appState?.showToast(m))),
        onOpenSmartPick: isPcSmartPickEnv() ? () => openSmartPick() : undefined,
        onToast: opts?.onToast || ((m: string) => appState?.showToast(m)),
      }),
    requestSetAsMainOpener: (cb?: (m: string) => void) =>
      void requestSetAsMainOpener(cb || ((m) => appState?.showToast(m))),
    initNexusFileOpener,
    initPcWorkflow,
    openVideoToMp3,
    openVideoToGif,
    open4kCapture,
    close4kCaptureModal,
    openToolsDrawer,
    closeToolsDrawer,
    saveBlobToDevice,
    isNativeMediaSaverAvailable,
    openSmartPick,
    isPcSmartPickAvailable: isPcSmartPickEnv,
    getSmartVideoQueueNext,
    getSmartVideoQueuePrev,
    clearSmartVideoQueue,
    getSmartVideoQueueStatus,
    openSongsOfYearModal,
    closeSongsOfYearModal,
    addTrackToSongsOfYear: addTrackIdToActiveYear,
    getSotyActiveYearSummary,
    getSotyTotalCount,
    openSection,
    openPlaylistForReorder,
    closeModal,
    hasOpenModal,
    recordVideoHistory,
    toggleVideoFavorite,
    isVideoFavorite,
    mountVideoFavButton,
    mountVideoMp3Button,
    saveMediaProgress,
    getSavedResumeSec,
    getVideoWatchProgress,
    getSongResumePref,
    setSongResumePref,
    shouldResumeSong,
    clearAllSavedSongPositions,
    mountSongResumeSettingsCard: (el: HTMLElement | null) =>
      mountSongResumeSettingsCard(el, (m) => appState?.showToast(m)),
    getMediaProgressEntry,
    clearMediaProgress,
    hydrateTrackMetaMap,
    formatResumeTimestamp,
    triggerExportBackup: () => appState?.onExportBackup?.(),
    triggerImportBackup: (file: File) => appState?.onImportBackupFile?.(file),
    syncAutoBackupHost,
    getAutoBackupPref,
    setAutoBackupPref,
    recordBackupCompleted,
    runAutoBackupNow,
    mountAutoBackupSettingsCard,
    isNativeBackgroundAudioAvailable,
    isNativeAudioActive,
    setNativeAudioActive,
    startNativeTrack,
    syncNativeQueue,
    pauseNativeAudio,
    resumeNativeAudio,
    seekNativeAudio,
    setNativeVolume,
    setNativePlaybackRate,
    setNativeFavorite,
    stopNativeAudio,
    getNativePlaybackState,
    subscribeNativePlaybackState,
    mountBackgroundPlaybackSettingsCard,
    mountBluetoothSettingsCard: (el: HTMLElement | null) =>
      mountBluetoothSettingsCard(el, (m) => appState?.showToast(m)),
    getBluetoothPlaybackPref,
    setBluetoothPlaybackPref,
    reloadBluetoothPrefCache,
    syncLockScreenHost,
    mountLockScreenSettingsCard,
    openLockScreenSettingsModal,
    openLockScreenPreview,
    closeLockScreenOverlay,
    getLockScreenPrefs,
    setLockScreenPrefs,
    syncMonthlyRecapHost,
    mountMonthlyRecapSettingsCard,
    openMonthlyRecapModal,
    getMonthlyRecapData,
    sendMonthlyRecapNotification,
    openLibraryStatsPage,
    closeLibraryStatsPage,
    mountLibraryStatsSettingsCard,
    startLiveCaptions,
    stopLiveCaptions,
    toggleLiveCaptions,
    isLiveCaptionsActive,
    isLiveCaptionsSupported,
    openLiveCaptionsPanel,
    closeLiveCaptionsPanel,
    exportLiveCaptionsSrt,
    mountLiveCaptionsModalSection,
    checkVoicePermission,
    requestVoicePermission: (opts?: { silent?: boolean; onToast?: (m: string) => void }) =>
      requestVoicePermission({
        silent: opts?.silent,
        onToast: opts?.onToast || ((m: string) => appState?.showToast(m)),
      }),
    getVoicePermissionState: () => getCachedVoicePermission(),
    getVoicePermissionLabel: () => getVoicePermissionLabel(getCachedVoicePermission()),
    openVoiceAppSettings,
    openVideoBatchModal,
    closeVideoBatchModal,
    enqueueVideoBatch,
    getVideoBatchStatus,
    shouldAutoBatchVideoFiles,
    mountSettingsTab,
    mountSettingsQuickCard,
    getHwVideoDecodeEnabled,
    setHwVideoDecodeEnabled,
    getSavedVideoDecoderMode,
    getSlowedReverbState,
    setSlowedReverbState,
    toggleSlowedReverb,
    isSlowedReverbEnabled,
    applySlowedReverbToAudioElement,
    openSlowedReverbModal: (opts?: { onToast?: (m: string) => void }) =>
      openSlowedReverbModal({ onToast: opts?.onToast || ((m: string) => appState?.showToast(m)) }),
    closeSlowedReverbModal,
    getCyberEqState,
    getCyberEqLabel,
    isCyberEqEnabled,
    syncCyberEqAudio,
    openCyberEqModal: (opts?: { onToast?: (m: string) => void; getNowPlayingLabel?: () => string }) =>
      openCyberEqModal({
        onToast: opts?.onToast || ((m: string) => appState?.showToast(m)),
        getNowPlayingLabel: opts?.getNowPlayingLabel || (() => getNowPlayingEqLabel()),
      }),
    closeCyberEqModal,
    triggerAppReload: () => triggerAppReload((m) => appState?.showToast(m)),
    openUploadToFolderModal: () => openUploadToFolder(),
    openHubFolder,
    closeUploadToFolderModal,
    openRemoveAllVideosModal: () => openRemoveAllVideos(),
    closeRemoveAllVideosModal,
    triggerUploadToFolder: (folderPath: string) => {
      if (!appState) return;
      triggerDirectVideoUploadToFolder(folderPath, appState.uploadToFolder);
    },
    clearVideoHubCaches: () => {
      videoFavorites = new Set();
      videoFavoritesMeta = {};
      videoHistory = [];
      saveJsonSet(VIDEO_FAVS_KEY, videoFavorites);
      saveVideoFavsMeta(videoFavoritesMeta);
      saveVideoHistory([]);
      clearVideoManifest();
      for (const fn of favChangeListeners) {
        try { fn(); } catch { /* ignore */ }
      }
    },
    loadCustomVideoFolders,
    saveCustomVideoFolder,
    loadVideoManifest,
    upsertVideoManifestRecords,
    removeVideoManifestIds,
    clearVideoManifest,
    hydrateVideoFavoritesFromManifest,
    refreshAfterBackupRestore: () => {
      reloadMediaProgressCache();
      reloadSotyCache();
      reloadAutoBackupCache();
      reloadLockScreenCache();
      reloadMonthlyRecapCache();
      reloadCrossfadeCache();
      reloadBookmarksCache();
      reloadVolumeLevelerCache();
      reloadSmartQueueCache();
      reloadSpatialBalanceCache();
      reloadPodcastModeCache();
      reloadIntroOutroCache();
      reloadMoodRatingsCache();
      reloadComicCache();
      videoFavorites = loadJsonSet(VIDEO_FAVS_KEY);
      videoFavoritesMeta = loadVideoFavsMeta();
      videoHistory = loadVideoHistory();
      backfillVideoFavoriteMetaFromHistoryAndLoaded();
      for (const fn of favChangeListeners) {
        try {
          fn();
        } catch {
          // ignore
        }
      }
      initLineTheme();
      initLetterTheme();
      initDiyTheme();
      reloadCyberEqCache();
      reloadBluetoothPrefCache();
      reloadClockCache();
      try {
        window.dispatchEvent(new CustomEvent('nexus:notes-restored'));
      } catch {
        // ignore
      }
      refreshAllUI();
      try {
        window.dispatchEvent(new CustomEvent('nexus:video-favs-updated'));
        window.dispatchEvent(new CustomEvent('nexus-pc-mode-change'));
      } catch {
        // ignore
      }
    },
  };

  const ensureSettingsFoldersMounted = () => {
    try {
      const hosts = document.querySelectorAll<HTMLElement>('[data-nxsg-host="1"]');
      hosts.forEach((h) => {
        if (h.dataset.nxsqReady !== '1') {
          mountSettingsQuickCard(h);
        }
      });
    } catch {
      // ignore
    }
  };
  ensureSettingsFoldersMounted();
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', ensureSettingsFoldersMounted, { once: true });
  }
  setTimeout(ensureSettingsFoldersMounted, 0);
}
