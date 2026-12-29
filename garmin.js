/* Garmin-Daten: Rohantworten lesen und auswerten. Reine Rechnung, keine Oberfläche.
   Die Feldnamen stammen aus öffentlichen Beschreibungen der Schnittstelle. Gesucht wird deshalb nach Namen, egal wie tief sie liegen. */
(root => {
const C = root.Core, num = x => typeof x === 'number' && Number.isFinite(x) ? x : null, mean = a => a.reduce((s, x) => s + x, 0) / a.length;
const med = a => { const b = [...a].sort((x, y) => x - y), n = b.length; return n ? n % 2 ? b[n >> 1] : (b[n / 2 - 1] + b[n / 2]) / 2 : null; };
const sd = a => { const m = mean(a); return a.length > 1 ? Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)) : 0; };
/* erstes nicht leeres Feld mit diesem Namen, Breitensuche */
function find(o, ...keys) { for (const k of keys) { const q = [o]; for (let i = 0; i < q.length && i < 5000; i++) { const x = q[i]; if (!x || typeof x !== 'object') continue; if (!Array.isArray(x) && x[k] != null) return x[k]; for (const v of Object.values(x)) if (v && typeof v === 'object') q.push(v); } } return null; }
const fnum = (o, ...k) => { for (const x of k) { const v = find(o, x), n = v && typeof v === 'object' ? num(v.value) : num(v); if (n != null) return n; } return null; };
function flat(o, p = '', out = {}) { if (o && typeof o === 'object') for (const [k, v] of Object.entries(o)) { if (Object.keys(out).length > 150) break; const q = p ? p + '.' + k : k; if (num(v) != null) { if (!/(id|pk|timestamp|gmt|version)$/i.test(k)) out[q] = v; } else if (v && typeof v === 'object' && !(Array.isArray(v) && v.length > 3)) flat(v, q, out); } return out; }
const by = (f, ...res) => { for (const re of res) { const k = Object.keys(f).find(k => re.test(k)); if (k) return f[k]; } return null; };
const ts = v => { if (num(v) != null) return v > 1e11 ? v / 1000 : v; if (typeof v === 'string') { const t = Date.parse(/[zZ]|[+-]\d\d:?\d\d$/.test(v) ? v : v.replace(' ', 'T') + 'Z'); return t ? t / 1000 : null; } return null; };
/* [[Zeit, Wert], …] oder [{…Zeit…, …Wert…}, …] */
function pairs(a) { if (!Array.isArray(a)) return []; const o = []; for (const e of a) { let t, v; if (Array.isArray(e)) { t = ts(e[0]); const r = e.slice(1).filter(x => num(x) != null); v = r[0]; } else if (e && typeof e === 'object') { for (const [k, x] of Object.entries(e)) if (t == null && /time|gmt/i.test(k) && !/local/i.test(k)) t = ts(x); else if (v == null && num(x) != null && !/time|gmt|local/i.test(k)) v = x; } if (t && v != null) o.push([t, v]); } return o; }

const STEP = 120; /* Tagesverlauf in 2-Minuten-Schritten ab Mitternacht Ortszeit */
const day0 = d => { const [y, m, n] = d.split('-').map(Number); return new Date(y, m - 1, n) / 1000; };
/* Rohantwort eines Tages → { day: Felder für die Tageswerte, g: Verlauf und Garmin-Werte } */
function parseDay(o) {
  const d = o.date, z = day0(d), r = (v, k = 0) => v == null ? null : Math.round(v * 10 ** k) / 10 ** k, s = o.sleep, f = flat(o.sum), g = {}, set = (k, v) => { if (v != null) g[k] = v; };
  const hv = pairs(find(o.hr, 'heartRateValues')); if (hv.length) { const S = [], N = []; for (const [t, v] of hv) { const i = Math.floor((t - z) / STEP); if (i < 0 || i > 749 || v < 25 || v > 240) continue; S[i] = (S[i] || 0) + v; N[i] = (N[i] || 0) + 1; } const n = S.length; if (n) g.hr = Array.from({ length: n }, (_, i) => N[i] ? Math.round(S[i] / N[i]) : 0); }
  const cur = (src, ...k) => { let a = []; for (const x of k) { a = pairs(find(src, x)); if (a.length) break; } return a.map(([t, v]) => [Math.round((t - z) / 60), v]).filter(x => x[0] >= -720 && x[0] < 1500 && x[1] >= 0); };
  const bb = cur(o.bb, 'bodyBatteryValuesArray'), st = cur(o.stress, 'stressValuesArray'), hr5 = cur(o.hrv, 'hrvReadings'); if (bb.length) g.bbv = bb; if (st.length) g.stv = st; if (hr5.length) g.hrvv = hr5;
  const slept = fnum(s, 'sleepTimeSeconds'), a = ts(find(s, 'sleepStartTimestampGMT')), b = ts(find(s, 'sleepEndTimestampGMT')); if (a && b && b > a) { g.s0 = Math.round(a); g.s1 = Math.round(b); }
  for (const [k, n] of [['deep', 'deepSleepSeconds'], ['light', 'lightSleepSeconds'], ['rem', 'remSleepSeconds'], ['awake', 'awakeSleepSeconds'], ['nap', 'napTimeSeconds']]) set(k, r((v => v == null ? null : v / 60)(fnum(s, n))));
  const sc = find(s, 'sleepScores'); set('score', sc ? fnum(sc.overall || sc, 'value') : fnum(s, 'sleepScore', 'overallScore'));
  set('resp', r(fnum(s, 'averageRespirationValue', 'avgSleepRespiration', 'averageRespiration') ?? by(f, /respiration.*(avg|average|mean)/i), 1));
  set('spo2', r(fnum(s, 'averageSpO2Value') ?? fnum(o.spo2, 'averageSpO2'), 1)); set('spo2lo', fnum(s, 'lowestSpO2Value') ?? fnum(o.spo2, 'lowestSpO2'));
  const hs = find(o.hrv, 'hrvSummary') || o.hrv; set('hrvW', fnum(hs, 'weeklyAvg')); set('hrvLo', fnum(hs, 'balancedLow')); set('hrvHi', fnum(hs, 'balancedUpper')); set('hrv5', fnum(hs, 'lastNight5MinHigh')); const hst = find(hs, 'status'); if (typeof hst === 'string') g.hrvS = hst.slice(0, 20);
  set('steps', by(f, /steps?(\.value|\.total\w*)?$/i, /totalSteps/i) ?? fnum(o.steps, 'totalSteps')); set('kcal', r(by(f, /calories.*total/i, /totalKilocalories/i))); set('akcal', r(by(f, /calories.*active/i, /activeKilocalories/i)));
  set('bbHi', by(f, /bodyBattery.*max/i, /bodyBattery.*high/i) ?? (bb.length ? Math.max(...bb.map(x => x[1])) : null)); set('bbLo', by(f, /bodyBattery.*min/i, /bodyBattery.*low/i) ?? (bb.length ? Math.min(...bb.map(x => x[1])) : null)); set('bbC', by(f, /bodyBattery.*charged/i) ?? fnum(o.bb, 'charged'));
  const v2 = k => { const x = find(o.vo2, k); return x ? fnum(x, 'vo2MaxPreciseValue', 'vo2MaxValue') : null; }; set('vo2', r(v2('generic'), 1)); set('vo2b', r(v2('cycling'), 1));
  const ha = find(o.vo2, 'heatAltitudeAcclimation'); if (ha) { set('heat', fnum(ha, 'heatAcclimationPercentage')); set('altA', fnum(ha, 'altitudeAcclimation')); }
  const w = fnum(o.weight, 'weight'); set('kg', w == null ? null : r(w > 1000 ? w / 1000 : w, 1));
  const lim = (v, lo, hi) => v != null && v >= lo && v <= hi ? v : null, stress = lim(by(f, /stress.*(avg|average)/i, /averageStressLevel/i) ?? fnum(o.stress, 'overallStressLevel', 'avgStressLevel', 'averageStressLevel'), 0, 100);
  if (Object.keys(f).length) g.alle = Object.fromEntries(Object.entries(f).slice(0, 120).map(([k, v]) => [k, r(v, 2)]));
  const D = {}; for (const [k, v] of [['hrv', lim(r(fnum(hs, 'lastNightAvg')), 5, 250)], ['rhr', lim(fnum(o.hr, 'restingHeartRate'), 25, 130)], ['sleep', slept > 0 ? lim(r(slept / 3600, 2), 0, 16) : null], ['stress', r(stress)]]) if (v != null) D[k] = v;
  return { day: D, g };
}
/* Werte ab Garmin gehen nie über von Hand eingetragene */
function mergeDay(old, d) { const o = { ...(old || {}) }, q = { ...(o.garmin || {}) }; for (const [k, v] of Object.entries(d)) if (o[k] == null || q[k] != null && q[k] === o[k]) { o[k] = v; q[k] = v; } if (Object.keys(q).length) o.garmin = q; return o; }
const TYPE = t => /multi|triath/i.test(t) ? null : /run|track|treadmill/i.test(t) ? 'run' : /cycl|bik|ride/i.test(t) ? 'bike' : /swim/i.test(t) ? 'swim' : /strength/i.test(t) ? 'strength' : 'other';
/* Angaben aus der Garmin-Liste zur Einheit; ohne Datei daraus eine Einheit bauen */
function metaOf(m) { const ty = String(find(m, 'typeKey') || (typeof m.activityType === 'string' ? m.activityType : '') || ''), o = {}; for (const [k, ...n] of [['te', 'aerobicTrainingEffect'], ['ate', 'anaerobicTrainingEffect'], ['tl', 'activityTrainingLoad'], ['vo2', 'vO2MaxValue'], ['resp', 'avgRespirationRate'], ['stam', 'endPotentialStamina'], ['bb', 'differenceBodyBattery'], ['tmin', 'minTemperature'], ['tmax', 'maxTemperature'], ['sweat', 'waterEstimated']]) { const v = fnum(m, ...n); if (v != null) o[k] = Math.round(v * 10) / 10; } return { name: String(m.activityName || '').slice(0, 80), type: ty, g: o }; }
function fromMeta(id, m) { const x = metaOf(m), sport = TYPE(x.type), t = ts(find(m, 'startTimeGMT', 'startTimestampGMT', 'beginTimestamp')) || (l => l ? new Date(String(l).replace(' ', 'T')) / 1000 : null)(find(m, 'startTimeLocal')), tm = fnum(m, 'movingDuration', 'duration', 'elapsedDuration'); if (!sport || !t || !tm) return null; return C.makeActivity([], { t0: t, sport, trail: /trail/i.test(x.type), title: x.name, tm, dist: fnum(m, 'distance'), hr: fnum(m, 'averageHR'), hrMax: fnum(m, 'maxHR'), kcal: fnum(m, 'calories'), asc: fnum(m, 'elevationGain'), np: fnum(m, 'normPower', 'normalizedPower'), src: 'Garmin' }); }

/* ---------- Auswertung ---------- */
/* Puls zu einem Zeitpunkt aus zwei aufeinanderfolgenden Tagen */
const series = (G, d) => { const o = [], p = C.add(d, -1); for (const x of [p, d]) { const g = G[x]; if (!g || !g.hr) continue; const z = day0(x); g.hr.forEach((v, i) => { if (v) o.push([z + i * STEP, v]); }); } return o; };
/* Nachtpuls: Mittel der ersten 4 Stunden ab 30 min nach dem Einschlafen, mindestens 60 % der Zeit erfasst */
function nightHr(G, d) { const g = G[d]; if (!g || !g.s0) return null; const a = g.s0 + 1800, b = Math.min(a + 4 * 3600, g.s1), v = series(G, d).filter(x => x[0] >= a && x[0] < b).map(x => x[1]); return b - a >= 2 * 3600 && v.length >= (b - a) / STEP * .6 ? Math.round(mean(v) * 10) / 10 : null; }
function base(list) { return list.length >= 10 ? { m: mean(list), sd: sd(list), n: list.length } : null; }
function trend(val, t, n = 28) { const w = [], b = []; for (let i = 0; i < 3; i++) { const v = val(C.add(t, -i)); if (v != null) w.push(v); } for (let i = 3; i < 3 + n; i++) { const v = val(C.add(t, -i)); if (v != null) b.push(v); } const B = base(b); return { last: val(t), now: w.length ? mean(w) : null, nn: w.length, B, d: B && w.length ? mean(w) - B.m : null, z: B && w.length && B.sd ? (mean(w) - B.m) / Math.max(B.sd, B.m * .01) : null }; }
/* Beruhigung nach der Einheit: Minuten, bis das 10-min-Mittel höchstens 10 Schläge über dem Puls davor liegt */
function calm(G, a, acts) {
  const e = a.t0 + a.min * 60, s = series(G, C.iso(new Date(e * 1000))).concat(series(G, C.add(C.iso(new Date(e * 1000)), 1)).filter(x => x[0] >= day0(C.add(C.iso(new Date(e * 1000)), 1)))), pre = s.filter(x => x[0] >= a.t0 - 5400 && x[0] < a.t0 - 900).map(x => x[1]); if (pre.length < 12) return null;
  if (acts.some(b => b !== a && b.t0 + b.min * 60 > a.t0 - 7200 && b.t0 < a.t0)) return null;
  const ref = med(pre), nx = acts.filter(b => b.t0 > a.t0 + 60).sort((x, y) => x.t0 - y.t0)[0], g1 = G[C.add(a.date, 1)], end = Math.min(e + 6 * 3600, nx ? nx.t0 : Infinity, g1 && g1.s0 ? g1.s0 : Infinity), p = s.filter(x => x[0] >= e && x[0] <= end); if (p.length < 10) return { ref, min: null, cut: true };
  for (let i = 4; i < p.length; i++) { if (p[i][0] - p[i - 4][0] > 900) continue; const m = mean(p.slice(i - 4, i + 1).map(x => x[1])); if (m <= ref + 10) return { ref, min: Math.max(0, Math.round((p[i][0] - e) / 60)) }; }
  return { ref, min: null, cut: end < e + 6 * 3600 - 60, over: Math.round((end - e) / 60) };
}
/* Schlafrhythmus: Streuung der Schlafmitte über 14 Nächte, in Minuten */
function rhythm(G, t, n = 14) { const v = []; for (let i = 0; i < n; i++) { const d = C.add(t, -i), g = G[d]; if (g && g.s0) v.push(((g.s0 + g.s1) / 2 - day0(d)) / 60); } return v.length >= 7 ? { sd: sd(v), n: v.length, mid: mean(v) } : { n: v.length }; }
/* Rangkorrelation */
function spear(P) { const rk = a => { const s = a.map((v, i) => [v, i]).sort((x, y) => x[0] - y[0]), r = []; for (let i = 0; i < s.length;) { let j = i; while (j < s.length && s[j][0] === s[i][0]) j++; for (let k = i; k < j; k++) r[s[k][1]] = (i + j - 1) / 2; i = j; } return r; }; const x = rk(P.map(p => p[0])), y = rk(P.map(p => p[1])), mx = mean(x), my = mean(y); let a = 0, b = 0, c = 0; x.forEach((v, i) => { a += (v - mx) * (y[i] - my); b += (v - mx) ** 2; c += (y[i] - my) ** 2; }); return b && c ? a / Math.sqrt(b * c) : 0; }
/* Zusammenhänge der letzten 120 Tage. Erst ab 25 Paaren; „deutlich“ nur, wenn der grobe 99-%-Bereich die Null ausschließt. */
function links(G, days, acts, p, t) {
  const L = {}, E = {}, I = {}; for (const a of acts) { const x = C.load(a, p); if (x) L[a.date] = (L[a.date] || 0) + x.v; const e = a.t0 + a.min * 60; E[a.date] = Math.max(E[a.date] || 0, e); const im = C.impact && C.impact(a, p); if (im) I[a.date] = (I[a.date] || 0) + im.v; }
  const D = []; for (let i = 0; i < 120; i++) D.push(C.add(t, -i)); const y = d => C.add(d, -1), Y = d => days[d] || {}, g = d => G[d] || {};
  const T = [['Belastung am Vortag', 'Nachtpuls', d => L[y(d)] || 0, d => nightHr(G, d)], ['Belastung am Vortag', 'HRV', d => L[y(d)] || 0, d => Y(d).hrv], ['Laufbelastung am Vortag', 'Ruhepuls', d => I[y(d)] || 0, d => Y(d).rhr], ['Abstand Trainingsende bis Einschlafen', 'Nachtpuls', d => g(d).s0 && E[y(d)] && g(d).s0 > E[y(d)] ? (g(d).s0 - E[y(d)]) / 3600 : null, d => nightHr(G, d)], ['Schlafdauer', 'HRV', d => Y(d).sleep, d => Y(d).hrv], ['Schlafdauer', 'Stress am Tag', d => Y(d).sleep, d => Y(d).stress], ['Schlafdauer', 'Anstrengung im Training', d => Y(d).sleep, d => { const l = acts.filter(a => a.date === d && a.rpe); return l.length ? mean(l.map(a => a.rpe)) : null; }]];
  return T.map(([a, b, f, h]) => { const P = []; for (const d of D) { const u = f(d), v = h(d); if (u != null && v != null) P.push([u, v]); } if (P.length < 25) return { a, b, n: P.length }; const r = spear(P), z = Math.atanh(Math.max(-.999, Math.min(.999, r))), q = 2.58 * 1.03 / Math.sqrt(P.length - 3); return { a, b, n: P.length, r, sure: Math.abs(z) > q }; });
}
/* Laufeffizienz: Meter je Herzschlag bei flachen, lockeren bis mittleren Läufen ab 25 min */
function eff(acts, p, t) { const v = a => a.sport === 'run' && !a.trail && a.dist && a.hr && a.min >= 25 && (a.asc || 0) / (a.dist / 1000) < 12 && (!p.lthr || a.hr < p.lthr * .92) ? a.dist / (a.min * a.hr) : null, w = (x, y) => acts.filter(a => a.date <= C.add(t, -x) && a.date > C.add(t, -y)).map(v).filter(z => z != null), a = w(0, 28), b = w(28, 84); return { a: a.length ? mean(a) : null, b: b.length ? mean(b) : null, na: a.length, nb: b.length, pct: a.length >= 3 && b.length >= 3 ? (mean(a) / mean(b) - 1) * 100 : null }; }
/* Zusammenfassung für einen Tag */
function state(G, days, acts, p, t) {
  const nh = {}, N = d => d in nh ? nh[d] : nh[d] = nightHr(G, d), g = k => d => G[d] && G[d][k] != null ? G[d][k] : null, night = trend(N, t), resp = trend(g('resp'), t), spo2 = trend(g('spo2'), t), rhr = trend(d => days[d] && days[d].rhr != null ? days[d].rhr : null, t);
  const hi = x => x.z != null && x.nn >= 2 && x.z > 1, up = hi(night) && night.d / night.B.m > .02, sick = up && resp.z != null && resp.z > 1.5 && resp.d >= .8;
  return { any: Object.keys(G).length, N, night, resp, spo2, rhr, up, sick, rhythm: rhythm(G, t), eff: eff(acts, p, t) };
}
root.Garmin = { parseDay, mergeDay, metaOf, fromMeta, nightHr, calm, rhythm, links, eff, state, series, trend, spear, STEP, day0, find };
})(typeof window !== 'undefined' ? window : globalThis);
