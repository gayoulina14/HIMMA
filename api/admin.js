// Actions réservées à la propriétaire de Himma (liste et suppression de comptes).
const SB_URL = 'https://ayrcmidqsymdywpencya.supabase.co';
const SB_ANON = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImF5cmNtaWRxc3ltZHl3cGVuY3lhIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTU4NzU4MDcsImV4cCI6MjExMTQ1MTgwN30.F7yCTSODbX1J7OLL1jHNy8bIG9MMbI3dJ2j3HphoPYQ';
const OWNER_EMAIL = 'gayoulina14@gmail.com';

function secretKey() {
  let raw = '';
  for (const [k, v] of Object.entries(process.env)) if (/supabase/i.test(k) && /(secret|service)/i.test(k) && v) { raw = String(v); break; }
  const m = raw.match(/sb_secret_[A-Za-z0-9_\-]+|eyJ[A-Za-z0-9_\-]+\.[A-Za-z0-9_\-]+\.[A-Za-z0-9_\-]+/);
  return m ? m[0] : '';
}
async function call(sk, url, opt = {}) {
  const h = { apikey: sk, 'content-type': 'application/json' };
  if (sk.startsWith('eyJ')) h.Authorization = 'Bearer ' + sk;
  const r = await fetch(SB_URL + url, { ...opt, headers: { ...h, ...(opt.headers || {}) } });
  const t = await r.text();
  if (!r.ok && r.status !== 404) throw new Error(url.split('?')[0] + ' ' + r.status + ' ' + t.slice(0, 150));
  try { return t ? JSON.parse(t) : null; } catch (e) { return null; }
}
const enc = encodeURIComponent;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'method' });
  const sk = secretKey();
  if (!sk) return res.status(500).json({ error: 'no_key' });

  const who = await fetch(SB_URL + '/auth/v1/user', { headers: { Authorization: req.headers.authorization || '', apikey: SB_ANON } }).catch(() => null);
  if (!who || !who.ok) return res.status(401).json({ error: 'not_granted' });
  const me = await who.json();
  let b0 = req.body || {};
  if (typeof b0 === 'string') { try { b0 = JSON.parse(b0); } catch (e) { b0 = {}; } }
  // amis en commun + suggestions (calculés ici pour ne jamais exposer la liste d'amis des autres)
  if (b0.action === 'social') {
    try {
      const rows = (await call(sk, '/rest/v1/docs?select=path,data&coll=eq.fr&data->>status=eq.ok')) || [];
      const F = {};
      rows.forEach(r => { const [a, c] = r.path.slice(3).split('_'); if (!a || !c) return; (F[a] = F[a] || new Set()).add(c); (F[c] = F[c] || new Set()).add(a); });
      const mine = F[me.id] || new Set();
      const mutual = {};
      (Array.isArray(b0.targets) ? b0.targets : []).slice(0, 60).forEach(t => { const T = F[String(t)] || new Set(); mutual[t] = [...T].filter(x => mine.has(x)); });
      const cnt = {};
      mine.forEach(f => (F[f] || new Set()).forEach(x => { if (x !== me.id && !mine.has(x)) cnt[x] = (cnt[x] || 0) + 1; }));
      const suggest = Object.entries(cnt).sort((a, c) => c[1] - a[1]).slice(0, 20).map(([u, n]) => ({ uid: u, n }));
      return res.json({ mutual, suggest });
    } catch (e) { return res.status(500).json({ error: 'server' }); }
  }
  // tout le monde peut signaler un bug / poser une question
  if (b0.action === 'report') {
    try {
      const txt = String(b0.text || '').trim().slice(0, 3000);
      if (!txt) return res.status(400).json({ error: 'empty' });
      const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
      await call(sk, '/rest/v1/docs', { method: 'POST', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ path: 'bugs/' + id, coll: 'bugs', data: { uid: me.id, email: me.email, user: String(b0.user || '').slice(0, 40), kind: b0.kind === 'idea' ? 'idea' : 'bug', text: txt, page: String(b0.page || '').slice(0, 40), ua: String(req.headers['user-agent'] || '').slice(0, 160), t: Date.now() }, updated_at: new Date().toISOString() }) });
      return res.json({ ok: true });
    } catch (e) { return res.status(500).json({ error: 'server' }); }
  }
  if (String(me.email || '').toLowerCase() !== OWNER_EMAIL) return res.status(403).json({ error: 'owner_only' });

  let b = req.body || {};
  if (typeof b === 'string') { try { b = JSON.parse(b); } catch (e) { b = {}; } }

  try {
    if (b.action === 'list') {
      const d = await call(sk, '/auth/v1/admin/users?per_page=1000');
      const users = ((d && d.users) || []).map(u => ({ id: u.id, email: u.email, created: u.created_at, last: u.last_sign_in_at, confirmed: !!u.email_confirmed_at }));
      return res.json({ users });
    }

    if (b.action === 'bugs') {
      const L = (await call(sk, '/rest/v1/docs?select=path,data&coll=eq.bugs&order=updated_at.desc&limit=200')) || [];
      return res.json({ bugs: L.map(r => ({ id: r.path.split('/')[1], ...r.data })) });
    }
    if (b.action === 'bugdel') {
      const id = String(b.id || '').replace(/[^a-z0-9]/gi, '');
      if (id) await call(sk, '/rest/v1/docs?path=eq.' + enc('bugs/' + id), { method: 'DELETE' });
      return res.json({ ok: true });
    }
    if (b.action === 'delete') {
      const u = String(b.uid || '');
      if (!UUID.test(u)) return res.status(400).json({ error: 'bad' });
      if (u === me.id) return res.status(400).json({ error: 'self' });

      // 1. ses données dans l'app
      const pub = await call(sk, '/rest/v1/docs?select=data&path=eq.' + enc('pub/' + u));
      const uname = pub && pub[0] && pub[0].data && pub[0].data.username;
      const del = q => call(sk, '/rest/v1/docs?' + q, { method: 'DELETE' });
      const paths = ['pub/' + u, 'ex/' + u, 'pres/' + u];
      if (b.files) paths.push('gfu/' + u);
      if (uname) paths.push('usernames/' + uname);
      await del('path=in.(' + enc(paths.map(p => '"' + p + '"').join(',')) + ')');
      for (const pat of ['data/users/' + u + '/*', 'st/' + u + '/*', 'sr/' + u + '/*', 'sr/*_' + u, 'fr/*' + u + '*', 'dm/*' + u + '*'])
        await del('path=like.' + enc(pat));
      await del('coll=eq.posts&data->>uid=eq.' + enc(u));

      // 2. on le retire des groupes
      const groups = (await call(sk, '/rest/v1/docs?select=path,data&coll=eq.groups')) || [];
      for (const g of groups) {
        const m = (g.data && g.data.members) || [];
        if (m.some(x => x.uid === u)) {
          await call(sk, '/rest/v1/docs?path=eq.' + enc(g.path), { method: 'PATCH', body: JSON.stringify({ data: { ...g.data, members: m.filter(x => x.uid !== u) }, updated_at: new Date().toISOString() }) });
        }
      }

      // 3. ses fichiers (seulement si demandé : sinon ses fichiers partagés restent pour les autres)
      if (!b.files) { await call(sk, '/auth/v1/admin/users/' + u, { method: 'DELETE' }); return res.json({ ok: true, files: 0 }); }
      const files = (await call(sk, '/storage/v1/object/list/files', { method: 'POST', body: JSON.stringify({ prefix: u + '/', limit: 1000 }) })) || [];
      const names = files.filter(f => f && f.name).map(f => u + '/' + f.name);
      if (names.length) await call(sk, '/storage/v1/object/files', { method: 'DELETE', body: JSON.stringify({ prefixes: names }) });

      // 4. le compte lui-même
      await call(sk, '/auth/v1/admin/users/' + u, { method: 'DELETE' });
      return res.json({ ok: true, files: names.length });
    }

    return res.status(400).json({ error: 'action' });
  } catch (e) {
    return res.status(500).json({ error: 'server', detail: String(e.message || e).slice(0, 200) });
  }
};
