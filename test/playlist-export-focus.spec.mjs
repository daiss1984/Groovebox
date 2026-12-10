import {expect,test} from '@playwright/test';
import {readFile} from 'node:fs/promises';

test('keeps the focused playlist export checkbox usable when ZIP preparation finishes',async({page})=>{
 const first=await readFile(new URL('../public/assets/demo-1.m4a',import.meta.url));
 const second=await readFile(new URL('../public/assets/demo-2.m4a',import.meta.url));
 const entered=Promise.withResolvers(),release=Promise.withResolvers();
 await page.addInitScript(()=>{
  if(!localStorage.getItem('groovebox.state.v1'))localStorage.setItem('groovebox.state.v1',JSON.stringify({
   settings:{demos:false,autoReadTags:false,autoMatchLyrics:false,onlineCover:false,artistImageEngine:false},
   tracks:[1,2].map(id=>({id:'baidu:'+id,provider:'baidu',title:'Export focus '+id,artist:'Fixture',fileName:'focus-'+id+'.m4a',src:'/api/baidu/stream?id='+id})),
   playlists:[{id:'export-focus',name:'Export focus playlist',tracks:['baidu:1','baidu:2']}],
  }));
 });
 await page.route('**/api/baidu/status',route=>route.fulfill({json:{configured:true,connected:true}}));
 await page.route('**/api/baidu/stream?**',async route=>{
  const id=new URL(route.request().url()).searchParams.get('id');
  if(id==='2'){entered.resolve();await release.promise;}
  await route.fulfill({contentType:'audio/mp4',body:id==='1'?first:second}).catch(()=>{});
 });
 try{
  await page.goto('/#playlist/export-focus');
  await expect(page.getByRole('button',{name:'全部播放',exact:true})).toBeEnabled();
  await page.locator('[data-action="download-playlist"]').click();await entered.promise;
  const checkbox=page.locator('#zip-include-playlist');await expect(checkbox).toBeChecked();
  await checkbox.focus();await expect(checkbox).toBeFocused();
  await checkbox.evaluate(element=>{window.focusedExportCheckboxBeforeCompletion=element;});
  release.resolve();
  await expect(page.locator('#content').getByRole('link',{name:'保存 ZIP 到本地',exact:true})).toBeVisible();
  expect(await checkbox.evaluate(element=>element!==window.focusedExportCheckboxBeforeCompletion)).toBe(true);
  await expect(checkbox).toBeFocused();
  await page.keyboard.press('Space');await expect(checkbox).not.toBeChecked();
  expect(await page.evaluate(async()=> (await import('/library.js')).readState().settings.playlistArchiveM3u)).toBe(false);
  expect(await page.locator('#audio').evaluate(audio=>audio.paused)).toBe(true);
 }finally{release.resolve();}
});
