import {expect,test} from '@playwright/test';
import {readFile} from 'node:fs/promises';

const panel=page=>page.locator('#download-task-panel');
async function go(page,hash){await page.evaluate(hash=>{location.hash=hash;},hash);await expect(page).toHaveURL(new RegExp('#'+hash+'$'));}
for(const outcome of ['failure','cancel']){
 test(`does not offer playlist A's prepared ZIP as playlist B after B ${outcome}`,async({page})=>{
  const bytes=await readFile(new URL('../public/assets/demo-1.m4a',import.meta.url));
  const hold=Promise.withResolvers(),entered=Promise.withResolvers();
  await page.addInitScript(()=>{
   if(!localStorage.getItem('groovebox.state.v1'))localStorage.setItem('groovebox.state.v1',JSON.stringify({
    settings:{demos:false,autoReadTags:false,autoMatchLyrics:false,onlineCover:false,artistImageEngine:false},
    tracks:['a','b'].map(id=>({id:'baidu:'+id,provider:'baidu',title:'Song '+id,fileName:id+'.m4a',src:'/api/baidu/stream?id='+id})),
    playlists:['a','b'].map(id=>({id,name:'Playlist '+id,tracks:['baidu:'+id]})),
   }));
  });
  await page.route('**/api/baidu/status',route=>route.fulfill({json:{configured:true,connected:true}}));
  await page.route('**/api/baidu/stream?**',async route=>{
   const id=new URL(route.request().url()).searchParams.get('id');
   if(id==='a')return route.fulfill({contentType:'audio/mp4',body:bytes});
   entered.resolve();
   if(outcome==='failure')return route.fulfill({status:503,json:{error:'Fixture B unavailable'}});
   await hold.promise;return route.abort().catch(()=>{});
  });
  try{
   await page.goto('/#playlist/a');
   await page.locator('#content [data-action="download-playlist"]').click();
   await expect(page.locator('#content a[download="Playlist a.zip"]')).toBeVisible();
   await go(page,'home');
   const savedUrl=await panel(page).locator('[data-task-save]').getAttribute('href');
   expect(savedUrl).toMatch(/^blob:/);
   await go(page,'playlist/b');
   await page.locator('#content [data-action="download-playlist"]').click();
   await entered.promise;
   await go(page,'home');
   if(outcome==='cancel')await panel(page).locator('[data-action="cancel-playlist-download"]').click();
   await expect(panel(page).locator('[data-task-title]')).toHaveText('Playlist b');
   await expect(panel(page).locator('[data-task-progress]')).toContainText(outcome==='cancel'?'已取消':'无法下载');
   await expect(panel(page).locator('[data-task-save]')).toBeHidden();
   expect(await panel(page).locator('[data-task-save]').getAttribute('href')).toBeNull();
   await expect(panel(page).locator('[data-action="retry-download-task"]')).toBeVisible();
   await go(page,'playlist/a');
   const save=page.locator('#content a[download="Playlist a.zip"]');
   await expect(save).toBeVisible();
   expect(await save.getAttribute('href')).toBe(savedUrl);
   const promise=page.waitForEvent('download');await save.click();const download=await promise;
   expect(download.suggestedFilename()).toBe('Playlist a.zip');
   const zip=await readFile(await download.path());
   expect(zip.toString('utf8',30,30+zip.readUInt16LE(26))).toBe('a.m4a');
   const content=30+zip.readUInt16LE(26)+zip.readUInt16LE(28);
   expect(zip.subarray(content,content+zip.readUInt32LE(18))).toEqual(bytes);
  }finally{hold.resolve();}
 });
}
