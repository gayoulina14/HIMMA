/* Himma hors de Claude : connexion, données et fichiers via Supabase.
   Ce fichier remplace les fonctions de Claude (claude.use("db"), "assets", "user"…)
   pour que le code de l'app reste le même. */
(function () {
  const SB_URL = 'https://ayrcmidqsymdywpencya.supabase.co';
  const SB_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImF5cmNtaWRxc3ltZHl3cGVuY3lhIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTU4NzU4MDcsImV4cCI6MjExMTQ1MTgwN30.F7yCTSODbX1J7OLL1jHNy8bIG9MMbI3dJ2j3HphoPYQ';
  const OWNER_EMAIL = 'gayoulina14@gmail.com';

  const sb = window.supabase.createClient(SB_URL, SB_KEY);
  window.HIMMA_SB = sb;
  window.HIMMA_OWNER_UID = null;

  let me = null, readyRes;
  const ready = new Promise(r => (readyRes = r));

  /* ---------- données (imite l'API doc/collection de l'app) ---------- */
  const parent = p => p.split('/').slice(0, -1).join('/');
  const rid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
  const clone = o => (o == null ? o : JSON.parse(JSON.stringify(o)));
  const fail = e => {
    const x = new Error((e && e.message) || 'erreur');
    x.code = /row-level|permission|denied|policy|violat/i.test(x.message) ? 'permission-denied' : (e && e.code) || 'erreur';
    return x;
  };
  const snap = (path, data) => ({ id: path.split('/').pop(), exists: data != null, data: () => clone(data), ref: docRef(path) });

  const listeners = new Set();
  function notify(paths) { listeners.forEach(l => { if (paths.some(p => l.match(p))) l.run(); }); }

  async function getDoc(path) {
    const { data, error } = await sb.from('docs').select('data').eq('path', path).maybeSingle();
    if (error) throw fail(error);
    return data ? data.data : null;
  }
  async function setDoc(path, val) {
    const { error } = await sb.from('docs').upsert({ path, coll: parent(path), data: val || {}, updated_at: new Date().toISOString() });
    if (error) throw fail(error);
    notify([path]);
  }

  function docRef(path) {
    return {
      id: path.split('/').pop(), path,
      get: async () => snap(path, await getDoc(path)),
      set: v => setDoc(path, clone(v)),
      update: async v => {
        const cur = await getDoc(path);
        if (cur == null) { const x = new Error('introuvable'); x.code = 'not-found'; throw x; }
        await setDoc(path, { ...cur, ...clone(v) });
      },
      delete: async () => {
        const { error } = await sb.from('docs').delete().eq('path', path);
        if (error) throw fail(error);
        notify([path]);
      },
      onSnapshot(cb, ecb) {
        const l = { match: p => p === path, run: async () => { try { cb(snap(path, await getDoc(path))); } catch (e) { ecb && ecb(e); } } };
        listeners.add(l); l.run();
        return () => listeners.delete(l);
      }
    };
  }

  function query(coll, filters = [], order = null, lim = null) {
    const run = async () => {
      const { data, error } = await sb.from('docs').select('path,data').eq('coll', coll).limit(10000);
      if (error) throw fail(error);
      let L = data.map(r => ({ path: r.path, d: r.data || {} }));
      filters.forEach(([f, op, v]) => {
        L = L.filter(r => {
          const x = r.d[f];
          if (op === '==') return x === v;
          if (x == null) return false;
          if (op === '>=') return String(x) >= String(v);
          if (op === '<=') return String(x) <= String(v);
          if (op === '>') return x > v;
          if (op === '<') return x < v;
          return true;
        });
      });
      if (order) {
        const [f, dir] = order;
        L.sort((a, b) => { const x = a.d[f], y = b.d[f]; const c = x < y ? -1 : x > y ? 1 : 0; return dir === 'desc' ? -c : c; });
      }
      if (lim) L = L.slice(0, lim);
      return { docs: L.map(r => snap(r.path, r.d)), size: L.length, empty: !L.length };
    };
    return {
      where: (f, op, v) => query(coll, filters.concat([[f, op, v]]), order, lim),
      orderBy: (f, dir) => query(coll, filters, [f, dir || 'asc'], lim),
      limit: n => query(coll, filters, order, n),
      get: run,
      add: async v => { const p = coll + '/' + rid(); await setDoc(p, clone(v)); return docRef(p); },
      doc: id => docRef(coll + '/' + (id || rid())),
      onSnapshot(cb, ecb) {
        const l = { match: p => parent(p) === coll, run: async () => { try { cb(await run()); } catch (e) { ecb && ecb(e); } } };
        listeners.add(l); l.run();
        return () => listeners.delete(l);
      }
    };
  }

  const db = { doc: docRef, collection: c => query(c) };

  /* mises à jour en direct + filet de sécurité toutes les 30 s */
  const pend = new Set(); let tmr = 0, live = false;
  function bump(p) { pend.add(p); clearTimeout(tmr); tmr = setTimeout(() => { const a = [...pend]; pend.clear(); notify(a); }, 250); }
  function startRealtime() {
    sb.channel('himma-docs')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'docs' }, pl => {
        const p = (pl.new && pl.new.path) || (pl.old && pl.old.path);
        if (p) bump(p);
      })
      .subscribe(st => { live = st === 'SUBSCRIBED'; });
    /* filet de sécurité : toutes les 30 s si le direct est coupé, sinon toutes les 2 min */
    let last = Date.now();
    const refresh = () => { last = Date.now(); listeners.forEach(l => l.run()); };
    setInterval(() => { if (!document.hidden && Date.now() - last >= (live ? 120000 : 30000) - 500) refresh(); }, 30000);
    /* retour sur l'appli après une pause : on remet tout à jour tout de suite */
    let hid = 0;
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) { hid = Date.now(); return; }
      if (hid && Date.now() - hid > 15000) refresh();
    });
    window.addEventListener('online', () => refresh());
  }

  /* ---------- fichiers ---------- */
  const assets = {
    async upload(blob, opts) {
      if (!me) { const e = new Error('non connecté'); e.code = 'upstream_auth'; throw e; }
      if (!blob || !blob.size) { const e = new Error('fichier vide'); e.code = 'invalid_request'; throw e; }
      if (blob.size > 50 * 1024 * 1024) { const e = new Error('trop lourd'); e.code = 'too_large'; throw e; }
      const ext = ((blob.name || '').match(/\.([a-z0-9]{1,8})$/i) || [])[1];
      const id = me.id + '/' + rid() + (ext ? '.' + ext.toLowerCase() : '');
      const type = (opts && opts.type) || blob.type || 'application/octet-stream';
      const { error } = await sb.storage.from('files').upload(id, blob, { contentType: type, upsert: false });
      if (error) { const e = new Error(error.message); e.code = /size|large|exceed/i.test(error.message) ? 'too_large' : 'upstream_error'; throw e; }
      return { id, url: '/_blob/' + id, sizeBytes: blob.size, contentType: type };
    },
    async delete(ref) {
      const id = String(ref || '').replace(/^\/_blob\//, '');
      if (!id) return { deleted: false };
      const { data, error } = await sb.storage.from('files').remove([id]);
      if (error) { const e = new Error(error.message); e.code = 'not_uploader'; throw e; }
      return { deleted: !!(data && data.length) };
    },
    async list() { return { assets: [], usage: { files: 0, bytes: 0, maxFiles: 0, maxBytes: 0 } }; }
  };

  const downloads = {
    async save({ filename, data }) {
      const u = URL.createObjectURL(data), a = document.createElement('a');
      a.href = u; a.download = filename || 'document';
      document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(u), 60000);
    }
  };


  /* ---------- assistant IA (via /api/ai sur Vercel) ---------- */
  async function toB64Jpeg(b) {
    const url = URL.createObjectURL(b);
    try {
      const img = await new Promise((ok, ko) => { const i = new Image(); i.onload = () => ok(i); i.onerror = ko; i.src = url; });
      const k = Math.min(1, 1900 / Math.max(img.width, img.height)), c = document.createElement('canvas');
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(img, 0, 0, c.width, c.height);
      return c.toDataURL('image/jpeg', 0.72).split(',')[1];
    } finally { URL.revokeObjectURL(url); }
  }
  async function callAI(prompt, opts, json) {
    const { data } = await sb.auth.getSession();
    const tok = data.session && data.session.access_token;
    const imgs = await Promise.all(((opts && opts.images) || []).slice(0, 10).map(toB64Jpeg));
    const r = await fetch('/api/ai', { method: 'POST', headers: { 'content-type': 'application/json', Authorization: 'Bearer ' + tok }, body: JSON.stringify({ prompt, images: imgs, json: !!json }) }).catch(() => null);
    if (!r) { const e = new Error('réseau'); e.code = 'upstream_error'; throw e; }
    const d = await r.json().catch(() => ({}));
    if (!r.ok) {
      const M = { no_key: 'IA pas encore configurée', bad_key: 'clé IA invalide', no_credit: 'plus de crédit IA', rate_limited: 'rate_limited', not_granted: 'not_granted' };
      const e = new Error(d.detail || d.error || 'erreur'); e.code = M[d.error] || ('IA indisponible · ' + r.status + ' · ' + String(d.detail || d.error || '').slice(0, 90)); throw e;
    }
    return d.text || '';
  }
  const sample = async (prompt, opts) => { const t = await callAI(prompt, opts, false); if (opts && opts.onText) { try { opts.onText({ text: t }); } catch (e) {} } return { text: t }; };
  sample.json = async (prompt, opts) => {
    const t = await callAI(prompt, opts, true), m = t.match(/\{[\s\S]*\}/);
    try { return JSON.parse(m ? m[0] : t); } catch (e) { const x = new Error('json'); x.code = 'invalid_json'; throw x; }
  };
  sample.limits = async () => ({ images: { maxCount: 10 } });

  const user = { id: async () => me.id, email: () => me.email };

  window.claude = {
    use: async name => {
      await ready;
      return { user, db, assets, downloads, sample }[name] || null;
    }
  };
  window.himmaLogout = async () => { await sb.auth.signOut(); location.reload(); };

  /* ---------- écran de connexion ---------- */
  const css = `#hauth{position:fixed;inset:0;z-index:200;background:var(--bg,#faf6ef);color:var(--txt,#3b2f26);display:flex;align-items:center;justify-content:center;padding:24px;font:15px/1.5 Inter,system-ui,sans-serif}
#hauth .box{width:min(380px,100%);display:flex;flex-direction:column;gap:12px;text-align:center}
#hauth h1{font-family:'Lora','Cormorant Garamond',serif;font-style:italic;font-weight:600;font-size:56px;margin:0;line-height:1}
#hauth .ar{font-family:'Amiri',serif;font-size:24px;color:var(--mute,#8a7d6e);margin:-4px 0 6px}
#hauth .tag{font-family:'Cormorant Garamond',Georgia,serif;font-style:italic;font-size:21px;color:var(--mute,#8a7d6e);margin-bottom:10px}
#hauth input{font:inherit;color:inherit;background:var(--card,#fffdf9);border:1px solid var(--line,#e8dfcf);border-radius:10px;padding:12px 14px;width:100%;font-size:16px}
#hauth button{font:inherit;border:0;border-radius:10px;padding:12px 18px;cursor:pointer;font-weight:500}
#hauth .main{background:var(--acc,#3b2f26);color:var(--bg,#faf6ef)}
#hauth .link{background:none;color:var(--mute,#8a7d6e);text-decoration:underline;padding:4px}
#hauth .msg{min-height:20px;font-size:14px}#hauth .msg.err{color:#c0564b}#hauth .msg.ok{color:#2f7d4f}
#hauth.land{display:block;overflow:auto;padding:0;-webkit-overflow-scrolling:touch}
#hauth .ld{max-width:980px;margin:0 auto;padding:max(28px,env(safe-area-inset-top)) 22px max(40px,env(safe-area-inset-bottom))}
#hauth .ldh{min-height:min(88vh,760px);display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;gap:6px}
#hauth .ldk{font-size:12.5px;font-weight:600;letter-spacing:.12em;text-transform:uppercase;color:var(--mute,#8a7d6e);margin-bottom:10px}
#hauth .ldh h1{font-size:clamp(64px,16vw,112px)}
#hauth .ldt{font-family:'Cormorant Garamond',Georgia,serif;font-size:clamp(24px,4.6vw,34px);line-height:1.2;max-width:620px;margin:10px 0 4px}
#hauth .ldt em{font-family:'Lora','Cormorant Garamond',serif;font-style:italic;font-weight:600}
#hauth .lds{color:var(--mute,#8a7d6e);max-width:480px;margin:6px 0 26px}
#hauth .ldb{display:flex;flex-direction:column;gap:10px;width:min(340px,100%)}
#hauth .ldb button{width:100%;padding:15px;border-radius:14px;font-size:16px;font-weight:600}
#hauth .ghost{background:var(--card,#fffdf9);color:var(--txt,#3b2f26);border:1px solid var(--line,#e8dfcf)!important}
#hauth .ldm{margin-top:34px;color:var(--mute,#8a7d6e);font-size:13px;display:flex;flex-direction:column;align-items:center;gap:6px;animation:ldbo 2.2s ease-in-out infinite}
@keyframes ldbo{0%,100%{transform:none}50%{transform:translateY(5px)}}
#hauth .ldg{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:14px;margin:10px 0 34px}
#hauth .ldc{background:var(--card,#fffdf9);border:1px solid var(--line,#e8dfcf);border-radius:20px;padding:22px;text-align:left}
#hauth .ldi{width:46px;height:46px;border-radius:14px;background:var(--side,#f3ecde);display:grid;place-items:center;margin-bottom:14px}
#hauth .ldi svg{width:24px;height:24px;fill:none;stroke:currentColor;stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round}
#hauth .ldc b{display:block;font-family:'Cormorant Garamond',Georgia,serif;font-size:23px;font-weight:600;line-height:1.15;margin-bottom:6px}
#hauth .ldc span{color:var(--mute,#8a7d6e);font-size:14.5px;line-height:1.5}
#hauth .ldh2{font-family:'Cormorant Garamond',Georgia,serif;font-weight:500;font-size:clamp(30px,6vw,42px);text-align:center;margin:20px 0 18px}
#hauth .ldh2 em{font-family:'Lora','Cormorant Garamond',serif;font-style:italic;font-weight:600}
#hauth .ldf{text-align:center;display:flex;flex-direction:column;align-items:center;gap:12px;padding:10px 0 8px}
#hauth .ldl{font-size:13px;color:var(--mute,#8a7d6e)}#hauth .ldl a{color:inherit}
#hauth .legal{font-size:12.5px;color:var(--mute,#8a7d6e);line-height:1.45}#hauth .legal a{color:inherit}
`;

  let mode = 'login';

  const LI = {
    cls: '<path d="M2.5 9.5L12 5l9.5 4.5L12 14z"/><path d="M6.5 11.5V16c3 2.2 8 2.2 11 0v-4.5"/>',
    qcm: '<circle cx="12" cy="12" r="8.5"/><path d="M8.5 12.3l2.4 2.4 4.6-5"/>',
    anat: '<circle cx="12" cy="4.2" r="2.2"/><path d="M12 6.5v8M8 9.5h8M9 21l3-6.5 3 6.5M7.5 9.5L5.5 14M16.5 9.5l2 4.5"/>',
    cal: '<rect x="4" y="5" width="16" height="16" rx="2.5"/><path d="M4 10h16M9 3v4M15 3v4"/>',
    fr: '<circle cx="9" cy="8" r="3.2"/><path d="M3 20a6 6 0 0 1 12 0M16 4.5a3 3 0 0 1 0 6M18 14a5.5 5.5 0 0 1 3 5.5"/>',
    off: '<path d="M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6z"/><path d="M9 12l2.2 2.2L15.5 10"/>'
  };
  function landing(o) {
    o.classList.add('land'); o.innerHTML = '';
    const d = document.createElement('div'); d.className = 'ld'; o.append(d);
    const F = [['cls', 'Les cours de ta classe', 'Fiches, annales et chapitres partagés par ta classe et ton année, rangés par semestre et par matière.'],
      ['qcm', 'Des QCM interactifs', 'Les annales deviennent des QCM corrigés. Tes erreurs reviennent jusqu’à ce que tu les maîtrises.'],
      ['anat', 'Anatomie 3D', 'Tourne le corps, touche un muscle : origine, insertion, innervation et action. Pour la kiné et l’ostéo.'],
      ['cal', 'Ton planning de révision', 'Calendrier des examens, compte à rebours, mode Focus et post-it, tout au même endroit.'],
      ['fr', 'Réviser entre amis', 'Messages, stories et Real de révision, visibles seulement par tes amis.'],
      ['off', 'Même sans connexion', 'Tes fiches ouvertes, tes favoris et tes QCM restent disponibles dans le métro.']];
    d.innerHTML = '<div class="ldh"><div class="ldk">Pour les étudiants en santé</div><h1>Himma</h1><div class="ar" lang="ar">همّة</div>'
      + '<div class="ldt">Organise-toi, <em>révise</em> et réussis, avec ta classe.</div>'
      + '<div class="lds">Kiné, ostéo, médecine, dentaire… Tout ce qu’il faut pour tes études, dans une seule appli gratuite.</div>'
      + '<div class="ldb"><button class="main" data-a="signup">Créer mon compte</button><button class="ghost" data-a="login">J’ai déjà un compte</button></div>'
      + '<div class="ldm">Découvrir<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 9l6 6 6-6"/></svg></div></div>'
      + '<div class="ldh2">Tout pour <em>réussir</em> ton année</div><div class="ldg">'
      + F.map(f => '<div class="ldc"><div class="ldi"><svg viewBox="0 0 24 24">' + LI[f[0]] + '</svg></div><b>' + f[1] + '</b><span>' + f[2] + '</span></div>').join('')
      + '</div><div class="ldf"><div class="ldh2" style="margin:10px 0 6px">Prête ? <em>Prêt ?</em></div><div class="ldb"><button class="main" data-a="signup">Créer mon compte gratuit</button></div>'
      + '<div class="ldl"><a href="/legal.html">Confidentialité et mentions légales</a> · <a href="https://instagram.com/himma.student" target="_blank" rel="noopener">@himma.student</a></div></div>';
    d.querySelectorAll('[data-a]').forEach(b => (b.onclick = () => { o.classList.remove('land'); o.scrollTop = 0; authUI(b.dataset.a); }));
    d.querySelector('.ldm').onclick = () => d.querySelector('.ldh2').scrollIntoView({ behavior: 'smooth' });
  }
  function authUI(kind) {
    mode = kind || 'login';
    let o = document.getElementById('hauth');
    if (!o) {
      const st = document.createElement('style'); st.textContent = css; document.head.append(st);
      o = document.createElement('div'); o.id = 'hauth'; document.body.append(o);
    }
    if (mode === 'welcome') { landing(o); return; }
    o.classList.remove('land'); o.innerHTML = '';
    const box = document.createElement('div'); box.className = 'box'; o.append(box);
    const h = document.createElement('h1'); h.textContent = 'Himma';
    const ar = document.createElement('div'); ar.className = 'ar'; ar.textContent = 'همّة'; ar.lang = 'ar';
    const tag = document.createElement('div'); tag.className = 'tag';
    tag.textContent = mode === 'signup' ? 'Crée ton compte' : mode === 'reset' ? 'Mot de passe oublié' : mode === 'newpass' ? 'Choisis un nouveau mot de passe' : 'Connecte-toi pour retrouver ton espace';
    box.append(h, ar, tag);
    const em = document.createElement('input'); em.type = 'email'; em.placeholder = 'Ton email'; em.autocomplete = 'email'; em.autocapitalize = 'off';
    const pw = document.createElement('input'); pw.type = 'password'; pw.placeholder = mode === 'newpass' ? 'Nouveau mot de passe (6 caractères min.)' : 'Mot de passe'; pw.autocomplete = mode === 'login' ? 'current-password' : 'new-password';
    if (mode !== 'newpass') box.append(em);
    if (mode !== 'reset') box.append(pw);
    const msg = document.createElement('div'); msg.className = 'msg';
    const go = document.createElement('button'); go.className = 'main';
    go.textContent = mode === 'signup' ? 'Créer mon compte' : mode === 'reset' ? 'M’envoyer un lien' : mode === 'newpass' ? 'Enregistrer' : 'Se connecter';
    box.append(go, msg);
    const say = (t, ok) => { msg.textContent = t; msg.className = 'msg ' + (ok ? 'ok' : 'err'); };
    const link = (t, f) => { const b = document.createElement('button'); b.className = 'link'; b.textContent = t; b.onclick = f; box.append(b); };
    if (mode === 'login') { link('Pas encore de compte ? Créer un compte', () => authUI('signup')); link('Mot de passe oublié ?', () => authUI('reset')); }
    else if (mode !== 'newpass') link('J’ai déjà un compte : me connecter', () => authUI('login'));
    if (mode === 'signup') { const lg = document.createElement('div'); lg.className = 'legal'; lg.innerHTML = 'En créant un compte, tu acceptes les <a href="/legal.html#conditions">conditions d’utilisation</a> et la <a href="/legal.html#confidentialite">politique de confidentialité</a>.'; box.insertBefore(lg, msg); }
    if (mode === 'login' || mode === 'signup') link('← Découvrir Himma', () => authUI('welcome'));

    const submit = async () => {
      const e = em.value.trim().toLowerCase(), p = pw.value;
      if (mode !== 'newpass' && !/^\S+@\S+\.\S+$/.test(e)) return say('Écris un email valide.');
      if (mode !== 'reset' && p.length < 6) return say('Le mot de passe doit faire au moins 6 caractères.');
      go.disabled = true; say('…', true);
      try {
        if (mode === 'login') {
          const { error } = await sb.auth.signInWithPassword({ email: e, password: p });
          if (error) throw error;
        } else if (mode === 'signup') {
          const { data, error } = await sb.auth.signUp({ email: e, password: p, options: { emailRedirectTo: location.origin } });
          if (error) throw error;
          if (!data.session) say('Compte créé ! Ouvre l’email de confirmation que tu viens de recevoir, puis reviens te connecter.', true);
        } else if (mode === 'reset') {
          const { error } = await sb.auth.resetPasswordForEmail(e, { redirectTo: location.origin });
          if (error) throw error;
          say('C’est envoyé : ouvre le lien reçu par email.', true);
        } else if (mode === 'newpass') {
          const { error } = await sb.auth.updateUser({ password: p });
          if (error) throw error;
          location.reload();
        }
      } catch (err) {
        const m = String((err && err.message) || '');
        say(/invalid login/i.test(m) ? 'Email ou mot de passe incorrect.'
          : /already registered|already exists/i.test(m) ? 'Ce compte existe déjà : connecte-toi.'
          : /not confirmed/i.test(m) ? 'Confirme d’abord ton email (regarde aussi dans les spams).'
          : /rate|too many/i.test(m) ? 'Trop d’essais, attends une minute.'
          : 'Erreur : ' + m.slice(0, 80));
      } finally { go.disabled = false; }
    };
    go.onclick = submit;
    [em, pw].forEach(i => (i.onkeydown = ev => { if (ev.key === 'Enter') submit(); }));
    setTimeout(() => (mode === 'newpass' ? pw : em).focus(), 50);
  }
  function hideAuth() { const o = document.getElementById('hauth'); if (o) o.remove(); }

  function onLogin(u) {
    if (me) return;
    me = u; try { localStorage.setItem('himma_acc', '1'); } catch (e) {}
    window.HIMMA_OWNER_UID = (u.email || '').toLowerCase() === OWNER_EMAIL ? u.id : null;
    hideAuth();
    startRealtime();
    readyRes();
  }

  let recovering = /type=recovery/.test(location.hash);
  sb.auth.onAuthStateChange((ev, s) => {
    if (ev === 'PASSWORD_RECOVERY') { recovering = true; authUI('newpass'); return; }
    if (s && s.user && !recovering) onLogin(s.user);
  });
  const start = () => sb.auth.getSession().then(({ data }) => {
    if (recovering) return;
    if (data.session) onLogin(data.session.user); else { let k = 0; try { k = localStorage.getItem('himma_acc'); } catch (e) {} authUI(k ? 'login' : 'welcome'); }
  });
  if (document.body) start(); else document.addEventListener('DOMContentLoaded', start);
})();
