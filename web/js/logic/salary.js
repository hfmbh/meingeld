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

/**
 * Tage mit erhöhtem Feiertagszuschlag (Tarif Metall/Stahl NRW: 150 %): Neujahr, 1. Mai, Ostersonntag,
 * Pfingstsonntag, 1. Weihnachtstag; 24.12. und 31.12. ab einer Uhrzeit (Standard 14 Uhr).
 * Steuerfrei nach § 3b EStG: 150 % am 1. Mai, 24.12. ab 14 Uhr, 25./26.12.; 125 % an anderen Feiertagen.
 */
export function premiumDay(iso) {
  const y = Number(iso.slice(0, 4));
  const md = iso.slice(5);
  const e = easter(y);
  if (md === '01-01' || md === '05-01' || md === '12-25' || iso === e || iso === addDays(e, 49)) return 'hoch';
  return null;
}
const stfreiHolidayPct = (iso, hol) => (['05-01', '12-25', '12-26'].includes(iso.slice(5)) ? 1.5 : hol[iso] ? 1.25 : 0.5);

export const weekday = (iso) => { const { y, m, d } = parts(iso); return new Date(Date.UTC(y, m - 1, d)).getUTCDay(); }; // 0 = So

/** Ist laut Rhythmus an diesem Tag Schicht? Der Rhythmus gilt auch vor dem Bezugstag (rückwärts fortgeschrieben). */
export function isShiftDay(iso, rhythm) {
  const cycle = rhythm.work + rhythm.off;
  const k = ((daysBetween(rhythm.start, iso) % cycle) + cycle) % cycle;
  return k < rhythm.work;
}

const minutes = (hhmm) => { const [h, m] = String(hhmm).split(':').map(Number); return h * 60 + (m || 0); };

/** Stunden einer Schicht: bezahlt, davon Nacht (22–06 Uhr) und Tag; die Pause wird vom Tagesteil abgezogen */
export function shiftHours(shift) {
  let start = minutes(shift.start);
  let end = minutes(shift.end);
  if (end <= start) end += 24 * 60;
  let night = 0;
  for (let t = start; t < end; t++) {
    const mod = t % (24 * 60);
    if (mod < 6 * 60 || mod >= 22 * 60) night++;
  }
  const pause = shift.pauseMin || 0;
  const day = end - start - night;
  // Pause vom Tagesteil abziehen, bei reinen Nachtschichten von der Nacht
  const dayMin = day >= pause ? day - pause : 0;
  const nightMin = day >= pause ? night : night - (pause - day);
  return { total: (dayMin + nightMin) / 60, night: nightMin / 60, day: dayMin / 60 };
}

// ---------- Monat ----------

export const DAY_KINDS = {
  schicht: 'Schicht',
  frei: 'Frei',
  urlaub: 'Urlaub',
  krank: 'Krank (mit AU)',
  krankOhneAu: 'Krank ohne AU',
  mak: 'Freizeit aus dem Mehrarbeitskonto (MAK)',
  mehrarbeit: 'Mehrarbeit',
  taf: 'Tarifausgleichsschicht (TAF)',
};

/** Tarifausgleichsschichten pro Jahr (Standard laut Tarif) */
export const TAF_PRO_JAHR = 5;

/** Eintrag eines Tages vereinheitlichen: früher nur die Art als Text, jetzt { kind, from, to, pauseMin, extraHours, bereitschaft } */
export function dayEntry(value) {
  if (!value) return {};
  if (typeof value === 'string') return value === 'extra' ? { kind: 'mehrarbeit' } : { kind: value };
  return value.kind === 'extra' ? { ...value, kind: 'mehrarbeit' } : value;
}

/**
 * Wiederkehrende Rufbereitschaft: profile.bereitschaftPlan = { start (Montag der Woche), everyWeeks, freiMehrarbeit }.
 * Gilt ab `start` für 7 Tage, dann alle `everyWeeks` Wochen (nicht rückwirkend).
 */
export function standbyWeekStart(iso, plan) {
  if (!plan?.start || !(plan.everyWeeks > 0) || iso < plan.start) return null;
  const off = daysBetween(plan.start, iso) % (plan.everyWeeks * 7);
  return off < 7 ? addDays(iso, -off) : null;
}

/** Nächste Bereitschaftswochen ab einem Datum: [{ from, to }] */
export function nextStandbyWeeks(plan, fromIso, count = 4) {
  if (!plan?.start || !(plan.everyWeeks > 0)) return [];
  let start = plan.start;
  while (addDays(start, 6) < fromIso) start = addDays(start, plan.everyWeeks * 7);
  return Array.from({ length: count }, (_, i) => {
    const from = addDays(start, i * plan.everyWeeks * 7);
    return { from, to: addDays(from, 6) };
  });
}

/** Eintrag eines Tages aus der geplanten Bereitschaftswoche (oder null) */
export function standbyPlanEntry(iso, profile) {
  const plan = profile.bereitschaftPlan;
  const weekStart = standbyWeekStart(iso, plan);
  if (!weekStart) return null;
  const shift = isShiftDay(iso, profile.rhythm);
  const entry = { kind: shift ? 'schicht' : plan.freiMehrarbeit ? 'mehrarbeit' : 'frei', bereitschaft: { from: STANDBY_FROM, to: STANDBY_TO } };
  if (iso === weekStart) entry.bereitschaftWoche = true;
  return entry;
}

/** Tage eines Monats mit Art (Schicht/Frei/Urlaub/…), Wochentag und Feiertag */
export function monthDays(key, profile, overrides = {}) {
  const [y, m] = key.split('-').map(Number);
  const hol = holidays(y, profile.state || 'NW');
  const out = [];
  for (let d = 1; d <= daysInMonth(y, m); d++) {
    const iso = isoFromParts(y, m, d);
    const planned = isShiftDay(iso, profile.rhythm) ? 'schicht' : 'frei';
    // Eigener Eintrag geht vor; sonst gilt die geplante Bereitschaftswoche
    const plan = overrides[iso] ? null : standbyPlanEntry(iso, profile);
    const entry = plan || dayEntry(overrides[iso]);
    out.push({ ...entry, date: iso, weekday: weekday(iso), holiday: hol[iso] || null, planned, kind: entry.kind || planned, fromPlan: !!plan });
  }
  return out;
}

/**
 * Stunden eines Zeitraums nach Tagesart und Zeitband – Grundlage der Stahl-Zuschläge (Tarifkarte Stahl NRW).
 * Tagesart: wt (Mo–Fr), sa, so, feiertag, hoch (Neujahr, 1. Mai, Ostern, Pfingsten, 25.12.; 24./31.12. ab heiligabendAb).
 * Zeitband: frueh (06–14 Uhr), spaet (14–22 Uhr), nacht (22–06 Uhr). Die Pause wird vom größten Teil abgezogen.
 * @returns { 'wt|frueh': Std., …, total }
 */
export function bandHours(date, start, end, pauseMin = 0, state = 'NW', heiligabendAb = '14:00') {
  const s0 = minutes(start);
  let e0 = minutes(end);
  if (e0 <= s0) e0 += 24 * 60;
  const b = {};
  const holCache = {};
  const ha = minutes(heiligabendAb);
  for (let t = s0; t < e0; t++) {
    const iso = addDays(date, Math.floor(t / 1440));
    const y = Number(iso.slice(0, 4));
    const hol = (holCache[y] ||= holidays(y, state));
    const mod = t % 1440;
    const band = mod < 360 || mod >= 1320 ? 'nacht' : mod < 840 ? 'frueh' : 'spaet';
    const wd = weekday(iso);
    const dt = premiumDay(iso) || ((iso.endsWith('-12-24') || iso.endsWith('-12-31')) && mod >= ha) ? 'hoch'
      : hol[iso] ? 'feiertag' : wd === 0 ? 'so' : wd === 6 ? 'sa' : 'wt';
    const k = `${dt}|${band}`;
    b[k] = (b[k] || 0) + 1;
  }
  const keys = Object.keys(b);
  if (keys.length) {
    const largest = keys.reduce((a, k) => (b[k] > b[a] ? k : a), keys[0]);
    b[largest] = Math.max(0, b[largest] - (pauseMin || 0));
  }
  const out = {};
  for (const k of keys) out[k] = round2(b[k] / 60);
  out.total = round2(sum(keys.map((k) => out[k])));
  return out;
}

/** Ecklohn (Tariflohngruppe 6): fest eingetragen oder aus dem alten Nachtzuschlag (20 %) abgeleitet */
const ecklohnOf = (profile) => profile.ecklohn || (profile.zuschlaege?.nachtProStd ? profile.zuschlaege.nachtProStd / 0.2 : 0);
const shiftType = (start) => { const m = minutes(start); return m < 600 ? 'frueh' : m < 1080 ? 'spaet' : 'nacht'; };

/** Zeilenhelfer: Betrag aus Stunden × Satz, steuer-/beitragsfreier Teil nach § 3b EStG bzw. SvEV */
function lineMaker(profile, lines) {
  const g = Math.min(profile.steuerGrundlohn || profile.stundenBasis, 50);
  const gSv = Math.min(g, 25);
  const r = (x) => Math.round(x * 100 + 1e-6) / 100; // kaufmännisch, auch bei 18,525
  return (key, name, hours, rate, freePct = 0) => {
    if (!(hours > 0) || !(rate > 0)) return;
    rate = r(rate);
    const amount = r(hours * rate);
    lines.push({ key, name, hours, rate, amount, stfrei: r(Math.min(amount, hours * g * freePct)), svfrei: r(Math.min(amount, hours * gSv * freePct)) });
  };
}

const fmtPct = (p) => String(p).replace('.', ',');

/**
 * Zuschläge einer Regelschicht nach Tarifkarte Stahl NRW.
 * D (vom Durchschnittslohn = Stundenbasis): Samstag-Nacht 50 %, Sonntag 70 %, Feiertag 100 %, hohe Feiertage 150 %.
 * E (vom Ecklohn): Spät 12,5 %, Nacht 20 %, Samstag früh 15 %, Samstag spät 25 %.
 * Die Frühschicht hat an Sonn- und Feiertagen nur den D-Zuschlag.
 */
export function shiftPremiums(day, profile, shift = profile.rhythm.shift) {
  const z = profile.zuschlaege;
  const D = profile.stundenBasis;
  const E = ecklohnOf(profile);
  const lines = [];
  const add = lineMaker(profile, lines);
  const h = bandHours(day.date, shift.start, shift.end, shift.pauseMin, profile.state || 'NW', profile.heiligabendAb || '14:00');
  const early = shiftType(shift.start) === 'frueh';
  const hol = holidays(Number(day.date.slice(0, 4)), profile.state || 'NW');
  for (const [k, hours] of Object.entries(h)) {
    if (k === 'total') continue;
    const [dt, band] = k.split('|');
    // D-Anteil nach Tagesart
    if (dt === 'hoch') add('feiertagHoch', `Feiertagszuschlag ${z.feiertagHochPct} %`, hours, (D * z.feiertagHochPct) / 100, stfreiHolidayPct(day.date, hol) > 1.25 ? 1.5 : 1.25);
    else if (dt === 'feiertag') add('feiertag', `Feiertagszuschlag ${z.feiertagPct} %`, hours, (D * z.feiertagPct) / 100, 1.25);
    else if (dt === 'so') add('sonntag', `Sonntagszuschlag ${z.sonntagPct} %`, hours, (D * z.sonntagPct) / 100, 0.5);
    else if (dt === 'sa' && band === 'nacht') add('samstagNacht', `Samstag-Nacht-Zuschlag ${z.samstagNachtPct} %`, hours, (D * z.samstagNachtPct) / 100, 0.5);
    // E-Anteil nach Zeitband (Frühschicht an Sonn-/Feiertagen ohne)
    if ((dt === 'so' || dt === 'feiertag' || dt === 'hoch') && early) continue;
    if (band === 'nacht') add('nacht', `Nachtzuschlag ${fmtPct(z.eNachtPct)} % (E)`, hours, (E * z.eNachtPct) / 100, 0.25);
    else if (band === 'spaet') {
      const pct = dt === 'sa' ? z.eSaSpaetPct : z.eSpaetPct;
      add(dt === 'sa' ? 'samstagSpaet' : 'spaet', `${dt === 'sa' ? 'Samstag-Spät' : 'Spätschicht'}zuschlag ${fmtPct(pct)} % (E)`, hours, (E * pct) / 100, 0);
    } else if (band === 'frueh' && dt === 'sa') add('samstag', `Samstag-Früh-Zuschlag ${fmtPct(z.eSaFruehPct)} % (E)`, hours, (E * z.eSaFruehPct) / 100, 0);
  }
  return lines;
}

/**
 * Stunden eines Zeitraums nach Art: tag, nacht (22–06 Uhr), satTag, satNacht, sonntag, feiertag.
 * Über Mitternacht zählt jede Minute zu ihrem Kalendertag. Die Pause wird vom größten Teil abgezogen.
 */
export function classifyHours(date, start, end, pauseMin = 0, state = 'NW', heiligabendAb = '14:00') {
  const s0 = minutes(start);
  let e0 = minutes(end);
  if (e0 <= s0) e0 += 24 * 60;
  const b = { tag: 0, nacht: 0, satTag: 0, satNacht: 0, sonntag: 0, feiertag: 0, feiertagHoch: 0 };
  const holCache = {};
  for (let t = s0; t < e0; t++) {
    const iso = addDays(date, Math.floor(t / 1440));
    const y = Number(iso.slice(0, 4));
    const hol = (holCache[y] ||= holidays(y, state));
    const mod = t % 1440;
    const night = mod < 360 || mod >= 1320;
    const wd = weekday(iso);
    const silvester = (iso.endsWith('-12-24') || iso.endsWith('-12-31')) && mod >= minutes(heiligabendAb);
    if (premiumDay(iso) || silvester) b.feiertagHoch++;
    else if (hol[iso]) b.feiertag++;
    else if (wd === 0) b.sonntag++;
    else if (wd === 6) b[night ? 'satNacht' : 'satTag']++;
    else b[night ? 'nacht' : 'tag']++;
  }
  const largest = Object.keys(b).reduce((a, k) => (b[k] > b[a] ? k : a), 'tag');
  b[largest] = Math.max(0, b[largest] - (pauseMin || 0));
  const out = {};
  for (const k of Object.keys(b)) out[k] = round2(b[k] / 60);
  out.total = round2(sum(Object.values(out)));
  return out;
}

const endPlus = (hhmm, hours) => {
  const t = (minutes(hhmm) + Math.round(hours * 60)) % 1440;
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
};

/** Mehrarbeit: Grundvergütung je Stunde und Zuschläge (Feiertag, Sonntag, Nacht, sonst tagPct) */
export function overtimeLines(date, start, end, pauseMin, profile, alreadyToday = 0) {
  const h = bandHours(date, start, end, pauseMin, profile.state || 'NW', profile.heiligabendAb || '14:00');
  if (!(h.total > 0)) return [];
  const D = profile.stundenBasis;
  const E = ecklohnOf(profile);
  const z = profile.zuschlaege;
  const lines = [];
  const add = lineMaker(profile, lines);
  const hol = holidays(Number(date.slice(0, 4)), profile.state || 'NW');
  const get = (pred) => round2(sum(Object.entries(h).filter(([k]) => k !== 'total' && pred(...k.split('|'))).map(([, v]) => v)));
  add('maGrund', 'Mehrarbeit (Stunden)', h.total, D);
  add('maFeiertagHoch', `Mehrarbeit Feiertag ${z.feiertagHochPct} %`, get((dt) => dt === 'hoch'), (D * z.feiertagHochPct) / 100, stfreiHolidayPct(date, hol) > 1.25 ? 1.5 : 1.25);
  add('maFeiertag', `Mehrarbeit Feiertag ${z.feiertagPct} %`, get((dt) => dt === 'feiertag'), (D * z.feiertagPct) / 100, 1.25);
  add('maSonntag', `Mehrarbeit Sonntag ${z.sonntagPct} %`, get((dt) => dt === 'so'), (D * z.sonntagPct) / 100, 0.5);
  const werktag = (dt) => dt === 'wt' || dt === 'sa';
  add('maNacht', `Mehrarbeit Nacht ${profile.mehrarbeitNachtPct ?? 50} %`, get((dt, band) => werktag(dt) && band === 'nacht'), (D * (profile.mehrarbeitNachtPct ?? 50)) / 100, 0.25);
  // Mo–Sa tagsüber: die ersten Mehrarbeitsstunden eines Tages (Standard 2) mit 25 %, weitere mit 50 %
  const tag = get((dt, band) => werktag(dt) && band !== 'nacht');
  const first = Math.max(0, Math.min(tag, (profile.mehrarbeitStufeStd ?? 2) - alreadyToday));
  const low = profile.mehrarbeitPct ?? 25;
  const high = profile.mehrarbeitFreiPct ?? 50;
  add('maTag', `Mehrarbeit ${low} %`, first, (D * low) / 100, 0);
  add('maTag2', `Mehrarbeit ${high} %`, round2(tag - first), (D * high) / 100, 0);
  // E-Anteile (Tarifkarte 2026): nachts 20 % außer Mo–Fr; spät 12,5 % nur an Sonn- und Feiertagen
  add('maNachtZ', `Nachtzuschlag Mehrarbeit ${fmtPct(z.eNachtPct)} % (E)`, get((dt, band) => band === 'nacht' && dt !== 'wt'), (E * z.eNachtPct) / 100, 0.25);
  add('maSpaetZ', `Spätzuschlag Mehrarbeit ${fmtPct(z.eSpaetPct)} % (E)`, get((dt, band) => band === 'spaet' && !werktag(dt)), (E * z.eSpaetPct) / 100, 0);
  return lines;
}

/** Schichtzeiten eines Arbeitstags: getauscht (from/to) oder laut Rhythmus */
export const shiftOfDay = (day, profile) => ((day.kind === 'schicht' || day.kind === 'taf') && day.from && day.to
  ? { start: day.from, end: day.to, pauseMin: day.pauseMin ?? profile.rhythm.shift.pauseMin } : profile.rhythm.shift);

/** Zeilen eines Tages außer den Zuschlägen der Regelschicht: Mehrarbeit, Verlängerung, Bereitschaft, Urlaub/Krankheit */
export function dayExtraLines(day, profile) {
  const shift = profile.rhythm.shift;
  const lines = [];
  const tagHours = (ls) => sum(ls.filter((l) => l.key === 'maTag' || l.key === 'maTag2').map((l) => l.hours));
  let already = 0; // Mehrarbeitsstunden des Tages (für 25 % auf die ersten 2 Std.)
  if (day.kind === 'mehrarbeit') {
    const ls = overtimeLines(day.date, day.from || shift.start, day.to || shift.end, day.pauseMin ?? shift.pauseMin, profile);
    lines.push(...ls);
    already += tagHours(ls);
  }
  if (!['urlaub', 'krank', 'krankOhneAu'].includes(day.kind)) {
    for (const b of overtimeBlocks(day, profile)) {
      const ls = overtimeLines(day.date, b.from, b.to, b.pauseMin || 0, profile, already);
      lines.push(...ls);
      already += tagHours(ls);
    }
  }
  lines.push(...standbyLines(day, profile));
  if (day.planned === 'schicht' && ['urlaub', 'krank', 'krankOhneAu'].includes(day.kind)) {
    const hours = shiftHours(shift).total;
    const urlaub = day.kind === 'urlaub';
    const rate = urlaub ? (profile.urlaubProStd || profile.abwesenheitProStd) : (profile.krankProStd || profile.abwesenheitProStd);
    if (rate > 0) lines.push({ key: urlaub ? 'zulageUrlaub' : 'zulageKrank', name: urlaub ? 'Zulage Urlaub (Durchschnitt)' : 'Zulage Krankheit (Durchschnitt)', hours, rate, amount: round2(hours * rate), stfrei: 0, svfrei: 0 });
  }
  return lines;
}

/** Stundenweise Mehrarbeit eines Tages: Zeiträume [{from, to, pauseMin}], früher „extraHours“ nach Schichtende */
export function overtimeBlocks(day, profile) {
  const blocks = [...(day.overtime || [])];
  if (day.extraHours > 0 && day.kind === 'schicht') {
    const own = shiftOfDay(day, profile);
    blocks.push({ from: own.end, to: endPlus(own.end, day.extraHours), pauseMin: 0 });
  }
  return blocks.filter((b) => b.from && b.to && b.from !== b.to).sort((a, b) => (a.from < b.from ? -1 : 1));
}

/** Minutenbereich [start, end) eines Zeitraums; Ende 00:00/24:00 bzw. vor dem Beginn = über Mitternacht */
const range = (from, to) => {
  const a = minutes(from);
  let b = to === '24:00' ? 1440 : minutes(to);
  if (b <= a) b += 1440;
  return [a, b];
};

/**
 * Rufbereitschaft eines Tages: ganzer Tag (bereitschaft: { from: '00:00', to: '24:00' }) oder ein Zeitraum.
 * Nicht vergütet wird die Zeit, in der gearbeitet wird (Schicht, Mehrarbeit, Einsatz – der Einsatz wird als Mehrarbeit bezahlt).
 * Sätze: Mo–Sa, Samstag ab 22 Uhr bis Sonntag 6 Uhr, Sonn- und Feiertage. Dazu je Bereitschaftswoche die Wegepauschale.
 */
/** Standardzeitraum der Rufbereitschaft: 06:00 bis 06:00 am nächsten Tag */
export const STANDBY_FROM = '06:00';
export const STANDBY_TO = '06:00';

/** Arbeitszeiten eines Tages als Minutenbereiche ab 0 Uhr, dazu die Pausen */
function busyOf(day, profile) {
  const busy = [];
  let pause = 0;
  if (day.kind === 'schicht' || day.kind === 'taf') { const sh = shiftOfDay(day, profile); busy.push(range(sh.start, sh.end)); pause += sh.pauseMin || 0; }
  if (day.kind === 'mehrarbeit') { busy.push(range(day.from || profile.rhythm.shift.start, day.to || profile.rhythm.shift.end)); pause += day.pauseMin ?? profile.rhythm.shift.pauseMin ?? 0; }
  for (const o of overtimeBlocks(day, profile)) busy.push(range(o.from, o.to));
  return { busy, pause };
}

/** Tag laut Rhythmus (ohne Einträge) */
const plannedDay = (iso, profile) => ({ date: iso, kind: isShiftDay(iso, profile.rhythm) ? 'schicht' : 'frei', ...(standbyPlanEntry(iso, profile) || {}) });

export function standbyLines(day, profile) {
  const b = profile.bereitschaft || {};
  const lines = [];
  if (day.bereitschaftWoche && b.wegepauschaleWoche > 0) {
    lines.push({ key: 'wegepauschale', name: 'Wegepauschale Bereitschaftswoche', hours: 0, rate: b.wegepauschaleWoche, amount: round2(b.wegepauschaleWoche), stfrei: 0, svfrei: 0 });
  }
  const bs = day.bereitschaft;
  if (!bs) return lines;
  // alte Einträge: nur Stunden
  if (typeof bs === 'number') {
    const sunday = day.holiday || day.weekday === 0;
    const rate = premiumDay(day.date) ? b.feiertagHoch || b.feiertag || b.so : day.holiday ? b.feiertag || b.so : sunday ? b.so : b.moSa;
    if (bs > 0 && rate > 0) lines.push({ key: sunday ? 'bereitSo' : 'bereitMoSa', name: sunday ? 'Bereitschaft So/Feiertag' : 'Bereitschaft Mo–Sa', hours: bs, rate, amount: round2(bs * rate), stfrei: 0, svfrei: 0 });
    return lines;
  }
  // Arbeitszeiten (Minuten ab 0 Uhr dieses Tages); die Bereitschaft läuft standardmäßig 06:00 bis 06:00 des Folgetags,
  // deshalb zählt auch die Arbeit am nächsten Morgen (z. B. Frühschicht vor 06:00) als Arbeitszeit
  const { busy, pause } = busyOf(day, profile);
  const next = day.next || plannedDay(addDays(day.date, 1), profile);
  for (const [a, z] of busyOf(next, profile).busy) busy.push([a + 1440, z + 1440]);
  const [s0, e0] = range(bs.from || STANDBY_FROM, bs.to || STANDBY_TO);
  const counts = { moSa: 0, sa22: 0, so: 0, feiertag: 0, hoch: 0 };
  const holCache = {};
  const classOf = (t) => {
    const iso = addDays(day.date, Math.floor(t / 1440));
    const y = Number(iso.slice(0, 4));
    const hol = (holCache[y] ||= holidays(y, profile.state || 'NW'));
    const mod = t % 1440;
    const wd = weekday(iso);
    // hoher Feiertag: Neujahr, Ostersonntag, 1. Mai, Pfingstsonntag, 25.12.
    const holKind = premiumDay(iso) ? 'hoch' : hol[iso] ? 'feiertag' : null;
    if (holKind && mod >= 360) return holKind;
    if (wd === 0 && mod >= 360) return 'so';
    if (wd === 0 || (wd === 6 && mod >= 1320)) return 'sa22';
    if (holKind) return holKind;
    return 'moSa';
  };
  for (let t = s0; t < e0; t++) {
    if (busy.some(([a, z]) => t >= a && t < z)) continue;
    counts[classOf(t)]++;
  }
  // Pausen während der Schicht gelten als Bereitschaft (wie in der Abrechnung)
  if (pause && busy.length && e0 - s0 >= 1440) counts[classOf(Math.max(busy[0][0], s0))] += pause;
  const add = (key, name, mins, rate) => {
    const hours = round2(mins / 60);
    if (hours > 0 && rate > 0) lines.push({ key, name, hours, rate, amount: round2(hours * rate), stfrei: 0, svfrei: 0 });
  };
  add('bereitMoSa', 'Bereitschaft Mo–Sa', counts.moSa, b.moSa);
  add('bereitSa22', 'Bereitschaft Sa ab 22 Uhr', counts.sa22, b.saAb22 || b.moSa);
  add('bereitSo', 'Bereitschaft Sonntag', counts.so, b.so);
  add('bereitFeiertag', 'Bereitschaft Feiertag', counts.feiertag, b.feiertag || b.so);
  add('bereitFeiertagHoch', 'Bereitschaft hoher Feiertag', counts.hoch, b.feiertagHoch || b.feiertag || b.so);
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
    const amount = g.hours > 0 ? round2(g.hours * g.rate) : round2(g.amount); // Pauschalen ohne Stunden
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
  const worked = days.filter((d) => d.kind === 'schicht' || d.kind === 'mehrarbeit' || d.kind === 'taf');
  // TAF (Tarifausgleichsschicht): Arbeit an einem freien Tag ohne Grundvergütung (ist im Monatsgehalt enthalten),
  // aber mit den Zuschlägen der Schicht (Samstag, Sonntag, Feiertag, Nacht …)
  const tafDays = days.filter((d) => d.kind === 'taf');

  const lines = [];
  for (const f of profile.fixed || []) {
    if (f.amount) lines.push({ key: 'fix', name: f.name, amount: round2(f.amount), stfrei: 0, svfrei: 0 });
  }
  lines.push(...group(days.filter((d) => d.kind === 'schicht').flatMap((d) => shiftPremiums(d, profile, shiftOfDay(d, profile)))));
  // TAF: nur an Zuschlagstagen (Samstag, Sonntag, Feiertag) gibt es deren Zuschläge; Mo–Fr gar keinen Zuschlag
  const tafPremiums = (d) => shiftPremiums(d, profile, shiftOfDay(d, profile)).filter((l) => {
    const dt = l.key;
    return ['samstag', 'samstagSpaet', 'samstagNacht', 'sonntag', 'feiertag', 'feiertagHoch'].includes(dt)
      || ((d.weekday === 0 || d.weekday === 6 || d.holiday || premiumDay(d.date)) && (dt === 'nacht' || dt === 'spaet'));
  });
  lines.push(...group(tafDays.flatMap(tafPremiums)).map((l) => ({ ...l, name: `${l.name} (TAF)`, taf: true })));
  // jeder Tag kennt den Folgetag (für die Rufbereitschaft 06:00–06:00)
  const dayLines = days.map((d, i) => (days[i + 1] ? { ...d, next: days[i + 1] } : d)).flatMap((d) => dayExtraLines(d, profile));
  const grouped = group(dayLines);
  // Grundvergütung der Mehrarbeit nur bis zur Grenze pro Monat (Standard 16 Std.) ausgezahlt,
  // darüber gehen die Stunden aufs Mehrarbeitskonto; die Zuschläge werden immer ausgezahlt.
  let kontoHours = 0;
  const cap = profile.mehrarbeitAuszahlungMaxStd ?? 16;
  const grund = grouped.find((l) => l.key === 'maGrund');
  if (grund && cap >= 0 && grund.hours > cap) {
    kontoHours = round2(grund.hours - cap);
    grund.hours = cap;
    grund.amount = round2(cap * grund.rate);
    grund.name = `Mehrarbeit (Stunden, bis ${cap} Std. ausgezahlt)`;
  }
  lines.push(...grouped.filter((l) => l.amount > 0));
  // MAK: Freizeit aus dem Mehrarbeitskonto an einem Schichttag – Monatsgehalt läuft weiter, die Stunden gehen vom Konto ab
  const makDays = days.filter((d) => d.planned === 'schicht' && d.kind === 'mak');
  const makHours = round2(makDays.length * shiftHours(profile.rhythm.shift).total);
  const hasOvertime = dayLines.some((l) => l.key.startsWith('ma'));
  const hasStandby = dayLines.some((l) => l.key.startsWith('bereit') || l.key === 'wegepauschale');

  // Weitere regelmäßige Beträge (z. B. Mehrarbeit, Bereitschaft); pro Monat änderbar
  const replacedExtras = [];
  // Pauschalen mit auto: 'mehrarbeit' / 'bereitschaft' entfallen, sobald im Kalender Mehrarbeit bzw. Bereitschaft eingetragen ist
  (profile.extras || []).forEach((e, i) => {
    if ((e.auto === 'mehrarbeit' && hasOvertime) || (e.auto === 'bereitschaft' && hasStandby)) { replacedExtras.push(i); return; }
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
    tafDays: tafDays.length, replacedExtras, kontoHours, kontoValue: round2(kontoHours * profile.stundenBasis), makHours, makDays: makDays.length,
    kontoChange: round2(kontoHours - makHours), shifts: worked.length, overtimeHours: round2(sum(dayLines.filter((l) => l.key === 'maGrund').map((l) => l.hours))),
    absentDays: days.filter((d) => d.planned === 'schicht' && ['urlaub', 'krank', 'krankOhneAu'].includes(d.kind)).length, sundays: worked.filter((d) => d.weekday === 0 && !d.holiday).length,
    saturdays: worked.filter((d) => d.weekday === 6 && !d.holiday).length, holidaysWorked: worked.filter((d) => d.holiday || premiumDay(d.date)).length,
  };
}

/** Leeres Profil: nur Struktur, keine persönlichen Werte */
export const DEFAULT_PROFILE = {
  employer: '',
  state: 'NW',
  rhythm: { start: '2024-01-01', work: 5, off: 2, shift: { start: '06:00', end: '14:00', pauseMin: 30 } }, // neutrale Vorgabe: Mo–Fr
  // Vorlagen für Mehrarbeit
  shiftTypes: [
    { name: 'Tag', start: '06:00', end: '14:00', pauseMin: 30 },
    { name: 'Spät', start: '14:00', end: '22:00', pauseMin: 30 },
    { name: 'Nacht', start: '22:00', end: '06:00', pauseMin: 30 },
  ],
  fixed: [{ name: 'Grundgehalt', amount: 0 }],
  stundenBasis: 0,
  steuerGrundlohn: 0,
  ecklohn: 0, // Ecklohn Tariflohngruppe 6 (Grundlage der E-Zuschläge)
  // Tarifkarte Stahl NRW: D = vom Durchschnittslohn (Stundenbasis), E = vom Ecklohn
  zuschlaege: { eSpaetPct: 12.5, eNachtPct: 20, eSaFruehPct: 15, eSaSpaetPct: 25, samstagNachtPct: 50, sonntagPct: 70, feiertagPct: 100, feiertagHochPct: 150 },
  heiligabendAb: '14:00', // 24./31.12.: ab dieser Uhrzeit 150 % (Tarif: Spät- und Nachtschicht; am besten = Ende der Frühschicht)
  mehrarbeitAuszahlungMaxStd: 16, // Grundvergütung der Mehrarbeit wird bis hierhin ausgezahlt, der Rest aufs Mehrarbeitskonto
  mehrarbeitskontoStart: 0, // Stand des Mehrarbeitskontos vor dem ersten erfassten Monat (Std.)
  mehrarbeitPct: 25, // die ersten Mehrarbeitsstunden eines Tages
  mehrarbeitStufeStd: 2, // so viele Stunden pro Tag mit dem niedrigen Satz
  mehrarbeitFreiPct: 50, // ab der 3. Mehrarbeitsstunde des Tages
  mehrarbeitNachtPct: 50,
  abwesenheitProStd: 0,
  urlaubProStd: 0,
  krankProStd: 0,
  bereitschaft: { moSa: 0, saAb22: 0, so: 0, feiertag: 0, feiertagHoch: 0, wegepauschaleWoche: 0 },
  bereitschaftPlan: { start: null, everyWeeks: 4, freiMehrarbeit: true }, // wiederkehrende Bereitschaftswoche
  urlaub: { anspruch: 0, startJahr: null, uebertrag: 0 }, // Urlaubskonto: Tage pro Jahr, ab welchem Jahr, Resturlaub aus dem Vorjahr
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
    bereitschaft: { ...d.bereitschaft, ...p?.bereitschaft },
    bereitschaftPlan: { ...d.bereitschaftPlan, ...p?.bereitschaftPlan },
    urlaub: { ...d.urlaub, ...p?.urlaub },
  };
}

export const profileComplete = (p) => !!p && sum((p.fixed || []).map((f) => f.amount || 0)) > 0 && p.stundenBasis > 0;
