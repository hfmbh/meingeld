// Umbuchung mit dem Gehalt: Vorschlag, wie viel am Gehaltstag aufs Ausgabenkonto überwiesen werden muss.
// Einstellung 'coverTransfer': { accountId (Zielkonto), buffer (Puffer €), roundTo (aufrunden auf €) }

import { html } from '../lib.js';
import { AmountInput, Labeled, Page, Row, Section, Segmented, Select } from '../components.js';
import { toast } from '../ui.js';
import { coverPlan } from '../logic/cover.js';
import { dueDates } from '../logic/plan.js';
import { budgetItems, occurrences } from '../logic/forecast.js';
import { accountById, balance, contractAccountId, isOpen, contractActive, markPaidRecurring, paymentBase, deleteTransaction, setSetting, setting, state } from '../store.js';
import { addDays, addMonths, daysBetween, euro, fmtDate, monthKey, startOfMonth, sum, today } from '../util.js';
import { budgetInput, forecastInput, salaryStarts } from './forecast.js';
import { monthPlan } from './planned.js';

export const coverSettings = () => {
  const s = setting('coverTransfer', null);
  return s && s.accountId && accountById(s.accountId) ? { buffer: 0, roundTo: 10, ...s } : null;
};

const ibanOf = (a) => (a?.iban || '').replace(/\s/g, '').toUpperCase();
const words = (a) => `${a?.name || ''} ${a?.bank || ''}`.toLowerCase().split(/[^a-zäöüß0-9]+/).filter((w) => w.length >= 2 && !['konto', 'girokonto', 'bank', 'das', 'die', 'der'].includes(w));

/** Gehört eine erkannte Zahlungsreihe / ein Umsatz zur Umbuchung zwischen Gehalts- und Zielkonto? */
export function isCoverFlow(item, other) {
  const iban = ibanOf(other);
  if (iban && (item.counterpartyIban || '').replace(/\s/g, '').toUpperCase() === iban) return true;
  const text = `${item.counterparty || item.name || ''} ${item.purpose || ''}`.toLowerCase();
  const w = words(other);
  return item.category === 'umbuchung' && w.length > 0 && w.every((x) => text.includes(x));
}

/** Gehaltskonto(en) und Zielkonto, wenn die Umbuchung eingeschaltet ist */
export function coverAccounts() {
  const s = coverSettings();
  if (!s) return [];
  const ids = new Set(state.contracts.filter((c) => c.category === 'gehalt' && contractActive(c)).map(contractAccountId).filter(Boolean));
  return [accountById(s.accountId), ...[...ids].map(accountById)].filter(Boolean);
}

/** Gehaltstermine aus Gehalts-Verträgen (Gehaltsrechner oder selbst angelegt) */
function salaryDates(from, to) {
  const out = [];
  for (const c of state.contracts) {
    if (c.category !== 'gehalt' || !contractActive(c)) continue;
    const accountId = contractAccountId(c);
    // Schon eingegangene Gehälter (dem Vertrag zugeordnet oder Kategorie Gehalt auf dem Konto)
    const paid = state.transactions.filter((t) => !t.planned && t.amount > 0
      && (t.contractId === c.id || (t.accountId === accountId && t.category === 'gehalt')));
    for (const date of dueDates({
      anchor: paymentBase(c), intervalId: c.interval, from, to,
      startDate: c.startDate, endDate: c.endDate, schedule: c.schedule?.length ? c.schedule : null,
    })) {
      // Früher oder später eingegangen? Dann zählt der echte Tag
      const real = paid.find((t) => Math.abs(daysBetween(date, t.date)) <= 7);
      out.push({ date: real ? real.date : date, accountId, salary: real || null });
    }
  }
  return out.sort((a, b) => (a.date < b.date ? -1 : 1));
}

/** Schon erledigte Umbuchung rund um den Gehaltstag (echt gebucht oder abgehakt) */
function bookedCover(date, source, target, skip = new Set()) {
  const ids = [`${target.id}:plan-cover-${date}`, `${source?.id}:plan-cover-${date}`];
  const checked = state.transactions.find((t) => ids.includes(t.id));
  const near = (t) => daysBetween(date, t.date) >= -4 && daysBetween(date, t.date) <= 7;
  const real = state.transactions.find((t) => !t.planned && near(t) && !skip.has(t.id) && (
    (t.accountId === target.id && t.amount > 0 && (t.category === 'umbuchung' || isCoverFlow(t, source)))
    || (source && t.accountId === source.id && t.amount < 0 && isCoverFlow(t, target))));
  if (real) return { status: 'booked', tx: real, amount: Math.abs(real.amount) };
  if (checked) return { status: 'checked', tx: checked, amount: Math.abs(checked.amount) };
  return null;
}

/** Überschuss: Stand des Gehaltskontos direkt vor dem Gehaltseingang (abgerundet) */
function surplusBefore(date, source, target, salary, now, roundTo) {
  let raw;
  if (date <= now) {
    // Ohne das Gehalt selbst, ohne Umbuchungen ans Ausgabenkonto an dem Tag und ohne alles danach
    const after = (t) => t.date > date || t.id === salary?.id || isOpen(t, now)
      || (t.date === date && ((t.category === 'gehalt' && t.amount > 0) || /:plan-(cover|surplus)-/.test(t.id) || (t.amount < 0 && isCoverFlow(t, target))));
    raw = balance(source) - sum(state.transactions.filter((t) => t.accountId === source.id && after(t)).map((t) => t.amount));
  } else {
    const input = forecastInput(now, source.id, { cover: false });
    raw = balance(source) + sum(occurrences(input.series, addDays(now, 1), addDays(date, -1)).map((o) => o.amount));
  }
  const step = roundTo > 0 ? roundTo : 1;
  return Math.max(0, Math.floor(raw / step + 1e-9) * step);
}

/** Schon erledigte Überschuss-Umbuchung (abgehakt oder echt gebucht, Betrag passt) */
function bookedSurplus(date, amount, source, target) {
  const ids = [`${target.id}:plan-surplus-${date}`, `${source.id}:plan-surplus-${date}`];
  const checked = state.transactions.find((t) => ids.includes(t.id));
  if (checked) return { status: 'checked', tx: checked, amount: Math.abs(checked.amount) };
  if (!(amount > 0)) return null;
  const near = (t) => daysBetween(date, t.date) >= -4 && daysBetween(date, t.date) <= 7;
  const fits = (t) => Math.abs(Math.abs(t.amount) - amount) <= Math.max(1, amount * 0.02);
  const real = state.transactions.find((t) => !t.planned && near(t) && fits(t) && (
    (t.accountId === target.id && t.amount > 0 && (t.category === 'umbuchung' || isCoverFlow(t, source)))
    || (t.accountId === source.id && t.amount < 0 && isCoverFlow(t, target))));
  return real ? { status: 'booked', tx: real, amount: Math.abs(real.amount) } : null;
}

let cache = { key: null, value: [] };

/** Vorschläge für alle Gehaltstage von vor ~10 Tagen bis ca. 2 Monate voraus */
export function coverTransfers(now = today()) {
  const s = coverSettings();
  if (!s) return [];
  const key = `${now}|${state.transactions.length}|${state.contracts.length}|${state.budgets.length}|${JSON.stringify(s)}|${state.accounts.map(balance).join(',')}`;
  if (cache.key === key) return cache.value;
  const target = accountById(s.accountId);
  const horizon = addDays(startOfMonth(addMonths(now, 3)), -1);
  const dates = salaryDates(addDays(now, -10), addDays(horizon, 45)).filter((d) => d.accountId !== target.id);
  const paydays = [];
  for (let i = 0; i < dates.length; i++) {
    const d = dates[i];
    if (d.date > horizon) break;
    if (paydays.some((p) => p.date === d.date)) continue;
    const end = dates.find((x) => x.date > d.date)?.date || addMonths(d.date, 1);
    const source = accountById(d.accountId);
    // Überschuss nur für den nächsten (bzw. gerade gewesenen) Gehaltstag – danach hängt er von den Umbuchungen davor ab
    const surplus = source && !paydays.length ? surplusBefore(d.date, source, target, d.salary, now, Number(s.roundTo) || 1) : null;
    const surplusDone = surplus !== null ? bookedSurplus(d.date, surplus, source, target) : null;
    const done = bookedCover(d.date, source, target, new Set(surplusDone?.tx ? [surplusDone.tx.id] : []));
    // Vergangener Gehaltstag ohne Umbuchung nur, solange er höchstens 10 Tage her ist
    paydays.push({ date: d.date, end, booked: done?.amount || 0, done, source, surplus, surplusDone });
  }
  // Erwartete Bewegungen auf dem Zielkonto (ohne Umbuchungen vom Gehaltskonto)
  const input = forecastInput(now, target.id, { cover: false });
  const sources = paydays.map((p) => p.source).filter(Boolean);
  const series = input.series.filter((x) => !sources.some((src) => isCoverFlow({ ...x, counterparty: x.name }, src)));
  const last = paydays.length ? paydays[paydays.length - 1].end : now;
  const budget = budgetInput(now, target.id);
  // Fällige, aber noch nicht gebuchte Abbuchungen seit dem letzten Import (z. B. am 1. abgebucht, Umsätze noch nicht geladen):
  // stecken noch nicht im Kontostand, gehen aber noch ab
  const lastImport = state.transactions.filter((t) => t.accountId === target.id && !t.planned).reduce((m, t) => (t.date > m ? t.date : m), '');
  const pending = !lastImport ? [] : [monthKey(addMonths(now, -1)), monthKey(now)]
    .flatMap((k) => monthPlan(k, target.id, { cover: false }))
    .filter((i) => i.status === 'overdue' && i.amount < 0 && i.date >= lastImport && i.date < now)
    .map((i) => ({ date: now, amount: i.amount, name: `${i.name} (fällig ${fmtDate(i.date).slice(0, 6)}, noch nicht gebucht)`, pending: true }));
  const payments = [...pending, ...occurrences(series, now, last)];
  const budgetFlows = budgetItems({ remaining: budget.remaining, limit: budget.limit, now, to: last, starts: salaryStarts() });
  const flows = [...payments, ...budgetFlows];
  const plan = coverPlan({ balance: balance(target), flows, now, paydays, buffer: Number(s.buffer) || 0, roundTo: Number(s.roundTo) || 1 });
  const value = plan.map((r, i) => {
    const p = paydays[i];
    const start = p.date > now ? p.date : now;
    const inPeriod = (o) => o.date >= start && o.date < p.end;
    return {
      ...r, end: p.end, source: p.source, target, done: p.done, balanceNow: balance(target), lastImport, pendingSum: pending.reduce((a, o) => a + o.amount, 0),
      payments: payments.filter(inPeriod), budgets: budgetFlows.filter(inPeriod).reduce((a, o) => a + o.amount, 0),
      status: p.done ? p.done.status : r.date < now ? 'overdue' : 'open',
      surplus: p.surplusDone ? p.surplusDone.amount : p.surplus, surplusDone: p.surplusDone,
      surplusStatus: p.surplusDone ? p.surplusDone.status : r.date < now ? 'overdue' : 'open',
    };
  }).filter((r) => r.amount > 0 || r.done || r.date >= now || r.surplus > 0);
  cache = { key, value };
  return value;
}

/** Vorschlag zu einem Gehaltstag (für die Gehaltsseite) */
export const coverFor = (date) => coverTransfers().find((c) => c.date === date) || null;

/** Einträge für den Zahlungsplan eines Monats: je beteiligtem Konto in der Auswahl eine Zeile */
export function coverPlanItems(key, accountIds) {
  const out = [];
  for (const c of coverTransfers()) {
    if (monthKey(c.date) !== key) continue;
    const sides = [];
    if (c.source && accountIds.has(c.source.id)) sides.push({ accountId: c.source.id, amount: -c.amount, name: `Umbuchung an ${c.target.name}` });
    if (accountIds.has(c.target.id)) sides.push({ accountId: c.target.id, amount: c.amount, name: `Umbuchung von ${c.source?.name || 'Gehaltskonto'}` });
    for (const side of sides) {
      const payment = c.done ? state.transactions.find((t) => t.id === `${side.accountId}:plan-cover-${c.date}`) || (c.done.tx.accountId === side.accountId ? c.done.tx : null) : null;
      out.push({
        kind: 'cover', cover: c, name: side.name, category: 'umbuchung', href: '#/umbuchung', interval: 'monthly',
        date: c.date, payment: c.done ? payment || c.done.tx : null, amount: c.done ? Math.sign(side.amount) * c.done.amount : side.amount,
        status: c.status, accountId: side.accountId,
      });
    }
    // Überschuss vom Gehaltskonto (Stand vor dem Gehalt)
    if (c.source && c.surplus > 0) {
      const ss = [];
      if (accountIds.has(c.source.id)) ss.push({ accountId: c.source.id, sign: -1, name: `Überschuss an ${c.target.name}` });
      if (accountIds.has(c.target.id)) ss.push({ accountId: c.target.id, sign: 1, name: `Überschuss von ${c.source.name}` });
      for (const side of ss) {
        const payment = c.surplusDone ? state.transactions.find((t) => t.id === `${side.accountId}:plan-surplus-${c.date}`) || c.surplusDone.tx : null;
        out.push({
          kind: 'surplus', cover: c, name: side.name, category: 'umbuchung', href: '#/umbuchung', interval: 'monthly',
          date: c.date, payment, amount: side.sign * c.surplus, status: c.surplusStatus, accountId: side.accountId,
        });
      }
    }
  }
  return out;
}

/** Überschuss abhaken: auf beiden Konten eintragen; nochmal tippen entfernt beide */
export function toggleSurplus(c) {
  const ids = [`${c.source.id}:plan-surplus-${c.date}`, `${c.target.id}:plan-surplus-${c.date}`];
  const existing = state.transactions.filter((t) => ids.includes(t.id));
  if (existing.length) { existing.forEach((t) => deleteTransaction(t)); return false; }
  const base = { key: 'surplus', category: 'umbuchung', purpose: 'Überschuss vor dem Gehalt' };
  markPaidRecurring({ ...base, counterparty: c.target.name, counterpartyIban: c.target.iban }, c.date, c.source.id, -c.surplus);
  markPaidRecurring({ ...base, counterparty: c.source.name, counterpartyIban: c.source.iban }, c.date, c.target.id, c.surplus);
  return true;
}

/** Abhaken: auf beiden Konten als geplante Umbuchung eintragen; nochmal tippen entfernt beide */
export function toggleCover(c) {
  const ids = [c.source && `${c.source.id}:plan-cover-${c.date}`, `${c.target.id}:plan-cover-${c.date}`].filter(Boolean);
  const existing = state.transactions.filter((t) => ids.includes(t.id));
  if (existing.length) { existing.forEach((t) => deleteTransaction(t)); return false; }
  const base = { key: 'cover', category: 'umbuchung', purpose: 'Umbuchung mit dem Gehalt' };
  if (c.source) markPaidRecurring({ ...base, counterparty: c.target.name, counterpartyIban: c.target.iban }, c.date, c.source.id, -c.amount);
  markPaidRecurring({ ...base, counterparty: c.source?.name || 'Gehaltskonto', counterpartyIban: c.source?.iban }, c.date, c.target.id, c.amount);
  return true;
}

/** Reihen für die Vorschau eines einzelnen Kontos (Gehalts- oder Zielkonto) */
export function coverSeries(accountId) {
  if (!accountId) return [];
  const open = coverTransfers().filter((c) => !c.done && c.amount > 0 && c.date >= today());
  const out = [];
  const add = (sign, name, list) => list.length && out.push({
    key: `cover:${accountId}`, name, amount: sign, interval: 'monthly', next: list[0].date,
    schedule: list.map((c) => ({ date: c.date, payment: c.amount })), category: 'umbuchung', source: 'cover',
  });
  add(-1, `Umbuchung an ${coverSettings()?.accountId && accountById(coverSettings().accountId).name}`, open.filter((c) => c.source?.id === accountId));
  add(1, 'Umbuchung vom Gehaltskonto', open.filter((c) => c.target.id === accountId));
  const surplus = coverTransfers().filter((c) => !c.surplusDone && c.surplus > 0 && c.date >= today() && c.source);
  const addS = (sign, name, list) => list.length && out.push({
    key: `surplus:${accountId}`, name, amount: sign, interval: 'monthly', next: list[0].date,
    schedule: list.map((c) => ({ date: c.date, payment: c.surplus })), category: 'umbuchung', source: 'cover',
  });
  addS(-1, 'Überschuss an das Ausgabenkonto', surplus.filter((c) => c.source.id === accountId));
  addS(1, 'Überschuss vom Gehaltskonto', surplus.filter((c) => c.target.id === accountId));
  return out;
}

// ---------- Ansicht ----------

export function CoverPage() {
  const s = coverSettings();
  const raw = setting('coverTransfer', null) || {};
  const set = (patch) => setSetting('coverTransfer', { buffer: 0, roundTo: 10, ...raw, ...patch });
  const salaryAccounts = new Set(state.contracts.filter((c) => c.category === 'gehalt' && contractActive(c)).map(contractAccountId).filter(Boolean));
  const options = state.accounts.filter((a) => !salaryAccounts.has(a.id)).map((a) => ({ value: a.id, label: a.name }));
  const list = coverTransfers();
  const noSalary = !salaryAccounts.size;
  return html`
    <${Page} title="Umbuchung mit dem Gehalt" backTo="gehalt" backLabel="Gehalt">
      <${Section} footer="Die App rechnet am Gehaltstag aus, wie viel aufs Ausgabenkonto muss, damit dort alle Abbuchungen bis zum nächsten Gehalt gedeckt sind – mit dem heutigen Kontostand, Verträgen, Daueraufträgen, regelmäßigen Lastschriften und Budgets dieses Kontos. Der Vorschlag steht am Gehaltstag im Zahlungsplan und in den Umsätzen.">
        <${Select} label="Ausgabenkonto" value=${raw.accountId || ''} allowNone noneLabel="Aus" options=${options}
          onChange=${(v) => set({ accountId: v })} />
        ${s && html`
          <${AmountInput} label="Puffer (bleibt mindestens drauf)" value=${Number(raw.buffer) || 0} onChange=${(v) => set({ buffer: Math.max(0, v || 0) })} />
          <div class="row field"><span class="label">Aufrunden auf</span>
            <${Segmented} value=${Number(raw.roundTo) || 10} onChange=${(v) => set({ roundTo: v })}
              options=${[1, 10, 50, 100].map((v) => ({ value: v, label: `${v} €` }))} /></div>`}
      <//>
      ${noSalary && html`<${Section}><div class="row muted">Noch kein Gehalt hinterlegt. Im Gehaltsrechner „Ins Konto übertragen“ tippen oder einen Vertrag mit der Kategorie Gehalt anlegen.</div><//>`}
      ${s && !noSalary && !list.length && html`<${Section}><div class="row muted">Kein Gehaltstag in den nächsten Wochen.</div><//>`}
      ${s && list.length > 0 && html`
        <${Section} footer=${list[0].pendingSum < 0 ? 'Fällige Abbuchungen, die noch nicht importiert sind, rechnet die App zusätzlich ab. Für einen genauen Vorschlag die Umsätze des Kontos aktuell halten.' : null}>
          <${Labeled} label=${`Stand ${list[0].target.name} in der App`} value=${euro(list[0].balanceNow)} />
          ${list[0].lastImport && html`<${Labeled} label="Letzter Umsatz" value=${fmtDate(list[0].lastImport)} />`}
          ${list[0].pendingSum < 0 && html`<${Labeled} label="Fällig, noch nicht gebucht" value=${euro(list[0].pendingSum)} />`}
        <//>`}
      ${s && list.map((c) => html`
        <${Section} header=${`Gehalt am ${fmtDate(c.date)}`}>
          <div class="row"><b class="grow">${c.done ? (c.status === 'booked' ? 'Überwiesen' : 'Abgehakt') : 'Überweisen'} an ${c.target.name}</b>
            <b class="num">${euro(c.amount)}</b></div>
          ${c.source && html`<${Labeled} label="Von" value=${c.source.name} />`}
          ${!c.done && html`
            <${Labeled} label="Abbuchungen bis ${fmtDate(addDays(c.end, -1))}" value=${euro(sum(c.payments.filter((o) => o.amount < 0).map((o) => o.amount)))} />
            ${c.budgets < 0 && html`<${Labeled} label="Budgets" value=${euro(c.budgets)} />`}
            <${Labeled} label="Tiefster Stand ohne Umbuchung" value=${html`<span class=${c.lowest < 0 ? 'negative' : ''}>${euro(c.lowest)}</span>`} />
            ${c.payments.map((o) => html`<div class="row small"><span class="muted">${fmtDate(o.date).slice(0, 6)}</span><span class="grow ellipsis">${o.name}</span><span class=${`num ${o.amount > 0 ? 'positive' : ''}`}>${euro(o.amount)}</span></div>`)}
            ${c.amount > 0 && html`<${Row} onClick=${() => { toggleCover(c); toast('Umbuchung abgehakt'); }} chevron=${false}><span class="grow link-text">Als erledigt abhaken</span><//>`}`}
          ${c.status === 'checked' && html`<${Row} onClick=${() => { toggleCover(c); toast('Haken entfernt'); }} chevron=${false}><span class="grow link-text">Haken entfernen</span><//>`}
          ${c.source && c.surplus !== null && html`
            <div class="row"><b class="grow">${c.surplusDone ? (c.surplusStatus === 'booked' ? 'Überschuss überwiesen' : 'Überschuss abgehakt') : 'Zusätzlich: Überschuss'} an ${c.target.name}</b><b class="num">${euro(c.surplus)}</b></div>
            ${!c.surplusDone && html`<div class="row muted small">${c.date > today() ? `Erwarteter Stand ${c.source.name} am Tag vor dem Gehalt` : `Stand ${c.source.name} vor dem Gehaltseingang`}, abgerundet – was vom letzten Gehalt übrig ist.</div>`}
            ${c.surplus > 0 && (!c.surplusDone || c.surplusStatus === 'checked') && html`<${Row} onClick=${() => toast(toggleSurplus(c) ? 'Überschuss abgehakt' : 'Haken entfernt')} chevron=${false}><span class="grow link-text">${c.surplusDone ? 'Haken entfernen' : 'Überschuss als erledigt abhaken'}</span><//>`}`}
        <//>`)}
    <//>`;
}
