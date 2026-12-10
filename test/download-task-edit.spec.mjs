import {expect,test} from '@playwright/test';
import {readFile} from 'node:fs/promises';

test('does not present a stale ZIP after a song is removed from its playlist',async({page})=>{
 const bytes=await readFile(new URL('../public/assets/demo-1.m4a',import.meta.url));
 const tracks=['1','2'].map(id=>({id:'baidu:'+id,provider:'baidu',title:'Edit Song '+id,fileName:id+'.m4a',src:'/api/baidu/stream?id='+id}));
 await page.addInitScript(tracks=>{
  if(!localStorage.getItem('groovebox.state.v1'))localStorage.setItem('groovebox.state.v1',JSON.stringify({
   settings:{demos:false,autoReadTags:false,autoMatchLyrics:false,onlineCover:false,artistImageEngine:false},tracks,
   playlists:[{id:'edited-playlist',name:'Edited Playlist',tracks:tracks.map(track=>track.id)}],
  }));
 },tracks);
 await page.route('**/api/baidu/status',route=>route.fulfill({json:{configured:true,connected:true}}));
 await page.route('**/api/baidu/stream?**',route=>route.fulfill({contentType:'audio/mp4',body:bytes}));
 await page.goto('/#playlist/edited-playlist');
 await page.locator('#content [data-action="download-playlist"]').click();
 const original=page.locator('#content a[download="Edited Playlist.zip"]');
 await expect(original).toBeVisible();
 const originalUrl=await original.getAttribute('href');
 await page.locator('#content tr[data-track="baidu:1"] [data-action="track-menu"]').click();
 await page.getByRole('dialog').locator('[data-action="remove-from-playlist"]').click();
 await expect(page.locator('#content tr[data-track]')).toHaveCount(1);
 await expect(original).toHaveCount(0);
 expect(await page.evaluate(async url=>{try{await fetch(url);return true;}catch{return false;}},originalUrl)).toBe(false);
});
