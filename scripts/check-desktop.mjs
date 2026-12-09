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
if(app.hasSingleInstanceLock())app.whenReady().then(()=>{
const control=createServer(async(req,res)=>{
const window=BrowserWindow.getAllWindows()[0];
let result;
if(req.url==='/status')result={windows:BrowserWindow.getAllWindows().length,minimized:window?.isMinimized(),url:window?.webContents.getURL(),preferences:window?.webContents.getLastWebPreferences()};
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
 await control('/close');assert.equal((await control('/status')).windows,0);await control('/activate');
 for(let i=0;i<50;i++){if((await control('/status')).windows===1)break;await new Promise(r=>setTimeout(r,100));}
 assert.equal((await control('/status')).windows,1);
 for(let i=0;i<50;i++){if((await control('/status')).url===status.url)break;await new Promise(r=>setTimeout(r,100));}
 assert.equal((await control('/status')).url,status.url);
 assert.match((await control('/page')).title,/Groovebox/);console.log('PASS close then activate');
 const exit=new Promise(resolve=>child.once('exit',resolve));await control('/quit');await timeout(exit,5000,'quit did not exit');
 await assert.rejects(fetch('http://127.0.0.1:'+port+'/'));console.log('PASS quit exits and releases private server');
}finally{if(child&&child.exitCode===null)child.kill('SIGKILL');if(second&&second.exitCode===null)second.kill('SIGKILL');await rm(dir,{recursive:true,force:true});}
