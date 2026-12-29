/* Tresor: Ende-zu-Ende-verschlüsselter Speicher.
   Klartext gibt es nur im Arbeitsspeicher dieses Geräts. IndexedDB, Supabase und GitHub sehen nur AES-GCM-Chiffrat.

   Passwort --PBKDF2-SHA256--> KEK --AES-GCM--> Hauptschlüssel (32 zufällige Bytes)
   Hauptschlüssel --HKDF--> Datenschlüssel (AES-GCM-256) und Namensschlüssel (HMAC-SHA256)
   Dateiname = HMAC(Pfad). Der Name ist zugleich AAD, eine Datei lässt sich also nicht unbemerkt umbenennen. */
{
'use strict';
const ITER = 600000, API = 'https://api.github.com', ME = 'ich';
const sub = crypto.subtle, enc = new TextEncoder(), dec = new TextDecoder();
const rnd = n => crypto.getRandomValues(new Uint8Array(n));
const b64 = u => { u = new Uint8Array(u); let s = ''; for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode(...u.subarray(i, i + 8192)); return btoa(s); };
const un64 = s => Uint8Array.from(atob(s.replace(/\s/g, '')), c => c.charCodeAt(0));
const hex = u => [...new Uint8Array(u)].map(b => b.toString(16).padStart(2, '0')).join('');
const cat = (...a) => { const o = new Uint8Array(a.reduce((s, x) => s + x.length, 0)); let p = 0; for (const x of a) { o.set(x, p); p += x.length; } return o; };
const err = (m, code) => Object.assign(new Error(m), { code });

/* ---------- Krypto ---------- */
async function kek(secret, salt, iter) {
  const k = await sub.importKey('raw', enc.encode(secret.normalize('NFKC')), 'PBKDF2', false, ['deriveKey']);
  return sub.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iter }, k, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
async function wrap(master, secret, aad) {
  const salt = rnd(16), iv = rnd(12), k = await kek(secret, salt, ITER);
  return { salt: b64(salt), iter: ITER, iv: b64(iv), key: b64(await sub.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(aad) }, k, master)) };
}
async function unwrap(w, secret, aad) {
  if (!(w.iter >= 100000 && w.iter <= 5000000)) throw err('Tresor-Datei ist ungültig.');
  const k = await kek(secret, un64(w.salt), w.iter);
  try { return new Uint8Array(await sub.decrypt({ name: 'AES-GCM', iv: un64(w.iv), additionalData: enc.encode(aad) }, k, un64(w.key))); } catch (e) { throw err('Passwort oder Wiederherstellungscode stimmt nicht.', 'pass'); }
}
async function derive(master) {
  const h = await sub.importKey('raw', master, 'HKDF', false, ['deriveKey']), p = info => ({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: enc.encode(info) });
  return { data: await sub.deriveKey(p('vorstart/daten/1'), h, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']), name: await sub.deriveKey(p('vorstart/namen/1'), h, { name: 'HMAC', hash: 'SHA-256', length: 256 }, false, ['sign']) };
}
const nameOf = async path => hex(await sub.sign('HMAC', K.name, enc.encode(path)));
async function seal(name, obj) { const iv = rnd(12); return b64(cat(iv, new Uint8Array(await sub.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(name) }, K.data, enc.encode(JSON.stringify(obj)))))); }
async function open(name, txt) { const u = un64(txt); return JSON.parse(dec.decode(await sub.decrypt({ name: 'AES-GCM', iv: u.subarray(0, 12), additionalData: enc.encode(name) }, K.data, u.subarray(12)))); }
const gitSha = async txt => { const b = enc.encode(txt); return hex(await sub.digest('SHA-1', cat(enc.encode('blob ' + b.length + '\0'), b))); };
/* 32 Zeichen ohne I, L, O, U: 160 Bit */
const AB = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const newCode = () => [...rnd(32)].map(b => AB[b & 31]).join('').replace(/(.{4})(?=.)/g, '$1-');
const normCode = s => s.toUpperCase().replace(/O/g, '0').replace(/[IL]/g, '1').replace(/[^0-9A-Z]/g, '');

/* ---------- IndexedDB ---------- */
let idb;
const req = r => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
async function openDb() { const r = indexedDB.open('vorstart-tresor', 1); r.onupgradeneeded = () => { r.result.createObjectStore('meta'); r.result.createObjectStore('docs'); }; idb = await req(r); }
const get = (s, k) => req(idb.transaction(s).objectStore(s).get(k));
const all = async s => { const o = idb.transaction(s).objectStore(s), [k, v] = await Promise.all([req(o.getAllKeys()), req(o.getAll())]); return k.map((x, i) => [x, v[i]]); };
const store = (s, list) => new Promise((ok, no) => { const t = idb.transaction(s, 'readwrite'), o = t.objectStore(s); for (const [k, v] of list) v === undefined ? o.delete(k) : o.put(v, k); t.oncomplete = () => ok(); t.onerror = t.onabort = () => no(err('Speichern auf dem Gerät fehlgeschlagen (Speicher voll?).', 'quota_exceeded')); });

/* ---------- Dokumente ---------- */
let K = null, V = null, cfg = null;            /* Schlüssel, Tresorkopf, Sync-Zugang */
const mem = new Map();                         /* Pfad -> {d, t} */
const recs = new Map();                        /* Name -> {c, sha, base, dirty} */
const subs = new Set();
const fire = paths => { for (const s of subs) if (!paths || paths.some(p => s.hit(p))) s.run(); };
const freeze = o => { if (o && typeof o === 'object' && !Object.isFrozen(o)) { Object.freeze(o); Object.values(o).forEach(freeze); } return o; };
const snap = p => { const x = mem.get(p); return { id: p.split('/').pop(), exists: !!(x && x.d), data: () => x && x.d || undefined, metadata: { fromCache: false, hasPendingWrites: false } }; };
async function write(path, d) {
  const old = mem.get(path), t = Math.max(Date.now(), old ? old.t + 1 : 0), name = await nameOf(path), c = await seal(name, { p: path, t, d }), sha = await gitSha(c), r = recs.get(name);
  const n = { c, sha, base: r ? r.base : null, dirty: 1 };
  await store('docs', [[name, n]]); recs.set(name, n); mem.set(path, { d: freeze(d == null ? null : JSON.parse(JSON.stringify(d))), t }); fire([path]); later();
}
let chain = Promise.resolve();
const queue = f => { const p = chain.then(f); chain = p.catch(() => {}); return p; };
const listen = (hit, run) => { const s = { hit, run }; subs.add(s); queueMicrotask(() => subs.has(s) && run()); return () => subs.delete(s); };
const docRef = p => ({ id: p.split('/').pop(), path: p, get: async () => snap(p), set: d => queue(() => write(p, d)), delete: () => queue(() => mem.has(p) ? write(p, null) : null), onSnapshot: f => listen(x => x === p, () => f(snap(p))), collection: c => colRef(p + '/' + c) });
const colRef = p => { const inCol = x => x.startsWith(p + '/') && !x.slice(p.length + 1).includes('/'); const o = { path: p, doc: i => docRef(p + '/' + i), limit: () => o, onSnapshot: f => listen(inCol, () => { const docs = [...mem.keys()].filter(x => inCol(x) && mem.get(x).d).sort().map(snap); f({ docs, size: docs.length, empty: !docs.length, metadata: { fromCache: false } }); }) }; return o; };

/* ---------- Abgleich mit GitHub ---------- */
let state = { text: 'Nur auf diesem Gerät', ok: true, at: null }, running = false, again = false, timer;
const say = (text, ok = true) => { state = { ...state, text, ok }; if (Vault.onstate) Vault.onstate(); };
const later = () => { if (!cfg) return; clearTimeout(timer); timer = setTimeout(sync, 4000); };
/* Supabase: dieselben Schritte wie bei GitHub, nur gegen die Funktionen vs_* aus supabase/einrichten.sql */
async function rpc(c, name, args) {
  let r; try { r = await fetch(`${c.url}/rest/v1/rpc/${name}`, { method: 'POST', cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer', headers: { apikey: c.key, 'Content-Type': 'application/json' }, body: JSON.stringify({ g: c.geheim, ...args }) }); } catch (e) { throw err('Keine Verbindung zu Supabase. Falls das länger so bleibt: Prüfe dort, ob dein Projekt pausiert ist.', 'offline'); }
  if (r.ok) return r.json(); const m = await r.json().catch(() => ({}));
  throw Object.assign(err(m.code === '28000' || m.message === 'zugang' ? 'Supabase kennt dieses Gerät nicht. In der Datenbank ist schon ein anderes angemeldet, verbinde dich mit dessen Gerätecode.' : r.status === 401 ? 'Der Supabase-Schlüssel stimmt nicht.' : r.status === 404 ? 'In diesem Projekt fehlt die Einrichtung. Führe zuerst einrichten.sql im SQL Editor aus.' : r.status === 429 ? 'Supabase bremst gerade. Später erneut.' : r.status >= 500 && !m.message ? 'Supabase antwortet nicht. Prüfe dort, ob dein Projekt pausiert ist.' : 'Supabase-Fehler ' + r.status + (m.message ? ': ' + m.message : '')), { status: r.status === 401 || r.status === 404 ? 400 : r.status });
}
let sbMb = null;
async function sbApi(path, o, c) {
  const p = path.replace(/^\/repos\/[^/]+\/[^/]+/, ''), B = o.body, no = (status, m) => { throw Object.assign(err(m || 'Nicht gefunden'), { status }); }; let x;
  const list = async () => { const l = await rpc(c, 'vs_liste', {}); sbMb = l.mb; return l; }, one = async sha => { const t = (await rpc(c, 'vs_lesen', { s: [sha] }))[sha]; if (t == null) no(404); return t; }, put = async (v, e) => { const n = await rpc(c, 'vs_schreiben', { v: +v, e }); if (n == null) no(409); return String(n); };
  if (p.startsWith('/git/ref/heads/')) return { object: { sha: String(await rpc(c, 'vs_stand', {})) } };
  if (x = p.match(/^\/git\/commits\/(\d+)$/)) return { tree: { sha: x[1] } };
  if (p === '/git/trees') { const e = []; for (const y of B.tree) e.push(y.content != null ? { p: y.path, s: await gitSha(y.content), c: y.content } : y.sha ? { p: y.path, s: y.sha } : { p: y.path }); return { sha: await put(B.base_tree, e) }; }
  if (p.startsWith('/git/trees/')) { const l = await list(); return { sha: String(l.v), tree: l.d.map(([a, b]) => ({ path: a, sha: b, type: 'blob' })) }; }
  if (p === '/git/commits') return { sha: B.tree }; if (p.startsWith('/git/refs/heads/')) return {};
  if (x = p.match(/^\/git\/blobs\/(\w+)$/)) return { content: b64(enc.encode(await one(x[1]))) };
  if (x = p.match(/^\/contents\/(.+)$/)) { const l = await list(), h = l.d.find(y => y[0] === x[1]); if (!o.method || o.method === 'GET') { if (!h) no(404); return { sha: h[1], content: b64(enc.encode(await one(h[1]))) }; } const t = o.method === 'PUT' ? dec.decode(un64(B.content)) : null; await put(l.v, [t == null ? { p: x[1] } : { p: x[1], s: await gitSha(t), c: t }]); return {}; }
  no(400, 'Unbekannte Anfrage');
}
/* Adresse und Schlüssel des Projekts prüfen */
function cleanSb(url, key) {
  const m = String(url).trim().match(/^(?:https:\/\/)?(?:supabase\.com\/dashboard\/project\/)?([a-z0-9]{16,30})(?:\.supabase\.co)?(?:[/?#].*)?$/i); if (!m) throw err('Bitte die Projekt-URL angeben, zum Beispiel https://abcdefghijklmnop.supabase.co');
  key = String(key).trim(); if (/^sb_secret_/.test(key) || /^eyJ/.test(key) && (() => { try { return JSON.parse(atob(key.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).role !== 'anon'; } catch (e) { return true; } })()) throw err('Das ist der geheime Schlüssel. Er gehört nicht hierher. Nimm den „Publishable key“.');
  if (!/^(sb_publishable_|eyJ)/.test(key)) throw err('Der Schlüssel muss mit sb_publishable_ beginnen.');
  return { url: `https://${m[1].toLowerCase()}.supabase.co`, key };
}
const sbCfg = c => ({ typ: 'sb', repo: 'supabase/' + new URL(c.url).hostname.split('.')[0], branch: 'main', url: c.url, key: c.key, geheim: c.geheim, last: null });
const sbCode = c => 'vs1.' + b64(enc.encode(JSON.stringify([c.url, c.key, c.geheim]))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const sbAus = t => { try { const [url, key, geheim] = JSON.parse(dec.decode(un64(String(t).replace(/\s/g, '').replace(/^vs1\./, '').replace(/-/g, '+').replace(/_/g, '/')))); if (!geheim) throw 0; return { ...cleanSb(url, key), geheim }; } catch (e) { throw err('Dieser Gerätecode ist unvollständig. Er beginnt mit vs1.'); } };
async function sbHead(c) { try { return checkHead(JSON.parse(dec.decode(un64((await sbApi('/repos/a/b/contents/tresor.json', {}, c)).content)))); } catch (e) { if (e.status === 404) return null; throw e; } }
async function api(path, o = {}, token = cfg.token) {
  if (cfg && cfg.typ === 'sb') return sbApi(path, o, cfg);
  let r; try { r = await fetch(API + path, { method: o.method || 'GET', body: o.body ? JSON.stringify(o.body) : undefined, cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer', headers: { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' } }); } catch (e) { throw err('Keine Verbindung zu GitHub.', 'offline'); }
  if (r.ok) return r.status === 204 ? null : r.json();
  const m = await r.json().catch(() => ({}));
  throw Object.assign(err(r.status === 401 ? 'GitHub-Token ist ungültig oder abgelaufen.' : r.status === 403 || r.status === 429 ? 'GitHub lehnt ab: Rechte fehlen oder Anfragelimit erreicht.' : r.status === 404 ? 'Repo nicht gefunden. Prüfe den Namen und ob das Token Zugriff hat.' : 'GitHub-Fehler ' + r.status + (m.message ? ': ' + m.message : '')), { status: r.status });
}
const cleanRepo = s => { const m = String(s).trim().replace(/^https:\/\/github\.com\//i, '').replace(/\.git$|\/+$/g, '').match(/^([\w.-]+)\/([\w.-]+)$/); if (!m) throw err('Bitte das Repo als konto/name angeben.'); return m[1] + '/' + m[2]; };
async function checkRepo(repo, token) {
  const r = await api('/repos/' + repo, {}, token);
  if (!r.private) throw err('Dieses Repo ist öffentlich. Nimm ein privates.');
  let head = null; try { head = await api(`/repos/${repo}/contents/tresor.json`, {}, token); } catch (e) { if (e.status !== 404) throw e; }
  return { repo, branch: r.default_branch || 'main', vault: head ? checkHead(JSON.parse(dec.decode(un64(head.content)))) : null };
}
const checkHead = v => { if (!v || v.app !== 'vorstart' || v.v !== 1 || !v.id || !v.pass) throw err('tresor.json ist ungültig oder aus einer neueren Version.'); return v; };
const headTxt = v => JSON.stringify(v, null, 1);
async function blobs(list) {
  const out = new Map(), [owner, repo] = cfg.repo.split('/');
  for (let i = 0; i < list.length; i += 40) {
    const part = list.slice(i, i + 40); if (list.length > 40) say(`Lade ${i} von ${list.length} …`);
    if (cfg.typ === 'sb') { const g = await rpc(cfg, 'vs_lesen', { s: part.map(x => x.sha) }); for (const x of part) { if (g[x.sha] == null) throw err('Abgleich kollidiert mit einem anderen Gerät. Später erneut.'); out.set(x.name, g[x.sha]); } continue; }
    try {
      const q = `query($o:String!,$r:String!){repository(owner:$o,name:$r){${part.map((x, k) => `b${k}:object(oid:"${x.sha}"){...on Blob{text isTruncated}}`).join(' ')}}}`, g = await api('/graphql', { method: 'POST', body: { query: q, variables: { o: owner, r: repo } } });
      part.forEach((x, k) => { const b = g.data && g.data.repository && g.data.repository['b' + k]; if (b && b.text != null && !b.isTruncated) out.set(x.name, b.text); });
    } catch (e) { if (e.code === 'offline' || e.status === 401) throw e; }
    for (const x of part) if (!out.has(x.name)) { const b = await api(`/repos/${cfg.repo}/git/blobs/${x.sha}`); out.set(x.name, dec.decode(un64(b.content))); }
  }
  return out;
}
async function sync() {
  if (!cfg || !K) return; if (running) { again = true; return; }
  running = true; clearTimeout(timer); say('Gleiche ab …');
  try { for (let n = 0; ; n++) { if (await round()) break; if (n > 4) throw err('Abgleich kollidiert mit einem anderen Gerät. Später erneut.'); } state.at = Date.now(); say('Abgeglichen'); }
  catch (e) { say(e.code === 'offline' ? 'Offline. Wird später abgeglichen.' : e.message, e.code === 'offline'); }
  running = false; if (again) { again = false; later(); } if (state.ok) empty();
}
/* ---------- Garmin-Eingang ----------
   Das Programm im Datenrepo verschlüsselt mit unserem öffentlichen Schlüssel. Der private liegt nur im Tresor. */
const GKEY = `data/users/${ME}/geheim/garmin`, GPUB = 'garmin/tresor-pub.json';
let archive = null, inbox = new Map(), kill = new Map(), boxing = false, gst = null, gstSha = null, bad = 0;
async function unseal(jwk, kid, name, txt) {
  const u = un64(txt); if (u[0] !== 1 || u.length < 95) throw err('Unbekanntes Format');
  const ep = u.slice(1, 66), iv = u.slice(66, 78), k0 = await sub.importKey('jwk', jwk, { name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']), pub = await sub.importKey('raw', ep, { name: 'ECDH', namedCurve: 'P-256' }, false, []), z = await sub.deriveBits({ name: 'ECDH', public: pub }, k0, 256);
  const k = await sub.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: ep, info: enc.encode('vorstart/garmin/1/' + kid) }, await sub.importKey('raw', z, 'HKDF', false, ['deriveKey']), { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
  const gz = await sub.decrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(name) }, k, u.subarray(78)); return JSON.parse(await new Response(new Blob([gz]).stream().pipeThrough(new DecompressionStream('gzip'))).text());
}
async function empty() {
  const x = mem.get(GKEY); if (boxing || !cfg || !K || !x || !x.d || !Vault.onbox) return; boxing = true; let done = 0;
  try {
    for (;;) {
      const all = [...inbox].filter(([n, sha]) => kill.get(n) !== sha), part = all.slice(0, 8).map(([name, sha]) => ({ name, sha })); if (!part.length) break;
      say(`Lese Garmin-Daten, noch ${all.length} …`); const got = await blobs(part), list = [];
      for (const p of part) try { const o = await unseal(x.d.jwk, x.d.kid, p.name, got.get(p.name)); o._roh = p.name; list.push(o); } catch (e) { bad++; }
      await Vault.onbox(list); for (const p of part) kill.set(p.name, p.sha); done += list.length;
      if (done % 64 === 0) { boxing = false; await sync(); return; }
    }
    if (done) { if (Vault.onboxdone) Vault.onboxdone(done); say('Garmin-Daten übernommen'); later(); }
  } catch (e) { say(e.code === 'offline' ? 'Offline. Wird später abgeglichen.' : 'Garmin-Daten nicht lesbar: ' + e.message, e.code === 'offline'); }
  boxing = false;
}
async function round() {
  const R = '/repos/' + cfg.repo + '/git', head = (await api(`${R}/ref/heads/${encodeURIComponent(cfg.branch)}`)).object.sha;
  let base = (await api(`${R}/commits/${head}`)).tree.sha, pushHead = false;
  if (head !== cfg.last) {
    const tree = await api(`${R}/trees/${base}?recursive=1`); if (tree.truncated) throw err('Datenrepo ist zu groß für den Abgleich.');
    const vt = tree.tree.find(x => x.path === 'tresor.json');
    if (vt && vt.sha !== await gitSha(headTxt(V))) {
      const h = checkHead(JSON.parse(dec.decode(un64((await api(`${R}/blobs/${vt.sha}`)).content))));
      if (h.id !== V.id) throw err('Im Datenrepo liegt ein anderer Tresor.');
      if (h.rev > V.rev) { V = h; await store('meta', [['vault', V]]); } else if (h.rev < V.rev) pushHead = true;
    } else if (!vt) pushHead = true;
    inbox = new Map(tree.tree.filter(x => x.type === 'blob' && /^garmin\/in\/[0-9a-f]{40}\.bin$/.test(x.path)).map(x => [x.path.slice(10, -4), x.sha]));
    archive = new Map(tree.tree.filter(x => x.type === 'blob' && x.path.startsWith('garmin/archiv/')).map(x => [x.path.slice(14, -4), x.sha]));
    const gs = tree.tree.find(x => x.path === 'garmin/stand.json'); if (gs && gs.sha !== gstSha) try { const b = await api(`${R}/blobs/${gs.sha}`), o = JSON.parse(dec.decode(un64(b.content))); gst = { at: o.at, ok: !!o.ok, code: o.code || null, voll: !!o.voll, bis: o.dayTo || null, akt: Array.isArray(o.a) ? o.a.length : null }; gstSha = gs.sha; } catch (e) { if (e.code === 'offline') throw e; }
    const rem = tree.tree.filter(x => x.type === 'blob' && /^d\/[0-9a-f]{64}$/.test(x.path)).map(x => ({ name: x.path.slice(2), sha: x.sha })), seen = new Set(rem.map(x => x.name));
    const need = rem.filter(x => { const r = recs.get(x.name); return !r || x.sha !== r.sha && x.sha !== r.base; }), got = await blobs(need), put = [], paths = [];
    await queue(async () => {
      for (const x of need) {
        const c = got.get(x.name); let o; try { o = await open(x.name, c); } catch (e) { throw err('Eine Datei im Datenrepo ist beschädigt oder wurde verändert. Abgleich gestoppt, deine Daten hier bleiben unberührt.'); }
        if (await nameOf(o.p) !== x.name) throw err('Datei im Datenrepo passt nicht zu ihrem Namen.');
        const r = recs.get(x.name), mine = mem.get(o.p); let w;
        if (r && r.dirty && mine && mine.d && o.d && /\/days\//.test(o.p)) { /* beide Geräte haben denselben Tag geändert: Felder zusammenführen */
          const [a, b] = mine.t >= o.t ? [o.d, mine.d] : [mine.d, o.d], d = { ...a, ...b, ...(a.check || b.check ? { check: { ...a.check, ...b.check } } : {}) }, t = Math.max(mine.t, o.t) + 1, nc = await seal(x.name, { p: o.p, t, d });
          w = { c: nc, sha: await gitSha(nc), base: x.sha, dirty: 1 }; mem.set(o.p, { d: freeze(d), t });
        } else if (mine && mine.t > o.t) w = { ...r, base: x.sha, dirty: 1 };   /* unsere Fassung ist neuer, auch gegen zurückgespielte alte Stände */
        else { w = { c, sha: x.sha, base: x.sha, dirty: 0 }; mem.set(o.p, { d: freeze(o.d), t: o.t }); }
        recs.set(x.name, w); put.push([x.name, w]); paths.push(o.p);
      }
      for (const [n, r] of recs) if (!r.dirty && !seen.has(n)) { r.dirty = 1; r.base = null; put.push([n, r]); }
      if (put.length) await store('docs', put);
    });
    if (paths.length) fire(paths);
  }
  const out = [...recs].filter(x => x[1].dirty).map(([n, r]) => [n, r.c, r.sha]);
  const gone = [...kill].filter(([n, sha]) => inbox.get(n) === sha).map(x => x[0]);
  if (!out.length && !pushHead && !gone.length) { cfg.last = inbox.size ? null : head; await saveCfg(); return true; }
  const ent = out.map(x => ({ path: 'd/' + x[0], mode: '100644', type: 'blob', content: x[1] })); if (pushHead) ent.push({ path: 'tresor.json', mode: '100644', type: 'blob', content: headTxt(V) });
  /* Nichts wird gelöscht: Das Original wandert unverändert und verschlüsselt ins Archiv */
  for (const n of gone) ent.push({ path: `garmin/archiv/${n}.bin`, mode: '100644', type: 'blob', sha: inbox.get(n) }, { path: `garmin/in/${n}.bin`, mode: '100644', type: 'blob', sha: null });
  try { for (let i = 0; i < ent.length;) { const part = []; let size = 0; while (i < ent.length && part.length < 100 && size < 1500000) { size += (ent[i].content || '').length; part.push(ent[i++]); } if (ent.length > 100) say(`Sende ${i} von ${ent.length} …`); base = (await api(`${R}/trees`, { method: 'POST', body: { base_tree: base, tree: part } })).sha; } } catch (e) { if (e.status === 409) return false; throw e; }
  const com = await api(`${R}/commits`, { method: 'POST', body: { message: 'Abgleich', tree: base, parents: [head] } });
  try { await api(`${R}/refs/heads/${encodeURIComponent(cfg.branch)}`, { method: 'PATCH', body: { sha: com.sha, force: false } }); } catch (e) { if (e.status === 422 || e.status === 409) return false; throw e; }
  await queue(async () => { const put = []; for (const [n, , sha] of out) { const r = recs.get(n); r.base = sha; if (r.sha === sha) r.dirty = 0; put.push([n, r]); } await store('docs', put); });
  for (const n of gone) { if (archive) archive.set(n, inbox.get(n)); inbox.delete(n); kill.delete(n); }
  cfg.last = inbox.size ? null : com.sha; await saveCfg(); return ![...recs.values()].some(r => r.dirty) || true;
}
const saveCfg = async () => store('meta', [['sync', cfg ? await seal('sync', cfg) : undefined]]);

/* ---------- Tresor öffnen ---------- */
async function enter(master, keep) {
  K = await derive(master); master.fill(0); await store('meta', [['keys', keep ? K : undefined]]); await load();
}
async function load() {
  mem.clear(); recs.clear();
  for (const [n, r] of await all('docs')) { const o = await open(n, r.c); mem.set(o.p, { d: freeze(o.d), t: o.t }); recs.set(n, r); }
  const s = await get('meta', 'sync'); cfg = s ? await open('sync', s) : null;
  if (cfg) { state.text = 'Bereit zum Abgleich'; sync(); }
}
async function create(pass, keep) {
  const master = rnd(32), id = hex(rnd(16)), code = newCode();
  V = { app: 'vorstart', v: 1, id, rev: 1, pass: await wrap(master, pass, id + '/pass'), code: await wrap(master, normCode(code), id + '/code') };
  await store('meta', [['vault', V]]); await enter(master, keep); return code;
}
const goodPass = p => { if (p.length < 12) throw err('Nimm mindestens 12 Zeichen, besser vier bis fünf zufällige Wörter.'); if (/^(.)\1+$/.test(p) || /^(1234|passwor|qwert)/i.test(p)) throw err('Dieses Passwort ist zu leicht zu erraten.'); };

/* ---------- Anmeldemaske ---------- */
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const F = { pass: (id, l, ac) => `<label class="f">${l}<input id="${id}" type="password" autocomplete="${ac}" required></label>`, keep: '<label class="check" style="border:0"><input type="checkbox" id="g-keep">Auf diesem Gerät entsperrt lassen</label><p class="note">Bequem, aber wer dein entsperrtes Gerät hat, kommt dann ohne Passwort an die Daten.</p>', repo: `<label class="f">Privates Datenrepo<input id="g-repo" placeholder="konto/vorstart-daten" autocapitalize="off" autocomplete="off" spellcheck="false" required></label><label class="f">GitHub-Token (nur für dieses Repo)<input id="g-tok" type="password" autocomplete="off" required></label>` };
function gate(html, submit) {
  let g = document.getElementById('gate'); if (!g) { g = document.createElement('div'); g.id = 'gate'; document.body.append(g); }
  document.body.classList.add('locked');
  g.innerHTML = `<form class="card gate"><h1>Vorstart</h1>${html}<p id="g-err" role="alert"></p></form>`; const f = g.querySelector('form'), e = g.querySelector('#g-err');
  f.onsubmit = async ev => { ev.preventDefault(); if (f.dataset.busy) return; f.dataset.busy = 1; e.textContent = 'Einen Moment …'; await new Promise(r => setTimeout(r, 30)); try { await submit(id => { const x = g.querySelector('#' + id); return x.type === 'checkbox' ? x.checked : x.value; }); } catch (x) { e.textContent = x.message || 'Fehler'; } delete f.dataset.busy; };
  g.onclick = ev => { const b = ev.target.closest('[data-g]'); if (b) SCREEN[b.dataset.g](); }; const i = g.querySelector('input'); if (i) i.focus();
}
const link = (k, t) => `<button type="button" class="b" data-g="${k}">${t}</button>`;
let done;
const finish = () => { document.body.classList.remove('locked'); const g = document.getElementById('gate'); if (g) g.remove(); done(); };
function showCode(code, next) {
  gate(`<h2>Wiederherstellungscode</h2><p>Ohne Passwort und ohne diesen Code kann niemand deine Daten öffnen, auch der Speicheranbieter nicht. Bewahre ihn getrennt vom Gerät auf, am besten auf Papier oder im Passwortmanager.</p><p class="mono code">${esc(code)}</p><div class="acts"><button type="button" class="b" id="g-copy">Kopieren</button></div><label class="check" style="border:0"><input type="checkbox" id="g-ok">Ich habe den Code gesichert</label><button class="b p">Weiter</button>`, async v => { if (!v('g-ok')) throw err('Bitte sichere zuerst den Code.'); next(); });
  document.getElementById('g-copy').onclick = e => navigator.clipboard.writeText(code).then(() => { e.target.textContent = 'Kopiert'; }, () => {});
}
const SCREEN = {
  start: () => gate(`<p>Deine Daten werden auf diesem Gerät verschlüsselt. Alle Berechnungen laufen hier, nicht auf einem Server.</p><div class="acts">${link('neu', 'Neu anfangen')}${link('geraet', 'Weiteres Gerät verbinden')}${link('backup', 'Backup einspielen')}</div>`, async () => {}),
  neu: () => gate(`<h2>Tresor anlegen</h2>${F.pass('g-p', 'Passwort, mindestens 12 Zeichen', 'new-password')}${F.pass('g-p2', 'Passwort wiederholen', 'new-password')}${F.keep}<div class="acts"><button class="b p">Tresor anlegen</button>${link('start', 'Zurück')}</div>`, async v => { goodPass(v('g-p')); if (v('g-p') !== v('g-p2')) throw err('Die Passwörter sind verschieden.'); if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); showCode(await create(v('g-p'), v('g-keep')), finish); }),
  auf: () => gate(`<h2>Entsperren</h2>${F.pass('g-p', 'Passwort', 'current-password')}${F.keep}<div class="acts"><button class="b p">Entsperren</button>${link('code', 'Passwort vergessen')}</div>`, async v => { await enter(await unwrap(V.pass, v('g-p'), V.id + '/pass'), v('g-keep')); finish(); }),
  code: () => gate(`<h2>Mit Code wiederherstellen</h2><label class="f">Wiederherstellungscode<input id="g-c" autocapitalize="characters" autocomplete="off" spellcheck="false" required></label>${F.pass('g-p', 'Neues Passwort, mindestens 12 Zeichen', 'new-password')}<div class="acts"><button class="b p">Neues Passwort setzen</button>${link(V ? 'auf' : 'start', 'Zurück')}</div>`, async v => { goodPass(v('g-p')); const m = await unwrap(V.code, normCode(v('g-c')), V.id + '/code'); V = { ...V, rev: V.rev + 1, pass: await wrap(m, v('g-p'), V.id + '/pass') }; await store('meta', [['vault', V]]); await enter(m, false); if (cfg) { cfg.last = null; later(); } finish(); }),
  geraet: () => gate(`<h2>Gerät verbinden</h2><p>Den Gerätecode zeigt dir Vorstart auf dem ersten Gerät unter „Profil und Daten“.</p><label class="f">Gerätecode<input id="g-gc" type="password" autocapitalize="off" autocomplete="off" spellcheck="false" required></label>${F.pass('g-p', 'Tresor-Passwort', 'current-password')}${F.keep}<div class="acts"><button class="b p">Verbinden</button>${link('start', 'Zurück')}${link('koppeln', 'Über GitHub')}</div>`, async v => {
    const c = sbAus(v('g-gc')), h = await sbHead(c); if (!h) throw err('Dort liegt noch kein Tresor. Lege ihn auf dem ersten Gerät an.');
    const m = await unwrap(h.pass, v('g-p'), h.id + '/pass'); V = h; await store('meta', [['vault', V]]); await enter(m, v('g-keep')); cfg = sbCfg(c); await saveCfg(); await sync(); if (!state.ok) { const t = state.text; finish(); setTimeout(() => say(t, false)); } else finish(); }),
  koppeln: () => gate(`<h2>Gerät verbinden</h2><p>Für ein zweites Gerät: dasselbe Datenrepo, dasselbe Passwort.</p>${F.repo}${F.pass('g-p', 'Tresor-Passwort', 'current-password')}${F.keep}<div class="acts"><button class="b p">Verbinden</button>${link('start', 'Zurück')}</div>`, async v => {
    const token = v('g-tok').trim(), r = await checkRepo(cleanRepo(v('g-repo')), token); if (!r.vault) throw err('In diesem Repo liegt noch kein Tresor. Lege ihn auf dem ersten Gerät an.');
    const m = await unwrap(r.vault.pass, v('g-p'), r.vault.id + '/pass'); V = r.vault; await store('meta', [['vault', V]]); await enter(m, v('g-keep')); cfg = { repo: r.repo, branch: r.branch, token, last: null }; await saveCfg(); await sync(); if (!state.ok) { const t = state.text; finish(); setTimeout(() => say(t, false)); } else finish(); }),
  backup: () => gate(`<h2>Backup einspielen</h2><label class="f">Backup-Datei (.vorstart)<input type="file" id="g-f" accept=".vorstart,application/json"></label>${F.pass('g-p', 'Passwort des Backups', 'current-password')}<div class="acts"><button class="b p">Einspielen</button>${link('start', 'Zurück')}</div>`, async v => {
    const f = document.getElementById('g-f').files[0]; if (!f) throw err('Bitte eine Datei wählen.'); let j; try { j = JSON.parse(await f.text()); } catch (e) { throw err('Das ist keine Vorstart-Backup-Datei.'); }
    const h = checkHead(j.vault), m = await unwrap(h.pass, v('g-p'), h.id + '/pass'); K = await derive(m); const put = [];
    for (const [n, c] of Object.entries(j.docs || {})) { await open(n, c); put.push([n, { c, sha: await gitSha(c), base: null, dirty: 1 }]); }
    V = h; await store('docs', put); await store('meta', [['vault', V]]); await enter(m, false); finish(); }),
};
const ready = new Promise(r => { done = r; });

/* ---------- Schnittstelle zur App ---------- */
function save({ filename, data }) { const u = URL.createObjectURL(new Blob([data], { type: 'application/octet-stream' })), a = document.createElement('a'); a.href = u; a.download = filename; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 60000); }
window.claude = { use: async n => { await ready; return { db: { doc: docRef, collection: colRef }, user: { id: async () => ME }, downloads: { save: async o => save(o) } }[n] || null; } };
const Vault = window.Vault = {
  onstate: null, get state() { return { ...state, repo: cfg && cfg.repo, sb: !!cfg && cfg.typ === 'sb', url: cfg && cfg.url, mb: sbMb, open: [...recs.values()].filter(r => r.dirty).length, garmin: { an: !!(mem.get(GKEY) && mem.get(GKEY).d), stand: gst, wartet: inbox.size - kill.size, fehler: bad } }; }, sync,
  /* Original aus dem Archiv holen und auf dem Gerät entschlüsseln */
  async roh(name) {
    const x = mem.get(GKEY); if (!cfg || !x || !x.d) throw err('Garmin ist nicht verbunden.'); if (!/^[0-9a-f]{40}$/.test(name || '')) throw err('Zu diesem Eintrag gibt es kein Garmin-Original.');
    if (!archive || !archive.has(name)) { const t = await api(`${`/repos/${cfg.repo}/git`}/trees/${encodeURIComponent(cfg.branch)}?recursive=1`); archive = new Map(t.tree.filter(y => y.type === 'blob' && /^garmin\/(archiv|in)\//.test(y.path)).map(y => [y.path.split('/').pop().slice(0, -4), y.sha])); }
    const sha = archive.get(name); if (!sha) throw err('Original nicht im Archiv gefunden.'); const b = await api(`/repos/${cfg.repo}/git/blobs/${sha}`); return unseal(x.d.jwk, x.d.kid, name, dec.decode(un64(b.content)));
  },
  /* Alle Originale noch einmal auswerten, etwa nach einer Verbesserung der App. Eigene Angaben bleiben. */
  async neu(step) {
    const x = mem.get(GKEY); if (!cfg || !x || !x.d) throw err('Garmin ist nicht verbunden.'); if (boxing) throw err('Gerade wird schon eingelesen.'); boxing = true; let n = 0;
    try {
      const t = await api(`/repos/${cfg.repo}/git/trees/${encodeURIComponent(cfg.branch)}?recursive=1`), l = t.tree.filter(y => y.type === 'blob' && y.path.startsWith('garmin/archiv/')).map(y => ({ name: y.path.slice(14, -4), sha: y.sha }));
      for (let i = 0; i < l.length; i += 8) { const part = l.slice(i, i + 8), got = await blobs(part), list = []; for (const p of part) try { const o = await unseal(x.d.jwk, x.d.kid, p.name, got.get(p.name)); o._roh = p.name; list.push(o); } catch (e) { /* zählt nicht mit */ }
        await Vault.onbox(list, true); n += list.length; if (step) step(Math.min(i + 8, l.length), l.length); }
    } finally { boxing = false; } later(); return n;
  }, onbox: null, onboxdone: null,
  /* Schlüsselpaar anlegen (oder das vorhandene nehmen) und den öffentlichen Teil ins Datenrepo legen */
  async garminOn({ days = 365, actDays = 730 } = {}) {
    if (!cfg) throw err('Verbinde zuerst den Abgleich.'); await sync(); if (!state.ok) throw err(state.text);
    let x = mem.get(GKEY); if (!x || !x.d) { const k = await sub.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']), jwk = await sub.exportKey('jwk', k.privateKey); await queue(() => write(GKEY, { kid: hex(rnd(8)), jwk, pub: null })); const raw = b64(await sub.exportKey('raw', k.publicKey)); await queue(() => write(GKEY, { ...mem.get(GKEY).d, pub: raw })); x = mem.get(GKEY); }
    await sync(); if (!state.ok) throw err(state.text);
    let sha; try { sha = (await api(`/repos/${cfg.repo}/contents/${GPUB}`)).sha; } catch (e) { if (e.status !== 404) throw e; }
    await api(`/repos/${cfg.repo}/contents/${GPUB}`, { method: 'PUT', body: { message: 'Garmin verbunden', branch: cfg.branch, ...(sha ? { sha } : {}), content: b64(enc.encode(JSON.stringify({ v: 1, kid: x.d.kid, key: x.d.pub, tz: Intl.DateTimeFormat().resolvedOptions().timeZone, days, actDays, wish: Date.now().toString(36) }, null, 1))) } });
    cfg.last = null; await sync();
  },
  async garminOff() { let f; try { f = await api(`/repos/${cfg.repo}/contents/${GPUB}`); } catch (e) { if (e.status !== 404) throw e; } if (f) await api(`/repos/${cfg.repo}/contents/${GPUB}`, { method: 'DELETE', body: { message: 'Garmin getrennt', branch: cfg.branch, sha: f.sha } }); await queue(() => write(GKEY, null)); cfg.last = null; await sync(); },
  /* Supabase: das erste Gerät erzeugt das Gerätegeheimnis und meldet es an */
  async sbConnect(url, key) {
    const c = { ...cleanSb(url, key), geheim: b64(rnd(33)) };
    /* vor dem Anmelden sichern, damit das Geheimnis bei einem Abbruch nicht verloren geht */
    const alt = await get('meta', 'sbneu'), a = alt ? await open('sbneu', alt) : null; if (a && a.url === c.url) c.geheim = a.geheim; else await store('meta', [['sbneu', await seal('sbneu', c)]]);
    await rpc(c, 'vs_koppeln', { url: c.url }); const h = await sbHead(c); if (h && h.id !== V.id) throw err('Dort liegt schon ein anderer Tresor.');
    cfg = sbCfg(c); await saveCfg(); await sync(); if (!state.ok) throw err(state.text);
  },
  sbCode: () => cfg && cfg.typ === 'sb' ? sbCode(cfg) : null,
  async jetzt() { return rpc(cfg, 'vs_jetzt', {}); },
  async connect(repo, token) { token = token.trim(); const r = await checkRepo(cleanRepo(repo), token); if (r.vault && r.vault.id !== V.id) throw err('Dort liegt schon ein anderer Tresor. Nimm ein leeres Repo oder verbinde dieses Gerät beim ersten Start.');
    if (!r.vault) await api(`/repos/${r.repo}/contents/tresor.json`, { method: 'PUT', body: { message: 'Tresor angelegt', content: b64(enc.encode(headTxt(V))), ...(r.branch ? { branch: r.branch } : {}) } }, token);
    cfg = { repo: r.repo, branch: r.branch, token, last: null }; await saveCfg(); await sync(); if (!state.ok) throw err(state.text); },
  async disconnect() { cfg = null; await saveCfg(); say('Nur auf diesem Gerät'); },
  async password(old, neu) { goodPass(neu); const m = await unwrap(V.pass, old, V.id + '/pass'); V = { ...V, rev: V.rev + 1, pass: await wrap(m, neu, V.id + '/pass') }; m.fill(0); await store('meta', [['vault', V]]); if (cfg) { cfg.last = null; await sync(); } },
  backup() { save({ filename: 'vorstart-backup-' + Core.iso(new Date()) + '.vorstart', data: JSON.stringify({ vault: V, docs: Object.fromEntries([...recs].map(([n, r]) => [n, r.c])) }) }); },
  async importJson(j) { if (!j || !j.prof && !j.acts || j.beispiel) throw err('Das ist kein Vorstart-Export (oder nur Beispieldaten).'); const P = `data/users/${ME}/profile`; let n = 0; if (j.prof) { await queue(() => write(P, j.prof)); n++; } for (const k of ['acts', 'days', 'meals', 'favs', 'plan', 'gday']) for (const [id, d] of Object.entries(j[k] || {})) if (/^[\w.:-]{1,120}$/.test(id) && d && typeof d === 'object') { await queue(() => write(`${P}/${k}/${id}`, d)); n++; } return n; },
  async lock() { await store('meta', [['keys', undefined]]); location.reload(); },
  async wipe() { idb.close(); await new Promise(r => { const q = indexedDB.deleteDatabase('vorstart-tresor'); q.onsuccess = q.onerror = q.onblocked = r; }); location.reload(); },
};
setInterval(() => { if (cfg && K && !document.hidden) sync(); }, 15 * 60e3); addEventListener('online', () => sync()); document.addEventListener('visibilitychange', () => { if (cfg && K) sync(); });
(async () => {
  if (!window.isSecureContext || !sub) return gate('<p>Vorstart braucht eine sichere Verbindung (https), sonst kann der Browser nicht verschlüsseln.</p>', async () => {});
  try { await openDb(); V = await get('meta', 'vault'); if (!V) return SCREEN.start(); const k = await get('meta', 'keys'); if (k) { K = k; await load(); finish(); } else SCREEN.auf(); }
  catch (e) { gate('<p>Der Speicher dieses Browsers ist nicht verfügbar. Im privaten Modus funktioniert Vorstart nicht zuverlässig.</p>', async () => {}); }
})();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
}
