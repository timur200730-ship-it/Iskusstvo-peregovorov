const CACHE="cp-negotiation-v13";
const REQUIRED=["./","./index.html","./styles.css","./app.js","./manifest.webmanifest","./sw.js"];
const OPTIONAL=["./assets/rabochaya-tetrad.pdf","./assets/icon-180.png","./assets/icon.svg","./assets/icon-192.png","./assets/icon-512.png"];
for(let n=1;n<=32;n++)OPTIONAL.push(`./assets/slide-${String(n).padStart(2,"0")}.jpg`);

self.addEventListener("install",event=>{
 event.waitUntil((async()=>{
  const cache=await caches.open(CACHE);
  await cache.addAll(REQUIRED);
  await Promise.allSettled(OPTIONAL.map(async url=>{
   try{const response=await fetch(url,{cache:"reload"});if(response.ok)await cache.put(url,response);}
   catch(error){console.warn("Optional offline asset was not cached:",url);}
  }));
  await self.skipWaiting();
 })());
});

self.addEventListener("activate",event=>{
 event.waitUntil((async()=>{
  const keys=await caches.keys();
  await Promise.all(keys.filter(key=>key!==CACHE).map(key=>caches.delete(key)));
  await self.clients.claim();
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
