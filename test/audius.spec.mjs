import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';

const track = (id, title) => ({
  id: 'audius:' + id, provider: 'audius', title, artist: 'Test Artist',
  permalink: '/test-artist/' + id.toLowerCase(), duration: 164,
});

test('offers Audius on Discover and plays a genre chart through the existing queue', async ({ page }) => {
  const clip = await readFile(new URL('../public/assets/demo-1.m4a', import.meta.url));
  await page.route('**/api/audius/trending?**', route => {
    const genre = new URL(route.request().url()).searchParams.get('genre');
    return route.fulfill({ json: {
      enabled: true,
      tracks: genre === 'mandopop' ? [{ ...track('Chinese1', '沙漠尽头的海'), permalink: '/test-artist/沙漠尽头的海' }]
        : genre === 'Jazz' ? [track('Jazz1', 'Test Jazz'), track('Jazz2', 'Next Jazz')] : [track('Popular1', 'Test Popular')],
    } });
  });
  await page.route('https://api.audius.co/v1/tracks/*/stream?*', route => route.fulfill({
    body: clip, contentType: 'audio/mp4', headers: { 'Access-Control-Allow-Origin': '*' },
  }));

  await page.goto('/#home');
  const discovery = page.getByRole('region', { name: '在线发现' });
  await expect(discovery.getByRole('button', { name: 'Test Popular Test Artist' })).toBeVisible();
  await discovery.getByRole('button', { name: '华语歌曲' }).click();
  await expect(discovery.getByLabel('音乐风格')).toHaveValue('mandopop');
  await discovery.getByRole('button', { name: '沙漠尽头的海 Test Artist' }).click();
  await expect(page.locator('#player-title')).toHaveText('沙漠尽头的海');
  await expect.poll(() => page.locator('#audio').evaluate(audio => audio.currentTime)).toBeGreaterThan(0.1);
  await discovery.getByLabel('音乐风格').selectOption('Jazz');
  await expect(discovery.getByRole('link', { name: '在 Audius 打开 Test Jazz' })).toHaveAttribute(
    'href', 'https://audius.co/test-artist/jazz1',
  );
  await discovery.getByRole('button', { name: 'Test Jazz Test Artist' }).click();
  await expect(page.locator('#player-title')).toHaveText('Test Jazz');
  await expect.poll(() => page.locator('#audio').evaluate(audio => audio.currentTime)).toBeGreaterThan(0.1);
  await expect(page.locator('#now .queue-row .track-name')).toHaveText(['Test Jazz', 'Next Jazz']);
  await page.getByRole('button', { name: '下一首', exact: true }).click();
  await expect(page.locator('#player-title')).toHaveText('Next Jazz');
  await expect(page.locator('#audio')).toHaveAttribute('src', /^https:\/\/api\.audius\.co\/v1\/tracks\/Jazz2\/stream\?/);
});

test('offers a retry when the Audius chart is unavailable', async ({ page }) => {
  let requests = 0;
  await page.route('**/api/audius/trending?**', route => {
    requests += 1;
    return requests === 1 ? route.fulfill({ status: 502, json: { error: 'Unavailable' } }) :
      route.fulfill({ json: { enabled: true, tracks: [track('Popular1', 'Test Popular')] } });
  });
  await page.goto('/#home');
  const discovery = page.getByRole('region', { name: '在线发现' });
  await expect(discovery.getByRole('status')).toHaveText('暂时无法加载 Audius 推荐。');
  await discovery.getByRole('button', { name: '重试' }).click();
  await expect(discovery.getByRole('button', { name: 'Test Popular Test Artist' })).toBeVisible();
});
