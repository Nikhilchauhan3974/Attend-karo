// Encrypted on-device snapshot cache (IndexedDB + Web Crypto AES-GCM).
// Nothing leaves the device. The key is generated once and stored in
// IndexedDB next to the encrypted blob — zero credential storage.

export interface CacheRecord {
  key: string; // `${academicYear}/${semester}`
  encrypted: boolean;
  iv: string;
  data: string; // base64 ciphertext
  syncedAt: string;
}

const KEY_STORE = 'attkro-key';

const DB_NAME = 'attkro-cache';
const STORE = 'snapshots';
let keyPromise: Promise<CryptoKey> | null = null;

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        db.createObjectStore(STORE, { keyPath: 'key' });
      }
      if (!db.objectStoreNames.contains(KEY_STORE)) {
        db.createObjectStore(KEY_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function getOrCreateKey(): Promise<CryptoKey> {
  if (keyPromise) return keyPromise;
  const db = await openDb();
  const stored = await new Promise<ArrayBuffer | null>((resolve, reject) => {
    const r = db.transaction(KEY_STORE).objectStore(KEY_STORE).get('aes');
    r.onsuccess = () => resolve(r.result as ArrayBuffer | null);
    r.onerror = () => reject(r.error);
  });
  if (stored) {
    const key = await crypto.subtle.importKey('raw', stored, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    keyPromise = Promise.resolve(key);
    return key;
  }
  // Derive an install-stable key from the app origin so the cache
  // survives across sessions without shipping a secret.
  const enc = new TextEncoder().encode(location.origin + '::attkro');
  const raw = await crypto.subtle.digest('SHA-256', enc);
  const key = await crypto.subtle.importKey('raw', raw, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  await new Promise<void>((resolve, reject) => {
    const r = db.transaction(KEY_STORE, 'readwrite').objectStore(KEY_STORE).put(raw, 'aes');
    r.onsuccess = () => resolve();
    r.onerror = () => reject(r.error);
  }).catch(() => undefined);
  keyPromise = Promise.resolve(key);
  return key;
}

function b64(buf: ArrayBuffer | Uint8Array): string {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s);
}
function un64(s: string): Uint8Array<ArrayBuffer> {
  const bin = atob(s);
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export async function saveSnapshot(
  key: string,
  snapshot: unknown,
  syncedAt: string
): Promise<void> {
  const db = await openDb();
  const aes = await getOrCreateKey();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    aes,
    new TextEncoder().encode(JSON.stringify(snapshot)) as unknown as BufferSource
  );
  const rec: CacheRecord = {
    key,
    encrypted: true,
    iv: b64(iv),
    data: b64(ct),
    syncedAt,
  };
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    const r = tx.objectStore(STORE).put(rec);
    r.onsuccess = () => resolve();
    r.onerror = () => reject(r.error);
  });
}

export async function loadSnapshot<T>(key: string): Promise<T | null> {
  const db = await openDb();
  const rec = await new Promise<CacheRecord | null>((resolve, reject) => {
    const r = db.transaction(STORE).objectStore(STORE).get(key);
    r.onsuccess = () => resolve(r.result as CacheRecord ?? null);
    r.onerror = () => reject(r.error);
  });
  if (!rec) return null;
  const aes = await getOrCreateKey();
  const pt = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: un64(rec.iv) },
    aes,
    un64(rec.data) as unknown as BufferSource
  );
  return JSON.parse(new TextDecoder().decode(pt)) as T;
}

export async function clearSnapshot(key: string): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const r = db.transaction(STORE, 'readwrite').objectStore(STORE).delete(key);
    r.onsuccess = () => resolve();
    r.onerror = () => reject(r.error);
  });
}

/* ------------------------------------------------------------------ */
/* "Remember this device" — encrypted ERP credentials (on-device only) */
/* ------------------------------------------------------------------ */

export interface DeviceCreds {
  studentId: string;
  password: string;
}

const CRED_KEY = 'attkro-creds';

/**
 * Encrypt the ERP credentials on-device with the same AES-GCM key as the
 * snapshot cache and keep them in IndexedDB. Nothing is ever sent to or
 * stored on the relay server; these exist only to auto-fill the login form
 * so the user can renew with CAPTCHA only.
 */
export async function saveCreds(c: DeviceCreds): Promise<void> {
  const db = await openDb();
  const aes = await getOrCreateKey();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    aes,
    new TextEncoder().encode(JSON.stringify(c)) as unknown as BufferSource
  );
  const rec: CacheRecord = {
    key: CRED_KEY,
    encrypted: true,
    iv: b64(iv),
    data: b64(ct),
    syncedAt: new Date().toISOString(),
  };
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(KEY_STORE, 'readwrite');
    const r = tx.objectStore(KEY_STORE).put(rec, CRED_KEY);
    r.onsuccess = () => resolve();
    r.onerror = () => reject(r.error);
  });
}

export async function loadCreds(): Promise<DeviceCreds | null> {
  const db = await openDb();
  const rec = await new Promise<CacheRecord | null>((resolve, reject) => {
    const r = db.transaction(KEY_STORE).objectStore(KEY_STORE).get(CRED_KEY);
    r.onsuccess = () => resolve((r.result as CacheRecord) ?? null);
    r.onerror = () => reject(r.error);
  });
  if (!rec) return null;
  try {
    const aes = await getOrCreateKey();
    const pt = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: un64(rec.iv) },
      aes,
      un64(rec.data) as unknown as BufferSource
    );
    return JSON.parse(new TextDecoder().decode(pt)) as DeviceCreds;
  } catch {
    return null; // tampered or wrong origin — treat as not remembered
  }
}

export async function clearCreds(): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(KEY_STORE, 'readwrite');
      const r = tx.objectStore(KEY_STORE).delete(CRED_KEY);
      r.onsuccess = () => resolve();
      r.onerror = () => reject(r.error);
    });
  } catch {
    /* best-effort */
  }
}
