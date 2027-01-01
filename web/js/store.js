// Datenhaltung: alles liegt im Browser (IndexedDB). Es gibt keinen Server.
// Bis auf Belegbilder wird alles beim Start in den Speicher geladen; Änderungen werden sofort gespeichert.

import { categorize } from './logic/categorizer.js';
import { normalizedKey } from './logic/detector.js';
import { bestContractForPayment, bestContractForReceipt, bestPaymentForReceipt, paymentMandate } from './logic/matcher.js';
import { CREDITOR_ID_RE, compact } from './logic/invoice.js';
import { evaluate } from './logic/terms.js';
import { category, interval } from './logic/categories.js';
import { addDays, daysBetween, round2, sum, today, uid } from './util.js';
import { step } from './logic/detector.js';
import { findDuplicates, sourceOf } from './logic/duplicates.js';
import { samePayment } from './logic/bank.js';
import { settingsAfterRestore, settingsForBackup } from './logic/backup.js';

const DB_NAME = 'meingeld';
const DB_VERSION = 1;
const STORES = ['accounts', 'transactions', 'rules', 'budgets', 'contracts', 'receipts', 'pages', 'settings'];
const KEYS = { accounts: 'id', transactions: 'id', rules: 'key', budgets: 'category', contracts: 'id', receipts: 'id', pages: 'id', settings: 'key' };

let db = null;

export const state = {
  accounts: [],
  transactions: [],
  rules: [],
  budgets: [],
  contracts: [],
  receipts: [],
  settings: {},
  ready: false,
};

// ---------- Beobachter ----------

const listeners = new Set();
let version = 0;
export const subscribe = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
export const getVersion = () => version;
function notify() {
  version++;
  for (const fn of listeners) fn(version);
}

// ---------- IndexedDB ----------

function openDB() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const d = request.result;
      for (const name of STORES) {
        if (!d.objectStoreNames.contains(name)) {
          const store = d.createObjectStore(name, { keyPath: KEYS[name] });
          if (name === 'pages') store.createIndex('receiptId', 'receiptId');
        }
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function tx(storeNames, mode, fn) {
  return new Promise((resolve, reject) => {
    const t = db.transaction(storeNames, mode);
    const result = fn(t);
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

const getAll = (name) => new Promise((resolve, reject) => {
  const r = db.transaction(name).objectStore(name).getAll();
  r.onsuccess = () => resolve(r.result);
  r.onerror = () => reject(r.error);
});

// Zähler für Datenänderungen (für die automatische Sicherung beim Schließen).
// Reine Anzeige-Einstellungen zählen nicht.
const VOLATILE_SETTINGS = new Set(['lastBackup', 'accountFilter', 'autoBackupBlocked', 'backupDirty', 'backupSlot']);
let revision = 0;
export const dataRevision = () => revision;
function bump(changes) {
  for (const [n, list] of Object.entries(changes)) {
    if (!list.length) continue;
    if (n !== 'settings' || list.some((x) => !VOLATILE_SETTINGS.has(typeof x === 'string' ? x : x.key))) {
      revision++;
      // Merken (auch über Neustarts), dass es Neues zu sichern gibt
      if (!state.settings.backupDirty) queueMicrotask(() => setSetting('backupDirty', true));
      return;
    }
  }
}

/** Objekte speichern (put). `changes` = { storeName: [obj, ...] } */
export function persist(changes) {
  const names = Object.keys(changes).filter((n) => changes[n].length);
  if (!names.length) return Promise.resolve();
  bump(changes);
  return tx(names, 'readwrite', (t) => {
    for (const n of names) for (const obj of changes[n]) t.objectStore(n).put(obj);
  }).catch((e) => console.error('Speichern fehlgeschlagen', e));
}

function remove(changes) {
  const names = Object.keys(changes).filter((n) => changes[n].length);
  if (!names.length) return Promise.resolve();
  bump(changes);
  return tx(names, 'readwrite', (t) => {
    for (const n of names) for (const key of changes[n]) t.objectStore(n).delete(key);
  }).catch((e) => console.error('Löschen fehlgeschlagen', e));
}

export async function init() {
  db = await openDB();
  for (const name of ['accounts', 'transactions', 'rules', 'budgets', 'contracts', 'receipts']) {
    state[name] = await getAll(name);
  }
  state.settings = Object.fromEntries((await getAll('settings')).map((s) => [s.key, s.value]));
  recategorizeUnknown();
  state.ready = true;
  // Browser bitten, die Daten nicht automatisch zu löschen
  try { if (navigator.storage?.persist) state.persisted = await navigator.storage.persist(); } catch { /* egal */ }
  notify();
}

// ---------- Lesen ----------

export const accountById = (id) => state.accounts.find((a) => a.id === id);
export const contractById = (id) => state.contracts.find((c) => c.id === id);
export const transactionById = (id) => state.transactions.find((t) => t.id === id);
export const receiptById = (id) => state.receipts.find((r) => r.id === id);

export const isIncluded = (t) => accountById(t.accountId)?.included !== false;
export const balance = (account) => account.openingBalance + sum(state.transactions.filter((t) => t.accountId === account.id).map((t) => t.amount));
/** Kontostand von heute: von Hand eingetragene Umsätze mit späterem Datum zählen erst an ihrem Tag (abgehakte sofort) */
/** Noch nicht eingegangen: von Hand eingetragen und nicht abgehakt (oder Datum in der Zukunft). Zählt erst, wenn abgehakt oder per CSV gekommen. */
export const isOpen = (t, now = today()) => !t.planned && (t.manual && t.open !== undefined ? t.open : t.date > now);
/** Kann abgehakt werden: von Hand eingetragen und als erwartet gemerkt */
export const checkable = (t, now = today()) => !t.planned && t.manual && (t.open !== undefined || t.date > now);
/** Erwarteten Umsatz abhaken (eingegangen) oder wieder öffnen */
export const setOpen = (t, open) => update('transactions', t, { open });
export const balanceToday = (account, now = today()) => balance(account) - sum(state.transactions.filter((t) => t.accountId === account.id && isOpen(t, now)).map((t) => t.amount));
export const transactionsOfContract = (id) => state.transactions.filter((t) => t.contractId === id).sort((a, b) => (a.date < b.date ? 1 : -1));
export const receiptsOfContract = (id) => state.receipts.filter((r) => r.contractId === id);
export const receiptsOfTransaction = (id) => state.receipts.filter((r) => r.transactionId === id);

export function pagesOf(receiptId) {
  return new Promise((resolve, reject) => {
    const r = db.transaction('pages').objectStore('pages').index('receiptId').getAll(receiptId);
    r.onsuccess = () => resolve(r.result.sort((a, b) => a.index - b.index));
    r.onerror = () => reject(r.error);
  });
}

export function setting(key, fallback = null) {
  return key in state.settings ? state.settings[key] : fallback;
}

export function setSetting(key, value) {
  state.settings[key] = value;
  persist({ settings: [{ key, value }] });
  notify();
}

// ---------- Verträge: berechnete Werte ----------

export const contractMonthly = (c) => c.amount * interval(c.interval).monthlyFactor;
export const contractTerms = (c) => evaluate(c);
export const contractActive = (c) => !c.endDate || c.endDate >= today();
export const isUtilityContract = (c) => c.category === 'nebenkosten' || !!c.utilityKind;
export const contractKeywords = (c) => String(c.keywords || '').split(',').map((s) => s.trim()).filter(Boolean);
export const contractMatchInfo = (c) => ({
  ...c, keywords: contractKeywords(c),
  // Rechnungs-/Bescheidnummern der zugeordneten Belege stehen oft im Verwendungszweck
  receiptNumbers: state.receipts.filter((r) => r.contractId === c.id && r.invoiceNumber).map((r) => r.invoiceNumber),
});

/** Datum der letzten regulären Zahlung (ähnlicher Betrag, nicht z. B. eine Nachzahlung), sonst Vertragsbeginn */
export function paymentBase(c) {
  const sign = category(c.category).income ? 1 : -1;
  const all = transactionsOfContract(c.id);
  const payments = all.filter((t) => Math.sign(t.amount) === sign).length ? all.filter((t) => Math.sign(t.amount) === sign) : all;
  const regular = payments.find((t) => c.amount > 0 && Math.abs(Math.abs(t.amount) - c.amount) / c.amount <= 0.15) || payments[0];
  return regular?.date || c.startDate || null;
}

export function nextPayment(c) {
  if (!contractActive(c)) return null;
  // Mit Tilgungsplan: nächster Termin laut Plan
  if (c.schedule?.length) return c.schedule.find((r) => r.date > today())?.date || null;
  const base = paymentBase(c);
  if (!base) return null;
  const iv = interval(c.interval);
  let next = step(base, iv);
  let guard = 0;
  while (next < today() && guard++ < 1000) next = step(next, iv);
  if (c.endDate && next > c.endDate) return null;
  return next;
}

/** Konto, von dem der Vertrag bezahlt wird: fest eingestellt, sonst das der letzten Zahlung */
export const contractAccountId = (c) => (c.accountId && accountById(c.accountId) ? c.accountId : transactionsOfContract(c.id)[0]?.accountId || null);

/** Betrag eines Termins mit Vorzeichen (Einnahme +, Ausgabe −) */
export function contractAmountOn(c, date) {
  const value = c.schedule?.length ? (c.schedule.find((r) => r.date === date)?.payment ?? c.amount) : c.amount;
  return round2(category(c.category).income ? Math.abs(value || 0) : -Math.abs(value || 0));
}

/** Termin als bezahlt abhaken: legt einen Umsatz an, der beim späteren Import durch den echten ersetzt wird */
export function markPaid(c, date, accountId) {
  const t = {
    id: `${accountId}:plan-${c.id}-${date}`, accountId, date, amount: contractAmountOn(c, date),
    counterparty: c.provider || c.name, counterpartyIban: c.iban || null, reference: null, purpose: `${c.name} · abgehakt`,
    category: c.category, categoryManual: true, manual: true, planned: true, note: null, contractId: c.id, contractManual: true,
  };
  save('transactions', t);
  return t;
}

/** Wiederkehrende Zahlung ohne Vertrag (z. B. Dauerauftrag) abhaken */
export function markPaidRecurring(d, date, accountId, amount) {
  const t = {
    id: `${accountId}:plan-${d.key.replace(/\s+/g, '_')}-${date}`, accountId, date, amount: round2(amount),
    counterparty: d.counterparty, counterpartyIban: d.counterpartyIban || null, reference: null, purpose: d.purpose,
    category: d.category, categoryManual: true, manual: true, planned: true, standingOrder: !!d.standingOrder, note: null,
    contractId: null, contractManual: false,
  };
  save('transactions', t);
  return t;
}

export const receiptMatchInfo = (r) => ({
  text: r.text || '', issuer: r.issuer, amount: r.amount, date: r.documentDate, dueDate: r.dueDate,
  invoiceNumber: r.invoiceNumber, contractNumber: r.contractNumber, customerNumber: r.customerNumber, iban: r.iban,
  mandateReference: r.mandateReference,
  loanTotal: r.loan?.total ?? null, loanInstallment: r.loan?.installment ?? null,
  category: r.category ?? null, utilityKind: r.utilityKind ?? null,
});

// ---------- Ändern ----------

const collection = { accounts: 'accounts', transactions: 'transactions', contracts: 'contracts', receipts: 'receipts', budgets: 'budgets', rules: 'rules' };

/** Objekt anlegen oder ersetzen (nach Schlüssel). */
export function save(name, obj, { silent = false } = {}) {
  const key = KEYS[name];
  const list = state[collection[name]];
  const index = list.findIndex((x) => x[key] === obj[key]);
  if (index >= 0) list[index] = obj; else list.push(obj);
  persist({ [name]: [obj] });
  if (!silent) notify();
  return obj;
}

export function saveMany(name, objs) {
  const key = KEYS[name];
  const list = state[collection[name]];
  const indexByKey = new Map(list.map((x, i) => [x[key], i]));
  for (const obj of objs) {
    const i = indexByKey.get(obj[key]);
    if (i !== undefined) list[i] = obj; else { indexByKey.set(obj[key], list.length); list.push(obj); }
  }
  persist({ [name]: objs });
  notify();
}

export function update(name, obj, patch) {
  Object.assign(obj, patch);
  return save(name, obj);
}

export async function deleteReceipt(receipt) {
  const pages = await pagesOf(receipt.id);
  state.receipts = state.receipts.filter((r) => r.id !== receipt.id);
  await remove({ receipts: [receipt.id], pages: pages.map((p) => p.id) });
  notify();
}

export function deleteContract(contract) {
  const changedTx = state.transactions.filter((t) => t.contractId === contract.id);
  for (const t of changedTx) { t.contractId = null; t.contractManual = false; }
  const changedReceipts = state.receipts.filter((r) => r.contractId === contract.id);
  for (const r of changedReceipts) r.contractId = null;
  state.contracts = state.contracts.filter((c) => c.id !== contract.id);
  persist({ transactions: changedTx, receipts: changedReceipts });
  remove({ contracts: [contract.id] });
  notify();
}

export function deleteTransaction(t) {
  const changedReceipts = state.receipts.filter((r) => r.transactionId === t.id);
  for (const r of changedReceipts) r.transactionId = null;
  state.transactions = state.transactions.filter((x) => x.id !== t.id);
  persist({ receipts: changedReceipts });
  remove({ transactions: [t.id] });
  notify();
}

export function deleteAccount(account) {
  const ids = new Set(state.transactions.filter((t) => t.accountId === account.id).map((t) => t.id));
  const changedReceipts = state.receipts.filter((r) => ids.has(r.transactionId));
  for (const r of changedReceipts) r.transactionId = null;
  state.transactions = state.transactions.filter((t) => !ids.has(t.id));
  state.accounts = state.accounts.filter((a) => a.id !== account.id);
  persist({ receipts: changedReceipts });
  remove({ transactions: [...ids], accounts: [account.id] });
  notify();
}

export function deleteBudget(budget) {
  state.budgets = state.budgets.filter((b) => b.category !== budget.category);
  remove({ budgets: [budget.category] });
  notify();
}

export async function deleteEverything() {
  await tx(STORES, 'readwrite', (t) => { for (const n of STORES) t.objectStore(n).clear(); });
  for (const n of ['accounts', 'transactions', 'rules', 'budgets', 'contracts', 'receipts']) state[n] = [];
  state.settings = {};
  notify();
}

// ---------- Konten & Umsätze ----------

export function newAccount({ name, kind, iban, currentBalance }) {
  return save('accounts', { id: uid(), name, kind, iban: iban || null, openingBalance: currentBalance || 0, included: true, createdAt: new Date().toISOString() });
}

export function setCurrentBalance(account, value) {
  const txSum = sum(state.transactions.filter((t) => t.accountId === account.id).map((t) => t.amount));
  update('accounts', account, { openingBalance: value - txSum });
}

export const learnedRules = () => Object.fromEntries(state.rules.map((r) => [r.key, r.category]));

export function saveTransaction(data, existing = null) {
  const t = existing || { id: uid(), manual: true, categoryManual: false, contractId: null, contractManual: false, note: null, counterpartyIban: null };
  Object.assign(t, data);
  save('transactions', t);
  autoAssign();
  return t;
}

/** CSV-Zeilen importieren; vorhandene (gleicher Inhalt) werden übersprungen. */
export function importRows(rows, account, keepBalance) {
  const existing = new Set(state.transactions.filter((t) => t.accountId === account.id).map((t) => t.id));
  const rules = learnedRules();
  const added = [];
  const enriched = [];
  let skipped = 0;
  // Abgehakte (vorgemerkte) Zahlungen: der echte Umsatz ersetzt sie
  const planned = state.transactions.filter((t) => t.accountId === account.id && (t.planned || isOpen(t)));
  const replaced = [];
  // Derselbe Umsatz schon aus einer anderen Quelle da (z. B. CSV und PDF-Kontoauszug oder Bankabruf)?
  const others = state.transactions.filter((t) => t.accountId === account.id && sourceOf(t));
  const matched = new Set();
  let duplicates = 0;
  for (const row of rows) {
    const id = `${account.id}:${row.key}`;
    if (!existing.has(id)) {
      const src = sourceOf({ id });
      const twin = others.find((t) => !matched.has(t.id) && sourceOf(t) !== src && samePayment(row, t));
      if (twin) { matched.add(twin.id); duplicates++; skipped++; continue; }
    }
    if (existing.has(id)) {
      skipped++;
      // Ältere Importe um Mandatsreferenz/Gläubiger-ID ergänzen
      const old = row.reference || row.standingOrder ? transactionById(id) : null;
      if (old && ((row.reference && !old.reference) || (row.standingOrder && !old.standingOrder))) {
        old.reference ||= row.reference || null;
        if (row.standingOrder) old.standingOrder = true;
        enriched.push(old);
      }
      continue;
    }
    const plan = planned.find((p) => !replaced.includes(p) && Math.abs(p.amount - row.amount) < 0.005 && Math.abs(daysBetween(p.date, row.date)) <= 7);
    if (plan) replaced.push(plan);
    added.push({
      ...(plan ? { contractId: plan.contractId, contractManual: true, replacedPlan: plan.id } : {}),
      id, accountId: account.id, date: row.date, amount: row.amount, counterparty: row.counterparty, counterpartyIban: row.counterpartyIban, reference: row.reference || null,
      purpose: row.purpose, standingOrder: !!row.standingOrder, category: row.category || categorize(row.counterparty, row.purpose, row.amount, rules), categoryManual: false, manual: false,
      note: null, contractId: plan?.contractId || null, contractManual: !!plan,
    });
  }
  if (replaced.length) {
    const ids = new Set(replaced.map((p) => p.id));
    // Belege vom abgehakten auf den echten Umsatz umhängen
    const changedReceipts = state.receipts.filter((r) => ids.has(r.transactionId));
    for (const r of changedReceipts) r.transactionId = added.find((t) => t.replacedPlan === r.transactionId)?.id || null;
    for (const t of added) delete t.replacedPlan;
    state.transactions = state.transactions.filter((t) => !ids.has(t.id));
    remove({ transactions: [...ids] });
    if (changedReceipts.length) persist({ receipts: changedReceipts });
  } else {
    for (const t of added) delete t.replacedPlan;
  }
  if (added.length) saveMany('transactions', added);
  if (enriched.length) persist({ transactions: enriched });
  // Ältere Umsätze nachgeladen? Dann soll der aktuelle Kontostand gleich bleiben.
  if (keepBalance && added.length) update('accounts', account, { openingBalance: account.openingBalance - sum(added.map((t) => t.amount)) + sum(replaced.map((t) => t.amount)) });
  const assigned = autoAssign();
  return { added: added.length - replaced.length, replaced: replaced.length, skipped, duplicates, assigned };
}

// ---------- Doppelte Umsätze ----------

export const duplicatePairs = () => findDuplicates(state.transactions, new Set(state.receipts.map((r) => r.transactionId).filter(Boolean)));

/** Doppelten Umsatz entfernen: Belege, Notiz und manuelle Angaben auf den bleibenden übertragen, Kontostand bleibt gleich */
export function mergeDuplicate({ keep, drop }) {
  const patch = {};
  if (!keep.note && drop.note) patch.note = drop.note;
  if (!keep.categoryManual && drop.categoryManual) Object.assign(patch, { category: drop.category, categoryManual: true });
  if (!keep.contractManual && drop.contractManual) Object.assign(patch, { contractId: drop.contractId, contractManual: true });
  if (!keep.plate && drop.plate) patch.plate = drop.plate;
  if (!keep.reference && drop.reference) patch.reference = drop.reference;
  if (!keep.counterpartyIban && drop.counterpartyIban) patch.counterpartyIban = drop.counterpartyIban;
  if (drop.standingOrder && !keep.standingOrder) patch.standingOrder = true;
  Object.assign(keep, patch);
  const receipts = state.receipts.filter((r) => r.transactionId === drop.id);
  for (const r of receipts) r.transactionId = keep.id;
  const account = state.accounts.find((a) => a.id === drop.accountId);
  if (account) { account.openingBalance += drop.amount; persist({ accounts: [account] }); }
  state.transactions = state.transactions.filter((t) => t.id !== drop.id);
  persist({ transactions: [keep], receipts });
  remove({ transactions: [drop.id] });
  notify();
}

/**
 * Umsätze, die noch unter „Sonstiges“ stehen und nicht von Hand eingeordnet wurden, mit der aktuellen
 * Erkennung neu einordnen (z. B. nach einem Update mit weiteren Geschäften). Andere Kategorien bleiben.
 */
export function recategorizeUnknown() {
  const rules = learnedRules();
  const changed = [];
  for (const t of state.transactions) {
    if (t.categoryManual || !['sonstiges', 'sonstigeEinnahmen'].includes(t.category)) continue;
    const c = categorize(t.counterparty, t.purpose, t.amount, rules);
    if (c !== t.category) { t.category = c; changed.push(t); }
  }
  if (changed.length) persist({ transactions: changed });
  return changed.length;
}

/** Kategorie für einen Empfänger merken und auf alle nicht manuell gesetzten Umsätze anwenden. */
export function rememberCategory(category, t) {
  const key = normalizedKey(t.counterparty, t.purpose);
  if (!key) return;
  save('rules', { key, category }, { silent: true });
  const changed = state.transactions.filter((x) => !x.categoryManual && normalizedKey(x.counterparty, x.purpose) === key);
  for (const x of changed) x.category = category;
  persist({ transactions: changed });
  notify();
}

// ---------- Automatische Zuordnung ----------

/**
 * Ordnet Umsätze ohne Vertrag passenden Verträgen zu und verknüpft Belege mit Vertrag und Umsatz.
 * Vom Nutzer gesetzte Zuordnungen werden nie überschrieben.
 */
export function autoAssign() {
  const contracts = state.contracts.map(contractMatchInfo);
  const changedTx = new Set();
  const changedReceipts = new Set();

  // Automatische Zuordnungen werden jedes Mal neu bewertet (z. B. wenn ein zweiter Vertrag beim selben Anbieter dazukommt).
  // Vom Nutzer gesetzte Zuordnungen (contractManual) bleiben unangetastet.
  const receiptLinked = new Map(state.receipts.filter((r) => r.transactionId && r.contractId).map((r) => [r.transactionId, r.contractId]));
  for (const t of state.transactions) {
    if (t.contractManual) continue;
    const m = contracts.length ? bestContractForPayment(t, contracts) : null;
    const next = m?.id || receiptLinked.get(t.id) || null;
    if ((t.contractId || null) !== next) { t.contractId = next; changedTx.add(t); }
  }
  if (learnMandates(contracts)) {
    if (changedTx.size) persist({ transactions: [...changedTx] });
    const again = autoAssign();
    return { transactions: again.transactions + changedTx.size, receipts: again.receipts };
  }
  for (const r of state.receipts) {
    if (r.assignmentManual) continue;
    const info = receiptMatchInfo(r);
    if (!r.contractId && contracts.length) {
      const m = bestContractForReceipt(info, contracts);
      if (m) { r.contractId = m.id; changedReceipts.add(r); }
    }
    if (!r.transactionId) {
      const contract = r.contractId ? contracts.find((c) => c.id === r.contractId) : null;
      const ids = new Set(r.contractId ? state.transactions.filter((t) => t.contractId === r.contractId).map((t) => t.id) : []);
      const m = bestPaymentForReceipt(info, state.transactions, contract, ids);
      if (m) { r.transactionId = m.id; changedReceipts.add(r); }
    }
    if (r.transactionId && r.contractId) {
      const t = transactionById(r.transactionId);
      if (t && !t.contractId && !t.contractManual) { t.contractId = r.contractId; changedTx.add(t); }
    }
  }
  if (changedTx.size || changedReceipts.size) {
    persist({ transactions: [...changedTx], receipts: [...changedReceipts] });
    notify();
  }
  return { transactions: changedTx.size, receipts: changedReceipts.size };
}

/**
 * Verträge ohne Mandatsreferenz übernehmen sie aus Lastschriften, in denen ihre Vertrags- oder Bescheidnummer steht.
 * Danach werden Lastschriften mit anderem Mandat (z. B. anderes Abrechnungskonto beim selben Versorger) nicht mehr zugeordnet.
 */
function learnMandates(contracts) {
  let learned = false;
  for (const info of contracts) {
    const c = contractById(info.id);
    if (!c || c.mandateReference) continue;
    const numbers = [info.contractNumber, ...(info.receiptNumbers || [])].map(compact).filter((n) => n.length >= 6);
    if (!numbers.length) continue;
    const t = state.transactions.find((x) => x.contractId === c.id && paymentMandate(x)
      && numbers.some((n) => compact([x.counterparty, x.purpose, x.reference].join(' ')).includes(n)));
    if (!t) continue;
    c.mandateReference = String(t.reference).replace(CREDITOR_ID_RE, ' ').trim();
    if (!c.creditorId) c.creditorId = String(t.reference).match(CREDITOR_ID_RE)?.[0] || null;
    info.mandateReference = c.mandateReference;
    info.creditorId = c.creditorId;
    persist({ contracts: [c] });
    learned = true;
  }
  return learned;
}

// ---------- Verträge ----------

/** Übernimmt die Mandatsreferenz/Gläubiger-ID aus von Hand zugeordneten Lastschriften in den Vertrag. */
function learnFromPayments(contract, payments) {
  if (contract.mandateReference) return;
  for (const t of payments) {
    const mandate = String(t.reference || '').replace(CREDITOR_ID_RE, ' ').trim();
    const creditor = String(t.reference || '').match(CREDITOR_ID_RE)?.[0];
    if (mandate) {
      contract.mandateReference = mandate;
      if (!contract.creditorId && creditor) contract.creditorId = creditor;
      persist({ contracts: [contract] });
      return;
    }
  }
}

/** Zahlung von Hand einem Vertrag zuordnen (oder mit null lösen). Lernt die Mandatsreferenz und ordnet danach neu zu. */
export function assignContractManually(t, contractId) {
  t.contractId = contractId;
  t.contractManual = true;
  persist({ transactions: [t] });
  const contract = contractId ? contractById(contractId) : null;
  if (contract) learnFromPayments(contract, [t]);
  autoAssign();
  notify();
}

export function saveContract(data, existing = null, paymentIds = []) {
  const c = existing || { id: uid(), createdAt: new Date().toISOString() };
  Object.assign(c, data);
  save('contracts', c);
  if (paymentIds.length) {
    const ids = new Set(paymentIds);
    // Vom Nutzer ausgewählte Zahlungen (Vorschlag übernommen / „Als Vertrag anlegen“) gelten als manuell zugeordnet
    const changed = state.transactions.filter((t) => ids.has(t.id) && !t.contractManual);
    for (const t of changed) { t.contractId = c.id; t.contractManual = true; }
    learnFromPayments(c, changed);
    persist({ transactions: changed });
  }
  autoAssign();
  notify();
  return c;
}

// ---------- Belege ----------

/** Dateien eines anderen Bereichs (z. B. Beleg einer Darlehensrate) speichern – landen mit in der Sicherung */
export function saveFiles(ownerId, blobs) {
  return persist({ pages: blobs.map((blob, index) => ({ id: uid(), receiptId: ownerId, index, blob, type: blob.type === 'application/pdf' ? 'pdf' : 'image' })) });
}

export async function deleteFiles(ownerId) {
  const pages = await pagesOf(ownerId);
  await remove({ pages: pages.map((p) => p.id) });
}

export async function saveReceipt(receipt, pageBlobs = []) {
  save('receipts', receipt, { silent: true });
  if (pageBlobs.length) {
    await persist({ pages: pageBlobs.map((blob, index) => ({ id: uid(), receiptId: receipt.id, index, blob, type: blob.type === 'application/pdf' ? 'pdf' : 'image' })) });
  }
  if (receipt.transactionId && receipt.contractId) {
    const t = transactionById(receipt.transactionId);
    if (t && !t.contractId) { t.contractId = receipt.contractId; persist({ transactions: [t] }); }
  }
  autoAssign();
  notify();
  return receipt;
}

// ---------- Backup ----------

const blobToDataURL = (blob) => new Promise((resolve) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result);
  reader.readAsDataURL(blob);
});

export async function exportBackup() {
  const pages = await getAll('pages');
  const data = {
    app: 'QuantumCash', format: 1, exportedAt: new Date().toISOString(),
    accounts: state.accounts, transactions: state.transactions, rules: state.rules, budgets: state.budgets,
    contracts: state.contracts, receipts: state.receipts,
    settings: settingsForBackup(state.settings),
    pages: await Promise.all(pages.map(async (p) => ({ id: p.id, receiptId: p.receiptId, index: p.index, type: p.type, data: await blobToDataURL(p.blob) }))),
  };
  return new Blob([JSON.stringify(data)], { type: 'application/json' });
}

export async function importBackup(text) {
  const data = JSON.parse(text);
  if (data.app !== 'QuantumCash' && data.app !== 'MeinGeld') throw new Error('Das ist keine QuantumCash-Sicherung.');
  const settings = settingsAfterRestore(data.settings || [], state.settings); // vor dem Löschen
  await deleteEverything();
  const pages = await Promise.all((data.pages || []).map(async (p) => ({
    id: p.id, receiptId: p.receiptId, index: p.index, type: p.type, blob: await (await fetch(p.data)).blob(),
  })));
  const changes = {
    accounts: data.accounts || [], transactions: data.transactions || [], rules: data.rules || [], budgets: data.budgets || [],
    contracts: data.contracts || [], receipts: data.receipts || [], settings, pages,
  };
  await persist(changes);
  for (const n of ['accounts', 'transactions', 'rules', 'budgets', 'contracts', 'receipts']) state[n] = changes[n];
  state.settings = Object.fromEntries(changes.settings.map((s) => [s.key, s.value]));
  setSetting('lastBackup', today());
  notify();
}

export function upcomingDeadlines(days = 60) {
  const now = today();
  const limit = addDays(now, days);
  return state.contracts
    .filter(contractActive)
    .map((c) => ({ contract: c, terms: contractTerms(c) }))
    .filter(({ terms }) => terms.cancelBy && terms.cancelBy >= addDays(now, -1) && terms.cancelBy <= limit)
    .sort((a, b) => (a.terms.cancelBy < b.terms.cancelBy ? -1 : 1));
}
