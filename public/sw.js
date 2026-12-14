const CACHE='inventory-shell-v2';
const shell=['/','/style.css','/app.js','/qr-decoder.js'];
self.addEventListener('install', e=>e.waitUntil(caches.open(CACHE).then(c=>c.addAll(shell))));
self.addEventListener('activate', e=>e.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith('inventory-shell-')&&k!==CACHE).map(k=>caches.delete(k))))));
self.addEventListener('fetch', e=>{
  const u=new URL(e.request.url);
  if(e.request.method==='GET'&&u.origin===self.location.origin&&shell.includes(u.pathname))
    e.respondWith(fetch(e.request).catch(()=>caches.match(u.pathname)));
});
