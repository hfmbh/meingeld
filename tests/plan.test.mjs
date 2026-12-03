// Tests für den Zahlungsplan. Nur erfundene Beispieldaten.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { dueDates, matchDue, tolerance } from '../web/js/logic/plan.js';

test('Termine im Monat, ohne Verschieben am Monatsende', () => {
  assert.deepEqual(dueDates({ anchor: '2026-10-31', intervalId: 'monthly', from: '2027-02-01', to: '2027-03-31' }), ['2027-02-28', '2027-03-31']);
  assert.deepEqual(dueDates({ anchor: '2026-12-01', intervalId: 'monthly', from: '2026-10-01', to: '2026-10-31' }), ['2026-10-01']);
  assert.deepEqual(dueDates({ anchor: '2026-01-15', intervalId: 'quarterly', from: '2026-12-01', to: '2027-04-30' }), ['2027-01-15', '2027-04-15']);
  assert.deepEqual(dueDates({ anchor: '2026-12-04', intervalId: 'weekly', from: '2026-12-01', to: '2026-12-20' }), ['2026-12-04', '2026-12-11', '2026-12-18']);
  // Vertragsbeginn und -ende
  assert.deepEqual(dueDates({ anchor: '2026-11-05', intervalId: 'monthly', from: '2026-10-01', to: '2027-01-31', startDate: '2026-11-01', endDate: '2026-12-31' }), ['2026-11-05', '2026-12-05']);
  // Tilgungsplan
  assert.deepEqual(dueDates({ schedule: [{ date: '2026-12-05' }, { date: '2027-01-05' }], from: '2026-12-01', to: '2026-12-31' }), ['2026-12-05']);
});

test('Zahlungen den Terminen zuordnen', () => {
  const payments = [
    { id: 'a', date: '2026-11-29', amount: -50 }, // für den 1.12. (früher gebucht)
    { id: 'b', date: '2026-12-15', amount: 20 }, // Erstattung zählt nicht
    { id: 'c', date: '2027-01-20', amount: -50 }, // zu weit weg
  ];
  const result = matchDue(['2026-12-01', '2027-01-01'], payments, { tol: tolerance('monthly'), sign: -1 });
  assert.equal(result[0].payment.id, 'a');
  assert.equal(result[1].payment, null);
  // jede Zahlung nur einmal
  const twice = matchDue(['2026-12-01', '2026-12-03'], [{ id: 'x', date: '2026-12-02', amount: -9 }], { tol: 3, sign: -1 });
  assert.deepEqual(twice.map((r) => r.payment?.id || null), ['x', null]);
});
