import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';

const row = page => page.locator('#content [data-track="local:Retained local fixture.m4a"]');
const dialog = page => page.getByRole('dialog');

test('a removed local song remains playable offline until its retained copy is explicitly deleted', async ({ page }) => {
  await page.addInitScript(() => {
    if (!localStorage.getItem('groovebox.state.v1')) localStorage.setItem('groovebox.state.v1',
      JSON.stringify({ settings: { demos: false, language: 'en', autoMatchLyrics: false, onlineCover: false } }));
  });
  await page.goto('/#songs');
  await page.locator('#import-files').setInputFiles({ name: 'Retained local fixture.m4a', mimeType: 'audio/mp4',
    buffer: await readFile(new URL('../public/assets/demo-1.m4a', import.meta.url)) });
  await expect(row(page)).toBeVisible();
  await row(page).getByRole('button', { name: 'Track Options', exact: true }).click();
  await dialog(page).getByRole('button', { name: 'Remove from Library', exact: true }).click();
  await expect(dialog(page).getByRole('checkbox')).not.toBeChecked();
  await dialog(page).getByRole('button', { name: 'Confirm', exact: true }).click();
  await expect(row(page)).toHaveCount(0);
  await page.reload();
  await expect(row(page)).toHaveCount(0);
  await page.goto('/#offline');
  await expect(row(page)).toBeVisible();
  await row(page).locator('.track-main').click();
  await expect.poll(() => page.locator('#audio').evaluate(audio => !audio.paused && audio.currentTime > 0.1)).toBe(true);
  await row(page).getByRole('button', { name: 'Remove download', exact: true }).click();
  await dialog(page).getByRole('button', { name: 'Confirm', exact: true }).click();
  await expect(row(page)).toHaveCount(0);
  await page.reload();
  await expect(row(page)).toHaveCount(0);
  await expect(page.locator('#player-title')).toHaveText('Choose a track');
  await page.goto('/#songs');
  await expect(row(page)).toHaveCount(0);
});
