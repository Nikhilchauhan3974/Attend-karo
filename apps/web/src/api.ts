// Data access layer: Demo Mode (default on sign-in), Extension Bridge,
// and the stateless apps/api relay (web/app mode). Credentials, when used,
// live in memory for the login handshake only — never persisted.
import {
  ACADEMIC_YEARS,
  demoSnapshot,
  ERP_ROUTES,
  SEMESTERS,
  ErpSnapshot,
} from '@attend-kro/core';
import { loadSnapshot, saveSnapshot } from './storage';

export type ConnectionMode = 'demo' | 'extension' | 'relay';

export interface ApiConfig {
  relayBase?: string; // default: same-origin /api or VITE_API_BASE
}

const relayBase =
  (import.meta.env.VITE_API_BASE as string | undefined) ??
  (location.origin + '/api');

/**
 * Extension bridge: the MV3 content script posts parsed pages into the web
 * app via `chrome.storage.local` (in extension mode the dashboard runs
 * inside the popup) or BroadcastChannel / CustomEvent when the web tab is
 * open. Zero password handling — the browser session does the auth.
 */
export function onExtensionSync(handler: (snap: ErpSnapshot) => void): () => void {
  const channel = new BroadcastChannel('attkro-extension');
  const onMsg = (e: MessageEvent) => {
    const s = e.data?.snapshot as ErpSnapshot | undefined;
    if (s?.identity) handler(s);
  };
  channel.addEventListener('message', onMsg);
  const onCustom = (e: Event) => handler((e as CustomEvent).detail as ErpSnapshot);
  window.addEventListener('attkro-extension-sync', onCustom);
  return () => {
    channel.removeEventListener('message', onMsg);
    channel.close();
    window.removeEventListener('attkro-extension-sync', onCustom);
  };
}

export async function fetchDemo(year: string, sem: string): Promise<ErpSnapshot> {
  const snap = demoSnapshot(year, sem);
  // Demo mode also caches so "offline-first" behavior is demonstrable.
  await saveSnapshot(`${year}/${sem}`, snap, snap.syncedAt);
  return snap;
}

export async function fetchViaRelay(
  year: string,
  sem: string,
  credentials: { universityId: string; password: string }
): Promise<ErpSnapshot> {
  // In-memory handshake: credentials are sent to the relay once and never
  // stored. The relay itself keeps zero state (no DB, no credential log).
  const res = await fetch(`${relayBase}/sync`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      academicYear: year,
      semester: sem,
      credentials,
      relayBase: undefined,
    }),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error || `Relay sync failed (${res.status})`);
  }
  const snap = (await res.json()) as ErpSnapshot;
  await saveSnapshot(`${year}/${sem}`, snap, snap.syncedAt);
  return snap;
}

export async function loadCache(year: string, sem: string): Promise<ErpSnapshot | null> {
  return loadSnapshot<ErpSnapshot>(`${year}/${sem}`);
}

export interface ErpCaptcha {
  sessionId: string;
  captchaDataUrl: string; // '' when the ERP login form has no captcha
  captchaRequired: boolean;
}

/**
 * Step 1 of the direct-login flow: fetch the ERP login page through the
 * stateless relay, which hands back a short-lived session id + CAPTCHA
 * image. No credentials are involved yet, and the relay stores nothing.
 */
export async function fetchErpCaptcha(): Promise<ErpCaptcha> {
  const res = await fetch(`${relayBase}/erp/captcha`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error || `CAPTCHA fetch failed (${res.status})`);
  }
  return (await res.json()) as ErpCaptcha;
}

/**
 * Step 2: complete the login handshake. The password is sent to the relay
 * once, used in-memory for the handshake only, and immediately discarded
 * by the server. On success the relay returns the fully parsed snapshot.
 */
export async function fetchErpLogin(
  args: {
    sessionId: string;
    studentId: string;
    password: string;
    captcha?: string;
  },
  year: string,
  sem: string
): Promise<ErpSnapshot> {
  const res = await fetch(`${relayBase}/erp/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      sessionId: args.sessionId,
      studentId: args.studentId,
      password: args.password,
      captcha: args.captcha || undefined,
      academicYear: year,
      semester: sem,
    }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(body.error || `ERP login failed (${res.status})`);
  }
  const snap = body as ErpSnapshot;
  await saveSnapshot(`${year}/${sem}`, snap, snap.syncedAt);
  return snap;
}

export { ACADEMIC_YEARS, SEMESTERS, ERP_ROUTES };
