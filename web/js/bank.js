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
/** Konten, deren Umsätze per Bankverbindung kommen */
export const bankLinkedAccountIds = () => new Set(bankSessions().flatMap((s) => s.accounts || []).map((a) => a.accountId).filter(Boolean));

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
  // 401 vom Worker selbst = falscher Zugangscode; 401/403 von der Bank-Schnittstelle = Freigabe abgelaufen oder nicht erlaubt
  if (response.status === 401 && data.error === 'Zugangscode falsch') throw new BankError('Der Zugangscode passt nicht zum Worker (APP_TOKEN).');
  if (response.status === 401 || response.status === 403) {
    const detail = data.message || data.error || '';
    if (/application/i.test(JSON.stringify(detail))) {
      throw new BankError(`Enable Banking kennt die Anwendung nicht – bitte EB_APP_ID im Worker prüfen (Application ID der Anwendung, zu der die .pem-Datei gehört). (${typeof detail === 'string' ? detail : JSON.stringify(detail)})`);
    }
    throw new BankError(`Die Bank hat den Zugriff abgelehnt – vermutlich ist die Freigabe abgelaufen. Bitte die Bank neu verbinden.${detail ? ` (${typeof detail === 'string' ? detail : JSON.stringify(detail)})` : ''}`);
  }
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
  if (status.problem) throw new BankError(status.problem);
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
  // Erneuerung: frühere Verbindung derselben Bank ersetzen, Zuordnung und Abrufstand übernehmen
  const previous = bankSessions().filter((s) => s.id !== session.id && s.bank === session.bank);
  const sameIban = (x, y) => x && y && x.replace(/\s/g, '').toUpperCase() === y.replace(/\s/g, '').toUpperCase();
  for (const a of session.accounts) {
    const old = previous.flatMap((s) => s.accounts).find((o) => o.accountId && (sameIban(o.iban, a.iban) || o.uid === a.uid));
    if (old && accountById(old.accountId)) { a.accountId = old.accountId; a.lastSync = old.lastSync; continue; }
    // sonst Konten der App über die IBAN zuordnen
    const match = state.accounts.find((x) => sameIban(x.iban, a.iban));
    if (match) a.accountId = match.id;
  }
  const replaced = new Set(previous.map((s) => s.id));
  saveSessions([...bankSessions().filter((s) => s.id !== session.id && !replaced.has(s.id)), session]);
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
/** Tage bis zum Ablauf der Freigabe (negativ = abgelaufen) */
export function daysLeft(session, now = new Date()) {
  if (!session.validUntil) return null;
  return Math.floor((new Date(session.validUntil) - now) / 86400000);
}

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
      // (Version 19: einmal komplett neu abrufen, um Daueraufträge bei älteren Umsätzen zu ergänzen)
      const full = !link.lastSync || (link.dataVersion || 0) < 19;
      const from = full ? addDays(today(), -730) : addDays(link.lastSync, -10);
      const rows = toRows(await fetchTransactions(link.uid, from));
      const existing = state.transactions.filter((t) => t.accountId === account.id);
      const { fresh, duplicates } = splitDuplicates(rows, existing, account.id);
      // Duplikate: Mandat/Gläubiger-ID aus der Bank ergänzen, falls der vorhandene Umsatz keine hat
      const enriched = duplicates.filter(([row, t]) => (row.reference && !t.reference) || (row.standingOrder && !t.standingOrder))
        .map(([row, t]) => Object.assign(t, { reference: t.reference || row.reference || null, standingOrder: t.standingOrder || !!row.standingOrder }));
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
      link.dataVersion = 19;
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
