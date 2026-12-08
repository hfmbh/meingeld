// Private Darlehen – nur erfundene Beispieldaten
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loanStatus, parseTransferReceipt } from '../web/js/logic/loans.js';

test('Überweisungsbeleg (türkischer Dekont): Datum, Betrag, Gebühren, Empfänger', () => {
  const lines = [
    'DEKONT',
    'MÜŞTERİ NO : 11111111    İŞLEM TARİHİ : 05/03/2027 - 09:30',
    'VALÖR TARİHİ : 05/03/2027',
    'İŞLEM TÜRÜ : PARA TRANSFERİ - HAVALE',
    'GÖNDEREN : MAX MUSTER',
    'ALICI : ERIKA BEISPIEL',
    'ALICI IBAN : TR00 0000 0000 0000 0000 0000 00',
    'İŞLEM TUTARI (EUR) : 250.00',
    'HAVALE ÜCRETİ (EUR) : 0.15',
    'BSMV (EUR) : 0.01',
    'TOPLAM (EUR) : 250.16',
    'REFERANS : 0000TEST0001',
  ];
  assert.deepEqual(parseTransferReceipt(lines), { date: '2027-03-05', amount: 250, fees: 0.16, recipient: 'ERIKA BEISPIEL', reference: '0000TEST0001' });
});

test('Überweisungsbeleg (deutsch): Betrag mit Komma', () => {
  const r = parseTransferReceipt(['Überweisung', 'Ausführungsdatum: 02.04.2027', 'Empfänger: Erika Beispiel', 'Betrag: 1.200,50 EUR']);
  assert.deepEqual([r.date, r.amount, r.fees, r.recipient], ['2027-04-02', 1200.5, 0, 'Erika Beispiel']);
});

test('Darlehensstand: Rest, nächste Rate, Restlaufzeit', () => {
  const loan = { principal: 5000, paidBefore: 1000, rate: 250, dueDay: 5, startDate: '2026-01-05',
    payments: [{ date: '2027-02-05', amount: 250, fees: 0.16 }, { date: '2027-03-05', amount: 250, fees: 0.16 }] };
  const st = loanStatus(loan, '2027-03-20');
  assert.deepEqual([st.paid, st.fees, st.rest, st.nextDue, st.overdue, st.monthsLeft, st.payoff], [1500, 0.32, 3500, '2027-04-05', false, 14, '2028-05-05']);
  const late = loanStatus(loan, '2027-04-10');
  assert.deepEqual([late.nextDue, late.overdue], ['2027-04-05', true]);
  assert.equal(loanStatus({ ...loan, paidBefore: 4500 }, '2027-03-20').nextDue, null, 'abbezahlt');
});
