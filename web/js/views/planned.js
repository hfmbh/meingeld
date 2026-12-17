// Zahlungsplan: alle wiederkehrenden Zahlungen eines Monats als Checkliste –
// Verträge und Zahlungen ohne Vertrag (Daueraufträge, regelmäßige Lastschriften, Gehalt).
// Per Import (CSV, PDF, Bank) gebuchte Zahlungen sind fest abgehakt; offene lassen sich abhaken
// und selbst gesetzte Haken wieder entfernen.

import { html, useState } from '../lib.js';
import { Page, Row, Section } from '../components.js';
import { dueDates, matchDue, tolerance } from '../logic/plan.js';
import { category } from '../logic/categories.js';
import { detect, inSeries } from '../logic/detector.js';
import { detectIncome } from '../logic/forecast.js';
import {
  accountById, assignContractManually, balance, balanceToday, contractAccountId, contractAmountOn, deleteTransaction, markPaid, markPaidRecurring, paymentBase,
  state, transactionsOfContract, update,
} from '../store.js';
import { chooseAction, link, toast } from '../ui.js';
import { bankLinkedAccountIds } from '../bank.js';
import { addDays, addMonths, daysBetween, euro, fmtDate, fmtMonth, monthKey, startOfMonth, sum, today } from '../util.js';
import { budgetInput, salaryStarts } from './forecast.js';
import { budgetItems } from '../logic/forecast.js';
import { coverAccounts, coverPlanItems, isCoverFlow, toggleCover, toggleSurplus } from './cover.js';
import { AccountSwitch, contractInSelection, inSelection, selectedAccountId, selectedAccounts } from './account-filter.js';

const monthEnd = (key) => addDays(startOfMonth(addMonths(`${key}-01`, 1)), -1);
const statusOf = (payment, date, now) => (payment ? (payment.planned ? 'checked' : 'booked') : date < now ? 'overdue' : 'open');

/** Alle wiederkehrenden Termine eines Monats mit Status */
export function monthPlan(key, accountId = selectedAccountId(), { cover = true } = {}) {
  const from = `${key}-01`;
  const to = monthEnd(key);
  const now = today();
  const items = [];

  // 1. Verträge
  for (const c of state.contracts) {
    if (!c.amount && !c.schedule?.length) continue;
    if (c.endDate && c.endDate < from) continue;
    if (!contractInSelection(c, accountId)) continue;
    const dates = dueDates({
      anchor: paymentBase(c), intervalId: c.interval, from, to,
      startDate: c.startDate, endDate: c.endDate, schedule: c.schedule?.length ? c.schedule : null,
    });
    if (!dates.length) continue;
    const sign = category(c.category).income ? 1 : -1;
    // Zahlungen rund um den Monat (Toleranz), damit z. B. eine am 30. gebuchte Zahlung für den 1. zählt
    const tol = tolerance(c.interval);
    const payments = transactionsOfContract(c.id).filter((t) => t.date >= addDays(from, -tol) && t.date <= addDays(to, tol));
    for (const { date, payment } of matchDue(dates, payments, { tol, sign })) {
      items.push({
        kind: 'contract', contract: c, name: c.name, category: c.category, href: link('vertrag', c.id), interval: c.interval,
        date, payment, amount: payment ? payment.amount : contractAmountOn(c, date),
        status: statusOf(payment, date, now), accountId: payment?.accountId || contractAccountId(c),
      });
    }
  }

  // 2. Wiederkehrend ohne Vertrag (Daueraufträge, regelmäßige Lastschriften und Eingänge)
  const free = state.transactions.filter((t) => !t.contractId && inSelection(t, accountId));
  const real = free.filter((t) => !t.planned);
  const recurring = [...detect(real, now).map((d) => ({ ...d, sign: -1 })), ...detectIncome(real, now).map((d) => ({ ...d, sign: 1 }))];
  // Umbuchungen zwischen den gewählten eigenen Konten nicht als Zahlung zeigen
  const ownIbans = new Set(selectedAccounts(accountId).filter((a) => a?.iban).map((a) => a.iban.replace(/\s/g, '').toUpperCase()));
  const coverPair = coverAccounts();
  for (const d of recurring) {
    if (d.counterpartyIban && ownIbans.has(d.counterpartyIban.toUpperCase())) continue;
    // Umbuchung mit dem Gehalt kommt unten als eigener Vorschlag
    if (coverPair.some((a) => isCoverFlow(d, a))) continue;
    const tol = tolerance(d.interval);
    const dates = dueDates({ anchor: d.lastDate, intervalId: d.interval, from, to });
    if (!dates.length) continue;
    const payments = free.filter((t) => inSeries(t, d) && t.date >= addDays(from, -tol) && t.date <= addDays(to, tol));
    for (const { date, payment } of matchDue(dates, payments, { tol, sign: d.sign })) {
      items.push({
        kind: d.standingOrder ? 'standingOrder' : 'recurring', recurring: d, name: d.name, category: d.category,
        href: link('umsatz', payment?.id || d.lastId), interval: d.interval,
        date, payment, amount: payment ? payment.amount : d.sign * d.lastAmount,
        status: statusOf(payment, date, now), accountId: payment?.accountId || d.accountId,
      });
    }
  }
  // 3. Erwartete Erstattungen aus Belegen (Gutschrift, Guthaben, z. B. nach Kündigung)
  for (const r of state.receipts) {
    if (!(r.amount < 0) || !['invoice', 'annualStatement'].includes(r.kind)) continue;
    const date = r.dueDate || r.documentDate;
    if (!date || date < from || date > to) continue;
    const c = r.contractId ? state.contracts.find((x) => x.id === r.contractId) : null;
    const acc = c ? contractAccountId(c) : null;
    if (accountId && acc && acc !== accountId) continue;
    if (!acc && accountId && !c) continue;
    const refund = -r.amount;
    const linked = r.transactionId ? state.transactions.find((t) => t.id === r.transactionId) : null;
    // Schon eingegangen, aber nicht verknüpft? Gleicher Betrag bis 45 Tage nach dem Beleg
    const found = linked || state.transactions.find((t) => !t.planned && Math.abs(t.amount - refund) < 0.01
      && daysBetween(date, t.date) >= -10 && daysBetween(date, t.date) <= 45 && (!acc || t.accountId === acc));
    items.push({
      kind: 'refund', receipt: r, contract: c, name: `Erstattung ${c?.name || r.issuer || r.title || ''}`.trim(), category: c?.category || r.category,
      href: link('beleg', r.id), interval: 'monthly', date, payment: found || null, amount: found ? found.amount : refund,
      // Erstattungen dauern oft ein paar Tage – erst nach zwei Wochen als überfällig zeigen
      status: statusOf(found, date, addDays(now, -14)) === 'overdue' ? 'overdue' : statusOf(found, date, now) === 'overdue' ? 'open' : statusOf(found, date, now),
      accountId: found?.accountId || acc,
    });
  }

  // 4. Umbuchung mit dem Gehalt aufs Ausgabenkonto (Vorschlag)
  if (cover) items.push(...coverPlanItems(key, new Set(selectedAccounts(accountId).filter(Boolean).map((a) => a.id))));

  // Konten mit Bankverbindung: Umsätze kommen automatisch, dort wird nicht abgehakt
  const linked = bankLinkedAccountIds();
  for (const i of items) i.auto = i.kind !== 'cover' && i.kind !== 'surplus' && !!i.accountId && linked.has(i.accountId);
  return items.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

async function chooseAccount(item) {
  const accountId = item.accountId || selectedAccountId();
  if (accountId) return accountId;
  const linked = bankLinkedAccountIds();
  const options = state.accounts.filter((a) => !linked.has(a.id)).map((a) => ({ label: a.name, value: a.id }));
  return options.length === 1 ? options[0].value : chooseAction(`Von welchem Konto wird „${item.name}“ bezahlt?`, options);
}

export async function toggle(item) {
  if (item.status === 'booked') {
    toast('Bereits gebucht – der Haken bleibt');
    return;
  }
  if (item.auto && item.status !== 'checked') {
    toast('Wird automatisch von der Bank abgerufen');
    return;
  }
  if (item.kind === 'surplus') {
    toast(toggleSurplus(item.cover) ? `${item.name} abgehakt` : `Haken bei ${item.name} entfernt`);
    return;
  }
  if (item.status === 'checked' && item.kind === 'cover') {
    toggleCover(item.cover);
    toast(`Haken bei ${item.name} entfernt`);
    return;
  }
  if (item.status === 'checked') {
    deleteTransaction(item.payment);
    toast(`Haken bei ${item.name} entfernt`);
    return;
  }
  if (item.kind === 'cover') {
    toast(toggleCover(item.cover) ? `${item.name} abgehakt` : `Haken bei ${item.name} entfernt`);
    return;
  }
  if (item.kind === 'refund') {
    const accountId = await chooseAccount(item);
    if (!accountId) return;
    const t = markPaidRecurring({ key: `refund-${item.receipt.id}`, counterparty: item.receipt.issuer, purpose: item.name, category: item.category }, item.date, accountId, item.amount);
    update('receipts', item.receipt, { transactionId: t.id });
    return;
  }
  if (item.kind === 'contract') {
    // Schon importiert, aber nicht zugeordnet? Dann lieber zuordnen statt doppelt buchen
    const c = item.contract;
    const expected = item.amount;
    const candidate = state.transactions.find((t) => !t.contractId && !t.planned && Math.sign(t.amount) === Math.sign(expected)
      && Math.abs(t.amount - expected) <= Math.max(0.01, Math.abs(expected) * 0.02)
      && Math.abs(daysBetween(item.date, t.date)) <= tolerance(c.interval) && (!item.accountId || t.accountId === item.accountId));
    if (candidate) {
      const choice = await chooseAction(`Gefunden: ${candidate.counterparty || candidate.purpose || 'Umsatz'} am ${fmtDate(candidate.date)} über ${euro(candidate.amount)}`, [
        { label: 'Diesen Umsatz dem Vertrag zuordnen', value: 'assign' },
        { label: 'Trotzdem abhaken', value: 'check' },
      ]);
      if (!choice) return;
      if (choice === 'assign') { assignContractManually(candidate, c.id); toast(`Umsatz ${c.name} zugeordnet`); return; }
    }
  }
  const accountId = await chooseAccount(item);
  if (!accountId) return;
  if (item.kind === 'contract') markPaid(item.contract, item.date, accountId);
  else markPaidRecurring(item.recurring, item.date, accountId, item.amount);
}

const KIND_TEXT = { contract: '', standingOrder: 'Dauerauftrag · ', recurring: 'regelmäßig · ', refund: 'Erstattung erwartet · ', cover: 'Vorschlag mit dem Gehalt · ', surplus: 'Überschuss vor dem Gehalt · ' };
const STATUS_TEXT = {
  booked: (i) => `gebucht am ${fmtDate(i.payment.date)}`,
  checked: (i) => `abgehakt · fällig ${fmtDate(i.date)}`,
  overdue: (i) => `${i.auto ? 'noch nicht abgebucht' : 'überfällig'} seit ${fmtDate(i.date)}`,
  open: (i) => `fällig ${fmtDate(i.date)}${i.auto ? ' · kommt per Bankabruf' : ''}`,
};

function PlanRow({ item, showAccount }) {
  const done = item.status === 'booked' || item.status === 'checked';
  const account = showAccount && item.accountId ? accountById(item.accountId)?.name : null;
  const locked = item.status === 'booked' || (item.auto && item.status !== 'checked');
  const label = item.status === 'booked' ? `${item.name}: bereits gebucht` : locked ? `${item.name}: kommt per Bankabruf` : done ? `Haken bei ${item.name} entfernen` : `${item.name} am ${fmtDate(item.date)} abhaken`;
  return html`
    <div class=${`row plan-row ${done ? 'done' : ''}`}>
      <button type="button" class=${`check ${item.status}${item.auto ? ' auto' : ''}`} aria-label=${label} aria-pressed=${done} disabled=${locked}
        onClick=${() => toggle(item)}>${done ? '✓' : ''}</button>
      <a class="plan-main" href=${item.href}>
        <span class="grow ellipsis"><span class="ellipsis">${item.name}</span>
          <span class=${`small ${item.status === 'overdue' ? 'negative' : 'muted'}`}>${KIND_TEXT[item.kind]}${STATUS_TEXT[item.status](item)}${account ? ` · ${account}` : ''}</span></span>
        <span class=${`num ${item.amount > 0 ? 'positive' : ''}`}>${euro(item.amount)}</span>
      </a>
    </div>`;
}

/** Kurzzeile für die Umsatzseite */
export function PlanSummaryRow() {
  const items = monthPlan(monthKey(today()));
  if (!items.length) return null;
  const done = items.filter((i) => i.status === 'booked' || i.status === 'checked').length;
  const overdue = items.filter((i) => i.status === 'overdue').length;
  return html`
    <${Section}>
      <${Row} href="#/zahlungsplan">
        <span class="row-icon">✅</span>
        <span class="grow">Zahlungsplan ${fmtMonth(monthKey(today())).split(' ')[0]}<br />
          <span class=${`small ${overdue ? 'negative' : 'muted'}`}>${done} von ${items.length} bezahlt${overdue ? ` · ${overdue} überfällig` : ''}</span></span>
      <//>
    <//>`;
}

export function PaymentPlan() {
  const [month, setMonth] = useState(monthKey(today()));
  const accountId = selectedAccountId();
  const items = monthPlan(month, accountId);
  const done = items.filter((i) => i.status === 'booked' || i.status === 'checked');
  const open = items.filter((i) => i.status === 'open' || i.status === 'overdue');
  const max = monthKey(addMonths(today(), 12));
  const current = monthKey(today());
  const accounts = selectedAccounts(accountId);
  const nowBalance = sum(accounts.map(balance));
  const todayBalance = sum(accounts.map((a) => balanceToday(a)));
  // Davon nur abgehakt (noch nicht per Import gebucht)
  const ids = new Set(accounts.map((a) => a.id));
  const checkedSum = sum(state.transactions.filter((t) => t.planned && ids.has(t.accountId)).map((t) => t.amount));
  // Erwarteter Stand am Monatsende: heutiger Stand + alle noch offenen Zahlungen bis dahin
  let expected = null;
  let budgetCut = 0;
  if (month >= current) {
    // Budgets gelten als voll ausgeschöpft: Rest des laufenden Zeitraums (Gehalt bis Gehalt), danach je Zeitraum das volle Limit
    const b = budgetInput(today(), accountId);
    budgetCut = -sum(budgetItems({ remaining: b.remaining, limit: b.limit, now: today(), to: monthEnd(month), starts: salaryStarts() }).map((o) => o.amount));
    expected = nowBalance - budgetCut;
    // Überfälliges aus dem Vormonat geht auch noch ab
    expected += sum(monthPlan(monthKey(addMonths(`${current}-01`, -1)), accountId).filter((i) => i.status === 'overdue' && i.kind !== 'cover').map((i) => i.amount));
    for (let m = current; m <= month; m = monthKey(addMonths(`${m}-01`, 1))) {
      const list = m === month ? items : monthPlan(m, accountId);
      expected += sum(list.filter((i) => i.status === 'open' || i.status === 'overdue').map((i) => i.amount));
    }
  }
  return html`
    <${Page} title="Zahlungsplan" backTo="umsaetze" backLabel="Umsätze">
      <${AccountSwitch} />
      <${Section}>
        <div class="row month-picker">
          <button type="button" class="link" aria-label="Vorheriger Monat" onClick=${() => setMonth(monthKey(addMonths(`${month}-01`, -1)))}>‹</button>
          <strong>${fmtMonth(month)}</strong>
          <button type="button" class="link" aria-label="Nächster Monat" disabled=${month >= max} onClick=${() => setMonth(monthKey(addMonths(`${month}-01`, 1)))}>›</button>
        </div>
        <div class="row tiles">
          ${expected !== null && html`<div class="tile"><span class="muted small">Erwartet am ${fmtDate(monthEnd(month)).slice(0, 6)}</span><b class=${expected < 0 ? 'negative' : ''}>${euro(expected)}</b>
            ${budgetCut > 0 && html`<a class="muted small" href="#/budgets">inkl. Budgets −${euro(budgetCut)}</a>`}</div>`}
          <div class="tile"><span class="muted small">Aktuell inkl. abgehakt</span><b class=${todayBalance < 0 ? 'negative' : ''}>${euro(todayBalance)}</b>
            ${checkedSum !== 0 && html`<span class="muted small">laut Bank ${euro(todayBalance - checkedSum)}</span>`}</div>
        </div>
        <div class="row tiles">
          <div class="tile"><span class="muted small">Bezahlt</span><b>${done.length} von ${items.length}</b></div>
          <div class="tile"><span class="muted small">Noch offen</span><b class=${open.some((i) => i.status === 'overdue') ? 'negative' : ''}>${euro(sum(open.map((i) => i.amount)))}</b></div>
        </div>
      <//>
      ${!items.length && html`<${Section}><div class="row muted">Keine wiederkehrenden Zahlungen in diesem Monat${accountId ? ' für dieses Konto' : ''}.</div><//>`}
      ${items.length > 0 && html`
        <${Section} footer="Der Stand am Monatsende rechnet alle noch offenen Zahlungen ein, auch überfällige. Der aktuelle Stand enthält nur Gebuchtes und Abgehaktes. ✓ grün = per Import gebucht (fest). ✓ umrandet = von dir abgehakt – nochmal tippen entfernt den Haken. Kommt der Umsatz später per Import, ersetzt er den abgehakten. Gestrichelt = Konto mit Bankverbindung, dort kommen die Umsätze automatisch.">
          ${items.map((item) => html`<${PlanRow} item=${item} showAccount=${!accountId && state.accounts.length > 1} />`)}
        <//>`}
    <//>`;
}
