/**
 * Video Library Folder Uploader & App-Only Remove-All Videos Modal.
 * Zero external dependencies, zero CSS backdrop-filter (smooth on low-RAM Android & PC).
 * Supports Default Dark, True-Black OLED (#000000), and Cyber HUD themes.
 */

const STYLE_ID = 'nexus-video-tools-styles';
const UPLOAD_MODAL_ID = 'nexus-upload-folder-modal';
const REMOVE_MODAL_ID = 'nexus-remove-all-videos-modal';

export const VIDEO_MANIFEST_KEY = 'nexus_uploaded_videos_manifest_v1';
export const VIDEO_FOLDERS_KEY = 'nexus_video_folders_v1';

const VIDEO_ACCEPT =
  'video/*,.mp4,.m4v,.mkv,.webm,.mov,.avi,.wmv,.flv,.ogv,.ts,.m2ts,.mts,.mpg,.mpeg,.3gp,.srt,.vtt,.ass,.ssa';

export interface VideoManifestRecord {
  id: string;
  name: string;
  relativePath: string;
  folderPath: string;
  size: number;
  lastModified: number;
  mimeType: string;
  nativePath?: string;
  nativeUrl?: string;
  opfsName?: string;
}

export interface UploadToFolderModalOpts {
  getVideoEntries: () => Array<{ folderPath?: string }>;
  getFolders: () => string[];
  createFolder: (parentPath: string, name: string) => void;
  uploadToFolder: (
    folderPath: string,
    files: FileList,
    opts?: { allowVideos?: boolean },
  ) => void;
  onFolderSelected?: (folderPath: string) => void;
  onToast?: (msg: string) => void;
}

export interface RemoveAllVideosModalOpts {
  getVideoCount: () => number;
  removeAllUploadedVideos: () => Promise<number>;
  onToast?: (msg: string) => void;
}

function escHtml(s: string): string {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function cleanFolderName(raw: string): string {
  return String(raw || '')
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function loadCustomVideoFolders(): string[] {
  try {
    const raw = localStorage.getItem(VIDEO_FOLDERS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return Array.from(
      new Set(
        parsed
          .map((x) => String(x || '').replace(/^\/+|\/+$/g, '').trim())
          .filter((x) => x && x !== 'Internal Storage'),
      ),
    ).sort((a, b) => a.localeCompare(b));
  } catch {
    return [];
  }
}

export function saveCustomVideoFolder(folderPath: string): string[] {
  const clean = String(folderPath || '').replace(/^\/+|\/+$/g, '').trim();
  const list = loadCustomVideoFolders();
  if (!clean || clean === 'Internal Storage') return list;
  const next = Array.from(new Set([...list, clean])).sort((a, b) => a.localeCompare(b));
  try {
    localStorage.setItem(VIDEO_FOLDERS_KEY, JSON.stringify(next));
  } catch {
    // ignore storage errors
  }
  return next;
}

export function loadVideoManifest(): VideoManifestRecord[] {
  try {
    const raw = localStorage.getItem(VIDEO_MANIFEST_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((x) => x && typeof x.id === 'string' && typeof x.name === 'string');
  } catch {
    return [];
  }
}

export function saveVideoManifestRecords(records: VideoManifestRecord[]): void {
  try {
    localStorage.setItem(VIDEO_MANIFEST_KEY, JSON.stringify(records));
  } catch {
    // ignore quota errors
  }
}

export function upsertVideoManifestRecords(incoming: VideoManifestRecord[]): void {
  if (!incoming || incoming.length === 0) return;
  const map = new Map<string, VideoManifestRecord>();
  for (const r of loadVideoManifest()) {
    if (r && r.id) map.set(r.id, r);
  }
  for (const r of incoming) {
    if (!r || !r.id || !r.name) continue;
    // Persist backup manifest primarily for nativePath / opfsName entries so restarts always remember them
    if (!r.nativePath && !r.opfsName) continue;
    map.set(r.id, {
      id: r.id,
      name: r.name,
      relativePath: r.relativePath || r.name,
      folderPath: r.folderPath || '',
      size: Number(r.size) || 0,
      lastModified: Number(r.lastModified) || Date.now(),
      mimeType: r.mimeType || 'video/mp4',
      nativePath: r.nativePath || undefined,
      nativeUrl: r.nativeUrl || undefined,
      opfsName: r.opfsName || undefined,
    });
  }
  saveVideoManifestRecords(Array.from(map.values()));
}

export function removeVideoManifestIds(ids: string[]): void {
  if (!ids || ids.length === 0) return;
  const drop = new Set(ids);
  const kept = loadVideoManifest().filter((r) => !drop.has(r.id));
  saveVideoManifestRecords(kept);
}

export function clearVideoManifest(): void {
  try {
    localStorage.removeItem(VIDEO_MANIFEST_KEY);
  } catch {
    // ignore
  }
}

function injectStyles(): void {
  if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    .nxvt-backdrop {
      position: fixed;
      inset: 0;
      z-index: 95;
      background: rgba(5, 6, 10, 0.88);
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 14px;
      box-sizing: border-box;
      font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    }
    .nxvt-panel {
      width: 100%;
      max-width: 480px;
      max-height: min(86dvh, 720px);
      display: flex;
      flex-direction: column;
      border-radius: 18px;
      border: 1px solid #2b3040;
      background: #12141b;
      color: #f4f4f5;
      overflow: hidden;
      box-shadow: 0 24px 60px rgba(0, 0, 0, 0.72);
    }
    .nxvt-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 14px 16px;
      border-bottom: 1px solid #232735;
      flex-shrink: 0;
    }
    .nxvt-title {
      margin: 0;
      font-size: 16px;
      font-weight: 700;
      color: #ffffff;
    }
    .nxvt-sub {
      margin: 2px 0 0;
      font-size: 12px;
      color: #9ca3af;
      line-height: 1.35;
    }
    .nxvt-close {
      width: 36px;
      height: 36px;
      border-radius: 999px;
      border: 1px solid #313748;
      background: #1b1e29;
      color: #e4e4e7;
      font-size: 18px;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }
    .nxvt-close:hover { background: #262a3a; }
    .nxvt-body {
      padding: 14px 16px;
      overflow-y: auto;
      display: flex;
      flex-direction: column;
      gap: 12px;
      flex: 1;
      min-height: 0;
    }
    .nxvt-new-row {
      display: flex;
      gap: 8px;
      align-items: center;
    }
    .nxvt-input {
      flex: 1;
      min-width: 0;
      min-height: 40px;
      border-radius: 10px;
      border: 1px solid #303647;
      background: #0b0d12;
      color: #ffffff;
      font-size: 13px;
      padding: 0 12px;
      outline: none;
    }
    .nxvt-input:focus { border-color: #60a5fa; }
    .nxvt-btn {
      min-height: 40px;
      padding: 0 14px;
      border-radius: 10px;
      border: 1px solid #32384a;
      background: #1d212e;
      color: #f4f4f5;
      font-size: 12.5px;
      font-weight: 600;
      cursor: pointer;
      white-space: nowrap;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
    }
    .nxvt-btn:hover:not(:disabled) { background: #282d3f; }
    .nxvt-btn-primary {
      background: #2563eb;
      border-color: #3b82f6;
      color: #ffffff;
    }
    .nxvt-btn-primary:hover:not(:disabled) { background: #1d4ed8; }
    .nxvt-btn-danger {
      background: #dc2626;
      border-color: #ef4444;
      color: #ffffff;
    }
    .nxvt-btn-danger:hover:not(:disabled) { background: #b91c1c; }
    .nxvt-btn:disabled { opacity: 0.55; cursor: not-allowed; }
    .nxvt-list {
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .nxvt-folder-row {
      width: 100%;
      min-height: 50px;
      border-radius: 12px;
      border: 1px solid #252a38;
      background: #171a23;
      padding: 8px 10px 8px 12px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      box-sizing: border-box;
    }
    .nxvt-folder-row:hover { border-color: #3b82f6; }
    .nxvt-folder-left {
      display: flex;
      align-items: center;
      gap: 10px;
      min-width: 0;
      flex: 1;
    }
    .nxvt-folder-ic {
      width: 34px;
      height: 34px;
      border-radius: 9px;
      background: #231e11;
      border: 1px solid #4d3e18;
      color: #fcd34d;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }
    .nxvt-folder-name {
      font-size: 13.5px;
      font-weight: 600;
      color: #ffffff;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .nxvt-folder-count {
      font-size: 11px;
      color: #9ca3af;
      margin-top: 1px;
    }
    .nxvt-foot {
      padding: 12px 16px;
      border-top: 1px solid #232735;
      display: flex;
      justify-content: flex-end;
      gap: 8px;
      flex-shrink: 0;
    }
    .nxvt-warn-box {
      border-radius: 12px;
      border: 1px solid #5b2224;
      background: #241214;
      padding: 12px;
      color: #fecaca;
      font-size: 12.5px;
      line-height: 1.45;
    }
    .nxvt-safe-box {
      border-radius: 12px;
      border: 1px solid #1e4b3c;
      background: #0f211b;
      padding: 10px 12px;
      color: #a7f3d0;
      font-size: 12px;
      line-height: 1.4;
    }
    html[data-nx-bg="oled"] .nxvt-backdrop,
    html[data-nx-bg="oled-hc"] .nxvt-backdrop {
      background: rgba(0, 0, 0, 0.94);
    }
    html[data-nx-bg="oled"] .nxvt-panel,
    html[data-nx-bg="oled-hc"] .nxvt-panel,
    html[data-nx-bg="oled"] .nxvt-folder-row,
    html[data-nx-bg="oled-hc"] .nxvt-folder-row,
    html[data-nx-bg="oled"] .nxvt-input,
    html[data-nx-bg="oled-hc"] .nxvt-input,
    html[data-nx-bg="oled"] .nxvt-close,
    html[data-nx-bg="oled-hc"] .nxvt-close {
      background: #000000;
      border-color: #27272a;
    }
    html[data-nx-hud="on"] .nxvt-panel,
    html[data-nx-hud="on"] .nxvt-folder-row,
    html[data-nx-hud="on"] .nxvt-btn,
    html[data-nx-hud="on"] .nxvt-input {
      border-radius: 3px;
    }
  `;
  document.head.appendChild(style);
}

export function triggerDirectVideoUploadToFolder(
  folderPath: string,
  uploadToFolder: (
    folderPath: string,
    files: FileList,
    opts?: { allowVideos?: boolean },
  ) => void,
): void {
  const target = !folderPath || folderPath === 'Internal Storage' ? '' : folderPath;
  if (target) saveCustomVideoFolder(target);
  const inp = document.createElement('input');
  inp.type = 'file';
  inp.accept = VIDEO_ACCEPT;
  inp.multiple = true;
  inp.style.display = 'none';
  inp.addEventListener('change', () => {
    if (inp.files && inp.files.length > 0) {
      uploadToFolder(target, inp.files, { allowVideos: true });
    }
    inp.remove();
  });
  document.body.appendChild(inp);
  inp.click();
}

export function closeUploadToFolderModal(): void {
  const el = document.getElementById(UPLOAD_MODAL_ID);
  if (el) el.remove();
}

export function openUploadToFolderModal(opts: UploadToFolderModalOpts): void {
  if (typeof document === 'undefined') return;
  closeUploadToFolderModal();
  injectStyles();

  const backdrop = document.createElement('div');
  backdrop.id = UPLOAD_MODAL_ID;
  backdrop.className = 'nxvt-backdrop';
  const panel = document.createElement('div');
  panel.className = 'nxvt-panel';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-modal', 'true');
  panel.setAttribute('aria-label', 'Upload Videos to Folder');
  backdrop.appendChild(panel);

  backdrop.addEventListener('click', (ev) => {
    if (ev.target === backdrop) closeUploadToFolderModal();
  });

  const render = () => {
    const entries = opts.getVideoEntries() || [];
    const counts = new Map<string, number>();
    let rootCount = 0;
    const allFolders = new Set<string>(loadCustomVideoFolders());
    for (const f of opts.getFolders() || []) {
      const clean = String(f || '').replace(/^\/+|\/+$/g, '').trim();
      if (clean && clean !== 'Internal Storage') allFolders.add(clean);
    }
    for (const e of entries) {
      const fp = String(e.folderPath || '').replace(/^\/+|\/+$/g, '').trim();
      if (!fp) {
        rootCount++;
      } else {
        allFolders.add(fp);
        counts.set(fp, (counts.get(fp) || 0) + 1);
      }
    }
    const sortedFolders = Array.from(allFolders).sort((a, b) => a.localeCompare(b));

    panel.innerHTML = `
      <div class="nxvt-head">
        <div>
          <h3 class="nxvt-title">Upload Videos to Folder</h3>
          <p class="nxvt-sub">Pick a folder or create a new one to upload videos straight into it.</p>
        </div>
        <button type="button" class="nxvt-close" data-nxvt-close aria-label="Close">×</button>
      </div>
      <div class="nxvt-body">
        <div class="nxvt-new-row">
          <input type="text" class="nxvt-input" data-nxvt-new-name placeholder="New folder name (e.g. Movies, Anime)..." maxlength="60" />
          <button type="button" class="nxvt-btn nxvt-btn-primary" data-nxvt-create>+ New</button>
        </div>
        <div class="nxvt-list">
          <div class="nxvt-folder-row">
            <div class="nxvt-folder-left">
              <span class="nxvt-folder-ic">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>
              </span>
              <div style="min-width:0;flex:1;">
                <div class="nxvt-folder-name">Internal Storage (Root)</div>
                <div class="nxvt-folder-count">${rootCount} video${rootCount === 1 ? '' : 's'}</div>
              </div>
            </div>
            <button type="button" class="nxvt-btn nxvt-btn-primary" data-nxvt-pick="">Upload here</button>
          </div>
          ${sortedFolders
            .map((fp) => {
              const cnt = counts.get(fp) || 0;
              return `
                <div class="nxvt-folder-row">
                  <div class="nxvt-folder-left">
                    <span class="nxvt-folder-ic">
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>
                    </span>
                    <div style="min-width:0;flex:1;">
                      <div class="nxvt-folder-name">${escHtml(fp)}</div>
                      <div class="nxvt-folder-count">${cnt} video${cnt === 1 ? '' : 's'}</div>
                    </div>
                  </div>
                  <button type="button" class="nxvt-btn nxvt-btn-primary" data-nxvt-pick="${escHtml(fp)}">Upload here</button>
                </div>
              `;
            })
            .join('')}
        </div>
      </div>
      <div class="nxvt-foot">
        <button type="button" class="nxvt-btn" data-nxvt-close>Close</button>
      </div>
    `;

    panel.querySelectorAll('[data-nxvt-close]').forEach((b) => {
      b.addEventListener('click', closeUploadToFolderModal);
    });

    const newInp = panel.querySelector('[data-nxvt-new-name]') as HTMLInputElement | null;
    const createNow = () => {
      const name = cleanFolderName(newInp?.value || '');
      if (!name) {
        opts.onToast?.('Enter a folder name first.');
        newInp?.focus();
        return;
      }
      saveCustomVideoFolder(name);
      opts.createFolder('', name);
      if (newInp) newInp.value = '';
      render();
      opts.onToast?.(`Folder "${name}" ready — click Upload here`);
    };
    panel.querySelector('[data-nxvt-create]')?.addEventListener('click', createNow);
    newInp?.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') {
        ev.preventDefault();
        createNow();
      }
    });

    panel.querySelectorAll('[data-nxvt-pick]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const fp = (btn as HTMLElement).dataset.nxvtPick || '';
        opts.onFolderSelected?.(fp);
        closeUploadToFolderModal();
        triggerDirectVideoUploadToFolder(fp, opts.uploadToFolder);
      });
    });
  };

  render();
  document.body.appendChild(backdrop);
}

export function closeRemoveAllVideosModal(): void {
  const el = document.getElementById(REMOVE_MODAL_ID);
  if (el) el.remove();
}

export function openRemoveAllVideosModal(opts: RemoveAllVideosModalOpts): void {
  if (typeof document === 'undefined') return;
  closeRemoveAllVideosModal();
  injectStyles();

  const count = opts.getVideoCount();
  if (count <= 0) {
    opts.onToast?.('No uploaded videos to remove.');
    return;
  }

  const backdrop = document.createElement('div');
  backdrop.id = REMOVE_MODAL_ID;
  backdrop.className = 'nxvt-backdrop';
  const panel = document.createElement('div');
  panel.className = 'nxvt-panel';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-modal', 'true');
  panel.setAttribute('aria-label', 'Remove All Uploaded Videos');
  backdrop.appendChild(panel);

  backdrop.addEventListener('click', (ev) => {
    if (ev.target === backdrop) closeRemoveAllVideosModal();
  });

  panel.innerHTML = `
    <div class="nxvt-head">
      <div>
        <h3 class="nxvt-title">Remove All Videos from App?</h3>
        <p class="nxvt-sub">Clears only the NEXUS #1 video library inside the app.</p>
      </div>
      <button type="button" class="nxvt-close" data-nxvt-close aria-label="Close">×</button>
    </div>
    <div class="nxvt-body">
      <div class="nxvt-warn-box">
        This will eliminate all <strong>${count} uploaded video${count === 1 ? '' : 's'}</strong> from inside NEXUS #1, including saved video resume positions and history.
      </div>
      <div class="nxvt-safe-box">
        ✓ <strong>Your original video files on Windows will NOT be deleted.</strong> Songs, playlists, PDFs, and wallpapers stay completely untouched.
      </div>
    </div>
    <div class="nxvt-foot">
      <button type="button" class="nxvt-btn" data-nxvt-close>Cancel</button>
      <button type="button" class="nxvt-btn nxvt-btn-danger" data-nxvt-confirm>Remove All (${count})</button>
    </div>
  `;

  panel.querySelectorAll('[data-nxvt-close]').forEach((b) => {
    b.addEventListener('click', closeRemoveAllVideosModal);
  });

  const confirmBtn = panel.querySelector('[data-nxvt-confirm]') as HTMLButtonElement | null;
  confirmBtn?.addEventListener('click', async () => {
    if (!confirmBtn) return;
    confirmBtn.disabled = true;
    confirmBtn.textContent = 'Removing...';
    try {
      const removed = await opts.removeAllUploadedVideos();
      clearVideoManifest();
      closeRemoveAllVideosModal();
      opts.onToast?.(
        `Removed ${removed} video${removed === 1 ? '' : 's'} from the app (your Windows files are safe).`,
      );
    } catch {
      confirmBtn.disabled = false;
      confirmBtn.textContent = `Remove All (${count})`;
      opts.onToast?.('Could not remove videos — please try again.');
    }
  });

  document.body.appendChild(backdrop);
}
