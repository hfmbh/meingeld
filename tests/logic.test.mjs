// Tests für die Logik. Ausführen mit:  node --test web/tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { categorize } from '../web/js/logic/categorizer.js';
import { detect, normalizedKey, displayName } from '../web/js/logic/detector.js';
import { parse, parseAmount, parseDate, decode } from '../web/js/logic/csv.js';
import { evaluate, deadlineSoon } from '../web/js/logic/terms.js';
import { parseInvoice, mergeIntoLines, isValidIban, findAmounts, detectUtility, findCreditorId } from '../web/js/logic/invoice.js';
import { bestContractForPayment, bestContractForReceipt, bestPaymentForReceipt } from '../web/js/logic/matcher.js';
import { addMonths, addDays } from '../web/js/util.js';

// ---------- Kategorien ----------

test('typische Händler', () => {
  const c = (cp, p = null, a = -10) => categorize(cp, p, a);
  assert.equal(c('REWE Markt GmbH', 'Kartenzahlung'), 'lebensmittel');
  assert.equal(c('LIDL sagt Danke'), 'lebensmittel');
  assert.equal(c('dm-drogerie markt'), 'drogerie');
  assert.equal(c('Netflix International B.V.'), 'abos');
  assert.equal(c('AMAZON EU S.A R.L.'), 'shopping');
  assert.equal(c('Amazon Digital', 'Amazon Prime Mitgliedschaft'), 'abos');
  assert.equal(c('HUK-COBURG', 'Haftpflichtversicherung'), 'versicherungen');
  assert.equal(c('Hausverwaltung Schmidt', 'Miete Dezember'), 'wohnen');
  assert.equal(c('ARD ZDF Deutschlandradio Beitragsservice'), 'nebenkosten');
  assert.equal(c('DB Vertrieb GmbH', 'Deutschlandticket'), 'mobilitaet');
  assert.equal(c('Telekom Deutschland GmbH'), 'telekommunikation');
  assert.equal(c('Admin Services'), 'sonstiges');
  assert.equal(c('O2 Germany'), 'telekommunikation');
  assert.equal(c('Muster AG', 'Kfz-Haftpflichtversicherung 2026'), 'versicherungen');
  assert.equal(c('Muster Software GmbH', 'Gehalt November', 2800), 'gehalt');
  assert.equal(c('Max Mustermann', 'Umbuchung Tagesgeld', 500), 'umbuchung');
  const key = normalizedKey('REWE Markt GmbH', null);
  assert.equal(categorize('REWE Markt GmbH', null, -20, { [key]: 'restaurant' }), 'restaurant');
});

test('Anzeigename', () => {
  assert.equal(displayName('NETFLIX INTERNATIONAL B.V. 123', null), 'Netflix International B.V');
  assert.equal(normalizedKey('NETFLIX INTERNATIONAL B.V. 123456', null), 'netflix international b');
});

// ---------- Vertragserkennung ----------

test('monatliches Abo wird erkannt', () => {
  const payments = [0, 1, 2, 3].map((i) => ({
    id: String(i), date: addMonths('2026-11-03', -i), amount: -13.99, counterparty: 'Netflix', purpose: null, category: 'abos',
  }));
  const found = detect(payments, '2026-11-20');
  assert.equal(found.length, 1);
  assert.equal(found[0].interval, 'monthly');
  assert.equal(found[0].nextDate, '2026-12-03');
});

// ---------- CSV ----------

test('Sparkasse CSV', () => {
  const csv = `"Auftragskonto";"Buchungstag";"Valutadatum";"Buchungstext";"Verwendungszweck";"Glaeubiger ID";"Mandatsreferenz";"Kundenreferenz (End-to-End)";"Sammlerreferenz";"Lastschrift Ursprungsbetrag";"Auslagenersatz Ruecklastschrift";"Beguenstigter/Zahlungspflichtiger";"Kontonummer/IBAN";"BIC (SWIFT-Code)";"Betrag";"Waehrung";"Info"
"DE89370400440532013000";"03.11.26";"03.11.26";"FOLGELASTSCHRIFT";"Netflix Monatsabo";"";"";"";"";"";"";"NETFLIX INTERNATIONAL B.V.";"NL12ABNA0123456789";"ABNANL2A";"-13,99";"EUR";"Umsatz gebucht"
"DE89370400440532013000";"01.11.26";"01.11.26";"GUTSCHR. UEBERWEISUNG";"Gehalt November";"";"";"";"";"";"";"Muster Software GmbH";"DE02120300000000202051";"BYLADEM1001";"2.840,00";"EUR";"Umsatz gebucht"
"DE89370400440532013000";"04.11.26";"04.11.26";"KARTENZAHLUNG";"REWE SAGT DANKE";"";"";"";"";"";"";"REWE Markt GmbH";"";"";"-23,45";"EUR";"Umsatz vorgemerkt"`;
  const rows = parse(csv);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].date, '2026-11-03');
  assert.equal(rows[0].amount, -13.99);
  assert.equal(rows[0].counterparty, 'NETFLIX INTERNATIONAL B.V.');
  assert.equal(rows[0].counterpartyIban, 'NL12ABNA0123456789');
  assert.equal(rows[1].amount, 2840);
});

test('ING mit Vorspann, DKB, Soll/Haben, N26', () => {
  const ing = `Umsatzanzeige;Datei erstellt am: 20.11.2026 10:00
;Letztes Update: aktuell

IBAN;DE12 5001 0517 0123 4567 89
Buchung;Valuta;Auftraggeber/Empfänger;Buchungstext;Verwendungszweck;Saldo;Währung;Betrag;Währung
15.11.2026;15.11.2026;Spotify AB;Lastschrift;Spotify Premium;1.234,56;EUR;-10,99;EUR
14.11.2026;14.11.2026;Max Mustermann;Gutschrift;Danke für die Pizza;1.245,55;EUR;12,50;EUR`;
  const r1 = parse(ing);
  assert.deepEqual(r1.map((r) => r.amount), [-10.99, 12.5]);
  assert.equal(r1[0].counterparty, 'Spotify AB');

  const dkb = `"Buchungsdatum";"Wertstellung";"Status";"Zahlungspflichtige*r";"Zahlungsempfänger*in";"Verwendungszweck";"Umsatztyp";"IBAN";"Betrag (€)"
"18.11.26";"18.11.26";"Gebucht";"Max Mustermann";"Stadtwerke München";"Abschlag Strom";"Ausgang";"DE11700500000000123456";"-78"
"17.11.26";"17.11.26";"Gebucht";"Familienkasse";"Max Mustermann";"Kindergeld";"Eingang";"DE22700500000000654321";"255"`;
  const r2 = parse(dkb);
  assert.equal(r2[0].counterparty, 'Stadtwerke München');
  assert.equal(r2[1].counterparty, 'Familienkasse');

  const sh = `Datum;Empfänger;Verwendungszweck;Soll;Haben
01.10.2026;Vermieter;Miete;950,00;
02.10.2026;Arbeitgeber;Lohn;;2.100,00`;
  assert.deepEqual(parse(sh).map((r) => r.amount), [-950, 2100]);

  const n26 = `"Date","Payee","Account number","Transaction type","Payment reference","Amount (EUR)"
"2026-11-10","Lieferando.de","","MasterCard Payment","","-24.90"`;
  assert.equal(parse(n26)[0].amount, -24.9);
});

test('CSV: Windows-1252, gleiche Zeilen, Fehler', () => {
  const bytes = Uint8Array.from([...'Buchungstag;Empfänger;Betrag\n01.11.2026;Bäckerei Müller;-3,20\n'].map((c) => c.charCodeAt(0)));
  assert.equal(parse(decode(bytes))[0].counterparty, 'Bäckerei Müller');
  const dup = 'Buchungstag;Empfänger;Verwendungszweck;Betrag\n05.11.2026;Starbucks;Kaffee;-4,50\n05.11.2026;Starbucks;Kaffee;-4,50\n';
  const a = parse(dup);
  assert.notEqual(a[0].key, a[1].key);
  assert.deepEqual(a.map((r) => r.key), parse(dup).map((r) => r.key));
  assert.throws(() => parse('Name;Telefon\nMax;0123\n'));
});

test('Beträge und Daten', () => {
  assert.equal(parseAmount('1.234,56'), 1234.56);
  assert.equal(parseAmount('-1.234,56 €'), -1234.56);
  assert.equal(parseAmount('1,234.56'), 1234.56);
  assert.equal(parseAmount('12,99-'), -12.99);
  assert.equal(parseAmount('+5,00 EUR'), 5);
  assert.equal(parseAmount('−3,50'), -3.5);
  assert.equal(parseAmount('1.000'), 1000);
  assert.equal(parseAmount('abc'), null);
  assert.equal(parseDate('31.12.26'), '2026-12-31');
  assert.equal(parseDate('2026-12-31'), '2026-12-31');
  assert.equal(parseDate('31.02.2026'), null);
});

// ---------- Laufzeiten ----------

test('Laufzeiten und Kündigungsfristen', () => {
  assert.deepEqual(
    evaluate({ startDate: '2025-01-01', minimumTermMonths: 24, renewalMonths: 12, noticePeriodMonths: 3 }, '2026-11-20'),
    { status: 'running', periodEnd: '2027-12-31', cancelBy: '2027-09-30' });
  const r = evaluate({ startDate: '2025-03-01', minimumTermMonths: 24, renewalMonths: 1, noticePeriodMonths: 1 }, '2026-11-20');
  assert.equal(r.periodEnd, '2027-02-28');
  assert.equal(r.cancelBy, '2027-01-31');
  assert.equal(deadlineSoon(r, 60, '2026-11-20'), false);
  assert.equal(deadlineSoon(r, 90, '2026-11-20'), true);
  const m = evaluate({ startDate: '2023-01-15', minimumTermMonths: 24, renewalMonths: 1, noticePeriodMonths: 1 }, '2026-11-20');
  assert.deepEqual(m, { status: 'anytime', periodEnd: '2027-01-14' });
  assert.deepEqual(evaluate({ startDate: '2024-05-01', minimumTermMonths: 0, renewalMonths: 1, noticePeriodMonths: 1 }, '2026-11-20'),
    { status: 'anytime', periodEnd: '2026-12-20' });
  assert.equal(evaluate({ endDate: '2026-01-31' }, '2026-11-20').status, 'ended');
  assert.equal(addMonths('2026-01-31', 1), '2026-02-28');
  assert.equal(addDays('2026-03-01', -1), '2026-02-28');
});

// ---------- Rechnungserkennung ----------

test('Strom-Jahresabrechnung', () => {
  const r = parseInvoice([
    'Stadtwerke München GmbH · Emmy-Noether-Str. 2 · 80287 München',
    'Herrn Max Mustermann',
    'Jahresabrechnung Strom',
    'Kundennummer: 4711    Vertragskonto: 200123456',
    'Rechnungsnummer: 2026-778812',
    'Rechnungsdatum: 14.10.2026',
    'Abrechnungszeitraum 01.10.2025 - 30.09.2026',
    'Verbrauch 2.140 kWh',
    'Summe der Abschläge  936,00 €',
    'Nachzahlung  112,37 €',
    'Der Betrag wird am 28.10.2026 von Ihrem Konto abgebucht.',
    'Ihr neuer monatlicher Abschlag ab November: 85,00 €',
    'IBAN DE89 3704 0044 0532 0130 00 BIC COBADEFFXXX',
  ]);
  assert.equal(r.kind, 'annualStatement');
  assert.equal(r.issuer, 'Stadtwerke München GmbH');
  assert.equal(r.customerNumber, '4711');
  assert.equal(r.contractNumber, '200123456');
  assert.equal(r.invoiceNumber, '2026-778812');
  assert.equal(r.documentDate, '2026-10-14');
  assert.equal(r.dueDate, '2026-10-28');
  assert.equal(r.periodStart, '2025-10-01');
  assert.equal(r.periodEnd, '2026-09-30');
  assert.equal(r.amount, 112.37);
  assert.equal(r.newInstallment, 85);
  assert.equal(r.iban, 'DE89370400440532013000');
  assert.equal(r.utilityKind, 'strom');
  assert.equal(r.category, 'nebenkosten');
});

test('Guthaben, Telekom-Rechnung, Wert in Folgezeile', () => {
  const g = parseInvoice(['EnBW Energie Baden-Württemberg AG', 'Verbrauchsabrechnung Erdgas', 'Vertragsnummer 8800123', 'Ihr Guthaben beträgt 54,20 €']);
  assert.equal(g.amount, -54.2);
  assert.equal(g.contractNumber, '8800123');
  assert.equal(g.utilityKind, 'gas');

  const t = parseInvoice([
    'Telekom Deutschland GmbH', 'Ihre Rechnung für November 2026', 'Kunden-Nr. 123 456 7890', 'Rechnungs-Nr.: 9876543210',
    'Datum 03. November 2026', 'Nettobetrag 25,20 €', 'Umsatzsteuer 19 % 4,79 €', 'Rechnungsbetrag 29,99 €', 'Zwischensumme 99,99 €',
  ]);
  assert.equal(t.kind, 'invoice');
  assert.equal(t.amount, 29.99);
  assert.equal(t.invoiceNumber, '9876543210');
  assert.equal(t.customerNumber, '123 456 7890');
  assert.equal(t.documentDate, '2026-11-03');
  assert.equal(t.category, 'telekommunikation');

  const v = parseInvoice(['Versicherungsschein-Nr.', 'AS-1234-5678', 'Jahresbeitrag 412,80 EUR']);
  assert.equal(v.contractNumber, 'AS-1234-5678');
  assert.equal(v.amount, 412.8);
  assert.equal(v.kind, 'contract');
});

test('Zeilen zusammenfügen, IBAN, Beträge, Nebenkostenart', () => {
  assert.deepEqual(mergeIntoLines([
    { text: '85,00 €', x: 0.8, y: 0.5, height: 0.02 },
    { text: 'Rechnungsbetrag', x: 0.1, y: 0.505, height: 0.02 },
    { text: 'Rechnung', x: 0.1, y: 0.1, height: 0.03 },
  ]), ['Rechnung', 'Rechnungsbetrag  85,00 €']);
  assert.ok(isValidIban('DE89 3704 0044 0532 0130 00'));
  assert.ok(!isValidIban('DE89 3704 0044 0532 0130 01'));
  assert.deepEqual(findAmounts('Summe 1.234,56 € inkl. 19 % MwSt'), [1234.56]);
  assert.deepEqual(findAmounts('am 01.02.2026 abgebucht'), []);
  assert.deepEqual(findAmounts('Total 12.50 €'), [12.5]);
  assert.equal(detectUtility('Abschlag Strom Kd-Nr 4711'), 'strom');
  assert.equal(detectUtility('Erdgas Lieferung'), 'gas');
  assert.equal(detectUtility('Grundbesitzabgaben 2026'), 'grundsteuer');
  assert.equal(detectUtility('Betriebskostenabrechnung 2025'), 'betriebskosten');
  assert.equal(detectUtility('REWE Markt'), null);
});

// ---------- Zuordnung ----------

const strom = { id: 'strom', name: 'Strom', provider: 'Stadtwerke München', contractNumber: 'STR-2024-0815', customerNumber: '4711', iban: null, keywords: [], amount: 78 };
const gas = { id: 'gas', name: 'Gas', provider: 'Stadtwerke München', contractNumber: 'GAS-99', customerNumber: null, iban: null, keywords: [], amount: 55 };
const handy = { id: 'handy', name: 'Handy', provider: 'Telekom Deutschland', contractNumber: null, customerNumber: null, iban: null, keywords: [], amount: 29.99 };
const pay = (id, date, amount, counterparty, purpose) => ({ id, date, amount, counterparty, counterpartyIban: null, purpose });

test('Zahlungen werden dem richtigen Vertrag zugeordnet', () => {
  assert.equal(bestContractForPayment(pay('1', '2026-11-02', -78, 'STADTWERKE MUENCHEN', 'Abschlag Kd-Nr 4711'), [strom, gas, handy]).id, 'strom');
  assert.equal(bestContractForPayment(pay('2', '2026-11-02', -55, 'Stadtwerke München', 'Abschlag'), [strom, gas]).id, 'gas');
  assert.equal(bestContractForPayment(pay('3', '2026-11-02', -23.45, 'REWE Markt GmbH', 'Kartenzahlung'), [strom, gas, handy]), null);
});

test('Beleg wird Vertrag und Zahlung zugeordnet', () => {
  const receipt = {
    text: 'Stadtwerke München GmbH Jahresabrechnung Strom Kundennummer 4711', issuer: 'Stadtwerke München GmbH', amount: 112.37,
    date: '2026-10-14', dueDate: '2026-10-28', invoiceNumber: '2026-778812', contractNumber: null, customerNumber: '4711', iban: null,
  };
  assert.equal(bestContractForReceipt(receipt, [strom, gas, handy]).id, 'strom');
  const payments = [
    pay('a', '2026-10-28', -112.37, 'Stadtwerke München', 'Nachzahlung Rg 2026-778812'),
    pay('b', '2026-10-02', -78, 'Stadtwerke München', 'Abschlag'),
    pay('c', '2026-10-28', -112.37, 'Amazon', 'Bestellung'),
  ];
  assert.equal(bestPaymentForReceipt(receipt, payments).id, 'a');
  // Nur Betrag und Datum gleich (fremder Empfänger) -> keine automatische Zuordnung
  assert.equal(bestPaymentForReceipt(receipt, [payments[2]]), null);
  const telekom = { text: 'Rechnung', issuer: 'Telekom Deutschland GmbH', amount: 49.99, date: '2026-11-03', dueDate: null, invoiceNumber: null, contractNumber: null, customerNumber: null, iban: null };
  assert.equal(bestPaymentForReceipt(telekom, [pay('x', '2026-11-05', -29.99, 'Telekom Deutschland GmbH', 'Mobilfunk')]), null);
  // Guthaben aus Jahresabrechnung darf nicht dem normalen Abschlag zugeordnet werden
  const credit = { text: 'Vattenfall Jahresabrechnung', issuer: 'Vattenfall Europe Sales GmbH', amount: -46.2, date: '2026-11-12', dueDate: null,
    invoiceNumber: 'VF-2026-55120', contractNumber: '88001234', customerNumber: null, iban: null };
  assert.equal(bestPaymentForReceipt(credit, [pay('y', '2026-11-02', -64, 'Vattenfall Europe Sales', 'Abschlag Gas Vertragskonto 88001234')], null, new Set(['y'])), null);
  assert.equal(bestPaymentForReceipt(credit, [pay('z', '2026-11-20', 46.2, 'Vattenfall Europe Sales', 'Guthaben VF-2026-55120')]).id, 'z');
});

// ---------- Kredite ----------

test('Ratenkredit wird erkannt', () => {
  const lines = [
    'Anleitung POSTIDENT-Verfahren',
    'Vom Abschluss trennen Sie jetzt nur noch wenige Schritte',
    'Checkliste für die Rücksendung Ihrer Unterlagen an die Creditplus Bank',
    'Anfragenummer:            900000000001',
    'Verbraucherinformation für den Ratenkredit',
    'Kreditart   Ratenkredit mit gebundenem Zinssatz und festen Raten',
    'Laufzeit des Kreditvertrages:      36 Monate.',
    'des auf die Lieferung des Kaufgegenstandes folgenden Monats leisten: 36 Raten zu',
    'jew. 118,45 €.',
    'ergeben den Gesamtbetrag i. H. v.     €   4.264,20',
    'Sollzinssatz (jährlich, gebunden für die Vertragslaufzeit):    0,00 %',
    'Effektiver Jahreszinssatz:   0,00 %',
    'Kreditvertrag zur Finanzierung von Waren',
    'Nettodarlehensbetrag (=Finanzierungsbetrag)   €   4.264,20',
    '35 Raten jeweils fällig am 1. des Monats   €   118,45',
    'Voraussichtliche Kreditauszahlung   18.06.2026',
    'Ab einem Gesamtbetrag von über 400 € fällt eine Gebühr an',
    'Gläubiger-Identifikationsnummer  der  Bank:  DE12ZZZ0000012  3456',
    'Mandatsreferenznummer:   2026010100001X',
    'Kontoinhaber Sparkasse Musterstadt',
  ];
  const r = parseInvoice(lines);
  assert.equal(r.kind, 'contract');
  assert.equal(r.category, 'kredite');
  assert.equal(r.issuer, 'Creditplus Bank');
  assert.equal(r.amount, 4264.2);
  assert.equal(r.contractNumber, '900000000001');
  assert.equal(r.mandateReference, '2026010100001X');
  assert.equal(r.creditorId, 'DE12ZZZ00000123456');
  assert.equal(r.loan.installment, 118.45);
  assert.equal(r.loan.installmentsCount, 36);
  assert.equal(r.loan.firstRate, '2026-07-01');
  assert.equal(r.loan.interestRate, 0);
  assert.equal(r.loan.total, 4264.2);
});

test('Kreditrate per Lastschrift wird über Mandat/Gläubiger-ID zugeordnet', () => {
  const kredit = { id: 'k', name: 'Ratenkredit Creditplus', provider: 'Creditplus Bank', contractNumber: '900000000001', customerNumber: null,
    iban: null, keywords: [], amount: 118.45, mandateReference: '2026010100001X', creditorId: 'DE12ZZZ00000123456' };
  const other = { id: 'o', name: 'Handy', provider: 'Telekom', contractNumber: null, customerNumber: null, iban: null, keywords: [], amount: 29.99 };
  const viaMandate = { id: '1', date: '2026-08-01', amount: -118.45, counterparty: 'CREDITPLUS BANK AG', counterpartyIban: null,
    purpose: 'Rate 08/2026', reference: '2026010100001X DE12ZZZ00000123456' };
  assert.equal(bestContractForPayment(viaMandate, [kredit, other]).id, 'k');
  const viaCreditorOnly = { ...viaMandate, counterparty: 'Unbekannt', reference: 'DE12ZZZ00000123456' };
  assert.equal(bestContractForPayment(viaCreditorOnly, [kredit, other]).id, 'k');
  assert.equal(categorize('Creditplus Bank', 'Rate 08/2026', -118.45), 'kredite');
});

test('Sparkasse CSV liefert Mandatsreferenz und Gläubiger-ID', () => {
  const csv = `"Auftragskonto";"Buchungstag";"Valutadatum";"Buchungstext";"Verwendungszweck";"Glaeubiger ID";"Mandatsreferenz";"Kundenreferenz (End-to-End)";"Sammlerreferenz";"Lastschrift Ursprungsbetrag";"Auslagenersatz Ruecklastschrift";"Beguenstigter/Zahlungspflichtiger";"Kontonummer/IBAN";"BIC (SWIFT-Code)";"Betrag";"Waehrung";"Info"
"DE00";"01.08.26";"01.08.26";"FOLGELASTSCHRIFT";"Rate";"DE12ZZZ00000123456";"2026010100001X";"";"";"";"";"Creditplus Bank";"";"";"-118,45";"EUR";"Umsatz gebucht"`;
  assert.equal(parse(csv)[0].reference, '2026010100001X DE12ZZZ00000123456');
});

test('Unplausibler Kredit-Gesamtbetrag wird verworfen', () => {
  const r = parseInvoice([
    'Hanseatic Bank', 'Ratenkredit Kreditvertrag', 'Sollzinssatz 0,00 %', 'Nettodarlehensbetrag 1.853,50 €',
    'Gesamtbetrag der ersten Rate 168,90 €', '11 Raten zu je 168,50 €',
  ]);
  assert.equal(r.loan.installment, 168.5);
  assert.equal(r.loan.installmentsCount, 11);
  assert.equal(r.loan.total, 1853.5);
});

test('Gescannter Kreditvertrag mit Schlussrate (Texterkennung mit Störzeichen)', () => {
  const r = parseInvoice([
    'HANSEATIC BANK',
    'Kreditvertrag zur unentgeltlichen Finanzierung von Waren/',
    'I. Kreditvertrag zur Finanzierung von Waren/Dienstleistungen',
    '2.022,40 Euro |[ Effekt. Jahreszins % | 0,00 %       | 1BAN| DE00',
    '|- Anzahlung [0,00 Euro       Sollzinssatz für      0,00 %        BIC | XXXX',
    '= Gesamtkreditbetrag | 2.022,40 Euro     WS gesamle   it',
    '+ Zinsen                    0,00 Euro      Raten je         168,50 Euro   | |          zum je %.eines Monats',
    '| = Gesamtbetrag | Gesamtbetrag         | 2.022,40 Euro | Euro     Rate von        168,90 Euro   | am |   01.09.2027   \\',
    'Der Kunde befreit die HANSEATIC BANK insoweit auch vom Bankgeheimnis.',
    'Internet www.hanseaticbank.de',
  ]);
  assert.equal(r.issuer, 'Hanseatic Bank');
  assert.equal(r.category, 'kredite');
  assert.equal(r.loan.total, 2022.4);
  assert.equal(r.loan.installment, 168.5);
  assert.equal(r.loan.installmentsCount, 12);
  assert.deepEqual(r.loan.finalRate, { amount: 168.9, date: '2027-09-01' });
  assert.equal(r.loan.firstRate, '2026-10-01');
});

test('Tilgungsplan mit endfälliger Schlussrate', () => {
  const rows = [];
  let balance = 165000;
  for (let n = 1; n <= 119; n++) {
    const interest = Math.round(balance * 0.0415 / 12 * 100) / 100;
    const principal = Math.round((1215 - interest) * 100) / 100;
    balance = Math.round((balance - principal) * 100) / 100;
    const [y, m] = [2024 + Math.floor((2 + n) / 12), ((2 + n) % 12) + 1];
    const fmt = (v) => v.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    rows.push(`   ${n}   15.${String(m).padStart(2, '0')}.${y}     1.215,00    ${fmt(principal)}    ${fmt(interest)}    0,00    ${fmt(balance)}`);
  }
  const lines = [
    'Tilgungsplan', 'Berechung des indikativen Finanzierungsverlaufs        Kundennummer : 12345',
    '                                                    Vorgangsnummer :  12345-300',
    'Kreditbetrag                 165.000,00 EUR    Zahlung am                  15.03.2024',
    'Jährliche Profitrate der Bank          4,15%   Regelrate                 1.215,00 EUR',
    'Effektive jährliche Profitrate der Bank 4,23%   Anzahl Regelraten                  119',
    'Höhe der letzten Rate        70.576,78 EUR', 'Fälligkeit der letzten Rate   15.03.2034',
    'Zu zahlender Gesamtbetrag    215.161,78 EUR', '   Nr.   Fälligkeit   Zahlung  Tilgungsanteil  Profitanteil  Sonstige Kosten  Offener Betrag',
    '         15.03.2024                                     165.000,00',
    ...rows,
    `   120   15.03.2034    70.576,78   ${balance.toLocaleString('de-DE', { minimumFractionDigits: 2 })}   243,24   0,00   0,00`,
    'Anlage zum Kreditvertrag',
  ];
  const r = parseInvoice(lines);
  assert.equal(r.category, 'kredite');
  assert.equal(r.contractNumber, '12345-300');
  assert.equal(r.loan.isSchedule, true);
  assert.equal(r.loan.installment, 1215);
  assert.equal(r.loan.installmentsCount, 120);
  assert.equal(r.loan.firstRate, '2024-04-15');
  assert.deepEqual(r.loan.finalRate, { amount: 70576.78, date: '2034-03-15' });
  assert.equal(r.loan.total, 215161.78);
  assert.equal(r.loan.netAmount, 165000);
  assert.equal(r.loan.interestRate, 4.15);
  assert.equal(r.loan.effectiveRate, 4.23);
  assert.equal(r.loan.schedule.length, 120);
  assert.equal(r.loan.schedule[0].balance < 165000, true);
});

test('Finanzierung mit Profitrate, endfälligem Teil und Hausbank im Mandat', () => {
  const r = parseInvoice([
    'Rahmenvertrag', 'SKG Bank AG', 'Vorgangsnummer: 12345-300',
    'Kreditgeber             SKG Bank AG',
    'Kreditbetrag und Währung: 165.000,00     EUR', 'Laufzeit des Kredit   120',
    'Die Profitrate von 4,15 % jährlich bei einer Laufzeit von 10 Jahren und 0 Monaten',
    'Zurückzuzahlender Gesamtbetrag:           215.161,78',
    '200.000,00. In der Regel erhalten SKG Bank AG Kunden eine feste nominale Profitrate von 2,49% p.a.',
    'und eine effektive jährliche Profitrate von 2,55% p.a. bei einer Laufzeit der Finanzierung von 10 Jahren.',
    'Die für Ihren Kredit geltende effektive jährliche Profitrate beträgt        4,23',
    'Anzahl der Zahlungen: 120', '5. Höhe der einzelnen Raten', '1.215,00   EUR',
    'müssen Sie eine gesonderte Regelung für die Tilgung der Schuld von 70.576,78         Euro',
    'Gläubiger-Identifikationsnummer DE55SKG00000234567', 'Kreditinstitut des Kontoinhabers: Sparkasse Musterstadt', 'Sparkasse Musterstadt',
    'Kreditvertrag', 'Tilgungsplan siehe Anlage',
  ]);
  assert.equal(r.issuer, 'SKG Bank');
  assert.equal(r.contractNumber, '12345-300');
  assert.equal(r.creditorId, 'DE55SKG00000234567');
  assert.equal(r.loan.installment, 1215);
  assert.equal(r.loan.installmentsCount, 120);
  assert.equal(r.loan.total, 215161.78);
  assert.equal(r.loan.finalRate.amount, 70576.78);
  assert.equal(r.loan.interestRate, 4.15);
  assert.equal(r.loan.effectiveRate, 4.23);
});

test('Prozentwerte sind keine Beträge', () => {
  assert.deepEqual(findAmounts('Profitrate 4,15 % jährlich, Rate 1.215,00 EUR'), [1215]);
});

// ---------- PDF-Kontoauszug ----------
import { parseStatement } from '../web/js/logic/statement.js';

test('PDF-Kontoauszug mit Saldo, Folgezeilen und Seitenumbruch', () => {
  const r = parseStatement([
    'Muster Bank AG - Musterallee 1 - 12345 Musterstadt  Service Center der Muster Bank',
    'Alter Kontostand (EUR)  0,15', 'Neuer Kontostand (EUR)  3.118,40',
    'Kontoauszug : Girokonto 01.01.2024-30.11.2026', 'Kontoinhaber : Herr Max Muster  30.11.2026',
    'Auszug  IBAN  BIC', '26 - 11  DE89 3704 0044 0532 0130 00  MUSTDEFFXXX',
    'Buchung  Valuta  Vorgang/Buchungstext  Betrag (EUR)  Saldo (EUR)',
    '08.04.2024  08.04.2024  166; SGS; Max Muster Erika Muster;;;  18.000,00  18.000,15',
    'DE02120300000000202051; DUISDE33XXX;;;;;;',
    '12.04.2024  12.04.2024  VO202400001 Gebühr Zahlungseingang  -10,00  17.990,15',
    'Muster Bank AG  Amtsgericht Musterstadt', 'Musterallee 1  HRB 12345', 'Seite:1/12',
    'Buchung  Valuta  Vorgang/Buchungstext  Betrag (EUR)  Saldo (EUR)',
    '15.05.2025  15.05.2025  105; SLS-CORE; Stadtwerke Musterstadt  -72,36  17.917,79',
    'Aktiengesellschaft; 100200300,', 'Schmutzwassergebuehr;', 'DE02120300000000202051; DUISDE33XXX;',
    'B1000000001 K100200300;', 'DE77ZZZ00000012345;;;;',
    '03.06.2025  03.06.2025  Kreditrateneinzug Kreditkonto-Nr.12345-301 Rate  1.215,00  16.702,79',
    'Nr.10',
  ]);
  assert.equal(r.rows.length, 4);
  assert.equal(r.bank, 'Muster Bank');
  assert.equal(r.iban, 'DE89370400440532013000');
  assert.equal(r.closingBalance, 3118.4);
  assert.equal(r.warnings, 0);
  assert.equal(r.rows[0].category, 'umbuchung');
  assert.equal(r.rows[2].counterparty, 'Stadtwerke Musterstadt Aktiengesellschaft');
  assert.equal(r.rows[2].amount, -72.36);
  assert.equal(r.rows[2].counterpartyIban, 'DE02120300000000202051');
  assert.equal(r.rows[2].reference, 'B1000000001 K100200300 DE77ZZZ00000012345');
  // Vorzeichen fehlt im Text, wird aber über den Saldo korrigiert
  assert.equal(r.rows[3].amount, -1215);
  assert.equal(r.rows[3].counterparty, 'Muster Bank');
  assert.match(r.rows[3].purpose, /Kreditrateneinzug .* Nr\.10/);
});

test('Kredit: Auszahlung und Anzahlung werden nicht als Rate zugeordnet', () => {
  const kredit = { id: 'k', name: 'Finanzierung', provider: 'Muster Bank', category: 'kredite', contractNumber: '12345-300', customerNumber: '12345',
    iban: null, keywords: [], amount: 1215, finalRateAmount: 70576.78 };
  const pay = (amount, purpose) => ({ id: purpose, date: '2025-06-02', amount, counterparty: 'Muster Bank', counterpartyIban: null, purpose });
  assert.equal(bestContractForPayment(pay(-1215, 'Kreditrateneinzug Kreditkonto-Nr.12345-301 Rate Nr.10'), [kredit]).id, 'k');
  assert.equal(bestContractForPayment(pay(-20000, 'Projektzahlung-Kundenanzahlungsbetrag 12345 - 301'), [kredit]), null);
  assert.equal(bestContractForPayment(pay(180000, 'Vertrag 12345-300'), [kredit]), null);
  assert.equal(bestContractForPayment(pay(-70576.78, 'Kreditrateneinzug Rate Nr.120'), [kredit]).id, 'k');
});

test('Kredit: aufgeteilte Rate mit Kreditkontonummer wird zugeordnet', () => {
  const kredit = { id: 'k', name: 'Finanzierung', provider: 'Muster Bank', category: 'kredite', contractNumber: '12345-300', customerNumber: '12345',
    iban: null, keywords: [], amount: 1215, finalRateAmount: 70576.78 };
  const pay = (amount, purpose) => ({ id: purpose, date: '2025-06-02', amount, counterparty: 'Muster Bank', counterpartyIban: null, purpose });
  assert.equal(bestContractForPayment(pay(-152.4, 'Kreditrateneinzug Kreditkonto-Nr.12345-301 Rate Nr.12'), [kredit]).id, 'k');
  assert.equal(bestContractForPayment(pay(-152.4, 'Gebühr'), [kredit]), null);
});

test('Zwei Kredite beim selben Kreditgeber werden über Mandat bzw. Rate getrennt', () => {
  const base = { provider: 'Creditplus Bank', category: 'kredite', customerNumber: null, iban: null, keywords: [], creditorId: 'DE12ZZZ00000123456' };
  const a = { ...base, id: 'a', name: 'Kredit A', contractNumber: '111111111111', mandateReference: 'MANDAT-A-1', amount: 118.45 };
  const b = { ...base, id: 'b', name: 'Kredit B', contractNumber: '222222222222', mandateReference: 'MANDAT-B-2', amount: 89.9 };
  const pay = (amount, reference, purpose = 'Rate') => ({ id: `${amount}${reference}`, date: '2026-08-01', amount, counterparty: 'CREDITPLUS BANK AG', counterpartyIban: null, purpose, reference });
  // Mit Mandatsreferenz: eindeutig
  assert.equal(bestContractForPayment(pay(-118.45, 'MANDAT-A-1 DE12ZZZ00000123456'), [a, b]).id, 'a');
  assert.equal(bestContractForPayment(pay(-89.9, 'MANDAT-B-2 DE12ZZZ00000123456'), [a, b]).id, 'b');
  // Nur Kredit A angelegt: Rate von B (anderes Mandat) darf nicht bei A landen – auch nicht als „Teilrate“
  assert.equal(bestContractForPayment(pay(-89.9, 'MANDAT-B-2 DE12ZZZ00000123456'), [a]), null);
  // Ohne Mandat in den Verträgen: Betrag entscheidet, kleinere Rate ist keine Teilrate von A
  const a2 = { ...a, mandateReference: null };
  assert.equal(bestContractForPayment(pay(-89.9, 'DE12ZZZ00000123456'), [a2]), null);
  assert.equal(bestContractForPayment(pay(-118.45, 'DE12ZZZ00000123456'), [a2]).id, 'a');
  // Ähnliche Raten (5 % Unterschied) ohne Nummer: nicht zuordnen
  assert.equal(bestContractForPayment(pay(-112.5, 'DE12ZZZ00000123456'), [a2]), null);
});

test('Energie-Jahresabrechnung: Nummern in Tabellenspalten, Guthaben, neuer Abschlag, Mandat im Text', () => {
  const r = parseInvoice([
    'Muster Gas GmbH, 12345 Musterstadt  Wir freuen uns auf Ihren Besuch',
    'Kundennummer  Vertragsnummer', '55500022  1000000001', '(bitte diese Nummer bei', 'Überweisungen angeben)',
    '<<  14.09.2026', 'Rechnung', 'Menge  netto  MwSt  brutto  Wir überweisen Ihr Guthaben am  22.09.2026',
    'Gas  11.218,6 kWh  1.102,50  209,48  1.311,98  MUSTER BANK AG',
    'Rechnungsbetrag  1.102,50  209,48  1.311,98  IBAN DE29**************0001',
    'geleisteten Abschlagszahlungen (19 % MwSt.)', '-1.050,00  -199,50  -1.249,50',
    'Ihr Guthaben  93,10',
    'Musterstraße 1  Vertragsnummer  Rechnung vom  14.09.2026', '12345 Musterstadt  1000000001  Seite  2',
    'Abrechnungszeitraum vom 01.09.2025 - 31.08.2026',
    'Rechnungsbetrag Gas  1.311,98', 'ausgeglichene Abschlagszahlungen Gas  -1.249,50', 'Restbetrag Gas  62,48',
    'Rechnungsbetrag insgesamt um 18,40 Euro brutto verringert hat.',
    'Übersicht Abschlagsbeträge und Fälligkeiten',
    'Abschlagsbetrag  netto  MwSt  MwSt  brutto  Der Abschlagsbetrag ist erstmals am',
    'Euro  %  Euro  Euro  01.10.2026  fällig und danach jeweils zum  1.', 'Gas',
    '01.10.2026  89,08  19 %  16,92  106,00  Terminen über das Mandat  MGG-55500022-',
    '1000000001-1  zur Gläubiger-', 'Identifikationsnummer DE41ZZZ00000098765 per Lastschrift',
  ]);
  assert.equal(r.kind, 'annualStatement');
  assert.equal(r.issuer, 'Muster Gas GmbH');
  assert.equal(r.amount, -93.1);
  assert.equal(r.contractNumber, '1000000001');
  assert.equal(r.customerNumber, '55500022');
  assert.equal(r.newInstallment, 106);
  assert.equal(r.mandateReference, 'MGG-55500022-1000000001-1');
  assert.equal(r.creditorId, 'DE41ZZZ00000098765');
  assert.equal(r.utilityKind, 'gas');
  assert.equal(r.periodStart, '2025-09-01');
});

test('PDF-Auszug: Mandat steht vor der IBAN, wechselnde Referenz nach der BIC wird nicht als Mandat genommen', () => {
  const r = parseStatement([
    'Muster Bank AG - Musterallee 1', 'Kontoinhaber : Herr Max Muster',
    'Buchung  Valuta  Vorgang/Buchungstext  Betrag (EUR)  Saldo (EUR)',
    '01.10.2025  01.10.2025  105; SLS-CORE; Muster Gas GmbH; Abschlag  -101,00  4.120,55',
    '(Gas) September / 2025 Kunden-Nr. 55500022 /', '1000000001; MGG-55500022-1000000001-1;',
    'DE02120300000000202051; COBADEFF;', 'A1.55500022.1000000001.10000001;', 'DE41ZZZ00000098765;;;;',
    '03.11.2025  03.11.2025  105; SLS-CORE; Muster Gas GmbH; Abschlag  -101,00  4.019,55',
    '(Gas) Oktober / 2025 Kunden-Nr. 55500022 /', '1000000001; MGG-55500022-1000000001-1;',
    'DE02120300000000202051; COBADEFF;', 'A1.55500022.1000000001.10000002;', 'DE41ZZZ00000098765;;;;',
  ]);
  assert.equal(r.rows[0].reference, 'MGG-55500022-1000000001-1 DE41ZZZ00000098765');
  const gas = { id: 'gas', name: 'Gas', provider: 'Muster Gas GmbH', category: 'nebenkosten', contractNumber: '1000000001', customerNumber: '55500022',
    mandateReference: 'MGG-55500022-1000000001-1', creditorId: 'DE41ZZZ00000098765', iban: null, keywords: [], amount: 106 };
  for (const row of r.rows) assert.equal(bestContractForPayment({ id: row.key, ...row }, [gas]).id, 'gas');
});

test('Abrechnung wird nicht dem Kredit der Hausbank zugeordnet, nur weil die Bank im Text steht', () => {
  const kredit = { id: 'kt', name: 'Finanzierung Muster Bank', provider: 'Muster Bank', category: 'kredite', contractNumber: '12345-300', customerNumber: '12345',
    mandateReference: null, creditorId: 'DE55SKG00000234567', iban: null, keywords: [], amount: 1215, loanTotal: 215161.78 };
  const receipt = { text: 'Muster Gas GmbH Rechnung Wir überweisen Ihr Guthaben am 22.09.2026 auf folgendes Bankkonto: MUSTER BANK AG IBAN DE29****0001',
    issuer: 'Muster Gas GmbH', amount: -93.1, date: '2026-09-14', dueDate: null, invoiceNumber: null, contractNumber: '1000000001',
    customerNumber: '55500022', iban: null, mandateReference: 'MGG-55500022-1000000001-1', loanTotal: null, loanInstallment: null,
    category: 'nebenkosten', utilityKind: 'gas' };
  assert.equal(bestContractForReceipt(receipt, [kredit]), null);
  const gas = { id: 'gas', name: 'Gas', provider: 'Muster Gas GmbH', category: 'nebenkosten', contractNumber: null, customerNumber: null,
    mandateReference: null, creditorId: null, iban: null, keywords: [], amount: 101, utilityKind: 'gas' };
  assert.equal(bestContractForReceipt(receipt, [kredit, gas]).id, 'gas');
});

test('Begrüßungsschreiben mit Abschlagsplan ist ein Vertrag, keine Jahresabrechnung', () => {
  const r = parseInvoice([
    'Beispiel Energie GmbH · Postfach 1 · 12345 Musterstadt  So erreichen Sie uns:',
    'Herrn', 'Max Muster  Serviceportal:', 'Musterstraße 1  Einfach online', '12345 Musterstadt  einloggen.',
    'Es ist soweit:', 'Wir beliefern Sie mit Strom  Beispiel Energie GmbH', 'Postfach 1',
    'Vertragsnummer', '400000001', 'Rechnungsnummer',
    'Sehr geehrter Herr Muster,  400 000 001 000 000 01', 'seit  dem 1.  September  2026 sind wir als Ihr Energieversorger an Ihrer Seite.  25.09.2026',
    'l  Der  erste Abschlag  in Höhe von  79,00  Euro  ist zum  15. Oktober 2026  fällig.',
    'l  Mitte August  2027 bekommen Sie Ihre erste Jahresrechnung.',
    'l  Der Neukundenbonus in Höhe von 120,00  Euro wird Ihnen in der ersten', 'Jahresrechnung gutgeschrieben.',
    'zum  Lieferbeginn 1.  September  2026  mit.',
    'Ust.-Id.-Nr. DE000000000 · Gläubiger Id. DE23BSP00000012345 · Beispielbank',
    'Ihr Abschlag im Überblick', 'Abschlag:  79,00 €  pro Monat brutto = 66,39 € (netto) + 12,61 € (19% Umsatzsteuer)',
    'SEPA-Mandat EXAMPLE-100000001-400000001-1 ab:',
  ]);
  assert.equal(r.kind, 'contract');
  assert.equal(r.issuer, 'Beispiel Energie GmbH');
  assert.equal(r.amount, 79);
  assert.equal(r.newInstallment, 79);
  assert.equal(r.contractNumber, '400000001');
  assert.equal(r.documentDate, '2026-09-25');
  assert.equal(r.contractStart, '2026-09-01');
  assert.equal(r.mandateReference, 'EXAMPLE-100000001-400000001-1');
  assert.equal(r.utilityKind, 'strom');
});

// ---------- Kommunale Bescheide ----------

test('Gebührenbescheid: Aussteller aus der Unterschrift, Abrechnungskonto, Bescheid-Nr., Raten pro Quartal', () => {
  const r = parseInvoice([
    'Elektronische Bekanntgabe', 'Frau/Herrn/Firma  02.01.2026', 'Max Muster', 'Musterweg 1  Kundennummer:', '11122233',
    '12345 MUSTERSTADT  Abrechnungskonto:  55500011', 'Bescheid-Nr.:  70000000001', '(bitte bei Zahlung angeben)',
    'Straßenreinigungsgebührenbescheid', 'für das Grundstück Musterweg 1',
    'für das o. g. Grundstück sind für den Zeitraum 01.01.2026 bis 31.12.2026 die nachfolgend aufgeführten',
    'Straßenreinigungsgebühren insgesamt  120,00 EUR', 'Die Gebühren werden fällig:',
    '15.02.2026  15.05.2026  15.08.2026  15.11.2026', '30,00 EUR  30,00 EUR  30,00 EUR  30,00 EUR',
    'Von Ihnen bereits geleistete Zahlungen sind in diesem Bescheid nicht berücksichtigt.',
    'IBAN XXXXXXXXXXXXXXXXXX0000 bei der Musterbank abbuchen. Ihre Mandatsreferenz', 'lautet: MUSTER000000000001.',
    'Mit freundlichen Grüßen', 'Musterbetriebe Musterstadt - AöR', 'Seite 2 von 2',
  ]);
  assert.equal(r.issuer, 'Musterbetriebe Musterstadt - AöR');
  assert.equal(r.kind, 'invoice');
  assert.equal(r.utilityKind, 'strassenreinigung');
  assert.equal(r.contractNumber, '55500011');
  assert.equal(r.customerNumber, '11122233');
  assert.equal(r.invoiceNumber, '70000000001');
  assert.equal(r.mandateReference, 'MUSTER000000000001');
  assert.equal(r.amount, 120);
  assert.equal(r.newInstallment, 30);
  assert.equal(r.installmentInterval, 'quarterly');
  assert.equal(r.periodStart, '2026-01-01');
});

test('Grundsteuerbescheid: Stadt als Aussteller, Nummer in Zifferngruppen, Raten der Folgejahre, Kundenkonto ist keine Anbieter-IBAN', () => {
  const r = parseInvoice([
    'Der Oberbürgermeister', 'Amt für Steuern',
    '|   1-3 Stadtverwaltung Musterstadt, 12345 Musterstadt',
    '|              Grundsteuer B  Vertragsgegenstand  Bei Rückfragen und',
    '|  Max Muster      123 456 789 012     Zahlungen unbedingt', '10.04.2026', 'Grundsteuerbescheid',
    'Zukünftig werden im laufenden Jahr fällig:', 'am 15.05.2026   150,00 EUR (2. Quartal plus Erhöhungsbetrag 1. Quartal)',
    'am 15.08.2026   120,00 EUR', 'am 15.11.2026   120,00 EUR',
    'Dieser Bescheid bleibt solange wirksam, bis er durch einen neuen Bescheid ersetzt wird.',
    'Für die Folgejahre werden jeweils fällig am:', '15.02.   120,00 EUR', '15.05.   120,00 EUR', '15.08.   120,00 EUR', '15.11.   120,00 EUR',
    'angegebenen Fälligkeitsterminen von dem Konto DE89 3704 0044 0532 0130 00 bei der Musterbank abgebucht.',
    'Bank: Sparkasse Musterstadt, IBAN: DE02 1203 0000 0000 2020 51',
    'Hebesatzsatzung vom 11.07.2001 - Amtsblatt Nr. 24 vom 10.08.2001',
  ]);
  assert.equal(r.issuer, 'Stadt Musterstadt');
  assert.equal(r.utilityKind, 'grundsteuer');
  assert.equal(r.contractNumber, '123456789012');
  assert.equal(r.iban, 'DE02120300000000202051');
  assert.equal(r.newInstallment, 120);
  assert.equal(r.installmentInterval, 'quarterly');
  assert.equal(r.periodStart, null);
});

test('Begrüßungsschreiben Wasser: "kommender Abrechnungszeitraum" ist kein Ergebnis, Abschläge im Fließtext', () => {
  const r = parseInvoice([
    'Musterwerke Musterstadt AG · Postfach 1 · 12345 Musterstadt', 'Datum', '21.02.2026',
    'Vertragskonto-Nummer:  300000001  (bei Zahlung und Schriftverkehr bitte angeben)',
    'Willkommen bei den Musterwerken - Ihre Vertragsdaten',
    'Ihr Vertrag für  Wasser  ist  seit  dem  02.01.2026  gültig.',
    'informieren  Sie  uns,  wenn  Sie  für  den  kommenden  Abrechnungszeitraum  einen  höheren  Verbrauch  erwarten.',
    'Preis  Euro/Jahr  Cent/m³', 'Grundpreis und Arbeitspreis (brutto)  42,00  109,00  250,00',
    'Die  Abschläge  in  Höhe  von  35  €  werden  zum  01.04.2026,  01.05.2026,  01.06.2026,',
    '01.07.2026 und 01.08.2026 fällig.',
  ]);
  assert.equal(r.kind, 'contract');
  assert.equal(r.issuer, 'Musterwerke Musterstadt AG');
  assert.equal(r.contractNumber, '300000001');
  assert.equal(r.amount, 35);
  assert.equal(r.installmentInterval, 'monthly');
  assert.equal(r.contractStart, '2026-01-02');
});

test('Gebührenbescheid mit Verrechnung der Vorauszahlungen ist eine Jahresabrechnung', () => {
  const r = parseInvoice([
    'Kopie', '18.03.2026', 'Musterbetriebe Musterstadt - AöR · Postfach 1 · 12345 Musterstadt', 'Abrechnungskonto:  700000001',
    'Bescheid-Nr.:  800000000001', 'Schmutzwassergebührenbescheid',
    'für  die  o.g.  Verbrauchsstelle  werden  für  den  Zeitraum  01.01.2025  bis  31.12.2025  nachfolgend  aufgeführte',
    'Schmutzwassergebühren  400,00  €', 'abzüglich geleisteter Vorauszahlungen  -360,00 €', 'zuzüglich 1. Vorauszahlung  35,00 €',
    'Gesamtbetrag Schmutzwassergebühren fällig zum 01.04.2026:  75,00  €',
    'Die weiteren Vorauszahlungen werden in Höhe von 35 € festgesetzt und zum 01.05.2026, 01.06.2026, 01.07.2026,',
    '01.08.2026 und 01.09.2026 fällig.', 'Ihre Mandatsreferenznummer lautet: 0400000000700000001.',
    'Gläubiger-ID  DE11 ZZZ0 0000 0123 45',
  ]);
  assert.equal(r.kind, 'annualStatement');
  assert.equal(r.issuer, 'Musterbetriebe Musterstadt - AöR');
  assert.equal(r.contractNumber, '700000001');
  assert.equal(r.newInstallment, 35);
  assert.equal(r.installmentInterval, 'monthly');
  assert.equal(r.mandateReference, '0400000000700000001');
  assert.equal(r.creditorId, 'DE11ZZZ00000012345');
});

test('Gläubiger-ID mit Geschäftsbereichskennung aus Buchstaben und Ziffern', () => {
  assert.equal(findCreditorId(['Gläubiger-ID: DE12A3400000012345']), 'DE12A3400000012345');
  assert.equal(findCreditorId(['IBAN DE02 1203 0000 0000 2020 51']), null);
});

test('Bescheide: anderes Abrechnungskonto = anderer Vertrag; Sammelabbuchung über Bescheid-Nr. trotz geändertem Mandat', () => {
  const haupt = { id: 'h', name: 'Straßenreinigung', provider: 'Musterbetriebe Musterstadt - AöR', category: 'nebenkosten', utilityKind: 'strassenreinigung',
    contractNumber: '55500011', customerNumber: '11122233', mandateReference: 'MUSTER000000000001', creditorId: null, iban: null, keywords: [], amount: 90,
    receiptNumbers: ['70000000001', '70000000002'] };
  const bescheid2 = { text: 'Musterbetriebe Kundennummer 11122233 Abrechnungskonto 55500012', issuer: 'Musterbetriebe Musterstadt - AöR', amount: 20,
    contractNumber: '55500012', customerNumber: '11122233', invoiceNumber: '70000000003', category: 'nebenkosten', utilityKind: 'strassenreinigung' };
  assert.equal(bestContractForReceipt(bescheid2, [haupt]), null);
  const sammel = { id: 's', date: '2026-02-15', amount: -90, counterparty: 'Musterbetriebe Musterstadt AoR', counterpartyIban: null,
    purpose: 'Musterweg 1 B-Nr 70000000001 STR. 30,00 B-Nr 70000000002 ABF. 60,00', reference: 'MUSTER000000000099 DE11ZZZ00000012345' };
  assert.equal(bestContractForPayment(sammel, [haupt]).id, 'h');
  const andere = { ...sammel, id: 'a', amount: -5, purpose: 'Musterweg B-Nr 70000000003 STR. 5,00', reference: 'MUSTER000000000098 DE11ZZZ00000012345' };
  assert.equal(bestContractForPayment(andere, [haupt]), null);
});

test('CSV: Buchungstext „Dauerauftrag“ wird erkannt', () => {
  const csv = 'Buchungstag;Buchungstext;Beguenstigter/Zahlungspflichtiger;Verwendungszweck;Betrag\n01.12.2026;DAUERAUFTRAG;Max Mustermann;Miete;-500,00\n02.12.2026;FOLGELASTSCHRIFT;Beispiel Strom;Abschlag;-60,00\n';
  const rows = parse(csv);
  assert.equal(rows[0].standingOrder, true);
  assert.equal(rows[1].standingOrder, false);
});

test('Versicherung über Vermittler: Aussteller, Nummer, Fälligkeit, Vertragsende', () => {
  const footer = 'Muster Allgemeine Versicherung AG  Bei Fragen zu Ihrem Vertrag  Im Schadenfall';
  const bill = parseInvoice([
    'Seite 1 von 2', 'VM-Nr. 000000-000', 'Herr', 'Max Mustermann', 'Musterstraße 1', '12345 Musterstadt',
    'Beispiel Vergleichsportal für Kfz-Vers. GmbH, kfz@beispiel.de',
    'Bitte stets angeben', 'Versicherungsschein-Nummer', 'Ihre Kfz-Versicherung Basis 1.0  N  AB1 2345 6789 01',
    'Beitragsrechnung vom 24.10.2026', 'Kfz-Haftpflicht  300,00 EUR', 'Kaskoversicherung  500,00 EUR',
    'Ihr am 30.11.2026 fälliger Jahresbeitrag', '800,00 EUR', 'Sie erhalten dann einen geänderten Versicherungsschein', footer,
    'Seite 2 von 2', footer,
  ]);
  assert.equal(bill.kind, 'invoice');
  assert.equal(bill.issuer, 'Muster Allgemeine Versicherung AG');
  assert.equal(bill.contractNumber, 'AB1 2345 6789 01');
  assert.equal(bill.dueDate, '2026-11-30');
  assert.equal(bill.contractEnd, null);
  assert.equal(bill.category, 'versicherungen');

  const end = parseInvoice([
    'Ihr Vermittler:  01.12.2026', 'Beispiel Vergleichsportal für Kfz-Vers. GmbH', 'Versicherungsschein-Nummer', 'AB1 2345 6789 01',
    'Beitragsrechnung zur Löschungsbestätigung vom 30.11.2026', 'Ihr Vertrag ist zum 01.12.2026 beendet.',
    'Gutschrift gesamt  -800,00 EUR', 'Verbleibendes Guthaben  800,00 EUR', 'Freundlich grüßt Sie', 'Ihre Muster Allgemeine Versicherung AG', footer,
  ]);
  assert.equal(end.kind, 'invoice');
  assert.equal(end.issuer, 'Muster Allgemeine Versicherung AG');
  assert.equal(end.contractEnd, '2026-12-01');
  assert.equal(end.amount, -800);
});

test('PDF-Textteile eines Wortes werden ohne Leerzeichen verbunden', () => {
  const f = (text, x, w, extra = {}) => ({ text, x, w, y: 0.5, height: 0.012, em: 0.017, ...extra });
  assert.deepEqual(mergeIntoLines([f('Freundlich gr', 0.1, 0.15), f('ü', 0.25, 0.01), f('ßt Sie', 0.26, 0.06), f('30.11.2026', 0.8, 0.08)]),
    ['Freundlich grüßt Sie  30.11.2026']);
  assert.deepEqual(mergeIntoLines([f('Ihr', 0.1, 0.03, { spaceAfter: true }), f('Vertrag', 0.13, 0.07)]), ['Ihr Vertrag']);
});

test('Weitere Geschäfte: Tankstellen, Discounter, Waschstraße, ganze Wörter', () => {
  const c = (cp, p = null, a = -10) => categorize(cp, p, a);
  assert.equal(c('TOTAL SERVICE STATION/Musterstadt'), 'mobilitaet');
  assert.equal(c('JET Tankstelle 123'), 'mobilitaet');
  assert.equal(c('Beispiel Carwash'), 'mobilitaet');
  assert.equal(c('KODI FILIALE MUSTERSTADT/Beispielstr.'), 'shopping');
  assert.equal(c('Beispiel Supermarkt'), 'lebensmittel');
  assert.equal(c('Döner Haus'), 'restaurant');
  // "=total" nur als ganzes Wort, "christ" nicht in Vornamen
  assert.notEqual(c('Gutachten Totalschaden'), 'mobilitaet');
  assert.equal(c('Christine Beispiel'), 'sonstiges');
  assert.notEqual(c('Hamburger Verkehrsverbund'), 'restaurant');
});

test('Symbole nach Art des Geschäfts', async () => {
  const { merchantIcon } = await import('../web/js/logic/categorizer.js');
  assert.equal(merchantIcon('TOTAL SERVICE STATION/Musterstadt'), '⛽');
  assert.equal(merchantIcon('Beispiel Carwash'), '🧽');
  assert.equal(merchantIcon('Döner Haus'), '🥙');
  assert.equal(merchantIcon('Christine Beispiel'), null);
});

test('Firmenlogos: bekannte Geschäfte → Webadresse', async () => {
  const { merchantDomain, logoUrl } = await import('../web/js/logic/logos.js');
  assert.equal(merchantDomain('TOTAL SERVICE STATION/Musterstadt'), 'totalenergies.de');
  assert.equal(merchantDomain('ALDI SUED'), 'aldi-sued.de');
  assert.equal(merchantDomain('ALDI SE U. CO. KG/Beispielstr.'), 'aldi-nord.de');
  assert.equal(merchantDomain('KODI FILIALE MUSTERSTADT'), 'kodi.de');
  assert.equal(merchantDomain('Erika Beispiel'), null);
  assert.equal(merchantDomain('Gutachten Totalschaden'), null);
  assert.equal(logoUrl('kodi.de'), 'https://icons.duckduckgo.com/ip3/kodi.de.ico');
});

test('gleicher Empfänger, gleicher Betrag, zwei Nummern: zwei Reihen (erfundene Daten)', async () => {
  const { detect, inSeries } = await import('../web/js/logic/detector.js');
  const pay = (date, nr, i) => ({ id: `${date}-${nr}-${i}`, date, amount: -4.62, counterparty: 'Musterstadt Betriebe', purpose: `Strassenreinigung Kassenzeichen ${nr} Beleg ${date.replace(/-/g, '')}${i}`, category: 'nebenkosten' });
  const list = [];
  for (const d of ['2026-02-16', '2026-05-15', '2026-08-17', '2026-11-16']) { list.push(pay(d, '111.222.333', 1), pay(d, '444.555.666', 2)); }
  const found = detect(list, '2026-12-04');
  assert.equal(found.length, 2);
  assert.deepEqual(found.map((f) => f.ref).sort(), ['111222333', '444555666']);
  assert.ok(found.every((f) => f.interval === 'quarterly' && f.paymentIds.length === 4));
  const a = found.find((f) => f.ref === '111222333');
  assert.ok(inSeries(list[0], a) && !inSeries(list[1], a));
  // Ohne Zahlungen am selben Tag bleibt alles wie bisher (eine Reihe)
  const single = detect(list.filter((p) => p.id.endsWith('1')), '2026-12-04');
  assert.equal(single.length, 1); assert.equal(single[0].ref, null);
});

test('Mobilfunk mit gleicher Mandatsreferenz: Verträge nach Nummern getrennt (erfundene Daten)', async () => {
  const { detect } = await import('../web/js/logic/detector.js');
  const make = (stableU) => {
    const list = [];
    const lines = [['K100001', 'U1000001', 3.99, 20], ['K100009', 'U1000002', 7.99, 20], ['K100001', 'U1000003', 7.99, 20], ['K100001', 'U1000004', 9.99, 20], ['K100001', 'U1000005', 26.99, 10]];
    ['2026-09', '2026-10', '2026-11'].forEach((m, mi) => lines.forEach(([k, u, amount, day], li) => list.push({
      id: `${m}-${li}`, date: `${m}-${day}`, amount: -amount, counterparty: 'Muster Mobilfunk GmbH',
      purpose: `${k} ${stableU ? u : `U9${mi}${li}00000`} B9${mi}${li}12345 MUSTER Rechnung`, category: 'telekommunikation',
    })));
    return list;
  };
  for (const stableU of [true, false]) {
    const found = detect(make(stableU), '2026-12-04');
    assert.deepEqual(found.map((f) => f.lastAmount).sort((a, b) => a - b), [3.99, 7.99, 7.99, 9.99, 26.99], `stabile U-Nummer: ${stableU}`);
    assert.ok(found.every((f) => f.paymentIds.length === 3));
  }
});
