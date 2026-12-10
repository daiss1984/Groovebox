import {expect,test} from '@playwright/test';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';

test('shows a persistent blocked-offline-storage notice and preserves legacy audio after closing the old page and reloading',async({page,context})=>{
 const bytes=await readFile(new URL('../public/assets/demo-1.m4a',import.meta.url));
 const expectedHash=createHash('sha256').update(bytes).digest('hex');
 await page.addInitScript(()=>{
  const open=IDBFactory.prototype.open;
  window.offlineDatabaseOpenCount=0;
  IDBFactory.prototype.open=function(name,...options){
   if(name==='groovebox.offline')window.offlineDatabaseOpenCount++;
   return open.call(this,name,...options);
  };
 });
 const peer=await context.newPage();
 try{
  await peer.goto('/assets/cover-1.jpg');
  await peer.evaluate(async bytes=>{
   const audioBytes=Uint8Array.from(atob(bytes),character=>character.charCodeAt(0));
   localStorage.setItem('groovebox.state.v1',JSON.stringify({settings:{demos:false,autoReadTags:false,autoMatchLyrics:false,onlineCover:false,artistImageEngine:false},
    tracks:[{id:'baidu:legacy',provider:'baidu',title:'Legacy cached recording',artist:'Fixture',src:'/api/baidu/stream?id=77'}],
    cachedPlaylistIds:['legacy-cache-playlist'],playlists:[{id:'legacy-cache-playlist',name:'Existing cached playlist',tracks:['baidu:legacy']}]}));
   await new Promise((resolve,reject)=>{
    const open=indexedDB.open('groovebox.offline',3);
    open.onupgradeneeded=()=>{
     const database=open.result;
     database.createObjectStore('audio',{keyPath:'id'}).put({id:'baidu:legacy',binary:{buffer:audioBytes.buffer,type:'audio/mp4'}});
     database.createObjectStore('folder-covers',{keyPath:'id'});
     database.createObjectStore('cache-entries',{keyPath:'id'}).put({id:'baidu:legacy',mode:'pinned',bytes:audioBytes.length,coverBytes:0,lastAccess:0});
     database.createObjectStore('cache-policy').put({limitMiB:1024,generation:0,paused:false,clock:0},'audio');
    };
    open.onerror=()=>reject(open.error);
    open.onsuccess=()=>{
     // Deliberately uncooperative old page: keep a raw v3 connection with no
     // onversionchange callback. Never override the current module's flags.
     window.legacyOfflineConnection=open.result;
     resolve();
    };
   });
  },bytes.toString('base64'));
  // A blocked upgrade must not prevent its recovery UI from becoming available,
  // even if module initialization has not finished its awaited storage reads.
  await page.goto('/#songs',{waitUntil:'commit'});
  const banner=page.locator('[data-offline-storage-blocked]');
  await expect(banner).toBeVisible();
  await expect(banner).toContainText('关闭旧页面后刷新');
  await expect(banner.locator('[data-action="reload-offline-storage"]')).toBeVisible();
  await page.waitForTimeout(3800);
  await expect(banner).toBeVisible();
  expect(await page.evaluate(()=>window.offlineDatabaseOpenCount)).toBe(1);
  await page.locator('#sidebar [data-nav="settings"]').press('Enter');
  await expect(page.locator('#interface-language')).toBeVisible();
  await expect(banner).toBeVisible();
  await peer.evaluate(()=>window.legacyOfflineConnection.close());
  await peer.close();
  await banner.locator('[data-action="reload-offline-storage"]').click();
  await expect(banner).toHaveCount(0);
  const result=await page.evaluate(async()=>{
   const cache=await import('/offline.js');
   const blob=await cache.readOfflineBlob('baidu:legacy');
   const hash=blob&&[...new Uint8Array(await crypto.subtle.digest('SHA-256',await blob.arrayBuffer()))].map(value=>value.toString(16).padStart(2,'0')).join('');
   const version=await new Promise((resolve,reject)=>{const open=indexedDB.open('groovebox.offline');open.onerror=()=>reject(open.error);open.onsuccess=()=>{const database=open.result;resolve(database.version);database.close();};});
   return {hash,size:blob?.size,version};
  });
  expect(result).toEqual({hash:expectedHash,size:bytes.length,version:5});
 }finally{if(!peer.isClosed()){await peer.evaluate(()=>window.legacyOfflineConnection?.close()).catch(()=>{});await peer.close();}}
});
