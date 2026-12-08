// Gehaltsrechner: berechnet das Gehalt eines Monats aus dem Schichtrhythmus und dem Gehaltsprofil
// und überträgt es als erwartetes Gehalt (Vertrag „Gehalt“ mit Zahlungsplan) in QuantumCash.
// Das Gehaltsprofil liegt nur auf dem Gerät (Einstellung "salaryProfile"), Anpassungen pro Monat in "salaryMonths".

import { coverFor, coverSettings } from './cover.js';
import { html, useState } from '../lib.js';
import { AmountInput, DateInput, Labeled, Page, Row, Section, Segmented, Select, Sheet, TextInput, Toggle } from '../components.js';
import { applyProposals, comparePayslip, hourDiffs, parsePayslip, slipRecord } from '../logic/payslip.js';
import { DAY_KINDS, STANDBY_FROM, STANDBY_TO, TAF_PRO_JAHR, DEFAULT_PROFILE, calcMonth, classifyHours, dayEntry, dayExtraLines, isShiftDay, nextStandbyWeeks, normalizeProfile, profileComplete, shiftOfDay, shiftPremiums } from '../logic/salary.js';
import { contractById, saveContract, setSetting, setting, state } from '../store.js';
import { chooseAction, link, openSheet, toast } from '../ui.js';
import { addDays, addMonths, euro, fmtDate, fmtMonth, monthKey, round2, sum, today } from '../util.js';
import { buildIcs, vacationYear, workEvents } from '../logic/workplan.js';

export const SALARY_CONTRACT_ID = 'gehaltsrechner';
const WEEKDAYS = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];

export const salaryProfile = () => {
  const p = setting('salaryProfile', null);
  return p ? normalizeProfile(p) : null;
};
const monthsSetting = () => setting('salaryMonths', {});
const monthOverrides = (key) => monthsSetting()[key] || {};
function setMonthOverrides(key, patch) {
  const all = { ...monthsSetting() };
  const next = { ...(all[key] || {}), ...patch };
  all[key] = next;
  setSetting('salaryMonths', all);
}

// Eingelesene Gehaltsabrechnungen (nur Zahlen): { 'YYYY-MM': { auszahlung, brutto, netto, … } }
const slipsSetting = () => setting('salarySlips', {});
export const slipFor = (key) => slipsSetting()[key] || null;
function setSlip(key, record) {
  const all = { ...slipsSetting() };
  if (record) all[key] = record; else delete all[key];
  setSetting('salarySlips', all);
}

/** Gehalt eines Monats mit den gespeicherten Anpassungen */
export const salaryFor = (key, profile = salaryProfile()) => (profile && profileComplete(profile) ? calcMonth(key, profile, monthOverrides(key)) : null);

// ---------- Übertragen ----------

/** Erwartetes Gehalt als Vertrag mit Zahlungsplan anlegen bzw. aktualisieren (2 Monate zurück, 12 voraus) */
export async function transferSalary(profile, fromKey = monthKey(today())) {
  const existing = contractById(SALARY_CONTRACT_ID);
  let accountId = existing?.accountId || profile.accountId || null;
  if (!accountId && state.accounts.length > 1) {
    accountId = await chooseAction('Auf welches Konto kommt das Gehalt?', state.accounts.map((a) => ({ label: a.name, value: a.id })));
    if (!accountId) return null;
  } else if (!accountId && state.accounts.length === 1) accountId = state.accounts[0].id;

  const keys = Array.from({ length: 15 }, (_, i) => monthKey(addMonths(`${fromKey}-01`, i - 2)));
  const schedule = keys.map((k) => {
    const r = calcMonth(k, profile, monthOverrides(k));
    // liegt die Abrechnung vor, zählt der tatsächlich überwiesene Betrag
    const slip = slipFor(k);
    if (slip) return { date: r.payday, payment: slip.auszahlung, gross: slip.brutto ?? r.brutto, net: slip.netto ?? r.netto, fromPayslip: true };
    return { date: r.payday, payment: r.auszahlung, gross: r.brutto, net: r.netto };
  });
  const current = schedule[2];
  const data = {
    name: 'Gehalt', provider: profile.employer || null, category: 'gehalt', interval: 'monthly',
    amount: current.payment, schedule, keywords: profile.employer || null, accountId,
    startDate: null, minimumTermMonths: 0, renewalMonths: 1, noticePeriodMonths: 0, endDate: null, cancelled: false,
    note: `Erwartetes Gehalt aus dem Gehaltsrechner (übertragen am ${fmtDate(today())})`, salaryCalculator: true,
  };
  const c = saveContract(data, existing || { id: SALARY_CONTRACT_ID, createdAt: new Date().toISOString() });
  setSetting('salaryTransferredAt', new Date().toISOString());
  return { contract: c, current };
}

// ---------- Ansicht ----------

/** Vorschlag für die Umbuchung aufs Ausgabenkonto am Gehaltstag */
function CoverRow({ date }) {
  if (!coverSettings()) return html`<${Row} href="#/umbuchung"><span class="grow link-text">Umbuchung aufs Ausgabenkonto einrichten</span><//>`;
  const c = coverFor(date);
  if (!c) return null;
  return html`<${Row} href="#/umbuchung"><span class="grow">Umbuchung an ${c.target.name}<br /><span class="muted small">${c.status === 'booked' ? 'überwiesen' : c.status === 'checked' ? 'abgehakt' : 'Vorschlag'} am ${fmtDate(c.date)}</span></span><span class="num">${euro(c.amount)}</span><//>
    ${c.surplus > 0 && html`<${Row} href="#/umbuchung"><span class="grow">Überschuss an ${c.target.name}<br /><span class="muted small">${c.surplusStatus === 'booked' ? 'überwiesen' : c.surplusStatus === 'checked' ? 'abgehakt' : 'Stand vor dem Gehalt'}</span></span><span class="num">${euro(c.surplus)}</span><//>`}`;
}

const SHORT = { schicht: 'FS', frei: '', urlaub: 'U', krank: 'K', krankOhneAu: 'K', mehrarbeit: 'MA', mak: 'MAK', taf: 'TAF' };
const dayLabel = (d) => {
  let t = SHORT[d.kind] ?? '';
  if (d.extraHours > 0 || d.overtime?.length) t += t ? '+' : 'MA';
  if (d.bereitschaft) t += t ? '·B' : 'B';
  return t;
};
const fmtH = (h) => String(round2(h)).replace('.', ',');
/** „12:30“, „-3:15“ oder „12,5“ → Stunden als Zahl (null bei ungültiger Eingabe) */
export function parseHM(text) {
  const t = String(text ?? '').trim().replace(/^[−–]/, '-');
  if (!t) return 0;
  let m = t.match(/^(-?)(\d{1,4}):([0-5]?\d)$/);
  if (m) return (m[1] ? -1 : 1) * (Number(m[2]) + Number(m[3]) / 60);
  m = t.match(/^-?\d{1,4}(?:[.,]\d+)?$/);
  return m ? Number(t.replace(',', '.')) : null;
}

/** Eingabefeld für Stunden im Format hh:mm (auch negativ) */
function HoursInput({ label, value, onChange }) {
  const [text, setText] = useState(fmtHM(value || 0));
  const parsed = parseHM(text);
  return html`
    <label class="row field">
      <span class="label">${label}</span>
      <input inputmode="text" class=${`num ${parsed === null ? 'negative' : ''}`} value=${text} placeholder="0:00" aria-label=${label}
        onInput=${(e) => { setText(e.target.value); const v = parseHM(e.target.value); if (v !== null) onChange(Math.round(v * 60) / 60); }}
        onBlur=${() => { if (parseHM(text) !== null) setText(fmtHM(parseHM(text))); }} />
    </label>`;
}

/** Mehrarbeitsstunden als hh:mm (7,75 → 7:45) */
const fmtHM = (h) => {
  const mins = Math.round(Math.abs(h) * 60);
  return `${h < 0 && mins ? '−' : ''}${Math.floor(mins / 60)}:${String(mins % 60).padStart(2, '0')}`;
};

/** Einen Tag bearbeiten: Arbeitstag → Urlaub/Krank/…, freier Tag → Mehrarbeit; dazu Verlängerung und Bereitschaft */
function DaySheet({ close, day, profile }) {
  const shift = profile.rhythm.shift;
  const types = profile.shiftTypes?.length ? profile.shiftTypes : [{ name: 'Tag', ...shift }];
  const [e, setE] = useState(() => {
    const own = shiftOfDay(day, profile);
    const blocks = [...(day.overtime || [])];
    if (day.extraHours > 0) blocks.push({ from: own.end, to: endPlusTime(own.end, day.extraHours), pauseMin: 0 });
    return {
      kind: day.kind, from: day.from || shift.start, to: day.to || shift.end, pauseMin: day.pauseMin ?? shift.pauseMin,
      overtime: blocks,
      bereitschaft: typeof day.bereitschaft === 'number' ? (day.bereitschaft > 0 ? { from: STANDBY_FROM, to: STANDBY_TO } : null) : day.bereitschaft || null,
      bereitschaftWoche: !!day.bereitschaftWoche, ganzeWoche: false,
    };
  });
  const set = (patch) => setE((old) => ({ ...old, ...patch }));
  const setBlock = (i, patch) => set({ overtime: e.overtime.map((b, j) => (j === i ? { ...b, ...patch } : b)) });
  const options = day.planned === 'schicht'
    ? ['schicht', 'urlaub', 'mak', 'krank', 'krankOhneAu', 'frei']
    : ['frei', 'mehrarbeit', 'taf'];
  const absent = ['urlaub', 'krank', 'krankOhneAu'].includes(e.kind);
  const entryOf = () => {
    const entry = { kind: e.kind };
    if (e.kind === 'mehrarbeit') Object.assign(entry, { from: e.from, to: e.to, pauseMin: Number(e.pauseMin) || 0 });
    if (e.kind === 'taf') Object.assign(entry, { from: e.from, to: e.to, pauseMin: Number(e.pauseMin) || 0 });
    if (e.kind === 'schicht' && (e.from !== shift.start || e.to !== shift.end)) Object.assign(entry, { from: e.from, to: e.to, pauseMin: Number(e.pauseMin) || 0 });
    if (!absent && e.overtime.length) entry.overtime = e.overtime.map((b) => ({ from: b.from, to: b.to, pauseMin: Number(b.pauseMin) || 0 }));
    if (!absent && e.bereitschaft) entry.bereitschaft = e.bereitschaft;
    if (!absent && e.bereitschaft && (e.bereitschaftWoche || e.ganzeWoche)) entry.bereitschaftWoche = true;
    return entry;
  };
  const preview = { ...day, ...entryOf() };
  delete preview.extraHours;
  if (!preview.overtime) preview.overtime = [];
  if (!preview.bereitschaft) preview.bereitschaft = null;
  const lines = [...(e.kind === 'schicht' || e.kind === 'taf' ? shiftPremiums(preview, profile, shiftOfDay(preview, profile)) : []), ...dayExtraLines(preview, profile)];
  const total = round2(sum(lines.map((l) => l.amount)));
  const maHours = e.kind === 'mehrarbeit' ? classifyHours(day.date, e.from, e.to, e.pauseMin, profile.state).total : 0;
  const ownEnd = e.kind === 'schicht' || e.kind === 'taf' ? e.to : null;

  const save = () => {
    const entry = entryOf();
    const plain = !day.fromPlan && Object.keys(entry).length === 1 && entry.kind === day.planned;
    close({ entry: plain ? null : entry, week: e.ganzeWoche && !!e.bereitschaft });
  };
  const weekdays = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];
  const timeRow = (label, value, onSet) => html`<label class="row field"><span class="label">${label}</span><input type="time" value=${value} onInput=${(ev) => ev.target.value && onSet(ev.target.value)} /></label>`;
  return html`
    <${Sheet} title=${`${weekdays[day.weekday]}, ${fmtDate(day.date)}`} close=${() => close(undefined)} onSave=${save} saveLabel="Fertig">
      <${Section} footer=${`${day.planned === 'schicht' ? `Laut Rhythmus Tagschicht ${shift.start}–${shift.end}.` : 'Laut Rhythmus frei.'}${day.holiday ? ` Feiertag: ${day.holiday}.` : ''}`}>
        <div class="row"><${Segmented} value=${e.kind} onChange=${(kind) => set({ kind })}
          options=${options.map((k) => ({ value: k, label: k === 'krankOhneAu' ? 'Krank o. AU' : k === 'krank' ? 'Krank' : k === 'mak' ? 'MAK' : k === 'mehrarbeit' ? 'Mehrarbeitsschicht' : k === 'taf' ? 'TAF' : DAY_KINDS[k] }))} /></div>
      <//>
      ${e.kind === 'mehrarbeit' && html`
        <${Section} header="Mehrarbeitsschicht" footer=${`${fmtHM(maHours)} Std. bezahlt.`}>
          <div class="row"><${Segmented} value=${types.find((t) => t.start === e.from && t.end === e.to)?.name}
            onChange=${(name) => { const t = types.find((x) => x.name === name); set({ from: t.start, to: t.end, pauseMin: t.pauseMin ?? 30 }); }}
            options=${types.map((t) => ({ value: t.name, label: t.name }))} /></div>
          ${timeRow('Von', e.from, (v) => set({ from: v }))}
          ${timeRow('Bis', e.to, (v) => set({ to: v }))}
          <${AmountInput} label="Pause (Minuten)" value=${e.pauseMin} onChange=${(v) => set({ pauseMin: v ?? 0 })} />
        <//>`}
      ${e.kind === 'taf' && html`
        <${Section} header="Tarifausgleichsschicht (TAF)" footer=${`Pflichtschicht an einem freien Tag (${TAF_PRO_JAHR} pro Jahr): keine Grundvergütung – die ist im Monatsgehalt enthalten. Bezahlt werden nur die Zuschläge, z. B. Samstag, Sonntag, Feiertag oder Nacht. Montag bis Freitag gibt es keinen Zuschlag – am Gehalt ändert sich also nichts.`}>
          <div class="row"><${Segmented} value=${types.find((t) => t.start === e.from && t.end === e.to)?.name}
            onChange=${(name) => { const t = types.find((x) => x.name === name); set({ from: t.start, to: t.end, pauseMin: t.pauseMin ?? 30 }); }}
            options=${types.map((t) => ({ value: t.name, label: t.name }))} /></div>
          ${timeRow('Von', e.from, (v) => set({ from: v }))}
          ${timeRow('Bis', e.to, (v) => set({ to: v }))}
          <${AmountInput} label="Pause (Minuten)" value=${e.pauseMin} onChange=${(v) => set({ pauseMin: v ?? 0 })} />
        <//>`}
      ${e.kind === 'schicht' && html`
        <${Section} header="Schicht" footer="Ausnahmsweise Spät- oder Nachtschicht? Dann hier wählen.">
          <div class="row"><${Segmented} value=${types.find((t) => t.start === e.from && t.end === e.to)?.name}
            onChange=${(name) => { const t = types.find((x) => x.name === name); set({ from: t.start, to: t.end, pauseMin: t.pauseMin ?? 30 }); }}
            options=${types.map((t) => ({ value: t.name, label: t.name }))} /></div>
        <//>`}
      ${e.kind === 'mak' && html`<${Section}><div class="row hint"><span>Freizeit aus dem Mehrarbeitskonto: Das Monatsgehalt läuft weiter, ${fmtHM(7.75)} Std. gehen vom Mehrarbeitskonto ab. Schichtzuschläge entfallen.</span></div><//>`}
      ${!absent && html`
        <${Section} header="Mehrarbeit stundenweise / Einsatz"
          footer=${`Zum Beispiel 2 Std. länger oder 18–22 Uhr. Je Tag die ersten ${profile.mehrarbeitStufeStd ?? 2} Std. ${profile.mehrarbeitPct ?? 25} %, danach ${profile.mehrarbeitFreiPct ?? 50} %; nachts, sonntags und feiertags die höheren Sätze. Ein Einsatz während der Rufbereitschaft wird so bezahlt – die Bereitschaft fällt für diese Zeit weg.`}>
          ${e.overtime.map((b, i) => html`
            ${timeRow(`Von (${i + 1})`, b.from, (v) => setBlock(i, { from: v }))}
            ${timeRow(`Bis (${i + 1})`, b.to, (v) => setBlock(i, { to: v }))}
            <${Row} onClick=${() => set({ overtime: e.overtime.filter((_, j) => j !== i) })} chevron=${false}><span class="grow danger small">Zeitraum ${i + 1} entfernen</span><//>`)}
          ${ownEnd && html`<${Row} onClick=${() => set({ overtime: [...e.overtime, { from: ownEnd, to: endPlusTime(ownEnd, 2), pauseMin: 0 }] })} chevron=${false}><span class="grow link-text">＋ 2 Std. nach Schichtende</span><//>`}
          <${Row} onClick=${() => set({ overtime: [...e.overtime, { from: '18:00', to: '22:00', pauseMin: 0 }] })} chevron=${false}><span class="grow link-text">＋ Zeitraum hinzufügen</span><//>
        <//>
        <${Section} header="Rufbereitschaft"
          footer=${`Standard: 06:00 bis 06:00 am Folgetag. Vergütet wird nur die Zeit, in der nicht gearbeitet wird (auch die Frühschicht am nächsten Morgen zählt als Arbeit): Mo–Sa ${euro(profile.bereitschaft.moSa)}, Sa ab 22 Uhr ${euro(profile.bereitschaft.saAb22 || profile.bereitschaft.moSa)}, So ${euro(profile.bereitschaft.so)}, Feiertag ${euro(profile.bereitschaft.feiertag || profile.bereitschaft.so)}, hoher Feiertag ${euro(profile.bereitschaft.feiertagHoch || profile.bereitschaft.feiertag || profile.bereitschaft.so)} je Std.`}>
          <${Toggle} label="Rufbereitschaft" checked=${!!e.bereitschaft} onChange=${(v) => set({ bereitschaft: v ? { from: STANDBY_FROM, to: STANDBY_TO } : null })} />
          ${e.bereitschaft && html`
            ${timeRow('Von', e.bereitschaft.from, (v) => set({ bereitschaft: { ...e.bereitschaft, from: v } }))}
            ${timeRow((e.bereitschaft.to === '24:00' ? '00:00' : e.bereitschaft.to) <= e.bereitschaft.from ? 'Bis (Folgetag)' : 'Bis', e.bereitschaft.to === '24:00' ? '00:00' : e.bereitschaft.to, (v) => set({ bereitschaft: { ...e.bereitschaft, to: v === '00:00' ? '24:00' : v } }))}
            <${Toggle} label=${`Beginn der Bereitschaftswoche (+${euro(profile.bereitschaft.wegepauschaleWoche || 0)} Wegepauschale)`} checked=${e.bereitschaftWoche} onChange=${(v) => set({ bereitschaftWoche: v })} />
            <${Toggle} label="Für 7 Tage ab heute eintragen" checked=${e.ganzeWoche} onChange=${(v) => set({ ganzeWoche: v, bereitschaftWoche: v || e.bereitschaftWoche })} />`}
        <//>`}
      <${Section} header="Dieser Tag bringt" footer="Ohne festes Monatsgehalt; Steuern und Abgaben rechnet der Monat. Mehrarbeit über 16 Std. im Monat: Grundvergütung aufs Mehrarbeitskonto.">
        ${lines.map((l) => html`<div class="row"><span class="grow">${l.name}${l.hours ? html`<br /><span class="muted small">${/^(ma|mak)/i.test(l.key) ? fmtHM(l.hours) : fmtH(l.hours)} Std. × ${euro(l.rate)}</span>` : ''}</span><span class="num">${euro(l.amount)}</span></div>`)}
        <div class="row"><b class="grow">Zusätzlich brutto</b><b class="num">${euro(total)}</b></div>
      <//>
    <//>`;
}

const endPlusTime = (hhmm, hours) => {
  const [h, m] = hhmm.split(':').map(Number);
  const t = (h * 60 + m + Math.round(hours * 60)) % 1440;
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
};

function Calendar({ result, onToggle }) {
  const first = result.days[0].weekday;
  const offset = (first + 6) % 7; // Montag zuerst
  return html`
    <div class="salary-cal">
      ${['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'].map((d) => html`<div class="salary-cal-head">${d}</div>`)}
      ${Array.from({ length: offset }, () => html`<div></div>`)}
      ${result.days.map((d) => html`
        <button type="button" class="salary-day ${d.kind} ${d.holiday ? 'holiday' : ''} ${d.kind !== d.planned || d.extraHours || d.overtime?.length || d.bereitschaft ? 'changed' : ''}"
          title=${`${WEEKDAYS[d.weekday]} ${fmtDate(d.date)}: ${DAY_KINDS[d.kind]}${d.holiday ? ` · ${d.holiday}` : ''}`}
          onClick=${() => onToggle(d)}>
          <span>${Number(d.date.slice(8))}</span>
          <small>${dayLabel(d)}</small>
        </button>`)}
    </div>`;
}

const hoursText = (l) => (l.hours ? `${/^(ma|mak)/i.test(l.key) ? fmtHM(l.hours) : String(l.hours).replace('.', ',')} Std. × ${euro(l.rate)}` : '');

export function Salary() {
  const profile = salaryProfile();
  const [key, setKey] = useState(monthKey(today()));
  const [details, setDetails] = useState(false);

  if (!profile || !profileComplete(profile)) return html`<${SalarySetup} profile=${profile} />`;
  const r = calcMonth(key, profile, monthOverrides(key));
  const overrides = monthOverrides(key);
  // Mehrarbeitskonto: Startwert + Stunden aller erfassten Monate bis einschließlich diesem
  const konto = round2((profile.mehrarbeitskontoStart || 0) + sum(Object.keys(monthsSetting()).filter((k) => k <= key)
    .map((k) => (k === key ? r.kontoChange : calcMonth(k, profile, monthOverrides(k)).kontoChange))));
  const contract = contractById(SALARY_CONTRACT_ID);
  const slip = slipFor(key);
  const expected = slip ? slip.auszahlung : r.auszahlung;
  const diffs = slip ? hourDiffs(slip, r) : [];
  const transferred = contract?.schedule?.find((s) => s.date === r.payday);
  const outdated = transferred && Math.abs(transferred.payment - expected) >= 0.01;

  const editDay = async (d) => {
    const res = await openSheet(DaySheet, { day: d, profile });
    if (res === undefined) return;
    const all = { ...monthsSetting() };
    const put = (iso, entry) => {
      const k = iso.slice(0, 7);
      const m = { ...(all[k] || {}) };
      const days = { ...(m.days || {}) };
      if (entry === null) delete days[iso]; else days[iso] = entry;
      all[k] = { ...m, days };
    };
    put(d.date, res.entry);
    if (res.week && res.entry?.bereitschaft) {
      // die folgenden 6 Tage: Rufbereitschaft dazu, sonst unverändert (auch im nächsten Monat)
      for (let i = 1; i < 7; i++) {
        const iso = addDays(d.date, i);
        const k = iso.slice(0, 7);
        const existing = dayEntry(all[k]?.days?.[iso]);
        const planned = isShiftDay(iso, profile.rhythm) ? 'schicht' : 'frei';
        put(iso, { kind: planned, ...existing, bereitschaft: { from: STANDBY_FROM, to: STANDBY_TO } });
      }
    }
    setSetting('salaryMonths', all);
  };
  const setExtra = (i, value) => setMonthOverrides(key, { extras: { ...(overrides.extras || {}), [i]: value ?? 0 } });

  const transfer = async () => {
    const res = await transferSalary(profile, monthKey(today()));
    if (res) toast(`Übertragen: ${euro(res.current.payment)} am ${fmtDate(res.current.date)} als erwartetes Gehalt`);
  };

  return html`
    <${Page} title="Gehalt"
      actions=${html`<button class="link" onClick=${() => openSheet(SalaryProfileEditor, { profile })}>Profil</button>`}>
      <${Section}>
        <div class="row month-picker">
          <button type="button" class="link" aria-label="Vorheriger Monat" onClick=${() => setKey(monthKey(addMonths(`${key}-01`, -1)))}>‹</button>
          <strong>${fmtMonth(key)}</strong>
          <button type="button" class="link" aria-label="Nächster Monat" onClick=${() => setKey(monthKey(addMonths(`${key}-01`, 1)))}>›</button>
        </div>
        <div class="row tiles">
          <div class="tile"><span class="muted small">Auszahlung</span><b class="positive">${euro(r.auszahlung)}</b></div>
          <div class="tile"><span class="muted small">Netto</span><b>${euro(r.netto)}</b></div>
          <div class="tile"><span class="muted small">Brutto</span><b>${euro(r.brutto)}</b></div>
        </div>
        ${slip && html`<${Labeled} label="Laut Abrechnung" value=${html`<b class="positive">${euro(slip.auszahlung)}</b>`} />`}
        <${Labeled} label=${slip ? 'Ausgezahlt am' : 'Erwartet am'} value=${fmtDate(r.payday)} />
        <${Labeled} label="Schichten" value=${`${r.shifts} · davon ${r.saturdays} Sa, ${r.sundays} So, ${r.holidaysWorked} Feiertag${r.holidaysWorked === 1 ? '' : 'e'}`} />
        ${(() => {
          // TAF im Jahr: alle eingetragenen Tage des Jahres zählen
          const y = key.slice(0, 4);
          const n = Object.entries(monthsSetting()).filter(([k]) => k.startsWith(y))
            .reduce((a, [, m]) => a + Object.values(m.days || {}).filter((v) => dayEntry(v).kind === 'taf').length, 0);
          return (n > 0 || r.tafDays > 0) && html`<${Labeled} label=${`TAF ${y}`} value=${`${n} von ${TAF_PRO_JAHR}${n > TAF_PRO_JAHR ? ' ⚠️' : ''}`} />`;
        })()}
        ${(r.overtimeHours > 0 || r.absentDays > 0) && html`<${Labeled} label="Eingetragen" value=${[r.overtimeHours > 0 && `${fmtHM(r.overtimeHours)} Std. Mehrarbeit`, r.absentDays > 0 && `${r.absentDays} Tag${r.absentDays === 1 ? '' : 'e'} Urlaub/Krank`].filter(Boolean).join(' · ')} />`}
        <${Row} onClick=${transfer} chevron=${false}>
          <span class="grow link-text strong">${contract ? 'Erneut an QuantumCash übertragen' : 'An QuantumCash übertragen'}</span>
        <//>
      <//>
      ${contract && html`<p class="section-footer">${outdated
        ? html`⚠️ Übertragen sind ${euro(transferred.payment)} für diesen Monat – neu übertragen, um die Änderung zu übernehmen.`
        : html`Das erwartete Gehalt steht im <a href=${link('zahlungsplan')}>Zahlungsplan</a>, in der Vorschau und als Vertrag <a href=${link('vertrag', SALARY_CONTRACT_ID)}>„Gehalt“</a>. Kommt das echte Gehalt aufs Konto, wird es dort zugeordnet.`}</p>`}

      <${Section} header="Gehaltsabrechnung" footer=${slip
        ? `Eingelesen am ${fmtDate(slip.importedAt.slice(0, 10))}. Übertragen wird der überwiesene Betrag laut Abrechnung${slip.verrechnung ? ` (inkl. Rückrechnung ${euro(slip.verrechnung)})` : ''}.`
        : 'Lade die PDF-Abrechnung: die App vergleicht sie mit ihrer Berechnung, schlägt neue Sätze vor und überträgt danach den tatsächlich ausgezahlten Betrag. Die Datei wird nicht gespeichert, nur die Beträge.'}>
        ${slip && html`<${Labeled} label="Berechnet (ohne Rückrechnung)" value=${`${euro(r.auszahlung)} · Abweichung ${euro(round2(slip.auszahlung - slip.verrechnung - r.auszahlung))}`} />`}
        ${diffs.map((h) => html`<div class="row"><span class="grow warning">${h.label}<br /><span class="muted small">Abrechnung ${fmtH(h.hours)} Std. · Kalender ${fmtH(h.app)} Std. – Tage im Kalender prüfen</span></span></div>`)}
        <${PayslipButton} profile=${profile} onMonth=${setKey} label=${slip ? 'Andere Abrechnung prüfen (PDF)' : 'Gehaltsabrechnung prüfen (PDF)'} />
        ${slip && html`<${Row} onClick=${() => setSlip(key, null)} chevron=${false}><span class="grow link-text danger">Abrechnung dieses Monats entfernen</span><//>`}
      <//>

      <${Section} header="Schichtplan" footer=${`Tippe auf einen Tag: Arbeitstage als Urlaub, Krank oder mit Mehrarbeit/Bereitschaft, freie Tage als Mehrarbeit oder TAF eintragen. FS = Tagschicht, TAF = Tarifausgleichsschicht (nur Zuschläge), U = Urlaub, MAK = Freizeit aus dem Mehrarbeitskonto, K = Krank, MA/+ = Mehrarbeit, B = Rufbereitschaft. Feiertage sind rot.`}>
        <div class="row"><${Calendar} result=${r} onToggle=${editDay} /></div>
        ${overrides.days && Object.keys(overrides.days).length > 0 && html`
          <${Row} onClick=${() => setMonthOverrides(key, { days: {} })} chevron=${false}><span class="grow link-text">Änderungen in diesem Monat zurücksetzen</span><//>`}
      <//>

      <${VacationSection} profile=${profile} year=${Number(key.slice(0, 4))} />
      <${Section}>
        <${Row} onClick=${() => openSheet(CalendarExport, { profile })}><span class="row-icon">📅</span><span class="grow">Dienstplan in den iPhone-Kalender<br /><span class="muted small">Schichten, Bereitschaft, Urlaub und Gehaltstage</span></span><//>
      <//>

      <${Section} header="Bezüge">
        ${r.lines.filter((l) => l.editable === undefined).map((l) => html`
          <div class="row"><span class="grow">${l.name}${l.hours ? html`<br /><span class="muted small">${hoursText(l)}${l.stfrei ? ` · ${euro(l.stfrei)} steuerfrei` : ''}</span>` : ''}</span><span class="num">${euro(l.amount)}</span></div>`)}
        ${(profile.extras || []).map((e, i) => !r.replacedExtras.includes(i) && html`<${AmountInput} label=${`${e.name} (diesen Monat)`} value=${overrides.extras?.[i] ?? e.amount} onChange=${(v) => setExtra(i, v)} />`)}
        <div class="row"><b class="grow">Gesamtbrutto</b><b class="num">${euro(r.brutto)}</b></div>
        ${(r.kontoHours > 0 || r.makHours > 0 || konto !== 0) && html`
          <div class="row"><span class="grow">Mehrarbeitskonto<br /><span class="muted small">${[
            r.kontoHours > 0 && `+${fmtHM(r.kontoHours)} Std. (Grundvergütung über ${fmtHM(profile.mehrarbeitAuszahlungMaxStd)} Std., Wert ca. ${euro(r.kontoValue)})`,
            r.makHours > 0 && `−${fmtHM(r.makHours)} Std. Freizeit (${r.makDays} × MAK)`,
            `Stand Ende ${fmtMonth(key)}`,
          ].filter(Boolean).join(' · ')}</span></span><span class=${`num ${konto < 0 ? 'negative' : ''}`}>${fmtHM(konto)} Std.</span></div>`}
      <//>

      <${Section} header="Abzüge" footer=${r.sonstig ? `Einmalzahlung ${euro(r.sonstig)} wird als sonstiger Bezug versteuert (Näherung: hochgerechnetes Jahresgehalt).` : null}>
        <${Labeled} label="Lohnsteuer" value=${`−${euro(r.lst)}`} />
        ${r.soli > 0 && html`<${Labeled} label="Solidaritätszuschlag" value=${`−${euro(r.soli)}`} />`}
        ${r.kist > 0 && html`<${Labeled} label="Kirchensteuer" value=${`−${euro(r.kist)}`} />`}
        <${Labeled} label="Rentenversicherung 9,3 %" value=${`−${euro(r.rv)}`} />
        <${Labeled} label="Arbeitslosenversicherung 1,3 %" value=${`−${euro(r.av)}`} />
        ${r.kvFreiwillig ? html`
          <${Labeled} label="Kranken-/Pflegeversicherung (freiwillig)" value=${`−${euro(r.kvGesamt + r.pvGesamt)}`} />
          <${Labeled} label="Zuschuss Arbeitgeber KV/PV" value=${`+${euro(r.kvAg + r.pvAg)}`} />` : html`
          <${Labeled} label="Krankenversicherung" value=${`−${euro(r.kv)}`} />
          <${Labeled} label="Pflegeversicherung" value=${`−${euro(r.pv)}`} />`}
        <div class="row"><b class="grow">Netto</b><b class="num">${euro(r.netto)}</b></div>
        ${r.abzuege.map((a) => html`<${Labeled} label=${a.name} value=${`−${euro(a.amount)}`} />`)}
        <div class="row"><b class="grow">Auszahlung aufs Konto</b><b class="num positive">${euro(r.auszahlung)}</b></div>
        <${CoverRow} date=${r.payday} />
      <//>

      <${Section}>
        <${Row} onClick=${() => setDetails(!details)} chevron=${false}><span class="grow link-text">${details ? 'Details ausblenden' : 'Berechnungsgrundlagen anzeigen'}</span><//>
        ${details && html`
          <${Labeled} label="Steuerbrutto" value=${euro(r.steuerBrutto)} />
          <${Labeled} label="SV-Brutto (RV/AV)" value=${euro(r.svBrutto)} />
          <${Labeled} label="Steuerfreie Zuschläge (§ 3b)" value=${euro(r.stfrei)} />
          <${Labeled} label="Steuerklasse / Kinderfreibeträge" value=${`${profile.steuer.stkl} / ${String(profile.steuer.zkf).replace('.', ',')}`} />
          <${Labeled} label="Schicht" value=${`${profile.rhythm.shift.start}–${profile.rhythm.shift.end}, ${profile.rhythm.shift.pauseMin} Min. Pause`} />
          <${Labeled} label="Rhythmus" value=${`${profile.rhythm.work} Tage Schicht, ${profile.rhythm.off} frei, ab ${fmtDate(profile.rhythm.start)}`} />`}
      <//>
    <//>`;
}

/** Eingabe einer Anzahl Tage (ganze oder halbe) */
function DayCount({ label, value, onChange }) {
  return html`
    <label class="row field"><span class="label">${label}</span>
      <input inputmode="decimal" class="num" value=${value ? String(value).replace('.', ',') : ''} placeholder="0" aria-label=${label}
        onInput=${(e) => { const n = Number(e.target.value.replace(',', '.')); if (Number.isFinite(n) && n >= 0) onChange(n); }} /></label>`;
}

const fmtDays = (n) => `${String(n).replace('.', ',')} ${n === 1 ? 'Tag' : 'Tage'}`;

/** Urlaubskonto eines Jahres */
function VacationSection({ profile, year }) {
  const v = vacationYear(profile, monthsSetting(), year);
  if (!v.anspruch && !v.days.length) {
    return html`<${Section} header="Urlaub"><${Row} onClick=${() => openSheet(SalaryProfileEditor, { profile })}><span class="row-icon">🏖️</span><span class="grow">Urlaubsanspruch eintragen<br /><span class="muted small">Dann zeigt die App genommenen, geplanten und restlichen Urlaub.</span></span><//><//>`;
  }
  return html`
    <${Section} header=${`Urlaub ${year}`} footer="Gezählt werden die Tage, die im Schichtplan als Urlaub (U) eingetragen sind.">
      <${Labeled} label="Anspruch" value=${fmtDays(v.anspruch)} />
      ${v.uebertrag > 0 && html`<${Labeled} label=${`Rest aus ${year - 1}`} value=${fmtDays(v.uebertrag)} />`}
      <${Labeled} label="Genommen" value=${fmtDays(v.genommen)} />
      ${v.geplant > 0 && html`<${Labeled} label="Geplant" value=${fmtDays(v.geplant)} />`}
      <div class="row"><b class="grow">Resturlaub</b><b class=${`num ${v.rest < 0 ? 'negative' : 'positive'}`}>${fmtDays(v.rest)}</b></div>
    <//>`;
}

// ---------- Dienstplan als Kalenderdatei ----------

function CalendarExport({ close, profile }) {
  const [what, setWhat] = useState(() => setting('calendarExport', { schicht: true, urlaub: true, bereitschaft: true, mehrarbeit: true, gehalt: true, months: 12 }));
  const set = (patch) => { const next = { ...what, ...patch }; setWhat(next); setSetting('calendarExport', next); };
  const from = today();
  const to = addDays(addMonths(from, what.months || 12), -1);
  const events = workEvents(profile, monthsSetting(), from, to, what);
  const file = () => new File([buildIcs(events, { name: 'Dienstplan' })], 'Dienstplan.ics', { type: 'text/calendar' });
  const open = () => {
    const url = URL.createObjectURL(file());
    const a = document.createElement('a');
    a.href = url; a.download = 'Dienstplan.ics';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  };
  const share = async () => {
    const f = file();
    if (navigator.canShare?.({ files: [f] })) { try { await navigator.share({ files: [f], title: 'Dienstplan' }); } catch { /* abgebrochen */ } } else open();
  };
  return html`
    <${Sheet} title="Dienstplan in den Kalender" close=${() => close()} cancelLabel="Fertig">
      <${Section} header="Was soll in den Kalender?">
        <${Toggle} label="Schichten (mit Uhrzeit)" checked=${what.schicht} onChange=${(v) => set({ schicht: v })} />
        <${Toggle} label="Mehrarbeit" checked=${what.mehrarbeit} onChange=${(v) => set({ mehrarbeit: v })} />
        <${Toggle} label="Bereitschaft" checked=${what.bereitschaft} onChange=${(v) => set({ bereitschaft: v })} />
        <${Toggle} label="Urlaub und MAK-Tage" checked=${what.urlaub} onChange=${(v) => set({ urlaub: v })} />
        <${Toggle} label="Gehaltstage" checked=${what.gehalt} onChange=${(v) => set({ gehalt: v })} />
        <${Select} label="Zeitraum" value=${String(what.months || 12)} onChange=${(v) => set({ months: Number(v) })}
          options=${[3, 6, 12].map((n) => ({ value: String(n), label: `nächste ${n} Monate` }))} />
      <//>
      <${Section} footer=${`${events.length} Termine ab heute. Tipp: Lege im iPhone-Kalender einen eigenen Kalender „Dienstplan“ an und wähle ihn beim Hinzufügen. Für ein Update den Kalender „Dienstplan“ löschen bzw. leeren und die Datei neu hinzufügen – sonst stehen Termine doppelt drin.`}>
        <${Row} onClick=${open} chevron=${false}><span class="row-icon">📅</span><span class="grow link-text strong">Im Kalender öffnen</span><//>
        <${Row} onClick=${share} chevron=${false}><span class="row-icon">📤</span><span class="grow link-text">Teilen oder in Dateien sichern</span><//>
      <//>
    <//>`;
}

// ---------- Gehaltsabrechnung prüfen ----------

/** PDF lesen, mit der Berechnung vergleichen, Beträge speichern und das Ergebnis zeigen */
async function checkPayslip(file, profile, onMonth) {
  let slip;
  try {
    const { loadPdf } = await import('../ocr.js');
    const { lines } = await loadPdf(file, 0);
    slip = parsePayslip(lines);
  } catch (e) {
    toast(`PDF konnte nicht gelesen werden (${e.message})`);
    return;
  }
  if (!slip) { toast('Keine Gehaltsabrechnung erkannt'); return; }
  const key = slip.paidKey;
  const cmp = comparePayslip(slip, calcMonth(key, profile, monthOverrides(key)), profile);
  setSlip(key, slipRecord(cmp));
  onMonth?.(key);
  return cmp;
}

function PayslipButton({ profile, label, onMonth }) {
  const [busy, setBusy] = useState(false);
  return html`
    <label class="row link-text" style="cursor:pointer">
      <span class="grow">${busy ? 'Abrechnung wird gelesen …' : label}</span>
      <input type="file" accept=".pdf,application/pdf" hidden disabled=${busy} onChange=${async (e) => {
        const f = e.target.files?.[0];
        e.target.value = '';
        if (!f) return;
        setBusy(true);
        let cmp;
        try { cmp = await checkPayslip(f, profile, onMonth); } finally { setBusy(false); }
        if (cmp) openSheet(PayslipCheck, { cmp, profile });
      }} />
    </label>`;
}

const signed = (x) => `${x > 0 ? '+' : x < 0 ? '−' : '±'}${euro(Math.abs(x))}`;

function PayslipCheck({ close, cmp, profile }) {
  const [chosen, setChosen] = useState(() => new Set(cmp.proposals.map((p) => p.id)));
  const toggle = (id, on) => setChosen((old) => { const n = new Set(old); if (on) n.add(id); else n.delete(id); return n; });
  const rows = cmp.rows.filter((r) => r.slipAmount || r.appAmount);
  const selected = cmp.proposals.filter((p) => chosen.has(p.id));
  const save = () => {
    if (selected.length) {
      setSetting('salaryProfile', normalizeProfile(applyProposals(profile, selected)));
      toast(`${selected.length} Berechnungsgrundlage${selected.length === 1 ? '' : 'n'} geändert`);
    }
    close(true);
  };
  return html`
    <${Sheet} title=${`Abrechnung ${fmtMonth(cmp.key)}`} close=${close} onSave=${save} saveLabel=${selected.length ? 'Übernehmen' : 'Fertig'} cancelLabel="Schließen">
      <${Section}>
        <div class="row hint"><span class="hint-icon">${cmp.matches ? '✅' : '⚠️'}</span><span>${cmp.matches
          ? 'Die Abrechnung passt zur Berechnung der App.'
          : html`Die Auszahlung weicht um <b>${signed(cmp.diffAuszahlung)}</b> von der Berechnung ab.${cmp.proposals.length ? ' Unten stehen Änderungen an den Berechnungsgrundlagen.' : ''}${cmp.hints.length ? ' Bei abweichenden Stunden bitte die Tage im Kalender prüfen.' : ''}`}</span></div>
        <${Labeled} label="Überwiesen laut Abrechnung" value=${euro(cmp.slipAuszahlung)} />
        ${cmp.verrechnung ? html`<${Labeled} label="davon Rückrechnung" value=${signed(cmp.verrechnung)} />` : ''}
      <//>

      ${cmp.proposals.length > 0 && html`
        <${Section} header="Berechnungsgrundlagen anpassen" footer="Vorher → Nachher. Abgewählte Punkte bleiben, wie sie sind. Stunden werden nicht geändert – die gehören in den Kalender.">
          ${cmp.proposals.map((p) => html`<${Toggle} label=${html`${p.label}<br /><span class="muted small">${p.text}</span>`} checked=${chosen.has(p.id)} onChange=${(v) => toggle(p.id, v)} />`)}
        <//>`}

      <${Section} header="Bezüge: Abrechnung · App" footer=${cmp.hints.length ? 'Orange Stunden weichen ab: diese Tage im Kalender eintragen bzw. prüfen (Mehrarbeit, Bereitschaft, Urlaub, Krank, getauschte Schichten).' : null}>
        ${rows.map((r) => html`<div class="row"><span class="grow">${r.label}${r.slipHours !== undefined && !r.countOnly ? html`<br /><span class=${`small ${Math.abs(r.slipHours - r.appHours) >= 0.01 ? 'warning' : 'muted'}`}>${fmtH(r.slipHours)} Std. · App ${fmtH(r.appHours)} Std.</span>` : ''}${r.other ? html`<br /><span class="muted small">nicht im Gehaltsrechner</span>` : ''}</span>
          <span class="num">${euro(r.slipAmount)}<br /><span class=${`small ${Math.abs(r.diff) >= 0.05 ? 'warning' : 'muted'}`}>App ${euro(r.appAmount)}</span></span></div>`)}
      <//>

      <${Section} header="Abzüge und Auszahlung" footer="Kleine Abweichungen bei der Lohnsteuer entstehen bei Einmalzahlungen, weil die App das Jahresgehalt nur hochrechnet.">
        ${cmp.deductions.map((d) => html`<div class="row"><span class="grow">${d.label}</span><span class="num">${euro(d.slip)}<br /><span class=${`small ${Math.abs(d.diff) >= 0.05 ? 'warning' : 'muted'}`}>App ${euro(d.app)}</span></span></div>`)}
      <//>

      ${cmp.retro.length > 0 && html`
        <${Section} header="Rückrechnungen" footer="Nachträgliche Korrekturen früherer Monate. Sie sind in der Überweisung enthalten, ändern aber nichts an der Berechnung.">
          ${cmp.retro.map((x) => html`<${Labeled} label=${fmtMonth(x.key)} value=${signed(x.netto)} />`)}
        <//>`}
    <//>`;
}

// ---------- Einrichtung ----------

async function importProfileFile(file) {
  try {
    const data = JSON.parse(await file.text());
    const p = data.salaryProfile || data;
    if (!p || typeof p !== 'object' || !Array.isArray(p.fixed)) throw new Error('kein Gehaltsprofil');
    setSetting('salaryProfile', normalizeProfile(p));
    toast('Gehaltsprofil geladen');
    return true;
  } catch (e) {
    toast(`Datei konnte nicht gelesen werden (${e.message})`);
    return false;
  }
}

function ImportButton({ label = 'Gehaltsprofil laden (.json)', onLoaded }) {
  return html`
    <label class="row link-text" style="cursor:pointer">
      <span class="grow">${label}</span>
      <input type="file" hidden onChange=${async (e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f && (await importProfileFile(f))) onLoaded?.(); }} />
    </label>`;
}

function SalarySetup({ profile }) {
  return html`
    <${Page} title="Gehalt">
      <${Section} footer="Das Profil enthält Grundgehalt, Zulagen, Zuschlagssätze, Steuerklasse und Krankenkasse. Es bleibt nur auf diesem Gerät.">
        <div class="row hint"><span class="hint-icon">💼</span><span>Der Gehaltsrechner berechnet dein Gehalt aus deinem Schichtrhythmus und überträgt es als erwartetes Gehalt in QuantumCash.</span></div>
        <${ImportButton} />
        <${Row} onClick=${() => openSheet(SalaryProfileEditor, { profile: profile || DEFAULT_PROFILE })}><span class="grow link-text">Selbst eintragen</span><//>
      <//>
    <//>`;
}

// ---------- Profil bearbeiten ----------

function LinesEditor({ title, lines, onChange, withMonth, withFree, footer }) {
  const set = (i, patch) => onChange(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  return html`
    <${Section} header=${title} footer=${footer}>
      ${lines.map((l, i) => html`
        <${TextInput} label="Bezeichnung" value=${l.name} onInput=${(v) => set(i, { name: v })} />
        <${AmountInput} label="Betrag" value=${l.amount} onChange=${(v) => set(i, { amount: v ?? 0 })} />
        ${withMonth && html`<${Select} label="Monat" value=${String(l.month || 1)} onChange=${(v) => set(i, { month: Number(v) })}
          options=${Array.from({ length: 12 }, (_, k) => ({ value: String(k + 1), label: fmtMonth(`2026-${String(k + 1).padStart(2, '0')}`).split(' ')[0] }))} />`}
        ${withFree && html`<${AmountInput} label="davon steuerfrei" value=${l.stfrei || 0} onChange=${(v) => set(i, { stfrei: v ?? 0 })} />`}
        <${Row} onClick=${() => onChange(lines.filter((_, j) => j !== i))} chevron=${false}><span class="grow danger small">„${l.name || 'Zeile'}“ entfernen</span><//>`)}
      <${Row} onClick=${() => onChange([...lines, { name: '', amount: 0, ...(withMonth ? { month: 12 } : {}) }])} chevron=${false}><span class="grow link-text">＋ Zeile hinzufügen</span><//>
    <//>`;
}

function SalaryProfileEditor({ close, profile }) {
  const [p, setP] = useState(() => normalizeProfile(JSON.parse(JSON.stringify(profile || DEFAULT_PROFILE))));
  const set = (patch) => setP((old) => ({ ...old, ...patch }));
  const sub = (k, patch) => setP((old) => ({ ...old, [k]: { ...old[k], ...patch } }));
  const shift = (patch) => setP((old) => ({ ...old, rhythm: { ...old.rhythm, shift: { ...old.rhythm.shift, ...patch } } }));
  const num = (v) => (v === null || v === undefined ? 0 : v);

  const save = () => {
    setSetting('salaryProfile', p);
    toast('Gehaltsprofil gesichert');
    close(true);
  };
  const exportProfile = () => {
    const blob = new Blob([JSON.stringify({ salaryProfile: p }, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'gehaltsprofil.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  return html`
    <${Sheet} title="Gehaltsprofil" close=${close} onSave=${save}>
      <${Section} header="Arbeitgeber & Auszahlung" footer="Der Arbeitgeber steht im Verwendungszweck der Gehaltszahlung; so wird das echte Gehalt dem erwarteten zugeordnet.">
        <${TextInput} label="Arbeitgeber" value=${p.employer} onInput=${(v) => set({ employer: v })} />
        <${Select} label="Auszahlung" value=${String(p.payday)} onChange=${(v) => set({ payday: v === 'last' ? 'last' : Number(v) })}
          options=${[{ value: 'last', label: 'Letzter Bankarbeitstag' }, ...Array.from({ length: 31 }, (_, i) => ({ value: String(i + 1), label: `am ${i + 1}.` }))]} />
        <${Select} label="Konto" value=${p.accountId || ''} allowNone noneLabel="Beim Übertragen fragen" onChange=${(v) => set({ accountId: v })}
          options=${state.accounts.map((a) => ({ value: a.id, label: a.name }))} />
      <//>

      <${Section} header="Schichtrhythmus" footer="Der Rhythmus läuft fortlaufend – vor und nach diesem Tag. Es genügt ein beliebiger erster Tag eines Schichtblocks.">
        <label class="row field"><span class="label">Erster Tag eines Schichtblocks</span><input type="date" value=${p.rhythm.start} onInput=${(e) => e.target.value && sub('rhythm', { start: e.target.value })} /></label>
        <${Select} label="Tage Schicht" value=${String(p.rhythm.work)} onChange=${(v) => sub('rhythm', { work: Number(v) })} options=${Array.from({ length: 14 }, (_, i) => ({ value: String(i + 1), label: String(i + 1) }))} />
        <${Select} label="Tage frei" value=${String(p.rhythm.off)} onChange=${(v) => sub('rhythm', { off: Number(v) })} options=${Array.from({ length: 14 }, (_, i) => ({ value: String(i + 1), label: String(i + 1) }))} />
        <label class="row field"><span class="label">Schichtbeginn</span><input type="time" value=${p.rhythm.shift.start} onInput=${(e) => e.target.value && shift({ start: e.target.value })} /></label>
        <label class="row field"><span class="label">Schichtende</span><input type="time" value=${p.rhythm.shift.end} onInput=${(e) => e.target.value && shift({ end: e.target.value })} /></label>
        <${AmountInput} label="Pause (Minuten)" value=${p.rhythm.shift.pauseMin} onChange=${(v) => shift({ pauseMin: num(v) })} />
        <${Select} label="Bundesland (Feiertage)" value=${p.state} onChange=${(v) => set({ state: v })}
          options=${[['NW', 'Nordrhein-Westfalen'], ['BW', 'Baden-Württemberg'], ['BY', 'Bayern'], ['HE', 'Hessen'], ['RP', 'Rheinland-Pfalz'], ['SL', 'Saarland'], ['XX', 'anderes Bundesland']].map(([value, label]) => ({ value, label }))} />
      <//>

      <${LinesEditor} title="Feste Bezüge pro Monat" lines=${p.fixed} onChange=${(fixed) => set({ fixed })} footer="z. B. Tarifgehalt, Leistungszulage, Erschwerniszulage, VL-Zuschuss" />

      <${Section} header="Zuschläge (Tarifkarte Stahl NRW)" footer="D = vom Durchschnittslohn (MTV § 7.2 auf der Abrechnung), E = vom Ecklohn der Tariflohngruppe 6. Steuerlicher Grundlohn: für den steuerfreien Anteil nach § 3b EStG.">
        <${AmountInput} label="Durchschnittslohn D €/Std." value=${p.stundenBasis} onChange=${(v) => set({ stundenBasis: num(v) })} />
        <${AmountInput} label="Ecklohn E €/Std." value=${p.ecklohn} onChange=${(v) => set({ ecklohn: num(v) })} />
        <${AmountInput} label="Steuerlicher Grundlohn/Std." value=${p.steuerGrundlohn} onChange=${(v) => set({ steuerGrundlohn: num(v) })} />
        <${AmountInput} label="Spätschicht % (E)" value=${p.zuschlaege.eSpaetPct} onChange=${(v) => sub('zuschlaege', { eSpaetPct: num(v) })} />
        <${AmountInput} label="Nacht 22–6 Uhr % (E)" value=${p.zuschlaege.eNachtPct} onChange=${(v) => sub('zuschlaege', { eNachtPct: num(v) })} />
        <${AmountInput} label="Samstag früh % (E)" value=${p.zuschlaege.eSaFruehPct} onChange=${(v) => sub('zuschlaege', { eSaFruehPct: num(v) })} />
        <${AmountInput} label="Samstag spät % (E)" value=${p.zuschlaege.eSaSpaetPct} onChange=${(v) => sub('zuschlaege', { eSaSpaetPct: num(v) })} />
        <${AmountInput} label="Samstag Nacht % (D)" value=${p.zuschlaege.samstagNachtPct} onChange=${(v) => sub('zuschlaege', { samstagNachtPct: num(v) })} />
        <${AmountInput} label="Sonntag %" value=${p.zuschlaege.sonntagPct} onChange=${(v) => sub('zuschlaege', { sonntagPct: num(v) })} />
        <${AmountInput} label="Feiertag %" value=${p.zuschlaege.feiertagPct} onChange=${(v) => sub('zuschlaege', { feiertagPct: num(v) })} />
        <${AmountInput} label="Neujahr, 1. Mai, Ostern, Pfingsten, 25.12. %" value=${p.zuschlaege.feiertagHochPct} onChange=${(v) => sub('zuschlaege', { feiertagHochPct: num(v) })} />
        <label class="row field"><span class="label">24./31.12. Zuschlag ab</span><input type="time" value=${p.heiligabendAb} onInput=${(e) => e.target.value && set({ heiligabendAb: e.target.value })} /></label>
      <//>
      <${Section} header="Bereitschaftswoche" footer=${p.bereitschaftPlan.start
        ? `Nächste: ${nextStandbyWeeks(p.bereitschaftPlan, today(), 4).map((w) => `${fmtDate(w.from).slice(0, 6)}–${fmtDate(w.to).slice(0, 6)}`).join(', ')} – jeder Tag der Woche bekommt Rufbereitschaft 06:00–06:00, der erste Tag die Wegepauschale${p.bereitschaftPlan.freiMehrarbeit ? ', freie Tage werden Mehrarbeitsschichten' : ''}. Im Kalender lässt sich jeder Tag einzeln ändern.`
        : 'Montag der nächsten Bereitschaftswoche eintragen – die App trägt die Woche dann regelmäßig in den Kalender ein.'}>
        <${DateInput} label="Nächste Woche ab (Montag)" value=${p.bereitschaftPlan.start} onChange=${(v) => sub('bereitschaftPlan', { start: v })} />
        <${Select} label="Wiederholung" value=${String(p.bereitschaftPlan.everyWeeks)} onChange=${(v) => sub('bereitschaftPlan', { everyWeeks: Number(v) })}
          options=${[2, 3, 4, 5, 6, 7, 8, 9, 10, 12].map((n) => ({ value: String(n), label: `alle ${n} Wochen` }))} />
        <${Toggle} label="An freien Tagen Mehrarbeit eintragen" checked=${p.bereitschaftPlan.freiMehrarbeit} onChange=${(v) => sub('bereitschaftPlan', { freiMehrarbeit: v })} />
      <//>
      <${Section} header="Urlaubskonto" footer=${`Urlaubstage pro Jahr (bei Schichtarbeit in Schichten) und der Resturlaub, der aus dem Vorjahr mitgenommen wurde. Ab dann rechnet die App den Rest automatisch ins nächste Jahr weiter.`}>
        <${DayCount} label="Urlaubstage pro Jahr" value=${p.urlaub.anspruch} onChange=${(v) => sub('urlaub', { anspruch: v, startJahr: p.urlaub.startJahr || Number(today().slice(0, 4)) })} />
        <${Select} label="Gilt ab Jahr" value=${String(p.urlaub.startJahr || today().slice(0, 4))} onChange=${(v) => sub('urlaub', { startJahr: Number(v) })}
          options=${[-1, 0, 1].map((i) => String(Number(today().slice(0, 4)) + i)).map((y) => ({ value: y, label: y }))} />
        <${DayCount} label="Resturlaub aus dem Vorjahr" value=${p.urlaub.uebertrag} onChange=${(v) => sub('urlaub', { uebertrag: v, startJahr: p.urlaub.startJahr || Number(today().slice(0, 4)) })} />
      <//>
      <${Section} header="Mehrarbeit, Bereitschaft, Urlaub & Krankheit">
        <${AmountInput} label="Mehrarbeit erste Stunden %" value=${p.mehrarbeitPct} onChange=${(v) => set({ mehrarbeitPct: num(v) })} />
        <${AmountInput} label="… so viele Std. pro Tag" value=${p.mehrarbeitStufeStd} onChange=${(v) => set({ mehrarbeitStufeStd: num(v) })} />
        <${AmountInput} label="Mehrarbeit weitere Stunden %" value=${p.mehrarbeitFreiPct} onChange=${(v) => set({ mehrarbeitFreiPct: num(v) })} />
        <${AmountInput} label="Mehrarbeit nachts %" value=${p.mehrarbeitNachtPct} onChange=${(v) => set({ mehrarbeitNachtPct: num(v) })} />
        <${AmountInput} label="Bereitschaft Mo–Sa €/Std." value=${p.bereitschaft.moSa} onChange=${(v) => sub('bereitschaft', { moSa: num(v) })} />
        <${AmountInput} label="Bereitschaft Sa ab 22 Uhr €/Std." value=${p.bereitschaft.saAb22} onChange=${(v) => sub('bereitschaft', { saAb22: num(v) })} />
        <${AmountInput} label="Bereitschaft Sonntag €/Std." value=${p.bereitschaft.so} onChange=${(v) => sub('bereitschaft', { so: num(v) })} />
        <${AmountInput} label="Bereitschaft Feiertag €/Std." value=${p.bereitschaft.feiertag} onChange=${(v) => sub('bereitschaft', { feiertag: num(v) })} />
        <${AmountInput} label="Bereitschaft hoher Feiertag €/Std." value=${p.bereitschaft.feiertagHoch} onChange=${(v) => sub('bereitschaft', { feiertagHoch: num(v) })} />
        <${AmountInput} label="Wegepauschale je Bereitschaftswoche" value=${p.bereitschaft.wegepauschaleWoche} onChange=${(v) => sub('bereitschaft', { wegepauschaleWoche: num(v) })} />
        <${AmountInput} label="Zulage Urlaub €/Std." value=${p.urlaubProStd} onChange=${(v) => set({ urlaubProStd: num(v) })} />
        <${AmountInput} label="Zulage Krankheit €/Std." value=${p.krankProStd} onChange=${(v) => set({ krankProStd: num(v) })} />
        <${HoursInput} label="Mehrarbeit ausgezahlt bis (hh:mm/Monat)" value=${p.mehrarbeitAuszahlungMaxStd} onChange=${(v) => set({ mehrarbeitAuszahlungMaxStd: Math.max(0, v) })} />
        <${HoursInput} label="Mehrarbeitskonto Startstand (hh:mm)" value=${p.mehrarbeitskontoStart} onChange=${(v) => set({ mehrarbeitskontoStart: v })} />
      <//>

      <${LinesEditor} title="Weitere Beträge pro Monat (Durchschnitt)" lines=${p.extras} withFree onChange=${(extras) => set({ extras })}
        footer="z. B. Mehrarbeit, Bereitschaft. Lässt sich in jedem Monat anpassen." />
      <${LinesEditor} title="Einmalzahlungen" lines=${p.oneTime} withMonth onChange=${(oneTime) => set({ oneTime })} footer="z. B. Jahressonderzahlung, Urlaubsgeld – jedes Jahr im gewählten Monat." />

      <${Section} header="Steuer">
        <${Select} label="Steuerklasse" value=${String(p.steuer.stkl)} onChange=${(v) => sub('steuer', { stkl: Number(v) })} options=${[1, 2, 3, 4, 5, 6].map((n) => ({ value: String(n), label: String(n) }))} />
        <${AmountInput} label="Kinderfreibeträge" value=${p.steuer.zkf} onChange=${(v) => sub('steuer', { zkf: num(v) })} />
        <${Toggle} label="Kirchensteuer" checked=${p.steuer.kirche} onChange=${(v) => sub('steuer', { kirche: v })} />
      <//>

      <${Section} header="Sozialversicherung">
        <${Toggle} label="Freiwillig gesetzlich versichert" checked=${p.sv.freiwillig} onChange=${(v) => sub('sv', { freiwillig: v })} />
        <${AmountInput} label="KV-Zusatzbeitrag %" value=${p.sv.kvz} onChange=${(v) => sub('sv', { kvz: num(v) })} />
        <${AmountInput} label="Kinder unter 25 (Pflege)" value=${p.sv.pvKinder} onChange=${(v) => sub('sv', { pvKinder: num(v) })} />
        <${Toggle} label="Kinderlos (Pflege-Zuschlag)" checked=${p.sv.kinderlos} onChange=${(v) => sub('sv', { kinderlos: v })} />
      <//>

      <${LinesEditor} title="Abzüge vom Netto" lines=${p.abzuege} onChange=${(abzuege) => set({ abzuege })} footer="z. B. vermögenswirksame Leistungen, die direkt an die Bausparkasse gehen." />

      <${Section} footer="Sicherung des Profils als Datei, z. B. für ein zweites Gerät.">
        <${Row} onClick=${exportProfile} chevron=${false}><span class="grow link-text">Profil als Datei sichern</span><//>
        <${ImportButton} label="Profil aus Datei laden (ersetzt das ganze Profil)" onLoaded=${() => close(true)} />
      <//>
    <//>`;
}

/** Kurzinfo für die Übersicht */
export function salarySummary() {
  const profile = salaryProfile();
  if (!profile || !profileComplete(profile)) return null;
  const r = calcMonth(monthKey(today()), profile, monthOverrides(monthKey(today())));
  return { amount: round2(r.auszahlung), date: r.payday };
}
