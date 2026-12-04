// Gehaltsrechner: Schichtrhythmus, Feiertage, Brutto mit Zuschlägen, Steuer- und Sozialabzüge, Netto.
// Reine Rechenlogik (testbar). Persönliche Werte (Gehalt, Zulagen, Steuermerkmale) stehen nicht im Code,
// sondern im Gehaltsprofil, das nur auf dem Gerät gespeichert wird.

import { lohnsteuer, PARAMS_2026 } from './lohnsteuer.js';
import { addDays, daysBetween, daysInMonth, isoFromParts, parts, round2, sum } from '../util.js';

// ---------- Kalender ----------

/** Ostersonntag (Gauß/Meeus) */
export function easter(y) {
  const a = y % 19; const b = Math.floor(y / 100); const c = y % 100;
  const d = Math.floor(b / 4); const e = b % 4; const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3); const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4); const k = c % 4; const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return isoFromParts(y, month, day);
}

/** Gesetzliche Feiertage; Standard: Nordrhein-Westfalen */
export function holidays(y, state = 'NW') {
  const e = easter(y);
  const list = {
    [isoFromParts(y, 1, 1)]: 'Neujahr',
    [addDays(e, -2)]: 'Karfreitag',
    [addDays(e, 1)]: 'Ostermontag',
    [isoFromParts(y, 5, 1)]: 'Tag der Arbeit',
    [addDays(e, 39)]: 'Christi Himmelfahrt',
    [addDays(e, 50)]: 'Pfingstmontag',
    [isoFromParts(y, 10, 3)]: 'Tag der Deutschen Einheit',
    [isoFromParts(y, 12, 25)]: '1. Weihnachtstag',
    [isoFromParts(y, 12, 26)]: '2. Weihnachtstag',
  };
  if (['NW', 'BW', 'BY', 'HE', 'RP', 'SL'].includes(state)) list[addDays(e, 60)] = 'Fronleichnam';
  if (['NW', 'BW', 'BY', 'RP', 'SL'].includes(state)) list[isoFromParts(y, 11, 1)] = 'Allerheiligen';
  return list;
}

export const weekday = (iso) => { const { y, m, d } = parts(iso); return new Date(Date.UTC(y, m - 1, d)).getUTCDay(); }; // 0 = So

/** Ist laut Rhythmus an diesem Tag Schicht? Vor dem ersten Schichttag gilt der Rhythmus nicht. */
export function isShiftDay(iso, rhythm) {
  if (iso < rhythm.start) return false;
  const cycle = rhythm.work + rhythm.off;
  const k = ((daysBetween(rhythm.start, iso) % cycle) + cycle) % cycle;
  return k < rhythm.work;
}

const minutes = (hhmm) => { const [h, m] = String(hhmm).split(':').map(Number); return h * 60 + (m || 0); };

/** Stunden einer Schicht: bezahlt, davon Nacht (00–06 und 20–24 Uhr) und Tag; die Pause wird vom Tagesteil abgezogen */
export function shiftHours(shift) {
  let start = minutes(shift.start);
  let end = minutes(shift.end);
  if (end <= start) end += 24 * 60;
  let night = 0;
  for (let t = start; t < end; t++) {
    const mod = t % (24 * 60);
    if (mod < 6 * 60 || mod >= 20 * 60) night++;
  }
  const total = (end - start - (shift.pauseMin || 0)) / 60;
  const nightH = night / 60;
  return { total, night: nightH, day: total - nightH };
}

// ---------- Monat ----------

export const DAY_KINDS = {
  schicht: 'Schicht',
  frei: 'Frei',
  urlaub: 'Urlaub',
  krank: 'Krank',
  extra: 'Zusatzschicht',
};

/** Tage eines Monats mit Art (Schicht/Frei/Urlaub/…), Wochentag und Feiertag */
export function monthDays(key, profile, overrides = {}) {
  const [y, m] = key.split('-').map(Number);
  const hol = holidays(y, profile.state || 'NW');
  const out = [];
  for (let d = 1; d <= daysInMonth(y, m); d++) {
    const iso = isoFromParts(y, m, d);
    const planned = isShiftDay(iso, profile.rhythm) ? 'schicht' : 'frei';
    out.push({ date: iso, weekday: weekday(iso), holiday: hol[iso] || null, planned, kind: overrides[iso] || planned });
  }
  return out;
}

/** Zuschläge einer gearbeiteten Schicht (Beträge, steuerfreier und beitragsfreier Teil nach § 3b EStG / SvEV) */
export function shiftPremiums(day, profile) {
  const z = profile.zuschlaege;
  const basis = profile.stundenBasis;
  const g = Math.min(profile.steuerGrundlohn || basis, 50);
  const gSv = Math.min(g, 25);
  const h = shiftHours(profile.rhythm.shift);
  const lines = [];
  const add = (key, name, hours, rate, freePct = 0) => {
    if (!(hours > 0) || !(rate > 0)) return;
    rate = Math.round(rate * 100 + 1e-6) / 100; // kaufmännisch, auch bei 18,525
    const amount = round2(hours * rate);
    const stfrei = round2(Math.min(amount, hours * g * freePct));
    const svfrei = round2(Math.min(amount, hours * gSv * freePct));
    lines.push({ key, name, hours, rate, amount, stfrei, svfrei });
  };
  if (day.holiday) {
    add('feiertag', 'Feiertagszuschlag', h.total, (basis * z.feiertagPct) / 100, 1.25);
  } else if (day.weekday === 0) {
    add('sonntag', 'Sonntagszuschlag', h.day, (basis * z.sonntagPct) / 100, 0.5);
    add('sonntag', 'Sonntagszuschlag', h.night, (basis * z.sonntagPct) / 100, 0.5);
  } else {
    add('nacht', 'Nachtzuschlag', h.night, z.nachtProStd, 0.25);
    if (day.weekday === 6) {
      add('samstag', 'Samstagszuschlag', h.day, z.samstagProStd, 0);
      add('samstagNacht', 'Samstag-Nacht-Zuschlag', h.night, (basis * z.samstagNachtPct) / 100, 0.5);
    }
  }
  return lines;
}

/** Zeilen gleicher Art zusammenfassen */
function group(lines) {
  const map = new Map();
  for (const l of lines) {
    const k = `${l.key}|${l.rate}`;
    const g = map.get(k) || { ...l, hours: 0, amount: 0, stfrei: 0, svfrei: 0 };
    g.hours += l.hours; g.amount += l.amount; g.stfrei += l.stfrei; g.svfrei += l.svfrei;
    map.set(k, g);
  }
  // Betrag wie in der Abrechnung: Stunden × Satz (nicht die Summe einzeln gerundeter Tage)
  return [...map.values()].map((g) => {
    const amount = round2(g.hours * g.rate);
    return { ...g, hours: round2(g.hours), amount, stfrei: round2(Math.min(amount, g.stfrei)), svfrei: round2(Math.min(amount, g.svfrei)) };
  });
}

/** Auszahlungstag: fester Tag im Monat oder letzter Bankarbeitstag */
export function payday(key, profile) {
  const [y, m] = key.split('-').map(Number);
  const hol = holidays(y, profile.state || 'NW');
  let d = profile.payday === 'last' || !profile.payday ? daysInMonth(y, m) : Math.min(Number(profile.payday), daysInMonth(y, m));
  let iso = isoFromParts(y, m, d);
  // auf den vorherigen Bankarbeitstag ziehen
  for (let guard = 0; guard < 7 && (weekday(iso) === 0 || weekday(iso) === 6 || hol[iso] || iso.endsWith('-12-24') || iso.endsWith('-12-31')); guard++) iso = addDays(iso, -1);
  return iso;
}

/**
 * Gehalt eines Monats.
 * @param key "YYYY-MM"
 * @param profile Gehaltsprofil (siehe DEFAULT_PROFILE)
 * @param month Anpassungen des Monats: { days: {iso: kind}, extras: {index: Betrag}, oneTime: [{name, amount}] }
 */
export function calcMonth(key, profile, month = {}) {
  const days = monthDays(key, profile, month.days || {});
  const h = shiftHours(profile.rhythm.shift);
  const worked = days.filter((d) => d.kind === 'schicht' || d.kind === 'extra');
  const absent = days.filter((d) => d.kind === 'urlaub' || d.kind === 'krank');

  const lines = [];
  for (const f of profile.fixed || []) {
    if (f.amount) lines.push({ key: 'fix', name: f.name, amount: round2(f.amount), stfrei: 0, svfrei: 0 });
  }
  lines.push(...group(worked.flatMap((d) => shiftPremiums(d, profile))));

  // Zusatzschichten an freien Tagen: Mehrarbeit (Grundvergütung + Zuschlag)
  const extraDays = worked.filter((d) => d.kind === 'extra' && d.planned === 'frei');
  if (extraDays.length) {
    const hours = extraDays.length * h.total;
    const rate = round2(profile.stundenBasis * (1 + (profile.mehrarbeitPct ?? 25) / 100));
    lines.push({ key: 'mehrarbeit', name: 'Mehrarbeit (Zusatzschichten)', hours, rate, amount: round2(hours * rate), stfrei: 0, svfrei: 0 });
  }
  // Urlaub/Krankheit an Schichttagen: Durchschnittszulage statt Zuschlägen
  if (absent.length && profile.abwesenheitProStd > 0) {
    const hours = absent.filter((d) => d.planned === 'schicht').length * h.total;
    if (hours > 0) lines.push({ key: 'durchschnitt', name: 'Zulage bei Urlaub/Krankheit', hours, rate: profile.abwesenheitProStd, amount: round2(hours * profile.abwesenheitProStd), stfrei: 0, svfrei: 0 });
  }
  // Weitere regelmäßige Beträge (z. B. Mehrarbeit, Bereitschaft); pro Monat änderbar
  (profile.extras || []).forEach((e, i) => {
    const amount = month.extras?.[i] ?? e.amount;
    if (amount) lines.push({ key: 'extra', name: e.name, amount: round2(amount), stfrei: round2(Math.min(amount, e.stfrei || 0)), svfrei: round2(Math.min(amount, e.svfrei || 0)), editable: i });
  });

  // Einmalzahlungen (sonstige Bezüge): im Profil nach Monat, zusätzlich pro Monat
  const mNr = Number(key.slice(5, 7));
  const oneTime = [...(profile.oneTime || []).filter((o) => Number(o.month) === mNr), ...(month.oneTime || [])]
    .filter((o) => o.amount).map((o) => ({ key: 'einmal', name: o.name, amount: round2(o.amount), stfrei: 0, svfrei: 0, oneTime: true }));
  lines.push(...oneTime);

  const brutto = round2(sum(lines.map((l) => l.amount)));
  const sonstig = round2(sum(oneTime.map((l) => l.amount)));
  const laufend = round2(brutto - sonstig);
  const stfrei = round2(sum(lines.map((l) => l.stfrei)));
  const svfrei = round2(sum(lines.map((l) => l.svfrei)));
  const steuerLaufend = round2(laufend - stfrei);
  const svLaufend = round2(laufend - svfrei);

  // Sozialversicherung
  const p = PARAMS_2026;
  const sv = profile.sv;
  const kvBasis = Math.min(svLaufend, p.bbgKv / 12);
  const rvBasis = Math.min(svLaufend, p.bbgRv / 12) + sonstig;
  const rv = sv.rvPflicht === false ? 0 : round2(rvBasis * p.rvAn);
  const av = sv.avPflicht === false ? 0 : round2(rvBasis * p.avAn);
  const kvSatz = sv.kvSatz ?? 14.6;
  let pvSatz = 3.6;
  if (sv.kinderlos) pvSatz += 0.6;
  else pvSatz -= Math.max(0, Math.min(4, (sv.pvKinder || 0) - 1)) * 0.25;
  // allgemeiner Beitrag und Zusatzbeitrag werden getrennt gerundet (wie in der Abrechnung)
  const kvGesamt = round2(round2(kvBasis * kvSatz / 100) + round2(kvBasis * sv.kvz / 100));
  const pvGesamt = round2(kvBasis * pvSatz / 100);
  const kvAg = round2(round2(kvBasis * kvSatz / 200) + round2(kvBasis * sv.kvz / 200));
  const pvAg = round2(kvBasis * 1.8 / 100);
  const kv = round2(kvGesamt - kvAg);
  const pv = round2(pvGesamt - pvAg);

  // Steuern
  const st = profile.steuer;
  const tax = lohnsteuer({
    brutto: steuerLaufend, sonstig, jahresLaufend: steuerLaufend * 12 + (profile.sonstigeBisher || 0),
    stkl: st.stkl, zkf: st.zkf, kirche: st.kirche, kistSatz: st.kistSatz ?? 0.09,
    kvz: sv.kvz, pvKinder: sv.pvKinder, kinderlos: sv.kinderlos, rvPflicht: sv.rvPflicht, avPflicht: sv.avPflicht,
  });
  const lst = round2(tax.lst + tax.lstSonstig);
  const soli = round2(tax.soli + tax.soliSonstig);
  const kist = round2(tax.kist + tax.kistSonstig);

  const netto = round2(brutto - lst - soli - kist - rv - av - kv - pv);
  const abzuege = (profile.abzuege || []).filter((a) => a.amount).map((a) => ({ name: a.name, amount: round2(a.amount) }));
  const auszahlung = round2(netto - sum(abzuege.map((a) => a.amount)));

  return {
    key, days, lines, brutto, laufend, sonstig, stfrei, svfrei, steuerBrutto: round2(steuerLaufend + sonstig), svBrutto: round2(svLaufend + sonstig),
    lst, soli, kist, rv, av, kv, pv, kvGesamt, pvGesamt, kvAg, pvAg, kvFreiwillig: !!sv.freiwillig,
    netto, abzuege, auszahlung, payday: payday(key, profile),
    shifts: worked.length, sundays: worked.filter((d) => d.weekday === 0 && !d.holiday).length,
    saturdays: worked.filter((d) => d.weekday === 6 && !d.holiday).length, holidaysWorked: worked.filter((d) => d.holiday).length,
  };
}

/** Leeres Profil: nur Struktur, keine persönlichen Werte */
export const DEFAULT_PROFILE = {
  employer: '',
  state: 'NW',
  rhythm: { start: '2026-12-09', work: 6, off: 4, shift: { start: '05:30', end: '13:45', pauseMin: 30 } },
  fixed: [{ name: 'Grundgehalt', amount: 0 }],
  stundenBasis: 0,
  steuerGrundlohn: 0,
  zuschlaege: { nachtProStd: 0, samstagProStd: 0, samstagNachtPct: 50, sonntagPct: 70, feiertagPct: 100 },
  mehrarbeitPct: 25,
  abwesenheitProStd: 0,
  extras: [],
  oneTime: [],
  sonstigeBisher: 0,
  steuer: { stkl: 1, zkf: 0, kirche: false, kistSatz: 0.09 },
  sv: { freiwillig: false, kvSatz: 14.6, kvz: 2.9, pvKinder: 0, kinderlos: false },
  abzuege: [],
  payday: 'last',
};

/** Profil mit allen Feldern (fehlende aus DEFAULT_PROFILE) */
export function normalizeProfile(p) {
  const d = DEFAULT_PROFILE;
  return {
    ...d, ...p,
    rhythm: { ...d.rhythm, ...p?.rhythm, shift: { ...d.rhythm.shift, ...p?.rhythm?.shift } },
    zuschlaege: { ...d.zuschlaege, ...p?.zuschlaege },
    steuer: { ...d.steuer, ...p?.steuer },
    sv: { ...d.sv, ...p?.sv },
  };
}

export const profileComplete = (p) => !!p && sum((p.fixed || []).map((f) => f.amount || 0)) > 0 && p.stundenBasis > 0;
