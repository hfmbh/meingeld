import { html, useState } from '../lib.js';
import { Amount, CategoryIcon, Empty, Labeled, Page, Row, Section, Segmented, Select, Sheet, TextInput, AmountInput, DateInput, Toggle } from '../components.js';
import { CATEGORIES, category } from '../logic/categories.js';
import { categorize } from '../logic/categorizer.js';
import { displayName } from '../logic/detector.js';
import { detectUtility } from '../logic/invoice.js';
import {
  accountById, assignContractManually, balance, contractById, deleteTransaction, isIncluded, learnedRules, receiptsOfTransaction, rememberCategory,
  saveTransaction, state, transactionById, update,
} from '../store.js';
import { back, confirmDestructive, link, openSheet } from '../ui.js';
import { euro, fmtDate, fmtDay, fmtMonth, round2, sum, today } from '../util.js';
import { ContractEditor, ContractPicker } from './contracts.js';
import { ReceiptCaptureButton, ReceiptRow } from './receipts.js';
import { PlannedSection } from './planned.js';

export const transactionTitle = (t) => t.counterparty || t.purpose || (t.amount < 0 ? 'Ausgabe' : 'Eingang');

export function TransactionRow({ t }) {
  const hasReceipt = state.receipts.some((r) => r.transactionId === t.id);
  return html`
    <${Row} href=${link('umsatz', t.id)}>
      <${CategoryIcon} id=${t.category} />
      <span class="grow ellipsis">
        <span class="ellipsis">${transactionTitle(t)}</span>
        <span class="muted small ellipsis">${t.purpose || category(t.category).name}</span>
      </span>
      ${hasReceipt && html`<span class="muted" title="Beleg vorhanden">📎</span>`}
      <${Amount} value=${t.amount} />
    <//>`;
}

export function TransactionsList({ params }) {
  const [search, setSearch] = useState('');
  const [cat, setCat] = useState(params.kategorie || null);
  const [month, setMonth] = useState(params.monat || null);
  const [accountId, setAccountIdState] = useState(() => {
    const saved = params.konto || (() => { try { return localStorage.getItem('mg-account-filter'); } catch { return null; } })();
    return saved && accountById(saved) ? saved : null;
  });
  const setAccountId = (id) => {
    setAccountIdState(id);
    try { if (id) localStorage.setItem('mg-account-filter', id); else localStorage.removeItem('mg-account-filter'); } catch { /* privat */ }
  };

  const q = search.trim().toLowerCase();
  const list = state.transactions.filter((t) => {
    if (accountId ? t.accountId !== accountId : !isIncluded(t)) return false;
    if (cat && t.category !== cat) return false;
    if (month && !t.date.startsWith(month)) return false;
    if (!q) return true;
    return transactionTitle(t).toLowerCase().includes(q)
      || (t.purpose || '').toLowerCase().includes(q)
      || category(t.category).name.toLowerCase().includes(q)
      || Math.abs(t.amount).toFixed(2).replace('.', ',').includes(q);
  }).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));

  const days = [];
  for (const t of list.slice(0, 600)) {
    const last = days[days.length - 1];
    if (last && last.day === t.date) last.items.push(t); else days.push({ day: t.date, items: [t] });
  }

  const title = cat ? category(cat).name : 'Umsätze';
  return html`
    <${Page} title=${title} backTo=${params.kategorie ? '' : undefined}
      actions=${html`<button class="icon-btn" aria-label="Umsatz hinzufügen" disabled=${!state.accounts.length} onClick=${() => openSheet(TransactionEditor, { preset: cat, accountId })}>＋</button>`}>
      ${state.accounts.length > 1 && html`
        <div class="account-switch"><${Segmented} value=${accountId || ''} onChange=${(v) => setAccountId(v || null)}
          options=${[{ value: '', label: 'Alle' }, ...state.accounts.map((a) => ({ value: a.id, label: a.name }))]} /></div>`}
      ${accountId && html`<div class="filter-note">Kontostand ${accountById(accountId)?.name}: <b>${euro(balance(accountById(accountId)))}</b></div>`}
      <div class="toolbar">
        <input type="search" class="search" placeholder="Empfänger, Zweck, Betrag …" value=${search} onInput=${(e) => setSearch(e.target.value)} aria-label="Suchen" />
        <select class="filter" value=${cat || ''} onChange=${(e) => setCat(e.target.value || null)} aria-label="Kategorie">
          <option value="">Alle Kategorien</option>
          ${CATEGORIES.map((c) => html`<option value=${c.id}>${c.icon} ${c.name}</option>`)}
        </select>
      </div>
      ${month && html`<div class="filter-note">${fmtMonth(month)} · <button class="link small" onClick=${() => setMonth(null)}>alle Monate</button></div>`}
      ${!q && !cat && !month && html`<${PlannedSection} accountId=${accountId} />`}
      ${!list.length && html`<${Empty} icon="🗂️" title=${q ? 'Keine Treffer' : 'Keine Umsätze'}
        text=${q ? '' : 'Importiere eine CSV-Datei unter „Konten“ oder tippe auf ＋, um einen Umsatz einzutragen.'} />`}
      ${days.map((d) => html`
        <${Section} header=${html`<span class="split"><span>${fmtDay(d.day)}</span><span class="num">${euro(sum(d.items.map((t) => t.amount)))}</span></span>`}>
          ${d.items.map((t) => html`<${TransactionRow} t=${t} />`)}
        <//>`)}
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
          <${CategoryIcon} id=${t.category} size=${56} />
          <b>${transactionTitle(t)}</b>
          <span class="big-number"><${Amount} value=${t.amount} /></span>
          <span class="muted small">${fmtDay(t.date)} ${t.date.slice(0, 4)}</span>
        </div>
      <//>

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
