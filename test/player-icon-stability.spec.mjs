import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';

async function setup(page) {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => localStorage.setItem('groovebox.state.v1', JSON.stringify({
    settings: { demos: false, language: 'en', volume: .8, autoMatchLyrics: false, onlineCover: false, artistImageEngine: false },
    tracks: [{ id: 'icon-audio', provider: 'jellyfin', src: '/api/sources/mock/stream?id=icon', title: 'Icon audio', artist: 'Fixture' }],
  })));
  const clip = await readFile(new URL('../public/assets/demo-1.m4a', import.meta.url));
  await page.route('**/api/sources/mock/stream?*', route => route.fulfill({body: clip, contentType: 'audio/mp4'}));
  return {errors, clip};
}
async function monitor(page, selectors) {
  await page.evaluate(selectors => {
    window.iconProbe?.observer.disconnect();
    const targets = selectors.map(selector => document.querySelector(selector));
    const observer = new MutationObserver(records => { window.iconProbe.mutations += records.filter(r => r.type === 'childList').length; });
    window.iconProbe = {targets, nodes: targets.map(el => el.firstElementChild), mutations: 0, observer};
    targets.forEach(el => observer.observe(el, {childList: true}));
  }, selectors);
}
async function stable(page) {
  expect(await page.evaluate(() => ({mutations: window.iconProbe.mutations,
    identities: window.iconProbe.targets.every((el, i) => el.firstElementChild === window.iconProbe.nodes[i])})))
    .toEqual({mutations: 0, identities: true});
}
async function realTicks(media) {
  await media.evaluate(element => { window.iconTicks = 0; element.addEventListener('timeupdate', () => window.iconTicks++, {signal: (window.iconTickAbort?.abort(), window.iconTickAbort = new AbortController()).signal}); });
  await expect.poll(() => media.evaluate(() => window.iconTicks)).toBeGreaterThanOrEqual(3);
}

test('keeps the speaker SVG stable during real music playback and updates only effective mute state', async ({page}) => {
  const {errors} = await setup(page);
  await page.goto('/#songs', {waitUntil: 'domcontentloaded'});
  await page.locator('#content tr[data-track="icon-audio"] .track-main').click();
  const audio = page.locator('#audio'), mute = page.locator('#mute'), volume = page.locator('#volume');
  await expect.poll(() => audio.evaluate(el => !el.paused && el.currentTime > .1)).toBe(true);
  await expect(mute).toHaveAccessibleName('Mute');
  await monitor(page, ['#mute']); await realTicks(audio); await stable(page);
  await volume.fill('55'); await expect(volume).toHaveValue('55'); await realTicks(audio); await stable(page);
  await mute.click(); await expect(volume).toHaveValue('0'); await expect(mute).toHaveAccessibleName('Unmute');
  await monitor(page, ['#mute']); await realTicks(audio); await stable(page);
  await mute.click(); await expect(volume).toHaveValue('55'); await expect(mute).toHaveAccessibleName('Mute');
  await volume.fill('0'); await expect(mute).toHaveAccessibleName('Unmute');
  await mute.click(); await expect(volume).toHaveValue('55');
  await page.locator('#sidebar [data-nav="settings"]').click();
  await page.locator('#interface-language').selectOption('zh-CN');
  await expect(mute).toHaveAccessibleName('静音'); await expect(mute).toHaveAttribute('title', '静音');
  await mute.click(); await expect(mute).toHaveAccessibleName('取消静音'); await expect(mute).toHaveAttribute('title', '取消静音');
  await page.locator('#interface-language').selectOption('en');
  await expect(mute).toHaveAccessibleName('Unmute'); await expect(mute).toHaveAttribute('title', 'Unmute');
  await mute.click(); await expect(volume).toHaveValue('55');
  await monitor(page, ['#mute']); await realTicks(audio); await stable(page);
  expect(errors).toEqual([]);
});

test('retains unchanged video play and mute SVGs across real media events', async ({page}) => {
  const {errors, clip} = await setup(page);
  await page.goto('/#videos', {waitUntil: 'domcontentloaded'});
  // A real audio-only MP4 exercises HTMLVideoElement decoding/playback without a synthetic media API.
  await page.locator('#import-video-files').setInputFiles({name:'icon-video.mp4', mimeType:'video/mp4', buffer:clip});
  await page.locator('#saved-videos [data-action="play-saved-video"]').click();
  const video=page.locator('#cloud-video-panel video');
  const play=page.locator('[data-action="toggle-video-playback"]');
  const mute=page.locator('[data-action="toggle-video-mute"]');
  const volume=page.locator('.video-volume');
  await expect.poll(() => video.evaluate(el => !el.paused && el.currentTime > .1)).toBe(true);
  await expect(play).toHaveAccessibleName('Pause');
  const selectors=['[data-action="toggle-video-playback"]','[data-action="toggle-video-mute"]'];
  await monitor(page, selectors); await realTicks(video); await stable(page);
  // Real nonzero volume changes trigger updateButtons without changing either icon.
  await volume.fill('65'); await expect.poll(() => video.evaluate(el=>el.volume)).toBe(.65);
  await realTicks(video); await stable(page);
  await monitor(page, [selectors[1]]); await play.click(); await expect(play).toHaveAccessibleName('Play'); await stable(page);
  await play.click(); await expect(play).toHaveAccessibleName('Pause'); await stable(page);
  await monitor(page, [selectors[0]]); await mute.click(); await expect(mute).toHaveAccessibleName('Unmute'); await stable(page);
  await mute.click(); await expect(mute).toHaveAccessibleName('Mute'); await stable(page);
  await volume.fill('0'); await expect(mute).toHaveAccessibleName('Unmute'); await stable(page);
  await mute.click(); await expect(mute).toHaveAccessibleName('Mute'); await expect(volume).toHaveValue('100'); await stable(page);
  await monitor(page, selectors); await realTicks(video); await stable(page);
  expect(errors).toEqual([]);
});
