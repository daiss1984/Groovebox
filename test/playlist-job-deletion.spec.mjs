import {expect,test} from '@playwright/test';
import {readFile} from 'node:fs/promises';

const source = id => '/api/baidu/stream?id='+id;
const song = id => ({id:'baidu:'+id,provider:'baidu',title:'Job deletion '+id,artist:'Fixture',fileName:'Job deletion '+id+'.m4a',src:source(id)});
async function startFixture(page,context){
  // Opt-in diagnostic replay of the old per-track capture. Never rewrites product files.
  if(process.env.GROOVEBOX_OLD_JOB_TOKEN==='1')await page.route('**/app.js',async route=>{
    const response=await route.fetch();
    const body=(await response.text()).replace('deletionToken: deletionTokens.get(track.id),','')
      .replace('const deletionToken = deletionTokens.get(track.id);','const deletionToken = await offlineTrackDeletionToken(track.id);');
    await route.fulfill({response,body});
  });
  const bytes=await readFile(new URL('../public/assets/demo-1.m4a',import.meta.url));
  const held=Promise.withResolvers(),entered=Promise.withResolvers();
  const requests=[];
  await page.route('**/api/baidu/status',route=>route.fulfill({json:{configured:true,connected:true}}));
  await page.route('**/api/baidu/stream?**',async route=>{
    const id=new URL(route.request().url()).searchParams.get('id');
    if(route.request().method()==='GET')requests.push(id);
    if(id==='1'){entered.resolve();await held.promise;}
    return route.fulfill({contentType:'audio/mp4',body:bytes}).catch(()=>{});
  });
  await page.goto('/assets/cover-1.jpg');
  await page.evaluate(async({tracks,bytes})=>{
    localStorage.setItem('groovebox.state.v1',JSON.stringify({
      settings:{demos:false,autoReadTags:false,autoMatchLyrics:false,onlineCover:false,artistImageEngine:false},
      tracks,playlists:[{id:'job-deletion',name:'Future member deletion',tracks:tracks.map(track=>track.id)}],
    }));
    const offline=await import('/offline.js');
    await offline.saveOfflineTrack(tracks[1],new Blob([new Uint8Array(bytes)],{type:'audio/mp4'}));
  },{tracks:[song('1'),song('2')],bytes:[...bytes]});
  const peer=await context.newPage();await peer.goto('/assets/cover-1.jpg');
  await page.goto('/#playlist/job-deletion');
  await expect(page.locator('[data-playlist-cache-status]')).toContainText('已缓存 1 / 2');
  return {requests,entered:entered.promise,release:held.resolve,peer};
}
async function cached(page,id){return page.evaluate(async id=>Boolean(await(await import('/offline.js')).readOfflineBlob(id)),id);}
async function removeFuture(peer){await peer.evaluate(async()=>{await(await import('/offline.js')).removeOffline('baidu:2');});expect(await cached(peer,'baidu:2')).toBe(false);}

test('one-shot precache cannot recreate a future cached member deleted by another page after the job starts',async({page,context})=>{
 const run=await startFixture(page,context);
 try{
  await page.locator('[data-action="precache-playlist"]').click();await run.entered;
  await removeFuture(run.peer);run.release();
  await expect(page.locator('#toast')).toContainText(/预缓存完成|已停止本次预缓存/);
  expect(await cached(run.peer,'baidu:1')).toBe(true);
  expect(await cached(run.peer,'baidu:2')).toBe(false);
  expect(run.requests).toEqual(['1']);
 }finally{run.release();await run.peer.close();}
});

test('a ZIP job cannot fetch and recreate a future member deleted in a peer while an earlier song is pending',async({page,context})=>{
 const run=await startFixture(page,context);
 try{
  await page.locator('[data-action="download-playlist"]').click();await run.entered;
  await removeFuture(run.peer);run.release();
  await expect(page.locator('#toast')).toContainText('此歌曲的离线副本已在其他页面删除');
  await expect(page.locator('#content [data-action="download-playlist"]')).toBeEnabled();
  expect(await cached(run.peer,'baidu:1')).toBe(true);
  expect(await cached(run.peer,'baidu:2')).toBe(false);
  expect(run.requests).toEqual(['1']);
  await expect(page.locator('#content a[download$=".zip"]')).toHaveCount(0);
 }finally{run.release();await run.peer.close();}
});
