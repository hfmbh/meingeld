// Doppelte Umsätze: derselbe Umsatz aus zwei Quellen (Bankabruf, CSV, PDF-Kontoauszug).
// Reine Logik (testbar).

import { samePayment } from './bank.js';

/** Herkunft aus der ID ("konto:eb-…" Bank, "konto:pdf-…" PDF, sonst CSV/Datei; abgehakte/manuelle zählen nicht) */
export function sourceOf(t) {
  if (t.planned || t.manual) return null;
  const key = String(t.id).slice(String(t.id).indexOf(':') + 1);
  if (key.startsWith('eb-')) return 'bank';
  if (key.startsWith('pdf-')) return 'pdf';
  if (key.startsWith('plan-')) return null;
  return 'csv';
}

const PREFER = { bank: 3, csv: 2, pdf: 1 };

/** Schlüssel ohne laufende Nummer: gleiche Zeilen in einer Datei unterscheiden sich nur darin ("abc-0", "abc-1") */
const baseKey = (t) => String(t.id).slice(String(t.id).indexOf(':') + 1).replace(/-\d+$/, '');
const plain = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N}]/gu, '');

/** Gleicher Text (Verwendungszweck/Empfänger), auch wenn ein Export ihn kürzt oder anders zusammensetzt */
function sameText(a, b) {
  const pa = plain(a.purpose); const pb = plain(b.purpose);
  const ca = plain(a.counterparty); const cb = plain(b.counterparty);
  if (ca && cb && !(ca.startsWith(cb) || cb.startsWith(ca))) return false;
  if (!pa || !pb) return pa === pb || !!(ca && cb);
  return pa === pb || pa.includes(pb) || pb.includes(pa);
}

/**
 * Doppelt? Aus verschiedenen Quellen: gleicher Umsatz laut Bank-Abgleich.
 * Aus derselben Quelle (z. B. zwei unterschiedliche CSV-Exporte): nur bei anderem Schlüssel und gleichem Text –
 * gleiche Zeilen aus derselben Datei (zwei gleiche Einkäufe am selben Tag) bleiben.
 */
function isDuplicate(a, b) {
  if (sourceOf(a) !== sourceOf(b)) return samePayment(a, b);
  if (baseKey(a) === baseKey(b)) return false;
  return Math.abs(a.amount - b.amount) < 0.005 && samePayment(a, b) && sameText(a, b);
}

/** Welcher Umsatz bleibt: der mit Beleg/Notiz/manueller Zuordnung, sonst die genauere Quelle (Bank vor CSV vor PDF) */
export function keeperScore(t, hasReceipt = false) {
  return (hasReceipt ? 100 : 0) + (t.note ? 40 : 0) + (t.contractManual ? 30 : 0) + (t.categoryManual ? 20 : 0) + (t.plate ? 20 : 0)
    + (PREFER[sourceOf(t)] || 0);
}

/**
 * Paare doppelter Umsätze: gleiches Konto, verschiedene Quellen, gleicher Betrag, Datum ±3 Tage, gleicher Empfänger.
 * Jeder Umsatz höchstens in einem Paar. @returns [{ keep, drop }]
 */
export function findDuplicates(transactions, receiptTxIds = new Set()) {
  const byAccount = new Map();
  for (const t of transactions) {
    const src = sourceOf(t);
    if (!src) continue;
    if (!byAccount.has(t.accountId)) byAccount.set(t.accountId, []);
    byAccount.get(t.accountId).push(t);
  }
  const pairs = [];
  for (const list of byAccount.values()) {
    list.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    const used = new Set();
    for (let i = 0; i < list.length; i++) {
      const a = list[i];
      if (used.has(a.id)) continue;
      for (let j = i + 1; j < list.length; j++) {
        const b = list[j];
        if (daysApart(a, b) > 3) break;
        if (used.has(b.id) || !isDuplicate(a, b)) continue;
        const [keep, drop] = keeperScore(a, receiptTxIds.has(a.id)) >= keeperScore(b, receiptTxIds.has(b.id)) ? [a, b] : [b, a];
        pairs.push({ keep, drop });
        used.add(a.id); used.add(b.id);
        break;
      }
    }
  }
  // Derselbe Umsatz in zwei Konten (z. B. Datei versehentlich ins falsche Konto importiert):
  // gleiches Datum, gleicher Betrag und Text, Bankabruf/Datei. Welches Konto stimmt, entscheidet der Nutzer.
  const taken = new Set(pairs.flatMap((p) => [p.keep.id, p.drop.id]));
  const all = [...byAccount.values()].flat().filter((t) => !taken.has(t.id));
  const byDay = new Map();
  for (const t of all) {
    const k = `${t.date}|${t.amount.toFixed(2)}`;
    if (!byDay.has(k)) byDay.set(k, []);
    byDay.get(k).push(t);
  }
  for (const list of byDay.values()) {
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i]; const b = list[j];
        if (taken.has(a.id) || taken.has(b.id) || a.accountId === b.accountId) continue;
        if (!a.purpose || plain(a.purpose) !== plain(b.purpose) || !sameText(a, b)) continue;
        const [keep, drop] = keeperScore(a, receiptTxIds.has(a.id)) >= keeperScore(b, receiptTxIds.has(b.id)) ? [a, b] : [b, a];
        pairs.push({ keep, drop, crossAccount: true });
        taken.add(a.id); taken.add(b.id);
      }
    }
  }
  return pairs;
}

const daysApart = (a, b) => Math.round((Date.parse(b.date) - Date.parse(a.date)) / 86400000);
