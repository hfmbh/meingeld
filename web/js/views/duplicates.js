// Doppelte Umsätze anzeigen und zusammenführen

import { html } from '../lib.js';
import { Row, Section, Sheet } from '../components.js';
import { duplicatePairs, mergeDuplicate, state } from '../store.js';
import { openSheet, toast } from '../ui.js';
import { euro, fmtDate } from '../util.js';
import { inSelection } from './account-filter.js';

const SOURCE = { bank: 'Bankabruf', csv: 'CSV-Import', pdf: 'PDF-Auszug' };
const sourceName = (t) => {
  const key = String(t.id).slice(String(t.id).indexOf(':') + 1);
  return SOURCE[key.startsWith('eb-') ? 'bank' : key.startsWith('pdf-') ? 'pdf' : 'csv'];
};

export const visiblePairs = () => duplicatePairs().filter((p) => inSelection(p.keep));

/** Hinweiszeile (Umsätze, Übersicht) */
export function DuplicatesRow() {
  const pairs = visiblePairs();
  if (!pairs.length) return null;
  return html`
    <${Row} onClick=${() => openSheet(DuplicatesSheet, {})}>
      <span class="row-icon">⧉</span>
      <span class="grow">${pairs.length === 1 ? '1 doppelter Umsatz' : `${pairs.length} doppelte Umsätze`}<br />
        <span class="warning small">Gleicher Umsatz aus zwei Importen – prüfen und zusammenführen</span></span>
    <//>`;
}

function DuplicatesSheet({ close }) {
  const pairs = visiblePairs();
  const mergeAll = () => {
    for (const p of pairs) mergeDuplicate(p);
    toast(`${pairs.length} zusammengeführt`);
    close();
  };
  return html`
    <${Sheet} title="Doppelte Umsätze" close=${() => close()} cancelLabel="Fertig" onSave=${pairs.length ? mergeAll : null} saveLabel="Alle zusammenführen" saveDisabled=${!pairs.length}>
      ${!pairs.length && html`<${Section}><div class="row muted">Keine doppelten Umsätze mehr.</div><//>`}
      ${pairs.map((p) => html`
        <${Section} footer=${`Bleibt: ${sourceName(p.keep)}${state.receipts.some((r) => r.transactionId === p.keep.id) ? ' (mit Beleg)' : ''} · entfällt: ${sourceName(p.drop)}. Belege, Notizen und Zuordnungen werden übernommen, der Kontostand bleibt gleich.`}>
          <div class="row"><span class="grow ellipsis"><span class="ellipsis">${p.keep.counterparty || p.keep.purpose}</span>
            <span class="muted small">${fmtDate(p.keep.date)} · ${sourceName(p.keep)}${p.drop.date !== p.keep.date ? ` / ${fmtDate(p.drop.date)} · ${sourceName(p.drop)}` : ` und ${sourceName(p.drop)}`}</span></span>
            <span class="num">${euro(p.keep.amount)}</span></div>
          <${Row} onClick=${() => { mergeDuplicate(p); toast('Zusammengeführt'); }} chevron=${false}><span class="grow link-text">Zusammenführen</span><//>
        <//>`)}
    <//>`;
}
