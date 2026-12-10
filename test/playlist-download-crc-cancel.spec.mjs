import {expect,test} from '@playwright/test';
import {readFile} from 'node:fs/promises';

function archiveFiles(bytes){const files=new Map();let offset=0;while(bytes.readUInt32LE(offset)===0x04034b50){const size=bytes.readUInt32LE(offset+18),n=bytes.readUInt16LE(offset+26),e=bytes.readUInt16LE(offset+28),start=offset+30+n+e;files.set(bytes.toString('utf8',offset+30,offset+30+n),bytes.subarray(start,start+size));offset=start+size;}return files;}

test('cancels checksum work with a numeric DOMException code and retries with the original cached bytes',async({page})=>{
 const original=await readFile(new URL('../public/assets/demo-1.m4a',import.meta.url));
 const pageErrors=[];page.on('pageerror',error=>pageErrors.push(error.message));
 await page.addInitScript(()=>{
  if(!localStorage.getItem('groovebox.state.v1'))localStorage.setItem('groovebox.state.v1',JSON.stringify({
   settings:{demos:false,language:'en',autoReadTags:false,autoMatchLyrics:false,onlineCover:false,artistImageEngine:false},
   tracks:[{id:'baidu:730',provider:'baidu',title:'CRC Hold Song',fileName:'crc-original.m4a',src:'/api/baidu/stream?id=730'}],
   playlists:[{id:'crc-case',name:'CRC cancellation',tracks:['baidu:730']}],
  }));
  window.crcUnhandled=[];
  window.addEventListener('unhandledrejection',event=>window.crcUnhandled.push(String(event.reason)));
  const stream=Blob.prototype.stream;let holdNext=true;
  Blob.prototype.stream=function(){
   if(!holdNext||this.type!=='audio/mp4')return stream.call(this);
   holdNext=false;window.crcHeld=true;
   const reader=stream.call(this).getReader();let cancelled=false,release;
   const gate=new Promise(resolve=>{release=resolve;});
   return new ReadableStream({
    async pull(controller){await gate;if(cancelled)return;const part=await reader.read();if(cancelled)return;if(part.done)controller.close();else controller.enqueue(part.value);},
    cancel(reason){cancelled=true;window.crcStreamCancelled=true;release();return reader.cancel(reason);},
   });
  };
 });
 if(process.env.GROOVEBOX_CRC_CANCEL_REPLAY==='1'){
  await page.route('**/app.js',async route=>{
   const response=await route.fetch();const body=await response.text();
   const guard="typeof error?.code === 'string' && error.code.startsWith('playlist-manifest-')";
   if(!body.includes(guard))throw new Error('Expected fixed manifest error guard for isolated replay');
   await route.fulfill({response,body:body.replace(guard,"error?.code?.startsWith('playlist-manifest-')")});
  });
 }
 let requests=0;
 await page.route('**/api/baidu/status',route=>route.fulfill({json:{configured:true,connected:true}}));
 await page.route('**/api/baidu/stream?**',route=>{if(route.request().method()==='GET')requests++;return route.fulfill({contentType:'audio/mp4',body:original});});
 await page.goto('/#playlist/crc-case');
 await page.locator('#content [data-action="download-playlist"]').click();
 await page.waitForFunction(()=>window.crcHeld===true);
 expect(requests).toBe(1);
 // The network copy has finished and was persisted; only checksum streaming is held.
 await page.evaluate(()=>{location.hash='settings';});
 const panel=page.locator('#download-task-panel');await expect(panel).toBeVisible();
 await expect(panel.locator('[data-task-detail]')).toContainText('Checking original audio: crc-original.m4a');
 await panel.locator('[data-action="cancel-playlist-download"]').click();
 await expect(panel.locator('[data-task-progress]')).toHaveText('Playlist download canceled.');
 expect(await page.evaluate(()=>window.crcStreamCancelled)).toBe(true);
 await expect(panel.locator('[data-task-save]')).toBeHidden();
 expect(pageErrors).toEqual([]);expect(await page.evaluate(()=>window.crcUnhandled)).toEqual([]);
 await panel.locator('[data-action="retry-download-task"]').click();
 const save=panel.locator('[data-task-save]');await expect(save).toBeVisible();
 const downloading=page.waitForEvent('download');await save.click();
 const files=archiveFiles(await readFile(await(await downloading).path()));
 expect([...files.keys()]).toEqual(['crc-original.m4a','CRC cancellation.m3u8']);
 expect(files.get('crc-original.m4a')).toEqual(original);
 expect(requests).toBe(1);
 expect(pageErrors).toEqual([]);expect(await page.evaluate(()=>window.crcUnhandled)).toEqual([]);
});
