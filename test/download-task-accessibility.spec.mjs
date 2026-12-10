import {expect,test} from '@playwright/test';
import {readFile} from 'node:fs/promises';
const panel=page=>page.locator('#download-task-panel');
async function runningTask(page){
 const audio=await readFile(new URL('../public/assets/demo-1.m4a',import.meta.url));
 const hold=Promise.withResolvers(),entered=Promise.withResolvers();
 await page.addInitScript(()=>{
  if(!localStorage.getItem('groovebox.state.v1'))localStorage.setItem('groovebox.state.v1',JSON.stringify({
   settings:{demos:false,autoReadTags:false,autoMatchLyrics:false,onlineCover:false,artistImageEngine:false},
   tracks:[{id:'baidu:1',title:'Task accessibility',artist:'Fixture',provider:'baidu',src:'/api/baidu/stream?id=1'}],
   playlists:[{id:'task-accessibility',name:'Accessible task',tracks:['baidu:1']}],
  }));
 });
 await page.route('**/api/baidu/status',route=>route.fulfill({json:{configured:true,connected:true}}));
 await page.route('**/api/baidu/stream?**',async route=>{entered.resolve();await hold.promise;return route.fulfill({contentType:'audio/mp4',body:audio}).catch(()=>{});});
 await page.goto('/#playlist/task-accessibility');
 await expect(page.locator('#content tr[data-track]')).toHaveCount(1);
 await page.locator('#content [data-action="download-playlist"]').click();await entered.promise;
 await page.evaluate(()=>{location.hash='settings';});
 await expect(panel(page)).toBeVisible();
 return {release:hold.resolve};
}

test('translates a canceled task after changing the interface language',async({page})=>{
 const task=await runningTask(page);
 try{
  await panel(page).locator('[data-action="cancel-playlist-download"]').click();
  await expect(panel(page).locator('[data-task-progress]')).toHaveText('已取消歌单下载。');
  await page.locator('#interface-language').selectOption('en');
  await expect(panel(page)).toHaveAttribute('aria-label','Download tasks');
  await expect(panel(page).locator('[data-action="retry-download-task"]')).toHaveText('Retry download');
  await expect(panel(page).locator('[data-task-progress]')).toHaveText('Playlist download canceled.');
 }finally{task.release();}
});

test('hiding the download panel in immersive view restores focus to an unobscured control',async({page})=>{
 const task=await runningTask(page);
 try{
  await page.locator('#player-art').click();
  await expect(page.locator('.immersive')).toBeVisible();
  await panel(page).locator('[data-action="hide-download-tasks"]').click();
  await expect(panel(page)).toBeHidden();
  expect(await page.evaluate(()=>{
   const focused=document.activeElement;
   const rect=focused.getBoundingClientRect();
   const hit=document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2);
   return focused!==document.body&&Boolean(hit&&(focused===hit||focused.contains(hit)));
  })).toBe(true);
 }finally{task.release();}
});

test('download panel stays usable in compact mobile mode and does not steal modal keyboard focus',async({page})=>{
 await page.setViewportSize({width:390,height:844});
 const task=await runningTask(page);
 try{
  await page.locator('#compact-player').check();
  await expect(page.locator('html')).toHaveAttribute('data-compact-player','');
  await expect(panel(page)).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await page.locator('[data-action="menu"]').click();
  await expect(page.locator('body')).toHaveClass(/menu-open/);
  await panel(page).locator('[data-action="hide-download-tasks"]').click();
  await expect(page.locator('#download-tasks')).toBeFocused();
  await page.locator('#download-tasks').press('Enter');await expect(panel(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await page.locator('[data-action="keyboard-shortcuts"]').click();
  const dialog=page.getByRole('dialog');await expect(dialog).toBeVisible();
  for(let index=0;index<18;index++){
   await page.keyboard.press('Tab');
   // Native modal traversal may visit browser chrome (BODY is then active),
   // but must never focus the background task panel or page controls.
   expect(await dialog.evaluate(element=>document.activeElement===document.body||element.contains(document.activeElement))).toBe(true);
  }
  expect(await page.locator('#audio').evaluate(audio=>audio.paused)).toBe(true);
 }finally{task.release();}
});
