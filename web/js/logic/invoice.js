// Liest aus dem erkannten Text einer Rechnung, Abrechnung oder Police die wichtigsten Angaben.
// Arbeitet nur mit Textzeilen, damit es unabhängig von der Texterkennung testbar ist.

import { categorize, matches, normalize } from './categorizer.js';
import { parseAmount, parseDate } from './csv.js';
import { fold, validDate } from '../util.js';
import { findPlate } from './vehicles.js';

// ---------- Nebenkostenart ----------

const UTILITY_RULES = [
  ['betriebskosten', ['betriebskostenabrechnung', 'nebenkostenabrechnung', 'betriebskosten', 'nebenkostenvorauszahlung']],
  ['hausgeld', ['hausgeld', 'hausgeldabrechnung', 'weg-verwaltung']],
  ['fernwaerme', ['fernwärme', 'fernwaerme', 'nahwärme', 'wärmelieferung']],
  ['gas', ['erdgas', 'gaslieferung', 'gasverbrauch', 'gasabschlag', 'gas']],
  ['strom', ['strom', 'stromlieferung', 'stromverbrauch', 'kwh']],
  ['strassenreinigung', ['straßenreinigung', 'strassenreinigung', 'straßenreinigungsgebühr', 'winterdienst']],
  ['wasser', ['trinkwasser', 'wasserversorgung', 'abwasser', 'schmutzwasser', 'niederschlagswasser', 'wasserverbrauch', 'wasser']],
  ['muell', ['müllabfuhr', 'abfallgebühr', 'abfallwirtschaft', 'abfallentsorgung', 'restmüll', 'muellabfuhr']],
  ['grundsteuer', ['grundsteuer', 'grundbesitzabgaben']],
  ['rundfunk', ['rundfunkbeitrag', 'beitragsservice', 'ard zdf']],
  ['heizoel', ['heizöl', 'heizoel', 'holzpellets', 'pellets']],
].map(([kind, words]) => [kind, words.map((w) => normalize(w).trim())]);

export function detectUtility(text) {
  const n = normalize(text);
  for (const [kind, words] of UTILITY_RULES) {
    if (words.some((w) => matches(w, n))) return kind;
  }
  return null;
}

// ---------- Zeilen bilden ----------

/** Fragmente {text, x, y, height} (0…1, y von oben) auf gleicher Höhe zu Zeilen zusammenfügen. */
export function mergeIntoLines(fragments) {
  const sorted = [...fragments].sort((a, b) => a.y - b.y);
  const lines = [];
  for (const f of sorted) {
    let index = -1;
    for (let i = lines.length - 1; i >= 0; i--) {
      const first = lines[i][0];
      const tolerance = Math.max(first.height, f.height) * 0.5;
      if (Math.abs(first.y - f.y) <= tolerance) { index = i; break; }
    }
    if (index >= 0) lines[index].push(f); else lines.push([f]);
  }
  return lines.map((line) => {
    const sorted = line.sort((a, b) => a.x - b.x);
    let out = sorted[0].text;
    for (let i = 1; i < sorted.length; i++) out += separator(sorted[i - 1], sorted[i]) + sorted[i].text;
    return out;
  });
}

/** Abstand zwischen zwei Textteilen: direkt angrenzend = gleiches Wort, kleiner Abstand = Leerzeichen, sonst Spalte */
function separator(a, b) {
  if (a.w === undefined || !a.em) return '  ';
  const gap = b.x - (a.x + a.w);
  if (gap > a.em * 1.2) return '  ';
  if (a.spaceAfter || b.spaceBefore || gap > a.em * 0.2) return ' ';
  return '';
}

// ---------- Art ----------

export function detectKind(folded) {
  const has = (list) => list.some((w) => folded.includes(w));
  // Begrüßungsschreiben / Vertragsbestätigung mit Abschlagsplan (ohne Abrechnungsergebnis)
  // "für den kommenden Abrechnungszeitraum" ist kein Abrechnungsergebnis
  const settled = has(['ihr guthaben', 'nachzahlung', 'restbetrag', 'geleisteter vorauszahlungen', 'geleistete vorauszahlungen'])
    || folded.replace(/kommenden\s+abrechnungszeitraum/g, '').includes('abrechnungszeitraum');
  if (!settled && has(['wir beliefern sie', 'herzlich willkommen', 'willkommen bei', 'vertragsbestatigung', 'auftragsbestatigung', 'lieferbeginn', 'ihr abschlag im uberblick', 'abschlagsplan'])) return 'contract';
  // Abrechnung mit Zeitraum und Ergebnis (Guthaben/Nachzahlung) = Jahres-/Verbrauchsabrechnung
  if (folded.includes('abrechnungszeitraum') && has(['ihr guthaben', 'nachzahlung', 'restbetrag', 'abschlagszahlungen'])) return 'annualStatement';
  // Gebührenbescheid mit Verrechnung der Vorauszahlungen (z. B. Schmutzwasser) = Jahresabrechnung
  if (has(['abzuglich geleisteter vorauszahlungen', 'geleistete vorauszahlungen', 'abzuglich vorauszahlungen'])) return 'annualStatement';
  if (has(['jahresabrechnung', 'verbrauchsabrechnung', 'nebenkostenabrechnung', 'betriebskostenabrechnung', 'heizkostenabrechnung', 'schlussrechnung', 'endabrechnung', 'jahresrechnung', 'hausgeldabrechnung'])) return 'annualStatement';
  if (has(['kreditvertrag', 'darlehensvertrag', 'ratenkredit', 'finanzierungsvertrag', 'leasingvertrag'])) return 'contract';
  // Beitragsrechnung erwähnt den Versicherungsschein oft nur im Text
  if (has(['beitragsrechnung'])) return 'invoice';
  if (has(['versicherungsschein', 'vertragsbestatigung', 'auftragsbestatigung', 'vertragsubersicht', 'ihr neuer vertrag', 'willkommen bei'])) return 'contract';
  if (has(['rechnung', 'invoice', 'gutschrift', 'beitragsrechnung', 'zahlungsaufforderung', 'abschlagsplan', 'festsetzung', 'bescheid'])) return 'invoice';
  if (has(['kassenbon', 'quittung', 'bar gegeben', 'ruckgeld', 'kartenzahlung', 'summe eur', 'bon-nr', 'beleg-nr'])) return 'receipt';
  return 'other';
}

// ---------- Nummern ----------

export const INVOICE_LABELS = [
  /rechnungs?\s*-?\s*(?:nummer|nr\.?|no\.?)/,
  /rg\.?\s*-?\s*nr\.?/,
  /beleg\s*-?\s*(?:nummer|nr\.?)/,
  /invoice\s*(?:number|no\.?)/,
  /gutschrifts?\s*-?\s*(?:nummer|nr\.?)/,
  /bescheid\s*-?\s*(?:nummer|nr\.?)/,
];
export const CONTRACT_LABELS = [
  /vertrags?\s*-?\s*konto\s*-?\s*(?:nummer|nr\.?)?/,
  /abrechnungs\s*-?\s*konto/,
  /vertragsgegenstand/,
  /buchungszeichen/,
  /vertrags?\s*-?\s*(?:nummer|nr\.?)/,
  /(?:kredit|darlehens)(?:vertrags|konto)?\s*-?\s*(?:nummer|nr\.?)/,
  /anfrage\s*-?\s*(?:nummer|nr\.?)/,
  /vorgangs\s*-?\s*(?:nummer|nr\.?)/,
  /versicherungs\s*-?\s*schein\s*-?\s*(?:nummer|nr\.?)?/,
  /versicherungs\s*-?\s*(?:nummer|nr\.?)/,
  /polic(?:e|en)\s*-?\s*(?:nummer|nr\.?)/,
  /mitglieds\s*-?\s*(?:nummer|nr\.?)/,
  /zahler\s*-?\s*(?:nummer|nr\.?)/,
  /beitragsnummer/,
  /aktenzeichen/,
  /kassenzeichen/,
];
export const CUSTOMER_LABELS = [
  /kunden\s*-?\s*(?:nummer|nr\.?|konto)/,
  /kd\.?\s*-?\s*nr\.?/,
  /customer\s*(?:number|no\.?|id)/,
];

const VALUE_RE = /^[\s:.#\-/]*((?=[A-Za-z0-9\-/. ]*\d)[A-Za-z0-9][A-Za-z0-9\-/.]*(?: (?=\d)[0-9]{2,})*)/;

export function extractValue(text) {
  const m = VALUE_RE.exec(text);
  if (!m) return null;
  let value = m[1].replace(/^[ \-/.]+|[ \-/.]+$/g, '');
  if (!/\d/.test(value) || isDateToken(value)) return null;
  if (value.length < 3) return null;
  if (value.length > 30) value = value.slice(0, 30);
  // Nur Zifferngruppen ("123 456 789 012"): eine Nummer
  if (/^\d{1,4}(?: \d{3})+$/.test(value)) value = value.replace(/ /g, '');
  return value;
}

export function findValue(labels, lines, lower) {
  for (const re of labels) {
    for (let i = 0; i < lower.length; i++) {
      const m = re.exec(lower[i]);
      if (!m) continue;
      const rest = lines[i].slice(m.index + m[0].length);
      // Steht direkt dahinter eine weitere Beschriftung ("Kundennummer  Vertragsnummer"), ist es eine Tabellenzeile
      const value = /^\s{2,}\p{L}/u.test(rest) && !/\d/.test(rest.split(/\s{2,}/)[1] || '') ? null : extractValue(rest);
      if (value) return value;
      if (i + 1 < lines.length) {
        // Tabelle: Beschriftungen nebeneinander, Werte darunter in derselben Spalte
        const cols = lines[i].trim().split(/\s{2,}/);
        const vcols = lines[i + 1].trim().split(/\s{2,}/);
        if (cols.length > 1 && vcols.length === cols.length) {
          const col = cols.findIndex((c) => re.test(fold(c)));
          const cell = col >= 0 ? extractValue(vcols[col]) : null;
          if (cell) return cell;
        }
        if (lower[i + 1].length < 40) {
          const next = extractValue(lines[i + 1]);
          if (next) return next;
        }
        // Beschriftung allein in der Zeile, Wert rechts am Ende der nächsten Zeile ("Ihre Kfz-Versicherung …   AB1 2345 6789")
        if (!rest.trim()) {
          const last = lines[i + 1].trim().split(/\s{2,}/).pop();
          const tail = last && last !== lines[i + 1].trim() ? extractValue(last) : null;
          if (tail && /\p{L}/u.test(tail) && /\d{3}/.test(tail)) return tail;
        }
        // Briefkopf mit mehreren Spalten: genau eine lange Nummer (auch in Zifferngruppen) in der Folgezeile
        if (cols.length > 1 || !rest.trim()) {
          const groups = [...lines[i + 1].matchAll(/(?<![\d.,])\d{3,}(?: \d{3})+(?![\d.,])|(?<![\d.,])\d{6,}(?![\d.,])/g)].map((g) => g[0]);
          if (groups.length === 1) return groups[0].replace(/ /g, '');
        }
      }
    }
  }
  return null;
}

/** Vergleichsform einer Nummer: nur Buchstaben und Ziffern, groß. */
export const compact = (text) => String(text || '').toUpperCase().replace(/[^\p{L}\p{N}]/gu, '');

// ---------- IBAN ----------

export function isValidIban(raw) {
  const iban = String(raw).replace(/ /g, '').toUpperCase();
  if (iban.length < 15 || iban.length > 34 || !/^[A-Z0-9]+$/.test(iban)) return false;
  if (iban.startsWith('DE') && iban.length !== 22) return false;
  const rearranged = iban.slice(4) + iban.slice(0, 4);
  let remainder = 0;
  for (const ch of rearranged) {
    const digits = /\d/.test(ch) ? ch : String(ch.charCodeAt(0) - 55);
    for (const d of digits) remainder = (remainder * 10 + Number(d)) % 97;
  }
  return remainder === 1;
}

// Zeilen mit dem Konto des Kunden ("… von Ihrem Konto DE.. abgebucht") – das ist nicht die IBAN des Anbieters
const OWN_ACCOUNT_RE = /von (?:ihrem|dem|ihren) konto|ihr(?:em)? konto|ihre bankverbindung|kontoinhaber|abgebucht|abbuchen|eingezogen|einziehen/;

export function findIban(lines) {
  const re = /\b([A-Z]{2}\d{2}(?: ?[A-Z0-9]){11,30})\b/g;
  for (const [index, line] of lines.entries()) {
    if (OWN_ACCOUNT_RE.test(fold(line)) || (index > 0 && /(?:von (?:ihrem|dem) konto|vom konto)\s*$/.test(fold(lines[index - 1])))) continue;
    const upper = line.toUpperCase();
    for (const m of upper.matchAll(re)) {
      const candidate = m[1].replace(/ /g, '');
      for (let len = Math.min(34, candidate.length); len >= 15; len--) {
        const prefix = candidate.slice(0, len);
        if (isValidIban(prefix)) return prefix;
      }
    }
  }
  return null;
}

// ---------- Beträge ----------

// Prozentangaben ("3,50 %") sind keine Beträge
const AMOUNT_RE = /(?<![\d,.])([-−]?\s?\d{1,3}(?:[. ]\d{3})*,\d{2}|[-−]?\d+,\d{2}|\d+\.\d{2}(?=\s*(?:€|EUR)))(?![\d,]|\.\d|\s*%)(\s*-(?!\s*\d))?/g;

export function findAmounts(line) {
  const out = [];
  for (const m of line.matchAll(AMOUNT_RE)) {
    let token = m[1].replace(/ /g, '');
    if (m[2]) token += '-';
    const value = parseAmount(token);
    if (value !== null) out.push(value);
  }
  return out;
}

// Gewicht: Endergebnis (7) vor Rechnungssumme (5) vor allgemeinen Beschriftungen
export const TOTAL_LABELS = [
  ['zu zahlender betrag', 7], ['zu zahlen', 7], ['zahlbetrag', 7], ['nachzahlung', 7], ['ihr guthaben', 7], ['rechnungsbetrag', 5], ['gesamtbetrag', 5],
  ['endbetrag', 5], ['guthaben', 4], ['gesamtsumme', 4], ['forderungsbetrag', 5],
  ['rechnungssumme', 5], ['bruttobetrag', 4], ['summe brutto', 4], ['gesamt brutto', 4], ['total', 3], ['brutto', 3],
  ['zu erstatten', 7], ['erstattungsbetrag', 7], ['jahresbeitrag', 4], ['beitrag', 2], ['gesamt', 2], ['summe', 2], ['betrag', 1],
];

export function findTotal(lines, lower, allowFallback = true) {
  let best = null;
  lower.forEach((line, index) => {
    const label = TOTAL_LABELS.find(([l]) => line.includes(l));
    if (!label) return;
    const weight = label[1];
    // Fließtext ("… hat sich der Rechnungsbetrag um 26,12 Euro verringert") ist keine Summenzeile
    if (/\b(hat|haben|wurde|wird|werden|ergibt|beinhaltet|enthalten|verringert|erhoht|reduziert|entnehmen)\b/.test(line)) return;
    if (weight < 5 && ['netto', 'mwst', 'ust.', 'umsatzsteuer', 'zwischensumme', 'abschlag', 'vorauszahlung', 'anzahl'].some((w) => line.includes(w))) return;
    let amounts = findAmounts(lines[index]);
    if (!amounts.length && index + 1 < lines.length && findAmounts(lines[index + 1]).length === 1) amounts = findAmounts(lines[index + 1]);
    if (!amounts.length) return;
    let value = Math.abs(amounts[amounts.length - 1]);
    if (line.includes('guthaben') || line.includes('erstatt') || line.includes('gutschrift')) value = -value;
    if (!best || weight > best.weight || (weight === best.weight && index > best.index)) best = { weight, index, value };
  });
  if (best) return best.value;
  if (!allowFallback) return null;
  const withEuro = lines.filter((l) => l.includes('€') || l.toUpperCase().includes('EUR')).flatMap(findAmounts).map(Math.abs);
  if (withEuro.length) return Math.max(...withEuro);
  const all = lines.flatMap(findAmounts).map(Math.abs);
  return all.length ? Math.max(...all) : null;
}

export function findNewInstallment(lines, lower) {
  // Tabelle "Übersicht Abschlagsbeträge und Fälligkeiten": erste Zeile, die mit einem Datum beginnt, letzter Betrag (brutto)
  for (let i = 0; i < lower.length; i++) {
    if (!/ubersicht abschlag|abschlagsplan|ihre (kunftigen|neuen) abschlage|abschlagsbetrage und falligkeiten/.test(lower[i])) continue;
    for (let k = i + 1; k < Math.min(lower.length, i + 10); k++) {
      if (!/^\s*\d{1,2}\.\d{1,2}\.\d{2,4}\b/.test(lines[k])) continue;
      const amounts = findAmounts(lines[k].split(/\s{2,}(?=\p{L})/u)[0]);
      if (amounts.length) return Math.abs(amounts[amounts.length - 1]);
    }
  }
  for (let i = 0; i < lower.length; i++) {
    const line = lower[i];
    if (!(line.includes('abschlag') || line.includes('vorauszahlung'))) continue;
    if (!['neu', 'kunftig', 'ab dem', 'ab ', 'monatlich', 'pro monat', 'abschlag:', 'erste abschlag', 'in hohe von'].some((w) => line.includes(w))) continue;
    let amounts = findAmounts(lines[i]);
    if (!amounts.length && i + 1 < lines.length) amounts = findAmounts(lines[i + 1]);
    if (amounts.length) return Math.abs(amounts[amounts.length - 1]);
  }
  return null;
}

/** Median-Abstand in Tagen zwischen Fälligkeiten -> Intervall */
function intervalFromDates(dates) {
  const sorted = [...new Set(dates)].sort();
  if (sorted.length < 2) return null;
  const gaps = sorted.slice(1).map((d, i) => (new Date(d) - new Date(sorted[i])) / 86400000).sort((a, b) => a - b);
  const gap = gaps[Math.floor(gaps.length / 2)];
  if (gap >= 25 && gap <= 35) return 'monthly';
  if (gap >= 80 && gap <= 100) return 'quarterly';
  if (gap >= 170 && gap <= 195) return 'halfYearly';
  if (gap >= 350 && gap <= 380) return 'yearly';
  return null;
}

const intervalFromCount = (count) => ({ 1: 'yearly', 2: 'halfYearly', 4: 'quarterly', 12: 'monthly' })[count] || (count >= 9 ? 'monthly' : null);

/** Tag.Monat ohne Jahr ("15.02.") zählt als Fälligkeit */
const DUE_DAY_RE = /(?<![\d,])\d{1,2}\.\d{1,2}\.(?:\d{2,4})?(?![\d,])/g;

/** Häufigster Betrag (bei Gleichstand der letzte) */
function mostCommon(values) {
  const counts = new Map();
  for (const v of values) counts.set(v, (counts.get(v) || 0) + 1);
  let bestValue = null;
  let bestCount = 0;
  for (const [v, c] of counts) if (c >= bestCount) { bestValue = v; bestCount = c; }
  return bestValue;
}

/**
 * Regelmäßige Zahlungen aus Bescheiden und Abschlagsplänen: {amount, interval}
 * - "Die Gebühren werden fällig:" + Zeile mit Terminen + Zeile mit Beträgen
 * - "Für die Folgejahre werden jeweils fällig am: 15.02. 120,00 EUR …"
 * - "Die Vorauszahlungen/Abschläge werden in Höhe von 44 € festgesetzt und zum 01.05., 01.06., … fällig"
 */
export function findInstallmentPlan(lines, lower) {
  // Betrag mit Terminliste im Fließtext
  for (let i = 0; i < lower.length; i++) {
    const m = /(?:vorauszahlungen|abschlage|raten|teilbetrage|betrage)\b[^.]{0,60}?in\s+hohe\s+von\s+(\d[\d.]*(?:,\d{1,2})?)\s*(?:€|eur)/.exec(lower[i]);
    if (!m) continue;
    let text = lines[i].slice(m.index);
    for (let k = i + 1; k < Math.min(lines.length, i + 3) && !/fallig/.test(fold(text)); k++) text += ` ${lines[k]}`;
    const dates = findDates(text);
    return { amount: parseAmount(m[1]), interval: intervalFromDates(dates) || intervalFromCount(dates.length) || 'monthly' };
  }
  // Tabellen: Termine und Beträge
  const blocks = [];
  for (let i = 0; i < lower.length; i++) {
    const header = /(?:werden|wird)\b.{0,40}\bfallig\b|fallig werden|falligkeiten\s*:?\s*$/.test(lower[i]);
    const dateCount = (lines[i].match(DUE_DAY_RE) || []).length;
    const dateRow = dateCount >= 2 && !findAmounts(lines[i].replace(DUE_DAY_RE, ' ')).length;
    if (!header && !dateRow) continue;
    const amounts = [];
    const dates = [];
    let years = false;
    const start = header ? i + 1 : i;
    for (let k = start; k < Math.min(lines.length, start + 8); k++) {
      const due = lines[k].match(DUE_DAY_RE) || [];
      const rest = lines[k].replace(DUE_DAY_RE, ' ').replace(/\(.*?\)/g, ' ');
      const found = findAmounts(rest).map(Math.abs).filter((a) => a > 0);
      if (!due.length && !found.length) { if (amounts.length) break; continue; }
      if (/\p{L}{4,}/u.test(rest.replace(/\b(?:eur|euro|am)\b/gi, '')) && !found.length) break;
      dates.push(...due);
      if (due.some((d) => /\.\d{2,4}$/.test(d))) years = true;
      amounts.push(...found);
    }
    const amount = mostCommon(amounts);
    // Mindestens zwei gleiche Raten, sonst ist es keine Ratenliste
    if (amounts.filter((a) => a === amount).length < 2) continue;
    const iso = years ? dates.map((d) => parseDate(d)).filter(Boolean) : [];
    const count = Math.max(dates.length, amounts.length);
    blocks.push({
      index: i,
      future: /folgejahr|jedes jahr|jahrlich wiederkehrend|kunftig|zukunftig/.test(lower[i]),
      amount,
      interval: (years && intervalFromDates(iso)) || intervalFromCount(count),
    });
    i = start + 1;
  }
  if (!blocks.length) return null;
  const chosen = blocks.filter((b) => b.future).pop() || blocks[0];
  return { amount: chosen.amount, interval: chosen.interval || 'quarterly' };
}

// ---------- Datum ----------

const NUMERIC_DATE_RE = /(?<!\d)(\d{1,2}\.\s?\d{1,2}\.\s?(?:\d{4}|\d{2}))(?!\d)|(?<!\d)(\d{4}-\d{2}-\d{2})(?!\d)/g;
const MONTHS = { januar: 1, jan: 1, februar: 2, feb: 2, marz: 3, maerz: 3, mar: 3, april: 4, apr: 4, mai: 5, juni: 6, jun: 6, juli: 7, jul: 7, august: 8, aug: 8, september: 9, sep: 9, sept: 9, oktober: 10, okt: 10, november: 11, nov: 11, dezember: 12, dez: 12 };
const TEXT_DATE_RE = /(?<!\d)(\d{1,2})\.?\s+(januar|februar|marz|maerz|april|mai|juni|juli|august|september|oktober|november|dezember|jan|feb|mar|apr|jun|jul|aug|sept|sep|okt|nov|dez)\.?\s+(\d{4})/g;

const plausible = (iso) => {
  const y = Number(iso.slice(0, 4));
  return y >= 1990 && y <= 2100;
};

function isDateToken(token) {
  const re = new RegExp(`^(?:${NUMERIC_DATE_RE.source})$`);
  return re.test(token);
}

export function findDates(line) {
  const found = [];
  for (const m of line.matchAll(NUMERIC_DATE_RE)) {
    const token = (m[1] || m[2]).replace(/ /g, '');
    const iso = parseDate(token);
    if (iso && plausible(iso)) found.push([m.index, iso]);
  }
  const folded = fold(line);
  for (const m of folded.matchAll(TEXT_DATE_RE)) {
    const iso = validDate(Number(m[3]), MONTHS[m[2]], Number(m[1]));
    if (iso && plausible(iso)) found.push([m.index, iso]);
  }
  return found.sort((a, b) => a[0] - b[0]).map((f) => f[1]);
}

export function findDate(labels, lines, lower) {
  for (const label of labels) {
    // Leerzeichen im Text können mehrfach sein ("seit  dem")
    const re = new RegExp(label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+'));
    for (let i = 0; i < lower.length; i++) {
      const found = re.exec(lower[i]);
      if (!found) continue;
      const rest = lines[i].slice(found.index + found[0].length);
      const date = findDates(rest)[0];
      if (date) return date;
      if (i + 1 < lines.length && lower[i + 1].length < 40) {
        const next = findDates(lines[i + 1])[0];
        if (next) return next;
      }
    }
  }
  return null;
}

export function findPeriod(lines, lower) {
  const labels = ['abrechnungszeitraum', 'zeitraum', 'leistungszeitraum', 'abrechnungsjahr', 'verbrauchszeitraum', 'vom', 'periode'];
  for (let i = 0; i < lower.length; i++) {
    if (!labels.some((l) => lower[i].includes(l))) continue;
    let dates = findDates(lines[i]);
    if (dates.length < 2 && i + 1 < lines.length) dates = dates.concat(findDates(lines[i + 1]));
    if (dates.length >= 2 && dates[0] < dates[1]) return [dates[0], dates[1]];
  }
  return null;
}

// ---------- Aussteller ----------

const COMPANY_MARKERS = [' gmbh ', ' ag ', ' se ', ' kg ', ' ohg ', ' e.v. ', ' e. v. ', ' mbh ', ' kgaa ', ' eg ', ' ug ', ' aor ', 'anstalt des offentlichen rechts', 'stadtwerke', 'versicherung', ' bank ', 'gemeindewerke', 'energie', 'hausverwaltung', 'immobilien', 'beitragsservice', 'finanzamt', 'stadtkasse', 'gemeindekasse', 'zweckverband', 'entsorgungsbetrieb'];
const IGNORED_ISSUER = ['tilgungsplan', 'anlage', 'berechnung', 'rechnung', 'seite', 'datum', 'kundennummer', 'kunden-nr', 'telefon', 'tel.', 'fax', 'e-mail', 'www.', 'http', 'iban', 'bic', 'steuer', 'ust-id', 'postfach', 'herr ', 'frau ', 'an ', 'betreff',
  'kopie', 'duplikat', 'elektronische bekanntgabe', 'frau/herr', 'herrn/frau', 'der oberburgermeister', 'die oberburgermeisterin', 'der burgermeister', 'die burgermeisterin', 'der landrat', 'die landratin', 'amt fur', 'eigentumer',
  'versicherungsschein', 'versicherungsnummer', 'vertragsnummer', 'bitte stets angeben', 'vm-nr'];

// Vermittler/Vergleichsportale sind nicht der Vertragspartner
const BROKER_RE = /vergleichsportal|vermittler|makler|\bagentur\b|generalvertretung/;
const isBroker = (folded) => BROKER_RE.test(folded);

const hasCompanyMarker = (text) => {
  const padded = ` ${fold(text).replace(/,/g, ' ')} `;
  return COMPANY_MARKERS.some((m) => padded.includes(m));
};

/** Zeile in Abschnitte teilen (Absenderzeile, Spalten) und den Abschnitt mit dem Firmennamen nehmen. */
function cleanIssuer(line) {
  const segments = line.split(/\s·\s|\s\|\s|,\s|\s–\s|\s{2,}/).map((x) => x.trim()).filter(Boolean);
  const name = segments.find(hasCompanyMarker) || segments[0] || line;
  return name.replace(/^[\s,.-]+|[\s,.-]+$/g, '');
}

export function findIssuer(lines, lower) {
  const head = lines.slice(0, 15).map((l, i) => [l, lower[i]]);
  const ignored = (f) => IGNORED_ISSUER.some((w) => f.replace(/^[^\p{L}]+/u, '').startsWith(w));
  const company = head.find(([o, f]) => hasCompanyMarker(o) && !ignored(f) && !isBroker(f) && !/^(?:ihre?|unsere?)\s/.test(f) && !findAmounts(o).length && cleanIssuer(o).length <= 70);
  if (company) return cleanIssuer(company[0]);
  const brokerInHead = head.some(([, f]) => isBroker(f));
  // Behörden: "Stadtverwaltung Musterstadt, 12345 Musterstadt" -> "Stadt Musterstadt"
  for (const [o] of head) {
    const m = /\b(Stadt|Gemeinde|Kreis|Landkreis)verwaltung\s+([A-ZÄÖÜ][\p{L}-]+)/u.exec(o) || /\b(Stadt|Gemeinde)\s+([A-ZÄÖÜ][\p{L}-]+)\s*,\s*(?:Amt|Fachbereich|Der Oberbürgermeister|Die Oberbürgermeisterin)/u.exec(o);
    if (m) return `${m[1].replace('Landkreis', 'Kreis')} ${m[2]}`;
  }
  // Unterschrift unter dem Brief: "Mit freundlichen Grüßen / Musterbetriebe Musterstadt - AöR"
  for (let i = 0; i < lower.length - 1; i++) {
    if (!/^(?:(?:mit )?freundliche(?:n|m)? gru(?:ss|ß)(?:en|e)?|freundlich gru(?:ss|ß)t sie|viele gru(?:ss|ß)e)\b/.test(lower[i].replace(/ß/g, 'ss'))) continue;
    const next = lines[i + 1].replace(/^(?:Ihre?|Ihr)\s+/, '');
    if (hasCompanyMarker(next) && next.length <= 70) return cleanIssuer(next);
  }
  // Firma aus der Fußzeile (steht auf jeder Seite, also mehrfach) – v. a. wenn oben nur der Vermittler steht
  const counts = new Map();
  for (const line of lines) {
    for (const seg of line.split(/\s{2,}|\s·\s|\s\|\s|\s\/\s/).map((x) => x.trim())) {
      const f = fold(seg);
      if (seg.length > 70 || !hasCompanyMarker(seg) || isBroker(f) || IGNORED_ISSUER.some((w) => f.startsWith(w)) || /^(?:ihre?|unsere?)\s/.test(f)) continue;
      counts.set(seg, (counts.get(seg) || 0) + 1);
    }
  }
  const footer = [...counts].filter(([, n]) => n >= 2).sort((a, b) => b[1] - a[1])[0];
  if (footer) return cleanIssuer(footer[0]);
  if (brokerInHead) {
    const anyCompany = [...counts].sort((a, b) => b[1] - a[1])[0];
    if (anyCompany) return cleanIssuer(anyCompany[0]);
  }
  const fallback = head.find(([o, f]) =>
    (o.match(/\p{L}/gu) || []).length >= 3 && !ignored(f) && !findDates(o).length && !findAmounts(o).length && f.length <= 50);
  return fallback ? cleanIssuer(fallback[0]) : null;
}

// ---------- Vertragsende (Kündigungs-/Löschungsbestätigung) ----------

const END_PATTERNS = [
  /vertrag\s+(?:ist|wurde|wird)\s+(?:zum|am|mit\s+ablauf\s+des)\s+(\S+)\s+(?:beendet|gekundigt|aufgehoben|geloscht|erloschen)/,
  /vertrag\s+endet\s+(?:zum|am|mit\s+ablauf\s+des)\s+(\S+)/,
  /(?:kundigung|vertragsende|beendigung|loschung)\s+(?:ihres\s+vertrag\w*\s+)?(?:zum|am|per)\s+(\S+)/,
  /(?:gekundigt|beendet|geloscht)\s+(?:zum|am|per)\s+(\S+)/,
];

/** Datum, zu dem ein Vertrag laut Schreiben endet */
export function findContractEnd(folded) {
  for (const re of END_PATTERNS) {
    const m = re.exec(folded);
    const date = m && findDates(m[1])[0];
    if (date) return date;
  }
  return null;
}

// ---------- Kategorie ----------

export function suggestCategory(issuer, text, utility, loan = null) {
  if (loan) return 'kredite';
  if (issuer) {
    const fromIssuer = categorize(issuer, null, -1);
    if (fromIssuer !== 'sonstiges') return fromIssuer;
  }
  if (utility) {
    if (utility === 'betriebskosten' || utility === 'hausgeld') return 'wohnen';
    if (utility === 'grundsteuer') return 'steuern';
    return 'nebenkosten';
  }
  const f = fold(text);
  if (f.includes('versicherung')) return 'versicherungen';
  if (['mobilfunk', 'internet', 'dsl', 'festnetz', 'tarif'].some((w) => f.includes(w))) return 'telekommunikation';
  return 'sonstiges';
}

// ---------- Lastschrift-Merkmale ----------

/** "… über das Mandat ABC-12345678-" + "1000000001-1 zur Gläubiger-…" */
export function findMandateInText(lines) {
  for (let i = 0; i < lines.length; i++) {
    const joined = /mandat\w*\s*$/i.test(lines[i]) && i + 1 < lines.length ? `${lines[i]} ${lines[i + 1]}` : lines[i];
    const m = /\bmandat(?:s?referenz(?:nummer)?)?\b\s*(?:lautet)?\s*:?\s+([A-Z0-9][A-Z0-9\-/.]{3,})/i.exec(joined);
    if (!m) continue;
    let value = m[1];
    if (value.endsWith('-') && i + 1 < lines.length) {
      const next = lines[i + 1].trim().split(/\s+/)[0];
      if (!/^\d{1,2}\.\d{1,2}\.\d{2,4}$/.test(next)) value += next;
    }
    value = value.replace(/[.\-/]+$/, '');
    if (/\d/.test(value) && value.length >= 6) return value;
  }
  return null;
}

const MANDATE_LABELS = [/mandats\s*-?\s*referenz(?:\s*-?\s*(?:nummer|nr\.?))?/];

/** Geschäftsbereichskennung der Gläubiger-ID: meist "ZZZ", sonst 3 Zeichen mit mindestens einem Buchstaben (z. B. "A21") */
export const CREDITOR_CODE = '(?=[A-Z0-9]{0,2}[A-Z])[A-Z0-9]{3}';
/** Gläubiger-ID in Buchungstexten (ohne Leerzeichen) */
export const CREDITOR_ID_RE = new RegExp(String.raw`\b[A-Z]{2}\d{2}${CREDITOR_CODE}\d{6,11}\b`, 'g');

/** Gläubiger-Identifikationsnummer, z. B. DE98ZZZ09999999999 */
export function findCreditorId(lines) {
  for (const line of lines) {
    // Ziffern dürfen durch Leerzeichen getrennt sein (PDF-Text liefert sie teils in Stücken)
    const m = new RegExp(String.raw`\b([A-Z]{2}\d{2}\s?${CREDITOR_CODE}\s?(?:\d\s{0,2}){6,11})(?!\d)`).exec(line.toUpperCase());
    if (!m) continue;
    const id = m[1].replace(/\s/g, '');
    // Deutsche Gläubiger-IDs haben 18 Zeichen
    if (id.startsWith('DE') && id.length < 18) continue; // abgeschnitten (z. B. Scan)
    return id.startsWith('DE') ? id.slice(0, 18) : id;
  }
  return null;
}

// ---------- Kredite ----------

/** Bekannte Kreditgeber (Markenname, wie er auf Kontoauszügen erscheint).
 *  Hausbanken (Sparkasse, Volksbank …) fehlen bewusst: Sie stehen in fast jedem Vertrag als Konto des Kunden. */
export const KNOWN_LENDERS = ['Consors Finanz', 'Targobank', 'KT Bank', 'Santander Consumer Bank', 'Santander', 'Creditplus Bank', 'Bank11',
  'Barclays', 'auxmoney', 'smava', 'Oyak Anker Bank', 'Hanseatic Bank', 'SKG Bank', 'Mercedes-Benz Bank', 'Volkswagen Bank', 'BMW Bank',
  'Audi Bank', 'Toyota Kreditbank', 'Renault Bank', 'Advanzia', 'Klarna', 'PayPal', 'Interhyp', 'Dr. Klein', 'BHW', 'Wüstenrot', 'Debeka',
  'Allianz', 'BNP Paribas'];

/** Konzernnamen, unter denen eine Marke abbucht (werden als Suchbegriff übernommen). */
const LENDER_ALIASES = { 'Consors Finanz': ['BNP Paribas'] };

const LOAN_MARKERS = ['ratenkredit', 'kreditvertrag', 'darlehensvertrag', 'finanzierungsvertrag', 'nettodarlehensbetrag', 'kreditrate', 'darlehensrate',
  'sollzinssatz', 'effektiver jahreszins', 'tilgungsplan', 'tilgungsanteil', 'profitrate', 'kreditbetrag', 'zinsanteil', 'restschuld', 'offener betrag'];

/** Gefundene Kreditgeber: Markennamen (Reihenfolge der Liste) vor Konzernnamen wie "BNP Paribas". */
function findLenders(text) {
  const full = text.replace(/\s+/g, ' ');
  const found = [];
  for (const name of KNOWN_LENDERS) {
    const key = fold(name).replace(/[.*+?^${}()|[\]\\-]/g, '\\$&');
    const count = (full.match(new RegExp(`(^|[^a-z])${key}([^a-z]|$)`, 'g')) || []).length;
    if (count) found.push({ name, count });
  }
  const frequent = found.filter((f) => f.count >= 2);
  const ordered = frequent.length ? frequent : found;
  return ordered.map((f) => f.name);
}

/** "Kreditgeber  Muster Bank AG" -> "Muster Bank AG" */
function lenderFromLabel(lines, lower) {
  for (let i = 0; i < lower.length; i++) {
    const m = /(?:kreditgeber|darlehensgeber)\s*:?\s+/.exec(lower[i]);
    if (!m) continue;
    const value = lines[i].slice(m.index + m[0].length).split(/\s{2,}|,/)[0].trim();
    if (value.length >= 3 && /\p{L}{2}/u.test(value) && !/^(anschrift|name|ist|und)/i.test(value)) return value;
  }
  return null;
}

const AMT = String.raw`\d{1,3}(?:\.\d{3})*,\d{2}`;

/** Tilgungsplan-Tabelle: "Nr  Fälligkeit  Zahlung  Tilgung  Zins/Profit  [Kosten]  Offener Betrag" */
export function parseSchedule(lines) {
  const rows = [];
  let opening = null;
  const rowRe = new RegExp(String.raw`^\s*(\d{1,3})\s+(\d{1,2}\.\d{1,2}\.\d{2,4})\s+((?:${AMT}\s+){3,4}${AMT})\s*$`);
  const openRe = new RegExp(String.raw`^\s*(\d{1,2}\.\d{1,2}\.\d{4})\s+(${AMT})\s*$`);
  for (const line of lines) {
    const m = rowRe.exec(line);
    if (m) {
      const amounts = m[3].trim().split(/\s+/).map(parseAmount);
      const date = parseDate(m[2]);
      if (!date) continue;
      rows.push({ nr: Number(m[1]), date, payment: amounts[0], principal: amounts[1], interest: amounts[2], balance: amounts[amounts.length - 1] });
      continue;
    }
    const o = openRe.exec(line);
    if (o && !rows.length) opening = { date: parseDate(o[1]), balance: parseAmount(o[2]) };
  }
  // Nur fortlaufende Pläne mit mindestens 3 Zeilen gelten
  if (rows.length < 3) return null;
  rows.sort((a, b) => a.nr - b.nr);
  return { rows, opening };
}

/** Häufigster Wert (reguläre Rate) */
function mode(values) {
  const counts = new Map();
  for (const v of values) counts.set(v, (counts.get(v) || 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

/** Erkennt Ratenkredite/Darlehen/Finanzierungen: Kreditbetrag, Rate, Anzahl, erste/letzte Rate, Zins, Tilgungsplan. */
export function parseLoan(lines, lower) {
  const full = lower.join('\n');
  const markers = LOAN_MARKERS.filter((m) => full.includes(m)).length;
  if (markers < 2) return null;

  // Laufzeit bzw. Anzahl der Raten
  let termMonths = null;
  for (const line of lower) {
    const m = /laufzeit[^0-9]{0,60}?(\d{1,3})\s*monat/.exec(line);
    if (m) { termMonths = Number(m[1]); break; }
  }
  let labeledCount = null;
  for (const line of lower) {
    // "Anzahl Leistungsraten 120", "Anzahl der Zahlungen: 120" (Gesamtzahl) vor "Anzahl Regelraten 119"
    const m = /anzahl\s+(?:der\s+)?(leistungsraten|zahlungen|raten|regelraten)\s*:?\s*(\d{1,3})(?![\d,.])/.exec(line);
    if (m && (labeledCount === null || m[1] !== 'regelraten')) labeledCount = { kind: m[1], count: Number(m[2]) };
  }

  // Raten: "36 Raten zu je 99,00 €", "11 Raten je 150,00 Euro ab 01.05.2026", "Regelrate 1.000,00 EUR"
  const candidates = [];
  let finalRate = null;
  lower.forEach((line, i) => {
    // Abweichende Schlussrate: "1 Rate von 150,40 Euro am 01.04.2027", "Höhe der letzten Rate 50.000,00", "Fälligkeit der letzten Rate 01.01.2035"
    const last = /(?:(?<![\d,.])1[\s|_[\]]*)?(?<![a-z])rate\s*von|letzten?\s+rate|schlussrate/.exec(line);
    if (last) {
      const rest = lines[i].slice(last.index + last[0].length);
      const amount = findAmounts(rest)[0];
      const date = findDates(rest)[0] || null;
      if (amount) finalRate = { amount: Math.abs(amount), date: date || finalRate?.date || null };
      else if (date) finalRate = { amount: finalRate?.amount ?? null, date };
      return;
    }
    const regular = /regelrate|rate\s+(?:monatlich|pro monat)|monatliche\s+rate|hohe\s+der\s+(?:einzelnen|monatlichen)\s+raten/.exec(line);
    if (regular) {
      let amounts = findAmounts(lines[i].slice(regular.index + regular[0].length));
      if (!amounts.length && i + 1 < lines.length) amounts = findAmounts(lines[i + 1]);
      if (amounts.length) candidates.push({ count: null, amount: Math.abs(amounts[0]), regular: true });
      return;
    }
    const m = /(?:(?<![\d,.])(\d{1,3})\s*\|?\s*)?(?:monatliche\s+|monats)?raten\b\s*(je|zu|a|à|von|jeweils)?/.exec(line);
    if (!m || (!m[1] && !m[2])) return;
    const rest = lines[i].slice(m.index + m[0].length);
    let amounts = findAmounts(rest);
    if (!amounts.length && i + 1 < lines.length) amounts = findAmounts(lines[i + 1]);
    if (!amounts.length) return;
    candidates.push({ count: m[1] ? Number(m[1]) : null, amount: Math.abs(amounts[0]), date: /\bab\b/.test(rest.toLowerCase()) ? findDates(rest)[0] || null : null });
  });
  if (!finalRate || !finalRate.amount) {
    // Endfälliger Teil: "… gesonderte Regelung für die Tilgung der Schuld von 50.000,00 Euro"
    const balloon = new RegExp(String.raw`(?:tilgung der schuld|endfallige[nr]? (?:kredit)?betrag\w*|restschuld am ende)\D{0,20}?(${AMT})`).exec(full.replace(/\s+/g, ' '));
    if (balloon) finalRate = { amount: parseAmount(balloon[1]), date: finalRate?.date || null };
  }
  if (finalRate && !finalRate.amount) finalRate = null;
  candidates.sort((a, b) => (b.count || 0) - (a.count || 0) || (b.regular ? 1 : 0) - (a.regular ? 1 : 0));
  let installment = candidates[0]?.amount ?? null;
  let installmentsCount = labeledCount?.count
    ?? termMonths ?? (candidates[0]?.count ? candidates[0].count + (finalRate ? 1 : 0) : null);
  if (labeledCount?.kind === 'regelraten' && finalRate) installmentsCount = labeledCount.count + 1;
  const rateStart = candidates.find((c) => c.date)?.date || null;

  // Gesamtbetrag (zurückzuzahlen) bzw. Kreditbetrag
  const findLabeled = (labels) => {
    for (const label of labels) {
      for (let i = 0; i < lower.length; i++) {
        if (!lower[i].includes(label)) continue;
        // Erster Betrag hinter der Beschriftung (daneben stehende Tabellenspalten ignorieren)
        const amounts = findAmounts(lines[i].slice(lower[i].indexOf(label) + label.length));
        if (amounts.length) return Math.abs(amounts[0]);
      }
    }
    return null;
  };
  let total = findLabeled(['ergeben den gesamtbetrag', 'zuruckzuzahlender gesamtbetrag', 'zu zahlender gesamtbetrag', 'gesamtbetrag =', 'gesamtbetrag  =', 'anschlusserwerbspreis', 'gesamtbetrag']);
  let netAmount = findLabeled(['nettodarlehensbetrag', 'gesamtkreditbetrag', 'kreditbetrag', 'darlehensbetrag', 'finanzierungsbetrag', 'anschaffungspreis']);

  const percent = (re) => {
    // Konkrete Angaben ("… für Ihren Kredit … beträgt 3,60") vor allgemeinen; Beispielrechnungen überspringen
    const hits = [];
    for (const line of lower) {
      if (/beispiel|in der regel|angenommen|und eine/.test(line)) continue;
      const m = re.exec(line);
      if (m) hits.push({ value: parseAmount(m[1]), specific: /ihren kredit|betragt|der bank/.test(line) });
    }
    return (hits.find((h) => h.specific) || hits[0])?.value ?? null;
  };
  // "Profitrate" (z. B. bei zinsfreien Finanzierungsmodellen) entspricht dem Sollzins
  const interestRate = percent(/(?:sollzins\w*|(?<!effektive )(?<!effektive jahrliche )(?:jahrliche\s+)?profitrate(?: der bank)?)[^%\n]{0,80}?(\d{1,2},\d{1,3})\s*%/);
  const effectiveRate = percent(/effektive[rn]?\s+(?:jahreszins\w*|jahrliche\s+profitrate)[^%\n]{0,80}?(\d{1,2},\d{1,3})(?![\d.])/);

  // Tilgungsplan: genaueste Quelle für Raten, Termine und Restschuld
  const plan = parseSchedule(lines);
  let firstRate = null;
  if (plan) {
    const { rows } = plan;
    const regularPayment = mode(rows.map((r) => r.payment));
    installment = installment || regularPayment;
    installmentsCount = Math.max(installmentsCount || 0, rows[rows.length - 1].nr);
    firstRate = rows.find((r) => r.nr === 1)?.date || rows[0].date;
    const lastRow = rows[rows.length - 1];
    if (Math.abs(lastRow.payment - regularPayment) > 0.01) finalRate = { amount: lastRow.payment, date: lastRow.date };
    total = total || Math.round(rows.reduce((a, r) => a + r.payment, 0) * 100) / 100;
    netAmount = netAmount || plan.opening?.balance || null;
  }

  // Anzahl fehlt (schlechter Scan)? Aus Gesamtbetrag, Rate und ggf. Schlussrate nachrechnen
  const knownTotal = total || netAmount;
  if (!installmentsCount && installment && knownTotal) {
    const regular = (knownTotal - (finalRate?.amount || 0)) / installment;
    const rounded = Math.round(regular);
    if (rounded > 0 && Math.abs(regular - rounded) < 0.02) installmentsCount = rounded + (finalRate ? 1 : 0);
  }

  // Erste Rate: Tilgungsplan, ausdrückliches Datum, "ab"-Datum der Raten, sonst aus Schlussrate oder Auszahlung
  firstRate = firstRate || findDate(['erste rate am', 'erste rate', '1. rate am', 'ratenbeginn', 'erste kreditrate'], lines, lower) || rateStart;
  if (!firstRate && finalRate?.date && installmentsCount) {
    const [y, m] = finalRate.date.split('-').map(Number);
    const months = y * 12 + (m - 1) - (installmentsCount - 1);
    firstRate = `${Math.floor(months / 12)}-${String((months % 12) + 1).padStart(2, '0')}-${finalRate.date.slice(8, 10)}`;
  }
  if (!firstRate) {
    const payout = findDate(['voraussichtliche kreditauszahlung', 'kreditauszahlung', 'auszahlung am', 'auszahlungsdatum'], lines, lower);
    if (payout) {
      const [y, m] = payout.split('-').map(Number);
      firstRate = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`;
    }
  }

  if (!installment && !total && !netAmount) return null;
  // Gesamtbetrag muss zu Rate × Anzahl passen, sonst wurde z. B. eine einzelne Rate erwischt
  const byRates = installment && installmentsCount
    ? installment * (installmentsCount - (finalRate ? 1 : 0)) + (finalRate?.amount || 0) : null;
  const plausible = (v) => v && (!byRates || Math.abs(v - byRates) / byRates <= 0.25) && (!installment || v > installment * 1.5);
  let checkedTotal = [total, netAmount].find(plausible) ?? null;
  if (!checkedTotal && byRates) checkedTotal = Math.round(byRates * 100) / 100;

  const lenders = findLenders(full);
  const lender = lenders[0] || lenderFromLabel(lines, lower);
  return {
    lender,
    aliases: lender ? LENDER_ALIASES[lender] || [] : [],
    total: checkedTotal, netAmount, installment, finalRate, installmentsCount, termMonths, firstRate, interestRate, effectiveRate,
    schedule: plan ? plan.rows.map(({ date, payment, principal, interest, balance }) => ({ date, payment, principal, interest, balance })) : null,
    isSchedule: !!plan && /tilgungsplan|finanzierungsverlauf/.test(full.slice(0, 400)),
  };
}

// ---------- Auswertung ----------

export function parseInvoice(rawLines) {
  const lines = rawLines.map((l) => l.replace(/ /g, ' ').trim()).filter(Boolean);
  const lower = lines.map(fold);
  const full = lower.join('\n');

  const result = {
    kind: detectKind(full),
    iban: findIban(lines),
    invoiceNumber: findValue(INVOICE_LABELS, lines, lower),
    contractNumber: findValue(CONTRACT_LABELS, lines, lower),
    customerNumber: findValue(CUSTOMER_LABELS, lines, lower),
    documentDate: findDate(['rechnungsdatum', 'belegdatum', 'datum der rechnung', 'ausstellungsdatum', 'erstellt am', 'abrechnungsdatum', 'datum'], lines, lower),
    dueDate: findDate(['fallig am', 'fallig', 'zahlbar bis', 'abbuchung fruhestens zum', 'buchen wir den falligen beitrag fruhestens zum', 'fruhestens zum', 'zahlungsziel', 'abbuchung am', 'wird am', 'bitte bis', 'faelligkeit'], lines, lower),
    periodStart: null,
    periodEnd: null,
    amount: findTotal(lines, lower),
    newInstallment: findNewInstallment(lines, lower),
    issuer: findIssuer(lines, lower),
  };
  if (!result.documentDate) {
    // Briefdatum steht meist allein rechts ("…  30.10.2026" oder "<< 07.10.2026")
    for (const line of lines.slice(0, 40)) {
      const m = /(?:^|\s{2,}|<<\s*)(\d{1,2}\.\d{1,2}\.\d{4})\s*$/.exec(line);
      if (m && parseDate(m[1])) { result.documentDate = parseDate(m[1]); break; }
    }
  }
  if (!result.documentDate) {
    for (const line of lines) {
      const dates = findDates(line);
      if (dates.length === 1) { result.documentDate = dates[0]; break; }
    }
  }
  if (!result.dueDate) {
    // "Ihr am 30.11.2026 fälliger Jahresbeitrag" / "frühe-\nstens zum 30.11.2026"
    const m = /\bam\s+(\d{1,2}\.\d{1,2}\.\d{4})\s+fallig/.exec(full) || /fruhe-?\s*stens\s+(?:zum|am)\s+(\d{1,2}\.\d{1,2}\.\d{4})/.exec(full.replace(/-\n/g, ''));
    if (m) result.dueDate = parseDate(m[1]);
  }
  const period = findPeriod(lines, lower);
  // Zeiträume aus Rechtsgrundlagen ("Satzung vom 11.07.2001 …") sind kein Abrechnungszeitraum
  const stale = period && result.documentDate && period[1] < `${Number(result.documentDate.slice(0, 4)) - 3}${result.documentDate.slice(4)}`;
  if (period && !stale) [result.periodStart, result.periodEnd] = period;

  // Regelmäßige Zahlungen (Bescheid, Abschlagsplan): Betrag und Rhythmus
  const plan = findInstallmentPlan(lines, lower);
  if (plan) {
    if (result.newInstallment === null || result.newInstallment === undefined) result.newInstallment = plan.amount;
    result.installmentInterval = plan.interval;
  }

  result.mandateReference = findValue(MANDATE_LABELS, lines, lower) || findMandateInText(lines);
  result.creditorId = findCreditorId(lines);
  result.loan = parseLoan(lines, lower);
  if (result.loan) {
    result.kind = 'contract';
    // Bei Kreditunterlagen ist der Kreditgeber der Aussteller (Kopfzeilen sind oft Anleitungen oder Tabellenköpfe)
    result.issuer = result.loan.lender || null;
    result.amount = result.loan.total ?? result.amount;
  }

  // Vertrag/Abschlagsplan ohne Kredit: kein "größter Betrag im Dokument", sondern der Abschlag
  if (result.kind === 'contract' && !result.loan) {
    result.amount = result.newInstallment ?? findTotal(lines, lower, false);
    result.contractStart = findDate(['lieferbeginn', 'vertragsbeginn', 'beginn der belieferung', 'belieferung ab', 'beginnt am', 'seit dem', 'ab dem'], lines, lower);
  }

  result.contractEnd = findContractEnd(lower.join(' '));
  // Kfz-Unterlagen: Kennzeichen (für die Zuordnung zum Auto)
  result.plate = /kfz|kraftfahrzeug|kennzeichen/.test(full) ? findPlate(lines.join('  ')) : null;

  const plain = lines.join(' ');
  result.utilityKind = result.loan ? null : detectUtility(plain);
  result.category = suggestCategory(result.issuer, plain, result.utilityKind, result.loan);
  return result;
}
