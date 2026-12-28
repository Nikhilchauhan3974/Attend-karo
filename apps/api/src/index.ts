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
  ERP_BASE,
  ERP_ROUTES,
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
async function erpFetch(url: string, cookie: string): Promise<string> {
  const res = await fetch(url, {
    headers: {
      'Accept': 'text/html,application/xhtml+xml',
      'User-Agent': 'Mozilla/5.0 (AttendKro/1.0) AppleWebKit/537.36',
      ...(cookie ? { Cookie: cookie } : {}),
    },
    redirect: 'follow',
  });
  if (!res.ok) throw new Error(`ERP ${res.status} for ${url.split('?')[0]}`);
  return res.text();
}

function parseAll(
  pages: { html: string; url: string }[],
  meta: Pick<ErpSnapshot, 'academicYear' | 'semester'>
): ErpSnapshot {
  const docs = pages.map((p) => new JSDOM(p.html, { url: p.url }).window.document);
  const identity = parseIdentity(docs[0], pages[0].url);
  const { summary, results } = parseMyCgpa(docs[4] ?? docs[0]);
  const snap: ErpSnapshot = {
    identity,
    ...meta,
    attendance: parseAttendanceRegister(docs[1] ?? docs[0]),
    timetable: parseStudentTimetable(docs[2] ?? docs[0]),
    seating: parseSeatingPlan(docs[3] ?? docs[0]),
    results,
    cgpa: summary,
    syncedAt: new Date().toISOString(),
  };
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

app.get('/api/routes', (_req, res) => {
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

    const urls = [
      ERP_ROUTES.identity,
      attendanceUrl(academicYear, semester),
      ERP_ROUTES.timetable,
      ERP_ROUTES.seating,
      ERP_ROUTES.cgpa,
    ];
    const pages = await Promise.all(
      urls.map(async (u) => ({ html: await erpFetch(u, sessionCookie), url: u }))
    );
    const snap = parseAll(pages, { academicYear, semester });
    res.json(snap);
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

function parseSetCookies(res: unknown): string[] {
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

    const loginRes = await fetch(ERP_LOGIN_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'User-Agent': UA,
        Origin: ERP_BASE,
        Referer: ERP_LOGIN_URL,
        Cookie: cookieHeader(session.cookies),
      },
      body: form.toString(),
      redirect: 'follow',
    });

    // Merge any new cookies set by the login (fresh PHPSESSID etc.).
    const cookies = mergeCookies(session.cookies, parseSetCookies(loginRes));

    const finalUrl = loginRes.url || '';
    const stillOnLogin = /site%2Flogin|site\/login/i.test(finalUrl);
    const html = await loginRes.text();
    const hasPasswordField = /<input[^>]*name=["'][^"']*pass/i.test(html);
    const hasLogout = /logout/i.test(html);
    const failed =
      loginRes.status === 401 ||
      loginRes.status === 403 ||
      (stillOnLogin && !hasLogout) ||
      /invalid\s+captc|captc\w*\s+(incorrect|invalid|error)|user\s+not\s+found|incorrect\s+passw|wrong\s+(passw|user)|invalid\s+credentials|access\s+denied/i.test(html);

    // Always drop the one-shot session; the password is now out of scope.
    erpSessions.delete(sessionId);
    if (failed) {
      res.status(401).json({
        error: hasPasswordField
          ? 'Login failed — check your Student ID & password, or refresh the CAPTCHA and try again'
          : `Login failed (HTTP ${loginRes.status}) — check your credentials`,
      });
      return;
    }

    // Success: fetch + parse all 5 ERP pages with the authenticated cookies.
    const urls = [
      ERP_ROUTES.identity,
      attendanceUrl(academicYear, semester),
      ERP_ROUTES.timetable,
      ERP_ROUTES.seating,
      ERP_ROUTES.cgpa,
    ];
    const pages = await Promise.all(
      urls.map(async (u) => ({ html: await erpFetch(u, cookieHeader(cookies)), url: u }))
    );
    const snap = parseAll(pages, { academicYear, semester });
    res.json(snap);
  } catch (err) {
    erpSessions.delete(sessionId);
    res.status(502).json({
      error: `ERP login relay failed: ${(err as Error).message}`,
    });
  }
});

app.listen(PORT, () => {
  console.log(`Attend Kro API relay listening on :${PORT} (stateless, zero-db)`);
});

export default app;
