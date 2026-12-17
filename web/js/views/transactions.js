import { html, useEffect, useRef, useState } from '../lib.js';
import { Amount, CategoryIcon, MerchantIcon, ProgressBar, Empty, Labeled, Page, Row, Section, Segmented, Select, Sheet, TextInput, AmountInput, DateInput, Toggle } from '../components.js';
import { CATEGORIES, category } from '../logic/categories.js';
import { categorize, merchantIcon } from '../logic/categorizer.js';
import { displayName } from '../logic/detector.js';
import { detectUtility } from '../logic/invoice.js';
import {
  accountById, assignContractManually, balance, contractById, deleteTransaction, isIncluded, learnedRules, receiptsOfTransaction, rememberCategory,
  saveTransaction, state, transactionById, update, isOpen, checkable, setOpen,
} from '../store.js';
import { back, confirmDestructive, link, openSheet, toast } from '../ui.js';
import { addDays, addMonths, euro, fmtDate, fmtDay, fmtMonth, monthKey, round2, sum, today } from '../util.js';
import { ContractEditor, ContractPicker } from './contracts.js';
import { ReceiptCaptureButton, ReceiptRow } from './receipts.js';
import { PlanSummaryRow, monthPlan, toggle as togglePlanItem } from './planned.js';
import { budgetInput } from './forecast.js';
import { DuplicatesRow, visiblePairs } from './duplicates.js';
import { AccountSwitch, inSelection, selectedAccountId, selectedAccounts } from './account-filter.js';

export const transactionTitle = (t) => t.counterparty || t.purpose || (t.amount < 0 ? 'Ausgabe' : 'Eingang');

/** Betrag wie in Banking-Apps: Ausgaben schlicht, Eingänge als grüne Pille */
const ListAmount = ({ value }) => html`<span class=${`tx-amount ${value > 0 ? 'in' : ''}`}>${euro(value)}</span>`;

/** Haken antippen, ohne den Umsatz zu öffnen */
const stop = (fn) => (e) => { e.preventDefault(); e.stopPropagation(); fn(); };

/** Abgehakten Umsatz wieder entfernen (Umbuchung: beide Seiten) */
function uncheck(t) {
  const m = /:plan-(cover|surplus)-(\d{4}-\d{2}-\d{2})$/.exec(t.id);
  const list = m ? state.transactions.filter((x) => x.id.endsWith(`:plan-${m[1]}-${m[2]}`)) : [t];
  list.forEach((x) => deleteTransaction(x));
  toast(`Haken bei ${transactionTitle(t)} entfernt`);
}

export function TransactionRow({ t, showDate = false }) {
  const hasReceipt = state.receipts.some((r) => r.transactionId === t.id);
  const checked = t.planned && t.id.includes(':plan-');
  // Von Hand eingetragen und noch nicht eingegangen: zählt erst, wenn abgehakt
  const expected = isOpen(t);
  const manualCheck = !checked && checkable(t);
  return html`
    <${Row} href=${link('umsatz', t.id)} chevron=${false} className=${`tx-row ${t.planned || expected ? 'tx-future' : ''}`}>
      ${checked && html`<button type="button" class="check checked" aria-label=${`Haken bei ${transactionTitle(t)} entfernen`} aria-pressed="true" onClick=${stop(() => uncheck(t))}>✓</button>`}
      ${manualCheck && html`<button type="button" class=${`check ${expected ? '' : 'checked'}`} aria-label=${`${transactionTitle(t)} ${expected ? 'abhaken' : 'Haken entfernen'}`} aria-pressed=${expected ? 'false' : 'true'} onClick=${stop(() => setOpen(t, !expected))}>${expected ? '' : '✓'}</button>`}
      <${MerchantIcon} category=${t.category} name=${t.counterparty} purpose=${t.purpose} size=${40} />
      <span class="grow ellipsis">
        <span class="ellipsis tx-title">${transactionTitle(t)}</span>
        <span class="tx-sub ellipsis">${showDate ? `${fmtDate(t.date)} · ` : ''}${expected ? html`<span class="tx-chip">erwartet</span>` : t.contractId ? html`<span class="tx-chip">Vertrag</span>` : ''}${category(t.category).name}${hasReceipt ? ' · 📎' : ''}</span>
      </span>
      <${ListAmount} value=${t.amount} />
    <//>`;
}

/** Geplante Zahlung (noch nicht gebucht): grau, mit Vertrag-Plakette */
function PlannedRow({ item }) {
  const overdue = item.status === 'overdue';
  return html`
    <${Row} href=${item.href} chevron=${false} className="tx-row tx-future">
      ${!item.auto && html`<button type="button" class=${`check ${item.status}`} aria-label=${`${item.name} am ${fmtDate(item.date)} abhaken`} aria-pressed="false" onClick=${stop(() => togglePlanItem(item))}></button>`}
      <${MerchantIcon} category=${item.category} name=${item.contract?.provider || item.name} size=${40} />
      <span class="grow ellipsis">
        <span class="ellipsis tx-title">${item.name}</span>
        <span class="tx-sub ellipsis">${overdue ? '' : item.kind === 'contract' ? html`<span class="tx-chip">Vertrag</span>` : item.kind === 'cover' || item.kind === 'surplus' ? html`<span class="tx-chip">Vorschlag</span>` : html`<span class="tx-chip">geplant</span>`}${overdue ? html`<span class="negative">überfällig seit ${fmtDate(item.date).slice(0, 6)}</span>` : item.kind === 'cover' ? 'mit dem Gehalt' : item.kind === 'surplus' ? 'Überschuss vor dem Gehalt' : category(item.category).name}</span>
      </span>
      <${ListAmount} value=${item.amount} />
    <//>`;
}

/** Budget des Monats: was noch ausgegeben werden darf, mit Balken */
function BudgetRow({ b, period }) {
  const over = b.spent > b.limit;
  const q = new URLSearchParams({ kategorie: b.category, von: period.from, bis: period.to });
  if (b.accountId && accountById(b.accountId)) q.set('konto', b.accountId);
  return html`
    <${Row} href=${`#/umsaetze?${q}`} chevron=${false} className="tx-row tx-future tx-budget">
      <${CategoryIcon} id=${b.category} size=${40} />
      <span class="grow ellipsis">
        <span class="ellipsis tx-title">${category(b.category).name}</span>
        <span class=${`tx-sub ${over ? 'negative' : 'positive'}`}>${over ? `${euro(b.spent - b.limit)} überzogen` : `${euro(b.left)} verfügbar`}</span>
        <${ProgressBar} ratio=${b.limit ? b.spent / b.limit : 1} color=${over ? 'var(--red)' : 'var(--green)'} />
      </span>
      <span class="tx-amount">${euro(-b.left)}</span>
    <//>`;
}

/** Überschrift eines Tages: Heute, Gestern, Morgen oder "02.12. Mi" */
const WD = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
function dayLabel(iso, now) {
  if (iso === now) return 'Heute';
  if (iso === addDays(now, -1)) return 'Gestern';
  if (iso === addDays(now, 1)) return 'Morgen';
  const [y, m, d] = iso.split('-');
  const wd = WD[new Date(Date.UTC(+y, +m - 1, +d)).getUTCDay()];
  return `${d}.${m}.${y === now.slice(0, 4) ? '' : y} ${wd}`;
}
const fmtShort = (iso) => { const [y, m, d] = iso.split('-'); return `${d}.${m}.${y}`; };

// Suche bleibt erhalten, wenn man einen Umsatz öffnet und zurückkommt (bis die Suche geschlossen wird)
let lastList = null;

export function TransactionsList({ params }) {
  const pkey = JSON.stringify(params || {});
  // Zurück aus einem Umsatz (oder Beleg/Vertrag von dort): Liste wie verlassen; sonst frisch bei „Heute“
  const saved = lastList && lastList.pkey === pkey && lastList.detail && Date.now() - lastList.at < 60 * 60 * 1000 ? lastList : null;
  const [search, setSearch] = useState(saved?.search || '');
  const [cat, setCat] = useState(saved ? saved.cat : params.kategorie || null);
  const [month, setMonth] = useState(saved ? saved.month : params.monat || null);
  // Zeitraum (z. B. aus einem Budget: von Gehalt bis Gehalt)
  const [range, setRange] = useState(saved ? saved.range : params.von && params.bis ? { from: params.von, to: params.bis } : null);
  const [oldestFirst, setOldestFirst] = useState(saved?.oldestFirst || false);
  const [top, setTop] = useState(null); // Tag oben im Bild (für die Kontostand-Leiste)
  const [searchOpen, setSearchOpen] = useState(saved ? saved.searchOpen : !!params.kategorie);
  const restoring = useRef(saved ? saved.scrollY : null);
  const stateRef = useRef({});
  stateRef.current = { pkey, search, cat, month, range, oldestFirst, searchOpen };
  // Scrollposition beim Antippen merken: beim Seitenwechsel springt die App sonst vorher schon nach oben
  const leaveY = useRef(0);
  useEffect(() => {
    const remember = () => { leaveY.current = window.scrollY; };
    document.addEventListener('click', remember, true);
    return () => document.removeEventListener('click', remember, true);
  }, []);
  useEffect(() => () => {
    const st = stateRef.current;
    const filtered = st.search || st.cat !== (params.kategorie || null) || st.month !== (params.monat || null);
    const detail = /^#\/(umsatz|beleg|vertrag)\//.test(location.hash);
    lastList = { ...st, searchOpen: st.searchOpen || filtered, scrollY: leaveY.current, at: Date.now(), detail };
  }, []);
  useEffect(() => {
    if (restoring.current === null) return;
    const y = restoring.current;
    requestAnimationFrame(() => window.scrollTo(0, y));
  }, []);
  const accountId = params.konto && accountById(params.konto) ? params.konto : selectedAccountId();
  const now = today();

  const q = search.trim().toLowerCase();
  const all = state.transactions.filter((t) => inSelection(t, accountId));
  const list = all.filter((t) => {
    if (cat && t.category !== cat) return false;
    if (month && !t.date.startsWith(month)) return false;
    if (range && (t.date < range.from || t.date > range.to)) return false;
    if (!q) return true;
    return transactionTitle(t).toLowerCase().includes(q)
      || (t.purpose || '').toLowerCase().includes(q)
      || category(t.category).name.toLowerCase().includes(q)
      || Math.abs(t.amount).toFixed(2).replace('.', ',').includes(q);
  }).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));

  // Geplante Zahlungen bis Ende nächsten Monats (nur ohne Filter)
  const showPlanned = !q && !cat && !month && !range;
  const planned = showPlanned
    ? [...monthPlan(monthKey(addMonths(now, -1)), accountId).filter((i) => i.status === 'overdue'), ...monthPlan(monthKey(now), accountId), ...monthPlan(monthKey(addMonths(now, 1)), accountId)]
      // Überfällig und ohne Bankabruf (zum Abhaken) bzw. Umbuchung noch nicht gemacht: steht unter „Heute“
      .filter((i) => !i.payment && ((i.status === 'open' && i.date >= now) || (i.status === 'overdue' && (!i.auto || i.kind === 'cover' || i.kind === 'surplus'))))
      .map((i) => ({ ...i, day: i.date < now ? now : i.date }))
      // nur Verträge, Daueraufträge, Erstattungen und regelmäßige Eingänge – keine geschätzten Einkäufe (z. B. Supermarkt)
      .filter((i) => i.kind !== 'recurring' || i.amount > 0)
    : [];

  // Budgets: der Rest bis zum nächsten Gehalt steht unter „Morgen“ und zählt zum Kontostand der Zukunft
  const budgetDay = addDays(now, 1);
  const budgetNow = showPlanned ? budgetInput(now, accountId) : null;
  const budgets = budgetNow && budgetDay <= budgetNow.period.to ? budgetNow.list : [];

  // Kontostand am Ende jedes Tages (aus allen Umsätzen, auch wenn gefiltert wird); Zukunft mit den geplanten Zahlungen
  const current = round2(sum(selectedAccounts(accountId).filter(Boolean).map(balance)));
  const change = new Map();
  const addChange = (day, x) => change.set(day, (change.get(day) || 0) + x);
  for (const t of all) addChange(t.date, t.amount);
  // Überfälliges: der Stand von heute bleibt (erst abgehakt oder per CSV gebucht zählt), ab morgen ist es abgezogen
  for (const i of planned) addChange(i.status === 'overdue' ? budgetDay : i.day, i.amount);
  for (const b of budgets) if (b.left > 0) addChange(budgetDay, -b.left);
  const base = round2(current - sum(all.filter((t) => t.date > now).map((t) => t.amount))); // Stand am Ende von heute
  const endOfDay = new Map();
  const daysSorted = [...change.keys()].sort();
  let run = base;
  for (const day of daysSorted.filter((d) => d <= now).reverse()) { endOfDay.set(day, round2(run)); run -= change.get(day); }
  run = base;
  for (const day of daysSorted.filter((d) => d > now)) { run += change.get(day); endOfDay.set(day, round2(run)); }
  const balanceAt = (day) => {
    if (endOfDay.has(day)) return endOfDay.get(day);
    if (day >= now) return round2(base + sum(daysSorted.filter((d) => d > now && d <= day).map((d) => change.get(d))));
    return round2(base - sum(daysSorted.filter((d) => d > day && d <= now).map((d) => change.get(d))));
  };

  const days = new Map();
  for (const t of list.slice(0, 600)) days.set(t.date, { day: t.date, items: [...(days.get(t.date)?.items || []), t], planned: [] });
  for (const i of planned) {
    const d = days.get(i.day) || { day: i.day, items: [], planned: [] };
    d.planned.push(i);
    days.set(i.day, d);
  }
  if (budgets.length) {
    const d = days.get(budgetDay) || { day: budgetDay, items: [], planned: [] };
    d.budgets = budgets;
    days.set(budgetDay, d);
  }
  const groups = [...days.values()].sort((a, b) => (oldestFirst ? (a.day < b.day ? -1 : 1) : (a.day < b.day ? 1 : -1)));

  // Kontostand-Leiste: Tag, der gerade oben steht
  const listRef = useRef(null);
  useEffect(() => {
    const onScroll = () => {
      const nav = document.querySelector('.nav');
      const limit = (nav?.getBoundingClientRect().bottom || 0) + 4;
      let found = null;
      for (const el of listRef.current?.querySelectorAll('[data-day]') || []) {
        if (el.getBoundingClientRect().top <= limit) found = el.dataset.day; else if (!oldestFirst) break;
      }
      setTop(found);
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, [groups.length, oldestFirst]);
  // Beim Öffnen bei „Heute“ beginnen – geplante Zahlungen stehen darüber (nach oben scrollen)
  const scrollToToday = (behavior = 'auto') => {
    const el = [...(listRef.current?.querySelectorAll('[data-day]') || [])].find((x) => x.dataset.day <= now);
    const nav = document.querySelector('.nav');
    window.scrollTo({ top: el ? el.getBoundingClientRect().top + window.scrollY - (nav?.getBoundingClientRect().height || 0) : 0, behavior });
  };
  useEffect(() => {
    if (restoring.current !== null) { restoring.current = null; return; }
    if (oldestFirst || (!planned.length && !budgets.length)) return;
    scrollToToday();
  }, [oldestFirst]);
  // Reiter „Umsätze“ erneut antippen: zurück zu „Heute“
  const reselectRef = useRef(null);
  reselectRef.current = (e) => {
    if (e.detail !== 'umsaetze' || oldestFirst) return;
    e.preventDefault();
    scrollToToday('smooth');
  };
  useEffect(() => {
    const on = (e) => reselectRef.current(e);
    window.addEventListener('tab-reselect', on);
    return () => window.removeEventListener('tab-reselect', on);
  }, []);
  const shownDay = top || (groups[0]?.day && !oldestFirst && groups[0].day > now ? groups[0].day : now);
  const shownBalance = balanceAt(shownDay);

  const title = cat ? category(cat).name : 'Umsätze';
  const bar = state.accounts.length > 0 && html`
    ${(searchOpen || q || cat) && html`      <div class="toolbar">
        <input type="search" autoFocus=${!saved} class="search" placeholder="Empfänger, Zweck, Betrag …" value=${search} onInput=${(e) => setSearch(e.target.value)} aria-label="Suchen" />
        <select class="filter" value=${cat || ''} onChange=${(e) => setCat(e.target.value || null)} aria-label="Kategorie">
          <option value="">Alle Kategorien</option>
          ${CATEGORIES.map((c) => html`<option value=${c.id}>${c.icon} ${c.name}</option>`)}
        </select>
      </div>
`}
    <div class="tx-bar">
      <span class="muted">${fmtShort(shownDay)}</span>
      <b class=${shownBalance < 0 ? 'negative' : 'positive'}>${euro(shownBalance)}</b>
      <button type="button" class="link" onClick=${() => { setOldestFirst(!oldestFirst); window.scrollTo(0, 0); }}>${oldestFirst ? '↑ Älteste' : '↓ Neueste'}</button>
    </div>`;
  return html`
    <${Page} title=${title} backTo=${params.kategorie ? '' : undefined} sub=${bar}
      actions=${html`<button class=${`icon-btn ${searchOpen ? 'active' : ''}`} aria-label="Suchen und filtern" onClick=${() => { if (searchOpen) { setSearch(''); setCat(params.kategorie || null); } setSearchOpen(!searchOpen); }}><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="11" cy="11" r="6.5" /><path d="m16 16 4.5 4.5" /></svg></button><button class="icon-btn" aria-label="Umsatz hinzufügen" disabled=${!state.accounts.length} onClick=${() => openSheet(TransactionEditor, { preset: cat, accountId })}>＋</button>`}>
      <${AccountSwitch} />
      ${range && html`<div class="filter-note">${fmtShort(range.from)} – ${fmtShort(range.to)} · ${euro(-sum(list.filter((t) => t.amount < 0 && isIncluded(t)).map((t) => t.amount)))} ausgegeben · <button class="link small" onClick=${() => setRange(null)}>alle Zeiträume</button></div>`}
      ${month && html`<div class="filter-note">${fmtMonth(month)} · <button class="link small" onClick=${() => setMonth(null)}>alle Monate</button></div>`}
      ${!q && !cat && !month && visiblePairs().length > 0 && html`<${Section}><${DuplicatesRow} /><//>`}
      ${!q && !cat && !month && html`<${PlanSummaryRow} />`}
      ${!list.length && !planned.length && !budgets.length && html`<${Empty} icon="🗂️" title=${q ? 'Keine Treffer' : 'Keine Umsätze'}
        text=${q ? '' : 'Importiere eine CSV-Datei unter „Konten“ oder tippe auf ＋, um einen Umsatz einzutragen.'} />`}
      <div class="tx-list" ref=${listRef}>
        ${groups.map((d) => html`
          <div class=${`tx-day ${d.day > now ? 'future' : ''}`} data-day=${d.day}>
            <div class="tx-day-head"><span>${dayLabel(d.day, now)}</span>${d.items.length > 1 ? html`<span class="num">${euro(sum(d.items.map((t) => t.amount)))}</span>` : ''}</div>
            ${(d.budgets || []).map((b) => html`<${BudgetRow} b=${b} period=${budgetNow.period} />`)}
            ${d.planned.map((i) => html`<${PlannedRow} item=${i} />`)}
            ${d.items.map((t) => html`<${TransactionRow} t=${t} />`)}
          </div>`)}
      </div>
      ${list.length > 600 && html`<p class="section-footer">Es werden die neuesten 600 Umsätze angezeigt. Nutze Suche oder Filter.</p>`}
    <//>`;
}

export function TransactionDetail({ id }) {
  const t = transactionById(id);
  const [remember, setRemember] = useState(true);
  if (!t) return html`<${Page} title="Umsatz" backTo="umsaetze"><${Empty} icon="🤷" title="Umsatz nicht gefunden" /><//>`;
  const account = accountById(t.accountId);
  const contract = t.contractId ? contractById(t.contractId) : null;
  const receipts = receiptsOfTransaction(t.id);

  const changeCategory = (value) => {
    update('transactions', t, { category: value, categoryManual: true });
    if (remember) rememberCategory(value, t);
  };

  const chooseContract = async () => {
    const result = await openSheet(ContractPicker, { selected: t.contractId });
    if (result !== undefined) assignContractManually(t, result);
  };

  const createContract = () => {
    const name = displayName(t.counterparty, t.purpose);
    openSheet(ContractEditor, {
      prefill: {
        name, provider: t.counterparty ? displayName(t.counterparty, null) : null, category: t.category, amount: Math.abs(t.amount),
        interval: 'monthly', iban: t.counterpartyIban, utilityKind: detectUtility(`${t.counterparty || ''} ${t.purpose || ''}`),
      },
      paymentIds: [t.id],
    });
  };

  const remove = async () => {
    if (await confirmDestructive('Umsatz löschen?', 'Löschen')) {
      back('umsaetze');
      setTimeout(() => deleteTransaction(t), 50);
    }
  };

  return html`
    <${Page} title="Umsatz" large=${false} backTo="umsaetze"
      actions=${html`<button class="link" onClick=${() => openSheet(TransactionEditor, { transaction: t })}>Bearbeiten</button>`}>
      <${Section}>
        <div class="row stack center">
          <${MerchantIcon} category=${t.category} name=${t.counterparty} purpose=${t.purpose} size=${56} />
          <b>${transactionTitle(t)}</b>
          <span class="big-number"><${Amount} value=${t.amount} /></span>
          <span class="muted small">${fmtDay(t.date)} ${t.date.slice(0, 4)}</span>
        </div>
      <//>

      ${checkable(t) && html`<${Section} footer="Zählt erst zum Kontostand, wenn abgehakt oder per CSV-Import gekommen.">
        <${Toggle} label=${t.amount > 0 ? 'Eingegangen' : 'Abgebucht'} checked=${!isOpen(t)} onChange=${(v) => setOpen(t, !v)} />
      <//>`}

      <${Section} header="Kategorie">
        <${Select} label="Kategorie" value=${t.category} onChange=${changeCategory}
          options=${CATEGORIES.map((c) => ({ value: c.id, label: `${c.icon} ${c.name}` }))} />
        <${Toggle} label="Für alle Umsätze von diesem Empfänger merken" checked=${remember} onChange=${setRemember} />
      <//>

      <${Section} header="Vertrag">
        <${Row} onClick=${chooseContract}>
          <span class="row-icon">📄</span>
          <span class="grow">${contract ? contract.name : html`<span class="muted">Kein Vertrag zugeordnet</span>`}</span>
        <//>
        ${contract && html`<${Row} href=${link('vertrag', contract.id)}><span class="grow link-text">Vertrag öffnen</span><//>`}
        ${!contract && t.amount < 0 && html`<${Row} onClick=${createContract}><span class="grow link-text">＋ Als Vertrag anlegen</span><//>`}
      <//>

      <${Section} header="Belege">
        ${receipts.map((r) => html`<${ReceiptRow} r=${r} />`)}
        <${ReceiptCaptureButton} preset=${{ contractId: t.contractId, transactionId: t.id }} label="＋ Rechnung / Beleg hinzufügen" />
      <//>

      <${Section} header="Details">
        ${t.purpose && html`<${Labeled} label="Verwendungszweck" value=${t.purpose} />`}
        ${t.counterpartyIban && html`<${Labeled} label="IBAN" value=${t.counterpartyIban} />`}
        ${t.reference && html`<${Labeled} label="Mandat / Gläubiger-ID" value=${t.reference} />`}
        ${account && html`<${Labeled} label="Konto" value=${account.name} />`}
        <${Labeled} label="Herkunft" value=${t.manual ? 'manuell erfasst' : 'importiert'} />
      <//>

      <${Section} header="Notiz">
        <${TextInput} multiline value=${t.note} placeholder="Notiz hinzufügen" onInput=${(v) => update('transactions', t, { note: v || null })} />
      <//>

      <${Section}>
        <${Row} onClick=${remove} chevron=${false}><span class="grow danger">Umsatz löschen</span><//>
      <//>
    <//>`;
}

export function TransactionEditor({ close, transaction, preset, accountId: presetAccount }) {
  const t = transaction;
  const [isExpense, setIsExpense] = useState(t ? t.amount < 0 : !(preset && category(preset).income));
  const [amount, setAmount] = useState(t ? Math.abs(t.amount) : null);
  const [counterparty, setCounterparty] = useState(t?.counterparty || '');
  const [purpose, setPurpose] = useState(t?.purpose || '');
  const [date, setDate] = useState(t?.date || today());
  const [cat, setCat] = useState(t?.category || preset || 'sonstiges');
  const [catTouched, setCatTouched] = useState(!!t || !!preset);
  const [accountId, setAccountId] = useState(t?.accountId || presetAccount || state.accounts[0]?.id);

  const signed = round2(isExpense ? -Math.abs(amount || 0) : Math.abs(amount || 0));
  const suggested = catTouched ? cat : categorize(counterparty, purpose, signed || (isExpense ? -1 : 1), learnedRules());

  const save = () => {
    saveTransaction({
      // In der Zukunft eingetragen: erwartet, zählt erst nach dem Abhaken
      ...(t?.open === undefined && date > today() ? { open: true } : {}),
      accountId, date, amount: signed, counterparty: counterparty.trim() || null, purpose: purpose.trim() || null,
      category: suggested, categoryManual: catTouched || !!t?.categoryManual,
    }, t);
    close(true);
  };

  return html`
    <${Sheet} title=${t ? 'Umsatz bearbeiten' : 'Neuer Umsatz'} close=${close} onSave=${save} saveDisabled=${!amount || !accountId || !date}>
      <${Section}>
        <div class="row"><${Segmented} value=${isExpense} onChange=${setIsExpense} options=${[{ value: true, label: 'Ausgabe' }, { value: false, label: 'Einnahme' }]} /></div>
        <${AmountInput} label="Betrag" value=${amount} onChange=${setAmount} />
        <${DateInput} label="Datum" value=${date} onChange=${(v) => setDate(v || today())} />
      <//>
      <${Section}>
        <${TextInput} label=${isExpense ? 'Empfänger' : 'Von'} placeholder=${isExpense ? 'z. B. REWE' : 'z. B. Arbeitgeber'} value=${counterparty} onInput=${setCounterparty} />
        <${TextInput} label="Zweck" placeholder="Verwendungszweck / Notiz" value=${purpose} onInput=${setPurpose} />
      <//>
      <${Section}>
        <${Select} label="Kategorie" value=${suggested} onChange=${(v) => { setCat(v); setCatTouched(true); }}
          options=${CATEGORIES.map((c) => ({ value: c.id, label: `${c.icon} ${c.name}` }))} />
        <${Select} label="Konto" value=${accountId} onChange=${setAccountId} options=${state.accounts.map((a) => ({ value: a.id, label: a.name }))} />
      <//>
    <//>`;
}

/** Auswahl eines Umsatzes für einen Beleg – passende Kandidaten zuerst. */
export function TransactionPicker({ close, selected, scorer }) {
  const [search, setSearch] = useState('');
  const q = search.trim().toLowerCase();
  const sorted = [...state.transactions].sort((a, b) => (a.date < b.date ? 1 : -1));
  const suggestions = scorer
    ? sorted.map((t) => [t, scorer(t)]).filter(([, s]) => s >= 30).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([t]) => t)
    : [];
  const filtered = q
    ? sorted.filter((t) => transactionTitle(t).toLowerCase().includes(q) || (t.purpose || '').toLowerCase().includes(q)
      || Math.abs(t.amount).toFixed(2).replace('.', ',').includes(q))
    : sorted.slice(0, 150);

  const row = (t) => html`
    <${Row} onClick=${() => close(t.id)} chevron=${false}>
      <span class="grow ellipsis"><span class="ellipsis">${transactionTitle(t)}</span><span class="muted small ellipsis">${fmtDate(t.date)} · ${t.purpose || category(t.category).name}</span></span>
      <${Amount} value=${t.amount} />
      ${selected === t.id && html`<span class="check">✓</span>`}
    <//>`;

  return html`
    <${Sheet} title="Zahlung wählen" close=${() => close(undefined)}>
      <div class="toolbar"><input type="search" class="search" placeholder="Empfänger, Zweck, Betrag …" value=${search} onInput=${(e) => setSearch(e.target.value)} /></div>
      <${Section}>
        <${Row} onClick=${() => close(null)} chevron=${false}><span class="grow">Keine Zahlung</span>${!selected && html`<span class="check">✓</span>`}<//>
      <//>
      ${!q && suggestions.length > 0 && html`<${Section} header="Passend zum Beleg">${suggestions.map(row)}<//>`}
      <${Section} header=${q ? 'Suchergebnisse' : 'Letzte Umsätze'}>${filtered.map(row)}<//>
    <//>`;
}
