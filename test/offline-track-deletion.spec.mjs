import {test,expect} from '@playwright/test';
import {createServer,request} from 'node:http';
import {once} from 'node:events';
import {readFile} from 'node:fs/promises';

test('a track deletion fences an older download in another tab while allowing a new explicit download',async({page,context,baseURL})=>{
 const audio=await readFile(new URL('../public/assets/demo-1.m4a',import.meta.url));
 const entered=Promise.withResolvers(),release=Promise.withResolvers();
 const server=createServer((incoming,outgoing)=>{
  if(incoming.url==='/slow.m4a'||incoming.url==='/quick.m4a'){
   const respond=()=>outgoing.writeHead(200,{'content-type':'audio/mp4','content-length':audio.length}).end(audio);
   if(incoming.url==='/slow.m4a'){entered.resolve();void release.promise.then(respond);}else respond();
   return;
  }
  const proxy=request(new URL(incoming.url,baseURL),{method:incoming.method,headers:incoming.headers},response=>response.pipe(outgoing.writeHead(response.statusCode,response.headers)));
  proxy.on('error',()=>outgoing.writeHead(502).end());incoming.pipe(proxy);
 });
 server.listen(0,'127.0.0.1');await once(server,'listening');
 const origin='http://127.0.0.1:'+server.address().port;
 const peer=await context.newPage();
 try{
  await Promise.all([page.goto(origin+'/assets/cover-1.jpg'),peer.goto(origin+'/assets/cover-1.jpg')]);
  await peer.evaluate(async()=>{const cache=await import('/offline.js');window.pendingDownload=cache.cacheAudio({id:'deletion-race',src:'/slow.m4a'}).then(()=>({saved:true}),error=>({code:error.code,name:error.name}));});
  await entered.promise;
  await page.evaluate(async()=>{const cache=await import('/offline.js');await cache.cacheAudio({id:'deletion-race',src:'/quick.m4a'});await cache.removeOffline('deletion-race');});
  release.resolve();
  expect(await peer.evaluate(()=>window.pendingDownload)).toMatchObject({code:'offline-cache-track-removed'});
  const after=await page.evaluate(async()=>{const cache=await import('/offline.js');await cache.hydrateOffline();return {present:cache.hasOffline('deletion-race'),bytes:(await cache.readOfflineBlob('deletion-race'))?.size??0};});
  expect(after).toEqual({present:false,bytes:0});
  expect(await page.evaluate(async()=>{const cache=await import('/offline.js');await cache.cacheAudio({id:'deletion-race',src:'/quick.m4a'});return {mode:cache.offlineTrackMode('deletion-race'),bytes:(await cache.readOfflineBlob('deletion-race')).size};})).toEqual({mode:'pinned',bytes:audio.length});
 }finally{release.resolve();await peer.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
});

test('deleting one track also fences a late cover-stage commit without disturbing other automatic music',async({page,context,baseURL})=>{
 const cover=await readFile(new URL('../public/assets/cover-1.jpg',import.meta.url));
 const entered=Promise.withResolvers(),release=Promise.withResolvers();
 const coverPath='/api/metadata/artwork/image?id=5ec5fab4-d7a5-40e5-a1e7-a88d5f83dca7';
 const server=createServer((incoming,outgoing)=>{
  if(incoming.url===coverPath){entered.resolve();void release.promise.then(()=>outgoing.writeHead(200,{'content-type':'image/jpeg','content-length':cover.length}).end(cover));return;}
  const proxy=request(new URL(incoming.url,baseURL),{method:incoming.method,headers:incoming.headers},response=>response.pipe(outgoing.writeHead(response.statusCode,response.headers)));
  proxy.on('error',()=>outgoing.writeHead(502).end());incoming.pipe(proxy);
 });
 server.listen(0,'127.0.0.1');await once(server,'listening');
 const origin='http://127.0.0.1:'+server.address().port;
 const peer=await context.newPage();
 try{
  await Promise.all([page.goto(origin+'/assets/cover-1.jpg'),peer.goto(origin+'/assets/cover-1.jpg')]);
  await peer.evaluate(async coverSource=>{const cache=await import('/offline.js');window.pendingCover=cache.saveOfflineTrack({id:'late-cover-commit'},new Blob(['stale audio'],{type:'audio/mpeg'}),{coverSource}).then(()=>({saved:true}),error=>({code:error.code}));},coverPath);
  await entered.promise;
  const generation=await page.evaluate(async()=>{
   const cache=await import('/offline.js');
   const generation=await cache.offlineCacheGeneration();
   await cache.saveOfflineTrack({id:'unrelated-automatic'},new Blob(['keep audio'],{type:'audio/mpeg'}),{mode:'automatic',generation});
   await cache.saveOfflineTrack({id:'late-cover-commit'},new Blob(['fast audio'],{type:'audio/mpeg'}));
   const deletionToken=await cache.offlineTrackDeletionToken('late-cover-commit');
   await cache.removeOffline('late-cover-commit');
   const stale=await cache.saveOfflineTrack({id:'late-cover-commit'},new Blob(['stale explicit audio'],{type:'audio/mpeg'}),{deletionToken}).then(()=>null,error=>error.code);
   return {generation,stale};
  });
  expect(generation.stale).toBe('offline-cache-track-removed');
  release.resolve();
  expect(await peer.evaluate(()=>window.pendingCover)).toEqual({code:'offline-cache-track-removed'});
  expect(await page.evaluate(async()=>{const cache=await import('/offline.js');const stats=await cache.readOfflineCachePolicy();return {gone:!cache.hasOffline('late-cover-commit'),other:cache.offlineTrackMode('unrelated-automatic'),generation:stats.generation};})).toEqual({gone:true,other:'automatic',generation:generation.generation});
 }finally{release.resolve();await peer.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
});

test('a stale download cannot pin a replacement cached after deletion, while a new explicit pin can',async({page})=>{
 await page.goto('/assets/cover-1.jpg');
 const result=await page.evaluate(async()=>{
  const cache=await import('/offline.js');
  const id='replacement-promotion',generation=await cache.offlineCacheGeneration();
  const blob=new Blob(['automatic audio'],{type:'audio/mpeg'});
  await cache.saveOfflineTrack({id},blob,{mode:'automatic',generation});
  const deletionToken=await cache.offlineTrackDeletionToken(id);
  await cache.removeOffline(id);
  await cache.saveOfflineTrack({id},blob,{mode:'automatic',generation});
  const stale=await cache.pinOfflineTrack(id,{deletionToken}).then(()=>null,error=>error.code);
  await cache.hydrateOffline();
  const prior=cache.offlineTrackMode(id);
  const pinned=await cache.pinOfflineTrack(id);
  return {stale,prior,pinned,after:cache.offlineTrackMode(id)};
 });
 expect(result).toEqual({stale:'offline-cache-track-removed',prior:'automatic',pinned:true,after:'pinned'});
});

test('captures a whole-job deletion snapshot in one read-only transaction without adopting later deletes',async({page})=>{
 await page.goto('/assets/cover-1.jpg');
 const result=await page.evaluate(async()=>{
  const cache=await import('/offline.js');
  await cache.removeOffline('previously-deleted');
  const prior=await cache.offlineTrackDeletionToken('previously-deleted');
  const original=IDBDatabase.prototype.transaction;
  const transactions=[];
  let snapshot;
  IDBDatabase.prototype.transaction=function(names,mode,...options){transactions.push({names,mode});return original.call(this,names,mode,...options);};
  try{snapshot=await cache.offlineTrackDeletionTokens(['previously-deleted','future-track','untouched']);}
  finally{IDBDatabase.prototype.transaction=original;}
  await cache.removeOffline('future-track');
  const after=await cache.offlineTrackDeletionTokens(snapshot.keys());
  const stale=await cache.saveOfflineTrack({id:'future-track'},new Blob(['old queued work'],{type:'audio/mpeg'}),{deletionToken:snapshot.get('future-track')}).then(()=>null,error=>error.code);
  return {transactions,prior,snapshot:[...snapshot],after:[...after],stale};
 });
 expect(result.transactions).toEqual([{names:'cache-policy',mode:'readonly'}]);
 expect(result.prior).toMatch(/^[a-f\d-]{36}$/);
 expect(result.snapshot).toEqual([['previously-deleted',result.prior],['future-track',''],['untouched','']]);
 expect(result.after[0]).toEqual(['previously-deleted',result.prior]);
 expect(result.after[1][1]).not.toBe('');
 expect(result.after[2]).toEqual(['untouched','']);
 expect(result.stale).toBe('offline-cache-track-removed');
});
