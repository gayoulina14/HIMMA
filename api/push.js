// Notifications de Himma (sur le téléphone, même app fermée).
// GET  /api/push            -> clé publique pour s'abonner
// POST /api/push {kind,...} -> envoie la notif aux bonnes personnes (amis, classe…)
// Besoin d'une seule variable dans Vercel : la clé secrète Supabase (SUPABASE_SECRET_KEY).
const crypto = require('crypto');
const webpush = require('web-push');

const SB_URL = 'https://ayrcmidqsymdywpencya.supabase.co';
const SB_ANON = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImF5cmNtaWRxc3ltZHl3cGVuY3lhIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTU4NzU4MDcsImV4cCI6MjExMTQ1MTgwN30.F7yCTSODbX1J7OLL1jHNy8bIG9MMbI3dJ2j3HphoPYQ';
const b64u = b => Buffer.from(b).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

function secretKey() {
  let raw = '';
  for (const [k, v] of Object.entries(process.env)) if (/supabase/i.test(k) && /(secret|service)/i.test(k) && v) { raw = String(v); break; }
  const m = raw.match(/sb_secret_[A-Za-z0-9_\-]+|eyJ[A-Za-z0-9_\-]+\.[A-Za-z0-9_\-]+\.[A-Za-z0-9_\-]+/);
  return m ? m[0] : '';
}
// clés de notification calculées à partir de la clé secrète (rien d'autre à configurer)
function vapid(sk) {
  const priv = crypto.createHmac('sha256', sk).update('himma-vapid-v1').digest();
  const e = crypto.createECDH('prime256v1'); e.setPrivateKey(priv);
  return { publicKey: b64u(e.getPublicKey()), privateKey: b64u(priv) };
}

async function rest(sk, q, opt = {}) {
  const h = { apikey: sk, 'content-type': 'application/json' };
  if (sk.startsWith('eyJ')) h.Authorization = 'Bearer ' + sk;
  const r = await fetch(SB_URL + '/rest/v1/' + q, { ...opt, headers: { ...h, ...(opt.headers || {}) } });
  if (!r.ok) throw new Error('db ' + r.status + ' ' + (await r.text()).slice(0, 200));
  const t = await r.text(); return t ? JSON.parse(t) : null;
}
const enc = encodeURIComponent;
const getDoc = async (sk, path) => { const r = await rest(sk, 'docs?select=data&path=eq.' + enc(path)); return r && r[0] ? r[0].data : null; };
const putDoc = (sk, path, data) => rest(sk, 'docs', {
  method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
  body: JSON.stringify({ path, coll: path.split('/').slice(0, -1).join('/'), data, updated_at: new Date().toISOString() })
});
async function friendsOf(sk, u) {
  const L = await rest(sk, 'docs?select=path,data&coll=eq.fr&path=like.' + enc('*' + u + '*'));
  return (L || []).filter(r => r.data && r.data.status === 'ok').map(r => r.path.slice(3).split('_').find(x => x !== u)).filter(Boolean);
}
// première fois seulement (évite d'envoyer deux fois la même notif)
async function firstTime(sk, key) {
  const p = 'pushsent/' + crypto.createHash('sha1').update(key).digest('hex');
  if (await getDoc(sk, p)) return false;
  await putDoc(sk, p, { t: Date.now() }); return true;
}
function isExam(e) {
  if (!e || e.src === 'alt') return false;
  if (e.type === 'exam') return true;
  if (e.src === 'edt' || String(e.type || '').startsWith('c_')) return false;
  return /(examen|\bexam\b|partiel|parcial|\bfinals?\b|contr[ôo]le|valuaci[óo]n final|valuation finale|\becoe\b|\becos\b)/i.test(String(e.title || ''));
}
const short = (s, n) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
const dmy = d => { const m = String(d || '').match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? m[3] + '/' + m[2] : ''; };
const recent = t => typeof t === 'number' && Date.now() - t < 15 * 60 * 1000;

async function sendTo(sk, keys, uids, pref, payload, muteKey) {
  uids = [...new Set(uids)].filter(Boolean).slice(0, 500);
  if (!uids.length) return 0;
  const colls = uids.map(u => '"data/users/' + u + '/push"').join(',');
  const rows = (await rest(sk, 'docs?select=path,coll,data&coll=in.(' + enc(colls) + ')')) || [];
  const prefs = {};
  rows.filter(r => r.path.endsWith('/prefs')).forEach(r => { prefs[r.coll] = r.data || {}; });
  const subs = rows.filter(r => !r.path.endsWith('/prefs') && r.data && r.data.sub && r.data.sub.endpoint)
    .filter(r => !pref || (prefs[r.coll] || {})[pref] !== false)
    .filter(r => !muteKey || !(((prefs[r.coll] || {}).mute) || []).includes(muteKey));
  webpush.setVapidDetails('mailto:gayoulina14@gmail.com', keys.publicKey, keys.privateKey);
  let n = 0;
  await Promise.all(subs.map(async r => {
    try { await webpush.sendNotification(r.data.sub, JSON.stringify(payload), { TTL: 86400, urgency: 'normal' }); n++; }
    catch (e) {
      if (e.statusCode === 404 || e.statusCode === 410) { // abonnement expiré
        await rest(sk, 'docs?path=eq.' + enc(r.path), { method: 'DELETE' }).catch(() => {});
      }
    }
  }));
  return n;
}

module.exports = async (req, res) => {
  const sk = secretKey();
  if (!sk) return res.status(500).json({ error: 'no_key' });
  const keys = vapid(sk);
  if (req.method === 'GET') return res.status(200).json({ key: keys.publicKey });
  if (req.method !== 'POST') return res.status(405).json({ error: 'method' });

  // Real de révision : appelé toutes les 5 minutes par Supabase (pg_cron)
  {
    let b0 = req.body || {};
    if (typeof b0 === 'string') { try { b0 = JSON.parse(b0); } catch (e) { b0 = {}; } }
    if (b0.kind === 'realtick') {
      try {
        const f = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(new Date());
        const g = t => (f.find(x => x.type === t) || {}).value;
        const d = g('year') + '-' + g('month') + '-' + g('day'), N = (+g('hour') % 24) * 60 + (+g('minute'));
        let x = 0; const sd = 'himma-real-' + d; for (let i = 0; i < sd.length; i++) x = (x * 31 + sd.charCodeAt(i)) | 0; x >>>= 0;
        const M = 600 + (x % 144) * 5;
        if (N < M || N > M + 20) return res.json({ wait: true });
        if (!(await firstTime(sk, 'real-' + d))) return res.json({ sent: 0 });
        const rows = (await rest(sk, 'docs?select=coll&coll=like.' + enc('data/users/*/push'))) || [];
        const uids = [...new Set(rows.map(r => r.coll.split('/')[2]))];
        const sent = await sendTo(sk, keys, uids, 'real', { title: 'Himma', body: '📸 C’est l’heure du Real ! Tu as 2 minutes pour montrer où tu révises', url: '/#real', tag: 'real', icon: '/icons/icon-192.png' });
        return res.json({ sent });
      } catch (e) { return res.status(500).json({ error: 'server' }); }
    }
  }

  const who = await fetch(SB_URL + '/auth/v1/user', { headers: { Authorization: req.headers.authorization || '', apikey: SB_ANON } }).catch(() => null);
  if (!who || !who.ok) return res.status(401).json({ error: 'not_granted' });
  const me = (await who.json()).id;

  let b = req.body || {};
  if (typeof b === 'string') { try { b = JSON.parse(b); } catch (e) { b = {}; } }
  const path = String(b.path || '');

  try {
    const pub = (await getDoc(sk, 'pub/' + me)) || {};
    const name = pub.first || (pub.username ? '@' + pub.username : 'Quelqu’un');
    const icon = '/icons/icon-192.png';
    let sent = 0;

    if (b.kind === 'test') {
      sent = await sendTo(sk, keys, [me], null, { title: 'Himma', body: '🔔 Les notifications fonctionnent !', url: '/', tag: 'test', icon });
    }
    else if (b.kind === 'story') {
      const m = path.match(/^st\/([^/]+)\/([^/]+)$/);
      if (!m || m[1] !== me) return res.status(400).json({ error: 'bad' });
      const d = await getDoc(sk, path);
      if (!d || !recent(d.t) || !(await firstTime(sk, path))) return res.json({ sent: 0 });
      sent = await sendTo(sk, keys, await friendsOf(sk, me), 'story', { title: 'Himma', body: '📸 ' + name + ' a publié une story', url: '/#st=' + me, tag: 'st-' + me, icon });
    }
    else if (b.kind === 'post') {
      const m = path.match(/^posts\/([^/]+)$/);
      const d = m && await getDoc(sk, path);
      if (!d || d.uid !== me || d.vis === 'private' || !recent(d.t) || !(await firstTime(sk, path))) return res.json({ sent: 0 });
      sent = await sendTo(sk, keys, await friendsOf(sk, me), 'post', { title: 'Himma', body: '📝 ' + name + ' a publié dans le fil' + (d.text ? ' : ' + short(d.text, 110) : d.img ? ' (photo)' : ''), url: '/#feed', tag: 'post', icon });
    }
    else if (b.kind === 'dm' && /^gc\//.test(path)) {
      const m = path.match(/^gc\/([^/]+)\/msgs\/([^/]+)$/);
      const meta = m && await getDoc(sk, 'gc/' + m[1] + '/meta');
      if (!meta || !(meta.members || []).includes(me)) return res.status(400).json({ error: 'bad' });
      const d = await getDoc(sk, path);
      if (!d || d.u !== me || !recent(d.t) || !(await firstTime(sk, path))) return res.json({ sent: 0 });
      const body = d.text ? short(d.text, 130) : d.file ? (d.file.img ? '📷 Photo' : '📎 ' + short(d.file.name, 60)) : d.voice ? '🎤 Message vocal' : d.sticker ? String(d.sticker).slice(0, 8) : 'Nouveau message';
      sent = await sendTo(sk, keys, (meta.members || []).filter(u => u !== me), 'dm', { title: 'Himma', body: '💬 ' + name + ' dans ' + short(meta.name, 30) + ' : ' + body, url: '/#dm=g:' + m[1], tag: 'gc-' + m[1], icon }, 'gc/' + m[1]);
    }
    else if (b.kind === 'dm') {
      const m = path.match(/^dm\/([^/]+)\/msgs\/([^/]+)$/);
      const pair = m ? m[1].split('_') : [];
      if (pair.length !== 2 || !pair.includes(me)) return res.status(400).json({ error: 'bad' });
      const d = await getDoc(sk, path);
      if (!d || d.u !== me || !recent(d.t) || !(await firstTime(sk, path))) return res.json({ sent: 0 });
      const other = pair.find(x => x !== me);
      const body = d.text ? short(d.text, 140) : d.file ? (d.file.img ? '📷 Photo' : '📎 ' + short(d.file.name, 60)) : d.sticker ? String(d.sticker).slice(0, 8) : d.voice ? '🎤 Message vocal' : 'Nouveau message';
      sent = await sendTo(sk, keys, [other], 'dm', { title: 'Himma', body: d.story ? '💬 ' + name + ' a répondu à ta story : ' + body : d.noteRef ? '💬 ' + name + ' a répondu à ta note : ' + body : '💬 ' + name + ' : ' + body, url: '/#dm=' + me, tag: 'dm-' + me, icon }, 'dm/' + m[1]);
    }
    else if (b.kind === 'realreact') {
      const m = path.match(/^sr\/([^/]+)\/(real-\d{4}-\d{2}-\d{2})_([^/]+)$/);
      if (!m || m[3] !== me) return res.status(400).json({ error: 'bad' });
      const d = await getDoc(sk, path);
      if (!d || d.viewer !== me || !d.react || !(await firstTime(sk, path + '|' + d.react))) return res.json({ sent: 0 });
      sent = await sendTo(sk, keys, [m[1]], 'real', { title: 'Himma', body: d.react + ' ' + name + ' a réagi à ton Real', url: '/#real', tag: 'rr-' + me, icon });
    }
    else if (b.kind === 'mention') {
      const m = path.match(/^groups\/([^/]+)\/msgs\/([^/]+)$/);
      const d = m && await getDoc(sk, path);
      if (!d || d.u !== me || !recent(d.t) || !(await firstTime(sk, path))) return res.json({ sent: 0 });
      const g = await getDoc(sk, 'groups/' + m[1]);
      if (!g || !(g.members || []).some(x => x.uid === me)) return res.status(400).json({ error: 'bad' });
      const names = new Set((String(d.text || '').match(/@([a-z0-9._]{3,24})/gi) || []).map(x => x.slice(1).toLowerCase()));
      const to = (g.members || []).filter(x => x.uid !== me && names.has(String(x.username || '').toLowerCase())).map(x => x.uid);
      sent = await sendTo(sk, keys, to, 'mention', { title: 'Himma', body: '💬 ' + name + ' t’a mentionné dans ' + (g.name || 'ta classe') + ' : ' + short(d.text, 110), url: '/#gc=' + m[1], tag: 'men-' + m[1], icon });
    }
    else if (b.kind === 'exam') {
      const gid = String(b.gid || '');
      const ids = (Array.isArray(b.ids) ? b.ids : []).map(String).slice(0, 60);
      const g = gid && await getDoc(sk, 'groups/' + gid);
      if (!g || !(g.members || []).some(x => x.uid === me)) return res.status(400).json({ error: 'bad' });
      const evs = [];
      for (const e of (g.events || [])) if (ids.includes(String(e.id)) && isExam(e) && await firstTime(sk, 'ex/' + gid + '/' + e.id)) evs.push(e);
      if (!evs.length) return res.json({ sent: 0 });
      const gname = g.name || gid;
      const body = evs.length === 1 ? short(evs[0].title, 80) + (dmy(evs[0].date) ? ' · ' + dmy(evs[0].date) : '')
        : evs.slice(0, 3).map(e => short(e.title, 30) + (dmy(e.date) ? ' (' + dmy(e.date) + ')' : '')).join(', ') + (evs.length > 3 ? '…' : '');
      const title = 'Himma';
      let to = (g.members || []).map(x => x.uid).filter(u => u !== me);
      // élèves « plusieurs classes » : seulement les examens de leurs matières dans cette classe
      try {
        const ck = c => String(c || '').toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Z0-9]/g, '');
        const pr = (await rest(sk, 'docs?select=path,profile:data->profile&path=in.(' + enc(to.map(u => '"data/users/' + u + '/main"').join(',')) + ')')) || [];
        const P = {}; pr.forEach(r => { P[r.path.split('/')[2]] = r.profile || {}; });
        to = to.filter(u => {
          const p = P[u]; if (!p || !p.multi || !p.multi.mats) return true;
          const mine = [...(p.multi.mats[1] || []), ...(p.multi.mats[2] || [])].filter(o => ck(o.c) === ck(g.cls));
          return evs.some(e => !e.m || mine.some(o => o.m === e.m));
        });
      } catch (e) {}
      sent = await sendTo(sk, keys, to, 'exam', { title, body: '📌 ' + (evs.length === 1 ? 'Nouvel examen' : evs.length + ' nouveaux examens') + ' en ' + gname + ' : ' + body, url: '/#g=' + gid, tag: 'ex-' + gid, icon });
    }
    else return res.status(400).json({ error: 'kind' });

    return res.status(200).json({ sent });
  } catch (e) {
    return res.status(500).json({ error: 'server', detail: String(e.message || e).slice(0, 200) });
  }
};
