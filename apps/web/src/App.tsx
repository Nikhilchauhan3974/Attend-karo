import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ACADEMIC_YEARS,
  AppSettings,
  ClassProjection,
  DEFAULT_SETTINGS,
  ErpSnapshot,
  leaveImpact,
  LtpsWeights,
  overallWeighted,
  SEMESTERS,
  simulateBunkRecovery,
  syncBadge,
  timetablesToIcs,
  weightsFor,
} from '@attend-kro/core';
import { fetchDemo, fetchErpCaptcha, fetchErpLogin, ErpCaptcha, loadCache, onExtensionSync } from './api';
import { clearCreds, loadCreds, saveCreds } from './storage';

function pctColor(pct: number, threshold: number): string {
  if (pct >= threshold) return 'text-emerald-400';
  if (pct >= threshold - 10) return 'text-amber-400';
  return 'text-rose-400';
}

/** Settings persistence — preferences survive reloads on-device. */
const SETTINGS_KEY = 'attkro-settings';

function loadSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const p = JSON.parse(raw) as Partial<AppSettings>;
    return {
      tutorialWeight: p.tutorialWeight === 0.5 ? 0.5 : 1,
      attendanceThreshold:
        typeof p.attendanceThreshold === 'number'
          ? Math.max(50, Math.min(100, p.attendanceThreshold))
          : DEFAULT_SETTINGS.attendanceThreshold,
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

function saveSettings(s: AppSettings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
  } catch {
    // Storage full / private mode — preferences just won't persist.
  }
}

export default function App() {
  const [connected, setConnected] = useState(false);
  const [demo, setDemo] = useState(true);
  const [year, setYear] = useState(ACADEMIC_YEARS[0]);
  const [sem, setSem] = useState<string>(SEMESTERS[0]);
  const [snap, setSnap] = useState<ErpSnapshot | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [tab, setTab] = useState<'dashboard' | 'timetable' | 'seating' | 'gpa' | 'settings'>('dashboard');
  const [settings, setSettingsState] = useState<AppSettings>(loadSettings);

  // Persist user preferences (T=100/50 toggle, threshold) across reloads.
  const setSettings = (s: AppSettings) => {
    setSettingsState(s);
    saveSettings(s);
  };
  const tick = useRef<number>(0);

  // Refresh the "Synced X mins ago" badge every 30s.
  useEffect(() => {
    const id = window.setInterval(() => {
      tick.current += 1;
    }, 30000);
    return () => window.clearInterval(id);
  }, []);

  const load = useCallback(
    async (y: string, s: string) => {
      setSyncing(true);
      try {
        if (demo) {
          setSnap(await fetchDemo(y, s));
          setConnected(true);
        } else {
          const cached = await loadCache(y, s);
          if (cached) {
            setSnap(cached);
            setConnected(true);
          }
        }
      } catch {
        // Offline: keep whatever snapshot we already have.
      } finally {
        setSyncing(false);
      }
    },
    [demo]
  );

  const enter = () => {
    void load(year, sem);
  };

  // Extension bridge: any parsed snapshot pushed by the MV3 extension.
  useEffect(() => {
    const off = onExtensionSync((extSnap) => {
      setSnap(extSnap);
      setConnected(true);
      setDemo(false);
    });
    return off;
  }, []);

  // Quick year/semester switcher (dashboard header). Demo mode reloads demo
  // data for the new term; live mode re-runs the stateless ERP login —
  // remembered credentials auto-fill it, so only a fresh CAPTCHA code is
  // needed (CAPTCHA-only renewal).
  const switchTerm = (y: string, s: string) => {
    setYear(y);
    setSem(s);
    if (demo) {
      void load(y, s);
    } else {
      setSnap(null);
      setConnected(false);
    }
  };

  // Direct ERP login result (stateless captcha relay).
  const onErpLogin = useCallback((s: ErpSnapshot) => {
    setSnap(s);
    setConnected(true);
    setDemo(false);
  }, []);

  const weights = useMemo(
    () => weightsFor(settings.tutorialWeight),
    [settings.tutorialWeight]
  );

  const overall = useMemo(
    () => (snap ? overallWeighted(snap.attendance, weights) : null),
    [snap, weights]
  );

  const nextUpcoming = useMemo(() => {
    if (!snap) return null;
    // Simple heuristic: a few upcoming classes of each type in the week.
    const upcoming: ClassProjection[] = [];
    const countFor = (type: 'L' | 'T' | 'P' | 'S'): number =>
      snap.timetable.filter((t) => t.type === type).length || 1;
    for (const type of ['L', 'T', 'P', 'S'] as const) {
      const n = countFor(type);
      upcoming.push({ type, attended: 0, conducted: n, weight: weights[type] });
    }
    return upcoming;
  }, [snap, weights]);

  const leave = useMemo(() => {
    if (!snap || !nextUpcoming) return null;
    return leaveImpact({
      courses: snap.attendance,
      upcoming: nextUpcoming,
      threshold: settings.attendanceThreshold,
      weights,
    });
  }, [snap, nextUpcoming, weights, settings.attendanceThreshold]);

  const downloadIcs = () => {
    if (!snap) return;
    const ics = timetablesToIcs(snap.timetable);
    const blob = new Blob([ics], { type: 'text/calendar' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `kl-timetable-${snap.academicYear}-${snap.semester}.ics`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (!connected || !snap) {
    return <SignIn
      demo={demo}
      setDemo={setDemo}
      year={year}
      setYear={setYear}
      sem={sem}
      setSem={setSem}
      onEnter={enter}
      onErpLogin={onErpLogin}
      syncing={syncing}
    />;
  }

  const badge = snap.syncedAt ? syncBadge(snap.syncedAt) : '';

  return (
    <div className="mx-auto flex min-h-screen max-w-5xl flex-col px-4 pb-10 pt-6">
      {/* Header */}
      <header className="mb-5 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          {snap.identity.avatarUrl ? (
            <img src={snap.identity.avatarUrl} alt="" className="h-10 w-10 rounded-full ring-2 ring-brand-500" />
          ) : (
            <div className="flex h-10 w-10 items-center justify-center rounded-full bg-brand-600 text-sm font-bold">
              {snap.identity.name?.[0] ?? '?'}
            </div>
          )}
          <div>
            <h1 className="text-lg font-bold leading-tight">Attend Kro</h1>
            <p className="text-xs text-slate-400">
              {snap.identity.universityId} · {snap.identity.name}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {/* Quick year/semester switcher */}
          <div className="flex items-center gap-1 rounded-xl bg-surface-card px-2 py-1 ring-1 ring-white/5">
            <select
              value={year}
              onChange={(e) => switchTerm(e.target.value, sem)}
              className="cursor-pointer rounded-lg bg-transparent px-1 py-0.5 text-xs font-semibold text-slate-300 outline-none"
              title="Academic Year"
            >
              {ACADEMIC_YEARS.map((y) => (
                <option key={y} value={y} className="bg-slate-900">{y}</option>
              ))}
            </select>
            <span className="text-slate-600">·</span>
            <select
              value={sem}
              onChange={(e) => switchTerm(year, e.target.value)}
              className="cursor-pointer rounded-lg bg-transparent px-1 py-0.5 text-xs font-semibold text-slate-300 outline-none"
              title="Semester"
            >
              {SEMESTERS.map((s) => (
                <option key={s} value={s} className="bg-slate-900">{s}</option>
              ))}
            </select>
          </div>
          <button
            className="text-xs text-slate-400 hover:text-slate-200"
            title="Sign out / switch semester or demo"
            onClick={() => {
              void clearCreds();
              setSnap(null);
              setConnected(false);
            }}
          >
            {badge || (syncing ? 'Syncing…' : 'Tap to Refresh')}
          </button>
        </div>
      </header>

      {/* Tabs */}
      <nav className="mb-5 flex gap-1 overflow-x-auto rounded-2xl bg-surface-card p-1 ring-1 ring-white/5">
        {([
          ['dashboard', 'Dashboard'],
          ['timetable', 'Timetable'],
          ['seating', 'Seating'],
          ['gpa', 'CGPA'],
          ['settings', 'Settings'],
        ] as const).map(([id, label]) => (
          <button
            key={id}
            onClick={() => setTab(id)}
            className={`flex-1 whitespace-nowrap rounded-xl px-3 py-2 text-sm font-semibold transition-colors ${
              tab === id ? 'bg-brand-600 text-white' : 'text-slate-300 hover:bg-white/5'
            }`}
          >
            {label}
          </button>
        ))}
      </nav>

      {tab === 'dashboard' && (
        <Dashboard
          snap={snap}
          overall={overall!}
          leave={leave}
          threshold={settings.attendanceThreshold}
          weights={weights}
        />
      )}
      {tab === 'timetable' && <TimetableView snap={snap} onDownloadIcs={downloadIcs} />}
      {tab === 'seating' && <SeatingView snap={snap} />}
      {tab === 'gpa' && <GpaView snap={snap} />}
      {tab === 'settings' && (
        <SettingsView
          settings={settings}
          setSettings={setSettings}
          year={year}
          sem={sem}
          demo={demo}
          onReload={() => void load(year, sem)}
          onDownloadIcs={downloadIcs}
        />
      )}
    </div>
  );
}

/* ---------------- sign-in ---------------- */

function SignIn(props: {
  demo: boolean;
  setDemo: (v: boolean) => void;
  year: string;
  setYear: (v: string) => void;
  sem: string;
  setSem: (v: string) => void;
  onEnter: () => void;
  onErpLogin: (snap: ErpSnapshot) => void;
  syncing: boolean;
}) {
  const { demo, setDemo, onEnter, onErpLogin, syncing } = props;

  // ---- direct ERP login state ----
  const [studentId, setStudentId] = useState('');
  const [password, setPassword] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [captcha, setCaptcha] = useState<ErpCaptcha | null>(null);
  const [captchaCode, setCaptchaCode] = useState('');
  const [captchaLoading, setCaptchaLoading] = useState(false);
  const [remember, setRemember] = useState(false);
  const [authorized, setAuthorized] = useState(false);
  const [loginError, setLoginError] = useState('');
  const [loggingIn, setLoggingIn] = useState(false);

  const loadCaptcha = useCallback(async () => {
    setCaptchaLoading(true);
    setLoginError('');
    try {
      setCaptcha(await fetchErpCaptcha());
      setCaptchaCode('');
    } catch (e) {
      setLoginError((e as Error).message);
    } finally {
      setCaptchaLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadCaptcha(); // fetch the CAPTCHA image up front
  }, [loadCaptcha]);

  // Restore "remember this device" credentials (encrypted on-device).
  useEffect(() => {
    void (async () => {
      const c = await loadCreds();
      if (c) {
        setStudentId(c.studentId);
        setPassword(c.password);
        setRemember(true);
      }
    })();
  }, []);

  const submitErp = async () => {
    if (!captcha) {
      setLoginError('CAPTCHA not loaded yet — tap "New code".');
      return;
    }
    setLoggingIn(true);
    setLoginError('');
    try {
      const snap = await fetchErpLogin(
        { sessionId: captcha.sessionId, studentId, password, captcha: captchaCode },
        props.year,
        props.sem
      );
      if (remember) await saveCreds({ studentId, password });
      onErpLogin(snap);
    } catch (e) {
      setLoginError((e as Error).message);
      if (captcha.captchaRequired) void loadCaptcha(); // fresh code after failure
    } finally {
      setLoggingIn(false);
    }
  };

  const captchaBlocksSubmit = Boolean(captcha?.captchaRequired && !captchaCode.trim());

  return (
    <div className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-4 py-8">
      <div className="mb-6 text-center">
        <h1 className="text-3xl font-extrabold tracking-tight">
          Attend <span className="text-brand-500">Kro</span>
        </h1>
        <p className="mt-2 text-sm text-slate-400">
          KL University ERP companion — attendance, timetable, seating rooms & CGPA in one offline-ready dashboard.
        </p>
      </div>

      {/* ── Sign in to KL ERP ── */}
      <div className="card space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-bold">Sign in to KL ERP</h2>
          <span className="text-[10px] uppercase tracking-wider text-slate-500">stateless relay · zero storage</span>
        </div>

        <label className="block text-xs font-semibold text-slate-400">
          Student ID
          <input
            className="input mt-1"
            placeholder="Your KL ERP university ID"
            value={studentId}
            onChange={(e) => setStudentId(e.target.value)}
            autoComplete="username"
          />
        </label>

        <label className="block text-xs font-semibold text-slate-400">
          ERP password
          <div className="relative mt-1">
            <input
              className="input w-full pr-14"
              type={showPw ? 'text' : 'password'}
              placeholder="••••••••"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
            />
            <button
              type="button"
              onClick={() => setShowPw((v) => !v)}
              aria-label={showPw ? 'Hide password' : 'Show password'}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-semibold text-slate-400 hover:text-slate-200"
            >
              {showPw ? 'hide' : 'show'}
            </button>
          </div>
        </label>

        {/* Academic Year / Semester — picked before login so all 5 ERP sections
            are fetched for the exact term requested. */}
        <div className="grid grid-cols-2 gap-3">
          <label className="text-xs font-semibold text-slate-400">
            Academic Year
            <select value={props.year} onChange={(e) => props.setYear(e.target.value)} className="input mt-1">
              {ACADEMIC_YEARS.map((y) => (
                <option key={y} value={y}>{y}</option>
              ))}
            </select>
          </label>
          <label className="text-xs font-semibold text-slate-400">
            Semester
            <select value={props.sem} onChange={(e) => props.setSem(e.target.value)} className="input mt-1">
              {SEMESTERS.map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
          </label>
        </div>

        {/* Security verification (CAPTCHA) */}
        <div>
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-400">Security verification</span>
            <button
              type="button"
              onClick={() => void loadCaptcha()}
              disabled={captchaLoading}
              className="text-xs font-semibold text-brand-500 hover:underline disabled:opacity-50"
            >
              {captchaLoading ? 'Fetching…' : 'New code ↻'}
            </button>
          </div>
          {captcha?.captchaDataUrl ? (
            <img
              src={captcha.captchaDataUrl}
              alt="ERP security code"
              className="mt-1 h-12 rounded-lg bg-white object-contain ring-1 ring-white/10"
            />
          ) : (
            <p className="mt-1 rounded-lg bg-white/5 px-3 py-2 text-[11px] text-slate-500">
              {captchaLoading
                ? 'Fetching CAPTCHA…'
                : 'No CAPTCHA image from the ERP relay — enter your details and sign in.'}
            </p>
          )}
          {captcha?.captchaRequired && (
            <input
              className="input mt-2"
              placeholder="Enter the code shown above"
              value={captchaCode}
              onChange={(e) => setCaptchaCode(e.target.value)}
            />
          )}
        </div>

        <label className="flex cursor-pointer items-start gap-2 text-xs text-slate-400">
          <input
            type="checkbox"
            checked={remember}
            onChange={(e) => setRemember(e.target.checked)}
            className="mt-0.5 accent-brand-600"
          />
          <span>Remember this device (store credentials encrypted in this browser for CAPTCHA-only renewal)</span>
        </label>
        <label className="flex cursor-pointer items-start gap-2 text-xs text-slate-400">
          <input
            type="checkbox"
            checked={authorized}
            onChange={(e) => setAuthorized(e.target.checked)}
            className="mt-0.5 accent-brand-600"
          />
          <span>I'm signing in to my own authorized ERP account.</span>
        </label>

        {loginError && (
          <p className="rounded-lg bg-rose-500/10 px-3 py-2 text-xs text-rose-300 ring-1 ring-rose-500/30">
            {loginError}
          </p>
        )}

        <button
          disabled={loggingIn || !authorized || !studentId.trim() || !password || captchaBlocksSubmit}
          onClick={() => void submitErp()}
          className="btn-primary w-full disabled:opacity-60"
        >
          {loggingIn ? 'Signing in & syncing…' : 'Sign in securely →'}
        </button>
        <p className="text-[10px] leading-relaxed text-slate-600">
          The password is relayed in-memory only — the server never stores or logs credentials.
        </p>
      </div>

      {/* ── Fallbacks: demo mode / extension sync ── */}
      <div className="card mt-4 space-y-3">
        <label className="flex cursor-pointer items-center justify-between text-sm font-semibold">
          Use Demo Mode (no login)
          <button
            role="switch"
            aria-checked={demo}
            onClick={() => setDemo(!demo)}
            className={`relative h-6 w-11 rounded-full transition-colors ${demo ? 'bg-brand-600' : 'bg-white/10'}`}
          >
            <span
              className={`absolute top-0.5 h-5 w-5 rounded-full bg-white transition-all ${demo ? 'left-[22px]' : 'left-0.5'}`}
            />
          </button>
        </label>
        {demo && (
          <>
            <div className="grid grid-cols-2 gap-3">
              <label className="text-xs font-semibold text-slate-400">
                Academic Year
                <select value={props.year} onChange={(e) => props.setYear(e.target.value)} className="input mt-1">
                  {ACADEMIC_YEARS.map((y) => (
                    <option key={y} value={y}>{y}</option>
                  ))}
                </select>
              </label>
              <label className="text-xs font-semibold text-slate-400">
                Semester
                <select value={props.sem} onChange={(e) => props.setSem(e.target.value)} className="input mt-1">
                  {SEMESTERS.map((s) => (
                    <option key={s} value={s}>{s}</option>
                  ))}
                </select>
              </label>
            </div>
            <button disabled={syncing} onClick={onEnter} className="btn-ghost w-full">
              {syncing ? 'Loading…' : 'Enter Dashboard (Demo)'}
            </button>
          </>
        )}
        <p className="text-[11px] leading-relaxed text-slate-500">
          Prefer no password entry?{' '}
          <a
            href="https://newerp.kluniversity.in"
            target="_blank"
            rel="noreferrer"
            className="text-brand-500 hover:underline"
          >
            Log in on the ERP and use Chrome Extension Sync
          </a>{' '}
          — it piggybacks on your session with zero password handling.
        </p>
      </div>
    </div>
  );
}

/* ---------------- dashboard ---------------- */

function Dashboard(props: {
  snap: ErpSnapshot;
  overall: { attended: number; conducted: number; percentage: number };
  leave: ReturnType<typeof leaveImpact> | null;
  threshold: number;
  weights: LtpsWeights;
}) {
  const { snap, overall, leave, threshold } = props;
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <div className="card md:col-span-2">
        <div className="flex items-end justify-between">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">Overall Attendance (weighted LTPS)</p>
            <p className={`text-4xl font-extrabold ${pctColor(overall.percentage, threshold)}`}>
              {overall.percentage}%
            </p>
          </div>
          <div className="text-right text-xs text-slate-400">
            <p>Target ≥ {threshold}%</p>
            <p>
              {Math.round(overall.attended)} / {Math.round(overall.conducted)} weighted classes
            </p>
          </div>
        </div>
        {leave && (
          <p className="mt-3 text-xs text-slate-400">
            Leave impact: after upcoming classes you sit at <b>{leave.afterLeavePct}%</b>
            {leave.thresholdOkAfterLeave ? ' (still above target ✓)' : ' (below target ⚠)'} · perfect return → {leave.perfectReturnPct}%
          </p>
        )}
      </div>

      {snap.attendance.map((c) => (
        <CourseCard key={c.courseCode} course={c} threshold={threshold} tutorialWeight={props.weights.T} />
      ))}
    </div>
  );
}

function CourseCard(props: { course: ErpSnapshot['attendance'][number]; threshold: number; tutorialWeight: number }) {
  const { course, threshold, tutorialWeight } = props;
  const [showSim, setShowSim] = useState(false);
  const sim = useMemo(
    () => simulateBunkRecovery({ course, threshold, upcomingCount: 4, upcomingType: 'L' }),
    [course, threshold]
  );
  const [tSim] = useMemo(
    () => [simulateBunkRecovery({ course, threshold, upcomingCount: 4, upcomingType: 'L', weights: { L: 1, T: tutorialWeight, P: 0.5, S: 0.25 } })],
    [course, threshold, tutorialWeight]
  );
  void tSim;
  const main = overallWeighted([course], { L: 1, T: tutorialWeight, P: 0.5, S: 0.25 });

  return (
    <div className="card">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate font-bold">{course.courseCode} · {course.courseName}</p>
          <p className="mt-1 text-xs text-slate-400">
            L {course.L.attended}/{course.L.conducted} · T {course.T.attended}/{course.T.conducted} · P {course.P.attended}/{course.P.conducted} · S {course.S.attended}/{course.S.conducted}
          </p>
        </div>
        <p className={`text-2xl font-extrabold ${pctColor(main.percentage, threshold)}`}>{main.percentage}%</p>
      </div>
      <button className="mt-2 text-xs font-semibold text-brand-500 hover:underline" onClick={() => setShowSim(!showSim)}>
        {showSim ? 'Hide simulator' : 'Bunk / recovery simulator'}
      </button>
      {showSim && sim && (
        <div className="mt-2 space-y-1 rounded-xl bg-white/5 p-3 text-xs text-slate-300">
          <p>Now: <b>{sim.currentPct}%</b></p>
          <p>4 upcoming lectures all attended → <b>{sim.allAttendedPct}%</b></p>
          <p>4 upcoming lectures all skipped → <b>{sim.allSkippedPct}%</b></p>
          <p>Safe skips: <b>{sim.safeSkips}</b> of 4 · {sim.needs === 'none' ? 'no action needed' : sim.needs === 'attend-some' ? `attend ${4 - sim.safeSkips} to stay safe` : 'cannot recover in this window'}</p>
        </div>
      )}
    </div>
  );
}

/* ---------------- timetable ---------------- */

const BADGE_COLORS: Record<string, string> = {
  L: 'bg-blue-500/20 text-blue-300',
  T: 'bg-violet-500/20 text-violet-300',
  P: 'bg-emerald-500/20 text-emerald-300',
  S: 'bg-amber-500/20 text-amber-300',
};

function TimetableView(props: { snap: ErpSnapshot; onDownloadIcs: () => void }) {
  const { snap, onDownloadIcs } = props;
  const byDay = new Map<string, typeof snap.timetable>();
  for (const e of snap.timetable) {
    const arr = byDay.get(e.day) ?? [];
    arr.push(e);
    byDay.set(e.day, arr);
  }
  return (
    <div className="space-y-4">
      <button onClick={onDownloadIcs} className="btn-ghost">
        ⬇ Export to Google Calendar (.ics)
      </button>
      {[...byDay.entries()].map(([day, entries]) => (
        <div key={day} className="card">
          <h3 className="mb-2 text-sm font-bold uppercase tracking-wider text-slate-400">{day}</h3>
          <div className="space-y-1">
            {entries.map((e, i) => (
              <div key={i} className="flex items-center gap-2 rounded-lg bg-white/5 px-3 py-2 text-sm">
                <span className="w-24 shrink-0 text-xs text-slate-400">{e.start}–{e.end}</span>
                <span className={`badge shrink-0 ${BADGE_COLORS[e.type]}`}>{e.type}</span>
                <span className="min-w-0 flex-1 truncate">
                  <b>{e.courseCode}</b> {e.courseName}
                </span>
                <span className="shrink-0 text-xs text-slate-400">{e.roomNo}</span>
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

/* ---------------- seating ---------------- */

function SeatingView(props: { snap: ErpSnapshot }) {
  const { snap } = props;
  return (
    <div className="space-y-3">
      {snap.seating.length === 0 && <p className="text-sm text-slate-400">No seating plans published yet.</p>}
      {snap.seating.map((s) => (
        <div key={s.refId} className="card flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="font-bold">{s.courseCode} <span className="text-xs font-normal text-slate-400">{s.examType} · {s.examSlot === 'am' ? 'Morning' : 'Afternoon'}</span></p>
            <p className="text-xs text-slate-400">{s.examDate} · Ref {s.refId}</p>
          </div>
          <div className="rounded-xl bg-brand-600/20 px-3 py-2 text-center">
            <p className="text-[10px] uppercase tracking-wider text-slate-400">Room</p>
            <p className="text-lg font-extrabold text-brand-500">{s.roomNo}</p>
          </div>
        </div>
      ))}
    </div>
  );
}

/* ---------------- gpa ---------------- */

function GpaView(props: { snap: ErpSnapshot }) {
  const { snap } = props;
  const c = snap.cgpa;
  return (
    <div className="grid gap-4 md:grid-cols-3">
      <div className="card text-center">
        <p className="text-xs uppercase tracking-wider text-slate-400">CGPA</p>
        <p className="text-4xl font-extrabold text-brand-500">{c.cgpa.toFixed(2)}</p>
        <p className="mt-1 text-xs text-slate-400">cumulative {c.cumulativeCredits} credits</p>
      </div>
      <div className="card grid grid-cols-2 gap-2 text-center">
        <div><p className="text-xl font-bold">{c.registeredCredits}</p><p className="text-[10px] uppercase text-slate-400">Registered</p></div>
        <div><p className="text-xl font-bold">{c.declaredCredits}</p><p className="text-[10px] uppercase text-slate-400">Declared</p></div>
        <div><p className="text-xl font-bold">{c.obtainedCredits}</p><p className="text-[10px] uppercase text-slate-400">Obtained</p></div>
        <div><p className="text-xl font-bold">{c.awaitingCredits}</p><p className="text-[10px] uppercase text-slate-400">Awaiting</p></div>
      </div>
      <div className="card md:col-span-3">
        <h3 className="mb-2 text-sm font-bold uppercase tracking-wider text-slate-400">Course Results</h3>
        <div className="max-h-72 space-y-1 overflow-y-auto">
          {snap.results.map((r) => (
            <div key={r.courseCode + r.regSem} className="flex items-center gap-2 rounded-lg bg-white/5 px-3 py-2 text-sm">
              <span className="w-20 shrink-0 font-mono text-xs">{r.courseCode}</span>
              <span className="min-w-0 flex-1 truncate">{r.courseName}</span>
              <span className="shrink-0 text-xs text-slate-400">{r.regSem} {r.regAcademicYear}</span>
              <span className={`badge shrink-0 ${r.gradePoint >= 9 ? 'bg-emerald-500/20 text-emerald-300' : r.gradePoint >= 7 ? 'bg-blue-500/20 text-blue-300' : 'bg-amber-500/20 text-amber-300'}`}>
                {r.grade} · {r.gradePoint}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/* ---------------- settings ---------------- */

function SettingsView(props: {
  settings: AppSettings;
  setSettings: (s: AppSettings) => void;
  year: string;
  sem: string;
  demo: boolean;
  onReload: () => void;
  onDownloadIcs: () => void;
}) {
  const { settings, setSettings, onDownloadIcs } = props;
  return (
    <div className="space-y-4">
      <div className="card space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <p className="text-sm font-bold">Tutorial (T) weight</p>
            <p className="text-xs text-slate-400">KL ERP default = 100% · KLAttendly mode = 50%</p>
          </div>
          <div className="flex rounded-xl bg-white/5 p-1">
            {([1, 0.5] as const).map((v) => (
              <button
                key={v}
                onClick={() => setSettings({ ...settings, tutorialWeight: v })}
                className={`rounded-lg px-3 py-1.5 text-xs font-bold ${settings.tutorialWeight === v ? 'bg-brand-600 text-white' : 'text-slate-300'}`}
              >
                {v === 1 ? '100% (KL)' : '50% (Attendly)'}
              </button>
            ))}
          </div>
        </div>
        <div className="flex items-center justify-between">
          <div>
            <p className="text-sm font-bold">Attendance target</p>
            <p className="text-xs text-slate-400">KL University minimum is 75%</p>
          </div>
          <input
            type="number"
            min={50}
            max={100}
            value={settings.attendanceThreshold}
            onChange={(e) => setSettings({ ...settings, attendanceThreshold: Math.max(50, Math.min(100, Number(e.target.value) || 75)) })}
            className="input w-24 text-center"
          />
        </div>
      </div>
      <div className="card space-y-3">
        <p className="text-sm font-bold">Offline & sync</p>
        <p className="text-xs text-slate-400">
          This app is offline-first: the last synced snapshot is encrypted on-device (Web Crypto) and cached in IndexedDB. The service worker keeps the whole dashboard available in low-signal lecture halls.
        </p>
        <button onClick={onDownloadIcs} className="btn-ghost w-full">Export current timetable (.ics)</button>
      </div>
    </div>
  );
}
