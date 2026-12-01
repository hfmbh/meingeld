// Allgemeine Hilfsfunktionen: Datum (immer als "YYYY-MM-DD"), Geld, Text.

export const uid = () =>
  (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));

// ---------- Datum ----------

const pad = (n) => String(n).padStart(2, '0');

export function isoFromParts(y, m, d) {
  return `${String(y).padStart(4, '0')}-${pad(m)}-${pad(d)}`;
}

export function today() {
  const now = new Date();
  return isoFromParts(now.getFullYear(), now.getMonth() + 1, now.getDate());
}

export function parts(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return { y, m, d };
}

export function daysInMonth(y, m) {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** Monate addieren wie ein Kalender: 31.01. + 1 Monat = 28./29.02. */
export function addMonths(iso, months) {
  const { y, m, d } = parts(iso);
  const total = y * 12 + (m - 1) + months;
  const ny = Math.floor(total / 12);
  const nm = (total % 12 + 12) % 12 + 1;
  return isoFromParts(ny, nm, Math.min(d, daysInMonth(ny, nm)));
}

export function addDays(iso, days) {
  const { y, m, d } = parts(iso);
  const date = new Date(Date.UTC(y, m - 1, d + days));
  return isoFromParts(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
}

export function dayNumber(iso) {
  const { y, m, d } = parts(iso);
  return Date.UTC(y, m - 1, d) / 86400000;
}

/** Tage von a bis b (positiv, wenn b später ist). */
export const daysBetween = (a, b) => dayNumber(b) - dayNumber(a);

export function validDate(y, m, d) {
  if (!(m >= 1 && m <= 12 && d >= 1 && d <= 31 && y >= 1)) return null;
  if (d > daysInMonth(y, m)) return null;
  return isoFromParts(y, m, d);
}

export const yearOf = (iso) => parts(iso).y;
export const monthKey = (iso) => iso.slice(0, 7);
export const startOfMonth = (iso) => iso.slice(0, 8) + '01';

const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
const WEEKDAYS = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];

export function fmtDate(iso) {
  if (!iso) return '';
  const { y, m, d } = parts(iso);
  return `${pad(d)}.${pad(m)}.${y}`;
}

export function fmtDateLong(iso) {
  if (!iso) return '';
  const { y, m, d } = parts(iso);
  return `${d}. ${MONTHS[m - 1]} ${y}`;
}

export function fmtDay(iso) {
  const { y, m, d } = parts(iso);
  const weekday = WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  return `${weekday}, ${d}. ${MONTHS[m - 1]}`;
}

export function fmtMonth(isoOrKey) {
  const [y, m] = isoOrKey.split('-').map(Number);
  return `${MONTHS[m - 1]} ${y}`;
}

export const monthName = (m) => MONTHS[m - 1];

export function fmtRelative(iso, base = today()) {
  const diff = daysBetween(base, iso);
  if (diff === 0) return 'heute';
  if (diff === 1) return 'morgen';
  if (diff === -1) return 'gestern';
  if (diff > 0) return `in ${diff} Tagen`;
  return `vor ${-diff} Tagen`;
}

// ---------- Geld ----------

const euroFormat = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' });
export const euro = (value) => euroFormat.format(Math.abs(value) < 0.005 ? 0 : value);
export const round2 = (value) => Math.round(value * 100) / 100;
export const sum = (values) => values.reduce((a, b) => a + b, 0);

/** Zahl aus Eingabefeld ("12,50", "1.234,56", "12.5") */
export function parseInputNumber(text) {
  if (text === null || text === undefined) return null;
  const s = String(text).trim();
  if (!s) return null;
  let cleaned = s.replace(/[€\s]/g, '').replace(/−/g, '-');
  if (cleaned.includes(',')) cleaned = cleaned.replace(/\./g, '').replace(',', '.');
  const value = Number(cleaned);
  return Number.isFinite(value) ? value : null;
}

export function fmtInputNumber(value) {
  if (value === null || value === undefined || value === '') return '';
  return String(value).replace('.', ',');
}

// ---------- Text ----------

/** Kleinbuchstaben ohne Akzente/Umlaute. Gleiche Länge wie das Original (ä -> a), damit Positionen passen. */
export function fold(text) {
  let out = '';
  for (const ch of text) {
    const base = ch.normalize('NFD')[0].toLowerCase();
    if (base.length === ch.length) {
      out += base;
    } else {
      const lower = ch.toLowerCase();
      out += lower.length === ch.length ? lower : ch;
    }
  }
  return out;
}

export const collapseWhitespace = (text) => text.split(/\s+/).filter(Boolean).join(' ');

export function escapeHtml(text) {
  return String(text).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

/** Deterministischer Hash für Import-Schlüssel */
export function fnv1a(text) {
  let hash = 0xcbf29ce484222325n;
  const bytes = new TextEncoder().encode(text);
  for (const byte of bytes) {
    hash ^= BigInt(byte);
    hash = (hash * 0x100000001b3n) & 0xffffffffffffffffn;
  }
  return hash.toString(16);
}

export function monthsText(value) {
  if (value === 0) return 'keine';
  if (value === 1) return '1 Monat';
  if (value === 12) return '1 Jahr';
  if (value % 12 === 0) return `${value / 12} Jahre`;
  return `${value} Monate`;
}
