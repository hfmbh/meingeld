// Realistische Beispieldaten zum Ausprobieren. Alles mit Präfix "demo-" und daher wieder entfernbar.

import { categorize } from './logic/categorizer.js';
import { autoAssign, deleteAccount, deleteContract, deleteReceipt, save, saveMany, state } from './store.js';
import { addDays, addMonths, round2, startOfMonth, today } from './util.js';
import { toast } from './ui.js';

const P = 'demo-';

function seeded(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** Zeichnet ein einfaches Dokument (für den Demo-Beleg). */
async function renderDocument(lines) {
  const canvas = document.createElement('canvas');
  canvas.width = 1240;
  canvas.height = 1754;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#111';
  let y = 160;
  lines.forEach((line, i) => {
    ctx.font = i < 2 ? 'bold 44px Helvetica, Arial, sans-serif' : '34px Helvetica, Arial, sans-serif';
    ctx.fillText(line, 110, y);
    y += i === 1 ? 120 : 64;
  });
  const blob = await new Promise((r) => canvas.toBlob(r, 'image/jpeg', 0.8));
  const small = document.createElement('canvas');
  small.width = 170;
  small.height = 240;
  small.getContext('2d').drawImage(canvas, 0, 0, 170, 240);
  return { blob, thumb: small.toDataURL('image/jpeg', 0.6) };
}

export async function removeDemo(silent = false) {
  for (const r of state.receipts.filter((x) => x.id.startsWith(P))) await deleteReceipt(r);
  for (const c of state.contracts.filter((x) => x.id.startsWith(P))) deleteContract(c);
  for (const a of state.accounts.filter((x) => x.id.startsWith(P))) deleteAccount(a);
  if (!silent) toast('Demo-Daten entfernt');
}

export async function loadDemo() {
  await removeDemo(true);
  const now = today();
  const giro = { id: `${P}giro`, name: 'Demo Girokonto', kind: 'girokonto', iban: 'DE89370400440532013000', openingBalance: 1850, included: true, createdAt: new Date().toISOString() };
  const tagesgeld = { id: `${P}tagesgeld`, name: 'Demo Tagesgeld', kind: 'tagesgeld', iban: 'DE02120300000000202051', openingBalance: 8450, included: true, createdAt: new Date().toISOString() };
  save('accounts', giro, { silent: true });
  save('accounts', tagesgeld, { silent: true });

  const rand = seeded(42);
  const txs = [];
  let counter = 0;
  const add = (date, amount, counterparty, purpose) => {
    if (date > now) return;
    counter++;
    txs.push({
      id: `${P}${counter}`, accountId: giro.id, date, amount: round2(amount), counterparty, counterpartyIban: null, purpose,
      category: categorize(counterparty, purpose, amount), categoryManual: false, manual: false, note: null, contractId: null, contractManual: false,
    });
  };

  for (let mo = 0; mo < 6; mo++) {
    const start = addMonths(startOfMonth(now), -mo);
    const day = (d) => addDays(start, d);
    add(day(0), 2840, 'Muster Software GmbH', `Gehalt ${start.slice(5, 7)}/${start.slice(0, 4)}`);
    add(day(1), -950, 'Hausverwaltung Schmidt', 'Miete Wohnung 3.OG links');
    add(day(1), -250, 'Trade Republic Bank', 'Sparplan ETF MSCI World');
    add(day(2), -78, 'Stadtwerke München', 'Abschlag Strom Kd-Nr 4711');
    add(day(3), -13.99, 'Netflix International B.V.', 'Netflix Monatsabo');
    add(day(4), -10.99, 'Spotify AB', 'Spotify Premium');
    add(day(5), -29.99, 'Telekom Deutschland GmbH', 'Mobilfunk Rechnung');
    add(day(5), -39.95, 'Vodafone GmbH', 'Kabel Internet 250');
    add(day(6), -58, 'DB Vertrieb GmbH', 'Deutschlandticket Abo');
    add(day(7), -24.9, 'McFit GmbH', 'Mitgliedsbeitrag');
    add(day(9), -18.36, 'ARD ZDF Deutschlandradio Beitragsservice', 'Rundfunkbeitrag');
    add(day(10), -6.5, 'HUK-COBURG', 'Haftpflichtversicherung');
    if (mo % 3 === 1) add(day(12), -89.4, 'Stadtkasse München', 'Grundbesitzabgaben Kassenzeichen 5501234');
    const shops = [['REWE Markt GmbH', 12, 85], ['EDEKA Center', 8, 60], ['ALDI SUED', 15, 70], ['LIDL sagt Danke', 10, 55], ['dm-drogerie markt', 5, 35],
      ['Lieferando.de', 18, 42], ['Starbucks', 4, 9], ['AMAZON EU S.A R.L.', 9, 120], ['ARAL Tankstelle', 45, 80], ['Apotheke am Markt', 6, 30]];
    for (let i = 0; i < 22; i++) {
      const [shop, lo, hi] = shops[Math.floor(rand() * shops.length)];
      add(day(Math.floor(rand() * 28)), -(lo + rand() * (hi - lo)), shop, 'Kartenzahlung');
    }
  }
  add(addDays(now, -25), -112.37, 'Stadtwerke München', 'Nachzahlung Jahresabrechnung Strom Kd-Nr 4711 Rg-Nr 2026-778812');
  add(addDays(now, -40), -412.8, 'Allianz Versicherungs-AG', 'Kfz-Versicherung Beitrag');
  saveMany('transactions', txs);

  const contract = (id, data) => ({
    id: `${P}c-${id}`, createdAt: new Date().toISOString(), provider: null, utilityKind: null, contractNumber: null, customerNumber: null,
    iban: null, keywords: null, interval: 'monthly', startDate: null, minimumTermMonths: 0, renewalMonths: 1, noticePeriodMonths: 1,
    endDate: null, cancelled: false, note: null, ...data,
  });
  const contracts = [
    contract('miete', { name: 'Miete Wohnung', provider: 'Hausverwaltung Schmidt', category: 'wohnen', amount: 950, startDate: addMonths(now, -40), noticePeriodMonths: 3 }),
    contract('strom', { name: 'Strom', provider: 'Stadtwerke München', category: 'nebenkosten', amount: 78, contractNumber: 'STR-2024-0815', customerNumber: '4711', startDate: addMonths(now, -20), minimumTermMonths: 12, utilityKind: 'strom' }),
    contract('grundsteuer', { name: 'Grundbesitzabgaben (Müll, Wasser, Grundsteuer)', provider: 'Stadtkasse München', category: 'steuern', amount: 89.4, interval: 'quarterly', contractNumber: '5501234', utilityKind: 'grundsteuer' }),
    contract('rundfunk', { name: 'Rundfunkbeitrag', provider: 'ARD ZDF Deutschlandradio Beitragsservice', category: 'nebenkosten', amount: 18.36, utilityKind: 'rundfunk' }),
    contract('handy', { name: 'Handyvertrag', provider: 'Telekom Deutschland', category: 'telekommunikation', amount: 29.99, contractNumber: 'MF-99812345', startDate: addMonths(now, -22), minimumTermMonths: 24 }),
    contract('internet', { name: 'Kabel Internet 250', provider: 'Vodafone', category: 'telekommunikation', amount: 39.95, startDate: addMonths(now, -9), minimumTermMonths: 24 }),
    contract('kfz', { name: 'Kfz-Versicherung', provider: 'Allianz Versicherungs-AG', category: 'versicherungen', amount: 412.8, interval: 'yearly', contractNumber: 'AS-1234-5678', startDate: addDays(now, -40), minimumTermMonths: 12, renewalMonths: 12 }),
    contract('haftpflicht', { name: 'Haftpflichtversicherung', provider: 'HUK-COBURG', category: 'versicherungen', amount: 6.5, startDate: addMonths(now, -30), minimumTermMonths: 12, renewalMonths: 12, noticePeriodMonths: 3 }),
    contract('netflix', { name: 'Netflix', provider: 'Netflix', category: 'abos', amount: 13.99 }),
    contract('spotify', { name: 'Spotify Premium', provider: 'Spotify', category: 'abos', amount: 10.99 }),
    contract('fitness', { name: 'Fitnessstudio', provider: 'McFit', category: 'freizeit', amount: 24.9, startDate: addMonths(now, -14), minimumTermMonths: 12 }),
  ];
  saveMany('contracts', contracts);

  const lines = [
    'Stadtwerke München GmbH', 'Jahresabrechnung Strom', 'Kundennummer: 4711    Vertragsnummer: STR-2024-0815', 'Rechnungsnummer: 2026-778812',
    `Abrechnungszeitraum ${fmt(addMonths(now, -13))} - ${fmt(addMonths(now, -1))}`, 'Verbrauch: 2.140 kWh', 'Summe Abschläge: 936,00 €',
    'Nachzahlung: 112,37 €', 'Neuer monatlicher Abschlag: 85,00 €',
  ];
  const doc = await renderDocument(lines);
  const receipt = {
    id: `${P}r-strom`, createdAt: new Date().toISOString(), title: 'Jahresabrechnung Strom', issuer: 'Stadtwerke München GmbH', kind: 'annualStatement',
    documentDate: addDays(now, -38), dueDate: addDays(now, -25), amount: 112.37, invoiceNumber: '2026-778812', contractNumber: 'STR-2024-0815',
    customerNumber: '4711', iban: null, periodStart: addMonths(now, -13), periodEnd: addMonths(now, -1), newInstallment: 85, category: 'nebenkosten',
    utilityKind: 'strom', note: null, text: lines.join('\n'), thumb: doc.thumb, contractId: `${P}c-strom`, transactionId: null, assignmentManual: false,
  };
  const { saveReceipt } = await import('./store.js');
  await saveReceipt(receipt, [doc.blob]);
  autoAssign();
  toast('Demo-Daten geladen');
}

function fmt(iso) {
  const [y, m, d] = iso.split('-');
  return `${d}.${m}.${y}`;
}
