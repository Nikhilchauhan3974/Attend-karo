// Attend Kro — MV3 background service worker.
//
// Zero password handling: the browser's own cookies for
// newerp.kluniversity.in (the user's already-logged-in ERP session) do the
// auth. We only ever read the session the browser has already granted.
//
// Message protocol:
//   content → bg : {type:'attkro:open', payload:{academicYear, semester}}
//   bg    → popup: chrome.storage.local snapshot is written after sync
//   popup: reads chrome.storage.local['attkro-snapshot']

import {
  attendanceUrl,
  demoSnapshot,
  ERP_ROUTES,
  parseAttendanceRegister,
  parseIdentity,
  parseMyCgpa,
  parseSeatingPlan,
  parseStudentTimetable,
  ErpSnapshot,
} from '@attend-kro/core';

async function getPage(url: string): Promise<string> {
  const res = await fetch(url, {
    credentials: 'include', // piggyback on the ERP session cookie
    headers: { Accept: 'text/html' },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.text();
}

function parse(html: string, url: string): ErpSnapshot {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const { summary, results } = parseMyCgpa(doc);
  return {
    identity: parseIdentity(doc, url),
    academicYear: '',
    semester: '',
    attendance: parseAttendanceRegister(doc),
    timetable: parseStudentTimetable(doc),
    seating: parseSeatingPlan(doc),
    results,
    cgpa: summary,
    syncedAt: new Date().toISOString(),
  };
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.type !== 'attkro:open') return;
  const { academicYear, semester } = msg.payload ?? {};

  (async () => {
    try {
      const urls = [
        ERP_ROUTES.identity,
        attendanceUrl(academicYear ?? '2026-2027', semester ?? 'Odd Sem'),
        ERP_ROUTES.timetable,
        ERP_ROUTES.seating,
        ERP_ROUTES.cgpa,
      ];
      const [identityHtml, attHtml, ttHtml, seatHtml, cgpaHtml] = await Promise.all(
        urls.map(getPage)
      );
      const base: ErpSnapshot = parse(identityHtml, urls[0]);
      base.attendance = parse(attHtml, urls[1]).attendance.length
        ? parse(attHtml, urls[1]).attendance
        : base.attendance;
      base.timetable = parse(ttHtml, urls[2]).timetable;
      base.seating = parse(seatHtml, urls[3]).seating;
      const cg = parse(cgpaHtml, urls[4]);
      base.results = cg.results;
      base.cgpa = cg.cgpa;
      base.academicYear = academicYear ?? '2026-2027';
      base.semester = semester ?? 'Odd Sem';
      base.syncedAt = new Date().toISOString();

      await chrome.storage.local.set({ 'attkro-snapshot': base });
      // Also broadcast to an open Attend Kro web tab if present.
      await chrome.tabs.query({ url: 'https://app.attendkro.in/*' });
      chrome.tabs
        .query({})
        .then((tabs) => {
          tabs
            .filter((t) => t.url?.includes('attendkro'))
            .forEach((t) =>
              chrome.tabs.sendMessage(t.id!, {
                type: 'attkro:sync',
                snapshot: base,
              })
            );
        })
        .catch(() => undefined);

      sendResponse({ ok: true, snapshot: base });
    } catch (err) {
      // Fall back to demo so the button never dead-ends the user.
      const snap = demoSnapshot(academicYear ?? '2026-2027', semester ?? 'Odd Sem');
      await chrome.storage.local.set({ 'attkro-snapshot': snap });
      sendResponse({ ok: false, error: String(err), snapshot: snap });
    }
  })();
  return true; // async response
});

// Expose a small "open dashboard" entry on the ERP itself.
chrome.tabs.onUpdated.addListener((_id, info, tab) => {
  if (info.status !== 'complete') return;
  if (!tab.url?.includes('newerp.kluniversity.in')) return;
  void chrome.scripting
    .executeScript({ target: { tabId: _id }, files: ['dist/src/content.js'] })
    .catch(() => undefined);
});
