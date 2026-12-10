import {test,expect} from '@playwright/test';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';

test('reads tokenless v3 original audio and keeps pinned bytes and an active URL through a peer cache clear',async({page,context})=>{
 const source=await readFile(new URL('../public/assets/demo-1.m4a',import.meta.url));
 const expectedHash=createHash('sha256').update(source).digest('hex');
 await page.goto('/assets/cover-1.jpg');
 await page.evaluate(async()=>{
  const buffer=await (await fetch('/assets/demo-1.m4a')).arrayBuffer();
  await new Promise((resolve,reject)=>{
   const open=indexedDB.open('groovebox.offline',3);
   open.onupgradeneeded=()=>{
    const audio=open.result.createObjectStore('audio',{keyPath:'id'});
    open.result.createObjectStore('folder-covers',{keyPath:'id'});
    const entries=open.result.createObjectStore('cache-entries',{keyPath:'id'});
    const policy=open.result.createObjectStore('cache-policy');
    policy.put({limitMiB:1024,generation:3,paused:false,clock:10},'audio');
    for(const [index,mode] of ['pinned','automatic'].entries()){
     const id='legacy-'+mode;
     audio.put({id,binary:{buffer,type:'audio/mp4'}});
     entries.put({id,mode,bytes:buffer.byteLength,coverBytes:0,lastAccess:7+index,revision:7+index});
    }
   };
   open.onerror=()=>reject(open.error);
   open.onsuccess=()=>{open.result.close();resolve();};
  });
  const cache=await import('/offline.js');
  await cache.hydrateOffline();
  window.originalOfflineUrl=await cache.loadOfflineUrl('legacy-automatic');
 });
 const before=await page.evaluate(async()=>{
  const cache=await import('/offline.js');
  const version=await new Promise((resolve,reject)=>{const open=indexedDB.open('groovebox.offline');open.onerror=()=>reject(open.error);open.onsuccess=()=>{const db=open.result;const version=db.version;db.close();resolve(version);};});
  return {version,tokens:[...await cache.offlineTrackDeletionTokens(['legacy-pinned','legacy-automatic'])],stats:await cache.readOfflineCachePolicy()};
 });
 expect(before.version).toBe(5);
 expect(before.tokens).toEqual([['legacy-pinned',''],['legacy-automatic','']]);
 expect(before.stats).toMatchObject({generation:3,automaticCount:1,pinnedCount:1,automaticBytes:source.length,pinnedBytes:source.length});
 const peer=await context.newPage();
 try{
  await peer.goto('/assets/cover-1.jpg');
  await peer.evaluate(async()=> (await import('/offline.js')).clearAutomaticAudioCache());
  const after=await page.evaluate(async()=>{
   const cache=await import('/offline.js');
   const stats=await cache.hydrateOffline();
   const pinnedUrl=await cache.loadOfflineUrl('legacy-pinned',window.originalOfflineUrl);
   const hash=async body=>[...new Uint8Array(await crypto.subtle.digest('SHA-256',body))].map(n=>n.toString(16).padStart(2,'0')).join('');
   return {stats,tokens:[...await cache.offlineTrackDeletionTokens(['legacy-pinned','legacy-automatic'])],
    gone:!cache.hasOffline('legacy-automatic'),mode:cache.offlineTrackMode('legacy-pinned'),
    activeHash:await hash(await (await fetch(window.originalOfflineUrl)).arrayBuffer()),
    pinnedHash:await hash(await (await fetch(pinnedUrl)).arrayBuffer()),
    storedHash:await hash(await (await cache.readOfflineBlob('legacy-pinned')).arrayBuffer())};
  });
  expect(after.stats).toMatchObject({generation:4,paused:true,automaticCount:0,pinnedCount:1,pinnedBytes:source.length});
  expect(after).toMatchObject({tokens:before.tokens,gone:true,mode:'pinned',activeHash:expectedHash,pinnedHash:expectedHash,storedHash:expectedHash});
 }finally{await peer.close();}
});

test('reports a non-cooperating v3 connection and recovers without erasing its original audio after it closes',async({page,context})=>{
 const source=await readFile(new URL('../public/assets/demo-1.m4a',import.meta.url));
 const expectedHash=createHash('sha256').update(source).digest('hex');
 const peer=await context.newPage();
 try{
  await Promise.all([page.goto('/assets/cover-1.jpg'),peer.goto('/assets/cover-1.jpg')]);
  await peer.evaluate(async()=>{
   const buffer=await (await fetch('/assets/demo-1.m4a')).arrayBuffer();
   await new Promise((resolve,reject)=>{
    const open=indexedDB.open('groovebox.offline',3);
    open.onupgradeneeded=()=>{
     open.result.createObjectStore('audio',{keyPath:'id'}).put({id:'blocked-original',binary:{buffer,type:'audio/mp4'}});
     open.result.createObjectStore('folder-covers',{keyPath:'id'});
     open.result.createObjectStore('cache-entries',{keyPath:'id'}).put({id:'blocked-original',mode:'pinned',bytes:buffer.byteLength,coverBytes:0,lastAccess:1,revision:1});
     open.result.createObjectStore('cache-policy').put({limitMiB:1024,generation:0,paused:false,clock:1},'audio');
    };
    open.onerror=()=>reject(open.error);
    open.onsuccess=()=>{window.blockingOfflineV3=open.result;window.blockingOfflineV3.onversionchange=()=>{window.receivedOfflineVersionChange=true;};resolve();};
   });
  });
  expect(await page.evaluate(async()=>{try{await (await import('/offline.js')).hydrateOffline();return null;}catch(error){return {name:error.name,message:error.message,blocked:error.offlineStorageBlocked};}})).toEqual({name:'InvalidStateError',message:'Offline music storage upgrade is blocked by another tab.',blocked:true});
  expect(await peer.evaluate(()=>window.receivedOfflineVersionChange)).toBe(true);
  await peer.evaluate(()=>window.blockingOfflineV3.close());
  const recovered=await page.evaluate(async()=>{
   const cache=await import('/offline.js');
   const stats=await cache.hydrateOffline();
   const body=await (await cache.readOfflineBlob('blocked-original')).arrayBuffer();
   const hash=[...new Uint8Array(await crypto.subtle.digest('SHA-256',body))].map(n=>n.toString(16).padStart(2,'0')).join('');
   return {count:stats.pinnedCount,bytes:body.byteLength,hash,token:await cache.offlineTrackDeletionToken('blocked-original')};
  });
  expect(recovered).toEqual({count:1,bytes:source.length,hash:expectedHash,token:''});
 }finally{await peer.evaluate(()=>window.blockingOfflineV3?.close()).catch(()=>{});await peer.close();}
});
