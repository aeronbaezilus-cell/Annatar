/**
 * Audio Trimmer / Ringtone & Alarm Cutter for NEXUS #1
 * Cut any song in the library (or pick a local file) cleanly offline,
 * preview the exact slice, export as MP3 (via bundled FFmpeg) or fast WAV,
 * save straight into the Songs Library / Device Downloads, or assign directly to Music Alarms.
 * Zero backdrop-filter, zero window.alert/confirm.
 */

import { saveBlobToDevice } from './nexusMediaSaver';

export interface TrimmerEntryLike {
  id: string;
  name: string;
  folderPath?: string;
  size: number;
  mimeType?: string;
  nativeUrl?: string;
  file?: File;
  durationSec?: number;
}

export interface AudioTrimmerDeps {
  getAudioEntries: () => TrimmerEntryLike[];
  getTrackMetaMap: () => Record<string, { title?: string; artist?: string; duration?: number }>;
  getCurrentTrackId: () => string | null;
  getActiveAbRange?: () => { trackId: string | null; aSec: number | null; bSec: number | null };
  pauseMainPlayback?: () => void;
  uploadToFolder: (folder: string, files: FileList, opts?: { allowVideos?: boolean }) => void;
  addToAlarmQueue: (trackIds: string[]) => void;
  openAlarmModal?: () => void;
  showToast: (msg: string) => void;
}

const MODAL_ID = 'nexus-audio-trimmer-modal';
const STYLE_ID = 'nexus-audio-trimmer-styles';

let deps: AudioTrimmerDeps | null = null;

export function setAudioTrimmerDeps(d: AudioTrimmerDeps): void {
  deps = d;
}

function fmtSec(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00.0';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  const d = Math.floor((sec - Math.floor(sec)) * 10);
  return `${m}:${s < 10 ? `0${s}` : s}.${d}`;
}

function sanitizeName(name: string): string {
  return name.replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9._ -]+/g, '_').trim().slice(0, 48) || 'clip';
}

function injectStyles(): void {
  if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return;
  const st = document.createElement('style');
  st.id = STYLE_ID;
  st.textContent = `
    .nxat-backdrop {
      position: fixed;
      inset: 0;
      z-index: 108;
      background: rgba(5, 6, 10, 0.9);
      display: flex;
      align-items: flex-end;
      justify-content: center;
      padding: 0;
      box-sizing: border-box;
      font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      color: #f4f4f5;
    }
    @media (min-width: 640px) {
      .nxat-backdrop { align-items: center; padding: 16px; }
      .nxat-modal { border-radius: 22px !important; max-height: min(90dvh, 760px) !important; }
    }
    .nxat-modal {
      width: 100%;
      max-width: 540px;
      max-height: 92dvh;
      display: flex;
      flex-direction: column;
      background: #10131c;
      border: 1px solid #2b3144;
      border-radius: 22px 22px 0 0;
      overflow: hidden;
      box-sizing: border-box;
    }
    .nxat-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 14px 16px;
      border-bottom: 1px solid #202536;
      flex-shrink: 0;
    }
    .nxat-title { font-size: 16px; font-weight: 700; color: #fff; }
    .nxat-sub { font-size: 11.5px; color: #9ca3af; margin-top: 2px; }
    .nxat-close {
      width: 36px; height: 36px; border-radius: 9999px;
      border: 1px solid #2f3444; background: #191d28; color: #e4e4e7;
      cursor: pointer; display: inline-flex; align-items: center; justify-content: center;
      flex-shrink: 0;
    }
    .nxat-body {
      flex: 1; overflow-y: auto; padding: 14px 16px 20px;
      display: flex; flex-direction: column; gap: 13px;
    }
    .nxat-card {
      border-radius: 14px;
      border: 1px solid #242938;
      background: #151924;
      padding: 12px 13px;
      display: flex;
      flex-direction: column;
      gap: 10px;
    }
    .nxat-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      flex-wrap: wrap;
    }
    .nxat-btn {
      min-height: 38px;
      padding: 7px 12px;
      border-radius: 10px;
      border: 1px solid #30364a;
      background: #1b202d;
      color: #f4f4f5;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
      touch-action: manipulation;
    }
    .nxat-btn:disabled { opacity: 0.45; cursor: not-allowed; }
    .nxat-btn.pri { background: #4c1d95; border-color: #8b5cf6; color: #f5f3ff; }
    .nxat-btn.sky { background: #0c354c; border-color: #38bdf8; color: #e0f2fe; }
    .nxat-btn.amber { background: #422006; border-color: #f59e0b; color: #fef3c7; }
    .nxat-btn.emerald { background: #064e3b; border-color: #10b981; color: #d1fae5; }
    .nxat-wave {
      width: 100%;
      height: 76px;
      border-radius: 10px;
      background: #0b0e15;
      border: 1px solid #232838;
      display: block;
    }
    .nxat-range {
      width: 100%;
      accent-color: #a78bfa;
      height: 28px;
      cursor: pointer;
    }
    .nxat-nudge {
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: 6px;
    }
    .nxat-inp {
      width: 100%;
      box-sizing: border-box;
      height: 38px;
      border-radius: 10px;
      border: 1px solid #2f3548;
      background: #0d1017;
      color: #fafafa;
      padding: 0 11px;
      font-size: 13px;
      outline: none;
    }
    .nxat-pick-list {
      max-height: 240px;
      overflow-y: auto;
      display: flex;
      flex-direction: column;
      gap: 5px;
    }
    .nxat-pick-item {
      width: 100%;
      text-align: left;
      padding: 8px 10px;
      border-radius: 10px;
      border: 1px solid #242938;
      background: #171b26;
      color: #f4f4f5;
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      font-size: 12.5px;
    }
    .nxat-pick-item.active {
      border-color: #8b5cf6;
      background: #23193e;
    }
    html[data-nx-bg="oled"] .nxat-modal,
    html[data-nx-bg="oled-hc"] .nxat-modal,
    html[data-nx-bg="oled"] .nxat-card,
    html[data-nx-bg="oled-hc"] .nxat-card,
    html[data-nx-bg="oled"] .nxat-pick-item,
    html[data-nx-bg="oled-hc"] .nxat-pick-item {
      background: #000000 !important;
      border-color: #27272a !important;
    }
  `;
  document.head.appendChild(st);
}

async function resolveAudioFile(entry: TrimmerEntryLike): Promise<File | null> {
  try {
    const bridge = (window as unknown as {
      __KURODECK_VIDEO_BRIDGE__?: { getFile?: (e: TrimmerEntryLike) => Promise<File | Blob | null> };
    }).__KURODECK_VIDEO_BRIDGE__;
    if (bridge?.getFile) {
      const f = await bridge.getFile(entry);
      if (f instanceof File) return f;
      if (f instanceof Blob) return new File([f], entry.name, { type: entry.mimeType || 'audio/mpeg' });
    }
  } catch {
    // fallback below
  }
  if (entry.file instanceof File) return entry.file;
  if (entry.nativeUrl) {
    try {
      const resp = await fetch(entry.nativeUrl);
      const blob = await resp.blob();
      return new File([blob], entry.name, { type: entry.mimeType || blob.type || 'audio/mpeg' });
    } catch {
      // ignore
    }
  }
  return null;
}

function readDurationFromBlob(blob: Blob): Promise<number> {
  return new Promise((resolve) => {
    const el = document.createElement('audio');
    const url = URL.createObjectURL(blob);
    let done = false;
    const finish = (dur: number) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      el.removeAttribute('src');
      URL.revokeObjectURL(url);
      resolve(Number.isFinite(dur) && dur > 0 ? dur : 0);
    };
    const timer = window.setTimeout(() => finish(0), 6000);
    el.preload = 'metadata';
    el.onloadedmetadata = () => finish(el.duration);
    el.onerror = () => finish(0);
    el.src = url;
  });
}

function encodeAudioBufferToWavBlob(buffer: AudioBuffer, startSec: number, endSec: number): Blob {
  const sr = buffer.sampleRate;
  const startSample = Math.max(0, Math.floor(startSec * sr));
  const endSample = Math.min(buffer.length, Math.max(startSample + 1, Math.floor(endSec * sr)));
  const numSamples = endSample - startSample;
  const numChannels = Math.min(2, buffer.numberOfChannels || 1);
  const bytesPerSample = 2;
  const blockAlign = numChannels * bytesPerSample;
  const dataSize = numSamples * blockAlign;

  const ab = new ArrayBuffer(44 + dataSize);
  const view = new DataView(ab);
  const writeStr = (off: number, str: string) => {
    for (let i = 0; i < str.length; i++) view.setUint8(off + i, str.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sr, true);
  view.setUint32(28, sr * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  const channels: Float32Array[] = [];
  for (let c = 0; c < numChannels; c++) {
    channels.push(buffer.getChannelData(c));
  }

  let offset = 44;
  for (let i = 0; i < numSamples; i++) {
    for (let c = 0; c < numChannels; c++) {
      const sample = Math.max(-1, Math.min(1, channels[c][startSample + i] || 0));
      view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
      offset += 2;
    }
  }
  return new Blob([ab], { type: 'audio/wav' });
}

async function computePeaksFromFile(file: File, barCount: number): Promise<{ peaks: number[]; decoded: AudioBuffer | null }> {
  const fallbackPeaks = () => {
    const out: number[] = [];
    for (let i = 0; i < barCount; i++) {
      out.push(0.28 + 0.58 * Math.abs(Math.sin(i * 0.43 + file.size * 0.01)));
    }
    return { peaks: out, decoded: null };
  };

  if (file.size > 40 * 1024 * 1024) {
    return fallbackPeaks();
  }
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return fallbackPeaks();

  let ctx: AudioContext | null = null;
  try {
    ctx = new AudioCtx();
    const arr = await file.arrayBuffer();
    const buf = await ctx.decodeAudioData(arr.slice(0));
    const data = buf.getChannelData(0);
    const step = Math.max(1, Math.floor(data.length / barCount));
    const peaks: number[] = [];
    for (let i = 0; i < barCount; i++) {
      const start = i * step;
      let peak = 0;
      const stride = Math.max(1, Math.floor(step / 12));
      for (let j = 0; j < step && start + j < data.length; j += stride) {
        const v = Math.abs(data[start + j]);
        if (v > peak) peak = v;
      }
      peaks.push(Math.max(0.08, Math.min(1, peak)));
    }
    return { peaks, decoded: buf };
  } catch {
    return fallbackPeaks();
  } finally {
    if (ctx) {
      try { await ctx.close(); } catch { /* ignore */ }
    }
  }
}

async function trimAudioBlob(opts: {
  file: File;
  startSec: number;
  endSec: number;
  format: 'mp3' | 'wav';
  decodedCache: AudioBuffer | null;
  onStatus: (msg: string) => void;
}): Promise<{ blob: Blob; ext: 'mp3' | 'wav' }> {
  const { file, startSec, endSec, format, onStatus } = opts;
  const dur = Math.max(0.5, endSec - startSec);

  if (format === 'mp3') {
    try {
      const bridge = (window as unknown as {
        __KURODECK_VIDEO_BRIDGE__?: { getFFmpeg?: () => Promise<any>; workerFs?: string };
      }).__KURODECK_VIDEO_BRIDGE__;
      if (bridge?.getFFmpeg) {
        onStatus('Loading offline MP3 encoder…');
        const ff = await bridge.getFFmpeg();
        const extIn = (file.name.split('.').pop() || 'mp3').toLowerCase().replace(/[^a-z0-9]/g, '') || 'mp3';
        const inName = `trim_in.${extIn}`;
        const outName = `trim_out.mp3`;
        const bytes = new Uint8Array(await file.arrayBuffer());
        await ff.writeFile(inName, bytes);
        onStatus('Trimming MP3 clip…');
        const code = await ff.exec([
          '-y',
          '-ss', startSec.toFixed(2),
          '-t', dur.toFixed(2),
          '-i', inName,
          '-vn',
          '-acodec', 'libmp3lame',
          '-b:a', '192k',
          outName,
        ]);
        try { await ff.deleteFile(inName); } catch { /* ignore */ }
        if (code === 0) {
          const outData = await ff.readFile(outName);
          try { await ff.deleteFile(outName); } catch { /* ignore */ }
          const blob = new Blob([outData], { type: 'audio/mpeg' });
          if (blob.size > 256) {
            return { blob, ext: 'mp3' };
          }
        }
        try { await ff.deleteFile(outName); } catch { /* ignore */ }
      }
    } catch {
      // Fall back cleanly to WAV PCM below
    }
  }

  onStatus('Encoding crisp WAV slice…');
  let buffer = opts.decodedCache;
  if (!buffer) {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) throw new Error('Audio decoding is unavailable on this browser.');
    const ctx = new AudioCtx();
    try {
      const arr = await file.arrayBuffer();
      buffer = await ctx.decodeAudioData(arr.slice(0));
    } finally {
      try { await ctx.close(); } catch { /* ignore */ }
    }
  }
  const blob = encodeAudioBufferToWavBlob(buffer, startSec, endSec);
  return { blob, ext: 'wav' };
}

export function closeAudioTrimmerModal(): void {
  document.getElementById(MODAL_ID)?.remove();
}

export function openAudioTrimmerModal(opts?: {
  trackId?: string;
  startSec?: number;
  endSec?: number;
}): void {
  if (typeof document === 'undefined') return;
  closeAudioTrimmerModal();
  injectStyles();

  const entries = deps?.getAudioEntries() || [];
  const metaMap = deps?.getTrackMetaMap() || {};
  const ab = deps?.getActiveAbRange?.();

  let selectedEntry: TrimmerEntryLike | null =
    (opts?.trackId && entries.find((e) => e.id === opts.trackId)) ||
    (deps?.getCurrentTrackId() && entries.find((e) => e.id === deps?.getCurrentTrackId())) ||
    entries[0] ||
    null;

  let loadedFile: File | null = null;
  let durationSec = 0;
  let startSec = opts?.startSec ?? 0;
  let endSec = opts?.endSec ?? 30;
  let peaks: number[] = [];
  let decodedBuffer: AudioBuffer | null = null;
  let format: 'mp3' | 'wav' = 'mp3';
  let statusMsg = '';
  let busy = false;
  let pickerOpen = false;
  let pickerQuery = '';
  let previewAudio: HTMLAudioElement | null = null;
  let previewUrl: string | null = null;
  let previewTimer: number | null = null;
  let previewPos = -1;
  let isPreviewing = false;

  const stopPreview = () => {
    if (previewTimer !== null) {
      clearInterval(previewTimer);
      previewTimer = null;
    }
    if (previewAudio) {
      try {
        previewAudio.pause();
        previewAudio.removeAttribute('src');
      } catch {
        // ignore
      }
      previewAudio = null;
    }
    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
      previewUrl = null;
    }
    previewPos = -1;
    isPreviewing = false;
  };

  const backdrop = document.createElement('div');
  backdrop.id = MODAL_ID;
  backdrop.className = 'nxat-backdrop';

  const cleanupAndClose = () => {
    stopPreview();
    closeAudioTrimmerModal();
  };

  backdrop.addEventListener('click', (ev) => {
    if (ev.target === backdrop && !busy) cleanupAndClose();
  });

  const modal = document.createElement('div');
  modal.className = 'nxat-modal';
  backdrop.appendChild(modal);

  const drawWaveform = () => {
    const canvas = modal.querySelector('[data-at-wave]') as HTMLCanvasElement | null;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    const bars = peaks.length || 64;
    const barW = w / bars;
    const dur = Math.max(1, durationSec);
    const startFrac = startSec / dur;
    const endFrac = endSec / dur;
    const playFrac = previewPos >= 0 ? previewPos / dur : -1;

    for (let i = 0; i < bars; i++) {
      const f = i / bars;
      const amp = peaks[i] ?? 0.35;
      const bh = Math.max(4, amp * (h - 14));
      const y = (h - bh) / 2;
      const inRange = f >= startFrac && f <= endFrac;
      ctx.fillStyle = inRange ? '#a78bfa' : '#2a3044';
      ctx.fillRect(i * barW + 1, y, Math.max(1.5, barW - 2), bh);
    }

    // Start & End markers
    const sx = startFrac * w;
    const ex = endFrac * w;
    ctx.fillStyle = '#38bdf8';
    ctx.fillRect(sx, 0, 2, h);
    ctx.fillStyle = '#f59e0b';
    ctx.fillRect(Math.max(0, ex - 2), 0, 2, h);

    if (playFrac >= 0 && playFrac <= 1) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(playFrac * w, 0, 2, h);
    }
  };

  const loadSelectedTrack = async (entry: TrimmerEntryLike | null, customFile?: File) => {
    stopPreview();
    loadedFile = null;
    decodedBuffer = null;
    peaks = [];
    durationSec = 0;
    statusMsg = 'Loading audio file…';
    render();

    const file = customFile || (entry ? await resolveAudioFile(entry) : null);
    if (!file) {
      statusMsg = 'Could not read audio file — try picking a file from your device below.';
      render();
      return;
    }
    loadedFile = file;
    const metaDur = entry ? (metaMap[entry.id]?.duration || entry.durationSec || 0) : 0;
    const blobDur = metaDur > 0 ? metaDur : await readDurationFromBlob(file);
    const wave = await computePeaksFromFile(file, 72);
    peaks = wave.peaks;
    decodedBuffer = wave.decoded;
    durationSec = blobDur > 0 ? blobDur : (decodedBuffer?.duration || 30);

    if (opts?.startSec !== undefined && opts?.endSec !== undefined && entry?.id === opts.trackId) {
      startSec = Math.max(0, Math.min(durationSec - 1, opts.startSec));
      endSec = Math.max(startSec + 0.5, Math.min(durationSec, opts.endSec));
    } else {
      startSec = 0;
      endSec = Math.min(durationSec, Math.max(5, Math.min(30, durationSec)));
    }
    statusMsg = '';
    render();
  };

  const runExport = async (mode: 'alarm' | 'library' | 'download') => {
    if (!loadedFile || busy) return;
    if (endSec <= startSec + 0.4) {
      deps?.showToast('Clip must be at least 0.5 seconds long');
      return;
    }
    stopPreview();
    busy = true;
    statusMsg = 'Preparing clip…';
    render();

    try {
      const nameInp = modal.querySelector('[data-at-name]') as HTMLInputElement | null;
      const baseTitle = sanitizeName(nameInp?.value || loadedFile.name);
      const { blob, ext } = await trimAudioBlob({
        file: loadedFile,
        startSec,
        endSec,
        format,
        decodedCache: decodedBuffer,
        onStatus: (m) => {
          statusMsg = m;
          const stEl = modal.querySelector('[data-at-status]');
          if (stEl) stEl.textContent = m;
        },
      });
      const outName = `${baseTitle}_clip.${ext}`;
      const outFile = new File([blob], outName, { type: ext === 'mp3' ? 'audio/mpeg' : 'audio/wav' });

      if (mode === 'download') {
        const res = await saveBlobToDevice(blob, outName, {
          target: 'music',
          subfolder: 'NEXUS/Clips',
          mimeType: ext === 'mp3' ? 'audio/mpeg' : 'audio/wav',
        });
        statusMsg = res.ok
          ? (res.nativeSaved ? `Saved ${outName} (${res.locationLabel})` : `Download triggered: ${outName}`)
          : (res.error || 'Download cancelled');
        deps?.showToast(res.ok ? `Saved "${outName}" (${Math.round(blob.size / 1024)} KB)` : (res.error || 'Export cancelled'));
      } else {
        const dt = new DataTransfer();
        dt.items.add(outFile);
        const targetFolder = mode === 'alarm' ? 'Alarms & Clips' : 'Trimmed Audio';
        deps?.uploadToFolder(targetFolder, dt.files, { allowVideos: false });

        if (mode === 'alarm') {
          statusMsg = `Imported "${outName}" — linking to Music Alarms…`;
          let attempts = 0;
          const poll = window.setInterval(() => {
            attempts++;
            const list = deps?.getAudioEntries() || [];
            const found = list.find((e) => e.name === outName && Math.abs(e.size - outFile.size) < 32);
            if (found) {
              clearInterval(poll);
              deps?.addToAlarmQueue([found.id]);
              deps?.showToast(`Clip "${outName}" added to Library & Music Alarms!`);
              busy = false;
              cleanupAndClose();
              deps?.openAlarmModal?.();
            } else if (attempts >= 20) {
              clearInterval(poll);
              deps?.showToast(`Clip "${outName}" added to "${targetFolder}" folder`);
              busy = false;
              cleanupAndClose();
            }
          }, 250);
          return;
        } else {
          statusMsg = `Saved "${outName}" into Trimmed Audio folder`;
          deps?.showToast(`Saved "${outName}" to Songs Library!`);
        }
      }
    } catch (err) {
      statusMsg = err instanceof Error ? err.message : 'Failed to trim audio';
      deps?.showToast(statusMsg);
    } finally {
      busy = false;
      render();
    }
  };

  const render = () => {
    const titleStr = selectedEntry
      ? (metaMap[selectedEntry.id]?.title || selectedEntry.name.replace(/\.[^.]+$/, ''))
      : loadedFile
        ? loadedFile.name.replace(/\.[^.]+$/, '')
        : 'No song selected';
    const clipLen = Math.max(0, endSec - startSec);
    const hasAb = Boolean(ab && ab.aSec !== null && ab.bSec !== null && ab.bSec > ab.aSec + 0.3);

    modal.innerHTML = `
      <div class="nxat-head">
        <div>
          <div class="nxat-title">Audio Trimmer &amp; Alarm Cutter</div>
          <div class="nxat-sub">Cut ringtones, alarm clips &amp; highlights offline</div>
        </div>
        <button type="button" class="nxat-close" data-at-close aria-label="Close" ${busy ? 'disabled' : ''}>✕</button>
      </div>
      <div class="nxat-body">
        <div class="nxat-card">
          <div class="nxat-row">
            <div style="min-width:0;flex:1;">
              <div style="font-size:11px;color:#8f96aa;text-transform:uppercase;letter-spacing:0.06em;">Source Song</div>
              <div style="font-size:13.5px;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${titleStr.replace(/</g, '&lt;')}</div>
            </div>
            <div style="display:flex;gap:6px;">
              <button type="button" class="nxat-btn" data-at-pick-lib ${busy ? 'disabled' : ''}>Library (${entries.length})</button>
              <button type="button" class="nxat-btn" data-at-pick-file ${busy ? 'disabled' : ''}>Device File</button>
            </div>
          </div>

          ${
            pickerOpen
              ? `
            <div style="display:flex;flex-direction:column;gap:6px;padding-top:6px;border-top:1px solid #232838;">
              <input type="search" class="nxat-inp" placeholder="Search library songs…" value="${pickerQuery.replace(/"/g, '&quot;')}" data-at-search />
              <div class="nxat-pick-list" data-at-list>
                ${entries
                  .filter((e) => {
                    if (!pickerQuery.trim()) return true;
                    const q = pickerQuery.trim().toLowerCase();
                    const m = metaMap[e.id];
                    return (`${e.name} ${m?.title || ''} ${m?.artist || ''}`).toLowerCase().includes(q);
                  })
                  .slice(0, 60)
                  .map((e) => {
                    const nm = metaMap[e.id]?.title || e.name.replace(/\.[^.]+$/, '');
                    const d = metaMap[e.id]?.duration || e.durationSec || 0;
                    const act = selectedEntry?.id === e.id;
                    return `<button type="button" class="nxat-pick-item ${act ? 'active' : ''}" data-at-song="${e.id}"><span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${nm.replace(/</g, '&lt;')}</span><span style="font-family:monospace;font-size:11px;color:#9ca3af;flex-shrink:0;">${d > 0 ? fmtSec(d) : ''}</span></button>`;
                  })
                  .join('') || '<p style="font-size:12px;color:#8e95a8;padding:10px 4px;">No matching songs.</p>'}
              </div>
            </div>
          `
              : ''
          }
        </div>

        <div class="nxat-card">
          <canvas class="nxat-wave" width="460" height="76" data-at-wave></canvas>

          <div class="nxat-row" style="font-family:monospace;font-size:12px;">
            <span style="color:#38bdf8;">Start: <strong data-at-s-lbl>${fmtSec(startSec)}</strong></span>
            <span style="color:#c4b5fd;">Clip: <strong data-at-c-lbl>${fmtSec(clipLen)}</strong></span>
            <span style="color:#fbbf24;">End: <strong data-at-e-lbl>${fmtSec(endSec)}</strong></span>
          </div>

          <div>
            <div style="font-size:11px;color:#9ca3af;margin-bottom:2px;">Start Point</div>
            <input type="range" class="nxat-range" min="0" max="${Math.max(1, durationSec)}" step="0.1" value="${startSec}" data-at-start ${!loadedFile || busy ? 'disabled' : ''} />
            <div class="nxat-nudge">
              <button type="button" class="nxat-btn" data-at-ns="-2">-2s</button>
              <button type="button" class="nxat-btn" data-at-ns="-0.5">-0.5s</button>
              <button type="button" class="nxat-btn" data-at-ns="0.5">+0.5s</button>
              <button type="button" class="nxat-btn" data-at-ns="2">+2s</button>
            </div>
          </div>

          <div>
            <div style="font-size:11px;color:#9ca3af;margin-bottom:2px;">End Point</div>
            <input type="range" class="nxat-range" min="0.5" max="${Math.max(1, durationSec)}" step="0.1" value="${endSec}" data-at-end ${!loadedFile || busy ? 'disabled' : ''} />
            <div class="nxat-nudge">
              <button type="button" class="nxat-btn" data-at-ne="-2">-2s</button>
              <button type="button" class="nxat-btn" data-at-ne="-0.5">-0.5s</button>
              <button type="button" class="nxat-btn" data-at-ne="0.5">+0.5s</button>
              <button type="button" class="nxat-btn" data-at-ne="2">+2s</button>
            </div>
          </div>

          <div class="nxat-row">
            <button type="button" class="nxat-btn sky" data-at-preview ${!loadedFile || busy ? 'disabled' : ''}>${isPreviewing ? '■ Stop Preview' : '▶ Preview Slice'}</button>
            ${hasAb ? `<button type="button" class="nxat-btn" data-at-use-ab ${busy ? 'disabled' : ''}>Use Active A–B Loop</button>` : ''}
            <button type="button" class="nxat-btn" data-at-fmt ${busy ? 'disabled' : ''}>Format: ${format.toUpperCase()}</button>
          </div>
        </div>

        <div class="nxat-card">
          <div style="font-size:12px;font-weight:700;">Clip Filename</div>
          <input type="text" class="nxat-inp" value="${sanitizeName(titleStr).replace(/"/g, '&quot;')}" data-at-name ${busy ? 'disabled' : ''} />
          ${statusMsg ? `<p style="font-size:12px;color:#38bdf8;margin:0;" data-at-status>${statusMsg.replace(/</g, '&lt;')}</p>` : '<p style="font-size:12px;color:#8f96aa;margin:0;" data-at-status>Ready to trim offline.</p>'}
          <button type="button" class="nxat-btn amber" data-at-save-alarm ${!loadedFile || busy ? 'disabled' : ''}>🔔 Save &amp; Add to Music Alarms</button>
          <div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;">
            <button type="button" class="nxat-btn pri" data-at-save-lib ${!loadedFile || busy ? 'disabled' : ''}>Save to Songs Library</button>
            <button type="button" class="nxat-btn emerald" data-at-save-dev ${!loadedFile || busy ? 'disabled' : ''}>Save to Device</button>
          </div>
        </div>
      </div>
    `;

    drawWaveform();

    modal.querySelector('[data-at-close]')?.addEventListener('click', () => !busy && cleanupAndClose());
    modal.querySelector('[data-at-pick-lib]')?.addEventListener('click', () => {
      pickerOpen = !pickerOpen;
      render();
    });
    modal.querySelector('[data-at-pick-file]')?.addEventListener('click', () => {
      const inp = document.createElement('input');
      inp.type = 'file';
      inp.accept = 'audio/*';
      inp.style.display = 'none';
      inp.addEventListener('change', () => {
        const f = inp.files?.[0];
        inp.remove();
        if (f) {
          selectedEntry = null;
          pickerOpen = false;
          void loadSelectedTrack(null, f);
        }
      });
      document.body.appendChild(inp);
      inp.click();
    });

    const srch = modal.querySelector('[data-at-search]') as HTMLInputElement | null;
    srch?.addEventListener('input', () => {
      pickerQuery = srch.value;
      const list = modal.querySelector('[data-at-list]');
      if (!list) return;
      const q = pickerQuery.trim().toLowerCase();
      const matched = entries.filter((e) => {
        if (!q) return true;
        const m = metaMap[e.id];
        return (`${e.name} ${m?.title || ''} ${m?.artist || ''}`).toLowerCase().includes(q);
      }).slice(0, 60);
      list.innerHTML = matched.map((e) => {
        const nm = metaMap[e.id]?.title || e.name.replace(/\.[^.]+$/, '');
        const d = metaMap[e.id]?.duration || e.durationSec || 0;
        const act = selectedEntry?.id === e.id;
        return `<button type="button" class="nxat-pick-item ${act ? 'active' : ''}" data-at-song="${e.id}"><span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${nm.replace(/</g, '&lt;')}</span><span style="font-family:monospace;font-size:11px;color:#9ca3af;flex-shrink:0;">${d > 0 ? fmtSec(d) : ''}</span></button>`;
      }).join('') || '<p style="font-size:12px;color:#8e95a8;padding:10px 4px;">No matching songs.</p>';
      list.querySelectorAll<HTMLButtonElement>('[data-at-song]').forEach((b) => {
        b.addEventListener('click', () => {
          const found = entries.find((x) => x.id === b.dataset.atSong);
          if (found) {
            selectedEntry = found;
            pickerOpen = false;
            void loadSelectedTrack(found);
          }
        });
      });
    });

    modal.querySelectorAll<HTMLButtonElement>('[data-at-song]').forEach((b) => {
      b.addEventListener('click', () => {
        const found = entries.find((x) => x.id === b.dataset.atSong);
        if (found) {
          selectedEntry = found;
          pickerOpen = false;
          void loadSelectedTrack(found);
        }
      });
    });

    const syncRangeLabels = () => {
      const sl = modal.querySelector('[data-at-s-lbl]');
      const el = modal.querySelector('[data-at-e-lbl]');
      const cl = modal.querySelector('[data-at-c-lbl]');
      if (sl) sl.textContent = fmtSec(startSec);
      if (el) el.textContent = fmtSec(endSec);
      if (cl) cl.textContent = fmtSec(Math.max(0, endSec - startSec));
      const sInp = modal.querySelector('[data-at-start]') as HTMLInputElement | null;
      const eInp = modal.querySelector('[data-at-end]') as HTMLInputElement | null;
      if (sInp) sInp.value = String(startSec);
      if (eInp) eInp.value = String(endSec);
      drawWaveform();
    };

    const sRange = modal.querySelector('[data-at-start]') as HTMLInputElement | null;
    sRange?.addEventListener('input', () => {
      startSec = Math.min(endSec - 0.5, Math.max(0, parseFloat(sRange.value) || 0));
      syncRangeLabels();
    });
    const eRange = modal.querySelector('[data-at-end]') as HTMLInputElement | null;
    eRange?.addEventListener('input', () => {
      endSec = Math.max(startSec + 0.5, Math.min(durationSec, parseFloat(eRange.value) || 1));
      syncRangeLabels();
    });

    modal.querySelectorAll<HTMLButtonElement>('[data-at-ns]').forEach((b) => {
      b.addEventListener('click', () => {
        const d = parseFloat(b.dataset.atNs || '0');
        startSec = Math.max(0, Math.min(endSec - 0.5, startSec + d));
        syncRangeLabels();
      });
    });
    modal.querySelectorAll<HTMLButtonElement>('[data-at-ne]').forEach((b) => {
      b.addEventListener('click', () => {
        const d = parseFloat(b.dataset.atNe || '0');
        endSec = Math.max(startSec + 0.5, Math.min(durationSec, endSec + d));
        syncRangeLabels();
      });
    });

    modal.querySelector('[data-at-use-ab]')?.addEventListener('click', () => {
      if (ab && ab.aSec !== null && ab.bSec !== null) {
        startSec = Math.max(0, Math.min(durationSec - 0.5, ab.aSec));
        endSec = Math.max(startSec + 0.5, Math.min(durationSec, ab.bSec));
        syncRangeLabels();
        deps?.showToast('Applied active A–B loop points');
      }
    });

    modal.querySelector('[data-at-fmt]')?.addEventListener('click', () => {
      format = format === 'mp3' ? 'wav' : 'mp3';
      render();
    });

    modal.querySelector('[data-at-preview]')?.addEventListener('click', () => {
      if (isPreviewing) {
        stopPreview();
        render();
        return;
      }
      if (!loadedFile) return;
      deps?.pauseMainPlayback?.();
      stopPreview();
      previewUrl = URL.createObjectURL(loadedFile);
      previewAudio = new Audio(previewUrl);
      previewAudio.currentTime = startSec;
      isPreviewing = true;
      previewPos = startSec;
      void previewAudio.play().catch(() => {
        stopPreview();
        render();
      });
      previewTimer = window.setInterval(() => {
        if (!previewAudio || previewAudio.paused) return;
        previewPos = previewAudio.currentTime;
        drawWaveform();
        if (previewPos >= endSec) {
          stopPreview();
          render();
        }
      }, 90);
      render();
    });

    modal.querySelector('[data-at-save-alarm]')?.addEventListener('click', () => void runExport('alarm'));
    modal.querySelector('[data-at-save-lib]')?.addEventListener('click', () => void runExport('library'));
    modal.querySelector('[data-at-save-dev]')?.addEventListener('click', () => void runExport('download'));
  };

  render();
  document.body.appendChild(backdrop);

  if (selectedEntry) {
    void loadSelectedTrack(selectedEntry);
  }
}
