import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { dirname } from 'node:path';
import { expect, test } from '@playwright/test';

const ffmpeg = process.env.FFMPEG_PATH;

test('seeks a real WebDAV video independently of the music timeline', async ({ page }, testInfo) => {
  test.skip(!ffmpeg, 'Set FFMPEG_PATH to generate the H.264 MP4 fixture');
  await page.addInitScript(() => {
    const session = navigator.mediaSession;
    if (!session?.setActionHandler) return;
    const register = session.setActionHandler.bind(session);
    session.setActionHandler = (action, handler) => {
      register(action, handler);
      if (action === 'seekto') window.seekActiveMedia = seekTime => handler({ seekTime });
    };
  });
  const path = testInfo.outputPath('seek-fixture.mp4');
  await mkdir(dirname(path), { recursive: true });
  execFileSync(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=24:duration=6',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-g', '24', '-movflags', '+faststart', path], { timeout: 10000 });
  const bytes = await readFile(path);
  const videoPath = '/share/seek-fixture.mp4';
  const receivedRanges = [];
  const upstream = createServer((req, res) => {
    if (req.method === 'PROPFIND' && req.url === '/share/') {
      req.resume();
      return res.writeHead(207, { 'Content-Type': 'application/xml' }).end(`<d:multistatus xmlns:d="DAV:">
        <d:response><d:href>/share/</d:href><d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop>
        <d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>
        <d:response><d:href>${videoPath}</d:href><d:propstat><d:prop><d:displayname>网盘跳播测试.mp4</d:displayname>
        <d:resourcetype/><d:getcontenttype>video/mp4</d:getcontenttype><d:getcontentlength>${bytes.length}</d:getcontentlength>
        </d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>
      </d:multistatus>`);
    }
    if (req.url !== videoPath || !['GET', 'HEAD'].includes(req.method)) return res.writeHead(404).end();
    const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || '');
    const start = range ? Number(range[1]) : 0;
    const end = range?.[2] ? Math.min(Number(range[2]), bytes.length - 1) : bytes.length - 1;
    if (req.headers.range && (!range || start > end)) {
      return res.writeHead(416, { 'Content-Range': `bytes */${bytes.length}` }).end();
    }
    if (range) receivedRanges.push(req.headers.range);
    res.writeHead(range ? 206 : 200, {
      'Content-Type': 'video/mp4', 'Accept-Ranges': 'bytes', 'Content-Length': end - start + 1,
      ...(range && { 'Content-Range': `bytes ${start}-${end}/${bytes.length}` }),
    }).end(req.method === 'GET' ? bytes.subarray(start, end + 1) : undefined);
  });
  upstream.listen(0, '127.0.0.1');
  await once(upstream, 'listening');

  try {
    await page.goto('/#home');
    const mediaSupported = await page.evaluate(() => Boolean(document.createElement('video').canPlayType('video/mp4; codecs="avc1.64001e"')));
    test.skip(!mediaSupported, 'The browser cannot natively play H.264');
    const registered = await page.evaluate(async url => {
      const response = await fetch('/api/sources', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'webdav', name: '跳播网盘', url }) });
      return { ok: response.ok, body: await response.json() };
    }, `http://127.0.0.1:${upstream.address().port}/share/`);
    expect(registered.ok, JSON.stringify(registered.body)).toBe(true);
    await page.reload();

    const audio = page.locator('#audio');
    const seek = page.locator('#seek');
    const nav = route => page.locator(`#sidebar [data-nav="${route}"]`);
    await page.getByRole('button', { name: '立即播放' }).click();
    await expect.poll(() => audio.evaluate(element => element.currentTime)).toBeGreaterThan(0.1);
    const musicDuration = await page.locator('#duration').textContent();
    await expect(seek).toBeVisible();

    await nav('videos').click();
    await expect(seek).toBeHidden();
    await page.locator('#video-folder').getByRole('button', { name: /跳播网盘/ }).click();
    await page.getByRole('button', { name: '网盘跳播测试.mp4', exact: true }).click();
    const video = page.locator('#cloud-video-panel video');
    const videoSeek = page.getByRole('slider', { name: '播放进度', exact: true });
    await expect(videoSeek).toBeEnabled();
    await expect(seek).toBeHidden();
    await expect.poll(() => video.evaluate(element => element.duration)).toBeCloseTo(6, 1);
    await expect.poll(() => video.evaluate(element => element.currentTime)).toBeGreaterThan(0.1);
    await expect.poll(() => audio.evaluate(element => element.paused)).toBe(true);
    const music = await audio.evaluate(element => ({ source: element.currentSrc, time: element.currentTime }));

    await page.locator('.video-transport').getByRole('button', { name: '暂停', exact: true }).click();
    const track = await videoSeek.boundingBox();
    await page.mouse.move(track.x + track.width * .35, track.y + track.height / 2);
    await page.mouse.down();
    await page.mouse.move(track.x + track.width * .75, track.y + track.height / 2, { steps: 4 });
    await page.mouse.up();
    await expect.poll(() => video.evaluate(element => element.seeking ? -1 : element.currentTime)).toBeCloseTo(4.5, 0);
    await expect.poll(() => video.evaluate(element => element.readyState)).toBeGreaterThanOrEqual(2);
    if (await page.evaluate(() => typeof window.seekActiveMedia === 'function')) {
      await page.evaluate(() => window.seekActiveMedia(2.5));
      await expect.poll(() => video.evaluate(element => element.seeking ? -1 : element.currentTime)).toBeCloseTo(2.5, 1);
    }
    await page.getByRole('button', { name: '视频全屏' }).click();
    await expect(page.locator('#cloud-video-panel')).toHaveAttribute('data-video-theater', '');
    await videoSeek.press('Home');
    await expect(videoSeek).toHaveAttribute('aria-valuetext', '0:00 / 0:06');
    await videoSeek.press('End');
    await expect.poll(() => video.evaluate(element => element.currentTime)).toBeCloseTo(6, 1);
    await page.getByRole('button', { name: '退出视频全屏' }).click();
    await expect(page.locator('#cloud-video-panel')).not.toHaveAttribute('data-video-theater');
    expect(await video.evaluate(element => element.currentTime)).toBeCloseTo(6, 1);
    expect(await audio.evaluate(element => element.currentTime)).toBeCloseTo(music.time, 1);
    const range = await video.evaluate(async element => {
      const response = await fetch(element.src, { headers: { Range: 'bytes=1-3' } });
      return { status: response.status, contentRange: response.headers.get('content-range'),
        bytes: [...new Uint8Array(await response.arrayBuffer())] };
    });
    expect(range).toEqual({ status: 206, contentRange: `bytes 1-3/${bytes.length}`, bytes: [...bytes.subarray(1, 4)] });
    expect(receivedRanges).toContain('bytes=1-3');

    await page.getByRole('button', { name: '关闭视频' }).click();
    await expect(video).toHaveCount(0);
    await expect(seek).toBeHidden();
    await nav('home').click();
    await expect(seek).toBeVisible();
    await expect(page.locator('#duration')).toHaveText(musicDuration);
    expect(await audio.evaluate(element => element.currentSrc)).toBe(music.source);
    expect(await audio.evaluate(element => element.currentTime)).toBeCloseTo(music.time, 1);
  } finally {
    upstream.closeAllConnections();
    await new Promise(resolve => upstream.close(resolve));
  }
});
