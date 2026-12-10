import {test,expect} from '@playwright/test';
test.use({hasTouch:true});
for(const viewport of [{width:320,height:568},{width:375,height:667},{width:390,height:844},{width:844,height:390}]){
 test(`mobile CSS keeps controls visible and touchable at ${viewport.width}x${viewport.height}`,async({page})=>{
  await page.setViewportSize(viewport);
  await page.goto('/#settings');
  await expect(page.locator('#eq-enabled')).toBeVisible();
  const metrics=await page.evaluate(()=>{
   const visible=element=>{const r=element.getBoundingClientRect();return r.width>0&&r.height>0;};
   const rect=element=>{const r=element.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height,right:r.right,bottom:r.bottom};};
   const buttons=[...document.querySelectorAll('.player button')].filter(visible).map(element=>({action:element.dataset.action,...rect(element)}));
   return {viewport:innerWidth,doc:document.documentElement.scrollWidth,workspace:document.querySelector('.workspace').scrollWidth,content:document.querySelector('#content').getBoundingClientRect().width,buttons,overflow:[...document.querySelectorAll('#content label, #content select')].filter(e=>e.getBoundingClientRect().right>innerWidth+1).map(e=>({tag:e.tagName,id:e.id,text:e.textContent.slice(0,60),...rect(e)}))};
  });
  console.log(JSON.stringify({viewport,metrics}));
  await page.screenshot({path:`/tmp/groovebox-mobile-style/settings-${viewport.width}.png`,fullPage:true});
  expect(metrics.workspace).toBeLessThanOrEqual(metrics.content+1);
  for(const button of metrics.buttons){expect(button.width).toBeGreaterThanOrEqual(44);expect(button.height).toBeGreaterThanOrEqual(44);}
  const transport=metrics.buttons.filter(b=>['shuffle','previous','toggle','next','repeat','queue-panel'].includes(b.action));
  for(let a=0;a<transport.length;a++)for(let b=a+1;b<transport.length;b++){const x=transport[a],y=transport[b];expect(Math.min(x.right,y.right)-Math.max(x.x,y.x)>0&&Math.min(x.bottom,y.bottom)-Math.max(x.y,y.y)>0).toBe(false);}
  const control=page.locator('#player-toggle');const box=await control.boundingBox();expect(box.width).toBeGreaterThanOrEqual(44);expect(box.height).toBeGreaterThanOrEqual(44);
 });
}
