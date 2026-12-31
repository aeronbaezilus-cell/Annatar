/**
 * Automatic Scheduled Backup & Notification Manager for NEXUS #1.
 * Default: automatically downloads a fresh backup JSON every 10 days
 * and sends a notification (native Android/PC + browser + in-app banner)
 * naming the new backup and the previous backup so you can delete the old one.
 */

export const AUTO_BACKUP_PREF_KEY = 'nexus_auto_backup_v1';

export interface AutoBackupPref {
  enabled: boolean;
  intervalDays: number;
  lastBackupAt: number;
  lastBackupFile: string;
  previousBackupFile: string;
  lastLocation: string;
}

export const DEFAULT_AUTO_BACKUP_PREF: AutoBackupPref = {
  enabled: true,
  intervalDays: 10,
  lastBackupAt: 0,
  lastBackupFile: '',
  previousBackupFile: '',
  lastLocation: '',
};

const DAY_MS = 86_400_000;
const BANNER_ID = 'nexus-auto-backup-banner';
const STYLE_ID = 'nexus-auto-backup-styles';
const CHECK_INTERVAL_MS = 60 * 60 * 1000; // check once per hour while app is open

export interface AutoBackupHostBridge {
  buildBackupJson?: () => Promise<string>;
  saveAndroidDownloads?: (fileName: string, content: string) => Promise<{ saved: boolean; location?: string; error?: string }>;
  onToast?: (msg: string) => void;
}

let cachedPref: AutoBackupPref | null = null;
let hostBridge: AutoBackupHostBridge = {};
let schedulerTimer: number | null = null;
let backupInFlight = false;
let activeCardRender: (() => void) | null = null;

function sanitizeIntervalDays(raw: unknown): number {
  const n = Math.round(Number(raw));
  if (!Number.isFinite(n)) return 10;
  return Math.max(1, Math.min(90, n));
}

function formatDateStamp(ts: number): string {
  const d = new Date(ts);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function getAutoBackupPref(): AutoBackupPref {
  if (cachedPref) return cachedPref;
  let pref: AutoBackupPref = { ...DEFAULT_AUTO_BACKUP_PREF };
  try {
    const raw = localStorage.getItem(AUTO_BACKUP_PREF_KEY);
    if (raw) {
      const p = JSON.parse(raw) as Partial<AutoBackupPref>;
      pref = {
        enabled: typeof p.enabled === 'boolean' ? p.enabled : true,
        intervalDays: sanitizeIntervalDays(p.intervalDays ?? 10),
        lastBackupAt: typeof p.lastBackupAt === 'number' && Number.isFinite(p.lastBackupAt) ? Math.max(0, p.lastBackupAt) : 0,
        lastBackupFile: typeof p.lastBackupFile === 'string' ? p.lastBackupFile : '',
        previousBackupFile: typeof p.previousBackupFile === 'string' ? p.previousBackupFile : '',
        lastLocation: typeof p.lastLocation === 'string' ? p.lastLocation : '',
      };
    }
  } catch {
    // ignore storage errors
  }
  cachedPref = pref;
  return pref;
}

function persistAutoBackupPref(pref: AutoBackupPref): AutoBackupPref {
  cachedPref = pref;
  try {
    localStorage.setItem(AUTO_BACKUP_PREF_KEY, JSON.stringify(pref));
  } catch {
    // ignore storage errors
  }
  if (activeCardRender) {
    try {
      activeCardRender();
    } catch {
      // ignore render errors
    }
  }
  return pref;
}

export function setAutoBackupPref(patch: Partial<AutoBackupPref>): AutoBackupPref {
  const cur = getAutoBackupPref();
  const next: AutoBackupPref = {
    enabled: typeof patch.enabled === 'boolean' ? patch.enabled : cur.enabled,
    intervalDays: patch.intervalDays !== undefined ? sanitizeIntervalDays(patch.intervalDays) : cur.intervalDays,
    lastBackupAt: typeof patch.lastBackupAt === 'number' && Number.isFinite(patch.lastBackupAt) ? Math.max(0, patch.lastBackupAt) : cur.lastBackupAt,
    lastBackupFile: typeof patch.lastBackupFile === 'string' ? patch.lastBackupFile : cur.lastBackupFile,
    previousBackupFile: typeof patch.previousBackupFile === 'string' ? patch.previousBackupFile : cur.previousBackupFile,
    lastLocation: typeof patch.lastLocation === 'string' ? patch.lastLocation : cur.lastLocation,
  };
  return persistAutoBackupPref(next);
}

/**
 * Reload after a backup restore while keeping the newer lastBackupAt on this device
 * so restoring an older backup file does not immediately trigger another download.
 */
export function reloadAutoBackupCache(): AutoBackupPref {
  const prevAt = cachedPref?.lastBackupAt || 0;
  const prevFile = cachedPref?.lastBackupFile || '';
  const prevOld = cachedPref?.previousBackupFile || '';
  const prevLoc = cachedPref?.lastLocation || '';
  cachedPref = null;
  const loaded = getAutoBackupPref();
  if (prevAt > loaded.lastBackupAt) {
    return persistAutoBackupPref({
      ...loaded,
      lastBackupAt: prevAt,
      lastBackupFile: prevFile || loaded.lastBackupFile,
      previousBackupFile: prevOld || loaded.previousBackupFile,
      lastLocation: prevLoc || loaded.lastLocation,
    });
  }
  return loaded;
}

export function getNextBackupDueAt(pref: AutoBackupPref = getAutoBackupPref()): number {
  const base = pref.lastBackupAt > 0 ? pref.lastBackupAt : Date.now();
  return base + pref.intervalDays * DAY_MS;
}

export function formatAutoBackupCountdown(pref: AutoBackupPref = getAutoBackupPref()): string {
  if (!pref.enabled) return 'Paused (manual backups only)';
  if (pref.lastBackupAt <= 0) return `First auto-backup in ${pref.intervalDays} day${pref.intervalDays === 1 ? '' : 's'}`;
  const remainingMs = getNextBackupDueAt(pref) - Date.now();
  if (remainingMs <= 0) return 'Due now';
  const days = Math.floor(remainingMs / DAY_MS);
  const hours = Math.floor((remainingMs % DAY_MS) / 3_600_000);
  if (days >= 1) return `Next in ${days}d${hours > 0 ? ` ${hours}h` : ''}`;
  if (hours >= 1) return `Next in ${hours}h`;
  const mins = Math.max(1, Math.ceil(remainingMs / 60_000));
  return `Next in ${mins}m`;
}

export function isAutoBackupDue(now = Date.now(), pref: AutoBackupPref = getAutoBackupPref()): boolean {
  if (!pref.enabled || pref.lastBackupAt <= 0) return false;
  return now - pref.lastBackupAt >= pref.intervalDays * DAY_MS;
}

function buildBackupFilename(now: number, prevFile: string): string {
  const base = `nexus-1-backup-${formatDateStamp(now)}.json`;
  if (prevFile && prevFile === base) {
    const d = new Date(now);
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    return `nexus-1-backup-${formatDateStamp(now)}-${hh}${mm}.json`;
  }
  return base;
}

export function recordBackupCompleted(fileName: string, location = '', at = Date.now()): AutoBackupPref {
  const cur = getAutoBackupPref();
  const prevFile = cur.lastBackupFile && cur.lastBackupFile !== fileName ? cur.lastBackupFile : cur.previousBackupFile;
  return persistAutoBackupPref({
    ...cur,
    lastBackupAt: at,
    lastBackupFile: fileName,
    previousBackupFile: prevFile,
    lastLocation: location || fileName,
  });
}

function ensureBannerStyles(): void {
  if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return;
  const st = document.createElement('style');
  st.id = STYLE_ID;
  st.textContent = `
    #${BANNER_ID} {
      position: fixed;
      top: calc(env(safe-area-inset-top, 0px) + 12px);
      left: 50%;
      transform: translateX(-50%);
      width: min(calc(100% - 24px), 440px);
      z-index: 120;
      border-radius: 14px;
      border: 1px solid rgba(52, 211, 153, 0.45);
      background: rgba(9, 13, 12, 0.97);
      box-shadow: 0 18px 44px rgba(0, 0, 0, 0.72);
      padding: 12px 14px;
      color: #ecfdf5;
      font-family: Inter, system-ui, -apple-system, sans-serif;
      display: flex;
      align-items: flex-start;
      gap: 10px;
    }
    #${BANNER_ID} .nxab-ic {
      width: 28px;
      height: 28px;
      border-radius: 8px;
      background: rgba(16, 185, 129, 0.18);
      border: 1px solid rgba(52, 211, 153, 0.4);
      color: #6ee7b7;
      display: flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
      font-size: 14px;
      font-weight: 700;
    }
    #${BANNER_ID} .nxab-body {
      flex: 1;
      min-width: 0;
    }
    #${BANNER_ID} .nxab-title {
      font-size: 13px;
      font-weight: 700;
      color: #d1fae5;
      margin: 0 0 2px;
    }
    #${BANNER_ID} .nxab-text {
      font-size: 11.5px;
      line-height: 1.4;
      color: #a7f3d0;
      margin: 0;
      word-break: break-word;
    }
    #${BANNER_ID} .nxab-x {
      width: 28px;
      height: 28px;
      border-radius: 8px;
      border: 1px solid rgba(255, 255, 255, 0.14);
      background: rgba(255, 255, 255, 0.06);
      color: #e4e4e7;
      cursor: pointer;
      flex-shrink: 0;
      font-size: 16px;
      line-height: 1;
    }
  `;
  document.head.appendChild(st);
}

function showInAppBackupBanner(title: string, body: string): void {
  if (typeof document === 'undefined') return;
  ensureBannerStyles();
  document.getElementById(BANNER_ID)?.remove();

  const el = document.createElement('div');
  el.id = BANNER_ID;
  el.setAttribute('role', 'status');

  const ic = document.createElement('div');
  ic.className = 'nxab-ic';
  ic.textContent = '✓';

  const bodyWrap = document.createElement('div');
  bodyWrap.className = 'nxab-body';
  const t = document.createElement('p');
  t.className = 'nxab-title';
  t.textContent = title;
  const p = document.createElement('p');
  p.className = 'nxab-text';
  p.textContent = body;
  bodyWrap.append(t, p);

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'nxab-x';
  closeBtn.setAttribute('aria-label', 'Dismiss backup notification');
  closeBtn.textContent = '×';
  closeBtn.onclick = () => el.remove();

  el.append(ic, bodyWrap, closeBtn);
  document.body.appendChild(el);
}

async function sendBackupNotification(title: string, body: string, fileName: string, prevFile: string): Promise<void> {
  // Always show a persistent in-app banner so the user cannot miss the old filename
  showInAppBackupBanner(title, body);
  hostBridge.onToast?.(title);

  // 1. Native Android APK notification (dedicated channel on Android 14 Go Edition)
  try {
    const cap = (window as unknown as {
      Capacitor?: { Plugins?: { MediaNotification?: { showBackupNotification?: (opts: Record<string, string>) => Promise<unknown> } } };
    }).Capacitor;
    const mn = cap?.Plugins?.MediaNotification;
    if (mn && typeof mn.showBackupNotification === 'function') {
      await mn.showBackupNotification({ title, body, fileName, prevFileName: prevFile });
      return;
    }
  } catch {
    // fallback to web/desktop notification below
  }

  // 2. Electron PC desktop notification
  try {
    const desk = (window as unknown as {
      __NEXUS_DESKTOP__?: { showNotification?: (title: string, body: string) => Promise<unknown> };
    }).__NEXUS_DESKTOP__;
    if (desk && typeof desk.showNotification === 'function') {
      await desk.showNotification(title, body);
      return;
    }
  } catch {
    // fallback to Web Notification API
  }

  // 3. Browser / PWA Notification API
  try {
    if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
      new Notification(title, { body, tag: 'nexus-auto-backup' });
    }
  } catch {
    // ignore notification errors
  }
}

export async function requestBackupNotificationPermission(): Promise<boolean> {
  try {
    const cap = (window as unknown as {
      Capacitor?: { Plugins?: { MediaNotification?: { requestNotificationPermission?: () => Promise<{ granted?: boolean }> } } };
    }).Capacitor;
    const mn = cap?.Plugins?.MediaNotification;
    if (mn && typeof mn.requestNotificationPermission === 'function') {
      const res = await mn.requestNotificationPermission();
      return Boolean(res?.granted);
    }
  } catch {
    // fallback to web Notification
  }
  try {
    if (typeof Notification !== 'undefined') {
      if (Notification.permission === 'granted') return true;
      if (Notification.permission !== 'denied') {
        const res = await Notification.requestPermission();
        return res === 'granted';
      }
    }
  } catch {
    // ignore
  }
  return false;
}

export function getBackupNotificationState(): 'granted' | 'denied' | 'default' | 'native' {
  try {
    const cap = (window as unknown as {
      Capacitor?: { isNativePlatform?: () => boolean };
    }).Capacitor;
    if (cap?.isNativePlatform?.()) return 'native';
  } catch {
    // ignore
  }
  if (typeof Notification === 'undefined') return 'default';
  return Notification.permission;
}

export async function runAutoBackupNow(options?: { manual?: boolean }): Promise<{ saved: boolean; fileName?: string; location?: string }> {
  if (backupInFlight || typeof hostBridge.buildBackupJson !== 'function') {
    return { saved: false };
  }
  backupInFlight = true;
  try {
    const cur = getAutoBackupPref();
    const prevFile = cur.lastBackupFile || cur.previousBackupFile || '';
    const now = Date.now();
    const fileName = buildBackupFilename(now, prevFile);
    const content = await hostBridge.buildBackupJson();
    if (!content) return { saved: false };

    let saved = false;
    let location = '';

    // 1. Native Android APK: silent chunked write straight to Downloads/
    if (typeof hostBridge.saveAndroidDownloads === 'function') {
      try {
        const res = await hostBridge.saveAndroidDownloads(fileName, content);
        if (res?.saved) {
          saved = true;
          location = res.location || `Downloads/${fileName}`;
        }
      } catch {
        // fall through to browser download
      }
    }

    // 2. Electron PC desktop: silent save straight to Downloads/
    if (!saved) {
      try {
        const desk = (window as unknown as {
          __NEXUS_DESKTOP__?: { autoSaveBackup?: (name: string, body: string) => Promise<{ saved?: boolean; filePath?: string }> };
        }).__NEXUS_DESKTOP__;
        if (desk && typeof desk.autoSaveBackup === 'function') {
          const dRes = await desk.autoSaveBackup(fileName, content);
          if (dRes?.saved) {
            saved = true;
            location = dRes.filePath || `Downloads/${fileName}`;
          }
        }
      } catch {
        // fall through to browser download
      }
    }

    // 3. Browser / PWA fallback: silent <a download> trigger
    if (!saved && typeof document !== 'undefined' && typeof Blob !== 'undefined') {
      const blob = new Blob([content], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      a.style.display = 'none';
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
      saved = true;
      location = fileName;
    }

    if (!saved) return { saved: false };

    recordBackupCompleted(fileName, location, now);
    const title = options?.manual ? 'Backup downloaded' : `Auto-backup saved (${cur.intervalDays}-day schedule)`;
    const body = prevFile
      ? `Saved ${location}. You can safely delete your older backup: ${prevFile}.`
      : `Saved ${location}. Next automatic backup in ${cur.intervalDays} day${cur.intervalDays === 1 ? '' : 's'}.`;
    await sendBackupNotification(title, body, fileName, prevFile);
    return { saved: true, fileName, location };
  } catch {
    return { saved: false };
  } finally {
    backupInFlight = false;
  }
}

export function checkAndRunScheduledBackup(): void {
  const pref = getAutoBackupPref();
  // Start the 10-day countdown cleanly on first launch so we don't spam an unexpected download immediately
  if (pref.lastBackupAt <= 0) {
    setAutoBackupPref({ lastBackupAt: Date.now() });
    return;
  }
  if (!isAutoBackupDue(Date.now(), pref)) return;
  if (typeof hostBridge.buildBackupJson !== 'function') return;
  void runAutoBackupNow({ manual: false });
}

export function syncAutoBackupHost(bridge: AutoBackupHostBridge): void {
  hostBridge = { ...hostBridge, ...bridge };
  if (typeof window === 'undefined') return;
  if (schedulerTimer === null) {
    // Check a few seconds after app boot once library state has settled
    window.setTimeout(() => checkAndRunScheduledBackup(), 4500);
    schedulerTimer = window.setInterval(() => checkAndRunScheduledBackup(), CHECK_INTERVAL_MS);
    window.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        checkAndRunScheduledBackup();
      }
    });
  }
}

export function mountAutoBackupSettingsCard(host: HTMLElement | null): void {
  if (!host) return;
  const presets = [5, 7, 10, 14, 30];

  const render = () => {
    const pref = getAutoBackupPref();
    host.innerHTML = '';

    const card = document.createElement('div');
    card.className = 'nexus-ps-card nexus-ps-slate space-y-2.5 rounded-xl border border-zinc-800 bg-zinc-950 p-3.5';

    // Header row + toggle switch
    const header = document.createElement('div');
    header.style.display = 'flex';
    header.style.alignItems = 'center';
    header.style.justifyContent = 'space-between';
    header.style.gap = '10px';

    const titleBox = document.createElement('div');
    const title = document.createElement('p');
    title.className = 'text-sm font-medium text-zinc-100';
    title.textContent = 'Auto-Backup & Notify';
    const desc = document.createElement('p');
    desc.className = 'text-[11px] text-zinc-400';
    desc.textContent = pref.enabled
      ? `Every ${pref.intervalDays} day${pref.intervalDays === 1 ? '' : 's'} · ${formatAutoBackupCountdown(pref)} · Includes notes & to-dos`
      : `${formatAutoBackupCountdown(pref)} · Includes notes & to-dos`;
    titleBox.append(title, desc);

    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.setAttribute('aria-label', 'Toggle automatic backup');
    toggle.className = `nexus-ps-switch inline-flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-all ${pref.enabled ? 'nexus-ps-switch-on bg-emerald-500 justify-end' : 'bg-zinc-700 justify-start'}`;
    const knob = document.createElement('span');
    knob.className = 'h-5 w-5 rounded-full bg-white shadow';
    toggle.appendChild(knob);
    toggle.onclick = () => {
      const nextEnabled = !pref.enabled;
      setAutoBackupPref({
        enabled: nextEnabled,
        lastBackupAt: pref.lastBackupAt > 0 ? pref.lastBackupAt : Date.now(),
      });
    };

    header.append(titleBox, toggle);
    card.appendChild(header);

    // Preset chips row
    const chips = document.createElement('div');
    chips.style.display = 'flex';
    chips.style.flexWrap = 'wrap';
    chips.style.gap = '6px';
    for (const days of presets) {
      const active = pref.enabled && pref.intervalDays === days;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = `${days}d`;
      btn.style.height = '28px';
      btn.style.padding = '0 10px';
      btn.style.borderRadius = '8px';
      btn.style.fontSize = '11px';
      btn.style.fontWeight = '600';
      btn.style.cursor = 'pointer';
      btn.style.border = active ? '1px solid rgba(52,211,153,0.65)' : '1px solid rgba(255,255,255,0.12)';
      btn.style.background = active ? 'rgba(16,185,129,0.2)' : 'rgba(255,255,255,0.04)';
      btn.style.color = active ? '#a7f3d0' : '#d4d4d8';
      btn.onclick = () => {
        setAutoBackupPref({
          enabled: true,
          intervalDays: days,
          lastBackupAt: pref.lastBackupAt > 0 ? pref.lastBackupAt : Date.now(),
        });
      };
      chips.appendChild(btn);
    }

    // Custom days input
    const customInput = document.createElement('input');
    customInput.type = 'number';
    customInput.min = '1';
    customInput.max = '90';
    customInput.value = String(pref.intervalDays);
    customInput.setAttribute('aria-label', 'Backup interval in days');
    customInput.style.width = '52px';
    customInput.style.height = '28px';
    customInput.style.padding = '0 6px';
    customInput.style.borderRadius = '8px';
    customInput.style.border = '1px solid rgba(255,255,255,0.15)';
    customInput.style.background = 'rgba(0,0,0,0.45)';
    customInput.style.color = '#f4f4f5';
    customInput.style.fontSize = '11px';
    customInput.style.textAlign = 'center';
    customInput.onchange = () => {
      setAutoBackupPref({
        enabled: true,
        intervalDays: sanitizeIntervalDays(customInput.value),
        lastBackupAt: pref.lastBackupAt > 0 ? pref.lastBackupAt : Date.now(),
      });
    };
    const daysLbl = document.createElement('span');
    daysLbl.style.fontSize = '11px';
    daysLbl.style.color = '#a1a1aa';
    daysLbl.style.alignSelf = 'center';
    daysLbl.textContent = 'days';
    chips.append(customInput, daysLbl);
    card.appendChild(chips);

    // Last backup info
    if (pref.lastBackupFile) {
      const info = document.createElement('p');
      info.className = 'text-[11px] text-zinc-400';
      info.style.wordBreak = 'break-word';
      info.textContent = `Last: ${pref.lastBackupFile} (${new Date(pref.lastBackupAt).toLocaleDateString()})`;
      card.appendChild(info);
    }

    // Actions row: Backup now + Enable notifications
    const actions = document.createElement('div');
    actions.style.display = 'flex';
    actions.style.flexWrap = 'wrap';
    actions.style.gap = '6px';

    const nowBtn = document.createElement('button');
    nowBtn.type = 'button';
    nowBtn.textContent = 'Backup now';
    nowBtn.style.height = '30px';
    nowBtn.style.padding = '0 12px';
    nowBtn.style.borderRadius = '8px';
    nowBtn.style.border = '1px solid rgba(52,211,153,0.45)';
    nowBtn.style.background = 'rgba(16,185,129,0.14)';
    nowBtn.style.color = '#a7f3d0';
    nowBtn.style.fontSize = '11px';
    nowBtn.style.fontWeight = '600';
    nowBtn.style.cursor = 'pointer';
    nowBtn.onclick = async () => {
      nowBtn.textContent = 'Saving...';
      nowBtn.disabled = true;
      const res = await runAutoBackupNow({ manual: true });
      nowBtn.disabled = false;
      nowBtn.textContent = res.saved ? 'Saved!' : 'Backup failed';
      window.setTimeout(() => {
        if (nowBtn.isConnected) nowBtn.textContent = 'Backup now';
      }, 1800);
    };
    actions.appendChild(nowBtn);

    const notifState = getBackupNotificationState();
    if (notifState !== 'granted') {
      const notifBtn = document.createElement('button');
      notifBtn.type = 'button';
      notifBtn.textContent = notifState === 'native' ? 'Allow alerts' : 'Enable notifications';
      notifBtn.style.height = '30px';
      notifBtn.style.padding = '0 12px';
      notifBtn.style.borderRadius = '8px';
      notifBtn.style.border = '1px solid rgba(161,161,170,0.32)';
      notifBtn.style.background = 'rgba(255,255,255,0.06)';
      notifBtn.style.color = '#e4e4e7';
      notifBtn.style.fontSize = '11px';
      notifBtn.style.fontWeight = '600';
      notifBtn.style.cursor = 'pointer';
      notifBtn.onclick = async () => {
        const ok = await requestBackupNotificationPermission();
        notifBtn.textContent = ok ? 'Alerts on' : 'Blocked in settings';
        window.setTimeout(() => {
          if (notifBtn.isConnected) render();
        }, 1400);
      };
      actions.appendChild(notifBtn);
    }

    card.appendChild(actions);
    host.appendChild(card);
  };

  activeCardRender = render;
  render();
}
