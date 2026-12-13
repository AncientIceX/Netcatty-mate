import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE||'playwright');
const version=(await readFile('android/AndroidManifest.xml','utf8')).match(/android:versionName="([^"]+)"/)[1];
const root=resolve('dist');
const server=createServer(async(req,res)=>{try{const u=new URL(req.url,'http://localhost');const p=resolve(root,'.'+(u.pathname==='/'?'/index.html':decodeURIComponent(u.pathname)));if(!p.startsWith(root+'/'))throw Error();res.setHeader('Content-Type',({'.html':'text/html','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.json':'application/json'})[extname(p)]||'application/octet-stream');res.end(await readFile(p));}catch{res.statusCode=404;res.end();}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
await mkdir('terminal-input-results',{recursive:true});
const browser=await chromium.launch({executablePath:process.env.CHROME});const reports=[];
try{
 for(const [width,height,theme] of [[390,844,'light'],[320,740,'dark'],[360,800,'light'],[430,920,'dark'],[844,390,'light']]){
  const page=await browser.newPage({viewport:{width,height},hasTouch:true});
  const errors=[];page.on('pageerror',e=>errors.push(e.stack||e.message));
  await page.addInitScript(({theme,version})=>{
   window.__errors=[];window.__writes=[];window.__ime=0;
   window.addEventListener('unhandledrejection',e=>window.__errors.push(String(e.reason)));
   localStorage.setItem('netcatty_theme_v1',theme);
   localStorage.setItem('netcatty_ui_language_v1','zh-CN');
   const emit=(type,payload)=>window.__onNativeEvent(type,btoa(unescape(encodeURIComponent(JSON.stringify(payload)))));
   const dec=b=>decodeURIComponent(escape(atob(b)));
   if(innerWidth===360 || innerWidth===844) localStorage.setItem('netcatty_hosts_v1',JSON.stringify(Array.from({length:8},(_,i)=>({id:'host-'+i,label:'测试主机-'+i+'-超长名称用于检查手机窄屏显示',hostname:'demo-'+i+'.example.invalid',port:22,username:'test',protocol:'ssh',tags:[]}))));
   window.NativeBridge={getVersionNameSync:()=>version,
    startLocalShell:(reqId,sessionId)=>{window.__sid=sessionId;emit('ssh_connected',{reqId,sessionId});setTimeout(()=>window.__onTerminalBytesB64(sessionId,btoa('fixture$ ')),50);},
    writeTerminalBytesB64:(id,b64)=>window.__writes.push(dec(b64)),
    showSoftKeyboard:()=>{window.__ime++;},vibrateShort:()=>{},
    resizeSshPty:()=>{},closeSession:()=>{},setTerminalOutputPaused:(reqId)=>emit('async_response',{reqId,ok:true}),acknowledgeTerminalOutput:()=>{},
    getSessionRemoteInfoSync:()=>'{}',getHomeDirSync:()=>'/sandbox',getDeviceSysInfo:()=>'{}',credentialsAvailable:()=>true,credentialsEncrypt:s=>'fixture:'+s,credentialsDecrypt:s=>s.slice(8),setStatusBarColorHex:()=>{},listPortForwardsSync:()=>'[]'};
  },{theme,version});
  try{
   await page.goto(`http://127.0.0.1:${server.address().port}`,{waitUntil:'networkidle'});
   await page.locator('.netcatty-shell').waitFor();
   await page.waitForTimeout(500);
   const shot=label=>page.screenshot({path:`terminal-input-results/vault-${width}-${label}.png`});
   await shot('home');
   console.log(width,await page.evaluate(()=>[document.body.innerText.slice(0,120),document.querySelector('[data-section=vault-view]')?.dataset.phone]));
   assert.equal(await page.evaluate(async()=>(await window.netcatty.getAppInfo()).version),version);
   if(width===360 || width===844) assert.ok((await page.locator('body').innerText()).includes('测试主机-0'));
   if(width<1024){
    const nav=page.locator('.phone-vault-nav');await nav.waitFor({timeout:2500});
    const main=await page.locator('[data-section=vault-main]').boundingBox();assert.ok(main.width>=width-12);
    const header=page.locator('[data-section=vault-hosts-header]');
    for(const e of await header.locator('button:visible,input:visible').all()){
     const box=await e.boundingBox();assert.ok(box.x>=0 && box.x+box.width<=width+1,JSON.stringify(box));
    }
    await nav.locator('button').last().tap();await page.waitForTimeout(250);await shot('menu');
    await page.locator('[data-section=vault-sidebar]').waitFor();await page.keyboard.press('Escape');
    await nav.locator('button').nth(1).tap();await page.waitForTimeout(350);await shot('keys');
    await nav.locator('button').first().tap();await header.waitFor();
   }
   assert.deepEqual(errors,[]);
  }finally{await page.close();}
 }
}finally{await browser.close();server.close();}
