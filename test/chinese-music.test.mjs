import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createChineseMusicHandler } from '../server/chinese-music.mjs';

async function search(handler, query, method = 'GET') {
  let status;
  let body;
  const response = {
    writeHead(code) { status = code; return this; },
    end(value) { body = value && JSON.parse(value); },
  };
  const url = new URL('/api/discover/chinese-music?' + new URLSearchParams({ q: query }), 'http://localhost');
  await handler({ method }, response, url);
  return { status, body };
}

test('indexes official channel releases, skips teasers, and keeps featured songs during feed failures', async () => {
  const fetches = [];
  const entry = (id, title) => '<entry><yt:videoId>' + id + '</yt:videoId><title>' + title +
    '</title><author><name>測試唱片</name></author></entry>';
  const handler = createChineseMusicHandler({ loadFeeds: true, apiKey: '', fetchImpl: async url => {
    fetches.push(url);
    if (url.searchParams.get('channel_id') !== 'UC8CU5nVhCQIdAGrFFp4loOQ') throw new Error('Feed temporarily unavailable');
    return new Response('<feed>' + entry('abcdefghijk', '測試新曲 Official MV') +
      entry('lmnopqrstuv', '測試新曲 MV 預告') + '</feed>');
  } });
  assert.equal((await search(handler, '')).body.songs.length, 6);
  assert.equal(fetches.length, 0);
  const [recent, featured] = await Promise.all([search(handler, '测试新曲'), search(handler, '周杰伦 青花瓷')]);
  assert.deepEqual(recent.body.songs.map(song => song.id), ['abcdefghijk']);
  assert.deepEqual(featured.body.songs.map(song => song.id), ['Z8Mqw0b9ADs']);
  assert.equal(new Set(fetches.map(url => url.href)).size, fetches.length);
  assert.ok(fetches.every(url => url.origin === 'https://www.youtube.com' && url.pathname === '/feeds/videos.xml'));
  const count = fetches.length;
  await search(handler, '測試新曲');
  assert.equal(fetches.length, count);
  assert.equal((await search(handler, '字'.repeat(81))).status, 400);
  assert.equal((await search(handler, '晴天', 'POST')).status, 405);
});

test('adds YouTube matches from official uploaders and licensed partners when broad search is configured', async () => {
  const names = {
    official: 'AAAAAAAAAAA', partner: 'BBBBBBBBBBB', reupload: 'CCCCCCCCCCC',
    blocked: 'DDDDDDDDDDD', japanese: 'EEEEEEEEEEE', featured: 'DYptgVvkVLQ',
  };
  const video = (id, {
    title = '未收錄的華語歌', channelId = 'partner', audioLanguage = 'zh-TW', licensedContent = true, embeddable = true,
  } = {}) => ({
    id,
    snippet: { title, channelId, channelTitle: 'Official Artist', defaultAudioLanguage: audioLanguage,
      categoryId: '10', liveBroadcastContent: 'none' },
    status: { embeddable, privacyStatus: 'public' },
    contentDetails: { licensedContent },
  });
  const calls = [];
  const handler = createChineseMusicHandler({ loadFeeds: false, apiKey: 'fake-test-key', fetchImpl: async (url, options) => {
    calls.push(url.pathname);
    assert.equal(url.origin, 'https://www.googleapis.com');
    assert.equal(options.headers['x-goog-api-key'], 'fake-test-key');
    assert.equal(url.searchParams.has('key'), false);
    if (url.pathname.endsWith('/search')) {
      assert.equal(url.searchParams.get('q'), '周杰伦 晴天');
      assert.equal(url.searchParams.get('videoEmbeddable'), 'true');
      return Response.json({ items: Object.values(names).map(videoId => ({ id: { videoId } })) });
    }
    return Response.json({ items: [
      video(names.partner),
      video(names.official, { channelId: 'UC8CU5nVhCQIdAGrFFp4loOQ', licensedContent: false }),
      video(names.reupload, { licensedContent: false }),
      video(names.blocked, { embeddable: false }),
      video(names.japanese, { audioLanguage: 'ja' }),
      video(names.featured, { title: '晴天' }),
    ] });
  } });
  const [first, second] = await Promise.all([search(handler, '周杰倫 晴天'), search(handler, '周杰伦  晴天')]);
  assert.deepEqual(first.body, second.body);
  assert.equal(first.body.youtubeSearch, 'active');
  assert.deepEqual(first.body.songs.map(song => song.id), [names.featured, names.official, names.partner]);
  assert.equal(first.body.songs[0].artist, '周杰倫 Jay Chou');
  assert.deepEqual(calls, ['/youtube/v3/search', '/youtube/v3/videos']);
});

test('keeps indexed results and backs off when YouTube rejects a live search', async () => {
  let calls = 0;
  const handler = createChineseMusicHandler({ loadFeeds: false, apiKey: 'fake-test-key', fetchImpl: async () => {
    calls++;
    return new Response(null, { status: 403 });
  } });
  const first = await search(handler, '晴天');
  const next = await search(handler, '七里香');
  assert.equal(first.body.youtubeSearch, 'unavailable');
  assert.equal(first.body.songs[0].id, 'DYptgVvkVLQ');
  assert.equal(next.body.songs[0].id, 'Bbp9ZaJD_eA');
  assert.equal(calls, 1);
});
