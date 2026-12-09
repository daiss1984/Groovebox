import { expect, test } from '@playwright/test';

const field = (page, action) => page.locator(`[data-shortcut="${action}"]`);
const status = page => page.locator('[data-shortcut-status]');
const saved = page => page.evaluate(async () => (await import('/library.js')).readState().settings.shortcuts);
const close = page => page.getByRole('dialog').locator('.btn[data-action="close-dialog"]').click();
async function open(page) {
  await page.goto('/#settings');
  await page.locator('[data-action="keyboard-shortcuts"]').click();
}

test('keeps the saved binding when storage rejects capture or resetting to defaults', async ({ page }) => {
  await open(page);
  await field(page, 'playPause').press('j');
  await expect(field(page, 'playPause')).toHaveValue('J');
  const previous = await saved(page);
  await page.evaluate(() => {
    const native = Storage.prototype.setItem;
    window.restoreShortcutStorage = () => { Storage.prototype.setItem = native; };
    Storage.prototype.setItem = function (key, value) {
      if (key === 'groovebox.state.v1' || key.startsWith('groovebox.state.restore.')) throw new DOMException('Fixture quota', 'QuotaExceededError');
      return native.call(this, key, value);
    };
  });
  try {
    await field(page, 'playPause').press('l');
    await expect(status(page)).toContainText('浏览器存储空间不足');
    await expect(field(page, 'playPause')).toHaveValue('J');
    expect(await saved(page)).toEqual(previous);
    await page.locator('[data-action="reset-keyboard-shortcuts"]').click();
    await expect(field(page, 'playPause')).toHaveValue('J');
    await expect(status(page)).toContainText('浏览器存储空间不足');
    expect(await saved(page)).toEqual(previous);
  } finally { await page.evaluate(() => window.restoreShortcutStorage()); }
  await close(page);
  await page.reload();
  await page.locator('[data-action="keyboard-shortcuts"]').click();
  await expect(field(page, 'playPause')).toHaveValue('J');
});

test('does not capture IME keys or dispatch playback actions from a modal or composition', async ({ page }) => {
  await open(page);
  await field(page, 'playPause').press('j');
  await field(page, 'next').press('n');
  const before = await saved(page);
  await field(page, 'next').evaluate(input => input.dispatchEvent(new KeyboardEvent('keydown', {
    key: 'g', code: 'KeyG', isComposing: true, bubbles: true, cancelable: true,
  })));
  await expect(field(page, 'next')).toHaveValue('N');
  expect(await saved(page)).toEqual(before);
  await page.getByRole('dialog').locator('h2').evaluate(element => {
    element.dispatchEvent(new KeyboardEvent('keydown', { key: 'j', code: 'KeyJ', bubbles: true, cancelable: true }));
    element.dispatchEvent(new KeyboardEvent('keydown', { key: 'n', code: 'KeyN', bubbles: true, cancelable: true }));
  });
  await expect(page.locator('#player-title')).toHaveText('After Hours');
  expect(await page.locator('#audio').evaluate(audio => audio.paused)).toBe(true);
  await close(page);
  await page.evaluate(() => {
    document.activeElement?.blur();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'j', code: 'KeyJ', isComposing: true, bubbles: true, cancelable: true }));
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'n', code: 'KeyN', isComposing: true, bubbles: true, cancelable: true }));
  });
  await expect(page.locator('#player-title')).toHaveText('After Hours');
  expect(await page.locator('#audio').evaluate(audio => audio.paused)).toBe(true);
  await page.keyboard.press('j');
  await expect.poll(() => page.locator('#audio').evaluate(audio => !audio.paused && audio.currentTime > .1)).toBe(true);
});
