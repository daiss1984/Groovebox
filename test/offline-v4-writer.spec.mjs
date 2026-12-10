import {test,expect} from '@playwright/test';
import {createServer,request} from 'node:http';
import {once} from 'node:events';
import {readFile} from 'node:fs/promises';

// Exact public module extracted read-only from our Groovebox 1.0.3 DMG.
// SHA-256: f1a19b94ec359c29444355200338336624e20b4cb0e050f19cec0931c0f9d668
const legacyModule=await readFile(new URL('./fixtures/offline-v4-1.0.3.js',import.meta.url),'utf8');

test('an already-open 1.0.3 tab cannot resurrect audio after the current app deletes it',async({page,context,baseURL})=>{
 const audio=await readFile(new URL('../public/assets/demo-1.m4a',import.meta.url));
 const entered=Promise.withResolvers(),release=Promise.withResolvers();
 const server=createServer((incoming,outgoing)=>{
  if(incoming.url==='/held-legacy.m4a'||incoming.url==='/quick.m4a'){
   const respond=()=>outgoing.writeHead(200,{'content-type':'audio/mp4','content-length':audio.length}).end(audio);
   if(incoming.url==='/held-legacy.m4a'){entered.resolve();void release.promise.then(respond);}else respond();return;
  }
  const proxy=request(new URL(incoming.url,baseURL),{method:incoming.method,headers:incoming.headers},response=>response.pipe(outgoing.writeHead(response.statusCode,response.headers)));
  proxy.on('error',()=>outgoing.writeHead(502).end());incoming.pipe(proxy);
 });
 server.listen(0,'127.0.0.1');await once(server,'listening');
 const origin='http://127.0.0.1:'+server.address().port;
 const peer=await context.newPage();
 try{
  await peer.route('**/offline-old.js',route=>route.fulfill({contentType:'text/javascript',body:legacyModule}));
  await Promise.all([page.goto(origin+'/assets/cover-1.jpg'),peer.goto(origin+'/assets/cover-1.jpg')]);
  await peer.evaluate(async()=>{const cache=await import('/offline-old.js');window.legacyDownload=cache.cacheAudio({id:'legacy-inflight',src:'/held-legacy.m4a'}).then(()=>({saved:true}),error=>({name:error.name,code:error.code??null}));});
  await entered.promise;
  await page.evaluate(async()=>{const cache=await import('/offline.js');await cache.cacheAudio({id:'legacy-inflight',src:'/quick.m4a'});await cache.removeOffline('legacy-inflight');});
  release.resolve();
  const legacyResult=await peer.evaluate(()=>window.legacyDownload);
  const result=await page.evaluate(async()=>{const cache=await import('/offline.js');await cache.hydrateOffline();return {present:cache.hasOffline('legacy-inflight'),bytes:(await cache.readOfflineBlob('legacy-inflight'))?.size??0};});
  expect({legacyResult,...result}).toEqual({legacyResult:{name:'VersionError',code:0},present:false,bytes:0});
  expect(await page.evaluate(async()=>{const cache=await import('/offline.js');await cache.cacheAudio({id:'legacy-inflight',src:'/quick.m4a'});return {present:cache.hasOffline('legacy-inflight'),bytes:(await cache.readOfflineBlob('legacy-inflight')).size};})).toEqual({present:true,bytes:audio.length});
 }finally{release.resolve();await peer.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
});
