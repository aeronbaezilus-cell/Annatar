/**
 * Batch Song Tag & Filename Cleaner for NEXUS #1.
 * Cleans messy downloaded filenames ([Official Video], [128kbps], y2mate, underscores, track numbers),
 * automatically splits "Artist - Title" into structured metadata, and supports batch Folder Artist/Album tagging.
 * Zero backdrop-filter, zero window.alert/confirm.
 */

export interface TagCleanerEntry {
  id: string;
  name: string;
  folderPath?: string;
}

export interface TagCleanerMeta {
  id: string;
  title?: string;
  artist?: string;
  album?: string;
}

export interface BatchTagCleanerDeps {
  getAudioEntries: () => TagCleanerEntry[];
  getTrackMetaMap: () => Record<string, TagCleanerMeta>;
  updateTrackMeta: (
    id: string,
    patch: { title?: string; artist?: string; album?: string },
  ) => Promise<unknown> | unknown;
  showToast: (msg: string) => void;
}

interface ProposedFix {
  id: string;
  origName: string;
  curTitle: string;
  curArtist: string;
  nextTitle: string;
  nextArtist: string;
  checked: boolean;
}

const STYLE_ID = 'nexus-tag-cleaner-styles';
const MODAL_ID = 'nexus-tag-cleaner-modal';

let deps: BatchTagCleanerDeps | null = null;

export function setBatchTagCleanerDeps(next: BatchTagCleanerDeps): void {
  deps = next;
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function cleanRawTrackFilename(rawName: string): string {
  let s = (rawName || '').replace(/\.[^/.]+$/, '').trim();
  // Remove common download prefixes & bracketed noise
  s = s
    .replace(/^(?:y2mate\.com|yt1s\.com|snaptube|savefrom|ssyoutube|mp3juices?)\s*[-–—_:]*\s*/gi, '')
    .replace(/\[(?!remix|feat|ft)[^\]]*(?:official|audio|video|lyric|hd|hq|4k|kbps|mp3|m4a|flac|320|256|192|128|yt|sub|eng|explicit|clean|remaster)[^\]]*\]/gi, ' ')
    .replace(/\((?:official\s*(?:music\s*)?(?:audio|video|lyric(?:s|\s*video)?|visualizer|mv)|lyric\s*video|lyrics?|audio\s*only|hd|hq|4k|mp3|128kbps|320kbps|remaster(?:ed)?(?:\s*\d{4})?)\)/gi, ' ')
    .replace(/\s*[-–]\s*[a-zA-Z0-9_-]{11}$/, '') // Trailing YouTube 11-char ID
    .replace(/^\s*\d{1,3}[\s._-]+\s*(?=[a-zA-Z])/, '') // Leading track index "01 - "
    .replace(/[_]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return s || rawName.replace(/\.[^/.]+$/, '').trim();
}

function splitArtistTitle(cleaned: string, existingArtist: string): { artist: string; title: string } {
  const cleanArtist = existingArtist && existingArtist !== '<unknown>' ? existingArtist.trim() : '';
  if (cleanArtist) {
    return { artist: cleanArtist, title: cleaned };
  }
  // Split "Artist - Title" or "Artist — Title"
  const m = cleaned.match(/^(.{2,42}?)\s+[-–—]\s+(.{2,})$/);
  if (m) {
    const a = m[1].trim();
    const t = m[2].trim();
    if (a && t) return { artist: a, title: t };
  }
  return { artist: '', title: cleaned };
}

function injectStyles(): void {
  if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    .nxtc-backdrop {
      position: fixed; inset: 0; z-index: 98;
      background: rgba(5, 7, 11, 0.88);
      display: flex; align-items: flex-end; justify-content: center;
      font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      color: #f4f4f5; box-sizing: border-box;
    }
    @media (min-width: 640px) {
      .nxtc-backdrop { align-items: center; padding: 16px; }
      .nxtc-sheet { border-radius: 22px !important; max-height: min(90dvh, 760px) !important; }
    }
    .nxtc-sheet {
      width: 100%; max-width: 560px; max-height: 90dvh;
      display: flex; flex-direction: column;
      background: #11141d; border: 1px solid #293043;
      border-radius: 22px 22px 0 0; overflow: hidden; box-sizing: border-box;
    }
    .nxtc-head {
      padding: 14px 16px; border-bottom: 1px solid #1f2536;
      display: flex; align-items: center; justify-content: space-between; gap: 10px;
      flex-shrink: 0;
    }
    .nxtc-title { font-size: 16px; font-weight: 800; color: #fff; }
    .nxtc-sub { font-size: 11.5px; color: #94a3b8; margin-top: 2px; }
    .nxtc-close {
      width: 34px; height: 34px; border-radius: 9999px;
      border: 1px solid #30374b; background: #1a1f2c; color: #e4e4e7;
      display: inline-flex; align-items: center; justify-content: center;
      cursor: pointer; font-size: 17px; flex-shrink: 0;
    }
    .nxtc-tabs {
      display: grid; grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 6px; padding: 10px 14px 4px; flex-shrink: 0;
    }
    .nxtc-tab {
      padding: 8px; border-radius: 10px; border: 1px solid #282f42;
      background: #161a25; color: #a1a1aa; font-size: 12px; font-weight: 700; cursor: pointer;
    }
    .nxtc-tab[data-active="true"] {
      background: #182b42; border-color: #38bdf8; color: #e0f2fe;
    }
    .nxtc-body {
      flex: 1; overflow-y: auto; padding: 12px 14px 20px;
      display: flex; flex-direction: column; gap: 10px;
    }
    .nxtc-row {
      background: #161a25; border: 1px solid #262e40; border-radius: 13px;
      padding: 10px 12px; display: flex; gap: 10px; align-items: flex-start;
    }
    .nxtc-row[data-checked="true"] { border-color: #2f577d; background: #141f2e; }
    .nxtc-check { width: 18px; height: 18px; margin-top: 2px; accent-color: #38bdf8; cursor: pointer; flex-shrink: 0; }
    .nxtc-old { font-size: 11px; color: #71717a; text-decoration: line-through; word-break: break-word; }
    .nxtc-new { font-size: 13px; font-weight: 700; color: #f8fafc; margin-top: 2px; word-break: break-word; }
    .nxtc-art { font-size: 11.5px; color: #38bdf8; font-weight: 600; margin-top: 2px; }
    .nxtc-foot {
      padding: 10px 14px calc(12px + env(safe-area-inset-bottom, 0px));
      border-top: 1px solid #1e2333; background: #0c0f16;
      display: flex; align-items: center; justify-content: space-between; gap: 8px;
      flex-shrink: 0;
    }
    .nxtc-btn {
      padding: 8px 12px; border-radius: 10px; border: 1px solid #2e364a;
      background: #1b202e; color: #e4e4e7; font-size: 12px; font-weight: 700; cursor: pointer;
    }
    .nxtc-btn-primary { background: #0284c7; border-color: #38bdf8; color: #ffffff; }
    .nxtc-input {
      width: 100%; background: #0c0f16; border: 1px solid #2c3347;
      border-radius: 10px; color: #f4f4f5; padding: 9px 11px; font-size: 12.5px;
      box-sizing: border-box;
    }
  `;
  document.head.appendChild(style);
}

export function closeBatchTagCleanerModal(): void {
  document.getElementById(MODAL_ID)?.remove();
}

export function openBatchTagCleanerModal(): void {
  if (typeof document === 'undefined') return;
  injectStyles();
  closeBatchTagCleanerModal();

  let tab: 'auto' | 'folder' = 'auto';
  let busy = false;
  let selectedFolder = '';

  const buildFixes = (): ProposedFix[] => {
    const entries = deps?.getAudioEntries() || [];
    const metaMap = deps?.getTrackMetaMap() || {};
    const out: ProposedFix[] = [];
    for (const e of entries) {
      const m = metaMap[e.id];
      const curTitle = (m?.title || e.name.replace(/\.[^/.]+$/, '')).trim();
      const curArtist = (m?.artist || '').trim();
      const cleaned = cleanRawTrackFilename(curTitle || e.name);
      const split = splitArtistTitle(cleaned, curArtist);
      const nextArtist = split.artist || (curArtist && curArtist !== '<unknown>' ? curArtist : '');
      const changedTitle = split.title !== curTitle && split.title.length > 0;
      const changedArtist = Boolean(nextArtist && nextArtist !== curArtist && (!curArtist || curArtist === '<unknown>'));
      if (changedTitle || changedArtist) {
        out.push({
          id: e.id,
          origName: e.name,
          curTitle,
          curArtist: curArtist || '<unknown>',
          nextTitle: split.title || curTitle,
          nextArtist: nextArtist || curArtist,
          checked: true,
        });
      }
    }
    return out;
  };

  let fixes = buildFixes();

  const backdrop = document.createElement('div');
  backdrop.id = MODAL_ID;
  backdrop.className = 'nxtc-backdrop';
  const sheet = document.createElement('div');
  sheet.className = 'nxtc-sheet';
  backdrop.appendChild(sheet);

  const cleanup = () => {
    window.removeEventListener('keydown', onKey);
    closeBatchTagCleanerModal();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && !busy) cleanup();
  };
  window.addEventListener('keydown', onKey);
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop && !busy) cleanup();
  });

  const render = () => {
    const entries = deps?.getAudioEntries() || [];
    const folders = Array.from(
      new Set(entries.map((e) => (e.folderPath || '').trim() || 'Root / Unsorted')),
    ).sort();
    if (!selectedFolder && folders.length > 0) selectedFolder = folders[0];
    const checkedCount = fixes.filter((f) => f.checked).length;

    sheet.innerHTML = `
      <div class="nxtc-head">
        <div>
          <div class="nxtc-title">Batch Tag & Filename Cleaner</div>
          <div class="nxtc-sub">Strip download junk, split Artist – Title, or tag entire folders</div>
        </div>
        <button type="button" class="nxtc-close" aria-label="Close" ${busy ? 'disabled' : ''}>×</button>
      </div>

      <div class="nxtc-tabs">
        <button type="button" class="nxtc-tab" data-tc-tab="auto" data-active="${tab === 'auto'}">Auto-Clean (${fixes.length})</button>
        <button type="button" class="nxtc-tab" data-tc-tab="folder" data-active="${tab === 'folder'}">Batch Folder Tag</button>
      </div>

      <div class="nxtc-body">
        ${
          tab === 'auto'
            ? fixes.length === 0
              ? `<div style="text-align:center;padding:34px 16px;color:#94a3b8;font-size:13px">All ${entries.length} song titles & artists already look clean! Use <strong style="color:#38bdf8">Batch Folder Tag</strong> to set Artist or Album across a folder.</div>`
              : `
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
              <span style="font-size:12px;color:#94a3b8">Found ${fixes.length} track(s) with messy filenames or missing artist split</span>
              <div style="display:flex;gap:6px">
                <button type="button" class="nxtc-btn" data-tc-all="1">All</button>
                <button type="button" class="nxtc-btn" data-tc-all="0">None</button>
              </div>
            </div>
            ${fixes
              .map(
                (f, idx) => `
              <label class="nxtc-row" data-checked="${f.checked}">
                <input type="checkbox" class="nxtc-check" data-tc-chk="${idx}" ${f.checked ? 'checked' : ''} ${busy ? 'disabled' : ''} />
                <div style="min-width:0;flex:1">
                  <div class="nxtc-old">${escapeHtml(f.curTitle)} · ${escapeHtml(f.curArtist)}</div>
                  <div class="nxtc-new">${escapeHtml(f.nextTitle)}</div>
                  ${
                    f.nextArtist && f.nextArtist !== '<unknown>'
                      ? `<div class="nxtc-art">Artist: ${escapeHtml(f.nextArtist)}</div>`
                      : ''
                  }
                </div>
              </label>
            `,
              )
              .join('')}
          `
            : `
          <div style="background:#161a25;border:1px solid #262e40;border-radius:14px;padding:13px;display:flex;flex-direction:column;gap:10px">
            <div style="font-size:13px;font-weight:700;color:#fff">Tag All Songs in Folder</div>
            <select class="nxtc-input" data-tc-folder ${busy ? 'disabled' : ''}>
              ${folders
                .map(
                  (fp) =>
                    `<option value="${escapeHtml(fp)}" ${fp === selectedFolder ? 'selected' : ''}>${escapeHtml(
                      fp,
                    )}</option>`,
                )
                .join('')}
            </select>
            <input type="text" class="nxtc-input" data-tc-fartist placeholder="Set Artist for folder (optional — leave blank to keep)" maxlength="80" ${busy ? 'disabled' : ''} />
            <input type="text" class="nxtc-input" data-tc-falbum placeholder="Set Album for folder (optional — leave blank to keep)" maxlength="80" ${busy ? 'disabled' : ''} />
            <div style="font-size:11.5px;color:#94a3b8">Affects ${
              entries.filter((e) => ((e.folderPath || '').trim() || 'Root / Unsorted') === selectedFolder).length
            } song(s) in selected folder.</div>
            <button type="button" class="nxtc-btn nxtc-btn-primary" data-tc-fapply ${busy ? 'disabled' : ''}>${
                busy ? 'Updating tags…' : 'Apply Folder Tags'
              }</button>
          </div>
        `
        }
      </div>

      ${
        tab === 'auto' && fixes.length > 0
          ? `
        <div class="nxtc-foot">
          <span style="font-size:12px;color:#94a3b8">${checkedCount} selected</span>
          <button type="button" class="nxtc-btn nxtc-btn-primary" data-tc-apply ${
            checkedCount === 0 || busy ? 'disabled' : ''
          }>${busy ? 'Cleaning…' : `Apply ${checkedCount} Clean Tag(s)`}</button>
        </div>
      `
          : ''
      }
    `;

    sheet.querySelector('.nxtc-close')?.addEventListener('click', () => {
      if (!busy) cleanup();
    });

    sheet.querySelectorAll('[data-tc-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (busy) return;
        tab = btn.getAttribute('data-tc-tab') === 'folder' ? 'folder' : 'auto';
        render();
      });
    });

    sheet.querySelectorAll('[data-tc-all]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const val = btn.getAttribute('data-tc-all') === '1';
        fixes.forEach((f) => (f.checked = val));
        render();
      });
    });

    sheet.querySelectorAll('[data-tc-chk]').forEach((chk) => {
      chk.addEventListener('change', () => {
        const i = Number(chk.getAttribute('data-tc-chk'));
        if (Number.isInteger(i) && fixes[i]) {
          fixes[i].checked = (chk as HTMLInputElement).checked;
          render();
        }
      });
    });

    sheet.querySelector('[data-tc-apply]')?.addEventListener('click', async () => {
      const todo = fixes.filter((f) => f.checked);
      if (todo.length === 0 || busy) return;
      busy = true;
      render();
      let done = 0;
      for (const f of todo) {
        try {
          await deps?.updateTrackMeta(f.id, {
            title: f.nextTitle,
            artist: f.nextArtist && f.nextArtist !== '<unknown>' ? f.nextArtist : undefined,
          });
          done++;
        } catch {
          // continue batch
        }
      }
      busy = false;
      fixes = buildFixes();
      deps?.showToast(`Cleaned tags on ${done} song(s)`);
      render();
    });

    const fSel = sheet.querySelector('[data-tc-folder]') as HTMLSelectElement | null;
    fSel?.addEventListener('change', () => {
      selectedFolder = fSel.value;
      render();
    });

    sheet.querySelector('[data-tc-fapply]')?.addEventListener('click', async () => {
      if (busy) return;
      const artistInp = (sheet.querySelector('[data-tc-fartist]') as HTMLInputElement | null)?.value.trim() || '';
      const albumInp = (sheet.querySelector('[data-tc-falbum]') as HTMLInputElement | null)?.value.trim() || '';
      if (!artistInp && !albumInp) {
        deps?.showToast('Enter an Artist or Album name first');
        return;
      }
      const list = entries.filter((e) => ((e.folderPath || '').trim() || 'Root / Unsorted') === selectedFolder);
      if (list.length === 0) return;
      busy = true;
      render();
      let done = 0;
      for (const e of list) {
        try {
          await deps?.updateTrackMeta(e.id, {
            ...(artistInp ? { artist: artistInp } : {}),
            ...(albumInp ? { album: albumInp } : {}),
          });
          done++;
        } catch {}
      }
      busy = false;
      fixes = buildFixes();
      deps?.showToast(`Tagged ${done} song(s) in "${selectedFolder}"`);
      render();
    });
  };

  render();
  document.body.appendChild(backdrop);
}
