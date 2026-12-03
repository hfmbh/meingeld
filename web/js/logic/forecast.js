// Vorschau: kommende Zahlungen und voraussichtlicher Kontostand.
// Reine Rechenlogik ohne Speicherzugriff (testbar).

import { interval } from './categories.js';
import { detect, step } from './detector.js';
import { addDays, daysBetween, round2, sum } from '../util.js';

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
      for (const r of s.schedule) {
        if (r.date >= from && r.date <= to) out.push({ ...base, date: r.date, amount: -Math.abs(r.payment ?? s.amount) });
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

/** Komplette Vorschau für einen Zeitraum */
export function forecast({ balance, series, now, to, daily = 0 }) {
  const items = occurrences(series, now, to);
  const { points, end, min } = project({ balance, items, now, to, daily });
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
    const due = occurrences(series, now, until);
    freeUntilIncome = round2(balance + sum(due.map((o) => o.amount)) - daily * Math.max(0, daysBetween(now, until)));
  }
  return { items, points, end, min, income, fixed, variable, nextIncome, freeUntilIncome };
}
