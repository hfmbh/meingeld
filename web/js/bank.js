// Bankverbindung über den eigenen Cloudflare-Worker (Enable Banking).
// Gespeichert wird nur lokal: Worker-Adresse, Zugangscode und die Sitzungen (welche Bankkonten zu welchem App-Konto gehören).

import { pickBalance, splitDuplicates, toRows } from './logic/bank.js';
import { importRows, newAccount, persist, setCurrentBalance, setSetting, setting, state, accountById } from './store.js';
import { addDays, today } from './util.js';

export const bankConfig = () => ({ url: setting('bankWorkerUrl', ''), token: setting('bankToken', '') });
export const bankConfigured = () => !!(bankConfig().url && bankConfig().token);
export const bankSessions = () => setting('bankSessions', []);
const saveSessions = (sessions) => setSetting('bankSessions', sessions);

/** Adresse, an die die Bank nach der Freigabe zurückleitet (muss in Enable Banking eingetragen sein) */
export const redirectUrl = () => new URL('./', location.href).href;

export function newToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export class BankError extends Error {}

async function call(method, path, body, config = bankConfig()) {
  if (!config.url || !config.token) throw new BankError('Die Bankverbindung ist noch nicht eingerichtet.');
  let response;
  try {
    response = await fetch(config.url.replace(/\/+$/, '') + path, {
      method,
      headers: { Authorization: `Bearer ${config.token}`, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new BankError('Der Worker ist nicht erreichbar. Stimmt die Adresse, und bist du online?');
  }
  const data = await response.json().catch(() => ({}));
  if (response.status === 401) throw new BankError('Der Zugangscode passt nicht zum Worker (APP_TOKEN).');
  if (!response.ok) {
    const detail = data.message || data.error || data.detail || (typeof data === 'string' ? data : '');
    throw new BankError(`Fehler ${response.status}${detail ? `: ${typeof detail === 'string' ? detail : JSON.stringify(detail)}` : ''}`);
  }
  return data;
}

/** Worker prüfen: erreichbar, eingerichtet, Zugangscode und Schlüssel passen */
export async function testWorker(config) {
  const base = config.url.replace(/\/+$/, '');
  let status;
  try {
    status = await (await fetch(`${base}/status`)).json();
  } catch {
    throw new BankError('Der Worker ist nicht erreichbar. Stimmt die Adresse?');
  }
  if (status.missing?.length) throw new BankError(`Im Worker fehlt noch: ${status.missing.join(', ')}`);
  const banks = await call('GET', '/aspsps?country=DE', null, config);
  return (banks.aspsps || []).length;
}

export async function listBanks(country = 'DE') {
  const data = await call('GET', `/aspsps?country=${country}`);
  return (data.aspsps || []).sort((a, b) => a.name.localeCompare(b.name, 'de'));
}

/** Freigabe bei der Bank starten: Weiterleitung zur Anmeldeseite der Bank */
export async function startAuthorization(aspsp) {
  const maxSeconds = aspsp.maximum_consent_validity || 180 * 86400;
  const validUntil = new Date(Date.now() + Math.min(maxSeconds, 180 * 86400) * 1000 - 3600 * 1000).toISOString();
  const stateId = newToken();
  setSetting('bankPending', { state: stateId, aspsp: { name: aspsp.name, country: aspsp.country }, createdAt: new Date().toISOString() });
  const data = await call('POST', '/auth', {
    access: { valid_until: validUntil },
    aspsp: { name: aspsp.name, country: aspsp.country },
    state: stateId,
    redirect_url: redirectUrl(),
    psu_type: 'personal',
  });
  if (!data.url) throw new BankError('Die Bank hat keine Anmeldeseite geliefert.');
  location.href = data.url;
}

/** Rückkehr von der Bank: ?code=…&state=… in der Adresse */
export function pendingRedirect() {
  const params = new URLSearchParams(location.search);
  const code = params.get('code');
  if (!code && !params.get('error')) return null;
  return { code, state: params.get('state'), error: params.get('error'), description: params.get('error_description') };
}

export function clearRedirect() {
  history.replaceState(null, '', location.pathname + location.hash);
}

/** Freigabe-Code gegen eine Sitzung tauschen und die Bankkonten merken */
export async function finishAuthorization(code) {
  const data = await call('POST', '/sessions', { code: code.trim() });
  const pending = setting('bankPending', null);
  const accounts = (data.accounts || []).map((a) => ({
    uid: a.uid,
    iban: a.account_id?.iban || null,
    name: a.name || a.product || a.details || a.account_id?.iban || 'Konto',
    currency: a.currency || 'EUR',
    accountId: null,
    lastSync: null,
  }));
  const session = {
    id: data.session_id,
    bank: data.aspsp?.name || pending?.aspsp?.name || 'Bank',
    validUntil: data.access?.valid_until || null,
    createdAt: new Date().toISOString(),
    accounts,
  };
  // Konten der App über die IBAN zuordnen
  for (const a of session.accounts) {
    const match = a.iban && state.accounts.find((x) => x.iban && x.iban.replace(/\s/g, '').toUpperCase() === a.iban.toUpperCase());
    if (match) a.accountId = match.id;
  }
  saveSessions([...bankSessions().filter((s) => s.id !== session.id), session]);
  setSetting('bankPending', null);
  return session;
}

export function linkAccount(sessionId, uid, accountId) {
  const sessions = bankSessions().map((s) => (s.id !== sessionId ? s : {
    ...s, accounts: s.accounts.map((a) => (a.uid === uid ? { ...a, accountId } : a)),
  }));
  saveSessions(sessions);
}

export async function removeSession(sessionId) {
  try { await call('DELETE', `/sessions/${sessionId}`); } catch { /* Sitzung evtl. schon abgelaufen */ }
  saveSessions(bankSessions().filter((s) => s.id !== sessionId));
}

async function fetchTransactions(uid, dateFrom) {
  const all = [];
  let continuation = null;
  for (let page = 0; page < 50; page++) {
    const query = new URLSearchParams({ date_from: dateFrom });
    if (continuation) query.set('continuation_key', continuation);
    const data = await call('GET', `/accounts/${uid}/transactions?${query}`);
    all.push(...(data.transactions || []));
    continuation = data.continuation_key;
    if (!continuation) break;
  }
  return all;
}

/**
 * Neue Buchungen aller verbundenen Konten abrufen.
 * Umsätze, die schon (z. B. per CSV) vorhanden sind, werden erkannt und nicht doppelt angelegt.
 */
export async function syncAll({ onProgress } = {}) {
  const sessions = bankSessions();
  const result = { added: 0, skipped: 0, accounts: 0, expired: [] };
  for (const session of sessions) {
    if (session.validUntil && session.validUntil < new Date().toISOString()) { result.expired.push(session.bank); continue; }
    for (const link of session.accounts) {
      if (!link.accountId) continue;
      let account = accountById(link.accountId);
      if (!account) continue;
      onProgress?.(`${session.bank}: ${account.name} …`);
      // Erster Abruf: so weit zurück wie möglich (die Bank liefert meist 90 Tage bis einige Jahre), danach mit Überlappung
      const from = link.lastSync ? addDays(link.lastSync, -10) : addDays(today(), -730);
      const rows = toRows(await fetchTransactions(link.uid, from));
      const existing = state.transactions.filter((t) => t.accountId === account.id);
      const { fresh, duplicates } = splitDuplicates(rows, existing, account.id);
      // Duplikate: Mandat/Gläubiger-ID aus der Bank ergänzen, falls der vorhandene Umsatz keine hat
      const enriched = duplicates.filter(([row, t]) => row.reference && !t.reference).map(([row, t]) => Object.assign(t, { reference: row.reference }));
      if (enriched.length) persist({ transactions: enriched });
      const imported = importRows(fresh, account, false);
      result.added += imported.added;
      result.skipped += imported.skipped + duplicates.length;
      result.accounts++;
      try {
        const balance = pickBalance((await call('GET', `/accounts/${link.uid}/balances`)).balances);
        account = accountById(link.accountId);
        if (balance !== null && account) setCurrentBalance(account, balance);
      } catch { /* Saldo ist optional */ }
      link.lastSync = today();
    }
  }
  saveSessions(sessions);
  setSetting('bankLastSync', new Date().toISOString());
  return result;
}

/** Neues App-Konto für ein Bankkonto anlegen */
export function createAccountFor(sessionId, link) {
  const account = newAccount({ name: link.name || 'Girokonto', kind: 'girokonto', iban: link.iban, currentBalance: 0 });
  linkAccount(sessionId, link.uid, account.id);
  return account;
}
