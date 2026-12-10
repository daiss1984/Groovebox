import {expect,test} from '@playwright/test';
import {readFile} from 'node:fs/promises';

test('does not attach an old prepared ZIP to a replacement playlist restored with the same id',async({page})=>{
 const bytes=await readFile(new URL('../public/assets/demo-1.m4a',import.meta.url));
 const tracks=['1','2'].map(id=>({id:'baidu:'+id,provider:'baidu',title:'Snapshot Song '+id,fileName:id+'.m4a',src:'/api/baidu/stream?id='+id}));
 await page.addInitScript(tracks=>{
  if(!localStorage.getItem('groovebox.state.v1'))localStorage.setItem('groovebox.state.v1',JSON.stringify({
   settings:{demos:false,autoReadTags:false,autoMatchLyrics:false,onlineCover:false,artistImageEngine:false},tracks,
   playlists:[{id:'restored-id',name:'Original Playlist',tracks:['baidu:1']}],
  }));
 },tracks);
 await page.route('**/api/baidu/status',route=>route.fulfill({json:{configured:true,connected:true}}));
 await page.route('**/api/baidu/stream?**',route=>route.fulfill({contentType:'audio/mp4',body:bytes}));
 await page.goto('/#playlist/restored-id');
 await page.locator('#content [data-action="download-playlist"]').click();
 await expect(page.locator('#content a[download="Original Playlist.zip"]')).toBeVisible();
 await page.locator('#restore-file').setInputFiles({name:'replacement.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({
  version:1,tracks,playlists:[{id:'restored-id',name:'Replacement Playlist',tracks:['baidu:2']}],favorites:[],
 }))});
 await expect(page.locator('#toast')).toContainText('备份已恢复');
 await expect(page.locator('#content h1')).toHaveText('Replacement Playlist');
 await expect(page.locator('#content tr[data-track="baidu:2"]')).toBeVisible();
 await expect(page.locator('#content tr[data-track="baidu:1"]')).toHaveCount(0);
 await expect(page.locator('#content a[download="Original Playlist.zip"]')).toHaveCount(0);
});

test('revokes a deleted playlist ZIP and does not attach it to a later playlist with that id',async({page})=>{
 const bytes=await readFile(new URL('../public/assets/demo-1.m4a',import.meta.url));
 const track={id:'baidu:1',provider:'baidu',title:'Deleted Snapshot Song',fileName:'original.m4a',src:'/api/baidu/stream?id=1'};
 await page.addInitScript(track=>{
  if(!localStorage.getItem('groovebox.state.v1'))localStorage.setItem('groovebox.state.v1',JSON.stringify({
   settings:{demos:false,autoReadTags:false,autoMatchLyrics:false,onlineCover:false,artistImageEngine:false},tracks:[track],
   playlists:[{id:'reused-id',name:'Deleted Playlist',tracks:[track.id]}],
  }));
 },track);
 await page.route('**/api/baidu/status',route=>route.fulfill({json:{configured:true,connected:true}}));
 await page.route('**/api/baidu/stream?**',route=>route.fulfill({contentType:'audio/mp4',body:bytes}));
 await page.goto('/#playlist/reused-id');
 await page.locator('#content [data-action="download-playlist"]').click();
 const link=page.locator('#content a[download="Deleted Playlist.zip"]');
 await expect(link).toBeVisible();
 const originalUrl=await link.getAttribute('href');
 expect(await page.evaluate(async url=>(await fetch(url)).ok,originalUrl)).toBe(true);
 await page.locator('#content [data-action="delete-playlist"]').click();
 await page.getByRole('dialog').locator('[data-action="confirm-delete-playlist"]').click();
 await expect(page).toHaveURL(/#songs$/);
 await expect(page.locator('#download-tasks')).toBeHidden();
 expect(await page.evaluate(async url=>{try{return (await fetch(url)).ok;}catch{return false;}},originalUrl)).toBe(false);
 await page.locator('#restore-file').setInputFiles({name:'replacement.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({
  version:1,tracks:[track],playlists:[{id:'reused-id',name:'New Playlist',tracks:[track.id]}],favorites:[],
 }))});
 await expect(page.locator('#toast')).toContainText('备份已恢复');
 await page.evaluate(()=>{location.hash='playlist/reused-id';});
 await expect(page.locator('#content h1')).toHaveText('New Playlist');
 await expect(page.locator('#content a[download]')).toHaveCount(0);
});

test('a late old download cannot replace the task started after a same-id backup restore',async({page})=>{
 const bytes=await readFile(new URL('../public/assets/demo-1.m4a',import.meta.url));
 const oldHold=Promise.withResolvers(),newHold=Promise.withResolvers();
 const oldEntered=Promise.withResolvers(),newEntered=Promise.withResolvers();
 const tracks=['1','2'].map(id=>({id:'baidu:'+id,provider:'baidu',title:'Owned Song '+id,fileName:id+'.m4a',src:'/api/baidu/stream?id='+id}));
 await page.addInitScript(tracks=>{
  if(!localStorage.getItem('groovebox.state.v1'))localStorage.setItem('groovebox.state.v1',JSON.stringify({
   settings:{demos:false,autoReadTags:false,autoMatchLyrics:false,onlineCover:false,artistImageEngine:false},tracks,
   playlists:[{id:'owned-id',name:'Old Download',tracks:['baidu:1']}],
  }));
  // A completed async storage/network result can arrive after cancellation. Hold
  // this fixture response across restore instead of allowing fetch to reject early.
  const fetch=window.fetch;
  window.fetch=async function(input,options){
   if(String(input)==='/api/baidu/stream?id=1'){
    const response=await fetch.call(this,input,{...options,signal:undefined});
    const bytes=await response.arrayBuffer();
    window.oldFixtureResponseReturned=true;
    return new Response(bytes,{status:response.status,headers:response.headers});
   }
   return fetch.call(this,input,options);
  };
 },tracks);
 await page.route('**/api/baidu/status',route=>route.fulfill({json:{configured:true,connected:true}}));
 await page.route('**/api/baidu/stream?**',async route=>{
  const old=new URL(route.request().url()).searchParams.get('id')==='1';
  (old?oldEntered:newEntered).resolve();
  await (old?oldHold:newHold).promise;
  return route.fulfill({contentType:'audio/mp4',body:bytes}).catch(()=>{});
 });
 try{
  await page.goto('/#playlist/owned-id');
  await page.locator('#content [data-action="download-playlist"]').click();await oldEntered.promise;
  await page.locator('#restore-file').setInputFiles({name:'replacement.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({
   version:1,tracks,playlists:[{id:'owned-id',name:'New Download',tracks:['baidu:2']}],favorites:[],
  }))});
  await expect(page.locator('#toast')).toContainText('备份已恢复');
  await page.locator('#content [data-action="download-playlist"]').click();await newEntered.promise;
  await page.locator('#download-tasks').click();
  const panel=page.locator('#download-task-panel');
  await expect(panel.locator('[data-task-title]')).toHaveText('New Download');
  oldHold.resolve();
  await expect.poll(()=>page.evaluate(()=>window.oldFixtureResponseReturned)).toBe(true);
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  await expect(panel.locator('[data-task-title]')).toHaveText('New Download');
  await expect(panel.locator('[data-action="cancel-playlist-download"]')).toBeVisible();
  await expect(panel.locator('[data-task-progress]')).not.toContainText('已取消');
  newHold.resolve();
  const save=panel.locator('[data-task-save]');
  await expect(save).toBeVisible();
  await expect(save).toHaveAttribute('download','New Download.zip');
  const downloadPromise=page.waitForEvent('download');await save.click();const download=await downloadPromise;
  const zip=await readFile(await download.path());
  expect(zip.toString('utf8',30,30+zip.readUInt16LE(26))).toBe('2.m4a');
 }finally{oldHold.resolve();newHold.resolve();}
});
