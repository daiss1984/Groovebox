import { expect, test } from '@playwright/test';

test('creates and reloads a playlist when crypto.randomUUID is unavailable', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(window.crypto, 'randomUUID', { value: undefined }));
  await page.goto('/');
  await page.locator('#sidebar .nav-playlist [data-action="new-playlist"]').click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('textbox', { name: '歌单名称' }).fill('局域网歌单');
  await dialog.getByRole('button', { name: '创建', exact: true }).click();

  const playlist = page.locator('#playlist-nav').getByRole('button', { name: '局域网歌单' });
  await expect(playlist).toHaveAttribute('data-nav', /^playlist\/[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
  await page.reload();
  await expect(playlist).toBeVisible();
  await expect(page.getByRole('heading', { name: '局域网歌单' })).toBeVisible();
});
