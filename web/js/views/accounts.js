import { html, useEffect, useState } from '../lib.js';
import { Amount, CategoryIcon, Empty, Labeled, Page, ProgressBar, Row, Section, Segmented, Select, Sheet, TextInput, AmountInput, Toggle } from '../components.js';
import { ACCOUNT_KINDS, CATEGORIES, accountKind, category } from '../logic/categories.js';
import { decode, parse } from '../logic/csv.js';
import { parseStatement } from '../logic/statement.js';
import { loadPdf, recognize } from '../ocr.js';
import { APP_VERSION } from '../version.js';
import { KEEP_BACKUPS, markSaved, chooseFolder, folderErrorText, ensurePermission, folderSupported, forgetFolder, getFolder, writeBackup } from '../backup-folder.js';

const NEW_ACCOUNT = '__neu';

/** Fehler mit verständlicher Meldung für die Anzeige */
const userError = (message) => Object.assign(new Error(message), { userFacing: true });

const withTimeout = (promise, ms, message) => Promise.race([
  promise,
  new Promise((_, reject) => setTimeout(() => reject(userError(message)), ms)),
]);
import {
  accountById, balance, balanceToday, deleteAccount, deleteBudget, deleteEverything, exportBackup, importBackup, importRows, isIncluded,
  newAccount, save, setCurrentBalance, setSetting, setting, state, update,
} from '../store.js';
import { back, confirmDestructive, link, openSheet, toast } from '../ui.js';
import { daysBetween, euro, fmtDate, fmtDateLong, sum, today } from '../util.js';
import { loadDemo, removeDemo } from '../demo.js';
import { BankRows } from './bank.js';
import { TransactionRow } from './transactions.js';
import { budgetPeriod, budgetSpent, budgetsInSelection, salaryStarts, shiftPeriod } from './forecast.js';
import { AccountSwitch, selectedAccountId } from './account-filter.js';
import { BACKGROUNDS, COLOR_PRESETS, applyColors, readColors } from '../colors.js';
import { disableLock, enableLock, lockConfig, lockSupported, setLockAfter } from '../lock.js';

const formatIban = (iban) => (iban ? iban.replace(/\s/g, '').toUpperCase().replace(/(.{4})/g, '$1 ').trim() : '');

function readTheme() {
  try { return localStorage.getItem('mg-theme') || 'dark'; } catch { return 'dark'; }
}

export function applyTheme(theme) {
  try { localStorage.setItem('mg-theme', theme); } catch { /* privat */ }
  document.documentElement.setAttribute('data-theme', theme);
  const dark = theme === 'dark' || (theme === 'auto' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#090a10' : '#f4f5fa');
}

const IS_MOBILE = () => /iphone|ipad|android/i.test(navigator.userAgent);

/** Sicherung wiederherstellen: Datei wählen (iPhone-tauglich) und nach Rückfrage einspielen */
export function restoreBackup() {
  const input = document.createElement('input');
  input.type = 'file';
  // Kein Dateityp-Filter: iOS graut .json-Dateien je nach Speicherort sonst aus.
  // Im Dokument einhängen: Safari meldet die Auswahl sonst nicht immer zuverlässig.
  input.style.display = 'none';
  document.body.appendChild(input);
  input.addEventListener('change', async () => {
    const file = input.files?.[0];
    input.remove();
    if (file) await restoreFromFile(file);
  });
  input.addEventListener('cancel', () => input.remove());
  input.click();
}

export async function restoreFromFile(file, text) {
  try {
    text ??= await file.text();
    let data;
    try { data = JSON.parse(text); } catch { data = null; }
    if (!data || (data.app !== 'QuantumCash' && data.app !== 'MeinGeld')) {
      toast(`„${file.name}“ ist keine QuantumCash-Sicherung.`);
      return false;
    }
    const replace = state.accounts.length || state.transactions.length || state.contracts.length;
    if (replace && !(await confirmDestructive('Sicherung wiederherstellen? Alle aktuellen Daten werden dabei ersetzt.', 'Wiederherstellen'))) return false;
    toast('Sicherung wird eingespielt …');
    await importBackup(text);
    toast('Sicherung wiederhergestellt');
    return true;
  } catch (e) {
    console.error(e);
    toast(`Wiederherstellen fehlgeschlagen: ${e?.message || e}`);
    return false;
  }
}

/** Sicherung erstellen: in den festen Ordner (falls gewählt), sonst Teilen (Handy) bzw. Herunterladen */
export async function createBackup() {
  try {
    const folder = folderSupported() ? await getFolder() : null;
    if (folder) {
      // Zuerst das Schreibrecht holen, solange der Fingertipp noch „frisch“ ist
      if (!(await ensurePermission(folder))) { toast('Kein Zugriff auf den Sicherungsordner'); return false; }
      const { removed } = await writeBackup(folder, await exportBackup());
      markSaved();
      backupDone();
      toast(`Sicherung in „${folder.name}“ gespeichert${removed ? ` · ${removed} alte entfernt` : ''}`);
      return true;
    }
    const blob = await exportBackup();
    const file = (name) => new File([blob], name, { type: 'application/json' });
    if (IS_MOBILE() && navigator.canShare?.({ files: [file('x.json')] })) {
      // Feste Namen 1–3 im Wechsel: Beim Speichern in denselben Ordner „Ersetzen“ wählen,
      // dann liegen dort immer nur die letzten drei Sicherungen.
      const slot = (setting('backupSlot', 0) % KEEP_BACKUPS) + 1;
      await navigator.share({ files: [file(`QuantumCash-Sicherung-${slot}.json`)], title: 'QuantumCash-Sicherung' });
      setSetting('backupSlot', slot);
      backupDone();
      toast(`Sicherung ${slot} von ${KEEP_BACKUPS} erstellt`);
      return true;
    }
    const name = `QuantumCash-Sicherung-${today()}.json`;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    backupDone();
    toast('Sicherung erstellt');
    return true;
  } catch (e) {
    if (e?.name !== 'AbortError') toast('Sicherung fehlgeschlagen');
    return false;
  }
}

function backupDone() {
  setSetting('lastBackup', today());
  setSetting('backupDirty', false);
  if (setting('autoBackupBlocked')) setSetting('autoBackupBlocked', false);
}

/** Gibt es Änderungen seit der letzten Sicherung? */
export const backupDirty = () => !!setting('backupDirty') && (state.transactions.length > 0 || state.receipts.length > 0);

export function Accounts() {
  const [busy, setBusy] = useState(false);
  const [theme, setTheme] = useState(readTheme);
  const total = sum(state.accounts.filter((a) => a.included !== false).map((a) => balanceToday(a)));
  const lastBackup = setting('lastBackup');

  const [folder, setFolder] = useState(null);
  useEffect(() => { if (folderSupported()) getFolder().then((h) => setFolder(h || null)); }, []);

  const doExport = async () => {
    setBusy(true);
    try { await createBackup(); } finally { setBusy(false); }
  };

  const doImport = restoreBackup;

  const wipe = async () => {
    if (await confirmDestructive('Wirklich alle Konten, Umsätze, Verträge, Belege, Budgets und Regeln löschen?', 'Alles löschen')) {
      await deleteEverything();
      toast('Alle Daten gelöscht');
    }
  };

  return html`
    <${Page} title="Konten">
      <${Section} header="Konten" footer=${state.accounts.length ? `Gesamt: ${euro(total)}` : null}>
        ${!state.accounts.length && html`<div class="row muted">Noch keine Konten</div>`}
        ${state.accounts.map((a) => html`
          <${Row} href=${link('konto', a.id)}>
            <span class="row-icon">${accountKind(a.kind).icon}</span>
            <span class="grow ellipsis"><span>${a.name}</span><span class="muted small mono">${a.iban ? formatIban(a.iban) : accountKind(a.kind).name}</span></span>
            <span class=${a.included === false ? 'dim' : ''}><${Amount} value=${balanceToday(a)} /></span>
          <//>`)}
        <${Row} onClick=${() => openSheet(AccountEditor, {})} chevron=${false}><span class="grow link-text">＋ Konto anlegen</span><//>
      <//>

      <${Section} header="Umsätze holen">
        <${BankRows} />
        <${Row} onClick=${() => openSheet(ImportSheet, {})}>
          <span class="row-icon">📄</span>
          <span class="grow">Aus Datei importieren<br /><span class="muted small">CSV-Export oder PDF-Kontoauszug</span></span>
        <//>
      <//>

      <${Section} header="Sicherung & Einstellungen" footer=${state.persisted === false ? 'Hinweis: Der Browser hat dauerhaften Speicher nicht bestätigt – als App vom Home-Bildschirm öffnen hilft.' : null}>
        <${Row} onClick=${doExport} chevron=${false}>
          <span class="row-icon">💾</span>
          <span class="grow">${busy ? 'Sicherung wird erstellt …' : 'Sicherung erstellen'}<br />
            <span class=${`small ${lastBackup && !backupDirty() ? 'muted' : 'warning'}`}>${lastBackup ? `Letzte am ${fmtDateLong(lastBackup)}${backupDirty() ? ' · seitdem neue Daten' : ''}` : 'Noch keine – Daten liegen nur auf diesem Gerät'}${folder ? ` · Ordner „${folder.name}“, die letzten ${KEEP_BACKUPS}` : ''}</span>
            ${folder && setting('autoBackupBlocked') && html`<br /><span class="small warning">Automatische Sicherung braucht deine Erlaubnis – einmal hier tippen</span>`}</span>
        <//>
        <${Row} onClick=${() => openSheet(SettingsSheet, { doImport, wipe, theme, setTheme, folder, setFolder })}><span class="row-icon">⚙️</span><span class="grow">Einstellungen</span><//>
      <//>
    <//>`;
}

/** Farben: Vorlagen, eigene Akzentfarben und Hintergrund */
function ColorSettings() {
  const [c, setC] = useState(readColors);
  const update = (patch) => setC(applyColors({ ...c, ...patch }));
  const current = COLOR_PRESETS.find((p) => p.id === c.preset);
  const a1 = c.a1 || current?.a1 || COLOR_PRESETS[0].a1;
  const a2 = c.a2 || current?.a2 || COLOR_PRESETS[0].a2;
  return html`
    <${Section} header="Farben" footer="Die Akzentfarben färben Schaltflächen, Hervorhebungen und Verläufe. „Schwarz“ wirkt nur in der dunklen Darstellung.">
      <div class="row"><div class="color-presets">
        ${COLOR_PRESETS.map((p) => html`
          <button type="button" class=${`color-preset ${c.preset === p.id ? 'active' : ''}`} aria-pressed=${c.preset === p.id}
            onClick=${() => update({ preset: p.id, a1: p.a1, a2: p.a2 })}>
            <span class="swatch" style=${{ background: `linear-gradient(135deg, ${p.a1}, ${p.a2})` }}></span>${p.name}
          </button>`)}
        <button type="button" class=${`color-preset ${c.preset === 'eigene' ? 'active' : ''}`} aria-pressed=${c.preset === 'eigene'}
          onClick=${() => update({ preset: 'eigene', a1, a2 })}>
          <span class="swatch" style=${{ background: c.preset === 'eigene' ? `linear-gradient(135deg, ${a1}, ${a2})` : 'conic-gradient(red, yellow, lime, cyan, blue, magenta, red)' }}></span>Eigene
        </button>
      </div></div>
      ${c.preset === 'eigene' && html`
        <label class="row field"><span class="label">Akzentfarbe 1</span><input type="color" value=${a1} onInput=${(e) => update({ a1: e.target.value })} /></label>
        <label class="row field"><span class="label">Akzentfarbe 2</span><input type="color" value=${a2} onInput=${(e) => update({ a2: e.target.value })} /></label>`}
      <div class="row"><${Segmented} value=${c.bg} onChange=${(v) => update({ bg: v })} options=${BACKGROUNDS} /></div>
    <//>`;
}

/** Firmenlogos aus dem Internet: standardmäßig aus */
function LogoSettings() {
  const [on, setOn] = useState(setting('merchantLogos', false));
  return html`
    <${Section} header="Firmenlogos" footer="Zeigt bei bekannten Geschäften (z. B. ALDI, TOTAL, Amazon) das echte Logo. Dafür fragt die App beim Icon-Dienst von DuckDuckGo nur die Webadresse des Geschäfts ab, z. B. „aldi-nord.de“ – nie Beträge, Datum, Verwendungszweck oder Kontodaten. Jedes Logo wird nur einmal geladen und dann auf dem Gerät gespeichert. Ohne Logo bleibt das Symbol.">
      <${Toggle} label="Firmenlogos laden" checked=${on} onChange=${(v) => { setSetting('merchantLogos', v); setOn(v); }} />
    <//>`;
}

function SettingsSheet({ close, doImport, wipe, theme: initialTheme, setTheme: setPageTheme, folder: initialFolder, setFolder: setPageFolder }) {
  const [theme, setTheme] = useState(initialTheme);
  const [folder, setFolderState] = useState(initialFolder);
  const [auto, setAuto] = useState(setting('autoBackup', true));
  const setFolder = (h) => { setFolderState(h); setPageFolder(h); };
  const pick = async () => {
    try {
      const h = await chooseFolder();
      setFolder(h);
      toast(`Sicherungen gehen jetzt nach „${h.name}“`);
    } catch (e) {
      if (e?.name !== 'AbortError') { console.warn(e); toast(folderErrorText(e)); }
    }
  };
  const unpick = async () => { await forgetFolder(); setFolder(null); toast('Sicherungsordner entfernt'); };
  const folderFooter = folderSupported()
    ? `Mit festem Ordner landet jede Sicherung dort, und es bleiben nur die neuesten ${KEEP_BACKUPS}; ältere QuantumCash-Sicherungen löscht die App. Andere Dateien im Ordner bleiben unberührt. Automatisch gesichert wird beim Schließen oder Wechseln in eine andere App, wenn sich seit der letzten Sicherung etwas geändert hat.`
    : IS_MOBILE()
      ? `Die Sicherungen heißen abwechselnd „QuantumCash-Sicherung-1“ bis „-${KEEP_BACKUPS}“. Im Teilen-Menü „In Dateien sichern“ wählen, immer denselben Ordner (am besten in iCloud Drive) und bei Nachfrage „Ersetzen“ – dann liegen dort immer nur die letzten ${KEEP_BACKUPS}. Nach Änderungen erinnert die Übersicht ans Sichern.`
      : 'Dieser Browser kann keinen festen Ordner nutzen (geht in Chrome oder Edge). Jede Sicherung wird heruntergeladen – alte bitte selbst löschen. Nach Änderungen erinnert die Übersicht ans Sichern.';
  return html`
    <${Sheet} title="Einstellungen" close=${() => close()} cancelLabel="Fertig">
      <${Section} header="Darstellung">
        <div class="row"><${Segmented} value=${theme} onChange=${(v) => { applyTheme(v); setTheme(v); setPageTheme(v); }}
          options=${[{ value: 'dark', label: 'Dunkel' }, { value: 'light', label: 'Hell' }, { value: 'auto', label: 'Automatisch' }]} /></div>
      <//>
      <${ColorSettings} />
      <${LogoSettings} />
      <${Section} header="Import">
        <${Row} onClick=${() => openSheet(CsvHelp, {})}><span class="grow">So exportierst du Umsätze bei deiner Bank</span><//>
      <//>
      <${LockSettings} />
      <${Section} header="Sicherung" footer=${folderFooter}>
        ${folderSupported() && html`
          <${Row} onClick=${pick} chevron=${false}><span class="grow">Sicherungsordner<br /><span class="muted small">${folder ? `„${folder.name}“ – die letzten ${KEEP_BACKUPS} Sicherungen` : 'Noch keiner – jede Sicherung wird einzeln gespeichert'}</span></span><span class="link-text">${folder ? 'Ändern' : 'Wählen'}</span><//>
          ${folder && html`
            <${Toggle} label="Beim Schließen automatisch sichern" checked=${auto} onChange=${(v) => { setSetting('autoBackup', v); setAuto(v); }} />
            <${Row} onClick=${unpick} chevron=${false}><span class="grow link-text">Ordner nicht mehr verwenden</span><//>`}`}
        <${Row} onClick=${() => { close(); doImport(); }} chevron=${false}><span class="grow link-text">Sicherung wiederherstellen</span><//>
      <//>
      <${Section} header="Daten" footer=${`QuantumCash Version ${APP_VERSION}`}>
        <${Row} onClick=${() => loadDemo()} chevron=${false}><span class="grow link-text">Demo-Daten laden</span><//>
        <${Row} onClick=${() => removeDemo()} chevron=${false}><span class="grow link-text">Demo-Daten entfernen</span><//>
        <${Row} onClick=${() => { close(); wipe(); }} chevron=${false}><span class="grow danger">Alle Daten löschen</span><//>
      <//>
    <//>`;
}

// Face-ID-Sperre (nur auf diesem Gerät gespeichert)
function LockSettings() {
  const [supported, setSupported] = useState(null);
  const [cfg, setCfg] = useState(lockConfig());
  useEffect(() => { lockSupported().then(setSupported); }, []);
  if (!supported) return null;
  const toggle = async (on) => {
    try {
      if (on) { await enableLock(60); toast('Sperre eingeschaltet'); }
      else if (await disableLock()) toast('Sperre ausgeschaltet');
    } catch { toast(on ? 'Sperre wurde nicht eingeschaltet' : 'Sperre bleibt eingeschaltet'); }
    setCfg(lockConfig());
  };
  return html`
    <${Section} header="Sperre" footer="Beim Öffnen fragt die App nach Face ID (oder dem iPhone-Code). Die Einstellung gilt nur auf diesem Gerät. Der Schlüssel heißt in der Passwörter-App „QuantumCash-Sperre“ – bitte nicht löschen.">
      <${Toggle} label="Mit Face ID sperren" checked=${!!cfg?.id} onChange=${toggle} />
      ${cfg?.id && html`<${Select} label="Sperren nach" value=${String(cfg.after ?? 60)}
        onChange=${(v) => { setLockAfter(Number(v)); setCfg(lockConfig()); }}
        options=${[{ value: '0', label: 'Sofort' }, { value: '60', label: '1 Minute' }, { value: '300', label: '5 Minuten' }, { value: '900', label: '15 Minuten' }]} />`}
    <//>`;
}

export function AccountDetail({ id }) {
  const a = accountById(id);
  if (!a) return html`<${Page} title="Konto" backTo="konten"><${Empty} icon="🤷" title="Konto nicht gefunden" /><//>`;
  const recent = state.transactions.filter((t) => t.accountId === a.id).sort((x, y) => (x.date < y.date ? 1 : -1));
  const remove = async () => {
    if (await confirmDestructive(`Konto „${a.name}“ mit allen ${recent.length} Umsätzen löschen?`, 'Löschen')) {
      back('konten');
      setTimeout(() => deleteAccount(a), 50);
    }
  };
  return html`
    <${Page} title=${a.name} large=${false} backTo="konten" actions=${html`<button class="link" onClick=${() => openSheet(AccountEditor, { account: a })}>Bearbeiten</button>`}>
      <${Section}>
        <div class="row stack center">
          <span class="row-icon big">${accountKind(a.kind).icon}</span>
          <span class="big-number"><${Amount} value=${balanceToday(a)} /></span>
          ${a.iban && html`<span class="muted small mono">${formatIban(a.iban)}</span>`}
        </div>
      <//>
      <${Section}>
        <${Row} onClick=${() => openSheet(ImportSheet, { accountId: a.id })} chevron=${false}><span class="row-icon">⬇️</span><span class="grow">Umsätze importieren (CSV oder PDF)</span><//>
        <${Toggle} label="In Übersicht einbeziehen" checked=${a.included !== false} onChange=${(v) => update('accounts', a, { included: v })} />
      <//>
      <${Section} header=${`Umsätze (${recent.length})`}>
        ${recent.slice(0, 30).map((t) => html`<${TransactionRow} t=${t} />`)}
      <//>
      <${Section}><${Row} onClick=${remove} chevron=${false}><span class="grow danger">Konto löschen</span><//><//>
    <//>`;
}

export function AccountEditor({ close, account }) {
  const [name, setName] = useState(account?.name || '');
  const [kind, setKind] = useState(account?.kind || 'girokonto');
  const [iban, setIban] = useState(account?.iban || '');
  const [current, setCurrent] = useState(account ? balanceToday(account) : null);
  const saveIt = () => {
    if (account) {
      update('accounts', account, { name: name.trim(), kind, iban: iban.replace(/\s/g, '').toUpperCase() || null });
      // eingegebener Stand gilt für heute; später datierte, von Hand eingetragene Umsätze kommen obendrauf
      if (current !== null && Math.abs(current - balanceToday(account)) > 0.004) setCurrentBalance(account, current + balance(account) - balanceToday(account));
    } else {
      newAccount({ name: name.trim(), kind, iban: iban.replace(/\s/g, '').toUpperCase(), currentBalance: current || 0 });
    }
    close(true);
  };
  return html`
    <${Sheet} title=${account ? 'Konto bearbeiten' : 'Neues Konto'} close=${() => close()} onSave=${saveIt} saveDisabled=${!name.trim()}>
      <${Section}>
        <${TextInput} label="Name" placeholder="z. B. Girokonto Sparkasse" value=${name} onInput=${setName} />
        <${Select} label="Art" value=${kind} onChange=${setKind} options=${ACCOUNT_KINDS.map((k) => ({ value: k.id, label: `${k.icon} ${k.name}` }))} />
        <${TextInput} label="IBAN" placeholder="optional" value=${iban} onInput=${setIban} />
      <//>
      <${Section} footer="Der aktuelle Kontostand laut Online-Banking. Importierte Umsätze verändern ihn nicht rückwirkend.">
        <${AmountInput} label="Kontostand" value=${current} onChange=${setCurrent} />
      <//>
    <//>`;
}

export function ImportSheet({ close, accountId }) {
  const [target, setTarget] = useState(accountId || state.accounts[0]?.id || NEW_ACCOUNT);
  const [newName, setNewName] = useState('Girokonto');
  const [newBalance, setNewBalance] = useState(null);
  const [newIban, setNewIban] = useState('');
  const needsAccount = target === NEW_ACCOUNT;
  const [rows, setRows] = useState(null);
  const [stmt, setStmt] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(null);
  const [keepBalance, setKeepBalance] = useState(true);
  const [applyClosing, setApplyClosing] = useState(true);
  const [fileName, setFileName] = useState('');

  const readPdf = async (file) => {
    setBusy('PDF wird gelesen …');
    let { lines } = await loadPdf(file, 0, 200);
    if (lines.length < 5) {
      // Gescannter Auszug ohne Textebene: Texterkennung Seite für Seite
      const { canvases } = await loadPdf(file, 12, 12);
      lines = [];
      for (let i = 0; i < canvases.length; i++) {
        setBusy(`Texterkennung Seite ${i + 1} von ${canvases.length} …`);
        lines = lines.concat(await recognize(canvases[i]));
      }
    }
    const result = parseStatement(lines);
    if (!result.rows.length) throw userError('In diesem PDF wurden keine Buchungen gefunden. Ist es ein Kontoauszug mit Spalten für Datum und Betrag? Rechnungen, Verträge und Tilgungspläne bitte unter Verträge → „Belege & Rechnungen“ hinzufügen.');
    return result;
  };

  const handleFile = async (file) => {
    setFileName(file.name);
    setRows(null);
    setStmt(null);
    setError(null);
    setBusy('Datei wird gelesen …');
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const magic = String.fromCharCode(...bytes.slice(0, 4));
      if (magic.startsWith('PK') || (bytes[0] === 0xd0 && bytes[1] === 0xcf)) {
        setError('Das ist eine Excel-Datei. Bitte im Online-Banking das Format „CSV“ (z. B. „CSV-CAMT V2“) oder PDF wählen.');
        return;
      }
      if (magic === '%PDF' || /\.pdf$/i.test(file.name)) {
        const result = await withTimeout(readPdf(new File([bytes], file.name, { type: 'application/pdf' })), 120000,
          'Das Lesen des PDFs hat zu lange gedauert. Bitte schließe die App ganz und versuche es erneut.');
        setStmt(result);
        setRows(result.rows);
        // Passendes Konto über die IBAN finden, sonst neues Konto vorschlagen
        const match = result.iban && state.accounts.find((a) => (a.iban || '').replace(/\s/g, '') === result.iban);
        if (match) setTarget(match.id);
        else if (!accountId) {
          setTarget(NEW_ACCOUNT);
          setNewName(`Girokonto ${result.bank || ''}`.trim());
          setNewIban(result.iban || '');
          if (result.closingBalance !== null) setNewBalance(result.closingBalance);
        }
        return;
      }
      const text = decode(bytes);
      if (/^\s*\{/.test(text) && /"app"\s*:\s*"(QuantumCash|MeinGeld)"/.test(text.slice(0, 2000))) {
        close();
        await restoreFromFile(file, text);
        return;
      }
      try {
        setRows(parse(text));
      } catch (e) {
        const firstLine = text.split(/\r?\n/).find((l) => l.trim()) || '(leer)';
        setError(`${e.message}\n\nErste Zeile der Datei: ${firstLine.slice(0, 160)}`);
      }
    } catch (e) {
      console.error(e);
      setError(e?.userFacing ? e.message : `Die Datei konnte nicht gelesen werden.\n\nTechnischer Hinweis: ${e?.message || e}`);
    } finally {
      setBusy(null);
    }
  };

  const pick = () => {
    const input = document.createElement('input');
    input.type = 'file';
    // Kein Dateityp-Filter: iOS graut CSV-Dateien sonst je nach Bank aus.
    // Im Dokument einhängen: Safari meldet die Auswahl sonst nicht immer zuverlässig.
    input.style.display = 'none';
    document.body.appendChild(input);
    input.addEventListener('change', () => {
      const file = input.files?.[0];
      input.remove();
      if (file) handleFile(file);
    });
    input.addEventListener('cancel', () => input.remove());
    input.click();
  };

  const run = () => {
    const account = needsAccount
      ? newAccount({ name: newName.trim() || 'Girokonto', kind: 'girokonto', iban: newIban, currentBalance: newBalance || 0 })
      : accountById(target);
    const result = importRows(rows, account, needsAccount ? true : keepBalance);
    if (!needsAccount && stmt?.closingBalance !== null && stmt?.closingBalance !== undefined && applyClosing) setCurrentBalance(account, stmt.closingBalance);
    toast(`${result.added} Umsätze importiert${result.skipped ? `, ${result.skipped} schon vorhanden` : ''}`);
    close(true);
  };

  const income = rows ? sum(rows.filter((r) => r.amount > 0 && r.category !== 'umbuchung').map((r) => r.amount)) : 0;
  const expense = rows ? sum(rows.filter((r) => r.amount < 0 && r.category !== 'umbuchung').map((r) => r.amount)) : 0;
  const transfers = rows ? rows.filter((r) => r.category === 'umbuchung').length : 0;
  const accountOptions = [...state.accounts.map((a) => ({ value: a.id, label: a.name })), { value: NEW_ACCOUNT, label: '＋ Neues Konto' }];
  return html`
    <${Sheet} title="Umsätze importieren" close=${() => close()} onSave=${run} saveLabel="Importieren" saveDisabled=${!rows || !!busy}>
      <${Section} footer="CSV-Export aus dem Online-Banking oder PDF-Kontoauszug. Bereits importierte Umsätze werden übersprungen.">
        ${state.accounts.length > 0 && html`<${Select} label="Konto" value=${target} onChange=${setTarget} options=${accountOptions} />`}
        <${Row} onClick=${pick} chevron=${false}><span class="row-icon">📂</span><span class="grow">${fileName || 'CSV- oder PDF-Datei auswählen'}</span><//>
      <//>
      ${needsAccount && html`
        <${Section} header="Neues Konto" footer="Wird beim Import angelegt. Kontostand laut Online-Banking bzw. Auszug.">
          <${TextInput} label="Name" value=${newName} onInput=${setNewName} />
          <${TextInput} label="IBAN" placeholder="optional" value=${newIban} onInput=${setNewIban} />
          <${AmountInput} label="Kontostand" value=${newBalance} onChange=${setNewBalance} />
        <//>`}
      ${busy && html`<${Section}><div class="row"><span class="spinner"></span><span>${busy}</span></div><//>`}
      ${error && html`<${Section}><div class="row warning pre">⚠️ ${error}</div><//>`}
      ${rows && html`
        <${Section} header="Vorschau">
          <${Labeled} label="Umsätze" value=${String(rows.length)} />
          <${Labeled} label="Zeitraum" value=${`${fmtDate(rows.map((r) => r.date).sort()[0])} – ${fmtDate(rows.map((r) => r.date).sort().at(-1))}`} />
          <${Labeled} label="Eingänge" value=${euro(income)} />
          <${Labeled} label="Ausgänge" value=${euro(expense)} />
          ${transfers > 0 && html`<${Labeled} label="Umbuchungen (eigene Konten)" value=${String(transfers)} />`}
          ${stmt && stmt.rows.some((r) => r.balance !== null) && html`
            <div class="row ${stmt.warnings ? 'warning' : 'positive'} small">${stmt.warnings ? `⚠️ ${stmt.warnings} Beträge passen nicht zum Saldo – bitte prüfen` : '✓ Alle Beträge mit dem Saldo des Auszugs geprüft'}</div>`}
          ${rows.slice(0, 5).map((r) => html`<div class="row"><span class="grow ellipsis"><span class="ellipsis">${r.counterparty || r.purpose || '–'}</span><span class="muted small">${fmtDate(r.date)}</span></span><${Amount} value=${r.amount} /></div>`)}
        <//>
        ${!needsAccount && stmt?.closingBalance !== null && stmt?.closingBalance !== undefined && html`
          <${Section}><${Toggle} label=${`Kontostand auf ${euro(stmt.closingBalance)} setzen (laut Auszug)`} checked=${applyClosing} onChange=${setApplyClosing} /><//>`}
        ${!needsAccount && !(stmt?.closingBalance !== null && stmt?.closingBalance !== undefined) && html`
        <${Section} footer="Empfohlen: Dein eingetragener Kontostand bleibt unverändert, die importierten Umsätze gelten als Vergangenheit.">
          <${Toggle} label="Kontostand beibehalten" checked=${keepBalance} onChange=${setKeepBalance} />
        <//>`}`}
      <p class="section-footer">Bereits importierte Umsätze werden übersprungen. Du kannst also jederzeit einfach die neueste Datei importieren. Danach werden Zahlungen automatisch Verträgen und Belegen zugeordnet.</p>
    <//>`;
}

function CsvHelp({ close }) {
  const banks = [
    ['Sparkasse', 'Umsätze → Export → „CSV-CAMT V2“ oder „CSV-MT940“'],
    ['Volksbank / Raiffeisenbank', 'Umsätze → Exportieren → CSV'],
    ['ING', 'Umsätze → Download (Pfeil-Symbol) → CSV'],
    ['DKB', 'Umsätze → Export → CSV'],
    ['Comdirect', 'Umsätze → Export → CSV'],
    ['N26', 'Web-App → Kontoauszüge → CSV herunterladen'],
    ['Banken ohne CSV-Export', 'Kontoauszug als PDF herunterladen und hier auswählen – die Buchungen werden aus dem PDF gelesen'],
  ];
  return html`
    <${Sheet} title="Umsätze exportieren" close=${() => close()} cancelLabel="Fertig">
      <${Section} footer="Am Smartphone: Datei in „Dateien“ bzw. „Downloads“ speichern und hier auswählen. Andere Banken funktionieren meist auch, solange die Datei Spalten für Datum und Betrag hat.">
        ${banks.map(([bank, how]) => html`<div class="row stack"><b>${bank}</b><span class="muted small">${how}</span></div>`)}
      <//>
    <//>`;
}

// ---------- Budgets ----------

export function Budgets() {
  // Zeitraum: von Gehalt bis Gehalt (ohne bekanntes Gehalt: Kalendermonat)
  const [period, setPeriod] = useState(() => budgetPeriod());
  const budgets = budgetsInSelection();
  const spentOf = (b) => budgetSpent(b, period);
  const now = today();
  const total = daysBetween(period.from, period.to) + 1;
  const progress = now > period.to ? 1 : now < period.from ? 0 : (daysBetween(period.from, now) + 1) / total;
  const isCurrent = now >= period.from && now <= period.to;
  const totalLimit = sum(budgets.map((b) => b.limit));
  const totalSpent = sum(budgets.map(spentOf));
  const accountName = (id) => state.accounts.find((a) => a.id === id)?.name;

  const row = (title, b, s, limit, onClick) => {
    const ratio = limit > 0 ? s / limit : 0;
    const color = ratio > 1 ? 'var(--red)' : ratio > progress + 0.1 ? 'var(--orange)' : 'var(--green)';
    const cat = b?.category;
    const content = html`
      <span class="grow stack">
        <span class="split">${cat ? html`<span class="inline"><${CategoryIcon} id=${cat} size=${26} /> ${title}</span>` : title}<span class="num small">${euro(s)} / ${euro(limit)}</span></span>
        <${ProgressBar} ratio=${ratio} marker=${progress} color=${color} />
        <span class=${limit - s >= 0 ? 'muted small' : 'negative small'}>${limit - s >= 0 ? `Noch ${euro(limit - s)} übrig` : `${euro(s - limit)} überschritten`}${b && state.accounts.length > 1 ? ` · ${accountName(b.accountId) || 'Alle Konten'}` : ''}</span>
      </span>`;
    return onClick ? html`<${Row} onClick=${onClick} chevron=${false}>${content}<//>` : html`<div class="row">${content}</div>`;
  };

  return html`
    <${Page} title="Budgets" backTo="" actions=${html`<button class="icon-btn" aria-label="Budget anlegen" onClick=${() => openSheet(BudgetEditor, {})}>＋</button>`}>
      <${AccountSwitch} />
      <${Section}>
        <div class="row month-picker">
          <button type="button" class="link" aria-label="Vorheriger Zeitraum" onClick=${() => setPeriod(shiftPeriod(period, -1))}>‹</button>
          <strong>${fmtDate(period.from).slice(0, 6)} – ${fmtDate(period.to)}</strong>
          <button type="button" class="link" aria-label="Nächster Zeitraum" onClick=${() => setPeriod(shiftPeriod(period, 1))}>›</button>
        </div>
        <div class="row small muted">${isCurrent ? `Noch ${daysBetween(now, period.to) + 1} Tage bis zum nächsten Gehalt` : salaryStarts().length ? 'Von Gehalt bis Gehalt' : 'Kalendermonat – noch kein Gehalt bekannt'}</div>
      <//>
      ${!budgets.length ? html`
        <${Empty} icon="🎯" title="Keine Budgets" text="Lege Limits für Kategorien fest, z. B. 400 € für Lebensmittel – gezählt wird jeweils von Gehalt bis Gehalt.">
          <button class="btn primary" onClick=${() => openSheet(BudgetEditor, {})}>Budget anlegen</button>
        <//>` : html`
        <${Section} header="Gesamt">${row('Alle Budgets', null, totalSpent, totalLimit)}<//>
        <${Section} header="Kategorien" footer="Zeitraum ist immer von Gehalt bis Gehalt (ohne Gehalt in der App: Kalendermonat). In der Vorschau zählt ein Budget als voll ausgeschöpft: Was noch übrig ist, wird bis zum nächsten Gehalt vom Kontostand abgezogen.">
          ${budgets.map((b) => row(category(b.category).name, b, spentOf(b), b.limit, () => openSheet(BudgetEditor, { budget: b })))}
        <//>`}
    <//>`;
}

function BudgetEditor({ close, budget: initial }) {
  // Pro Kategorie gibt es ein Budget: Kategorie mit vorhandenem Budget wählen = dieses bearbeiten
  const options = CATEGORIES.filter((c) => !c.income && c.id !== 'umbuchung');
  const existing = (id) => state.budgets.find((b) => b.category === id) || null;
  const [cat, setCatState] = useState(initial?.category || options[0]?.id);
  const budget = initial && initial.category === cat ? initial : existing(cat);
  const [limit, setLimit] = useState(budget?.limit ?? null);
  const [accountId, setAccountId] = useState(budget ? budget.accountId || '' : selectedAccountId() || '');
  const setCat = (id) => {
    setCatState(id);
    const other = existing(id);
    if (other && other !== initial) { setLimit(other.limit); setAccountId(other.accountId && accountById(other.accountId) ? other.accountId : ''); }
  };
  const period = budgetPeriod();
  const spent = cat ? budgetSpent({ category: cat, accountId: accountId || null }, period) : 0;
  const saveIt = () => {
    if (initial && initial.category !== cat) deleteBudget(initial);
    save('budgets', { category: cat, limit: Math.abs(limit || 0), accountId: accountId || null });
    close(true);
  };
  const remove = () => { deleteBudget(budget); close(true); };
  const elsewhere = budget && budget !== initial;
  return html`
    <${Sheet} title=${budget ? 'Budget bearbeiten' : 'Neues Budget'} close=${() => close()} onSave=${saveIt} saveDisabled=${!cat || !limit}>
      <${Section} footer=${cat ? `${elsewhere ? `Für ${category(cat).name} gibt es schon ein Budget${budget.accountId && accountById(budget.accountId) ? ` (${accountById(budget.accountId).name})` : ''} – es wird hier geändert. ` : ''}Seit dem ${fmtDate(period.from)} bisher ausgegeben: ${euro(spent)}` : null}>
        <${Select} label="Kategorie" value=${cat} onChange=${setCat} options=${options.map((c) => ({ value: c.id, label: `${c.icon} ${c.name}${existing(c.id) && existing(c.id) !== initial ? ' · Budget vorhanden' : ''}` }))} />
        ${state.accounts.length > 1 && html`<${Select} label="Konto" value=${accountId} onChange=${setAccountId}
          options=${[{ value: '', label: 'Alle Konten' }, ...state.accounts.map((a) => ({ value: a.id, label: a.name }))]} />`}
        <${AmountInput} label="Limit von Gehalt bis Gehalt" value=${limit} onChange=${setLimit} />
      <//>
      ${budget && html`<${Section}><${Row} onClick=${remove} chevron=${false}><span class="grow danger">Budget löschen</span><//><//>`}
    <//>`;
}
