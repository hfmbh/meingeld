// Vorschau: kommende Zahlungen und voraussichtlicher Kontostand.
// Reine Rechenlogik ohne Speicherzugriff (testbar).

import { interval } from './categories.js';
import { detect, step } from './detector.js';
import { addDays, addMonths, daysBetween, round2, startOfMonth, sum } from '../util.js';

/**
 * Wiederkehrende Einnahmen erkennen (z. B. Gehalt) – gleiche Erkennung wie bei Ausgaben,
 * nur mit umgekehrtem Vorzeichen.
 */
export function detectIncome(transactions, now) {
  const incomes = transactions.filter((t) => t.amount > 0).map((t) => ({ ...t, amount: -t.amount }));
  return detect(incomes, now);
}

/**
 * Alle Termine der Zahlungsreihen im Zeitraum [from, to].
 * series: [{ key, name, amount (mit Vorzeichen), interval, next, endDate?, schedule?: [{date, payment}], category, contractId?, source }]
 */
export function occurrences(series, from, to) {
  const out = [];
  for (const s of series) {
    const base = { key: s.key, name: s.name, category: s.category, contractId: s.contractId || null, source: s.source, interval: s.interval };
    if (s.schedule?.length) {
      // Vorzeichen aus der Reihe: Raten (Ausgaben) negativ, z. B. erwartetes Gehalt positiv
      for (const r of s.schedule) {
        if (r.date >= from && r.date <= to) out.push({ ...base, date: r.date, amount: Math.sign(s.amount || -1) * Math.abs(r.payment ?? s.amount) });
      }
      continue;
    }
    if (!s.next) continue;
    const iv = interval(s.interval);
    let date = s.next;
    for (let guard = 0; date <= to && guard < 600; guard++) {
      if (s.endDate && date > s.endDate) break;
      if (date >= from) out.push({ ...base, date, amount: s.amount });
      date = step(date, iv);
    }
  }
  return out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.amount - b.amount));
}

/**
 * Verlauf des Kontostands von heute bis `to`.
 * Heute schon gebuchte Umsätze stecken im Kontostand. `daily` = optionaler Abzug pro Tag (ab morgen).
 */
export function project({ balance, items, now, to, daily = 0 }) {
  const byDate = new Map();
  for (const o of items) byDate.set(o.date, (byDate.get(o.date) || 0) + o.amount);
  const points = [];
  let value = balance;
  for (let date = now, i = 0; date <= to && i < 800; date = addDays(date, 1), i++) {
    if (date > now) value -= daily;
    value += byDate.get(date) || 0;
    points.push({ date, balance: round2(value) });
  }
  const min = points.reduce((m, p) => (p.balance < m.balance ? p : m), points[0]);
  return { points, end: points[points.length - 1], min };
}

const monthEnd = (iso) => addDays(startOfMonth(addMonths(startOfMonth(iso), 1)), -1);

/**
 * Budget-Zeitraum zu einem Datum: von Gehalt bis Gehalt.
 * starts = sortierte Gehaltstage (YYYY-MM-DD). Vor dem ersten bzw. nach dem letzten bekannten Gehalt
 * wird monatlich weitergerechnet; ohne Gehaltstage gilt der Kalendermonat.
 * Ergebnis: { from, to } (beide einschließlich)
 */
export function periodAt(date, starts = []) {
  if (!starts?.length) return { from: startOfMonth(date), to: monthEnd(date) };
  let from = null;
  for (const s of starts) { if (s <= date) from = s; else break; }
  if (!from) {
    // vor dem ersten bekannten Gehalt: monatlich zurückrechnen
    let k = -1;
    while (addMonths(starts[0], k) > date) k--;
    from = addMonths(starts[0], k);
    return { from, to: addDays(k === -1 ? starts[0] : addMonths(starts[0], k + 1), -1) };
  }
  let next = starts.find((s) => s > from);
  if (!next) {
    // nach dem letzten bekannten Gehalt: monatlich weiterrechnen (vom letzten Gehalt aus, ohne Verschieben)
    const last = from;
    let k = 0;
    while (addMonths(last, k + 1) <= date) k++;
    from = addMonths(last, k);
    next = addMonths(last, k + 1);
  }
  return { from, to: addDays(next, -1) };
}

/**
 * Budgets als voll ausgeschöpft annehmen: Was im laufenden Zeitraum noch übrig ist (`remaining`),
 * wird gleichmäßig auf die restlichen Tage bis zum Ende des Zeitraums verteilt; in jedem weiteren Zeitraum
 * gilt das ganze Limit (`limit`), verteilt auf seine Tage. Zeitraum = Kalendermonat oder – mit `starts` – von Gehalt bis Gehalt.
 * Ergebnis: Tagesbeträge [{ date, amount }] (negativ), Summe bis Zeitraumende = Rest.
 */
export function budgetItems({ remaining = 0, limit = 0, now, to, starts = null }) {
  const period = (d) => periodAt(d, starts);
  const out = [];
  const first = period(now).to;
  if (remaining > 0) {
    const days = daysBetween(now, first);
    if (days <= 0) out.push({ date: now, amount: -remaining });
    else for (let d = addDays(now, 1); d <= first && d <= to; d = addDays(d, 1)) out.push({ date: d, amount: -remaining / days });
  }
  if (limit > 0) {
    for (let p = period(addDays(first, 1)), guard = 0; p.from <= to && guard < 30; p = period(addDays(p.to, 1)), guard++) {
      const days = daysBetween(p.from, p.to) + 1;
      for (let d = p.from; d <= p.to && d <= to; d = addDays(d, 1)) out.push({ date: d, amount: -limit / days });
    }
  }
  return out;
}

/** Komplette Vorschau für einen Zeitraum. `extra` = weitere Abzüge pro Tag (z. B. Budgets), nicht in der Liste */
export function forecast({ balance, series, now, to, daily = 0, extra = [] }) {
  const items = occurrences(series, now, to);
  const { points, end, min } = project({ balance, items: [...items, ...extra], now, to, daily });
  const budgets = round2(sum(extra.filter((o) => o.date <= to).map((o) => o.amount)));
  const days = Math.max(0, daysBetween(now, to));
  const income = round2(sum(items.filter((o) => o.amount > 0).map((o) => o.amount)));
  const fixed = round2(sum(items.filter((o) => o.amount < 0).map((o) => o.amount)));
  const variable = round2(-daily * days);

  // Bis zum nächsten Gehalt (bzw. der nächsten regelmäßigen Einnahme)
  const nextIncome = occurrences(series.filter((s) => s.amount > 0), addDays(now, 1), addDays(now, 62))[0] || null;
  let freeUntilIncome = null;
  if (nextIncome) {
    const before = addDays(nextIncome.date, -1);
    const until = before < now ? now : before;
    const due = [...occurrences(series, now, until), ...extra.filter((o) => o.date <= until)];
    freeUntilIncome = round2(balance + sum(due.map((o) => o.amount)) - daily * Math.max(0, daysBetween(now, until)));
  }
  return { items, points, end, min, income, fixed, variable, budgets, nextIncome, freeUntilIncome };
}
