// Geplante Zahlungen aus Verträgen: im Voraus sehen und bei Konten ohne Bankabruf abhaken

import { html, useState } from '../lib.js';
import { CategoryIcon, Row, Section } from '../components.js';
import { occurrences } from '../logic/forecast.js';
import { bankSessions } from '../bank.js';
import { accountById, contractAccountId, contractActive, contractAmountOn, markPaid, nextPayment, overduePayments, state } from '../store.js';
import { chooseAction, link, toast } from '../ui.js';
import { addDays, daysBetween, euro, fmtDate, fmtRelative, today } from '../util.js';

/** Konten, deren Umsätze automatisch per Bank kommen */
export const bankLinkedAccountIds = () => new Set(bankSessions().flatMap((s) => s.accounts.map((a) => a.accountId).filter(Boolean)));

/** Offene und kommende Vertragszahlungen; accountId = nur für dieses Konto */
export function plannedPayments({ accountId = null, days = 31, now = today() } = {}) {
  const linked = bankLinkedAccountIds();
  const items = [];
  for (const c of state.contracts.filter(contractActive)) {
    if (!c.amount && !c.schedule?.length) continue;
    const acc = contractAccountId(c);
    if (accountId && acc !== accountId) continue;
    const auto = !!acc && linked.has(acc);
    const base = { contract: c, accountId: acc, auto };
    // Überfällig nur bei Konten ohne Bankabruf – dort muss man selbst abhaken
    if (!auto) for (const date of overduePayments(c, now)) items.push({ ...base, date, amount: contractAmountOn(c, date), overdue: true });
    const series = [{ key: c.id, name: c.name, amount: contractAmountOn(c, nextPayment(c)), interval: c.interval, next: nextPayment(c), endDate: c.endDate, schedule: c.schedule?.length ? c.schedule : null, category: c.category, contractId: c.id }];
    for (const o of occurrences(series, now, addDays(now, days))) items.push({ ...base, date: o.date, amount: contractAmountOn(c, o.date), overdue: false });
  }
  return items.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

async function check(item, fallbackAccountId) {
  let accountId = item.accountId || fallbackAccountId;
  if (!accountId) {
    const options = state.accounts.filter((a) => !bankLinkedAccountIds().has(a.id)).map((a) => ({ label: a.name, value: a.id }));
    accountId = options.length === 1 ? options[0].value : await chooseAction(`Von welchem Konto wurde „${item.contract.name}“ bezahlt?`, options);
    if (!accountId) return;
  }
  markPaid(item.contract, item.date, accountId);
  toast(`${item.contract.name} als bezahlt eingetragen`);
}

function PlannedRow({ item, accountId }) {
  const c = item.contract;
  const diff = daysBetween(today(), item.date);
  const when = item.overdue ? `überfällig seit ${fmtDate(item.date)}` : `${fmtRelative(item.date)} · ${fmtDate(item.date)}`;
  const account = !accountId && item.accountId ? accountById(item.accountId)?.name : null;
  return html`
    <div class="row planned-row">
      <a class="planned-main" href=${link('vertrag', c.id)}>
        <${CategoryIcon} id=${c.category} size=${30} />
        <span class="grow ellipsis"><span class="ellipsis">${c.name}</span>
          <span class=${`small ${item.overdue ? 'negative' : diff <= 3 ? 'warning' : 'muted'}`}>${when}${account ? ` · ${account}` : ''}</span></span>
        <span class=${`num ${item.amount > 0 ? 'positive' : ''}`}>${euro(item.amount)}</span>
      </a>
      ${item.auto
        ? html`<span class="auto-badge" title="Kommt automatisch per Bankabruf">🔄</span>`
        : html`<button type="button" class="check-btn" aria-label=${`${c.name} am ${fmtDate(item.date)} als bezahlt abhaken`} onClick=${() => check(item, accountId)}>✓</button>`}
    </div>`;
}

/** Bereich „Geplant“ über der Umsatzliste */
export function PlannedSection({ accountId }) {
  const [all, setAll] = useState(false);
  const items = plannedPayments({ accountId });
  if (!items.length) return null;
  const overdue = items.filter((i) => i.overdue).length;
  const shown = all ? items : items.slice(0, Math.max(5, overdue));
  const manual = items.some((i) => !i.auto);
  return html`
    <${Section} header=${`Geplant · nächste 31 Tage${overdue ? ` · ${overdue} offen` : ''}`}
      footer=${manual ? 'Mit ✓ abhaken, sobald bezahlt – der Kontostand stimmt dann sofort. Kommt der Umsatz später per Import, ersetzt er den abgehakten. 🔄 = kommt automatisch von der Bank.' : '🔄 = kommt automatisch per Bankabruf.'}>
      ${shown.map((item) => html`<${PlannedRow} item=${item} accountId=${accountId} />`)}
      ${items.length > shown.length && html`
        <${Row} onClick=${() => setAll(true)} chevron=${false}><span class="grow link-text">Alle ${items.length} anzeigen</span><//>`}
    <//>`;
}
