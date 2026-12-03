// Buchungen aus der Enable-Banking-API in das Import-Format der App umwandeln
// und mit bereits vorhandenen Umsätzen (z. B. aus einem CSV-Import) abgleichen.

import { CREDITOR_ID_RE, compact } from './invoice.js';
import { normalizedKey } from './detector.js';
import { collapseWhitespace, daysBetween, fnv1a, round2 } from '../util.js';

const text = (v) => (Array.isArray(v) ? v.filter(Boolean).join(' ') : v || '');

/** Mandatsreferenz und Gläubiger-ID aus Feldern oder dem Verwendungszweck (SEPA-Kennungen "MREF+", "CRED+") */
export function sepaReference(t, purpose) {
  const mandate = t.mandate_id || t.mandate_reference
    || /\bMREF\+\s*([A-Z0-9][A-Z0-9\-/.+]{2,})/i.exec(purpose)?.[1]
    || /Mandat(?:sreferenz|sref\.?|-?ref\.?)?\s*:?\s*([A-Z0-9][A-Z0-9\-/.]{3,})/i.exec(purpose)?.[1];
  const creditor = t.creditor_id || /\bCRED\+\s*([A-Z]{2}\d{2}[A-Z0-9]{3}\d{6,11})/i.exec(purpose)?.[1]
    || String(purpose).toUpperCase().match(CREDITOR_ID_RE)?.[0];
  return [mandate, creditor].filter(Boolean).join(' ') || null;
}

/** Dauerauftrag? ISO 20022 „STDO“, deutscher Geschäftsvorfallcode 117 oder Text „Dauerauftrag“ */
export function isStandingOrder(t, purpose = '') {
  const code = t.bank_transaction_code || {};
  const codes = [code.code, code.sub_code, code.proprietary, code.domain, code.family].filter(Boolean).join(' ');
  if (/\bSTDO\b/i.test(codes) || /(?:^|\D)117(?:\D|$)/.test(codes)) return true;
  return /dauerauftrag|standing\s*order/i.test([code.description, t.note, purpose].filter(Boolean).join(' '));
}

/** Eine Enable-Banking-Buchung -> Zeile wie beim CSV-Import (nur gebuchte Umsätze) */
export function toRow(t) {
  if (t.status && t.status !== 'BOOK') return null;
  const date = t.booking_date || t.value_date || t.transaction_date;
  const value = Number(t.transaction_amount?.amount);
  if (!date || !Number.isFinite(value)) return null;
  const debit = t.credit_debit_indicator === 'DBIT';
  const amount = round2(debit ? -Math.abs(value) : Math.abs(value));
  const party = debit ? t.creditor : t.debtor;
  const partyAccount = debit ? t.creditor_account : t.debtor_account;
  const purposeRaw = text(t.remittance_information) || t.note || t.bank_transaction_code?.description || null;
  const purpose = purposeRaw ? collapseWhitespace(purposeRaw) : null;
  const counterparty = party?.name ? collapseWhitespace(party.name) : null;
  const id = t.entry_reference || t.transaction_id
    || [date, amount.toFixed(2), (counterparty || '').toLowerCase(), (purpose || '').toLowerCase()].join('|');
  return {
    date, amount, counterparty, purpose,
    counterpartyIban: partyAccount?.iban?.replace(/\s/g, '') || null,
    reference: sepaReference(t, purpose || ''),
    standingOrder: isStandingOrder(t, purposeRaw || ''),
    key: `eb-${fnv1a(id)}`,
  };
}

/** Alle Buchungen umwandeln; gleiche Schlüssel (ohne Bank-Referenz) bekommen eine laufende Nummer */
export function toRows(transactions) {
  const seen = {};
  const rows = [];
  for (const t of transactions) {
    const row = toRow(t);
    if (!row) continue;
    const n = seen[row.key] || 0;
    seen[row.key] = n + 1;
    if (n) row.key = `${row.key}-${n}`;
    rows.push(row);
  }
  return rows;
}

const numbers = (s) => new Set((compact(s).match(/\d{6,}/g) || []));

/** Ist die Bankbuchung derselbe Umsatz wie ein vorhandener (z. B. aus dem CSV-Import)? */
export function samePayment(row, t) {
  if (Math.abs(row.amount - t.amount) > 0.005) return false;
  if (Math.abs(daysBetween(row.date, t.date)) > 3) return false;
  const a = normalizedKey(row.counterparty, row.purpose)?.split(' ')[0];
  const b = normalizedKey(t.counterparty, t.purpose)?.split(' ')[0];
  if (a && b && a === b) return true;
  if (row.counterpartyIban && t.counterpartyIban && row.counterpartyIban === t.counterpartyIban) return true;
  const n = numbers([row.purpose, row.reference].join(' '));
  for (const x of numbers([t.purpose, t.reference].join(' '))) if (n.has(x)) return true;
  // Ohne Namen/Text auf beiden Seiten reicht Betrag + Datum
  return !a && !b;
}

/**
 * Bankbuchungen gegen vorhandene Umsätze des Kontos abgleichen.
 * Gibt neue Zeilen und Paare [Zeile, vorhandener Umsatz] für Duplikate zurück (jeder Umsatz höchstens einmal).
 */
export function splitDuplicates(rows, existing, accountId) {
  const byId = new Set(existing.map((t) => t.id));
  const used = new Set();
  const fresh = [];
  const duplicates = [];
  for (const row of rows) {
    if (byId.has(`${accountId}:${row.key}`)) { fresh.push(row); continue; } // schon per Bank abgerufen: importRows überspringt
    const match = existing.find((t) => !used.has(t.id) && samePayment(row, t));
    if (match) { used.add(match.id); duplicates.push([row, match]); } else fresh.push(row);
  }
  return { fresh, duplicates };
}

/** Kontostand aus der Saldenliste: gebuchter Saldo bevorzugt */
export function pickBalance(balances = []) {
  const order = ['CLBD', 'ITBD', 'XPCD', 'CLAV', 'ITAV', 'OPBD'];
  const sorted = [...balances].sort((a, b) => {
    const ia = order.indexOf(a.balance_type);
    const ib = order.indexOf(b.balance_type);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
  });
  const value = Number(sorted[0]?.balance_amount?.amount);
  return Number.isFinite(value) ? round2(value) : null;
}
