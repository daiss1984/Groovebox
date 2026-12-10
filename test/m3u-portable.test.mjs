import assert from 'node:assert/strict';
import test from 'node:test';
import {buildPlaylistArchive} from '../public/playlist-download.js';
import {parseM3u,matchM3u} from '../public/m3u.js';
const encode=text=>new TextEncoder().encode(text);
const local=(id,path)=>({id,path,provider:'local',artist:'Fixture',title:'Fixture'});
function entriesFromZip(bytes){
 const files=new Map();let cursor=0;
 while(bytes.readUInt32LE(cursor)===0x04034b50){
  const size=bytes.readUInt32LE(cursor+18),nameEnd=cursor+30+bytes.readUInt16LE(cursor+26);
  const start=nameEnd+bytes.readUInt16LE(cursor+28);
  files.set(bytes.toString('utf8',cursor+30,nameEnd),bytes.subarray(start,start+size));cursor=start+size;
 }
 assert.equal(bytes.readUInt32LE(cursor),0x02014b50);return files;
}

test('roundtrips portable ZIP final filenames, URI collisions and repeated playlist occurrences',async()=>{
 const names=['50 live.m4a','50%20live.m4a','#中文.m4a','same.m4a','same.m4a'];
 const files=names.map((name,index)=>({id:String(index),name,blob:new Blob([String(index)])}));
 const order=['2','0','1','4','3','4','0'];
 const zip=entriesFromZip(Buffer.from(await (await buildPlaylistArchive(files,{playlist:{name:'Portable',order}})).arrayBuffer()));
 const manifest=zip.get('Portable.m3u8');assert.ok(manifest);
 const parsed=parseM3u(manifest,'Portable.m3u8');assert.equal(parsed.portable,true);
 const audioNames=[...zip.keys()].filter(name=>!name.endsWith('.m3u8'));
 const catalog=audioNames.map(name=>local(zip.get(name).toString(), 'Extracted/'+name));
 const output=matchM3u(parsed.entries,catalog,'http://127.0.0.1:5523',{portable:parsed.portable});
 assert.deepEqual(output,{trackIds:order,skipped:0});
 assert.deepEqual(matchM3u([{path:'50%20live.m4a'},{path:'50%20live.m4a'}],catalog),{trackIds:['1'],skipped:1});
});

test('only the exact portable marker enables URI semantics and portable matching is local-only',()=>{
 const catalog=[local('space','Imported/50 live.m4a'),local('literal','Imported/50%20live.m4a')];
 for(const marker of ['', '#GROOVEBOX-PLAYLIST:2','#groovebox-playlist:1','#GROOVEBOX-PLAYLIST:01']){
  assert.equal(parseM3u(encode('#EXTM3U\n'+marker+'\n./50%20live.m4a'),'other.m3u8').portable,undefined);
 }
 const parsed=parseM3u(encode('#EXTM3U\n#GROOVEBOX-PLAYLIST:1\n./50%20live.m4a\n./50%2520live.m4a'),'portable.m3u8');
 assert.deepEqual(matchM3u(parsed.entries,[...catalog,{id:'remote',provider:'navidrome',title:'Fixture',artist:'Fixture',src:'/api/sources/fixture/stream?id=one',playlistLocation:'Imported/50 live.m4a'}],undefined,{portable:true}),{trackIds:['space','literal'],skipped:0});
});

test('portable references reject traversal, URLs, malformed encoding and encoded separators without tag fallback',()=>{
 const rejected=['../safe.m4a','./../safe.m4a','/safe.m4a','https://example.test/safe.m4a','file:///safe.m4a',
  './%2Fsafe.m4a','./%5csafe.m4a','./%2e%2e','./%00safe.m4a','./%0asafe.m4a','./C%3Asafe.m4a',
  './%ZZsafe.m4a','./%ffsafe.m4a','./safe.m4a#fragment','./safe.m4a?query','./safe file.m4a'];
 const catalog=[local('safe','Imported/safe.m4a'),local('literal','Imported/%2f.m4a')];
 assert.deepEqual(matchM3u(rejected.map(path=>({path,artist:'Fixture',detail:'Fixture'})),catalog,undefined,{portable:true}),{trackIds:[],skipped:rejected.length});
 assert.deepEqual(matchM3u([{path:'./%252f.m4a'}],catalog,undefined,{portable:true}),{trackIds:['literal'],skipped:0});
});
