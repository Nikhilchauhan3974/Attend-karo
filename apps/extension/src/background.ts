// Attend Kro — MV3 background service worker.
//
// Zero password handling: the browser's own cookies for
// newerp.kluniversity.in (the user's already-logged-in ERP session) do the
// auth. We only ever read the session the browser has already granted.
//
// Message protocol:
//   content → bg : {type:'attkro:open', payload:{academicYear, semester, force?, urlOverrides?}}
//   bg    → storage: attkro-snapshot written after sync (real or demo)
//   bg    → storage: attkro-last-error + attkro-fallback set on failure
//   bg    → web tab: chrome.tabs.sendMessage to attend-kro-navy.vercel.app
//   popup: reads chrome.storage.local['attkro-snapshot'] / 'attkro-last-error'
//
// Fetch strategy:
//   - Each of the 5 ERP pages is fetched independently with Promise.allSettled
//     so a single 404 does NOT kill the other 4 pages.
//   - Only when ALL 5 fail do we fall back to the full demo dataset.
//   - Partial failures are stored in attkro-last-error so the popup can show
//     exactly which sections failed.

import {
  attendanceUrl,
  CgpaSummary,
  demoSnapshot,
  discoverSearchForm,
  ERP_ROUTES,
  hasDataTable,
  needsFormSubmit,
  parseAttendanceRegister,
  parseIdentity,
  parseMyCgpa,
  parseSeatingPlan,
  parseStudentTimetable,
  ErpSnapshot,
  StudentIdentity,
} from '@attend-kro/core';

/** The live Vercel web app URL — broadcast target for live-tab updates. */
const WEB_URL_PREFIX = 'https://attend-kro-navy.vercel.app';

type UrlOverrides = {
  identity?: string;
  attendance?: string;
  timetable?: string;
  seating?: string;
  cgpa?: string;
};

/**
 * Fetch a single ERP page.
 * - Logs the URL and response status for debugging.
 * - Uses `credentials: 'include'` so the browser's session cookie is sent.
 * - Uses `redirect: 'follow'` to handle any internal redirects.
 * - Includes the full URL in the thrown error message.
 */
async function getPage(url: string): Promise<string> {
  console.log('[AttendKro] fetching:', url);
  const res = await fetch(url, {
    credentials: 'include',
    redirect: 'follow',
    headers: { Accept: 'text/html' },
  });
  console.log('[AttendKro] fetched:', url, res.status);
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} on ${url}`);
  }
  const html = await res.text();
  // Session-expired guard: the identity page should render the dashboard,
  // not the login form.
  if (
    url.includes('site%2Findexindi') &&
    /<form[^>]*(login|signin)|loginform|Enter Your Password/i.test(html)
  ) {
    throw new Error(
      `ERP session expired on ${url} — log in at newerp.kluniversity.in and retry`
    );
  }
  return html;
}

/**
 * Fetch a data route, submitting its year/semester search form when a plain
 * GET only returns an empty filter form (the real KL ERP behavior for the
 * attendance register, timetable, seating and CGPA routes).
 *
 * 1. GET the route with the authenticated browser session.
 * 2. If the HTML has a <select> filter form but no data table, discover the
 *    form (action, method, _csrf, matched option values) and submit it.
 * 3. Return the HTML that finally carries the data.
 */
async function fetchDataPage(
  label: string,
  routeUrl: string,
  filters: { academicYear: string; semester: string },
  fallbackUrl?: string
): Promise<string> {
  let html = await getPage(routeUrl);
  let url = routeUrl;

  if (needsFormSubmit(html)) {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const form = discoverSearchForm(doc, url, filters);
    if (form) {
      const query = new URLSearchParams(form.fields).toString();
      const target =
        form.method === 'GET'
          ? `${form.action}${form.action.includes('?') ? '&' : '?'}${query}`
          : form.action;
      console.log(
        `[AttendKro] ${label}: empty filter form → submitting (${form.method}) ${target}`
      );
      const res = await fetch(target, {
        method: form.method === 'GET' ? 'GET' : 'POST',
        credentials: 'include',
        redirect: 'follow',
        headers: {
          Accept: 'text/html',
          ...(form.method !== 'GET'
            ? { 'Content-Type': 'application/x-www-form-urlencoded' }
            : {}),
          Referer: url,
        },
        body: form.method !== 'GET' ? query : undefined,
      });
      console.log(`[AttendKro] ${label} form submitted:`, res.status);
      if (res.ok) {
        html = await res.text();
        url = res.url || target;
      }
      // Fallback: e.g. attendance also works via GET query params.
      if (fallbackUrl && !hasDataTable(html)) {
        const fb = await getPage(fallbackUrl);
        if (hasDataTable(fb)) {
          html = fb;
          url = fallbackUrl;
        }
      }
    } else {
      console.warn(
        `[AttendKro] ${label}: filter form detected but no named fields discovered (url=${url})`
      );
    }
  } else if (!hasDataTable(html)) {
    const title = html.match(/<title[^>]*>\s*([^<]*)\s*<\/title>/i)?.[1] ?? '';
    console.warn(
      `[AttendKro] ${label}: 0 data rows | title="${title}" | url=${url}`
    );
  }
  return html;
}
/**
 * Append Academicyear and Semesterid params to an attendance URL
 * when the discovered sidebar link doesn't already have them.
 */
function augmentAttendanceUrl(url: string, year: string, sem: string): string {
  if (url.includes('Academicyear=')) return url; // already has the params
  const sep = url.includes('?') ? '&' : '?';
  return `${url}${sep}Academicyear=${encodeURIComponent(
    year
  )}&Semesterid=${encodeURIComponent(sem)}`;
}

function makeDoc(html: string): Document {
  return new DOMParser().parseFromString(html, 'text/html');
}

/**
 * Best-effort broadcast to any open tab of the Attend Kro web app.
 * Fire-and-forget: the web app also polls chrome.storage.local.
 */
async function broadcastToWebTab(snapshot: ErpSnapshot): Promise<void> {
  try {
    const tabs = await chrome.tabs.query({ url: `${WEB_URL_PREFIX}/*` });
    for (const t of tabs) {
      if (t.id !== undefined) {
        chrome.tabs
          .sendMessage(t.id, { type: 'attkro:sync', snapshot })
          .catch(() => undefined);
      }
    }
  } catch {
    // No tabs open or sendMessage failed — not fatal.
  }
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type !== 'attkro:open') return;

  const p = msg.payload ?? {};
  const yr: string = p.academicYear ?? '2026-2027';
  const sem: string = p.semester ?? 'Odd Sem';
  const ov: UrlOverrides | undefined = p.urlOverrides;

  (async () => {
    // Build the URL list — use discovered sidebar URLs when available,
    // fall back to the hardcoded ERP_ROUTES constants otherwise.
    const urls = [
      ov?.identity ?? ERP_ROUTES.identity,
      augmentAttendanceUrl(ov?.attendance ?? ERP_ROUTES.attendance, yr, sem),
      ov?.timetable ?? ERP_ROUTES.timetable,
      ov?.seating ?? ERP_ROUTES.seating,
      ov?.cgpa ?? ERP_ROUTES.cgpa,
    ];
    const labels = ['identity', 'attendance', 'timetable', 'seating', 'cgpa'] as const;

    console.log(
      '[AttendKro] sync starting — year:', yr, 'sem:', sem,
      ov ? '(using discovered URLs)' : '(using hardcoded routes)'
    );
    urls.forEach((u, i) => console.log(`[AttendKro] ${labels[i]} → ${u}`));

    // Fetch all 5 pages independently — one 404 must NOT kill the other 4.
    // Data routes that return an empty year/semester filter form are
    // automatically submitted (attendance / timetable / seating / cgpa).
    const filters = { academicYear: yr, semester: sem };
    const settled = await Promise.allSettled([
      getPage(urls[0]),
      fetchDataPage(
        'attendance',
        urls[1],
        filters,
        attendanceUrl(yr, sem)
      ),
      fetchDataPage('timetable', urls[2], filters),
      fetchDataPage('seating', urls[3], filters),
      fetchDataPage('cgpa', urls[4], filters),
    ]);

    const htmls: (string | null)[] = [null, null, null, null, null];
    const failures: string[] = [];

    for (let i = 0; i < settled.length; i++) {
      if (settled[i].status === 'fulfilled') {
        htmls[i] = settled[i].value;
      } else {
        const reason =
          settled[i].reason instanceof Error
            ? settled[i].reason.message
            : String(settled[i].reason);
        failures.push(`${labels[i]}: ${reason}`);
        console.error(
          `[AttendKro] ${labels[i]} fetch failed → ${urls[i]}: ${reason}`
        );
      }
    }

    // ── ALL 5 failed → full demo fallback ──────────────────────────────────
    if (failures.length === 5) {
      const allFailed = failures.join(' | ');
      console.error(
        '[AttendKro] All 5 ERP fetches failed → demo fallback:', allFailed
      );
      await chrome.storage.local.set({
        'attkro-last-error': {
          message: allFailed,
          at: new Date().toISOString(),
        },
      });
      const snap = demoSnapshot(yr, sem);
      await chrome.storage.local.set({
        'attkro-snapshot': snap,
        'attkro-fallback': true,
      });
      sendResponse({ ok: false, error: allFailed, snapshot: snap });
      return;
    }

    // ── Build a real snapshot from whatever pages succeeded ────────────────
    const emptyIdentity: StudentIdentity = {
      universityId: '',
      name: '',
      avatarUrl: '',
    };
    const emptyCgpa: CgpaSummary = {
      registeredCredits: 0,
      declaredCredits: 0,
      obtainedCredits: 0,
      awaitingCredits: 0,
      cumulativeCredits: 0,
      cgpa: 0,
    };

    const base: ErpSnapshot = {
      identity: htmls[0]
        ? parseIdentity(makeDoc(htmls[0]!), urls[0])
        : emptyIdentity,
      academicYear: yr,
      semester: sem,
      attendance: [],
      timetable: [],
      seating: [],
      results: [],
      cgpa: emptyCgpa,
      syncedAt: new Date().toISOString(),
    };

    if (htmls[1]) {
      const att = parseAttendanceRegister(makeDoc(htmls[1]!));
      if (att.length) base.attendance = att;
    }
    if (htmls[2]) {
      base.timetable = parseStudentTimetable(makeDoc(htmls[2]!));
    }
    if (htmls[3]) {
      base.seating = parseSeatingPlan(makeDoc(htmls[3]!));
    }
    if (htmls[4]) {
      const { summary, results } = parseMyCgpa(makeDoc(htmls[4]!));
      base.results = results;
      base.cgpa = summary;
    }

    if (failures.length > 0) {
      // Partial success — real data, but store which sections failed so the
      // popup can show a "partial sync" warning instead of "Not connected".
      await chrome.storage.local.set({
        'attkro-snapshot': base,
        'attkro-last-error': {
          message: failures.join(' | '),
          at: new Date().toISOString(),
        },
        'attkro-fallback': false,
      });
      console.warn(
        '[AttendKro] Partial sync — sections that failed:', failures
      );
    } else {
      // Full success
      await chrome.storage.local.set({
        'attkro-snapshot': base,
        'attkro-last-error': null,
      });
      await chrome.storage.local.remove('attkro-fallback');
    }

    await broadcastToWebTab(base);
    sendResponse({
      ok: failures.length === 0,
      snapshot: base,
      partialFailures: failures.length > 0 ? failures : undefined,
      error: failures.length > 0 ? failures.join(' | ') : undefined,
    });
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
