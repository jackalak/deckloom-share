'use strict';
// Deckloom share page worker. Every app file on the server is sealed with a
// key made from the shared password. This worker opens them on this device
// and answers requests under app/ as if they were ordinary files.
const BUILD='8cb054bbac66';
const BASE=new URL('./',self.location).pathname;
const APP=BASE+'app/';
const CACHE='deckloom-share-'+BUILD;
let key=null,files=null,filling=null;

self.addEventListener('install',()=>self.skipWaiting());
self.addEventListener('activate',e=>e.waitUntil((async()=>{
  for(const name of await caches.keys())if(name.startsWith('deckloom-share-')&&name!==CACHE)await caches.delete(name);
  await self.clients.claim()
})()));
self.addEventListener('message',e=>{if(e.data==='lock'||e.data==='unlock'){key=null;files=null;filling=null}});

function database(){
  return new Promise((yes,no)=>{
    const r=indexedDB.open('deckloom-share',1);
    r.onupgradeneeded=()=>r.result.createObjectStore('k');
    r.onsuccess=()=>yes(r.result);r.onerror=()=>no(r.error)
  })
}
async function storedKey(){
  const d=await database();
  try{
    const raw=await new Promise((yes,no)=>{const r=d.transaction('k').objectStore('k').get('key');r.onsuccess=()=>yes(r.result||null);r.onerror=()=>no(r.error)});
    return raw?crypto.subtle.importKey('raw',raw,'AES-GCM',false,['decrypt']):null
  }finally{d.close()}
}
async function sealed(name){
  const cache=await caches.open(CACHE),url=BASE+'d/'+name;
  let r=await cache.match(url);
  if(!r){
    r=await fetch(url,{cache:'no-cache'});
    if(!r.ok)throw Error('missing');
    await cache.put(url,r.clone())
  }
  return r.arrayBuffer()
}
async function open(name,zipped){
  const b=await sealed(name);
  const plain=await crypto.subtle.decrypt({name:'AES-GCM',iv:b.slice(0,12)},key,b.slice(12));
  if(!zipped)return plain;
  return new Response(new Blob([plain]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
}
async function ready(){
  if(!key)key=await storedKey();
  if(!key)return false;
  if(!files){
    try{files=JSON.parse(new TextDecoder().decode(await open('m-'+BUILD+'.bin',true))).files}
    catch{key=null;files=null;return false}
  }
  return true
}
// Keep a sealed copy of every app file so the app opens without a connection.
function fill(){
  filling||=(async()=>{for(const f of Object.values(files)){try{await sealed(f.b)}catch{filling=null;return}}})();
  return filling
}
async function serve(request,path){
  if(!await ready())return request.mode==='navigate'?Response.redirect(BASE,302):new Response('Locked',{status:403});
  const f=files[path];
  if(!f)return new Response('Not found',{status:404});
  try{
    return new Response(await open(f.b,f.z),{headers:{'Content-Type':f.t,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}})
  }catch{
    return new Response('Deckloom could not open this file. Check the connection and reload.',{status:503,headers:{'Content-Type':'text/plain; charset=utf-8'}})
  }
}
self.addEventListener('fetch',e=>{
  const u=new URL(e.request.url);
  if(u.origin!==self.location.origin||!u.pathname.startsWith(APP)||e.request.method!=='GET')return;
  let path;
  try{path=decodeURIComponent(u.pathname.slice(APP.length))}catch{path='?'}
  if(!path||path.endsWith('/'))path+='index.html';
  e.respondWith(serve(e.request,path));
  if(e.request.mode==='navigate')e.waitUntil(ready().then(ok=>ok&&fill()))
});
