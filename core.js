/* Rechenkern: Datum, Trainingsplan, Datei-Import (FIT/TCX/GPX/CSV), Belastung, Erholung, Ernährung. Kein DOM ausser DOMParser. */
(function (root) {
'use strict';
const pad = n => String(n).padStart(2, '0');
const iso = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const day = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d, 12); };
const add = (s, n) => { const d = day(s); d.setDate(d.getDate() + n); return iso(d); };
const diff = (a, b) => Math.round((day(b) - day(a)) / 864e5);
const monday = s => add(s, -((day(s).getDay() + 6) % 7));
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const mean = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : null;
const r5 = x => Math.round(x / 5) * 5;

/* ---------- Trainingsplan ---------- */
const HOURS = [5.5,6,6.5,5, 7,7.5,8,6, 8.5,9,9.5,7, 10,10.5,11.5,8, 12,13,13.5,9.5, 13.5,14.5,11,15, 8.5,6.5,3];
const LONGRUN = [55,60,65,45, 70,75,80,55, 85,90,95,65, 100,105,115,75, 120,130,135,80, 140,145,90,150, 75,60,0];
/* Für Läufer mit langem Lauf ab etwa 2:15 h als Ausgangsbasis */
const LONGHI = [75,90,100,70, 95,105,115,75, 110,120,130,80, 125,135,145,85, 135,145,150,90, 150,150,90,150, 80,60,0];
/* Zügiges Bergablaufen in Minuten je langem Lauf */
const DOWN = [0,5,7,0, 8,10,12,0, 14,16,18,0, 18,20,22,0, 22,20,18,0, 10,8,0,8, 0,0,0];
const N = HOURS.length;
const PHASES = [['Grundlage', 0, 12], ['Aufbau', 12, 20], ['Spitze', 20, 24], ['Tapering', 24, 27]];
const phaseOf = i => PHASES.find(p => i >= p[1] && i < p[2])[0];
const isDeload = i => i < 20 && i % 4 === 3 || i === 22;

function weekHours(i, prof) {
  const start = prof.startHours || 6, peak = Math.max(start, Math.min(15, (prof.weekendMax || 8) + 4));
  const t = HOURS[i];
  return t <= 6 ? t * start / 6 : start + (t - 6) / 9 * (peak - start);
}

function buildPlan(prof) {
  if (!prof || !prof.raceDate) return { weeks: [], sessions: [] };
  const last = monday(prof.raceDate), off = diff(last, prof.raceDate), start = prof.planStart || add(last, -7 * (N - 1));
  const weeks = [], sessions = [], longs = prof.longRun ? [prof.longRun] : [];
  const mix = clamp(((prof.longRun || 60) - 60) / 75, 0, 1), LR = LONGRUN.map((x, i) => x + (LONGHI[i] - x) * mix);
  const w = p => prof.ftp ? Math.round(prof.ftp * p) : null;
  const watts = (a, b) => prof.ftp ? `${w(a)}–${w(b)} W` : `${Math.round(a * 100)}–${Math.round(b * 100)} % der FTP`;
  /* Beginnt das Training früher als 27 Wochen vor dem Rennen, füllen ruhige Grundlagenwochen die Zeit davor. Sie steigern nicht, jede vierte entlastet. */
  const vor = clamp(Math.floor(diff(monday(start), add(last, -7 * (N - 1))) / 7), 0, 60);
  for (let w0 = -vor; w0 < N; w0++) {
    const i = w0 < 0 ? (w0 % 4 + 4) % 4 : w0, mon = add(last, -7 * (N - 1 - w0));
    if (mon < monday(start)) continue;
    const ph = phaseOf(i), dl = isDeload(i), H = weekHours(i, prof), wk = [];
    const cap = prof.weekdayMax || 60;
    const put = (d, sport, title, min, IF, o) => {
      if (d < 5 && min > cap) { min = Math.max(cap, o && o.test ? 50 : 0); if (o && (o.mod || 0) + (o.high || 0) > min * .8 && !o.test) o = { ...o, mod: Math.round((o.mod || 0) * .7), high: Math.round((o.high || 0) * .7) }; } /* deine Werktagsgrenze gilt für jede Einheit */
      if (min < 10) return;
      const id = (w0 < 0 ? 'v' + pad(-w0) : 'w' + pad(i + 1)) + '-' + d + sport + (o && o.sfx || '');
      wk.push(Object.assign({ id, week: w0, date: add(mon, d), sport, title, min: r5(min), IF, mod: 0, high: 0, load: Math.round(min / 60 * IF * IF * 100), key: false }, o));
    };
    const block = i % 4, flat = prof.terrain === 'flach', bergtag = flat && i < 20 && block === 2;
    const brems = flat ? `Bremskraft: Step-downs oder Bulgarische Kniebeugen, ${bergtag ? '2 Sätze (Sonntag ist Bergtag)' : '3 × 6–8 je Bein'}, 3–4 s absenken` : 'Step-downs, 3 Sekunden absenken';
    if (i === N - 1) {
      put(1, 'run', 'Kurzer Lauf mit Renntempo', 40, .74, { mod: 12, zone: 'locker, 3 × 4 min Renntempo', purpose: 'Intensität halten, ohne Müdigkeit aufzubauen.', steps: ['15 min locker', '3 × 4 min Renntempo, 2 min Trab', 'locker auslaufen'] });
      put(2, 'swim', 'Schwimmen, Wassergefühl', 35, .7, { mod: 6, zone: 'locker', purpose: 'Technik und Neo prüfen.', steps: ['10 min einschwimmen', '6 × 50 m im Renntempo', 'ausschwimmen'] });
      put(3, 'bike', 'Rad-Check', 55, .7, { mod: 15, zone: watts(.56, .76), purpose: 'Material testen, kurz Renntempo spüren.', steps: ['25 min locker', '3 × 5 min bei ' + watts(.7, .76), 'locker heim'] });
      put(5, 'bike', 'Aktivierung am Vortag', 20, .6, { zone: 'sehr locker', purpose: 'Kreislauf anregen, dann Beine hoch.', steps: ['20 min locker mit 3 kurzen Antritten'] });
      wk.push({ id: 'race', week: i, date: prof.raceDate, sport: 'race', title: prof.raceName || 'Wettkampf', min: 0, IF: .7, load: 0, key: true, zone: 'Renntag', purpose: '3,8 km Schwimmen, 180 km Rad, 42,2 km Lauf.', steps: ['Verpflegung ab den ersten Radminuten', 'Rad kontrolliert, Lauf gleichmäßig'] });
    } else {
      /* Montag bleibt nach dem langen Lauf frei. Kraft in der Grundlage: Freitag lang, Dienstag kurz */
      const maxK = i >= 4, SCHWER = '4–6 Wdh. mit einem Gewicht, das du höchstens 6–8-mal schaffst';
      if (ph === 'Grundlage') put(4, 'strength', dl ? 'Kraft, weniger Sätze' : maxK ? 'Maximalkraft und Sprünge' : 'Kraft Gewöhnung', dl ? 30 : 45, .55, maxK
        ? { zone: (dl ? '2 × ' : '3 × ') + SCHWER, purpose: 'Schwere Lasten plus Sprünge verbessern Laufökonomie und Leistung stärker als leichtes Krafttraining.', steps: ['10 min aufwärmen, Gewicht in 3–4 Sätzen steigern', '3 × 6 Pogo- oder Kastensprünge', 'Kniebeuge oder Beinpresse', 'Rumänisches Kreuzheben', 'Wadenheben schwer', brems, 'Rudern oder Latzug, Seitstütz', '2–3 min Pause je schwerem Satz'] }
        : { zone: dl ? '2 × 10 Wdh., leicht' : `3 × ${[12, 10, 8][i]} Wdh., 3 weitere wären noch möglich`, purpose: 'Technik und Sehnen auf schwere Lasten ab Woche 5 vorbereiten.', steps: ['Kniebeuge', 'Rumänisches Kreuzheben', 'Step-downs, langsam absenken', 'Wadenheben', 'Rudern', 'Seitstütz'] });
      /* Dienstag Lauf */
      const dr = dl ? 40 : ph === 'Grundlage' ? (i < 4 ? 45 : 50) : ph === 'Tapering' ? 45 : ph === 'Spitze' ? cap - 10 : cap;
      if (dl) put(1, 'run', 'Lauf locker', dr, .68, { zone: 'Zone 2, Gespräch möglich', purpose: 'Entlastung: Umfang runter, Rhythmus halten.', steps: ['durchgehend locker'] });
      else if (flat && ph === 'Grundlage' && block === 0) put(1, 'run', 'Rampen- oder Treppensprints', dr, .76, { high: 5, zone: 'locker plus kurze harte Anstiege', purpose: 'Laufkraft bergauf. Dafür reichen Brücke, Damm, Rampe oder Treppe.', steps: ['15 min einlaufen', '8 × 30–45 s kräftig hoch, runter gehen', 'auslaufen'] });
      else if (flat && ph === 'Grundlage' && block === 1) put(1, 'run', 'Bergintervalle auf dem Laufband', dr, .8, { key: true, high: 12, zone: 'hart, aber gleichmäßig, Laufband auf 6–8 %', purpose: 'Ersetzt lange Anstiege für Herz und Lunge, ohne Bergab-Belastung.', steps: ['12 min einlaufen', `${i < 4 ? 4 : 5} × 3 min bei 6–8 % Steigung, 2 min flach locker`, 'ohne Laufband: gleiche Intervalle flach oder gegen den Wind', 'auslaufen'] });
      else if (flat && ph === 'Grundlage') put(1, 'run', 'Rampenrunde rauf und runter', dr, .77, { mod: 10, down: 5, zone: 'hoch zügig, runter kontrolliert schnell', purpose: 'Viele kurze Abstiege statt eines langen. Bereitet auf den Bergtag am Sonntag vor.', steps: ['12 min einlaufen', '10 × etwa 1 min hoch, 30 s zügig runter, kurze schnelle Schritte', 'ideal sind 5–10 % Gefälle, keine Treppen hinunterrennen', 'auslaufen'] });
      else if (ph === 'Grundlage' && block === 0) put(1, 'run', 'Hügelsprints', dr, .76, { trail: true, high: 5, zone: 'locker plus kurze harte Anstiege', purpose: 'Laufkraft bergauf, wenig Stoßbelastung.', steps: ['15 min einlaufen', '8 × 45 s bergauf kräftig, runter gehen', 'auslaufen'] });
      else if (ph === 'Grundlage' && block === 1) put(1, 'run', 'Lange Bergintervalle', dr, .8, { trail: true, key: true, high: 12, zone: 'hart, aber gleichmäßig, Steigung etwa 8 %', purpose: 'Bergauf kommst du bei gleicher Anstrengung länger nah an die maximale Sauerstoffaufnahme als im Flachen.', steps: ['12 min einlaufen', `${i < 4 ? 4 : 5} × ${i < 4 ? 3 : 3} min bergauf, zurück traben`, 'auslaufen'] });
      else if (ph === 'Grundlage') put(1, 'run', 'Berg rauf und runter', dr, .77, { trail: true, mod: 12, down: 6 + Math.floor(i / 4) * 2, zone: 'bergauf zügig, bergab kontrolliert schnell', purpose: 'Bergablaufen bremst exzentrisch. Kleine, regelmäßige Dosen schützen vor Muskelschäden.', steps: ['12 min einlaufen', `${4 + Math.floor(i / 4)} × 3 min bergauf zügig`, `dazwischen je 1:30–2 min bergab bei −8 bis −12 %, kurze schnelle Schritte`, 'auslaufen'] });
      else if (ph === 'Aufbau') { const v = [['5 × 6 min', 30], ['6 × 6 min', 36], ['4 × 9 min bergauf', 36]][block]; put(1, 'run', block === 2 ? (flat ? 'Kontrollierte Schwelle, Laufband bergauf' : 'Kontrollierte Schwelle bergauf') : 'Kontrollierte Schwelle', dr, .83, { key: true, ctrl: true, trail: block === 2 && !flat, mod: v[1], zone: 'knapp unter Schwellenpuls, Anstrengung 6–7 von 10', purpose: 'Norwegisches Prinzip: viel Zeit knapp unter der Schwelle sammeln, ohne dich zu leeren.', steps: ['12 min einlaufen', v[0] + ', 60–90 s Trabpause', ...(flat && block === 2 ? ['Laufband auf 4–6 %, ohne Laufband flach laufen'] : []), 'erste Wiederholung bewusst zu leicht, erst am Ende steigern', 'am Schluss wären noch 1–2 Wiederholungen möglich', 'auslaufen'] }); }
      else if (ph === 'Spitze') put(1, 'run', 'Lauf im Renntempo', dr, .78, { key: true, mod: 24, zone: 'geplantes Marathontempo', purpose: 'Renntempo automatisieren.', steps: ['15 min einlaufen', '3 × 8 min Renntempo, 2 min Trab', 'auslaufen'] });
      else put(1, 'run', 'Kurzer Schwellenlauf', dr, .78, { key: true, mod: 15, zone: 'Zone 4, etwa Schwellenpuls', purpose: 'Im Tapering bleibt die Intensität, nur der Umfang fällt.', steps: ['15 min einlaufen', '3 × 5 min an der Schwelle, 3 min Trab', 'auslaufen'] });
      if (ph === 'Grundlage' && maxK && !dl) put(1, 'strength', 'Kraft kurz', 20, .55, { zone: '2 × ' + SCHWER, purpose: 'Zweiter Kraftreiz am ohnehin harten Tag, mit drei Tagen Abstand zum Freitag.', steps: ['möglichst einige Stunden nach dem Lauf', '2 × 5 Sprünge', 'Beinpresse oder einbeinige Kniebeuge', 'Wadenheben schwer'] });
      if (ph === 'Spitze' && !dl || i === 24) put(1, 'strength', 'Kraft Erhalt, kurz', 20, .55, { zone: '2 × ' + SCHWER, purpose: 'Wenige schwere Sätze, um den Kraftgewinn zu halten.', steps: ['Gewicht in 2–3 Sätzen steigern', 'Kniebeuge oder Beinpresse', 'Wadenheben schwer'] });
      /* Mittwoch Schwimmen */
      const sw = dl ? 45 : ph === 'Grundlage' ? (i < 4 ? 45 : 50) : ph === 'Tapering' ? 45 : cap;
      put(2, 'swim', dl || ph === 'Grundlage' ? 'Schwimmen Technik' : 'Schwimmen Tempoausdauer', sw, ph === 'Grundlage' ? .7 : .8, dl || ph === 'Grundlage' ? { zone: 'locker, sauber', purpose: 'Wasserlage und Zug, das spart im Kanal am meisten Kraft.', steps: ['300 m einschwimmen', '8 × 50 m Technik', '6 × 100 m ruhig, 20 s Pause', 'ausschwimmen'] } : { mod: r5((8 + block * 2) * 1.8), zone: 'zügig, gleichmäßig', purpose: '3,8 km im gleichmäßigen Tempo vorbereiten.', steps: ['400 m einschwimmen', `${8 + block * 2} × 100 m zügig, 15 s Pause`, 'ausschwimmen'] });
      /* Donnerstag Rad */
      const test = i === 11 || i === 19;
      const vo2 = block === 1 && ph === 'Aufbau';
      const db = test ? 60 : dl ? 45 : cap + (ph === 'Aufbau' || ph === 'Spitze' ? 5 : 0);
      if (test) put(3, 'bike', 'FTP-Test, 20 Minuten', db, .85, { test: true, key: true, high: 20, zone: 'maximal gleichmäßig', purpose: 'Leistungszonen prüfen. Neue FTP = 95 % der 20-Minuten-Leistung (Näherung).', steps: ['20 min einfahren mit 3 Antritten', '20 min so hart wie gleichmäßig möglich', 'ausfahren'] });
      else if (dl) put(3, 'bike', 'Rad locker', db, .62, { zone: watts(.56, .7), purpose: 'Entlastung.', steps: ['locker, hohe Trittfrequenz'] });
      else if (vo2) { const m = 4; put(3, 'bike', 'VO₂max-Intervalle', db, .86, { key: true, high: 5 * m, zone: watts(1.06, 1.15), purpose: 'Kleiner harter Anteil auf dem Rad, wo er die Gelenke am wenigsten belastet.', steps: ['12 min einfahren mit 3 Antritten', `5 × ${m} min bei ${watts(1.06, 1.15)}, 3 min locker`, 'ausfahren'] }); }
      else if (ph === 'Grundlage') { const m = 8 + block * 2; put(3, 'bike', 'Sweet Spot', db, .8, { key: true, mod: 3 * m, zone: watts(.88, .94), purpose: 'Viel Reiz nahe der FTP in kurzer Zeit.', steps: ['10 min einfahren', `3 × ${m} min bei ${watts(.88, .94)}, 4 min locker`, 'ausfahren'] }); }
      else if (ph === 'Aufbau') { const v = block === 0 ? [4, 8] : [3, 14]; put(3, 'bike', 'Kontrollierte Schwelle', db, .83, { key: true, ctrl: true, mod: v[0] * v[1], zone: watts(.9, .97), purpose: 'Norwegisches Prinzip: hoher Umfang knapp unter der Schwelle, kontrolliert statt ausbelastend.', steps: ['10 min einfahren', `${v[0]} × ${v[1]} min bei ${watts(.9, .97)}, 2 min locker`, 'unten im Bereich beginnen, nur die letzte Wiederholung oben', 'ausfahren'] }); }
      else if (ph === 'Spitze') put(3, 'bike', 'Renntempo-Blöcke', db, .76, { key: true, mod: 40, zone: watts(.68, .78), purpose: 'Rennleistung in Aeroposition festigen.', steps: ['10 min einfahren', `2 × 20 min bei ${watts(.72, .78)}`, 'ausfahren'] });
      else put(3, 'bike', 'Rad kurz und zügig', 50, .78, { key: true, mod: 18, zone: watts(.9, .97), purpose: 'Intensität halten, Müdigkeit abbauen.', steps: ['15 min locker', `3 × 6 min bei ${watts(.9, .97)}, 4 min locker`, 'ausfahren'] });
      /* Freitag */
      if (ph === 'Aufbau' && !dl) put(4, 'strength', 'Maximalkraft Erhalt', 40, .55, { zone: '3 × ' + SCHWER, purpose: 'Kraft halten, ohne die langen Einheiten zu stören.', steps: ['3 × 5 Sprünge', 'Kniebeuge oder Beinpresse', 'Rumänisches Kreuzheben, 2 Sätze', 'Wadenheben schwer', brems, 'Rumpf'] });
      if (ph === 'Spitze' && !dl) put(4, 'swim', 'Schwimmen lang', cap, .74, { zone: 'gleichmäßig', purpose: 'Distanzsicherheit, möglichst einmal im Neo und Freiwasser.', steps: ['200 m locker', `${2 + block} × 800 m gleichmäßig`, 'ausschwimmen'] });
      if (ph === 'Tapering') put(4, 'swim', 'Schwimmen kurz', i === 24 ? 40 : 30, .74, { mod: 8, zone: 'locker mit Renntempo', purpose: 'Häufigkeit halten, Umfang senken.', steps: ['300 m locker', '8 × 50 m Renntempo', 'ausschwimmen'] });
      /* Wochenende */
      let rest = H * 60 - wk.reduce((s, x) => s + x.min, 0);
      const recent = longs.slice(-4), lim = recent.length ? Math.max(...recent, Math.max(...recent) * 1.1, Math.max(...recent) + 5) : 1e3;
      const lr = Math.floor(Math.min(LR[i] * H / HOURS[i], rest * .58, lim) * (bergtag ? .92 : 1) / 5) * 5; /* Bergtag kürzer, weil Bergablaufen mechanisch mehr belastet */ longs.push(Math.max(lr, dr));
      rest -= lr;
      const swimSun = !dl && ((ph === 'Grundlage' && i >= 4) || ph === 'Aufbau') && rest > 110 ? 45 : 0;
      const brick = !dl && rest > 200 ? (ph === 'Aufbau' ? 20 + block * 5 : ph === 'Spitze' ? 40 : 0) : i === 24 ? 20 : 0;
      rest -= swimSun + brick;
      const bcap = i === 22 ? 240 : dl ? 90 + i * 5 : ph === 'Grundlage' ? 210 : ph === 'Aufbau' ? 285 : ph === 'Spitze' ? 330 : i === 24 ? 210 : 150;
      const late = !dl && ph === 'Aufbau' && i >= 16 ? 10 : !dl && ph === 'Spitze' ? 20 : 0, g = i < 8 ? 40 : i < 12 ? 50 : i < 16 ? 60 : i < 20 ? 70 : 80;
      const lb = Math.min(rest, bcap), extra = dl || ph === 'Tapering' ? 0 : rest - lb;
      put(5, 'bike', late === 20 ? 'Lange Radfahrt, Rennsimulation' : 'Lange Radfahrt', lb, late === 20 ? .69 : late ? .66 : .64, { key: true, sfx: 'L', mod: late * 3, fuel: lb >= 90 ? g : 0, zone: watts(.56, .72), purpose: late ? 'Renntempo erst in der letzten Hälfte: trainiert, unter Ermüdung stabil zu bleiben.' : 'Aerobe Grundlage, Verpflegung üben.', steps: [late ? 'erste Hälfte locker' : 'gleichmäßig locker, Spitzen am Berg vermeiden', late ? `danach 3 × ${late} min bei ${watts(.7, .78)}, 10 min locker` : 'Trittfrequenz variieren', lb >= 90 ? `Verpflegung: ${g} g Kohlenhydrate je Stunde` : 'Wasser genügt'] });
      put(5, 'run', 'Koppellauf', brick, .74, { sfx: 'B', mod: Math.max(0, brick - 10), zone: 'geplantes Marathontempo, erste 5 min bremsen', purpose: 'Umstieg von Rad auf Lauf gewöhnen.', steps: ['direkt nach dem Rad', 'locker anlaufen, dann Renntempo'] });
      const tr = ph === 'Grundlage' || ph === 'Aufbau', dn = lr < 60 ? 0 : bergtag ? [8, 10, 12, 15, 15][i >> 2] : flat ? Math.min(DOWN[i], 6) : DOWN[i];
      put(6, 'run', bergtag ? 'Bergtag, langer Traillauf' : tr ? 'Langer Traillauf' : 'Langer Lauf', lr, .7, { key: true, trail: tr, bergtag, down: dn, sfx: 'L', fuel: lr >= 90 ? Math.min(60, g) : 0, zone: tr ? 'Zone 2 nach Puls, Pace ignorieren' : 'Zone 2, Puls statt Pace', purpose: bergtag ? 'Einmal im Monat echte Höhenmeter. Ein Bergab-Reiz alle drei bis vier Wochen hält den Muskelschutz wahrscheinlich aufrecht.' : ph === 'Spitze' ? 'Ermüdungsresistenz auf festem Untergrund wie im Rennen.' : dn ? 'Ausdauer plus dosiertes Bergablaufen, damit die Oberschenkel Bremsarbeit vertragen.' : 'Ausdauer im Gelände, heute ohne Bergab-Reiz.', steps: ['locker beginnen', tr ? 'steile Anstiege gehen, sobald der Puls die Zone verlässt' : 'gleichmäßig nach Puls', dn ? (flat && !bergtag ? `${dn * 2} × etwa 30 s an Rampe, Damm oder Brücke zügig bergab, kurze schnelle Schritte` : `insgesamt ${dn} min zügig bergab, −8 bis −15 %, kurze schnelle Schritte, auf mehrere Abschnitte verteilt`) : 'bergab bewusst locker', ...(bergtag ? ['Ausflug in hügeliges Gelände, 300–600 Höhenmeter genügen', 'klappt der Ausflug nicht: verschieben oder 12 × 30 s Rampe bergab'] : []), lr >= 90 ? `Verpflegung: ${Math.min(60, g)} g Kohlenhydrate je Stunde` : 'Wasser genügt'] });
      put(6, 'swim', 'Schwimmen Ausdauer', swimSun, .72, { zone: 'ruhig', purpose: 'Zweiter Schwimmreiz, der gelenkschonend Umfang bringt.', steps: ['200 m locker', `${3 + block} × 400 m ruhig`, 'ausschwimmen'] });
      put(6, 'bike', 'Rad locker', extra >= 20 ? extra : 0, .6, { sfx: 'E', zone: watts(.56, .66), purpose: 'Umfang mit wenig Stoßbelastung.', steps: ['flach und locker'] });
    }
    wk.forEach(s => { s.phase = ph; s.plannedDate = s.date; });
    /* Der Plan rechnet mit einem Rennen am Sonntag. Liegt es früher, rückt die Rennwoche nach vorn und nichts landet am oder nach dem Renntag. */
    if (off < 6 && i >= N - 2) for (const s of [...wk]) {
      if (s.sport === 'race') continue; if (i === N - 1) s.date = s.plannedDate = add(s.date, off - 6);
      const left = diff(s.date, prof.raceDate); if (left < 1 || s.date < mon) wk.splice(wk.indexOf(s), 1);
      else if (i === N - 2 && left <= 5 && s.min > 60) { s.load = Math.round(s.load * 60 / s.min); s.min = 60; s.mod = Math.min(s.mod, 15); s.key = false; s.steps = ['locker und nur eine Stunde, das Rennen ist nah']; }
    }
    weeks.push({ i: w0, n: w0 + 1 + vor, of: N + vor, start: mon, phase: ph, deload: dl, min: wk.reduce((s, x) => s + x.min, 0) });
    sessions.push(...wk.filter(s => s.date >= start));
  }
  return { weeks, sessions };
}

/* ---------- Einheit tauschen ----------
   Behält die Art des Reizes (locker, lang, Schwelle, hart, Renntempo) und rechnet Dauer und Ablauf um. Faktoren, Obergrenzen und Intervallformen sind eigene Faustregeln. */
const TF = { bike: { run: .7, swim: .65 }, run: { bike: 1.3, swim: .9 }, swim: { run: .8, bike: 1.2 }, strength: { run: .9, bike: 1.2, swim: 1 } }, TMAX = { run: 150, bike: 300, swim: 75 };
const TT = { locker: ['Lauf locker', 'Rad locker', 'Schwimmen locker'], lang: ['Langer Lauf', 'Lange Radfahrt', 'Schwimmen lang'], schwelle: ['Schwellenlauf', 'Rad an der Schwelle', 'Schwimmen zügig'], hart: ['Laufintervalle', 'Radintervalle', 'Schwimmintervalle'], renn: ['Lauf im Renntempo', 'Rad im Renntempo', 'Schwimmen im Renntempo'] };
const TI = { locker: [.68, .62, .7], lang: [.7, .64, .72], schwelle: [.8, .82, .8], hart: [.82, .84, .82], renn: [.77, .76, .77] };
const swapKind = s => s.sport === 'strength' ? 'locker' : s.test ? 'schwelle' : s.sfx === 'L' ? 'lang' : s.high >= 5 ? 'hart' : s.mod >= 6 ? /renntempo|wassergefühl|koppellauf|schwimmen kurz|rad-check/i.test(s.title) ? 'renn' : 'schwelle' : 'locker';
/* Übliche Dauer nach dem Tausch. o: { lauf } längster Lauf der letzten 30 Tage in Minuten */
function swapMin(s, to, prof, o = {}) {
  const wd = (day(s.date).getDay() + 6) % 7 < 5; let m = s.min * (TF[s.sport] || {})[to]; m = Math.min(m, TMAX[to], wd ? prof.weekdayMax || 60 : 1e3); if (to === 'run' && o.lauf) m = Math.min(m, Math.max(20, Math.floor(o.lauf * 1.1 / 5) * 5)); return Math.max(20, r5(m));
}
function swap(s, to, prof, min) {
  const k = swapKind(s), x = ['run', 'bike', 'swim'].indexOf(to); if (x < 0 || to === s.sport || s.sport === 'race') return s;
  const w = (a, b) => prof.ftp ? `${Math.round(prof.ftp * a)}–${Math.round(prof.ftp * b)} W` : `${Math.round(a * 100)}–${Math.round(b * 100)} % der FTP`, L = prof.lthr, hf = (a, b) => L ? `, ${Math.round(L * a)}–${Math.round(L * b)} bpm` : '', ruhig = L ? `, unter ${Math.round(L * .9)} bpm` : '';
  const warm = min >= 50 ? 15 : min >= 30 ? 10 : 5, cool = min >= 50 ? 10 : 5, ziel = s.min ? (s.high || s.mod || 0) * min / s.min : 0; let mod = 0, high = 0, steps, zone;
  /* So viele Wiederholungen, wie der alte Reiz verlangt und wie hineinpassen */
  const reps = (len, rest, lo, hi) => { let n = clamp(Math.round(ziel / len), lo, hi); while (n > 1 && warm + n * len + (n - 1) * rest + cool > min) n--; return n; };
  if (k === 'locker') { zone = [`Zone 1–2${ruhig}, Gespräch möglich`, w(.56, .7), 'ruhig, sauber'][x]; steps = [['durchgehend locker, du kannst dich unterhalten', 'Anstiege ruhig nehmen oder gehen'], ['durchgehend locker, hohe Trittfrequenz'], ['5 min einschwimmen', 'Technikübungen und lockere Bahnen im Wechsel', 'locker ausschwimmen']][x]; }
  else if (k === 'lang') { zone = [`Zone 1–2${ruhig}, Puls statt Pace`, w(.56, .72), 'ruhig, gleichmäßig'][x]; const n = Math.max(2, Math.floor((min - 15) / 9)); steps = [['ruhig beginnen, durchgehend locker', min >= 75 ? 'Kohlenhydrate und Wasser mitnehmen, ab der ersten halben Stunde' : 'die letzten 5 min austrudeln'], ['durchgehend gleichmäßig und locker', min >= 75 ? 'Verpflegung wie im Wettkampf üben' : 'hohe Trittfrequenz'], ['10 min einschwimmen', `${n} × 400 m ruhig, 30 s Pause`, 'locker ausschwimmen']][x]; }
  else if (k === 'hart') { if (x === 2) { const n = reps(2, .5, 4, 12); high = n * 2; steps = [`${warm} min einschwimmen, zuletzt etwas schneller`, `${n} × 100 m schnell, 30 s Pause`, 'locker ausschwimmen']; } else { const n = reps(3, 2, 3, 6); high = n * 3; steps = [`${warm} min einlaufen, am Ende 3 kurze Steigerungen`, `${n} × 3 min hart, aber gleichmäßig, 2 min locker dazwischen`, 'locker auslaufen']; } zone = [`hart, aber gleichmäßig${hf(1, 1.05)} am Ende der Wiederholungen`, w(1.06, 1.15), 'schnell, Technik bleibt sauber'][x]; }
  else { const rt = k === 'renn', len = ziel < 16 ? 5 : 8; if (x === 2) { const n = reps(4, .5, 3, 10); mod = n * 4; steps = [`${warm} min einschwimmen`, `${n} × 200 m ${rt ? 'im geplanten Renntempo' : 'zügig'}, 20–30 s Pause`, 'locker ausschwimmen']; } else { const n = reps(len, 2, 2, 5); mod = n * len; steps = [`${warm} min einlaufen`, `${n} × ${len} min ${rt ? 'im geplanten Renntempo' : 'knapp unter der Schwelle'}, 2 min locker dazwischen`, 'locker auslaufen']; } zone = rt ? ['geplantes Marathontempo', w(.68, .78), 'geplantes Renntempo'][x] : [`knapp unter dem Schwellenpuls${hf(.95, 1)}`, w(.88, .96), 'zügig, Technik bleibt sauber'][x]; }
  if (to === 'bike') steps = steps.map(t => t.replace('einlaufen', 'einfahren').replace('auslaufen', 'ausfahren').replace('Steigerungen', 'Antritten').replace('3 kurze Antritten', '3 kurze Antritte'));
  const IF = TI[k][x]; return { ...s, sport: to, title: TT[k][x], min, IF, mod, high, load: Math.round(min / 60 * IF * IF * 100), key: s.key && k !== 'locker', zone, steps, trail: false, bergtag: false, down: 0, ctrl: false, test: false, fuel: undefined, purpose: `Getauscht statt „${s.title}“. ${{ locker: 'Lockere Zeit für Herz und Kreislauf, nur mit anderen Muskeln.', lang: 'Lange, ruhige Ausdauer mit anderen Muskeln.', schwelle: 'Ähnlich fordernder Reiz an der Schwelle, nur mit anderen Muskeln.', hart: 'Kurzer harter Reiz für die Sauerstoffaufnahme, nur mit anderen Muskeln.', renn: 'Zügiger, kontrollierter Reiz, nur mit anderen Muskeln.' }[k]}`, swap: { sport: s.sport, title: s.title, min: s.min, kind: k } };
}

/* ---------- FIT ---------- */
const FIT_EPOCH = 631065600;
const BT = { 0: [1, 'getUint8', 255], 1: [1, 'getInt8', 127], 2: [1, 'getUint8', 255], 0x83: [2, 'getInt16', 32767], 0x84: [2, 'getUint16', 65535], 0x85: [4, 'getInt32', 2147483647], 0x86: [4, 'getUint32', 4294967295], 0x88: [4, 'getFloat32', null], 0x89: [8, 'getFloat64', null], 0x0a: [1, 'getUint8', 0], 0x8b: [2, 'getUint16', 0], 0x8c: [4, 'getUint32', 0], 0x0d: [1, 'getUint8', 255] };
/* Alle Nachrichten der Datei der Reihe nach. m: erster Wert je Feld, m._: ganze Listen und Texte, m.$: Felder von Zusatzgeräten */
function* fitMsgs(buf) {
  const dv = new DataView(buf);
  if (dv.byteLength < 14 || String.fromCharCode(dv.getUint8(8), dv.getUint8(9), dv.getUint8(10), dv.getUint8(11)) !== '.FIT') throw new Error('Keine gültige FIT-Datei');
  let p = dv.getUint8(0); const size = dv.getUint32(4, true), end = Math.min(dv.byteLength, size ? p + size : dv.byteLength), defs = {}, dname = {}; let lastTs = 0, n = 0;
  const rd = (q, size, type, le) => { if (type === 7) { let t = ''; const u = new Uint8Array(buf, q, size), z = u.indexOf(0); t = new TextDecoder().decode(z < 0 ? u : u.subarray(0, z)); return t ? [t] : []; } if (type === 0x8e || type === 0x8f || type === 0x90) { const l = []; for (let k = 0; k + 8 <= size; k += 8) { const v = type === 0x8e ? dv.getBigInt64(q + k, le) : dv.getBigUint64(q + k, le); l.push(v === (type === 0x8e ? 0x7fffffffffffffffn : type === 0x90 ? 0n : 0xffffffffffffffffn) ? null : Number(v)); } return l; } const b = BT[type]; if (!b || size < b[0]) return []; const l = []; for (let k = 0; k + b[0] <= size; k += b[0]) { const v = dv[b[1]](q + k, le); l.push(v !== b[2] && Number.isFinite(v) ? v : null); } return l; };
  while (p < end) {
    let msg; try { msg = one(); } catch (e) { if (n < 10) throw new Error('FIT-Datei beschädigt'); return; } /* Aufzeichnung mitten im Schreiben abgebrochen: alles davor zählt */
    if (msg) { n++; yield msg; }
  }
  function one() {
    const h = dv.getUint8(p++); let local, cts = null;
    if (h & 0x80) { local = (h >> 5) & 3; const o = h & 31; cts = lastTs + ((o - (lastTs & 31)) & 31); }
    else if (h & 0x40) {
      const le = dv.getUint8(p + 1) === 0, num = dv.getUint16(p + 2, le), nf = dv.getUint8(p + 4); p += 5;
      const f = []; for (let k = 0; k < nf; k++, p += 3) f.push([dv.getUint8(p), dv.getUint8(p + 1), dv.getUint8(p + 2)]);
      const dev = []; if (h & 0x20) { const nd = dv.getUint8(p++); for (let k = 0; k < nd; k++, p += 3) dev.push([dv.getUint8(p), dv.getUint8(p + 1), dv.getUint8(p + 2)]); }
      defs[h & 15] = { le, num, f, dev }; return null;
    } else local = h & 15;
    const d = defs[local]; if (!d) throw new Error('FIT-Datei beschädigt');
    const m = {};
    for (const [id, size, type] of d.f) { const l = rd(p, size, type, d.le), v = l.find(x => x != null); if (v != null) { if (typeof v === 'number' && l[0] != null) m[id] = l[0]; if (l.length > 1 || typeof v === 'string') (m._ ||= {})[id] = typeof v === 'string' ? v : l; } p += size; }
    for (const [id, size, di] of d.dev) { const f = dname[di + '/' + id], l = f ? rd(p, size, f.t, d.le).filter(x => x != null) : []; l.forEach((v, j) => { (m.$ ||= {})[f.n + (f.x || '') + (j ? ' #' + (j + 1) : '') + (f.u ? ' (' + f.u + ')' : '')] = typeof v === 'number' ? v / (f.s || 1) - (f.o || 0) : v; }); p += size; }
    if (d.num === 206 && m._ && m._[3]) { const id = m[0] + '/' + m[1], tw = Object.entries(dname).filter(([k, x]) => k !== id && x.n === m._[3] && x.u === m._[8]).length; dname[id] = { t: m[2], n: m._[3], u: m._[8], s: m[6], o: m[7], x: tw ? ' App ' + (tw + 1) : '' }; }
    if (m[253] != null) lastTs = m[253]; else if (cts != null) { m[253] = cts; lastTs = cts; }
    return { num: d.num, m };
  }
}
/* Originaldatei vollständig als Tabelle: { Nachricht: [{Feld: Wert}] } */
function fitAll(buf) {
  const P = root.FitP || {}, out = {};
  for (const { num, m } of fitMsgs(buf)) { const d = P[num], k = d ? d[0] : 'unbekannt_' + num, o = {}; for (const [id, v0] of Object.entries(m)) { if (id === '_' || id === '$') continue; const f = d && d[1][id], [n, sc, of] = f ? f.split('|') : ['feld_' + id], g = x => x == null ? null : id === '253' || /Time$/.test(n) && x > 6e8 ? new Date((x + FIT_EPOCH) * 1000).toISOString() : /Lat$|Long$|Lat[A-Z]|Long[A-Z]/.test(n) && Math.abs(x) > 1000 ? Math.round(x * 180 / 2147483648 * 1e5) / 1e5 : sc ? Math.round((x / sc - (of || 0)) * 1000) / 1000 : x; o[id === '253' ? 'timestamp' : n] = m._ && Array.isArray(m._[id]) ? m._[id].map(g) : g(v0); } if (m._) for (const [id, v] of Object.entries(m._)) if (typeof v === 'string') o[(d && d[1][id] || 'feld_' + id).split('|')[0]] = v; if (m.$) Object.assign(o, m.$); (out[k] ||= []).push(o); }
  return out;
}
/* DFA alpha 1 aus Herzschlagabständen: 2-Minuten-Fenster, Fenstergrößen 4–16 Schläge */
function dfa1(rr) { const n = rr.length, mu = mean(rr), y = []; let c = 0; for (const v of rr) y.push(c += v - mu); const X = [], Y = []; for (let w = 4; w <= 16; w++) { let sum = 0, k = 0; for (let i = 0; i + w <= n; i += w) { let sx = 0, sy = 0, sxy = 0, sxx = 0; for (let j = 0; j < w; j++) { sx += j; sy += y[i + j]; sxy += j * y[i + j]; sxx += j * j; } const b = (w * sxy - sx * sy) / (w * sxx - sx * sx), a = (sy - b * sx) / w; for (let j = 0; j < w; j++) sum += (y[i + j] - a - b * j) ** 2; k += w; } X.push(Math.log(w)); Y.push(Math.log(Math.sqrt(sum / k) || 1e-9)); } const mx = mean(X), my = mean(Y); return X.reduce((q, v, i) => q + (v - mx) * (Y[i] - my), 0) / X.reduce((q, v) => q + (v - mx) ** 2, 0); }
function rrState(rr) {
  if (!rr || rr.length < 600) return null; const W = []; let i = 0, t = 0; const T = rr.map(v => t += v);
  for (let s = 0; s + 120 <= T[T.length - 1]; s += 60) { while (i < T.length && T[i] < s) i++; const l = []; let bad = 0; for (let k = i; k < T.length && T[k] < s + 120; k++) { const q = l.length ? mean(l.slice(-5)) : rr[k]; if (rr[k] < .27 || rr[k] > 1.8 || Math.abs(rr[k] / q - 1) > .1 && l.length > 5) bad++; else l.push(rr[k]); } if (l.length < 100 || bad / (l.length + bad) > .05) continue; W.push([60 / mean(l), dfa1(l)]); }
  if (W.length < 5) return { n: W.length }; const x = W.map(w => w[1]), h = W.map(w => w[0]), mx = mean(x), mh = mean(h), sxx = x.reduce((q, v) => q + (v - mx) ** 2, 0), shh = h.reduce((q, v) => q + (v - mh) ** 2, 0), sxh = x.reduce((q, v, k) => q + (v - mx) * (h[k] - mh), 0), rc = sxh / Math.sqrt(sxx * shh || 1), b = sxh / (shh || 1), at = mh + (.75 - mx) / (b || 1), R = v => Math.round(v * 100) / 100;
  return { n: W.length, a: R(mx), r: R(rc), thr: W.length >= 12 && rc < -.7 && Math.min(...x) < .7 && Math.max(...x) > .85 && at > Math.min(...h) && at < Math.max(...h) ? Math.round(at) : null };
}
/* Werte, die jede Sekunde in der Datei stehen, aber von Garmin nicht dokumentiert sind (Zuordnung öffentlich geprüft, Quelle im Lexikon) */
const UND = { 90: ['performance_condition', 1], 136: ['wrist_heart_rate (bpm)', 1], 137: ['potential_stamina (%)', 1], 138: ['available_stamina (%)', 1], 143: ['body_battery', 1], 144: ['strap_heart_rate (bpm)', 1], 146: ['step_speed_loss (cm/s)', 100], 147: ['step_speed_loss_percent (%)', 100] };
const extraZ = m => { let z = m.$ ? { ...m.$ } : null; for (const k in UND) if (typeof m[k] === 'number') (z ||= {})[UND[k][0]] = m[k] / UND[k][1]; return z; };
/* Jedes Feld jeder Nachricht, ohne Auswahl. Mehrere Messungen werden zu [Schnitt, Tiefst, Höchst, Anzahl]. Einzelmessungen und Koordinaten bleiben im Original. */
const rnd = v => { const a = Math.abs(v); return !Number.isFinite(v) ? null : a >= 1000 ? Math.round(v) : a >= 1 ? Math.round(v * 100) / 100 : Math.round(v * 1e4) / 1e4; };
function fieldStats(list, num) {
  const P = (root.FitP || {})[num], F = P ? P[1] : {}, S = {}, T = {}, add = (n, v) => { const s = S[n] ||= [0, Infinity, -Infinity, 0]; s[0] += v; if (v < s[1]) s[1] = v; if (v > s[2]) s[2] = v; s[3]++; };
  for (const m of list) { for (const id in m) { if (id === '_' || id === '$') continue; const f = F[id], [n, sc, of] = f ? f.split('|') : ['feld_' + id]; if (/Lat$|Long$/.test(n) || !f && num === 20 && (id === '0' || id === '1')) { T[n] = 'nur im Original, schützt Start und Ziel'; continue; } if (m._ && Array.isArray(m._[id])) continue; if (m[id] == null) continue; const t = id === '253' || /[tT]ime(stamp|Created)?$|^timestamp/.test(n) && m[id] > 6e8; if (t) { if (!T[id === '253' ? 'timestamp' : n]) T[id === '253' ? 'timestamp' : n] = new Date((m[id] + FIT_EPOCH) * 1000).toISOString(); continue; } add(n, m[id] / (+sc || 1) - (+of || 0)); }
    if (m._) for (const [id, v] of Object.entries(m._)) { const [n, sc, of] = (F[id] || 'feld_' + id).split('|'); if (typeof v === 'string') { if (v) T[n] = T[n] && !T[n].split(', ').includes(v) && T[n].length < 200 ? T[n] + ', ' + v : T[n] || v; } else v.forEach((x, i) => { if (x != null) add(n + '_' + (i + 1), x / (+sc || 1) - (+of || 0)); }); }
    if (m.$) for (const [n, v] of Object.entries(m.$)) if (typeof v === 'number') add(n, v); else if (v) T[n] = String(v); }
  const o = {}; for (const [n, s] of Object.entries(S)) o[n] = s[3] === 1 || s[1] === s[2] ? rnd(s[2]) : [rnd(s[0] / s[3]), rnd(s[1]), rnd(s[2]), s[3]]; return { o, T };
}
/* Alle Werte der Originaldatei unter ihrem heutigen Namen, ohne etwas neu zu laden. Ältere Auswertungen haben Felder, deren Bedeutung damals offen war, als „nachricht_79.feld_8“ gespeichert.
   Der Rohwert stand immer schon da, hier bekommt er Name und Einheit. */
const NF = new WeakMap(), LEER = /^(vO2Max|lactateThreshold|newMaxHeartRate|runningLactate|cyclingLactate|primaryBenefit)/;
function felder(a) {
  let o = NF.get(a); if (o) return o; o = {}; const P = root.FitP || {}, num = Object.fromEntries(Object.entries(P).map(([n, [m]]) => [m, n]));
  const setz = (pre, n, k, v) => {
    const m = /^feld_(\d+)(_\d+)?$/.exec(k), d = m && P[n] && P[n][1][m[1]]; let nm = k, g = x => x;
    if (d) { const [x, sc, of] = d.split('|'); nm = x + (m[2] || ''); g = x => typeof x === 'number' ? rnd(x / (+sc || 1) - (+of || 0)) : x; } else if (pre === 'firstbeat.' && /^(an)?aerobic_load$/.test(k)) g = x => x >= 4000 ? rnd(x / 65536) : x;
    let w = Array.isArray(v) ? [g(v[0]), g(v[1]), g(v[2]), v[3]] : g(v); if (d && /Time(stamp)?$/.test(nm) && typeof w === 'number' && w > 6e8) w = new Date((w + FIT_EPOCH) * 1000).toISOString().slice(0, 16).replace('T', ' ') + ' UTC'; if (w === 0 && LEER.test(nm)) w = 'nicht bestimmt'; if (o[pre + nm] == null) o[pre + nm] = w;
  };
  for (const [k, v] of Object.entries(a.alle || {})) setz('Datei: ', 18, k.replace(/^Datei: /, ''), v);
  for (const [k, v] of Object.entries(a.rec || {})) setz('Verlauf: ', 20, k, v);
  for (const [k, v] of Object.entries(a.fit || {})) { const i = k.indexOf('.'), m = k.slice(0, i), z = /^nachricht_(\d+)$/.exec(m), n = z ? z[1] : num[m]; setz((z && P[z[1]] ? P[z[1]][0] : m) + '.', n, k.slice(i + 1), v); }
  NF.set(a, o); return o;
}
/* w: { sport, trail } überstimmt die Datei, wenn du die Sportart in Garmin Connect geändert hast. Nur bei einer einzelnen Einheit. */
function parseFit(buf, w) {
  const recs = [], sess = [], lens = [], sets = [], laps = [], rr = [], X = {}, rest = {}, q = (v, k) => v != null ? v / k : null;
  for (const { num, m } of fitMsgs(buf)) {
    if (num !== 20 && num !== 18 && num !== 78) (rest[num] ||= []).push(m);
    const d = { num };
    if (d.num === 20) {
      const sp = m[73] != null ? m[73] : m[6], al = m[78] != null ? m[78] : m[2];
      recs.push({ ts: m[253] + FIT_EPOCH, lat: m[0] != null ? m[0] * 180 / 2147483648 : null, lon: m[1] != null ? m[1] * 180 / 2147483648 : null, alt: al != null ? al / 5 - 500 : null, hr: m[3] != null ? m[3] : null, dist: m[5] != null ? m[5] / 100 : null, spd: sp != null ? sp / 1000 : null, pw: m[7] != null ? m[7] : null, cad: m[4] != null ? m[4] + (m[53] || 0) / 128 : null,
        tc: q(m[13], 1), vo: q(m[39], 10), ct: q(m[41], 10), stb: q(m[84], 100), vr: q(m[83], 100), sl: q(m[85], 10), re: m[108] != null ? m[108] / 100 : q(m[99], 1), core: q(m[139], 100), rp: m[30] != null && m[30] & 128 ? m[30] & 127 : null, te: m[43] != null || m[44] != null ? mean([m[43], m[44]].filter(x => x != null)) / 2 : null, ps: m[45] != null || m[46] != null ? mean([m[45], m[46]].filter(x => x != null)) / 2 : q(m[47], 2), z: extraZ(m), m });
    } else if (d.num === 18) sess.push(m); else if (d.num === 101) lens.push(m); else if (d.num === 225) sets.push(m); else if (d.num === 19) laps.push(m); else if (d.num === 78) rr.push(...(m._ && Array.isArray(m._[0]) ? m._[0] : [m[0]]).filter(v => v != null).map(v => v / 1000));
    else if (d.num === 128) X.wx ||= m; else if (d.num === 7) X.zt = m; else if (d.num === 216 && (m[0] === 18 || !X.tz)) X.tz = m; else if (d.num === 229) X.met = m;
  }
  if (!sess.length && !recs.length) throw new Error('Die FIT-Datei enthält keine Aktivität');
  const out = [];
  for (const s of sess.length ? sess : [{}]) {
    if (s[2] == null && !recs.length) continue; const t0 = s[2] != null ? s[2] + FIT_EPOCH : recs[0].ts, el = s[7] != null ? s[7] / 1000 : null;
    let sport = fitSport(s[5], s[6]), trail = s[6] === 3; if (!sport) continue; if (w && w.sport && sess.length < 2) { sport = w.sport; trail = !!w.trail; }
    const rs = sess.length > 1 && el ? recs.filter(r => r.ts >= t0 && r.ts <= t0 + el) : recs;
    out.push(makeActivity(rs, { t0, sport, trail, tm: s[8] != null ? s[8] / 1000 : null, dist: s[9] != null ? s[9] / 100 : null, kcal: s[11], hr: s[16], hrMax: s[17], asc: s[22], pw: s[20], src: 'FIT-Datei',
      ses: { te: q(s[24], 10), ate: q(s[137], 10), tl: s[168] != null && s[168] > 0 ? s[168] / 65536 : null, tc: q(s[57], 1), tcx: q(s[58], 1), ct: q(s[91], 10), vo: q(s[89], 10), vr: q(s[132], 100), sl: q(s[134], 10), stb: q(s[133], 100), rp: s[37] != null && s[37] & 32768 ? (s[37] & 16383) / 100 : null, cad: q(s[18], 1), re: s[169] != null ? s[169] / 100 : q(s[147], 1), pool: s[44] != null ? s[44] / 100 : null },
      rr: sess.length > 1 ? null : rr, x: X, all: s, rest: sess.length > 1 && el ? Object.fromEntries(Object.entries(rest).map(([n, l]) => [n, l.filter(x => x[253] == null || x[253] + FIT_EPOCH >= t0 - 5 && x[253] + FIT_EPOCH <= t0 + el + 60)]).filter(x => x[1].length)) : rest, laps: laps.filter(x => x[2] == null || x[2] + FIT_EPOCH >= t0 - 5 && (!el || x[2] + FIT_EPOCH < t0 + el - 1)),
      lens: lens.filter(x => x[2] == null || x[2] + FIT_EPOCH >= t0 - 5 && (!el || x[2] + FIT_EPOCH <= t0 + el + 5)), sets }));
  }
  if (!out.length) throw new Error('Keine unterstützte Sportart in der Datei');
  return out;
}
function fitSport(s, sub) {
  if (s === 3) return null;
  if (s === 1) return 'run'; if (s === 2 || s === 21) return 'bike'; if (s === 5) return 'swim';
  if (sub === 20 || s === 10 && !sub) return 'strength'; /* Yoga, Pilates und Cardio sind keine Krafteinheit */
  return 'other';
}

/* ---------- TCX / GPX ---------- */
function hav(a, b, c, d) { const R = 6371000, k = Math.PI / 180, x = Math.sin((c - a) * k / 2) ** 2 + Math.cos(a * k) * Math.cos(c * k) * Math.sin((d - b) * k / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(x)); }
function txt(el, n) { const e = el.getElementsByTagNameNS('*', n)[0]; return e ? e.textContent.trim() : null; }
const num = v => { const n = parseFloat(v); return v == null || !Number.isFinite(n) ? null : n; };
function parseXml(text, kind) {
  const x = new DOMParser().parseFromString(text, 'application/xml');
  if (x.getElementsByTagName('parsererror').length) throw new Error('Datei ist nicht lesbar');
  const guess = s => /hik|walk|wander|spazier/i.test(s) ? 'other' : /run|lauf|trail/i.test(s) ? 'run' : /bik|cycl|rad|ride/i.test(s) ? 'bike' : /swim|schwimm/i.test(s) ? 'swim' : 'other';
  const pts = (list, gpx) => {
    let dist = 0, prev = null;
    return [...list].map(e => {
      const r = { ts: Date.parse(txt(e, gpx ? 'time' : 'Time')) / 1000, hr: null, dist: null, spd: null, pw: null };
      if (gpx) { r.lat = num(e.getAttribute('lat')); r.lon = num(e.getAttribute('lon')); r.alt = num(txt(e, 'ele')); r.hr = num(txt(e, 'hr')); r.pw = num(txt(e, 'power')); }
      else { r.lat = num(txt(e, 'LatitudeDegrees')); r.lon = num(txt(e, 'LongitudeDegrees')); r.alt = num(txt(e, 'AltitudeMeters')); const hb = e.getElementsByTagNameNS('*', 'HeartRateBpm')[0]; r.hr = hb ? num(txt(hb, 'Value')) : null; r.dist = num(txt(e, 'DistanceMeters')); r.pw = num(txt(e, 'Watts')); }
      if (r.dist == null) { if (prev && r.lat != null && prev.lat != null) dist += hav(prev.lat, prev.lon, r.lat, r.lon); if (r.lat != null) { r.dist = dist; prev = r; } }
      return r;
    }).filter(r => Number.isFinite(r.ts));
  };
  const out = [];
  if (kind === 'gpx') for (const t of x.getElementsByTagNameNS('*', 'trk')) { const r = pts(t.getElementsByTagNameNS('*', 'trkpt'), true); if (r.length > 1) out.push(makeActivity(r, { t0: r[0].ts, sport: (q => q !== 'other' ? q : guess(txt(t, 'type') ? '' : txt(t, 'name') || ''))(guess(txt(t, 'type') || '')), trail: /trail/i.test(txt(t, 'type') || ''), src: 'GPX-Datei' })); }
  else for (const a of x.getElementsByTagNameNS('*', 'Activity')) {
    const r = pts(a.getElementsByTagNameNS('*', 'Trackpoint'), false); let tm = 0, kc = 0;
    for (const l of a.getElementsByTagNameNS('*', 'Lap')) { tm += num(txt(l, 'TotalTimeSeconds')) || 0; kc += num(txt(l, 'Calories')) || 0; }
    if (r.length > 1) out.push(makeActivity(r, { t0: r[0].ts, sport: guess(a.getAttribute('Sport') || ''), tm: tm || null, kcal: kc || null, src: 'TCX-Datei' }));
  }
  if (!out.length) throw new Error('Keine Aktivität mit Zeitstempeln gefunden');
  return out;
}

/* ---------- Garmin-Listenexport (CSV) ---------- */
function csvRows(t) {
  const rows = []; let row = [], c = '', q = false; const sep = (t.split('\n')[0].match(/;/g) || []).length > 3 ? ';' : ',';
  for (let i = 0; i < t.length; i++) { const ch = t[i]; if (q) { if (ch === '"') { if (t[i + 1] === '"') { c += '"'; i++; } else q = false; } else c += ch; } else if (ch === '"') q = true; else if (ch === sep) { row.push(c); c = ''; } else if (ch === '\n') { row.push(c.replace(/\r$/, '')); rows.push(row); row = []; c = ''; } else c += ch; }
  if (c || row.length) { row.push(c); rows.push(row); } return rows;
}
function csvNum(s, dist) { if (!s || /^-+$/.test(s.trim())) return null; s = s.trim(); if (/,\d{1,2}$/.test(s) || dist && /^\d+,\d+$/.test(s) && !/,\d{3}$/.test(s)) s = s.replace(/\./g, '').replace(',', '.'); else if (/^\d{1,3}(\.\d{3})+$/.test(s) && !dist) s = s.replace(/\./g, ''); else s = s.replace(/,/g, ''); return num(s); }
const hms = s => { if (!s || !/\d:\d/.test(s)) return null; return s.trim().replace(',', '.').split(':').reduce((a, b) => a * 60 + parseFloat(b), 0); };
function parseCsv(text) {
  const rows = csvRows(text.replace(/^\uFEFF/, '')), h = rows[0].map(x => x.trim().toLowerCase());
  const c = (...re) => { for (const r of re) { const i = h.findIndex(x => r.test(x)); if (i >= 0) return i; } return -1; };
  const I = { type: c(/aktivitätstyp|activity type/), date: c(/^datum|^date/), title: c(/titel|title/), dist: c(/^distan/), time: c(/^zeit$|^time$/, /bewegungszeit|moving time/), hr: c(/(ø|avg|durchschn).*(herz|hr)/), max: c(/max.*(herz|hr)/), kcal: c(/kalorien|calories/), asc: c(/anstieg gesamt|total ascent|gesamtaufstieg/), np: c(/normalized power|\(np/) };
  if (I.type < 0 || I.date < 0 || I.time < 0) throw new Error('Spalten nicht erkannt. Erwartet: Aktivitätenliste aus Garmin Connect');
  const out = [];
  for (const r of rows.slice(1)) {
    if (r.length < 4) continue;
    const m = r[I.date].match(/(\d{4})-(\d\d)-(\d\d)[ T]+(\d\d):(\d\d)(?::(\d\d))?/), tm = hms(r[I.time]); if (!m || !tm) continue;
    const t0 = new Date(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0)) / 1000, ty = r[I.type];
    const sport = /multi|triath/i.test(ty) ? null : /lauf|run|trail/i.test(ty) ? 'run' : /rad|cycl|bik|ride/i.test(ty) ? 'bike' : /schwimm|swim/i.test(ty) ? 'swim' : /kraft|strength/i.test(ty) ? 'strength' : 'other';
    if (!sport) continue;
    let d = csvNum(r[I.dist], true); if (sport === 'swim') { const m2 = csvNum(r[I.dist]); d = m2 != null && m2 >= 100 ? m2 : d != null ? d * 1000 : null; } else if (d != null) d *= 1000;
    const g = k => I[k] >= 0 ? csvNum(r[I[k]]) : null;
    out.push(makeActivity([], { t0, sport, trail: /trail/i.test(ty), title: I.title >= 0 ? r[I.title] : '', tm, dist: d || null, hr: g('hr'), hrMax: g('max'), kcal: g('kcal'), asc: g('asc'), np: g('np'), src: 'Garmin-CSV' }));
  }
  if (!out.length) throw new Error('Keine Aktivitäten in der CSV gefunden');
  return out;
}

/* ---------- Aktivität aus Rohdaten ---------- */
const HIDE = 500; /* Meter um Start und Ziel ohne Koordinaten */
/* Weitere Messwerte einer Einheit: Lauf-, Tret- und Schwimmtechnik, Temperatur, Atmung, Leistungsspitzen, Kraftsätze. Nur was die Datei enthält. */
function more(act, m, A, per, mov) {
  const S = m.ses || {}, R = (v, k = 1) => v == null || !Number.isFinite(v) ? null : Math.round(v * 10 ** k) / 10 ** k, ok = (v, a, b) => v != null && v >= a && v <= b ? v : null;
  const avg = (k, lo, hi, f) => { let s = 0, t = 0; for (const x of A) { const v = x.q[k]; if (v != null && v >= lo && v <= hi && x.dt && (!f || f(x))) { s += v * x.dt; t += x.dt; } } return t >= 120 ? s / t : null; };
  const put = (k, o) => { const z = Object.fromEntries(Object.entries(o).filter(x => x[1] != null)); if (Object.keys(z).length) act[k] = z; };
  const tm = avg('tc', -30, 55), t = tm != null ? tm : ok(S.tc, -30, 55), tl = A.map(x => x.q.tc).filter(v => v != null && v < 60).sort((a, b) => a - b);
  const z = m.x || {}, w = z.wx, tz = z.tz || {}, zt = z.zt || {}; if (w && w[1] != null) put('wx', { t: ok(w[1], -40, 60), f: ok(w[6], -60, 70), h: ok(w[7], 0, 100), w: w[4] != null ? R(w[4] / 1000 * 3.6, 0) : null, d: ok(w[3], 0, 360) });
  put('thr', { hr: ok(tz[13] ?? zt[2], 80, 230), max: ok(tz[11] ?? zt[1], 100, 240), rest: ok(tz[12], 25, 120), ftp: ok(tz[15] ?? zt[3], 50, 600), vo2: z.met && z.met[2] ? ok(R(z.met[2] / 10), 15, 95) : null });
  const L0 = (m.laps || []).slice(0, 120); if (L0.length > 1 || L0.length === 1 && L0[0][23] != null && L0[0][23] !== 0) act.laps = L0.map(x => Object.fromEntries(Object.entries({ t: x[8] != null ? R(x[8] / 1000, 0) : null, m: x[9] != null ? R(x[9] / 100, 0) : null, hr: x[15], hrx: x[16], pw: x[19], np: x[33], as: x[21], ds: x[22], i: x[23], cad: x[17] != null ? m.sport === 'run' ? x[17] * 2 : x[17] : null, ct: x[79] != null ? R(x[79] / 10, 0) : null, vr: x[118] != null ? R(x[118] / 100) : null, sw: x[73], s: x[71] }).filter(q => q[1] != null)));
  const dfa = rrState(m.rr); if (dfa) act.dfa = dfa;
  if (m.all) { const x = fieldStats([m.all], 18); act.alle = Object.fromEntries(Object.entries(x.o).map(([k, v]) => ['Datei: ' + k, v])); act.txt = Object.fromEntries(Object.entries(x.T).map(([k, v]) => ['Datei: ' + k, v])); }
  if (m.recs && m.recs.length && m.recs[0].m) { const x = fieldStats(m.recs.map(r => r.m), 20); act.rec = x.o; if (x.T.positionLat) (act.txt ||= {})['Verlauf: Position'] = x.T.positionLat; }
  if (m.rest) { const o = {}; for (const [num, l] of Object.entries(m.rest)) { const P = (root.FitP || {})[num], n = P ? P[0] : 'nachricht_' + num, x = fieldStats(l, num); for (const [k, v] of Object.entries(x.o)) o[n + '.' + k] = v; for (const [k, v] of Object.entries(x.T)) if (k !== 'timestamp') o[n + '.' + k] = String(v).slice(0, 200); if (l.length > 1) o[n + '.Anzahl'] = l.length; } if (Object.keys(o).length) act.fit = o; }
  put('env', { t: R(t), max: tl.length ? tl[Math.floor(tl.length * .95)] : ok(S.tcx, -30, 60), core: R(avg('core', 34, 42), 2) });
  put('eff', { te: R(ok(S.te, 0, 5)), ate: R(ok(S.ate, 0, 5)), tl: R(ok(S.tl, 1, 3000), 0), resp: R(avg('re', 5, 80) ?? ok(S.re, 5, 80)) });
  if (m.sport === 'run') {
    const run = x => x.v > 1.8 && x.q.ct > 120 && x.q.ct < 400, D = [['ct', 120, 400, 0], ['vo', 30, 200, 0], ['vr', 3, 20, 1], ['sl', 400, 2500, 0], ['stb', 35, 65, 1]], o = {};
    for (const [k, a, b, n] of D) o[k] = R(avg(k, a, b, run) ?? (A.length ? null : ok(S[k], a, b)), n); if (o.ct != null) { let sv = 0, st = 0, sc = 0, tc = 0; for (const x of A) if (run(x)) { sv += x.v * x.dt; st += x.dt; if (x.cad > 60) { sc += x.cad * 2 * x.dt; tc += x.dt; } } if (st) { o.v = R(sv / st, 2); o.min = Math.round(st / 60); } if (tc) o.cad = Math.round(sc / tc); }
    /* Technik unter Ermüdung: letztes gegen erstes Drittel, nur wenn das Tempo ähnlich blieb und es lang genug und flach war */
    if (o.ct != null && mov >= 2700 && !((act.asc || 0) / ((act.dist || 1) / 1000) > 20)) { const w = (a, b) => { const f = x => run(x) && x.t >= a && x.t < b, v = (() => { let s = 0, t = 0; for (const x of A) if (f(x)) { s += x.v * x.dt; t += x.dt; } return t > 240 ? s / t : null; })(); return { v, ct: avg('ct', 120, 400, f), vr: avg('vr', 3, 20, f) }; }, a = w(300, mov / 3 + 200), b = w(mov * 2 / 3, mov); if (a.v && b.v && Math.abs(b.v / a.v - 1) < .04 && a.ct && b.ct) { o.dct = R((b.ct / a.ct - 1) * 100); if (a.vr && b.vr) o.dvr = R((b.vr / a.vr - 1) * 100); } }
    put('dyn', o);
  }
  if (m.sport === 'bike') {
    const on = x => x.cad > 20 && (x.pw == null || x.pw > 30); let sc = 0, tc = 0, tz = 0; for (const x of A) { if (x.cad != null) { if (x.cad > 20) { sc += x.cad * x.dt; tc += x.dt; } else tz += x.dt; } }
    put('ped', { cad: tc > 120 ? Math.round(sc / tc) : ok(S.cad, 20, 200), roll: tc > 120 ? Math.round(tz / (tz + tc) * 100) : null, rp: R(avg('rp', 25, 75, on) ?? ok(S.rp, 25, 75)), te: R(avg('te', 1, 100, on), 0), ps: R(avg('ps', 1, 100, on), 0) });
    if (per.length >= 60) { const P = [0]; for (const v of per) P.push(P[P.length - 1] + v); const o = {}; for (const w of [5, 15, 60, 180, 300, 720, 1200, 3600]) if (per.length >= w) { let b = 0; for (let i = w; i < P.length; i++) b = Math.max(b, P[i] - P[i - w]); o[w] = Math.round(b / w); } if (o[5]) act.best = o; }
  }
  if (m.sport === 'swim' && m.lens && m.lens.length) {
    const L = m.lens.filter(x => (x[12] == null || x[12] === 1) && x[5] > 0 && x[4] > 5000), T = x => x[4] / 1000; if (L.length >= 2) { const pool = ok(S.pool, 10, 100), sw = L.map(x => T(x) + x[5]), n = Math.floor(L.length / 3), ty = {}; for (const x of L) if (x[7] != null) ty[x[7]] = (ty[x[7]] || 0) + 1; const rest = m.lens.filter(x => x[12] === 0).reduce((s, x) => s + T(x), 0);
      put('swim', { n: L.length, pool, str: R(mean(L.map(x => x[5]))), swolf: Math.round(mean(sw)), rate: R(L.reduce((s, x) => s + x[5], 0) / L.reduce((s, x) => s + T(x), 0) * 60), dps: pool ? R(pool * L.length / L.reduce((s, x) => s + x[5], 0), 2) : null, p100: pool ? Math.round(L.reduce((s, x) => s + T(x), 0) / (pool * L.length) * 100) : null, dsw: n >= 4 ? R(mean(sw.slice(-n)) - mean(sw.slice(0, n))) : null, rest: Math.round(rest) || null, ty: +(Object.entries(ty).sort((a, b) => b[1] - a[1])[0] || [])[0] }); if (act.swim && Number.isNaN(act.swim.ty)) delete act.swim.ty; }
  }
  if (m.sport === 'strength' && m.sets && m.sets.length) { const L = m.sets.filter(x => x[5] === 1 && (x[3] || x[0])).slice(0, 80).map(x => ({ r: x[3] || null, kg: x[4] ? R(x[4] / 16) : null, s: x[0] ? Math.round(x[0] / 1000) : null, c: x[7] != null && x[7] < 200 ? x[7] : null })); if (L.length) { act.sets = L; const v = L.reduce((s, x) => s + (x.r || 0) * (x.kg || 0), 0); if (v) act.tonn = Math.round(v); } }
}
/* Üblicher Wert bei gleichem Tempo: Gerade durch die eigenen früheren Läufe. Erst ab 8 Läufen, sonst null. */
function atPace(k, a, acts, days = 120) {
  if (!a.dyn || a.dyn[k] == null || !a.dyn.v) return null; const L = acts.filter(b => b !== a && b.dyn && b.dyn[k] != null && b.dyn.v && b.t0 < a.t0 && diff(b.date, a.date) <= days && !!b.trail === !!a.trail); if (L.length < 8) return { n: L.length };
  const x = L.map(b => b.dyn.v), y = L.map(b => b.dyn[k]), mx = mean(x), my = mean(y); let u = 0, w = 0; x.forEach((v, i) => { u += (v - mx) * (y[i] - my); w += (v - mx) ** 2; }); const sl = w / x.length > .01 ? u / w : 0, f = v => my + sl * (clamp(v, Math.min(...x), Math.max(...x)) - mx), se = Math.sqrt(y.reduce((s, v, i) => s + (v - f(x[i])) ** 2, 0) / (L.length - 2)), e = f(a.dyn.v); return { n: L.length, e, se, d: a.dyn[k] - e, z: (a.dyn[k] - e) / Math.max(se, Math.abs(e) * .005) };
}
/* Hitzetage: Ausdauereinheiten ab 45 min, bei denen der Uhrensensor im Mittel mindestens 27 °C zeigte (liegt durch Hautwärme meist über der Luft) */
const heatDays = (acts, t, n = 14) => [...new Set(acts.filter(a => a.env && a.env.t >= 27 && a.min >= 45 && ['run', 'bike'].includes(a.sport) && a.date <= t && diff(a.date, t) < n).map(a => a.date))];
function makeActivity(recs, m) {
  recs = recs.filter(r => Number.isFinite(r.ts)).sort((a, b) => a.ts - b.ts); m.recs = recs;
  const act = { id: 'a' + Math.round(m.t0) + m.sport, date: iso(new Date(m.t0 * 1000)), t0: Math.round(m.t0), sport: m.sport, trail: !!m.trail, title: m.title || '', src: m.src };
  const hist = {}, per = [], splits = []; let mov = 0, asc = 0, lastAlt = null, e1 = [0, 0, 0], total = 0;
  const step = m.sport === 'bike' ? 5000 : 1000; let sT = 0, sHr = 0, sHrT = 0, sAlt = null, sAsc = 0, next = step, d0 = null, lastD = 0;
  const A = [];
  for (let i = 1; i < recs.length; i++) {
    const a = recs[i - 1], b = recs[i], raw = b.ts - a.ts; if (raw <= 0) continue; const dt = raw > 30 ? 0 : raw;
    mov += dt; if (b.hr) hist[b.hr] = (hist[b.hr] || 0) + dt;
    if (b.dist != null) { if (d0 == null) d0 = a.dist != null ? a.dist : b.dist; }
    const D = b.dist != null ? b.dist - d0 : lastD, dd = Math.max(0, D - lastD);
    const v = b.spd != null ? b.spd : dt ? dd / dt : 0;
    if (b.alt != null) { if (lastAlt == null) lastAlt = b.alt; else if (Math.abs(b.alt - lastAlt) >= 3) { if (b.alt > lastAlt) { asc += b.alt - lastAlt; sAsc += b.alt - lastAlt; } lastAlt = b.alt; } }
    if (b.pw != null) for (let k = 0; k < dt; k++) per.push(b.pw);
    A.push({ t: mov, d: D, dt, dd, hr: b.hr, v, alt: b.alt, pw: b.pw, lat: b.lat, lon: b.lon, cad: b.cad, q: b });
    sT += dt; if (b.hr) { sHr += b.hr * dt; sHrT += dt; }
    if (D >= next) { splits.push({ t: Math.round(sT), hr: sHrT ? Math.round(sHr / sHrT) : null, asc: Math.round(sAsc), m: step }); sT = sHr = sHrT = sAsc = 0; next += step; if (D >= next) next = Math.floor(D / step) * step + step; }
    lastD = Math.max(lastD, D); total = lastD;
  }
  if (splits.length && total - (next - step) > step * .2) splits.push({ t: Math.round(sT), hr: sHrT ? Math.round(sHr / sHrT) : null, asc: Math.round(sAsc), m: Math.round(total - (next - step)) });
  act.min = Math.round((m.tm || mov) / 6) / 10; act.dist = m.dist != null ? Math.round(m.dist) : total ? Math.round(total) : null;
  const hs = Object.entries(hist), ht = hs.reduce((s, x) => s + x[1], 0);
  act.hr = m.hr || (ht ? Math.round(hs.reduce((s, x) => s + x[0] * x[1], 0) / ht) : null);
  act.hrMax = m.hrMax || (hs.length ? Math.max(...hs.map(x => +x[0])) : null);
  act.asc = m.asc != null ? Math.round(m.asc) : lastAlt != null ? Math.round(asc) : null;
  act.kcal = m.kcal || null;
  if (hs.length) act.hist = Object.fromEntries(hs.map(x => [x[0], Math.round(x[1])]));
  if (splits.length) act.splits = splits;
  if (per.length > 60) { act.pw = Math.round(mean(per)); let s = 0, q = 0, n = 0; for (let i = 0; i < per.length; i++) { s += per[i]; if (i >= 30) s -= per[i - 30]; if (i >= 29) { q += (s / 30) ** 4; n++; } } act.np = Math.round((q / n) ** .25); }
  else { act.pw = m.pw || null; act.np = m.np || null; }
  if (mov >= 2400 && ht > mov * .8 && (m.sport === 'run' || m.sport === 'bike')) {
    const usePw = m.sport === 'bike' && per.length > mov * .8, half = [[0, 0, 0], [0, 0, 0]];
    for (const x of A) if (x.hr && x.dt) { const h = half[x.t <= mov / 2 ? 0 : 1]; h[0] += usePw ? (x.pw || 0) * x.dt : x.dd; h[1] += x.hr * x.dt; h[2] += x.dt; }
    const e = half.map(h => h[0] / h[1]); if (e[0] > 0) { act.drift = Math.round((e[0] - e[1]) / e[0] * 1000) / 10; act.driftBy = usePw ? 'Leistung' : 'Tempo'; }
  }
  if (m.sport === 'run' && A.length > 20 && total > 500) {
    const C = g => { g = clamp(g, -.45, .45); return 155.4 * g ** 5 - 30.4 * g ** 4 - 43.3 * g ** 3 + 46.3 * g ** 2 + 19.5 * g + 3.6; };
    let a = null, t = 0, desc = 0, dh = 0, up = 0, eq = 0, seg = 0;
    for (const x of A) { if (x.alt == null) continue; if (!a) { a = x; t = 0; continue; } t += x.dt; const L = x.d - a.d; if (L < 60) continue; const h = x.alt - a.alt, g = h / L; if (h < -1) desc -= h; if (g <= -.05) dh += t; if (g >= .05) up += t; eq += L * C(g) / 3.6; seg += L; a = x; t = 0; }
    if (seg > total * .8) { act.desc = Math.round(desc); act.dh = Math.round(dh / 6) / 10; act.up = Math.round(up / 6) / 10; act.eq = Math.round(eq / seg * total); if (act.asc / (total / 1000) > 20) { delete act.drift; delete act.driftBy; } /* Höhenprofil verfälscht die Drift */ }
  }
  more(act, m, A, per, mov);
  /* Werte von Zusatzsensoren (Connect IQ). Bekannte Wärmewerte bekommen feste Namen, alles andere bleibt unter seinem eigenen. */
  const ZK = k => { const q = k.toLowerCase(); return /^est\b.*(core|body).*temp|estimat.*temp/.test(q) ? 'et' : /skin.*temp/.test(q) ? 'ht' : /heat.*strain|\bhsi\b/.test(q) ? 'hsi' : /core.*temp|body.*temp/.test(q) && !/quality|reserved/.test(q) ? 'kt' : null; }, OKZ = { et: v => v > 33 && v < 43, kt: v => v > 33 && v < 43, ht: v => v > 15 && v < 45, hsi: v => v >= 0 && v <= 20 }, extra = {};
  for (const x of A) { const q = x.q, w = {}; if (q.core != null && OKZ.kt(q.core)) w.kt = q.core; if (q.z) for (const [k, v] of Object.entries(q.z)) if (typeof v === 'number' && Number.isFinite(v)) { const id = ZK(k); if (id && OKZ[id](v)) w[id] ??= v; (extra[k] ||= []).push(v); (w.o ||= {})[k] = v; } x.w = w; }
  { const sec = k => A.filter(x => x.w[k] != null), R = (v, n = 100) => Math.round(v * n) / n, st = k => { const l = sec(k), T = l.reduce((q, x) => q + (x.dt || 0), 0); if (l.length < 10 || T < 120) return null; const v = l.map(x => x.w[k]); return { avg: R(l.reduce((q, x) => q + x.w[k] * (x.dt || 0), 0) / T), max: R(v.reduce((a, b) => a > b ? a : b)), min: R(v.reduce((a, b) => a < b ? a : b)), start: R(v[0]), end: R(v[v.length - 1]) }; }, h = { core: st('kt'), skin: st('ht'), hsi: st('hsi'), est: st('et') };
    if (h.hsi) { const z = [0, 0, 0, 0]; for (const x of sec('hsi')) z[x.w.hsi < 1 ? 0 : x.w.hsi < 3 ? 1 : x.w.hsi < 7 ? 2 : 3] += x.dt || 0; h.hsi.z = z.map(t => Math.round(t / 6) / 10); } for (const k of Object.keys(h)) if (!h[k]) delete h[k]; if (h.core || h.skin || h.hsi || h.est) act.hitze = h;
    const ks = Object.keys(extra), ext = (v, f) => v.reduce((a, b) => f(a, b)); if (ks.length) act.zus = Object.fromEntries(ks.map(k => [k, { avg: R(mean(extra[k])), max: R(ext(extra[k], (a, b) => a > b ? a : b)), min: R(ext(extra[k], (a, b) => a < b ? a : b)), n: extra[k].length }])); }
  { const mh = []; for (const x of A) if (x.hr) { const i = Math.floor(x.t / 60); (mh[i] ||= [0, 0]); mh[i][0] += x.hr; mh[i][1]++; } const h = Array.from(mh, x => x ? x[0] / x[1] : null); if (h.filter(Boolean).length >= 10) { const T = coreTemp(h), R = x => Math.round(x * 100) / 100; act.kt = { max: R(Math.max(...T)), end: R(T[T.length - 1]), h38: T.filter(x => x >= 38.5).length }; } }
  /* Running Impact: Strecke nach Tempo (Stufen zu 0,2 m/s), schon mit dem Steigungsfaktor gewichtet. Das Tempo wird erst bei der Anzeige bewertet. */
  if (m.sport === 'run' && A.length > 20 && total > 300) {
    const b = {}; let a = A[0], t = 0, w = 0, dk = 0, uk = 0, cs = 0, ct = 0;
    for (const x of A) { t += x.dt; if (x.cad > 60) { cs += x.cad * x.dt; ct += x.dt; } const L = x.d - a.d; if (L < 60 || !t) continue; const g = x.alt != null && a.alt != null ? (x.alt - a.alt) / L : 0, v = L / t, km = L / 1000; if (v < 1.8) w += km; else { const q = (Math.round(v * 5) / 5).toFixed(1); b[q] = (b[q] || 0) + km * gradeF(g); if (g <= -.03) dk += km; if (g >= .03) uk += km; } a = x; t = 0; }
    const R = x => Math.round(x * 100) / 100; act.imp = { w: R(w), b: Object.fromEntries(Object.entries(b).map(x => [x[0], R(x[1])])), dk: R(dk), uk: R(uk) }; if (ct > 300) act.cad = Math.round(cs / ct * 2);
  }
  let stream = null;
  if (A.length > 20) {
    const n = Math.min(300, A.length), k = A.length / n; stream = { t: [], hr: [], v: [], alt: [], pw: [], cad: [], ct: [], vr: [], tc: [], re: [], kt: [], ht: [], hsi: [], et: [], lat: [], lon: [] }; const zk = Object.keys(act.zus || {}).filter(k => act.zus[k].min !== act.zus[k].max && !(ZK(k) && ZK(k) !== 'et' && !/ciq|app \d/i.test(k)) && !/^(wrist|strap)_heart/.test(k)); zk.forEach((k, i) => { stream['z' + i] = []; }); if (zk.length) stream.zn = zk;
    const fx = recs.filter(r => r.lat != null), f = fx[0], l = fx[fx.length - 1];
    for (let i = 0; i < n; i++) {
      const s = A.slice(Math.floor(i * k), Math.max(Math.floor(i * k) + 1, Math.floor((i + 1) * k))), g = key => { const z = s.map(x => x[key]).filter(x => x != null); return z.length ? mean(z) : null; };
      const T = s.reduce((q, x) => q + x.dt, 0), z = s[Math.floor(s.length / 2)], r = (x, q) => x == null ? null : Math.round(x * q) / q;
      stream.t.push(Math.round(z.t)); stream.hr.push(r(g('hr'), 1)); stream.v.push(T ? r(s.reduce((q, x) => q + x.dd, 0) / T, 100) : 0); stream.alt.push(r(g('alt'), 1)); stream.pw.push(r(g('pw'), 1)); const gq = (k, a, b) => { const y = s.map(x => x.q[k]).filter(v => v != null && v >= a && v <= b); return y.length ? mean(y) : null; }, cd = s.map(x => x.cad).filter(v => v > 0); stream.cad.push(cd.length ? r(mean(cd) * (m.sport === 'run' ? 2 : 1), 1) : null); stream.ct.push(m.sport === 'run' ? r(gq('ct', 120, 400), 1) : null); stream.vr.push(m.sport === 'run' ? r(gq('vr', 3, 20), 10) : null); stream.tc.push(r(gq('tc', -30, 60), 1)); stream.re.push(r(gq('re', 5, 80), 1)); for (const k of ['kt', 'ht', 'hsi', 'et']) { const y = s.map(x => x.w[k]).filter(v => v != null); stream[k].push(y.length ? r(mean(y), 100) : null); } zk.forEach((k, i) => { const y = s.map(x => x.w.o && x.w.o[k]).filter(v => v != null); stream['z' + i].push(y.length ? r(mean(y), 100) : null); });
      const ok = z.lat != null && hav(f.lat, f.lon, z.lat, z.lon) > HIDE && hav(l.lat, l.lon, z.lat, z.lon) > HIDE;
      stream.lat.push(ok ? r(z.lat, 1e5) : null); stream.lon.push(ok ? r(z.lon, 1e5) : null);
    }
    for (const key of Object.keys(stream)) if (key !== 'zn' && stream[key].every(x => x == null)) delete stream[key];
  }
  return { act, stream };
}

/* ---------- Running Impact ----------
   Einheit: Kilometer, die ein lockerer flacher Lauf für dieselbe Belastung bräuchte. Eigene Schätzung.
   Gehen zählt halb und schnelles Bergab bis zum Dreifachen (Größenordnung von Garmin), Rest siehe Formel. */
const gradeF = g => g <= -.03 ? 1 + 8 * Math.min(.2, -g) : g >= .03 ? 1 - 1.5 * Math.min(.2, g) : 1; /* bergauf weniger Aufprall, bei 10° rund 0,74 */
const easyV = p => { const s = p && p.easyPace && hms(String(p.easyPace)); return s >= 180 && s <= 600 ? 1000 / s : 1000 / 345; };
const speedF = (v, p) => 1 + .8 * clamp(v / easyV(p) - 1, 0, 1);
function impact(a, p) {
  if (a.sport !== 'run') return null;
  if (a.imp) return { v: a.imp.w * .5 + Object.entries(a.imp.b).reduce((s, x) => s + x[1] * Math.min(3, speedF(+x[0], p)), 0), full: true };
  if (!a.dist) return null; const v = a.dist / a.min / 60; return { v: a.dist / 1000 * (v < 1.8 ? .5 : speedF(v, p)) * (a.trail ? 1.2 : 1), full: false };
}
function planImpact(s, p) { if (s.sport !== 'run') return null; const k = easyV(p) * 60 / 1000, dn = s.down || 0, hard = Math.min(s.mod + s.high, s.min - dn), rest = s.min - dn - hard; return k * (rest * (s.trail ? 1.05 : 1) + hard * 1.2 * 1.16 + dn * 1.25 * 2); }
/* Übersicht: 7 Tage, übliche Woche, größte Einzelbelastung der 30 Tage davor */
function impactState(acts, p, today) {
  const r = acts.filter(a => a.sport === 'run' && a.date <= today).map(a => ({ a, i: impact(a, p) })).filter(x => x.i), sum = (f, t) => r.filter(x => { const n = diff(x.a.date, today); return n >= f && n < t; }).reduce((s, x) => s + x.i.v, 0), first = r.length ? r[r.length - 1].a.date : null, span = first ? diff(first, today) + 1 : 0;
  return { list: r, week: sum(0, 7), usual: span >= 28 ? sum(7, 35) / Math.min(4, (span - 7) / 7) : null, span };
}
/* Cardio Load: nur Puls und Dauer, für jede Sportart. 100 = eine Stunde am Schwellenpuls */
function cardio(a, p) {
  if (!p.lthr || !a.hist && !a.hr) return null;
  return (a.hist ? Object.entries(a.hist).reduce((s, x) => s + x[1] / 3600 * (x[0] / p.lthr) ** 2, 0) : a.min / 60 * (a.hr / p.lthr) ** 2) * 100;
}
function cardioState(acts, p, today) {
  const l = acts.filter(a => a.date <= today && diff(a.date, today) < 56).map(a => ({ a, v: cardio(a, p) })), ok = l.filter(x => x.v != null), sum = (f, t) => ok.filter(x => { const n = diff(x.a.date, today); return n >= f && n < t; }).reduce((s, x) => s + x.v, 0), span = ok.length ? diff(ok[ok.length - 1].a.date, today) + 1 : 0;
  return { list: ok, week: sum(0, 7), usual: span >= 28 ? sum(7, 35) / Math.min(4, (span - 7) / 7) : null, span, miss: l.filter(x => x.v == null && diff(x.a.date, today) < 7).length };
}
function impactSpike(a, acts, p) {
  const i = impact(a, p); if (!i) return null; const old = acts.filter(b => b.id !== a.id && b.sport === 'run' && b.t0 < a.t0 && diff(b.date, a.date) <= 30).map(b => impact(b, p)).filter(Boolean).map(x => x.v);
  return old.length ? { max: Math.max(...old), pct: (i.v / Math.max(...old) - 1) * 100 } : null;
}

/* ---------- Erholungszeit ----------
   Garmin: Nachricht 140, Feld 9 der Originaldatei, Minuten bis zur nächsten harten Einheit. Undokumentiert, Zuordnung aus Garmin-Forum, Runalyze und intervals.icu.
   Fehlt sie: Spanne nach Intensität aus Stanley 2013 (10.1007/s40279-013-0083-4). Locker bis 24 h, Schwelle 24–48 h, hart mindestens 48 h. Gilt für Herz und Kreislauf nach Ausdauertraining. */
function recTime(a, p) {
  const v = felder(a)['firstbeat.recoveryTime'], m = Array.isArray(v) ? v[2] : v; if (typeof m === 'number' && m > 0 && m <= 7200) return { q: 'garmin', hi: m / 60, lo: m / 60 };
  if (a.sport === 'strength' || a.sport === 'other' && !a.hr) return null; let k = null, why = '';
  if (p.lthr && a.hist) { let t = 0, h = 0; for (const [b, s] of Object.entries(a.hist)) { const r = b / p.lthr; if (r >= 1) h += +s; else if (r >= .9) t += +s; } k = h >= 600 ? 2 : t + h >= 600 ? 1 : 0; why = `${Math.round(h / 60)} min über und ${Math.round(t / 60)} min knapp unter deinem Schwellenpuls`; }
  else if (p.lthr && a.hr) { const r = a.hr / p.lthr; k = r >= .97 ? 2 : r >= .87 ? 1 : 0; why = `mittlerer Puls bei ${Math.round(r * 100)} % deiner Schwelle`; }
  else if (a.rpe) { k = a.rpe >= 8 ? 2 : a.rpe >= 6 ? 1 : 0; why = `deine Anstrengung ${a.rpe} von 10`; } else return null;
  return { q: 'eigen', k, why, lo: [0, 24, 48][k], hi: [24, 48, 48][k] };
}
/* ---------- Belastung ---------- */
function load(a, p) {
  const h = a.min / 60, R = Math.round;
  if (a.sport === 'bike' && a.np && p.ftp) return { v: R(h * (a.np / p.ftp) ** 2 * 100), k: 'berechnet', s: 'Leistungsdaten und FTP aus deinem Profil', f: `Stunden × (NP ÷ FTP)² × 100 = ${h.toFixed(2)} × (${a.np} ÷ ${p.ftp})² × 100` };
  if ((a.sport === 'run' || a.sport === 'bike') && p.lthr && (a.hist || a.hr)) {
    const v = a.hist ? Object.entries(a.hist).reduce((s, x) => s + x[1] / 3600 * (x[0] / p.lthr) ** 2, 0) * 100 : h * (a.hr / p.lthr) ** 2 * 100;
    return { v: R(v), k: 'berechnet', s: 'Pulsdaten und Schwellenpuls aus deinem Profil', f: 'Summe aus Zeit × (Puls ÷ Schwellenpuls)² × 100. Vereinfachte Pulsvariante, weicht vom Garmin-Wert ab.' };
  }
  if (a.rpe) return { v: R(h * (.5 + a.rpe * .05) ** 2 * 100), k: 'geschätzt', s: 'Dein Anstrengungswert ' + a.rpe + ' von 10', f: 'Stunden × (0,5 + 0,05 × Anstrengung)² × 100. Eigene Faustformel.' };
  if (p.lthr && (a.hist || a.hr)) return { v: R(cardio(a, p)), k: 'geschätzt', s: 'Puls und Schwellenpuls, weil dein Anstrengungswert fehlt', f: 'Summe aus Zeit × (Puls ÷ Schwellenpuls)² × 100. Bei Schwimmen, Kraft und Gehen ungenauer als beim Laufen. Trägst du deine Anstrengung ein, zählt sie.' };
  return null;
}
function fitness(acts, p, today) {
  const by = {}; let first = null, miss = 0;
  for (const a of acts) { if (a.date > today) continue; const l = load(a, p); if (!l) { if (diff(a.date, today) < 42) miss++; continue; } by[a.date] = (by[a.date] || 0) + l.v; if (!first || a.date < first) first = a.date; }
  if (!first) return { span: 0, miss };
  let c = 0, t = 0, tsb = 0; const span = diff(first, today) + 1, days = [];
  for (let i = 0, d = first; i < span; i++, d = add(d, 1)) { tsb = c - t; const x = by[d] || 0; c += (x - c) / 42; t += (x - t) / 7; days.push({ d, x, c, t, tsb }); }
  const sum = n => days.slice(-n).reduce((s, x) => s + x.x, 0);
  return { span, miss, ctl: c, atl: t, tsb, days, ratio: span >= 28 && sum(28) ? sum(7) / (sum(28) / 4) : null };
}

/* ---------- Erholung ---------- */
function baseline(days, date, key) {
  const v = []; for (let i = 1; i <= 28; i++) { const d = days[add(date, -i)]; if (d && d[key] != null) v.push(d[key]); }
  if (v.length < 7) return { n: v.length, m: null };
  const m = mean(v); return { n: v.length, m, sd: Math.sqrt(mean(v.map(x => (x - m) ** 2))) };
}
function recovery(days, date, need) {
  const d = days[date] || {}, H = baseline(days, date, 'hrv'), R = baseline(days, date, 'rhr'), parts = [];
  if (d.hrv != null && H.m) parts.push([.4, clamp(70 + 20 * (d.hrv - H.m) / Math.max(H.sd, H.m * .04), 0, 100)]);
  if (d.rhr != null && R.m) parts.push([.25, clamp(70 - 20 * (d.rhr - R.m) / Math.max(R.sd, 1.5), 0, 100)]);
  if (d.sleep != null) parts.push([.35, clamp(d.sleep / need * 100, 0, 100)]);
  let debt = 0, nights = 0; for (let i = 0; i < 7; i++) { const x = days[add(date, -i)]; if (x && x.sleep != null) { debt += need - x.sleep; nights++; } }
  const w = parts.reduce((s, x) => s + x[0], 0);
  return { score: parts.length >= 2 ? Math.round(parts.reduce((s, x) => s + x[0] * x[1], 0) / w) : null, parts: parts.length, H, R, debt: nights ? Math.max(0, debt) : null, nights };
}

/* HRV-Trend: Mittel der letzten 7 Tage gegen die 28 Tage davor, Grenze eine halbe Standardabweichung */
function hrvTrend(days, date) {
  const g = (a, b) => { const v = []; for (let i = a; i < b; i++) { const d = days[add(date, -i)]; if (d && d.hrv != null) v.push(d.hrv); } return v; };
  const w = g(0, 7), b = g(7, 35); if (w.length < 4 || b.length < 14) return { ok: false, n: w.length, nb: b.length };
  const m = mean(b), sd = Math.sqrt(mean(b.map(x => (x - m) ** 2))), wk = mean(w);
  return { ok: true, wk, m, lim: m - .5 * sd, low: wk < m - .5 * sd };
}
const longestRun = (acts, date, key, skip) => { const v = acts.filter(a => a.sport === 'run' && a.id !== skip && a[key] && a.date <= date && diff(a.date, date) <= 30).map(a => a[key]); return v.length ? Math.max(...v) : null; };

/* ---------- Ernährung ---------- */
const MET = { run: 9.8, bike: 7.5, swim: 7, strength: 4, other: 5, race: 9 };
function burn(sport, min, kg) { return (MET[sport] - 1) * kg * min / 60; }
function targets(p, items) {
  if (!p.weight || !p.height || !p.age) return null;
  const bmr = 10 * p.weight + 6.25 * p.height - 5 * p.age + (p.sex === 'w' ? -161 : 5), base = bmr * 1.4;
  const tr = items.reduce((s, x) => s + (x.kcal || burn(x.sport, x.min, p.weight)), 0), min = items.reduce((s, x) => s + x.min, 0), kcal = base + tr;
  const prot = 1.6 * p.weight, band = min < 30 ? [3, 5] : min <= 75 ? [5, 7] : min <= 240 ? [6, 10] : [8, 12];
  const carb = clamp((kcal * .72 - prot * 4) / 4, band[0] * p.weight, band[1] * p.weight), fat = Math.max(.8 * p.weight, (kcal - prot * 4 - carb * 4) / 9);
  const R = (x, n) => Math.round(x / n) * n;
  return { bmr: Math.round(bmr), base: Math.round(base), tr: Math.round(tr), min, kcal: R(kcal, 10), p: R(prot, 1), c: R(carb, 5), f: R(fat, 1), band, water: R(p.weight * 30 + min / 60 * 500, 100) };
}
const fuelRate = min => min < 75 ? [0, 0] : min <= 150 ? [30, 60] : [60, 90];

/* ---------- Zonen, Vergleich, Fazit ---------- */
const ZB = [0, .85, .9, .95, 1, 9];
const ZN = ['Z1 sehr locker', 'Z2 locker', 'Z3 zügig', 'Z4 Schwelle', 'Z5 hart'];
/* Physiological Strain Index, Moran 1998 (10.1152/ajpregu.1998.275.1.R129): Kerntemperatur und Puls je zur Hälfte, 0 bis 10 */
const psi = (c, h, c0, h0) => clamp(5 * (c - c0) / (39.5 - c0) + 5 * (h - h0) / (180 - h0), 0, 12);
/* Abgleich der Schätzung mit dem eigenen Sensor: Faktor auf den Anstieg über 37,1 °C, ab fünf gemeinsamen Einheiten */
function heatCal(acts) { const v = acts.filter(a => a.hitze && a.hitze.core && a.kt && a.kt.max > 37.6).slice(0, 40).map(a => (a.hitze.core.max - 37.1) / (a.kt.max - 37.1)).sort((a, b) => a - b); return v.length >= 5 ? { k: clamp(v[v.length >> 1], .4, 1.4), n: v.length } : { k: 1, n: v.length }; }
/* Schritte und Kräfte beim Laufen. Spitzenkraft je Schritt aus Bodenkontakt- und Schrittzeit, Sinusmodell nach Morin 2005 (10.1123/jab.21.2.167) */
function steps(a, p) { if (a.sport !== 'run') return null; const cad = a.cad || (a.dyn || {}).cad, ct = (a.dyn || {}).ct; if (!cad || cad < 120) return null; const n = Math.round(cad * a.min), F = ct ? Math.PI / 2 * (60000 / cad) / ct : null; return { n, F: F && F > 1.2 && F < 4.5 ? F : null, sum: F && p.weight ? n * F * p.weight / 1000 : null }; }
/* Kerntemperatur aus dem Pulsverlauf (Kalman-Filter, ein Wert je Minute).
   Buller 2013, 10.1088/0967-3334/34/7/781: Zustand 1 / 0,022 °C, Pulsstreuung 18,88. Beobachtungskurve in der späteren Sigmoid-Fassung, sie passt auch in Ruhe. */
const hrAt = c => 41 + 152 / (1 + .06 * Math.exp(-.89 * (c - 37.84))) ** (1 / .07);
function coreTemp(hr, c0 = 37.1) { let c = c0, v = 0; return hr.map(h => { v += .022 ** 2; if (h) { const k0 = (hrAt(c + .01) - hrAt(c - .01)) / .02, k = v * k0 / (k0 * k0 * v + 18.88 ** 2); c += k * (h - hrAt(c)); v *= 1 - k * k0; } return c; }); }
function coreStream(s) { if (!s || !s.hr) return null; const n = Math.floor(s.t[s.t.length - 1] / 60), h = []; let j = 0; for (let i = 0; i <= n; i++) { while (j < s.t.length - 1 && s.t[j + 1] <= i * 60) j++; h.push(s.hr[j]); } const T = coreTemp(h); return s.t.map(t => Math.round(T[Math.min(T.length - 1, Math.max(0, Math.floor(t / 60)))] * 100) / 100); }
/* Fett und Kohlenhydrate im Training. RER nach Rothschild 2022 (10.1007/s40279-022-01727-7, Tabelle 2, Modell II), Umrechnung nach Jeukendrup und Wallis 2005.
   Das Modell gilt für lockeres bis mittleres Training. Ab 64 % VO2max gleitend bis RER 1,0 bei 89 %, dort war Fett bei Achten 2002 (10.1097/00005768-200201000-00015) vernachlässigbar. Annahme: Schwelle = 85 % VO2max. x: { vo2, rest, cho, fat, during } */
const GE = .215;
const split = q => { q = clamp(q, .7, .9965); const c = Math.max(0, 4.21 * q - 2.962) * 4.07, f = Math.max(0, 1.695 - 1.701 * q) * 9.75; return c / (c + f); };
function rer(pct, min, p, x) { const cap = Math.min(pct, 64), m = p.sex === 'w' ? 0 : 1, d = x.during || 0; let q = .912 + .0058 * x.cho - .0129 * x.fat + .0002 * 50 + .0007 * d - .0004 * min + .0008 * cap + .0328 * m - .0012 * (p.age || 40) - .0013 * x.vo2 + 6e-7 * min * d - .0004 * m * d; if (pct > 64) q += (1 - q) * Math.min(1, (pct - 64) / 25); return clamp(q, .72, 1); }
function fuel(a, p, x) {
  const avg = a.pw, kj = a.sport === 'bike' && avg ? avg * a.min * .06 : null, kcal = kj ? kj / 4.184 / GE : a.kcal || (p.weight ? burn(a.sport, a.min, p.weight) + p.weight * a.min / 60 : null); if (!kcal || !a.min) return null;
  const from = kj ? 'Leistungsmesser' : a.kcal ? 'Kalorien der Uhr' : 'Schätzung aus Sportart und Dauer', pc = h => clamp((h - x.rest) / (p.lthr - x.rest) * 85, 20, 105); let B;
  if (p.lthr && a.hist) B = Object.entries(a.hist).map(([h, s]) => [pc(+h), +s]); else if (p.lthr && a.hr) B = [[pc(a.hr), 1]]; else if (avg && p.ftp && a.sport === 'bike') B = [[clamp(avg / p.ftp * 85, 20, 105), 1]]; else return { kcal: Math.round(kcal), from, c: null };
  const W = B.reduce((s, b) => s + b[0] * b[1], 0), share = o => B.reduce((s, b) => s + b[0] * b[1] / W * split(rer(b[0], a.min / 2, p, x) + o), 0), c = share(0), R = Math.round;
  return { kcal: R(kcal), from, c, lo: share(-.04), hi: share(.04), pct: R(W / B.reduce((s, b) => s + b[1], 0)), kc: R(kcal * c), kf: R(kcal * (1 - c)), gc: R(kcal * c / 4.07), gf: R(kcal * (1 - c) / 9.75) };
}
/* Ruhe und Alltag: angenommener RQ 0,82 */
const REST = split(.82);
function zones(a, p) { if (!a.hist || !p.lthr) return null; const z = [0, 0, 0, 0, 0]; for (const [b, s] of Object.entries(a.hist)) { const r = b / p.lthr; for (let i = 0; i < 5; i++) if (r >= ZB[i] && r < ZB[i + 1]) z[i] += s; } return z; }
function similar(a, acts) {
  return acts.filter(b => b.id !== a.id && b.sport === a.sport && !!b.trail === !!a.trail && b.t0 < a.t0 && (a.dist && b.dist ? Math.abs(b.dist / a.dist - 1) <= .2 : Math.abs(b.min / a.min - 1) <= .2)).sort((x, y) => y.t0 - x.t0).slice(0, 5);
}
const dec = (x, n = 1) => x.toFixed(n).replace('.', ',');
function verdict(a, acts, p, planned) {
  const F = [], S = [], V = [], z = zones(a, p), sim = similar(a, acts);
  if (planned) { const q = a.min / planned.min; F.push(`${Math.round(a.min)} min bei ${planned.min} min geplant (${Math.round(q * 100)} %).`); if (q >= .9 && q <= 1.1) S.push('Dauer wie geplant getroffen.'); else if (q > 1.2) S.push('Deutlich länger als geplant. Die Folgetage nicht zusätzlich steigern.'); else if (q < .8) S.push('Kürzer als geplant. Nicht nachholen, sondern normal weitermachen.'); }
  if (a.drift != null) { F.push(`Puls-Drift ${dec(a.drift)} % (${a.driftBy} je Herzschlag, zweite gegen erste Hälfte).`); if (Math.abs(a.drift) < 5) S.push('Drift unter 5 %: Das Tempo war für diese Dauer gut verträglich.'); else if (a.drift >= 5) { S.push('Drift über 5 %: In der zweiten Hälfte war mehr Puls für das gleiche Tempo nötig.'); V.push(a.env && a.env.t >= 27 ? `Die Uhr zeigte im Mittel ${dec(a.env.t, 0)} °C. Wärme ist hier eine naheliegende Ursache.` : 'Mögliche Ursachen sind Hitze, Trinkmenge, Höhenprofil oder ein zu schneller Beginn.'); } }
  if (z) { const t = z.reduce((x, y) => x + y, 0), lo = (z[0] + z[1]) / t; F.push(`${Math.round(lo * 100)} % der Zeit in Zone 1 und 2.`); if (planned && planned.IF < .72) S.push(lo >= .75 ? 'Locker geblieben wie gedacht.' : 'Für eine lockere Einheit zu intensiv. Beim nächsten Mal früher bremsen.'); }
  if (a.sport === 'run' && a.dist) { const L = longestRun(acts.filter(b => b.t0 < a.t0), a.date, 'dist', a.id); if (L) { const q = (a.dist / L - 1) * 100; if (q > 10) { F.push(`${Math.round(q)} % länger als dein längster Lauf der letzten 30 Tage (${dec(L / 1000)} km).`); S.push('Über der 10-%-Marke. In einer Studie mit 5205 Läufern war das mit mehr Überlastungsverletzungen verbunden. Nächsten langen Lauf nicht weiter steigern.'); } } }
  if (planned && planned.ctrl && a.hist && p.lthr) { const e = Object.entries(a.hist), T = e.reduce((s, x) => s + x[1], 0), o = e.reduce((s, x) => s + (+x[0] > p.lthr ? x[1] : 0), 0), q = Math.round(o / T * 100); F.push(`${q} % der Zeit über dem Schwellenpuls.`); S.push(q > 10 ? 'Zu hart für eine kontrollierte Schwelleneinheit. Nächstes Mal die ersten Wiederholungen langsamer.' : 'Gut kontrolliert, genau darum geht es bei dieser Einheit.'); }
  if (a.sport === 'run' && a.dist) { const sp = impactSpike(a, acts, p), i = impact(a, p); if (i && i.full && sp && sp.pct > 10 && i.v >= 6 && !F.some(x => /längster Lauf/.test(x))) { F.push(`Running Impact ${Math.round(i.v * 10)} Punkte, ${Math.round(sp.pct)} % über dem höchsten Einzelwert der letzten 30 Tage.`); S.push('Mechanisch deutlich fordernder als gewohnt. Plane die nächsten ein bis zwei Tage stoßarm, zum Beispiel Rad oder Schwimmen (Faustregel).'); } }
  if (a.dyn && a.dyn.dct != null) { F.push(`Bodenkontaktzeit im letzten Drittel ${a.dyn.dct >= 0 ? '+' : ''}${dec(a.dyn.dct)} % gegenüber dem ersten, bei ähnlichem Tempo.`); if (a.dyn.dct >= 4) V.push('Längerer Bodenkontakt bei gleichem Tempo kann ein Zeichen müder Beine sein. Ein einzelner Lauf sagt darüber wenig.'); }
  { const q = atPace('ct', a, acts); if (q && q.e && Math.abs(q.z) > 2) { F.push(`Bodenkontaktzeit ${a.dyn.ct} ms, bei diesem Tempo sind für dich ${dec(q.e, 0)} ms üblich.`); V.push('Mögliche Gründe: andere Schuhe, anderer Untergrund, Müdigkeit oder ein Wechsel zwischen Uhr und Brustgurt als Messquelle.'); } }
  if (a.dh > 5) { const old = acts.filter(b => b.t0 < a.t0 && b.dh && diff(b.date, a.date) <= 30).map(b => b.dh), M = old.length ? Math.max(...old) : null; F.push(`${dec(a.dh, 0)} min bergab bei mindestens 5 % Gefälle, ${a.desc} m Abstieg.`); if (M == null) V.push('Erster erfasster Bergab-Reiz seit 30 Tagen: Muskelkater in den nächsten zwei Tagen wäre normal.'); else if (a.dh > M * 1.5 && a.dh > 10) S.push('Deutlich mehr Bergablaufen als zuletzt. Plane bis zum nächsten harten Lauf zwei bis drei lockere Tage ein (Faustregel).'); }
  if (sim.length >= 2 && a.dist && a.hr) {
    const ef = x => x.dist && x.hr ? (x.eq || x.dist) / x.min / x.hr : null, m = mean(sim.map(ef).filter(Boolean));
    if (m) { const q = (ef(a) / m - 1) * 100; F.push(`Tempo je Herzschlag ${q >= 0 ? '+' : ''}${dec(q)} % gegenüber ${sim.length} ähnlichen Einheiten.`); if (q > 3) V.push('Das kann auf bessere Form hindeuten, aber auch auf kühleres Wetter oder eine flachere Strecke.'); if (q < -3) V.push('Müdigkeit, Hitze oder mehr Höhenmeter können den Unterschied erklären.'); }
  }
  if (!F.length) F.push('Zu wenige Messdaten für eine Auswertung.');
  return { F, S, V, sim };
}

/* Geschätztes Maximum nach Epley: Gewicht × (1 + Wiederholungen ÷ 30) */
const oneRm = (kg, reps) => reps === 1 ? kg : kg * (1 + reps / 30);

root.Core = { felder, swap, swapMin, swapKind, recTime, psi, heatCal, steps, coreTemp, coreStream, hrAt, fuel, rer, split, REST, fitAll, fitMsgs, dfa1, atPace, heatDays, oneRm, cardio, cardioState, impact, planImpact, impactState, impactSpike, easyV, iso, day, add, diff, monday, clamp, mean, buildPlan, PHASES, N, parseFit, parseXml, parseCsv, makeActivity, load, fitness, recovery, hrvTrend, longestRun, targets, fuelRate, burn, zones, ZN, similar, verdict, dec, hms };
})(typeof window !== 'undefined' ? window : globalThis);
