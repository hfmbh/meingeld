// Fahrzeuge: Kfz-Kosten (Steuer, Versicherung, Werkstatt …) pro Auto, erkannt am Kennzeichen.
// Ein Fahrzeug ist ein Kennzeichen; Namen vergibt man selbst (Einstellung "vehicles").

import { html, useState } from '../lib.js';
import { DateInput, Empty, Labeled, Page, Row, Section, Select, Sheet, TextInput } from '../components.js';
import { COST_TYPES, DEADLINE_TYPES, costType, deadlineStatus, deadlineType, findPlate, isVehicleCost, nextDeadline, plateKey } from '../logic/vehicles.js';
import { interval } from '../logic/categories.js';
import { contractActive, contractById, save, setSetting, setting, state, update } from '../store.js';
import { chooseAction, link, openSheet, toast } from '../ui.js';
import { addMonths, daysBetween, euro, fmtDate, fmtRelative, round2, sum, today } from '../util.js';
import { TransactionRow } from './transactions.js';

const VEHICLE_CATS = new Set(['mobilitaet', 'versicherungen', 'steuern']);
const textOf = (t) => [t.counterparty, t.purpose].filter(Boolean).join(' ');

/** Kennzeichen eines Umsatzes: selbst zugeordnet, über den Vertrag oder aus dem Text */
export function plateOf(t) {
  if (t.plate) return t.plate;
  const c = t.contractId ? contractById(t.contractId) : null;
  if (c?.plate) return c.plate;
  return t.amount < 0 ? findPlate(textOf(t)) : null;
}

const named = () => setting('vehicles', []);
const nameOf = (key) => named().find((v) => v.key === key)?.name || null;

// ---------- Fristen ----------

const deadlinesOf = (key) => named().find((v) => v.key === key)?.deadlines || [];
function setDeadlines(v, list) {
  const entry = named().find((x) => x.key === v.key) || { key: v.key, plate: v.plate, name: v.name || null };
  setSetting('vehicles', [...named().filter((x) => x.key !== v.key), { ...entry, deadlines: list }]);
}

/** Fällige und überfällige Fristen aller Autos (für die Übersicht) */
export function dueDeadlines(now = today()) {
  return vehicles().flatMap((v) => deadlinesOf(v.key).map((d) => ({ vehicle: v, deadline: d, status: deadlineStatus(d, now) })))
    .filter((x) => x.status !== 'ok')
    .sort((a, b) => (a.deadline.date < b.deadline.date ? -1 : 1));
}

export const deadlineTitle = (v, d) => `${deadlineType(d.type).icon} ${d.type === 'sonstiges' && d.note ? d.note : deadlineType(d.type).name} · ${v.name || v.plate}`;
export const deadlineWhen = (d, now = today()) => (d.date < now ? `überfällig seit ${fmtDate(d.date)}`
  : daysBetween(now, d.date) > 60 ? `fällig am ${fmtDate(d.date)}` : `fällig ${fmtRelative(d.date, now)} (${fmtDate(d.date)})`);

function DeadlineEditor({ close, vehicle, deadline }) {
  const [type, setType] = useState(deadline?.type || 'hu');
  const [date, setDate] = useState(deadline?.date || null);
  const [note, setNote] = useState(deadline?.note || '');
  const list = deadlinesOf(vehicle.key);
  const others = list.filter((d) => d.id !== deadline?.id);
  const store = (patch) => setDeadlines(vehicle, [...others, { id: deadline?.id || `f${Date.now()}`, type, date, note: note.trim() || null, ...patch }]);
  const done = () => {
    const next = nextDeadline({ type }, today());
    if (next) { store({ date: next }); toast(`Erledigt – nächster Termin ${fmtDate(next)}`); } else { setDeadlines(vehicle, others); toast('Erledigt'); }
    close(true);
  };
  return html`
    <${Sheet} title=${deadline ? 'Frist' : 'Frist hinzufügen'} close=${() => close(undefined)} onSave=${() => { store({}); close(true); }} saveDisabled=${!date}>
      <${Section} footer=${type === 'hu' ? 'Der Monat steht auf der Plakette am hinteren Kennzeichen. Die App erinnert 2 Monate vorher in der Übersicht.' : 'Die App erinnert rechtzeitig vorher in der Übersicht.'}>
        <${Select} label="Art" value=${type} onChange=${(v) => setType(v || 'hu')} options=${DEADLINE_TYPES.map((t) => ({ value: t.id, label: `${t.icon} ${t.name}` }))} />
        <${DateInput} label="Fällig am" value=${date} onChange=${setDate} />
        <${TextInput} label="Notiz" placeholder=${type === 'sonstiges' ? 'z. B. Parkausweis verlängern' : 'optional'} value=${note} onInput=${setNote} />
      <//>
      ${deadline && html`
        <${Section} footer=${nextDeadline({ type }, today()) ? `„Erledigt“ setzt den nächsten Termin auf den ${fmtDate(nextDeadline({ type }, today()))}.` : null}>
          <${Row} onClick=${done} chevron=${false}><span class="grow link-text strong">Erledigt</span><//>
          <${Row} onClick=${() => { setDeadlines(vehicle, others); close(true); }} chevron=${false}><span class="grow danger">Frist löschen</span><//>
        <//>`}
    <//>`;
}

function DeadlinesSection({ vehicle }) {
  const [, force] = useState(0);
  const now = today();
  const list = [...deadlinesOf(vehicle.key)].sort((a, b) => (a.date < b.date ? -1 : 1));
  const open = async (deadline) => { if (await openSheet(DeadlineEditor, { vehicle, deadline })) force((x) => x + 1); };
  return html`
    <${Section} header="Fristen" footer=${list.length ? null : 'Trage HU/TÜV, Inspektion oder Reifenwechsel ein – die Übersicht erinnert dich rechtzeitig.'}>
      ${list.map((d) => {
        const st = deadlineStatus(d, now);
        return html`
          <${Row} onClick=${() => open(d)}>
            <span class="row-icon">${deadlineType(d.type).icon}</span>
            <span class="grow">${d.type === 'sonstiges' && d.note ? d.note : deadlineType(d.type).name}<br />
              <span class=${`small ${st === 'ok' ? 'muted' : st === 'overdue' ? 'negative' : 'warning'}`}>${deadlineWhen(d, now)}</span></span>
          <//>`;
      })}
      <${Row} onClick=${() => open(null)} chevron=${false}><span class="grow link-text">＋ Frist hinzufügen</span><//>
    <//>`;
}

/** Alle Fahrzeuge: selbst angelegt, aus Verträgen und aus Umsätzen der letzten zwei Jahre */
export function vehicles() {
  const map = new Map();
  const add = (plate) => {
    const key = plateKey(plate);
    if (key && !map.has(key)) map.set(key, { key, plate });
  };
  for (const v of named()) if (!v.hidden) add(v.plate);
  for (const c of state.contracts) if (c.plate) add(c.plate);
  const since = addMonths(today(), -24);
  for (const t of state.transactions) if (t.date >= since && t.amount < 0) { const p = plateOf(t); if (p) add(p); }
  const hidden = new Set(named().filter((v) => v.hidden).map((v) => v.key));
  return [...map.values()].filter((v) => !hidden.has(v.key)).map((v) => ({ ...v, name: nameOf(v.key) }));
}

const typeOf = (t) => costType(t, t.contractId ? contractById(t.contractId)?.category : null);

/**
 * Kosten eines Autos pro Jahr.
 * Laufende Verträge (Kfz-Steuer, Versicherung …) zählen mit ihrem Jahresbetrag laut Vertrag –
 * so stören Beitragsänderungen, Zahlweise-Wechsel oder Nachzahlungen nicht.
 * Alles andere: Zahlungen der letzten 12 Monate, jährliche Zahlungen aber nur einmal
 * (sonst zählen z. B. Werkstattrechnungen vom 10.12. letzten Jahres und vom 01.12. dieses Jahres doppelt).
 */
function costsOf(key, from = addMonths(today(), -12)) {
  const byType = Object.fromEntries(COST_TYPES.map((ct) => [ct.id, 0]));
  const contractType = (c) => costType({ counterparty: c.name, purpose: '', category: c.category }, c.category);
  // Kfz-Steuer wird höchstens vierteljährlich gezahlt – als „monatlich“ erkannt ist der Rhythmus falsch:
  // dann lieber die echten Zahlungen der letzten 12 Monate nehmen
  const plausible = (c) => contractType(c) !== 'steuer' || interval(c.interval).monthlyFactor <= 1 / 3;
  const contracts = state.contracts.filter((c) => plateKey(c.plate) === key && contractActive(c) && c.amount > 0 && plausible(c));
  const covered = new Set(contracts.map(contractType));
  const ids = new Set(contracts.map((c) => c.id));
  const yearly = contracts.map((c) => ({ c, type: contractType(c), amount: c.amount * interval(c.interval).monthlyFactor * 12 }));
  for (const y of yearly) byType[y.type] += y.amount;

  const all = state.transactions.filter((t) => t.amount < 0 && t.date >= from && !t.planned && plateKey(plateOf(t)) === key)
    .sort((a, b) => (a.date < b.date ? 1 : -1));
  // Zahlungen laufender Verträge – und gleichartige ohne Vertrag (z. B. dieselbe Versicherung) – stecken schon im Vertragsbetrag
  const rest = all.filter((t) => !ids.has(t.contractId) && !(['steuer', 'versicherung'].includes(typeOf(t)) && covered.has(typeOf(t))));
  const tx = rest.filter((t) => !rest.some((n) => n !== t && n.date > t.date && daysBetween(t.date, n.date) >= 300
    && Math.abs(n.amount - t.amount) <= Math.abs(t.amount) * 0.1 && typeOf(n) === typeOf(t) && (n.counterparty || '') === (t.counterparty || '')));
  for (const t of tx) byType[typeOf(t)] -= t.amount;
  for (const k of Object.keys(byType)) byType[k] = round2(byType[k]);
  return { tx, yearly, byType, total: round2(sum(Object.values(byType))) };
}

/** Kfz-Kosten ohne erkennbares Auto (letzte 12 Monate) */
function unassigned() {
  const from = addMonths(today(), -12);
  return state.transactions.filter((t) => t.amount < 0 && t.date >= from && !t.planned && !plateOf(t)
    && VEHICLE_CATS.has(t.category) && isVehicleCost(t) && ['steuer', 'versicherung', 'werkstatt'].includes(typeOf(t)))
    .sort((a, b) => (a.date < b.date ? 1 : -1));
}

/** Summe der Kfz-Kosten eines Autos in den letzten 12 Monaten */
export const vehicleCosts = (key) => costsOf(key).total;

const label = (v) => v.name ? `${v.name} (${v.plate})` : v.plate;

async function assign(t) {
  const list = vehicles();
  if (!list.length) { openSheet(VehicleEditor, {}); return; }
  const key = await chooseAction(`Zu welchem Auto gehört „${t.counterparty || t.purpose}“?`, [
    ...list.map((v) => ({ label: label(v), value: v.key })),
    { label: '＋ Neues Auto', value: '__new' },
  ]);
  if (!key) return;
  const plate = key === '__new' ? await openSheet(VehicleEditor, {}) : list.find((v) => v.key === key).plate;
  if (!plate) return;
  const c = t.contractId ? contractById(t.contractId) : null;
  if (c && !c.plate) {
    // Gehört zu einem Vertrag: dann gleich den ganzen Vertrag dem Auto zuordnen
    update('contracts', c, { plate });
    toast(`Vertrag ${c.name} → ${plate}`);
  } else {
    update('transactions', t, { plate });
    toast(`Zugeordnet: ${plate}`);
  }
}

export function VehicleEditor({ close, vehicle }) {
  const [plate, setPlate] = useState(vehicle?.plate || '');
  const [name, setName] = useState(vehicle?.name || '');
  const saveVehicle = () => {
    const p = (findPlate(`Kennzeichen ${plate}`) || plate).trim().toUpperCase();
    const key = plateKey(p);
    if (!key) return;
    const rest = named().filter((v) => v.key !== key && v.key !== vehicle?.key);
    const old = named().find((v) => v.key === vehicle?.key || v.key === key);
    setSetting('vehicles', [...rest, { ...old, key, plate: p, name: name.trim() || null, hidden: undefined }]);
    close(p);
  };
  return html`
    <${Sheet} title=${vehicle ? 'Auto bearbeiten' : 'Auto hinzufügen'} close=${() => close(undefined)} onSave=${saveVehicle} saveDisabled=${!plateKey(plate)}>
      <${Section} footer="Steht das Kennzeichen im Verwendungszweck (z. B. bei Kfz-Steuer oder Versicherung), ordnet die App die Zahlungen automatisch zu.">
        <${TextInput} label="Kennzeichen" placeholder="z. B. AB-CD 123" value=${plate} onInput=${setPlate} />
        <${TextInput} label="Name" placeholder="z. B. Kombi, Auto von Anna" value=${name} onInput=${setName} />
      <//>
    <//>`;
}

export function VehiclesList() {
  const list = vehicles().map((v) => ({ ...v, costs: costsOf(v.key) })).sort((a, b) => b.costs.total - a.costs.total);
  const open = unassigned();
  return html`
    <${Page} title="Fahrzeuge" backTo="" backLabel="Übersicht"
      actions=${html`<button class="icon-btn" aria-label="Auto hinzufügen" onClick=${() => openSheet(VehicleEditor, {})}>＋</button>`}>
      ${!list.length && !open.length && html`<${Empty} icon="🚗" title="Noch keine Fahrzeuge"
        text="Sobald ein Kennzeichen in Kfz-Steuer oder Versicherung auftaucht, erscheint das Auto hier. Du kannst Autos auch selbst anlegen." />`}
      ${list.length > 0 && html`
        <${Section} header="Kosten pro Jahr" footer=${list.length > 1 ? `Zusammen: ${euro(sum(list.map((v) => v.costs.total)))}` : null}>
          ${list.map((v) => html`
            <${Row} href=${link('fahrzeug', v.key)}>
              <span class="row-icon">🚗</span>
              <span class="grow ellipsis"><span class="ellipsis">${v.name || v.plate}</span>
                <span class="muted small">${v.name ? `${v.plate} · ` : ''}${COST_TYPES.filter((ct) => v.costs.byType[ct.id] > 0).map((ct) => `${ct.name} ${euro(v.costs.byType[ct.id])}`).join(' · ') || 'keine Zahlungen'}</span></span>
              <span class="num">${euro(v.costs.total)}</span>
            <//>`)}
        <//>`}
      ${open.length > 0 && html`
        <${Section} header="Kfz-Kosten ohne Auto" footer="Hier stand kein Kennzeichen im Verwendungszweck. Tippe, um die Zahlung einem Auto zuzuordnen – gehört sie zu einem Vertrag, gilt das für alle Zahlungen des Vertrags.">
          ${open.map((t) => html`
            <${Row} onClick=${() => assign(t)}>
              <span class="row-icon">${COST_TYPES.find((ct) => ct.id === typeOf(t)).icon}</span>
              <span class="grow ellipsis"><span class="ellipsis">${t.counterparty || t.purpose}</span><span class="muted small">${fmtDate(t.date)}${t.contractId ? ` · ${contractById(t.contractId)?.name || ''}` : ''}</span></span>
              <span class="num">${euro(t.amount)}</span>
            <//>`)}
        <//>`}
    <//>`;
}

export function VehicleDetail({ id }) {
  const v = vehicles().find((x) => x.key === id);
  if (!v) return html`<${Page} title="Fahrzeug" backTo="fahrzeuge"><${Empty} icon="🤷" title="Fahrzeug nicht gefunden" /><//>`;
  const { tx, yearly, byType, total } = costsOf(v.key);
  const contracts = state.contracts.filter((c) => plateKey(c.plate) === v.key);
  const all = state.transactions.filter((t) => t.amount < 0 && !t.planned && plateKey(plateOf(t)) === v.key)
    .sort((a, b) => (a.date < b.date ? 1 : -1)).slice(0, 30);
  const remove = async () => {
    const choice = await chooseAction(`${label(v)} ausblenden?`, [{ label: 'Ausblenden', value: 'hide', destructive: true }]);
    if (!choice) return;
    setSetting('vehicles', [...named().filter((x) => x.key !== v.key), { key: v.key, plate: v.plate, name: v.name, hidden: true }]);
    location.hash = '#/fahrzeuge';
  };
  return html`
    <${Page} title=${v.name || v.plate} backTo="fahrzeuge" backLabel="Fahrzeuge"
      actions=${html`<button class="link" onClick=${() => openSheet(VehicleEditor, { vehicle: v })}>Bearbeiten</button>`}>
      <${Section} header="Kosten pro Jahr" footer=${[yearly.length && `Verträge mit ihrem Jahresbetrag (${yearly.map((y) => `${y.c.name} ${euro(y.amount)}`).join(', ')})`, tx.length && `übrige Kosten aus den letzten 12 Monaten (${tx.length} ${tx.length === 1 ? "Zahlung" : "Zahlungen"})`].filter(Boolean).join('; ') + '.'}>
        <${Labeled} label="Kennzeichen" value=${v.plate} />
        ${COST_TYPES.filter((ct) => byType[ct.id] > 0).map((ct) => html`<${Labeled} label=${`${ct.icon} ${ct.name}`} value=${euro(byType[ct.id])} />`)}
        <${Labeled} label="Gesamt" value=${html`<b>${euro(total)}</b>`} />
      <//>
      <${DeadlinesSection} vehicle=${v} />
      ${contracts.length > 0 && html`
        <${Section} header="Verträge">
          ${contracts.map((c) => html`
            <${Row} href=${link('vertrag', c.id)}>
              <span class="grow ellipsis"><span class="ellipsis">${c.name}</span><span class="muted small">${interval(c.interval).name}${contractActive(c) ? '' : ' · beendet'}</span></span>
              <span class="num">${euro(c.amount)}</span>
            <//>`)}
        <//>`}
      ${all.length > 0 && html`<${Section} header="Zahlungen">${all.map((t) => html`<${TransactionRow} t=${t} showDate=${true} />`)}<//>`}
      <p class="center"><button class="link small danger" onClick=${remove}>Fahrzeug ausblenden</button></p>
    <//>`;
}
