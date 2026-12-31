/**
 * Playlist Poster Card Generator & .M3U Import/Export for NEXUS #1.
 * Creates high-resolution 1080px shareable playlist posters on HTML5 Canvas
 * and exports/imports universal .m3u/.m3u8 playlist files offline.
 * Zero backdrop-filter, zero window.alert/confirm.
 */

import { saveBlobToDevice } from './nexusMediaSaver';

export interface ShareTrackEntry {
  id: string;
  name: string;
  nativePath?: string;
  durationSec?: number;
}

export interface ShareTrackMeta {
  id: string;
  title?: string;
  artist?: string;
  duration?: number;
  coverUrl?: string;
  isFavorite?: boolean;
}

export interface SharePlaylist {
  id: string;
  name: string;
  trackIds: string[];
}

export interface PlaylistShareDeps {
  getPlaylists: () => SharePlaylist[];
  getAudioEntries: () => ShareTrackEntry[];
  getTrackMetaMap: () => Record<string, ShareTrackMeta>;
  createPlaylistWithTracks: (name: string, trackIds: string[]) => void;
  showToast: (msg: string) => void;
}

interface PosterTheme {
  id: 'obsidian' | 'cyan' | 'gold';
  label: string;
  bg1: string;
  bg2: string;
  accent: string;
  text: string;
  muted: string;
}

const POSTER_THEMES: PosterTheme[] = [
  {
    id: 'cyan',
    label: 'Cyber Cyan',
    bg1: '#070b14',
    bg2: '#0f1b2e',
    accent: '#38bdf8',
    text: '#f8fafc',
    muted: '#94a3b8',
  },
  {
    id: 'gold',
    label: 'Vinyl Gold',
    bg1: '#120e09',
    bg2: '#1f170d',
    accent: '#fbbf24',
    text: '#fafaf9',
    muted: '#a8a29e',
  },
  {
    id: 'obsidian',
    label: 'Obsidian',
    bg1: '#050507',
    bg2: '#141419',
    accent: '#e4e4e7',
    text: '#ffffff',
    muted: '#a1a1aa',
  },
];

const STYLE_ID = 'nexus-playlist-share-styles';
const MODAL_ID = 'nexus-playlist-share-modal';

let deps: PlaylistShareDeps | null = null;

export function setPlaylistShareDeps(next: PlaylistShareDeps): void {
  deps = next;
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatTotalDur(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h > 0) return `${h}h ${m}m`;
  return `${Math.max(1, m)} min`;
}

function formatLineDur(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${String(rem).padStart(2, '0')}`;
}

function loadImg(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    if (!url) return resolve(null);
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

function truncateText(ctx: CanvasRenderingContext2D, text: string, maxW: number): string {
  if (ctx.measureText(text).width <= maxW) return text;
  let s = text;
  while (s.length > 3 && ctx.measureText(`${s}…`).width > maxW) {
    s = s.slice(0, -1);
  }
  return `${s}…`;
}

async function renderPosterCanvas(
  canvas: HTMLCanvasElement,
  title: string,
  tracks: Array<{ title: string; artist: string; dur: number; coverUrl?: string }>,
  theme: PosterTheme,
): Promise<void> {
  const W = 1080;
  const H = 1520;
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const grad = ctx.createLinearGradient(0, 0, W, H);
  grad.addColorStop(0, theme.bg1);
  grad.addColorStop(1, theme.bg2);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);

  // Subtle top accent bar
  ctx.fillStyle = theme.accent;
  ctx.fillRect(0, 0, W, 14);

  // Frame border
  ctx.strokeStyle = 'rgba(255,255,255,0.12)';
  ctx.lineWidth = 3;
  ctx.strokeRect(36, 44, W - 72, H - 88);

  // Cover art 2x2 collage on top left
  const artUrls = Array.from(new Set(tracks.map((t) => t.coverUrl).filter(Boolean) as string[])).slice(0, 4);
  const imgs = await Promise.all(artUrls.map((u) => loadImg(u)));

  const artX = 76;
  const artY = 92;
  const artSize = 310;
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(artX, artY, artSize, artSize, 22);
  ctx.clip();
  ctx.fillStyle = '#181c28';
  ctx.fillRect(artX, artY, artSize, artSize);

  const validImgs = imgs.filter(Boolean) as HTMLImageElement[];
  if (validImgs.length >= 4) {
    const half = artSize / 2;
    const coords = [
      [artX, artY],
      [artX + half, artY],
      [artX, artY + half],
      [artX + half, artY + half],
    ];
    validImgs.slice(0, 4).forEach((im, idx) => {
      const [cx, cy] = coords[idx];
      ctx.drawImage(im, cx, cy, half, half);
    });
  } else if (validImgs.length >= 1) {
    ctx.drawImage(validImgs[0], artX, artY, artSize, artSize);
  } else {
    ctx.fillStyle = theme.accent;
    ctx.font = '800 120px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(title.trim().slice(0, 2).toUpperCase() || 'NX', artX + artSize / 2, artY + artSize / 2);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
  }
  ctx.restore();

  // Header metadata to right of artwork
  const infoX = 426;
  const infoMaxW = W - infoX - 76;
  ctx.fillStyle = theme.accent;
  ctx.font = '700 24px ui-monospace, Menlo, monospace';
  ctx.fillText('NEXUS #1 · MIXTAPE', infoX, 138);

  ctx.fillStyle = theme.text;
  ctx.font = '800 54px system-ui, -apple-system, sans-serif';
  ctx.fillText(truncateText(ctx, title, infoMaxW), infoX, 212);

  const totalSec = tracks.reduce((a, b) => a + (b.dur || 0), 0);
  ctx.fillStyle = theme.muted;
  ctx.font = '600 28px system-ui, -apple-system, sans-serif';
  ctx.fillText(
    `${tracks.length} TRACKS${totalSec > 0 ? `  ·  ${formatTotalDur(totalSec)}` : ''}`,
    infoX,
    270,
  );
  ctx.fillText(new Date().toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }), infoX, 314);

  // Divider line
  ctx.fillStyle = 'rgba(255,255,255,0.14)';
  ctx.fillRect(76, 444, W - 152, 2);

  // Tracklist rows (up to 15 rows cleanly spaced)
  const shown = tracks.slice(0, 15);
  let y = 508;
  const rowStep = 60;

  shown.forEach((tr, i) => {
    const num = String(i + 1).padStart(2, '0');
    ctx.fillStyle = theme.accent;
    ctx.font = '700 25px ui-monospace, Menlo, monospace';
    ctx.fillText(num, 76, y);

    const durTxt = tr.dur > 0 ? formatLineDur(tr.dur) : '--:--';
    ctx.fillStyle = theme.muted;
    ctx.textAlign = 'right';
    ctx.fillText(durTxt, W - 76, y);
    ctx.textAlign = 'left';

    const titleLine =
      tr.artist && tr.artist !== '<unknown>' ? `${tr.title} — ${tr.artist}` : tr.title;
    ctx.fillStyle = theme.text;
    ctx.font = '600 26px system-ui, -apple-system, sans-serif';
    ctx.fillText(truncateText(ctx, titleLine, W - 260), 134, y);
    y += rowStep;
  });

  if (tracks.length > shown.length) {
    ctx.fillStyle = theme.muted;
    ctx.font = '600 24px ui-monospace, Menlo, monospace';
    ctx.fillText(`+ ${tracks.length - shown.length} more track(s)`, 134, y + 10);
  }

  // Footer
  ctx.fillStyle = theme.muted;
  ctx.font = '600 21px ui-monospace, Menlo, monospace';
  ctx.fillText('OFFLINE LIBRARY POSTER', 76, H - 72);
  ctx.textAlign = 'right';
  ctx.fillStyle = theme.accent;
  ctx.fillText('NEXUS #1 PLAYER', W - 76, H - 72);
  ctx.textAlign = 'left';
}

function injectStyles(): void {
  if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    .nxps-backdrop {
      position: fixed; inset: 0; z-index: 98;
      background: rgba(5, 7, 11, 0.9);
      display: flex; align-items: flex-end; justify-content: center;
      font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      color: #f4f4f5; box-sizing: border-box;
    }
    @media (min-width: 640px) {
      .nxps-backdrop { align-items: center; padding: 16px; }
      .nxps-sheet { border-radius: 22px !important; max-height: min(91dvh, 780px) !important; }
    }
    .nxps-sheet {
      width: 100%; max-width: 540px; max-height: 91dvh;
      display: flex; flex-direction: column;
      background: #11141d; border: 1px solid #293043;
      border-radius: 22px 22px 0 0; overflow: hidden; box-sizing: border-box;
    }
    .nxps-head {
      padding: 14px 16px; border-bottom: 1px solid #1f2536;
      display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-shrink: 0;
    }
    .nxps-title { font-size: 16px; font-weight: 800; color: #fff; }
    .nxps-sub { font-size: 11.5px; color: #94a3b8; margin-top: 2px; }
    .nxps-close {
      width: 34px; height: 34px; border-radius: 9999px;
      border: 1px solid #30374b; background: #1a1f2c; color: #e4e4e7;
      display: inline-flex; align-items: center; justify-content: center;
      cursor: pointer; font-size: 17px; flex-shrink: 0;
    }
    .nxps-body {
      flex: 1; overflow-y: auto; padding: 14px 15px 22px;
      display: flex; flex-direction: column; gap: 12px;
    }
    .nxps-row { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
    .nxps-select {
      flex: 1; min-width: 160px; background: #0c0f16; border: 1px solid #2c3347;
      border-radius: 10px; color: #f4f4f5; padding: 8px 10px; font-size: 12.5px;
    }
    .nxps-btn {
      padding: 8px 12px; border-radius: 10px; border: 1px solid #2e364a;
      background: #1b202e; color: #e4e4e7; font-size: 12px; font-weight: 700; cursor: pointer;
    }
    .nxps-btn-primary { background: #0284c7; border-color: #38bdf8; color: #ffffff; }
    .nxps-btn-emerald { background: #059669; border-color: #34d399; color: #ffffff; }
    .nxps-preview-wrap {
      display: flex; justify-content: center;
      background: #0a0c12; border: 1px solid #242b3d; border-radius: 14px; padding: 10px;
    }
    .nxps-canvas {
      max-width: 100%; max-height: 360px; width: auto; height: auto; border-radius: 10px;
    }
    .nxps-chip {
      padding: 7px 11px; border-radius: 10px; border: 1px solid #2d3548;
      background: #151923; color: #d4d4d8; font-size: 11.5px; font-weight: 700; cursor: pointer;
    }
    .nxps-chip[data-active="true"] {
      background: #0284c7; border-color: #38bdf8; color: #fff;
    }
  `;
  document.head.appendChild(style);
}

export function closePlaylistShareModal(): void {
  document.getElementById(MODAL_ID)?.remove();
}

export function openPlaylistShareModal(initialPlaylistId?: string): void {
  if (typeof document === 'undefined') return;
  injectStyles();
  closePlaylistShareModal();

  const playlists = deps?.getPlaylists() || [];
  const entries = deps?.getAudioEntries() || [];
  const metaMap = deps?.getTrackMetaMap() || {};

  const favIds = entries.filter((e) => metaMap[e.id]?.isFavorite).map((e) => e.id);
  const sources: SharePlaylist[] = [
    ...playlists,
    ...(favIds.length > 0 ? [{ id: '__favs__', name: 'Favorites Mix', trackIds: favIds }] : []),
    { id: '__all__', name: 'All Library Songs', trackIds: entries.map((e) => e.id) },
  ];

  let selectedId = initialPlaylistId || sources[0]?.id || '__all__';
  let selectedTheme = POSTER_THEMES[0];

  const backdrop = document.createElement('div');
  backdrop.id = MODAL_ID;
  backdrop.className = 'nxps-backdrop';
  const sheet = document.createElement('div');
  sheet.className = 'nxps-sheet';
  backdrop.appendChild(sheet);

  const m3uInp = document.createElement('input');
  m3uInp.type = 'file';
  m3uInp.accept = '.m3u,.m3u8,audio/x-mpegurl,application/vnd.apple.mpegurl,text/plain';
  m3uInp.style.display = 'none';
  sheet.appendChild(m3uInp);

  const cleanup = () => {
    window.removeEventListener('keydown', onKey);
    closePlaylistShareModal();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') cleanup();
  };
  window.addEventListener('keydown', onKey);
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) cleanup();
  });

  const getSelectedData = () => {
    const src = sources.find((s) => s.id === selectedId) || sources[0] || { id: 'empty', name: 'Playlist', trackIds: [] };
    const entryMap = new Map(entries.map((e) => [e.id, e]));
    const resolved = src.trackIds
      .map((id) => {
        const e = entryMap.get(id);
        if (!e) return null;
        const m = metaMap[id];
        return {
          entry: e,
          title: m?.title || e.name.replace(/\.[^/.]+$/, ''),
          artist: m?.artist && m.artist !== '<unknown>' ? m.artist : '',
          dur: m?.duration || e.durationSec || 0,
          coverUrl: m?.coverUrl,
        };
      })
      .filter(Boolean) as Array<{
      entry: ShareTrackEntry;
      title: string;
      artist: string;
      dur: number;
      coverUrl?: string;
    }>;
    return { name: src.name, tracks: resolved };
  };

  m3uInp.addEventListener('change', async () => {
    const file = m3uInp.files?.[0];
    m3uInp.value = '';
    if (!file) return;
    try {
      const txt = await file.text();
      const lines = txt
        .replace(/\r\n/g, '\n')
        .split('\n')
        .map((l) => l.trim())
        .filter((l) => l && !l.startsWith('#'));

      const byExact = new Map<string, string>();
      const byBase = new Map<string, string>();
      for (const e of entries) {
        const full = e.name.trim().toLowerCase();
        const base = full.replace(/\.[^/.]+$/, '');
        if (!byExact.has(full)) byExact.set(full, e.id);
        if (!byBase.has(base)) byBase.set(base, e.id);
      }

      const matchedIds: string[] = [];
      for (const rawLine of lines) {
        const fname = rawLine.split(/[/\\]/).pop()?.trim().toLowerCase() || '';
        const noExt = fname.replace(/\.[^/.]+$/, '');
        const hit = byExact.get(fname) || byBase.get(noExt);
        if (hit && !matchedIds.includes(hit)) matchedIds.push(hit);
      }

      if (matchedIds.length === 0) {
        deps?.showToast('No tracks in that .m3u matched your loaded songs');
        return;
      }
      const plName = file.name.replace(/\.[^/.]+$/, '').trim() || 'Imported .M3U';
      deps?.createPlaylistWithTracks(plName, matchedIds);
      deps?.showToast(`Imported "${plName}" (${matchedIds.length} tracks matched)`);
      cleanup();
    } catch {
      deps?.showToast('Failed to read .m3u playlist file');
    }
  });

  const render = () => {
    const { name, tracks } = getSelectedData();
    sheet.innerHTML = `
      <div class="nxps-head">
        <div>
          <div class="nxps-title">Playlist Poster & .M3U Export</div>
          <div class="nxps-sub">Create a Gallery poster PNG or export/import .m3u playlists</div>
        </div>
        <button type="button" class="nxps-close" aria-label="Close">×</button>
      </div>

      <div class="nxps-body">
        <div class="nxps-row">
          <select class="nxps-select" data-ps-pl>
            ${sources
              .map(
                (s) =>
                  `<option value="${escapeHtml(s.id)}" ${s.id === selectedId ? 'selected' : ''}>${escapeHtml(
                    s.name,
                  )} (${s.trackIds.length})</option>`,
              )
              .join('')}
          </select>
          <button type="button" class="nxps-btn" data-ps-import-m3u>Import .M3U</button>
        </div>

        <div class="nxps-row">
          ${POSTER_THEMES.map(
            (t) =>
              `<button type="button" class="nxps-chip" data-ps-th="${t.id}" data-active="${
                t.id === selectedTheme.id
              }">${t.label}</button>`,
          ).join('')}
        </div>

        <div class="nxps-preview-wrap">
          <canvas class="nxps-canvas" data-ps-canvas></canvas>
        </div>

        <div class="nxps-row">
          <button type="button" class="nxps-btn nxps-btn-primary" style="flex:1" data-ps-save-png ${
            tracks.length === 0 ? 'disabled' : ''
          }>Save Poster PNG to Gallery</button>
          <button type="button" class="nxps-btn nxps-btn-emerald" style="flex:1" data-ps-export-m3u ${
            tracks.length === 0 ? 'disabled' : ''
          }>Export .M3U</button>
        </div>
      </div>
    `;

    sheet.querySelector('.nxps-close')?.addEventListener('click', cleanup);

    const sel = sheet.querySelector('[data-ps-pl]') as HTMLSelectElement | null;
    sel?.addEventListener('change', () => {
      selectedId = sel.value;
      render();
    });

    sheet.querySelectorAll('[data-ps-th]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-ps-th');
        const found = POSTER_THEMES.find((x) => x.id === id);
        if (found) {
          selectedTheme = found;
          render();
        }
      });
    });

    sheet.querySelector('[data-ps-import-m3u]')?.addEventListener('click', () => m3uInp.click());

    const canvas = sheet.querySelector('[data-ps-canvas]') as HTMLCanvasElement | null;
    if (canvas) {
      void renderPosterCanvas(canvas, name, tracks, selectedTheme);
    }

    sheet.querySelector('[data-ps-save-png]')?.addEventListener('click', async () => {
      if (!canvas) return;
      const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/png'));
      if (!blob) {
        deps?.showToast('Could not render poster image');
        return;
      }
      const cleanName = `${name.replace(/[\\/:*?"<>|]/g, '_').slice(0, 60)}_poster.png`;
      const res = await saveBlobToDevice(blob, cleanName, {
        target: 'gallery',
        subfolder: 'NEXUS/Posters',
        mimeType: 'image/png',
      });
      deps?.showToast(res.ok ? `Saved "${cleanName}" to Gallery` : 'Poster save cancelled');
    });

    sheet.querySelector('[data-ps-export-m3u]')?.addEventListener('click', async () => {
      const m3uLines = ['#EXTM3U', `#PLAYLIST:${name}`];
      for (const tr of tracks) {
        const dur = Math.round(tr.dur || 0);
        const label = tr.artist ? `${tr.artist} - ${tr.title}` : tr.title;
        m3uLines.push(`#EXTINF:${dur},${label}`);
        m3uLines.push(tr.entry.nativePath || tr.entry.name);
      }
      const blob = new Blob([m3uLines.join('\n') + '\n'], { type: 'audio/x-mpegurl;charset=utf-8' });
      const cleanName = `${name.replace(/[\\/:*?"<>|]/g, '_').slice(0, 60)}.m3u`;
      const res = await saveBlobToDevice(blob, cleanName, {
        target: 'downloads',
        subfolder: 'NEXUS/Playlists',
        mimeType: 'audio/x-mpegurl',
      });
      deps?.showToast(res.ok ? `Exported "${cleanName}"` : 'Export cancelled');
    });
  };

  render();
  document.body.appendChild(backdrop);
}
