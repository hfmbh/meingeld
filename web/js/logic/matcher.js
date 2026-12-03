// Ordnet Umsätze und Belege automatisch Verträgen zu und Belege den passenden Umsätzen.
// Jede Zuordnung bekommt eine Punktzahl; ab THRESHOLD gilt sie als sicher genug.

import { matches, normalize } from './categorizer.js';
import { normalizedKey } from './detector.js';
import { CREDITOR_ID_RE, compact } from './invoice.js';
import { daysBetween } from '../util.js';
import { findPlate, plateKey } from './vehicles.js';

export const THRESHOLD = 50;

/** Nummern unter 4 Zeichen sind zu unspezifisch. */
export function usable(number) {
  const c = compact(number);
  return c.length >= 4 ? c : null;
}

const GENERIC = new Set(['deutsche', 'deutschland', 'stadt', 'gemeinde', 'landkreis', 'kreis', 'verwaltung', 'service', 'services', 'international', 'europe', 'germany']);

/** Kommen Anbieter/Suchbegriffe (oder ohne Anbieter: der Name) des Vertrags im Text vor? */
export function nameMatches(contract, text) {
  const n = normalize(text);
  const terms = [...(contract.keywords || [])];
  if (contract.provider) terms.push(contract.provider);
  if (!terms.length) terms.push(contract.name);
  for (const term of terms) {
    const key = normalizedKey(term, null);
    if (!key) continue;
    const parts = key.split(' ');
    const words = parts.slice(0, 2).join(' ');
    if (words.length < 3) continue;
    if (matches(words, n)) return true;
    if (parts.length > 1 && parts[0].length >= 6 && !GENERIC.has(parts[0]) && matches(parts[0], n)) return true;
  }
  return false;
}

const paymentText = (p) => [p.counterparty, p.purpose, p.reference].filter(Boolean).join(' ');

/** contract: {id, name, provider, contractNumber, customerNumber, iban, keywords[], amount}; payment: {id, date, amount, counterparty, counterpartyIban, purpose} */
/** Mandatsreferenz einer Lastschrift (aus reference "MANDAT GLÄUBIGER-ID"), ohne Gläubiger-ID. */
export function paymentMandate(payment) {
  const rest = String(payment.reference || '').replace(CREDITOR_ID_RE, ' ').trim();
  return usable(rest);
}

/** contract: {id, name, provider, contractNumber, customerNumber, mandateReference, creditorId, iban, keywords[], amount, category}
 *  payment: {id, date, amount, counterparty, counterpartyIban, purpose, reference} */
export function scoreContractPayment(contract, payment) {
  let score = 0;
  const reasons = [];
  const text = compact(paymentText(payment));
  const cn = usable(contract.contractNumber);
  const cu = usable(contract.customerNumber);
  const mandate = usable(contract.mandateReference);
  const creditor = usable(contract.creditorId);
  const payMandate = paymentMandate(payment);

  // Nummern aus Belegen des Vertrags (z. B. Bescheid-Nr. im Verwendungszweck einer Sammelabbuchung)
  const receiptHit = (contract.receiptNumbers || []).map(usable).some((n) => n && text.includes(n));
  const numberHit = (cn && text.includes(cn)) || receiptHit;

  // Lastschrift mit eigenem Mandat, in deren Text die Mandatsreferenz des Vertrags nirgends vorkommt
  // = anderes Mandat = anderer Vertrag (z. B. zweiter Kredit beim selben Kreditgeber).
  // Steht die Vertrags- oder Bescheidnummer im Text, hat sich nur das Mandat geändert (z. B. neues Konto).
  if (mandate && payMandate && !text.includes(mandate) && !numberHit) {
    return { id: contract.id, score: 0, reasons: ['andere Mandatsreferenz'] };
  }

  // Kfz: anderes Kennzeichen = anderes Auto = anderer Vertrag
  const contractPlate = plateKey(contract.plate);
  const payPlate = plateKey(findPlate(paymentText(payment)));
  if (contractPlate && payPlate) {
    if (contractPlate !== payPlate) return { id: contract.id, score: 0, reasons: ['anderes Kennzeichen'] };
    score += 60; reasons.push('Kennzeichen');
  }

  let strongIdentity = false;
  if (mandate && text.includes(mandate)) { score += 100; reasons.push('Mandatsreferenz'); strongIdentity = true; }
  else if (cn && text.includes(cn)) { score += 100; reasons.push('Vertragsnummer im Verwendungszweck'); strongIdentity = true; }
  else if (receiptHit) { score += 100; reasons.push('Beleg-/Bescheidnummer im Verwendungszweck'); strongIdentity = true; }
  else if (cu && text.includes(cu)) {
    score += 90; reasons.push('Kundennummer im Verwendungszweck');
    // Bankinterne Abbuchung ohne eigenes Mandat (z. B. "Kreditrateneinzug Kreditkonto-Nr. …") ist ebenfalls eindeutig
    if (!payMandate) strongIdentity = true;
  }
  if (creditor && text.includes(creditor)) { score += 60; reasons.push('Gläubiger-ID'); }
  const iban = usable(contract.iban);
  if (iban && compact(payment.counterpartyIban) === iban) { score += 70; reasons.push('gleiche IBAN'); }
  if (nameMatches(contract, paymentText(payment))) { score += 55; reasons.push('Anbieter passt'); }
  if (contract.amount > 0 && Math.abs(payment.amount) > 0) {
    const deviation = Math.abs(Math.abs(payment.amount) - contract.amount) / contract.amount;
    const final = contract.finalRateAmount;
    const fitsFinal = !!final && Math.abs(Math.abs(payment.amount) - final) / final <= 0.05;
    if (deviation < 0.005 || fitsFinal) { score += 20; reasons.push(fitsFinal ? 'Schlussrate' : 'gleicher Betrag'); }
    else if (deviation <= 0.15) { score += 10; reasons.push('ähnlicher Betrag'); }
    else if (score < 90) score -= 15;
    // Kredite haben feste Raten: Betrag muss passen (±2 %) bzw. Schlussrate sein.
    // Teilraten nur mit eindeutiger Mandats-/Vertragsnummer; Gutschriften (Auszahlung) nie.
    if (contract.category === 'kredite' && !fitsFinal) {
      const partial = strongIdentity && Math.abs(payment.amount) < contract.amount;
      if (payment.amount > 0 || (deviation > 0.02 && !partial)) score = Math.min(score, THRESHOLD - 1);
    }
  }
  return { id: contract.id, score, reasons };
}

const best = (list, min = THRESHOLD) =>
  list.filter((m) => m.score >= min).reduce((a, b) => (!a || b.score > a.score ? b : a), null);

export const bestContractForPayment = (payment, contracts) => best(contracts.map((c) => scoreContractPayment(c, payment)));

/** receipt: {text, issuer, amount, date, dueDate, invoiceNumber, contractNumber, customerNumber, iban} */
export function scoreContractReceipt(contract, receipt) {
  let score = 0;
  const reasons = [];
  const text = compact(receipt.text);
  const rc = compact(receipt.contractNumber);
  const ru = compact(receipt.customerNumber);
  const cn = usable(contract.contractNumber);
  const cu = usable(contract.customerNumber);
  let numberMatch = false;
  if (cn && (cn === rc || cn === ru || text.includes(cn))) { score += 100; reasons.push('Vertragsnummer gefunden'); numberMatch = true; }
  else if (cu && (cu === ru || cu === rc || text.includes(cu))) { score += 90; reasons.push('Kundennummer gefunden'); numberMatch = true; }
  else if (usable(contract.mandateReference) && text.includes(usable(contract.mandateReference))) { score += 100; reasons.push('Mandatsreferenz gefunden'); numberMatch = true; }
  if (usable(contract.creditorId) && text.includes(usable(contract.creditorId))) { score += 50; reasons.push('Gläubiger-ID gefunden'); numberMatch = true; }
  const iban = usable(contract.iban);
  if (iban && (iban === compact(receipt.iban) || text.includes(iban))) { score += 60; reasons.push('IBAN des Anbieters'); numberMatch = true; }
  // Anbieter: Aussteller zählt voll. Ein Name irgendwo im Text (z. B. "Guthaben wird an MUSTER BANK AG überwiesen")
  // ist nur ein schwacher Hinweis und reicht allein nicht für eine Zuordnung.
  if (receipt.issuer && nameMatches(contract, receipt.issuer)) { score += 50; reasons.push('Anbieter ist Aussteller'); }
  else if (nameMatches(contract, receipt.text || '')) { score += 20; reasons.push('Anbieter im Text erwähnt'); }
  if (receipt.amount !== null && receipt.amount !== undefined && contract.amount > 0 && Math.abs(Math.abs(receipt.amount) - contract.amount) < 0.01) {
    score += 15; reasons.push('gleicher Betrag');
  }
  // Kreditunterlagen (z. B. Tilgungsplan ohne Banknamen): gleicher Kreditbetrag bzw. gleiche Rate
  if (receipt.loanTotal && contract.loanTotal && Math.abs(receipt.loanTotal - contract.loanTotal) < 0.01) { score += 45; reasons.push('gleicher Kreditbetrag'); }
  if (receipt.loanInstallment && contract.amount > 0 && Math.abs(receipt.loanInstallment - contract.amount) < 0.01) { score += 20; reasons.push('gleiche Rate'); }
  // Kreditunterlagen gehören zu Krediten, Abrechnungen/Rechnungen nicht – außer eine Nummer passt eindeutig
  // Beide haben eine Vertrags-/Kontonummer und sie sind verschieden: anderer Vertrag
  // (z. B. zweites Abrechnungskonto beim selben Anbieter, gleiche Kundennummer oder Gläubiger-ID)
  if (cn && usable(receipt.contractNumber) && cn !== rc) score = Math.min(score, THRESHOLD - 1);
  const receiptIsLoan = !!receipt.loanTotal || receipt.category === 'kredite';
  const contractIsLoan = contract.category === 'kredite';
  if (receiptIsLoan !== contractIsLoan && !numberMatch) score = Math.min(score, THRESHOLD - 1);
  return { id: contract.id, score, reasons };
}

export const bestContractForReceipt = (receipt, contracts) => best(contracts.map((c) => scoreContractReceipt(c, receipt)));

export function scoreReceiptPayment(receipt, payment, contract = null, contractPaymentIds = new Set()) {
  let score = 0;
  const reasons = [];
  const text = compact(paymentText(payment));
  let amountMatches = false;
  let identity = false;
  let invoiceHit = false;

  if (receipt.amount !== null && receipt.amount !== undefined && Math.abs(Math.abs(receipt.amount) - Math.abs(payment.amount)) < 0.01) {
    // Rechnung (positiv) ↔ Ausgabe, Gutschrift (negativ) ↔ Eingang
    if ((receipt.amount >= 0) === (payment.amount < 0)) { score += 40; reasons.push('gleicher Betrag'); amountMatches = true; }
  }
  const inv = usable(receipt.invoiceNumber);
  const num = usable(receipt.contractNumber) || usable(receipt.customerNumber);
  if (inv && text.includes(inv)) { score += 70; reasons.push('Rechnungsnummer im Verwendungszweck'); identity = true; invoiceHit = true; }
  else if (num && text.includes(num)) { score += 35; reasons.push('Vertrags-/Kundennummer im Verwendungszweck'); identity = true; }
  const mandate = usable(receipt.mandateReference);
  if (mandate && text.includes(mandate)) { score += 35; reasons.push('Mandatsreferenz'); identity = true; }
  const iban = usable(receipt.iban);
  if (iban && compact(payment.counterpartyIban) === iban) { score += 25; reasons.push('gleiche IBAN'); identity = true; }

  const issuerKey = receipt.issuer ? normalizedKey(receipt.issuer, null) : null;
  const payKey = normalizedKey(payment.counterparty, payment.purpose);
  if (issuerKey && payKey && issuerKey.split(' ')[0] === payKey.split(' ')[0]) {
    score += 25; reasons.push('Empfänger passt'); identity = true;
  } else if (contract && nameMatches(contract, paymentText(payment))) {
    score += 20; reasons.push('Anbieter passt'); identity = true;
  }
  if (contractPaymentIds.has(payment.id)) { score += 15; reasons.push('gehört zum Vertrag'); identity = true; }

  const reference = receipt.dueDate || receipt.date;
  if (reference) {
    const days = daysBetween(reference, payment.date);
    const [lo, hi] = receipt.dueDate ? [-12, 12] : [-10, 45];
    if (days >= lo && days <= hi) { score += 20; reasons.push('passender Zeitraum'); }
    else if (Math.abs(days) > 120) score -= 40;
    else score -= 10;
  }
  // Ohne gleichen Betrag nur bei gefundener Rechnungsnummer zuordnen
  if (!amountMatches && !invoiceHit) score = Math.min(score, THRESHOLD - 1);
  // Nur Betrag und Datum gleich: als Vorschlag zeigen, aber nicht automatisch zuordnen
  if (!identity) score = Math.min(score, THRESHOLD + 9);
  return { id: payment.id, score, reasons };
}

export function bestPaymentForReceipt(receipt, payments, contract = null, contractPaymentIds = new Set()) {
  const candidates = payments
    .map((p) => scoreReceiptPayment(receipt, p, contract, contractPaymentIds))
    .filter((m) => m.score >= THRESHOLD + 10)
    .sort((a, b) => b.score - a.score);
  if (!candidates.length) return null;
  const [first, second] = candidates;
  if (second && second.score === first.score && first.score < 90) return null;
  return first;
}
