// Erkennt wiederkehrende Zahlungen (Verträge, Abos, Miete …) in einer Liste von Umsätzen.
// Ausgaben werden nach Empfänger gruppiert; gleichmäßige Abstände (Woche … Jahr) und ähnliche Beträge (±20 %) = Vertrag.

import { INTERVALS, countsInStatistics } from './categories.js';
import { addDays, addMonths, daysBetween, today } from '../util.js';
import { findPlate, plateKey } from './vehicles.js';

const STOPWORDS = new Set(['gmbh', 'ag', 'se', 'co', 'kg', 'bv', 'ltd', 'inc', 'sagt', 'danke', 'end', 'to', 'ref']);

/** "NETFLIX INTERNATIONAL B.V. 123456" -> "netflix international b" */
export function normalizedKey(counterparty, purpose) {
  const source = (counterparty ? counterparty : purpose) || '';
  const folded = source.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  const words = folded.split(/[^\p{L}]+/u).filter((w) => w && !STOPWORDS.has(w));
  const key = words.slice(0, 3).join(' ');
  return key || null;
}

const DATE_LIKE = /^(?:(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])|(?:0[1-9]|[12]\d|3[01])(?:0[1-9]|1[0-2])(?:19|20)\d{2})$/;

/** Nummern im Verwendungszweck/Mandat (z. B. Kassenzeichen, Objekt-Nr.), ohne Datumsangaben */
export function refTokens(p) {
  const text = [p.purpose, p.reference].filter(Boolean).join(' ').toUpperCase();
  const out = new Set();
  for (const raw of text.split(/[\s,;:()]+/)) {
    const t = raw.replace(/[.\-/]/g, '');
    if (t.length < 5 || t.length > 24 || !/^[A-Z0-9]+$/.test(t)) continue;
    if ((t.match(/\d/g) || []).length < 4 || DATE_LIKE.test(t)) continue;
    out.add(t);
  }
  return [...out];
}

/**
 * Mehrere Zahlungen am selben Tag beim selben Empfänger (z. B. Straßenreinigung für zwei Grundstücke):
 * nach Nummern aufteilen, die bei mehreren Zahlungen wiederkehren, aber nicht bei allen.
 * Ergebnis: [{ ref, list }] oder null, wenn sich nichts sinnvoll trennen lässt.
 */
function splitByReference(list) {
  const dates = new Set();
  if (!list.some((p) => (dates.has(p.date) ? true : (dates.add(p.date), false)))) return null;
  const tokens = list.map(refTokens);
  const freq = new Map();
  for (const ts of tokens) for (const t of ts) freq.set(t, (freq.get(t) || 0) + 1);
  const stable = (t) => freq.get(t) >= 2 && freq.get(t) < list.length;
  const parts = new Map();
  list.forEach((p, i) => {
    // die genaueste Nummer (seltenste, die mehrfach vorkommt), z. B. Vertrags- statt Kundennummer
    const ref = tokens[i].filter(stable).sort((a, b) => freq.get(a) - freq.get(b))[0] || '';
    if (!parts.has(ref)) parts.set(ref, []);
    parts.get(ref).push(p);
  });
  const named = [...parts].filter(([ref]) => ref);
  if (!named.length || parts.size < 2) return null;
  return [...parts].map(([ref, l]) => ({ ref: ref || null, list: l }));
}

export function displayName(counterparty, purpose) {
  const raw = (counterparty ? counterparty : purpose) || 'Unbekannt';
  const cleaned = raw.replace(/\d/g, '').replace(/^[\s\p{P}]+|[\s\p{P}]+$/gu, '');
  const base = cleaned || raw;
  if (base === base.toUpperCase()) {
    return base.toLowerCase().replace(/(^|[\s\-./])(\p{L})/gu, (_, sep, ch) => sep + ch.toUpperCase());
  }
  return base;
}

export function median(values) {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 0 ? (s[mid - 1] + s[mid]) / 2 : s[mid];
}

export function step(iso, intervalDef) {
  return intervalDef.step.days ? addDays(iso, intervalDef.step.days) : addMonths(iso, intervalDef.step.months);
}

/**
 * @param payments [{id, date, amount, counterparty, purpose, category}]
 * @returns [{key, name, category, interval, lastAmount, lastDate, nextDate, paymentIds, monthlyCost, yearlyCost}]
 */
export function detect(payments, now = today()) {
  // Daueraufträge zählen auch als Umbuchung (z. B. Sparrate aufs Tagesgeld)
  const expenses = payments.filter((p) => p.amount < 0 && (countsInStatistics(p.category) || p.standingOrder));
  const groups = new Map();
  for (const p of expenses) {
    const base = normalizedKey(p.counterparty, p.purpose) || '';
    if (!base) continue;
    // Gleicher Empfänger, verschiedene Autos (Kfz-Steuer, Versicherung): je Kennzeichen eine Reihe
    const plate = findPlate([p.counterparty, p.purpose].filter(Boolean).join(' '));
    const key = plate ? `${base} ${plateKey(plate).toLowerCase()}` : base;
    if (!groups.has(key)) groups.set(key, { base, plate, list: [] });
    groups.get(key).list.push(p);
  }
  // Gleicher Empfänger, mehrere Verträge mit eigener Nummer (Zahlungen am selben Tag): je Nummer eine Reihe
  for (const [key, g] of [...groups]) {
    const parts = splitByReference(g.list);
    if (!parts) continue;
    groups.delete(key);
    for (const { ref, list } of parts) groups.set(ref ? `${key} #${ref}` : key, { ...g, ref, list });
  }

  const contracts = [];
  const queue = [...groups].map(([key, g]) => ({ key, ...g, split: false }));
  while (queue.length) {
    const { key, base, plate, ref, list: group, split, band } = queue.shift();
    const found = evaluate(key, group, now);
    if (found) { contracts.push({ ...found, baseKey: base, plate: plate || null, ref: ref || null, band: band || null }); continue; }
    // Mehrere Verträge beim selben Empfänger ohne Unterscheidungsmerkmal (z. B. Kfz-Steuer für drei Autos):
    // nach Betrag aufteilen und jede Gruppe einzeln prüfen
    if (split || group.length < 4) continue;
    for (const cluster of amountClusters(group)) {
      if (cluster.length === group.length) break;
      const amounts = cluster.map((p) => Math.abs(p.amount));
      const lo = Math.min(...amounts); const hi = Math.max(...amounts);
      queue.push({ key: `${key} ~${Math.round(median(amounts))}`, base, plate, ref, list: cluster, split: true, band: [lo * 0.9, hi * 1.1] });
    }
  }
  return contracts.sort((a, b) => b.monthlyCost - a.monthlyCost);
}

/** Zahlungen nach Betrag gruppieren (benachbarte Beträge mit höchstens 15 % Abstand) */
function amountClusters(group) {
  const sorted = [...group].sort((a, b) => Math.abs(a.amount) - Math.abs(b.amount));
  const out = [];
  for (const p of sorted) {
    const last = out[out.length - 1];
    const prev = last && Math.abs(last[last.length - 1].amount);
    if (last && Math.abs(Math.abs(p.amount) - prev) / prev <= 0.15) last.push(p); else out.push([p]);
  }
  return out;
}

/** Gehört ein Umsatz zu einer erkannten Reihe? (gleicher Empfänger, ggf. gleiches Kennzeichen und Betragsband) */
export function inSeries(t, d) {
  if (normalizedKey(t.counterparty, t.purpose) !== (d.baseKey || d.key)) return false;
  const plate = findPlate([t.counterparty, t.purpose].filter(Boolean).join(' '));
  if (d.plate ? plateKey(plate) !== plateKey(d.plate) : !!plate && d.baseKey && d.baseKey !== d.key && !d.band) return false;
  if (d.ref && !refTokens(t).includes(d.ref)) return false;
  if (d.band) { const a = Math.abs(t.amount); if (a < d.band[0] || a > d.band[1]) return false; }
  return true;
}

function evaluate(key, group, now) {
  {
    if (group.length < 2) return null;
    const sorted = [...group].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    const distinct = [];
    for (const p of sorted) {
      if (distinct.length && distinct[distinct.length - 1].date === p.date) continue;
      distinct.push(p);
    }
    if (distinct.length < 2) return null;

    const gaps = [];
    for (let i = 1; i < distinct.length; i++) gaps.push(daysBetween(distinct[i - 1].date, distinct[i].date));
    const medianGap = median(gaps);
    const iv = INTERVALS.find((i) => medianGap >= i.days[0] && medianGap <= i.days[1]);
    // Dauerauftrag: von der Bank als wiederkehrend gekennzeichnet – zwei Ausführungen reichen
    const standingOrder = distinct.some((p) => p.standingOrder);
    if (!iv || distinct.length < (standingOrder ? 2 : iv.minimumOccurrences)) return null;

    const irregular = gaps.filter((g) => g < iv.days[0] || g > iv.days[1]).length;
    if (irregular > Math.max(0, Math.floor(gaps.length / 4))) return null;

    const amounts = distinct.map((p) => Math.abs(p.amount));
    const medianAmount = median(amounts);
    if (medianAmount <= 0) return null;
    const similar = amounts.filter((a) => Math.abs(a - medianAmount) / medianAmount <= 0.2).length;
    if (!standingOrder && similar / amounts.length < 0.75) return null;

    const last = distinct[distinct.length - 1];
    if (daysBetween(last.date, now) > iv.days[1] * 1.5) return null;

    let next = step(last.date, iv);
    let guard = 0;
    while (next < now && guard++ < 1000) next = step(next, iv);

    const lastAmount = Math.abs(last.amount);
    return {
      key,
      name: displayName(last.counterparty, last.purpose),
      standingOrder,
      counterpartyIban: last.counterpartyIban || null,
      counterparty: last.counterparty || null,
      purpose: last.purpose || null,
      accountId: last.accountId || null,
      lastId: last.id,
      category: last.category,
      interval: iv.id,
      lastAmount,
      lastDate: last.date,
      nextDate: next,
      paymentIds: sorted.map((p) => p.id),
      monthlyCost: lastAmount * iv.monthlyFactor,
      yearlyCost: lastAmount * iv.monthlyFactor * 12,
    };
  }
}
