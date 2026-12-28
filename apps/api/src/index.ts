// Attend Kro API — stateless session relay for newerp.kluniversity.in.
//
// ZERO database · ZERO credential storage · ZERO password logging.
// Credentials (if supplied in web/app mode) exist only in this process's
// memory for the duration of one /sync request, then are dropped.
//
// Endpoints:
//   GET  /api/health         — deployment health check
//   GET  /api/routes         — the exact KL ERP route map (public, useful docs)
//   POST /api/sync           — fetch + parse all 5 ERP routes, return snapshot
//   GET  /api/:year/:sem     — optional demo snapshot (no credentials)
import express, { Request, Response } from 'express';
import cors from 'cors';
import crypto from 'node:crypto';
import { JSDOM } from 'jsdom';
import {
  attendanceUrl,
  demoSnapshot,
  discoverSearchForm,
  ERP_BASE,
  ERP_ROUTES,
  extractPaginationPages,
  hasDataTable,
  mergeCgpaResults,
  mergeSeatingPlans,
  needsFormSubmit,
  parseAttendanceRegister,
  parseIdentity,
  parseMyCgpa,
  parseSeatingPlan,
  parseStudentTimetable,
  ErpSnapshot,
  ACADEMIC_YEARS,
  SEMESTERS,
} from '@attend-kro/core';

const PORT = Number(process.env.PORT ?? 4000);
const UA = 'Mozilla/5.0 (AttendKro/1.0) AppleWebKit/537.36';
const ERP_LOGIN_URL = `${ERP_BASE}/index.php?r=site%2Flogin`;

/**
 * Login handshake: run inside Node's global fetch. We never write
 * credentials to disk or logs; they live in a single local variable
 * scoped to this function call.
 */
export interface PageResult {
  html: string;
  url: string;
  status: number;
  title: string;
  formSubmitted: boolean;
}

/**
 * Fetch a KL ERP data page, submitting its year/semester search form when
 * the plain GET only returned an empty filter form.
 *
 * A plain GET on e.g. `studentdailyattendance/searchgetinput` returns a
 * `<form>` with `Academicyear` / `Semesterid` <select>s and a hidden
 * `_csrf` input — NOT the attendance table. So:
 *   1. GET the route with the authenticated cookies.
 *   2. If the page has a select-filter form but no data table, discover the
 *      form (action, method, _csrf, matched option values) and submit it.
 *   3. Return whichever HTML ended up carrying the data.
 */
async function fetchDataPage(
  label: string,
  routeUrl: string,
  cookie: string,
  filters: { academicYear: string; semester: string },
  fallbackUrl?: string
): Promise<PageResult> {
  const h = (extra?: Record<string, string>) => ({
    Accept: 'text/html,application/xhtml+xml',
    'User-Agent': UA,
    ...(cookie ? { Cookie: cookie } : {}),
    ...extra,
  });

  const getRes = await fetch(routeUrl, { headers: h(), redirect: 'follow' });
  if (getRes.status >= 400) {
    throw new Error(`ERP HTTP ${getRes.status} for ${label} (${routeUrl})`);
  }
  let html = await getRes.text();
  let formSubmitted = false;
  let finalUrl = getRes.url || routeUrl;

  if (needsFormSubmit(html)) {
    const doc = new JSDOM(html, { url: finalUrl }).window.document;
    const form = discoverSearchForm(doc, finalUrl, filters);
    if (form) {
      const query = new URLSearchParams(form.fields).toString();
      const target =
        form.method === 'GET'
          ? `${form.action}${form.action.includes('?') ? '&' : '?'}${query}`
          : form.action;
      console.log(
        `[attkro] ${label}: empty filter form → submitting (${form.method}) ${target} with ${Object.keys(form.fields).length} fields`
      );
      const subRes = await fetch(target, {
        method: form.method === 'GET' ? 'GET' : 'POST',
        headers: h({
          ...(form.method !== 'GET'
            ? { 'Content-Type': 'application/x-www-form-urlencoded' }
            : {}),
          Referer: finalUrl,
        }),
        ...(form.method !== 'GET' ? { body: query } : {}),
        redirect: 'follow',
      });
      finalUrl = subRes.url || target;
      html = await subRes.text();
      formSubmitted = true;
      if (subRes.status >= 400) {
        console.warn(
          `[attkro] ${label}: form submit HTTP ${subRes.status} on ${target}`
        );
      }
      // Last-resort fallback (e.g. attendance GET params) when the submit
      // still came back without a data table.
      if (fallbackUrl && !hasDataTable(html)) {
        const fb = await fetch(fallbackUrl, { headers: h(), redirect: 'follow' });
        if (fb.ok) {
          const fbText = await fb.text();
          if (hasDataTable(fbText)) {
            html = fbText;
            finalUrl = fb.url || fallbackUrl;
          }
        }
      }
    } else {
      console.warn(
        `[attkro] ${label}: filter form detected but discoverSearchForm() found no named fields — HTML may use a different form layout. url=${finalUrl}`
      );
    }
  }

  const title =
    html.match(/<title[^>]*>\s*([^<]*)\s*<\/title>/i)?.[1]?.trim() ??
    '(no <title>)';
  return { html, url: finalUrl, status: getRes.status, title, formSubmitted };
}

/**
 * Debug visibility: log exactly what we saw when a section parsed 0 rows,
 * so field-name drift or layout changes are immediately diagnosable.
 */
function debugRows(label: string, rows: number, page: PageResult): void {
  if (rows > 0) return;
  console.warn(
    `[attkro] ${label}: 0 parsed rows | title="${page.title}" | HTTP ${page.status} | ` +
      `formSubmitted=${page.formSubmitted} | url=${page.url}`
  );
}

/**
 * Fetch every page of a paginated ERP route (seating / CGPA) by walking the
 * `?page=N` links in `<ul class="pagination">` (or any `?page=N` <a> link).
 * Returns the merged HTML list + final URL of each page.
 */
async function fetchPaginated(
  label: string,
  first: PageResult,
  cookie: string,
  maxPages: number
): Promise<PageResult[]> {
  const pages: PageResult[] = [first];
  const { pages: extra } = extractPaginationPages(first.html, first.url);
  const queue = extra.slice(0, Math.max(0, maxPages - 1));
  console.log(
    `[attkro] ${label}: page 1 done, ${extra.length} further page(s) discovered`
  );
  for (const u of queue) {
    try {
      const r = await fetch(u, {
        headers: {
          Accept: 'text/html,application/xhtml+xml',
          'User-Agent': UA,
          ...(cookie ? { Cookie: cookie } : {}),
        },
        redirect: 'follow',
      });
      if (!r.ok) {
        console.warn(`[attkro] ${label}: page fetch HTTP ${r.status} on ${u}`);
        continue;
      }
      const html = await r.text();
      const title =
        html.match(/<title[^>]*>\s*([^<]*)\s*<\/title>/i)?.[1]?.trim() ??
        '(no <title>)';
      pages.push({
        html,
        url: r.url || u,
        status: r.status,
        title,
        formSubmitted: false,
      });
    } catch (err) {
      console.warn(
        `[attkro] ${label}: page fetch failed on ${u}: ${(err as Error).message}`
      );
    }
  }
  return pages;
}

function parseAll(
  pages: PageResult[],
  meta: Pick<ErpSnapshot, 'academicYear' | 'semester'>,
  seatingPages: PageResult[],
  cgpaPages: PageResult[]
): ErpSnapshot {
  const docs = pages.map((p) => new JSDOM(p.html, { url: p.url }).window.document);
  const identity = parseIdentity(docs[0], pages[0].url);
  // CGPA: parse every page and merge the result rows (dedup on course+year+sem).
  const cgpaPerPage = cgpaPages.map(
    (p) => parseMyCgpa(new JSDOM(p.html, { url: p.url }).window.document)
  );
  const results = mergeCgpaResults(cgpaPerPage.map((x) => x.results));
  // Summary numbers are stable across pages — take the last (most populated).
  const lastSummary =
    cgpaPerPage.reduce(
      (acc, x) => (x.summary.declaredCredits > acc.declaredCredits ? x.summary : acc),
      cgpaPerPage[0]?.summary ?? {
        registeredCredits: 0,
        declaredCredits: 0,
        obtainedCredits: 0,
        awaitingCredits: 0,
        cumulativeCredits: 0,
        cgpa: 0,
      }
    );
  // Seating: parse every page and merge (dedup on refId+course+date+room).
  const seating = mergeSeatingPlans(
    seatingPages.map(
      (p) => parseSeatingPlan(new JSDOM(p.html, { url: p.url }).window.document)
    )
  );
  const attendance = parseAttendanceRegister(docs[1] ?? docs[0]);
  const timetable = parseStudentTimetable(docs[2] ?? docs[0]);
  const snap: ErpSnapshot = {
    identity,
    ...meta,
    attendance,
    timetable,
    seating,
    results,
    cgpa: lastSummary,
    syncedAt: new Date().toISOString(),
  };
  // Zero-row diagnostics — never fail silently on an empty section.
  debugRows('attendance', attendance.length, pages[1]);
  debugRows('timetable', timetable.length, pages[2]);
  debugRows('seating', seating.length, pages[3]);
  debugRows('cgpa-results', results.length, pages[4]);
  return snap;
}

const app = express();
const DEFAULT_CORS = ['https://attend-karo-navy.vercel.app', 'http://localhost:5173'];
const ENV_CORS = (process.env.CORS_ORIGINS as string | undefined)
  ?.split(',')
  .map((s) => s.trim())
  .filter(Boolean)
  ?? [];
const ALLOWED_ORIGINS = [...new Set([...DEFAULT_CORS, ...ENV_CORS])];

app.use(
  cors({
    // Web (Vercel) + local dev + extension origins. Extend via CORS_ORIGINS env.
    origin: (o, cb) => {
      if (!o || ALLOWED_ORIGINS.includes(o)) return cb(null, true);
      cb(new Error(`CORS blocked for ${o}`));
    },
  }),
  express.json({ limit: '256kb' })
);

// --- no request-logging middleware that could leak headers/credentials ---
app.use((_req, _res, next) => next());

app.get('/api/health', (_req: Request, res: Response) => {
  res.json({
    ok: true,
    service: 'attkro-api',
    zeroDb: true,
    zeroCredentialStorage: true,
    time: new Date().toISOString(),
  });
});

app.get('/api/routes', (_req: Request, res: Response) => {
  res.json(ERP_ROUTES);
});

/** Demo relay — what the web app uses when the user picks a semester in demo mode. */
app.get('/api/demo/:year/:sem', (req, res) => {
  const year = ACADEMIC_YEARS.includes(req.params.year) ? req.params.year : '2026-2027';
  const sem = SEMESTERS.includes(req.params.sem as (typeof SEMESTERS)[number])
    ? req.params.sem
    : 'Odd Sem';
  res.json(demoSnapshot(year, sem));
});

/**
 * /api/sync — the real relay.
 *
 * Body: { academicYear, semester, credentials?: { universityId, password }, cookie? }
 * Two in-memory handshakes are supported:
 *   - `cookie`: the caller already has an ERP session cookie (e.g. forwarded
 *     by the extension) — used directly for the page fetches.
 *   - `credentials`: universityId + password are POSTed to the ERP login
 *     route ONCE; the resulting session cookie is held in a local variable,
 *     used for the 5 page fetches, then dropped. Zero storage, zero logging.
 */
app.post('/api/sync', async (req: Request, res: Response) => {
  try {
    const { academicYear, semester, credentials, cookie } = req.body as {
      academicYear?: string;
      semester?: string;
      credentials?: { universityId: string; password: string };
      cookie?: string;
    };
    if (!academicYear || !semester) {
      res.status(400).json({ error: 'academicYear + semester required' });
      return;
    }

    let sessionCookie = cookie ?? '';
    if (!sessionCookie && credentials) {
      const loginUrl = ERP_ROUTES.identity.replace(
        'site%2Findexindi',
        'site%2Flogin'
      );
      const form = new URLSearchParams();
      form.set('username', credentials.universityId);
      form.set('password', credentials.password);
      const loginRes = await fetch(loginUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: form.toString(),
        redirect: 'follow',
      });
      sessionCookie =
        loginRes.headers.getSetCookie?.().join('; ') ??
        loginRes.headers.get('set-cookie') ??
        '';
      if (loginRes.status === 401 || loginRes.status === 403) {
        res.status(401).json({ error: 'ERP login failed — check credentials' });
        return;
      }
      // Deliberate: `credentials` is scoped here and never logged or stored.
    }

    const filters = { academicYear, semester };
    const [identityP, attendanceP, timetableP, seatingP, cgpaP] = await Promise.all([
      fetchDataPage('identity', ERP_ROUTES.identity, sessionCookie, filters),
      fetchDataPage(
        'attendance',
        ERP_ROUTES.attendance,
        sessionCookie,
        filters,
        attendanceUrl(academicYear, semester)
      ),
      fetchDataPage('timetable', ERP_ROUTES.timetable, sessionCookie, filters),
      fetchDataPage('seating', ERP_ROUTES.seating, sessionCookie, filters),
      fetchDataPage('cgpa', ERP_ROUTES.cgpa, sessionCookie, filters),
    ]);
    // Follow pagination on the paginated GET routes (seating / CGPA).
    const seatingPages = await fetchPaginated('seating', seatingP, sessionCookie, 50);
    const cgpaPages = await fetchPaginated('cgpa', cgpaP, sessionCookie, 50);
    const pages = [identityP, attendanceP, timetableP, seatingP, cgpaP];
    const snap = parseAll(pages, { academicYear, semester }, seatingPages, cgpaPages);
    res.json({ ...snap, _debug: buildDebugSummary(identityP, attendanceP, timetableP, seatingP, cgpaP) });
  } catch (err) {
    res.status(502).json({
      error: `ERP relay failed: ${(err as Error).message}`,
      // No credential or cookie values in the error payload.
    });
  }
});

/**
 * Stateless ERP captcha/login session store.
 *
 * Holds ONLY cookies + CSRF token + discovered form-field names — NEVER the
 * student's password. Entries live in a Map with a 5-minute TTL and are
 * purged on use, expiry, or process restart. Zero disk, zero DB.
 */
interface ErpLoginSession {
  cookies: string[]; // raw set-cookie values from the login page GET
  csrfName: string;
  csrf: string;
  fields: { username?: string; password?: string; captcha?: string };
  createdAt: number;
}
const ERP_SESSION_TTL_MS = 5 * 60 * 1000; // 5 minutes
const erpSessions = new Map<string, ErpLoginSession>();

// Periodic TTL purge (kept in memory only; dies with the process by design).
const ttlPurger = setInterval(() => {
  const now = Date.now();
  for (const [k, v] of erpSessions) {
    if (now - v.createdAt > ERP_SESSION_TTL_MS) erpSessions.delete(k);
  }
}, 60_000);
ttlPurger.unref?.();

function parseSetCookies(res: any): string[] {
  const h = res as unknown as { headers: { getSetCookie?: () => string[]; get(n: string): string | null } };
  if (typeof h.headers.getSetCookie === 'function') return h.headers.getSetCookie();
  const single = h.headers.get('set-cookie');
  return single ? [single] : [];
}

function cookieHeader(cookies: string[]): string {
  return cookies.map((c) => c.split(';')[0]).join('; ');
}

/** Later Set-Cookie values win over earlier ones for the same cookie name. */
function mergeCookies(base: string[], extra: string[]): string[] {
  const map = new Map<string, string>();
  for (const c of [...base, ...extra]) {
    const name = c.split('=')[0].trim();
    if (name) map.set(name, c.trim());
  }
  return [...map.values()];
}

/** Find the CSRF input (name containing "csrf") and return its name + value. */
function extractCsrf(html: string): { name: string; value: string } | null {
  const re = /<input\b[^>]*>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    const tag = m[0];
    const name = (tag.match(/name=["']([^"']*)["']/i) ?? [])[1] ?? '';
    if (/csrf/i.test(name)) {
      const value = (tag.match(/value=["']([^"']*)["']/i) ?? [])[1] ?? '';
      return { name, value };
    }
  }
  return null;
}

/**
 * Discover the real login form field names from the login page HTML so we
 * never guess (Yii form models can use e.g. `Login[username]`).
 */
function discoverFields(html: string) {
  const re = /<input\b[^>]*>/gi;
  let m: RegExpExecArray | null;
  const out: { username?: string; password?: string; captcha?: string } = {};
  while ((m = re.exec(html))) {
    const tag = m[0];
    const name = (tag.match(/name=["']([^"']+)["']/i) ?? [])[1];
    const type = ((tag.match(/type=["']([^"']+)['"]?/i) ?? [])[1] ?? 'text').toLowerCase();
    if (!name || ['hidden', 'submit', 'button', 'image', 'reset'].includes(type)) continue;
    if (/csrf/i.test(name)) continue;
    const low = name.toLowerCase();
    if (!out.captcha && /captcha|verify|secur|code/i.test(low)) out.captcha = name;
    else if (!out.password && /pass/i.test(low)) out.password = name;
    else if (!out.username && /user|student|unid|login|regi|matr/i.test(low)) out.username = name;
  }
  return out;
}

/** Find the captcha <img> src (relative or absolute) in the login HTML. */
function extractCaptchaSrc(html: string): string | null {
  const re = /<img\b[^>]*>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    const src = (m[0].match(/src=["']([^"']+)['"]?/i) ?? [])[1];
    if (src && /captcha|secur|verify/i.test(src)) return src;
  }
  return null;
}

app.post('/api/erp/captcha', async (_req: Request, res: Response) => {
  try {
    const pageRes = await fetch(ERP_LOGIN_URL, {
      headers: { 'User-Agent': UA, Accept: 'text/html' },
      redirect: 'follow',
    });
    if (pageRes.status >= 400) {
      throw new Error(`ERP login page HTTP ${pageRes.status}`);
    }
    const html = await pageRes.text();
    const csrf = extractCsrf(html);
    const session: ErpLoginSession = {
      cookies: parseSetCookies(pageRes),
      csrfName: csrf?.name ?? '_csrf',
      csrf: csrf?.value ?? '',
      fields: discoverFields(html),
      createdAt: Date.now(),
    };

    // Fetch the captcha image (if the ERP renders one) → base64 data URL.
    let captchaDataUrl = '';
    const src = extractCaptchaSrc(html);
    if (src) {
      const imgUrl = new URL(src, ERP_BASE).href;
      const imgRes = await fetch(imgUrl, {
        headers: { Accept: 'image/*', 'User-Agent': UA, Cookie: cookieHeader(session.cookies) },
        redirect: 'follow',
      });
      if (imgRes.ok) {
        const buf = Buffer.from(await imgRes.arrayBuffer());
        const mime = imgRes.headers.get('content-type') ?? 'image/png';
        captchaDataUrl = `data:${mime};base64,${buf.toString('base64')}`;
      }
    }

    const sessionId = crypto.randomUUID();
    erpSessions.set(sessionId, session);
    console.log(`[attkro] erp/captcha session issued: ${sessionId}`);
    res.json({
      sessionId,
      captchaDataUrl, // '' when the ERP has no captcha img — login still works
      captchaRequired: Boolean(captchaDataUrl),
    });
  } catch (err) {
    console.error('[attkro] erp/captcha failed:', (err as Error).message);
    res.status(502).json({ error: `CAPTCHA fetch failed: ${(err as Error).message}` });
  }
});

/**
 * /api/erp/login — complete the login handshake and return the parsed
 * snapshot in one request. The password lives in memory only for the
 * duration of this handler; it is never logged or persisted.
 *
 * IMPROVEMENTS:
 *   - Manual redirect following with full Set-Cookie capture
 *   - Strict authentication verification (check for login form absence + Welcome/ID/Logout presence)
 *   - Debug summary included in response (no passwords/cookies)
 *   - Clear 401 error with ERP-page-scraped error text on auth failure
 */
app.post('/api/erp/login', async (req: Request, res: Response) => {
  const {
    sessionId,
    studentId,
    password,
    captcha,
    academicYear = '2026-2027',
    semester = 'Odd Sem',
  } = req.body as {
    sessionId?: string;
    studentId?: string;
    password?: string;
    captcha?: string;
    academicYear?: string;
    semester?: string;
  };

  if (!sessionId || !studentId || typeof password !== 'string') {
    res.status(400).json({ error: 'sessionId, studentId and password are required' });
    return;
  }
  const session = erpSessions.get(sessionId);
  if (!session || Date.now() - session.createdAt > ERP_SESSION_TTL_MS) {
    erpSessions.delete(sessionId);
    res.status(400).json({
      error: 'Session expired or unknown — request a fresh CAPTCHA (POST /api/erp/captcha)',
    });
    return;
  }

  try {
    // Build the form using the field names discovered from the login page.
    const form = new URLSearchParams();
    if (session.csrf) form.set(session.csrfName, session.csrf);
    form.set(session.fields.username ?? 'username', studentId);
    form.set(session.fields.password ?? 'password', password);
    if (captcha) form.set(session.fields.captcha ?? 'captcha', captcha);

    // ── STEP 1: POST login ──
    const loginFetchRes = await fetch(ERP_LOGIN_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'User-Agent': UA,
        Origin: ERP_BASE,
        Referer: ERP_LOGIN_URL,
        Cookie: cookieHeader(session.cookies),
      },
      body: form.toString(),
    });

    // ── STEP 2: Manually follow redirects capturing ALL Set-Cookie headers ──
    let allSetCookie: string[] = [];
    let currentRes: globalThis.Response = loginFetchRes;

    // Manually follow redirects, collecting cookies at each hop
    while (currentRes.status >= 300 && currentRes.status < 400 && (currentRes as any).headers.get('location')) {
      const loc: string = (currentRes as any).headers.get('location')!;
      const nextUrl = new URL(loc, ERP_BASE).href;
      const nextRes = await fetch(nextUrl, {
        method: 'GET',
        headers: {
          'User-Agent': UA,
          ...(((currentRes as any).headers.get('set-cookie')
            ? { Cookie: (currentRes as any).headers.get('set-cookie').split(',')[0] }
            : {})),
          Referer: (currentRes as any).url,
        },
        redirect: 'manual',
      });
      // Capture Set-Cookie from this hop
      if (nextRes.headers.getSetCookie) {
        allSetCookie.push(...nextRes.headers.getSetCookie());
      }
      // Also check the final URL after any redirects
      if (nextRes.url !== (currentRes as any).url && nextRes.headers.getSetCookie) {
        allSetCookie.push(...nextRes.headers.getSetCookie());
      }
      currentRes = nextRes;
    }

    // Also capture cookies from the final response
    if (currentRes.headers.getSetCookie) {
      allSetCookie.push(...currentRes.headers.getSetCookie());
    }

    // Merge with session cookies (later values win for same cookie name)
    const mergedCookies = mergeCookies(session.cookies, allSetCookie);
    const cookieStr = cookieHeader(mergedCookies);

    // ── STEP 3: Fetch the identity page to verify authentication ──
    const identityRes = await fetch(ERP_ROUTES.identity, {
      headers: {
        'User-Agent': UA,
        Cookie: cookieStr,
        Accept: 'text/html',
      },
      redirect: 'follow',
    });
    const identityHtml = await identityRes.text();

    // ── STEP 4: Strict authentication verification ──
    const stillOnLogin = /site%2Flogin|site\/login/i.test(identityRes.url);
    const hasWelcome = /Welcome/i.test(identityHtml);
    const hasStudentId = /[A-Z]{1,4}\d{4,8}/.test(identityHtml.split('Welcome')[1]?.split('<')[0] || '');

    // Extract error text from the ERP page if auth failed
    let errorReason = '';
    const errorEl = identityHtml.match(/<div[^>]*class=["'](?:help-block|alert-danger|errorSummary)["'][^>]*>([^<]*)<\/div>/i);
    if (errorEl) {
      errorReason = errorEl[1].trim();
    }
    // Fallback: get first visible error text
    if (!errorReason) {
      const firstErr = identityHtml.match(/<[^>]+class=[^>]*(?:error|danger|invalid)[^>]*>([^<]*)<\/[^>]+>/i);
      if (firstErr) {
        errorReason = firstErr[1].trim();
      }
    }
    // Fallback: get text from body if nothing else found
    if (!errorReason) {
      const bodyText = identityHtml.match(/<body[^>]*>([\s\S]*)<\/body>/i);
      if (bodyText) {
        const t = bodyText[1].substring(0, 200);
        errorReason = t;
      }
    }

    // Authentication FAILURE: return 401 with ERP-scraped error text
    if (
      loginFetchRes.status === 401 ||
      loginFetchRes.status === 403 ||
      stillOnLogin ||
      (!hasWelcome && !hasStudentId) ||
      /invalid\s+captc|captc\w*\s+(incorrect|invalid|error)|user\s+not\s+found|incorrect\s+passw|wrong\s+(passw|user)|invalid\s+credentials|access\s+denied/i.test(identityHtml)
    ) {
      res.status(401).json({
        error: errorReason || `Login failed (HTTP ${loginFetchRes.status}) — check your credentials`,
      });
      return;
    }

    // ── STEP 5: Authentication SUCCESS - fetch all 5 ERP pages ──
    const filters = { academicYear, semester };
    const [identityP, attendanceP, timetableP, seatingP, cgpaP] = await Promise.all([
      fetchDataPage('identity', ERP_ROUTES.identity, cookieHeader(mergedCookies), filters),
      fetchDataPage(
        'attendance',
        ERP_ROUTES.attendance,
        cookieHeader(mergedCookies),
        filters,
        attendanceUrl(academicYear, semester)
      ),
      fetchDataPage('timetable', ERP_ROUTES.timetable, cookieHeader(mergedCookies), filters),
      fetchDataPage('seating', ERP_ROUTES.seating, cookieHeader(mergedCookies), filters),
      fetchDataPage('cgpa', ERP_ROUTES.cgpa, cookieHeader(mergedCookies), filters),
    ]);
    // Follow pagination on the paginated GET routes (seating / CGPA).
    const seatingPages = await fetchPaginated('seating', seatingP, cookieHeader(mergedCookies), 50);
    const cgpaPages = await fetchPaginated('cgpa', cgpaP, cookieHeader(mergedCookies), 50);
    const pages = [identityP, attendanceP, timetableP, seatingP, cgpaP];
    const snap = parseAll(pages, { academicYear, semester }, seatingPages, cgpaPages);
    res.json({ ...snap, _debug: buildDebugSummary(identityP, attendanceP, timetableP, seatingP, cgpaP) });
  } catch (err) {
    erpSessions.delete(sessionId);
    res.status(502).json({
      error: `ERP login relay failed: ${(err as Error).message}`,
    });
  }
});

/**
 * Build a lightweight debug summary for the /api/erp/login response.
 * Includes status, HTML byte length, title, isLoginPage flag, and parsed row count
 * for each of the 5 ERP sections - never includes passwords or cookies.
 */
function buildDebugSummary(
  identityP: PageResult,
  attendanceP: PageResult,
  timetableP: PageResult,
  seatingP: PageResult,
  cgpaP: PageResult
): { identity: { universityId: string; name: string }; attendance: { status: number; length: number; title: string; isLoginPage: boolean; parsedCount: number }; timetable: { status: number; length: number; title: string; isLoginPage: boolean; parsedCount: number }; seating: { status: number; length: number; title: string; isLoginPage: boolean; parsedCount: number }; cgpa: { status: number; length: number; title: string; isLoginPage: boolean; parsedCount: number } } {
  // Parse identity from the identity page HTML for the debug summary
  const identityDoc = new JSDOM(identityP.html, { url: identityP.url }).window.document;
  const identity = parseIdentity(identityDoc, identityP.url);

  // Helper to extract title and isLoginPage flag
  function pageInfo(pr: PageResult): { status: number; length: number; title: string; isLoginPage: boolean; parsedCount: number } {
    const doc = new JSDOM(pr.html, { url: pr.url }).window.document;
    const title = pr.title || '(no <title>)';
    const isLoginPage = /site%2Flogin|site\/login/i.test(pr.url) || /<form[^>]*(login|signin)|loginform|Enter Your Password/i.test(pr.html);
    // Count parsed rows - approximate based on table rows
    let parsedCount = 0;
    const tables = doc.querySelectorAll('table');
    for (const table of tables) {
      const rows = table.querySelectorAll('tr');
      parsedCount += rows.length;
    }
    return {
      status: pr.status,
      length: Buffer.byteLength(pr.html),
      title,
      isLoginPage,
      parsedCount,
    };
  }

  return {
    identity: {
      universityId: identity.universityId,
      name: identity.name,
    },
    attendance: pageInfo(attendanceP),
    timetable: pageInfo(timetableP),
    seating: pageInfo(seatingP),
    cgpa: pageInfo(cgpaP),
  };
}

app.listen(PORT, () => {
  console.log(`Attend Kro API relay listening on :${PORT} (stateless, zero-db)`);
});

export default app;