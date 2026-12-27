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
import { JSDOM } from 'jsdom';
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
  ACADEMIC_YEARS,
  SEMESTERS,
} from '@attend-kro/core';

const PORT = Number(process.env.PORT ?? 4000);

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
app.use(
  cors({
    // Web + PWA + extension origins. Tighten in production via env.
    origin: (o, cb) => {
      const allowed = (process.env.CORS_ORIGINS as string | undefined)
        ?.split(',')
        .map((s) => s.trim());
      if (!allowed || allowed.length === 0 || !o) return cb(null, o);
      allowed.includes(o) ? cb(null, o) : cb(new Error('CORS blocked'));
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

app.listen(PORT, () => {
  console.log(`Attend Kro API relay listening on :${PORT} (stateless, zero-db)`);
});

export default app;
