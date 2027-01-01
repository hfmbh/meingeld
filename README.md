# QuantumCash – deine Finanzen als Web-App

Eine private Finanz-App, die im Browser läuft und sich wie eine App auf dem Home-Bildschirm installieren lässt (iPhone, Android, PC). Alle Daten bleiben **nur auf deinem Gerät**: Es gibt keinen Server und kein Konto, und auch die Texterkennung läuft lokal.

**App öffnen:** <https://hfmbh.github.io/meingeld/> (nach der einmaligen Einrichtung unten)

| Übersicht | Umsätze | Verträge | Gehalt | Konten |
|---|---|---|---|---|
| Saldo, Einnahmen/Ausgaben pro Monat, Ausgaben-Diagramm, ablaufende Kündigungsfristen, Links zu **Nebenkosten** und **Budgets** | Suchen, filtern, selbst eintragen, Kategorie ändern, **Vertrag zuordnen**, **Rechnung anhängen** | **Eigene Verträge** mit Vertrags-/Kundennummer, Laufzeit, Kündigungsfrist und Kündigungsschreiben, dazu Vorschläge aus wiederkehrenden Zahlungen; darin **Belege & Rechnungen**: fotografieren oder PDF laden, Vertrag und Zahlung werden automatisch zugeordnet | **Gehaltsrechner** mit Schichtkalender, Abrechnungsprüfung und Übertragen als erwartetes Gehalt | Konten, **CSV-Import**, **Sicherung**, Demo-Daten |

## Als App installieren

- **iPhone/iPad (Safari):** Link öffnen → *Teilen* → **„Zum Home-Bildschirm“**.
- **Android (Chrome):** Link öffnen → Menü ⋮ → **„App installieren“**.
- **PC (Chrome/Edge):** In der Adressleiste auf das Installieren-Symbol klicken.

Nach dem ersten Öffnen funktioniert die App auch offline. Die Texterkennung lädt beim ersten Beleg einmalig etwa 5 MB und ist danach ebenfalls offline verfügbar.

## Funktionen

### Umsätze
- **CSV-Import** aus dem Online-Banking (Sparkasse, Volksbank/Raiffeisen, ING, DKB, Comdirect, N26 und alle CSVs mit Spalten wie „Buchungstag“ und „Betrag“). Schon importierte Umsätze werden übersprungen, du kannst also einfach immer die neueste Datei importieren.
- Manuelle Buchungen, z. B. für Bargeld.
- Kategorien werden automatisch vergeben; mit „Für alle Umsätze von diesem Empfänger merken“ lernt die App mit.

### Verträge
- Anbieter, Betrag, Rhythmus, **Vertragsnummer, Kundennummer, IBAN**, Beginn, **Mindestlaufzeit, Verlängerung, Kündigungsfrist** oder festes Ende.
- Die App berechnet **„läuft bis“** und **„kündigen bis“** und warnt, wenn eine Frist bald abläuft. Verträge, die sich nach der Mindestlaufzeit nur noch monatlich verlängern, gelten als „jederzeit kündbar“.
- **Kündigungsschreiben** mit Vertragsdaten zum Teilen oder Kopieren.
- Zahlungen werden automatisch zugeordnet: anhand der Vertrags- oder Kundennummer im Verwendungszweck, der IBAN, des Anbieternamens und des Betrags. Zwei Verträge beim selben Anbieter (z. B. Strom und Gas) werden über die Nummer bzw. den Betrag unterschieden.
- Wiederkehrende Zahlungen ohne Vertrag erscheinen als Vorschlag. Ein Tipp macht daraus einen Vertrag.

### Belege & Rechnungen
*Verträge → Belege & Rechnungen*
- **Foto aufnehmen**, **aus Fotos wählen** (auch mehrere Seiten) oder **PDF/Bild aus Dateien**.
- Erkannt werden: Aussteller, Betrag (auch Nachzahlung/Guthaben), Rechnungs- und Fälligkeitsdatum, Rechnungs-, Vertrags-, Kunden- und Versicherungsschein-Nummer, IBAN, Abrechnungszeitraum und neuer Abschlag. Bei PDFs mit Textebene wird der eingebettete Text genutzt.
- Danach schlägt die App **Vertrag und Zahlung** vor, mit Begründung (z. B. „Vertragsnummer gefunden, gleicher Betrag“). Vor dem Sichern lässt sich alles ändern, und aus einem Beleg kann direkt ein neuer Vertrag angelegt werden.
- Bei einer Jahresabrechnung lässt sich der neue Abschlag mit einem Tipp in den Vertrag übernehmen.

### Gehaltsrechner
*Übersicht → Gehaltsrechner*: berechnet das Gehalt eines Monats aus einem festen **Schichtrhythmus** (z. B. 5 Tage Schicht, 2 Tage frei).
- Kalender pro Monat mit den Standardschichten; Wochenenden und Feiertage (je Bundesland) werden erkannt. Antippen eines Tages: Arbeitstage als Urlaub, Krank (mit/ohne AU), mit Mehrarbeit nach Schichtende oder Bereitschaft; freie Tage als Mehrarbeit (Tag/Spät/Nacht oder eigene Zeiten); MAK = Freizeit aus dem Mehrarbeitskonto. Mehrarbeit auch stundenweise (z. B. 18–22 Uhr); Rufbereitschaft nach Uhrzeit (Mo–Sa, Sa ab 22 Uhr, So/Feiertag) mit Wegepauschale je Bereitschaftswoche; Einsätze werden als Mehrarbeit bezahlt und von der Bereitschaft abgezogen.
- Brutto mit festen Bezügen und Zuschlägen nach der Tarifkarte Stahl NRW (D vom Durchschnittslohn, E vom Ecklohn; Früh/Spät/Nacht, Samstag, Sonntag, Feiertage 100 % bzw. 150 %, steuerfreier Anteil nach § 3b EStG), Mehrarbeit (25 % für die ersten 2 Std. am Tag, danach 50 %; Grundvergütung bis 16 Std. im Monat ausgezahlt, darüber aufs Mehrarbeitskonto), Einmalzahlungen.
- Netto mit **Lohnsteuer nach dem amtlichen Programmablaufplan 2026**, Soli, Kirchensteuer, Renten-, Arbeitslosen-, Kranken- und Pflegeversicherung (auch freiwillig versichert mit Arbeitgeberzuschuss).
- **„An QuantumCash übertragen“** legt das erwartete Gehalt als Vertrag „Gehalt“ mit Zahlungsplan an. Es erscheint im Zahlungsplan und in der Vorschau, und das echte Gehalt wird beim Eingang zugeordnet.
- Die persönlichen Werte (Gehalt, Zulagen, Steuermerkmale) stehen nicht im Code, sondern in einem **Gehaltsprofil**, das nur auf dem Gerät liegt. Es lässt sich als Datei laden und sichern.
- **Gehaltsabrechnung prüfen**: die PDF-Abrechnung (SAP-Entgeltabrechnung, z. B. Stahl NRW) einlesen. Die App vergleicht jede Lohnart mit ihrer Berechnung, schlägt geänderte Sätze vor (Vorher → Nachher, einzeln abwählbar), markiert abweichende Stunden für den Kalender und überträgt danach den tatsächlich überwiesenen Betrag. Gespeichert werden nur Beträge, nicht die Datei.
- **Umbuchung mit dem Gehalt**: Ausgabenkonto wählen (z. B. ein Konto nur für Fixkosten). Am Gehaltstag schlägt die App vor, wie viel dorthin überwiesen werden muss, damit alle Abbuchungen bis zum nächsten Gehalt gedeckt sind (mit Puffer und Aufrunden). Der Vorschlag steht im Zahlungsplan, in den Umsätzen und auf der Gehaltsseite.

### Nebenkosten
*Übersicht → Nebenkosten*: Strom, Gas, Fernwärme, Wasser, Müll, Grundsteuer, Hausgeld, Betriebskosten und Rundfunkbeitrag pro Jahr. Du siehst die bezahlten Abschläge, ein Diagramm pro Monat, Abrechnungen mit Nachzahlung oder Guthaben und Nebenkosten-Zahlungen, die noch keinem Vertrag zugeordnet sind.

### Bankverbindung (optional)
Umsätze können direkt von der Bank abgerufen werden (PSD2 über [Enable Banking](https://enablebanking.com), für Privatpersonen mit eigenen Konten kostenlos). Damit der private Schlüssel nicht im Browser liegt, läuft ein kleiner eigener [Cloudflare Worker](https://workers.cloudflare.com) dazwischen – Code: [`web/bank-worker.js`](web/bank-worker.js).

1. Enable Banking: Anwendung (Production) anlegen, Redirect-URL = Adresse der App, eigene Konten unter „Link accounts“ verknüpfen.
2. Cloudflare: Worker anlegen, Code aus `bank-worker.js` einfügen, Variablen `EB_APP_ID`, `EB_PRIVATE_KEY` (Inhalt der .pem-Datei) und `APP_TOKEN` setzen.
3. In der App: Konten → Bankverbindung einrichten → Worker-Adresse und Zugangscode eintragen → Bank verbinden.

Bereits per CSV importierte Umsätze werden erkannt und nicht doppelt angelegt. Die Freigabe der Bank gilt höchstens 180 Tage und muss dann erneuert werden.

### Wichtig: Sicherung
Die Daten liegen im Speicher des Browsers. Wenn du die Browserdaten löschst, das Gerät wechselst oder (bei Safari) die App sehr lange nicht öffnest, können sie verloren gehen. Erstelle deshalb unter **Konten → Sicherung erstellen** regelmäßig eine Sicherungsdatei, z. B. in iCloud Drive oder Google Drive. Sie enthält auch die Belegfotos und ist nicht verschlüsselt, also nur an einem geschützten Ort ablegen. Der Zugangscode der Bankverbindung ist nicht enthalten; auf einem neuen Gerät trägst du ihn unter *Bankverbindung einrichten* wieder ein. Mit **Sicherung wiederherstellen** holst du alles zurück, auch auf einem anderen Gerät. Die Übersicht erinnert dich nach 30 Tagen.

## Einmalige Einrichtung (GitHub Pages)

1. Auf GitHub: *Settings → Pages → Build and deployment → Source:* **GitHub Actions** wählen.
2. Der Workflow „Web-App veröffentlichen“ läuft bei jeder Änderung an `web/` im Standard-Branch. Du kannst ihn auch unter *Actions* von Hand starten. Danach ist die App unter `https://hfmbh.github.io/meingeld/` erreichbar.

Das Repository ist öffentlich, deshalb ist der **Programmcode** öffentlich. Deine **Daten** liegen davon getrennt nur in deinem Browser.

## Lokal starten und testen

```bash
cd web && python3 -m http.server 8000   # dann http://localhost:8000 öffnen
node --test tests/*.test.mjs             # Logik-Tests (im Hauptordner ausführen)
```

Es gibt keinen Build-Schritt. Alle Bibliotheken liegen in `web/vendor/`: Preact, htm, Tesseract.js mit deutschen Sprachdaten und pdf.js.

## Projektstruktur

```
web/
  index.html, manifest.webmanifest, sw.js   App-Hülle, Installierbarkeit, Offline-Cache
  css/app.css                               Design (hell/dunkel)
  js/app.js                                 Start, Navigation, Tabs
  js/store.js                               Daten (IndexedDB), automatische Zuordnung, Sicherung
  js/ocr.js                                 Texterkennung (Tesseract) und PDF (pdf.js)
  js/logic/                                 CSV-Import, Kategorien, Vertragserkennung, Laufzeiten,
                                            Rechnungserkennung, Zuordnung – ohne Oberfläche, getestet
  js/views/                                 Übersicht, Umsätze, Verträge, Belege, Nebenkosten, Konten/Budgets
tests/                                      Tests (node --test), bewusst außerhalb von web/ – werden nicht veröffentlicht
```

Die frühere iPhone-Version (Swift) ist in der Git-Historie enthalten.
