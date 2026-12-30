/* Himma : notifications + mode hors connexion */
const SHELL='himma-shell-v1',FILES='himma-files-v1',LIBS='himma-libs-v1';
const SHELL_URLS=['/','/himma-shim.js','/lib/supabase-2.45.4.min.js','/manifest.json','/icons/icon-192.png','/icons/icon-512.png'];
self.addEventListener('install',e=>{self.skipWaiting();e.waitUntil(caches.open(SHELL).then(c=>Promise.all(SHELL_URLS.map(u=>c.add(new Request(u,{cache:'reload'})).catch(()=>{})))))});
self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));
const LIBHOSTS=/(^|\.)(cdnjs\.cloudflare\.com|cdn\.jsdelivr\.net|fonts\.googleapis\.com|fonts\.gstatic\.com|unpkg\.com)$/;
async function netFirst(req,key,store){try{const r=await fetch(req);if(r&&(r.ok||r.type==='opaque')){const c=await caches.open(store);c.put(key||req,r.clone()).catch(()=>{})}return r}catch(e){const c=await caches.open(store);const m=await c.match(key||req,{ignoreSearch:!key});if(m)return m;throw e}}
async function cacheFirst(req,store){const c=await caches.open(store);const m=await c.match(req);if(m)return m;const r=await fetch(req);if(r&&(r.ok||r.type==='opaque'))c.put(req,r.clone()).catch(()=>{});return r}
async function swr(req,store){const c=await caches.open(store);const m=await c.match(req);const p=fetch(req).then(r=>{if(r&&(r.ok||r.type==='opaque'))c.put(req,r.clone()).catch(()=>{});return r}).catch(()=>null);if(m){p.catch(()=>{});return m}const r=await p;if(r)return r;return new Response('',{status:504})}
self.addEventListener('fetch',e=>{const req=e.request;if(req.method!=='GET')return;let u;try{u=new URL(req.url)}catch(x){return}
  if(u.origin===self.location.origin){
    if(u.pathname.startsWith('/api/'))return;
    if(req.mode==='navigate'&&(u.pathname==='/'||u.pathname==='/index.html')){e.respondWith(netFirst(req,'/',SHELL));return}
    if(u.pathname==='/'&&u.searchParams.has('v'))return; /* vérification de mise à jour : toujours le réseau */
    if(u.pathname.startsWith('/_blob/')){e.respondWith(cacheFirst(req,FILES));return}
    if(u.pathname.startsWith('/lib/')){e.respondWith(cacheFirst(req,LIBS));return}
    if(u.pathname.startsWith('/anatomie/data/')&&u.pathname.endsWith('.gz')||u.pathname.startsWith('/anatomie/lib/')){e.respondWith(cacheFirst(req,LIBS));return}
    if(u.pathname.startsWith('/anatomie/')){e.respondWith(netFirst(req,u.pathname,FILES));return}
    if(u.pathname.startsWith('/qcm/')||u.pathname.startsWith('/guides/')){e.respondWith(netFirst(req,u.pathname,FILES));return}
    if(u.pathname==='/himma-shim.js'||u.pathname==='/manifest.json'||u.pathname.startsWith('/icons/')){e.respondWith(netFirst(req,u.pathname,SHELL));return}
    return}
  if(LIBHOSTS.test(u.hostname)){e.respondWith(swr(req,LIBS));return}
});
self.addEventListener('message',e=>{const d=e.data||{};if(d.himmaPrefetch&&Array.isArray(d.urls)){e.waitUntil(caches.open(FILES).then(c=>Promise.all(d.urls.slice(0,60).map(async x=>{try{const k=x.startsWith('/_blob/')?x:new URL(x,self.location.origin).pathname;if(await c.match(k))return;const r=await fetch(x);if(r.ok)await c.put(k,r)}catch(err){}}))))}});
self.addEventListener('push', e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (x) { d = { body: e.data && e.data.text() }; }
  e.waitUntil(self.registration.showNotification(d.title || 'Himma', {
    body: d.body || '', icon: d.icon || '/icons/icon-192.png', badge: '/icons/icon-192.png',
    tag: d.tag || undefined, renotify: !!d.tag, data: { url: d.url || '/' }
  }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || '/';
  e.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of all) {
      if (new URL(c.url).origin === self.location.origin) {
        c.postMessage({ himmaGo: url });
        try { await c.focus(); } catch (x) {}
        return;
      }
    }
    await self.clients.openWindow(url);
  })());
});
