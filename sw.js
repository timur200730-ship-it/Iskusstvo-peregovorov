const CACHE="cp-negotiation-v14";
const REQUIRED=["./","./index.html","./styles.css","./app.js","./manifest.webmanifest","./sw.js"];
const OPTIONAL=["./assets/rabochaya-tetrad.pdf","./assets/icon-180.png","./assets/icon.svg","./assets/icon-192.png","./assets/icon-512.png"];
for(let n=1;n<=32;n++)OPTIONAL.push(`./assets/slide-${String(n).padStart(2,"0")}.jpg`);

self.addEventListener("install",event=>{
 event.waitUntil((async()=>{
  const cache=await caches.open(CACHE);
  // The app shell is the only install-blocking requirement.
  await cache.addAll(REQUIRED);
  await self.skipWaiting();
 })());
});

self.addEventListener("activate",event=>{
 event.waitUntil((async()=>{
  const keys=await caches.keys();
  await Promise.all(keys.filter(key=>key.startsWith("cp-negotiation-")&&key!==CACHE).map(key=>caches.delete(key)));
  await self.clients.claim();
 })());
});

self.addEventListener("message",event=>{
 if(event.data?.type!=="CACHE_OPTIONAL")return;
 event.waitUntil((async()=>{
  const cache=await caches.open(CACHE);
  // Cache optional teaching materials separately so they can never delay app startup.
  for(let i=0;i<OPTIONAL.length;i+=4){
   await Promise.allSettled(OPTIONAL.slice(i,i+4).map(async url=>{
    if(await cache.match(url))return;
    const response=await fetch(url,{cache:"reload"});
    if(response.ok)await cache.put(url,response);
   }));
  }
 })());
});

self.addEventListener("fetch",event=>{
 const request=event.request;
 if(request.method!=="GET")return;
 const url=new URL(request.url);
 if(url.origin!==self.location.origin)return;
 event.respondWith((async()=>{
  const cached=await caches.match(request);
  if(cached)return cached;
  try{
   const response=await fetch(request);
   if(response.ok){
    const copy=response.clone();
    caches.open(CACHE).then(cache=>cache.put(request,copy)).catch(()=>{});
   }
   return response;
  }catch(error){
   if(request.mode==="navigate"){
    const shell=await caches.match("./index.html");
    if(shell)return shell;
   }
   return Response.error();
  }
 })());
});
