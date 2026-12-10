import test from 'node:test';
import assert from 'node:assert/strict';
import {CacheIntentError,cacheIntentKey,normalizeCacheIntent,readCacheIntent,writeCacheIntent} from '../public/cache-intent.js';

const legacy='groovebox.state.v1';
const restored='groovebox.state.restore.0da46fbc-bdb6-416e-90f5-21b85c5d0c1e';
class Storage {
 values=new Map();
 reads=[];writes=[];
 getItem(key){this.reads.push(key);return this.values.get(key)??null;}
 setItem(key,value){this.writes.push([key,value]);this.values.set(key,value);}
}
const fault=code=>error=>error instanceof CacheIntentError&&error.code===code;

test('publishes normalized intent in one independent key which stale playback saves cannot overwrite',()=>{
 const storage=new Storage();
 const result=writeCacheIntent(legacy,{cachedPlaylistIds:['first','first',null,'','second'],cacheExclusions:['song:1',false,'song:1'],secret:'omitted'},storage);
 assert.deepEqual(result,{cachedPlaylistIds:['first','second'],cacheExclusions:['song:1']});
 assert.equal(storage.writes.length,1);
 assert.deepEqual(JSON.parse(storage.writes[0][1]),result);
 storage.setItem(legacy,JSON.stringify({cachedPlaylistIds:['outdated'],cacheExclusions:[],position:80}));
 assert.deepEqual(readCacheIntent(legacy,storage),result);
 assert.equal(storage.values.has(legacy),true);
 assert.equal(storage.writes[0][1].includes('secret'),false);
});

test('keeps captured scopes isolated, never migrates on read, and reports true absence',()=>{
 const storage=new Storage();
 assert.equal(readCacheIntent(legacy,storage),undefined);
 assert.equal(storage.writes.length,0);
 writeCacheIntent(legacy,{cachedPlaylistIds:['old'],cacheExclusions:[]},storage);
 writeCacheIntent(restored,{cachedPlaylistIds:['restored'],cacheExclusions:['song:new']},storage);
 const writes=storage.writes.length;
 assert.deepEqual(readCacheIntent(legacy,storage),{cachedPlaylistIds:['old'],cacheExclusions:[]});
 assert.deepEqual(readCacheIntent(restored,storage),{cachedPlaylistIds:['restored'],cacheExclusions:['song:new']});
 assert.equal(storage.writes.length,writes);
});

test('rejects foreign keys and malformed persisted intent instead of falling back to stale playback state',()=>{
 const storage=new Storage();
 for(const scope of ['',null,'random-key','groovebox.state.restore.0da46fbc-bdb6-816e-90f5-21b85c5d0c1e']){
  assert.throws(()=>readCacheIntent(scope,storage),fault('cache-intent-scope'));
  assert.throws(()=>writeCacheIntent(scope,{},storage),fault('cache-intent-scope'));
 }
 assert.equal(storage.reads.length,0);assert.equal(storage.writes.length,0);
 for(const raw of ['{','null','[]','42','{}','{"cachedPlaylistIds":[],"cacheExclusions":null}','{"cachedPlaylistIds":[1],"cacheExclusions":[]}','{"cachedPlaylistIds":[],"cacheExclusions":[""]}']){
  storage.values.set(cacheIntentKey(legacy),raw);
  assert.throws(()=>readCacheIntent(legacy,storage),fault('cache-intent-invalid'));
  assert.equal(storage.values.get(cacheIntentKey(legacy)),raw);
 }
 assert.equal(storage.writes.length,0);
});

test('returns typed storage failures and preserves the previous complete decision when writes are denied',()=>{
 const storage=new Storage();const before={cachedPlaylistIds:['kept'],cacheExclusions:['song:kept']};
 writeCacheIntent(legacy,before,storage);
 const quota=new DOMException('Fixture quota','QuotaExceededError');
 storage.setItem=()=>{throw quota;};
 assert.throws(()=>writeCacheIntent(legacy,{cachedPlaylistIds:[],cacheExclusions:[]},storage),error=>fault('cache-intent-storage')(error)&&error.cause===quota);
 assert.deepEqual(readCacheIntent(legacy,storage),before);
 const denied=new DOMException('Fixture denial','SecurityError');
 storage.getItem=()=>{throw denied;};
 assert.throws(()=>readCacheIntent(legacy,storage),error=>fault('cache-intent-storage')(error)&&error.cause===denied);
});

test('normalizes and reads detached arrays without mutating caller data',()=>{
 const source={cachedPlaylistIds:['playlist name','playlist name','second'],cacheExclusions:['local: Filename.m4a']};
 const normalized=normalizeCacheIntent(source);
 normalized.cachedPlaylistIds.push('later');
 assert.deepEqual(source.cachedPlaylistIds,['playlist name','playlist name','second']);
 const storage=new Storage();writeCacheIntent(legacy,source,storage);
 const first=readCacheIntent(legacy,storage);first.cacheExclusions.length=0;
 assert.deepEqual(readCacheIntent(legacy,storage).cacheExclusions,['local: Filename.m4a']);
 assert.deepEqual(normalizeCacheIntent(undefined),{cachedPlaylistIds:[],cacheExclusions:[]});
});
