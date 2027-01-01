// Bankverbindung: Einrichtung (Worker), Bank verbinden, Konten zuordnen, Umsätze abrufen.

import { html, useEffect, useState } from '../lib.js';
import { Labeled, Row, Section, Select, Sheet, TextInput, Toggle } from '../components.js';
import {
  BankError, bankConfig, daysLeft, bankConfigured, bankSessions, clearRedirect, createAccountFor, finishAuthorization, linkAccount, listBanks,
  newToken, pendingRedirect, redirectUrl, removeSession, startAuthorization, syncAll, testWorker,
} from '../bank.js';
import { setSetting, setting, state } from '../store.js';
import { confirmDestructive, openSheet, toast } from '../ui.js';
import { fmtDate, fmtDateLong, fmtRelative } from '../util.js';

const message = (e) => (e instanceof BankError ? e.message : `Unerwarteter Fehler: ${e?.message || e}`);

async function copy(text, label) {
  try {
    await navigator.clipboard.writeText(text);
    toast(`${label} kopiert`);
  } catch {
    toast('Kopieren nicht möglich – bitte den Text markieren und kopieren');
  }
}

function summary(result) {
  const parts = [`${result.added} neue Umsätze`];
  if (result.skipped) parts.push(`${result.skipped} schon vorhanden`);
  if (result.expired.length) parts.push(`Freigabe abgelaufen: ${result.expired.join(', ')}`);
  return parts.join(', ');
}

// ---------- Automatischer Abruf ----------

// Banken erlauben ohne Anmeldung nur ca. 4 Abrufe pro Tag (PSD2) – daher höchstens alle 6 Stunden
export const AUTO_SYNC_HOURS = 6;
let autoRunning = false;
let lastAttempt = 0;

/** Beim Öffnen bzw. Zurückkehren in die App neue Umsätze abrufen, wenn der letzte Abruf lange genug her ist */
export async function autoSync(now = Date.now()) {
  if (autoRunning || !bankConfigured() || !setting('bankAutoSync', true)) return null;
  const sessions = bankSessions().filter((s) => s.accounts.some((a) => a.accountId) && (daysLeft(s) ?? 0) >= 0);
  if (!sessions.length) return null;
  const last = Date.parse(setting('bankLastSync', '') || '') || 0;
  const wait = AUTO_SYNC_HOURS * 3600000;
  if (now - last < wait || now - lastAttempt < wait) return null;
  autoRunning = true;
  lastAttempt = now;
  try {
    const result = await syncAll();
    if (result.added) toast(`${result.added} neue Umsätze von der Bank abgerufen`);
    else if (result.expired.length) toast(`Bankfreigabe abgelaufen: ${result.expired.join(', ')} – unter Konten erneuern`);
    return result;
  } catch (e) {
    toast(`Automatischer Abruf: ${message(e)}`);
    return null;
  } finally {
    autoRunning = false;
  }
}

// ---------- Abschnitt auf der Konten-Seite ----------

/** Zeilen für den Bereich „Umsätze holen“ auf der Konten-Seite */
export function BankRows() {
  const [busy, setBusy] = useState(null);
  const sessions = bankSessions();
  const last = setting('bankLastSync', null);

  if (!bankConfigured()) {
    return html`
      <${Row} onClick=${() => openSheet(BankSetupSheet, {})}>
        <span class="row-icon">🏦</span>
        <span class="grow">Bank verbinden<br /><span class="muted small">${bankConfig().url ? 'Zugangscode nach der Wiederherstellung neu eintragen' : 'Umsätze automatisch abrufen (einmalige Einrichtung)'}</span></span>
      <//>`;
  }
  const sync = async () => {
    setBusy('Wird abgerufen …');
    try {
      toast(summary(await syncAll({ onProgress: setBusy })));
    } catch (e) {
      toast(message(e));
    } finally {
      setBusy(null);
    }
  };
  const lastText = last ? `${fmtRelative(last.slice(0, 10))}, ${new Date(last).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })} Uhr` : 'noch nie';
  return html`
    ${sessions.map((s) => html`
      <${Row} onClick=${() => openSheet(BankSessionSheet, { sessionId: s.id })}>
        <span class="row-icon">🏦</span>
        <span class="grow ellipsis"><span>${s.bank}</span>
          ${daysLeft(s) !== null && daysLeft(s) < 14
            ? html`<span class="negative small">${daysLeft(s) < 0 ? 'Freigabe abgelaufen – neu verbinden' : `Freigabe endet am ${fmtDate(s.validUntil.slice(0, 10))} – erneuern`}</span>`
            : html`<span class="muted small">Zuletzt abgerufen ${lastText}</span>`}</span>
      <//>`)}
    ${sessions.length > 0 && html`
      <${Row} onClick=${busy ? null : sync} chevron=${false}><span class="row-icon">🔄</span><span class="grow link-text">${busy || 'Jetzt abrufen'}</span><//>`}
    ${sessions.length === 0 && html`
      <${Row} onClick=${() => openSheet(BankPickerSheet, {})}><span class="row-icon">🏦</span><span class="grow">Bank verbinden</span><//>`}
    <${Row} onClick=${() => openSheet(BankManageSheet, {})}><span class="row-icon">⚙️</span><span class="grow">Bankverbindung verwalten</span><//>`;
}

/** Selten gebrauchte Funktionen der Bankverbindung */
export function BankManageSheet({ close }) {
  const [, force] = useState(0);
  const sessions = bankSessions();
  return html`
    <${Sheet} title="Bankverbindung" close=${() => close()} cancelLabel="Fertig">
      <${Section} footer=${`Banken erlauben ohne Anmeldung nur wenige Abrufe pro Tag – automatisch daher höchstens alle ${AUTO_SYNC_HOURS} Stunden.`}>
        <${Toggle} label="Beim Öffnen automatisch abrufen" checked=${setting('bankAutoSync', true)} onChange=${(v) => { setSetting('bankAutoSync', v); force((x) => x + 1); }} />
      <//>
      <${Section} header="Banken">
        ${sessions.map((s) => html`
          <${Row} onClick=${() => openSheet(BankSessionSheet, { sessionId: s.id })}>
            <span class="grow ellipsis"><span>${s.bank}</span>
              <span class="muted small">${s.accounts.filter((a) => a.accountId).length} von ${s.accounts.length} Konten zugeordnet${s.validUntil ? ` · Freigabe bis ${fmtDate(s.validUntil.slice(0, 10))}` : ''}</span></span>
          <//>
          ${daysLeft(s) !== null && daysLeft(s) < 14 && html`
            <${Row} onClick=${() => openSheet(BankPickerSheet, { query: s.bank })} chevron=${false}><span class="grow link-text">${s.bank} neu verbinden</span><//>`}`)}
        <${Row} onClick=${() => openSheet(BankPickerSheet, {})} chevron=${false}><span class="grow link-text">＋ Weitere Bank verbinden</span><//>
      <//>
      <${Section} footer="Nur nötig, wenn die Bank nach der Freigabe in Safari statt in der App gelandet ist.">
        <${Row} onClick=${() => openSheet(BankCodeSheet, {})}><span class="grow">Freigabe-Code einfügen</span><//>
      <//>
      <${Section}>
        <${Row} onClick=${() => openSheet(BankSetupSheet, {})}><span class="grow">Einrichtung (Worker, Zugangscode)</span><//>
      <//>
    <//>`;
}

// ---------- Einrichtung ----------

export function BankSetupSheet({ close }) {
  const config = bankConfig();
  // Aus einer Sicherung: Worker-Adresse bekannt, Zugangscode (steht nicht in der Datei) fehlt
  const [restored] = useState(!!config.url && !config.token);
  const [url, setUrl] = useState(config.url);
  const [token, setToken] = useState(config.token || (restored ? '' : newToken()));
  const [workerCode, setWorkerCode] = useState(null);
  const [pem, setPem] = useState(null);
  const [status, setStatus] = useState(null);
  const [testing, setTesting] = useState(false);

  useEffect(() => {
    // Zugangscode sofort merken, damit er beim erneuten Öffnen gleich bleibt
    if (token && !config.token) setSetting('bankToken', token);
    fetch('./bank-worker.js').then((r) => r.text()).then(setWorkerCode).catch(() => setWorkerCode(null));
  }, []);

  const choosePem = () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.style.display = 'none';
    document.body.appendChild(input);
    input.onchange = async () => {
      const file = input.files?.[0];
      input.remove();
      if (!file) return;
      const text = await file.text();
      if (!/-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(text)) { toast('Das ist keine Schlüsseldatei (.pem).'); return; }
      setPem(text.trim());
    };
    input.click();
  };

  const save = () => {
    setSetting('bankWorkerUrl', url.trim());
    setSetting('bankToken', token.trim());
  };

  const test = async () => {
    setTesting(true);
    setStatus(null);
    try {
      const count = await testWorker({ url: url.trim(), token: token.trim() });
      save();
      setStatus({ ok: true, text: `Verbindung klappt – ${count} Banken in Deutschland verfügbar.` });
    } catch (e) {
      setStatus({ ok: false, text: message(e) });
    } finally {
      setTesting(false);
    }
  };

  return html`
    <${Sheet} title="Bankverbindung einrichten" close=${() => close()} onSave=${() => { save(); close(true); }} saveDisabled=${!url.trim() || !token.trim()}>
      ${restored && html`<${Section}><div class="row hint"><span class="hint-icon">🔑</span><span>Der Zugangscode steht aus Sicherheitsgründen nicht in der Sicherung. Trage unter 3. den APP_TOKEN deines Workers ein – oder setze dort und im Worker einen neuen.</span></div><//>`}
      <${Section} header="1. Enable Banking" footer=${`Anwendung im Control Panel von enablebanking.com anlegen (Production). Als Redirect-URL eintragen: ${redirectUrl()}`}>
        <${Row} onClick=${() => copy(redirectUrl(), 'Redirect-URL')} chevron=${false}><span class="grow link-text">Redirect-URL kopieren</span><//>
      <//>

      <${Section} header="2. Cloudflare-Worker anlegen"
        footer="dash.cloudflare.com → Workers & Pages → Erstellen → „Hello World“-Worker → Bereitstellen → Code bearbeiten → alles ersetzen durch den kopierten Code → Bereitstellen.">
        <${Row} onClick=${workerCode ? () => copy(workerCode, 'Worker-Code') : null} chevron=${false}>
          <span class="grow link-text">${workerCode ? 'Worker-Code kopieren' : 'Worker-Code wird geladen …'}</span>
        <//>
      <//>

      <${Section} header="3. Einstellungen im Worker"
        footer="Im Worker: Einstellungen → Variablen und Geheimnisse → Hinzufügen. EB_APP_ID als Text, EB_PRIVATE_KEY und APP_TOKEN als Geheimnis (Secret). Danach erneut bereitstellen.">
        <div class="row stack"><b>EB_APP_ID</b><span class="muted small">Application ID aus Enable Banking</span></div>
        <${Row} onClick=${choosePem} chevron=${false}>
          <span class="grow stack"><span class="link-text">${pem ? 'Andere .pem-Datei wählen' : 'EB_PRIVATE_KEY: .pem-Datei auswählen'}</span>
          <span class="muted small">Die Datei wird nur zum Kopieren gelesen und nicht gespeichert.</span></span>
        <//>
        ${pem && html`<${Row} onClick=${() => copy(pem, 'Schlüssel')} chevron=${false}><span class="grow link-text">Schlüssel kopieren</span><//>`}
        <${TextInput} label="APP_TOKEN" value=${token} onInput=${(v) => { setToken(v); setSetting('bankToken', v.trim()); }} />
        <${Row} onClick=${() => copy(token, 'Zugangscode')} chevron=${false}><span class="grow link-text">Zugangscode kopieren</span><//>
      <//>

      <${Section} header="4. Worker-Adresse" footer="Steht oben auf der Seite des Workers, z. B. https://meingeld-bank.deinname.workers.dev">
        <${TextInput} label="Adresse" value=${url} onInput=${setUrl} placeholder="https://….workers.dev" inputMode="url" />
        <${Row} onClick=${testing || !url.trim() ? null : test} chevron=${false}><span class="grow link-text">${testing ? 'Wird geprüft …' : 'Verbindung testen'}</span><//>
        ${status && html`<div class="row"><span class=${status.ok ? 'positive' : 'danger'}>${status.ok ? '✓ ' : ''}${status.text}</span></div>`}
      <//>
    <//>`;
}

// ---------- Bank auswählen ----------

export function BankPickerSheet({ close, query: initialQuery = 'Sparkasse' }) {
  const [banks, setBanks] = useState(null);
  const [error, setError] = useState(null);
  const [query, setQuery] = useState(initialQuery);
  const [starting, setStarting] = useState(null);

  useEffect(() => {
    listBanks('DE').then(setBanks).catch((e) => setError(message(e)));
  }, []);

  const start = async (bank) => {
    setStarting(bank.name);
    try {
      await startAuthorization(bank);
    } catch (e) {
      setError(message(e));
      setStarting(null);
    }
  };

  const q = query.trim().toLowerCase();
  const shown = (banks || []).filter((b) => !q || b.name.toLowerCase().includes(q)).slice(0, 60);
  return html`
    <${Sheet} title="Bank verbinden" close=${() => close()}>
      <${Section} footer="Du wirst zur Anmeldeseite deiner Bank weitergeleitet und bestätigst die Freigabe mit einer TAN. Danach geht es automatisch zurück in die App.">
        <${TextInput} label="Suche" value=${query} onInput=${setQuery} placeholder="Name der Bank" />
      <//>
      <${Section}>
        ${error && html`<div class="row danger">${error}</div>`}
        ${!banks && !error && html`<div class="row muted">Banken werden geladen …</div>`}
        ${banks && !shown.length && html`<div class="row muted">Keine Bank gefunden</div>`}
        ${shown.map((b) => html`
          <${Row} onClick=${starting ? null : () => start(b)}>
            <span class="grow">${b.name}</span>${starting === b.name && html`<span class="muted small">wird geöffnet …</span>`}
          <//>`)}
      <//>
    <//>`;
}

// ---------- Freigabe abschließen ----------

/** Code aus der Rücksprung-Adresse von Hand einfügen (wenn die Bank im Browser statt in der App zurückgekehrt ist) */
export function BankCodeSheet({ close, code: initial = '' }) {
  const [code, setCode] = useState(initial);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const value = code.includes('code=') ? new URL(code.trim(), location.href).searchParams.get('code') : code.trim();
      const session = await finishAuthorization(value);
      close(true);
      openSheet(BankSessionSheet, { sessionId: session.id });
    } catch (e) {
      setError(message(e));
      setBusy(false);
    }
  };
  return html`
    <${Sheet} title="Freigabe-Code" close=${() => close()} onSave=${submit} saveLabel=${busy ? '…' : 'Weiter'} saveDisabled=${busy || !code.trim()}>
      <${Section} footer="Den Code (oder die ganze Adresse mit „code=…“) von der Seite einfügen, auf die die Bank zurückgeleitet hat. Der Code ist nur wenige Minuten gültig.">
        <${TextInput} label="Code" value=${code} onInput=${setCode} multiline />
        ${error && html`<div class="row danger">${error}</div>`}
      <//>
    <//>`;
}

/** Rückkehr von der Bank in einem Browser ohne Einrichtung (z. B. Safari statt Home-Bildschirm-App): Code zum Kopieren anzeigen */
function BankCodeHandoverSheet({ close, code }) {
  return html`
    <${Sheet} title="Freigabe erhalten" close=${() => close()} cancelLabel="Fertig">
      <${Section} footer="Die Bank hat in den Browser statt in die App zurückgeleitet. Kopiere den Code, öffne QuantumCash vom Home-Bildschirm und füge ihn unter Konten → Bankverbindung → „Freigabe-Code einfügen“ ein. Der Code ist nur wenige Minuten gültig.">
        <div class="row mono small" style="word-break: break-all">${code}</div>
        <${Row} onClick=${() => copy(code, 'Code')} chevron=${false}><span class="grow link-text">Code kopieren</span><//>
      <//>
    <//>`;
}

/** Beim App-Start: Rücksprung von der Bank verarbeiten */
export async function handleBankRedirect() {
  const r = pendingRedirect();
  if (!r) return;
  clearRedirect();
  await new Promise((resolve) => setTimeout(resolve, 300)); // bis die Oberfläche bereit ist (Hinweise, Dialoge)
  if (r.error) { toast(`Freigabe abgebrochen${r.description ? `: ${r.description}` : ''}`); return; }
  const pending = setting('bankPending', null);
  if (!bankConfigured() || !pending || (r.state && pending.state !== r.state)) {
    openSheet(BankCodeHandoverSheet, { code: r.code });
    return;
  }
  try {
    const session = await finishAuthorization(r.code);
    toast(`${session.bank} verbunden`);
    openSheet(BankSessionSheet, { sessionId: session.id });
  } catch (e) {
    toast(message(e));
  }
}

// ---------- Verbundene Bank ----------

const NEW = '__neu';

export function BankSessionSheet({ close, sessionId }) {
  const [, force] = useState(0);
  const [busy, setBusy] = useState(null);
  const session = bankSessions().find((s) => s.id === sessionId);
  if (!session) return html`<${Sheet} title="Bank" close=${() => close()} cancelLabel="Fertig"><${Section}><div class="row muted">Nicht mehr verbunden</div><//><//>`;

  const options = [...state.accounts.map((a) => ({ value: a.id, label: a.name })), { value: NEW, label: '＋ Neues Konto anlegen' }];
  const choose = (link, value) => {
    if (value === NEW) createAccountFor(session.id, link);
    else linkAccount(session.id, link.uid, value);
    force((x) => x + 1);
  };
  const sync = async () => {
    setBusy('Umsätze werden abgerufen …');
    try {
      toast(summary(await syncAll({ onProgress: setBusy })));
      close(true);
    } catch (e) {
      toast(message(e));
      setBusy(null);
    }
  };
  const disconnect = async () => {
    if (!(await confirmDestructive(`Verbindung zu ${session.bank} trennen? Bereits abgerufene Umsätze bleiben erhalten.`, 'Trennen'))) return;
    await removeSession(session.id);
    close(true);
  };
  const linked = session.accounts.some((a) => a.accountId);
  return html`
    <${Sheet} title=${session.bank} close=${() => close()} cancelLabel="Fertig">
      <${Section} header="Konten" footer="Wähle, in welches Konto der App die Umsätze kommen. Umsätze, die du schon per CSV importiert hast, werden erkannt und nicht doppelt angelegt.">
        ${session.accounts.map((a) => html`
          <div class="row stack"><b>${a.name}</b><span class="muted small mono">${a.iban || ''}</span></div>
          <${Select} label="App-Konto" value=${a.accountId} allowNone noneLabel="Nicht abrufen" options=${options} onChange=${(v) => choose(a, v)} />`)}
      <//>
      <${Section}>
        ${session.validUntil && html`<${Labeled} label="Freigabe gültig bis" value=${fmtDateLong(session.validUntil.slice(0, 10))} />`}
        <${Row} onClick=${busy || !linked ? null : sync} chevron=${false}><span class="grow link-text">${busy || 'Umsätze jetzt abrufen'}</span><//>
        <${Row} onClick=${disconnect} chevron=${false}><span class="grow danger">Verbindung trennen</span><//>
      <//>
    <//>`;
}
