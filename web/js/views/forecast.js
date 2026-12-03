// Vorschau: kommende Zahlungen und voraussichtlicher Kontostand

import { html, useState } from '../lib.js';
import { AmountInput, CategoryIcon, Labeled, Page, Row, Section, Segmented, Toggle } from '../components.js';
import { category, interval } from '../logic/categories.js';
import { detect } from '../logic/detector.js';
import { detectIncome, forecast, occurrences, variableDaily } from '../logic/forecast.js';
import { balance, contractActive, isIncluded, nextPayment, setSetting, setting, state } from '../store.js';
import { link } from '../ui.js';
import { addDays, addMonths, euro, fmtDate, fmtDateLong, fmtDay, fmtMonth, monthKey, startOfMonth, sum, today } from '../util.js';

const endOfMonth = (iso, plus = 0) => addDays(startOfMonth(addMonths(startOfMonth(iso), plus + 1)), -1);

/** Zahlungsreihen aus Verträgen und erkannten wiederkehrenden Zahlungen */
export function forecastInput(now = today()) {
  const transactions = state.transactions.filter(isIncluded);
  const series = [];
  for (const c of state.contracts.filter(contractActive)) {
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
  for (const d of expenses) series.push({ key: `d:${d.key}`, name: d.name, amount: -d.lastAmount, interval: d.interval, next: d.nextDate, category: d.category, source: 'detected' });
  for (const d of incomes) series.push({ key: `i:${d.key}`, name: d.name, amount: d.lastAmount, interval: d.interval, next: d.nextDate, category: d.category || 'sonstigeEinnahmen', source: 'detected' });
  const fixedIds = new Set([...expenses, ...incomes].flatMap((d) => d.paymentIds));
  const total = sum(state.accounts.filter((a) => a.included !== false).map(balance));
  return { series, balance: total, daily: variableDaily(transactions, fixedIds, now) };
}

export function computeForecast(to, now = today()) {
  const input = forecastInput(now);
  const useVariable = setting('forecastVariable', true) && input.daily !== null;
  return { ...forecast({ balance: input.balance, series: input.series, now, to, daily: useVariable ? input.daily : 0 }), input, useVariable, now, to };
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
        <text class="axis" x=${PAD.left} y=${y(vMin) + 12}>${euro(vMin)}</text>
        ${showLimit && html`
          <line class=${limit === 0 ? 'zero' : 'limit'} x1=${PAD.left} x2=${W - PAD.right} y1=${y(limit)} y2=${y(limit)} />
          <text class="axis" x=${W - PAD.right} y=${y(limit) - 4} text-anchor="end">${limit === 0 ? '0 €' : `Warngrenze ${euro(limit)}`}</text>`}
        <text class="axis" x=${PAD.left} y=${PAD.top - 2}>${euro(vMax)}</text>
        <path class="line" d=${path} />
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
      <span class="muted small">${showDate ? fmtDay(o.date) : ''}${o.source === 'detected' ? `${showDate ? ' · ' : ''}erkannt, ${interval(o.interval).name}` : ''}</span></span>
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
      <${Section}><div class="row"><${Segmented} value=${period} onChange=${setPeriod} options=${PERIODS} /></div><//>

      ${warn && html`
        <${Section}>
          <div class="row"><span class="row-icon">⚠️</span>
            <span class="grow negative">Kontostand fällt voraussichtlich am ${fmtDateLong(f.min.date)} auf ${euro(f.min.balance)}${limit ? ` – unter deine Warngrenze von ${euro(limit)}` : ''}.</span></div>
        <//>`}

      <${Section} header="Kontostand">
        <${BalanceChart} points=${f.points} limit=${limit} />
      <//>

      <${Section} footer=${f.useVariable
        ? `Sonstige Ausgaben: Durchschnitt der letzten 3 Monate ohne feste Zahlungen (${euro(f.input.daily)} pro Tag).`
        : 'Nur feste und regelmäßige Zahlungen – sonstige Ausgaben wie Einkäufe sind nicht eingerechnet.'}>
        <${Labeled} label="Kontostand heute" value=${euro(f.input.balance)} />
        <${Labeled} label="Regelmäßige Einnahmen" value=${html`<span class="positive">${euro(f.income)}</span>`} />
        <${Labeled} label="Feste Ausgaben" value=${euro(f.fixed)} />
        ${f.useVariable && html`<${Labeled} label="Sonstige Ausgaben (geschätzt)" value=${euro(f.variable)} />`}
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
        <${Toggle} label="Sonstige Ausgaben schätzen" checked=${setting('forecastVariable', true)} onChange=${(v) => setSetting('forecastVariable', v)} />
        <${AmountInput} label="Warngrenze" value=${limit} onChange=${(v) => setSetting('forecastLimit', v ?? 0)} />
      <//>
    <//>`;
}

/** Kurzfassung für die Übersicht */
export function ForecastCard() {
  const now = today();
  const f = computeForecast(endOfMonth(now, 1), now);
  const limit = setting('forecastLimit', 0) || 0;
  const upcoming = f.items.filter((o) => o.date <= addDays(now, 14)).slice(0, 4);
  return html`
    <${Section} header="Vorschau">
      <${Row} href="#/vorschau">
        <span class="row-icon">🔮</span>
        <span class="grow">Erwartet Ende ${fmtMonth(monthKey(f.to))}<br />
          <span class=${`small ${f.min.balance < limit ? 'negative' : 'muted'}`}>Tiefster Stand ${euro(f.min.balance)} am ${fmtDate(f.min.date)}</span></span>
        <b class=${`num ${f.end.balance < limit ? 'negative' : ''}`}>${euro(f.end.balance)}</b>
      <//>
      ${upcoming.map((o) => html`<${PaymentRow} o=${o} />`)}
      ${upcoming.length === 0 && html`<div class="row muted small">Keine festen Zahlungen in den nächsten 14 Tagen</div>`}
    <//>`;
}
