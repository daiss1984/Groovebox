import { expect, test } from '@playwright/test';

test('disconnecting a shared source clears its video directory before another account connects', async ({ page }) => {
  let account = 'first';
  const status = () => ({ configured: true, connected: Boolean(account), codeAvailable: true });
  await page.route('**/api/baidu/status', route => route.fulfill({ json: status() }));
  await page.route('**/api/baidu/disconnect', route => {
    expect(route.request().method()).toBe('POST');
    account = null;
    return route.fulfill({ json: status() });
  });
  await page.route('**/api/baidu/code/start', route => route.fulfill({ json: {
    authorizeUrl: 'https://openapi.baidu.com/oauth/2.0/authorize?redirect_uri=oob&state=fixture',
    state: 'fixture',
  } }));
  await page.route('**/api/baidu/code/complete', route => {
    expect(route.request().postDataJSON()).toEqual({ state: 'fixture', code: 'second-account-code' });
    account = 'second';
    return route.fulfill({ json: status() });
  });
  await page.route('**/api/baidu/list?*', route => {
    if (!account) return route.fulfill({ status: 401, json: { error: 'Disconnected' } });
    const first = account === 'first';
    return route.fulfill({ json: { items: [{
      id: first ? '101' : '102',
      name: first ? '第一个账户的视频.mp4' : '第二个账户的视频.mp4',
      videoUrl: '/api/baidu/stream?id=' + (first ? '101' : '102'),
    }] } });
  });

  const content = page.locator('#content');
  const videos = page.locator('#video-folder');
  const dialog = page.getByRole('dialog');
  const nav = route => page.locator(`#sidebar [data-nav="${route}"]`);
  const oldVideo = videos.getByRole('button', { name: '第一个账户的视频.mp4', exact: true });

  await page.goto('/#videos');
  await videos.getByRole('button', { name: '百度网盘', exact: true }).click();
  await expect(oldVideo).toBeVisible();

  await nav('home').click();
  await nav('sources').click();
  await content.getByRole('button', { name: /^百度网盘 已连接/ }).click();
  await content.getByRole('button', { name: '断开连接', exact: true }).click();
  await dialog.getByRole('button', { name: '确认', exact: true }).click();

  await content.getByRole('button', { name: /^百度网盘 未连接/ }).click();
  await dialog.getByRole('button', { name: '使用百度授权码' }).click();
  await dialog.getByLabel('百度授权码', { exact: true }).fill('second-account-code');
  await dialog.getByRole('button', { name: '连接百度网盘', exact: true }).click();
  await expect(page).toHaveURL(url => decodeURIComponent(url.hash) === '#source/baidu');

  await nav('videos').click();
  await expect(oldVideo).toHaveCount(0);
  await videos.getByRole('button', { name: '百度网盘', exact: true }).click();
  await expect(videos.getByRole('button', { name: '第二个账户的视频.mp4', exact: true })).toBeVisible();
  await expect(oldVideo).toHaveCount(0);
});
