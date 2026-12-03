// Tests für doppelte Umsätze. Nur erfundene Daten.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findDuplicates, sourceOf } from '../web/js/logic/duplicates.js';

const t = (id, date, amount, counterparty, extra = {}) => ({ id, accountId: id.split(':')[0], date, amount, counterparty, purpose: 'Beitrag 1234567', ...extra });

test('Herkunft aus der ID', () => {
  assert.equal(sourceOf({ id: 'k1:eb-abc' }), 'bank');
  assert.equal(sourceOf({ id: 'k1:pdf-abc-0' }), 'pdf');
  assert.equal(sourceOf({ id: 'k1:abc-0' }), 'csv');
  assert.equal(sourceOf({ id: 'k1:plan-x', planned: true }), null);
});

test('gleicher Umsatz aus CSV und PDF wird gefunden, Beleg entscheidet, was bleibt', () => {
  const list = [
    t('k1:aaa-0', '2026-12-01', -454.43, 'MUSTER DIREKT'),
    t('k1:pdf-bbb-0', '2026-12-02', -454.43, 'Muster Direkt'),
    t('k1:ccc-0', '2025-12-01', -454.43, 'MUSTER DIREKT'), // Vorjahr: kein Duplikat
    t('k1:ddd-0', '2026-12-01', -3.5, 'Bäckerei'), t('k1:ddd-1', '2026-12-01', -3.5, 'Bäckerei'), // gleiche Quelle: zwei echte Käufe
    t('k2:pdf-eee-0', '2026-12-01', -454.43, 'Muster Direkt'), // anderes Konto
  ];
  const pairs = findDuplicates(list, new Set(['k1:pdf-bbb-0']));
  assert.equal(pairs.length, 1);
  assert.equal(pairs[0].keep.id, 'k1:pdf-bbb-0');
  assert.equal(pairs[0].drop.id, 'k1:aaa-0');
  // ohne Beleg: Bank vor CSV vor PDF
  const bank = findDuplicates([t('k1:eb-1', '2026-12-01', -10, 'Laden'), t('k1:x-0', '2026-12-03', -10, 'LADEN')]);
  assert.equal(bank[0].keep.id, 'k1:eb-1');
});

test('zwei CSV-Exporte desselben Kontos: doppelt, gleiche Zeilen einer Datei nicht', () => {
  const pairs = findDuplicates([
    t('k1:aaa-0', '2026-10-30', -124, 'MUSTER VERTRIEB GmbH', { purpose: 'Abschlag (Gas) Oktober / Vertrag 123456' }),
    t('k1:bbb-0', '2026-10-30', -124, 'MUSTER VERTRIEB GmbH', { purpose: 'Abschlag (Gas) Oktober / Vertrag 123456 Kunde 999' }),
    t('k1:ccc-0', '2026-10-30', -3.5, 'Bäckerei', { purpose: 'Kartenzahlung' }),
    t('k1:ccc-1', '2026-10-30', -3.5, 'Bäckerei', { purpose: 'Kartenzahlung' }),
    t('k1:ddd-0', '2026-10-30', -62, 'Musterwerke', { purpose: '111 Wasser' }),
    t('k1:eee-0', '2026-10-30', -62, 'Musterwerke', { purpose: '222 Abwasser' }),
  ]);
  assert.deepEqual(pairs.map((p) => [p.keep.id, p.drop.id].sort()), [['k1:aaa-0', 'k1:bbb-0']]);
});

test('gleicher Umsatz in zwei Konten wird als Kontofehler gemeldet', () => {
  const pairs = findDuplicates([
    t('k1:eb-1', '2026-10-30', -62, 'Musterwerke', { purpose: '111 Wasser Abschlag' }),
    t('k2:xyz-0', '2026-10-30', -62, 'Musterwerke', { purpose: '111 Wasser Abschlag' }),
    t('k2:abc-0', '2026-10-30', 500, 'Ich', { purpose: 'Umbuchung' }), t('k1:eb-2', '2026-10-30', -500, 'Ich', { purpose: 'Umbuchung' }),
  ]);
  assert.equal(pairs.length, 1);
  assert.equal(pairs[0].crossAccount, true);
  assert.equal(pairs[0].keep.id, 'k1:eb-1');
});
