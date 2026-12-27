// Attend Kro content script — injects a floating "Open in Attend Kro"
// button on any newerp.kluniversity.in page.
//
// The content script detects the ERP route under the current URL and sends
// the sync request to the background service worker, which then fetches
// all 5 pages using the browser's existing session cookies.

const SEM_DETECT = /Semesterid=([^&\s]*)/;
const YEAR_DETECT = /Academicyear=([^&\s]*)/;

function detect(): { academicYear?: string; semester?: string } {
  const u = location.href;
  const y = u.match(YEAR_DETECT);
  const s = u.match(SEM_DETECT);
  const sems = ['Odd Sem', 'Even Sem', 'Summer Term', 'Term3'];
  let semester: string | undefined;
  for (const m of u.matchAll(/r=[^&]*attendance/g)) {
    const raw = s?.[1];
    if (raw) {
      semester = sems.find((x) => x.toLowerCase() === decodeURIComponent(raw).toLowerCase());
      break;
    }
  }
  return { academicYear: y?.[1], semester };
}

function button(): HTMLButtonElement {
  const b = document.createElement('button');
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
    boxShadow: '0 8px 24px rgba(37,99,235,0.45)',
    cursor: 'pointer',
    border: 'none',
  }) as CSSStyleDeclaration;
  b.addEventListener('click', () => {
    b.textContent = 'Syncing…';
    const { academicYear, semester } = detect();
    chrome.runtime.sendMessage(
      { type: 'attkro:open', payload: { academicYear, semester } },
      (resp: { ok?: boolean; error?: string }) => {
        b.textContent = resp?.ok
          ? 'Synced ✓'
          : `Synced (demo fallback) — ${resp?.error ?? ''}`;
        setTimeout(() => (b.textContent = 'Open in Attend Kro'), 3000);
      }
    );
  });
  return b;
}

if (document.body) {
  document.body.appendChild(button());
} else {
  document.addEventListener('DOMContentLoaded', () =>
    document.body?.appendChild(button())
  );
}
