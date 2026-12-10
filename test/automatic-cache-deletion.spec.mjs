import {test,expect} from '@playwright/test';
import {createServer,request} from 'node:http';
import {once} from 'node:events';
import {readFile} from 'node:fs/promises';

test('an automatic download deleted by a peer stays stopped beyond its retry interval until explicitly retried',async({page,context,baseURL})=>{
 const audio=await readFile(new URL('../public/assets/demo-1.m4a',import.meta.url));
 const entered=Promise.withResolvers(),release=Promise.withResolvers();let requests=0;
 const server=createServer((incoming,outgoing)=>{
  const url=new URL(incoming.url,baseURL);
  if(url.pathname==='/api/baidu/status'){outgoing.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify({configured:true,connected:true}));return;}
  if(url.pathname==='/api/baidu/stream'||url.pathname==='/quick.m4a'){
   const respond=()=>outgoing.writeHead(200,{'content-type':'audio/mp4','content-length':audio.length}).end(audio);
   if(url.pathname==='/api/baidu/stream'&&++requests===1){entered.resolve();void release.promise.then(respond);}else respond();return;
  }
  const proxy=request(new URL(incoming.url,baseURL),{method:incoming.method,headers:incoming.headers},response=>response.pipe(outgoing.writeHead(response.statusCode,response.headers)));
  proxy.on('error',()=>outgoing.writeHead(502).end());incoming.pipe(proxy);
 });
 server.listen(0,'127.0.0.1');await once(server,'listening');
 const origin='http://127.0.0.1:'+server.address().port;
 const peer=await context.newPage();
 try{
  await page.clock.install();
  await page.addInitScript(()=>{if(!localStorage.getItem('groovebox.state.v1'))localStorage.setItem('groovebox.state.v1',JSON.stringify({settings:{demos:false,language:'en',autoMatchLyrics:false,onlineCover:false,artistImageEngine:false},tracks:[{id:'baidu:1',title:'Deletion Cache Song',artist:'Fixture Artist',provider:'baidu',src:'/api/baidu/stream?id=1'}],playlists:[{id:'deletion-list',name:'Deletion Cache List',tracks:['baidu:1']}]}));});
  await page.goto(origin+'/#playlist/deletion-list');
  await page.locator('[data-action="toggle-playlist-cache"]').click();
  await entered.promise;
  await peer.goto(origin+'/assets/cover-1.jpg');
  await peer.evaluate(async()=>{const cache=await import('/offline.js');await cache.cacheAudio({id:'baidu:1',src:'/quick.m4a'});await cache.removeOffline('baidu:1');});
  release.resolve();
  await expect(page.locator('[data-action="retry-playlist-cache"]')).toBeVisible();
  await page.clock.runFor(65000);
  await page.evaluate(()=>{window.dispatchEvent(new Event('online'));window.dispatchEvent(new Event('focus'));});
  await page.clock.runFor(1000);
  await page.waitForTimeout(350);
  expect(requests).toBe(1);
  expect(await page.evaluate(async()=>{const cache=await import('/offline.js');await cache.hydrateOffline();return cache.hasOffline('baidu:1');})).toBe(false);
  await page.locator('[data-action="retry-playlist-cache"]').click();
  await page.clock.runFor(1000);
  await expect.poll(()=>requests).toBe(2);
  await expect.poll(()=>page.evaluate(async()=>{const cache=await import('/offline.js');await cache.hydrateOffline();return cache.offlineTrackMode('baidu:1');})).toBe('automatic');
 }finally{release.resolve();await peer.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
});
