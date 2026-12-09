import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';

const station = {
  uuid: 'ea76e4da-86ba-41ac-837e-a4e223615dfb', name: '城市音乐台', src: 'https://radio.example.com/stream',
  country: 'CN', languages: ['chinese'],
};

test('combines country and language filters and plays a live station', async ({ page }) => {
  const clip = await readFile(new URL('../public/assets/demo-1.m4a', import.meta.url));
  await page.route('**/api/radio/filters', route => route.fulfill({
    json: { countries: ['CN', 'JP'], languages: [{ name: 'chinese', code: 'zh' }, { name: 'japanese', code: 'ja' }] },
  }));
  await page.route('**/api/radio/stations?*', route => {
    const query = new URL(route.request().url()).searchParams;
    return route.fulfill({ json: { stations: query.get('country') === 'CN' && query.get('language') === 'chinese' ? [station] : [] } });
  });
  await page.route('**/api/radio/listen?*', route => route.fulfill({ status: 204 }));
  await page.route(station.src, route => route.fulfill({
    body: clip, contentType: 'audio/mp4', headers: { 'Access-Control-Allow-Origin': '*' },
  }));

  await page.goto('/#home');
  await page.getByRole('button', { name: '网络电台', exact: true }).click();
  const radio = page.getByRole('region', { name: '网络电台' });
  await radio.getByRole('button', { name: '中文电台' }).click();
  await expect(radio.getByLabel('电台语言')).toHaveValue('chinese');
  await radio.getByLabel('国家 / 地区').selectOption('CN');
  const listen = page.waitForRequest(request => request.method() === 'POST' &&
    request.url().endsWith('/api/radio/listen?id=' + station.uuid));
  await radio.getByRole('button', { name: /城市音乐台/ }).click();
  await expect(page.locator('#player-title')).toHaveText(station.name);
  await expect(page.locator('#current-time')).toHaveText('直播');
  await expect(page.locator('#seek')).toBeDisabled();
  await expect.poll(() => page.locator('#audio').evaluate(audio => audio.currentTime)).toBeGreaterThan(0.1);
  await listen;
  await page.locator('#player-toggle').click();
  await expect(page.locator('#player-toggle')).toHaveAttribute('aria-label', '播放');
});

test('keeps radio available after a temporary station directory failure', async ({ page }) => {
  await page.route('**/api/radio/filters', route => route.fulfill({ json: { countries: [], languages: [] } }));
  let attempts = 0;
  await page.route('**/api/radio/stations?*', route => ++attempts === 1
    ? route.fulfill({ status: 502, json: { error: 'Unavailable' } })
    : route.fulfill({ json: { stations: [station] } }));
  await page.goto('/#home');
  const radio = page.getByRole('region', { name: '网络电台' });
  await expect(radio.getByRole('status')).toHaveText('暂时无法加载网络电台。');
  await radio.getByRole('button', { name: '重试' }).click();
  await expect(radio.getByRole('button', { name: /城市音乐台/ })).toBeVisible();
});

test('times out when a radio stream never starts', async ({ page }) => {
  await page.clock.install();
  await page.route('**/api/radio/filters', route => route.fulfill({ json: { countries: [], languages: [] } }));
  await page.route('**/api/radio/stations?*', route => route.fulfill({ json: { stations: [station] } }));
  const stream = Promise.withResolvers();
  await page.route(station.src, async route => {
    await stream.promise;
    await route.abort().catch(() => {});
  });
  try {
    await page.goto('/#home');
    const requested = page.waitForRequest(station.src);
    await page.getByRole('button', { name: /城市音乐台/ }).click();
    await requested;
    await page.clock.fastForward(20_100);
    await expect(page.locator('#toast')).toHaveText('暂时无法播放电台「城市音乐台」。');
    await expect(page.locator('#player-toggle')).toHaveAttribute('aria-label', '播放');
  } finally {
    stream.resolve();
  }
});
