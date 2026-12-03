// Liest Buchungen aus PDF-Kontoauszügen (Textzeilen), z. B. Sparkassen, Volksbanken, Direktbanken.
//
// Erwartetes Muster je Buchung:
//   Buchungsdatum [Valuta] Buchungstext … Betrag [Saldo]
//   Folgezeilen mit Verwendungszweck, IBAN, Mandatsreferenz, Gläubiger-ID …
// Ist eine Saldo-Spalte vorhanden, werden die Vorzeichen der Beträge daran geprüft.

import { parseAmount, parseDate } from './csv.js';
import { CREDITOR_CODE, isValidIban } from './invoice.js';
import { collapseWhitespace, fnv1a, fold, round2 } from '../util.js';

const DATE = String.raw`\d{1,2}\.\d{1,2}\.(?:\d{4}|\d{2})\.?`;
const START_RE = new RegExp(String.raw`^(${DATE})\s+(?:(${DATE})\s+)?(.*)$`);
const AMOUNT_TAIL_RE = /(?:^|\s)([+\-−]?\s?\d{1,3}(?:[.\s]\d{3})*,\d{2})\s*(S|H|-|\+)?\s*(?:EUR|€)?\s*$/i;

// Kopf- und Fußzeilen, die zwischen Buchungen stehen können (Seitenumbruch)
const FOOTER_RE = /^(seite\b|auszug\b|buchung\b|buchungstag|kontoauszug|kontostand|neuer kontostand|alter kontostand|ubertrag|summe\b|kontoinhaber|iban\b|bic\b|bitte beachten|datum\s+(?:erlauterung|vorgang|text))|amtsgericht|\bhrb\b|ust\.?-?id|seite\s*:?\s*\d+\s*(?:\/|von)\s*\d+|steuer-?nr|vorstand|aufsichtsrat/;

const SEPA_TYPES = /^(?:SGS|SCT|SLS-CORE|SLS-B2B|SDD|SCC|SEPA|SCT-INST|INST)$/i;
const BIC_RE = /^[A-Z]{6}[A-Z0-9]{2}(?:[A-Z0-9]{3})?$/;
const CREDITOR_RE = new RegExp(String.raw`\b([A-Z]{2}\d{2}${CREDITOR_CODE}\d{8,11})\b`);
const IBAN_TOKEN_RE = /\b([A-Z]{2}\d{2}(?:\s?[A-Z0-9]{4}){2,7}(?:\s?[A-Z0-9]{1,4})?)\b/g;
const TYPE_WORDS = /^(?:sepa[- ])?(?:folge|erst|basis-?)?(?:lastschrift(?:einzug)?|uberweisung(?:sgutschrift)?|gutschrift|dauerauftrag|kartenzahlung|kartenumsatz|echtzeituberweisung|online-uberweisung|lohn\/gehalt|gehalt\/rente|bargeldauszahlung|abschluss|entgelt|zahlungseingang|zahlungsausgang)\b[\s:.-]*/i;

/** Enthält der Name alle Namensteile des Kontoinhabers? ("Max Muster Erika Muster" ↔ "Max Muster") */
function isSamePerson(holder, name) {
  const tokens = (s) => fold(s).split(/[^a-z]+/).filter((t) => t.length > 1 && !['herr', 'herrn', 'frau', 'und'].includes(t));
  const h = tokens(holder);
  const n = new Set(tokens(name));
  return h.length >= 2 && h.every((t) => n.has(t));
}

function trailingAmounts(text) {
  const amounts = [];
  let tail = text;
  while (amounts.length < 2) {
    const m = AMOUNT_TAIL_RE.exec(tail);
    if (!m) break;
    let token = m[1].replace(/\s/g, '');
    if (m[2] && /^(s|-)$/i.test(m[2])) token = `-${token.replace(/^[+-]/, '')}`;
    const value = parseAmount(token);
    if (value === null) break;
    amounts.unshift(value);
    tail = tail.slice(0, m.index);
  }
  return { amounts, text: tail.trim() };
}

/** Zerlegt den Buchungstext in Empfänger, Verwendungszweck, IBAN und Lastschrift-Merkmale. */
export function splitBookingText(firstLine, continuation, bank = null) {
  const all = collapseWhitespace([firstLine, ...continuation].join(' '));
  let counterpartyIban = null;
  for (const m of all.matchAll(IBAN_TOKEN_RE)) {
    const candidate = m[1].replace(/\s/g, '');
    if (isValidIban(candidate)) { counterpartyIban = candidate; break; }
  }
  const creditorId = CREDITOR_RE.exec(all)?.[1] || null;

  // Strukturierter Text mit Semikolons (z. B. "105; SLS-CORE; Name; Zweck; IBAN; BIC; Mandat; Gläubiger-ID")
  if ((all.match(/;/g) || []).length >= 2) {
    let parts = all.split(';').map((p) => p.trim());
    if (/^\d{2,4}$/.test(parts[0])) parts = parts.slice(1);
    if (SEPA_TYPES.test(parts[0] || '')) parts = parts.slice(1);
    const isMeta = (p) => !p || BIC_RE.test(p) || CREDITOR_RE.test(p) || isValidIban(p.replace(/\s/g, ''));
    // Mandatsreferenz: Feld direkt vor der IBAN (Format "…; Mandat; IBAN; BIC; End-to-End-Referenz; Gläubiger-ID").
    // Das Feld nach der BIC ist eine Referenz, die sich bei jeder Abbuchung ändert.
    let mandate = null;
    if (creditorId) {
      const isId = (p) => !!p && /\d/.test(p) && /^[A-Z0-9][A-Z0-9 .\-/+]{4,}$/i.test(p) && !BIC_RE.test(p) && !isValidIban(p.replace(/\s/g, ''));
      const ibanIndex = parts.findIndex((p) => isValidIban((p || '').replace(/\s/g, '')));
      if (ibanIndex > 0 && isId(parts[ibanIndex - 1])) mandate = parts[ibanIndex - 1];
      if (!mandate) {
        const ci = parts.findIndex((p) => p.includes(creditorId));
        for (let k = ci - 1; k >= 0; k--) {
          if (!parts[k]) continue;
          if (BIC_RE.test(parts[k]) || isValidIban(parts[k].replace(/\s/g, ''))) break;
          mandate = parts[k];
          break;
        }
      }
    }
    const content = parts.filter((p) => !isMeta(p) && p !== mandate);
    return {
      counterparty: content[0] || null,
      purpose: content.slice(1).join(' ') || null,
      counterpartyIban,
      reference: [mandate, creditorId].filter(Boolean).join(' ') || null,
    };
  }

  // Bankeigene Buchung ohne Gegenkonto (z. B. "Kreditrateneinzug …", "Gebühr …"): Bank als Empfänger
  if (!counterpartyIban && bank && /einzug|gebuhr|entgelt|zinsen|abschluss|kreditrate|rate nr|tilgung|vertrag\s+\d/.test(fold(all))) {
    return { counterparty: bank, purpose: all, counterpartyIban: null, reference: creditorId };
  }

  // Freier Text: erste Zeile = Empfänger (ohne Buchungsart), Folgezeilen = Verwendungszweck
  const first = firstLine.replace(TYPE_WORDS, '').trim();
  const rest = continuation.filter((l) => !(counterpartyIban && l.replace(/\s/g, '').includes(counterpartyIban)));
  let counterparty = first || null;
  let purpose = rest.join(' ') || null;
  if (!counterparty && rest.length) { counterparty = rest[0]; purpose = rest.slice(1).join(' ') || null; }
  return { counterparty, purpose, counterpartyIban, reference: creditorId };
}

/**
 * @returns {{ rows: Array<{date, amount, counterparty, counterpartyIban, purpose, reference, key, balance}>,
 *            iban: string|null, closingBalance: number|null, bank: string|null, warnings: number }}
 */
export function parseStatement(rawLines) {
  const lines = rawLines.map((l) => l.replace(/ /g, ' ').trim());
  const entries = [];
  let current = null;
  let collecting = false;
  let headerIban = null;
  let closingBalance = null;
  let holder = null;
  const head = lines.slice(0, 5).join(' ');
  const bank = /\b(KT Bank|Sparkasse [A-ZÄÖÜ][\p{L}-]+|Volksbank[\p{L} -]*?eG|[A-Z][\p{L}-]+ Bank AG|[A-Z][\p{L}]+bank)\b/u.exec(head)?.[1]?.replace(/ AG$/, '') || null;

  for (const line of lines) {
    if (!line) continue;
    const folded = fold(line);
    if (!closingBalance && /neuer (konto)?stand|neuer saldo|kontostand am ende|endsaldo/.test(folded)) {
      const { amounts } = trailingAmounts(line);
      if (amounts.length) closingBalance = amounts[amounts.length - 1];
    }
    if (!holder) {
      const h = /kontoinhaber(?:in)?\s*:?\s*(?:herrn?|frau)?\s*(.+)$/i.exec(line);
      if (h) holder = h[1].split(/\s{2,}/)[0].replace(/\d{1,2}\.\d{1,2}\.\d{2,4}.*/, '').trim();
    }
    const start = START_RE.exec(line);
    const date = start ? parseDate(start[1].replace(/\.$/, '')) : null;
    if (start && date) {
      const { amounts, text } = trailingAmounts(start[3]);
      if (amounts.length) {
        current = { date, text, continuation: [], amount: amounts[0], balance: amounts.length > 1 ? amounts[1] : null };
        entries.push(current);
        collecting = true;
        continue;
      }
    }
    if (!entries.length && !headerIban) {
      for (const m of line.toUpperCase().matchAll(IBAN_TOKEN_RE)) {
        const candidate = m[1].replace(/\s/g, '');
        if (isValidIban(candidate)) { headerIban = candidate; break; }
      }
    }
    if (FOOTER_RE.test(folded)) { collecting = false; continue; }
    if (collecting && current && current.continuation.length < 14) current.continuation.push(line);
  }

  // Vorzeichen über die Saldo-Spalte prüfen (wenn vorhanden)
  let warnings = 0;
  for (let i = 1; i < entries.length; i++) {
    const prev = entries[i - 1].balance;
    const cur = entries[i].balance;
    if (prev === null || cur === null) continue;
    const diff = round2(cur - prev);
    if (Math.abs(Math.abs(diff) - Math.abs(entries[i].amount)) < 0.011) entries[i].amount = diff;
    else warnings++;
  }

  const occurrences = {};
  const rows = entries.map((e) => {
    const parts = splitBookingText(e.text, e.continuation, bank);
    // Überweisungen von/an den Kontoinhaber selbst sind Umbuchungen (keine Einnahme/Ausgabe)
    if (holder && parts.counterparty && isSamePerson(holder, parts.counterparty)) parts.category = 'umbuchung';
    const amount = round2(e.amount);
    const fingerprint = [e.date, amount.toFixed(2), (parts.counterparty || '').toLowerCase(), (parts.purpose || '').toLowerCase()].join('|');
    const occurrence = occurrences[fingerprint] || 0;
    occurrences[fingerprint] = occurrence + 1;
    const standingOrder = /dauerauftrag/i.test([e.text, ...e.continuation].join(' '));
    return { date: e.date, amount, ...parts, balance: e.balance, standingOrder, key: `pdf-${fnv1a(fingerprint)}-${occurrence}` };
  });

  if (closingBalance === null && entries.length && entries[entries.length - 1].balance !== null) {
    closingBalance = entries[entries.length - 1].balance;
  }
  return { rows, iban: headerIban, closingBalance, bank, holder, warnings };
}
