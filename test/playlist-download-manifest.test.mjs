import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {mkdtemp,writeFile,readFile,readdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {promisify} from 'node:util';
import test from 'node:test';
import {buildPlaylistArchive} from '../public/playlist-download.js';
import {parseM3u} from '../public/m3u.js';
const exec=promisify(execFile);
const entry=(id,name,value='audio')=>({id,name,blob:new Blob([value])});
function unpack(bytes){
 const files=new Map();let offset=0;
 while(bytes.readUInt32LE(offset)===0x04034b50){
  const size=bytes.readUInt32LE(offset+18),nameSize=bytes.readUInt16LE(offset+26),extraSize=bytes.readUInt16LE(offset+28);
  const start=offset+30+nameSize+extraSize;
  files.set(bytes.toString('utf8',offset+30,offset+30+nameSize),bytes.subarray(start,start+size));offset=start+size;
 }
 assert.equal(bytes.readUInt32LE(offset),0x02014b50);return files;
}
test('archive M3U8 follows final safe names, original order and duplicate occurrences without duplicating audio',async()=>{
 const source=[{...entry('first','#开始 🎵.m4a','first'),title:'First\n#EXTINF:2,injected',artist:'Artist\rName',duration:123.25},entry('second','same.MP3','second'),entry('third','SAME.mp3','third')];
 const progress=[];const byteProgress=[];
 const zip=await buildPlaylistArchive(source,{playlist:{name:'旅行\n#fake',order:['third','first','third','second']},onProgress:p=>progress.push(p),onEntryProgress:p=>byteProgress.push(p)});
 const files=unpack(Buffer.from(await zip.arrayBuffer()));
 const names=[...files.keys()];
 assert.deepEqual(names,['#开始 🎵.m4a','same.MP3','SAME (2).mp3','旅行_#fake.m3u8']);
 source.forEach((audio,index)=>assert.deepEqual(files.get(names[index]),Buffer.from(index===0?'first':index===1?'second':'third')));
 const text=files.get(names[3]).toString('utf8');
 assert.ok(text.startsWith('#EXTM3U\n#GROOVEBOX-PLAYLIST:1\n#PLAYLIST:旅行#fake\n'));
 assert.ok(!text.includes('\r'));assert.equal(text.split('\n').filter(line=>line.startsWith('#EXTINF:')).length,4);
 const parsed=parseM3u(files.get(names[3]),names[3]);
 assert.deepEqual(parsed.entries.map(item=>decodeURIComponent(item.path.slice(2))),['SAME (2).mp3','#开始 🎵.m4a','SAME (2).mp3','same.MP3']);
 assert.match(parsed.entries[1].detail,/ArtistName - First#EXTINF:2,injected/);
 assert.deepEqual(progress.map(item=>item.processed),[1,2,3]);assert.equal(progress.at(-1).total,3);assert.equal(progress.at(-1).bytes,16);
 assert.ok(byteProgress.every(item=>item.processed<3&&item.total===3&&!item.name.endsWith('.m3u8')));
});
test('manifest shares filename namespace, escapes URI-sensitive filenames and is extracted by standard tools',async t=>{
 const directory=await mkdtemp(join(tmpdir(),'groovebox-manifest-'));
 try{
  const sources=[entry('a','order.m3u8','original'),entry('b','literal%20 #&.mp3','bytes')];
  const zip=await buildPlaylistArchive(sources,{playlist:{name:'order',order:['b','a','b']}});
  const path=join(directory,'archive.zip');await writeFile(path,Buffer.from(await zip.arrayBuffer()));
  try{await exec('unzip',['-t',path]);}catch(error){if(error.code==='ENOENT')return t.skip('System unzip is unavailable');throw error;}
  const target=join(directory,'unpacked');
  if(process.platform==='darwin')await exec('/usr/bin/ditto',['-x','-k',path,target]);else await exec('unzip',['-q',path,'-d',target]);
  assert.deepEqual((await readdir(target)).sort(),['literal%20 #&.mp3','order (2).m3u8','order.m3u8']);
  const text=await readFile(join(target,'order (2).m3u8'),'utf8');
  const parsed=parseM3u(new TextEncoder().encode(text),'order (2).m3u8');
  assert.deepEqual(parsed.entries.map(item=>item.path),['./literal%2520%20%23%26.mp3','./order.m3u8','./literal%2520%20%23%26.mp3']);
  for(const item of parsed.entries)assert.ok((await readFile(join(target,decodeURIComponent(item.path)))).length>0);
 }finally{await rm(directory,{recursive:true,force:true});}
});
test('rejects malformed, excessive, missing and ambiguous playlist references without publishing partial archives',async()=>{
 await assert.rejects(buildPlaylistArchive([],{playlist:null}),{name:'TypeError',code:'playlist-manifest-invalid-options'});
 await assert.rejects(buildPlaylistArchive([],{playlist:{order:['']}}),TypeError);
 await assert.rejects(buildPlaylistArchive([],{playlist:{order:Array(10_001).fill('a')}}),{name:'RangeError',code:'playlist-manifest-entry-limit'});
 await assert.rejects(buildPlaylistArchive(Array(65_535),{playlist:{order:[]}}),RangeError);
 await assert.rejects(buildPlaylistArchive([{name:'a.mp3',blob:new Blob(['a'])}],{playlist:{order:[]}}),TypeError);
 await assert.rejects(buildPlaylistArchive([entry('a','a.mp3'),entry('a','other.mp3')],{playlist:{order:['a']}}),{name:'TypeError',code:'playlist-manifest-audio-id'});
 await assert.rejects(buildPlaylistArchive([entry('a','a.mp3')],{playlist:{order:['missing']}}),{name:'RangeError',code:'playlist-manifest-missing-audio'});
 await assert.rejects(buildPlaylistArchive([{...entry('a','a.mp3'),title:'x'.repeat(1024*1024)}],{playlist:{order:['a']}}),{name:'RangeError',code:'playlist-manifest-size-limit'});
});
test('snapshots order and metadata options before asynchronous archive work',async()=>{
 const playlist={name:'original',order:['a','a']};
 const zip=await buildPlaylistArchive([entry('a','a.mp3')],{playlist,onEntryProgress(){playlist.name='changed';playlist.order.splice(0,2,'missing');}});
 const files=unpack(Buffer.from(await zip.arrayBuffer()));
 assert.ok(files.has('original.m3u8'));assert.equal(parseM3u(files.get('original.m3u8'),'original.m3u8').entries.length,2);
});

test('reserves ZIP32 space for the manifest before returning an archive',async()=>{
 class NearZip32Limit extends Blob { get size(){return 0xffffff80;} }
 const source={id:'a',name:'a.mp3',blob:new NearZip32Limit()};
 await assert.rejects(buildPlaylistArchive([source],{playlist:{name:'order',order:['a']}}),RangeError);
});

test('retains the current audio identity and metadata if a progress observer mutates its source object',async()=>{
 const audio={...entry('a','a.mp3'),title:'Before',artist:'Original',duration:12};
 const zip=await buildPlaylistArchive([audio],{playlist:{name:'snapshot',order:['a']},onEntryProgress(){audio.id='changed';audio.title='Changed';audio.artist='Other';audio.duration=99;}});
 const files=unpack(Buffer.from(await zip.arrayBuffer()));
 const text=files.get('snapshot.m3u8').toString('utf8');
 assert.match(text,/#EXTINF:12,Original - Before\n\.\/a\.mp3/);
 assert.ok(!text.includes('Changed'));
});
