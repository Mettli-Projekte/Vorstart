/* Vorübergehend: Lässt Intervals.icu Anfragen aus dem Browser zu? Mit absichtlich ungültigem Schlüssel, es wird nichts geändert. */
(async () => {
  const o = document.getElementById('o'), key = 'ungueltig-nur-test', z = []; const s = t => { z.push(t); o.textContent = z.join('\n'); };
  await Uhr.status(key).then(() => s('GET status: angenommen?'), e => s('GET status: ' + e.code + ' | ' + e.message));
  for (const [m, w, b] of [['GET', '/events?oldest=2027-01-01&newest=2027-01-02', null], ['POST', '/events/bulk?upsert=true', []], ['PUT', '/events/bulk-delete', []]])
    await fetch('https://intervals.icu/api/v1/athlete/0' + w, { method: m, credentials: 'omit', headers: { Authorization: 'Basic ' + btoa('API_KEY:' + key), ...(b ? { 'Content-Type': 'application/json' } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(r => s(m + ' ' + w + ': Antwort lesbar, Status ' + r.status), e => s(m + ' ' + w + ': BLOCKIERT ' + e.message));
  s('fertig');
})();
