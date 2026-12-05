// Tests für die Fahrzeugerkennung. Nur erfundene Kennzeichen und Daten.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { costType, findPlate, isVehicleCost, plateKey } from '../web/js/logic/vehicles.js';
import { detect } from '../web/js/logic/detector.js';

test('Kennzeichen in Überweisungstexten', () => {
  assert.equal(findPlate('KFZ-STEUER FUER XY-AB 123 AKZ 4711'), 'XY-AB 123');
  assert.equal(findPlate('Kfz-Steuer XY AB 123'), 'XY-AB 123');
  assert.equal(findPlate('Beitrag Kfz-Vers. XYZ-A 9E Vertrag 1234'), 'XYZ-A 9E');
  assert.equal(plateKey(findPlate('Kennzeichen: XYAB123 Beitrag')), 'XYAB123');
  assert.equal(findPlate('Hauptzollamt Musterstadt X-Y12'), 'X-Y 12');
  // Keine Kennzeichen
  assert.equal(findPlate('VS-NR 12345678 Beitrag'), null);
  assert.equal(findPlate('Rechnung RE 2026 Kunde AB 12'), null);
  assert.equal(findPlate('Miete Juni WE 12'), null);
  assert.equal(plateKey('xy-ab 123'), 'XYAB123');
});

test('Kfz-Kosten erkennen und einordnen', () => {
  assert.equal(isVehicleCost({ counterparty: 'Bundeskasse', purpose: 'Kfz-Steuer XY-AB 123' }), true);
  assert.equal(isVehicleCost({ counterparty: 'Supermarkt', purpose: 'Einkauf' }), false);
  assert.equal(costType({ counterparty: 'Hauptzollamt Musterstadt', purpose: 'Kraftfahrzeugsteuer' }), 'steuer');
  assert.equal(costType({ counterparty: 'Bundeskasse Musterstadt', purpose: 'XY-AB 123' }), 'steuer');
  assert.equal(costType({ counterparty: 'Muster Versicherung AG', purpose: 'Kfz XY-AB 123' }), 'versicherung');
  assert.equal(costType({ counterparty: 'Prüfstelle', purpose: 'TÜV HU XY-AB 123' }), 'werkstatt');
});

test('mehrere Autos beim selben Empfänger werden getrennt erkannt', () => {
  const tx = [];
  const add = (plate, amount, dates) => dates.forEach((date, i) => tx.push({ id: `${plate}-${i}`, date, amount: -amount, counterparty: 'Hauptzollamt Musterstadt', purpose: `Kfz-Steuer ${plate}`, category: 'steuern' }));
  add('XY-AB 1', 120, ['2024-03-01', '2025-03-01', '2026-03-02']);
  add('XY-CD 2', 210, ['2024-07-15', '2025-07-15', '2026-07-15']);
  add('XY-EF 3', 95, ['2024-11-20', '2025-11-20', '2026-11-20']);
  const found = detect(tx, '2026-12-01').filter((d) => d.category === 'steuern');
  assert.equal(found.length, 3);
  assert.deepEqual(found.map((d) => d.plate).sort(), ['XY-AB 1', 'XY-CD 2', 'XY-EF 3']);
  assert.ok(found.every((d) => d.interval === 'yearly'));

  // Ohne Kennzeichen im Text: nach Betrag getrennt
  const plain = tx.map((t) => ({ ...t, purpose: 'Kraftfahrzeugsteuer' }));
  const byAmount = detect(plain, '2026-12-01').filter((d) => d.category === 'steuern');
  assert.equal(byAmount.length, 3);
  assert.deepEqual(byAmount.map((d) => d.lastAmount).sort((a, b) => a - b), [95, 120, 210]);
});

test('Vertrag mit Kennzeichen bekommt nur Zahlungen dieses Autos', async () => {
  const { bestContractForPayment } = await import('../web/js/logic/matcher.js');
  const contracts = [
    { id: 'a', name: 'Kfz-Steuer XY-AB 1', provider: 'Hauptzollamt Musterstadt', amount: 120, plate: 'XY-AB 1' },
    { id: 'b', name: 'Kfz-Steuer XY-CD 2', provider: 'Hauptzollamt Musterstadt', amount: 120, plate: 'XY-CD 2' },
  ];
  const pay = (purpose) => ({ id: 'p', date: '2026-03-01', amount: -120, counterparty: 'Hauptzollamt Musterstadt', purpose });
  assert.equal(bestContractForPayment(pay('Kfz-Steuer XY-CD 2'), contracts).id, 'b');
  assert.equal(bestContractForPayment(pay('Kfz-Steuer XY-AB 1'), contracts).id, 'a');
});

test('Kfz-Steuer landet in Steuern, HU bei Werkstatt & TÜV', async () => {
  const { categorize } = await import('../web/js/logic/categorizer.js');
  assert.equal(categorize('Hauptzollamt Musterstadt', 'Kfz-Steuer XY-AB 1', -120), 'steuern');
  assert.equal(categorize('Bundeskasse', 'KFZ-STEUER XY-AB 1', -120), 'steuern');
  assert.equal(costType({ counterparty: 'Prüfstelle Muster', purpose: 'HU XY-AB 1' }), 'werkstatt');
});

test('Versicherungsnummern sind keine Kennzeichen', () => {
  assert.equal(findPlate('Ihre Kfz-Versicherung Basis 1.0  N  AB1 2345 6789'), null);
  assert.equal(findPlate('Kfz-Versicherung  Kennzeichen  XY-AB 12'), 'XY-AB 12');
});
