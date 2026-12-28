// Attend Kro content script — injected on any newerp.kluniversity.in page.
//
// Three behaviours:
//  1. AUTO-SYNC: when a logged-in ERP page loads, the same sync message the
//     floating button sends is fired automatically — but only if the last
//     sync was more than 5 minutes ago (cooldown stored in chrome.storage.local
//     so it survives service-worker restarts).
//  2. MANUAL: the floating "Open in Attend Kro" button always force-refreshes
//     and opens the dashboard, bypassing the cooldown.
//  3. URL DISCOVERY: reads the actual sidebar <a href="..."> links from the
//     logged-in ERP DOM and passes them to background.ts so we never hit a
//     stale/hardcoded 404 route.
//
// Progress is shown on the floating button:
//   Syncing… → Synced ✓  |  Synced (partial) — <reason>  |  Sync failed — <reason>

const SEM_DETECT = /Semesterid=([^&\s]*)/;
const YEAR_DETECT = /Academicyear=([^&\s]*)/;
const COOLDOWN_MS = 5 * 60 * 1000; // 5 minutes

type UrlOverrides = {
  identity?: string;
  attendance?: string;
  timetable?: string;
  seating?: string;
  cgpa?: string;
};

/**
 * Detect the academic year and semester from the current URL query params.
 * Falls back to undefined (background.ts will use its own defaults).
 */
function detect(): { academicYear?: string; semester?: string } {
  const u = location.href;
  const y = u.match(YEAR_DETECT);
  const s = u.match(SEM_DETECT);
  const sems = ['Odd Sem', 'Even Sem', 'Summer Term', 'Term3'];
  let semester: string | undefined;
  const raw = s?.[1];
  if (raw) {
    semester =
      sems.find((x) => x.toLowerCase() === decodeURIComponent(raw).toLowerCase()) ??
      decodeURIComponent(raw);
  }
  return { academicYear: y?.[1], semester };
}

/**
 * Read the actual sidebar <a href="..."> links from the logged-in ERP DOM
 * to discover the real route URLs. This prevents 404s from stale
 * hardcoded routes — the links rendered by the ERP are always current.
 *
 * Returns a partial map; any key that is undefined means the link was not
 * found in the DOM and background.ts will use the hardcoded ERP_ROUTES value.
 */
function discoverErpLinks(): UrlOverrides {
  const found: UrlOverrides = {};
  const links = Array.from(document.querySelectorAll('a[href]'));

  for (const a of links) {
    const h = a.href; // fully resolved absolute URL

    // Only consider links that point to the ERP (index.php or the host)
    if (!h.includes('index.php') && !h.includes('newerp.kluniversity.in')) continue;

    // Identity / dashboard home
    if (h.includes('site%2Findexindi') && !found.identity) {
      found.identity = h;
    }

    // Attendance register
    if (
      (h.includes('studentattendance') || h.includes('studentdailyattendance')) &&
      !found.attendance
    ) {
      found.attendance = h;
    }

    // Timetable
    if (
      (h.includes('timetables') || h.includes('universitymasteracademic')) &&
      !found.timetable
    ) {
      found.timetable = h;
    }

    // Exam seating / hall ticket
    if (
      (h.includes('examsection') || h.includes('stud_my_seating')) &&
      !found.seating
    ) {
      found.seating = h;
    }

    // My CGPA / results
    if (h.includes('searchgetmycgpa') && !found.cgpa) {
      found.cgpa = h;
    }
  }

  return found;
}

/**
 * Heuristics for "the user is logged into the ERP" without reading cookies:
 *  - URL is the logged-in home route (site/indexindi) or any r= route
 *    other than the login/logout routes.
 *  - OR the dashboard UI is present: a logout link or "Welcome" header.
 */
function looksLoggedIn(): boolean {
  const r = new URLSearchParams(location.search).get('r') ?? '';
  const route = decodeURIComponent(r);
  if (route.includes('login') || route.includes('logout')) return false;
  if (route === 'site/indexindi' || route.startsWith('site/')) return true;
  // Dashboard markup signals (sidebar / welcome block / logout anchor).
  if (document.querySelector('a[href*="logout"], a[href*="Logout"]')) return true;
  if (/Welcome/i.test(document.body?.textContent?.slice(0, 2000) ?? '')) return true;
  return false;
}

async function lastAutoSyncAt(): Promise<number> {
  try {
    const v = await chrome.storage.local.get('attkro-last-auto-sync');
    return (v['attkro-last-auto-sync'] as number) ?? 0;
  } catch {
    return 0;
  }
}

/**
 * Send the sync message to background.ts with:
 *  - detected academic year / semester
 *  - discovered sidebar URLs (urlOverrides)
 *  - force: true (bypasses the auto-sync cooldown)
 */
function requestSync(): void {
  const { academicYear, semester } = detect();
  const urlOverrides = discoverErpLinks();
  setBtnStatus('Syncing…');
  chrome.runtime.sendMessage(
    {
      type: 'attkro:open',
      payload: { academicYear, semester, force: true, urlOverrides },
    },
    (
      resp:
        | { ok?: boolean; error?: string; partialFailures?: string[] }
        | undefined
    ) => {
      const err = chrome.runtime.lastError?.message;
      if (resp?.ok) {
        setBtnStatus('Synced ✓');
      } else if (resp?.partialFailures?.length) {
        // Some pages succeeded, some failed — show the first failure reason.
        const first = String(resp.partialFailures[0]).slice(0, 48);
        setBtnStatus(`Synced (partial) — ${first}`);
      } else {
        // Full fallback (all pages failed or total error).
        const reason = err || resp?.error || 'sync failed';
        setBtnStatus(`Sync failed — ${String(reason).slice(0, 48)}`);
      }
      setTimeout(() => setBtnStatus('Open in Attend Kro'), 4000);
    }
  );
}

// ---------- floating button (also the progress indicator) ----------

let btn: HTMLButtonElement | null = null;

function setBtnStatus(text: string): void {
  if (btn) btn.textContent = text;
}

function button(): HTMLButtonElement {
  const b = document.createElement('button');
  b.id = 'attkro-fab';
  b.textContent = 'Open in Attend Kro';
  Object.assign(b.style, {
    position: 'fixed',
    right: '16px',
    bottom: '16px',
    zIndex: '2147483647',
    padding: '10px 16px',
    borderRadius: '999px',
    background: '#2563eb',
    color: '#fff',
    font: '600 13px system-ui, sans-serif',
    boxShadow: '0 8px 24px rgba(37,99,246,0.45)',
    cursor: 'pointer',
    border: 'none',
  }) as CSSStyleDeclaration;
  // Manual: always bypasses the cooldown (force refresh + open dashboard).
  b.addEventListener('click', requestSync);
  return b;
}

function mountButton(): void {
  if (btn) return;
  btn = button();
  (document.body ?? document.documentElement).appendChild(btn);
}

// ---------- auto-sync on logged-in page load ----------

async function autoSync(): Promise<void> {
  if (!looksLoggedIn()) return; // login page / logged-out — do nothing.
  const t0 = await lastAutoSyncAt();
  if (Date.now() - t0 < COOLDOWN_MS) return; // cooldown active.
  try {
    await chrome.storage.local.set({ 'attkro-last-auto-sync': Date.now() });
  } catch {
    /* storage unavailable — proceed once anyway */
  }
  requestSync(); // same message the button sends.
}

// ---------- wiring ----------

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => {
    mountButton();
    void autoSync();
  });
} else {
  mountButton();
  void autoSync();
}
