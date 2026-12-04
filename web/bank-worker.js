// QuantumCash – Bankverbindung über Enable Banking (Cloudflare Worker)
//
// Dieser Worker hält den privaten Schlüssel deiner Enable-Banking-Anwendung geheim und reicht
// nur die Anfragen weiter, die die App braucht. Er speichert nichts.
//
// Einstellungen im Worker (Settings → Variables and Secrets):
//   EB_APP_ID       Application ID aus dem Enable-Banking-Control-Panel (Typ: Text)
//   EB_PRIVATE_KEY  Inhalt der .pem-Datei, die beim Anlegen der Anwendung heruntergeladen wurde (Typ: Secret)
//   APP_TOKEN       Zugangscode aus der App (Konten → Bankverbindung → Einrichten) (Typ: Secret)
//   ALLOWED_ORIGIN  optional, z. B. https://hfmbh.github.io (Standard: jede Herkunft, der Zugangscode schützt)

const API = 'https://api.enablebanking.com';

// Nur diese Aufrufe werden weitergereicht
const ROUTES = [
  ['GET', /^\/aspsps$/],
  ['POST', /^\/auth$/],
  ['POST', /^\/sessions$/],
  ['GET', /^\/sessions\/[\w-]+$/],
  ['DELETE', /^\/sessions\/[\w-]+$/],
  ['GET', /^\/accounts\/[\w-]+\/(transactions|balances|details)$/],
];

const b64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const b64urlText = (text) => b64url(new TextEncoder().encode(text));

// DER-Länge und PKCS#1 ("BEGIN RSA PRIVATE KEY") -> PKCS#8, falls die Datei im älteren Format vorliegt
const derLength = (n) => (n < 128 ? [n] : n < 256 ? [0x81, n] : n < 65536 ? [0x82, n >> 8, n & 255] : [0x83, n >> 16, (n >> 8) & 255, n & 255]);
const der = (tag, bytes) => new Uint8Array([tag, ...derLength(bytes.length), ...bytes]);
function pkcs1ToPkcs8(pkcs1) {
  const algorithm = [0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01, 0x05, 0x00];
  return der(0x30, [0x02, 0x01, 0x00, ...algorithm, ...der(0x04, pkcs1)]);
}

const KEY_HINT = 'EB_PRIVATE_KEY ist keine gültige Schlüsseldatei. Bitte den Inhalt der .pem-Datei vollständig neu einfügen (von -----BEGIN bis -----END … KEY-----).';

/** Schlüssel aus dem .pem-Text lesen (verträgt fehlende/zusätzliche Zeilenumbrüche und "\n" als Text) */
export function readPem(pem) {
  const text = String(pem || '').replace(/\\n/g, '\n').trim();
  const match = /-----BEGIN ([A-Z ]*?)PRIVATE KEY-----([\s\S]*?)-----END [A-Z ]*?PRIVATE KEY-----/.exec(text);
  if (!match) throw new Error(KEY_HINT);
  const body = match[2].replace(/\s+/g, '');
  if (!body || !/^[A-Za-z0-9+/]+={0,2}$/.test(body)) throw new Error(KEY_HINT);
  if (/ENCRYPTED/.test(match[1])) throw new Error('EB_PRIVATE_KEY ist mit einem Passwort geschützt – bitte die unverschlüsselte .pem-Datei verwenden.');
  const bytes = Uint8Array.from(atob(body), (c) => c.charCodeAt(0));
  return /RSA/.test(match[1]) ? pkcs1ToPkcs8(bytes) : bytes;
}

let cached = { pem: null, key: null };
async function signingKey(pem) {
  if (cached.pem === pem) return cached.key;
  let key;
  try {
    key = await crypto.subtle.importKey('pkcs8', readPem(pem), { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  } catch (e) {
    throw new Error(e.message.startsWith('EB_PRIVATE_KEY') ? e.message : KEY_HINT);
  }
  cached = { pem, key };
  return key;
}

/** JWT für die Enable-Banking-API (RS256, 1 Stunde gültig) */
export async function makeJwt(env, now = Math.floor(Date.now() / 1000)) {
  const header = b64urlText(JSON.stringify({ typ: 'JWT', alg: 'RS256', kid: String(env.EB_APP_ID).trim() }));
  const payload = b64urlText(JSON.stringify({ iss: 'enablebanking.com', aud: 'api.enablebanking.com', iat: now, exp: now + 3600 }));
  const data = new TextEncoder().encode(`${header}.${payload}`);
  const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', await signingKey(env.EB_PRIVATE_KEY), data);
  return `${header}.${payload}.${b64url(signature)}`;
}

function cors(request, env) {
  const origin = request.headers.get('Origin') || '*';
  const allowed = env.ALLOWED_ORIGIN ? (origin === env.ALLOWED_ORIGIN ? origin : env.ALLOWED_ORIGIN) : origin;
  return {
    'Access-Control-Allow-Origin': allowed,
    'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

const json = (data, status, headers) => new Response(JSON.stringify(data), { status, headers: { ...headers, 'Content-Type': 'application/json' } });

/** Zeitkonstanter Vergleich des Zugangscodes */
function sameToken(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export default {
  async fetch(request, env) {
    const headers = cors(request, env);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });

    const url = new URL(request.url);
    if (url.pathname === '/' || url.pathname === '/status') {
      const missing = ['EB_APP_ID', 'EB_PRIVATE_KEY', 'APP_TOKEN'].filter((k) => !env[k]);
      let problem = null;
      if (env.EB_PRIVATE_KEY) await signingKey(env.EB_PRIVATE_KEY).catch((e) => { problem = e.message; });
      return json({ ok: !missing.length && !problem, missing, problem }, 200, headers);
    }
    const token = (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
    if (!sameToken(token, env.APP_TOKEN || '')) return json({ error: 'Zugangscode falsch' }, 401, headers);
    if (!ROUTES.some(([method, re]) => method === request.method && re.test(url.pathname))) {
      return json({ error: 'Nicht erlaubt' }, 404, headers);
    }
    try {
      const upstream = await fetch(API + url.pathname + url.search, {
        method: request.method,
        headers: { Authorization: `Bearer ${await makeJwt(env)}`, 'Content-Type': 'application/json' },
        body: request.method === 'POST' ? await request.text() : undefined,
      });
      return new Response(await upstream.text(), { status: upstream.status, headers: { ...headers, 'Content-Type': 'application/json' } });
    } catch (e) {
      return json({ error: `Worker-Fehler: ${e.message}` }, 502, headers);
    }
  },
};
