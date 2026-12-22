/**
 * Paced Video Batch Importer for NEXUS #1
 * Handles 100+ videos / 30–36 GB cleanly on low-RAM Android (Go Edition) and PC
 * by splitting selections into byte-budgeted batches (default: 1 GB per batch),
 * committing each file one-by-one without RAM duplication, yielding between
 * files & batches, and showing live progress + Pause / Resume / Next Batch / Minimize.
 */

export type BatchPauseMode = 'auto-0s' | 'auto-2s' | 'auto-5s' | 'manual';

export interface VideoBatchPrefs {
  /** 0 = no limit (all in one batch). Default: 1 (1 GB per batch). */
  batchSizeGb: number;
  pauseMode: BatchPauseMode;
  skipDuplicates: boolean;
  targetFolder: string;
}

export interface VideoBatchHostEntry {
  id?: string;
  name: string;
  size: number;
  folderPath?: string;
}

export interface SingleFileImportResult {
  added: number;
  failed: number;
  failedNames?: string[];
  quotaExceeded?: boolean;
  folderPath?: string;
}

export interface VideoBatchHost {
  getVideoEntries: () => VideoBatchHostEntry[];
  importFilesChunk: (files: File[], folderPath: string) => Promise<SingleFileImportResult>;
  onToast?: (msg: string) => void;
  onBatchCommitted?: (addedTotal: number) => void;
}

export interface FileLike {
  name: string;
  size: number;
  type?: string;
  lastModified?: number;
  webkitRelativePath?: string;
}

export interface BatchGroup<T extends FileLike = File> {
  index: number;
  files: T[];
  totalBytes: number;
  status: 'queued' | 'active' | 'done' | 'failed';
  added: number;
  failed: number;
}

export interface BatchFailureInfo {
  name: string;
  size: number;
  reason: string;
}

export interface BatchStatusSnapshot {
  phase: 'idle' | 'running' | 'cooldown' | 'paused' | 'waiting-manual' | 'done' | 'cancelled';
  minimized: boolean;
  batchIndex: number;
  totalBatches: number;
  totalFiles: number;
  processedFiles: number;
  addedCount: number;
  skippedCount: number;
  failedCount: number;
  totalBytes: number;
  processedBytes: number;
  currentBatchBytes: number;
  currentBatchProcessedBytes: number;
  currentFileName: string;
  speedBytesPerSec: number;
  cooldownLeftSec: number;
  quotaExceeded: boolean;
}

export const ONE_GB_BYTES = 1024 * 1024 * 1024;
export const AUTO_BATCH_MIN_FILES = 12;
export const AUTO_BATCH_MIN_BYTES = 250 * 1024 * 1024;

const PREFS_KEY = 'nexus_video_batch_prefs_v1';
const MODAL_ID = 'nexus-video-batch-modal';
const BAR_ID = 'nexus-video-batch-bar';
const STYLE_ID = 'nexus-video-batch-styles';

const VIDEO_EXT_RE = /\.(mp4|m4v|mkv|webm|mov|avi|wmv|flv|3gp|3g2|ts|m2ts|mts|ogv|mpg|mpeg|divx|asf|vob)$/i;
const SUBTITLE_EXT_RE = /\.(srt|vtt|ass|ssa)$/i;

export const BATCH_SIZE_OPTIONS: Array<{ value: number; label: string }> = [
  { value: 0.5, label: '0.5 GB' },
  { value: 1, label: '1 GB' },
  { value: 2, label: '2 GB' },
  { value: 5, label: '5 GB' },
  { value: 0, label: 'All' },
];

export const PAUSE_MODE_OPTIONS: Array<{ value: BatchPauseMode; label: string }> = [
  { value: 'auto-0s', label: 'No pause' },
  { value: 'auto-2s', label: '2s rest' },
  { value: 'auto-5s', label: '5s rest' },
  { value: 'manual', label: 'Manual Next' },
];

const DEFAULT_PREFS: VideoBatchPrefs = {
  batchSizeGb: 1,
  pauseMode: 'auto-2s',
  skipDuplicates: true,
  targetFolder: '',
};

let host: VideoBatchHost | null = null;
let prefs: VideoBatchPrefs = loadBatchPrefs();
let stylesInjected = false;
let themeObserver: MutationObserver | null = null;

// Runtime queue state
let phase: BatchStatusSnapshot['phase'] = 'idle';
let minimized = false;
let batches: BatchGroup<File>[] = [];
let activeBatchIdx = 0;
let totalFiles = 0;
let processedFiles = 0;
let addedCount = 0;
let skippedCount = 0;
let failedCount = 0;
let totalBytes = 0;
let processedBytes = 0;
let currentBatchProcessedBytes = 0;
let currentFileName = '';
let failedList: BatchFailureInfo[] = [];
let quotaExceeded = false;
let targetFolderActive = '';
let startedAtMs = 0;
let importedBytesDuringRun = 0;
let cooldownLeftSec = 0;
let runnerToken = 0;
let loopActive = false;
let pauseRequested = false;
let cancelRequested = false;
let manualNextResolver: (() => void) | null = null;
let cooldownTimer: number | null = null;
let quotaInfo: { usage: number; quota: number } | null = null;
let lastRenderAt = 0;
let renderTimer: number | null = null;

export function loadBatchPrefs(): VideoBatchPrefs {
  try {
    if (typeof localStorage === 'undefined') return { ...DEFAULT_PREFS };
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return { ...DEFAULT_PREFS };
    const parsed = JSON.parse(raw) as Partial<VideoBatchPrefs>;
    const validSizes = new Set([0, 0.5, 1, 2, 5]);
    const validPauses = new Set<BatchPauseMode>(['auto-0s', 'auto-2s', 'auto-5s', 'manual']);
    return {
      batchSizeGb:
        typeof parsed.batchSizeGb === 'number' && validSizes.has(parsed.batchSizeGb)
          ? parsed.batchSizeGb
          : DEFAULT_PREFS.batchSizeGb,
      pauseMode:
        parsed.pauseMode && validPauses.has(parsed.pauseMode)
          ? parsed.pauseMode
          : DEFAULT_PREFS.pauseMode,
      skipDuplicates:
        typeof parsed.skipDuplicates === 'boolean'
          ? parsed.skipDuplicates
          : DEFAULT_PREFS.skipDuplicates,
      targetFolder: typeof parsed.targetFolder === 'string' ? parsed.targetFolder : '',
    };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

export function saveBatchPrefs(next: Partial<VideoBatchPrefs>): VideoBatchPrefs {
  prefs = { ...prefs, ...next };
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
    }
  } catch {
    // ignore storage errors
  }
  scheduleRender(true);
  return { ...prefs };
}

export function isSupportedVideoOrSubFile(file: FileLike): boolean {
  const name = String(file.name || '');
  if (!name || name.startsWith('.')) return false;
  const type = String(file.type || '').toLowerCase();
  if (type.startsWith('video/')) return true;
  return VIDEO_EXT_RE.test(name) || SUBTITLE_EXT_RE.test(name);
}

export function isVideoFileOnly(file: FileLike): boolean {
  const name = String(file.name || '');
  const type = String(file.type || '').toLowerCase();
  if (type.startsWith('video/')) return true;
  return VIDEO_EXT_RE.test(name);
}

export function formatGb(bytes: number): string {
  const gb = Math.max(0, Number(bytes) || 0) / ONE_GB_BYTES;
  if (gb >= 10) return `${gb.toFixed(2)} GB`;
  return `${gb.toFixed(2)} GB`;
}

export function formatBytesShort(bytes: number): string {
  const b = Math.max(0, Number(bytes) || 0);
  if (b >= ONE_GB_BYTES) return `${(b / ONE_GB_BYTES).toFixed(2)} GB`;
  if (b >= 1024 * 1024) return `${(b / (1024 * 1024)).toFixed(1)} MB`;
  if (b >= 1024) return `${Math.round(b / 1024)} KB`;
  return `${b} B`;
}

export function formatEta(remainingBytes: number, bytesPerSec: number): string {
  if (bytesPerSec <= 1024 || remainingBytes <= 0) return '—';
  const sec = Math.ceil(remainingBytes / bytesPerSec);
  if (sec < 60) return `${sec}s`;
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  if (m < 60) return `${m}m ${s}s`;
  const h = Math.floor(m / 60);
  const rm = m % 60;
  return `${h}h ${rm}m`;
}

export function dedupeVideoFiles<T extends FileLike>(
  files: T[],
  existingEntries: VideoBatchHostEntry[],
  skipDuplicates: boolean,
): { kept: T[]; skipped: number } {
  if (!skipDuplicates) {
    return { kept: files.slice(), skipped: 0 };
  }
  const seen = new Set<string>();
  for (const e of existingEntries) {
    const key = `${String(e.name || '').trim().toLowerCase()}:${Number(e.size) || 0}`;
    if (key !== ':0') seen.add(key);
  }
  const kept: T[] = [];
  let skipped = 0;
  for (const f of files) {
    const key = `${String(f.name || '').trim().toLowerCase()}:${Number(f.size) || 0}`;
    if (seen.has(key)) {
      skipped++;
      continue;
    }
    seen.add(key);
    kept.push(f);
  }
  return { kept, skipped };
}

/**
 * Splits files into byte-budgeted batches.
 * - If batchSizeBytes <= 0, returns a single batch containing all files.
 * - If a single file is larger than batchSizeBytes, it gets its own single-file batch
 *   so no file is ever dropped or stalls other files.
 */
export function partitionFilesIntoBatches<T extends FileLike>(
  files: T[],
  batchSizeBytes: number,
): BatchGroup<T>[] {
  if (!files || files.length === 0) return [];
  const cap = Number(batchSizeBytes) > 0 ? Math.floor(batchSizeBytes) : 0;
  if (cap === 0) {
    const sum = files.reduce((acc, f) => acc + Math.max(0, Number(f.size) || 0), 0);
    return [
      {
        index: 0,
        files: files.slice(),
        totalBytes: sum,
        status: 'queued',
        added: 0,
        failed: 0,
      },
    ];
  }
  const groups: BatchGroup<T>[] = [];
  let curFiles: T[] = [];
  let curBytes = 0;
  const pushCurrent = () => {
    if (curFiles.length === 0) return;
    groups.push({
      index: groups.length,
      files: curFiles,
      totalBytes: curBytes,
      status: 'queued',
      added: 0,
      failed: 0,
    });
    curFiles = [];
    curBytes = 0;
  };
  for (const f of files) {
    const sz = Math.max(0, Number(f.size) || 0);
    if (curFiles.length > 0 && curBytes + sz > cap) {
      pushCurrent();
    }
    curFiles.push(f);
    curBytes += sz;
    if (curBytes >= cap) {
      pushCurrent();
    }
  }
  pushCurrent();
  return groups;
}

export function shouldAutoBatchVideoFiles(files: ArrayLike<FileLike>): boolean {
  let count = 0;
  let bytes = 0;
  let hasVideo = false;
  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    if (!f) continue;
    count++;
    bytes += Math.max(0, Number(f.size) || 0);
    if (isVideoFileOnly(f)) hasVideo = true;
  }
  if (!hasVideo) return false;
  return count >= AUTO_BATCH_MIN_FILES || bytes >= AUTO_BATCH_MIN_BYTES;
}

export function setVideoBatchHost(nextHost: VideoBatchHost | null): void {
  host = nextHost;
}

export function getVideoBatchStatus(): BatchStatusSnapshot {
  const elapsedSec = startedAtMs > 0 ? Math.max(0.5, (Date.now() - startedAtMs) / 1000) : 0;
  const speed = elapsedSec > 0 ? importedBytesDuringRun / elapsedSec : 0;
  const curBatch = batches[activeBatchIdx];
  return {
    phase,
    minimized,
    batchIndex: Math.min(activeBatchIdx + 1, Math.max(1, batches.length)),
    totalBatches: batches.length,
    totalFiles,
    processedFiles,
    addedCount,
    skippedCount,
    failedCount,
    totalBytes,
    processedBytes,
    currentBatchBytes: curBatch ? curBatch.totalBytes : 0,
    currentBatchProcessedBytes,
    currentFileName,
    speedBytesPerSec: speed,
    cooldownLeftSec,
    quotaExceeded,
  };
}

function toast(msg: string): void {
  try {
    host?.onToast?.(msg);
  } catch {
    // ignore
  }
}

async function refreshStorageQuota(): Promise<void> {
  try {
    if (typeof navigator !== 'undefined' && navigator.storage && navigator.storage.estimate) {
      const est = await navigator.storage.estimate();
      if (typeof est.quota === 'number' && est.quota > 0) {
        quotaInfo = { usage: Number(est.usage) || 0, quota: est.quota };
        scheduleRender(true);
      }
    }
  } catch {
    // ignore
  }
}

function clearCooldownTimer(): void {
  if (cooldownTimer !== null) {
    window.clearInterval(cooldownTimer);
    cooldownTimer = null;
  }
  cooldownLeftSec = 0;
}

function waitMs(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function waitCooldown(seconds: number, token: number): Promise<boolean> {
  clearCooldownTimer();
  if (seconds <= 0) return Promise.resolve(true);
  phase = 'cooldown';
  cooldownLeftSec = seconds;
  scheduleRender(true);
  return new Promise((resolve) => {
    const start = Date.now();
    const endAt = start + seconds * 1000;
    const finish = (ok: boolean) => {
      clearCooldownTimer();
      manualNextResolver = null;
      resolve(ok);
    };
    manualNextResolver = () => finish(true);
    cooldownTimer = window.setInterval(() => {
      if (token !== runnerToken || cancelRequested) {
        finish(false);
        return;
      }
      if (pauseRequested) {
        finish(false);
        return;
      }
      const left = Math.ceil((endAt - Date.now()) / 1000);
      cooldownLeftSec = Math.max(0, left);
      scheduleRender(true);
      if (Date.now() >= endAt) {
        finish(true);
      }
    }, 250);
  });
}

function waitManualNext(token: number): Promise<boolean> {
  phase = 'waiting-manual';
  cooldownLeftSec = 0;
  scheduleRender(true);
  return new Promise((resolve) => {
    manualNextResolver = () => {
      manualNextResolver = null;
      if (token !== runnerToken || cancelRequested) {
        resolve(false);
      } else {
        resolve(true);
      }
    };
  });
}

function rebatchRemaining(newBatchSizeGb: number): void {
  if (phase === 'idle' || phase === 'done' || phase === 'cancelled') return;
  const doneGroups = batches.slice(0, activeBatchIdx);
  const currentGroup = batches[activeBatchIdx];
  // Only re-partition groups that haven't started yet (or keep active one as-is)
  const startPending = currentGroup && currentGroup.status === 'active' ? activeBatchIdx + 1 : activeBatchIdx;
  const head = currentGroup && currentGroup.status === 'active' ? [...doneGroups, currentGroup] : doneGroups;
  const remainingFiles: File[] = [];
  for (let i = startPending; i < batches.length; i++) {
    for (const f of batches[i].files) remainingFiles.push(f);
  }
  const newTail = partitionFilesIntoBatches(
    remainingFiles,
    newBatchSizeGb > 0 ? Math.round(newBatchSizeGb * ONE_GB_BYTES) : 0,
  );
  newTail.forEach((g, idx) => {
    g.index = head.length + idx;
  });
  batches = [...head, ...newTail];
  scheduleRender(true);
}

export function enqueueVideoBatch(
  fileList: FileList | File[],
  folderPath?: string,
  options?: { openModal?: boolean; keepMinimized?: boolean },
): void {
  const incoming = Array.from(fileList || []).filter((f) => isSupportedVideoOrSubFile(f));
  if (incoming.length === 0) {
    toast('No video or subtitle files found in that selection');
    return;
  }

  const effectiveFolder =
    typeof folderPath === 'string' && folderPath !== 'Internal Storage'
      ? folderPath
      : prefs.targetFolder;
  if (typeof folderPath === 'string' && folderPath !== 'Internal Storage') {
    targetFolderActive = folderPath;
  } else {
    targetFolderActive = prefs.targetFolder || '';
  }

  const existingEntries = host?.getVideoEntries() || [];
  const { kept, skipped } = dedupeVideoFiles(incoming, existingEntries, prefs.skipDuplicates);

  const batchCapBytes = prefs.batchSizeGb > 0 ? Math.round(prefs.batchSizeGb * ONE_GB_BYTES) : 0;

  if (kept.length === 0) {
    toast(`All ${skipped} file${skipped === 1 ? '' : 's'} already in your library`);
    if (options?.openModal !== false) {
      minimized = false;
      openVideoBatchModal();
    }
    return;
  }

  const isRunningLike =
    phase === 'running' ||
    phase === 'cooldown' ||
    phase === 'paused' ||
    phase === 'waiting-manual';

  if (isRunningLike && batches.length > 0) {
    // Append new files as extra batches to the current queue
    const newGroups = partitionFilesIntoBatches(kept, batchCapBytes);
    newGroups.forEach((g, idx) => {
      g.index = batches.length + idx;
    });
    batches.push(...newGroups);
    totalFiles += kept.length;
    skippedCount += skipped;
    totalBytes += kept.reduce((s, f) => s + Math.max(0, Number(f.size) || 0), 0);
    toast(
      `Queued +${kept.length} file${kept.length === 1 ? '' : 's'} (${newGroups.length} extra batch${newGroups.length === 1 ? '' : 'es'})`,
    );
    if (options?.openModal !== false && !options?.keepMinimized) {
      minimized = false;
      openVideoBatchModal();
    }
    scheduleRender(true);
    return;
  }

  // Fresh queue run
  runnerToken++;
  clearCooldownTimer();
  manualNextResolver = null;
  cancelRequested = false;
  pauseRequested = false;
  quotaExceeded = false;
  failedList = [];
  batches = partitionFilesIntoBatches(kept, batchCapBytes);
  activeBatchIdx = 0;
  totalFiles = kept.length;
  processedFiles = 0;
  addedCount = 0;
  skippedCount = skipped;
  failedCount = 0;
  totalBytes = kept.reduce((s, f) => s + Math.max(0, Number(f.size) || 0), 0);
  processedBytes = 0;
  currentBatchProcessedBytes = 0;
  currentFileName = '';
  startedAtMs = Date.now();
  importedBytesDuringRun = 0;
  minimized = !!options?.keepMinimized;
  phase = 'running';

  void refreshStorageQuota();

  if (options?.openModal !== false && !minimized) {
    openVideoBatchModal();
  } else {
    renderMinimizedBar();
  }

  const label = prefs.batchSizeGb > 0 ? `${prefs.batchSizeGb} GB` : 'single';
  toast(
    `Importing ${kept.length} file${kept.length === 1 ? '' : 's'} (${formatGb(totalBytes)}) in ${batches.length} ${label} batch${batches.length === 1 ? '' : 'es'}${skipped > 0 ? ` · ${skipped} duplicate${skipped === 1 ? '' : 's'} skipped` : ''}`,
  );
  void runBatchLoop(runnerToken);
}

async function runBatchLoop(token: number): Promise<void> {
  if (loopActive) return;
  loopActive = true;
  try {
    while (token === runnerToken && activeBatchIdx < batches.length) {
      if (cancelRequested) {
        phase = 'cancelled';
        scheduleRender(true);
        return;
      }
      if (pauseRequested) {
        phase = 'paused';
        scheduleRender(true);
        return;
      }
      if (!host) {
        await waitMs(200);
        continue;
      }

      const group = batches[activeBatchIdx];
      group.status = 'active';
      currentBatchProcessedBytes = 0;
      phase = 'running';
      scheduleRender(true);

      let batchFailed = 0;
      for (let fi = 0; fi < group.files.length; fi++) {
        if (token !== runnerToken || cancelRequested) {
          phase = 'cancelled';
          scheduleRender(true);
          return;
        }
        if (pauseRequested) {
          // Put remaining files in this batch back into a new pending batch or keep cursor
          const doneFiles = group.files.slice(0, fi);
          const leftFiles = group.files.slice(fi);
          if (doneFiles.length > 0 && leftFiles.length > 0) {
            const doneBytes = doneFiles.reduce((s, f) => s + (Number(f.size) || 0), 0);
            const leftBytes = leftFiles.reduce((s, f) => s + (Number(f.size) || 0), 0);
            group.files = doneFiles;
            group.totalBytes = doneBytes;
            group.status = 'done';
            batches.splice(activeBatchIdx + 1, 0, {
              index: activeBatchIdx + 1,
              files: leftFiles,
              totalBytes: leftBytes,
              status: 'queued',
              added: 0,
              failed: 0,
            });
            for (let k = activeBatchIdx + 1; k < batches.length; k++) {
              batches[k].index = k;
            }
            activeBatchIdx++;
          } else {
            group.status = 'queued';
          }
          phase = 'paused';
          currentFileName = '';
          scheduleRender(true);
          return;
        }

        const file = group.files[fi];
        const fSize = Math.max(0, Number(file.size) || 0);
        currentFileName = file.name;
        scheduleRender(false);

        let res: SingleFileImportResult = { added: 0, failed: 0 };
        try {
          res = await host.importFilesChunk([file], targetFolderActive);
        } catch (err) {
          const msg = String((err as Error)?.message || err || 'Write error');
          const isQuota = /quota|space|disk full|enospc/i.test(msg);
          res = {
            added: 0,
            failed: 1,
            failedNames: [file.name],
            quotaExceeded: isQuota,
          };
        }

        if (res.quotaExceeded) {
          quotaExceeded = true;
        }

        if (res.added > 0) {
          addedCount += res.added;
          group.added += res.added;
          importedBytesDuringRun += fSize;
        } else {
          const failN = Math.max(1, res.failed || 1);
          failedCount += failN;
          group.failed += failN;
          batchFailed += failN;
          if (failedList.length < 40) {
            failedList.push({
              name: file.name,
              size: fSize,
              reason: res.quotaExceeded ? 'Storage full' : 'Could not save file',
            });
          }
        }

        processedFiles++;
        processedBytes += fSize;
        currentBatchProcessedBytes += fSize;

        if (res.quotaExceeded) {
          // Stop cleanly instead of burning through the remaining 30 GB
          pauseRequested = true;
          group.status = batchFailed > 0 ? 'failed' : 'done';
          phase = 'paused';
          toast('Storage looks full — batch paused safely');
          void refreshStorageQuota();
          scheduleRender(true);
          return;
        }

        // Yield gently to main thread so Android Go UI & playback stay buttery smooth
        await waitMs(16);
      }

      group.status = batchFailed > 0 && group.added === 0 ? 'failed' : 'done';
      try {
        host.onBatchCommitted?.(addedCount);
      } catch {
        // ignore
      }
      void refreshStorageQuota();

      const completedBatchNumber = activeBatchIdx + 1;
      activeBatchIdx++;
      currentBatchProcessedBytes = 0;
      currentFileName = '';

      if (activeBatchIdx >= batches.length) {
        phase = 'done';
        scheduleRender(true);
        toast(
          `Finished! Added ${addedCount} file${addedCount === 1 ? '' : 's'}${failedCount > 0 ? ` (${failedCount} failed)` : ''}${skippedCount > 0 ? ` · ${skippedCount} skipped` : ''}`,
        );
        return;
      }

      // Pause / cool-down between batches so phone RAM & storage flush cleanly
      if (prefs.pauseMode === 'manual') {
        toast(`Batch ${completedBatchNumber}/${batches.length} done — tap Next Batch to continue`);
        const go = await waitManualNext(token);
        if (!go) {
          if (cancelRequested) phase = 'cancelled';
          else if (pauseRequested) phase = 'paused';
          scheduleRender(true);
          return;
        }
      } else if (prefs.pauseMode === 'auto-2s' || prefs.pauseMode === 'auto-5s') {
        const secs = prefs.pauseMode === 'auto-5s' ? 5 : 2;
        const go = await waitCooldown(secs, token);
        if (!go) {
          if (cancelRequested) phase = 'cancelled';
          else if (pauseRequested) phase = 'paused';
          scheduleRender(true);
          return;
        }
      } else {
        await waitMs(40);
      }
    }
  } finally {
    loopActive = false;
  }
}

export function pauseVideoBatch(): void {
  if (phase === 'running' || phase === 'cooldown') {
    pauseRequested = true;
    if (manualNextResolver) {
      const fn = manualNextResolver;
      manualNextResolver = null;
      fn();
    }
    if (phase === 'cooldown') {
      clearCooldownTimer();
      phase = 'paused';
    }
    scheduleRender(true);
  }
}

export function resumeVideoBatch(): void {
  if (activeBatchIdx >= batches.length) {
    phase = 'done';
    scheduleRender(true);
    return;
  }
  if (phase === 'waiting-manual' || phase === 'cooldown') {
    if (manualNextResolver) {
      const fn = manualNextResolver;
      manualNextResolver = null;
      fn();
      return;
    }
  }
  if (phase === 'paused') {
    pauseRequested = false;
    cancelRequested = false;
    quotaExceeded = false;
    phase = 'running';
    scheduleRender(true);
    void runBatchLoop(runnerToken);
  }
}

export function cancelVideoBatch(): void {
  cancelRequested = true;
  pauseRequested = false;
  clearCooldownTimer();
  if (manualNextResolver) {
    const fn = manualNextResolver;
    manualNextResolver = null;
    fn();
  }
  runnerToken++;
  phase = 'cancelled';
  currentFileName = '';
  toast(`Batch import cancelled (${addedCount} added so far)`);
  scheduleRender(true);
}

export function clearVideoBatchSummary(): void {
  if (phase === 'running' || phase === 'cooldown' || phase === 'waiting-manual') return;
  batches = [];
  activeBatchIdx = 0;
  totalFiles = 0;
  processedFiles = 0;
  addedCount = 0;
  skippedCount = 0;
  failedCount = 0;
  totalBytes = 0;
  processedBytes = 0;
  currentBatchProcessedBytes = 0;
  currentFileName = '';
  failedList = [];
  quotaExceeded = false;
  phase = 'idle';
  removeMinimizedBar();
  scheduleRender(true);
}

function scheduleRender(immediate: boolean): void {
  const modalOpen = !!document.getElementById(MODAL_ID);
  if (immediate) {
    if (renderTimer !== null) {
      window.clearTimeout(renderTimer);
      renderTimer = null;
    }
    lastRenderAt = Date.now();
    if (modalOpen) renderModalContent();
    if (minimized && phase !== 'idle') renderMinimizedBar();
    else if (!minimized || phase === 'idle') removeMinimizedBar();
    return;
  }
  const wait = Math.max(0, 140 - (Date.now() - lastRenderAt));
  if (renderTimer !== null) return;
  renderTimer = window.setTimeout(() => {
    renderTimer = null;
    lastRenderAt = Date.now();
    if (document.getElementById(MODAL_ID)) renderModalContent();
    if (minimized && phase !== 'idle') renderMinimizedBar();
  }, wait);
}

function esc(s: string): string {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function openFilePicker(folderMode: boolean): void {
  const input = document.createElement('input');
  input.type = 'file';
  input.multiple = true;
  if (folderMode) {
    input.setAttribute('webkitdirectory', '');
    input.setAttribute('directory', '');
  } else {
    input.accept =
      'video/*,.mkv,.avi,.mov,.wmv,.flv,.webm,.3gp,.3g2,.ts,.m2ts,.mts,.m4v,.ogv,.mpg,.mpeg,.srt,.vtt,.ass,.ssa';
  }
  input.style.display = 'none';
  input.addEventListener('change', () => {
    if (input.files && input.files.length > 0) {
      enqueueVideoBatch(input.files, prefs.targetFolder, { openModal: true });
    }
    input.remove();
  });
  document.body.appendChild(input);
  input.click();
}

function injectStyles(): void {
  if (stylesInjected && document.getElementById(STYLE_ID)) return;
  stylesInjected = true;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    /* Base clean dark styles (NO backdrop-filter for Tecno Spark Go 1 performance) */
    .nxvb-overlay {
      position: fixed;
      inset: 0;
      z-index: 2147482400;
      background: rgba(8, 9, 12, 0.88);
      display: flex;
      align-items: flex-end;
      justify-content: center;
      padding: 0;
      font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      color: #f4f4f5;
    }
    @media (min-width: 640px) {
      .nxvb-overlay {
        align-items: center;
        padding: 18px;
      }
    }
    .nxvb-sheet {
      width: 100%;
      max-width: 560px;
      max-height: 92dvh;
      display: flex;
      flex-direction: column;
      background: #14161b;
      border: 1px solid #2a2e38;
      border-radius: 20px 20px 0 0;
      overflow: hidden;
      box-shadow: 0 -10px 40px rgba(0, 0, 0, 0.55);
    }
    @media (min-width: 640px) {
      .nxvb-sheet {
        border-radius: 20px;
        max-height: 86dvh;
        box-shadow: 0 24px 64px rgba(0, 0, 0, 0.65);
      }
    }
    .nxvb-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 14px 16px;
      border-bottom: 1px solid #232730;
      background: #191c22;
      flex-shrink: 0;
    }
    .nxvb-head-left {
      min-width: 0;
      display: flex;
      flex-direction: column;
      gap: 2px;
    }
    .nxvb-kicker {
      font-size: 10px;
      font-weight: 600;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      color: #9ca3af;
      display: flex;
      align-items: center;
      gap: 5px;
    }
    .nxvb-slash { display: none; }
    .nxvb-title {
      font-size: 16px;
      font-weight: 700;
      color: #ffffff;
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }
    .nxvb-badge {
      font-size: 11px;
      font-weight: 600;
      padding: 2px 8px;
      border-radius: 999px;
      background: #232a36;
      color: #93c5fd;
      border: 1px solid #334155;
    }
    .nxvb-head-btns {
      display: flex;
      align-items: center;
      gap: 6px;
      flex-shrink: 0;
    }
    .nxvb-icon-btn {
      width: 36px;
      height: 36px;
      border-radius: 10px;
      border: 1px solid #2d323e;
      background: #20242c;
      color: #e4e4e7;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
    }
    .nxvb-icon-btn:active { background: #2c313d; }
    .nxvb-body {
      overflow-y: auto;
      -webkit-overflow-scrolling: touch;
      padding: 14px 16px 20px;
      display: flex;
      flex-direction: column;
      gap: 14px;
    }
    .nxvb-pick-row {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 10px;
    }
    .nxvb-btn-primary, .nxvb-btn-secondary, .nxvb-btn-danger {
      min-height: 44px;
      border-radius: 12px;
      font-size: 13px;
      font-weight: 650;
      padding: 0 14px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 7px;
      cursor: pointer;
      border: 1px solid transparent;
    }
    .nxvb-btn-primary {
      background: #2563eb;
      color: #ffffff;
    }
    .nxvb-btn-primary:active { background: #1d4ed8; }
    .nxvb-btn-secondary {
      background: #1f232c;
      color: #f4f4f5;
      border-color: #323846;
    }
    .nxvb-btn-secondary:active { background: #2a2f3b; }
    .nxvb-btn-danger {
      background: #2d171c;
      color: #fda4af;
      border-color: #7f1d1d;
    }
    .nxvb-card {
      background: #1a1d24;
      border: 1px solid #262a35;
      border-radius: 14px;
      padding: 12px;
      display: flex;
      flex-direction: column;
      gap: 10px;
    }
    .nxvb-row-label {
      font-size: 11px;
      font-weight: 600;
      color: #a1a1aa;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }
    .nxvb-chips {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
    }
    .nxvb-chip {
      min-height: 34px;
      padding: 0 11px;
      border-radius: 9px;
      font-size: 12px;
      font-weight: 600;
      background: #232732;
      color: #d4d4d8;
      border: 1px solid #303645;
      cursor: pointer;
    }
    .nxvb-chip[data-active="true"] {
      background: #2563eb;
      color: #ffffff;
      border-color: #60a5fa;
    }
    .nxvb-input {
      width: 100%;
      min-height: 38px;
      border-radius: 10px;
      border: 1px solid #303645;
      background: #111318;
      color: #f4f4f5;
      padding: 0 11px;
      font-size: 13px;
      box-sizing: border-box;
    }
    .nxvb-input:focus {
      outline: none;
      border-color: #60a5fa;
    }
    .nxvb-toggle-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      font-size: 13px;
      color: #e4e4e7;
    }
    .nxvb-toggle {
      position: relative;
      width: 44px;
      height: 24px;
      border-radius: 999px;
      border: 1px solid #3f3f46;
      background: #27272a;
      cursor: pointer;
      flex-shrink: 0;
      padding: 0;
    }
    .nxvb-toggle[data-on="true"] {
      background: #2563eb;
      border-color: #60a5fa;
    }
    .nxvb-toggle::after {
      content: "";
      position: absolute;
      top: 2px;
      left: 2px;
      width: 18px;
      height: 18px;
      border-radius: 999px;
      background: #ffffff;
      transition: transform 0.14s ease;
    }
    .nxvb-toggle[data-on="true"]::after {
      transform: translateX(20px);
    }
    .nxvb-quota {
      font-size: 12px;
      color: #a1a1aa;
      display: flex;
      flex-direction: column;
      gap: 5px;
    }
    .nxvb-quota-warn {
      color: #fbbf24;
      font-weight: 600;
      font-size: 11px;
    }
    .nxvb-bar-track {
      width: 100%;
      height: 9px;
      border-radius: 999px;
      background: #252934;
      overflow: hidden;
    }
    .nxvb-bar-track.sm { height: 6px; }
    .nxvb-bar-fill {
      height: 100%;
      border-radius: 999px;
      background: #3b82f6;
      transition: width 0.18s linear;
    }
    .nxvb-bar-fill.batch { background: #10b981; }
    .nxvb-bar-fill.done { background: #22c55e; }
    .nxvb-bar-fill.warn { background: #f59e0b; }
    .nxvb-stats-grid {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 8px;
    }
    .nxvb-stat {
      background: #13161c;
      border: 1px solid #242936;
      border-radius: 10px;
      padding: 8px 6px;
      text-align: center;
    }
    .nxvb-stat-val {
      font-size: 15px;
      font-weight: 700;
      color: #ffffff;
      font-variant-numeric: tabular-nums;
    }
    .nxvb-stat-lbl {
      font-size: 10px;
      color: #a1a1aa;
      text-transform: uppercase;
      margin-top: 2px;
    }
    .nxvb-cur-file {
      font-size: 12px;
      color: #d4d4d8;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .nxvb-plan {
      display: flex;
      gap: 6px;
      overflow-x: auto;
      padding-bottom: 4px;
    }
    .nxvb-plan-pill {
      flex-shrink: 0;
      font-size: 11px;
      padding: 4px 8px;
      border-radius: 8px;
      border: 1px solid #2d3342;
      background: #14171f;
      color: #a1a1aa;
      font-variant-numeric: tabular-nums;
    }
    .nxvb-plan-pill[data-st="done"] {
      border-color: #166534;
      background: #0d2417;
      color: #86efac;
    }
    .nxvb-plan-pill[data-st="active"] {
      border-color: #2563eb;
      background: #132344;
      color: #93c5fd;
      font-weight: 700;
    }
    .nxvb-plan-pill[data-st="failed"] {
      border-color: #7f1d1d;
      background: #2b1316;
      color: #fca5a5;
    }
    .nxvb-actions {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
    }
    .nxvb-actions > button { flex: 1 1 130px; }
    .nxvb-fail-box {
      max-height: 110px;
      overflow-y: auto;
      font-size: 11px;
      color: #fca5a5;
      background: #1f1215;
      border: 1px solid #581c22;
      border-radius: 10px;
      padding: 8px 10px;
      display: flex;
      flex-direction: column;
      gap: 4px;
    }
    .nxvb-note {
      font-size: 12px;
      color: #9ca3af;
      line-height: 1.45;
    }

    /* Minimized slim floating progress bar */
    .nxvb-float {
      position: fixed;
      left: 10px;
      right: 10px;
      bottom: 74px;
      z-index: 2147482300;
      max-width: 520px;
      margin: 0 auto;
      background: #14171e;
      border: 1px solid #2e3444;
      border-radius: 14px;
      padding: 10px 12px;
      box-shadow: 0 10px 28px rgba(0, 0, 0, 0.55);
      display: flex;
      flex-direction: column;
      gap: 7px;
      color: #f4f4f5;
      font-family: system-ui, -apple-system, sans-serif;
    }
    .nxvb-float-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }
    .nxvb-float-info {
      min-width: 0;
      flex: 1;
      cursor: pointer;
    }
    .nxvb-float-title {
      font-size: 12px;
      font-weight: 700;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .nxvb-float-sub {
      font-size: 11px;
      color: #a1a1aa;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .nxvb-float-btn {
      min-height: 32px;
      padding: 0 10px;
      border-radius: 8px;
      font-size: 11px;
      font-weight: 700;
      border: 1px solid #334155;
      background: #232936;
      color: #f4f4f5;
      cursor: pointer;
      flex-shrink: 0;
    }
    .nxvb-float-btn.primary {
      background: #2563eb;
      border-color: #60a5fa;
      color: #fff;
    }

    /* OLED / High Contrast / Custom Accent / Parchment */
    html[data-nx-bg="oled"] .nxvb-sheet,
    html[data-nx-bg="oled-hc"] .nxvb-sheet,
    html[data-nx-bg="oled"] .nxvb-float,
    html[data-nx-bg="oled-hc"] .nxvb-float {
      background: #000000;
      border-color: #27272a;
    }
    html[data-nx-bg="oled"] .nxvb-head,
    html[data-nx-bg="oled-hc"] .nxvb-head {
      background: #050507;
    }
    html[data-nx-bg="oled"] .nxvb-card,
    html[data-nx-bg="oled-hc"] .nxvb-card {
      background: #08080b;
    }
    html[data-nx-bg="parchment"] .nxvb-sheet,
    html[data-nx-bg="parchment"] .nxvb-float {
      background: #1c1915;
      border-color: #3f362b;
    }
    html[data-nx-contrast="high"] .nxvb-card,
    html[data-nx-contrast="high"] .nxvb-stat {
      border-width: 1.5px;
      border-color: #52525b;
    }
    html[data-nx-accent="custom"]:not([data-nx-hud="on"]) .nxvb-chip[data-active="true"],
    html[data-nx-accent="custom"]:not([data-nx-hud="on"]) .nxvb-btn-primary,
    html[data-nx-accent="custom"]:not([data-nx-hud="on"]) .nxvb-toggle[data-on="true"],
    html[data-nx-accent="custom"]:not([data-nx-hud="on"]) .nxvb-float-btn.primary {
      background: var(--nx-accent, #2563eb);
      border-color: var(--nx-accent, #60a5fa);
    }

    /* ============================================================
       CYBERPUNK DIY THEME (ONLY active when data-nx-hud="on")
       ============================================================ */
    html[data-nx-hud="on"] .nxvb-overlay {
      background: rgba(3, 5, 10, 0.92);
    }
    html[data-nx-hud="on"] .nxvb-sheet,
    html[data-nx-hud="on"] .nxvb-float {
      background: #080b12;
      border-radius: 4px;
      border: 1px solid color-mix(in srgb, var(--nx-c2, #22d3ee) 55%, #0b1120);
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      box-shadow: 0 0 0 1px color-mix(in srgb, var(--nx-c1, #ffe600) 20%, transparent), 0 18px 50px rgba(0, 0, 0, 0.78);
    }
    html[data-nx-hud="on"][data-nx-bg="oled"] .nxvb-sheet,
    html[data-nx-hud="on"][data-nx-bg="oled-hc"] .nxvb-sheet,
    html[data-nx-hud="on"][data-nx-bg="oled"] .nxvb-float,
    html[data-nx-hud="on"][data-nx-bg="oled-hc"] .nxvb-float {
      background: #000000;
    }
    html[data-nx-hud="on"] .nxvb-head {
      background: #0b101b;
      border-bottom: 1px solid color-mix(in srgb, var(--nx-c1, #ffe600) 45%, #1e293b);
    }
    html[data-nx-hud="on"] .nxvb-slash { display: inline; color: var(--nx-c1, #ffe600); }
    html[data-nx-hud="on"] .nxvb-kicker { color: var(--nx-c2, #22d3ee); letter-spacing: 0.14em; }
    html[data-nx-hud="on"] .nxvb-title { text-transform: uppercase; letter-spacing: 0.04em; }
    html[data-nx-hud="on"] .nxvb-badge {
      border-radius: 2px;
      background: color-mix(in srgb, var(--nx-c1, #ffe600) 14%, #090d16);
      border-color: var(--nx-c1, #ffe600);
      color: var(--nx-c1, #ffe600);
    }
    html[data-nx-hud="on"] .nxvb-card {
      border-radius: 3px;
      background: #0c111d;
      border: 1px solid color-mix(in srgb, var(--nx-c2, #22d3ee) 28%, #1e293b);
      border-left: 3px solid var(--nx-c2, #22d3ee);
    }
    html[data-nx-hud="on"] .nxvb-stat {
      border-radius: 2px;
      background: #060911;
      border-color: color-mix(in srgb, var(--nx-c2, #22d3ee) 28%, #1e293b);
    }
    html[data-nx-hud="on"] .nxvb-stat-val { color: var(--nx-c1, #ffe600); }
    html[data-nx-hud="on"] .nxvb-chip,
    html[data-nx-hud="on"] .nxvb-icon-btn,
    html[data-nx-hud="on"] .nxvb-btn-primary,
    html[data-nx-hud="on"] .nxvb-btn-secondary,
    html[data-nx-hud="on"] .nxvb-btn-danger,
    html[data-nx-hud="on"] .nxvb-input,
    html[data-nx-hud="on"] .nxvb-plan-pill,
    html[data-nx-hud="on"] .nxvb-float-btn {
      border-radius: 2px;
    }
    html[data-nx-hud="on"] .nxvb-chip[data-active="true"],
    html[data-nx-hud="on"] .nxvb-btn-primary,
    html[data-nx-hud="on"] .nxvb-toggle[data-on="true"],
    html[data-nx-hud="on"] .nxvb-float-btn.primary {
      background: var(--nx-c1, #ffe600);
      border-color: var(--nx-c1, #ffe600);
      color: #05070b;
    }
    html[data-nx-hud="on"] .nxvb-btn-danger {
      border-color: var(--nx-c3, #ff2a85);
      color: var(--nx-c3, #ff2a85);
      background: color-mix(in srgb, var(--nx-c3, #ff2a85) 12%, #090c14);
    }
    html[data-nx-hud="on"] .nxvb-bar-track { border-radius: 1px; background: #121a2b; }
    html[data-nx-hud="on"] .nxvb-bar-fill {
      border-radius: 1px;
      background: var(--nx-c1, #ffe600);
    }
    html[data-nx-hud="on"] .nxvb-bar-fill.batch { background: var(--nx-c2, #22d3ee); }
    html[data-nx-hud="on"] .nxvb-plan-pill[data-st="active"] {
      border-color: var(--nx-c1, #ffe600);
      color: var(--nx-c1, #ffe600);
      background: color-mix(in srgb, var(--nx-c1, #ffe600) 14%, #090d16);
    }
    html[data-nx-hud="on"] .nxvb-plan-pill[data-st="done"] {
      border-color: var(--nx-c2, #22d3ee);
      color: var(--nx-c2, #22d3ee);
      background: color-mix(in srgb, var(--nx-c2, #22d3ee) 12%, #090d16);
    }
  `;
  document.head.appendChild(style);
}

function attachThemeObserver(): void {
  if (themeObserver || typeof MutationObserver === 'undefined') return;
  themeObserver = new MutationObserver(() => {
    scheduleRender(true);
  });
  themeObserver.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-nx-hud', 'data-nx-bg', 'data-nx-accent', 'data-nx-contrast'],
  });
}

function detachThemeObserver(): void {
  if (themeObserver && !document.getElementById(MODAL_ID) && !document.getElementById(BAR_ID)) {
    themeObserver.disconnect();
    themeObserver = null;
  }
}

function renderMinimizedBar(): void {
  if (phase === 'idle') {
    removeMinimizedBar();
    return;
  }
  injectStyles();
  attachThemeObserver();
  let bar = document.getElementById(BAR_ID);
  if (!bar) {
    bar = document.createElement('div');
    bar.id = BAR_ID;
    bar.className = 'nxvb-float';
    document.body.appendChild(bar);
  }
  const snap = getVideoBatchStatus();
  const pct = snap.totalBytes > 0 ? Math.min(100, Math.round((snap.processedBytes / snap.totalBytes) * 100)) : 0;
  let title = `Batch ${snap.batchIndex}/${snap.totalBatches} · ${pct}%`;
  let sub = `${formatGb(snap.processedBytes)} / ${formatGb(snap.totalBytes)} · ${snap.addedCount} added`;
  if (snap.phase === 'waiting-manual') {
    title = `Batch ${snap.batchIndex - 1}/${snap.totalBatches} done — Ready for next`;
  } else if (snap.phase === 'cooldown') {
    title = `Resting ${snap.cooldownLeftSec}s · Next: Batch ${snap.batchIndex}/${snap.totalBatches}`;
  } else if (snap.phase === 'paused') {
    title = `Paused · Batch ${snap.batchIndex}/${snap.totalBatches}`;
  } else if (snap.phase === 'done') {
    title = `Done · Added ${snap.addedCount} video${snap.addedCount === 1 ? '' : 's'}`;
    sub = `${formatGb(snap.totalBytes)}${snap.failedCount > 0 ? ` · ${snap.failedCount} failed` : ''}`;
  } else if (snap.phase === 'cancelled') {
    title = `Cancelled · ${snap.addedCount} added`;
  }

  let btnHtml = '';
  if (snap.phase === 'running' || snap.phase === 'cooldown') {
    btnHtml = `<button type="button" class="nxvb-float-btn" data-act="pause">Pause</button>`;
  } else if (snap.phase === 'waiting-manual' || snap.phase === 'paused') {
    btnHtml = `<button type="button" class="nxvb-float-btn primary" data-act="resume">${snap.phase === 'waiting-manual' ? 'Next' : 'Resume'}</button>`;
  } else {
    btnHtml = `<button type="button" class="nxvb-float-btn" data-act="clear">Dismiss</button>`;
  }

  bar.innerHTML = `
    <div class="nxvb-float-row">
      <div class="nxvb-float-info" data-act="expand">
        <div class="nxvb-float-title">${esc(title)}</div>
        <div class="nxvb-float-sub">${esc(sub)}</div>
      </div>
      ${btnHtml}
    </div>
    <div class="nxvb-bar-track sm">
      <div class="nxvb-bar-fill ${snap.phase === 'done' ? 'done' : ''}" style="width:${pct}%"></div>
    </div>
  `;

  bar.querySelector('[data-act="expand"]')?.addEventListener('click', () => {
    minimized = false;
    removeMinimizedBar();
    openVideoBatchModal();
  });
  bar.querySelector('[data-act="pause"]')?.addEventListener('click', () => pauseVideoBatch());
  bar.querySelector('[data-act="resume"]')?.addEventListener('click', () => resumeVideoBatch());
  bar.querySelector('[data-act="clear"]')?.addEventListener('click', () => clearVideoBatchSummary());
}

function removeMinimizedBar(): void {
  const bar = document.getElementById(BAR_ID);
  if (bar) bar.remove();
  detachThemeObserver();
}

function renderModalContent(): void {
  const root = document.getElementById(MODAL_ID);
  if (!root) return;
  const snap = getVideoBatchStatus();
  const batchLabel = prefs.batchSizeGb > 0 ? `${prefs.batchSizeGb} GB / batch` : 'All at once';
  const overallPct =
    snap.totalBytes > 0 ? Math.min(100, (snap.processedBytes / snap.totalBytes) * 100) : 0;
  const batchPct =
    snap.currentBatchBytes > 0
      ? Math.min(100, (snap.currentBatchProcessedBytes / snap.currentBatchBytes) * 100)
      : 0;
  const etaStr = formatEta(
    Math.max(0, snap.totalBytes - snap.processedBytes),
    snap.speedBytesPerSec,
  );
  const freeBytes = quotaInfo ? Math.max(0, quotaInfo.quota - quotaInfo.usage) : 0;
  const remainingBytes = Math.max(0, snap.totalBytes - snap.processedBytes);
  const quotaTight = quotaInfo !== null && remainingBytes > freeBytes && snap.phase !== 'done';

  let statusText = 'Pick 100+ videos or a whole folder to import safely per GB.';
  if (snap.phase === 'running') {
    statusText = `Importing batch ${snap.batchIndex} of ${snap.totalBatches}…`;
  } else if (snap.phase === 'cooldown') {
    statusText = `Giving your device a ${snap.cooldownLeftSec}s rest before batch ${snap.batchIndex}/${snap.totalBatches}…`;
  } else if (snap.phase === 'waiting-manual') {
    statusText = `Batch ${Math.max(1, snap.batchIndex - 1)}/${snap.totalBatches} saved! Tap Next Batch when ready.`;
  } else if (snap.phase === 'paused') {
    statusText = snap.quotaExceeded
      ? 'Paused because device/browser storage is full.'
      : `Paused at batch ${snap.batchIndex} of ${snap.totalBatches}.`;
  } else if (snap.phase === 'done') {
    statusText = `Done! ${snap.addedCount} file${snap.addedCount === 1 ? '' : 's'} added to your Videos library.`;
  } else if (snap.phase === 'cancelled') {
    statusText = `Cancelled. ${snap.addedCount} file${snap.addedCount === 1 ? '' : 's'} were already saved.`;
  }

  const sizeChips = BATCH_SIZE_OPTIONS.map(
    (opt) =>
      `<button type="button" class="nxvb-chip" data-size="${opt.value}" data-active="${prefs.batchSizeGb === opt.value}">${esc(opt.label)}</button>`,
  ).join('');

  const pauseChips = PAUSE_MODE_OPTIONS.map(
    (opt) =>
      `<button type="button" class="nxvb-chip" data-pause="${opt.value}" data-active="${prefs.pauseMode === opt.value}">${esc(opt.label)}</button>`,
  ).join('');

  const planHtml =
    batches.length > 0
      ? `<div class="nxvb-plan">${batches
          .slice(0, 80)
          .map(
            (g) =>
              `<div class="nxvb-plan-pill" data-st="${g.status}">B${g.index + 1}: ${formatBytesShort(g.totalBytes)} (${g.files.length})</div>`,
          )
          .join('')}${batches.length > 80 ? `<div class="nxvb-plan-pill">+${batches.length - 80} more</div>` : ''}</div>`
      : '';

  const failHtml =
    failedList.length > 0
      ? `<div class="nxvb-fail-box">${failedList
          .map(
            (f) =>
              `<div>${esc(f.name)} (${formatBytesShort(f.size)}) — ${esc(f.reason)}</div>`,
          )
          .join('')}</div>`
      : '';

  const progressSection =
    batches.length > 0 || snap.phase !== 'idle'
      ? `
        <div class="nxvb-card">
          <div class="nxvb-row-label">
            <span><span class="nxvb-slash">// </span>Overall Progress</span>
            <span>${formatGb(snap.processedBytes)} / ${formatGb(snap.totalBytes)} (${Math.round(overallPct)}%)</span>
          </div>
          <div class="nxvb-bar-track">
            <div class="nxvb-bar-fill ${snap.phase === 'done' ? 'done' : snap.quotaExceeded ? 'warn' : ''}" style="width:${overallPct.toFixed(1)}%"></div>
          </div>
          ${
            snap.phase === 'running' || snap.phase === 'paused' || snap.phase === 'cooldown' || snap.phase === 'waiting-manual'
              ? `
            <div class="nxvb-row-label">
              <span>Batch ${snap.batchIndex} of ${snap.totalBatches}</span>
              <span>${formatBytesShort(snap.currentBatchProcessedBytes)} / ${formatBytesShort(snap.currentBatchBytes)}</span>
            </div>
            <div class="nxvb-bar-track sm">
              <div class="nxvb-bar-fill batch" style="width:${batchPct.toFixed(1)}%"></div>
            </div>
          `
              : ''
          }
          <div class="nxvb-cur-file">${esc(currentFileName || statusText)}</div>
          <div class="nxvb-stats-grid">
            <div class="nxvb-stat"><div class="nxvb-stat-val">${snap.addedCount}</div><div class="nxvb-stat-lbl">Added</div></div>
            <div class="nxvb-stat"><div class="nxvb-stat-val">${Math.max(0, snap.totalFiles - snap.processedFiles)}</div><div class="nxvb-stat-lbl">Queued</div></div>
            <div class="nxvb-stat"><div class="nxvb-stat-val">${snap.skippedCount}</div><div class="nxvb-stat-lbl">Skipped</div></div>
            <div class="nxvb-stat"><div class="nxvb-stat-val">${snap.failedCount}</div><div class="nxvb-stat-lbl">Failed</div></div>
          </div>
          ${
            snap.phase === 'running'
              ? `<div class="nxvb-row-label"><span>Speed: ${snap.speedBytesPerSec > 0 ? `${formatBytesShort(snap.speedBytesPerSec)}/s` : 'Starting…'}</span><span>ETA: ${esc(etaStr)}</span></div>`
              : ''
          }
          ${planHtml}
          ${failHtml}
          <div class="nxvb-actions">
            ${
              snap.phase === 'running'
                ? `<button type="button" class="nxvb-btn-secondary" data-act="pause">Pause</button>
                   <button type="button" class="nxvb-btn-secondary" data-act="minimize">Run in Background</button>
                   <button type="button" class="nxvb-btn-danger" data-act="cancel">Cancel</button>`
                : snap.phase === 'cooldown'
                  ? `<button type="button" class="nxvb-btn-primary" data-act="next">Start Next Batch Now</button>
                     <button type="button" class="nxvb-btn-secondary" data-act="pause">Pause</button>
                     <button type="button" class="nxvb-btn-danger" data-act="cancel">Cancel</button>`
                  : snap.phase === 'waiting-manual'
                    ? `<button type="button" class="nxvb-btn-primary" data-act="next">Next Batch (${formatBytesShort(batches[activeBatchIdx]?.totalBytes || 0)})</button>
                       <button type="button" class="nxvb-btn-secondary" data-act="minimize">Minimize</button>
                       <button type="button" class="nxvb-btn-danger" data-act="cancel">Cancel</button>`
                    : snap.phase === 'paused'
                      ? `<button type="button" class="nxvb-btn-primary" data-act="resume">Resume Import</button>
                         <button type="button" class="nxvb-btn-danger" data-act="cancel">Cancel</button>`
                      : `<button type="button" class="nxvb-btn-primary" data-act="clear">Clear Summary</button>
                         <button type="button" class="nxvb-btn-secondary" data-act="close">Done</button>`
            }
          </div>
        </div>
      `
      : '';

  const quotaHtml = quotaInfo
    ? `<div class="nxvb-quota">
        <div>Storage space: <strong>${formatGb(freeBytes)}</strong> free (${formatGb(quotaInfo.usage)} / ${formatGb(quotaInfo.quota)} used)</div>
        ${quotaTight ? `<div class="nxvb-quota-warn">Heads up: selected videos need ${formatGb(remainingBytes)}, which is more than your estimated free browser space.</div>` : ''}
      </div>`
    : '';

  root.innerHTML = `
    <div class="nxvb-sheet" role="dialog" aria-modal="true" aria-label="Batch Video Import">
      <div class="nxvb-head">
        <div class="nxvb-head-left">
          <div class="nxvb-kicker"><span class="nxvb-slash">// </span><span>FAST LIBRARY IMPORTER</span></div>
          <div class="nxvb-title">
            <span>Batch Video Import</span>
            <span class="nxvb-badge">${esc(batchLabel)}</span>
          </div>
        </div>
        <div class="nxvb-head-btns">
          ${
            snap.phase !== 'idle'
              ? `<button type="button" class="nxvb-icon-btn" data-act="minimize" title="Minimize" aria-label="Minimize">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M5 12h14"/></svg>
                </button>`
              : ''
          }
          <button type="button" class="nxvb-icon-btn" data-act="close" title="Close" aria-label="Close">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>
          </button>
        </div>
      </div>
      <div class="nxvb-body">
        ${progressSection}
        <div class="nxvb-pick-row">
          <button type="button" class="nxvb-btn-primary" data-act="pick-files">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>
            <span>Pick Videos (100+)</span>
          </button>
          <button type="button" class="nxvb-btn-secondary" data-act="pick-folder">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>
            <span>Pick Folder</span>
          </button>
        </div>
        ${quotaHtml}
        <div class="nxvb-card">
          <div class="nxvb-row-label">
            <span><span class="nxvb-slash">// </span>Upload Size Per Batch</span>
            <span>Default: 1 GB</span>
          </div>
          <div class="nxvb-chips">${sizeChips}</div>

          <div class="nxvb-row-label">
            <span><span class="nxvb-slash">// </span>Between Batches</span>
            <span>${prefs.pauseMode === 'manual' ? 'You tap Next' : prefs.pauseMode === 'auto-0s' ? 'Fastest' : 'Low-RAM rest'}</span>
          </div>
          <div class="nxvb-chips">${pauseChips}</div>

          <div class="nxvb-row-label">
            <span><span class="nxvb-slash">// </span>Optional Folder Name</span>
          </div>
          <input class="nxvb-input" data-field="folder" type="text" placeholder="e.g. Movies (leave blank for default)" value="${esc(prefs.targetFolder)}" />

          <div class="nxvb-toggle-row">
            <span>Skip duplicates (same name &amp; size)</span>
            <button type="button" class="nxvb-toggle" data-act="toggle-dedupe" data-on="${prefs.skipDuplicates}" aria-label="Skip duplicates"></button>
          </div>
        </div>
        <div class="nxvb-note">
          Videos are saved one by one in small 4 MB stream chunks with zero RAM copying so even 30–36 GB won't freeze the player. Each completed batch appears immediately in your Videos tab.
        </div>
      </div>
    </div>
  `;

  root.querySelector('[data-act="pick-files"]')?.addEventListener('click', () => openFilePicker(false));
  root.querySelector('[data-act="pick-folder"]')?.addEventListener('click', () => openFilePicker(true));
  root.querySelector('[data-act="pause"]')?.addEventListener('click', () => pauseVideoBatch());
  root.querySelector('[data-act="resume"]')?.addEventListener('click', () => resumeVideoBatch());
  root.querySelector('[data-act="next"]')?.addEventListener('click', () => resumeVideoBatch());
  root.querySelector('[data-act="cancel"]')?.addEventListener('click', () => cancelVideoBatch());
  root.querySelector('[data-act="clear"]')?.addEventListener('click', () => clearVideoBatchSummary());
  root.querySelector('[data-act="minimize"]')?.addEventListener('click', () => {
    minimized = true;
    closeVideoBatchModal(true);
    renderMinimizedBar();
  });
  root.querySelector('[data-act="close"]')?.addEventListener('click', () => {
    const busy =
      phase === 'running' ||
      phase === 'cooldown' ||
      phase === 'waiting-manual' ||
      phase === 'paused';
    if (busy) {
      minimized = true;
      closeVideoBatchModal(true);
      renderMinimizedBar();
    } else {
      closeVideoBatchModal(false);
    }
  });
  root.querySelector('[data-act="toggle-dedupe"]')?.addEventListener('click', () => {
    saveBatchPrefs({ skipDuplicates: !prefs.skipDuplicates });
  });
  root.querySelector('[data-field="folder"]')?.addEventListener('change', (ev) => {
    const val = (ev.target as HTMLInputElement).value.trim();
    saveBatchPrefs({ targetFolder: val });
    targetFolderActive = val;
  });
  root.querySelectorAll('[data-size]').forEach((el) => {
    el.addEventListener('click', () => {
      const val = Number((el as HTMLElement).dataset.size);
      saveBatchPrefs({ batchSizeGb: val });
      rebatchRemaining(val);
    });
  });
  root.querySelectorAll('[data-pause]').forEach((el) => {
    el.addEventListener('click', () => {
      const val = (el as HTMLElement).dataset.pause as BatchPauseMode;
      saveBatchPrefs({ pauseMode: val });
    });
  });
}

export function openVideoBatchModal(): void {
  injectStyles();
  attachThemeObserver();
  minimized = false;
  removeMinimizedBar();
  let root = document.getElementById(MODAL_ID);
  if (!root) {
    root = document.createElement('div');
    root.id = MODAL_ID;
    root.className = 'nxvb-overlay';
    root.addEventListener('click', (ev) => {
      if (ev.target === root) {
        const busy =
          phase === 'running' ||
          phase === 'cooldown' ||
          phase === 'waiting-manual' ||
          phase === 'paused';
        if (busy) {
          minimized = true;
          closeVideoBatchModal(true);
          renderMinimizedBar();
        } else {
          closeVideoBatchModal(false);
        }
      }
    });
    document.body.appendChild(root);
  }
  void refreshStorageQuota();
  renderModalContent();
}

export function closeVideoBatchModal(keepBar = false): void {
  const root = document.getElementById(MODAL_ID);
  if (root) root.remove();
  if (!keepBar && phase === 'idle') {
    removeMinimizedBar();
  }
  detachThemeObserver();
}

export function hasOpenVideoBatchModal(): boolean {
  return !!document.getElementById(MODAL_ID);
}

export function minimizeOrCloseVideoBatchModal(): void {
  const busy =
    phase === 'running' ||
    phase === 'cooldown' ||
    phase === 'waiting-manual' ||
    phase === 'paused';
  if (busy) {
    minimized = true;
    closeVideoBatchModal(true);
    renderMinimizedBar();
  } else {
    closeVideoBatchModal(false);
  }
}
