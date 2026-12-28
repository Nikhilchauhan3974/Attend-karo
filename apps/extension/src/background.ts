// Attend Kro — MV3 background service worker.
//
// Zero password handling: the browser's own cookies for
// newerp.kluniversity.in (the user's already-logged-in ERP session) do the
// auth. We only ever read the session the browser has already granted.
//
// Message protocol:
//   content → bg : {type:'attkro:open', payload:{academicYear, semester, force?}}
//   bg    → storage: attkro-snapshot written after successful sync
//   bg    → storage: attkro-last-error + attkro-fallback set on failure
//   bg    → web tab: chrome.tabs.sendMessage to attend-kro-navy.vercel.app
//   popup: reads chrome.storage.local['attkro-snapshot'] / 'attkro-last-error'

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

/** The live Vercel web app URL — broadcast target for live-tab updates. */
const WEB_URL_PREFIX = 'https://attend-kro-navy.vercel.app';

/**
 * Fetch a single ERP page.
 * - Uses `credentials: 'include'` so the browser's session cookie is sent.
 * - Uses `redirect: 'follow'` (default) to handle any internal redirects.
 * - Detects the login page (session expired) on the identity route.
 */
async function getPage(url: string): Promise<string> {
  const res = await fetch(url, {
    credentials: 'include',
    redirect: 'follow',
    headers: { Accept: 'text/html' },
  });
  if (!res.ok) {
    const path = new URL(url).pathname + new URL(url).search;
    throw new Error(`HTTP ${res.status} on ${path}`);
  }
  const html = await res.text();
  // Session-expired guard: the identity page should render the dashboard,
  // not the login form.
  if (
    url.includes('site%2Findexindi') &&
    /<form[^>]*(login|signin)|loginform|Enter Your Password/i.test(html)
  ) {
    throw new Error('ERP session expired — log in at newerp.kluniversity.in and retry');
  }
  return html;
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

/**
 * Best-effort broadcast to any open tab of the Attend Kro web app.
 * The web app listens on `chrome.runtime.onMessage` when running inside
 * an extension context; plain PWA tabs rely on chrome.storage.local
 * polling instead. This call is fire-and-forget.
 */
async function broadcastToWebTab(snapshot: ErpSnapshot): Promise<void> {
  try {
    const tabs = await chrome.tabs.query({ url: `${WEB_URL_PREFIX}/*` });
    for (const t of tabs) {
      if (t.id !== undefined) {
        chrome.tabs.sendMessage(t.id, { type: 'attkro:sync', snapshot }).catch(() => undefined);
      }
    }
  } catch {
    // No tabs open or sendMessage failed — not fatal.
  }
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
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

      // Persist the snapshot and clear any stale error / fallback flags.
      await chrome.storage.local.set({
        'attkro-snapshot': base,
        'attkro-last-error': null,
      });
      await chrome.storage.local.remove('attkro-fallback');

      await broadcastToWebTab(base);
      sendResponse({ ok: true, snapshot: base });
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      console.error('[attkro] sync failed:', err);

      // Persist the exact reason so the popup can show WHY sync failed
      // instead of leaving the user stuck on "Not connected yet".
      await chrome.storage.local.set({
        'attkro-last-error': { message: reason, at: new Date().toISOString() },
      });

      // Fall back to demo data so the dashboard is never empty.
      const snap = demoSnapshot(academicYear ?? '2026-2027', semester ?? 'Odd Sem');
      await chrome.storage.local.set({
        'attkro-snapshot': snap,
        'attkro-fallback': true,
      });

      sendResponse({ ok: false, error: reason, snapshot: snap });
    }
  })();
  return true; // keep the message channel open for the async response
});

// Re-inject the content script on every full-load of an ERP page.
// This ensures the floating "Open in Attend Kro" button (and the auto-sync
// logic in content.ts) is present on new page loads.
chrome.tabs.onUpdated.addListener((_id, info, tab) => {
  if (info.status !== 'complete') return;
  if (!tab.url?.includes('newerp.kluniversity.in')) return;
  void chrome.scripting
    .executeScript({ target: { tabId: _id }, files: ['src/content.js'] })
    .catch(() => undefined);
});
