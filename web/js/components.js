// Wiederverwendbare Bausteine im Stil einer iPhone-App.

import { html, useEffect, useState } from './lib.js';
import { merchantIcon } from './logic/categorizer.js';
import { logoUrl, merchantDomain } from './logic/logos.js';
import { setting } from './store.js';
import { category, utilityKind } from './logic/categories.js';
import { back } from './ui.js';
import { euro, fmtInputNumber, parseInputNumber, sum } from './util.js';

// ---------- Seiten ----------

export function Page({ title, backTo, backLabel = 'Zurück', actions, children, large = true, sub = null }) {
  return html`
    <div class="page">
      <header class="nav">
        <div class="nav-row">
          ${backTo !== undefined
            ? html`<button class="nav-back" onClick=${() => back(backTo)} aria-label="Zurück">‹ ${backLabel}</button>`
            : html`<span></span>`}
          <div class="nav-actions">${actions}</div>
        </div>
        ${large ? html`<h1 class="large-title">${title}</h1>` : html`<div class="inline-title">${title}</div>`}
        ${sub}
      </header>
      <main class="content">${children}</main>
    </div>`;
}

export function Section({ header, footer, children, className = '' }) {
  return html`
    <section class="section ${className}">
      ${header && html`<div class="section-header">${header}</div>`}
      <div class="group">${children}</div>
      ${footer && html`<div class="section-footer">${footer}</div>`}
    </section>`;
}

/** Listenzeile; mit href als Link, mit onClick als Schaltfläche. */
export function Row({ href, onClick, children, chevron, className = '', ...rest }) {
  const content = html`${children}${(chevron ?? (href || onClick)) ? html`<span class="chevron">›</span>` : null}`;
  if (href) return html`<a class="row ${className}" href=${href} ...${rest}>${content}</a>`;
  if (onClick) return html`<button type="button" class="row ${className}" onClick=${onClick} ...${rest}>${content}</button>`;
  return html`<div class="row ${className}" ...${rest}>${children}</div>`;
}

export function Labeled({ label, children, value }) {
  return html`<div class="row"><span class="label">${label}</span><span class="value">${value ?? children}</span></div>`;
}

export function Empty({ icon, title, text, children }) {
  return html`
    <div class="empty">
      <div class="empty-icon">${icon}</div>
      <div class="empty-title">${title}</div>
      ${text && html`<p class="empty-text">${text}</p>`}
      ${children && html`<div class="empty-actions">${children}</div>`}
    </div>`;
}

// ---------- Darstellung ----------

export function CategoryIcon({ id, size = 36, icon, color }) {
  const c = category(id);
  return html`<span class="cat-icon" style=${{ width: `${size}px`, height: `${size}px`, background: color || c.color, fontSize: `${size * 0.5}px` }}>${icon || c.icon}</span>`;
}

/**
 * Symbol eines Umsatzes/Geschäfts: echtes Firmenlogo (wenn in den Einstellungen eingeschaltet und das Geschäft bekannt ist),
 * sonst ein Symbol nach Art des Geschäfts, sonst das Kategorie-Symbol. Lädt das Logo nicht, bleibt das Symbol.
 */
export function MerchantIcon({ category: cat, name, purpose = null, size = 40, icon }) {
  const [failed, setFailed] = useState(false);
  const domain = setting('merchantLogos', false) ? merchantDomain(name, purpose) : null;
  const fallback = icon || merchantIcon(name, purpose) || undefined;
  if (domain && !failed) {
    return html`<span class="logo-icon" style=${{ width: `${size}px`, height: `${size}px` }}>
      <img src=${logoUrl(domain)} alt="" loading="lazy" referrerpolicy="no-referrer" onError=${() => setFailed(true)}
        onLoad=${(e) => { if (e.target.naturalWidth <= 1) setFailed(true); }} /></span>`;
  }
  return html`<${CategoryIcon} id=${cat} size=${size} icon=${fallback} />`;
}

export function ContractIcon({ contract, size = 36 }) {
  const u = utilityKind(contract.utilityKind);
  if (!u) return html`<${MerchantIcon} category=${contract.category} name=${contract.provider || contract.name} size=${size} />`;
  return html`<${CategoryIcon} id=${contract.category} size=${size} icon=${u?.icon || merchantIcon(contract.provider || contract.name) || undefined} />`;
}

export function Amount({ value, className = '' }) {
  return html`<span class="amount ${value > 0 ? 'positive' : ''} ${className}">${euro(value)}</span>`;
}

export function Chip({ ok, label }) {
  return html`<span class="chip ${ok ? 'ok' : 'missing'}">${ok ? '✓' : '?'} ${label}</span>`;
}

// ---------- Formulare ----------

export function TextInput({ label, value, onInput, placeholder, type = 'text', inputMode, autocomplete = 'off', multiline }) {
  const props = {
    value: value ?? '',
    placeholder: placeholder ?? label,
    onInput: (e) => onInput(e.target.value),
    autocomplete,
    inputmode: inputMode,
    'aria-label': label,
  };
  return html`
    <label class="row field ${multiline ? 'multiline' : ''}">
      ${label && html`<span class="label">${label}</span>`}
      ${multiline ? html`<textarea rows="3" ...${props}></textarea>` : html`<input type=${type} ...${props} />`}
    </label>`;
}

/** Betragseingabe mit deutschem Komma. value: Zahl oder null */
export function AmountInput({ label, value, onChange, placeholder = '0,00' }) {
  const [text, setText] = useState(fmtInputNumber(value));
  useEffect(() => {
    if (parseInputNumber(text) !== value) setText(fmtInputNumber(value));
  }, [value]);
  return html`
    <label class="row field">
      <span class="label">${label}</span>
      <input inputmode="decimal" class="num" value=${text} placeholder=${placeholder} aria-label=${label}
        onInput=${(e) => { setText(e.target.value); onChange(parseInputNumber(e.target.value)); }} />
    </label>`;
}

/** Datumseingabe; leer = kein Datum. */
export function DateInput({ label, value, onChange }) {
  return html`
    <label class="row field">
      <span class="label">${label}</span>
      <span class="date-wrap">
        <input type="date" value=${value || ''} aria-label=${label} onInput=${(e) => onChange(e.target.value || null)} />
        ${value && html`<button type="button" class="clear" aria-label="${label} entfernen" onClick=${(e) => { e.preventDefault(); onChange(null); }}>✕</button>`}
      </span>
    </label>`;
}

export function Select({ label, value, onChange, options, allowNone, noneLabel = 'Keine' }) {
  return html`
    <label class="row field">
      <span class="label">${label}</span>
      <select value=${value ?? ''} aria-label=${label} onChange=${(e) => onChange(e.target.value === '' ? null : e.target.value)}>
        ${allowNone && html`<option value="">${noneLabel}</option>`}
        ${options.map((o) => html`<option value=${o.value}>${o.label}</option>`)}
      </select>
    </label>`;
}

export function Toggle({ label, checked, onChange }) {
  return html`
    <label class="row field toggle">
      <span class="label">${label}</span>
      <input type="checkbox" role="switch" checked=${checked} onChange=${(e) => onChange(e.target.checked)} />
    </label>`;
}

export function Segmented({ value, onChange, options }) {
  return html`
    <div class="segmented" role="tablist">
      ${options.map((o) => html`
        <button type="button" role="tab" aria-selected=${value === o.value} class=${value === o.value ? 'active' : ''}
          onClick=${() => onChange(o.value)}>${o.label}</button>`)}
    </div>`;
}

// ---------- Sheet-Rahmen ----------

export function Sheet({ title, close, onSave, saveLabel = 'Sichern', saveDisabled, children, cancelLabel = 'Abbrechen' }) {
  return html`
    <div class="sheet-page">
      <header class="sheet-header">
        <button type="button" class="link" onClick=${() => close()}>${cancelLabel}</button>
        <div class="sheet-title">${title}</div>
        ${onSave
          ? html`<button type="button" class="link strong" disabled=${saveDisabled} onClick=${onSave}>${saveLabel}</button>`
          : html`<span></span>`}
      </header>
      <div class="content">${children}</div>
    </div>`;
}

// ---------- Diagramme ----------

/** Ringdiagramm: items [{value, color, label}] */
export function Donut({ items, center, size = 200 }) {
  const total = sum(items.map((i) => i.value)) || 1;
  const r = 70;
  const c = 2 * Math.PI * r;
  let offset = 0;
  return html`
    <div class="donut" style=${{ width: `${size}px`, height: `${size}px` }}>
      <svg viewBox="0 0 200 200" role="img" aria-label="Ausgaben nach Kategorie">
        <circle cx="100" cy="100" r=${r} fill="none" stroke="var(--fill)" stroke-width="26" />
        ${items.map((item) => {
          const length = (item.value / total) * c;
          const el = html`<circle cx="100" cy="100" r=${r} fill="none" stroke=${item.color} stroke-width="26"
            stroke-dasharray=${`${Math.max(0, length - 1.5)} ${c}`} stroke-dashoffset=${-offset} transform="rotate(-90 100 100)">
            <title>${item.label}: ${euro(item.value)}</title></circle>`;
          offset += length;
          return el;
        })}
      </svg>
      <div class="donut-center">${center}</div>
    </div>`;
}

/** Gestapeltes Säulendiagramm: columns [{label, parts: [{value, color, label}]}] */
export function Bars({ columns, height = 160 }) {
  const max = Math.max(1, ...columns.map((col) => sum(col.parts.map((p) => p.value))));
  return html`
    <div class="bars" style=${{ height: `${height}px` }} role="img" aria-label="Zahlungen pro Monat">
      ${columns.map((col) => html`
        <div class="bar-col" title=${`${col.label}: ${euro(sum(col.parts.map((p) => p.value)))}`}>
          <div class="bar-stack">
            ${col.parts.map((p) => html`<div class="bar-part" style=${{ height: `${(p.value / max) * 100}%`, background: p.color }} title=${`${p.label}: ${euro(p.value)}`}></div>`)}
          </div>
          <div class="bar-label">${col.label}</div>
        </div>`)}
    </div>`;
}

/** Zahl, die beim Erscheinen und bei Änderungen sanft hoch- bzw. runterzählt */
let counted = false; // nur beim ersten Öffnen der App von 0 hochzählen
export function CountUp({ value, format = euro }) {
  const [shown, setShown] = useState(() => (counted ? value : 0));
  useEffect(() => {
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const from = shown;
    counted = true;
    if (reduce || Math.abs(value - from) < 0.005) { setShown(value); return undefined; }
    const start = performance.now();
    const ms = 900;
    let frame;
    const tick = (now) => {
      const t = Math.min(1, (now - start) / ms);
      const e = 1 - (1 - t) ** 3;
      setShown(t < 1 ? from + (value - from) * e : value);
      if (t < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [value]);
  return format(shown);
}

export function ProgressBar({ ratio, marker, color }) {
  return html`
    <div class="progress">
      <div class="progress-fill" style=${{ width: `${Math.min(1, ratio) * 100}%`, background: color }}></div>
      ${marker !== undefined && html`<div class="progress-marker" style=${{ left: `${Math.min(1, marker) * 100}%` }}></div>`}
    </div>`;
}
