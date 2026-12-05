// Tests für die Vorschau. Nur erfundene Beispieldaten.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { detectIncome, forecast, occurrences, project } from '../web/js/logic/forecast.js';
import { detect } from '../web/js/logic/detector.js';

const NOW = '2027-01-10';

const series = [
  { key: 'miete', name: 'Miete', amount: -800, interval: 'monthly', next: '2027-02-01', category: 'wohnen', source: 'contract' },
  { key: 'strom', name: 'Strom', amount: -60, interval: 'monthly', next: '2027-01-15', category: 'nebenkosten', source: 'contract' },
  { key: 'kfz', name: 'Kfz-Versicherung', amount: -240, interval: 'yearly', next: '2027-03-01', category: 'versicherungen', source: 'contract' },
  { key: 'gehalt', name: 'Gehalt', amount: 2500, interval: 'monthly', next: '2027-01-28', category: 'gehalt', source: 'detected' },
  { key: 'abo', name: 'Abo', amount: -10, interval: 'monthly', next: '2027-01-12', endDate: '2027-01-31', category: 'abos', source: 'contract' },
];

test('Termine im Zeitraum, inkl. Vertragsende und Jahreszahlung', () => {
  const items = occurrences(series, NOW, '2027-03-31');
  const names = items.map((o) => `${o.date} ${o.name}`);
  assert.deepEqual(names, [
    '2027-01-12 Abo', '2027-01-15 Strom', '2027-01-28 Gehalt',
    '2027-02-01 Miete', '2027-02-15 Strom', '2027-02-28 Gehalt',
    '2027-03-01 Miete', '2027-03-01 Kfz-Versicherung', '2027-03-15 Strom', '2027-03-28 Gehalt',
  ]);
});

test('Tilgungsplan statt fester Rate', () => {
  const loan = { key: 'k', name: 'Kredit', amount: -100, interval: 'monthly', category: 'kredite', source: 'contract',
    schedule: [{ date: '2027-01-05', payment: 100 }, { date: '2027-02-05', payment: 100 }, { date: '2027-03-05', payment: 37.5 }] };
  const items = occurrences([loan], NOW, '2027-12-31');
  assert.deepEqual(items.map((o) => [o.date, o.amount]), [['2027-02-05', -100], ['2027-03-05', -37.5]]);
});

test('Erwartetes Gehalt mit Zahlungsplan ist eine Einnahme', () => {
  const salary = { key: 'g', name: 'Gehalt', amount: 3000, interval: 'monthly', category: 'gehalt', source: 'contract',
    schedule: [{ date: '2027-01-29', payment: 3100 }, { date: '2027-02-26', payment: 2950 }] };
  assert.deepEqual(occurrences([salary], NOW, '2027-12-31').map((o) => [o.date, o.amount]), [['2027-01-29', 3100], ['2027-02-26', 2950]]);
});

test('Kontostand-Verlauf, tiefster Stand und frei bis zum Gehalt', () => {
  const f = forecast({ balance: 1000, series, now: NOW, to: '2027-02-28', daily: 10 });
  assert.equal(f.income, 5000);
  assert.equal(f.fixed, -930); // Abo 10, Strom 2×60, Miete 800
  assert.equal(f.variable, -490); // 49 Tage × 10 €
  assert.equal(f.end.date, '2027-02-28');
  assert.equal(f.end.balance, round(1000 + 5000 - 930 - 490));
  // vor dem Gehalt am 28.1.: 1000 − 10 − 60 − 17 × 10
  assert.equal(f.freeUntilIncome, 760);
  assert.equal(f.nextIncome.date, '2027-01-28');
  assert.equal(f.min.date, '2027-01-27');
  assert.equal(f.min.balance, 760);
});

const round = (v) => Math.round(v * 100) / 100;

test('heute fällige Zahlung zählt, sonstige Ausgaben erst ab morgen', () => {
  const { points } = project({ balance: 100, items: [{ date: NOW, amount: -30 }], now: NOW, to: '2027-01-11', daily: 5 });
  assert.deepEqual(points, [{ date: NOW, balance: 70 }, { date: '2027-01-11', balance: 65 }]);
});

test('regelmäßige Einnahmen erkennen', () => {
  const tx = ['2026-10-28', '2026-11-27', '2026-12-29'].map((date, i) => ({ id: `g${i}`, date, amount: 2400 + i * 10, counterparty: 'Muster Arbeitgeber GmbH', purpose: 'Lohn', category: 'gehalt' }));
  const found = detectIncome(tx, NOW);
  assert.equal(found.length, 1);
  assert.equal(found[0].interval, 'monthly');
  assert.equal(found[0].lastAmount, 2420);
  assert.equal(found[0].nextDate, '2027-01-29');
});

test('Daueraufträge: schon ab zwei Ausführungen, auch als Umbuchung', () => {
  const tx = [
    { id: 'a', date: '2026-11-01', amount: -150, counterparty: 'Max Mustermann', purpose: 'Sparen', category: 'umbuchung', standingOrder: true, counterpartyIban: 'DE02120300000000202051' },
    { id: 'b', date: '2026-12-01', amount: -150, counterparty: 'Max Mustermann', purpose: 'Sparen', category: 'umbuchung', standingOrder: true, counterpartyIban: 'DE02120300000000202051' },
    // ohne Dauerauftrags-Kennzeichen reichen zwei Zahlungen nicht
    { id: 'c', date: '2026-11-03', amount: -20, counterparty: 'Beispiel Verein', purpose: 'Beitrag', category: 'sonstiges' },
    { id: 'd', date: '2026-12-03', amount: -20, counterparty: 'Beispiel Verein', purpose: 'Beitrag', category: 'sonstiges' },
  ];
  const found = detect(tx, NOW);
  assert.equal(found.length, 1);
  assert.equal(found[0].standingOrder, true);
  assert.equal(found[0].interval, 'monthly');
  assert.equal(found[0].nextDate, '2027-02-01');
  assert.equal(found[0].counterpartyIban, 'DE02120300000000202051');
});

import { budgetItems, forecast as fc2 } from '../web/js/logic/forecast.js';

test('budget: Rest des Monats ist bis Monatsende abgezogen', () => {
  const extra = budgetItems({ remaining: 500, limit: 600, now: '2026-03-15', to: '2026-03-31' });
  const f = fc2({ balance: 1000, series: [], now: '2026-03-15', to: '2026-03-31', extra });
  assert.equal(f.end.balance, 500);
  assert.equal(f.points[0].balance, 1000); // heute noch nichts abgezogen
  assert.equal(f.budgets, -500);
});

test('budget: Folgemonat mit vollem Limit, letzter Tag des Monats', () => {
  const extra = budgetItems({ remaining: 200, limit: 600, now: '2026-03-31', to: '2026-04-30' });
  const f = fc2({ balance: 1000, series: [], now: '2026-03-31', to: '2026-04-30', extra });
  assert.equal(f.points[0].balance, 800);
  assert.equal(f.end.balance, 200);
});

test('Budget-Zeitraum von Gehalt bis Gehalt', async () => {
  const { periodAt, budgetItems } = await import('../web/js/logic/forecast.js');
  const starts = ['2026-10-30', '2026-11-27', '2026-12-30', '2027-01-29'];
  assert.deepEqual(periodAt('2026-12-05', starts), { from: '2026-11-27', to: '2026-12-29' });
  assert.deepEqual(periodAt('2026-12-30', starts), { from: '2026-12-30', to: '2027-01-28' });
  // nach dem letzten bekannten Gehalt monatlich weiter, davor ebenso
  assert.deepEqual(periodAt('2027-03-05', starts), { from: '2027-02-28', to: '2027-03-28' });
  assert.deepEqual(periodAt('2026-10-10', starts), { from: '2026-09-30', to: '2026-10-29' });
  // ohne Gehalt: Kalendermonat
  assert.deepEqual(periodAt('2026-12-05', []), { from: '2026-12-01', to: '2026-12-31' });
  // Rest bis zum nächsten Gehalt verteilen, danach je Zeitraum das volle Limit
  const items = budgetItems({ remaining: 240, limit: 300, now: '2026-12-05', to: '2027-01-28', starts });
  const sumTo = (d) => Math.round(-items.filter((o) => o.date <= d).reduce((a, o) => a + o.amount, 0) * 100) / 100;
  assert.equal(sumTo('2026-12-29'), 240);
  assert.equal(sumTo('2027-01-28'), 540);
});
