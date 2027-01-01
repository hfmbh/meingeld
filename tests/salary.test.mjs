// Tests für den Gehaltsrechner. Nur erfundene Beispieldaten.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { lohnsteuer, tarif2026 } from '../web/js/logic/lohnsteuer.js';
import { calcMonth, classifyHours, dayExtraLines, easter, overtimeLines, shiftPremiums, standbyLines, holidays, isShiftDay, monthDays, normalizeProfile, payday, shiftHours } from '../web/js/logic/salary.js';

test('Einkommensteuertarif 2026', () => {
  assert.equal(tarif2026(12348), 0);
  assert.equal(tarif2026(12349), 0);
  assert.equal(tarif2026(20000), 1570);
  assert.equal(tarif2026(100000), 30864);
});

test('Lohnsteuer 2026 nach PAP (Monat)', () => {
  // Steuerklasse 1, 5.000 €, kinderlos, Zusatzbeitrag 2,5 % → 785,83 € (Vergleichswert BMF-Rechner)
  assert.equal(lohnsteuer({ brutto: 5000, stkl: 1, kvz: 2.5, kinderlos: true }).lst, 785.83);
  // Steuerklasse 3 mit zwei Kindern: kein Soli
  const r = lohnsteuer({ brutto: 6000, stkl: 3, zkf: 2, kvz: 2.5, pvKinder: 2 });
  assert.ok(r.lst > 0 && r.soli === 0);
  // Sonstiger Bezug wird zusätzlich versteuert
  assert.ok(lohnsteuer({ brutto: 6000, stkl: 3, kvz: 2.5, sonstig: 5000 }).lstSonstig > 0);
});

test('Feiertage NRW und Ostern', () => {
  assert.equal(easter(2027), '2027-03-28');
  const h = holidays(2027, 'NW');
  assert.equal(h['2027-03-26'], 'Karfreitag');
  assert.equal(h['2027-05-27'], 'Fronleichnam');
  assert.equal(h['2027-11-01'], 'Allerheiligen');
  assert.equal(holidays(2027, 'XX')['2027-11-01'], undefined);
});

test('Schichtrhythmus 5 Tage Schicht, 3 frei (erfundene Werte)', () => {
  const rhythm = { start: '2027-01-04', work: 5, off: 3 };
  for (const d of ['2027-01-04', '2027-01-08', '2027-01-12', '2027-01-16']) assert.ok(isShiftDay(d, rhythm), d);
  // auch vor dem Bezugstag: 27.–31.12. Schicht
  for (const d of ['2026-12-27', '2026-12-31']) assert.ok(isShiftDay(d, rhythm), d);
  for (const d of ['2027-01-09', '2027-01-11', '2027-01-17', '2027-01-03', '2027-01-01', '2026-12-26']) assert.ok(!isShiftDay(d, rhythm), d);
  assert.deepEqual(shiftHours({ start: '05:00', end: '13:15', pauseMin: 30 }), { total: 7.75, night: 1, day: 6.75 });
  assert.deepEqual(shiftHours({ start: '22:00', end: '06:00', pauseMin: 30 }), { total: 7.5, night: 7.5, day: 0 });
});

const profile = normalizeProfile({
  employer: 'Beispiel GmbH',
  rhythm: { start: '2026-12-30', work: 5, off: 4, shift: { start: '06:00', end: '14:15', pauseMin: 30 } },
  fixed: [{ name: 'Grundgehalt', amount: 4000 }],
  stundenBasis: 30, steuerGrundlohn: 30,
  ecklohn: 15,
  zuschlaege: { samstagNachtPct: 50, sonntagPct: 70, feiertagPct: 100 },
  abwesenheitProStd: 8,
  oneTime: [{ name: 'Sonderzahlung', amount: 3000, month: 11 }],
  steuer: { stkl: 1, zkf: 0 },
  sv: { kvz: 2.5, pvKinder: 1 },
  abzuege: [{ name: 'VL', amount: 40 }],
});

test('Gehalt eines Monats mit Zuschlägen', () => {
  const r = calcMonth('2027-01', profile);
  // Januar 2027: Schicht am 1.1. (Feiertag), 3.1. und 23.1. (So), 2.1., 22.1. (Sa) …
  const days = monthDays('2027-01', profile).filter((d) => d.kind === 'schicht');
  assert.equal(r.shifts, days.length);
  // Neujahr: 150 %
  const feiertag = r.lines.find((l) => l.key === 'feiertagHoch');
  assert.equal(feiertag.hours, 7.75);
  assert.equal(feiertag.amount, 348.75);
  assert.equal(feiertag.stfrei, 290.63); // steuerfrei bis 125 % des Grundlohns
  const sonntag = r.lines.filter((l) => l.key === 'sonntag');
  assert.equal(sonntag.reduce((a, l) => a + l.amount, 0), r.sundays * 7.75 * 21);
  assert.ok(r.netto < r.brutto && r.auszahlung === Math.round((r.netto - 40) * 100) / 100);
  assert.equal(r.svBrutto, Math.round((r.brutto - r.svfrei) * 100) / 100);
});

test('Urlaub, Krankheit, Mehrarbeit und Bereitschaft je Tag', () => {
  const p = { ...profile, urlaubProStd: 8, krankProStd: 9, bereitschaft: { moSa: 2, so: 3 }, mehrarbeitFreiPct: 50,
    extras: [{ name: 'Mehrarbeit pauschal', amount: 500, auto: 'mehrarbeit' }] };
  const base = calcMonth('2027-02', p);
  assert.ok(base.lines.some((l) => l.name === 'Mehrarbeit pauschal'));
  const weekdayShift = base.days.find((d) => d.kind === 'schicht' && d.weekday >= 1 && d.weekday <= 5 && !d.holiday);
  const sick = base.days.find((d) => d.kind === 'schicht' && d.date > weekdayShift.date && d.weekday >= 1 && d.weekday <= 5);
  const freeWeekday = base.days.find((d) => d.kind === 'frei' && d.weekday >= 1 && d.weekday <= 5);
  const r = calcMonth('2027-02', p, { days: {
    [weekdayShift.date]: 'urlaub',
    [sick.date]: { kind: 'krank', bereitschaft: 10 },
    [freeWeekday.date]: { kind: 'mehrarbeit', from: '06:00', to: '14:15', pauseMin: 30 },
  } });
  assert.equal(r.lines.find((l) => l.key === 'zulageUrlaub').amount, 62); // 7,75 Std. × 8 €
  assert.equal(r.lines.find((l) => l.key === 'zulageKrank').amount, 69.75);
  assert.equal(r.lines.find((l) => l.key === 'bereitMoSa').amount, 20);
  assert.equal(r.lines.find((l) => l.key === 'maGrund').hours, 7.75);
  assert.equal(r.lines.find((l) => l.key === 'maGrund').amount, round(7.75 * 30));
  // die ersten 2 Std. 25 %, die weiteren 5,75 Std. 50 %
  assert.equal(r.lines.find((l) => l.key === 'maTag').amount, round(2 * 7.5));
  assert.equal(r.lines.find((l) => l.key === 'maTag2').amount, round(5.75 * 15));
  assert.ok(!r.lines.some((l) => l.name === 'Mehrarbeit pauschal')); // ersetzt durch die eingetragene Mehrarbeit
  assert.equal(r.shifts, base.shifts - 1); // Urlaub und Krank fallen weg, Mehrarbeit kommt dazu
  assert.equal(r.overtimeHours, 7.75);
  // Verlängerung einer Schicht um 2 Std.: 25 %
  const ext = calcMonth('2027-02', p, { days: { [weekdayShift.date]: { kind: 'schicht', extraHours: 2 } } });
  assert.equal(ext.lines.find((l) => l.key === 'maTag').name, 'Mehrarbeit 25 %');
  assert.equal(ext.lines.find((l) => l.key === 'maTag').amount, 15);
  assert.equal(ext.lines.find((l) => l.key === 'maTag2'), undefined);
  // 3 Std. länger: 2 Std. 25 %, 1 Std. 50 %
  const ext3 = calcMonth('2027-02', p, { days: { [weekdayShift.date]: { kind: 'schicht', extraHours: 3 } } });
  assert.equal(ext3.lines.find((l) => l.key === 'maTag2').amount, 15);
  const nov = calcMonth('2027-11', profile);
  assert.equal(nov.sonstig, 3000);
  assert.ok(nov.lst > calcMonth('2027-10', profile).lst);
});

test('Stunden nach Art, auch über Mitternacht', () => {
  // Nachtschicht Samstag 22:00 bis Sonntag 06:00, 30 Min. Pause
  assert.deepEqual(classifyHours('2027-02-06', '22:00', '06:00', 30),
    { tag: 0, nacht: 0, satTag: 0, satNacht: 2, sonntag: 5.5, feiertag: 0, feiertagHoch: 0, total: 7.5 });
  // Neujahr
  assert.equal(classifyHours('2026-12-31', '22:00', '02:00', 0).feiertagHoch, 4); // Silvester ab 14 Uhr und Neujahr
  assert.equal(classifyHours('2027-10-03', '06:00', '14:15', 30).feiertag, 7.75);
});
const round = (x) => Math.round(x * 100) / 100;

test('Auszahlungstag: letzter Bankarbeitstag', () => {
  assert.equal(payday('2027-01', profile), '2027-01-29'); // 31.1. ist Sonntag
  assert.equal(payday('2026-12', profile), '2026-12-30'); // 31.12. kein Bankarbeitstag
  assert.equal(payday('2027-03', { ...profile, payday: 15 }), '2027-03-15');
});

test('Zuschläge nach Tarifkarte Stahl NRW (D vom Durchschnittslohn, E vom Ecklohn)', () => {
  const p = normalizeProfile({ ...profile, stundenBasis: 40, ecklohn: 20 });
  const frueh = { start: '05:00', end: '13:15', pauseMin: 30 };
  const lines = (date, shift = frueh) => {
    const out = {};
    for (const l of shiftPremiums({ date }, p, shift)) out[l.key] = [round((out[l.key]?.[0] || 0) + l.hours), l.rate];
    return out;
  };
  // Mittwoch, Frühschicht: nur Nacht 05:00–06:00 mit 20 % E
  assert.deepEqual(lines('2027-02-03'), { nacht: [1, 4] });
  // Samstag, Frühschicht: 15 % E tagsüber, Nacht 50 % D + 20 % E
  assert.deepEqual(lines('2027-02-06'), { samstagNacht: [1, 20], nacht: [1, 4], samstag: [6.75, 3] });
  // Sonntag, Frühschicht: nur 70 % D
  assert.deepEqual(lines('2027-02-07'), { sonntag: [7.75, 28] });
  // Spätschicht Mittwoch 14–22 Uhr: 12,5 % E
  assert.deepEqual(lines('2027-02-03', { start: '14:00', end: '22:00', pauseMin: 30 }), { spaet: [7.5, 2.5] });
  // Samstag-Spätschicht: 25 % E
  assert.deepEqual(lines('2027-02-06', { start: '14:00', end: '22:00', pauseMin: 30 }), { samstagSpaet: [7.5, 5] });
  // Nachtschicht Sonntag 22 Uhr bis Montag 6 Uhr: Sonntag 70 % D + 20 % E für die Sonntagsstunden, Montag nur 20 % E
  const n = shiftPremiums({ date: '2027-02-07' }, p, { start: '22:00', end: '06:00', pauseMin: 0 });
  assert.deepEqual(n.map((l) => [l.key, l.hours]), [['sonntag', 2], ['nacht', 2], ['nacht', 6]]);
  // 1. Mai: 150 % D
  assert.deepEqual(lines('2027-05-01'), { feiertagHoch: [7.75, 60] });
});

test('Mehrarbeit nachts: Mo–Fr nur 50 % D, Samstag zusätzlich 20 % E', () => {
  const p = normalizeProfile({ ...profile, stundenBasis: 40, ecklohn: 20 });
  const keys = (date) => overtimeLines(date, '22:00', '23:00', 0, p).map((l) => [l.key, l.amount]);
  assert.deepEqual(keys('2027-02-03'), [['maGrund', 40], ['maNacht', 20]]);
  assert.deepEqual(keys('2027-02-06'), [['maGrund', 40], ['maNacht', 20], ['maNachtZ', 4]]);
});

test('Mehrarbeit: Grundvergütung bis 16 Std. ausgezahlt, Rest aufs Mehrarbeitskonto, Zuschläge immer', () => {
  const p = normalizeProfile({ ...profile, stundenBasis: 40, ecklohn: 20 });
  const free = calcMonth('2027-02', p).days.filter((d) => d.kind === 'frei' && d.weekday >= 1 && d.weekday <= 5).slice(0, 3);
  const days = Object.fromEntries(free.map((d) => [d.date, { kind: 'mehrarbeit', from: '06:00', to: '14:15', pauseMin: 30 }]));
  const r = calcMonth('2027-02', p, { days });
  const grund = r.lines.find((l) => l.key === 'maGrund');
  assert.equal(grund.hours, 16);
  assert.equal(grund.amount, 640);
  assert.equal(r.kontoHours, 7.25); // 3 × 7,75 − 16
  assert.equal(r.overtimeHours, 23.25);
  // Zuschläge für alle 23,25 Std.: je Tag 2 Std. 25 % und 5,75 Std. 50 %
  assert.equal(r.lines.find((l) => l.key === 'maTag').hours, 6);
  assert.equal(r.lines.find((l) => l.key === 'maTag2').hours, 17.25);
  // Unter der Grenze: nichts aufs Konto
  const one = calcMonth('2027-02', p, { days: { [free[0].date]: days[free[0].date] } });
  assert.equal(one.kontoHours, 0);
  assert.equal(one.lines.find((l) => l.key === 'maGrund').hours, 7.75);
});

test('MAK: Freizeit aus dem Mehrarbeitskonto', () => {
  const p = normalizeProfile({ ...profile, stundenBasis: 40, ecklohn: 20 });
  const base = calcMonth('2027-02', p);
  const day = base.days.find((d) => d.kind === 'schicht' && d.weekday === 3);
  const r = calcMonth('2027-02', p, { days: { [day.date]: 'mak' } });
  assert.equal(r.makHours, 7.75);
  assert.equal(r.kontoChange, -7.75);
  assert.equal(r.shifts, base.shifts - 1);
  assert.ok(!r.lines.some((l) => l.key.startsWith('zulage'))); // keine Durchschnittszulage
  assert.ok(r.brutto < base.brutto); // Schichtzuschläge entfallen, Gehalt läuft weiter
});

test('Rufbereitschaft nach Uhrzeit, Einsatz als Mehrarbeit, Wegepauschale je Woche', () => {
  const p = normalizeProfile({ ...profile, stundenBasis: 40, ecklohn: 20, bereitschaft: { moSa: 2, saAb22: 3, so: 4, wegepauschaleWoche: 35 } });
  const ganz = { from: '00:00', to: '24:00' };
  const hrs = (ls) => Object.fromEntries(ls.map((l) => [l.key, l.hours]));
  // Mittwoch mit Frühschicht 06:00–14:15: 24 − 8,25 Std. + 0,5 Std. Pause = 16,25 Std.
  const wed = { date: '2027-02-03', weekday: 3, kind: 'schicht', planned: 'schicht', bereitschaft: ganz };
  assert.deepEqual(hrs(standbyLines(wed, p)), { bereitMoSa: 16.25 });
  // Samstag mit Schicht: ab 22 Uhr höherer Satz
  const sat = { date: '2027-02-06', weekday: 6, kind: 'schicht', planned: 'schicht', bereitschaft: ganz };
  assert.deepEqual(hrs(standbyLines(sat, p)), { bereitMoSa: 14.25, bereitSa22: 2 });
  // freier Sonntag: bis 6 Uhr Satz „Sa ab 22 Uhr“, danach Sonntag
  const sun = { date: '2027-02-07', weekday: 0, kind: 'frei', planned: 'frei', bereitschaft: ganz };
  assert.deepEqual(hrs(standbyLines(sun, p)), { bereitSa22: 6, bereitSo: 18 });
  // Einsatz 16–20 Uhr: als Mehrarbeit bezahlt, Bereitschaft fällt für diese Zeit weg
  const einsatz = { ...wed, overtime: [{ from: '16:00', to: '20:00' }] };
  assert.deepEqual(hrs(standbyLines(einsatz, p)), { bereitMoSa: 12.25 });
  const ma = hrs(dayExtraLines(einsatz, p));
  assert.equal(ma.maGrund, 4);
  assert.equal(ma.maTag, 2); // 1. und 2. Std. 25 %
  assert.equal(ma.maTag2, 2); // ab 3. Std. 50 %
  // Wegepauschale für den ersten Tag der Bereitschaftswoche
  assert.equal(standbyLines({ ...wed, bereitschaftWoche: true }, p).find((l) => l.key === 'wegepauschale').amount, 35);
  // Stundenweise Mehrarbeit 18–22 Uhr an einem freien Tag
  const free = hrs(dayExtraLines({ date: '2027-02-04', weekday: 4, kind: 'frei', planned: 'frei', overtime: [{ from: '18:00', to: '22:00' }] }, p));
  assert.deepEqual([free.maGrund, free.maTag, free.maTag2], [4, 2, 2]);
});

test('Wegepauschale erscheint im Monat', () => {
  const p = normalizeProfile({ ...profile, bereitschaft: { moSa: 2, saAb22: 3, so: 4, wegepauschaleWoche: 35 } });
  const r = calcMonth('2027-02', p, { days: { '2027-02-03': { kind: 'schicht', bereitschaft: { from: '00:00', to: '24:00' }, bereitschaftWoche: true } } });
  assert.equal(r.lines.find((l) => l.key === 'wegepauschale').amount, 35);
});

test('TAF: nur Zuschläge, keine Grundvergütung', () => {
  const days = monthDays('2027-01', profile, {});
  const freeSunday = days.find((d) => d.planned === 'frei' && d.weekday === 0 && !d.holiday).date;
  const freeWeekday = days.find((d) => d.planned === 'frei' && d.weekday >= 1 && d.weekday <= 5 && !d.holiday).date;
  const base = calcMonth('2027-01', profile);
  // werktags: kein Unterschied (auch kein Nachtzuschlag vor 6 Uhr)
  const wt = calcMonth('2027-01', profile, { days: { [freeWeekday]: { kind: 'taf' } } });
  assert.equal(wt.brutto, base.brutto);
  // tagsüber ganz ohne Zuschlag
  const tag = calcMonth('2027-01', profile, { days: { [freeWeekday]: { kind: 'taf', from: '06:00', to: '14:00', pauseMin: 30 } } });
  assert.equal(tag.brutto, base.brutto);
  assert.equal(wt.tafDays, 1);
  // sonntags: nur der Sonntagszuschlag (70 % von 30 € × 7,75 Std.), keine Mehrarbeit
  const so = calcMonth('2027-01', profile, { days: { [freeSunday]: { kind: 'taf' } } });
  assert.equal(round2(so.brutto - base.brutto), round2(7.75 * 21)); // Frühschicht sonntags: nur der D-Zuschlag
  assert.ok(!so.lines.some((l) => l.key.startsWith('ma')));
  assert.ok(so.lines.some((l) => l.taf && l.key === 'sonntag'));
});

const round2 = (x) => Math.round(x * 100) / 100;

test('Rufbereitschaft standardmäßig 06:00 bis 06:00, Arbeit am nächsten Morgen zählt nicht', () => {
  const p = normalizeProfile({ ...profile, rhythm: { shift: { start: '05:00', end: '13:15', pauseMin: 30 } }, bereitschaft: { moSa: 2, saAb22: 3, so: 4 } });
  const bs = { from: '06:00', to: '06:00' };
  // Mi Schicht 05:00–13:15 (30 Min. Pause), Do wieder Schicht ab 05:00
  const wed = { date: '2027-02-03', weekday: 3, kind: 'schicht', planned: 'schicht', bereitschaft: bs, next: { date: '2027-02-04', kind: 'schicht' } };
  // 24 Std. − 7:15 Arbeit am Mittwoch − 1:00 am Donnerstagmorgen + 0:30 Pause = 16,25 Std.
  assert.equal(standbyLines(wed, p).find((l) => l.key === 'bereitMoSa').hours, 16.25);
  // Do frei: dann zählt der Morgen mit
  const wedFree = { ...wed, next: { date: '2027-02-04', kind: 'frei' } };
  assert.equal(standbyLines(wedFree, p).find((l) => l.key === 'bereitMoSa').hours, 17.25);
});

test('Bereitschaftswoche alle 6 Wochen, freie Tage als Mehrarbeit (erfundene Werte)', async () => {
  const { nextStandbyWeeks, standbyWeekStart } = await import('../web/js/logic/salary.js');
  const plan = { start: '2026-12-21', everyWeeks: 6, freiMehrarbeit: true };
  assert.deepEqual(nextStandbyWeeks(plan, '2026-12-05', 3), [
    { from: '2026-12-21', to: '2026-12-27' }, { from: '2027-02-01', to: '2027-02-07' }, { from: '2027-03-15', to: '2027-03-21' },
  ]);
  assert.equal(standbyWeekStart('2026-12-27', plan), '2026-12-21');
  assert.equal(standbyWeekStart('2026-12-28', plan), null);
  assert.equal(standbyWeekStart('2026-11-02', plan), null); // nicht rückwirkend
  const p = normalizeProfile({ ...profile, bereitschaft: { moSa: 1, so: 2, wegepauschaleWoche: 10 }, bereitschaftPlan: plan });
  const days = monthDays('2026-12', p).filter((d) => d.date >= '2026-12-21' && d.date <= '2026-12-27');
  assert.ok(days.every((d) => d.bereitschaft && d.fromPlan));
  assert.ok(days.every((d) => (d.planned === 'frei' ? d.kind === 'mehrarbeit' : d.kind === 'schicht')));
  assert.equal(days.filter((d) => d.bereitschaftWoche).length, 1);
  // Eigener Eintrag geht vor
  const own = monthDays('2026-12', p, { '2026-12-22': { kind: 'urlaub' } }).find((d) => d.date === '2026-12-22');
  assert.equal(own.kind, 'urlaub'); assert.ok(!own.bereitschaft);
  const r = calcMonth('2026-12', p);
  assert.ok(r.lines.some((l) => l.key === 'wegepauschale'));
});

test('Bereitschaft an Feiertag und hohem Feiertag mit eigenem Satz (erfundene Werte)', async () => {
  const { standbyLines } = await import('../web/js/logic/salary.js');
  const p = normalizeProfile({ ...profile, bereitschaft: { moSa: 1, saAb22: 2, so: 3, feiertag: 4, feiertagHoch: 5 } });
  const free = (date, weekday, holiday) => ({ date, weekday, holiday, kind: 'frei', bereitschaft: { from: '06:00', to: '06:00' }, next: { date: '', kind: 'frei' } });
  // Neujahr 2027 (Freitag): hoher Feiertag 06–24 Uhr, danach Samstag 0–6 Uhr = Mo–Sa
  const ny = standbyLines(free('2027-01-01', 5, 'Neujahr'), p);
  assert.deepEqual(ny.map((l) => [l.key, l.hours]), [['bereitMoSa', 6], ['bereitFeiertagHoch', 18]]);
  // Christi Himmelfahrt 2027 (Donnerstag 06.05.): normaler Feiertag
  const ch = standbyLines(free('2027-05-06', 4, 'Christi Himmelfahrt'), p);
  assert.deepEqual(ch.map((l) => [l.key, l.rate]), [['bereitMoSa', 1], ['bereitFeiertag', 4]]);
  // Ohne eigene Feiertagssätze gilt der Sonntagssatz
  const old = standbyLines(free('2027-05-06', 4, 'Christi Himmelfahrt'), normalizeProfile({ ...profile, bereitschaft: { moSa: 1, so: 3 } }));
  assert.equal(old.find((l) => l.key === 'bereitFeiertag').rate, 3);
});
