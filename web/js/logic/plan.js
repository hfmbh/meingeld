// Zahlungsplan: Termine eines Vertrags in einem Zeitraum und ob sie bezahlt sind.
// Reine Rechenlogik (testbar).

import { interval } from './categories.js';
import { addDays, addMonths, daysBetween } from '../util.js';

/**
 * Termine im Zeitraum [from, to], gerechnet vom Anker (letzte reguläre Zahlung oder Vertragsbeginn).
 * Jeder Termin wird direkt vom Anker aus berechnet (kein Verschieben bei Monatsenden).
 */
export function dueDates({ anchor, intervalId, from, to, startDate = null, endDate = null, schedule = null }) {
  if (schedule?.length) return schedule.map((r) => r.date).filter((d) => d >= from && d <= to);
  if (!anchor) return [];
  const iv = interval(intervalId);
  const at = (k) => (iv.step.days ? addDays(anchor, k * iv.step.days) : addMonths(anchor, k * iv.step.months));
  const approxDays = iv.step.days || iv.step.months * 30.44;
  let k = Math.floor(daysBetween(anchor, from) / approxDays) - 1;
  const out = [];
  for (let guard = 0; guard < 200; guard++, k++) {
    const d = at(k);
    if (d > to) break;
    if (d < from) continue;
    if (startDate && d < startDate) continue;
    if (endDate && d > endDate) continue;
    out.push(d);
  }
  return out;
}

/** Wie weit eine Zahlung vom Termin abweichen darf */
export const tolerance = (intervalId) => (interval(intervalId).step.days ? 3 : 10);

/**
 * Termine mit Zahlungen verbinden: je Termin die nächstgelegene passende Zahlung (gleiches Vorzeichen,
 * innerhalb der Toleranz), jede Zahlung höchstens einmal.
 * @returns [{ date, payment|null }]
 */
export function matchDue(dates, payments, { tol = 10, sign = -1 } = {}) {
  const used = new Set();
  return dates.map((date) => {
    let best = null;
    for (const p of payments) {
      if (used.has(p.id) || Math.sign(p.amount) !== sign) continue;
      const diff = Math.abs(daysBetween(date, p.date));
      if (diff > tol) continue;
      if (!best || diff < best.diff) best = { p, diff };
    }
    if (best) used.add(best.p.id);
    return { date, payment: best?.p || null };
  });
}
