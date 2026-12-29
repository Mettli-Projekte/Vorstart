// @ts-nocheck
/* Vorstart: holt Garmin-Daten über die offizielle Personal API und legt sie verschlüsselt in der Datenbank ab.
   Keine Fremdpakete. Es wird nie Klartext gespeichert oder ins Protokoll geschrieben.
   Verschlüsselt wird mit dem öffentlichen Schlüssel der App, öffnen kann das nur die App.
   In den Einstellungen dieser Funktion „Verify JWT“ ausschalten: Sie prüft ein eigenes Geheimnis aus der Datenbank.
   Benötigtes Secret: GARMIN_API_KEY */
import { Buffer } from 'node:buffer';
import { gzipSync } from 'node:zlib';
import { createHmac, createHash } from 'node:crypto';
const sub = crypto.subtle, enc = new TextEncoder(), rnd = (n: number) => crypto.getRandomValues(new Uint8Array(n));
const HOST = Deno.env.get('GARMIN_HOST') || 'https://personal.connectapi.garmin.com', GAP = +(Deno.env.get('VS_GAP') || 700), SLOW = Deno.env.get('VS_FAST') ? .001 : 1;
/* Gratis endet eine Funktion nach 150 s, deshalb hier früher aufhören und beim nächsten Lauf weitermachen */
const BUDGET = +(Deno.env.get('VS_BUDGET') || 105e3);
const DBKEY = (() => { try { const j = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') || ''); return j.default || Object.values(j)[0]; } catch { return null; } })() || Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
const rpc = async (name: string, args: any) => { const r = await fetch(`${Deno.env.get('SUPABASE_URL')}/rest/v1/rpc/${name}`, { method: 'POST', headers: { apikey: DBKEY, 'Content-Type': 'application/json', ...(DBKEY.startsWith('eyJ') ? { Authorization: 'Bearer ' + DBKEY } : {}) }, body: JSON.stringify(args) }); if (!r.ok) throw new Error('Datenbank'); return r.json(); };
const gitSha = async (t: string) => { const b = Buffer.from(t); return createHash('sha1').update(`blob ${b.length}\0`).update(b).digest('hex'); };
class Stop extends Error {}

let token = '', calls = 0, last = 0, T0 = 0, KEY = '', zahl: any = {};
const tag = (s: string) => createHmac('sha256', KEY).update(s).digest('hex').slice(0, 40), sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
async function login() {
  let r; for (let n = 0; ; n++) {
    try { r = await fetch(HOST + '/personalapitoken-service/personal-api/personal-api-key/token', { method: 'POST', headers: { Authorization: 'ApiKey ' + KEY, Accept: '*/*' }, signal: AbortSignal.timeout(20000) }); } catch { r = null; }
    if (r && r.status < 500 && r.status !== 429) break; if (n >= 3 || Date.now() - T0 > BUDGET * .7) throw new Stop(!r ? 'netz' : r.status === 429 ? 'limit' : 'garmin-' + r.status);
    await sleep(4000 * 2 ** n * SLOW);
  }
  if (r.status === 401 || r.status === 403 || r.status === 400) throw new Stop('schluessel'); if (!r.ok) throw new Stop('garmin-' + r.status);
  let t = (await r.text()).trim(); try { const j = JSON.parse(t); t = typeof j === 'string' ? j : j.access_token || j.accessToken || j.token; } catch { /* reiner Text */ }
  if (!t) throw new Stop('antwort'); token = t;
}
/* null = keine Daten. 429 und 5xx werden mit Pause wiederholt. */
async function get(path, bin) {
  for (let n = 0, renewed = false; ; n++) {
    if (Date.now() - T0 > BUDGET) throw new Stop('zeit');
    const w = last + GAP - Date.now(); if (w > 0) await sleep(w); last = Date.now(); calls++;
    let r; try { r = await fetch(HOST + path, { headers: { Authorization: 'Bearer ' + token, Accept: '*/*' }, signal: AbortSignal.timeout(Math.max(1000, Math.min(30000, BUDGET + 15000 - (Date.now() - T0)))) }); } catch { if (n >= 3) throw new Stop('netz'); await sleep(2000 * 2 ** n); continue; }
    /* Nur Name der Abfrage und Antwortcode, nie Inhalt: zeigt, welche Bereiche Garmin für dieses Konto liefert */
    const nm = path.split('?')[0].replace(/\/\d[\d-]*/g, '').split('/').slice(-2).join('/'), z = zahl[nm] ||= {}; z[r.status] = (z[r.status] || 0) + 1;
    if (r.status === 204 || r.status === 404 || r.status === 400) return null;
    if (r.status === 401 && !renewed) { renewed = true; await login(); continue; }
    if (r.status === 401) throw new Stop('schluessel'); if (r.status === 403) return null;
    if (r.status === 429 || r.status >= 500) { if (n >= 4) throw new Stop(r.status === 429 ? 'limit' : 'garmin-' + r.status); const s = Math.min(120, Math.max(+r.headers.get('retry-after') || 0, 3 * 2 ** n)); if (Date.now() - T0 + s * 1000 * SLOW > BUDGET) throw new Stop(r.status === 429 ? 'limit' : 'garmin-' + r.status); await sleep(s * 1000 * SLOW); continue; }
    if (!r.ok) return null; if (bin) return Buffer.from(await r.arrayBuffer());
    const t = await r.text(); if (!t) return null; try { return JSON.parse(t); } catch { return null; }
  }
}
/* Verschlüsseln: neuer Einmalschlüssel je Datei, ECDH P-256, HKDF, AES-256-GCM. Dateiname ist mitgesichert. */
async function seal(pub, kid, name, obj) {
  const e = await sub.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']), ep = new Uint8Array(await sub.exportKey('raw', e.publicKey)), z = await sub.deriveBits({ name: 'ECDH', public: pub }, e.privateKey, 256);
  const k = await sub.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: ep, info: enc.encode('vorstart/garmin/1/' + kid) }, await sub.importKey('raw', z, 'HKDF', false, ['deriveKey']), { name: 'AES-GCM', length: 256 }, false, ['encrypt']), iv = rnd(12);
  const c = new Uint8Array(await sub.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(name) }, k, gzipSync(Buffer.from(JSON.stringify(obj)))));
  return Buffer.concat([Buffer.from([1]), ep, iv, c]).toString('base64');
}
const add = (d, n) => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };

/* Ein Lauf. k: Dienstgeheimnis aus der Datenbank */
const main = async (k: string, start: any) => {
  T0 = Date.now(); calls = 0; zahl = {}; token = ''; KEY = (Deno.env.get('GARMIN_API_KEY') || '').trim();
  let box: any[] = [], since0 = 0; const lies = (t: string | null, d: any) => { try { return t ? JSON.parse(t) : d; } catch { return d; } };
  const raus = async (st: any, ende: any) => { const t = JSON.stringify(st); if (!await rpc('vs_d_ablegen', { k, e: [...box, { p: 'garmin/stand.json', s: await gitSha(t), c: t }], ende })) throw new Error('Datenbank'); box = []; since0 = 0; }, save = (s: any) => raus(s, { voll: !!s.voll, code: s.code || null });
  const cfg = lies(start.pub, null), st = lies(start.stand, { v: 1 }), now = new Date().toISOString();
  if (!cfg || cfg.v !== 1 || !cfg.key) return;
  if (!KEY) { await save({ ...st, at: now, ok: false, code: 'fehlt' }); console.log('Secret GARMIN_API_KEY fehlt.'); return; }
  let pub; try { pub = await sub.importKey('raw', Buffer.from(cfg.key, 'base64'), { name: 'ECDH', namedCurve: 'P-256' }, false, []); } catch { await save({ ...st, at: now, ok: false, code: 'pub' }); return; }
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: cfg.tz || 'Europe/Berlin' }).format(new Date()), ks = tag('schluessel');
  if (st.kid !== cfg.kid || st.wish !== cfg.wish) Object.assign(st, { kid: cfg.kid, wish: cfg.wish, frisch: 0, dayTo: null, dayDone: false, actDone: false, actPage: 0, h: {}, a: [] });
  if (st.ks !== ks) Object.assign(st, { ks, h: {}, a: [] });
  const since = add(today, -(cfg.days || 365)), actSince = add(today, -(cfg.actDays || 730)); st.h ||= {}; st.a ||= []; const seen = new Set(st.a); let files = 0, code = null;
  const put = async (name: string, obj: any) => { const c = await seal(pub, cfg.kid, name, obj); box.push({ p: `garmin/in/${name}.bin`, s: await gitSha(c), c }); since0 += c.length; files++; };
  /* Zwischenstand sichern, damit ein abgebrochener Lauf nichts doppelt holt */
  const sichern = async () => { if (box.length >= 6 || since0 > 1e6) await raus(st, null); };
  const dayOf = async d => {
    const q = `startDate=${d}&endDate=${d}`, o = { k: 'day', v: 1, date: d };
    o.hr = await get(`/wellness-service/wellness/dailyHeartRate?date=${d}`); o.sleep = await get(`/sleep-service/sleep/dailySleep?date=${d}`); o.hrv = await get(`/hrv-service/hrv/${d}`);
    o.sum = await get(`/usersummary-service/v2/dailysummaries?${q}`); o.bb = await get(`/wellness-service/wellness/bodyBattery/reports/daily?${q}&chunks=1`) || await get(`/wellness-service/wellness/bodyBattery/reports/daily?${q}`); o.stress = await get(`/usersummary-service/stats/stress/daily/${d}/${d}`);
    o.spo2 = await get(`/wellness-service/wellness/daily/spo2acclimation/${d}`); o.vo2 = await get(`/metrics-service/metrics/maxmet/daily/${d}/${d}`); o.weight = await get(`/weight-service/weight/range/${d}/${d}`); o.steps = await get(`/usersummary-service/stats/steps/daily/${d}/${d}`);
    o.tag = await get(`/usersummary-service/usersummary/daily?calendarDate=${d}`); o.trinken = await get(`/usersummary-service/stats/hydration/daily/${d}/${d}`); o.essen = await get(`/nutrition-service/food/logs/${d}?includeGoals=true&includeNutrition=true`);
    o.wohl = await get(`/wellnessactivity-service/activity/summary/range/${d}/${d}`); o.vo2rad = await get(`/metrics-service/metrics/maxmet/daily/${d}/${d}?sport=CYCLING`);
    const h = tag(JSON.stringify(o)); if (st.h[d] === h || !['hr', 'sleep', 'hrv', 'sum'].some(k => o[k])) return; await put(tag('tag/' + d), o); st.h[d] = h; await sichern();
  };
  const actsPage = async (start, from) => {
    const l = await get(`/activitylist-service/activities/search/activities?start=${start}&limit=20&startDate=${from}&endDate=${today}`), a = Array.isArray(l) ? l : l && (l.activities || l.activityList) || [];
    for (const m of a) { const id = m.activityId; if (id == null || seen.has(tag('akt/' + id))) continue; const z = await get('/download-service/files/activity/' + id, true), mehr = await get('/activity-service/activity/' + id), plan = await get(`/activity-service/activity/${id}/workouts`); await put(tag('akt/' + id), { k: 'act', v: 1, id: String(id), meta: m, mehr, plan, file: z ? z.toString('base64') : null }); seen.add(tag('akt/' + id)); st.a.push(tag('akt/' + id)); await sichern(); }
    return a.length;
  };
  try {
    await login();
    /* Neueste Tage und Einheiten: während des langen Nachholens nur einmal je Stunde, sonst bei jedem Lauf */
    if ((st.dayDone && st.actDone) || !(Date.now() - st.frisch < 36e5) || st.now !== today) {
      for (let s = 0; s < 100; s += 20) if (await actsPage(s, add(today, -14)) < 20) break;
      for (let i = 0; i < 4; i++) await dayOf(add(today, -i)); st.frisch = Date.now();
    }
    if (st.now !== today) { const o = { k: 'stand', v: 1, date: today, zones: await get('/biometric-service/heartRateZones/v2'), fit: await get(`/fitnessage-service/fitnessage/v2/${today}`), user: await get('/userprofile-service/userprofile/settings'), ziel: await get(`/goal-service/goal/user/effective/weightgoal/${add(today, -30)}/${today}`), arten: await get('/activity-service/activity/activityTypes/simple') }; if (o.zones || o.fit || o.user) await put(tag('stand'), o); st.now = today; }
    /* Zuerst die letzten 35 Tage für die Vergleichswerte, dann alle Einheiten, dann der Rest des Jahres */
    const tage = async (bis: string) => { while (!st.dayDone) { const d = st.dayTo || add(today, -4); if (d < since) { st.dayDone = true; break; } if (d < bis) break; await dayOf(d); st.dayTo = add(d, -1); } };
    await tage(add(today, -35));
    while (!st.actDone) { const n = await actsPage(st.actPage || 0, actSince); if (n < 20) st.actDone = true; else st.actPage = (st.actPage || 0) + 20; }
    await tage('0');
  } catch (e: any) { code = e instanceof Stop ? e.message : 'fehler'; if (!(e instanceof Stop)) console.log('Unerwarteter Fehler:', e.name); }
  const keep = add(today, -10); for (const d of Object.keys(st.h)) if (d < keep) delete st.h[d]; st.a = st.a.slice(-3000);
  const ok = !code || code === 'zeit'; await save({ ...st, at: now, ok, code: ok ? null : code, voll: !!(st.dayDone && st.actDone) });
  console.log(`${files} Dateien, ${calls} Abfragen${code ? ', Hinweis: ' + code : ''}`); console.log('Antworten: ' + JSON.stringify(zahl));
};

Deno.serve(async req => {
  const k = req.headers.get('x-vorstart') || ''; if (!/^[0-9a-f]{64}$/.test(k)) return new Response('nein', { status: 401 });
  const start = await rpc('vs_d_start', { k }); if (!start) return new Response('nein', { status: 409 });
  const p = main(k, start).catch(e => console.log('Abbruch:', e.name)); const E = (globalThis as any).EdgeRuntime; if (E) E.waitUntil(p); else await p;
  return new Response('ok', { status: 202 });
});
