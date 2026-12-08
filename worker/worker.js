// Overload log reminders: a free Cloudflare Worker.
// Needs: a KV namespace bound as REM, and a Cron Trigger "* * * * *". No secrets to paste:
// the VAPID key pair is made on first use and kept in KV.
// Pushes carry no payload, so no message encryption is needed; the app's service worker shows the text.
const ORIGINS = ['https://kurtfeier.github.io', 'http://localhost:8765', 'http://127.0.0.1:8765'];
const SUBJ = 'https://kurtfeier.github.io/overload/';
const b64u = b => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const enc = s => new TextEncoder().encode(s);

async function vapid(env) {
  let v = await env.REM.get('vapid', 'json');
  if (!v) {
    const k = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    v = { priv: await crypto.subtle.exportKey('jwk', k.privateKey), pub: b64u(await crypto.subtle.exportKey('raw', k.publicKey)) };
    await env.REM.put('vapid', JSON.stringify(v));
  }
  return v;
}
async function jwt(v, aud) {
  const key = await crypto.subtle.importKey('jwk', v.priv, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const h = b64u(enc(JSON.stringify({ typ: 'JWT', alg: 'ES256' }))),
    p = b64u(enc(JSON.stringify({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: SUBJ })));
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc(h + '.' + p));
  return h + '.' + p + '.' + b64u(sig);
}
// local time "HH:MM", weekday 0-6 and date for a time zone
function local(tz, now) {
  const f = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit', hourCycle: 'h23' });
  const o = {}; f.formatToParts(now).forEach(x => o[x.type] = x.value);
  return { hm: o.hour + ':' + o.minute, wd: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(o.weekday), date: `${o.year}-${o.month}-${o.day}` };
}
const idOf = async ep => b64u(await crypto.subtle.digest('SHA-256', enc(ep))).slice(0, 22);
const cors = req => { const o = req.headers.get('Origin'); return { 'Access-Control-Allow-Origin': ORIGINS.includes(o) ? o : ORIGINS[0], 'Access-Control-Allow-Methods': 'GET,POST,OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type', 'Vary': 'Origin' } };
const json = (req, x, s = 200) => new Response(JSON.stringify(x), { status: s, headers: { 'Content-Type': 'application/json', ...cors(req) } });

export default {
  async fetch(req, env) {
    if (req.method === 'OPTIONS') return new Response(null, { headers: cors(req) });
    const u = new URL(req.url);
    if (u.pathname === '/key') return json(req, { key: (await vapid(env)).pub });
    if (req.method !== 'POST') return json(req, { ok: true, what: 'Overload log reminders' });
    let b; try { b = await req.json() } catch (e) { return json(req, { error: 'bad json' }, 400) }
    const ep = b && b.sub && b.sub.endpoint;
    if (typeof ep !== 'string' || !/^https:\/\//.test(ep) || ep.length > 1000) return json(req, { error: 'no subscription' }, 400);
    const id = await idOf(ep), all = (await env.REM.get('subs', 'json')) || {};
    if (u.pathname === '/off') { delete all[id]; await env.REM.put('subs', JSON.stringify(all)); return json(req, { ok: true }) }
    if (u.pathname === '/done') { if (all[id]) { all[id].done = String(b.date || '').slice(0, 10); await env.REM.put('subs', JSON.stringify(all)) } return json(req, { ok: true }) }
    if (u.pathname === '/test') {
      const v = await vapid(env), aud = new URL(ep).origin;
      try {
        const r = await fetch(ep, { method: 'POST', headers: { TTL: '600', Urgency: 'high', Authorization: `vapid t=${await jwt(v, aud)}, k=${v.pub}`, 'Content-Length': '0' } });
        return json(req, { ok: r.ok, status: r.status });
      } catch (e) { return json(req, { ok: false }) }
    }
    if (u.pathname === '/on') {
      const t = String(b.time || ''), tz = String(b.tz || 'UTC');
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(t)) return json(req, { error: 'bad time' }, 400);
      try { local(tz, new Date()) } catch (e) { return json(req, { error: 'bad time zone' }, 400) }
      const days = Array.isArray(b.days) ? b.days.filter(d => Number.isInteger(d) && d >= 0 && d < 7) : [0, 1, 2, 3, 4, 5, 6];
      if (Object.keys(all).length >= 500 && !all[id]) return json(req, { error: 'full' }, 503);
      // start: 'today' = rings later today (even on a rest day or after a finished workout); 'tomorrow' = skip today, ring tomorrow even on a rest day; 'next' = skip today, then training days; 'plan' = training days from today on; none = keep as it was
      const prev = all[id] || {}, st = b.start, L = local(tz, new Date());
      all[id] = { ep, time: t, tz, days,
        done: st === 'today' || st === 'plan' ? '' : st === 'tomorrow' || st === 'next' ? L.date : (prev.done || ''),
        today: st === 'today' ? L.date : st === 'tomorrow' ? new Date(Date.parse(L.date + 'T12:00:00Z') + 864e5).toISOString().slice(0, 10) : st === 'next' || st === 'plan' ? '' : (prev.today || '') };
      await env.REM.put('subs', JSON.stringify(all));
      return json(req, { ok: true });
    }
    return json(req, { error: 'not found' }, 404);
  },
  async scheduled(ev, env, ctx) {
    const all = (await env.REM.get('subs', 'json')) || {}, now = new Date(ev.scheduledTime || Date.now());
    const due = Object.entries(all).filter(([, s]) => { const l = local(s.tz, now); return l.hm === s.time && (s.days.includes(l.wd) || s.today === l.date) && s.done !== l.date });
    if (!due.length) return;
    const v = await vapid(env), tok = {}; let gone = false;
    for (const [id, s] of due) {
      const aud = new URL(s.ep).origin;
      tok[aud] = tok[aud] || await jwt(v, aud);
      try {
        const r = await fetch(s.ep, { method: 'POST', headers: { TTL: '3600', Urgency: 'high', Authorization: `vapid t=${tok[aud]}, k=${v.pub}`, 'Content-Length': '0' } });
        if (r.status === 404 || r.status === 410) { delete all[id]; gone = true }
      } catch (e) { /* one bad endpoint must not stop the others */ }
    }
    if (gone) await env.REM.put('subs', JSON.stringify(all));
  }
};
