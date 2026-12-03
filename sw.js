const CACHE="cp-negotiation-v32";
const BASE=self.registration.scope;
const INDEX=new URL("index.html",BASE).href;
const ROOT=BASE;
const REQUIRED=[ROOT,INDEX,new URL("styles.css",BASE).href,new URL("app.js",BASE).href,new URL("life-guide.js",BASE).href,new URL("manifest.webmanifest",BASE).href,new URL("sw.js",BASE).href];
const OPTIONAL=[new URL("assets/rabochaya-tetrad.pdf",BASE).href,new URL("assets/icon-180.png",BASE).href,new URL("assets/icon.svg",BASE).href,new URL("assets/icon-192.png",BASE).href,new URL("assets/icon-512.png",BASE).href];
for(let n=1;n<=32;n++)OPTIONAL.push(new URL(`assets/slide-${String(n).padStart(2,"0")}.jpg`,BASE).href);
for(let n=1;n<=19;n++)OPTIONAL.push(new URL(`life-slides/slide-${String(n).padStart(2,"0")}.jpg`,BASE).href);

function cleanResponse(response){
 if(!response || !response.redirected)return response;
 return new Response(response.body,{status:response.status,statusText:response.statusText,headers:response.headers});
}

self.addEventListener("install",event=>{
 event.waitUntil((async()=>{
  const cache=await caches.open(CACHE);
  for(const url of REQUIRED){
   const response=await fetch(url,{cache:"reload"});
   if(!response.ok)throw new Error("Required offline file failed: "+url);
   await cache.put(url,cleanResponse(response));
  }
  await self.skipWaiting();
 })());
});

self.addEventListener("activate",event=>{
 event.waitUntil((async()=>{
  const cache=await caches.open(CACHE);
  const index=await cache.match(INDEX);
  if(index)await cache.put(ROOT,index.clone());
  const keys=await caches.keys();
  await Promise.all(keys.filter(key=>key.startsWith("cp-negotiation-")&&key!==CACHE).map(key=>caches.delete(key)));
  await self.clients.claim();
 })());
});

self.addEventListener("message",event=>{
 if(event.data?.type!=="CACHE_OPTIONAL")return;
 event.waitUntil((async()=>{
  const cache=await caches.open(CACHE);
  for(let i=0;i<OPTIONAL.length;i+=3){
   await Promise.allSettled(OPTIONAL.slice(i,i+3).map(async url=>{
    if(await cache.match(url))return;
    const response=await fetch(url,{cache:"reload"});
    if(response.ok)await cache.put(url,cleanResponse(response));
   }));
  }
 })());
});

self.addEventListener("fetch",event=>{
 const request=event.request;
 if(request.method!=="GET")return;
 const url=new URL(request.url);
 if(url.origin!==self.location.origin || !url.href.startsWith(BASE))return;
 event.respondWith((async()=>{
  const cache=await caches.open(CACHE);
  if(request.mode==="navigate"){
   const exact=await cache.match(request,{ignoreSearch:true});
   if(exact)return cleanResponse(exact);
   const shell=await cache.match(INDEX);
   if(shell)return cleanResponse(shell);
   try{
    const response=await fetch(request);
    if(response.ok){
     const clean=cleanResponse(response);
     await cache.put(INDEX,clean.clone());
     await cache.put(ROOT,clean.clone());
     return clean;
    }
   }catch(error){}
   return new Response("<!doctype html><meta charset=utf-8><meta name=viewport content='width=device-width,initial-scale=1'><title>Нет подключения</title><body style='font:16px system-ui;padding:2rem;background:#0c1423;color:white'><h1>Приложение пока не готово к офлайн-запуску</h1><p>Откройте его с интернетом, дождитесь загрузки и повторите попытку.</p></body>",{headers:{"Content-Type":"text/html; charset=utf-8"}});
  }
  const cached=await cache.match(request,{ignoreSearch:true});
  if(cached)return cleanResponse(cached);
  try{
   const response=await fetch(request);
   if(response.ok){
    const clean=cleanResponse(response);
    await cache.put(request,clean.clone()).catch(()=>{});
    return clean;
   }
   return response;
  }catch(error){return Response.error();}
 })());
});
