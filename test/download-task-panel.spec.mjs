import {expect,test} from '@playwright/test';
import {readFile} from 'node:fs/promises';
import {parseM3u} from '../public/m3u.js';

const panel = page => page.locator('#download-task-panel');
const panelButton = (page, action) => panel(page).locator(`[data-action="${action}"]`);
async function fixture(page, mode) {
  const bytes = await readFile(new URL('../public/assets/demo-1.m4a',import.meta.url));
  const calls=[];
  const hold=Promise.withResolvers();
  const entered=Promise.withResolvers();
  const control={mode,calls,release:hold.resolve,entered:entered.promise};
  await page.addInitScript(()=>localStorage.setItem('groovebox.state.v1',JSON.stringify({
    settings:{demos:false,autoReadTags:false,autoMatchLyrics:false,onlineCover:false,artistImageEngine:false},
    tracks:[1,2].map(n=>({id:'baidu:'+n,provider:'baidu',title:'Task Song '+n,artist:'Fixture Artist',fileName:'Task Song '+n+'.m4a',src:'/api/baidu/stream?id='+n})),
    playlists:[{id:'task-list',name:'跨页面下载测试歌单',tracks:['baidu:1','baidu:2']}],
  })));
  await page.route('**/api/baidu/status',route=>route.fulfill({json:{configured:true,connected:true}}));
  await page.route('**/api/baidu/stream?**',async route=>{
    const id=new URL(route.request().url()).searchParams.get('id');
    if(route.request().method()==='GET')calls.push(id);
    if(id==='2') {
      entered.resolve();
      if(control.mode==='hold'){await hold.promise;return route.fulfill({contentType:'audio/mp4',body:bytes}).catch(()=>{});}
      if(control.mode==='fail')return route.fulfill({status:503,json:{error:'Fixture provider unavailable'}});
    }
    return route.fulfill({contentType:'audio/mp4',body:bytes});
  });
  await page.goto('/#playlist/task-list');
  await expect(page.locator('#content tr[data-track]')).toHaveCount(2);
  return {...control,bytes,setMode(value){control.mode=value;}};
}
async function navigate(page,route){await page.evaluate(route=>{location.hash=route;},route);await expect(page).toHaveURL(new RegExp('#'+route+'$'));}
function archiveEntries(zip){
  const entries=new Map();let offset=0;
  while(zip.readUInt32LE(offset)===0x04034b50){
    const size=zip.readUInt32LE(offset+18),nameSize=zip.readUInt16LE(offset+26),extra=zip.readUInt16LE(offset+28);
    const start=offset+30+nameSize+extra;
    entries.set(zip.toString('utf8',offset+30,offset+30+nameSize),zip.subarray(start,start+size));offset=start+size;
  }
  return entries;
}
for(const width of [1440,390]){
 test(`keeps a failed task available across pages and retries from saved audio at ${width}px`,async({page})=>{
  await page.setViewportSize({width,height:900});
  const run=await fixture(page,'fail');
  await page.locator('#content [data-action="download-playlist"]').click();
  await run.entered;
  await navigate(page,'home');
  await expect(panel(page)).toBeVisible();
  await expect(panel(page).locator('[data-task-progress]')).toContainText('无法下载');
  await expect(panelButton(page,'retry-download-task')).toBeVisible();
  expect(run.calls.filter(id=>id==='1')).toHaveLength(1);
  run.setMode('ok');
  await panelButton(page,'retry-download-task').click();
  const save=panel(page).locator('[data-task-save]');
  await expect(save).toBeVisible();
  expect(run.calls.filter(id=>id==='1')).toHaveLength(1);
  expect(run.calls.filter(id=>id==='2')).toHaveLength(2);
  const promise=page.waitForEvent('download');await save.click();const download=await promise;
  expect(download.suggestedFilename()).toBe('跨页面下载测试歌单.zip');
  const files=archiveEntries(await readFile(await download.path()));
  expect([...files.keys()]).toEqual(['Task Song 1.m4a','Task Song 2.m4a','跨页面下载测试歌单.m3u8']);
  expect(files.get('Task Song 1.m4a')).toEqual(run.bytes);
  expect(files.get('Task Song 2.m4a')).toEqual(run.bytes);
  const portable=parseM3u(files.get('跨页面下载测试歌单.m3u8'),'跨页面下载测试歌单.m3u8');
  expect(portable.portable).toBe(true);
  expect(portable.entries.map(entry=>decodeURIComponent(entry.path.slice(2)))).toEqual(['Task Song 1.m4a','Task Song 2.m4a']);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  const box=await panel(page).boundingBox();expect(box.x).toBeGreaterThanOrEqual(0);expect(box.x+box.width).toBeLessThanOrEqual(width);
 });
 test(`can hide, reopen and cancel an in-progress task away from its playlist at ${width}px`,async({page})=>{
  await page.setViewportSize({width,height:900});
  const run=await fixture(page,'hold');
  try{
   await page.locator('#content [data-action="download-playlist"]').click();await run.entered;
   await expect(panel(page)).toBeHidden();
   await page.locator('#download-tasks').click();await expect(panel(page)).toBeVisible();
   await navigate(page,'home');await expect(panel(page)).toBeVisible();
   await panelButton(page,'hide-download-tasks').click();await expect(panel(page)).toBeHidden();
   await expect(page.locator('#download-tasks')).toBeFocused();
   await page.locator('#download-tasks').click();await expect(panel(page)).toBeVisible();
   await expect(panel(page).locator('[data-task-meter]')).toHaveJSProperty('value',1);
   await panelButton(page,'cancel-playlist-download').click();
   await expect(panel(page).locator('[data-task-progress]')).toContainText('已取消');
   await expect(panel(page).locator('[data-task-save]')).toBeHidden();
   await expect(panelButton(page,'retry-download-task')).toBeVisible();
   expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  }finally{run.release();}
 });
}
