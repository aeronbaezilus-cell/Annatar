/**
 * Listening Streaks, 28-Day Activity Heatmap & Milestones for NEXUS #1.
 * Derives daily counts, time-of-day patterns, and streaks from local play logs ('nexus_play_log_v1')
 * & track metadata. Persists daily goal preference in 'nexus_streaks_pref_v1'.
 * Zero backdrop-filter, zero window.alert/confirm.
 */

export interface StreaksDeps {
  getAudioEntries: () => Array<{ id: string }>;
  getVideoEntries: () => Array<{ id: string }>;
  getTrackMetaMap: () => Record<string, { playCount?: number; isFavorite?: boolean; duration?: number }>;
  showToast: (msg: string) => void;
}

const PREF_KEY = 'nexus_streaks_pref_v1';
const PLAY_LOG_KEY = 'nexus_play_log_v1';
const STYLE_ID = 'nexus-streaks-styles';
const MODAL_ID = 'nexus-streaks-modal';

let deps: StreaksDeps | null = null;

export function setStreaksDeps(next: StreaksDeps): void {
  deps = next;
}

function getDailyGoal(): number {
  try {
    const raw = JSON.parse(localStorage.getItem(PREF_KEY) || 'null');
    const g = Number(raw?.dailyGoalPlays);
    if (Number.isFinite(g) && g >= 1 && g <= 50) return Math.floor(g);
  } catch {}
  return 3;
}

function setDailyGoal(goal: number): void {
  try {
    localStorage.setItem(PREF_KEY, JSON.stringify({ dailyGoalPlays: Math.max(1, Math.min(50, Math.floor(goal))) }));
  } catch {}
}

function dayKey(ts: number): string {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function computeStats() {
  const dayCounts = new Map<string, number>();
  let logTotalPlays = 0;
  let nightOwlPlays = 0;
  let earlyBirdPlays = 0;

  try {
    const raw = JSON.parse(localStorage.getItem(PLAY_LOG_KEY) || '{}');
    if (raw && typeof raw === 'object') {
      for (const val of Object.values(raw) as Array<any>) {
        if (!val || typeof val !== 'object') continue;
        const tsList = Array.isArray(val.timestamps) ? val.timestamps : [];
        for (const ts of tsList) {
          if (typeof ts !== 'number' || !Number.isFinite(ts) || ts <= 0) continue;
          logTotalPlays++;
          const k = dayKey(ts);
          dayCounts.set(k, (dayCounts.get(k) || 0) + 1);
          const hr = new Date(ts).getHours();
          if (hr >= 0 && hr < 5) nightOwlPlays++;
          if (hr >= 5 && hr < 9) earlyBirdPlays++;
        }
      }
    }
  } catch {}

  const metaMap = deps?.getTrackMetaMap() || {};
  let metaTotalPlays = 0;
  let favCount = 0;
  let estTotalMinutes = 0;
  for (const m of Object.values(metaMap)) {
    const pc = Number(m?.playCount) || 0;
    metaTotalPlays += pc;
    if (m?.isFavorite) favCount++;
    const dur = Number(m?.duration) || 200;
    estTotalMinutes += (pc * dur) / 60;
  }
  const totalPlays = Math.max(logTotalPlays, metaTotalPlays);
  const libCount = (deps?.getAudioEntries()?.length || 0) + (deps?.getVideoEntries()?.length || 0);

  const goal = getDailyGoal();
  const today = new Date();
  today.setHours(12, 0, 0, 0);

  // Last 28 days grid
  const days28: Array<{ key: string; label: string; count: number; met: boolean }> = [];
  for (let i = 27; i >= 0; i--) {
    const d = new Date(today.getTime() - i * 86400000);
    const k = dayKey(d.getTime());
    const count = dayCounts.get(k) || 0;
    days28.push({
      key: k,
      label: d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }),
      count,
      met: count >= goal,
    });
  }

  // Current streak (counting today or yesterday if today still in progress)
  let currentStreak = 0;
  const todayCount = dayCounts.get(dayKey(today.getTime())) || 0;
  let offset = todayCount >= goal ? 0 : 1;
  while (offset < 365) {
    const d = new Date(today.getTime() - offset * 86400000);
    const c = dayCounts.get(dayKey(d.getTime())) || 0;
    if (c >= goal) {
      currentStreak++;
      offset++;
    } else {
      break;
    }
  }

  // Best streak over recorded days
  const allSortedKeys = Array.from(dayCounts.keys()).sort();
  let bestStreak = currentStreak;
  let run = 0;
  let prevTime = 0;
  for (const k of allSortedKeys) {
    if ((dayCounts.get(k) || 0) < goal) {
      run = 0;
      prevTime = 0;
      continue;
    }
    const t = new Date(`${k}T12:00:00`).getTime();
    if (prevTime && Math.round((t - prevTime) / 86400000) === 1) run++;
    else run = 1;
    if (run > bestStreak) bestStreak = run;
    prevTime = t;
  }

  return {
    goal,
    todayCount,
    currentStreak,
    bestStreak,
    totalPlays,
    estTotalMinutes: Math.round(estTotalMinutes),
    favCount,
    libCount,
    nightOwlPlays,
    earlyBirdPlays,
    days28,
  };
}

function injectStyles(): void {
  if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    .nxst-backdrop {
      position: fixed; inset: 0; z-index: 98;
      background: rgba(5, 7, 11, 0.89);
      display: flex; align-items: flex-end; justify-content: center;
      font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      color: #f4f4f5; box-sizing: border-box;
    }
    @media (min-width: 640px) {
      .nxst-backdrop { align-items: center; padding: 16px; }
      .nxst-sheet { border-radius: 22px !important; max-height: min(90dvh, 740px) !important; }
    }
    .nxst-sheet {
      width: 100%; max-width: 520px; max-height: 90dvh;
      display: flex; flex-direction: column;
      background: #11141d; border: 1px solid #293044;
      border-radius: 22px 22px 0 0; overflow: hidden; box-sizing: border-box;
    }
    .nxst-head {
      padding: 14px 16px; border-bottom: 1px solid #1f2536;
      display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-shrink: 0;
    }
    .nxst-title { font-size: 16px; font-weight: 800; color: #fff; }
    .nxst-sub { font-size: 11.5px; color: #94a3b8; margin-top: 2px; }
    .nxst-close {
      width: 34px; height: 34px; border-radius: 9999px;
      border: 1px solid #30374b; background: #1a1f2c; color: #e4e4e7;
      display: inline-flex; align-items: center; justify-content: center;
      cursor: pointer; font-size: 17px; flex-shrink: 0;
    }
    .nxst-body {
      flex: 1; overflow-y: auto; padding: 14px 15px 22px;
      display: flex; flex-direction: column; gap: 13px;
    }
    .nxst-hero {
      display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px;
    }
    .nxst-stat {
      background: #161b26; border: 1px solid #262e40; border-radius: 14px;
      padding: 11px 10px; text-align: center;
    }
    .nxst-val { font-size: 20px; font-weight: 800; color: #f8fafc; line-height: 1.1; }
    .nxst-lbl { font-size: 11px; color: #94a3b8; margin-top: 4px; }
    .nxst-box {
      background: #161b26; border: 1px solid #262e40; border-radius: 15px;
      padding: 13px; display: flex; flex-direction: column; gap: 10px;
    }
    .nxst-grid {
      display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 6px;
    }
    .nxst-cell {
      aspect-ratio: 1; border-radius: 7px; border: 1px solid #252c3e;
      background: #0e121a; display: flex; flex-direction: column;
      align-items: center; justify-content: center; cursor: pointer;
      font-size: 10px; font-weight: 700; color: #64748b;
    }
    .nxst-cell[data-lv="1"] { background: #0c3547; border-color: #0284c7; color: #bae6fd; }
    .nxst-cell[data-lv="2"] { background: #0369a1; border-color: #38bdf8; color: #e0f2fe; }
    .nxst-cell[data-lv="3"] { background: #059669; border-color: #34d399; color: #ecfdf5; }
    .nxst-chips { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 6px; }
    .nxst-chip {
      padding: 7px 6px; border-radius: 10px; border: 1px solid #2d3548;
      background: #11151f; color: #d4d4d8; font-size: 11.5px; font-weight: 700; cursor: pointer;
    }
    .nxst-chip[data-active="true"] {
      background: #0284c7; border-color: #38bdf8; color: #ffffff;
    }
    .nxst-badges {
      display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px;
    }
    .nxst-badge {
      border: 1px solid #262e40; background: #121620; border-radius: 12px; padding: 10px;
      opacity: 0.45;
    }
    .nxst-badge[data-unlocked="true"] {
      opacity: 1; border-color: #34d399; background: #0f241f;
    }
  `;
  document.head.appendChild(style);
}

export function closeStreaksModal(): void {
  document.getElementById(MODAL_ID)?.remove();
}

export function openStreaksModal(): void {
  if (typeof document === 'undefined') return;
  injectStyles();
  closeStreaksModal();

  let selectedDayMsg = 'Tap any day square to inspect plays';

  const backdrop = document.createElement('div');
  backdrop.id = MODAL_ID;
  backdrop.className = 'nxst-backdrop';
  const sheet = document.createElement('div');
  sheet.className = 'nxst-sheet';
  backdrop.appendChild(sheet);

  const cleanup = () => {
    window.removeEventListener('keydown', onKey);
    closeStreaksModal();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') cleanup();
  };
  window.addEventListener('keydown', onKey);
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) cleanup();
  });

  const render = () => {
    const st = computeStats();
    const badges = [
      { title: 'First Note', desc: 'Play your 1st track', ok: st.totalPlays >= 1 },
      { title: '50 Spins', desc: 'Reach 50 total plays', ok: st.totalPlays >= 50 },
      { title: 'Century Club', desc: 'Reach 100 total plays', ok: st.totalPlays >= 100 },
      { title: '500 Legend', desc: 'Reach 500 total plays', ok: st.totalPlays >= 500 },
      { title: '3-Day Streak', desc: 'Hit daily goal 3 days straight', ok: st.bestStreak >= 3 },
      { title: '7-Day Streak', desc: 'Hit daily goal 7 days straight', ok: st.bestStreak >= 7 },
      { title: 'Night Owl', desc: 'Listen between 12 AM – 5 AM', ok: st.nightOwlPlays >= 3 },
      { title: 'Curator', desc: '20+ favorites or 50+ files', ok: st.favCount >= 20 || st.libCount >= 50 },
    ];
    const unlockedCount = badges.filter((b) => b.ok).length;

    sheet.innerHTML = `
      <div class="nxst-head">
        <div>
          <div class="nxst-title">Listening Streaks & Milestones</div>
          <div class="nxst-sub">${st.todayCount}/${st.goal} plays today · ${unlockedCount}/${badges.length} badges unlocked</div>
        </div>
        <button type="button" class="nxst-close" aria-label="Close">×</button>
      </div>

      <div class="nxst-body">
        <div class="nxst-hero">
          <div class="nxst-stat">
            <div class="nxst-val" style="color:#34d399">${st.currentStreak}d</div>
            <div class="nxst-lbl">Current Streak</div>
          </div>
          <div class="nxst-stat">
            <div class="nxst-val" style="color:#38bdf8">${st.bestStreak}d</div>
            <div class="nxst-lbl">Best Streak</div>
          </div>
          <div class="nxst-stat">
            <div class="nxst-val" style="color:#fbbf24">${st.totalPlays}</div>
            <div class="nxst-lbl">Total Plays</div>
          </div>
        </div>

        <div class="nxst-box">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
            <span style="font-size:13px;font-weight:700;color:#fff">Daily Streak Goal</span>
            <span style="font-size:11.5px;color:#94a3b8">${st.goal} play(s)/day</span>
          </div>
          <div class="nxst-chips">
            ${[1, 3, 5, 10]
              .map(
                (g) =>
                  `<button type="button" class="nxst-chip" data-st-g="${g}" data-active="${
                    st.goal === g
                  }">${g} / day</button>`,
              )
              .join('')}
          </div>
        </div>

        <div class="nxst-box">
          <div style="display:flex;justify-content:space-between;align-items:center">
            <span style="font-size:13px;font-weight:700;color:#fff">28-Day Listening Heatmap</span>
            <span style="font-size:11px;color:#94a3b8">Est. ${Math.round(st.estTotalMinutes / 60)}h total</span>
          </div>
          <div class="nxst-grid">
            ${st.days28
              .map((d, i) => {
                const lv = d.count === 0 ? 0 : d.met ? (d.count >= st.goal * 2 ? 3 : 2) : 1;
                return `<button type="button" class="nxst-cell" data-st-day="${i}" data-lv="${lv}">${d.count || ''}</button>`;
              })
              .join('')}
          </div>
          <div data-st-daymsg style="font-size:11.5px;color:#94a3b8">${selectedDayMsg}</div>
        </div>

        <div class="nxst-box">
          <div style="font-size:13px;font-weight:700;color:#fff">Milestones (${unlockedCount}/${badges.length})</div>
          <div class="nxst-badges">
            ${badges
              .map(
                (b) => `
              <div class="nxst-badge" data-unlocked="${b.ok}">
                <div style="font-size:12.5px;font-weight:800;color:${b.ok ? '#ecfdf5' : '#a1a1aa'}">${b.ok ? '✓ ' : ''}${b.title}</div>
                <div style="font-size:11px;color:#94a3b8;margin-top:2px">${b.desc}</div>
              </div>
            `,
              )
              .join('')}
          </div>
        </div>
      </div>
    `;

    sheet.querySelector('.nxst-close')?.addEventListener('click', cleanup);

    sheet.querySelectorAll('[data-st-g]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const g = Number(btn.getAttribute('data-st-g')) || 3;
        setDailyGoal(g);
        deps?.showToast(`Daily streak goal set to ${g} play(s)`);
        render();
      });
    });

    sheet.querySelectorAll('[data-st-day]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.getAttribute('data-st-day'));
        const item = st.days28[idx];
        if (!item) return;
        selectedDayMsg = `${item.label}: ${item.count} play(s)${item.met ? ' · Goal met!' : ''}`;
        const el = sheet.querySelector('[data-st-daymsg]');
        if (el) el.textContent = selectedDayMsg;
      });
    });
  };

  render();
  document.body.appendChild(backdrop);
}
