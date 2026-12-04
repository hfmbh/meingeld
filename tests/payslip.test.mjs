// Tests für das Einlesen von Gehaltsabrechnungen. Nur erfundene Beispieldaten (keine echte Abrechnung).
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { applyProposals, comparePayslip, hourDiffs, parseItem, parsePayslip, slipRecord } from '../web/js/logic/payslip.js';
import { calcMonth, normalizeProfile } from '../web/js/logic/salary.js';

const SLIP = `
  Musterfirma AG                         Seite 1
  ENTGELTABRECHNUNG MONAT: 03 / 2027 aus 03 / 2027     Steuerrelevante Merkmale
  Persnr.: 0000000   Steuermerkm.  Jahresfreib.  Monatsfreib.  Faktor  Steuertage
      1 0,5 --   0,00   0,00   0,000   30,00
  Stundensätze
   Steuerl. Grundl.   Monatslohn   MTV § 20   MTV § 7.2
  Musterfirma Service GmbH  0001/X/Y   30,10   40,20   30,00
  Erika Beispiel
Lart Kennz. Bezeichnung  Anzahl  Betrag/Std.  Betrag  davon steuerfrei
1001  L S G Tarifgehalt   160,00 Std. von 160,00 Std.   3.500,00
1007  L S G Tar.Leistungszulage 5,00%   160,00 Std. von 160,00 Std.   175,00
6001  L S G VL./Ausgleich VL mon.   20,00
67EA        Info Entgeltsicherung        3.000,00
691F  L S G Wegegeldpauschale   1,00   30,00   30,00
2141  L S G Nachtarbeitzuschlag   2,00   3,00   6,00   6,00
2151  L S G Sonnt.Zuschl.70 %   7,75   21,00   162,75   120,00
2060  L S G Bereitschaft Mo - Sa   10,00   2,00   20,00
5D06  L S G Urlaub §20 Rufbereitsch.   7,75   1,00   7,75
5D0Z  L S G Zulage §20 Urlaub   7,75   8,00   62,00
6161  L S G Vertretungszulage   35,00
      Gesamtbrutto (EBeschV)   3.983,50   12.000,00
YSLO        Summe Lohnsteuer      450,00-   1.350,00
YSRR        Summe RV-AN Anteil   9,300 %   360,00-   1.080,00
YSAA        Summe AV-AN Anteil   1,300 %    50,00-   150,00
      Gesetzl. Netto (EBeschV)   3.123,50
/358        AG-Zuschuss KV       270,00
/3MS        Zusatzbeitrag AG-Zuschuss   50,00
/3Q8        AG-Zuschuss PV       60,00
  ENTGELTABRECHNUNG MONAT: 03 / 2027 aus 03 / 2027
Y126        Abgef. Beitrag freiw. KV   640,00-   1.900,00
Y127        Abgef. Beitrag freiw. PV   120,00-   360,00
/58B        VB Bausparen AF2   40,00-   120,00-
      Verrechnung aus Rückrech.   12,00
      Persönliches Monatsnetto   2.865,50
/559        Überweisung   2.865,50
  Steuerbrutto   3.800,00   3.800,00   11.000,00
    KV-Brutto    3.700,00   3.700,00   11.100,00
  ENTGELTABRECHNUNG MONAT: R 02 / 2027 aus 03 / 2027
2151  L S G Sonnt.Zuschl.70 %   7,75-   21,00   162,75-   100,00
2151  L S G Sonnt.Zuschl.70 %   7,75   21,50   166,63   100,00
      Gesamtbrutto (EBeschV)   3,88
      Persönliches Monatsnetto   12,00
`.split('\n');

const PROFILE = normalizeProfile({
  rhythm: { start: '2027-03-01', work: 6, off: 4, shift: { start: '06:00', end: '14:00', pauseMin: 30 } },
  fixed: [{ name: 'Tarifgehalt', amount: 3400 }, { name: 'Leistungszulage', amount: 175 }, { name: 'Alte Zulage', amount: 10 }],
  stundenBasis: 29.5, ecklohn: 15, steuerGrundlohn: 30,
  urlaubProStd: 8.5, bereitschaft: { moSa: 2, saAb22: 2.5, so: 3, wegepauschaleWoche: 30 },
  steuer: { stkl: 1, zkf: 0, kirche: false }, sv: { freiwillig: true, kvSatz: 14.6, kvz: 2.5, pvKinder: 1 },
});

test('Lohnartenzeile zerlegen', () => {
  assert.deepEqual(parseItem('2151  L S G Sonnt.Zuschl.70 %   7,75   21,00   162,75   120,00'),
    { code: '2151', kennz: 'LSG', name: 'Sonnt.Zuschl.70 %', hours: 7.75, rate: 21, amount: 162.75, extra: 120 });
  const fix = parseItem('1001  L S G Tarifgehalt   160,00 Std. von 160,00 Std.   3.500,00');
  assert.equal(fix.amount, 3500);
  assert.equal(fix.hours, 160);
  assert.equal(parseItem('YSLO   Summe Lohnsteuer   450,00-   1.350,00').amount, -450);
  assert.equal(parseItem('2545 Samstag-Zuschlag 15% 06-14 Uhr'), null);
  // Rückrechnung: Satz ohne Betrag
  assert.equal(parseItem('2141  L S G Nachtarbeitzuschlag   3,00   16,00').amount, 0);
});

test('Abrechnung einlesen: Monat, Sätze, Steuermerkmale, Summen, Rückrechnung', () => {
  const s = parsePayslip(SLIP);
  assert.equal(s.paidKey, '2027-03');
  assert.equal(s.main.key, '2027-03');
  assert.deepEqual(s.main.rates, { steuerGrundlohn: 30.1, mtv20: 40.2, durchschnitt: 30 });
  assert.deepEqual(s.main.steuer, { stkl: 1, zkf: 0.5, kirche: false });
  assert.equal(s.main.totals.gesamtbrutto, 3983.5);
  assert.equal(s.main.totals.lst, 450);
  assert.equal(s.main.totals.kvGesamt, 640);
  assert.equal(s.main.totals.ueberweisung, 2865.5);
  assert.equal(s.main.totals.verrechnung, 12);
  // Info-Zeile ohne Kennzeichen zählt nicht zu den Bezügen
  assert.ok(!s.main.pay.some((i) => i.code === '67EA'));
  assert.equal(s.retro.length, 1);
  assert.equal(s.retro[0].key, '2027-02');
  assert.equal(parsePayslip(['Zeitnachweis', 'irgendwas']), null);
});

test('Abrechnung mit der Berechnung vergleichen und Vorschläge übernehmen', () => {
  const slip = parsePayslip(SLIP);
  const calc = calcMonth('2027-03', PROFILE, {});
  const cmp = comparePayslip(slip, calc, PROFILE);
  assert.equal(cmp.key, '2027-03');
  assert.equal(cmp.slipAuszahlung, 2865.5);
  assert.equal(cmp.retro[0].netto, 12);
  const byId = Object.fromEntries(cmp.proposals.map((p) => [p.id, p]));
  assert.equal(byId.stundenBasis.to, 30);
  assert.equal(byId.urlaubProStd.to, 9);
  assert.equal(byId.zkf.to, 0.5);
  assert.equal(byId.kvz.to, round(50 / 3700 * 200));
  assert.equal(byId['fix-1001'].to, 3500);
  assert.ok(byId['fix-6001'].label.startsWith('Neu'));
  assert.ok(Object.keys(byId).some((k) => k.startsWith('fix-del')));
  // unveränderte Sätze erzeugen keinen Vorschlag
  assert.ok(!byId.bereitMoSa && !byId.wegepauschale && !byId['fix-1007'] && !byId.ecklohn);
  // Ecklohn: 3,00 € Nachtzuschlag (20 %) → E = 15 passt
  const vertretung = cmp.rows.find((r) => r.id === 'other-6161');
  assert.equal(vertretung.slipAmount, 35);

  const next = applyProposals(PROFILE, cmp.proposals);
  assert.equal(next.stundenBasis, 30);
  assert.deepEqual(next.fixed.map((f) => f.amount), [3500, 175, 20]);
  assert.equal(next.fixed[0].lart, '1001');
  assert.equal(next.steuer.zkf, 0.5);
  assert.equal(PROFILE.stundenBasis, 29.5); // Original bleibt unverändert

  // gespeicherte Zahlen und Stundenabgleich
  const rec = slipRecord(cmp);
  assert.equal(rec.auszahlung, 2865.5);
  assert.equal(rec.verrechnung, 12);
  const diffs = hourDiffs(rec, calc);
  assert.ok(diffs.some((d) => d.id === 'bereitMoSa' && d.hours === 10 && d.app === 0));
});

const round = (x) => Math.round(x * 100) / 100;
