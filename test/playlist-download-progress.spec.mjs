import {expect,test} from '@playwright/test';

test('lets a timer cancel a large original-file checksum before the file is archived',async({page})=>{
 await page.goto('/assets/cover-1.jpg');
 const result=await page.evaluate(async()=>{
  const {buildPlaylistArchive}=await import('/playlist-download.js');
  const controller=new AbortController();
  const size=32*1024*1024;
  let timerFired=false,started=false,last,completed=0;
  let timer;
  try{
   await buildPlaylistArchive([{name:'large-original.flac',blob:new Blob([new Uint8Array(size)])}],{
    signal:controller.signal,
    onEntryProgress(value){
     last=value;
     if(!started){started=true;timer=setTimeout(()=>{timerFired=true;controller.abort();},0);}
    },
    onProgress(){completed++;},
   });
   return {error:null,timerFired,last,completed,size};
  }catch(error){return {error:error.name,timerFired,last,completed,size};}
  finally{clearTimeout(timer);}
 });
 expect(result.error).toBe('AbortError');
 expect(result.timerFired).toBe(true);
 expect(result.completed).toBe(0);
 expect(result.last).toMatchObject({processed:0,total:1,bytes:0,name:'large-original.flac',totalBytes:result.size});
 expect(result.last.readBytes).toBeLessThan(result.size);
});

test('keeps active checksum bytes separate from completed file bytes across entries',async({page})=>{
 await page.goto('/assets/cover-1.jpg');
 const result=await page.evaluate(async()=>{
  const {buildPlaylistArchive}=await import('/playlist-download.js');
  const starts=[],ends=[],completed=[];
  const archive=await buildPlaylistArchive([
   {name:'first.flac',blob:new Blob([new Uint8Array(10*1024*1024)])},
   {name:'second.wav',blob:new Blob(['original'])},
  ],{
   onEntryProgress(value){if(value.readBytes===0)starts.push(value);if(value.readBytes===value.totalBytes)ends.push(value);},
   onProgress(value){completed.push(value);},
  });
  return {starts,ends,completed,type:archive.type};
 });
 expect(result.type).toBe('application/zip');
 expect(result.starts).toEqual([
  {processed:0,total:2,bytes:0,name:'first.flac',readBytes:0,totalBytes:10*1024*1024},
  {processed:1,total:2,bytes:10*1024*1024,name:'second.wav',readBytes:0,totalBytes:8},
 ]);
 expect(result.ends.map(entry=>[entry.readBytes,entry.bytes])).toEqual([[10*1024*1024,0],[8,10*1024*1024]]);
 expect(result.completed.map(entry=>[entry.processed,entry.bytes])).toEqual([[1,10*1024*1024],[2,10*1024*1024+8]]);
});
