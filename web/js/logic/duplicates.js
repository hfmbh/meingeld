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
        if (used.has(b.id) || sourceOf(a) === sourceOf(b) || !samePayment(a, b)) continue;
        const [keep, drop] = keeperScore(a, receiptTxIds.has(a.id)) >= keeperScore(b, receiptTxIds.has(b.id)) ? [a, b] : [b, a];
        pairs.push({ keep, drop });
        used.add(a.id); used.add(b.id);
        break;
      }
    }
  }
  return pairs;
}

const daysApart = (a, b) => Math.round((Date.parse(b.date) - Date.parse(a.date)) / 86400000);
