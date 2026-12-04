// Umbuchung mit dem Gehalt – nur erfundene Beispieldaten
import test from 'node:test';
import assert from 'node:assert/strict';
import { coverPlan } from '../web/js/logic/cover.js';

test('Umbuchung deckt Abbuchungen bis zum nächsten Gehalt', () => {
  const flows = [
    { date: '2026-12-01', amount: -900 }, // Miete vor dem Gehalt
    { date: '2026-12-02', amount: -100 },
    { date: '2026-12-15', amount: -300 },
    { date: '2027-01-01', amount: -900 },
    { date: '2027-01-15', amount: -300 },
  ];
  const paydays = [{ date: '2026-11-30', end: '2026-12-30' }, { date: '2026-12-30', end: '2027-01-29' }];
  const r = coverPlan({ balance: 50, flows, now: '2026-11-20', paydays, roundTo: 10 });
  assert.equal(r[0].amount, 1250); // 50 − 1300 = −1250
  assert.equal(r[0].lowest, -1250);
  assert.equal(r[1].amount, 1200); // danach steht 0, dann −1200
});

test('Puffer, schon überwiesen und Gehaltstag in der Vergangenheit', () => {
  const flows = [{ date: '2026-12-10', amount: -500 }, { date: '2027-01-10', amount: -500 }];
  const paydays = [{ date: '2026-12-01', end: '2027-01-01', booked: 600 }, { date: '2027-01-01', end: '2027-02-01' }];
  // 600 schon gebucht und im Stand enthalten
  const r = coverPlan({ balance: 650, flows, now: '2026-12-04', paydays, buffer: 100, roundTo: 50 });
  assert.deepEqual(r.map((x) => [x.amount, x.booked]), [[600, true], [450, false]]); // 650−500=150; 150−500=−350 → 450
  // Genug drauf: kein Vorschlag
  const none = coverPlan({ balance: 2000, flows, now: '2026-12-04', paydays: [{ date: '2026-12-05', end: '2027-01-05' }] });
  assert.equal(none[0].amount, 0);
});
