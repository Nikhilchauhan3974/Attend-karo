// Attend Kro extension popup dashboard.
// Reads the encrypted-free chrome.storage.local snapshot written by the
// background worker and renders the compact dashboard. No password, no
// credential storage — the ERP session lives in the browser's cookie jar.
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

function esc(s: string): string {
  return (s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c] as string));
}

function pctClass(p: number, t: number): string {
  return p >= t ? 'ok' : p >= t - 10 ? 'warn' : 'bad';
}

async function main(): Promise<void> {
  const { 'attkro-snapshot': snap } = await chrome.storage.local.get('attkro-snapshot');
  const who = document.getElementById('who') as HTMLElement;
  const mainEl = document.getElementById('main') as HTMLElement;
  const openWeb = document.getElementById('openweb') as HTMLAnchorElement;
  openWeb.href = 'https://newerp.kluniversity.in/index.php?r=site%2Findexindi';

  if (!snap) return;

  const s = snap as unknown as Snap;
  const threshold = 75;
  const weights = weightsFor(1);
  who.textContent = `${s.identity.universityId || '—'} · ${s.identity.name || 'Student'} · ${s.academicYear} · ${s.semester}`;

  const overall = overallWeighted(s.attendance, weights);
  const okOverall = pctClass(overall.percentage, threshold);

  let html = `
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
        <div class="tt">${esc(sp.examDate)} · ${esc(sp.examType)} ${sp.examSlot === 'am' ? '(am)' : '(mn)'} — <b>${esc(sp.courseCode)}</b> → <b>${esc(sp.roomNo)}</b></div>
      `;
    }
    html += `</div>`;
  }

  html += `
    <div class="card">
      <div class="row">
        <div style="font-size:11px;color:#94a3b8">CGPA</div>
        <div class="pct" style="font-size:20px;color:#60a5fa">${s.cgpa.cgpa.toFixed(2)}</div>
      </div>
    </div>
  `;

  mainEl.innerHTML = html;
}

void main();
