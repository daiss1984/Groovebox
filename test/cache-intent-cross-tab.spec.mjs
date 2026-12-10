import {test,expect} from '@playwright/test';
import {readFile} from 'node:fs/promises';

test('an offline tab does not restart automatic caching after a stale peer deletes the downloaded copy',async({page,context})=>{
 const bytes=await readFile(new URL('../public/assets/demo-1.m4a',import.meta.url));let requests=0;
 await context.route('**/api/baidu/status',route=>route.fulfill({json:{configured:true,connected:true}}));
 await context.route('**/api/baidu/stream?**',route=>{if(route.request().method()==='GET')requests++;return route.fulfill({contentType:'audio/mp4',body:bytes});});
 await page.goto('/assets/cover-1.jpg');
 await page.evaluate(async()=>{
  localStorage.setItem('groovebox.state.v1',JSON.stringify({settings:{demos:false,language:'en',autoMatchLyrics:false,onlineCover:false,artistImageEngine:false},tracks:[{id:'baidu:1',provider:'baidu',src:'/api/baidu/stream?id=1',title:'Retained Song',artist:'Fixture'}],playlists:[{id:'list',name:'Shared list',tracks:['baidu:1']}],cachedPlaylistIds:[]}));
  await (await import('/offline.js')).saveOfflineTrack({id:'baidu:1'},await(await fetch('/assets/demo-1.m4a')).blob());
 });
 const peer=await context.newPage();
 try{
  // A second tab opened before auto-caching was enabled still displays its old setting.
  await peer.goto('/#offline');
  const peerRow=peer.locator('#content tr[data-track="baidu:1"]');await expect(peerRow).toBeVisible();
  // Internet can be offline while the local player and IndexedDB remain available.
  await page.addInitScript(()=>Object.defineProperty(navigator,'onLine',{configurable:true,get:()=>window.fixtureOnline===true}));
  await page.goto('/#playlist/list');
  await page.locator('[data-action="toggle-playlist-cache"]').click();
  await expect(page.locator('[data-action="toggle-playlist-cache"]')).toHaveText('Stop auto-caching');
  expect(requests).toBe(0);
  await peerRow.locator('[data-action="remove-download"]').click();
  await peer.getByRole('dialog').getByRole('button',{name:'Confirm',exact:true}).click();
  await expect(peerRow).toHaveCount(0);
  await expect.poll(()=>page.evaluate(async()=>{const c=await import('/offline.js');await c.hydrateOffline();return c.hasOffline('baidu:1');})).toBe(false);
  await page.evaluate(()=>{window.fixtureOnline=true;window.dispatchEvent(new Event('online'));});
  await page.waitForTimeout(1000);
  const cached=await page.evaluate(async()=>{const c=await import('/offline.js');await c.hydrateOffline();return c.hasOffline('baidu:1');});
  expect({requests,cached}).toEqual({requests:0,cached:false});
  await page.locator('[data-action="toggle-playlist-cache"]').click();
  await expect(page.locator('[data-action="toggle-playlist-cache"]')).toHaveText('Pre-cache playlist');
  await page.locator('[data-action="toggle-playlist-cache"]').click();
  await expect.poll(()=>requests).toBe(1);
  await expect.poll(()=>page.evaluate(async()=>{const c=await import('/offline.js');await c.hydrateOffline();return c.hasOffline('baidu:1');})).toBe(true);
 }finally{await peer.close();}
});

test('stopping auto-caching in another page stops its earlier active transfer',async({page,context})=>{
 const bytes=await readFile(new URL('../public/assets/demo-1.m4a',import.meta.url));
 const entered=Promise.withResolvers(),release=Promise.withResolvers();let requests=0;
 await context.route('**/api/baidu/status',route=>route.fulfill({json:{configured:true,connected:true}}));
 await context.route('**/api/baidu/stream?**',async route=>{requests++;entered.resolve();await release.promise;await route.fulfill({contentType:'audio/mp4',body:bytes}).catch(()=>{});});
 await page.addInitScript(()=>{if(!localStorage.getItem('groovebox.state.v1'))localStorage.setItem('groovebox.state.v1',JSON.stringify({settings:{demos:false,language:'en',autoMatchLyrics:false,onlineCover:false,artistImageEngine:false},tracks:[{id:'baidu:1',provider:'baidu',src:'/api/baidu/stream?id=1',title:'Active Song',artist:'Fixture'}],playlists:[{id:'list',name:'Shared list',tracks:['baidu:1']}],cachedPlaylistIds:[]}));});
 const peer=await context.newPage();
 try{
  await page.goto('/#playlist/list');
  await peer.addInitScript(()=>Object.defineProperty(navigator,'onLine',{configurable:true,get:()=>false}));
  await peer.goto('/#playlist/list');
  await page.locator('[data-action="toggle-playlist-cache"]').click();
  await entered.promise;
  await expect(peer.locator('[data-action="toggle-playlist-cache"]')).toHaveText('Stop auto-caching');
  await peer.locator('[data-action="toggle-playlist-cache"]').click();
  await expect(page.locator('[data-action="toggle-playlist-cache"]')).toHaveText('Pre-cache playlist');
  release.resolve();
  await page.waitForTimeout(600);
  expect(requests).toBe(1);
  expect(await page.evaluate(async()=>{const c=await import('/offline.js');await c.hydrateOffline();return c.hasOffline('baidu:1');})).toBe(false);
 }finally{release.resolve();await peer.close();}
});

test('a rejected cache-intent write does not enable or start automatic caching',async({page})=>{
 const bytes=await readFile(new URL('../public/assets/demo-1.m4a',import.meta.url));let requests=0;
 await page.route('**/api/baidu/status',route=>route.fulfill({json:{configured:true,connected:true}}));
 await page.route('**/api/baidu/stream?**',route=>{requests++;return route.fulfill({contentType:'audio/mp4',body:bytes});});
 await page.addInitScript(()=>{if(!localStorage.getItem('groovebox.state.v1'))localStorage.setItem('groovebox.state.v1',JSON.stringify({settings:{demos:false,language:'en',autoMatchLyrics:false,onlineCover:false,artistImageEngine:false},tracks:[{id:'baidu:1',provider:'baidu',src:'/api/baidu/stream?id=1',title:'Quota Song',artist:'Fixture'}],playlists:[{id:'list',name:'Shared list',tracks:['baidu:1']}],cachedPlaylistIds:[]}));});
 await page.goto('/#playlist/list');
 await page.evaluate(()=>{const set=Storage.prototype.setItem;Storage.prototype.setItem=function(key,value){if(String(key).startsWith('groovebox.cache-intent.v1:'))throw new DOMException('Fixture quota','QuotaExceededError');return set.call(this,key,value);};});
 await page.locator('[data-action="toggle-playlist-cache"]').click();
 await expect(page.locator('#toast')).toBeVisible();
 await expect(page.locator('[data-action="toggle-playlist-cache"]')).toHaveText('Pre-cache playlist');
 await page.waitForTimeout(500);
 expect(requests).toBe(0);
 expect(await page.evaluate(()=>JSON.parse(localStorage.getItem('groovebox.state.v1')).cachedPlaylistIds)).toEqual([]);
});

test('corrupt cache intent pauses automation while ordinary settings and retained audio stay recoverable',async({page})=>{
 const bytes=await readFile(new URL('../public/assets/demo-1.m4a',import.meta.url));let requests=0;
 await page.route('**/api/baidu/status',route=>route.fulfill({json:{configured:true,connected:true}}));
 await page.route('**/api/baidu/stream?**',route=>{requests++;return route.fulfill({contentType:'audio/mp4',body:bytes});});
 await page.goto('/assets/cover-1.jpg');
 await page.evaluate(async()=>{
  localStorage.setItem('groovebox.state.v1',JSON.stringify({settings:{demos:false,language:'en',autoMatchLyrics:false,onlineCover:false,artistImageEngine:false},tracks:[{id:'baidu:1',provider:'baidu',src:'/api/baidu/stream?id=1',title:'Recovery Song',artist:'Fixture'}],playlists:[{id:'list',name:'Shared list',tracks:['baidu:1']}],cachedPlaylistIds:['list']}));
  localStorage.setItem((await import('/cache-intent.js')).cacheIntentKey('groovebox.state.v1'),'{');
  await(await import('/offline.js')).saveOfflineTrack({id:'baidu:kept'},await(await fetch('/assets/demo-1.m4a')).blob());
 });
 await page.goto('/#settings');
 const notice=page.locator('[data-cache-intent-error]');await expect(notice).toBeVisible();
 await page.locator('#speed').selectOption('1.25');
 expect(await page.evaluate(()=>(JSON.parse(localStorage.getItem('groovebox.state.v1'))).settings.speed)).toBe(1.25);
 await page.reload();await expect(page.locator('#speed')).toHaveValue('1.25');await expect(notice).toBeVisible();
 expect(requests).toBe(0);
 await page.locator('[data-action="reset-cache-intent"]').click();
 await page.getByRole('dialog').getByRole('button',{name:'Cancel',exact:true}).click();
 expect(await page.evaluate(async()=>localStorage.getItem((await import('/cache-intent.js')).cacheIntentKey('groovebox.state.v1')))).toBe('{');
 await page.locator('[data-action="reset-cache-intent"]').click();
 await page.getByRole('dialog').getByRole('button',{name:'Confirm',exact:true}).click();
 await expect(notice).toHaveCount(0);
 const recovered=await page.evaluate(async()=>{
  const intent=(await import('/cache-intent.js')).readCacheIntent('groovebox.state.v1');
  const blob=await(await import('/offline.js')).readOfflineBlob('baidu:kept');
  return {intent,size:blob?.size,hash:blob&&[...new Uint8Array(await crypto.subtle.digest('SHA-256',await blob.arrayBuffer()))].map(n=>n.toString(16).padStart(2,'0')).join('')};
 });
 const {createHash}=await import('node:crypto');
 expect(recovered).toEqual({intent:{cachedPlaylistIds:[],cacheExclusions:[]},size:bytes.length,hash:createHash('sha256').update(bytes).digest('hex')});
 expect(requests).toBe(0);
 await page.locator('#playlist-nav').getByRole('button',{name:'Shared list',exact:true}).click();
 await page.locator('[data-action="toggle-playlist-cache"]').click();
 await expect.poll(()=>requests).toBe(1);
 await expect.poll(()=>page.evaluate(async()=>{const c=await import('/offline.js');await c.hydrateOffline();return c.hasOffline('baidu:1');})).toBe(true);
});
