// Liest CSV-Kontoauszüge deutscher Banken (Sparkasse, Volksbank, ING, DKB, Comdirect, N26 u. a.).
// Die Spalten werden anhand typischer Überschriften erkannt.

import { collapseWhitespace, fnv1a, round2, validDate } from '../util.js';

export class ImportError extends Error {}
export const ERRORS = {
  unreadable: 'Die Datei konnte nicht gelesen werden.',
  noHeader: 'In der Datei wurden keine Spalten für Datum und Betrag gefunden. Bitte exportiere die Umsätze im CSV-Format aus deinem Online-Banking.',
  noRows: 'Die Datei enthält keine lesbaren Umsätze.',
};

const dateColumns = ['buchungstag', 'buchungsdatum', 'buchung', 'datum', 'date', 'bookingdate', 'valutadatum', 'wertstellung', 'valuta', 'wertstellungsdatum'];
const amountColumns = ['betrag', 'betrageur', 'betragineur', 'umsatz', 'umsatzineur', 'amount', 'amounteur', 'betraginwahrung'];
const payeeColumns = ['zahlungsempfangerin', 'zahlungsempfanger', 'empfanger', 'payee'];
const payerColumns = ['zahlungspflichtiger', 'zahlungspflichtige', 'auftraggeber'];
const counterpartyColumns = ['beguenstigterzahlungspflichtiger', 'begunstigterzahlungspflichtiger', 'namezahlungsbeteiligter', 'namedeszahlungsbeteiligten', 'auftraggeberempfanger', 'auftraggeberbegunstigter', 'begunstigterauftraggeber', 'empfangerauftraggeber', 'gegenpartei', 'counterparty', 'name'];
export const STANDING_ORDER_RE = /dauerauftrag|standing\s*order|\bSTDO\b/i;
const purposeColumns = ['verwendungszweck', 'paymentreference', 'beschreibung', 'buchungstext', 'vorgang', 'description'];
const mandateColumns = ['mandatsreferenz', 'mandatereference', 'mandatsref'];
const creditorColumns = ['glaubigerid', 'glaeubigerid', 'glaubigeridentifikationsnummer', 'creditorid'];
const ibanColumns = ['ibanzahlungsbeteiligter', 'ibandeszahlungsbeteiligten', 'kontonummeriban', 'iban', 'gegenkontoiban', 'accountnumber'];
const debitCreditColumns = ['sh', 'sollhaben'];
const statusColumns = ['status', 'info'];

/** Dateiinhalt dekodieren: UTF-8, sonst Windows-1252 (viele Sparkassen/Volksbanken). */
export function decode(buffer) {
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
    return text.startsWith('﻿') ? text.slice(1) : text;
  } catch {
    return new TextDecoder('windows-1252').decode(buffer);
  }
}

export function detectDelimiter(text) {
  const sample = text.split(/\r\n|\n|\r/).slice(0, 30).join('\n');
  const count = (c) => sample.split(c).length - 1;
  return [';', '\t', ','].reduce((best, c) => (count(c) > count(best) ? c : best), ';');
}

/** CSV mit Anführungszeichen, "" als Escape und Zeilenumbrüchen in Feldern. */
export function parseCSV(text, delimiter) {
  const table = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else { inQuotes = false; }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"' && field === '') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field); field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (!(row.length === 1 && row[0] === '')) table.push(row);
      row = [];
    } else {
      field += ch;
    }
  }
  if (field !== '' || row.length) { row.push(field); table.push(row); }
  return table;
}

export const normalizeHeader = (text) =>
  text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}]/gu, '');

function column(header, candidates, allowPrefix = true) {
  for (const c of candidates) {
    const i = header.indexOf(c);
    if (i >= 0) return i;
  }
  if (!allowPrefix) return null;
  for (const c of candidates) {
    const i = header.findIndex((h) => h.startsWith(c));
    if (i >= 0) return i;
  }
  return null;
}

/** "1.234,56" | "-12,99" | "12.99" | "-1,234.50" | "12,99-" | "+5,00 €" | "−3,50" */
export function parseAmount(raw) {
  if (raw === null || raw === undefined) return null;
  let s = String(raw).trim();
  if (!s) return null;
  s = s.replace(/EUR/gi, '').replace(/€/g, '').replace(/−/g, '-').replace(/[  '+]/g, '');
  let negative = false;
  if (s.startsWith('-')) { negative = true; s = s.slice(1); }
  if (s.endsWith('-')) { negative = true; s = s.slice(0, -1); }
  if (!s || !/^[\d.,]+$/.test(s)) return null;
  const lastComma = s.lastIndexOf(',');
  const lastDot = s.lastIndexOf('.');
  if (lastComma >= 0 && lastDot >= 0) {
    s = lastComma > lastDot ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  } else if (lastComma >= 0) {
    s = s.replace(/,/g, '.');
    if ((s.match(/\./g) || []).length > 1) return null;
  } else if (lastDot >= 0) {
    const decimals = s.length - lastDot - 1;
    const dots = (s.match(/\./g) || []).length;
    if (dots > 1 || decimals === 3) s = s.replace(/\./g, '');
  }
  const value = Number(s);
  if (!Number.isFinite(value)) return null;
  return negative ? -value : value;
}

/** "31.12.2026" | "31.12.26" | "2026-12-31" -> "2026-12-31" */
export function parseDate(raw) {
  if (!raw) return null;
  const datePart = String(raw).trim().split(' ')[0];
  const p = datePart.split(/[.\-/]/);
  if (p.length !== 3 || p.some((x) => !/^\d+$/.test(x))) return null;
  const [a, b, c] = p.map(Number);
  if (p[0].length === 4) return validDate(a, b, c);
  return validDate(c < 100 ? 2000 + c : c, b, a);
}

/** @returns [{date, amount, counterparty, counterpartyIban, purpose, key}] */
export function parse(text) {
  const delimiter = detectDelimiter(text);
  const table = parseCSV(text, delimiter);
  const candidates = table.slice(0, 40).map((r) => r.map(normalizeHeader));
  const find = (fn) => {
    const i = candidates.findIndex(fn);
    return i >= 0 ? i : null;
  };
  const headerIndex =
    find((h) => column(h, dateColumns, false) !== null && column(h, amountColumns, false) !== null) ??
    find((h) => column(h, dateColumns, false) !== null && h.includes('soll') && h.includes('haben')) ??
    find((h) => column(h, dateColumns) !== null && column(h, amountColumns) !== null);
  if (headerIndex === null) throw new ImportError(ERRORS.noHeader);

  const header = table[headerIndex].map(normalizeHeader);
  const dateCol = column(header, dateColumns);
  const amountCol = column(header, amountColumns);
  const sollCol = header.indexOf('soll');
  const habenCol = header.indexOf('haben');
  const payeeCol = column(header, payeeColumns, false);
  const payerCol = column(header, payerColumns, false);
  const counterpartyCol = column(header, counterpartyColumns, false);
  const ibanCol = column(header, ibanColumns, false);
  const debitCreditCol = column(header, debitCreditColumns, false);
  const statusCols = statusColumns.map((c) => header.indexOf(c)).filter((i) => i >= 0);
  const purposeCols = purposeColumns.map((c) => header.indexOf(c)).filter((i) => i >= 0);
  const mandateCol = column(header, mandateColumns, false);
  const creditorCol = column(header, creditorColumns, false);

  const rows = [];
  const occurrences = {};
  for (const cells of table.slice(headerIndex + 1)) {
    const cell = (i) => {
      if (i === null || i === undefined || i < 0 || i >= cells.length) return null;
      const v = cells[i].trim();
      return v || null;
    };
    const date = parseDate(cell(dateCol));
    if (!date) continue;
    let amount;
    const direct = amountCol !== null ? parseAmount(cell(amountCol)) : null;
    if (direct !== null) {
      amount = direct;
    } else if (sollCol >= 0 || habenCol >= 0) {
      const soll = Math.abs(parseAmount(cell(sollCol)) ?? 0);
      const haben = Math.abs(parseAmount(cell(habenCol)) ?? 0);
      if (soll === 0 && haben === 0) continue;
      amount = haben - soll;
    } else {
      continue;
    }
    const indicator = cell(debitCreditCol)?.toUpperCase();
    if (indicator?.startsWith('S')) amount = -Math.abs(amount);
    if (indicator?.startsWith('H')) amount = Math.abs(amount);
    if (statusCols.some((c) => cell(c)?.toLowerCase().includes('vorgemerkt'))) continue;

    const counterparty = amount < 0
      ? cell(payeeCol) ?? cell(counterpartyCol) ?? cell(payerCol)
      : cell(payerCol) ?? cell(counterpartyCol) ?? cell(payeeCol);
    const purposeRaw = purposeCols.map((c) => cell(c)).find(Boolean);
    const purpose = purposeRaw ? collapseWhitespace(purposeRaw) : null;
    const iban = cell(ibanCol)?.replace(/ /g, '') || null;
    // Mandatsreferenz und Gläubiger-ID identifizieren Lastschriften (Kredite, Verträge) sehr zuverlässig
    const reference = [cell(mandateCol), cell(creditorCol)].filter(Boolean).join(' ') || null;

    const rounded = round2(amount);
    const fingerprint = [date, rounded.toFixed(2), (counterparty || '').toLowerCase(), (purpose || '').toLowerCase()].join('|');
    const occurrence = occurrences[fingerprint] || 0;
    occurrences[fingerprint] = occurrence + 1;

    rows.push({
      date,
      amount: rounded,
      counterparty: counterparty ? collapseWhitespace(counterparty) : null,
      counterpartyIban: iban,
      reference,
      purpose,
      key: `${fnv1a(fingerprint)}-${occurrence}`,
      // Buchungsart (z. B. Spalte „Buchungstext“) verrät Daueraufträge
      standingOrder: cells.some((v) => STANDING_ORDER_RE.test(v)),
    });
  }
  if (!rows.length) throw new ImportError(ERRORS.noRows);
  return rows;
}

