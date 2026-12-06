// Dienstplan: Kalenderdatei (.ics) für den iPhone-Kalender und Urlaubskonto.
// Reine Logik ohne Speicherzugriff (testbar).

import { addDays, today } from '../util.js';
import { monthDays, payday, shiftOfDay } from './salary.js';

const monthKeys = (from, to) => {
  const out = [];
  let [y, m] = from.slice(0, 7).split('-').map(Number);
  const [ty, tm] = to.slice(0, 7).split('-').map(Number);
  while (y < ty || (y === ty && m <= tm)) { out.push(`${y}-${String(m).padStart(2, '0')}`); m++; if (m > 12) { m = 1; y++; } }
  return out;
};

/** Alle Tage von `from` bis `to` (inkl.) mit Art, Schichtzeiten und Bereitschaft – months = Einstellung salaryMonths */
export function planDays(profile, months, from, to) {
  return monthKeys(from, to).flatMap((k) => monthDays(k, profile, months[k]?.days || {}))
    .filter((d) => d.date >= from && d.date <= to);
}

// ---------- Kalenderdatei ----------

const ymd = (iso) => iso.replace(/-/g, '');
const stamp = (iso, hhmm) => `${ymd(iso)}T${hhmm.replace(':', '')}00`;
const esc = (s) => String(s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');
// Zeilen über 75 Zeichen falten (RFC 5545)
const fold = (line) => (line.length <= 74 ? line : line.match(/.{1,73}/g).join('\r\n '));
const minutes = (hhmm) => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; };

/** Aufeinanderfolgende Tage zu Zeiträumen zusammenfassen: [{ from, to }] */
function spans(dates) {
  const out = [];
  for (const d of [...dates].sort()) {
    const last = out[out.length - 1];
    if (last && addDays(last.to, 1) === d) last.to = d; else out.push({ from: d, to: d });
  }
  return out;
}

/**
 * Termine für den Kalender.
 * what = { schicht, urlaub, bereitschaft, mehrarbeit, gehalt } (true/false)
 * Ergebnis: [{ uid, title, date, end?, start?, stop? }] – ganztägig: date/end (inkl.), mit Uhrzeit: start/stop als "YYYY-MM-DDTHH:MM"
 */
export function workEvents(profile, months, from, to, what) {
  const days = planDays(profile, months, from, to);
  const out = [];
  const timed = (uid, title, d, shift) => {
    const endDay = minutes(shift.end) <= minutes(shift.start) ? addDays(d.date, 1) : d.date;
    out.push({ uid, title, start: `${d.date}T${shift.start}`, stop: `${endDay}T${shift.end}` });
  };
  for (const d of days) {
    const shift = shiftOfDay(d, profile);
    if (what.schicht && (d.kind === 'schicht' || d.kind === 'taf')) timed(`schicht-${d.date}`, d.kind === 'taf' ? 'TAF-Schicht' : 'Schicht', d, shift);
    if (what.mehrarbeit && d.kind === 'mehrarbeit') timed(`mehrarbeit-${d.date}`, 'Mehrarbeit', d, d.from && d.to ? { start: d.from, end: d.to } : shift);
  }
  const allDay = (kind, title, dates) => {
    for (const s of spans(dates)) out.push({ uid: `${kind}-${s.from}`, title, date: s.from, end: s.to });
  };
  if (what.urlaub) {
    allDay('urlaub', 'Urlaub', days.filter((d) => d.kind === 'urlaub').map((d) => d.date));
    allDay('mak', 'Frei (MAK)', days.filter((d) => d.kind === 'mak').map((d) => d.date));
  }
  if (what.bereitschaft) allDay('bereitschaft', 'Bereitschaft', days.filter((d) => d.bereitschaft).map((d) => d.date));
  if (what.gehalt) {
    for (const k of monthKeys(from, to)) {
      const p = payday(k, profile);
      if (p >= from && p <= to) out.push({ uid: `gehalt-${k}`, title: 'Gehalt', date: p, end: p });
    }
  }
  return out.sort((a, b) => ((a.date || a.start) < (b.date || b.start) ? -1 : 1));
}

/** Kalenderdatei (iCalendar) aus Terminen – Uhrzeiten ohne Zeitzone (gelten in der Zeitzone des Geräts) */
export function buildIcs(events, { name = 'Dienstplan', now = new Date() } = {}) {
  const dtstamp = now.toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//QuantumCash//Dienstplan//DE', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', `X-WR-CALNAME:${esc(name)}`];
  for (const e of events) {
    lines.push('BEGIN:VEVENT', `UID:${e.uid}@quantumcash`, `DTSTAMP:${dtstamp}`, `SUMMARY:${esc(e.title)}`);
    if (e.start) {
      const [d1, t1] = e.start.split('T');
      const [d2, t2] = e.stop.split('T');
      lines.push(`DTSTART:${stamp(d1, t1)}`, `DTEND:${stamp(d2, t2)}`);
    } else {
      lines.push(`DTSTART;VALUE=DATE:${ymd(e.date)}`, `DTEND;VALUE=DATE:${ymd(addDays(e.end || e.date, 1))}`, 'TRANSP:TRANSPARENT');
    }
    lines.push('END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return `${lines.map(fold).join('\r\n')}\r\n`;
}

// ---------- Urlaubskonto ----------

/**
 * Urlaub eines Jahres.
 * profile.urlaub = { anspruch: Tage pro Jahr, startJahr, uebertrag: Resturlaub aus dem Vorjahr des Startjahres }
 * Resturlaub wandert automatisch ins nächste Jahr (ab dem Startjahr).
 * Ergebnis: { anspruch, uebertrag, genommen, geplant, rest, days: [{ date, past }] }
 */
export function vacationYear(profile, months, year, now = today()) {
  const u = profile.urlaub || {};
  const anspruch = Number(u.anspruch) || 0;
  const start = Number(u.startJahr) || year;
  const used = (y) => planDays(profile, months, `${y}-01-01`, `${y}-12-31`).filter((d) => d.kind === 'urlaub');
  let uebertrag = Number(u.uebertrag) || 0;
  for (let y = start; y < year; y++) uebertrag = Math.max(0, uebertrag + anspruch - used(y).length);
  if (year < start) uebertrag = 0;
  const days = used(year).map((d) => ({ date: d.date, past: d.date <= now }));
  const genommen = days.filter((d) => d.past).length;
  const geplant = days.length - genommen;
  return { anspruch, uebertrag, genommen, geplant, rest: anspruch + uebertrag - days.length, days };
}
