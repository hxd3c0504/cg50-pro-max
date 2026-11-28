
"use strict";
const RELEASE={"app": "CG50 Pro Max", "version": "1.3.5", "releaseId": "v1.3.5-public-20261128", "graphicsAcceleration": true, "notesZh": ["丰富了教程课程"], "notesEn": ["Expanded the tutorial lessons"], "fullRefresh": true, "preserveProgress": true};
const FILES=["cg50-download.js","build-info.json", "calculator-front.png", "cg50-brand.js", "cg50-display.js", "cg50-factory-reset.js", "cg50-features.js", "cg50-update.js", "cg50.wasm", "defaults/cg50_state.bin", "defaults/flash_full.bin", "icon-180.png", "icon-192.png", "icon-512.png", "index.html", "ipad-adapter.js", "manifest.webmanifest", "sw.js", "version.json", "wasm_exec.js", "worker.js", "tutorial.js", "tutorial.css", "tutorial-sine.bin", "guide-down-left-steep.png", "guide-down-left.png", "guide-down-right-steep.png", "guide-down-right.png", "guide-down.png", "guide-heart.png", "guide-idle.png", "guide-left-down.png", "guide-left-up.png", "guide-left.png", "guide-right-down.png", "guide-right-up.png", "guide-right.png", "guide-up-left-steep.png", "guide-up-left.png", "guide-up-right-steep.png", "guide-up-right.png", "guide-up.png", "reset-manifest.json"];
importScripts("./cg50-download.js");
const BASE=new URL("./",self.location.href).href;
const CACHE="cg50-release-"+RELEASE.releaseId+"-lessons-767c05eeed";
const META="cg50-program-pointer-v1";
const POINTER=new URL("__cg50_program_pointer",BASE).href;
const JOB=new URL("__cg50_factory_job",BASE).href;
const LOCK=new URL("__cg50_factory_lock",BASE).href;
let chosen="";
let factoryCommandBusy=false;
const fail=code=>{throw Error(code);};

async function networkJSON(url,parentSignal){
 const controller=new AbortController();
 const cancel=()=>controller.abort();
 if(parentSignal?.aborted)throw Error("NETWORK");
 parentSignal?.addEventListener("abort",cancel,{once:true});
 const timer=setTimeout(cancel,12000);
 try{
  const response=await fetch(url,{
   cache:"no-store",signal:controller.signal
  });
  if(!response.ok)fail("NETWORK");
  const value=await response.json();
  if(controller.signal.aborted)fail("NETWORK");
  return value;
 }catch(error){
  if(controller.signal.aborted)fail("NETWORK");
  throw error;
 }finally{
  clearTimeout(timer);
  parentSignal?.removeEventListener("abort",cancel);
 }
}

async function latest(signal){
 const m=await networkJSON(
  new URL("version.json?fresh="+Date.now(),BASE),signal
 );
 if(m.app!=="CG50 Pro Max"||typeof m.releaseId!=="string")fail("VERSION");
 return m;
}
async function selected(){
 if(chosen)return chosen;
 const c=await caches.open(META),r=await c.match(POINTER);
 if(r){
  try{
   const m=await r.json();
   if(m.releaseId===RELEASE.releaseId&&m.cache.startsWith(CACHE+"-factory-")&&
      (await caches.keys()).includes(m.cache))return chosen=m.cache;
  }catch(_){}
 }
 return chosen=CACHE;
}
async function clean(keep){
 for(const name of await caches.keys())
  if(name.toLowerCase().startsWith("cg50-")&&!keep.has(name))await caches.delete(name);
}
async function exclusive(owner){
 if(!owner)fail("CLIENT");
 const clients=await self.clients.matchAll({type:"window",includeUncontrolled:true});
 if(clients.some(c=>c.id!==owner&&[new URL(BASE).pathname,new URL("index.html",BASE).pathname].includes(new URL(c.url).pathname)))
  fail("OTHER_WINDOWS");
}
const isTutorial=path=>path==='tutorial.js'||path==='tutorial.css'||path==='tutorial-sine.bin'||path.startsWith('guide-');
async function cacheVerified(cache,f,signal,onBytes){
 const abort=new AbortController(),timeout=setTimeout(()=>abort.abort(),120000);
 const cancel=()=>abort.abort();
 signal?.addEventListener("abort",cancel,{once:true});
 try{
  const u=new URL(f.path,BASE);
  const r=await fetch(u,{cache:"no-store",signal:abort.signal});
  if(!r.ok)fail("NETWORK");
  const bytes=await cg50ReadDownload(r,f.size,onBytes);
  const hash=await crypto.subtle.digest("SHA-256",bytes);
  const hex=[...new Uint8Array(hash)].map(v=>v.toString(16).padStart(2,"0")).join("");
  if(hex!==f.sha256)fail("VERIFY");
  if(signal?.aborted)fail("NETWORK");
  const headers=new Headers(r.headers);
  for(const h of ["content-encoding","content-length","transfer-encoding"])headers.delete(h);
  await cache.put(u,new Response(bytes,{headers}));
 }finally{
  clearTimeout(timeout);
  signal?.removeEventListener("abort",cancel);
 }
}
// Share a verified download between a foreground request and background prefetch.
const tutorialDownloads=new Map();
async function tutorialFile(name,cache,file){
 const url=new URL(file.path,BASE),cached=await cache.match(url);
 if(cached)return cached;
 const key=name+'/'+file.path;
 if(!tutorialDownloads.has(key)){
  tutorialDownloads.set(key,cacheVerified(cache,file).finally(()=>tutorialDownloads.delete(key)));
 }
 await tutorialDownloads.get(key);
 return cache.match(url);
}
async function build(name,progress=()=>{},coreOnly=false){
 const controller=new AbortController();
 const timer=setTimeout(()=>controller.abort(),180000);
 try{
  return await buildFiles(name,progress,controller.signal,coreOnly);
 }catch(error){
  if(controller.signal.aborted)fail("NETWORK");
  throw error;
 }finally{clearTimeout(timer);}
}
async function buildFiles(name,progress,signal,coreOnly){
 const before=await latest(signal);
 if(before.releaseId!==RELEASE.releaseId)fail("VERSION_CHANGED");
 const manifest=await networkJSON(
  new URL("reset-manifest.json?fresh="+Date.now(),BASE),signal
 );
 if(manifest.releaseId!==RELEASE.releaseId||manifest.version!==RELEASE.version||
    !Array.isArray(manifest.files)||manifest.files.length>1000)fail("MANIFEST");
 const used=new Set();let total=0;
 for(const f of manifest.files){
  if(typeof f.path!=="string"||f.path.startsWith("/")||/[?#\\]/.test(f.path)||
     f.path.split("/").some(s=>!s||s==="."||s==="..")||
     !Number.isSafeInteger(f.size)||f.size<0||f.size>36*1024*1024||
     !/^[0-9a-f]{64}$/.test(f.sha256)||used.has(f.path))fail("MANIFEST");
  const u=new URL(f.path,BASE);
  if(!u.href.startsWith(BASE))fail("MANIFEST");
  used.add(f.path);total+=f.size;
 }
 if(FILES.some(p=>p!=="reset-manifest.json"&&!used.has(p))||used.size!==FILES.length-1)fail("MANIFEST");
 if(total>256*1024*1024||!used.has("index.html")||
    !used.has("defaults/flash_full.bin")||!used.has("defaults/cg50_state.bin"))fail("MANIFEST");
 const cache=await caches.open(name);
 try{
  const files=coreOnly?manifest.files.filter(f=>!isTutorial(f.path)):manifest.files;
  const byteTotal=files.reduce((sum,f)=>sum+f.size,0);
  let completed=0,lastReport=0,fileCount=0;
  function report(bytes,force=false){
   const now=Date.now();
   if(!force&&now-lastReport<100)return;
   lastReport=now;
   progress(bytes,byteTotal,fileCount,files.length);
  }
  report(0,true);
  for(const f of files){
   if(signal.aborted)fail("NETWORK");
   await cacheVerified(cache,f,signal,received=>report(completed+received));
   completed+=f.size;
   fileCount++;
  }
  report(completed,true);
  const after=await latest(signal);
  if(after.releaseId!==RELEASE.releaseId)fail("VERSION_CHANGED");
  if(signal.aborted)fail("NETWORK");
  await cache.put(new URL("reset-manifest.json",BASE),Response.json(manifest));
  const index=await cache.match(new URL("index.html",BASE));
  await cache.put(BASE,index.clone());
  if(signal.aborted)fail("NETWORK");
  return cache;
 }catch(e){await caches.delete(name);throw e;}
}
self.addEventListener("install",e=>{
 e.waitUntil((async()=>{
  const firstInstall=!self.registration.active;
  const channel=firstInstall&&typeof BroadcastChannel!=="undefined"
   ?new BroadcastChannel("cg50-core-"+RELEASE.releaseId):null;
  try{
   // Older browsers can receive service worker messages without BroadcastChannel.
   const recipients=firstInstall&&!channel
    ?await self.clients.matchAll({type:"window",includeUncontrolled:true}):[];
   await build(CACHE,(done,total)=>{
    const snapshot={type:"CG50_CORE_DOWNLOAD",releaseId:RELEASE.releaseId,done,total};
    if(channel)channel.postMessage(snapshot);
    else for(const client of recipients)client.postMessage(snapshot);
   },true);
  }finally{channel?.close();}
  if(!self.registration.active)await self.skipWaiting();
 })());
});
self.addEventListener("activate",e=>{
 e.waitUntil((async()=>{
  await self.clients.claim();
  const keep=new Set([META,CACHE,await selected()]);
  for(const n of await caches.keys())if(n.startsWith(CACHE+"-factory-"))keep.add(n);
  await clean(keep);
 })());
});
self.addEventListener("message",e=>{
 const m=e.data,port=e.ports&&e.ports[0];
 const reply=value=>{if(port){port.postMessage(value);port.close();}};
 if(m==="ACTIVATE_UPDATE"){e.waitUntil(self.skipWaiting());return;}
 if(m==="GET_RELEASE"){reply({...RELEASE,factoryReset:true});return;}
 const mutatingFactoryCommand=[
  "STAGE_FACTORY","COMMIT_FACTORY","FINISH_FACTORY","ABORT_FACTORY"
 ].includes(m?.type);
 e.waitUntil((async()=>{
  let acquired=false;
  try{
   if(mutatingFactoryCommand){
    if(factoryCommandBusy)fail("UPDATE_BUSY");
    factoryCommandBusy=true;acquired=true;
   }
   if(m?.type==="CACHE_TUTORIAL"){
    if(m.releaseId!==RELEASE.releaseId)fail("VERSION_CHANGED");
    const name=await selected(),cache=await caches.open(name);
    const manifest=await (await cache.match(new URL("reset-manifest.json",BASE))).json();
    for(const f of manifest.files.filter(f=>isTutorial(f.path)))await tutorialFile(name,cache,f);
    reply({ok:true});return;
   }
   if(m==="check-offline"){
    const c=await caches.open(await selected());
    const entries=await Promise.all(FILES.map(p=>c.match(new URL(p,BASE))));
    reply(entries.every(Boolean)?"offline-ready":"offline-incomplete");return;
   }
   if(m?.type==="STAGE_FACTORY"){
    await exclusive(e.source&&e.source.id);
    if(m.expected!==RELEASE.releaseId)fail("VERSION_CHANGED");
    const current=await selected();
    for(const n of await caches.keys())
     if(n.startsWith(CACHE+"-factory-")&&n!==current)await caches.delete(n);
    const token=crypto.randomUUID(),name=CACHE+"-factory-"+token;
    const c=await build(name,(bytes,totalBytes,done,total)=>{
     try{port?.postMessage({progress:{bytes,totalBytes,done,total}});}catch(_){}
    });
    const job={cache:name,token,owner:e.source.id,at:Date.now(),releaseId:RELEASE.releaseId};
    await c.put(JOB,Response.json(job));
    reply({ok:true,result:{...job,version:RELEASE.version}});return;
   }
   if(m?.type==="COMMIT_FACTORY"){
    await exclusive(e.source&&e.source.id);
    if(typeof m.cache!=="string"||!m.cache.startsWith(CACHE+"-factory-"))fail("JOB");
    const c=await caches.open(m.cache),r=await c.match(JOB);
    if(!r)fail("JOB");
    const j=await r.json();
    if(j.token!==m.token||j.owner!==e.source.id||j.releaseId!==RELEASE.releaseId||
       Date.now()-j.at>10*60000)fail("JOB");
    const entries=await Promise.all(FILES.map(p=>c.match(new URL(p,BASE))));
    if(!entries.every(Boolean))fail("VERIFY");
    const meta=await caches.open(META);
    await meta.put(LOCK,Response.json({cache:m.cache,token:m.token,owner:e.source.id,until:Date.now()+120000}));
    try{await exclusive(e.source.id);}catch(error){await meta.delete(LOCK);throw error;}
    await meta.put(POINTER,Response.json({cache:m.cache,releaseId:RELEASE.releaseId}));
    chosen=m.cache;
    await clean(new Set([META,m.cache]));
    reply({ok:true,result:{version:RELEASE.version,releaseId:RELEASE.releaseId}});return;
   }
   if(m?.type==="FINISH_FACTORY"){
    const meta=await caches.open(META),r=await meta.match(LOCK);
    if(r){const lock=await r.json();if(lock.owner!==e.source?.id||lock.token!==m.token)fail("JOB");await meta.delete(LOCK);}
    reply({ok:true});return;
   }
   if(m?.type==="ABORT_FACTORY"){
    const meta=await caches.open(META),r=await meta.match(LOCK);
    if(r){const lock=await r.json();if(lock.owner===e.source?.id&&lock.token===m.token)await meta.delete(LOCK);}
    if(typeof m.cache==="string"&&m.cache.startsWith(CACHE+"-factory-")&&m.cache!==await selected())
     await caches.delete(m.cache);
    reply({ok:true});return;
   }
   reply({ok:false,error:"REQUEST"});
  }catch(error){reply({ok:false,error:error.message||"NETWORK"});}
  finally{if(acquired)factoryCommandBusy=false;}
 })());
});
self.addEventListener("fetch",e=>{
 const r=e.request,u=new URL(r.url);
 if(r.method!=="GET"||u.origin!==self.location.origin)return;
 if(["version.json","sw.js","reset-manifest.json"].some(p=>u.pathname===new URL(p,BASE).pathname)){
  e.respondWith(fetch(new Request(r,{cache:"no-store"})));return;
 }
 u.search="";u.hash="";
 e.respondWith((async()=>{
  if(r.mode==="navigate"&&[new URL(BASE).pathname,new URL("index.html",BASE).pathname].includes(u.pathname)){
   const meta=await caches.open(META),lr=await meta.match(LOCK);
   if(lr){const lock=await lr.json();if(lock.until>Date.now())return new Response('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="refresh" content="2"><title>CG50 Pro Max</title><p style="font:18px system-ui;padding:24px">计算器正在恢复初始状态，请稍候…</p>',{headers:{"Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store"}});await meta.delete(LOCK);}
  }
  const name=await selected(),c=await caches.open(name);
  const hit=await c.match(u);
  if(hit)return hit;
  const path=u.href.slice(BASE.length);
  if(isTutorial(path)&&FILES.includes(path)){
   const manifest=await (await c.match(new URL("reset-manifest.json",BASE))).json();
   return tutorialFile(name,c,manifest.files.find(f=>f.path===path));
  }
  return fetch(r);
 })());
});
