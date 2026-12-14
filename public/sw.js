const CACHE='inventory-shell-v7';
const shell=['/','/style.css','/app.js','/queue.js','/qr-decoder.js','/workflows.js','/insights.js','/insights.css','/labels.js','/labels.css','/barcodes.js','/picking.js','/handling.js','/purchasing.js','/planning.js','/serials.js','/import-map.js','/operations.css','/dashboard.css','/dashboard.js'];
self.addEventListener('install', e=>e.waitUntil(caches.open(CACHE).then(c=>c.addAll(shell)).then(()=>self.skipWaiting())));
self.addEventListener('activate', e=>e.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith('inventory-shell-')&&k!==CACHE).map(k=>caches.delete(k))).then(()=>self.clients.claim()))));
self.addEventListener('fetch', e=>{
  const u=new URL(e.request.url);
  if(e.request.method==='GET'&&u.origin===self.location.origin&&shell.includes(u.pathname))
    e.respondWith(fetch(e.request).catch(()=>caches.match(u.pathname)));
});
