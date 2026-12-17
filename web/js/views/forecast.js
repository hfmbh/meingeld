// Vorschau: kommende Zahlungen und voraussichtlicher Kontostand

import { html, useState } from '../lib.js';
import { AmountInput, CategoryIcon, CountUp, Labeled, Page, Row, Section, Segmented } from '../components.js';
import { category, interval } from '../logic/categories.js';
import { detect } from '../logic/detector.js';
import { budgetItems, detectIncome, forecast, occurrences, periodAt } from '../logic/forecast.js';
import { dueDates } from '../logic/plan.js';
import { balance, balanceToday, contractActive, isIncluded, nextPayment, paymentBase, setSetting, setting, state } from '../store.js';
import { link } from '../ui.js';
import { coverAccounts, coverSeries, isCoverFlow } from './cover.js';
import { monthPlan } from './planned.js';
import { AccountSwitch, contractInSelection, inSelection, selectedAccountId, selectedAccounts } from './account-filter.js';
import { addDays, addMonths, daysBetween, euro, fmtDate, fmtDateLong, fmtDay, fmtMonth, monthKey, startOfMonth, sum, today } from '../util.js';

const endOfMonth = (iso, plus = 0) => addDays(startOfMonth(addMonths(startOfMonth(iso), plus + 1)), -1);

/** Zahlungsreihen aus Verträgen und erkannten wiederkehrenden Zahlungen */
export function forecastInput(now = today(), accountId = selectedAccountId(), { cover = true } = {}) {
  const transactions = state.transactions.filter((t) => inSelection(t, accountId));
  const series = [];
  for (const c of state.contracts.filter((c) => contractActive(c) && contractInSelection(c, accountId))) {
    if (!c.amount && !c.schedule?.length) continue;
    const income = !!category(c.category).income;
    series.push({
      key: `c:${c.id}`, name: c.name, amount: income ? Math.abs(c.amount) : -Math.abs(c.amount), interval: c.interval,
      next: nextPayment(c), endDate: c.endDate || null, schedule: c.schedule?.length ? c.schedule : null,
      category: c.category, contractId: c.id, source: 'contract',
    });
  }
  // Noch nicht als Vertrag angelegt, aber regelmäßig
  const free = transactions.filter((t) => !t.contractId);
  const expenses = detect(free, now);
  const incomes = detectIncome(free, now);
  // Daueraufträge auf eigene Konten in der App sind nur Umbuchungen (heben sich im Gesamtsaldo auf)
  const ownIbans = new Set(selectedAccounts(accountId).filter((a) => a.iban).map((a) => a.iban.replace(/\s/g, '').toUpperCase()));
  // Umbuchung mit dem Gehalt (z. B. aufs Ausgabenkonto) kommt als eigener Vorschlag dazu
  const coverPair = cover ? coverAccounts() : [];
  const isCover = (d) => coverPair.some((a) => a && isCoverFlow(d, a));
  for (const d of expenses) {
    if (d.counterpartyIban && ownIbans.has(d.counterpartyIban.toUpperCase())) continue;
    if (isCover(d)) continue;
    series.push({ key: `d:${d.key}`, name: d.name, amount: -d.lastAmount, interval: d.interval, next: d.nextDate, category: d.category, source: d.standingOrder ? 'standingOrder' : 'detected' });
  }
  for (const d of incomes) if (!isCover(d)) series.push({ key: `i:${d.key}`, name: d.name, amount: d.lastAmount, interval: d.interval, next: d.nextDate, category: d.category || 'sonstigeEinnahmen', source: 'detected' });
  if (cover && accountId) series.push(...coverSeries(accountId));
  const total = sum(selectedAccounts(accountId).map(balance));
  return { series, balance: total };
}

/**
 * Budgets der Auswahl: Budgets mit Konto zählen nur bei diesem Konto (und bei „Alle“),
 * Budgets ohne Konto nur bei „Alle“. `remaining` = was diesen Monat noch übrig ist.
 */
export function budgetsInSelection(accountId = selectedAccountId()) {
  // Budget eines gelöschten Kontos gilt wie „Alle Konten“
  const own = (b) => (b.accountId && state.accounts.some((a) => a.id === b.accountId) ? b.accountId : null);
  if (accountId) return state.budgets.filter((b) => own(b) === accountId);
  return state.budgets.filter((b) => !own(b) || selectedAccounts(null).some((a) => a.id === b.accountId));
}

// ---------- Budget-Zeitraum: von Gehalt bis Gehalt ----------

let startsCache = { key: null, value: [] };

/** Gehaltstage (tatsächlicher Eingang, sonst geplanter Termin) – Grundlage der Budget-Zeiträume */
export function salaryStarts() {
  const key = `${today()}|${state.transactions.length}|${state.contracts.length}|${state.contracts.map((c) => c.schedule?.length || 0).join(',')}`;
  if (startsCache.key === key) return startsCache.value;
  const from = addMonths(today(), -24);
  const to = addMonths(today(), 15);
  const dates = new Set();
  const salaries = state.contracts.filter((c) => c.category === 'gehalt');
  for (const c of salaries) {
    const paid = state.transactions.filter((t) => t.contractId === c.id && t.amount > 0);
    for (const d of dueDates({ anchor: paymentBase(c), intervalId: c.interval, from, to, startDate: c.startDate, endDate: c.endDate, schedule: c.schedule?.length ? c.schedule : null })) {
      // Gehalt früher oder später eingegangen? Dann beginnt der Zeitraum mit dem echten Eingang
      const real = paid.find((t) => Math.abs(daysBetween(d, t.date)) <= 7);
      dates.add(real ? real.date : d);
    }
  }
  // Ohne Gehaltsvertrag: gebuchte Gehälter (Kategorie Gehalt), höchstens einer pro Monat
  if (!dates.size) {
    const byMonth = new Map();
    for (const t of state.transactions) if (t.category === 'gehalt' && t.amount > 0 && !t.planned) {
      const k = t.date.slice(0, 7);
      if (!byMonth.has(k) || t.amount > byMonth.get(k).amount) byMonth.set(k, t);
    }
    for (const t of byMonth.values()) dates.add(t.date);
  }
  const value = [...dates].sort();
  startsCache = { key, value };
  return value;
}

/** Budget-Zeitraum, in dem ein Datum liegt: { from, to } */
export const budgetPeriod = (date = today()) => periodAt(date, salaryStarts());
export const shiftPeriod = (p, dir) => budgetPeriod(dir > 0 ? addDays(p.to, 1) : addDays(p.from, -1));

export function budgetInput(now = today(), accountId = selectedAccountId()) {
  const list = budgetsInSelection(accountId);
  const period = budgetPeriod(now);
  const rows = list.map((b) => ({ ...b, spent: budgetSpent(b, period), left: 0 }));
  for (const r of rows) r.left = Math.max(0, r.limit - r.spent);
  return { list: rows, remaining: sum(rows.map((r) => r.left)), limit: sum(rows.map((r) => r.limit)), period };
}

/** Ausgaben eines Budgets in einem Zeitraum { from, to } */
export function budgetSpent(b, period) {
  return -sum(state.transactions.filter((t) => isIncluded(t) && t.category === b.category && t.amount < 0 && t.date >= period.from && t.date <= period.to
    && (b.accountId && state.accounts.some((a) => a.id === b.accountId) ? t.accountId === b.accountId : inSelection(t, null))).map((t) => t.amount));
}

export function computeForecast(to, now = today()) {
  const input = forecastInput(now);
  const budget = budgetInput(now);
  // Überfällige, noch nicht gebuchte oder abgehakte Zahlungen gehen noch ab (ab morgen)
  const overdue = [monthKey(addMonths(now, -1)), monthKey(now)].flatMap((k) => monthPlan(k, selectedAccountId()))
    .filter((i) => i.status === 'overdue' && i.kind !== 'cover' && !i.payment)
    .map((i) => ({ date: addDays(now, 1), amount: i.amount, name: `${i.name} (überfällig)`, category: i.category, source: 'overdue' }));
  const extra = [...overdue, ...budgetItems({ remaining: budget.remaining, limit: budget.limit, now, to, starts: salaryStarts() })];
  return { ...forecast({ balance: input.balance, series: input.series, now, to, extra }), input, budget, now, to };
}

// ---------- Diagramm ----------

const W = 340;
const H = 150;
const PAD = { top: 16, right: 8, bottom: 30, left: 8 };

function BalanceChart({ points, limit }) {
  const [active, setActive] = useState(null);
  if (points.length < 2) return null;
  const values = points.map((p) => p.balance);
  const vMin = Math.min(...values);
  const vMax = Math.max(...values);
  // Grenzlinie nur zeigen, wenn der Verlauf in ihre Nähe kommt – sonst wird das Diagramm flach
  const showLimit = vMin - limit <= Math.max(vMax - vMin, Math.abs(vMax) * 0.1);
  let lo = showLimit ? Math.min(vMin, limit) : vMin;
  let hi = showLimit ? Math.max(vMax, limit) : vMax;
  if (hi - lo < 1) { hi += 50; lo -= 50; }
  const span = hi - lo;
  lo -= span * 0.08;
  hi += span * 0.08;
  const x = (i) => PAD.left + (i / (points.length - 1)) * (W - PAD.left - PAD.right);
  const y = (v) => PAD.top + (1 - (v - lo) / (hi - lo)) * (H - PAD.top - PAD.bottom);
  // Treppenverlauf: Zahlungen wirken am jeweiligen Tag
  const path = points.map((p, i) => (i === 0 ? `M${x(0)},${y(p.balance)}` : `H${x(i)}V${y(p.balance)}`)).join('');
  const idx = active ?? points.length - 1;
  const point = points[idx];
  const minIdx = values.indexOf(Math.min(...values));
  const onMove = (e) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const rel = ((e.clientX - rect.left) / rect.width) * W;
    const i = Math.round(((rel - PAD.left) / (W - PAD.left - PAD.right)) * (points.length - 1));
    setActive(Math.max(0, Math.min(points.length - 1, i)));
  };
  const mid = Math.floor((points.length - 1) / 2);
  return html`
    <div class="row stack chart-block">
      <div class="chart-readout">
        <span class="muted small">${active === null ? 'Erwartet am' : ''} ${fmtDay(point.date)}</span>
        <b class=${point.balance < limit ? 'negative' : ''}>${euro(point.balance)}</b>
      </div>
      <svg class="balance-chart" viewBox=${`0 0 ${W} ${H}`} role="img"
        aria-label=${`Voraussichtlicher Kontostand von ${fmtDate(points[0].date)} bis ${fmtDate(points[points.length - 1].date)}, tiefster Stand ${euro(values[minIdx])}`}
        onPointerMove=${onMove} onPointerDown=${onMove} onPointerLeave=${() => setActive(null)}>
        <line class="grid" x1=${PAD.left} x2=${W - PAD.right} y1=${y(vMax)} y2=${y(vMax)} />
        <line class="grid" x1=${PAD.left} x2=${W - PAD.right} y1=${y(vMin)} y2=${y(vMin)} />
        ${vMax - vMin >= 1 && html`<text class="axis" x=${PAD.left} y=${y(vMin) + 12}>${euro(vMin)}</text>`}
        ${showLimit && html`
          <line class=${limit === 0 ? 'zero' : 'limit'} x1=${PAD.left} x2=${W - PAD.right} y1=${y(limit)} y2=${y(limit)} />
          <text class="axis" x=${W - PAD.right} y=${y(limit) - 4} text-anchor="end">${limit === 0 ? '0 €' : `Warngrenze ${euro(limit)}`}</text>`}
        <text class="axis" x=${PAD.left} y=${PAD.top - 2}>${euro(vMax)}</text>
        <defs>
          <linearGradient id="bc-stroke" x1="0" x2="1" y1="0" y2="0"><stop offset="0" stop-color="var(--accent-1)" /><stop offset="1" stop-color="var(--accent-2)" /></linearGradient>
          <linearGradient id="bc-fill" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="var(--accent-1)" stop-opacity="0.35" /><stop offset="1" stop-color="var(--accent-1)" stop-opacity="0" /></linearGradient>
        </defs>
        <path class="area" key=${`a${points.length}`} d=${`${path}V${H - PAD.bottom}H${x(0)}Z`} />
        <path class="line" key=${`l${points.length}`} pathLength="1" d=${path} />
        <circle class="min-dot" cx=${x(minIdx)} cy=${y(values[minIdx])} r="4" />
        <line class="crosshair" x1=${x(idx)} x2=${x(idx)} y1=${PAD.top} y2=${H - PAD.bottom} />
        <circle class="dot" cx=${x(idx)} cy=${y(point.balance)} r="5" />
        <text class="axis" x=${PAD.left} y=${H - 6}>${fmtDate(points[0].date).slice(0, 6)}</text>
        <text class="axis" x=${x(mid)} y=${H - 6} text-anchor="middle">${fmtDate(points[mid].date).slice(0, 6)}</text>
        <text class="axis" x=${W - PAD.right} y=${H - 6} text-anchor="end">${fmtDate(points[points.length - 1].date).slice(0, 6)}</text>
      </svg>
      <span class="muted small">Tippen oder darüberfahren zeigt den Stand an jedem Tag. Punkt = tiefster Stand.</span>
    </div>`;
}

// ---------- Listen ----------

function PaymentRow({ o, showDate = true }) {
  const content = html`
    <${CategoryIcon} id=${o.category} size=${30} />
    <span class="grow ellipsis"><span>${o.name}</span>
      <span class="muted small">${showDate ? fmtDay(o.date) : ''}${o.source !== 'contract' ? `${showDate ? ' · ' : ''}${o.source === 'standingOrder' ? 'Dauerauftrag' : 'erkannt'}, ${interval(o.interval).name}` : ''}</span></span>
    <span class=${`num ${o.amount > 0 ? 'positive' : ''}`}>${euro(o.amount)}</span>`;
  return o.contractId ? html`<${Row} href=${link('vertrag', o.contractId)}>${content}<//>` : html`<div class="row">${content}</div>`;
}

const PERIODS = [
  { value: 'rest', label: 'Dieser Monat' },
  { value: 'next', label: 'Nächster Monat' },
  { value: 'three', label: '3 Monate' },
];

export function Forecast() {
  const [period, setPeriod] = useState('next');
  const now = today();
  const to = endOfMonth(now, period === 'rest' ? 0 : period === 'next' ? 1 : 3);
  const f = computeForecast(to, now);
  const limit = setting('forecastLimit', 0) || 0;
  const warn = f.min.balance < limit;

  // Liste: beim „nächsten Monat“ nur dessen Zahlungen, sonst alles bis zum Ende des Zeitraums
  const listFrom = period === 'next' ? startOfMonth(addMonths(startOfMonth(now), 1)) : now;
  const listed = f.items.filter((o) => o.date >= listFrom);
  const months = [...new Set(listed.map((o) => monthKey(o.date)))];

  // Seltene Zahlungen im kommenden Jahr
  const rare = occurrences(f.input.series.filter((s) => ['quarterly', 'halfYearly', 'yearly'].includes(s.interval) && s.amount < 0), now, addDays(now, 365));
  const rareTotal = -sum(rare.map((o) => o.amount));

  if (!state.accounts.length) {
    return html`<${Page} title="Vorschau" backTo="" backLabel="Übersicht"><${Section}><div class="row muted">Noch keine Konten</div><//><//>`;
  }

  return html`
    <${Page} title="Vorschau" backTo="" backLabel="Übersicht">
      <${AccountSwitch} />
      <${Section}><div class="row"><${Segmented} value=${period} onChange=${setPeriod} options=${PERIODS} /></div><//>

      ${warn && html`
        <${Section}>
          <div class="row"><span class="row-icon">⚠️</span>
            <span class="grow negative">Kontostand fällt voraussichtlich am ${fmtDateLong(f.min.date)} auf ${euro(f.min.balance)}${limit ? ` – unter deine Warngrenze von ${euro(limit)}` : ''}.</span></div>
        <//>`}

      <${Section} header="Kontostand">
        <${BalanceChart} points=${f.points} limit=${limit} />
      <//>

      <${Section} footer=${f.budget.list.length
        ? 'Berücksichtigt wiederkehrende Zahlungen (Verträge, Daueraufträge, regelmäßige Lastschriften und Eingänge) und deine Budgets: Was diesen Monat noch übrig ist, gilt bis Monatsende als ausgegeben, danach jeden Monat das volle Limit.'
        : 'Berücksichtigt nur wiederkehrende Zahlungen: Verträge, Daueraufträge und regelmäßige Lastschriften und Eingänge. Einkäufe und andere einmalige Ausgaben kommen noch dazu – lege Budgets an, damit sie eingerechnet werden.'}>
        <${Labeled} label="Kontostand heute" value=${euro(sum(selectedAccounts().map((a) => balanceToday(a))))} />
        <${Labeled} label="Regelmäßige Einnahmen" value=${html`<span class="positive">${euro(f.income)}</span>`} />
        <${Labeled} label="Wiederkehrende Ausgaben" value=${euro(f.fixed)} />
        ${f.budgets !== 0 && html`<${Labeled} label=${html`<a href="#/budgets" class="link-text">Budgets</a> <span class="muted small">(${euro(f.budget.remaining)} diesen Monat noch frei)</span>`} value=${euro(f.budgets)} />`}
        <${Labeled} label=${html`<b>Erwartet am ${fmtDate(f.to)}</b>`} value=${html`<b class=${f.end.balance < limit ? 'negative' : ''}>${euro(f.end.balance)}</b>`} />
        <${Labeled} label="Tiefster Stand" value=${html`<span class=${warn ? 'negative' : ''}>${euro(f.min.balance)}</span> <span class="muted small">am ${fmtDate(f.min.date)}</span>`} />
        ${f.nextIncome && f.freeUntilIncome !== null && html`
          <${Labeled} label=${`Frei bis ${f.nextIncome.category === 'gehalt' ? 'zum Gehalt' : f.nextIncome.name} (${fmtDate(f.nextIncome.date)})`} value=${html`<b class=${f.freeUntilIncome < limit ? 'negative' : 'positive'}>${euro(f.freeUntilIncome)}</b>`} />`}
      <//>

      ${!listed.length && html`<${Section}><div class="row muted">Keine festen Zahlungen in diesem Zeitraum erkannt. Lege Verträge an oder importiere mehr Umsätze.</div><//>`}
      ${months.map((m) => {
        const items = listed.filter((o) => monthKey(o.date) === m);
        const out = -sum(items.filter((o) => o.amount < 0).map((o) => o.amount));
        const inc = sum(items.filter((o) => o.amount > 0).map((o) => o.amount));
        return html`
          <${Section} header=${`${fmtMonth(m)} · Ausgaben ${euro(out)}${inc ? ` · Einnahmen ${euro(inc)}` : ''}`}>
            ${items.map((o) => html`<${PaymentRow} o=${o} />`)}
          <//>`;
      })}

      ${rare.length > 0 && html`
        <${Section} header="Seltene Zahlungen in den nächsten 12 Monaten"
          footer=${`Zusammen ${euro(rareTotal)} – wer dafür monatlich ${euro(rareTotal / 12)} zurücklegt, wird nicht überrascht.`}>
          ${rare.map((o) => html`<${PaymentRow} o=${o} />`)}
        <//>`}

      <${Section} header="Einstellungen" footer="Die Warngrenze markiert im Diagramm, ab wann es knapp wird (z. B. 0 € oder ein Puffer).">
        <${AmountInput} label="Warngrenze" value=${limit} onChange=${(v) => setSetting('forecastLimit', v ?? 0)} />
      <//>
    <//>`;
}

/** Übersicht oben: Kontostand heute und erwartet am Monatsende */
export function ForecastHero({ total, accounts }) {
  const now = today();
  const f = computeForecast(endOfMonth(now, 0), now);
  const limit = setting('forecastLimit', 0) || 0;
  const low = f.min.balance < limit;
  return html`
    <${Section}>
      <a class="row stack hero" href="#/vorschau">
        <span class="muted small">Kontostand heute · ${selectedAccountId() ? state.accounts.find((a) => a.id === selectedAccountId())?.name : `${accounts} ${accounts === 1 ? 'Konto' : 'Konten'}`}</span>
        <span class="big-number"><${CountUp} value=${total} /></span>
        <span class="hero-forecast">
          <span>Ende ${fmtMonth(monthKey(f.to)).split(' ')[0]} voraussichtlich <b class=${f.end.balance < limit ? 'negative' : ''}><${CountUp} value=${f.end.balance} /></b></span>
          ${low && html`<span class="negative small">⚠️ Tiefster Stand ${euro(f.min.balance)} am ${fmtDate(f.min.date)}</span>`}
          <span class="link-text small">Vorschau ansehen ›</span>
        </span>
      </a>
    <//>`;
}

/** Übersicht: die nächsten Zahlungen */
export function UpcomingPayments() {
  const now = today();
  const items = occurrences(forecastInput(now).series, now, addDays(now, 14)).slice(0, 5);
  return html`
    <${Section} header="Demnächst">
      ${items.map((o) => html`<${PaymentRow} o=${o} />`)}
      ${items.length === 0 && html`<div class="row muted small">Keine wiederkehrenden Zahlungen in den nächsten 14 Tagen</div>`}
      <${Row} href="#/vorschau"><span class="grow link-text">Alle kommenden Zahlungen</span><//>
    <//>`;
}
