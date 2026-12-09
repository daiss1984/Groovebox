import { expect, test } from '@playwright/test';

test('retains the selection toolbar keypress when source discovery updates its heading', async ({ page }) => {
  const sourceId = '2a56250b-259a-44a4-a98c-bbda66185635';
  await page.addInitScript(id => {
    localStorage.setItem('groovebox.state.v1', JSON.stringify({ scanSnapshots: { [id]: [['/', [], []]] } }));
  }, sourceId);
  const entered = Promise.withResolvers();
  const response = Promise.withResolvers();
  await page.route('**/api/sources', async route => {
    entered.resolve();
    await response.promise;
    await route.fulfill({ json: { sources: [{ id: sourceId, type: 'webdav', name: 'Toolbar source' }] } });
  });
  try {
    await page.goto('/#songs');
    await entered.promise;
    await expect(page.getByRole('button', { name: '全部播放', exact: true })).toBeEnabled();
    const select = page.locator('#content [data-action="selection-mode"]');
    await select.focus();
    await expect(select).toBeFocused();
    response.resolve();
    await expect(page.locator('#source-indicator')).toHaveClass('is-connected');
    await expect(page.getByRole('button', { name: '刷新曲库', exact: true })).toBeVisible();
    await expect(select).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.locator('#select-all-tracks')).toBeVisible();
  } finally { response.resolve(); }
});
