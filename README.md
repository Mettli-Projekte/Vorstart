# Vorstart

Persönliches Athlete Operating System für Triathlon und Trailrunning: Trainingsplan, Analyse von FIT-, TCX-, GPX- und CSV-Dateien, Erholung und Ernährung.

- **Rechnet auf dem Gerät.** Es gibt keinen Server, der Trainingsdaten verarbeitet.
- **Ende-zu-Ende verschlüsselt.** Auf dem Gerät und im Datenrepo liegt nur Chiffrat.
- **Keine Fremddienste.** Schriften und Bibliotheken liegen im Repo. Einziger Kontakt nach außen ist `api.github.com`, und nur, wenn der Abgleich eingerichtet ist.
- **Offline nutzbar** und auf dem Home-Bildschirm installierbar.

## Zwei Repos

| Repo | Sichtbarkeit | Inhalt |
|---|---|---|
| `Vorstart` | öffentlich | dieser Programmcode, niemals persönliche Daten |
| `vorstart-daten` | **privat** | verschlüsselte Dateien, legt die App selbst an |

## Einrichten

1. Dateien in das öffentliche Repo `Vorstart` legen.
2. *Settings → Pages → Deploy from a branch → `main` / `(root)`* wählen. Die App liegt danach unter `https://KONTO.github.io/Vorstart/`.
3. Leeres **privates** Repo `vorstart-daten` anlegen.
4. *Settings → Developer settings → Fine-grained tokens*: Token nur für `vorstart-daten` mit *Contents: Read and write* erstellen. Kein anderes Recht, kein anderes Repo.
5. App öffnen, „Neu anfangen“, Passwort wählen, Wiederherstellungscode sichern.
6. Unter *Profil und Daten → Mit GitHub abgleichen* Repo und Token eintragen.
7. Auf jedem weiteren Gerät „Mit meinem Datenrepo verbinden“ wählen.

Aus der Claude-Version: dort *Alles als JSON* exportieren, hier *Aus Claude-Version übernehmen*. Verläufe einzelner Einheiten sind nicht im JSON, dafür die Trainingsdateien erneut importieren. Die JSON-Datei ist unverschlüsselt und sollte danach gelöscht werden.

## Verschlüsselung

- Zufälliger Hauptschlüssel, 256 Bit. Er wird zweimal verpackt: mit dem Passwort und mit dem Wiederherstellungscode (160 Bit).
- Passwort zu Schlüssel: PBKDF2-HMAC-SHA256, 600 000 Runden, 16 Byte Salt.
- Daten: AES-256-GCM mit frischem Nonce je Schreibvorgang. Der Dateiname ist als Zusatzdatum gebunden.
- Dateinamen: HMAC-SHA256 des internen Pfads, sie verraten weder Datum noch Art.
- Alles über die Web Crypto API des Browsers, keine eigene Kryptografie.

### Was das nicht schützt

- **GitHub sieht Metadaten:** Anzahl und Größe der Dateien und wann abgeglichen wird.
- **Vergessenes Passwort und verlorener Code** bedeuten Datenverlust. Es gibt keine Hintertür.
- **Schwaches Passwort:** Wer an das Datenrepo kommt, kann offline raten. Lang und zufällig wählen.
- **Der Programmcode muss vertrauenswürdig bleiben.** Wer in das öffentliche Repo schreiben kann, könnte eine Version ausliefern, die das Passwort abgreift. GitHub-Konto mit Zwei-Faktor-Anmeldung sichern.
- **Gemeinsame Adresse:** Alle Pages-Projekte eines Kontos teilen sich `KONTO.github.io` und damit den Browserspeicher. Ein anderes Projekt dort könnte das Chiffrat lesen und, falls „entsperrt lassen“ aktiv ist, auch den Schlüssel benutzen. Eine eigene Domain oder ein eigenes Konto trennt das.
- **Entsperrtes Gerät** in fremder Hand.
- **Alte Stände:** Bereits bekannte Geräte weisen zurückgespielte alte Dateien ab, ein neu verbundenes Gerät kann das nicht erkennen.
- **Git vergisst nicht:** Gelöschte Einträge bleiben verschlüsselt im Verlauf. Nach einem Passwortwechsel öffnet das alte Passwort weiterhin alte Schlüsselhüllen aus dem Verlauf. War es bekannt geworden, einen neuen Tresor in einem neuen Repo anlegen.

Der Code wurde automatisiert getestet, aber nicht von unabhängiger Seite sicherheitsgeprüft.

## Abgleich

Jeder Eintrag ist eine eigene Datei. Bei Konflikten gewinnt die neuere Fassung, Tageswerte zweier Geräte werden zusammengeführt. Die Uhren der Geräte sollten stimmen.

## Dateien

`core.js` Berechnungen und Datei-Import, `body.js` Kraftübungen und Recovery, `garmin.js` Auswertung der Garmin-Daten, `fit.js` Feldnamen des FIT-Formats, `app.js` Oberfläche, `store.js` Tresor und Abgleich, `sw.js` Offline-Betrieb. Kein Build-Schritt. Zum Ausprobieren: `python3 -m http.server` und `http://localhost:8000` öffnen.

Schriften: Hanken Grotesk und JetBrains Mono. ZIP-Import: fflate. Lizenzen liegen neben den Dateien.

Vorstart ist kein Medizinprodukt und ersetzt keine ärztliche Beratung.

Garmin-Originale werden nach dem Einlesen nicht gelöscht, sondern verschlüsselt nach `garmin/archiv/` im privaten Datenrepo verschoben. Daraus lässt sich alles neu auswerten.
