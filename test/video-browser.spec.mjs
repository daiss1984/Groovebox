import { expect, test } from '@playwright/test';

for (const entry of ['videos', 'sources']) {
  test(`shares one Dropbox authorization between music and video when connecting from ${entry}`, async ({ page }) => {
    let connected = false;
    let authorizations = 0;
    await page.route('**/api/dropbox/status', request => request.fulfill({ json: { configured: true, connected } }));
    await page.route('**/api/dropbox/connect', request => {
      authorizations++;
      connected = true;
      return request.fulfill({ contentType: 'text/html',
        body: '<meta http-equiv="refresh" content="0;url=/?dropbox=connected">' });
    });
    await page.route('**/api/dropbox/list?*', request => request.fulfill({ json: { items: [
      { id: '202', name: '共享歌曲.m4a', streamUrl: '/api/dropbox/stream?id=202' },
      { id: '203', name: '共享视频.mp4', videoUrl: '/api/dropbox/stream?id=203' },
    ] } }));

    const content = page.locator('#content');
    const nav = route => page.locator(`#sidebar [data-nav="${route}"]`);
    const dropbox = scope => scope.getByRole('button', { name: /Dropbox/ });
    await page.goto('/#' + entry);
    if (entry === 'videos') await content.getByRole('button', { name: '管理媒体来源' }).click();
    await expect(content.getByRole('heading', { name: '媒体来源' })).toBeVisible();
    await dropbox(content).click();
    await page.getByRole('button', { name: '前往 Dropbox 授权', exact: true }).click();

    const videos = page.locator('#video-folder');
    const song = content.getByRole('button', { name: /共享歌曲/ });
    if (entry === 'videos') {
      await expect(videos.getByRole('button', { name: '共享视频.mp4', exact: true })).toBeVisible();
      await nav('home').click();
      await nav('sources').click();
      await dropbox(content).click();
      await expect(song).toBeVisible();
    } else {
      await expect(song).toBeVisible();
      await nav('videos').click();
      await dropbox(videos).click();
      await expect(videos.getByRole('button', { name: '共享视频.mp4', exact: true })).toBeVisible();
    }
    expect(authorizations).toBe(1);
  });
}

test('separates cloud folders and video files from music playback', async ({ page }) => {
  const source = { id: '657414b0-aa09-48cd-a284-6fa2c2aa1d0a', type: 'webdav', name: '家庭网盘' };
  const base = '/api/sources/' + source.id;
  await page.route('**/api/sources', route => route.fulfill({ json: { sources: [source] } }));
  await page.route('**' + base + '/list?*', route => {
    const path = new URL(route.request().url()).searchParams.get('path');
    const folder = { id: 'family', folder: true, path: 'family', name: '家庭录像' };
    const song = { id: 'song1', name: '音乐.m4a', title: '音乐', streamUrl: base + '/stream?id=song1' };
    const video = { id: 'video1', name: '旅行.mp4', videoUrl: base + '/stream?id=video1' };
    return route.fulfill({ json: { items: path === '/' ? [folder, song, video] : [video] } });
  });
  await page.route('**' + base + '/stream?id=video1', route => route.fulfill({
    status: 415, body: '',
  }));

  await page.goto('/#videos');
  await expect(page.locator('#now')).toBeHidden();
  await page.getByRole('button', { name: /家庭网盘/ }).click();
  const browser = page.locator('#video-folder');
  await expect(browser.getByRole('heading', { name: '文件夹' })).toBeVisible();
  await expect(browser.getByRole('heading', { name: '视频文件' })).toBeVisible();
  await expect(browser.getByText('音乐.m4a')).toHaveCount(0);
  await browser.getByRole('button', { name: '家庭录像' }).click();
  await expect(browser.getByRole('heading', { name: '文件夹' })).toHaveCount(0);
  const initialMusic = await page.locator('#player-title').textContent();
  await browser.getByRole('button', { name: '旅行.mp4', exact: true }).click();
  const panel = page.locator('#cloud-video-panel');
  const nativeControls = panel.getByRole('button', { name: '浏览器视频控件' });
  await expect(panel.getByRole('slider', { name: '播放进度' })).toBeDisabled();
  await nativeControls.click();
  await expect(panel.locator('video')).toHaveAttribute('controls', '');
  await nativeControls.click();
  await expect(panel.locator('video')).not.toHaveAttribute('controls');
  await expect(panel.locator('video')).toHaveAttribute('src', base + '/stream?id=video1');
  await expect(panel.getByRole('status')).toContainText('无法播放此视频');
  await expect(page.locator('#player-title')).toHaveText(initialMusic);

  await page.locator('#sidebar [data-nav="home"]').click();
  await expect(panel).toHaveCount(0);
  await expect(page.locator('#now')).toBeVisible();
  await page.goto('/#source%2F' + source.id);
  await expect(page.locator('#content').getByRole('button', { name: '音乐', exact: false }).first()).toBeVisible();
  await expect(page.locator('#content').getByText('旅行.mp4')).toHaveCount(0);
});
