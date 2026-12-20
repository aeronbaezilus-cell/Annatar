/**
 * Songs of the Year Window for NEXUS #1
 * Curate, rank, annotate, play, and share your best songs for every year.
 * Persisted under localStorage key `nexus_songs_of_year_v1` (auto-backed up via `nexus_*` sweep).
 * Includes smart cross-device matching (id -> fileName+size -> title+artist -> title)
 * so restored backups keep your ranked list intact even if file IDs change.
 */

export const SOTY_STORAGE_KEY = 'nexus_songs_of_year_v1';

export interface SotyEntry {
  id: string;
  title: string;
  artist: string;
  album: string;
  fileName: string;
  size: number;
  note: string;
  addedAt: number;
}

export interface SotyData {
  activeYear: string;
  years: Record<string, SotyEntry[]>;
}

export interface SotyAudioFile {
  id: string;
  name: string;
  size: number;
  folderPath?: string;
}

export interface SotyTrackMeta {
  title?: string;
  artist?: string;
  album?: string;
  coverUrl?: string;
  duration?: number;
}

export interface SotyAppBridge {
  getAudioEntries: () => SotyAudioFile[];
  getTrackMeta: (id: string) => SotyTrackMeta | null;
  playTrack: (id: string, queueIds?: string[]) => void;
  showToast: (msg: string) => void;
  onChanged?: () => void;
}

function defaultYear(): string {
  return String(new Date().getFullYear());
}

function normalizeStr(s: string | undefined): string {
  return String(s || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function makeNameSizeKey(name: string | undefined, size: number | undefined): string {
  const n = normalizeStr(name);
  const sz = Number(size) || 0;
  return n && sz > 0 ? `${n}::${sz}` : '';
}

function sanitizeYear(raw: string): string {
  const clean = String(raw || '')
    .replace(/[^\d]/g, '')
    .slice(0, 4);
  return clean.length === 4 ? clean : '';
}

function createEmptyData(): SotyData {
  const y = defaultYear();
  return { activeYear: y, years: { [y]: [] } };
}

let sotyCache: SotyData | null = null;
let bridge: SotyAppBridge | null = null;
let modalEl: HTMLDivElement | null = null;
let styleInjected = false;
let pickerOpen = false;
let pickerQuery = '';
let pickerSelectedIds = new Set<string>();
let editingNoteKey = '';
let newYearPromptOpen = false;
let keyBound = false;

export function setSotyBridge(next: SotyAppBridge): void {
  bridge = next;
}

export function loadSotyData(): SotyData {
  if (sotyCache) return sotyCache;
  try {
    if (typeof localStorage === 'undefined') {
      sotyCache = createEmptyData();
      return sotyCache;
    }
    const raw = localStorage.getItem(SOTY_STORAGE_KEY);
    if (!raw) {
      sotyCache = createEmptyData();
      return sotyCache;
    }
    const parsed = JSON.parse(raw) as Partial<SotyData> | null;
    if (!parsed || typeof parsed !== 'object' || !parsed.years || typeof parsed.years !== 'object') {
      sotyCache = createEmptyData();
      return sotyCache;
    }
    const years: Record<string, SotyEntry[]> = {};
    for (const [k, list] of Object.entries(parsed.years)) {
      const y = sanitizeYear(k);
      if (!y || !Array.isArray(list)) continue;
      years[y] = list
        .filter((it): it is SotyEntry => Boolean(it && typeof it === 'object' && (it.title || it.fileName || it.id)))
        .map((it) => ({
          id: String(it.id || ''),
          title: String(it.title || it.fileName || 'Untitled'),
          artist: String(it.artist || ''),
          album: String(it.album || ''),
          fileName: String(it.fileName || ''),
          size: Number(it.size) || 0,
          note: String(it.note || ''),
          addedAt: Number(it.addedAt) || Date.now(),
        }));
    }
    const curY = defaultYear();
    if (!Object.keys(years).length) {
      years[curY] = [];
    }
    const activeYear =
      parsed.activeYear && years[parsed.activeYear]
        ? parsed.activeYear
        : Object.keys(years).sort((a, b) => Number(b) - Number(a))[0];
    sotyCache = { activeYear, years };
    return sotyCache;
  } catch {
    sotyCache = createEmptyData();
    return sotyCache;
  }
}

function saveSotyData(data: SotyData): void {
  sotyCache = data;
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(SOTY_STORAGE_KEY, JSON.stringify(data));
    }
  } catch {
    // ignore storage errors
  }
  bridge?.onChanged?.();
}

export function reloadSotyCache(): void {
  sotyCache = null;
  loadSotyData();
  if (modalEl && modalEl.isConnected) {
    renderModal();
  }
}

export function getSotySortedYears(): string[] {
  const data = loadSotyData();
  return Object.keys(data.years).sort((a, b) => Number(b) - Number(a));
}

export function getSotyTotalCount(): number {
  const data = loadSotyData();
  const seen = Object.values(data.years);
  let total = 0;
  for (const list of seen) total += list.length;
  return total;
}

export function getSotyActiveYearSummary(): { year: string; count: number; total: number } {
  const data = loadSotyData();
  const list = data.years[data.activeYear] || [];
  return { year: data.activeYear, count: list.length, total: getSotyTotalCount() };
}

export function matchesSotyEntry(a: SotyEntry, b: Pick<SotyEntry, 'id' | 'fileName' | 'size' | 'title' | 'artist'>): boolean {
  if (a.id && b.id && a.id === b.id) return true;
  const kA = makeNameSizeKey(a.fileName, a.size);
  const kB = makeNameSizeKey(b.fileName, b.size);
  if (kA && kB && kA === kB) return true;
  const tA = normalizeStr(a.title);
  const tB = normalizeStr(b.title);
  const arA = normalizeStr(a.artist);
  const arB = normalizeStr(b.artist);
  if (tA && tB && tA === tB && arA && arB && arA === arB && arA !== '<unknown>') return true;
  return false;
}

export function resolveLiveFileForSoty(
  item: SotyEntry,
  audioEntries: SotyAudioFile[],
  getMeta: (id: string) => SotyTrackMeta | null,
): { file: SotyAudioFile; meta: SotyTrackMeta | null } | null {
  // 1. Exact ID match
  const byId = audioEntries.find((f) => f.id === item.id);
  if (byId) return { file: byId, meta: getMeta(byId.id) };

  // 2. File name + size match
  const itemKey = makeNameSizeKey(item.fileName, item.size);
  if (itemKey) {
    const byNameSize = audioEntries.find((f) => makeNameSizeKey(f.name, f.size) === itemKey);
    if (byNameSize) return { file: byNameSize, meta: getMeta(byNameSize.id) };
  }

  // 3. Title + artist match (cross-device backup restore)
  const tTarget = normalizeStr(item.title);
  const aTarget = normalizeStr(item.artist);
  if (tTarget && aTarget && aTarget !== '<unknown>') {
    const byMeta = audioEntries.find((f) => {
      const m = getMeta(f.id);
      return m && normalizeStr(m.title) === tTarget && normalizeStr(m.artist) === aTarget;
    });
    if (byMeta) return { file: byMeta, meta: getMeta(byMeta.id) };
  }

  // 4. Title-only fallback (when ID3 artist hasn't loaded yet)
  if (tTarget) {
    const byTitle = audioEntries.find((f) => {
      const m = getMeta(f.id);
      const liveTitle = normalizeStr(m?.title || f.name.replace(/\.[^.]+$/, ''));
      return liveTitle === tTarget;
    });
    if (byTitle) return { file: byTitle, meta: getMeta(byTitle.id) };
  }

  return null;
}

export function addSongToYear(year: string, entry: SotyEntry): { added: boolean; year: string } {
  const cleanYear = sanitizeYear(year) || defaultYear();
  const data = loadSotyData();
  if (!data.years[cleanYear]) {
    data.years[cleanYear] = [];
  }
  const list = data.years[cleanYear];
  if (list.some((existing) => matchesSotyEntry(existing, entry))) {
    return { added: false, year: cleanYear };
  }
  list.push(entry);
  data.activeYear = cleanYear;
  saveSotyData(data);
  return { added: true, year: cleanYear };
}

export function addTrackIdToActiveYear(trackId: string, yearOverride?: string): void {
  if (!bridge || !trackId) return;
  const files = bridge.getAudioEntries();
  const file = files.find((f) => f.id === trackId);
  if (!file) {
    bridge.showToast('Song not found in library.');
    return;
  }
  const meta = bridge.getTrackMeta(trackId);
  const data = loadSotyData();
  const targetYear = sanitizeYear(yearOverride || data.activeYear) || defaultYear();
  const title = (meta?.title || file.name.replace(/\.[^.]+$/, '')).trim();
  const artist = meta?.artist && meta.artist !== '<unknown>' ? meta.artist.trim() : '';
  const album = meta?.album && meta.album !== '<unknown>' ? meta.album.trim() : '';
  const res = addSongToYear(targetYear, {
    id: file.id,
    title,
    artist,
    album,
    fileName: file.name,
    size: file.size || 0,
    note: '',
    addedAt: Date.now(),
  });
  if (res.added) {
    bridge.showToast(`Added "${title}" to Songs of ${res.year}`);
  } else {
    bridge.showToast(`Already in Songs of ${res.year}`);
  }
  if (modalEl && modalEl.isConnected) {
    renderModal();
  }
}

export function moveSotyEntry(year: string, index: number, delta: -1 | 1): boolean {
  const data = loadSotyData();
  const list = data.years[year];
  if (!list) return false;
  const target = index + delta;
  if (index < 0 || index >= list.length || target < 0 || target >= list.length) return false;
  const [moved] = list.splice(index, 1);
  list.splice(target, 0, moved);
  saveSotyData(data);
  return true;
}

export function removeSotyEntry(year: string, index: number): boolean {
  const data = loadSotyData();
  const list = data.years[year];
  if (!list || index < 0 || index >= list.length) return false;
  list.splice(index, 1);
  saveSotyData(data);
  return true;
}

export function setSotyNote(year: string, index: number, note: string): boolean {
  const data = loadSotyData();
  const list = data.years[year];
  if (!list || !list[index]) return false;
  list[index].note = note.trim().slice(0, 140);
  saveSotyData(data);
  return true;
}

export function formatSotyShareText(year: string): string {
  const data = loadSotyData();
  const list = data.years[year] || [];
  if (!list.length) return `Songs of ${year}\n(No songs added yet)`;
  const lines = [`Songs of the Year · ${year}`, ''];
  list.forEach((item, i) => {
    const artist = item.artist ? ` — ${item.artist}` : '';
    lines.push(`${i + 1}. ${item.title}${artist}`);
    if (item.note) lines.push(`   "${item.note}"`);
  });
  return lines.join('\n');
}

function ensureStyles(): void {
  if (styleInjected || typeof document === 'undefined') return;
  styleInjected = true;
  const el = document.createElement('style');
  el.id = 'nx-soty-style';
  el.textContent = `
    #nx-soty-backdrop {
      position: fixed;
      inset: 0;
      z-index: 28;
      display: flex;
      flex-direction: column;
      background:
        radial-gradient(120% 42% at 50% 0%, rgba(250, 204, 21, 0.11) 0%, rgba(9, 9, 13, 0.98) 52%),
        #07070a;
      color: #f5f5f7;
      font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      overflow: hidden;
    }
    .nx-soty-window {
      width: 100%;
      height: 100%;
      max-width: 100%;
      max-height: 100%;
      display: flex;
      flex-direction: column;
      background: transparent;
      border: 0;
      border-radius: 0;
      overflow: hidden;
    }
    .nx-soty-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: max(env(safe-area-inset-top, 14px), 14px) 18px 14px;
      border-bottom: 1px solid rgba(255, 255, 255, 0.09);
      background: rgba(10, 10, 14, 0.85);
      backdrop-filter: blur(14px);
      -webkit-backdrop-filter: blur(14px);
      flex-shrink: 0;
    }
    .nx-soty-back {
      height: 36px;
      padding: 0 12px 0 8px;
      border-radius: 10px;
      border: 1px solid rgba(255, 255, 255, 0.14);
      background: rgba(255, 255, 255, 0.06);
      color: #fff;
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 5px;
      flex-shrink: 0;
      transition: background 140ms ease;
    }
    .nx-soty-back:hover { background: rgba(255, 255, 255, 0.14); }
    .nx-soty-title-box {
      display: flex;
      align-items: center;
      gap: 11px;
      min-width: 0;
      flex: 1;
    }
    .nx-soty-trophy {
      width: 38px;
      height: 38px;
      border-radius: 11px;
      background: linear-gradient(145deg, rgba(250, 204, 21, 0.25), rgba(217, 119, 6, 0.14));
      border: 1px solid rgba(250, 204, 21, 0.4);
      display: flex;
      align-items: center;
      justify-content: center;
      color: #fde047;
      flex-shrink: 0;
    }
    .nx-soty-h1 {
      font-size: 18px;
      font-weight: 800;
      letter-spacing: -0.02em;
      margin: 0;
      color: #fff;
      line-height: 1.2;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .nx-soty-sub {
      font-size: 12px;
      color: rgba(255, 255, 255, 0.62);
      margin-top: 2px;
    }
    .nx-soty-years {
      display: flex;
      align-items: center;
      gap: 8px;
      overflow-x: auto;
      padding: 12px 18px;
      border-bottom: 1px solid rgba(255, 255, 255, 0.08);
      scrollbar-width: none;
      flex-shrink: 0;
    }
    .nx-soty-years::-webkit-scrollbar { display: none; }
    .nx-soty-ytab {
      border: 1px solid rgba(255, 255, 255, 0.14);
      background: rgba(255, 255, 255, 0.05);
      color: rgba(255, 255, 255, 0.78);
      border-radius: 999px;
      padding: 7px 15px;
      font-size: 13px;
      font-weight: 700;
      cursor: pointer;
      white-space: nowrap;
      flex-shrink: 0;
      transition: background 140ms ease, border-color 140ms ease, color 140ms ease;
    }
    .nx-soty-ytab:hover { background: rgba(255, 255, 255, 0.12); color: #fff; }
    .nx-soty-ytab.is-active {
      background: rgba(250, 204, 21, 0.22);
      border-color: rgba(250, 204, 21, 0.65);
      color: #fef08a;
    }
    .nx-soty-ytab.is-add {
      border-style: dashed;
      color: rgba(255, 255, 255, 0.75);
    }
    .nx-soty-actions {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
      padding: 12px 18px;
      border-bottom: 1px solid rgba(255, 255, 255, 0.08);
      flex-shrink: 0;
    }
    .nx-soty-btn {
      border: 1px solid rgba(255, 255, 255, 0.16);
      background: rgba(255, 255, 255, 0.07);
      color: #f4f4f6;
      border-radius: 10px;
      height: 38px;
      padding: 0 14px;
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 6px;
      transition: background 140ms ease, transform 100ms ease;
    }
    .nx-soty-btn:hover:not(:disabled) { background: rgba(255, 255, 255, 0.15); }
    .nx-soty-btn:active:not(:disabled) { transform: scale(0.97); }
    .nx-soty-btn:disabled { opacity: 0.4; cursor: not-allowed; }
    .nx-soty-btn.is-gold {
      background: linear-gradient(135deg, #facc15, #f59e0b);
      color: #140f02;
      border-color: transparent;
      font-weight: 800;
    }
    .nx-soty-btn.is-gold:hover:not(:disabled) { filter: brightness(1.06); }
    .nx-soty-body {
      flex: 1;
      min-height: 0;
      overflow-y: auto;
      padding: 14px 18px 180px;
      display: flex;
      flex-direction: column;
      gap: 10px;
    }
    @media (min-width: 768px) {
      .nx-soty-head { padding: 18px 28px 16px; }
      .nx-soty-years { padding: 12px 28px; }
      .nx-soty-actions { padding: 12px 28px; }
      .nx-soty-body { padding: 18px 28px 116px; }
    }
    .nx-soty-row {
      display: flex;
      align-items: center;
      gap: 12px;
      padding: 10px 12px;
      border-radius: 14px;
      border: 1px solid rgba(255, 255, 255, 0.09);
      background: rgba(255, 255, 255, 0.04);
      transition: background 140ms ease, border-color 140ms ease;
    }
    .nx-soty-row:hover { background: rgba(255, 255, 255, 0.075); }
    .nx-soty-row.rank-1 {
      border-color: rgba(250, 204, 21, 0.48);
      background: linear-gradient(90deg, rgba(250, 204, 21, 0.14) 0%, rgba(255, 255, 255, 0.04) 70%);
    }
    .nx-soty-row.rank-2 {
      border-color: rgba(226, 232, 240, 0.35);
      background: linear-gradient(90deg, rgba(226, 232, 240, 0.1) 0%, rgba(255, 255, 255, 0.04) 70%);
    }
    .nx-soty-row.rank-3 {
      border-color: rgba(217, 119, 6, 0.4);
      background: linear-gradient(90deg, rgba(217, 119, 6, 0.12) 0%, rgba(255, 255, 255, 0.04) 70%);
    }
    .nx-soty-rank {
      width: 28px;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 15px;
      font-weight: 800;
      text-align: center;
      color: rgba(255, 255, 255, 0.55);
      flex-shrink: 0;
    }
    .nx-soty-row.rank-1 .nx-soty-rank { color: #fde047; font-size: 18px; }
    .nx-soty-row.rank-2 .nx-soty-rank { color: #e2e8f0; font-size: 16px; }
    .nx-soty-row.rank-3 .nx-soty-rank { color: #fb923c; font-size: 16px; }
    .nx-soty-art {
      width: 44px;
      height: 44px;
      border-radius: 10px;
      background: rgba(255, 255, 255, 0.08);
      border: 1px solid rgba(255, 255, 255, 0.1);
      overflow: hidden;
      flex-shrink: 0;
      display: flex;
      align-items: center;
      justify-content: center;
      color: rgba(255, 255, 255, 0.45);
      font-size: 16px;
    }
    .nx-soty-art img { width: 100%; height: 100%; object-fit: cover; display: block; }
    .nx-soty-info {
      min-width: 0;
      flex: 1;
      cursor: pointer;
    }
    .nx-soty-song {
      font-size: 14.5px;
      font-weight: 700;
      color: #fff;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .nx-soty-artist {
      font-size: 12px;
      color: rgba(255, 255, 255, 0.62);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      margin-top: 1px;
    }
    .nx-soty-note {
      font-size: 12px;
      color: #fde68a;
      margin-top: 4px;
      font-style: italic;
      opacity: 0.9;
    }
    .nx-soty-row-actions {
      display: flex;
      align-items: center;
      gap: 4px;
      flex-shrink: 0;
    }
    .nx-soty-iconbtn {
      width: 28px;
      height: 28px;
      border-radius: 8px;
      border: 1px solid rgba(255, 255, 255, 0.1);
      background: rgba(0, 0, 0, 0.25);
      color: rgba(255, 255, 255, 0.78);
      font-size: 12px;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
    }
    .nx-soty-iconbtn:hover:not(:disabled) { background: rgba(255, 255, 255, 0.16); color: #fff; }
    .nx-soty-iconbtn:disabled { opacity: 0.3; cursor: not-allowed; }
    .nx-soty-iconbtn.is-danger:hover { background: rgba(239, 68, 68, 0.25); border-color: rgba(239, 68, 68, 0.5); color: #fca5a5; }
    .nx-soty-input {
      width: 100%;
      height: 36px;
      border-radius: 10px;
      border: 1px solid rgba(255, 255, 255, 0.16);
      background: rgba(0, 0, 0, 0.36);
      color: #fff;
      padding: 0 11px;
      font-size: 13px;
      outline: none;
      box-sizing: border-box;
    }
    .nx-soty-input:focus { border-color: #facc15; }
    .nx-soty-picker-item {
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 8px 10px;
      border-radius: 10px;
      border: 1px solid rgba(255, 255, 255, 0.07);
      background: rgba(255, 255, 255, 0.03);
      cursor: pointer;
    }
    .nx-soty-picker-item:hover { background: rgba(255, 255, 255, 0.08); }
    .nx-soty-empty {
      margin: auto;
      text-align: center;
      padding: 40px 20px;
      color: rgba(255, 255, 255, 0.64);
      max-width: 360px;
    }
    .nx-soty-empty h3 {
      margin: 0 0 6px;
      color: #fff;
      font-size: 17px;
      font-weight: 700;
    }
    .nx-soty-empty p {
      margin: 0;
      font-size: 13px;
      line-height: 1.5;
    }
  `;
  document.head.appendChild(el);
}

function makeTrophySvg(): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '20');
  svg.setAttribute('height', '20');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  for (const d of [
    'M6 9H4.5a2.5 2.5 0 0 1 0-5H6',
    'M18 9h1.5a2.5 2.5 0 0 0 0-5H18',
    'M4 22h16',
    'M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22',
    'M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22',
    'M18 2H6v7a6 6 0 0 0 12 0V2Z',
  ]) {
    const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p.setAttribute('d', d);
    svg.appendChild(p);
  }
  return svg;
}

function renderModal(): void {
  if (!modalEl) return;
  const data = loadSotyData();
  const years = getSotySortedYears();
  const year = data.activeYear;
  const list = data.years[year] || [];
  const audioEntries = bridge?.getAudioEntries() || [];
  const getMeta = (id: string) => bridge?.getTrackMeta(id) || null;

  modalEl.innerHTML = '';

  const win = document.createElement('div');
  win.className = 'nx-soty-window';
  win.onclick = (e) => e.stopPropagation();

  // Header (full-page view bar with Back button)
  const head = document.createElement('div');
  head.className = 'nx-soty-head';

  const backBtn = document.createElement('button');
  backBtn.type = 'button';
  backBtn.className = 'nx-soty-back';
  backBtn.setAttribute('aria-label', 'Back');
  backBtn.textContent = '‹ Back';
  backBtn.onclick = () => closeSongsOfYearModal();

  const tb = document.createElement('div');
  tb.className = 'nx-soty-title-box';
  const trIcon = document.createElement('div');
  trIcon.className = 'nx-soty-trophy';
  trIcon.appendChild(makeTrophySvg());
  const textBox = document.createElement('div');
  textBox.style.minWidth = '0';
  const h1 = document.createElement('h2');
  h1.className = 'nx-soty-h1';
  h1.textContent = `Songs of the Year · ${year}`;
  const sub = document.createElement('div');
  sub.className = 'nx-soty-sub';
  sub.textContent = `${list.length} ranked ${list.length === 1 ? 'song' : 'songs'} · Saved automatically in backups`;
  textBox.append(h1, sub);
  tb.append(trIcon, textBox);

  head.append(backBtn, tb);
  win.appendChild(head);

  // Year tabs bar
  const yearsBar = document.createElement('div');
  yearsBar.className = 'nx-soty-years';
  for (const y of years) {
    const tab = document.createElement('button');
    tab.type = 'button';
    tab.className = `nx-soty-ytab ${y === year ? 'is-active' : ''}`;
    const c = (data.years[y] || []).length;
    tab.textContent = c > 0 ? `${y} (${c})` : y;
    tab.onclick = () => {
      data.activeYear = y;
      pickerOpen = false;
      editingNoteKey = '';
      newYearPromptOpen = false;
      saveSotyData(data);
      renderModal();
    };
    yearsBar.appendChild(tab);
  }
  const addYearBtn = document.createElement('button');
  addYearBtn.type = 'button';
  addYearBtn.className = 'nx-soty-ytab is-add';
  addYearBtn.textContent = '+ Year';
  addYearBtn.onclick = () => {
    newYearPromptOpen = !newYearPromptOpen;
    pickerOpen = false;
    renderModal();
  };
  yearsBar.appendChild(addYearBtn);
  win.appendChild(yearsBar);

  // Inline new-year creator
  if (newYearPromptOpen) {
    const nyBar = document.createElement('div');
    nyBar.className = 'nx-soty-actions';
    const inp = document.createElement('input');
    inp.type = 'text';
    inp.inputMode = 'numeric';
    inp.maxLength = 4;
    inp.placeholder = 'Enter year (e.g. 2025)';
    inp.className = 'nx-soty-input';
    inp.style.maxWidth = '180px';
    const createBtn = document.createElement('button');
    createBtn.type = 'button';
    createBtn.className = 'nx-soty-btn is-gold';
    createBtn.textContent = 'Create Year';
    const submitYear = () => {
      const y = sanitizeYear(inp.value);
      if (!y) {
        bridge?.showToast('Enter a 4-digit year (e.g. 2025).');
        return;
      }
      if (!data.years[y]) data.years[y] = [];
      data.activeYear = y;
      newYearPromptOpen = false;
      saveSotyData(data);
      renderModal();
    };
    createBtn.onclick = submitYear;
    inp.onkeydown = (e) => {
      if (e.key === 'Enter') submitYear();
    };
    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'nx-soty-btn';
    cancelBtn.textContent = 'Cancel';
    cancelBtn.onclick = () => {
      newYearPromptOpen = false;
      renderModal();
    };
    nyBar.append(inp, createBtn, cancelBtn);
    win.appendChild(nyBar);
    setTimeout(() => inp.focus(), 20);
  }

  // Action bar
  const actions = document.createElement('div');
  actions.className = 'nx-soty-actions';

  const addBtn = document.createElement('button');
  addBtn.type = 'button';
  addBtn.className = 'nx-soty-btn is-gold';
  addBtn.textContent = pickerOpen ? 'Back to List' : '+ Add Songs';
  addBtn.onclick = () => {
    pickerOpen = !pickerOpen;
    pickerQuery = '';
    pickerSelectedIds.clear();
    newYearPromptOpen = false;
    renderModal();
  };
  actions.appendChild(addBtn);

  const playableIds = list
    .map((it) => resolveLiveFileForSoty(it, audioEntries, getMeta)?.file.id || '')
    .filter(Boolean);

  if (!pickerOpen && playableIds.length > 0) {
    const playAllBtn = document.createElement('button');
    playAllBtn.type = 'button';
    playAllBtn.className = 'nx-soty-btn';
    playAllBtn.textContent = 'Play All';
    playAllBtn.onclick = () => {
      bridge?.playTrack(playableIds[0], playableIds);
      bridge?.showToast(`Playing Songs of ${year} (${playableIds.length})`);
    };
    const shuffleBtn = document.createElement('button');
    shuffleBtn.type = 'button';
    shuffleBtn.className = 'nx-soty-btn';
    shuffleBtn.textContent = 'Shuffle';
    shuffleBtn.onclick = () => {
      const shuffled = [...playableIds];
      for (let i = shuffled.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
      }
      bridge?.playTrack(shuffled[0], shuffled);
      bridge?.showToast(`Shuffling Songs of ${year}`);
    };
    actions.append(playAllBtn, shuffleBtn);
  }

  if (!pickerOpen && list.length > 0) {
    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'nx-soty-btn';
    copyBtn.style.marginLeft = 'auto';
    copyBtn.textContent = 'Copy List';
    copyBtn.onclick = async () => {
      try {
        await navigator.clipboard.writeText(formatSotyShareText(year));
        bridge?.showToast(`Copied Songs of ${year} list.`);
      } catch {
        bridge?.showToast('Could not copy automatically.');
      }
    };
    actions.appendChild(copyBtn);
  }

  win.appendChild(actions);

  // Body
  const body = document.createElement('div');
  body.className = 'nx-soty-body steady-scroll';

  if (pickerOpen) {
    renderPickerBody(body, year, audioEntries, getMeta);
  } else if (list.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'nx-soty-empty';
    const h3 = document.createElement('h3');
    h3.textContent = `No best songs for ${year} yet`;
    const p = document.createElement('p');
    p.textContent = 'Tap "+ Add Songs" to pick your favorite tracks of the year, rank them #1 onward, and add a personal note to remember each one.';
    empty.append(h3, p);
    body.appendChild(empty);
  } else {
    list.forEach((item, idx) => {
      const match = resolveLiveFileForSoty(item, audioEntries, getMeta);
      const liveMeta = match?.meta || null;
      const row = document.createElement('div');
      row.className = `nx-soty-row ${idx === 0 ? 'rank-1' : idx === 1 ? 'rank-2' : idx === 2 ? 'rank-3' : ''}`;

      const rank = document.createElement('div');
      rank.className = 'nx-soty-rank';
      rank.textContent = `${idx + 1}`;

      const art = document.createElement('div');
      art.className = 'nx-soty-art';
      if (liveMeta?.coverUrl) {
        const img = document.createElement('img');
        img.src = liveMeta.coverUrl;
        img.alt = item.title;
        img.referrerPolicy = 'no-referrer';
        art.appendChild(img);
      } else {
        art.textContent = '♪';
      }

      const info = document.createElement('div');
      info.className = 'nx-soty-info';
      info.onclick = () => {
        if (match) {
          bridge?.playTrack(match.file.id, playableIds);
        } else {
          bridge?.showToast('Re-add this song file to play it.');
        }
      };
      const songEl = document.createElement('div');
      songEl.className = 'nx-soty-song';
      songEl.textContent = liveMeta?.title || item.title;
      const artistEl = document.createElement('div');
      artistEl.className = 'nx-soty-artist';
      const displayArtist =
        (liveMeta?.artist && liveMeta.artist !== '<unknown>' ? liveMeta.artist : item.artist) ||
        'Unknown Artist';
      artistEl.textContent = match ? displayArtist : `${displayArtist} · Re-add file to play`;
      info.append(songEl, artistEl);

      const noteKey = `${year}:${idx}`;
      if (editingNoteKey === noteKey) {
        const noteInput = document.createElement('input');
        noteInput.type = 'text';
        noteInput.className = 'nx-soty-input';
        noteInput.style.marginTop = '6px';
        noteInput.style.height = '30px';
        noteInput.style.fontSize = '12px';
        noteInput.maxLength = 140;
        noteInput.value = item.note;
        noteInput.placeholder = 'Why is this a Song of the Year?';
        noteInput.onclick = (e) => e.stopPropagation();
        const commit = () => {
          setSotyNote(year, idx, noteInput.value);
          editingNoteKey = '';
          renderModal();
        };
        noteInput.onkeydown = (e) => {
          if (e.key === 'Enter') commit();
          if (e.key === 'Escape') {
            editingNoteKey = '';
            renderModal();
          }
        };
        noteInput.onblur = commit;
        info.appendChild(noteInput);
        setTimeout(() => noteInput.focus(), 10);
      } else if (item.note) {
        const noteEl = document.createElement('div');
        noteEl.className = 'nx-soty-note';
        noteEl.textContent = `"${item.note}"`;
        info.appendChild(noteEl);
      }

      const rowActs = document.createElement('div');
      rowActs.className = 'nx-soty-row-actions';

      const noteBtn = document.createElement('button');
      noteBtn.type = 'button';
      noteBtn.className = 'nx-soty-iconbtn';
      noteBtn.title = item.note ? 'Edit note' : 'Add note';
      noteBtn.textContent = '✎';
      noteBtn.onclick = () => {
        editingNoteKey = editingNoteKey === noteKey ? '' : noteKey;
        renderModal();
      };

      const upBtn = document.createElement('button');
      upBtn.type = 'button';
      upBtn.className = 'nx-soty-iconbtn';
      upBtn.title = 'Move up';
      upBtn.textContent = '↑';
      upBtn.disabled = idx === 0;
      upBtn.onclick = () => {
        moveSotyEntry(year, idx, -1);
        renderModal();
      };

      const downBtn = document.createElement('button');
      downBtn.type = 'button';
      downBtn.className = 'nx-soty-iconbtn';
      downBtn.title = 'Move down';
      downBtn.textContent = '↓';
      downBtn.disabled = idx === list.length - 1;
      downBtn.onclick = () => {
        moveSotyEntry(year, idx, 1);
        renderModal();
      };

      const rmBtn = document.createElement('button');
      rmBtn.type = 'button';
      rmBtn.className = 'nx-soty-iconbtn is-danger';
      rmBtn.title = 'Remove';
      rmBtn.textContent = '×';
      rmBtn.onclick = () => {
        removeSotyEntry(year, idx);
        renderModal();
      };

      rowActs.append(noteBtn, upBtn, downBtn, rmBtn);
      row.append(rank, art, info, rowActs);
      body.appendChild(row);
    });
  }

  win.appendChild(body);
  modalEl.appendChild(win);
}

function renderPickerBody(
  body: HTMLElement,
  year: string,
  audioEntries: SotyAudioFile[],
  getMeta: (id: string) => SotyTrackMeta | null,
): void {
  const search = document.createElement('input');
  search.type = 'search';
  search.className = 'nx-soty-input';
  search.placeholder = 'Search songs by title, artist, album, or filename...';
  search.value = pickerQuery;

  const confirmRow = document.createElement('div');
  confirmRow.style.display = 'flex';
  confirmRow.style.alignItems = 'center';
  confirmRow.style.justifyContent = 'space-between';
  confirmRow.style.gap = '8px';

  const countEl = document.createElement('span');
  countEl.style.fontSize = '12px';
  countEl.style.color = 'rgba(255,255,255,0.68)';

  const confirmBtn = document.createElement('button');
  confirmBtn.type = 'button';
  confirmBtn.className = 'nx-soty-btn is-gold';
  const updateConfirm = () => {
    const n = pickerSelectedIds.size;
    countEl.textContent = n > 0 ? `${n} selected` : 'Pick songs from your library';
    confirmBtn.textContent = n > 0 ? `Add ${n} to ${year}` : 'Add Selected';
    confirmBtn.disabled = n === 0;
  };
  confirmBtn.onclick = () => {
    let addedCount = 0;
    for (const id of Array.from(pickerSelectedIds)) {
      const f = audioEntries.find((e) => e.id === id);
      if (!f) continue;
      const m = getMeta(id);
      const res = addSongToYear(year, {
        id: f.id,
        title: (m?.title || f.name.replace(/\.[^.]+$/, '')).trim(),
        artist: m?.artist && m.artist !== '<unknown>' ? m.artist.trim() : '',
        album: m?.album && m.album !== '<unknown>' ? m.album.trim() : '',
        fileName: f.name,
        size: f.size || 0,
        note: '',
        addedAt: Date.now(),
      });
      if (res.added) addedCount++;
    }
    pickerSelectedIds.clear();
    pickerOpen = false;
    bridge?.showToast(
      addedCount > 0 ? `Added ${addedCount} ${addedCount === 1 ? 'song' : 'songs'} to ${year}` : 'Already in this year.',
    );
    renderModal();
  };
  confirmRow.append(countEl, confirmBtn);

  const listWrap = document.createElement('div');
  listWrap.style.display = 'flex';
  listWrap.style.flexDirection = 'column';
  listWrap.style.gap = '6px';

  const drawResults = () => {
    listWrap.innerHTML = '';
    const q = pickerQuery.trim().toLowerCase();
    const filtered = audioEntries.filter((f) => {
      if (!q) return true;
      const m = getMeta(f.id);
      return (
        f.name.toLowerCase().includes(q) ||
        (m?.title || '').toLowerCase().includes(q) ||
        (m?.artist || '').toLowerCase().includes(q) ||
        (m?.album || '').toLowerCase().includes(q)
      );
    });
    if (!filtered.length) {
      const em = document.createElement('div');
      em.className = 'nx-soty-empty';
      em.textContent = audioEntries.length ? 'No songs match your search.' : 'No songs in your library yet.';
      listWrap.appendChild(em);
      return;
    }
    const existing = loadSotyData().years[year] || [];
    for (const f of filtered.slice(0, 120)) {
      const m = getMeta(f.id);
      const title = (m?.title || f.name.replace(/\.[^.]+$/, '')).trim();
      const artist = m?.artist && m.artist !== '<unknown>' ? m.artist.trim() : 'Unknown Artist';
      const already = existing.some((it) =>
        matchesSotyEntry(it, { id: f.id, fileName: f.name, size: f.size, title, artist }),
      );

      const label = document.createElement('label');
      label.className = 'nx-soty-picker-item';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.disabled = already;
      cb.checked = already || pickerSelectedIds.has(f.id);
      cb.onchange = () => {
        if (cb.checked) pickerSelectedIds.add(f.id);
        else pickerSelectedIds.delete(f.id);
        updateConfirm();
      };

      const info = document.createElement('div');
      info.style.minWidth = '0';
      info.style.flex = '1';
      const t = document.createElement('div');
      t.className = 'nx-soty-song';
      t.style.fontSize = '13.5px';
      t.textContent = title;
      const a = document.createElement('div');
      a.className = 'nx-soty-artist';
      a.textContent = already ? `${artist} · Already in ${year}` : artist;
      info.append(t, a);
      label.append(cb, info);
      listWrap.appendChild(label);
    }
  };

  search.oninput = () => {
    pickerQuery = search.value;
    drawResults();
  };

  body.append(search, confirmRow, listWrap);
  updateConfirm();
  drawResults();
}

let resizeBound = false;

function alignPageToWorkspace(): void {
  if (!modalEl || typeof document === 'undefined') return;
  const deskMini = document.querySelector('.nexus-hud-desk-mini') as HTMLElement | null;
  if (deskMini) {
    const rect = deskMini.getBoundingClientRect();
    modalEl.style.left = rect.left > 0 ? `${Math.round(rect.left)}px` : '0px';
  } else {
    modalEl.style.left = '0px';
  }
}

export function openSongsOfYearModal(): void {
  ensureStyles();
  if (!keyBound && typeof window !== 'undefined') {
    keyBound = true;
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && modalEl) {
        closeSongsOfYearModal();
      }
    });
  }
  if (!resizeBound && typeof window !== 'undefined') {
    resizeBound = true;
    window.addEventListener('resize', alignPageToWorkspace);
  }
  pickerOpen = false;
  pickerQuery = '';
  pickerSelectedIds.clear();
  editingNoteKey = '';
  newYearPromptOpen = false;

  if (modalEl && modalEl.isConnected) {
    alignPageToWorkspace();
    renderModal();
    return;
  }

  const page = document.createElement('div');
  page.id = 'nx-soty-backdrop';
  page.setAttribute('aria-label', 'Songs of the Year');
  document.body.appendChild(page);
  modalEl = page;
  alignPageToWorkspace();
  renderModal();
}

export function closeSongsOfYearModal(): void {
  if (modalEl) {
    modalEl.remove();
    modalEl = null;
  }
}
