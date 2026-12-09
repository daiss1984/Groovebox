import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';

test('a restored playlist guides re-import and keeps the original track order', async ({ page }) => {
  const filename = 'Recordist - Original.m4a';
  const playlist = {
    id: 'portable',
    name: 'Portable playlist',
    tracks: ['demo-1', 'local:' + filename, 'demo-2', 'local:' + filename],
  };
  await page.goto('/');
  await page.locator('#restore-file').setInputFiles({
    name: 'groovebox-backup.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ version: 1, playlists: [playlist] })),
  });
  await page.locator('#playlist-nav').getByRole('button', { name: playlist.name }).press('Enter');

  const content = page.locator('#content');
  const tracks = content.locator('tbody .track-name');
  const notice = content.getByText('此浏览器缺少歌单中 1 首歌曲的本地音频。', { exact: false });
  await expect(notice).toBeVisible();
  await expect(tracks).toHaveText(['After Hours', 'Blue Static']);
  await expect(content.getByRole('button', { name: '扫描本地文件夹' })).toBeVisible();

  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    content.getByRole('button', { name: '导入音乐' }).press('Enter'),
  ]);
  const buffer = await readFile(new URL('../public/assets/demo-1.m4a', import.meta.url));
  await chooser.setFiles({ name: filename, mimeType: 'audio/mp4', buffer });

  await expect(tracks).toHaveText(['After Hours', 'Original', 'Blue Static', 'Original']);
  await expect(notice).toHaveCount(0);
  await page.reload();
  await expect(tracks).toHaveText(['After Hours', 'Original', 'Blue Static', 'Original']);
});
