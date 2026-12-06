// Dienstplan-Kalender, Urlaubskonto und Kfz-Fristen – nur erfundene Beispieldaten
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildIcs, vacationYear, workEvents } from '../web/js/logic/workplan.js';
import { normalizeProfile } from '../web/js/logic/salary.js';
import { deadlineStatus, nextDeadline } from '../web/js/logic/vehicles.js';

const profile = normalizeProfile({
  rhythm: { start: '2027-01-04', work: 2, off: 2, shift: { start: '22:00', end: '06:00', pauseMin: 30 } },
  bereitschaftPlan: { start: '2027-01-11', everyWeeks: 4, freiMehrarbeit: false },
  urlaub: { anspruch: 30, startJahr: 2027, uebertrag: 2 },
  payday: 'last',
});
const months = { '2027-01': { days: { '2027-01-08': 'urlaub', '2027-01-09': 'urlaub', '2027-01-20': { kind: 'mehrarbeit', from: '08:00', to: '12:00' } } } };

test('Kalendertermine: Nachtschicht über Mitternacht, Urlaub zusammengefasst, Bereitschaftswoche, Gehaltstag', () => {
  const ev = workEvents(profile, months, '2027-01-04', '2027-01-31', { schicht: true, urlaub: true, bereitschaft: true, mehrarbeit: true, gehalt: true });
  const first = ev.find((e) => e.uid === 'schicht-2027-01-04');
  assert.deepEqual([first.start, first.stop], ['2027-01-04T22:00', '2027-01-05T06:00']);
  assert.ok(!ev.some((e) => e.uid === 'schicht-2027-01-08'), 'Urlaubstag ist keine Schicht');
  assert.deepEqual(ev.filter((e) => e.title === 'Urlaub').map((e) => [e.date, e.end]), [['2027-01-08', '2027-01-09']]);
  assert.deepEqual(ev.filter((e) => e.title === 'Bereitschaft').map((e) => [e.date, e.end]), [['2027-01-11', '2027-01-17']]);
  const ma = ev.find((e) => e.title === 'Mehrarbeit');
  assert.deepEqual([ma.start, ma.stop], ['2027-01-20T08:00', '2027-01-20T12:00']);
  assert.ok(ev.some((e) => e.title === 'Gehalt' && e.date === '2027-01-29'), 'Gehalt am letzten Bankarbeitstag');
});

test('Kalenderdatei: gültiger Aufbau, ganztägig mit exklusivem Ende', () => {
  const ics = buildIcs([{ uid: 'urlaub-2027-01-08', title: 'Urlaub', date: '2027-01-08', end: '2027-01-09' },
    { uid: 'schicht-2027-01-04', title: 'Schicht', start: '2027-01-04T22:00', stop: '2027-01-05T06:00' }], { now: new Date('2027-01-01T00:00:00Z') });
  assert.ok(ics.startsWith('BEGIN:VCALENDAR\r\n') && ics.endsWith('END:VCALENDAR\r\n'));
  assert.match(ics, /DTSTART;VALUE=DATE:20270108\r\nDTEND;VALUE=DATE:20270110/);
  assert.match(ics, /DTSTART:20270104T220000\r\nDTEND:20270105T060000/);
  assert.equal((ics.match(/BEGIN:VEVENT/g) || []).length, 2);
});

test('Urlaubskonto: genommen, geplant, Rest und Übertrag ins nächste Jahr', () => {
  const v = vacationYear(profile, months, 2027, '2027-01-08');
  assert.deepEqual([v.anspruch, v.uebertrag, v.genommen, v.geplant, v.rest], [30, 2, 1, 1, 30]);
  const next = vacationYear(profile, months, 2028, '2028-01-01');
  assert.deepEqual([next.uebertrag, next.rest], [30, 60]);
});

test('Kfz-Fristen: Status und nächster Termin nach „Erledigt“', () => {
  assert.equal(deadlineStatus({ type: 'hu', date: '2027-03-01' }, '2027-01-15'), 'soon');
  assert.equal(deadlineStatus({ type: 'inspektion', date: '2027-03-01' }, '2027-01-15'), 'ok');
  assert.equal(deadlineStatus({ type: 'reifen', date: '2027-01-10' }, '2027-01-15'), 'overdue');
  assert.equal(nextDeadline({ type: 'hu' }, '2027-01-15'), '2029-01-15');
  assert.equal(nextDeadline({ type: 'inspektion' }, '2027-01-15'), '2028-01-15');
  assert.equal(nextDeadline({ type: 'reifen' }, '2027-03-20'), '2027-10-15');
  assert.equal(nextDeadline({ type: 'reifen' }, '2027-10-20'), '2028-04-15');
  assert.equal(nextDeadline({ type: 'sonstiges' }, '2027-01-15'), null);
});
