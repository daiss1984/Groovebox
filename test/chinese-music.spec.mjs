import { expect, test } from '@playwright/test';

test('finds songs written in either script and opens the official player', async ({ page }) => {
  await page.route('https://www.youtube-nocookie.com/embed/**', route => route.fulfill({
    contentType: 'text/html', body: '<title>YouTube test player</title><p>Embedded player</p>',
  }));
  await page.goto('/#home');
  const search = page.getByRole('region', { name: '华语搜歌' });
  const box = search.getByRole('searchbox', { name: '歌名或歌手' });
  await box.fill('周杰伦 晴天');
  await box.press('Enter');
  await expect(search.getByRole('status')).toHaveText('「周杰伦 晴天」的搜索结果');
  await search.getByRole('button', { name: '晴天 周杰倫 Jay Chou' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.locator('iframe')).toHaveAttribute('src', /^https:\/\/www\.youtube-nocookie\.com\/embed\/DYptgVvkVLQ\?/);
  await expect(dialog.locator('iframe')).toHaveAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
  await expect(dialog.frameLocator('iframe').getByText('Embedded player')).toBeVisible();
  await expect(dialog.getByRole('link', { name: '在 YouTube 打开' })).toHaveAttribute('href', 'https://www.youtube.com/watch?v=DYptgVvkVLQ');
  await dialog.getByRole('button', { name: '关闭', exact: true }).click();
  await expect(page.locator('.chinese-music-video')).toHaveCount(0);

  await box.fill('周杰倫 晴天');
  await search.getByRole('button', { name: '搜歌' }).click();
  await expect(search.getByRole('status')).toHaveText('「周杰倫 晴天」的搜索结果');
  await expect(search.getByRole('button', { name: '晴天 周杰倫 Jay Chou' })).toBeVisible();

  await box.fill('曲库未收录的查询');
  await box.press('Enter');
  await expect(search.getByRole('status')).toContainText('在当前曲库中找不到');
});

test('expands the Discover video without remounting it when browser fullscreen is unavailable', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(document, 'fullscreenEnabled', { value: false }));
  let frames = 0;
  await page.route('https://www.youtube-nocookie.com/embed/**', route => {
    frames++;
    return route.fulfill({ contentType: 'text/html', body: '<p>Embedded player</p>' });
  });
  await page.goto('/#home');
  await page.getByRole('region', { name: '华语搜歌' }).getByRole('button', { name: '晴天 周杰倫 Jay Chou' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.frameLocator('iframe').getByText('Embedded player')).toBeVisible();
  await dialog.getByRole('button', { name: '视频全屏' }).click();
  await expect(dialog).toHaveAttribute('data-video-theater', '');
  await expect(dialog.getByRole('button', { name: '退出视频全屏' })).toHaveAttribute('aria-pressed', 'true');
  expect(await dialog.evaluate(element => element.getBoundingClientRect().width)).toBe(await page.evaluate(() => innerWidth));
  await page.keyboard.press('Escape');
  await expect(dialog).toBeVisible();
  await expect(dialog).not.toHaveAttribute('data-video-theater');
  await expect(dialog.frameLocator('iframe').getByText('Embedded player')).toBeVisible();
  expect(frames).toBe(1);
});
