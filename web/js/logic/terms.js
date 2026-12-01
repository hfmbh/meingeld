// Laufzeitende und Kündigungsfrist eines Vertrags.
//
// - Ab Vertragsbeginn gilt eine Mindestlaufzeit (z. B. 24 Monate).
// - Danach verlängert sich der Vertrag jeweils um renewalMonths (seit 2022 meist 1 Monat).
// - Gekündigt werden muss spätestens noticePeriodMonths vor dem Ende der laufenden Periode.
// - Ein festes endDate (befristet oder bereits gekündigt) hat Vorrang.
//
// Ergebnis: { status: 'running'|'anytime'|'ending'|'ended'|'unknown', periodEnd, cancelBy }

import { addDays, addMonths, daysBetween, today } from '../util.js';

export function evaluate({ startDate, minimumTermMonths = 0, renewalMonths = 1, noticePeriodMonths = 1, endDate }, now = today()) {
  if (endDate) {
    return endDate < now ? { status: 'ended', periodEnd: endDate } : { status: 'ending', periodEnd: endDate };
  }
  const notice = Math.max(0, noticePeriodMonths || 0);
  const minimum = minimumTermMonths || 0;
  const renewal = renewalMonths ?? 1;

  if (!startDate) {
    if (minimum === 0 && renewal > 0) return { status: 'anytime', periodEnd: addMonths(now, notice) };
    return { status: 'unknown' };
  }

  if (minimum <= 0) {
    if (renewal <= 1) {
      const base = startDate > now ? startDate : now;
      return { status: 'anytime', periodEnd: addMonths(base, notice) };
    }
    return rolling(addMonths(startDate, renewal), renewal, notice, now);
  }

  const firstEnd = addMonths(startDate, minimum);
  if (renewal <= 0) {
    const lastDay = addDays(firstEnd, -1);
    return lastDay < now ? { status: 'ended', periodEnd: lastDay } : { status: 'ending', periodEnd: lastDay };
  }
  return rolling(firstEnd, renewal, notice, now);
}

function rolling(firstEnd, renewal, notice, now) {
  let periodEnd = firstEnd;
  let cancelBy = addMonths(periodEnd, -notice);
  let guard = 0;
  while (cancelBy < now && guard++ < 1200) {
    periodEnd = addMonths(periodEnd, renewal);
    cancelBy = addMonths(periodEnd, -notice);
  }
  const lastDay = addDays(cancelBy, -1);
  // Nach der Mindestlaufzeit monatlich verlängert: praktisch jederzeit mit Frist kündbar
  if (renewal <= 1 && guard > 0) return { status: 'anytime', periodEnd: addDays(periodEnd, -1) };
  return { status: 'running', periodEnd: addDays(periodEnd, -1), cancelBy: lastDay > now ? lastDay : now };
}

/** Läuft die Kündigungsfrist in den nächsten `days` Tagen ab? */
export function deadlineSoon(result, days = 60, now = today()) {
  if (!result.cancelBy) return false;
  const diff = daysBetween(now, result.cancelBy);
  return diff >= -1 && diff <= days;
}
