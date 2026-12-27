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
import { fetchDemo, fetchViaRelay, loadCache, onExtensionSync } from './api';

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
  const [relay, setRelay] = useState({ universityId: '', password: '' });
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
        const cached = await loadCache(y, s);
        if (cached) {
          setSnap(cached);
          setConnected(true);
        }
        const live = demo
          ? await fetchDemo(y, s)
          : await fetchViaRelay(y, s, relay);
        setSnap(live);
        setConnected(true);
      } catch {
        // Offline / relay down: keep the cached snapshot.
      } finally {
        setSyncing(false);
      }
    },
    [demo, relay]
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
      relay={relay}
      setRelay={setRelay}
      year={year}
      setYear={setYear}
      sem={sem}
      setSem={setSem}
      onEnter={enter}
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
              {snap.identity.universityId} · {snap.identity.name} · {snap.academicYear} · {snap.semester}
            </p>
          </div>
        </div>
        <button className="text-xs text-slate-400 hover:text-slate-200" onClick={() => setConnected(false)} title="Switch semester / demo">
          {badge || (syncing ? 'Syncing…' : 'Tap to Refresh')}
        </button>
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
  relay: { universityId: string; password: string };
  setRelay: (v: { universityId: string; password: string }) => void;
  year: string;
  setYear: (v: string) => void;
  sem: string;
  setSem: (v: string) => void;
  onEnter: () => void;
  syncing: boolean;
}) {
  const { demo, setDemo, relay, setRelay } = props;
  return (
    <div className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-4">
      <div className="mb-6 text-center">
        <h1 className="text-3xl font-extrabold tracking-tight">
          Attend <span className="text-brand-500">Kro</span>
        </h1>
        <p className="mt-2 text-sm text-slate-400">
          KL University ERP companion — attendance, timetable, seating rooms & CGPA in one offline-ready dashboard.
        </p>
      </div>
      <div className="card space-y-4">
        <label className="flex cursor-pointer items-center justify-between text-sm font-semibold">
          Demo Mode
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
        {demo ? (
          <p className="text-xs text-slate-400">
            Explore with a realistic KL dataset — no login required.
          </p>
        ) : (
          <div className="space-y-2">
            <p className="text-xs text-slate-400">
              Connect through the stateless API relay. Your credentials are used in-memory for this handshake only — the server stores nothing.
            </p>
            <input
              className="input"
              placeholder="University ID / ERP user"
              value={relay.universityId}
              onChange={(e) => setRelay({ ...relay, universityId: e.target.value })}
            />
            <input
              className="input"
              type="password"
              placeholder="ERP password (memory-only, never stored)"
              value={relay.password}
              onChange={(e) => setRelay({ ...relay, password: e.target.value })}
            />
            <p className="text-[11px] text-slate-500">
              Prefer no password entry? Use the browser extension — it piggybacks on your logged-in ERP tab.
            </p>
          </div>
        )}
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
        <button
          disabled={props.syncing || (!demo && !relay.universityId)}
          onClick={props.onEnter}
          className="btn-primary w-full disabled:opacity-60"
        >
          {props.syncing ? 'Syncing…' : demo ? 'Enter Dashboard (Demo)' : 'Connect & Enter Dashboard'}
        </button>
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
