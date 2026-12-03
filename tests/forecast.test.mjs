// Tests für die Vorschau. Nur erfundene Beispieldaten.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { detectIncome, forecast, occurrences, project, variableDaily } from '../web/js/logic/forecast.js';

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

test('sonstige Ausgaben: Durchschnitt der letzten drei vollen Monate ohne feste Zahlungen', () => {
  const tx = [];
  for (const m of ['10', '11', '12']) {
    tx.push({ id: `e${m}`, date: `2026-${m}-05`, amount: -310, category: 'lebensmittel' });
    tx.push({ id: `m${m}`, date: `2026-${m}-01`, amount: -800, category: 'wohnen', contractId: 'c1' });
    tx.push({ id: `u${m}`, date: `2026-${m}-02`, amount: -500, category: 'umbuchung' });
    tx.push({ id: `s${m}`, date: `2026-${m}-03`, amount: -20, category: 'abos' });
  }
  tx.push({ id: 'neu', date: '2027-01-05', amount: -999, category: 'lebensmittel' }); // laufender Monat zählt nicht
  const daily = variableDaily(tx, new Set(['s10', 's11', 's12']), NOW);
  assert.equal(daily, round(930 / 92)); // 1.10.–31.12. = 92 Tage
  assert.equal(variableDaily([{ id: 'x', date: '2026-12-20', amount: -50, category: 'lebensmittel' }], new Set(), NOW), null);
});

test('regelmäßige Einnahmen erkennen', () => {
  const tx = ['2026-10-28', '2026-11-27', '2026-12-29'].map((date, i) => ({ id: `g${i}`, date, amount: 2400 + i * 10, counterparty: 'Muster Arbeitgeber GmbH', purpose: 'Lohn', category: 'gehalt' }));
  const found = detectIncome(tx, NOW);
  assert.equal(found.length, 1);
  assert.equal(found[0].interval, 'monthly');
  assert.equal(found[0].lastAmount, 2420);
  assert.equal(found[0].nextDate, '2027-01-29');
});
