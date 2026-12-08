const C='overload-v28';const F=['./','index.html','manifest.webmanifest','icon-192.png','icon-512.png','apple-touch-icon.png'];
self.addEventListener('install',e=>{e.waitUntil(caches.open(C).then(c=>c.addAll(F)));self.skipWaiting()});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x!==C).map(x=>caches.delete(x)))));self.clients.claim()});
// Only the app's own files and the Firebase library are cached; sign-in and sync traffic goes straight to the network.
self.addEventListener('fetch',e=>{if(e.request.method!=='GET')return;const u=new URL(e.request.url);
  if(!(u.origin===location.origin||(u.host==='www.gstatic.com'&&u.pathname.startsWith('/firebasejs/'))))return;
  e.respondWith(fetch(e.request).then(r=>{if(r.ok){const c=r.clone();caches.open(C).then(x=>x.put(e.request,c))}return r}).catch(()=>caches.match(e.request,{ignoreSearch:true})))});
// Reminders: the push carries no data; show a fixed message and open the app on tap.
self.addEventListener('push',e=>{e.waitUntil(self.registration.showNotification('Overload log',{body:'Time to train. Your workout is ready.',icon:'icon-192.png',badge:'icon-192.png',tag:'overload-reminder'}))});
self.addEventListener('notificationclick',e=>{e.notification.close();e.waitUntil(clients.matchAll({type:'window',includeUncontrolled:true}).then(w=>{for(const c of w){if('focus' in c)return c.focus()}return clients.openWindow('./')}))});
