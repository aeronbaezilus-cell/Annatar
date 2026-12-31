/**
 * Storage & Heavy File Breakdown + Smart Queue Rules & Short-Clip Filter for NEXUS #1.
 * Zero backdrop-filter, zero window.alert/confirm.
 */

export interface SqFileEntryLike {
  id: string;
  name: string;
  folderPath?: string;
  size: number;
  lastModified: number;
  category?: string;
  durationSec?: number;
}

export interface SqTrackMetaLike {
  id: string;
  title?: string;
  artist?: string;
  duration?: number;
  lastPlayedAt?: number;
}

export interface StorageAndQueueDeps {
  getAudioEntries: () => SqFileEntryLike[];
  getVideoEntries: () => SqFileEntryLike[];
  getPdfEntries: () => SqFileEntryLike[];
  getTrackMetaMap: () => Record<string, SqTrackMetaLike>;
  getQueueIds: () => string[];
  setQueueIds: (ids: string[]) => void;
  getCurrentTrackId: () => string | null;
  playAudioTrack: (id: string, queueIds?: string[]) => void;
  openVideoEntry: (entry: SqFileEntryLike) => void;
  openPdfEntry: (entry: SqFileEntryLike) => void;
  deleteEntries?: (entries: SqFileEntryLike[]) => Promise<void> | void;
  showToast: (msg: string) => void;
}

export interface SmartQueueRulePref {
  skipShortSec: number; // 0 = off, 15, 30, 45, 60
  autoCleanQueue: boolean;
}

export interface QueueSnapshot {
  id: string;
  name: string;
  trackIds: string[];
  createdAt: number;
  totalDurationSec: number;
}

const RULE_KEY = 'nexus_smart_queue_v1';
const SNAP_KEY = 'nexus_queue_snapshots_v1';
const STYLE_ID = 'nexus-sq-styles';
const STORAGE_MODAL_ID = 'nexus-storage-breakdown-modal';
const QUEUE_MODAL_ID = 'nexus-smart-queue-modal';

const DEFAULT_RULE: SmartQueueRulePref = {
  skipShortSec: 0,
  autoCleanQueue: true,
};

let deps: StorageAndQueueDeps | null = null;
let cachedRule: SmartQueueRulePref | null = null;

export function setStorageAndQueueDeps(next: StorageAndQueueDeps): void {
  deps = next;
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatBytes(bytes: number): string {
  const b = Math.max(0, Number.isFinite(bytes) ? bytes : 0);
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
  if (b < 1024 * 1024 * 1024) return `${(b / (1024 * 1024)).toFixed(1)} MB`;
  return `${(b / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatDuration(sec: number): string {
  const s = Math.max(0, Math.floor(Number.isFinite(sec) ? sec : 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}:${String(rem).padStart(2, '0')}`;
}

export function getSmartQueueRule(): SmartQueueRulePref {
  if (cachedRule) return { ...cachedRule };
  try {
    const raw = JSON.parse(localStorage.getItem(RULE_KEY) || 'null');
    if (raw && typeof raw === 'object') {
      const sec = Math.max(0, Math.min(180, Math.floor(Number((raw as any).skipShortSec) || 0)));
      cachedRule = {
        skipShortSec: sec,
        autoCleanQueue: (raw as any).autoCleanQueue !== false,
      };
      return { ...cachedRule };
    }
  } catch {
    // ignore
  }
  cachedRule = { ...DEFAULT_RULE };
  return { ...cachedRule };
}

export function reloadSmartQueueCache(): SmartQueueRulePref {
  cachedRule = null;
  return getSmartQueueRule();
}

export function setSmartQueueRule(patch: Partial<SmartQueueRulePref>): SmartQueueRulePref {
  const cur = getSmartQueueRule();
  const next: SmartQueueRulePref = {
    skipShortSec:
      patch.skipShortSec !== undefined
        ? Math.max(0, Math.min(180, Math.floor(Number(patch.skipShortSec) || 0)))
        : cur.skipShortSec,
    autoCleanQueue:
      patch.autoCleanQueue !== undefined ? Boolean(patch.autoCleanQueue) : cur.autoCleanQueue,
  };
  cachedRule = next;
  try {
    localStorage.setItem(RULE_KEY, JSON.stringify(next));
  } catch {
    // ignore
  }
  try {
    window.dispatchEvent(new CustomEvent('nexus:smart-queue-changed', { detail: next }));
  } catch {}
  return { ...next };
}

export function getShortClipLabel(): string {
  const s = getSmartQueueRule().skipShortSec;
  return s > 0 ? `<${s}s Skip` : 'Off';
}

export function isShortClipFilterOn(): boolean {
  return getSmartQueueRule().skipShortSec > 0;
}

function getEntryDurationSec(id: string): number {
  if (!deps) return 0;
  const meta = deps.getTrackMetaMap()[id];
  if (meta?.duration && meta.duration > 0) return meta.duration;
  const e = deps.getAudioEntries().find((x) => x.id === id);
  return e?.durationSec && e.durationSec > 0 ? e.durationSec : 0;
}

/**
 * Used by player next/shuffle stepper: returns true if the track has a known
 * duration strictly shorter than `skipShortSec` (and greater than 0.5s).
 */
export function shouldSkipShortTrack(id: string): boolean {
  const threshold = getSmartQueueRule().skipShortSec;
  if (!id || threshold <= 0) return false;
  const dur = getEntryDurationSec(id);
  return dur > 0.5 && dur < threshold;
}

function loadQueueSnapshots(): QueueSnapshot[] {
  try {
    const raw = JSON.parse(localStorage.getItem(SNAP_KEY) || '[]');
    if (!Array.isArray(raw)) return [];
    return raw
      .filter((x) => x && typeof x.id === 'string' && Array.isArray(x.trackIds))
      .slice(0, 30);
  } catch {
    return [];
  }
}

function saveQueueSnapshots(list: QueueSnapshot[]): void {
  try {
    localStorage.setItem(SNAP_KEY, JSON.stringify(list.slice(0, 30)));
  } catch {
    // ignore
  }
}

function injectStyles(): void {
  if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    .nxsq-backdrop {
      position: fixed;
      inset: 0;
      z-index: 97;
      background: rgba(5, 7, 11, 0.88);
      display: flex;
      align-items: flex-end;
      justify-content: center;
      font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      color: #f4f4f5;
      box-sizing: border-box;
    }
    @media (min-width: 640px) {
      .nxsq-backdrop { align-items: center; padding: 16px; }
      .nxsq-sheet { border-radius: 22px !important; max-height: min(89dvh, 740px) !important; }
    }
    .nxsq-sheet {
      width: 100%;
      max-width: 540px;
      max-height: 89dvh;
      display: flex;
      flex-direction: column;
      background: #11141d;
      border: 1px solid #293043;
      border-radius: 22px 22px 0 0;
      overflow: hidden;
      box-sizing: border-box;
    }
    .nxsq-head {
      padding: 14px 16px;
      border-bottom: 1px solid #1f2536;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      flex-shrink: 0;
    }
    .nxsq-title { font-size: 16px; font-weight: 800; color: #ffffff; }
    .nxsq-sub { font-size: 11.5px; color: #94a3b8; margin-top: 2px; }
    .nxsq-close {
      width: 34px; height: 34px; border-radius: 9999px;
      border: 1px solid #30374b; background: #1a1f2c; color: #e4e4e7;
      display: inline-flex; align-items: center; justify-content: center;
      cursor: pointer; font-size: 17px; flex-shrink: 0;
    }
    .nxsq-body {
      flex: 1;
      overflow-y: auto;
      padding: 14px 15px 22px;
      display: flex;
      flex-direction: column;
      gap: 13px;
    }
    .nxsq-card {
      background: #161a25;
      border: 1px solid #262e40;
      border-radius: 15px;
      padding: 13px;
      display: flex;
      flex-direction: column;
      gap: 9px;
    }
    .nxsq-tabs {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 6px;
    }
    .nxsq-tab {
      padding: 8px;
      border-radius: 10px;
      border: 1px solid #282f42;
      background: #161a25;
      color: #a1a1aa;
      font-size: 12px;
      font-weight: 700;
      cursor: pointer;
    }
    .nxsq-tab[data-active="true"] {
      background: #182b42;
      border-color: #38bdf8;
      color: #e0f2fe;
    }
    .nxsq-bar-wrap {
      height: 11px;
      border-radius: 9999px;
      overflow: hidden;
      background: #0d1018;
      display: flex;
      border: 1px solid #242b3c;
    }
    .nxsq-legend {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 8px;
      font-size: 11px;
    }
    .nxsq-leg-item {
      background: #10131c;
      border: 1px solid #23293a;
      border-radius: 10px;
      padding: 7px 8px;
    }
    .nxsq-row {
      background: #161a25;
      border: 1px solid #262d3f;
      border-radius: 13px;
      padding: 10px 12px;
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .nxsq-row-top {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
    }
    .nxsq-row-name {
      font-size: 13px;
      font-weight: 700;
      color: #f4f4f5;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .nxsq-row-meta {
      font-size: 11px;
      color: #94a3b8;
    }
    .nxsq-mini-bar {
      height: 5px;
      border-radius: 9999px;
      background: #0e121b;
      overflow: hidden;
    }
    .nxsq-mini-fill {
      height: 100%;
      border-radius: 9999px;
      background: #38bdf8;
    }
    .nxsq-btn {
      padding: 7px 11px;
      border-radius: 10px;
      border: 1px solid #2e364a;
      background: #1b202e;
      color: #e4e4e7;
      font-size: 11.5px;
      font-weight: 700;
      cursor: pointer;
    }
    .nxsq-btn:hover { background: #242b3d; }
    .nxsq-btn-primary {
      background: #0284c7;
      border-color: #38bdf8;
      color: #ffffff;
    }
    .nxsq-btn-danger {
      background: #45161f;
      border-color: #f43f5e;
      color: #fecdd3;
    }
    .nxsq-chips {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 6px;
    }
    .nxsq-chip {
      padding: 8px 6px;
      border-radius: 10px;
      border: 1px solid #2c3346;
      background: #12151f;
      color: #d4d4d8;
      font-size: 11.5px;
      font-weight: 700;
      cursor: pointer;
      text-align: center;
    }
    .nxsq-chip[data-active="true"] {
      background: #0284c7;
      border-color: #38bdf8;
      color: #ffffff;
    }
    .nxsq-input {
      flex: 1;
      background: #0c0f16;
      border: 1px solid #2c3347;
      border-radius: 10px;
      color: #f4f4f5;
      padding: 8px 11px;
      font-size: 12.5px;
    }
  `;
  document.head.appendChild(style);
}

export function closeStorageBreakdownModal(): void {
  document.getElementById(STORAGE_MODAL_ID)?.remove();
}

export function openStorageBreakdownModal(): void {
  if (typeof document === 'undefined') return;
  injectStyles();
  closeStorageBreakdownModal();

  let tab: 'folders' | 'largest' = 'folders';
  let armedDeleteId: string | null = null;
  let quotaEst: { usage?: number; quota?: number } | null = null;

  const backdrop = document.createElement('div');
  backdrop.id = STORAGE_MODAL_ID;
  backdrop.className = 'nxsq-backdrop';
  const sheet = document.createElement('div');
  sheet.className = 'nxsq-sheet';
  backdrop.appendChild(sheet);

  const cleanup = () => {
    window.removeEventListener('keydown', onKey);
    closeStorageBreakdownModal();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') cleanup();
  };
  window.addEventListener('keydown', onKey);
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) cleanup();
  });

  if (navigator.storage?.estimate) {
    navigator.storage
      .estimate()
      .then((res) => {
        quotaEst = { usage: res.usage, quota: res.quota };
        if (document.getElementById(STORAGE_MODAL_ID)) render();
      })
      .catch(() => {});
  }

  const render = () => {
    const audio = deps?.getAudioEntries() || [];
    const video = deps?.getVideoEntries() || [];
    const pdfs = deps?.getPdfEntries() || [];

    const audioBytes = audio.reduce((acc, x) => acc + Math.max(0, x.size || 0), 0);
    const videoBytes = video.reduce((acc, x) => acc + Math.max(0, x.size || 0), 0);
    const pdfBytes = pdfs.reduce((acc, x) => acc + Math.max(0, x.size || 0), 0);
    const totalBytes = Math.max(1, audioBytes + videoBytes + pdfBytes);

    const aPct = (audioBytes / totalBytes) * 100;
    const vPct = (videoBytes / totalBytes) * 100;
    const pPct = (pdfBytes / totalBytes) * 100;

    type TaggedEntry = SqFileEntryLike & { kind: 'audio' | 'video' | 'pdf' };
    const allTagged: TaggedEntry[] = [
      ...video.map((x) => ({ ...x, kind: 'video' as const })),
      ...audio.map((x) => ({ ...x, kind: 'audio' as const })),
      ...pdfs.map((x) => ({ ...x, kind: 'pdf' as const })),
    ];

    // Group by folder
    const folderMap = new Map<string, { path: string; bytes: number; count: number }>();
    for (const item of allTagged) {
      const fp = (item.folderPath || '').trim() || 'Root / Unsorted';
      const cur = folderMap.get(fp) || { path: fp, bytes: 0, count: 0 };
      cur.bytes += Math.max(0, item.size || 0);
      cur.count += 1;
      folderMap.set(fp, cur);
    }
    const sortedFolders = Array.from(folderMap.values()).sort((a, b) => b.bytes - a.bytes);
    const heaviestFiles = [...allTagged].sort((a, b) => (b.size || 0) - (a.size || 0)).slice(0, 60);

    sheet.innerHTML = `
      <div class="nxsq-head">
        <div>
          <div class="nxsq-title">Storage & Space Breakdown</div>
          <div class="nxsq-sub">${allTagged.length} media files · ${formatBytes(audioBytes + videoBytes + pdfBytes)} indexed</div>
        </div>
        <button type="button" class="nxsq-close" aria-label="Close">×</button>
      </div>

      <div class="nxsq-body">
        <div class="nxsq-card">
          <div class="nxsq-bar-wrap">
            <div style="width:${vPct.toFixed(1)}%;background:#f43f5e"></div>
            <div style="width:${aPct.toFixed(1)}%;background:#38bdf8"></div>
            <div style="width:${pPct.toFixed(1)}%;background:#fbbf24"></div>
          </div>
          <div class="nxsq-legend">
            <div class="nxsq-leg-item">
              <div style="color:#fda4af;font-weight:700">Videos (${video.length})</div>
              <div style="font-size:13px;font-weight:800;margin-top:2px">${formatBytes(videoBytes)}</div>
            </div>
            <div class="nxsq-leg-item">
              <div style="color:#7dd3fc;font-weight:700">Music (${audio.length})</div>
              <div style="font-size:13px;font-weight:800;margin-top:2px">${formatBytes(audioBytes)}</div>
            </div>
            <div class="nxsq-leg-item">
              <div style="color:#fde68a;font-weight:700">Docs (${pdfs.length})</div>
              <div style="font-size:13px;font-weight:800;margin-top:2px">${formatBytes(pdfBytes)}</div>
            </div>
          </div>
          ${
            quotaEst?.quota
              ? `<div style="font-size:11px;color:#94a3b8">App sandbox storage: ${formatBytes(
                  quotaEst.usage || 0,
                )} used of ${formatBytes(quotaEst.quota)} available</div>`
              : ''
          }
        </div>

        <div class="nxsq-tabs">
          <button type="button" class="nxsq-tab" data-sb-tab="folders" data-active="${tab === 'folders'}">By Folder (${sortedFolders.length})</button>
          <button type="button" class="nxsq-tab" data-sb-tab="largest" data-active="${tab === 'largest'}">Heaviest Files (${heaviestFiles.length})</button>
        </div>

        ${
          tab === 'folders'
            ? sortedFolders.length === 0
              ? `<div style="text-align:center;padding:24px;color:#94a3b8;font-size:12.5px">No files in library yet.</div>`
              : sortedFolders
                  .map((f) => {
                    const pct = Math.max(2, (f.bytes / totalBytes) * 100);
                    return `
                  <div class="nxsq-row">
                    <div class="nxsq-row-top">
                      <div class="nxsq-row-name">${escapeHtml(f.path)}</div>
                      <div style="font-size:12px;font-weight:800;color:#7dd3fc;flex-shrink:0">${formatBytes(f.bytes)}</div>
                    </div>
                    <div class="nxsq-row-meta">${f.count} file(s) · ${pct.toFixed(1)}% of library</div>
                    <div class="nxsq-mini-bar"><div class="nxsq-mini-fill" style="width:${pct.toFixed(1)}%"></div></div>
                  </div>
                `;
                  })
                  .join('')
            : heaviestFiles.length === 0
              ? `<div style="text-align:center;padding:24px;color:#94a3b8;font-size:12.5px">No files found.</div>`
              : heaviestFiles
                  .map((f) => {
                    const armed = armedDeleteId === f.id;
                    const badgeColor =
                      f.kind === 'video' ? '#fda4af' : f.kind === 'audio' ? '#7dd3fc' : '#fde68a';
                    return `
                  <div class="nxsq-row">
                    <div class="nxsq-row-top">
                      <div style="min-width:0;flex:1">
                        <div class="nxsq-row-name">${escapeHtml(f.name)}</div>
                        <div class="nxsq-row-meta">
                          <span style="color:${badgeColor};font-weight:700">${f.kind.toUpperCase()}</span>
                          · ${formatBytes(f.size)} · ${escapeHtml(f.folderPath || 'Root')}
                        </div>
                      </div>
                      <div style="display:flex;gap:6px;flex-shrink:0">
                        <button type="button" class="nxsq-btn" data-sb-open="${escapeHtml(f.id)}" data-sb-kind="${f.kind}">Open</button>
                        ${
                          deps?.deleteEntries
                            ? armed
                              ? `<button type="button" class="nxsq-btn nxsq-btn-danger" data-sb-confirm="${escapeHtml(f.id)}">Confirm?</button>`
                              : `<button type="button" class="nxsq-btn" data-sb-arm="${escapeHtml(f.id)}">Delete</button>`
                            : ''
                        }
                      </div>
                    </div>
                  </div>
                `;
                  })
                  .join('')
        }
      </div>
    `;

    sheet.querySelector('.nxsq-close')?.addEventListener('click', cleanup);
    sheet.querySelectorAll('[data-sb-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        tab = btn.getAttribute('data-sb-tab') === 'largest' ? 'largest' : 'folders';
        armedDeleteId = null;
        render();
      });
    });

    sheet.querySelectorAll('[data-sb-open]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-sb-open') || '';
        const kind = btn.getAttribute('data-sb-kind');
        const found = allTagged.find((x) => x.id === id);
        if (!found) return;
        cleanup();
        if (kind === 'video') deps?.openVideoEntry(found);
        else if (kind === 'pdf') deps?.openPdfEntry(found);
        else deps?.playAudioTrack(found.id);
      });
    });

    sheet.querySelectorAll('[data-sb-arm]').forEach((btn) => {
      btn.addEventListener('click', () => {
        armedDeleteId = btn.getAttribute('data-sb-arm');
        render();
      });
    });

    sheet.querySelectorAll('[data-sb-confirm]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-sb-confirm') || '';
        const found = allTagged.find((x) => x.id === id);
        armedDeleteId = null;
        if (!found || !deps?.deleteEntries) return;
        await deps.deleteEntries([found]);
        deps.showToast(`Removed "${found.name}" (${formatBytes(found.size)})`);
        render();
      });
    });
  };

  render();
  document.body.appendChild(backdrop);
}

export function closeSmartQueueModal(): void {
  document.getElementById(QUEUE_MODAL_ID)?.remove();
}

export function openSmartQueueModal(): void {
  if (typeof document === 'undefined') return;
  injectStyles();
  closeSmartQueueModal();

  const backdrop = document.createElement('div');
  backdrop.id = QUEUE_MODAL_ID;
  backdrop.className = 'nxsq-backdrop';
  const sheet = document.createElement('div');
  sheet.className = 'nxsq-sheet';
  backdrop.appendChild(sheet);

  const cleanup = () => {
    window.removeEventListener('keydown', onKey);
    closeSmartQueueModal();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') cleanup();
  };
  window.addEventListener('keydown', onKey);
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) cleanup();
  });

  const render = () => {
    const rule = getSmartQueueRule();
    const audio = deps?.getAudioEntries() || [];
    const metaMap = deps?.getTrackMetaMap() || {};
    const queueIds = deps?.getQueueIds() || [];
    const snapshots = loadQueueSnapshots();

    const shortCountInLib =
      rule.skipShortSec > 0
        ? audio.filter((e) => {
            const d = metaMap[e.id]?.duration || e.durationSec || 0;
            return d > 0.5 && d < rule.skipShortSec;
          }).length
        : 0;

    const shortInQueue =
      rule.skipShortSec > 0 ? queueIds.filter((id) => shouldSkipShortTrack(id)).length : 0;

    const thresholds = [
      { sec: 0, label: 'Off' },
      { sec: 10, label: '< 10s' },
      { sec: 15, label: '< 15s' },
      { sec: 30, label: '< 30s' },
      { sec: 45, label: '< 45s' },
      { sec: 60, label: '< 60s' },
    ];

    sheet.innerHTML = `
      <div class="nxsq-head">
        <div>
          <div class="nxsq-title">Smart Queue & Short-Clip Filter</div>
          <div class="nxsq-sub">Auto-skip short clips during playback & save Up Next queues</div>
        </div>
        <button type="button" class="nxsq-close" aria-label="Close">×</button>
      </div>

      <div class="nxsq-body">
        <div class="nxsq-card">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
            <div>
              <div style="font-size:13.5px;font-weight:700;color:#fff">Auto-Skip Short Clips</div>
              <div style="font-size:11px;color:#94a3b8;margin-top:2px">
                ${
                  rule.skipShortSec > 0
                    ? `Skips clips under ${rule.skipShortSec}s (${shortCountInLib} found in library)`
                    : 'All audio tracks play regardless of length'
                }
              </div>
            </div>
          </div>
          <div class="nxsq-chips">
            ${thresholds
              .map(
                (t) =>
                  `<button type="button" class="nxsq-chip" data-sq-sec="${t.sec}" data-active="${
                    rule.skipShortSec === t.sec
                  }">${t.label}</button>`,
              )
              .join('')}
          </div>
          ${
            queueIds.length > 0
              ? `
            <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:2px">
              <button type="button" class="nxsq-btn" data-sq-clean-q>Clean Current Queue (${queueIds.length} tracks${
                  shortInQueue > 0 ? `, ${shortInQueue} short` : ''
                })</button>
              <button type="button" class="nxsq-btn nxsq-btn-primary" data-sq-play-filtered>Shuffle Full Songs Only</button>
            </div>
          `
              : `<button type="button" class="nxsq-btn nxsq-btn-primary" data-sq-play-filtered>Shuffle Full Songs Only</button>`
          }
        </div>

        <div class="nxsq-card">
          <div style="font-size:13.5px;font-weight:700;color:#fff">Saved Queue Snapshots (${snapshots.length})</div>
          <div style="font-size:11px;color:#94a3b8">Freeze your current Up Next list (${queueIds.length} tracks) and reload it anytime</div>
          <div style="display:flex;gap:8px">
            <input class="nxsq-input" type="text" maxlength="48" placeholder="Queue snapshot name (e.g. Gym Mix)" data-sq-snap-name />
            <button type="button" class="nxsq-btn nxsq-btn-primary" data-sq-save-snap>Save Queue</button>
          </div>
          ${
            snapshots.length === 0
              ? `<div style="font-size:12px;color:#71717a;padding:6px 0">No saved queues yet.</div>`
              : snapshots
                  .map(
                    (s) => `
                  <div class="nxsq-row">
                    <div class="nxsq-row-top">
                      <div style="min-width:0;flex:1">
                        <div class="nxsq-row-name">${escapeHtml(s.name)}</div>
                        <div class="nxsq-row-meta">${s.trackIds.length} tracks · ${formatDuration(
                      s.totalDurationSec,
                    )} · Saved ${new Date(s.createdAt).toLocaleDateString()}</div>
                      </div>
                      <div style="display:flex;gap:6px;flex-shrink:0">
                        <button type="button" class="nxsq-btn nxsq-btn-primary" data-sq-load="${escapeHtml(s.id)}">Load</button>
                        <button type="button" class="nxsq-btn nxsq-btn-danger" data-sq-del="${escapeHtml(s.id)}">×</button>
                      </div>
                    </div>
                  </div>
                `,
                  )
                  .join('')
          }
        </div>
      </div>
    `;

    sheet.querySelector('.nxsq-close')?.addEventListener('click', cleanup);

    sheet.querySelectorAll('[data-sq-sec]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const sec = Number(btn.getAttribute('data-sq-sec')) || 0;
        setSmartQueueRule({ skipShortSec: sec });
        deps?.showToast(sec > 0 ? `Auto-skipping audio clips under ${sec}s` : 'Short-clip filter turned off');
        render();
      });
    });

    sheet.querySelector('[data-sq-clean-q]')?.addEventListener('click', () => {
      const thresh = getSmartQueueRule().skipShortSec || 15;
      const filtered = queueIds.filter((id) => {
        const d = getEntryDurationSec(id);
        return !(d > 0.5 && d < thresh);
      });
      if (filtered.length === 0) {
        deps?.showToast('No longer tracks remained in the queue');
        return;
      }
      const removed = queueIds.length - filtered.length;
      deps?.setQueueIds(filtered);
      deps?.showToast(removed > 0 ? `Removed ${removed} short clip(s) from queue` : 'Queue already clean!');
      render();
    });

    sheet.querySelector('[data-sq-play-filtered]')?.addEventListener('click', () => {
      const thresh = getSmartQueueRule().skipShortSec || 15;
      const pool = audio
        .filter((e) => {
          const d = metaMap[e.id]?.duration || e.durationSec || 0;
          return !(d > 0.5 && d < thresh);
        })
        .map((e) => e.id);
      if (pool.length === 0) {
        deps?.showToast('No matching songs available');
        return;
      }
      for (let i = pool.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [pool[i], pool[j]] = [pool[j], pool[i]];
      }
      deps?.setQueueIds(pool);
      deps?.playAudioTrack(pool[0], pool);
      deps?.showToast(`Playing ${pool.length} full songs (under ${thresh}s excluded)`);
      cleanup();
    });

    sheet.querySelector('[data-sq-save-snap]')?.addEventListener('click', () => {
      const ids = deps?.getQueueIds() || [];
      if (ids.length === 0) {
        deps?.showToast('Active queue is empty — start playing songs first');
        return;
      }
      const inp = sheet.querySelector('[data-sq-snap-name]') as HTMLInputElement | null;
      const name = inp?.value.trim() || `Queue Mix (${new Date().toLocaleDateString()})`;
      const totalSec = ids.reduce((acc, id) => acc + getEntryDurationSec(id), 0);
      const next: QueueSnapshot = {
        id: `qs:${Date.now()}`,
        name,
        trackIds: [...ids],
        createdAt: Date.now(),
        totalDurationSec: Math.round(totalSec),
      };
      saveQueueSnapshots([next, ...snapshots]);
      deps?.showToast(`Saved queue "${name}" (${ids.length} tracks)`);
      render();
    });

    sheet.querySelectorAll('[data-sq-load]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-sq-load') || '';
        const snap = snapshots.find((x) => x.id === id);
        if (!snap) return;
        const available = new Set(audio.map((x) => x.id));
        const valid = snap.trackIds.filter((tid) => available.has(tid));
        if (valid.length === 0) {
          deps?.showToast('None of those saved tracks are currently loaded');
          return;
        }
        deps?.setQueueIds(valid);
        deps?.playAudioTrack(valid[0], valid);
        deps?.showToast(`Loaded "${snap.name}" (${valid.length} tracks)`);
        cleanup();
      });
    });

    sheet.querySelectorAll('[data-sq-del]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-sq-del') || '';
        saveQueueSnapshots(snapshots.filter((x) => x.id !== id));
        render();
      });
    });
  };

  render();
  document.body.appendChild(backdrop);
}

export function mountSmartQueueSettingsCard(container: HTMLElement | null): void {
  if (!container || typeof document === 'undefined') return;
  injectStyles();

  let card = container.querySelector('[data-nxsq-settings-card]') as HTMLDivElement | null;
  if (!card) {
    card = document.createElement('div');
    card.style.cssText =
      'border:1px solid rgba(255,255,255,0.1);background:rgba(24,24,27,0.88);border-radius:16px;padding:14px;display:flex;flex-direction:column;gap:10px;margin-top:10px;';
    card.setAttribute('data-nxsq-settings-card', '1');
    container.appendChild(card);
  }

  const paint = () => {
    if (!card || !card.isConnected) return;
    const rule = getSmartQueueRule();
    card.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:10px">
        <div>
          <div style="font-size:13.5px;font-weight:700;color:#f4f4f5">Short-Clip Auto-Skip & Queue Rules</div>
          <div style="font-size:11px;color:#a1a1aa;margin-top:2px">Automatically skips voice notes or alerts shorter than chosen length</div>
        </div>
        <button type="button" data-nxsq-open style="padding:6px 11px;border-radius:10px;border:1px solid #30374b;background:#1a1f2c;color:#e4e4e7;font-size:11.5px;font-weight:700;cursor:pointer">Queues</button>
      </div>
      <div style="display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:6px">
        ${[0, 15, 30, 45]
          .map(
            (sec) => `
          <button type="button" class="nxsq-chip" data-nxsq-q="${sec}" data-active="${
              rule.skipShortSec === sec
            }">${sec === 0 ? 'Off' : `< ${sec}s`}</button>
        `,
          )
          .join('')}
      </div>
    `;
    card.querySelector('[data-nxsq-open]')?.addEventListener('click', () => openSmartQueueModal());
    card.querySelectorAll('[data-nxsq-q]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const sec = Number(btn.getAttribute('data-nxsq-q')) || 0;
        setSmartQueueRule({ skipShortSec: sec });
        paint();
      });
    });
  };

  paint();
  if (!(card as any)._nxsqBound) {
    (card as any)._nxsqBound = true;
    window.addEventListener('nexus:smart-queue-changed', paint);
  }
}
