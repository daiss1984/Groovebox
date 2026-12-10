import { expect, test } from '@playwright/test';

const savedVideos = page => page.locator('#saved-videos');
const savedVideoAction = (page, action) => savedVideos(page).locator(`[data-action="${action}"]`);

test('adds a local file to Videos, reopens it after reload, and removes the saved copy', async ({ page }) => {
  const name = '本地视频回归.mp4';
  // This fixture checks that the saved player receives the imported bytes. Actual frame decoding is covered by the seek test.
  const buffer = Buffer.from('local video copy fixture');
  const play = savedVideoAction(page, 'play-saved-video');
  await page.addInitScript(() => Object.defineProperty(document, 'fullscreenEnabled', { value: false }));
  await page.goto('/#videos');
  await page.locator('#import-video-files').setInputFiles({ name, mimeType: 'video/mp4', buffer });
  await expect(play).toContainText(name);

  await page.reload();
  await expect(play).toContainText(name);
  await play.click();
  const video = page.locator('#cloud-video-panel video');
  await expect(video).toHaveAttribute('src', /^blob:/);
  const bytes = await video.evaluate(async element => (await fetch(element.src)).text());
  expect(bytes).toBe(buffer.toString());
  const src = await video.getAttribute('src');
  const panel = page.locator('#cloud-video-panel');
  await panel.getByRole('button', { name: '视频全屏' }).click();
  await expect(panel).toHaveAttribute('data-video-theater', '');
  await panel.getByRole('button', { name: '退出视频全屏' }).click();
  await expect(panel).not.toHaveAttribute('data-video-theater');
  await expect(video).toHaveAttribute('src', src);

  await savedVideoAction(page, 'remove-saved-video').click();
  await expect(play).toHaveCount(0);
  await page.reload();
  await expect(play).toHaveCount(0);
});

test('adds a cloud video to Videos and removes its saved entry without deleting the cloud file', async ({ page }) => {
  const source = { id: '657414b0-aa09-48cd-a284-6fa2c2aa1d0a', type: 'webdav', name: '视频测试网盘' };
  const videoUrl = `/api/sources/${source.id}/stream?id=cloud-video`;
  const name = '网盘视频回归.mp4';
  const deletes = [];
  await page.route('**/api/sources**', route => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    if (request.method() === 'DELETE') {
      deletes.push(pathname);
      return route.fulfill({ status: 405 });
    }
    if (pathname === '/api/sources') return route.fulfill({ json: { sources: [source] } });
    if (pathname.endsWith('/list')) return route.fulfill({ json: { items: [{ id: 'cloud-video', name, videoUrl }] } });
    if (pathname.endsWith('/stream')) return route.fulfill({ status: 415 });
    return route.fallback();
  });

  const folder = page.locator('#video-folder');
  const openRemoteVideo = folder.getByRole('button', { name, exact: true });
  const play = savedVideoAction(page, 'play-saved-video');
  await page.goto('/#videos');
  await folder.getByRole('button', { name: /视频测试网盘/ }).click();
  await expect(openRemoteVideo).toBeVisible();
  await folder.locator('[data-action="save-cloud-video"]').click();
  await expect(play).toContainText(name);
  await play.click();
  await expect(page.locator('#cloud-video-panel video')).toHaveAttribute('src', videoUrl);

  await savedVideoAction(page, 'remove-saved-video').click();
  await expect(play).toHaveCount(0);
  await folder.getByRole('button', { name: '刷新目录', exact: true }).click();
  await expect(openRemoteVideo).toBeVisible();
  expect(deletes).toEqual([]);
});
