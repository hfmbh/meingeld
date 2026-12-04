// Umbuchung mit dem Gehalt: Wie viel muss am Gehaltstag aufs Ausgabenkonto (z. B. KT Bank),
// damit dort bis zum nächsten Gehalt alle Abbuchungen gedeckt sind?
// Reine Rechenlogik ohne Speicherzugriff (testbar).

import { round2 } from '../util.js';

/**
 * balance: heutiger Stand des Zielkontos
 * flows:   erwartete Bewegungen des Zielkontos ab heute [{ date, amount }] (ohne die Umbuchung selbst)
 * paydays: Gehaltstermine [{ date, end, booked? }] – end = nächster Gehaltstag (exklusiv),
 *          booked = schon überwiesener Betrag (steckt bereits im Stand)
 * buffer:  Betrag, der nie unterschritten werden soll; roundTo: aufrunden auf (z. B. 10 €)
 * Ergebnis je Gehaltstag: { date, amount, booked, lowest } – lowest = tiefster Stand ohne neue Umbuchung
 */
export function coverPlan({ balance, flows, now, paydays, buffer = 0, roundTo = 1 }) {
  const list = [...flows].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const step = roundTo > 0 ? roundTo : 1;
  let b = balance;
  let i = 0;
  const out = [];
  for (const p of [...paydays].sort((x, y) => (x.date < y.date ? -1 : 1))) {
    const start = p.date > now ? p.date : now;
    while (i < list.length && list[i].date < start) b += list[i++].amount;
    let run = b;
    let lowest = b;
    for (let j = i; j < list.length && list[j].date < p.end; j++) {
      run += list[j].amount;
      if (run < lowest) lowest = run;
    }
    if (p.booked) {
      out.push({ date: p.date, amount: round2(p.booked), booked: true, lowest: round2(lowest) });
      continue;
    }
    const need = buffer - lowest;
    const amount = need > 0.005 ? Math.ceil(round2(need / step) - 1e-9) * step : 0;
    b += amount;
    out.push({ date: p.date, amount: round2(amount), booked: false, lowest: round2(lowest) });
  }
  return out;
}
