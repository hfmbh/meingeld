// App-Sperre mit Face ID / Touch ID (Passkey über WebAuthn, ohne Server).
// Die Einstellung liegt nur auf diesem Gerät (localStorage) – sie wandert nicht in Sicherungen.

const KEY = 'qc-lock';
let listeners = new Set();
let locked = false;
let hiddenAt = null;

const read = () => { try { return JSON.parse(localStorage.getItem(KEY)) || null; } catch { return null; } };
const write = (v) => { if (v) localStorage.setItem(KEY, JSON.stringify(v)); else localStorage.removeItem(KEY); };
const notify = () => listeners.forEach((fn) => fn(locked));
const random = (n) => crypto.getRandomValues(new Uint8Array(n));
const toB64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const fromB64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export const lockConfig = () => read();
export const lockEnabled = () => !!read()?.id;
export const isLocked = () => locked;
export function onLock(fn) { listeners.add(fn); return () => listeners.delete(fn); }

/** Kann dieses Gerät Face ID / Touch ID / Geräte-Code für Web-Apps? */
export async function lockSupported() {
  try {
    return !!window.PublicKeyCredential && await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
  } catch { return false; }
}

// Passkey anlegen (fragt Face ID bzw. Code ab)
async function createPasskey() {
  const cred = await navigator.credentials.create({
    publicKey: {
      rp: { name: 'QuantumCash', id: location.hostname },
      user: { id: random(16), name: 'QuantumCash-Sperre', displayName: 'QuantumCash-Sperre' },
      challenge: random(32),
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
      authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'preferred' },
      timeout: 60000,
      attestation: 'none',
    },
  });
  return toB64(cred.rawId);
}

/** Sperre einschalten – true bei Erfolg */
export async function enableLock(after = 60) {
  const id = await createPasskey();
  write({ id, after });
  return true;
}

export function setLockAfter(after) {
  const c = read();
  if (c) write({ ...c, after });
}

/** Mit Face ID prüfen – true, wenn erkannt */
export async function verify() {
  const c = read();
  if (!c?.id) return true;
  const res = await navigator.credentials.get({
    publicKey: {
      challenge: random(32),
      rpId: location.hostname,
      allowCredentials: [{ type: 'public-key', id: fromB64(c.id) }],
      userVerification: 'required',
      timeout: 60000,
    },
  });
  // Flag „User Verified“ (Bit 2 im authenticatorData) muss gesetzt sein
  const flags = new Uint8Array(res.response.authenticatorData)[32];
  return !!(flags & 0x04);
}

export async function unlock() {
  if (await verify()) { locked = false; notify(); return true; }
  return false;
}

/** Notausgang, falls der Passkey gelöscht wurde: neuen anlegen (fragt ebenfalls Face ID / Code ab) */
export async function resetPasskey() {
  const c = read() || {};
  const id = await createPasskey();
  write({ ...c, id });
  locked = false;
  notify();
}

/** Sperre ausschalten (vorher bestätigen) */
export async function disableLock() {
  if (!(await verify())) return false;
  write(null);
  locked = false;
  notify();
  return true;
}

export function lockNow() {
  if (lockEnabled() && !locked) { locked = true; notify(); }
}

/** Beim Start sperren und beim Zurückkehren aus dem Hintergrund nach Ablauf der Zeit */
export function initLock() {
  locked = lockEnabled();
  document.addEventListener('visibilitychange', () => {
    const c = read();
    if (!c?.id) return;
    if (document.visibilityState === 'hidden') {
      hiddenAt = Date.now();
      if (!c.after) lockNow(); // „Sofort“: schon beim Verlassen, damit die App-Vorschau nichts zeigt
    } else if (hiddenAt !== null && Date.now() - hiddenAt >= (c.after || 0) * 1000) {
      lockNow();
    }
  });
}
