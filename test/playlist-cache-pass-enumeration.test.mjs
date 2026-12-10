import test from 'node:test';
import assert from 'node:assert/strict';
import {playlistCachePassMarkerPrefix as prefix,readPlaylistCachePass,recordPlaylistCacheAttempt} from '../public/playlist-cache-pass.js';

class SharedStorage {
 constructor(entries){this.entries=entries;}
 get length(){return this.entries.size;}
 key(index){this.beforeKey?.(index);return [...this.entries.keys()][index]??null;}
 getItem(key){return this.entries.get(key)??null;}
 setItem(key,value){this.entries.set(key,value);}
 removeItem(key){this.entries.delete(key);}
}

test('a peer pruning older generations cannot hide a current attempted track during enumeration',()=>{
 const entries=new Map([[prefix+'1:old','1'],[prefix+'2:already-attempted','1']]);
 const reader=new SharedStorage(entries),peer=new SharedStorage(entries);
 reader.beforeKey=index=>{
  if(index!==1)return;
  reader.beforeKey=undefined;
  assert.deepEqual(readPlaylistCachePass(2,peer),new Set(['already-attempted']));
 };
 assert.deepEqual(readPlaylistCachePass(2,reader),new Set(['already-attempted']));
});

test('same-count peer pruning and recording cannot hide a current attempted track',()=>{
 const entries=new Map([[prefix+'1:old','1'],[prefix+'2:already-attempted','1']]);
 const reader=new SharedStorage(entries),peer=new SharedStorage(entries);
 reader.beforeKey=index=>{
  if(index!==1)return;
  reader.beforeKey=undefined;
  readPlaylistCachePass(2,peer);
  recordPlaylistCacheAttempt(2,'new-attempt',peer);
 };
 assert.deepEqual(readPlaylistCachePass(2,reader),new Set(['already-attempted','new-attempt']));
});

test('bounded rescans retain observed attempts and explicit resets under continuous key churn',()=>{
 const entries=new Map([[prefix+'2:already-attempted','1'],[prefix+'2:reset','0'],
  ['groovebox.playlist-cache-pass.v1',JSON.stringify({generation:2,attempted:['reset']})],[prefix+'1:noise-0','1']]);
 const reader=new SharedStorage(entries);
 let round=0,keyReads=0;
 reader.beforeKey=index=>{
  keyReads++;
  if(index!==0)return;
  entries.delete(prefix+'1:noise-'+round);
  entries.set(prefix+'1:noise-'+(++round),'1');
 };
 assert.deepEqual(readPlaylistCachePass(2,reader),new Set(['already-attempted']));
 assert.equal(round,4);
 assert.equal(keyReads,16);
 assert.equal(entries.get(prefix+'2:reset'),'0');
});
