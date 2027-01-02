self.addEventListener('install',()=>self.skipWaiting())
self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()))
self.addEventListener('fetch',e=>{
 if(e.request.mode==='navigate')e.respondWith(fetch(e.request).catch(()=>new Response('Нет сети. Отметка не записана. Восстановите подключение и повторите сканирование.',{headers:{'Content-Type':'text/plain; charset=utf-8'}})))
})
