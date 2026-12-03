// Erkennt wiederkehrende Zahlungen (Verträge, Abos, Miete …) in einer Liste von Umsätzen.
// Ausgaben werden nach Empfänger gruppiert; gleichmäßige Abstände (Woche … Jahr) und ähnliche Beträge (±20 %) = Vertrag.

import { INTERVALS, countsInStatistics } from './categories.js';
import { addDays, addMonths, daysBetween, today } from '../util.js';

const STOPWORDS = new Set(['gmbh', 'ag', 'se', 'co', 'kg', 'bv', 'ltd', 'inc', 'sagt', 'danke', 'end', 'to', 'ref']);

/** "NETFLIX INTERNATIONAL B.V. 123456" -> "netflix international b" */
export function normalizedKey(counterparty, purpose) {
  const source = (counterparty ? counterparty : purpose) || '';
  const folded = source.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  const words = folded.split(/[^\p{L}]+/u).filter((w) => w && !STOPWORDS.has(w));
  const key = words.slice(0, 3).join(' ');
  return key || null;
}

export function displayName(counterparty, purpose) {
  const raw = (counterparty ? counterparty : purpose) || 'Unbekannt';
  const cleaned = raw.replace(/\d/g, '').replace(/^[\s\p{P}]+|[\s\p{P}]+$/gu, '');
  const base = cleaned || raw;
  if (base === base.toUpperCase()) {
    return base.toLowerCase().replace(/(^|[\s\-./])(\p{L})/gu, (_, sep, ch) => sep + ch.toUpperCase());
  }
  return base;
}

export function median(values) {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 0 ? (s[mid - 1] + s[mid]) / 2 : s[mid];
}

export function step(iso, intervalDef) {
  return intervalDef.step.days ? addDays(iso, intervalDef.step.days) : addMonths(iso, intervalDef.step.months);
}

/**
 * @param payments [{id, date, amount, counterparty, purpose, category}]
 * @returns [{key, name, category, interval, lastAmount, lastDate, nextDate, paymentIds, monthlyCost, yearlyCost}]
 */
export function detect(payments, now = today()) {
  // Daueraufträge zählen auch als Umbuchung (z. B. Sparrate aufs Tagesgeld)
  const expenses = payments.filter((p) => p.amount < 0 && (countsInStatistics(p.category) || p.standingOrder));
  const groups = new Map();
  for (const p of expenses) {
    const key = normalizedKey(p.counterparty, p.purpose) || '';
    if (!key) continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(p);
  }

  const contracts = [];
  for (const [key, group] of groups) {
    if (group.length < 2) continue;
    const sorted = [...group].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    const distinct = [];
    for (const p of sorted) {
      if (distinct.length && distinct[distinct.length - 1].date === p.date) continue;
      distinct.push(p);
    }
    if (distinct.length < 2) continue;

    const gaps = [];
    for (let i = 1; i < distinct.length; i++) gaps.push(daysBetween(distinct[i - 1].date, distinct[i].date));
    const medianGap = median(gaps);
    const iv = INTERVALS.find((i) => medianGap >= i.days[0] && medianGap <= i.days[1]);
    // Dauerauftrag: von der Bank als wiederkehrend gekennzeichnet – zwei Ausführungen reichen
    const standingOrder = distinct.some((p) => p.standingOrder);
    if (!iv || distinct.length < (standingOrder ? 2 : iv.minimumOccurrences)) continue;

    const irregular = gaps.filter((g) => g < iv.days[0] || g > iv.days[1]).length;
    if (irregular > Math.max(0, Math.floor(gaps.length / 4))) continue;

    const amounts = distinct.map((p) => Math.abs(p.amount));
    const medianAmount = median(amounts);
    if (medianAmount <= 0) continue;
    const similar = amounts.filter((a) => Math.abs(a - medianAmount) / medianAmount <= 0.2).length;
    if (!standingOrder && similar / amounts.length < 0.75) continue;

    const last = distinct[distinct.length - 1];
    if (daysBetween(last.date, now) > iv.days[1] * 1.5) continue;

    let next = step(last.date, iv);
    let guard = 0;
    while (next < now && guard++ < 1000) next = step(next, iv);

    const lastAmount = Math.abs(last.amount);
    contracts.push({
      key,
      name: displayName(last.counterparty, last.purpose),
      standingOrder,
      counterpartyIban: last.counterpartyIban || null,
      counterparty: last.counterparty || null,
      purpose: last.purpose || null,
      accountId: last.accountId || null,
      lastId: last.id,
      category: last.category,
      interval: iv.id,
      lastAmount,
      lastDate: last.date,
      nextDate: next,
      paymentIds: sorted.map((p) => p.id),
      monthlyCost: lastAmount * iv.monthlyFactor,
      yearlyCost: lastAmount * iv.monthlyFactor * 12,
    });
  }
  return contracts.sort((a, b) => b.monthlyCost - a.monthlyCost);
}
