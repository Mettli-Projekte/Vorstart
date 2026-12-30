# Vorstart

Persönliches Athlete Operating System für Triathlon und Trailrunning: Trainingsplan, Analyse von FIT-, TCX-, GPX- und CSV-Dateien, Erholung und Ernährung.

- **Rechnet auf dem Gerät.** Es gibt keinen Server, der Trainingsdaten verarbeitet.
- **Ende-zu-Ende verschlüsselt.** Auf dem Gerät und beim Abgleich (Supabase oder GitHub) liegt nur Chiffrat.
- **Keine Fremddienste.** Schriften und Bibliotheken liegen im Repo. Einziger Kontakt nach außen ist dein Supabase-Projekt (oder `api.github.com`), und nur, wenn der Abgleich eingerichtet ist.
- **Offline nutzbar** und auf dem Home-Bildschirm installierbar.

## Einrichten mit Supabase

1. Dieses Repo über *Settings → Pages → `main` / `(root)`* ausliefern.
2. Bei Supabase ein Projekt anlegen und `supabase/einrichten.sql` im SQL Editor ausführen.
3. App öffnen, „Zum ersten Mal hier“, Passwort wählen, Wiederherstellungscode sichern.
4. Unter *Profil und Daten → Mit Supabase verbinden* Projekt-URL und Publishable key eintragen. Ab dann kommt nur noch hinein, wer sich mit dem Tresor-Passwort anmeldet.
5. Dort „Anmeldung einschalten“, Passwort und Wiederherstellungscode einmal bestätigen und den Anmeldelink kopieren. Er gehört zusammen mit dem Passwort in den Passwortmanager.
6. Garmin: `supabase/functions/garmin/index.ts` als Edge Function `garmin` anlegen, *Verify JWT* ausschalten, Secret `GARMIN_API_KEY` setzen, in der App „Garmin verbinden“.

Alle Tabellen liegen in einem Schema, das über die Web-Schnittstelle nicht erreichbar ist.

### Anmelden auf einem neuen Gerät

| Was ist weg? | So geht es weiter |
| --- | --- |
| Nur das alte Gerät | Anmeldelink öffnen, Passwort eingeben. |
| Das Passwort | Anmeldelink öffnen, „Passwort vergessen“, Wiederherstellungscode eingeben, neues Passwort setzen. |
| Der Anmeldelink | Auf der Anmeldeseite stattdessen Projekt-URL und Publishable key aus dem Supabase-Dashboard eintragen, mit einem Leerzeichen dazwischen. |
| Der Wiederherstellungscode | Unter *Profil und Daten* mit dem Passwort einen neuen erzeugen. |
| Das Gerät, bevor die Anmeldung eingeschaltet war | Im SQL Editor `select vorstart.freigeben();` ausführen. Eine Stunde lang genügt dann das Passwort oder der Code. |
| Passwort und Code | Die Daten sind verloren. Niemand kann sie öffnen. |

Nach einem Verlust auf dem neuen Gerät „Andere Geräte abmelden“ wählen und das Passwort ändern.

Der Anmeldelink enthält kein Geheimnis. Das Passwort verlässt das Gerät nicht: Gesendet wird ein mit PBKDF2 abgeleiteter Nachweis, gespeichert davon nur der SHA-256. Nach 10 Fehlversuchen ist die Anmeldung 15 Minuten gesperrt.

Statt Supabase geht auch ein privates GitHub-Repo: im selben Dialog „Lieber GitHub nutzen“, Fine-grained Token nur für dieses Repo mit *Contents: Read and write*.

Aus der Claude-Version: dort *Alles als JSON* exportieren, hier *Aus Claude-Version übernehmen*. Verläufe einzelner Einheiten sind nicht im JSON, dafür die Trainingsdateien erneut importieren. Die JSON-Datei ist unverschlüsselt und sollte danach gelöscht werden.

## Verschlüsselung

- Zufälliger Hauptschlüssel, 256 Bit. Er wird zweimal verpackt: mit dem Passwort und mit dem Wiederherstellungscode (160 Bit).
- Passwort zu Schlüssel: PBKDF2-HMAC-SHA256, 600 000 Runden, 16 Byte Salt.
- Daten: AES-256-GCM mit frischem Nonce je Schreibvorgang. Der Dateiname ist als Zusatzdatum gebunden.
- Dateinamen: HMAC-SHA256 des internen Pfads, sie verraten weder Datum noch Art.
- Alles über die Web Crypto API des Browsers, keine eigene Kryptografie.

### Was das nicht schützt

- **Der Speicheranbieter sieht Metadaten:** Anzahl und Größe der Dateien und wann abgeglichen wird.
- **Vergessenes Passwort und verlorener Code** bedeuten Datenverlust. Es gibt keine Hintertür.
- **Schwaches Passwort:** Wer an die verschlüsselten Daten kommt, kann offline raten. Lang und zufällig wählen.
- **Der Programmcode muss vertrauenswürdig bleiben.** Wer in das öffentliche Repo schreiben kann, könnte eine Version ausliefern, die das Passwort abgreift. GitHub-Konto mit Zwei-Faktor-Anmeldung sichern.
- **Gemeinsame Adresse:** Alle Pages-Projekte eines Kontos teilen sich `KONTO.github.io` und damit den Browserspeicher. Ein anderes Projekt dort könnte das Chiffrat lesen und, falls „entsperrt lassen“ aktiv ist, auch den Schlüssel benutzen. Eine eigene Domain oder ein eigenes Konto trennt das.
- **Entsperrtes Gerät** in fremder Hand.
- **Alte Stände:** Bereits bekannte Geräte weisen zurückgespielte alte Dateien ab, ein neu verbundenes Gerät kann das nicht erkennen.
- **Git vergisst nicht (nur bei GitHub):** Gelöschte Einträge bleiben verschlüsselt im Verlauf. Nach einem Passwortwechsel öffnet das alte Passwort weiterhin alte Schlüsselhüllen aus dem Verlauf. War es bekannt geworden, einen neuen Tresor in einem neuen Repo anlegen.

Der Code wurde automatisiert getestet, aber nicht von unabhängiger Seite sicherheitsgeprüft.

## Abgleich

Jeder Eintrag ist eine eigene Datei. Haben zwei Geräte denselben Eintrag geändert, werden die Felder zusammengeführt, bei Streit gilt das Neuere. Eine beschädigte Datei wird übersprungen und, falls das Gerät eine gute Fassung hat, ersetzt. Die Uhren der Geräte sollten stimmen.

## Dateien

`core.js` Berechnungen und Datei-Import, `body.js` Kraftübungen und Recovery, `garmin.js` Auswertung der Garmin-Daten, `fit.js` Feldnamen des FIT-Formats, `app.js` Oberfläche, `store.js` Tresor und Abgleich, `sw.js` Offline-Betrieb. Kein Build-Schritt. Zum Ausprobieren: `python3 -m http.server` und `http://localhost:8000` öffnen.

Schriften: Hanken Grotesk und JetBrains Mono. ZIP-Import: fflate. Lizenzen liegen neben den Dateien.

Vorstart ist kein Medizinprodukt und ersetzt keine ärztliche Beratung.

Garmin-Originale werden nach dem Einlesen nicht gelöscht, sondern verschlüsselt nach `garmin/archiv/` im Datenspeicher verschoben. Daraus lässt sich alles neu auswerten. Einmal am Tag schaut der Abruf zurück: auf Einheiten der letzten 60 Tage, die du in Garmin Connect geändert hast, und auf Tage der letzten 30 Tage, deren Daten erst später ankamen.

Bei jeder neuen Version die Nummer in `sw.js` und in den Skript-Adressen in `index.html` gemeinsam erhöhen.

Unter *Profil und Daten → Garmin-Prüfung* steht, welche Werte ankommen, wo jeder ausgewertet wird und welche Garmin nirgends beschreibt. Die Namen nicht dokumentierter FIT-Felder stammen aus [ExifTool](https://exiftool.org/TagNames/Garmin.html), [fit4ruby](https://github.com/scrapper/fit4ruby), [GoldenCheetah](https://github.com/GoldenCheetah/GoldenCheetah), [garmin_mcp](https://github.com/Taxuspt/garmin_mcp) und den Foren von Garmin und Intervals.icu.

`lex.js` ist das Lexikon: zu jedem Garmin-Wert, was er ist, was er bedeutet, was gut oder schlecht ist, was üblich ist und woher die Angabe stammt. Unbekannte Felder werden angezeigt und als unbekannt gekennzeichnet.
