import {expect,test} from '@playwright/test';
import {readFile} from 'node:fs/promises';
import {parseM3u} from '../public/m3u.js';
function entries(bytes){const files=new Map();let offset=0;while(bytes.readUInt32LE(offset)===0x04034b50){const size=bytes.readUInt32LE(offset+18),n=bytes.readUInt16LE(offset+26),e=bytes.readUInt16LE(offset+28),start=offset+30+n+e;files.set(bytes.toString('utf8',offset+30,offset+30+n),bytes.subarray(start,start+size));offset=start+size;}expect(bytes.readUInt32LE(offset)).toBe(0x02014b50);return files;}
async function fixture(page,order){
 const originals=await Promise.all([1,2].map(n=>readFile(new URL(`../public/assets/demo-${n}.m4a`,import.meta.url))));
 const tracks=[1,2].map(n=>({id:'baidu:'+n,provider:'baidu',title:'Manifest Song '+n,artist:'Fixture Artist',fileName:'#重复 50%20.m4a',src:'/api/baidu/stream?id='+n}));
 await page.addInitScript(({tracks,order})=>{if(!localStorage.getItem('groovebox.state.v1'))localStorage.setItem('groovebox.state.v1',JSON.stringify({settings:{demos:false,autoReadTags:false,autoMatchLyrics:false,onlineCover:false,artistImageEngine:false},tracks,playlists:[{id:'manifest-proof',name:'顺序证明',tracks:order}]}));},{tracks,order});
 const calls=[];
 await page.route('**/api/baidu/status',r=>r.fulfill({json:{configured:true,connected:true}}));
 await page.route('**/api/baidu/stream?**',r=>{const n=Number(new URL(r.request().url()).searchParams.get('id'));if(r.request().method()==='GET')calls.push(n);return r.fulfill({contentType:'audio/mp4',body:originals[n-1]});});
 await page.goto('/#playlist/manifest-proof');
 return {originals,calls};
}
async function download(page){
 await page.locator('#content [data-action="download-playlist"]').click();
 const save=page.locator('#content a[download="顺序证明.zip"]');await expect(save).toBeVisible();
 const downloading=page.waitForEvent('download');await save.click();return entries(await readFile(await(await downloading).path()));
}
test('includes the final URI names and duplicate playlist order, with an audio-only opt-out that persists',async({page})=>{
 const {originals,calls}=await fixture(page,['baidu:2','baidu:1','baidu:2']);
 await expect(page.locator('#zip-include-playlist')).toBeChecked();
 const files=await download(page);
 expect([...files.keys()]).toEqual(['#重复 50%20.m4a','#重复 50%20 (2).m4a','顺序证明.m3u8']);
 expect(files.get('#重复 50%20.m4a')).toEqual(originals[1]);expect(files.get('#重复 50%20 (2).m4a')).toEqual(originals[0]);
 const manifest=files.get('顺序证明.m3u8');expect(manifest.toString('utf8')).toContain('#GROOVEBOX-PLAYLIST:1');
 const parsed=parseM3u(manifest,'顺序证明.m3u8');
 expect(parsed.entries.map(e=>decodeURIComponent(e.path.slice(2)))).toEqual(['#重复 50%20.m4a','#重复 50%20 (2).m4a','#重复 50%20.m4a']);
 expect(calls).toEqual([2,1]);
 await page.locator('#zip-include-playlist').uncheck();
 await expect(page.locator('#content a[download="顺序证明.zip"]')).toHaveCount(0);
 await page.reload();await expect(page.locator('#zip-include-playlist')).not.toBeChecked();
 const audioOnly=await download(page);
 expect([...audioOnly.keys()]).toEqual(['#重复 50%20.m4a','#重复 50%20 (2).m4a']);
 expect(audioOnly.get('#重复 50%20.m4a')).toEqual(originals[1]);expect(audioOnly.get('#重复 50%20 (2).m4a')).toEqual(originals[0]);
 expect(calls).toEqual([2,1]);
});
test('rejects more than ten thousand M3U8 occurrences before fetching any audio',async({page})=>{
 test.setTimeout(60_000);
 const {calls}=await fixture(page,Array(10_001).fill('baidu:1'));
 await page.locator('#content [data-action="download-playlist"]').click();
 await expect(page.locator('#toast')).toContainText('10,000');
 await expect(page.locator('#toast')).toContainText('仅下载音频');
 expect(calls).toEqual([]);
 await expect(page.locator('#content a[download="顺序证明.zip"]')).toHaveCount(0);
});
