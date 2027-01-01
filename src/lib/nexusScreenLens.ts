/**
 * Press-and-Hold Magnifying Lens for the NEXUS #1 PDF Reader.
 *
 * Scoped strictly to the built-in PDF Reader dialog:
 *  - Press and hold still (~300ms) on any PDF page spot -> pops up a circular
 *    obsidian magnifying lens above your finger showing crisp amplified
 *    PDF <canvas> pages, images, or text.
 *  - Never intercepts touches, holds, clicks, or scrolling anywhere else in the player.
 *  - Optional latched PDF Lens Mode from Settings / Tools Drawer for instant drag-to-magnify.
 *  - Shares magnification power ('lensPower': 2 | 2.5 | 3) in 'nexus_comic_prefs_v1'.
 *
 * Zero backdrop-filter, zero window.alert/confirm/open.
 */

import { getComicPrefs, saveComicPrefs } from './nexusComicReader';

const STYLE_ID = 'nexus-screen-lens-styles';
const LENS_ID = 'nexus-global-screen-lens';
const BADGE_ID = 'nexus-global-lens-exit';

const LENS_SIZE = 188;
const LENS_HALF = LENS_SIZE / 2;

let initialized = false;
let latchedMode = false;
let activePower = 2.5;
let onToastCb: ((msg: string) => void) | null = null;
let syncStateFn: (() => void) | null = null;

export function isGlobalLensLatched(): boolean {
  return latchedMode;
}

export function toggleGlobalLensLatched(force?: boolean): boolean {
  latchedMode = typeof force === 'boolean' ? force : !latchedMode;
  syncStateFn?.();
  return latchedMode;
}

function injectStyles(): void {
  if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    body.nxlens-drag-lock,
    body.nxlens-drag-lock * {
      -webkit-user-select: none !important;
      user-select: none !important;
      -webkit-touch-callout: none !important;
    }
    body.nxlens-latched [role="dialog"][aria-label^="PDF Reader:"] {
      touch-action: none;
    }
    .nxlens-orb {
      position: fixed; z-index: 220;
      width: ${LENS_SIZE}px; height: ${LENS_SIZE}px;
      border-radius: 9999px; overflow: hidden; pointer-events: none;
      background: #09090d;
      border: 1.5px solid rgba(255, 255, 255, 0.36);
      box-shadow: 0 14px 36px rgba(0, 0, 0, 0.78), inset 0 0 0 1px rgba(0, 0, 0, 0.5);
      display: none;
      box-sizing: border-box;
    }
    .nxlens-orb.is-on { display: block; }
    .nxlens-layer {
      position: absolute; inset: 0; overflow: hidden; display: none;
      pointer-events: none;
    }
    .nxlens-layer.is-on { display: block; }
    .nxlens-img {
      position: absolute; left: 0; top: 0; max-width: none; max-height: none;
      transform-origin: 0 0; pointer-events: none;
    }
    .nxlens-canvas {
      width: 100%; height: 100%; display: block; pointer-events: none;
    }
    .nxlens-domwrap {
      position: absolute; left: 0; top: 0; transform-origin: 0 0;
      pointer-events: none;
    }
    .nxlens-domwrap * {
      pointer-events: none !important;
    }
    .nxlens-textbox {
      width: 100%; height: 100%; display: flex; align-items: center; justify-content: center;
      padding: 20px; box-sizing: border-box; text-align: center;
      color: #ffffff; font-weight: 600; line-height: 1.38;
      word-break: break-word; overflow: hidden;
      font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    }
    .nxlens-reticle {
      position: absolute; left: 50%; top: 50%; width: 6px; height: 6px;
      margin: -3px 0 0 -3px; border-radius: 9999px;
      border: 1px solid rgba(255, 255, 255, 0.45);
      background: rgba(9, 9, 12, 0.45);
      pointer-events: none; z-index: 4;
    }
    .nxlens-exit {
      position: fixed; right: 14px; bottom: calc(74px + env(safe-area-inset-bottom));
      z-index: 215; display: none; align-items: center; gap: 6px;
      min-height: 40px; padding: 0 13px; border-radius: 12px;
      background: #14141a; border: 1px solid rgba(255, 255, 255, 0.22);
      color: #fafafa; font-size: 12px; font-weight: 700; cursor: pointer;
      box-shadow: 0 10px 26px rgba(0, 0, 0, 0.65);
      font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    }
    .nxlens-exit.is-on { display: inline-flex; }
    .nxlens-exit:active { background: #22222b; }
  `;
  document.head.appendChild(style);
}

function getRenderedMediaBox(el: HTMLElement, nw: number, nh: number) {
  const r = el.getBoundingClientRect();
  if (!nw || !nh || !r.width || !r.height) return r;
  const scale = Math.min(r.width / nw, r.height / nh);
  const rw = nw * scale;
  const rh = nh * scale;
  return {
    left: r.left + (r.width - rw) / 2,
    top: r.top + (r.height - rh) / 2,
    width: rw,
    height: rh,
    right: r.left + (r.width + rw) / 2,
    bottom: r.top + (r.height + rh) / 2,
  };
}

const PDF_READER_SELECTOR = '[role="dialog"][aria-label^="PDF Reader:"]';

function isIgnoredTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return true;
  if (target.closest('#nexus-comic-viewer')) return true;
  if (!target.closest(PDF_READER_SELECTOR)) return true;
  if (target.closest(`#${BADGE_ID}`)) return true;
  if (target.closest('header, footer, nav, button, input[type="range"], input[type="checkbox"], input[type="radio"], select')) return true;
  if (target.closest('[data-nx-pick-active="true"], [data-nxsp-active="true"]')) return true;
  return false;
}

function findHitTarget(cx: number, cy: number): HTMLElement | null {
  const els = document.elementsFromPoint(cx, cy);
  for (const el of els) {
    if (!(el instanceof HTMLElement)) continue;
    if (el.id === LENS_ID || el.closest(`#${LENS_ID}`) || el.id === BADGE_ID) continue;
    if (el.tagName === 'HTML' || el.tagName === 'BODY') continue;
    return el;
  }
  return null;
}

function findVisualHost(el: HTMLElement): HTMLElement {
  const vw = window.innerWidth;
  let cur: HTMLElement | null = el;
  let best: HTMLElement = el;
  for (let depth = 0; depth < 6 && cur; depth++) {
    if (cur === document.body || cur === document.documentElement) break;
    const r = cur.getBoundingClientRect();
    if (r.width > vw + 12 || r.height > 440) break;
    const childrenCount = cur.querySelectorAll('*').length;
    if (childrenCount > 130) break;
    best = cur;
    if (r.width >= 180 && r.height >= 28 && childrenCount >= 1) {
      // Stop cleanly at compact row / card / paragraph level
      const tag = cur.tagName;
      if (tag === 'BUTTON' || tag === 'A' || tag === 'LI' || tag === 'P' || tag === 'PRE') break;
    }
    cur = cur.parentElement;
  }
  return best;
}

function extractReadableSnippet(cx: number, cy: number, el: HTMLElement): string {
  if (el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement) {
    const val = (el.value || el.placeholder || '').trim();
    if (!val) return '';
    const r = el.getBoundingClientRect();
    const lines = val.split(/\n+/).filter(Boolean);
    if (lines.length <= 1) return val.slice(0, 140);
    const ratio = Math.min(1, Math.max(0, (cy - r.top) / Math.max(1, r.height)));
    const idx = Math.min(lines.length - 1, Math.floor(ratio * lines.length));
    return lines[idx].slice(0, 140);
  }
  try {
    const docAny = document as any;
    let node: Node | null = null;
    let offset = 0;
    if (typeof docAny.caretPositionFromPoint === 'function') {
      const pos = docAny.caretPositionFromPoint(cx, cy);
      if (pos) {
        node = pos.offsetNode;
        offset = pos.offset || 0;
      }
    } else if (typeof document.caretRangeFromPoint === 'function') {
      const range = document.caretRangeFromPoint(cx, cy);
      if (range) {
        node = range.startContainer;
        offset = range.startOffset || 0;
      }
    }
    if (node && node.nodeType === Node.TEXT_NODE) {
      const full = (node.textContent || '').replace(/\s+/g, ' ').trim();
      if (full) {
        const start = Math.max(0, offset - 36);
        return full.slice(start, start + 96).trim();
      }
    }
  } catch {}
  return (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 110);
}

export function initScreenLens(opts?: { onToast?: (msg: string) => void }): void {
  if (typeof window === 'undefined' || typeof document === 'undefined' || initialized) return;
  initialized = true;
  if (opts?.onToast) onToastCb = opts.onToast;

  injectStyles();
  activePower = getComicPrefs().lensPower || 2.5;

  const orb = document.createElement('div');
  orb.id = LENS_ID;
  orb.className = 'nxlens-orb';
  orb.innerHTML = `
    <div class="nxlens-layer" data-nxl-mode="img"><img class="nxlens-img" data-nxl-img alt="" /></div>
    <div class="nxlens-layer" data-nxl-mode="canvas"><canvas class="nxlens-canvas" data-nxl-canvas></canvas></div>
    <div class="nxlens-layer" data-nxl-mode="dom"><div class="nxlens-domwrap" data-nxl-domwrap></div></div>
    <div class="nxlens-layer" data-nxl-mode="text"><div class="nxlens-textbox" data-nxl-textbox></div></div>
    <div class="nxlens-reticle"></div>
  `;
  const exitBtn = document.createElement('button');
  exitBtn.id = BADGE_ID;
  exitBtn.type = 'button';
  exitBtn.className = 'nxlens-exit';
  exitBtn.innerHTML = `
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
    <span>Lens ${activePower}× · Tap to Exit</span>
  `;
  exitBtn.addEventListener('click', () => toggleGlobalLensLatched(false));

  const mountLensNodes = () => {
    if (!document.body) return;
    if (!orb.isConnected) document.body.appendChild(orb);
    if (!exitBtn.isConnected) document.body.appendChild(exitBtn);
  };
  if (document.body) {
    mountLensNodes();
  } else {
    document.addEventListener('DOMContentLoaded', mountLensNodes, { once: true });
  }

  const imgLayer = orb.querySelector<HTMLElement>('[data-nxl-mode="img"]')!;
  const imgEl = orb.querySelector<HTMLImageElement>('[data-nxl-img]')!;
  const canvasLayer = orb.querySelector<HTMLElement>('[data-nxl-mode="canvas"]')!;
  const canvasEl = orb.querySelector<HTMLCanvasElement>('[data-nxl-canvas]')!;
  const domLayer = orb.querySelector<HTMLElement>('[data-nxl-mode="dom"]')!;
  const domWrap = orb.querySelector<HTMLElement>('[data-nxl-domwrap]')!;
  const textLayer = orb.querySelector<HTMLElement>('[data-nxl-mode="text"]')!;
  const textBox = orb.querySelector<HTMLElement>('[data-nxl-textbox]')!;

  let showing = false;
  let holdActive = false;
  let isTouching = false;
  let movedFar = false;
  let suppressClick = false;
  let lastTouchEndAt = 0;
  let startX = 0;
  let startY = 0;
  let lastX = 0;
  let lastY = 0;
  let touchStartAt = 0;
  let holdTimer: number | null = null;
  let cachedHost: HTMLElement | null = null;

  const setActiveLayer = (mode: 'img' | 'canvas' | 'dom' | 'text') => {
    imgLayer.classList.toggle('is-on', mode === 'img');
    canvasLayer.classList.toggle('is-on', mode === 'canvas');
    domLayer.classList.toggle('is-on', mode === 'dom');
    textLayer.classList.toggle('is-on', mode === 'text');
  };

  const hideOrb = () => {
    if (!showing) return;
    showing = false;
    orb.classList.remove('is-on');
    document.body?.classList.remove('nxlens-drag-lock');
  };

  const clearHoldTimer = () => {
    if (holdTimer !== null) {
      window.clearTimeout(holdTimer);
      holdTimer = null;
    }
  };

  syncStateFn = () => {
    activePower = getComicPrefs().lensPower || 2.5;
    document.body?.classList.toggle('nxlens-latched', latchedMode);
    exitBtn.classList.toggle('is-on', latchedMode);
    const lbl = exitBtn.querySelector('span');
    if (lbl) lbl.textContent = `Lens ${activePower}× · Tap to Exit`;
    if (!latchedMode && !holdActive) hideOrb();
    if (latchedMode) {
      const inPdf = Boolean(document.querySelector(PDF_READER_SELECTOR));
      onToastCb?.(
        inPdf
          ? `PDF Lens ${activePower}× on — slide finger on page`
          : `PDF Lens ${activePower}× ready — open any PDF to magnify`,
      );
    }
  };

  const positionOrb = (cx: number, cy: number, isTouchInput: boolean) => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const left = Math.min(vw - LENS_SIZE - 8, Math.max(8, cx - LENS_HALF));
    let top = isTouchInput ? cy - LENS_SIZE - 30 : cy - LENS_HALF;
    if (isTouchInput && top < 12) {
      top = Math.min(vh - LENS_SIZE - 12, cy + 36);
    } else if (!isTouchInput) {
      top = Math.min(vh - LENS_SIZE - 8, Math.max(8, top));
    }
    orb.style.left = `${Math.round(left)}px`;
    orb.style.top = `${Math.round(top)}px`;
    if (!showing) {
      showing = true;
      orb.classList.add('is-on');
      document.body?.classList.add('nxlens-drag-lock');
    }
  };

  const updateOrbAt = (cx: number, cy: number, isTouchInput: boolean) => {
    activePower = getComicPrefs().lensPower || 2.5;
    const hit = findHitTarget(cx, cy);
    if (!hit) {
      hideOrb();
      return;
    }

    // 1. Direct Image magnification
    if (hit instanceof HTMLImageElement && (hit.currentSrc || hit.src)) {
      const box = getRenderedMediaBox(hit, hit.naturalWidth, hit.naturalHeight);
      if (box.width >= 24 && box.height >= 24) {
        setActiveLayer('img');
        const src = hit.currentSrc || hit.src;
        if (imgEl.dataset.srcRef !== src) {
          imgEl.src = src;
          imgEl.dataset.srcRef = src;
        }
        const ptX = Math.min(box.right, Math.max(box.left, cx));
        const ptY = Math.min(box.bottom, Math.max(box.top, cy));
        imgEl.style.width = `${box.width * activePower}px`;
        imgEl.style.height = `${box.height * activePower}px`;
        imgEl.style.transform = `translate3d(${LENS_HALF - (ptX - box.left) * activePower}px, ${LENS_HALF - (ptY - box.top) * activePower}px, 0)`;
        positionOrb(cx, cy, isTouchInput);
        return;
      }
    }

    // 2. Canvas (e.g., regular PDF Reader pages) & Video frames
    if (hit instanceof HTMLCanvasElement && hit.width > 0 && hit.height > 0) {
      const r = hit.getBoundingClientRect();
      if (r.width >= 24 && r.height >= 24) {
        setActiveLayer('canvas');
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        const pxSize = Math.round(LENS_SIZE * dpr);
        if (canvasEl.width !== pxSize || canvasEl.height !== pxSize) {
          canvasEl.width = pxSize;
          canvasEl.height = pxSize;
        }
        const ctx = canvasEl.getContext('2d');
        if (ctx) {
          const sxScale = hit.width / r.width;
          const syScale = hit.height / r.height;
          const sw = (LENS_SIZE / activePower) * sxScale;
          const sh = (LENS_SIZE / activePower) * syScale;
          const centerX = (cx - r.left) * sxScale;
          const centerY = (cy - r.top) * syScale;
          ctx.fillStyle = '#09090d';
          ctx.fillRect(0, 0, pxSize, pxSize);
          try {
            ctx.drawImage(hit, centerX - sw / 2, centerY - sh / 2, sw, sh, 0, 0, pxSize, pxSize);
            positionOrb(cx, cy, isTouchInput);
            return;
          } catch {}
        }
      }
    }

    if (hit instanceof HTMLVideoElement && hit.videoWidth > 0 && hit.videoHeight > 0) {
      const box = getRenderedMediaBox(hit, hit.videoWidth, hit.videoHeight);
      setActiveLayer('canvas');
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const pxSize = Math.round(LENS_SIZE * dpr);
      if (canvasEl.width !== pxSize || canvasEl.height !== pxSize) {
        canvasEl.width = pxSize;
        canvasEl.height = pxSize;
      }
      const ctx = canvasEl.getContext('2d');
      if (ctx) {
        const sxScale = hit.videoWidth / Math.max(1, box.width);
        const syScale = hit.videoHeight / Math.max(1, box.height);
        const sw = (LENS_SIZE / activePower) * sxScale;
        const sh = (LENS_SIZE / activePower) * syScale;
        const centerX = (cx - box.left) * sxScale;
        const centerY = (cy - box.top) * syScale;
        ctx.fillStyle = '#050507';
        ctx.fillRect(0, 0, pxSize, pxSize);
        try {
          ctx.drawImage(hit, centerX - sw / 2, centerY - sh / 2, sw, sh, 0, 0, pxSize, pxSize);
          positionOrb(cx, cy, isTouchInput);
          return;
        } catch {}
      }
    }

    // 3. Textarea / Input value amplification
    if (hit instanceof HTMLTextAreaElement || hit instanceof HTMLInputElement) {
      const snippet = extractReadableSnippet(cx, cy, hit);
      if (snippet) {
        setActiveLayer('text');
        textBox.style.fontSize = `${Math.round(10 * activePower)}px`;
        textBox.textContent = snippet;
        positionOrb(cx, cy, isTouchInput);
        return;
      }
    }

    // 4. Compact HTML text / UI host magnification (vector-sharp CSS scale)
    const host = findVisualHost(hit);
    const hostRect = host.getBoundingClientRect();
    const canCloneDom =
      hostRect.width >= 20 &&
      hostRect.height >= 16 &&
      hostRect.width <= window.innerWidth + 16 &&
      hostRect.height <= 460 &&
      host.querySelectorAll('*').length <= 140;

    if (canCloneDom) {
      setActiveLayer('dom');
      if (cachedHost !== host) {
        cachedHost = host;
        const clone = host.cloneNode(true) as HTMLElement;
        clone.removeAttribute('id');
        clone.querySelectorAll('[id]').forEach((n) => n.removeAttribute('id'));
        clone.querySelectorAll('script').forEach((s) => s.remove());
        const cs = window.getComputedStyle(host);
        let effBg = cs.backgroundColor;
        if (!effBg || effBg === 'rgba(0, 0, 0, 0)' || effBg === 'transparent') {
          let anc: HTMLElement | null = host.parentElement;
          while (anc && anc !== document.documentElement) {
            const acs = window.getComputedStyle(anc);
            const abg = acs.backgroundColor;
            if (abg && abg !== 'rgba(0, 0, 0, 0)' && abg !== 'transparent') {
              effBg = abg;
              break;
            }
            anc = anc.parentElement;
          }
        }
        clone.style.width = `${hostRect.width}px`;
        clone.style.height = `${hostRect.height}px`;
        clone.style.margin = '0';
        clone.style.boxSizing = 'border-box';
        clone.style.color = cs.color || '#f4f4f5';
        clone.style.fontFamily = cs.fontFamily;
        clone.style.fontSize = cs.fontSize;
        clone.style.fontWeight = cs.fontWeight;
        clone.style.lineHeight = cs.lineHeight;
        clone.style.letterSpacing = cs.letterSpacing;
        if (effBg && effBg !== 'rgba(0, 0, 0, 0)' && effBg !== 'transparent') {
          clone.style.backgroundColor = effBg;
        }
        domWrap.replaceChildren(clone);
      }
      const relX = cx - hostRect.left;
      const relY = cy - hostRect.top;
      domWrap.style.transform = `translate3d(${LENS_HALF - relX * activePower}px, ${LENS_HALF - relY * activePower}px, 0) scale(${activePower})`;
      positionOrb(cx, cy, isTouchInput);
      return;
    }

    // 5. Fallback crisp enlarged text snippet
    const snippet = extractReadableSnippet(cx, cy, hit);
    if (snippet) {
      setActiveLayer('text');
      textBox.style.fontSize = `${Math.round(9.5 * activePower)}px`;
      textBox.textContent = snippet;
      positionOrb(cx, cy, isTouchInput);
    } else {
      hideOrb();
    }
  };

  document.addEventListener(
    'touchstart',
    (e) => {
      if (e.touches.length !== 1) {
        isTouching = false;
        clearHoldTimer();
        holdActive = false;
        hideOrb();
        return;
      }
      if (isIgnoredTarget(e.target)) {
        clearHoldTimer();
        holdActive = false;
        return;
      }
      const t = e.touches[0];
      isTouching = true;
      movedFar = false;
      suppressClick = false;
      startX = t.clientX;
      startY = t.clientY;
      lastX = t.clientX;
      lastY = t.clientY;
      touchStartAt = Date.now();
      cachedHost = null;

      clearHoldTimer();
      if (latchedMode) {
        updateOrbAt(t.clientX, t.clientY, true);
      } else {
        holdTimer = window.setTimeout(() => {
          holdTimer = null;
          if (isTouching && !movedFar && !isIgnoredTarget(e.target)) {
            holdActive = true;
            suppressClick = true;
            updateOrbAt(lastX, lastY, true);
            if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
              try {
                navigator.vibrate(8);
              } catch {}
            }
          }
        }, 300);
      }
    },
    { passive: true, capture: true },
  );

  document.addEventListener(
    'touchmove',
    (e) => {
      if (!isTouching || e.touches.length !== 1) return;
      const t = e.touches[0];
      lastX = t.clientX;
      lastY = t.clientY;
      if (Math.hypot(t.clientX - startX, t.clientY - startY) > 9) {
        movedFar = true;
        if (!latchedMode && !holdActive) clearHoldTimer();
      }
      if (latchedMode || holdActive) {
        if (e.cancelable) e.preventDefault();
        suppressClick = true;
        updateOrbAt(t.clientX, t.clientY, true);
      }
    },
    { passive: false, capture: true },
  );

  const onTouchRelease = () => {
    isTouching = false;
    lastTouchEndAt = Date.now();
    clearHoldTimer();
    if (holdActive) {
      holdActive = false;
      suppressClick = true;
      hideOrb();
      window.setTimeout(() => {
        suppressClick = false;
      }, 360);
      return;
    }
    if (latchedMode) {
      hideOrb();
      if (movedFar || Date.now() - touchStartAt >= 200) {
        suppressClick = true;
        window.setTimeout(() => {
          suppressClick = false;
        }, 360);
      }
    }
  };

  document.addEventListener('touchend', onTouchRelease, { passive: true, capture: true });
  document.addEventListener('touchcancel', onTouchRelease, { passive: true, capture: true });

  document.addEventListener(
    'mousemove',
    (e) => {
      if (!latchedMode || Date.now() - lastTouchEndAt < 700 || isIgnoredTarget(e.target)) {
        if (latchedMode && isIgnoredTarget(e.target)) hideOrb();
        return;
      }
      updateOrbAt(e.clientX, e.clientY, false);
    },
    { passive: true },
  );

  document.addEventListener(
    'click',
    (e) => {
      if (suppressClick) {
        e.preventDefault();
        e.stopPropagation();
        suppressClick = false;
      }
    },
    { capture: true },
  );

  document.addEventListener(
    'contextmenu',
    (e) => {
      if (showing || holdActive || latchedMode) {
        e.preventDefault();
      }
    },
    { capture: true },
  );

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && latchedMode) {
      toggleGlobalLensLatched(false);
    }
  });
}

export function setScreenLensPower(power: number): void {
  saveComicPrefs({ lensPower: power });
  syncStateFn?.();
}
