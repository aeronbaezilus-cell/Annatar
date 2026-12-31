/**
 * Time-Synced .LRC Lyrics Studio & Tap-Sync Editor for NEXUS #1.
 * Features live Karaoke auto-scroll with tap-to-seek, timing offset nudging (-/+ 0.25s),
 * interactive Tap-Sync studio (mobile button + Spacebar), .lrc file import/export,
 * and direct sync to the player's track metadata & lock screen lyrics.
 * Zero backdrop-filter, zero window.alert/confirm.
 */

import { saveBlobToDevice } from './nexusMediaSaver';

export interface LyricsEntryLike {
  id: string;
  name: string;
  durationSec?: number;
}

export interface LyricsMetaLike {
  id: string;
  title?: string;
  artist?: string;
  lyrics?: string;
  duration?: number;
}

export interface LyricsStudioDeps {
  getAudioEntries: () => LyricsEntryLike[];
  getTrackMetaMap: () => Record<string, LyricsMetaLike>;
  getCurrentTrackId: () => string | null;
  getCurrentTime: () => number;
  getDuration: () => number;
  isPlaying: () => boolean;
  seekTo: (sec: number) => void;
  togglePlayPause: () => void;
  playTrack: (id: string) => void;
  saveTrackLyrics: (id: string, lyrics: string) => Promise<void> | void;
  showToast: (msg: string) => void;
}

interface ParsedLrcLine {
  timeSec: number | null;
  text: string;
}

const STYLE_ID = 'nexus-lyrics-studio-styles';
const MODAL_ID = 'nexus-lyrics-studio-modal';
const SIZE_KEY = 'nexus_lyrics_studio_size_v1';

let deps: LyricsStudioDeps | null = null;
let rafId = 0;

export function setLyricsStudioDeps(next: LyricsStudioDeps): void {
  deps = next;
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatLrcStamp(sec: number): string {
  const s = Math.max(0, Number.isFinite(sec) ? sec : 0);
  const mins = Math.floor(s / 60);
  const secs = Math.floor(s % 60);
  const cs = Math.floor((s - Math.floor(s)) * 100);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

function formatClock(sec: number): string {
  const s = Math.max(0, Math.floor(Number.isFinite(sec) ? sec : 0));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${String(rem).padStart(2, '0')}`;
}

export function parseLrcLines(raw: string): { synced: boolean; lines: ParsedLrcLine[] } {
  const rawLines = (raw || '').replace(/\r\n/g, '\n').split('\n');
  const stamped: ParsedLrcLine[] = [];
  const plain: ParsedLrcLine[] = [];
  const tagRe = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;

  for (const line of rawLines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    // Skip LRC metadata tags like [ar:...], [ti:...], [al:...], [by:...]
    if (/^\[(ti|ar|al|au|by|offset|length|re|ve):/i.test(trimmed)) continue;

    tagRe.lastIndex = 0;
    const times: number[] = [];
    let match: RegExpExecArray | null;
    while ((match = tagRe.exec(trimmed)) !== null) {
      const m = Number(match[1]) || 0;
      const s = Number(match[2]) || 0;
      const fracRaw = match[3] || '0';
      const frac = fracRaw.length === 3 ? Number(fracRaw) / 1000 : Number(fracRaw) / 100;
      times.push(m * 60 + s + frac);
    }
    const cleanText = trimmed.replace(tagRe, '').trim();
    if (times.length > 0) {
      for (const t of times) {
        stamped.push({ timeSec: t, text: cleanText || '♪' });
      }
    } else {
      plain.push({ timeSec: null, text: trimmed });
    }
  }

  if (stamped.length > 0) {
    stamped.sort((a, b) => (a.timeSec ?? 0) - (b.timeSec ?? 0));
    return { synced: true, lines: stamped };
  }
  return { synced: false, lines: plain };
}

export function shiftLrcTiming(raw: string, deltaSec: number): string {
  const lines = (raw || '').replace(/\r\n/g, '\n').split('\n');
  const tagRe = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;
  return lines
    .map((line) =>
      line.replace(tagRe, (_m, minStr, secStr, fracStr) => {
        const min = Number(minStr) || 0;
        const sec = Number(secStr) || 0;
        const f = fracStr
          ? fracStr.length === 3
            ? Number(fracStr) / 1000
            : Number(fracStr) / 100
          : 0;
        const nextSec = Math.max(0, min * 60 + sec + f + deltaSec);
        return `[${formatLrcStamp(nextSec)}]`;
      }),
    )
    .join('\n');
}

function stripLrcTimestamps(raw: string): string {
  return (raw || '')
    .replace(/\r\n/g, '\n')
    .split('\n')
    .filter((l) => !/^\[(ti|ar|al|au|by|offset|length|re|ve):/i.test(l.trim()))
    .map((l) => l.replace(/\[\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?\]/g, '').trim())
    .join('\n')
    .trim();
}

function injectStyles(): void {
  if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    .nxls2-backdrop {
      position: fixed;
      inset: 0;
      z-index: 98;
      background: rgba(6, 8, 13, 0.9);
      display: flex;
      align-items: flex-end;
      justify-content: center;
      font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      color: #f4f4f5;
      box-sizing: border-box;
    }
    @media (min-width: 640px) {
      .nxls2-backdrop { align-items: center; padding: 16px; }
      .nxls2-sheet { border-radius: 22px !important; max-height: min(90dvh, 760px) !important; }
    }
    .nxls2-sheet {
      width: 100%;
      max-width: 560px;
      height: 90dvh;
      max-height: 90dvh;
      display: flex;
      flex-direction: column;
      background: #10131b;
      border: 1px solid #282f42;
      border-radius: 22px 22px 0 0;
      overflow: hidden;
      box-sizing: border-box;
    }
    .nxls2-head {
      padding: 13px 16px;
      border-bottom: 1px solid #1f2536;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      flex-shrink: 0;
    }
    .nxls2-title { font-size: 15.5px; font-weight: 800; color: #ffffff; }
    .nxls2-sub { font-size: 11.5px; color: #94a3b8; margin-top: 2px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 360px; }
    .nxls2-close {
      width: 34px; height: 34px; border-radius: 9999px;
      border: 1px solid #2d3447; background: #181d29; color: #e4e4e7;
      display: inline-flex; align-items: center; justify-content: center;
      cursor: pointer; font-size: 17px; flex-shrink: 0;
    }
    .nxls2-bar {
      padding: 10px 14px;
      border-bottom: 1px solid #1d2232;
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      align-items: center;
      justify-content: space-between;
      background: #0c0f16;
      flex-shrink: 0;
    }
    .nxls2-select {
      flex: 1;
      min-width: 170px;
      background: #161a25;
      border: 1px solid #2c3347;
      border-radius: 10px;
      color: #f4f4f5;
      padding: 7px 10px;
      font-size: 12.5px;
    }
    .nxls2-tabs {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 6px;
      padding: 10px 14px 6px;
      flex-shrink: 0;
    }
    .nxls2-tab {
      padding: 8px 6px;
      border-radius: 10px;
      border: 1px solid #262c3d;
      background: #161a24;
      color: #a1a1aa;
      font-size: 12px;
      font-weight: 700;
      cursor: pointer;
    }
    .nxls2-tab[data-active="true"] {
      background: #192b40;
      border-color: #38bdf8;
      color: #e0f2fe;
    }
    .nxls2-body {
      flex: 1;
      overflow-y: auto;
      padding: 10px 14px 18px;
      display: flex;
      flex-direction: column;
      gap: 10px;
    }
    .nxls2-karaoke-list {
      display: flex;
      flex-direction: column;
      gap: 4px;
      padding: 18px 4px 40px;
    }
    .nxls2-line {
      width: 100%;
      text-align: left;
      background: transparent;
      border: 1px solid transparent;
      border-radius: 12px;
      padding: 9px 12px;
      color: #71717a;
      font-weight: 600;
      line-height: 1.42;
      cursor: pointer;
      display: flex;
      align-items: baseline;
      gap: 10px;
      transition: color 140ms ease, background 140ms ease;
    }
    .nxls2-line:hover {
      background: #161b26;
      color: #d4d4d8;
    }
    .nxls2-line[data-current="true"] {
      color: #ffffff;
      background: #162436;
      border-color: #2f577d;
      font-weight: 800;
    }
    .nxls2-stamp {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 10.5px;
      color: #38bdf8;
      opacity: 0.78;
      flex-shrink: 0;
    }
    .nxls2-line[data-size="sm"] .nxls2-ltxt { font-size: 13.5px; }
    .nxls2-line[data-size="md"] .nxls2-ltxt { font-size: 16px; }
    .nxls2-line[data-size="lg"] .nxls2-ltxt { font-size: 19px; }
    .nxls2-controls {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      align-items: center;
      justify-content: space-between;
      padding: 10px 14px calc(12px + env(safe-area-inset-bottom, 0px));
      border-top: 1px solid #1e2333;
      background: #0c0f16;
      flex-shrink: 0;
    }
    .nxls2-btn {
      padding: 7px 11px;
      border-radius: 10px;
      border: 1px solid #2b3346;
      background: #171b26;
      color: #e4e4e7;
      font-size: 12px;
      font-weight: 700;
      cursor: pointer;
    }
    .nxls2-btn:hover { background: #212736; }
    .nxls2-btn-primary {
      background: #0284c7;
      border-color: #38bdf8;
      color: #ffffff;
    }
    .nxls2-btn-primary:hover { background: #0369a1; }
    .nxls2-btn-emerald {
      background: #059669;
      border-color: #34d399;
      color: #ffffff;
    }
    .nxls2-textarea {
      width: 100%;
      min-height: 210px;
      flex: 1;
      border-radius: 12px;
      border: 1px solid #2a3142;
      background: #0a0d14;
      color: #e4e4e7;
      padding: 11px 12px;
      font-size: 12.5px;
      line-height: 1.5;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      resize: vertical;
      box-sizing: border-box;
    }
    .nxls2-tap-card {
      background: #151a26;
      border: 1px solid #2a334a;
      border-radius: 14px;
      padding: 13px;
      display: flex;
      flex-direction: column;
      gap: 9px;
    }
    .nxls2-tap-btn {
      width: 100%;
      padding: 14px;
      border-radius: 14px;
      border: 1px solid #38bdf8;
      background: #0c4a6e;
      color: #ffffff;
      font-size: 14.5px;
      font-weight: 800;
      cursor: pointer;
    }
    .nxls2-tap-btn:active { transform: scale(0.99); }
  `;
  document.head.appendChild(style);
}

export function closeLyricsStudioModal(): void {
  if (rafId) {
    cancelAnimationFrame(rafId);
    rafId = 0;
  }
  const el = document.getElementById(MODAL_ID);
  if (el) el.remove();
}

export function openLyricsStudioModal(opts?: { trackId?: string }): void {
  if (typeof document === 'undefined') return;
  injectStyles();
  closeLyricsStudioModal();

  const entries = deps?.getAudioEntries() || [];
  const metaMap = deps?.getTrackMetaMap() || {};
  let activeTrackId =
    opts?.trackId ||
    deps?.getCurrentTrackId() ||
    entries[0]?.id ||
    '';

  let activeTab: 'karaoke' | 'sync' | 'raw' = 'karaoke';
  let textSize: 'sm' | 'md' | 'lg' = (() => {
    try {
      const saved = localStorage.getItem(SIZE_KEY);
      if (saved === 'sm' || saved === 'lg') return saved;
    } catch {}
    return 'md';
  })();

  let draftText = activeTrackId ? metaMap[activeTrackId]?.lyrics || '' : '';
  let syncLines: string[] = [];
  let syncStamped: Array<number | null> = [];
  let syncCursor = 0;
  let tapRunning = false;
  let lastActiveLineIdx = -1;
  let userScrollingUntil = 0;

  const backdrop = document.createElement('div');
  backdrop.id = MODAL_ID;
  backdrop.className = 'nxls2-backdrop';

  const sheet = document.createElement('div');
  sheet.className = 'nxls2-sheet';
  backdrop.appendChild(sheet);

  const fileInput = document.createElement('input');
  fileInput.type = 'file';
  fileInput.accept = '.lrc,.txt,text/plain';
  fileInput.style.display = 'none';
  sheet.appendChild(fileInput);

  const getTrackLabel = (id: string): string => {
    const e = entries.find((x) => x.id === id);
    const m = metaMap[id];
    const title = m?.title || e?.name.replace(/\.[^.]+$/, '') || 'Select a song';
    return m?.artist && m.artist !== '<unknown>' ? `${m.artist} — ${title}` : title;
  };

  const cleanup = () => {
    window.removeEventListener('keydown', onKey);
    closeLyricsStudioModal();
  };

  const stampNextLine = () => {
    if (!tapRunning || syncCursor >= syncLines.length) return;
    if (activeTrackId !== deps?.getCurrentTrackId()) {
      deps?.playTrack(activeTrackId);
    }
    const nowSec = deps?.getCurrentTime() || 0;
    syncStamped[syncCursor] = nowSec;
    syncCursor++;
    draftText = syncLines
      .map((line, i) =>
        syncStamped[i] !== null ? `[${formatLrcStamp(syncStamped[i]!)}] ${line}` : line,
      )
      .join('\n');
    if (syncCursor >= syncLines.length) {
      tapRunning = false;
      deps?.showToast('All lines stamped! Tap "Save Lyrics" to keep.');
    }
    renderBody();
  };

  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      cleanup();
      return;
    }
    if (
      activeTab === 'sync' &&
      tapRunning &&
      e.code === 'Space' &&
      document.activeElement?.tagName !== 'TEXTAREA' &&
      document.activeElement?.tagName !== 'INPUT'
    ) {
      e.preventDefault();
      stampNextLine();
    }
  };
  window.addEventListener('keydown', onKey);
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) cleanup();
  });

  fileInput.addEventListener('change', async () => {
    const f = fileInput.files?.[0];
    fileInput.value = '';
    if (!f) return;
    try {
      const txt = await f.text();
      draftText = txt.replace(/\r\n/g, '\n').trim();
      lastActiveLineIdx = -1;
      deps?.showToast(`Loaded "${f.name}" — tap Save Lyrics to store on song`);
      render();
    } catch {
      deps?.showToast('Could not read lyrics file');
    }
  });

  const commitSaveLyrics = async () => {
    if (!activeTrackId) {
      deps?.showToast('Pick a song first');
      return;
    }
    await deps?.saveTrackLyrics(activeTrackId, draftText.trim());
    const map = deps?.getTrackMetaMap();
    if (map && map[activeTrackId]) {
      map[activeTrackId].lyrics = draftText.trim();
    }
    deps?.showToast('Saved synced lyrics to song');
    render();
  };

  const exportLrcFile = async () => {
    if (!draftText.trim()) {
      deps?.showToast('Nothing to export yet');
      return;
    }
    const rawName = getTrackLabel(activeTrackId).replace(/[\\/:*?"<>|]/g, '_').slice(0, 72) || 'lyrics';
    const blob = new Blob([draftText.trim() + '\n'], { type: 'text/plain;charset=utf-8' });
    const res = await saveBlobToDevice(blob, `${rawName}.lrc`, {
      target: 'downloads',
      subfolder: 'NEXUS/Lyrics',
      mimeType: 'text/plain',
    });
    deps?.showToast(res.ok ? `Saved "${rawName}.lrc"` : 'Export cancelled');
  };

  const renderBody = () => {
    const body = sheet.querySelector('[data-ls-body]') as HTMLElement | null;
    if (!body) return;

    if (activeTab === 'karaoke') {
      const parsed = parseLrcLines(draftText);
      if (parsed.lines.length === 0) {
        body.innerHTML = `
          <div style="text-align:center;padding:34px 16px;color:#94a3b8;font-size:13px;line-height:1.55">
            No lyrics saved for this song yet.<br/>
            Import an <strong style="color:#e4e4e7">.lrc</strong> file or paste lines in <strong style="color:#38bdf8">Tap-Sync</strong> / <strong style="color:#38bdf8">Edit</strong>.
          </div>
        `;
        return;
      }

      body.innerHTML = `
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
          <span style="font-size:11px;color:${parsed.synced ? '#34d399' : '#fbbf24'};font-weight:700">
            ${parsed.synced ? 'Time-Synced .LRC · Tap any line to jump' : 'Plain Lyrics · Use Tap-Sync tab to add timestamps'}
          </span>
          <div style="display:flex;gap:4px">
            <button type="button" class="nxls2-btn" data-ls-sz="sm" style="${textSize === 'sm' ? 'border-color:#38bdf8;color:#38bdf8' : ''}">A-</button>
            <button type="button" class="nxls2-btn" data-ls-sz="md" style="${textSize === 'md' ? 'border-color:#38bdf8;color:#38bdf8' : ''}">A</button>
            <button type="button" class="nxls2-btn" data-ls-sz="lg" style="${textSize === 'lg' ? 'border-color:#38bdf8;color:#38bdf8' : ''}">A+</button>
          </div>
        </div>
        <div class="nxls2-karaoke-list" data-ls-klist>
          ${parsed.lines
            .map(
              (ln, i) => `
            <button type="button" class="nxls2-line" data-ls-idx="${i}" data-size="${textSize}" ${
                ln.timeSec !== null ? `data-ls-sec="${ln.timeSec.toFixed(3)}"` : ''
              }>
              ${ln.timeSec !== null ? `<span class="nxls2-stamp">${formatClock(ln.timeSec)}</span>` : ''}
              <span class="nxls2-ltxt">${escapeHtml(ln.text)}</span>
            </button>
          `,
            )
            .join('')}
        </div>
      `;

      body.addEventListener(
        'scroll',
        () => {
          userScrollingUntil = Date.now() + 2600;
        },
        { passive: true },
      );

      body.querySelectorAll('[data-ls-sz]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const sz = btn.getAttribute('data-ls-sz') as 'sm' | 'md' | 'lg';
          if (sz === 'sm' || sz === 'md' || sz === 'lg') {
            textSize = sz;
            try {
              localStorage.setItem(SIZE_KEY, sz);
            } catch {}
            renderBody();
          }
        });
      });

      body.querySelectorAll('[data-ls-sec]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const sec = Number(btn.getAttribute('data-ls-sec'));
          if (!Number.isFinite(sec)) return;
          if (activeTrackId && activeTrackId !== deps?.getCurrentTrackId()) {
            deps?.playTrack(activeTrackId);
            setTimeout(() => deps?.seekTo(sec), 260);
          } else {
            deps?.seekTo(sec);
          }
        });
      });
      return;
    }

    if (activeTab === 'sync') {
      if (syncLines.length === 0) {
        const clean = stripLrcTimestamps(draftText);
        syncLines = clean
          .split('\n')
          .map((x) => x.trim())
          .filter(Boolean);
        syncStamped = syncLines.map(() => null);
        syncCursor = 0;
      }

      const curLine = syncLines[syncCursor] || '';
      const nextLine = syncLines[syncCursor + 1] || '';

      body.innerHTML = `
        <div class="nxls2-tap-card">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
            <div style="font-size:12.5px;font-weight:700;color:#f8fafc">Tap-Sync Studio (${syncCursor}/${syncLines.length} lines)</div>
            <div style="display:flex;gap:6px">
              <button type="button" class="nxls2-btn" data-ls-toggle-tap>${tapRunning ? 'Pause Sync' : 'Start Tap-Sync'}</button>
              <button type="button" class="nxls2-btn" data-ls-reset-tap>Reset</button>
            </div>
          </div>
          ${
            tapRunning
              ? `
            <div style="background:#0b101b;border:1px solid #24304a;border-radius:12px;padding:10px 12px">
              <div style="font-size:10.5px;color:#38bdf8;font-weight:700;text-transform:uppercase">Up Next To Stamp:</div>
              <div style="font-size:15px;font-weight:800;color:#ffffff;margin-top:4px">${escapeHtml(curLine || 'Finished all lines!')}</div>
              ${nextLine ? `<div style="font-size:12px;color:#94a3b8;margin-top:4px">Then: ${escapeHtml(nextLine)}</div>` : ''}
            </div>
            <div style="display:flex;gap:8px">
              <button type="button" class="nxls2-tap-btn" data-ls-stamp>Stamp Line Now (or press Space)</button>
              <button type="button" class="nxls2-btn" data-ls-undo>Undo</button>
            </div>
          `
              : `<div style="font-size:11.5px;color:#94a3b8">Play the song and tap "Start Tap-Sync", then tap on each line as it begins.</div>`
          }
        </div>
        <textarea class="nxls2-textarea" data-ls-sync-src placeholder="Paste plain lyric lines here (one line per verse)...">${escapeHtml(
          syncLines.join('\n'),
        )}</textarea>
      `;

      const srcTa = body.querySelector('[data-ls-sync-src]') as HTMLTextAreaElement | null;
      srcTa?.addEventListener('input', () => {
        const lines = srcTa.value
          .replace(/\r\n/g, '\n')
          .split('\n')
          .map((x) => x.trim())
          .filter(Boolean);
        syncLines = lines;
        syncStamped = lines.map((_, i) => syncStamped[i] ?? null);
        if (syncCursor > lines.length) syncCursor = lines.length;
      });

      body.querySelector('[data-ls-toggle-tap]')?.addEventListener('click', () => {
        if (syncLines.length === 0) {
          deps?.showToast('Paste lyric lines first before starting Tap-Sync');
          return;
        }
        tapRunning = !tapRunning;
        if (tapRunning && activeTrackId && activeTrackId !== deps?.getCurrentTrackId()) {
          deps?.playTrack(activeTrackId);
        } else if (tapRunning && !deps?.isPlaying()) {
          deps?.togglePlayPause();
        }
        renderBody();
      });

      body.querySelector('[data-ls-reset-tap]')?.addEventListener('click', () => {
        syncStamped = syncLines.map(() => null);
        syncCursor = 0;
        tapRunning = false;
        renderBody();
      });

      body.querySelector('[data-ls-stamp]')?.addEventListener('click', stampNextLine);
      body.querySelector('[data-ls-undo]')?.addEventListener('click', () => {
        if (syncCursor > 0) {
          syncCursor--;
          syncStamped[syncCursor] = null;
          draftText = syncLines
            .map((line, i) =>
              syncStamped[i] !== null ? `[${formatLrcStamp(syncStamped[i]!)}] ${line}` : line,
            )
            .join('\n');
          renderBody();
        }
      });
      return;
    }

    body.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
        <span style="font-size:11.5px;color:#94a3b8">Raw .LRC or plain text</span>
        <div style="display:flex;gap:6px">
          <button type="button" class="nxls2-btn" data-ls-shift="-0.5">-0.5s</button>
          <button type="button" class="nxls2-btn" data-ls-shift="-0.25">-0.25s</button>
          <button type="button" class="nxls2-btn" data-ls-shift="0.25">+0.25s</button>
          <button type="button" class="nxls2-btn" data-ls-shift="0.5">+0.5s</button>
        </div>
      </div>
      <textarea class="nxls2-textarea" data-ls-raw-ta placeholder="[00:12.40] Paste .lrc or plain lyrics...">${escapeHtml(draftText)}</textarea>
    `;

    const rawTa = body.querySelector('[data-ls-raw-ta]') as HTMLTextAreaElement | null;
    rawTa?.addEventListener('input', () => {
      draftText = rawTa.value;
    });
    body.querySelectorAll('[data-ls-shift]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const d = Number(btn.getAttribute('data-ls-shift'));
        if (!Number.isFinite(d)) return;
        draftText = shiftLrcTiming(draftText, d);
        if (rawTa) rawTa.value = draftText;
        deps?.showToast(`Shifted lyrics timing ${d > 0 ? '+' : ''}${d}s`);
      });
    });
  };

  const render = () => {
    const isPlayingCur = activeTrackId && activeTrackId === deps?.getCurrentTrackId() && deps?.isPlaying();
    sheet.innerHTML = `
      <div class="nxls2-head">
        <div style="min-width:0">
          <div class="nxls2-title">Synced Lyrics Studio (.LRC)</div>
          <div class="nxls2-sub">${escapeHtml(getTrackLabel(activeTrackId))}</div>
        </div>
        <button type="button" class="nxls2-close" aria-label="Close">×</button>
      </div>

      <div class="nxls2-bar">
        <select class="nxls2-select" data-ls-song>
          ${
            entries.length === 0
              ? '<option value="">No songs loaded</option>'
              : entries
                  .map(
                    (e) =>
                      `<option value="${escapeHtml(e.id)}" ${e.id === activeTrackId ? 'selected' : ''}>${escapeHtml(
                        getTrackLabel(e.id),
                      )}</option>`,
                  )
                  .join('')
          }
        </select>
        <button type="button" class="nxls2-btn" data-ls-play>${isPlayingCur ? 'Pause' : 'Play'}</button>
        <span data-ls-clock style="font-family:monospace;font-size:11.5px;color:#38bdf8">${formatClock(
          deps?.getCurrentTime() || 0,
        )}</span>
      </div>

      <div class="nxls2-tabs">
        <button type="button" class="nxls2-tab" data-ls-tab="karaoke" data-active="${activeTab === 'karaoke'}">Karaoke View</button>
        <button type="button" class="nxls2-tab" data-ls-tab="sync" data-active="${activeTab === 'sync'}">Tap-Sync</button>
        <button type="button" class="nxls2-tab" data-ls-tab="raw" data-active="${activeTab === 'raw'}">Edit / Offset</button>
      </div>

      <div class="nxls2-body" data-ls-body></div>

      <div class="nxls2-controls">
        <div style="display:flex;gap:6px">
          <button type="button" class="nxls2-btn" data-ls-import>Import .LRC</button>
          <button type="button" class="nxls2-btn" data-ls-export>Save .LRC File</button>
        </div>
        <button type="button" class="nxls2-btn nxls2-btn-emerald" data-ls-save>Save to Song</button>
      </div>
    `;

    sheet.querySelector('.nxls2-close')?.addEventListener('click', cleanup);
    const songSel = sheet.querySelector('[data-ls-song]') as HTMLSelectElement | null;
    songSel?.addEventListener('change', () => {
      activeTrackId = songSel.value;
      const latestMap = deps?.getTrackMetaMap() || {};
      draftText = activeTrackId ? latestMap[activeTrackId]?.lyrics || '' : '';
      syncLines = [];
      syncStamped = [];
      syncCursor = 0;
      tapRunning = false;
      lastActiveLineIdx = -1;
      render();
    });

    sheet.querySelector('[data-ls-play]')?.addEventListener('click', () => {
      if (activeTrackId && activeTrackId !== deps?.getCurrentTrackId()) {
        deps?.playTrack(activeTrackId);
      } else {
        deps?.togglePlayPause();
      }
      setTimeout(() => {
        const pBtn = sheet.querySelector('[data-ls-play]');
        const playingNow = activeTrackId === deps?.getCurrentTrackId() && deps?.isPlaying();
        if (pBtn) pBtn.textContent = playingNow ? 'Pause' : 'Play';
      }, 90);
    });

    sheet.querySelectorAll('[data-ls-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const next = btn.getAttribute('data-ls-tab') as 'karaoke' | 'sync' | 'raw';
        if (next === 'karaoke' || next === 'sync' || next === 'raw') {
          activeTab = next;
          lastActiveLineIdx = -1;
          render();
        }
      });
    });

    sheet.querySelector('[data-ls-import]')?.addEventListener('click', () => fileInput.click());
    sheet.querySelector('[data-ls-export]')?.addEventListener('click', () => void exportLrcFile());
    sheet.querySelector('[data-ls-save]')?.addEventListener('click', () => void commitSaveLyrics());

    renderBody();
  };

  render();
  document.body.appendChild(backdrop);

  const tick = () => {
    if (!document.getElementById(MODAL_ID)) {
      rafId = 0;
      return;
    }
    const nowSec = deps?.getCurrentTime() || 0;
    const clockEl = sheet.querySelector('[data-ls-clock]');
    if (clockEl) clockEl.textContent = formatClock(nowSec);

    if (activeTab === 'karaoke' && activeTrackId && activeTrackId === deps?.getCurrentTrackId()) {
      const klist = sheet.querySelector('[data-ls-klist]');
      if (klist) {
        const btns = Array.from(klist.querySelectorAll('[data-ls-sec]')) as HTMLElement[];
        let matchIdx = -1;
        for (let i = 0; i < btns.length; i++) {
          const t = Number(btns[i].getAttribute('data-ls-sec'));
          if (Number.isFinite(t) && t <= nowSec + 0.12) matchIdx = i;
          else break;
        }
        if (matchIdx !== lastActiveLineIdx) {
          lastActiveLineIdx = matchIdx;
          btns.forEach((b, i) => {
            b.setAttribute('data-current', i === matchIdx ? 'true' : 'false');
          });
          if (matchIdx >= 0 && Date.now() > userScrollingUntil) {
            try {
              btns[matchIdx].scrollIntoView({ block: 'center', behavior: 'smooth' });
            } catch {}
          }
        }
      }
    }
    rafId = requestAnimationFrame(tick);
  };
  rafId = requestAnimationFrame(tick);
}
