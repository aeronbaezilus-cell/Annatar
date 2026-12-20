/**
 * PC Smart Pick for NEXUS #1.
 * Pick all files matching a keyword (e.g. "berserk"), adjust selection manually,
 * then Play All in Order, Move to Playlist, or Delete with inline confirmation.
 * Zero window.alert / window.confirm.
 */

import type { HubFileEntry, HubPlaylist, HubTrackMeta, HubVideoMeta } from './nexusQuickHub';

const STYLE_ID = 'nexus-smart-pick-styles';
const OVERLAY_ID = 'nexus-smart-pick-overlay';

export interface SmartPickDeps {
  getAllEntries: () => HubFileEntry[];
  getTrackMetaMap: () => Record<string, HubTrackMeta>;
  getVideoMetaMap: () => Record<string, HubVideoMeta>;
  getPlaylists: () => HubPlaylist[];
  playAudioQueue: (orderedIds: string[]) => void;
  playVideoQueue: (orderedVideos: HubFileEntry[]) => void;
  createPlaylistWithTracks: (name: string, trackIds: string[]) => void;
  addTracksToPlaylist: (playlistId: string, trackIds: string[]) => void;
  deleteEntries?: (entries: HubFileEntry[]) => Promise<void> | void;
  showToast: (msg: string) => void;
  onLibraryChanged?: () => void;
}

type SmartTypeFilter = 'all' | 'audio' | 'video' | 'pdf';
type SmartSortMode = 'name' | 'folder' | 'newest' | 'oldest';
type ActiveSubPanel = 'none' | 'playlist' | 'delete' | 'play-choice';

const naturalCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

let smartVideoQueue: HubFileEntry[] = [];

export function isPcSmartPickEnv(): boolean {
  if (typeof window === 'undefined') return false;
  const w = window as unknown as { __NEXUS_DESKTOP__?: unknown };
  if (w.__NEXUS_DESKTOP__) return true;
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
  if (/Electron/i.test(ua)) return true;
  if (typeof navigator !== 'undefined' && /Android|iPhone|iPad|iPod|Mobile/i.test(ua)) {
    return false;
  }
  return true;
}

export function setSmartVideoQueue(videos: HubFileEntry[]): void {
  smartVideoQueue = Array.isArray(videos) ? videos.filter((v) => v && v.id) : [];
}

export function clearSmartVideoQueue(): void {
  smartVideoQueue = [];
}

export function getSmartVideoQueueStatus(): { active: boolean; count: number; ids: string[] } {
  return {
    active: smartVideoQueue.length > 0,
    count: smartVideoQueue.length,
    ids: smartVideoQueue.map((v) => v.id),
  };
}

export function getSmartVideoQueueNext(currentId?: string | null): HubFileEntry | null {
  if (smartVideoQueue.length <= 1 || !currentId) return null;
  const idx = smartVideoQueue.findIndex((v) => v.id === currentId);
  if (idx === -1) return null;
  if (idx + 1 >= smartVideoQueue.length) return null;
  return smartVideoQueue[idx + 1];
}

export function getSmartVideoQueuePrev(currentId?: string | null): HubFileEntry | null {
  if (smartVideoQueue.length <= 1 || !currentId) return null;
  const idx = smartVideoQueue.findIndex((v) => v.id === currentId);
  if (idx <= 0) return null;
  return smartVideoQueue[idx - 1];
}

function stripExt(name: string): string {
  return (name || '').replace(/\.[^.]+$/, '');
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1048576) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1073741824) return `${(bytes / 1048576).toFixed(1)} MB`;
  return `${(bytes / 1073741824).toFixed(2)} GB`;
}

function toPlaylistDefaultName(query: string): string {
  const clean = query.trim().replace(/\s+/g, ' ');
  if (!clean) return 'Smart Pick';
  return clean.replace(/\b\w/g, (c) => c.toUpperCase()).slice(0, 60);
}

function getEntrySearchText(
  entry: HubFileEntry,
  trackMetaMap: Record<string, HubTrackMeta>,
): string {
  const tm = entry.category === 'audio' ? trackMetaMap[entry.id] : undefined;
  return [
    entry.name,
    stripExt(entry.name),
    entry.folderPath || '',
    entry.relativePath || '',
    tm?.title || '',
    tm?.artist && tm.artist !== '<unknown>' ? tm.artist : '',
    tm?.album || '',
  ]
    .join(' ')
    .toLowerCase();
}

export function matchSmartPickEntries(
  entries: HubFileEntry[],
  query: string,
  typeFilter: SmartTypeFilter,
  sortMode: SmartSortMode,
  trackMetaMap: Record<string, HubTrackMeta> = {},
): HubFileEntry[] {
  const tokens = query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);

  if (tokens.length === 0) return [];

  const matched = entries.filter((entry) => {
    if (!entry || !entry.id) return false;
    if (typeFilter !== 'all' && entry.category !== typeFilter) return false;
    const hay = getEntrySearchText(entry, trackMetaMap);
    return tokens.every((tok) => hay.includes(tok));
  });

  const sorted = matched.slice();
  sorted.sort((a, b) => {
    if (sortMode === 'folder') {
      const fd = naturalCollator.compare(a.folderPath || '', b.folderPath || '');
      if (fd !== 0) return fd;
      return naturalCollator.compare(a.name || '', b.name || '');
    }
    if (sortMode === 'newest') {
      const d = (b.lastModified || 0) - (a.lastModified || 0);
      return d !== 0 ? d : naturalCollator.compare(a.name || '', b.name || '');
    }
    if (sortMode === 'oldest') {
      const d = (a.lastModified || 0) - (b.lastModified || 0);
      return d !== 0 ? d : naturalCollator.compare(a.name || '', b.name || '');
    }
    return naturalCollator.compare(stripExt(a.name || ''), stripExt(b.name || ''));
  });
  return sorted;
}

function ensureStyles(): void {
  if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return;
  const st = document.createElement('style');
  st.id = STYLE_ID;
  st.textContent = `
    .nsp-overlay {
      position: fixed;
      inset: 0;
      z-index: 98;
      background: rgba(6, 7, 10, 0.84);
      backdrop-filter: blur(20px);
      -webkit-backdrop-filter: blur(20px);
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 18px;
      color: #f4f4f5;
      font-family: Inter, system-ui, -apple-system, sans-serif;
    }
    .nsp-panel {
      width: 100%;
      max-width: 720px;
      max-height: min(88dvh, 780px);
      display: flex;
      flex-direction: column;
      border-radius: 22px;
      border: 1px solid var(--nexus-line-mid, rgba(255, 255, 255, 0.16));
      background: rgba(12, 13, 17, 0.96);
      box-shadow: 0 28px 80px rgba(0, 0, 0, 0.78);
      overflow: hidden;
    }
    .nsp-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 15px 18px;
      border-bottom: 1px solid var(--nexus-line-soft, rgba(255, 255, 255, 0.1));
    }
    .nsp-title {
      margin: 0;
      font-size: 16px;
      font-weight: 700;
      color: #fafafa;
      letter-spacing: -0.01em;
    }
    .nsp-sub {
      margin: 2px 0 0;
      font-size: 12px;
      color: rgba(161, 161, 170, 0.9);
    }
    .nsp-close {
      min-width: 36px;
      min-height: 36px;
      border-radius: 10px;
      border: 1px solid var(--nexus-line-soft, rgba(255, 255, 255, 0.12));
      background: rgba(255, 255, 255, 0.05);
      color: #e4e4e7;
      font-size: 15px;
      cursor: pointer;
    }
    .nsp-close:hover {
      background: rgba(255, 255, 255, 0.11);
    }
    .nsp-controls {
      padding: 14px 18px 10px;
      display: flex;
      flex-direction: column;
      gap: 10px;
      border-bottom: 1px solid var(--nexus-line-soft, rgba(255, 255, 255, 0.08));
    }
    .nsp-search-row {
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .nsp-input {
      flex: 1 1 auto;
      min-width: 0;
      height: 42px;
      border-radius: 12px;
      border: 1px solid var(--nexus-line-mid, rgba(255, 255, 255, 0.18));
      background: rgba(0, 0, 0, 0.48);
      color: #fafafa;
      padding: 0 13px;
      font-size: 14px;
      outline: none;
    }
    .nsp-input:focus {
      border-color: var(--nx-c2, #38bdf8);
      box-shadow: 0 0 0 2px rgba(56, 189, 248, 0.18);
    }
    .nsp-input::placeholder {
      color: rgba(161, 161, 170, 0.65);
    }
    .nsp-bar {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }
    .nsp-seg {
      display: inline-flex;
      gap: 4px;
      padding: 3px;
      border-radius: 10px;
      border: 1px solid var(--nexus-line-soft, rgba(255, 255, 255, 0.1));
      background: rgba(255, 255, 255, 0.03);
    }
    .nsp-seg-btn {
      height: 28px;
      padding: 0 10px;
      border-radius: 7px;
      border: 0;
      background: transparent;
      color: #a1a1aa;
      font-size: 11px;
      font-weight: 600;
      cursor: pointer;
    }
    .nsp-seg-btn[data-active="true"] {
      background: rgba(255, 255, 255, 0.14);
      color: #fafafa;
    }
    .nsp-meta-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      font-size: 12px;
      color: #a1a1aa;
    }
    .nsp-mini-btns {
      display: flex;
      gap: 6px;
    }
    .nsp-mini-btn {
      height: 28px;
      padding: 0 10px;
      border-radius: 8px;
      border: 1px solid var(--nexus-line-soft, rgba(255, 255, 255, 0.12));
      background: rgba(255, 255, 255, 0.04);
      color: #e4e4e7;
      font-size: 11px;
      font-weight: 600;
      cursor: pointer;
    }
    .nsp-mini-btn:hover:not(:disabled) {
      background: rgba(255, 255, 255, 0.1);
    }
    .nsp-mini-btn:disabled {
      opacity: 0.4;
      cursor: default;
    }
    .nsp-list {
      flex: 1 1 auto;
      min-height: 180px;
      overflow-y: auto;
      padding: 10px 14px;
      display: flex;
      flex-direction: column;
      gap: 5px;
    }
    .nsp-row {
      display: flex;
      align-items: center;
      gap: 11px;
      padding: 9px 11px;
      border-radius: 12px;
      border: 1px solid transparent;
      background: rgba(255, 255, 255, 0.025);
      cursor: pointer;
      user-select: none;
      transition: background 120ms ease, border-color 120ms ease;
    }
    .nsp-row:hover {
      background: rgba(255, 255, 255, 0.06);
    }
    .nsp-row[data-checked="true"] {
      border-color: rgba(56, 189, 248, 0.35);
      background: rgba(56, 189, 248, 0.08);
    }
    .nsp-check {
      width: 17px;
      height: 17px;
      flex: 0 0 auto;
      accent-color: #38bdf8;
      cursor: pointer;
    }
    .nsp-kind {
      flex: 0 0 auto;
      font-size: 10px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      padding: 3px 6px;
      border-radius: 6px;
      border: 1px solid rgba(255, 255, 255, 0.14);
      background: rgba(255, 255, 255, 0.05);
      color: #d4d4d8;
    }
    .nsp-kind[data-kind="video"] {
      border-color: rgba(56, 189, 248, 0.35);
      color: #bae6fd;
      background: rgba(56, 189, 248, 0.1);
    }
    .nsp-kind[data-kind="audio"] {
      border-color: rgba(52, 211, 153, 0.35);
      color: #a7f3d0;
      background: rgba(52, 211, 153, 0.1);
    }
    .nsp-kind[data-kind="pdf"] {
      border-color: rgba(251, 191, 36, 0.35);
      color: #fde68a;
      background: rgba(251, 191, 36, 0.1);
    }
    .nsp-row-main {
      flex: 1 1 auto;
      min-width: 0;
    }
    .nsp-row-title {
      font-size: 13px;
      font-weight: 600;
      color: #f4f4f5;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .nsp-row-sub {
      font-size: 11px;
      color: #a1a1aa;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      margin-top: 2px;
    }
    .nsp-empty {
      padding: 38px 18px;
      text-align: center;
      color: #a1a1aa;
      font-size: 13px;
      line-height: 1.5;
    }
    .nsp-subpanel {
      margin: 0 14px 10px;
      padding: 12px;
      border-radius: 14px;
      border: 1px solid var(--nexus-line-mid, rgba(255, 255, 255, 0.16));
      background: rgba(255, 255, 255, 0.04);
      display: flex;
      flex-direction: column;
      gap: 9px;
    }
    .nsp-pl-list {
      max-height: 140px;
      overflow-y: auto;
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(170px, 1fr));
      gap: 6px;
    }
    .nsp-pl-item {
      height: 36px;
      padding: 0 11px;
      border-radius: 9px;
      border: 1px solid rgba(255, 255, 255, 0.12);
      background: rgba(0, 0, 0, 0.35);
      color: #e4e4e7;
      font-size: 12px;
      font-weight: 600;
      text-align: left;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      cursor: pointer;
    }
    .nsp-pl-item:hover {
      background: rgba(255, 255, 255, 0.1);
      border-color: rgba(56, 189, 248, 0.45);
    }
    .nsp-footer {
      padding: 12px 18px;
      border-top: 1px solid var(--nexus-line-soft, rgba(255, 255, 255, 0.1));
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 9px;
      background: rgba(8, 9, 12, 0.72);
    }
    .nsp-btn {
      min-height: 42px;
      padding: 0 12px;
      border-radius: 12px;
      border: 1px solid var(--nexus-line-mid, rgba(255, 255, 255, 0.16));
      background: rgba(255, 255, 255, 0.06);
      color: #f4f4f5;
      font-size: 13px;
      font-weight: 700;
      cursor: pointer;
      transition: background 120ms ease, transform 80ms ease;
    }
    .nsp-btn:hover:not(:disabled) {
      background: rgba(255, 255, 255, 0.12);
    }
    .nsp-btn:disabled {
      opacity: 0.38;
      cursor: not-allowed;
    }
    .nsp-btn-primary {
      background: #fafafa;
      color: #09090b;
      border-color: #fafafa;
    }
    .nsp-btn-primary:hover:not(:disabled) {
      background: #e4e4e7;
    }
    .nsp-btn-danger {
      border-color: rgba(244, 63, 94, 0.45);
      background: rgba(244, 63, 94, 0.14);
      color: #fecdd3;
    }
    .nsp-btn-danger:hover:not(:disabled) {
      background: rgba(244, 63, 94, 0.25);
    }
    .nsp-btn-danger-solid {
      border-color: rgba(244, 63, 94, 0.85);
      background: #e11d48;
      color: #ffffff;
    }
    .nsp-btn-danger-solid:hover:not(:disabled) {
      background: #be123c;
    }
  `;
  document.head.appendChild(st);
}

export function openSmartPickModal(deps: SmartPickDeps, initialQuery = ''): void {
  if (typeof document === 'undefined') return;
  ensureStyles();
  const prev = document.getElementById(OVERLAY_ID);
  if (prev) prev.remove();

  let query = initialQuery;
  let typeFilter: SmartTypeFilter = 'all';
  let sortMode: SmartSortMode = 'name';
  let subPanel: ActiveSubPanel = 'none';
  let deleting = false;
  let lastQueryKey = '';
  const pickedIds = new Set<string>();
  const manuallyUnchecked = new Set<string>();

  const overlay = document.createElement('div');
  overlay.id = OVERLAY_ID;
  overlay.className = 'nsp-overlay';
  overlay.setAttribute('data-nexus-modal', 'true');
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-label', 'Smart Pick');

  const panel = document.createElement('div');
  panel.className = 'nsp-panel';

  const close = () => {
    window.removeEventListener('keydown', onKey);
    overlay.remove();
  };
  const onKey = (ev: KeyboardEvent) => {
    if (ev.key === 'Escape') {
      if (subPanel !== 'none') {
        subPanel = 'none';
        renderBody();
      } else {
        close();
      }
    }
  };
  window.addEventListener('keydown', onKey);
  overlay.addEventListener('click', (ev) => {
    if (ev.target === overlay) close();
  });

  // Header
  const head = document.createElement('div');
  head.className = 'nsp-head';
  const hLeft = document.createElement('div');
  const titleEl = document.createElement('h3');
  titleEl.className = 'nsp-title';
  titleEl.textContent = 'Smart Pick';
  const subEl = document.createElement('p');
  subEl.className = 'nsp-sub';
  subEl.textContent = 'Type a name (like "berserk") to pick every matching file, then play in order, move to playlist, or delete.';
  hLeft.appendChild(titleEl);
  hLeft.appendChild(subEl);
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'nsp-close';
  closeBtn.setAttribute('aria-label', 'Close Smart Pick');
  closeBtn.textContent = '✕';
  closeBtn.addEventListener('click', close);
  head.appendChild(hLeft);
  head.appendChild(closeBtn);
  panel.appendChild(head);

  // Controls
  const controls = document.createElement('div');
  controls.className = 'nsp-controls';

  const searchRow = document.createElement('div');
  searchRow.className = 'nsp-search-row';
  const input = document.createElement('input');
  input.type = 'search';
  input.className = 'nsp-input';
  input.placeholder = 'Type name to smart-pick (e.g. berserk, cowboy bebop, ost)...';
  input.value = query;
  const clearBtn = document.createElement('button');
  clearBtn.type = 'button';
  clearBtn.className = 'nsp-mini-btn';
  clearBtn.style.height = '42px';
  clearBtn.style.padding = '0 13px';
  clearBtn.textContent = 'Clear';
  searchRow.appendChild(input);
  searchRow.appendChild(clearBtn);
  controls.appendChild(searchRow);

  const bar = document.createElement('div');
  bar.className = 'nsp-bar';
  const typeSeg = document.createElement('div');
  typeSeg.className = 'nsp-seg';
  const sortSeg = document.createElement('div');
  sortSeg.className = 'nsp-seg';
  bar.appendChild(typeSeg);
  bar.appendChild(sortSeg);
  controls.appendChild(bar);

  const metaRow = document.createElement('div');
  metaRow.className = 'nsp-meta-row';
  const statsEl = document.createElement('span');
  const miniBtns = document.createElement('div');
  miniBtns.className = 'nsp-mini-btns';
  const pickAllBtn = document.createElement('button');
  pickAllBtn.type = 'button';
  pickAllBtn.className = 'nsp-mini-btn';
  pickAllBtn.textContent = 'Pick All';
  const unpickAllBtn = document.createElement('button');
  unpickAllBtn.type = 'button';
  unpickAllBtn.className = 'nsp-mini-btn';
  unpickAllBtn.textContent = 'Uncheck All';
  miniBtns.appendChild(pickAllBtn);
  miniBtns.appendChild(unpickAllBtn);
  metaRow.appendChild(statsEl);
  metaRow.appendChild(miniBtns);
  controls.appendChild(metaRow);
  panel.appendChild(controls);

  // List & inline subpanel
  const listEl = document.createElement('div');
  listEl.className = 'nsp-list';
  panel.appendChild(listEl);

  const subpanelEl = document.createElement('div');
  subpanelEl.style.display = 'none';
  panel.appendChild(subpanelEl);

  // Footer actions
  const footer = document.createElement('div');
  footer.className = 'nsp-footer';
  const playBtn = document.createElement('button');
  playBtn.type = 'button';
  playBtn.className = 'nsp-btn nsp-btn-primary';
  playBtn.textContent = 'Play All in Order';

  const plBtn = document.createElement('button');
  plBtn.type = 'button';
  plBtn.className = 'nsp-btn';
  plBtn.textContent = 'Move to Playlist';

  const delBtn = document.createElement('button');
  delBtn.type = 'button';
  delBtn.className = 'nsp-btn nsp-btn-danger';
  delBtn.textContent = 'Delete';

  footer.appendChild(playBtn);
  footer.appendChild(plBtn);
  footer.appendChild(delBtn);
  panel.appendChild(footer);

  function getMatches(): HubFileEntry[] {
    return matchSmartPickEntries(
      deps.getAllEntries(),
      query,
      typeFilter,
      sortMode,
      deps.getTrackMetaMap(),
    );
  }

  function syncAutoSelection(matches: HubFileEntry[]): void {
    const key = `${query.trim().toLowerCase()}|${typeFilter}`;
    if (key !== lastQueryKey) {
      lastQueryKey = key;
      pickedIds.clear();
      manuallyUnchecked.clear();
      for (const m of matches) pickedIds.add(m.id);
      return;
    }
    const valid = new Set(matches.map((m) => m.id));
    for (const id of Array.from(pickedIds)) {
      if (!valid.has(id)) pickedIds.delete(id);
    }
    for (const m of matches) {
      if (!pickedIds.has(m.id) && !manuallyUnchecked.has(m.id)) {
        pickedIds.add(m.id);
      }
    }
  }

  function getPickedEntries(matches: HubFileEntry[]): HubFileEntry[] {
    return matches.filter((m) => pickedIds.has(m.id));
  }

  function renderSegButtons(): void {
    typeSeg.innerHTML = '';
    const types: Array<[SmartTypeFilter, string]> = [
      ['all', 'All'],
      ['audio', 'Songs'],
      ['video', 'Videos'],
      ['pdf', 'PDFs'],
    ];
    for (const [id, label] of types) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'nsp-seg-btn';
      b.setAttribute('data-active', String(typeFilter === id));
      b.textContent = label;
      b.addEventListener('click', () => {
        typeFilter = id;
        subPanel = 'none';
        renderBody();
      });
      typeSeg.appendChild(b);
    }

    sortSeg.innerHTML = '';
    const sorts: Array<[SmartSortMode, string]> = [
      ['name', 'Order 1→10'],
      ['folder', 'Folder'],
      ['newest', 'Newest'],
      ['oldest', 'Oldest'],
    ];
    for (const [id, label] of sorts) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'nsp-seg-btn';
      b.setAttribute('data-active', String(sortMode === id));
      b.textContent = label;
      b.addEventListener('click', () => {
        sortMode = id;
        renderBody();
      });
      sortSeg.appendChild(b);
    }
  }

  function renderSubPanel(picked: HubFileEntry[]): void {
    subpanelEl.innerHTML = '';
    if (subPanel === 'none' || picked.length === 0) {
      subpanelEl.style.display = 'none';
      return;
    }
    subpanelEl.style.display = 'block';
    const box = document.createElement('div');
    box.className = 'nsp-subpanel';

    const pickedAudio = picked.filter((p) => p.category === 'audio');
    const pickedVideos = picked.filter((p) => p.category === 'video');

    if (subPanel === 'play-choice') {
      const hdr = document.createElement('div');
      hdr.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:12px;font-weight:600;color:#fafafa;';
      hdr.textContent = 'Choose what to play in order:';
      const cancel = document.createElement('button');
      cancel.type = 'button';
      cancel.className = 'nsp-mini-btn';
      cancel.textContent = 'Cancel';
      cancel.onclick = () => { subPanel = 'none'; renderBody(); };
      hdr.appendChild(cancel);
      box.appendChild(hdr);

      const row = document.createElement('div');
      row.style.cssText = 'display:grid;grid-template-columns:1fr 1fr;gap:8px;';
      const aBtn = document.createElement('button');
      aBtn.type = 'button';
      aBtn.className = 'nsp-btn nsp-btn-primary';
      aBtn.textContent = `Play ${pickedAudio.length} Song${pickedAudio.length === 1 ? '' : 's'}`;
      aBtn.onclick = () => {
        close();
        deps.playAudioQueue(pickedAudio.map((x) => x.id));
      };
      const vBtn = document.createElement('button');
      vBtn.type = 'button';
      vBtn.className = 'nsp-btn';
      vBtn.textContent = `Play ${pickedVideos.length} Video${pickedVideos.length === 1 ? '' : 's'}`;
      vBtn.onclick = () => {
        close();
        deps.playVideoQueue(pickedVideos);
      };
      row.appendChild(aBtn);
      row.appendChild(vBtn);
      box.appendChild(row);
    } else if (subPanel === 'playlist') {
      const hdr = document.createElement('div');
      hdr.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:12px;font-weight:600;color:#fafafa;';
      hdr.textContent =
        pickedAudio.length > 0
          ? `Add ${pickedAudio.length} picked song${pickedAudio.length === 1 ? '' : 's'} to a playlist`
          : 'No songs picked (playlists store songs)';
      const cancel = document.createElement('button');
      cancel.type = 'button';
      cancel.className = 'nsp-mini-btn';
      cancel.textContent = 'Close';
      cancel.onclick = () => { subPanel = 'none'; renderBody(); };
      hdr.appendChild(cancel);
      box.appendChild(hdr);

      if (pickedAudio.length === 0) {
        const note = document.createElement('div');
        note.style.cssText = 'font-size:12px;color:#a1a1aa;line-height:1.45;';
        note.textContent =
          pickedVideos.length > 0
            ? 'Your current selection contains videos. Use "Play All in Order" to watch them sequentially, or pick songs to add to a playlist.'
            : 'Switch the filter to Songs or All to add songs into a playlist.';
        box.appendChild(note);
      } else {
        if (pickedVideos.length > 0) {
          const skipNote = document.createElement('div');
          skipNote.style.cssText = 'font-size:11px;color:#fbbf24;';
          skipNote.textContent = `Note: ${pickedVideos.length} video(s) will be skipped (playlists store songs).`;
          box.appendChild(skipNote);
        }

        const createForm = document.createElement('form');
        createForm.style.cssText = 'display:flex;gap:8px;';
        const nameInp = document.createElement('input');
        nameInp.type = 'text';
        nameInp.className = 'nsp-input';
        nameInp.style.height = '38px';
        nameInp.style.fontSize = '13px';
        nameInp.placeholder = 'New playlist name...';
        nameInp.value = toPlaylistDefaultName(query);
        const createBtn = document.createElement('button');
        createBtn.type = 'submit';
        createBtn.className = 'nsp-btn nsp-btn-primary';
        createBtn.style.minHeight = '38px';
        createBtn.style.padding = '0 14px';
        createBtn.style.whiteSpace = 'nowrap';
        createBtn.textContent = 'Create & Add';
        createForm.appendChild(nameInp);
        createForm.appendChild(createBtn);
        createForm.addEventListener('submit', (ev) => {
          ev.preventDefault();
          const plName = nameInp.value.trim();
          if (!plName) return;
          deps.createPlaylistWithTracks(plName, pickedAudio.map((a) => a.id));
          subPanel = 'none';
          renderBody();
        });
        box.appendChild(createForm);

        const existing = deps.getPlaylists().filter((p) => !p.isSmart);
        if (existing.length > 0) {
          const exLbl = document.createElement('div');
          exLbl.style.cssText = 'font-size:11px;color:#a1a1aa;margin-top:2px;';
          exLbl.textContent = 'Or add to existing playlist:';
          box.appendChild(exLbl);

          const plGrid = document.createElement('div');
          plGrid.className = 'nsp-pl-list';
          for (const pl of existing) {
            const b = document.createElement('button');
            b.type = 'button';
            b.className = 'nsp-pl-item';
            b.textContent = `${pl.name} (${pl.trackIds.length})`;
            b.title = `Add picked songs to "${pl.name}"`;
            b.onclick = () => {
              deps.addTracksToPlaylist(pl.id, pickedAudio.map((a) => a.id));
              subPanel = 'none';
              renderBody();
            };
            plGrid.appendChild(b);
          }
          box.appendChild(plGrid);
        }
      }
    } else if (subPanel === 'delete') {
      const msg = document.createElement('div');
      msg.style.cssText = 'font-size:13px;color:#fecdd3;line-height:1.45;';
      msg.textContent = `Delete ${picked.length} picked file${picked.length === 1 ? '' : 's'}? This removes them from the player${picked.some((p) => Boolean(p.nativePath || (p as { handle?: unknown }).handle)) ? ' and device storage' : ''}.`;
      box.appendChild(msg);

      const actRow = document.createElement('div');
      actRow.style.cssText = 'display:flex;justify-content:flex-end;gap:8px;';
      const cancel = document.createElement('button');
      cancel.type = 'button';
      cancel.className = 'nsp-btn';
      cancel.style.minHeight = '36px';
      cancel.textContent = 'Cancel';
      cancel.disabled = deleting;
      cancel.onclick = () => { subPanel = 'none'; renderBody(); };

      const confirm = document.createElement('button');
      confirm.type = 'button';
      confirm.className = 'nsp-btn nsp-btn-danger-solid';
      confirm.style.minHeight = '36px';
      confirm.textContent = deleting ? 'Deleting…' : `Confirm Delete (${picked.length})`;
      confirm.disabled = deleting || !deps.deleteEntries;
      confirm.onclick = async () => {
        if (!deps.deleteEntries || deleting) return;
        deleting = true;
        renderSubPanel(picked);
        try {
          await deps.deleteEntries(picked);
          for (const item of picked) {
            pickedIds.delete(item.id);
            manuallyUnchecked.delete(item.id);
          }
          subPanel = 'none';
          deps.onLibraryChanged?.();
        } catch (err) {
          deps.showToast(err instanceof Error ? err.message : 'Could not delete picked files');
        } finally {
          deleting = false;
          renderBody();
        }
      };
      actRow.appendChild(cancel);
      actRow.appendChild(confirm);
      box.appendChild(actRow);
    }

    subpanelEl.appendChild(box);
  }

  function renderBody(): void {
    renderSegButtons();
    const matches = getMatches();
    syncAutoSelection(matches);
    const picked = getPickedEntries(matches);
    const trackMeta = deps.getTrackMetaMap();

    const totalSize = picked.reduce((acc, it) => acc + (it.size || 0), 0);
    const aCount = picked.filter((x) => x.category === 'audio').length;
    const vCount = picked.filter((x) => x.category === 'video').length;
    const pCount = picked.filter((x) => x.category === 'pdf').length;

    if (!query.trim()) {
      statsEl.textContent = 'Enter a keyword to match files across your library';
    } else if (matches.length === 0) {
      statsEl.textContent = `0 matches for "${query.trim()}"`;
    } else {
      const parts = [
        aCount > 0 ? `${aCount} song${aCount === 1 ? '' : 's'}` : '',
        vCount > 0 ? `${vCount} video${vCount === 1 ? '' : 's'}` : '',
        pCount > 0 ? `${pCount} PDF${pCount === 1 ? '' : 's'}` : '',
      ].filter(Boolean);
      statsEl.textContent = `${picked.length} of ${matches.length} picked · ${formatBytes(totalSize)}${parts.length ? ` (${parts.join(', ')})` : ''}`;
    }

    pickAllBtn.disabled = matches.length === 0 || picked.length === matches.length;
    unpickAllBtn.disabled = picked.length === 0;

    listEl.innerHTML = '';
    if (!query.trim()) {
      const empty = document.createElement('div');
      empty.className = 'nsp-empty';
      empty.textContent = 'Type a show, album, artist, or word like "berserk" above. Every matching song, video, and PDF will be picked automatically in order.';
      listEl.appendChild(empty);
    } else if (matches.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'nsp-empty';
      empty.textContent = `No files matched "${query.trim()}". Try a shorter keyword or switch the filter to All.`;
      listEl.appendChild(empty);
    } else {
      for (const entry of matches) {
        const checked = pickedIds.has(entry.id);
        const row = document.createElement('div');
        row.className = 'nsp-row';
        row.setAttribute('data-checked', String(checked));

        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.className = 'nsp-check';
        cb.checked = checked;
        cb.setAttribute('aria-label', `Select ${entry.name}`);

        const badge = document.createElement('span');
        badge.className = 'nsp-kind';
        badge.setAttribute('data-kind', entry.category || 'file');
        badge.textContent = entry.category === 'audio' ? 'Song' : entry.category === 'video' ? 'Video' : 'PDF';

        const main = document.createElement('div');
        main.className = 'nsp-row-main';
        const t = document.createElement('div');
        t.className = 'nsp-row-title';
        const tm = entry.category === 'audio' ? trackMeta[entry.id] : undefined;
        t.textContent = tm?.title || stripExt(entry.name);
        const s = document.createElement('div');
        s.className = 'nsp-row-sub';
        s.textContent = [
          tm?.artist && tm.artist !== '<unknown>' ? tm.artist : '',
          entry.folderPath || 'Root',
          formatBytes(entry.size),
        ]
          .filter(Boolean)
          .join(' · ');
        main.appendChild(t);
        main.appendChild(s);

        const toggle = () => {
          if (pickedIds.has(entry.id)) {
            pickedIds.delete(entry.id);
            manuallyUnchecked.add(entry.id);
          } else {
            pickedIds.add(entry.id);
            manuallyUnchecked.delete(entry.id);
          }
          renderBody();
        };
        cb.addEventListener('click', (ev) => {
          ev.stopPropagation();
          toggle();
        });
        row.addEventListener('click', toggle);

        row.appendChild(cb);
        row.appendChild(badge);
        row.appendChild(main);
        listEl.appendChild(row);
      }
    }

    const playableCount = aCount + vCount;
    playBtn.disabled = playableCount === 0;
    plBtn.disabled = picked.length === 0;
    delBtn.disabled = picked.length === 0 || !deps.deleteEntries;

    playBtn.textContent =
      aCount > 0 && vCount === 0
        ? `Play ${aCount} in Order`
        : vCount > 0 && aCount === 0
          ? `Play ${vCount} in Order`
          : playableCount > 0
            ? `Play All (${playableCount})`
            : 'Play All in Order';

    renderSubPanel(picked);
  }

  input.addEventListener('input', () => {
    query = input.value;
    subPanel = 'none';
    renderBody();
  });
  clearBtn.addEventListener('click', () => {
    query = '';
    input.value = '';
    subPanel = 'none';
    renderBody();
    input.focus();
  });
  pickAllBtn.addEventListener('click', () => {
    const matches = getMatches();
    manuallyUnchecked.clear();
    for (const m of matches) pickedIds.add(m.id);
    renderBody();
  });
  unpickAllBtn.addEventListener('click', () => {
    const matches = getMatches();
    pickedIds.clear();
    for (const m of matches) manuallyUnchecked.add(m.id);
    subPanel = 'none';
    renderBody();
  });

  playBtn.addEventListener('click', () => {
    const picked = getPickedEntries(getMatches());
    const audio = picked.filter((x) => x.category === 'audio');
    const videos = picked.filter((x) => x.category === 'video');
    if (audio.length > 0 && videos.length > 0) {
      subPanel = subPanel === 'play-choice' ? 'none' : 'play-choice';
      renderBody();
      return;
    }
    if (audio.length > 0) {
      close();
      deps.playAudioQueue(audio.map((x) => x.id));
      return;
    }
    if (videos.length > 0) {
      close();
      deps.playVideoQueue(videos);
    }
  });

  plBtn.addEventListener('click', () => {
    subPanel = subPanel === 'playlist' ? 'none' : 'playlist';
    renderBody();
  });

  delBtn.addEventListener('click', () => {
    if (!deps.deleteEntries) {
      deps.showToast('Delete is not available right now');
      return;
    }
    subPanel = subPanel === 'delete' ? 'none' : 'delete';
    renderBody();
  });

  overlay.appendChild(panel);
  document.body.appendChild(overlay);
  renderBody();
  window.setTimeout(() => {
    try {
      input.focus();
    } catch {
      // ignore
    }
  }, 20);
}
