// Attend Kro extension popup dashboard.
// Reads the chrome.storage.local snapshot written by the background worker
// and renders the compact dashboard. No password, no credential storage —
// the ERP session lives in the browser's cookie jar.
//
// Also reads `attkro-last-error` and `attkro-fallback` so the popup can show
// the exact reason a live sync failed instead of sitting on "Not connected yet".
import {
  overallWeighted,
  syncBadge,
  weightsFor,
} from '@attend-kro/core';

type Snap = {
  identity: { universityId: string; name: string; avatarUrl: string };
  academicYear: string;
  semester: string;
  attendance: {
    courseCode: string;
    courseName: string;
    L: { attended: number; conducted: number };
    T: { attended: number; conducted: number };
    P: { attended: number; conducted: number };
    S: { attended: number; conducted: number };
  }[];
  timetable: {
    day: string;
    slot: string;
    start: string;
    end: string;
    courseCode: string;
    courseName: string;
    type: string;
    roomNo: string;
    faculty: string;
  }[];
  seating: {
    refId: string;
    examDate: string;
    examType: string;
    examSlot: string;
    courseCode: string;
    roomNo: string;
  }[];
  cgpa: { cgpa: number; cumulativeCredits: number };
  syncedAt: string;
};

type LastError = { message: string; at: string };

function esc(s: string): string {
  const map: Record<string, string> = {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  };
  return (s ?? '').replace(/[&<>"']/g, (c) => map[c] || c);
}

function pctClass(p: number, t: number): string {
  return p >= t ? 'ok' : p >= t - 10 ? 'warn' : 'bad';
}

async function main(): Promise<void> {
  const who = document.getElementById('who') as HTMLElement;
  const mainEl = document.getElementById('main') as HTMLElement;
  const openWeb = document.getElementById('openweb') as HTMLAnchorElement;
  openWeb.href = 'https://attend-kro-navy.vercel.app';

  const {
    'attkro-snapshot': rawSnap,
    'attkro-last-error': lastError,
    'attkro-fallback': isFallback,
  } = await chrome.storage.local.get([
    'attkro-snapshot',
    'attkro-last-error',
    'attkro-fallback',
  ]);

  // ── No snapshot at all ──────────────────────────────────────────────────
  if (!rawSnap) {
    if (lastError && lastError.message) {
      who.textContent = `Not connected — ${lastError.message}`;
      mainEl.innerHTML = `<p class="empty">Live sync failed: ${esc(
        lastError.message
      )}.<br>Open <b>newerp.kluniversity.in</b> while logged in, then the data will auto-sync (or click "Open in Attend Kro" to force a refresh).</p>`;
    } else {
      who.textContent = 'Not connected yet';
      mainEl.innerHTML =
        '<p class="empty">No snapshot cached. Open the KL ERP and click "Open in Attend Kro" to sync, or use Demo Mode on the web app.</p>';
    }
    return;
  }

  // ── Snapshot present ───────────────────────────────────────────────────
  const s = rawSnap as unknown as Snap;
  const threshold = 75;
  const weights = weightsFor(1);

  who.textContent = `${s.identity.universityId || '—'} · ${
    s.identity.name || 'Student'
  } · ${s.academicYear} · ${s.semester}`;

  let html = '';

  // Show a warning banner when we're displaying demo/fallback data.
  if (isFallback) {
    const errText = lastError?.message
      ? ` · live sync failed: ${esc(lastError.message)}`
      : '';
    html += `<div class="card" style="border-color:rgba(251,146,60,.35)">
      <div style="font-size:11px;color:#fbbf24;font-weight:600">
        ⚠ Showing demo data${errText}
      </div>
    </div>`;
  }

  // Partial sync: real data was fetched, but some sections returned errors.
  if (!isFallback && lastError?.message) {
    html += `<div class="card" style="border-color:rgba(251,146,60,.2)">
      <div style="font-size:11px;color:#fbbf24">
        ⚠ Partial sync — ${esc(lastError.message.slice(0, 150))}
      </div>
    </div>`;
  }

  const overall = overallWeighted(s.attendance, weights);
  const okOverall = pctClass(overall.percentage, threshold);

  html += `
    <div class="card">
      <div class="row">
        <div>
          <div style="font-size:11px;color:#94a3b8;letter-spacing:.05em">OVERALL (WEIGHTED LTPS)</div>
          <div class="pct ${okOverall}">${overall.percentage}%</div>
        </div>
        <div style="text-align:right;font-size:11px;color:#94a3b8">
          <div>${esc(syncBadge(s.syncedAt))}</div>
          <div>target ≥ ${threshold}%</div>
        </div>
      </div>
    </div>
  `;

  for (const c of s.attendance) {
    const p = overallWeighted([c as never], weights).percentage;
    const cls = pctClass(p, threshold);
    html += `
      <div class="card">
        <div class="row">
          <div style="min-width:0">
            <b>${esc(c.courseCode)}</b>
            <span style="font-size:11px;color:#94a3b8"> ${esc(c.courseName)}</span>
            <div style="margin-top:4px">
              <span class="badge L">L ${c.L.attended}/${c.L.conducted}</span>
              <span class="badge T">T ${c.T.attended}/${c.T.conducted}</span>
              <span class="badge P">P ${c.P.attended}/${c.P.conducted}</span>
              <span class="badge S">S ${c.S.attended}/${c.S.conducted}</span>
            </div>
          </div>
          <div class="pct ${cls}" style="font-size:20px">${p}%</div>
        </div>
      </div>
    `;
  }

  if (s.seating.length) {
    html += `<div class="card"><div style="font-size:11px;color:#94a3b8;letter-spacing:.05em">EXAM SEATING</div>`;
    for (const sp of s.seating.slice(0, 5)) {
      html += `
        <div class="tt">${esc(sp.examDate)} · ${esc(sp.examType)} ${
        sp.examSlot === 'am' ? '(am)' : '(mn)'
      } — <b>${esc(sp.courseCode)}</b> → <b>${esc(sp.roomNo)}</b></div>
      `;
    }
    html += `</div>`;
  }

  html += `
    <div class="card">
      <div class="row">
        <div style="font-size:11px;color:#94a3b8">CGPA</div>
        <div class="pct" style="font-size:20px;color:#60a5fa">${s.cgpa.cgpa.toFixed(
    2
  )}</div>
      </div>
    </div>
  `;

  mainEl.innerHTML = html;
}

void main();
