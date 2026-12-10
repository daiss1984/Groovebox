import {expect,test} from '@playwright/test';
import {readFile} from 'node:fs/promises';
import {buildPlaylistArchive} from '../public/playlist-download.js';
function unpack(zip){
 const files=new Map();let offset=0;
 while(zip.readUInt32LE(offset)===0x04034b50){
  const size=zip.readUInt32LE(offset+18),end=offset+30+zip.readUInt16LE(offset+26),start=end+zip.readUInt16LE(offset+28);
  files.set(zip.toString('utf8',offset+30,end),zip.subarray(start,start+size));offset=start+size;
 }
 expect(zip.readUInt32LE(offset)).toBe(0x02014b50);return files;
}

test('imports the actual ZIP M3U8 as an ordered local playlist without losing special filenames or repeats',async({page})=>{
 test.setTimeout(60000);
 const names=['#开始.m4a','50 live.m4a','50%20live.m4a','Artist & Friend.m4a','同名.m4a','同名.m4a'];
 const originals=await Promise.all(names.map((name,index)=>readFile(new URL(`../public/assets/demo-${index+1}.m4a`,import.meta.url))));
 const source=names.map((name,index)=>({id:String(index),name,blob:new Blob([originals[index]],{type:'audio/mp4'})}));
 const order=['5','1','0','2','5','4','3'];
 const archive=unpack(Buffer.from(await (await buildPlaylistArchive(source,{playlist:{name:'可携带顺序歌单',order}})).arrayBuffer()));
 const manifest=[...archive.keys()].find(name=>name.endsWith('.m3u8'));
 const audio=[...archive.entries()].filter(([name])=>!name.endsWith('.m3u8'));
 await page.addInitScript(()=>{
  if(!localStorage.getItem('groovebox.state.v1'))localStorage.setItem('groovebox.state.v1',JSON.stringify({settings:{demos:false,autoMatchLyrics:false,onlineCover:false,artistImageEngine:false}}));
 });
 await page.goto('/#songs');
 await page.locator('#import-files').setInputFiles(audio.map(([name,buffer])=>({name,mimeType:'audio/mp4',buffer})));
 await expect(page.locator('#content tr[data-track]')).toHaveCount(6);
 const locals=await page.evaluate(async()=> (await (await import('/library.js')).hydrateLocals()).map(({id,path})=>({id,path})));
 const idBySource=new Map(audio.map(([name,buffer])=>{
  const index=originals.findIndex(original=>original.equals(buffer));expect(index).toBeGreaterThanOrEqual(0);
  const track=locals.find(track=>track.path===name||track.path.endsWith('/'+name));expect(track).toBeTruthy();return [String(index),track.id];
 }));
 await page.locator('#import-m3u-file').setInputFiles({name:manifest,mimeType:'audio/x-mpegurl',buffer:archive.get(manifest)});
 await expect(page).toHaveURL(/#playlist(?:%2[fF]|\/)/);
 const rows=page.locator('#content tr[data-track]');await expect(rows).toHaveCount(order.length);
 expect(await rows.evaluateAll(rows=>rows.map(row=>row.dataset.track))).toEqual(order.map(id=>idBySource.get(id)));
 await rows.nth(4).locator('.track-main').press('Enter');
 await expect.poll(()=>page.locator('#audio').evaluate(audio=>!audio.paused&&audio.currentTime>.1)).toBe(true);
 await page.reload();await expect(rows).toHaveCount(order.length);
 expect(await rows.evaluateAll(rows=>rows.map(row=>row.dataset.track))).toEqual(order.map(id=>idBySource.get(id)));
});
