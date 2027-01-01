/* Trainings für die Uhr. Übersetzt eine geplante Einheit in Schritte mit Dauer und Ziel und gibt sie aus als
   Garmin-Trainingsdatei (FIT) oder als Text für Intervals.icu. Reine Rechnung, keine Oberfläche, keine Trainingsdaten. */
(root => {
const R5 = x => Math.round(x / 5) * 5, mid = (a, b) => b == null ? a : R5((a + b) / 2);
/* Zeichen, die auf jeder Uhr darstellbar sind. Umlaute bleiben. */
const glatt = t => String(t == null ? '' : t).replace(/[–—−]/g, '-').replace(/₂/g, '2').replace(/×/g, 'x').replace(/[„“”"]/g, '').replace(/[‘’]/g, "'").replace(/…/g, '...').replace(/\s+/g, ' ').trim();
const kurz = (t, n) => { t = glatt(t); const B = new TextEncoder(); if (B.encode(t).length <= n) return t; let w = t.split(' '); while (w.length > 1 && B.encode(w.join(' ')).length > n) w.pop(); t = w.join(' ').replace(/[,;:.-]+$/, ''); while (B.encode(t).length > n) t = t.slice(0, -1); return t; };

/* „5 × 6 min“, „8 × 30–45 s“, „6 × 100 m“, „10 × etwa 1 min“ */
const RX = /(\d+) × (?:etwa )?(\d+)(?:–(\d+))? (min|s|m)(?![\wäöü²])/;
/* „2 min locker“, „60–90 s Trabpause“, „20 s Pause“, „1:30–2 min bergab“, „30 s zügig runter“ */
const PX = /(\d+)(?::(\d\d))?(?:–(\d+)(?::(\d\d))?)? (min|s) (locker|Trab|flach|Pause|bergab|zügig runter)/;
const AUS = /^(aus(laufen|fahren|schwimmen)|locker (aus|heim))/;

/* Übungen: Muster im Plantext, Name auf der Uhr, Garmins Kennung [Gruppe, Übung] */
const KRAFT = [
  [/Pogo|Sprüng/i, 'Sprünge', [20, null]], [/einbeinige Kniebeuge/i, 'Beinpresse oder einbeinige Kniebeuge', [28, 0]], [/^Kniebeuge/i, 'Kniebeuge oder Beinpresse', [28, 6]],
  [/^Bremskraft/i, 'Step-down oder Bulgarische Kniebeuge', [17, 18]], [/^Step-down/i, 'Step-down, langsam absenken', [28, null]], [/Kreuzheben/i, 'Rumänisches Kreuzheben', [8, 23]],
  [/Wadenheben/i, 'Wadenheben', [1, 19]], [/Rudern/i, 'Rudern oder Latzug', [23, 18]]];

/* o: { becken: 25 | 50, ziel: 'std' | 'alle' | 'ohne' }
   Ergebnis: { sport, name, min, l: [Schritt | { x: Anzahl, l: [Schritte] }], H: [Hinweise] }
   Schritt: { k: warm | arbeit | pause | locker | cool, s: Sekunden oder m: Meter, lap: bis Lap-Taste, w: Wiederholungen, n: Name, t: Notiz, p: [Watt] | pr: [% FTP] | h: [Anteil Schwellenpuls], ex } */
function plan(s, prof = {}, o = {}) {
  if (!s || s.sport === 'race' || !s.min) return null;
  const T = s.min * 60, H = [], out = [], Z = o.ziel || 'std', bike = s.sport === 'bike', run = s.sport === 'run', swim = s.sport === 'swim';
  const ende = l => ({ sport: s.sport, name: kurz(`${s.date.slice(8)}.${s.date.slice(5, 7)}. ${s.title}`, 40), title: s.title, date: s.date, min: s.min, zone: s.zone, zweck: s.purpose, l, H: H.filter(Boolean), becken: swim ? o.becken === 50 ? 50 : 25 : null });
  if (s.sport === 'strength') return ende(kraft(s, H));

  /* Ziele: Watt aus dem Plantext, Puls aus dem Schwellenpuls. Ohne Grundlage gibt es kein Ziel. */
  const watt = t => { let m = /(\d+)–(\d+) W\b/.exec(t || ''); if (m) return { p: [+m[1], +m[2]] }; m = /(\d+)–(\d+) % der FTP/.exec(t || ''); return m ? { pr: [+m[1], +m[2]] } : {}; };
  const ruhig = () => bike ? Z === 'alle' ? watt(s.zone) : {} : run && prof.lthr && Z !== 'ohne' ? { h: [.6, .9] } : {};
  const neben = () => bike ? Z === 'alle' ? prof.ftp ? { p: [Math.round(prof.ftp * .4), Math.round(prof.ftp * .65)] } : { pr: [40, 65] } : {} : run && Z === 'alle' && prof.lthr ? { h: [.6, .9] } : {};
  const schwelle = run && !s.easy && (s.ctrl || /schwelle/i.test(s.zone) && !/renn|marathon/i.test(s.zone));

  const i = s.easy ? -1 : s.steps.findIndex(t => RX.test(t) && !(run && /bergab|Rampe, Damm/.test(t) && !/^\d+ × etwa 1 min hoch/.test(t))), txt = s.steps.map(glatt);
  /* ---------- Ohne Intervalle: ein durchgehender Abschnitt ---------- */
  if (i < 0) {
    if (s.sfx === 'B' && run && !s.easy && !s.swap) { const c = Math.min(300, T * .25); return ende([{ k: 'warm', s: c, n: 'Locker anlaufen', t: 'Direkt nach dem Rad, bewusst bremsen', ...neben() }, { k: 'arbeit', s: T - 2 * c, n: 'Renntempo', t: 'Geplantes Marathontempo' }, { k: 'cool', s: c, n: 'Auslaufen', ...neben() }]); }
    const nt = s.steps.filter(t => !/^(Verpflegung|Wasser genügt)/.test(t)).sort((a, b) => /zügig bergab/.test(b) - /zügig bergab/.test(a)).slice(0, 2).map(t => t[0].toUpperCase() + t.slice(1).replace(/, kurze schnelle Schritte.*/, '')).join('. ');
    return ende([{ k: 'locker', s: T, n: swim ? 'Locker schwimmen' : run ? 'Locker laufen' : bike ? 'Locker fahren' : 'Locker', t: nt, ...ruhig() }]);
  }

  /* ---------- Mit Intervallen ---------- */
  const L = s.steps[i], m = RX.exec(L), nach = L.slice(m.index + m[0].length), zw = s.steps.slice(i + 1).find(t => /^dazwischen/.test(t)) || '', q = PX.exec(nach) || PX.exec(zw);
  const dist = m[4] === 'm', len = dist ? +m[2] : mid(+m[2], m[3] && +m[3]) * (m[4] === 'min' ? 60 : 1), kurzI = !dist && len < 300; let n = +m[1];
  const steil = /hoch|bergauf|Steigung/.test(L), renn = /renntempo|marathontempo/i.test(L + ' ' + s.zone) || bike && /renn|lange radfahrt|rad-check/i.test(s.title), technik = /Technik/.test(L);
  /* Pause */
  let pz, lap = false, pn;
  if (q) { const f = q[5] === 'min' ? 60 : 1, a = +q[1] * f + (+q[2] || 0), b = q[3] ? +q[3] * f + (+q[4] || 0) : null; pz = mid(a, b); }
  else if (/runter gehen|zurück traben/.test(nach)) { pz = Math.max(60, R5(len * (/gehen/.test(nach) ? 2 : .8))); lap = true; }
  else { pz = swim ? len >= 400 ? 30 : 20 : bike ? 300 : 120; H.push(`Der Plan nennt keine Pause. Angenommen: ${pz >= 60 ? pz / 60 + ' min' : pz + ' s'} ${swim ? 'Pause' : 'locker'}.`); }
  pn = swim ? 'Pause' : /zügig runter|bergab/.test(q ? q[0] : '') ? 'Zügig bergab' : /runter gehen/.test(nach) ? 'Runter gehen' : /zurück traben/.test(nach) ? 'Zurück traben' : bike ? 'Locker treten' : 'Locker traben';
  if (q && q[3]) H.push(`${pn === 'Zügig bergab' ? 'Bergab-Teil' : 'Pause'} auf ${pz >= 60 ? `${Math.floor(pz / 60)}:${String(pz % 60).padStart(2, '0')} min` : pz + ' s'} gesetzt, die Mitte aus dem Plan.`);
  /* Einwärmen */
  let warm = null; const W = s.steps.slice(0, i).find(t => /^\d+ (min|m) /.test(t)), wm = W && /^(\d+) (min|m) (.*)/.exec(W);
  if (wm) warm = { k: 'warm', [wm[2] === 'm' ? 'm' : 's']: +wm[1] * (wm[2] === 'm' ? 1 : 60), n: swim ? 'Einschwimmen' : bike ? 'Einfahren' : 'Einlaufen', t: /Antritt/.test(wm[3]) ? 'Locker, 3 kurze Antritte einbauen' : /Steigerung/.test(wm[3]) ? 'Locker, am Ende 3 kurze Steigerungen' : /schneller/.test(wm[3]) ? 'Zuletzt etwas schneller' : 'Locker', ...neben() };
  else if (/^erste Hälfte/.test(s.steps[0])) warm = { k: 'locker', s: Math.round(T / 120) * 60, n: 'Locker fahren', t: s.zone, ...ruhig() };
  /* Belastung */
  let z = {}; if (Z !== 'ohne') { if (bike) { z = watt(nach); if (!z.p && !z.pr) z = watt(s.zone); } else if (run && schwelle && !kurzI && !renn && prof.lthr) z = { h: [.95, 1] }; }
  const an = swim ? technik ? 'Technik' : renn ? 'Renntempo' : /schnell/.test(L) ? 'Schnell' : /zügig/.test(L) ? 'Zügig' : /gleichmäßig/.test(L) ? 'Gleichmäßig' : 'Ruhig' : renn ? 'Renntempo' : steil ? 'Bergauf' : schwelle || bike && /Schwelle/.test(s.title) ? 'Schwelle' : /Sweet Spot/.test(s.title) ? 'Sweet Spot' : /zügig/.test(s.title) ? 'Zügig' : 'Hart, gleichmäßig';
  const at = swim ? '' : renn && run ? 'Geplantes Marathontempo' : steil ? [/bei ([^,]*% Steigung)/.exec(L)?.[1], /Laufband/.test(s.zone) && !/%/.test(L) ? '' : '', /kräftig/.test(L) ? 'kräftig, kurze Schritte' : 'zügig und gleichmäßig'].filter(Boolean).join(', ') : s.ctrl ? 'Kontrolliert, am Ende wären noch 1-2 möglich' : bike ? (/\d+–\d+ (W|% der FTP)/.exec(nach) || [s.zone])[0] : s.zone;
  const A = { k: 'arbeit', [dist ? 'm' : 's']: len, n: an, t: at, ...z, ...(technik ? { drill: 1 } : {}) }, P = { k: 'pause', s: pz, ...(lap ? { lap: 1 } : {}), n: pn, ...(swim ? {} : { t: lap ? 'Unten Lap-Taste drücken' : pn === 'Zügig bergab' ? 'Kurze schnelle Schritte' : '', ...(pn === 'Zügig bergab' ? {} : neben()) }) };
  if (run && !z.h && Z !== 'ohne') H.push(renn ? 'Dein Marathontempo steht nicht im Profil, deshalb ohne Tempoziel.' : kurzI || steil ? 'Ohne Pulsziel: Bei kurzen oder steilen Wiederholungen hinkt der Puls hinterher.' : !prof.lthr ? 'Ohne Pulsziel, weil dein Schwellenpuls im Profil fehlt.' : '');
  /* Passt alles in die Dauer? Sonst weniger Wiederholungen, zuletzt kürzeres Einwärmen. Im Wasser nur, wenn du gekürzt hast. */
  const SW = 1.35 /* s je m, grobe Annahme nur fürs Kürzen */, zeit = x => x ? x.s || x.m * SW : 0, n0 = n, brauch = () => zeit(warm) + n * zeit(A) + (n - 1) * zeit(P);
  if (!swim || s.capped) {
    if (warm && warm.k === 'warm' && warm.s > 600 && brauch() + 180 > T) { warm.s = Math.max(600, Math.floor((T - 180 - brauch() + warm.s) / 60) * 60); H.push(`Einwärmen auf ${warm.s / 60} min gekürzt, damit alles in ${s.min} min passt.`); }
    while (n > 1 && brauch() + 180 > T) n--;
    if (warm && warm.s && brauch() > T) warm.s = Math.max(300, Math.floor((T - brauch() + warm.s) / 60) * 60);
    if (!dist && brauch() > T) { A.s = Math.max(60, T - zeit(warm)); H.push(`Belastung auf ${uz(A.s)} gekürzt.`); }
  }
  if (n < n0) H.push(`${n} statt ${n0} Wiederholungen, damit alles in ${s.min} min passt.`);
  if (warm) out.push(warm);
  /* Passt die letzte Pause nicht mehr hinein, endet der Block mit der Belastung */
  const knapp = !swim && T - zeit(warm) - n * (zeit(A) + zeit(P)) < 0, mitP = n > 1 && !knapp;
  if (mitP) out.push({ x: n, l: [A, P] }); else { if (n > 2) out.push({ x: n - 1, l: [A, P] }); else if (n === 2) out.push(A, P); out.push(A); }
  /* Zweiter Block im Wasser, zum Beispiel 8 × 50 m Technik und danach 6 × 100 m */
  for (const t of s.steps.slice(i + 1)) { const m2 = swim && RX.exec(t); if (!m2) continue; const q2 = PX.exec(t); out.push({ x: +m2[1], l: [{ k: 'arbeit', m: +m2[2], n: /zügig/.test(t) ? 'Zügig' : 'Ruhig', t: '' }, { k: 'pause', s: q2 ? mid(+q2[1], q2[3] && +q2[3]) : 20, n: 'Pause' }] }); }
  const rest = T - brauch() - (mitP ? zeit(P) : 0);
  if (swim) out.push({ k: 'cool', m: 200, lap: 1, n: 'Ausschwimmen', t: 'Locker, dann beenden' });
  else if (rest >= 60) out.push({ k: 'cool', s: rest, n: bike ? 'Ausfahren' : 'Auslaufen', t: rest > 900 ? 'Locker bis zum Ende' : 'Locker', ...neben() });
  return ende(out);
}

/* FTP-Test: 20 min einfahren, 20 min Test, Rest locker */
function test(s, prof, o) { const T = s.min * 60; if (T < 2400) { const w = plan({ ...s, test: false, steps: ['durchgehend locker'], zone: 'locker' }, prof, o); w.H.push(`Für den Test reichen ${s.min} min nicht. Er braucht mindestens 40, hier steht nur lockeres Fahren.`); return w; } const a = Math.min(1200, T - 1500); return { sport: 'bike', name: kurz(`${s.date.slice(8)}.${s.date.slice(5, 7)}. ${s.title}`, 40), title: s.title, date: s.date, min: s.min, zone: s.zone, zweck: s.purpose, H: ['Ohne Wattziel, damit du dich nicht an einem alten Wert festhältst.'], becken: null, l: [{ k: 'warm', s: a, n: 'Einfahren', t: '3 kurze Antritte' }, { k: 'arbeit', s: 1200, n: 'Test', t: 'So hart wie gleichmäßig möglich' }, ...(T - a - 1200 >= 60 ? [{ k: 'cool', s: T - a - 1200, n: 'Ausfahren', t: 'Locker' }] : [])] }; }

function kraft(s, H) {
  if (s.easy) return [{ k: 'locker', s: s.min * 60, n: 'Kraft locker', t: '2 leichte Sätze je Übung' }];
  const z = /^(\d+) × (\d+)(?:–(\d+))? Wdh/.exec(s.zone) || [0, 3, 8], S = +z[1], W = z[3] ? Math.round((+z[2] + +z[3]) / 2) : +z[2], schwer = /höchstens/.test(s.zone), P = schwer ? 150 : 90, out = [];
  const Wt = (z[3] ? `${z[2]}-${z[3]}` : z[2]) + ' Wiederholungen' + (schwer ? ', schwer' : '');
  for (const t of s.steps) {
    let m = /^(\d+) min aufwärmen/.exec(t); if (m) { out.push({ k: 'warm', s: +m[1] * 60, n: 'Aufwärmen', t: 'Gewicht in 3-4 Sätzen steigern' }); continue; }
    if (/^Gewicht in/.test(t)) { out.push({ k: 'warm', s: 300, lap: 1, n: 'Aufwärmen', t: glatt(t) }); continue; }
    const x = KRAFT.find(k => k[0].test(t)); if (x) {
      const d = /(\d+) × (\d+)(?:–(\d+))?/.exec(t), sa = d ? +d[1] : +(/(\d+) Sätze/.exec(t) || [0, S])[1], wd = d ? d[3] ? Math.round((+d[2] + +d[3]) / 2) : +d[2] : W, spr = /Sprüng/i.test(t), bein = /je Bein|Step-down|einbeinig/i.test(t);
      const note = (d ? `${d[2]}${d[3] ? '-' + d[3] : ''} Wiederholungen` : Wt) + (bein ? ' je Bein' : '') + (/3–4 s absenken/.test(t) ? ', 3-4 s absenken' : '');
      out.push({ x: sa, l: [{ k: 'arbeit', w: wd * (bein ? 2 : 1), n: x[1], t: note, ex: x[2] }, { k: 'pause', s: spr ? 90 : bein ? Math.min(P, 120) : P, n: 'Pause' }] });
    }
    if (/Seitstütz|^Rumpf/i.test(t)) { out.push({ x: 2, l: [{ k: 'arbeit', s: 30, n: 'Seitstütz links', t: '', ex: [19, 66] }, { k: 'arbeit', s: 30, n: 'Seitstütz rechts', t: '', ex: [19, 66] }, { k: 'pause', s: 45, n: 'Pause' }] }); H.push('Seitstütz: 2 Runden mit 30 s je Seite angenommen.'); }
    if (/^Rumpf/i.test(t)) out.push({ x: 2, l: [{ k: 'arbeit', w: 16, n: 'Käfer (Dead Bug)', t: '8 Wiederholungen je Seite', ex: [11, 1] }, { k: 'pause', s: 45, n: 'Pause' }] });
  }
  H.push(`Satzpause ${P / 60 === 2.5 ? '2:30' : '1:30'} min${/min Pause/.test(s.steps.join(' ')) ? ', die Mitte aus dem Plan' : ' angenommen'}. Nach jedem Satz die Lap-Taste drücken.`);
  const ges = Math.round(out.reduce((a, x) => a + (x.x ? x.x * x.l.reduce((q, y) => q + (y.s || 30), 0) : x.s), 0) / 60);
  if (ges > s.min * 1.15) H.push(`Mit allen Pausen dauert das grob geschätzt ${R5(ges)} statt ${s.min} min. Wird es eng, mach zwei Übungen im Wechsel oder lass die letzten weg.`);
  return out.length ? out : [{ k: 'locker', s: s.min * 60, n: 'Kraft', t: '' }];
}
const training = (s, prof, o) => s && s.test && !s.easy && !s.swap && s.sport === 'bike' ? test(s, prof || {}, o) : plan(s, prof, o);

/* ---------- Dauer und Anzeige ---------- */
const flach = w => w.l.flatMap(x => x.x ? Array.from({ length: x.x }, () => x.l).flat() : [x]);
const sek = w => flach(w).reduce((a, x) => a + (x.s || 0), 0), meter = w => flach(w).reduce((a, x) => a + (x.m || 0), 0);
const uz = s => s % 60 ? s < 60 ? s + ' s' : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')} min` : s >= 7200 || s >= 3600 && s % 3600 ? `${Math.floor(s / 3600)}:${String(s / 60 % 60).padStart(2, '0')} h` : s / 60 + ' min';
const dauer = x => x.w ? `${x.w} Wdh.` : x.lap ? 'bis Lap-Taste' : x.m ? x.m + ' m' : uz(x.s);
const ziel = (x, lthr) => x.p ? `${x.p[0]}–${x.p[1]} W` : x.pr ? `${x.pr[0]}–${x.pr[1]} % FTP` : x.h && lthr ? x.h[0] < .7 ? `unter ${Math.round(x.h[1] * lthr)} bpm` : `${Math.round(x.h[0] * lthr)}–${Math.round(x.h[1] * lthr)} bpm` : '';

/* ---------- FIT-Trainingsdatei ----------
   Aufbau nach Garmins FIT-Beschreibung für Trainingsdateien: Kopf, file_id (Typ 5), workout, workout_step, Prüfsumme.
   Puls in bpm + 100, Leistung in Watt + 1000, Zeit in ms, Strecke in cm. Wiederholung: eigener Schritt hinter dem Block. */
const CT = [0x0000, 0xCC01, 0xD801, 0x1400, 0xF001, 0x3C00, 0x2800, 0xE401, 0xA001, 0x6C00, 0x7800, 0xB401, 0x5000, 0x9C01, 0x8801, 0x4400];
const crc = (u, a = 0, b = u.length) => { let c = 0; for (let i = a; i < b; i++) { let t = CT[c & 15]; c = (c >> 4) & 0xFFF; c = c ^ t ^ CT[u[i] & 15]; t = CT[c & 15]; c = (c >> 4) & 0xFFF; c = c ^ t ^ CT[(u[i] >> 4) & 15]; } return c; };
const hash = t => { let h = 2166136261; for (const c of new TextEncoder().encode(t)) { h ^= c; h = Math.imul(h, 16777619); } return h >>> 0 || 1; };
const K = { warm: 2, arbeit: 0, pause: 1, locker: 0, cool: 3 }, TY = { u8: [0x02, 1], en: [0x00, 1], u16: [0x84, 2], u32: [0x86, 4], u32z: [0x8c, 4] }, LEER = { u8: 0xFF, en: 0xFF, u16: 0xFFFF, u32: 0xFFFFFFFF, u32z: 0 };
function fit(w, o = {}) {
  const out = [], put = (v, n) => { for (let i = 0; i < n; i++) out.push(Math.floor(v / 2 ** (8 * i)) & 255); }, enc = new TextEncoder();
  /* F: [Feldnummer, Typ oder Textlänge]. Werte als Objekt je Feldnummer. */
  const msg = (loc, num, F, rows) => { out.push(0x40 | loc, 0, 0); put(num, 2); out.push(F.length); for (const [id, t] of F) out.push(id, ...(typeof t === 'number' ? [t, 0x07] : [TY[t][1], TY[t][0]])); for (const r of rows) { out.push(loc); for (const [id, t] of F) { if (typeof t === 'number') { const b = enc.encode(r[id] || '').slice(0, t - 1); for (let i = 0; i < t; i++) out.push(i < b.length ? b[i] : 0); } else put(r[id] == null ? LEER[t] : r[id], TY[t][1]); } } };
  const S = [], lthr = o.lthr, st = x => {
    const r = { 254: S.length, 0: kurz(x.n, 40), 7: x.k === 'pause' && !/^(Pause|Runter)/.test(x.n) ? 4 : K[x.k], 8: kurz(x.t, 140), 3: 2, 4: 0, 5: 0, 6: 0 };
    if (x.w) { r[1] = 29; r[2] = x.w; } else if (x.lap) { r[1] = 5; r[2] = 0; } else if (x.m) { r[1] = 1; r[2] = x.m * 100; } else { r[1] = 0; r[2] = Math.round(x.s * 1000); }
    if (x.p) { r[3] = 4; r[5] = x.p[0] + 1000; r[6] = x.p[1] + 1000; } else if (x.pr) { r[3] = 4; r[5] = x.pr[0]; r[6] = x.pr[1]; } else if (x.h && lthr) { r[3] = 1; r[5] = Math.round(x.h[0] * lthr) + 100; r[6] = Math.round(x.h[1] * lthr) + 100; }
    else if (w.sport === 'swim' && x.m && x.k !== 'warm' && x.k !== 'cool') { r[3] = 11; r[4] = x.drill ? 4 : 0; }
    if (x.ex) { r[10] = x.ex[0]; if (x.ex[1] != null) r[11] = x.ex[1]; } S.push(r);
  };
  for (const x of w.l) if (x.x > 1) { const a = S.length; x.l.forEach(st); S.push({ 254: S.length, 1: 6, 2: a, 3: 2, 4: x.x }); } else (x.l || [x]).forEach(st);
  const sl = k => { const m = Math.max(0, ...S.map(r => enc.encode(r[k] || '').length)); return m ? m + 1 : 0; }, A = sl(0), N = sl(8), name = w.name, nl = enc.encode(name).length + 1;
  msg(0, 0, [[0, 'en'], [1, 'u16'], [2, 'u16'], [3, 'u32z'], [4, 'u32']], [{ 0: 5, 1: 255, 2: 0, 3: hash(o.id || name), 4: Math.floor((o.now || Date.now()) / 1000) - 631065600 }]);
  const SP = { run: [1, 0], bike: [2, 0], swim: [5, 17], strength: [10, 20] }[w.sport] || [0, 0];
  msg(1, 26, [[8, nl], [4, 'en'], [5, 'u32z'], [6, 'u16'], [11, 'en'], ...(w.becken ? [[14, 'u16'], [15, 'en']] : [])], [{ 8: name, 4: SP[0], 5: 32, 6: S.length, 11: SP[1], 14: (w.becken || 0) * 100, 15: 0 }]);
  msg(2, 27, [[254, 'u16'], ...(A ? [[0, A]] : []), [1, 'en'], [2, 'u32'], [3, 'en'], [4, 'u32'], [5, 'u32'], [6, 'u32'], [7, 'en'], ...(N ? [[8, N]] : []), ...(w.sport === 'strength' ? [[10, 'u16'], [11, 'u16']] : [])], S);
  const u = new Uint8Array(14 + out.length + 2), dv = new DataView(u.buffer); u[0] = 14; u[1] = 0x10; dv.setUint16(2, 2132, true); dv.setUint32(4, out.length, true); u.set([46, 70, 73, 84], 8); dv.setUint16(12, crc(u, 0, 12), true); u.set(out, 14); dv.setUint16(14 + out.length, crc(u, 0, 14 + out.length), true);
  return u;
}
const datei = w => `${w.date}_${glatt(w.title).replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/Ä/g, 'Ae').replace(/Ö/g, 'Oe').replace(/Ü/g, 'Ue').replace(/ß/g, 'ss').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '')}.fit`;

/* ---------- Text für Intervals.icu ----------
   Eine Zeile je Schritt: „- Name Dauer Ziel intensity=Art“. m heißt dort Minuten, Meter sind mtr. Wiederholungen brauchen Leerzeilen davor und danach. */
function text(w) {
  const d = s => (s >= 3600 ? Math.floor(s / 3600) + 'h' : '') + (Math.floor(s / 60) % 60 ? Math.floor(s / 60) % 60 + 'm' : '') + (s % 60 ? s % 60 + 's' : ''), I = { warm: 'warmup', arbeit: 'active', pause: 'rest', locker: 'active', cool: 'cooldown' };
  const nm = t => glatt(t).replace(/\([^)]*\)/g, '').replace(/[\d:%-]+/g, ' ').replace(/\s+/g, ' ').trim(), pz = x => `${Math.round(x * 100)}`;
  const z = x => x.p ? ` ${x.p[0]}-${x.p[1]}w` : x.pr ? ` ${x.pr[0]}-${x.pr[1]}%` : x.h ? ` ${pz(x.h[0])}-${pz(x.h[1])}% LTHR` : '';
  const zl = x => `- ${nm(x.n)} ${x.m ? x.m + 'mtr' : d(Math.round(x.s))}${z(x)}${x.lap ? ' press lap' : ''} intensity=${x.k === 'pause' && !/^(Pause|Runter)/.test(x.n) ? 'recovery' : I[x.k]}`;
  const kopf = glatt([w.zone, w.zweck].filter(Boolean).join('. ').replace(/\.\./g, '.')).replace(/(\d+) ?x\b/gi, '$1 mal');
  if (w.sport === 'strength') return [kopf, '', ...w.l.map(x => x.x ? `${nm(x.l[0].n)}: ${x.x} Sätze, ${glatt(x.l[0].t) || uz(x.l[0].s) + ' halten'}` : `${nm(x.n)}: ${glatt(x.t) || uz(x.s)}`)].join('\n');
  const o = [kopf, '']; if (w.becken) o.push(`pool length: ${w.becken}m`, '');
  for (const x of w.l) if (x.x > 1) { if (o[o.length - 1] !== '') o.push(''); o.push(`${x.x}x`, ...x.l.map(zl), ''); } else (x.l || [x]).forEach(y => o.push(zl(y)));
  return o.join('\n').trim();
}

/* ---------- Übertragung an Intervals.icu ----------
   Gesendet werden nur die geplanten Einheiten: Datum, Name, Ablauf, Watt- oder Pulsbereich. Angefasst werden nur Einträge mit eigener Kennung „vorstart-“. */
const API = 'https://intervals.icu/api/v1/athlete/0', VOR = 'vorstart-', TYP = { run: 'Run', bike: 'Ride', swim: 'Swim', strength: 'WeightTraining' };
const kennung = s => VOR + s.id + '-' + s.plannedDate;
async function ruf(key, weg, o = {}) {
  let r; try { r = await fetch(API + weg, { method: o.m || 'GET', credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer', headers: { Authorization: 'Basic ' + btoa('API_KEY:' + key), ...(o.b ? { 'Content-Type': 'application/json' } : {}) }, body: o.b ? JSON.stringify(o.b) : undefined, signal: AbortSignal.timeout ? AbortSignal.timeout(25000) : undefined }); }
  catch (e) { throw Object.assign(new Error(typeof navigator !== 'undefined' && navigator.onLine === false ? 'Gerade kein Internet.' : 'Intervals.icu war nicht erreichbar. Versuch es später noch einmal.'), { code: 'netz' }); }
  if (r.status === 401 || r.status === 403) throw Object.assign(new Error('Intervals.icu hat den Schlüssel abgelehnt. Kopiere ihn dort noch einmal.'), { code: 'key' });
  if (r.status === 429) throw Object.assign(new Error('Intervals.icu bremst gerade. Versuch es in ein paar Minuten noch einmal.'), { code: 'limit' });
  if (!r.ok) throw Object.assign(new Error(`Intervals.icu meldet einen Fehler (${r.status}).`), { code: 'http' });
  const t = await r.text(); try { return t ? JSON.parse(t) : null; } catch (e) { throw Object.assign(new Error('Die Antwort von Intervals.icu war nicht lesbar.'), { code: 'http' }); }
}
/* Ist dort Garmin verbunden, und stimmen Schwellenpuls und FTP überein? Pulsziele gehen nur als Anteil vom dort eingetragenen Schwellenpuls. */
async function status(key) {
  const a = await ruf(key, '') || {}, g = t => (a.sportSettings || []).find(x => (x.types || []).includes(t)) || {};
  return { garmin: a.icu_garmin_training == null ? null : !!a.icu_garmin_training, hoch: a.icu_garmin_upload_workouts == null ? null : !!a.icu_garmin_upload_workouts, lthr: g('Run').lthr || null, ftp: g('Ride').ftp || null };
}
const eintrag = (s, w) => ({ category: 'WORKOUT', start_date_local: s.date + 'T00:00:00', type: TYP[s.sport], name: w.name, description: text(w), moving_time: s.min * 60, external_id: kennung(s) });
const norm = t => String(t || '').replace(/\r/g, '').replace(/[ \t]+$/gm, '').trim(), gleich = (a, b) => a.type === b.type && norm(a.name) === norm(b.name) && norm(a.description) === norm(b.description) && String(a.start_date_local).slice(0, 10) === b.start_date_local.slice(0, 10);
/* soll: [{ e: Eintrag, nurLassen }]. Erledigte Einheiten bleiben dort, werden aber nicht neu angelegt. */
async function abgleich(key, soll, von, bis) {
  const lies = async () => (await ruf(key, `/events?oldest=${von}&newest=${bis}&category=WORKOUT`) || []).filter(x => String(x.external_id || '').startsWith(VOR));
  const da = await lies(), M = new Map(), weg = []; for (const x of da) if (M.has(x.external_id)) weg.push(x); else M.set(x.external_id, x);
  const S = new Map(soll.map(x => [x.e.external_id, x])); for (const [k, x] of M) if (!S.has(k)) weg.push(x);
  const neu = soll.filter(x => !x.nurLassen && (!M.has(x.e.external_id) || !gleich(M.get(x.e.external_id), x.e))).map(x => x.e);
  if (neu.length) await ruf(key, '/events/bulk?upsert=true', { m: 'POST', b: neu });
  if (weg.length) await ruf(key, '/events/bulk-delete', { m: 'PUT', b: weg.map(x => ({ id: x.id })) });
  /* Nachsehen, ob wirklich alles dort steht */
  if (neu.length || weg.length) { const j = await lies(), c = new Map(); for (const x of j) c.set(x.external_id, (c.get(x.external_id) || 0) + 1); const fehlt = soll.filter(x => !x.nurLassen && !c.get(x.e.external_id)).length, dop = [...c.values()].filter(x => x > 1).length; if (fehlt || dop) throw Object.assign(new Error(fehlt ? `${fehlt} Einheiten sind bei Intervals.icu nicht angekommen.` : 'Bei Intervals.icu stehen Einheiten doppelt. Ich übertrage erst einmal nichts mehr.'), { code: dop ? 'doppelt' : 'fehlt' }); }
  return { neu: neu.length, weg: weg.length, ges: soll.filter(x => !x.nurLassen).length };
}
root.Uhr = { training, flach, sek, meter, dauer, ziel, uz, fit, datei, text, crc, hash, status, abgleich, eintrag, kennung, glatt, kurz };
if (typeof module !== 'undefined' && module.exports) module.exports = root.Uhr;
})(typeof window !== 'undefined' ? window : globalThis);
