import { expect, test } from '@playwright/test';

const sourceId = '3a51f96f-bf22-8877-86a6-4588472b927b';
const malformedSourceId = '3a51f96f-bf22-8877-86a6-4588472b927c';
const legacySourceId = '3a51f96f-bf22-4877-86a6-4588472b927b';
const trackId = sourceId + ':1';
const folderPath = '/Restored folder';
const song = {
  id: trackId, provider: 'webdav', title: 'Restored song', artist: 'Test artist',
  src: '/api/sources/' + sourceId + '/stream?id=1',
};

for (const staged of [false, true]) {
  test(`${staged ? 'staged' : 'inline'} backup restore keeps account-scoped folder indexes`, async ({ page }) => {
    const sources = [sourceId, malformedSourceId, legacySourceId].map(id => ({ id, name: 'Test server', type: 'webdav' }));
    await page.route('**/api/sources', route => route.fulfill({ json: { sources } }));
    await page.route('**/api/baidu/status', route => route.fulfill({ json: { configured: true, connected: true } }));

    if (staged) {
      await page.goto('/assets/cover-1.jpg');
      await page.evaluate(async () => {
        const { commitCloudCatalog } = await import('/cloud-catalog.js');
        await commitCloudCatalog('baidu', { tracks: [], snapshots: [['/', [], []]] }, { expectedRevision: null });
      });
    }

    await page.goto('/#settings');
    await page.locator('#restore-file').setInputFiles({
      name: 'groovebox-backup.json', mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify({
        version: 1, playlists: [], tracks: [song], settings: { demos: false },
        scanSnapshots: {
          [sourceId]: [['/', [folderPath], []], [folderPath, [], [trackId], 'Restored folder']],
          [malformedSourceId]: [['/Not portable malformed', [], [trackId]]],
          [legacySourceId]: [['/Not portable legacy', [], []]],
          baidu: [['/Not portable OAuth', [], []]],
        },
      })),
    });
    await expect(page.locator('#toast')).toHaveText('备份已恢复。');
    await page.locator('#sidebar [data-nav="songs"]').press('Enter');
    await expect(page.locator('#content').getByRole('button', { name: '刷新曲库' })).toBeVisible();
    await page.reload();

    const search = page.locator('#search');
    const indexed = page.locator('#content [data-action="open-indexed-folder"]');
    await search.fill('Restored folder');
    await expect(indexed).toHaveCount(1);
    await expect(indexed).toContainText('Restored folder');
    await expect(indexed).toHaveAttribute('data-source', sourceId);

    await search.fill('Not portable');
    await expect(indexed).toHaveCount(0);
  });
}
