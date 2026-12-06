// Fahrzeuge: Kennzeichen in Umsätzen erkennen und Kfz-Kosten (Steuer, Versicherung, Werkstatt …) einem Auto zuordnen.
// Reine Logik (testbar).

import { addMonths, daysBetween, fold } from '../util.js';

// Häufige Abkürzungen in Überweisungstexten, die wie ein Kennzeichen aussehen ("VS-NR 123", "KD-NR 4711")
const NOT_A_PLATE = new Set(['NR', 'KD', 'RG', 'ID', 'REF', 'EUR', 'DE', 'IBAN', 'BIC', 'SEPA', 'TAN', 'PIN', 'MWST', 'UST', 'VNR', 'KNR', 'BLZ', 'AZ', 'NO']);
const VEHICLE_WORDS = /kfz|kraftfahrzeug|hauptzollamt|fahrzeug|\bpkw\b|kennzeichen|amtl\.?\s*kz|\bkz\b|zulassung|\bauto\b|motorrad|wohnmobil|anhanger/;

const PLATE_RE = /(?<![A-Z0-9ÄÖÜ])([A-ZÄÖÜ]{1,3})(?:\s*-\s*|\s+)([A-Z]{1,2})(?:\s*-\s*|\s?)([1-9]\d{0,3})([EH]?)(?![A-Z0-9ÄÖÜ,.])/g;

/** Einheitliche Schreibweise "AB-CD 123" */
export const formatPlate = (district, letters, number, suffix = '') => `${district}-${letters} ${number}${suffix}`;

/** Vergleichsform ohne Trennzeichen */
export const plateKey = (plate) => String(plate || '').toUpperCase().replace(/[^A-ZÄÖÜ0-9]/g, '');

/**
 * Kennzeichen im Text finden. Mit Bindestrich ("AB-CD 123") reicht das Muster,
 * ohne Bindestrich nur, wenn der Text nach Fahrzeug aussieht (Kfz-Steuer, Kennzeichen …).
 */
export function findPlate(text) {
  if (!text) return null;
  const upper = String(text).toUpperCase();
  const vehicleContext = VEHICLE_WORDS.test(fold(text));
  for (const m of upper.matchAll(PLATE_RE)) {
    const [whole, district, letters, number, suffix] = m;
    if (NOT_A_PLATE.has(district) || NOT_A_PLATE.has(letters) || NOT_A_PLATE.has(`${district}${letters}`)) continue;
    const hyphen = whole.includes('-');
    if (!hyphen && !vehicleContext) continue;
    // Ohne Bindestrich: Buchstaben und Zahl getrennt ("AB CD 12"), danach keine weiteren Ziffern (sonst eher eine Nummer wie "AB C1 2345")
    if (!hyphen && (!/[A-Z]\s+\d/.test(whole) || /^\s*\d/.test(upper.slice(m.index + whole.length)))) continue;
    // Ohne Trennung zwischen Buchstaben und Zahl ("ABCD123") nur mit Bindestrich am Bezirk
    if (district.length + letters.length + number.length + suffix.length > 8) continue;
    return formatPlate(district, letters, number, suffix);
  }
  // Kompakt nach "Kennzeichen" / "amtl. Kz." ("Kennzeichen: ABCD123")
  // Wo der Bezirk endet, ist ohne Trennzeichen nicht eindeutig – Buchstaben zusammen lassen
  const compact = /(?:kennzeichen|amtl\.?\s*kz\.?|\bkz\.?)\s*:?\s*([A-ZÄÖÜ]{2,5})([1-9]\d{0,3})([EH]?)\b/i.exec(text);
  if (compact) return `${compact[1].toUpperCase()} ${compact[2]}${compact[3].toUpperCase()}`;
  return null;
}

/** Sieht der Umsatz nach Auto aus? */
export function isVehicleCost(t) {
  const text = [t.counterparty, t.purpose].filter(Boolean).join(' ');
  return !!findPlate(text) || VEHICLE_WORDS.test(fold(text)) || /\btuv\b|dekra|prufstelle|werkstatt|reifen|autohaus|\batu\b|tankstelle/.test(fold(text));
}

// Versicherer, die oft ohne das Wort "Versicherung" im Umsatz stehen
const INSURER_RE = /versicherung|versicherer|\bvers\b|\bpolice\b|admiral|huk|allianz|\baxa\b|\bergo\b|\bhdi\b|\bvhv\b|\blvm\b|\bdevk\b|\bverti\b|da direkt|cosmosdirekt|provinzial|wurttembergische|\bwgv\b|gothaer|generali|\bzurich\b|r\+v|signal iduna|barmenia|itzehoer|sparkassen ?direkt/;

export const COST_TYPES = [
  { id: 'steuer', name: 'Kfz-Steuer', icon: '🏛️' },
  { id: 'versicherung', name: 'Versicherung', icon: '🛡️' },
  { id: 'werkstatt', name: 'Werkstatt & TÜV', icon: '🔧' },
  { id: 'tanken', name: 'Tanken & Laden', icon: '⛽' },
  { id: 'sonstiges', name: 'Sonstiges', icon: '🚗' },
];

/** Art der Kfz-Kosten */
export function costType(t, contractCategory = null) {
  const f = fold([t.counterparty, t.purpose].filter(Boolean).join(' '));
  // Kfz-Steuer geht an Hauptzollamt bzw. Bundeskasse (z. B. „Bundeskasse DO Trier“)
  if (/hauptzollamt|bundeskasse|kfz-?\s*steuer|kraftfahrzeugsteuer/.test(f)) return 'steuer';
  if (t.category === 'versicherungen' || contractCategory === 'versicherungen' || INSURER_RE.test(f)) return 'versicherung';
  if (t.category === 'steuern' || contractCategory === 'steuern') return 'steuer';
  if (/\btuv\b|dekra|\bgtu\b|\bhu\b|\bau\b|prufstelle|prufzentrum|hauptuntersuchung|werkstatt|reifen|inspektion|autohaus|\batu\b|reparatur/.test(f)) return 'werkstatt';
  if (/tankstelle|\baral\b|\bshell\b|\besso\b|totalenergies|\bjet\b|ladestrom|ladesaule|\bhem\b|\bstar\b|agip|avia|raiffeisen/.test(f)) return 'tanken';
  return 'sonstiges';
}

// ---------- Fristen (HU/TÜV, Inspektion, Reifenwechsel …) ----------

export const DEADLINE_TYPES = [
  { id: 'hu', name: 'HU/TÜV', icon: '🔍', warnDays: 60 },
  { id: 'inspektion', name: 'Inspektion', icon: '🔧', warnDays: 30 },
  { id: 'reifen', name: 'Reifenwechsel', icon: '🛞', warnDays: 21 },
  { id: 'sonstiges', name: 'Sonstiges', icon: '📌', warnDays: 30 },
];
export const deadlineType = (id) => DEADLINE_TYPES.find((t) => t.id === id) || DEADLINE_TYPES[3];

/** Bald fällig (innerhalb der Warnfrist) oder überfällig? */
export function deadlineStatus(d, now) {
  const days = daysBetween(now, d.date);
  if (days < 0) return 'overdue';
  return days <= deadlineType(d.type).warnDays ? 'soon' : 'ok';
}

/**
 * Nächster Termin, wenn die Frist heute erledigt wurde (null = Frist entfällt):
 * HU alle 24 Monate, Inspektion alle 12 Monate, Reifen zum nächsten Saisonwechsel (Mitte April / Mitte Oktober).
 */
export function nextDeadline(d, now) {
  if (d.type === 'hu') return addMonths(now, 24);
  if (d.type === 'inspektion') return addMonths(now, 12);
  if (d.type === 'reifen') {
    const y = Number(now.slice(0, 4));
    return [`${y}-04-15`, `${y}-10-15`, `${y + 1}-04-15`].find((x) => daysBetween(now, x) > 60);
  }
  return null;
}
