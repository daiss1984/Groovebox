import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp,writeFile,rm,mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';
import {execFile} from 'node:child_process';
import {createServer} from 'node:net';
const exec=promisify(execFile);
// Optional native smoke check: node scripts/check-desktop.mjs [existing-app-bundle]
// Copies only the Electron runtime into an isolated fixture and loads current desktop code.
// Never opens the installed application or uses its profile.
const root=fileURLToPath(new URL('../',import.meta.url));
if(process.platform!=='darwin')throw new Error('This native desktop check requires macOS.');
const runtimeBundle=process.argv[2]??join(root,'dist/macos/.build.noindex',`Groovebox-darwin-${process.arch}`,'Groovebox.app');
const dir=await mkdtemp(join(tmpdir(),'groovebox-desktop-lifecycle-'));
const profile=join(dir,'profile');
const app=join(dir,'Lifecycle.app');
const freePort=()=>new Promise(resolve=>{const s=createServer();s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>resolve(p));});});
const port=await freePort();
let child,second;
const timeout=(promise,ms,message)=>Promise.race([promise,new Promise((_,reject)=>setTimeout(()=>reject(new Error(message)),ms).unref())]);
try{
 await exec('ditto',[runtimeBundle,app]);
 await mkdir(profile,{recursive:true});
 const resources=join(app,'Contents/Resources/app');
 await rm(resources,{recursive:true,force:true});await mkdir(resources);
 await writeFile(join(resources,'package.json'),JSON.stringify({name:'groovebox-lifecycle-test',main:'main.mjs',type:'module'}));
 await writeFile(join(resources,'main.mjs'),`import {app,BrowserWindow,dialog} from 'electron';
import {createServer} from 'node:http';
app.setPath('userData',${JSON.stringify(profile)});
dialog.showErrorBox=(title,message)=>console.error('FIXTURE_STARTUP_ERROR',title,message);
await import(${JSON.stringify(root+'/desktop/main.mjs')});
if(app.hasSingleInstanceLock())app.whenReady().then(async()=>{
// Let the desktop module initialize its private token before sharing its server.
for(let attempt=0;attempt<200;attempt++){
try{await fetch('http://127.0.0.1:'+process.env.GROOVEBOX_DESKTOP_PORT+'/');break;}
catch{await new Promise(resolve=>setTimeout(resolve,25));}
}
const {server}=await import(${JSON.stringify(root+'/server/index.mjs')});
const handlers=server.listeners('request');for(const handler of handlers)server.removeListener('request',handler);
server.on('request',(req,res)=>{
if(req.url==='/__fixture/background-transfer'){
res.writeHead(200,{'Content-Type':'application/octet-stream'});
let sent=0;const interval=setInterval(()=>{res.write(Buffer.alloc(65536,17));if(++sent===12){clearInterval(interval);res.end();}},80);
res.once('close',()=>clearInterval(interval));return;
}
for(const handler of handlers)handler.call(server,req,res);
});
const control=createServer(async(req,res)=>{
const window=BrowserWindow.getAllWindows()[0];
let result;
if(req.url==='/status')result={windows:BrowserWindow.getAllWindows().length,id:window?.id,visible:window?.isVisible(),minimized:window?.isMinimized(),url:window?.webContents.getURL(),preferences:window?.webContents.getLastWebPreferences()};
else if(req.url==='/begin-background'){
const start=async function(){
window.fixtureMarker=crypto.randomUUID();window.fixtureTicks=0;window.fixtureBytes=0;window.fixtureTransferDone=false;
setInterval(()=>{window.fixtureTicks++;},50);
window.fixtureTransfer=(async()=>{const response=await fetch('/__fixture/background-transfer');const reader=response.body.getReader();for(;;){const {done,value}=await reader.read();if(done)break;window.fixtureBytes+=value.byteLength;}window.fixtureTransferDone=true;})().catch(error=>{window.fixtureTransferError=error.message;});
await document.querySelector('#audio').play();return {marker:window.fixtureMarker};
};result=await window.webContents.executeJavaScript('('+start.toString()+')()',true);
}
else if(req.url==='/background-state')result=await window.webContents.executeJavaScript('({marker:window.fixtureMarker,ticks:window.fixtureTicks,bytes:window.fixtureBytes,done:window.fixtureTransferDone,error:window.fixtureTransferError,paused:document.querySelector("#audio").paused,time:document.querySelector("#audio").currentTime,source:document.querySelector("#audio").currentSrc})');
else if(req.url==='/page')result=await window.webContents.executeJavaScript('({title:document.title,tracks:document.querySelectorAll("#content tr[data-track]").length})');
else if(req.url==='/blocked-navigation'){await window.webContents.executeJavaScript('location.href="http://example.invalid/"');result={ok:true};}
else if(req.url==='/minimize'){window.minimize();result={ok:true};}
else if(req.url==='/close'){window.close();result={ok:true};}
else if(req.url==='/activate'){app.emit('activate',{},false);result={ok:true};}
else if(req.url==='/quit'){res.end('{}',()=>app.quit());return;}
res.setHeader('content-type','application/json');res.end(JSON.stringify(result));
});
control.listen(0,'127.0.0.1',()=>console.log('CONTROL='+control.address().port));
});
`);
 await exec('codesign',['--force','--deep','--sign','-',app]);
 const env={...process.env,GROOVEBOX_DESKTOP_PORT:String(port)};
 const args=['--user-data-dir='+profile];
 child=spawn(join(app,'Contents/MacOS/Groovebox'),args,{env,stdio:['ignore','pipe','pipe']});
 let stderr='';child.stderr.on('data',x=>{stderr+=x;});
 const controlPort=await timeout(new Promise((resolve,reject)=>{child.once('exit',code=>reject(new Error('early exit '+code+' '+stderr)));child.stdout.on('data',x=>{const m=/CONTROL=(\d+)/.exec(String(x));if(m)resolve(Number(m[1]));});}),20000,'control startup');
 const control=async path=>{const r=await fetch('http://127.0.0.1:'+controlPort+path);return r.json();};
 let status;
 for(let i=0;i<60;i++){status=await control('/status');if(status.url?.startsWith('http://127.0.0.1:'+port))break;await new Promise(r=>setTimeout(r,100));}
 assert.equal(status.windows,1);assert.equal(status.preferences.sandbox,true);assert.equal(status.preferences.contextIsolation,true);assert.equal(status.preferences.nodeIntegration,false);
 assert.equal((await fetch('http://127.0.0.1:'+port+'/')).status,403);
 assert.match((await control('/page')).title,/Groovebox/);
 console.log('PASS startup, sandbox, private HTTP authentication');
 second=spawn(join(app,'Contents/MacOS/Groovebox'),args,{env,stdio:'ignore'});
 await timeout(new Promise(resolve=>second.once('exit',resolve)),10000,'second-instance exit');
 assert.equal((await control('/status')).windows,1);console.log('PASS single-instance lock');
 await control('/minimize');await new Promise(r=>setTimeout(r,350));
 assert.equal((await control('/status')).minimized,true);await control('/activate');await new Promise(r=>setTimeout(r,350));
 assert.equal((await control('/status')).minimized,false);console.log('PASS activate restores minimized window');
 await control('/blocked-navigation');await new Promise(r=>setTimeout(r,300));assert.equal((await control('/status')).url,status.url);console.log('PASS blocked HTTP navigation');
 await control('/begin-background');
 let before;
 for(let i=0;i<50;i++){before=await control('/background-state');if(before.bytes>0&&before.time>0)break;await new Promise(r=>setTimeout(r,50));}
 assert.ok(before.bytes>0,JSON.stringify(before));assert.ok(before.time>0);assert.equal(before.paused,false);
 const previousWindow=await control('/status');
 await control('/close');
 const hidden=await control('/status');assert.equal(hidden.windows,1);assert.equal(hidden.id,previousWindow.id);assert.equal(hidden.visible,false);
 await new Promise(r=>setTimeout(r,600));
 const continued=await control('/background-state');
 assert.equal(continued.marker,before.marker);assert.equal(continued.source,before.source);assert.equal(continued.paused,false);
 assert.ok(continued.time>before.time+.2,'audio clock must continue while window is hidden');
 assert.ok(continued.bytes>before.bytes,'an in-flight response must continue in the same hidden renderer');
 assert.ok(continued.ticks>before.ticks,'renderer callbacks must continue without exact timing assumptions');
 assert.equal(continued.error,undefined);
 console.log('PASS close hides the same renderer while audio and an in-flight transfer continue');
 await control('/activate');
 const reopened=await control('/status');assert.equal(reopened.windows,1);assert.equal(reopened.id,previousWindow.id);assert.equal(reopened.visible,true);
 assert.equal(reopened.url,status.url);assert.equal((await control('/background-state')).marker,before.marker);
 for(let i=0;i<50;i++){if((await control('/background-state')).done)break;await new Promise(r=>setTimeout(r,50));}
 const complete=await control('/background-state');assert.equal(complete.done,true);assert.equal(complete.bytes,12*65536);
 assert.match((await control('/page')).title,/Groovebox/);console.log('PASS activate restores the same window and completes the original transfer');
 await control('/close');assert.equal((await control('/status')).visible,false);
 second=spawn(join(app,'Contents/MacOS/Groovebox'),args,{env,stdio:'ignore'});
 await timeout(new Promise(resolve=>second.once('exit',resolve)),10000,'hidden-window second-instance exit');
 const restoredByInstance=await control('/status');
 assert.equal(restoredByInstance.visible,true);assert.equal(restoredByInstance.id,previousWindow.id);
 assert.equal((await control('/background-state')).marker,before.marker);console.log('PASS second instance shows the same hidden renderer');
 await control('/close');assert.equal((await control('/status')).visible,false);
 const exit=new Promise(resolve=>child.once('exit',resolve));await control('/quit');await timeout(exit,5000,'quit did not exit');
 await assert.rejects(fetch('http://127.0.0.1:'+port+'/'));console.log('PASS quit exits and releases private server');
}finally{if(child&&child.exitCode===null)child.kill('SIGKILL');if(second&&second.exitCode===null)second.kill('SIGKILL');await rm(dir,{recursive:true,force:true});}
