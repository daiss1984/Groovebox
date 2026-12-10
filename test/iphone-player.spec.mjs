import {expect,test} from '@playwright/test';
import {readFile} from 'node:fs/promises';

// Uses real browser media/file APIs with mobile device emulation, not physical iOS hardware.
test.skip(({isMobile})=>!isMobile,'This suite exercises mobile touch layouts.');
const row=(page,id)=>page.locator(`#content tr[data-track="${id}"]`);
async function setup(page){
 const errors=[];page.on('pageerror',error=>errors.push(error.message));
 await page.addInitScript(()=>{if(!localStorage.getItem('groovebox.state.v1'))localStorage.setItem('groovebox.state.v1',JSON.stringify({settings:{demos:false,language:'en',autoReadTags:false,autoMatchLyrics:false,onlineCover:false,artistImageEngine:false}}));});
 await page.goto('/#songs',{waitUntil:'domcontentloaded'});
 return errors;
}
async function navigate(page,name){
 if(!await page.locator('body').evaluate(body=>body.classList.contains('menu-open')))await page.locator('.topbar [data-action="menu"]').tap();
 await page.locator(`#sidebar [data-nav="${name}"]`).tap();
 await expect(page.locator('body')).not.toHaveClass(/menu-open/);
}
async function importTracks(page){
 const originals=await Promise.all([1,2].map(n=>readFile(new URL(`../public/assets/demo-${n}.m4a`,import.meta.url))));
 const choosing=page.waitForEvent('filechooser');
 await page.locator('#content .page-head [data-action="import-files"]').tap();
 await(await choosing).setFiles(originals.map((buffer,index)=>({name:`iPhone-Track-${index+1}.m4a`,mimeType:'audio/mp4',buffer})));
 await expect(page.locator('#content tr[data-track]')).toHaveCount(2);
 return originals;
}
async function inViewport(locator){
 await expect(locator).toBeVisible();
 expect(await locator.evaluate(element=>{const r=element.getBoundingClientRect();return r.width>0&&r.height>0&&r.left>=-1&&r.top>=-1&&r.right<=innerWidth+1&&r.bottom<=innerHeight+1;})).toBe(true);
}
function archiveFiles(bytes){const files=new Map();let at=0;while(bytes.readUInt32LE(at)===0x04034b50){const size=bytes.readUInt32LE(at+18),n=bytes.readUInt16LE(at+26),e=bytes.readUInt16LE(at+28),start=at+30+n+e;files.set(bytes.toString('utf8',at+30,at+30+n),bytes.subarray(start,start+size));at=start+size;}return files;}

test('imports local files through the chooser and plays and pauses by touch @mobile',async({page},testInfo)=>{
 const errors=await setup(page);await importTracks(page);
 await row(page,'local:iPhone-Track-1.m4a').locator('.track-main').tap();
 await expect.poll(()=>page.locator('#audio').evaluate(audio=>!audio.paused&&audio.currentTime>.1)).toBe(true);
 await inViewport(page.locator('#player-toggle'));
 await inViewport(page.locator('.player [data-action="queue-panel"]'));
 await page.locator('#player-toggle').tap();
 await expect.poll(()=>page.locator('#audio').evaluate(audio=>audio.paused)).toBe(true);
 await page.screenshot({path:testInfo.outputPath('mobile-player.png')});
 await page.reload({waitUntil:'domcontentloaded'});
 await expect(row(page,'local:iPhone-Track-1.m4a')).toBeVisible();
 await expect(row(page,'local:iPhone-Track-2.m4a')).toBeVisible();
 await navigate(page,'settings');
 await page.locator('#compact-player').tap();
 await expect(page.locator('html')).toHaveAttribute('data-compact-player','');
 await inViewport(page.locator('#player-toggle'));
 await inViewport(page.locator('.player [data-action="queue-panel"]'));
 await page.locator('.player [data-action="queue-panel"]').tap();
 await expect(page.locator('#now')).toBeVisible();
 await inViewport(page.locator('#player-toggle'));
 await page.locator('.player [data-action="queue-panel"]').tap();
 await expect(page.locator('#now')).toBeHidden();
 await page.screenshot({path:testInfo.outputPath('compact-player.png')});
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);expect(errors).toEqual([]);
});

test('searches local music and removes only the selected local copy using touch controls @mobile',async({page})=>{
 const errors=await setup(page);await importTracks(page);
 const first=row(page,'local:iPhone-Track-1.m4a');const second=row(page,'local:iPhone-Track-2.m4a');
 const title=await first.locator('.track-name').textContent();
 await page.locator('#search').fill(title.trim());
 await expect(first).toBeVisible();await expect(second).toHaveCount(0);
 await page.locator('#search').fill('');await expect(second).toBeVisible();
 await page.locator('#content [data-action="selection-mode"]').tap();
 await first.locator('[data-select-track]').tap();await expect(first.locator('[data-select-track]')).toBeChecked();
 await page.locator('#content [data-action="remove-library-selection"]').tap();
 const dialog=page.getByRole('dialog');await expect(dialog).toBeVisible();
 await dialog.locator('#remove-library-copy').tap();await expect(dialog.locator('#remove-library-copy')).toBeChecked();
 await dialog.getByRole('button',{name:'Confirm',exact:true}).tap();
 await expect(first).toHaveCount(0);await expect(second).toBeVisible();
 await page.reload({waitUntil:'domcontentloaded'});
 await expect(first).toHaveCount(0);await expect(second).toBeVisible();
 expect(errors).toEqual([]);
});

test('downloads a local playlist and manages its task across mobile pages @mobile',async({page})=>{
 const errors=await setup(page);const originals=await importTracks(page);
 await page.locator('.topbar [data-action="menu"]').tap();await page.locator('.add-playlist').tap();
 await page.getByRole('dialog').getByRole('textbox').fill('Phone Playlist');
 await page.getByRole('dialog').getByRole('button',{name:'Create',exact:true}).tap();
 await navigate(page,'songs');
 for(const id of ['local:iPhone-Track-1.m4a','local:iPhone-Track-2.m4a']){
  await row(page,id).locator('[data-action="track-menu"]').tap();
  await page.getByRole('dialog').locator('[data-action="pick-playlist"]').tap();
  await page.getByRole('dialog').getByRole('button',{name:'Phone Playlist',exact:true}).tap();
 }
 await page.locator('.topbar [data-action="menu"]').tap();
 await page.locator('#playlist-nav').getByRole('button',{name:'Phone Playlist',exact:true}).tap();
 await page.locator('#content [data-action="download-playlist"]').tap();
 await navigate(page,'settings');
 const panel=page.locator('#download-task-panel');await expect(panel).toBeVisible();
 const save=panel.locator('[data-task-save]');await expect(save).toBeVisible();await inViewport(save);
 const pending=page.waitForEvent('download');await save.tap();
 const files=archiveFiles(await readFile(await(await pending).path()));
 expect([...files.keys()]).toEqual(['iPhone-Track-1.m4a','iPhone-Track-2.m4a','Phone Playlist.m3u8']);
 expect(files.get('iPhone-Track-1.m4a')).toEqual(originals[0]);expect(files.get('iPhone-Track-2.m4a')).toEqual(originals[1]);
 await panel.locator('[data-action="hide-download-tasks"]').tap();await expect(panel).toBeHidden();
 await page.locator('#download-tasks').tap();await expect(panel).toBeVisible();
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);expect(errors).toEqual([]);
});

test('provides mobile installation metadata and touch-accessible Safari help without pretending localhost is deployable @mobile',async({page,request})=>{
 const errors=await setup(page);await navigate(page,'settings');
 await page.locator('[data-action="mobile-install-help"]').tap();
 const help=page.locator('[data-mobile-install-help]');await expect(help).toBeVisible();
 await expect(help).toContainText('Safari');await expect(help).toContainText('HTTPS');
 await expect(help).toContainText('This address belongs to this device');
 await help.locator('.btn[data-action="close-dialog"]').tap();await expect(page.getByRole('dialog')).not.toBeVisible();
 await expect(page.locator('meta[name="apple-mobile-web-app-capable"]')).toHaveAttribute('content','yes');
 await expect(page.locator('meta[name="apple-mobile-web-app-title"]')).toHaveAttribute('content','Groovebox');
 expect(await page.locator('meta[name="viewport"]').getAttribute('content')).toContain('viewport-fit=cover');
 const manifestUrl=await page.locator('link[rel="manifest"]').getAttribute('href');
 const response=await request.get(manifestUrl);expect(response.ok()).toBe(true);
 const manifest=await response.json();expect(manifest).toMatchObject({display:'standalone',id:'/',start_url:'/',scope:'/'});
 const iconUrl=await page.locator('link[rel="apple-touch-icon"]').getAttribute('href');
 const icon=await request.get(iconUrl);expect(icon.ok()).toBe(true);expect(icon.headers()['content-type']).toContain('image/png');
 // Simulate the iOS standalone flag only; this does not exercise Safari's system installation UI.
 await page.addInitScript(()=>Object.defineProperty(navigator,'standalone',{configurable:true,get:()=>true}));
 await page.reload({waitUntil:'domcontentloaded'});
 await page.locator('[data-action="mobile-install-help"]').tap();
 await expect(page.locator('[data-mobile-install-help]')).toContainText('Groovebox is already open from your Home Screen.');
 await page.locator('[data-mobile-install-help] .btn[data-action="close-dialog"]').tap();
 await expect(page.getByRole('dialog')).not.toBeVisible();
 expect(errors).toEqual([]);
});
