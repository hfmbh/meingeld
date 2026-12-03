// MeinGeld – Bankverbindung über Enable Banking (Cloudflare Worker)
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

let cachedKey = null;
async function signingKey(pem) {
  if (cachedKey) return cachedKey;
  const body = pem.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  const der = Uint8Array.from(atob(body), (c) => c.charCodeAt(0));
  cachedKey = await crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  return cachedKey;
}

/** JWT für die Enable-Banking-API (RS256, 1 Stunde gültig) */
export async function makeJwt(env, now = Math.floor(Date.now() / 1000)) {
  const header = b64urlText(JSON.stringify({ typ: 'JWT', alg: 'RS256', kid: env.EB_APP_ID }));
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
      return json({ ok: !missing.length, missing }, 200, headers);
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
