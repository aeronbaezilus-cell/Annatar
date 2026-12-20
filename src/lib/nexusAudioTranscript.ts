/**
 * Audio Transcript Modal for NEXUS #1
 * Transcribes the exact spoken or sung words in any audio file via server-side
 * POST /api/audio/transcribe (powered by gemini-3.5-transcribe).
 * Includes clickable [MM:SS] timestamps, search, copy, download, and Save to Song.
 */

export interface TranscriptTrackState {
  trackId: string | null | undefined;
  title?: string;
  artist?: string;
  entry?: any;
  existingText?: string | null;
  onSeek?: (timeSec: number) => void;
  onSaveLyrics?: (trackId: string, text: string) => Promise<{ wroteToStorage?: boolean } | void> | void;
  getAudioFile?: (entry: any) => Promise<File | Blob | null>;
  onToast?: (msg: string) => void;
}

export interface ParsedTranscriptLine {
  timeSec: number | null;
  timestampLabel: string;
  text: string;
}

const MAX_CLIENT_UPLOAD_BYTES = 25 * 1024 * 1024;
const TRANSCRIPT_CACHE_KEY = 'nexus_audio_transcripts_v1';

const LINE_TS_RE = /^\[(\d{1,2}):(\d{2})(?::(\d{2}))?(?:[.:](\d{1,3}))?\]\s*(.*)$/;

export function parseTranscriptLine(rawLine: string): ParsedTranscriptLine {
  const trimmed = String(rawLine || '').trim();
  if (!trimmed) {
    return { timeSec: null, timestampLabel: '', text: '' };
  }
  const match = trimmed.match(LINE_TS_RE);
  if (!match) {
    return { timeSec: null, timestampLabel: '', text: trimmed };
  }
  const hasHours = match[3] !== undefined;
  const h = hasHours ? parseInt(match[1], 10) || 0 : 0;
  const m = hasHours ? parseInt(match[2], 10) || 0 : parseInt(match[1], 10) || 0;
  const s = hasHours ? parseInt(match[3], 10) || 0 : parseInt(match[2], 10) || 0;
  const totalSec = h * 3600 + m * 60 + s;
  const label = hasHours
    ? `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
    : `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return {
    timeSec: totalSec,
    timestampLabel: label,
    text: (match[5] || '').trim(),
  };
}

export function resolveTranscribeEndpoints(): string[] {
  const urls: string[] = [];
  const add = (u: string) => {
    const clean = String(u || '').trim().replace(/\/+$/, '');
    if (!clean) return;
    const full = clean.endsWith('/api/audio/transcribe') ? clean : `${clean}/api/audio/transcribe`;
    if (!urls.includes(full)) urls.push(full);
  };
  if (typeof window !== 'undefined') {
    const loc = window.location;
    if (loc && (loc.protocol === 'http:' || loc.protocol === 'https:')) {
      urls.push('/api/audio/transcribe');
    }
    const w = window as unknown as {
      __NEXUS_SERVER_URL__?: string;
      __NEXUS_SERVER_CANDIDATES__?: string[];
    };
    if (w.__NEXUS_SERVER_URL__) add(w.__NEXUS_SERVER_URL__);
    if (Array.isArray(w.__NEXUS_SERVER_CANDIDATES__)) {
      for (const c of w.__NEXUS_SERVER_CANDIDATES__) add(c);
    }
  }
  return urls.length > 0 ? urls : ['/api/audio/transcribe'];
}

function loadTranscriptCache(): Record<string, string> {
  try {
    if (typeof localStorage === 'undefined') return {};
    const raw = localStorage.getItem(TRANSCRIPT_CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, string>) : {};
  } catch {
    return {};
  }
}

function saveTranscriptToCache(trackId: string, text: string): void {
  if (!trackId || !text.trim()) return;
  try {
    if (typeof localStorage === 'undefined') return;
    const map = loadTranscriptCache();
    map[trackId] = text.trim();
    const keys = Object.keys(map);
    while (keys.length > 60) {
      const oldest = keys.shift();
      if (oldest) delete map[oldest];
    }
    localStorage.setItem(TRANSCRIPT_CACHE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage quota errors
  }
}

// ---------- Module State ----------
let latestTrack: TranscriptTrackState | null = null;
let modalEl: HTMLDivElement | null = null;
let styleInjected = false;
let isTranscribing = false;
let statusText = '';
let errorText = '';
let currentTranscript = '';
let currentSourceName = '';
let withTimestamps = true;
let searchQuery = '';
let pickedFile: File | null = null;
let sourceMode: 'current' | 'file' = 'current';
let keyBound = false;

function ensureStyles(): void {
  if (styleInjected || typeof document === 'undefined') return;
  styleInjected = true;
  const el = document.createElement('style');
  el.id = 'nx-audio-transcript-style';
  el.textContent = `
    #nx-transcript-backdrop {
      position: fixed;
      inset: 0;
      z-index: 62;
      display: flex;
      align-items: flex-end;
      justify-content: center;
      background: rgba(0, 0, 0, 0.78);
      backdrop-filter: blur(10px);
      -webkit-backdrop-filter: blur(10px);
      padding: 0;
      font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    }
    @media (min-width: 640px) {
      #nx-transcript-backdrop {
        align-items: center;
        padding: 18px;
      }
    }
    .nx-tr-panel {
      width: 100%;
      max-width: 720px;
      max-height: 90dvh;
      display: flex;
      flex-direction: column;
      border-radius: 22px 22px 0 0;
      background: rgba(14, 16, 22, 0.96);
      border: 1px solid rgba(255, 255, 255, 0.14);
      color: #f4f4f6;
      box-shadow: 0 24px 64px rgba(0, 0, 0, 0.65);
      overflow: hidden;
    }
    @media (min-width: 640px) {
      .nx-tr-panel {
        border-radius: 22px;
        max-height: 85dvh;
      }
    }
    .nx-tr-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 16px 18px 12px;
      border-bottom: 1px solid rgba(255, 255, 255, 0.09);
      flex-shrink: 0;
    }
    .nx-tr-title-wrap { min-width: 0; flex: 1; }
    .nx-tr-title {
      font-size: 16px;
      font-weight: 700;
      color: #ffffff;
      margin: 0;
      line-height: 1.25;
    }
    .nx-tr-sub {
      font-size: 12px;
      color: rgba(255, 255, 255, 0.62);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      margin-top: 2px;
    }
    .nx-tr-close {
      width: 34px;
      height: 34px;
      border-radius: 999px;
      border: 1px solid rgba(255, 255, 255, 0.14);
      background: rgba(255, 255, 255, 0.06);
      color: #fff;
      font-size: 18px;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }
    .nx-tr-close:hover { background: rgba(255, 255, 255, 0.14); }
    .nx-tr-controls {
      display: flex;
      flex-direction: column;
      gap: 10px;
      padding: 12px 18px;
      border-bottom: 1px solid rgba(255, 255, 255, 0.08);
      flex-shrink: 0;
    }
    .nx-tr-row {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }
    .nx-tr-seg {
      display: inline-flex;
      border-radius: 10px;
      background: rgba(255, 255, 255, 0.06);
      border: 1px solid rgba(255, 255, 255, 0.1);
      padding: 2px;
    }
    .nx-tr-seg button {
      border: 0;
      background: transparent;
      color: rgba(255, 255, 255, 0.68);
      font-size: 12px;
      font-weight: 600;
      padding: 6px 12px;
      border-radius: 8px;
      cursor: pointer;
    }
    .nx-tr-seg button.is-active {
      background: rgba(255, 255, 255, 0.16);
      color: #ffffff;
    }
    .nx-tr-check {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      font-size: 12px;
      color: rgba(255, 255, 255, 0.78);
      cursor: pointer;
      user-select: none;
    }
    .nx-tr-btn {
      appearance: none;
      border: 1px solid rgba(255, 255, 255, 0.16);
      background: rgba(255, 255, 255, 0.08);
      color: #f4f4f6;
      border-radius: 10px;
      height: 36px;
      padding: 0 13px;
      font-size: 12.5px;
      font-weight: 600;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
      transition: background 140ms ease, opacity 140ms ease;
    }
    .nx-tr-btn:hover:not(:disabled) { background: rgba(255, 255, 255, 0.16); }
    .nx-tr-btn:disabled { opacity: 0.45; cursor: not-allowed; }
    .nx-tr-btn.is-primary {
      background: var(--nx-c2, #22d3ee);
      color: #061018;
      border-color: transparent;
      font-weight: 700;
    }
    .nx-tr-btn.is-primary:hover:not(:disabled) { filter: brightness(1.08); background: var(--nx-c2, #22d3ee); }
    .nx-tr-search {
      width: 100%;
      height: 36px;
      border-radius: 10px;
      border: 1px solid rgba(255, 255, 255, 0.12);
      background: rgba(0, 0, 0, 0.35);
      color: #fff;
      padding: 0 12px;
      font-size: 13px;
      outline: none;
      box-sizing: border-box;
    }
    .nx-tr-search:focus { border-color: var(--nx-c2, #22d3ee); }
    .nx-tr-status {
      padding: 8px 12px;
      border-radius: 10px;
      font-size: 12.5px;
      line-height: 1.4;
      background: rgba(34, 211, 238, 0.12);
      border: 1px solid rgba(34, 211, 238, 0.28);
      color: #a5f3fc;
    }
    .nx-tr-error {
      padding: 8px 12px;
      border-radius: 10px;
      font-size: 12.5px;
      line-height: 1.4;
      background: rgba(239, 68, 68, 0.12);
      border: 1px solid rgba(239, 68, 68, 0.34);
      color: #fca5a5;
    }
    .nx-tr-body {
      flex: 1;
      min-height: 180px;
      overflow-y: auto;
      padding: 14px 18px 20px;
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .nx-tr-line {
      display: flex;
      align-items: flex-start;
      gap: 10px;
      padding: 6px 8px;
      border-radius: 10px;
      transition: background 120ms ease;
    }
    .nx-tr-line:hover { background: rgba(255, 255, 255, 0.06); }
    .nx-tr-ts {
      border: 1px solid rgba(34, 211, 238, 0.35);
      background: rgba(34, 211, 238, 0.12);
      color: var(--nx-c2-hi, #67e8f9);
      border-radius: 6px;
      padding: 2px 6px;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 11px;
      font-weight: 700;
      cursor: pointer;
      flex-shrink: 0;
      margin-top: 2px;
    }
    .nx-tr-ts:hover { background: rgba(34, 211, 238, 0.24); }
    .nx-tr-text {
      font-size: 14.5px;
      line-height: 1.5;
      color: #f3f4f6;
      white-space: pre-wrap;
      word-break: break-word;
      flex: 1;
    }
    .nx-tr-empty {
      margin: auto;
      text-align: center;
      padding: 36px 20px;
      color: rgba(255, 255, 255, 0.58);
      font-size: 13.5px;
      line-height: 1.55;
      max-width: 380px;
    }
    .nx-tr-footer {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      flex-wrap: wrap;
      padding: 12px 18px max(env(safe-area-inset-bottom, 12px), 12px);
      border-top: 1px solid rgba(255, 255, 255, 0.09);
      flex-shrink: 0;
      background: rgba(10, 12, 16, 0.9);
    }
  `;
  document.head.appendChild(el);
}

function downloadText(content: string, fileName: string): void {
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function resolveCurrentAudioFile(): Promise<{ blob: Blob; fileName: string; mimeType: string } | null> {
  if (sourceMode === 'file') {
    if (!pickedFile) return null;
    return {
      blob: pickedFile,
      fileName: pickedFile.name || 'audio.mp3',
      mimeType: pickedFile.type || 'audio/mp3',
    };
  }
  const st = latestTrack;
  const entry = st?.entry;
  if (!entry) return null;
  let file: File | Blob | null = null;
  if (entry.file instanceof Blob) {
    file = entry.file;
  } else if (st?.getAudioFile) {
    file = await st.getAudioFile(entry).catch(() => null);
  }
  if (!file && entry.nativeUrl) {
    const resp = await fetch(entry.nativeUrl);
    if (resp.ok) {
      file = await resp.blob();
    }
  }
  if (!file) return null;
  const name = (file as File).name || entry.name || `${st?.title || 'audio'}.mp3`;
  const mime = file.type || entry.mimeType || 'audio/mp3';
  return { blob: file, fileName: name, mimeType: mime };
}

async function runTranscription(): Promise<void> {
  if (isTranscribing) return;
  errorText = '';
  statusText = 'Reading audio file...';
  isTranscribing = true;
  renderModal();

  try {
    const audio = await resolveCurrentAudioFile();
    if (!audio) {
      errorText =
        sourceMode === 'file'
          ? 'Choose an audio file first.'
          : 'Could not read the current song file. Try "Pick File" instead.';
      return;
    }
    if (audio.blob.size > MAX_CLIENT_UPLOAD_BYTES) {
      errorText = `This file is ${(audio.blob.size / 1048576).toFixed(1)} MB (max 25 MB). Pick a shorter clip to transcribe.`;
      return;
    }

    statusText = `Transcribing exact audio (${(audio.blob.size / 1048576).toFixed(1)} MB)...`;
    currentSourceName = audio.fileName;
    renderModal();

    const endpoints = resolveTranscribeEndpoints();
    let lastError = 'Could not reach the transcription server.';
    let succeeded = false;

    for (const url of endpoints) {
      try {
        const res = await fetch(url, {
          method: 'POST',
          headers: {
            'Content-Type': audio.mimeType || 'application/octet-stream',
            'X-Audio-Filename': encodeURIComponent(audio.fileName),
            'X-Audio-Mime': audio.mimeType || '',
            'X-Audio-Timestamps': withTimestamps ? '1' : '0',
          },
          body: audio.blob,
        });
        const data = (await res.json().catch(() => null)) as {
          ok?: boolean;
          transcript?: string;
          error?: string;
        } | null;
        if (!res.ok) {
          lastError = data?.error || `Transcription failed (HTTP ${res.status}).`;
          // Don't retry another origin for definitive API/validation errors
          if (res.status >= 400 && res.status < 500) {
            break;
          }
          continue;
        }
        if (data?.transcript) {
          currentTranscript = data.transcript.trim();
          if (sourceMode === 'current' && latestTrack?.trackId) {
            saveTranscriptToCache(latestTrack.trackId, currentTranscript);
          }
          latestTrack?.onToast?.('Exact audio transcript ready.');
          succeeded = true;
          break;
        }
        lastError = 'No transcript text was returned.';
      } catch {
        lastError = 'Network error reaching the transcription server.';
      }
    }

    if (!succeeded) {
      errorText = lastError;
    }
  } catch (err) {
    errorText = err instanceof Error ? err.message : 'Failed to transcribe audio.';
  } finally {
    isTranscribing = false;
    statusText = '';
    renderModal();
  }
}

function renderModal(): void {
  if (!modalEl) return;
  const st = latestTrack;
  const title =
    sourceMode === 'file'
      ? pickedFile?.name || 'Pick an audio file'
      : st?.title || 'Current Song';
  const sub =
    sourceMode === 'file'
      ? pickedFile
        ? `${(pickedFile.size / 1048576).toFixed(1)} MB · Exact verbatim transcript`
        : 'MP3, WAV, M4A, OGG, FLAC, AAC, WebM (up to 25 MB)'
      : st?.artist && st.artist !== '<unknown>'
        ? st.artist
        : 'Exact verbatim audio transcript';

  modalEl.innerHTML = '';

  const panel = document.createElement('div');
  panel.className = 'nx-tr-panel';
  panel.onclick = (e) => e.stopPropagation();

  // Header
  const head = document.createElement('div');
  head.className = 'nx-tr-head';
  const tw = document.createElement('div');
  tw.className = 'nx-tr-title-wrap';
  const h = document.createElement('h2');
  h.className = 'nx-tr-title';
  h.textContent = 'Audio Transcript';
  const s = document.createElement('div');
  s.className = 'nx-tr-sub';
  s.textContent = `${title} · ${sub}`;
  tw.append(h, s);

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'nx-tr-close';
  closeBtn.setAttribute('aria-label', 'Close transcript');
  closeBtn.textContent = '×';
  closeBtn.onclick = () => closeAudioTranscript();
  head.append(tw, closeBtn);
  panel.appendChild(head);

  // Controls
  const controls = document.createElement('div');
  controls.className = 'nx-tr-controls';

  const row1 = document.createElement('div');
  row1.className = 'nx-tr-row';
  row1.style.justifyContent = 'space-between';

  const seg = document.createElement('div');
  seg.className = 'nx-tr-seg';
  const curBtn = document.createElement('button');
  curBtn.type = 'button';
  curBtn.className = sourceMode === 'current' ? 'is-active' : '';
  curBtn.textContent = 'Current Song';
  curBtn.onclick = () => {
    sourceMode = 'current';
    errorText = '';
    const cached = st?.trackId ? loadTranscriptCache()[st.trackId] : '';
    currentTranscript = cached || (st?.existingText || '').trim();
    renderModal();
  };
  const fileBtn = document.createElement('button');
  fileBtn.type = 'button';
  fileBtn.className = sourceMode === 'file' ? 'is-active' : '';
  fileBtn.textContent = 'Pick File';
  fileBtn.onclick = () => {
    sourceMode = 'file';
    errorText = '';
    renderModal();
  };
  seg.append(curBtn, fileBtn);

  const checkLabel = document.createElement('label');
  checkLabel.className = 'nx-tr-check';
  const cb = document.createElement('input');
  cb.type = 'checkbox';
  cb.checked = withTimestamps;
  cb.onchange = () => {
    withTimestamps = cb.checked;
  };
  const cbText = document.createElement('span');
  cbText.textContent = 'Include [MM:SS] timestamps';
  checkLabel.append(cb, cbText);

  row1.append(seg, checkLabel);
  controls.appendChild(row1);

  const row2 = document.createElement('div');
  row2.className = 'nx-tr-row';

  if (sourceMode === 'file') {
    const fileInput = document.createElement('input');
    fileInput.type = 'file';
    fileInput.accept = 'audio/*,.mp3,.wav,.m4a,.ogg,.flac,.aac,.webm';
    fileInput.style.display = 'none';
    fileInput.onchange = () => {
      pickedFile = fileInput.files?.[0] || null;
      errorText = '';
      renderModal();
    };
    const chooseBtn = document.createElement('button');
    chooseBtn.type = 'button';
    chooseBtn.className = 'nx-tr-btn';
    chooseBtn.textContent = pickedFile ? 'Change Audio File' : 'Choose Audio File';
    chooseBtn.onclick = () => fileInput.click();
    row2.append(fileInput, chooseBtn);
  }

  const goBtn = document.createElement('button');
  goBtn.type = 'button';
  goBtn.className = 'nx-tr-btn is-primary';
  goBtn.style.flex = '1';
  goBtn.disabled =
    isTranscribing || (sourceMode === 'file' ? !pickedFile : !st?.entry);
  goBtn.textContent = isTranscribing
    ? 'Transcribing...'
    : currentTranscript
      ? 'Re-Transcribe Exact Audio'
      : 'Transcribe Exact Audio';
  goBtn.onclick = () => void runTranscription();
  row2.appendChild(goBtn);
  controls.appendChild(row2);

  if (currentTranscript) {
    const search = document.createElement('input');
    search.type = 'search';
    search.className = 'nx-tr-search';
    search.placeholder = 'Search inside transcript...';
    search.value = searchQuery;
    search.oninput = () => {
      searchQuery = search.value;
      renderTranscriptLines(body);
    };
    controls.appendChild(search);
  }

  if (statusText) {
    const stBox = document.createElement('div');
    stBox.className = 'nx-tr-status';
    stBox.textContent = statusText;
    controls.appendChild(stBox);
  }
  if (errorText) {
    const errBox = document.createElement('div');
    errBox.className = 'nx-tr-error';
    errBox.textContent = errorText;
    controls.appendChild(errBox);
  }

  panel.appendChild(controls);

  // Transcript body
  const body = document.createElement('div');
  body.className = 'nx-tr-body steady-scroll';
  renderTranscriptLines(body);
  panel.appendChild(body);

  // Footer actions
  if (currentTranscript) {
    const footer = document.createElement('div');
    footer.className = 'nx-tr-footer';

    const left = document.createElement('div');
    left.className = 'nx-tr-row';

    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'nx-tr-btn';
    copyBtn.textContent = 'Copy';
    copyBtn.onclick = async () => {
      try {
        await navigator.clipboard.writeText(currentTranscript);
        latestTrack?.onToast?.('Transcript copied.');
      } catch {
        latestTrack?.onToast?.('Could not copy automatically.');
      }
    };

    const dlBtn = document.createElement('button');
    dlBtn.type = 'button';
    dlBtn.className = 'nx-tr-btn';
    const hasTs = /\[\d{1,2}:\d{2}/.test(currentTranscript);
    dlBtn.textContent = hasTs ? 'Download .lrc' : 'Download .txt';
    dlBtn.onclick = () => {
      const base = (currentSourceName || st?.title || 'transcript').replace(/\.[^.]+$/, '');
      downloadText(currentTranscript, `${base}.${hasTs ? 'lrc' : 'txt'}`);
    };

    left.append(copyBtn, dlBtn);
    footer.appendChild(left);

    if (sourceMode === 'current' && st?.trackId && st.onSaveLyrics) {
      const saveBtn = document.createElement('button');
      saveBtn.type = 'button';
      saveBtn.className = 'nx-tr-btn is-primary';
      saveBtn.textContent = 'Save to Song';
      saveBtn.onclick = async () => {
        if (!st.trackId || !st.onSaveLyrics) return;
        saveBtn.disabled = true;
        saveBtn.textContent = 'Saving...';
        try {
          const res = await st.onSaveLyrics(st.trackId, currentTranscript);
          saveTranscriptToCache(st.trackId, currentTranscript);
          st.onToast?.(
            res && res.wroteToStorage
              ? 'Saved transcript to song storage.'
              : 'Saved transcript to song library.',
          );
        } finally {
          saveBtn.disabled = false;
          saveBtn.textContent = 'Save to Song';
        }
      };
      footer.appendChild(saveBtn);
    }

    panel.appendChild(footer);
  }

  modalEl.appendChild(panel);
}

function renderTranscriptLines(body: HTMLElement): void {
  body.innerHTML = '';
  if (!currentTranscript.trim()) {
    const empty = document.createElement('div');
    empty.className = 'nx-tr-empty';
    empty.textContent =
      'Tap "Transcribe Exact Audio" to hear the file and write out the exact words spoken or sung.';
    body.appendChild(empty);
    return;
  }

  const q = searchQuery.trim().toLowerCase();
  const rawLines = currentTranscript.split(/\r?\n/);
  let shown = 0;

  for (const rawLine of rawLines) {
    const parsed = parseTranscriptLine(rawLine);
    if (!parsed.text && parsed.timeSec === null) continue;
    if (q && !parsed.text.toLowerCase().includes(q) && !parsed.timestampLabel.includes(q)) {
      continue;
    }
    shown++;
    const row = document.createElement('div');
    row.className = 'nx-tr-line';

    if (parsed.timeSec !== null) {
      const tsBtn = document.createElement('button');
      tsBtn.type = 'button';
      tsBtn.className = 'nx-tr-ts';
      tsBtn.textContent = parsed.timestampLabel;
      tsBtn.title = `Jump to ${parsed.timestampLabel}`;
      tsBtn.onclick = () => {
        if (latestTrack?.onSeek && parsed.timeSec !== null) {
          latestTrack.onSeek(parsed.timeSec);
          latestTrack.onToast?.(`Jumped to ${parsed.timestampLabel}`);
        }
      };
      row.appendChild(tsBtn);
    }

    const txt = document.createElement('div');
    txt.className = 'nx-tr-text';
    txt.textContent = parsed.text || rawLine;
    row.appendChild(txt);
    body.appendChild(row);
  }

  if (shown === 0) {
    const empty = document.createElement('div');
    empty.className = 'nx-tr-empty';
    empty.textContent = `No transcript lines match "${searchQuery}".`;
    body.appendChild(empty);
  }
}

export function syncTranscriptTrackState(state: TranscriptTrackState): void {
  const trackChanged = latestTrack?.trackId !== state.trackId;
  latestTrack = state;
  if (trackChanged && modalEl && sourceMode === 'current' && !isTranscribing) {
    const cached = state.trackId ? loadTranscriptCache()[state.trackId] : '';
    currentTranscript = cached || (state.existingText || '').trim();
    currentSourceName = state.entry?.name || state.title || '';
    errorText = '';
    searchQuery = '';
    renderModal();
  }
}

export function openAudioTranscript(overrideState?: Partial<TranscriptTrackState>): void {
  ensureStyles();
  if (overrideState) {
    latestTrack = { ...(latestTrack || { trackId: null }), ...overrideState };
  }
  if (!keyBound && typeof window !== 'undefined') {
    keyBound = true;
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && modalEl) {
        closeAudioTranscript();
      }
    });
  }

  sourceMode = latestTrack?.entry ? 'current' : 'file';
  errorText = '';
  searchQuery = '';
  if (sourceMode === 'current' && latestTrack?.trackId) {
    const cached = loadTranscriptCache()[latestTrack.trackId];
    currentTranscript = cached || (latestTrack.existingText || '').trim();
    currentSourceName = latestTrack.entry?.name || latestTrack.title || '';
  } else {
    currentTranscript = '';
  }

  if (modalEl && modalEl.isConnected) {
    renderModal();
    return;
  }

  const backdrop = document.createElement('div');
  backdrop.id = 'nx-transcript-backdrop';
  backdrop.setAttribute('role', 'dialog');
  backdrop.setAttribute('aria-modal', 'true');
  backdrop.setAttribute('aria-label', 'Audio Transcript');
  backdrop.onclick = () => closeAudioTranscript();
  document.body.appendChild(backdrop);
  modalEl = backdrop;
  renderModal();
}

export function closeAudioTranscript(): void {
  if (modalEl) {
    modalEl.remove();
    modalEl = null;
  }
}
