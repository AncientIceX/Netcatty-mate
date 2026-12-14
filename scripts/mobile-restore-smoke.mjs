#!/usr/bin/env node
// CI-only production UI; all credentials and HTTP responses are isolated fixtures.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { resolve, extname } from 'node:path';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root=resolve(process.env.TEST_DIST || 'dist');
const server=createServer(async(req,res)=>{try{const p=resolve(root,'.'+(new URL(req.url,'http://localhost').pathname==='/'?'/index.html':decodeURIComponent(new URL(req.url,'http://localhost').pathname)));if(!p.startsWith(root+'/'))throw Error();res.setHeader('Content-Type',({'.html':'text/html','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.json':'application/json'})[extname(p)]||'application/octet-stream');res.end(await readFile(p));}catch{res.statusCode=404;res.end();}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const browser=await chromium.launch({executablePath:process.env.CHROME});
await mkdir('webdav-smoke-results',{recursive:true});
try{
 {
  const page=await browser.newPage({viewport:{width:412,height:915},isMobile:true,hasTouch:true});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  page.setDefaultTimeout(16000);
  const {encryptPayload}=await import('../infrastructure/services/EncryptionService.ts');
  const backup=await encryptPayload({hosts:[{id:'restored-1',label:'QA-Pulled',hostname:'fixture.example.invalid',port:22,username:'test',protocol:'ssh',tags:[]}],keys:[],identities:[],customGroups:[],snippets:[],notes:[]},'Fixture-only-123!','fixture-pc','PC','fixture');
  await page.addInitScript(({backup})=>{
   window.__errors=[];window.__requests=[];window.__mode='fail';
   window.addEventListener('unhandledrejection',e=>window.__errors.push(String(e.reason)));
   // Fake at-rest encryption ONLY in this isolated test, never real credentials.
   window.NativeBridge={getHomeDirSync:()=>'/sandbox',getDeviceSysInfo:()=>'{}',credentialsAvailable:()=>true,credentialsEncrypt:s=>'fixture:'+s,credentialsDecrypt:s=>s.slice(8),setStatusBarColorHex:()=>{},listPortForwardsSync:()=>'[]',
    vaultBackupAsync(reqId,op,raw){
     const result=op==='create'?{created:true,backup:{id:'fixture',createdAt:1,reason:JSON.parse(raw).reason,preview:{}}}:op==='list'?[]:{encryptionAvailable:true};
     queueMicrotask(()=>window.__onNativeEvent('async_response',btoa(JSON.stringify({reqId,ok:true,result}))));
    },
    httpFetchAsync:(reqId,url,method)=>{window.__requests.push({url,method});setTimeout(()=>window.__onNativeEvent('async_response',btoa(JSON.stringify({reqId,ok:window.__mode==='ok',status:window.__mode==='ok'?(method==='GET'?200:207):window.__mode==='timeout'?0:401,data:method==='GET'?JSON.stringify(backup):'',error:window.__mode==='timeout'?'HTTP request timed out':'fixture authentication failure'}))),window.__mode==='timeout'?1200:30);},
   };
   window.NativeBridge.cloudReadFetchAsync = (...args) => window.NativeBridge.httpFetchAsync(...args);
  },{backup});
  try{
   await page.goto(`http://127.0.0.1:${server.address().port}`,{waitUntil:'networkidle'});
   await page.locator('.netcatty-shell').waitFor();
   await page.locator('input[placeholder*="SSH"]:visible').first().fill('previous-filter');
   await page.evaluate(()=>window.netcatty.openSettingsWindow());
   await page.locator('.settings-window').waitFor();
   await page.getByRole('tab',{name:/云同步|Cloud Sync|Sync & Cloud/i}).click();
   const form=page.locator('.settings-window form');
   await form.locator('input[type=password]').nth(0).fill('Fixture-only-123!');
   await form.locator('input[type=password]').nth(1).fill('Fixture-only-123!');
   await form.locator('input[type=checkbox]').check();
   await form.locator('button[type=submit]').click();
   const webdav=page.getByText('WebDAV',{exact:true}).locator('xpath=ancestor::div[contains(@class,"border")][1]');
   await webdav.getByRole('button',{name:/^(连接|Connect|编辑|Edit)$/i}).click();
   const dialog=page.getByRole('dialog').filter({has:page.locator('input[placeholder="https://dav.example.com/remote.php/webdav/"]')});
   await dialog.waitFor();
   await page.waitForTimeout(300);
   const inputs=dialog.locator('input');
   await inputs.nth(0).fill('https://fixture.invalid/dav');
   await dialog.locator('input[autocomplete=username]').fill('fixture-user');
   await dialog.locator('input[autocomplete=current-password]').fill('fixture-password');
   await page.evaluate(()=>{window.__mode='ok';});
   await dialog.getByRole('button',{name:/^保存$|^Save$/i}).click();
   await dialog.waitFor({state:'hidden'});
   await page.waitForFunction(()=>localStorage.getItem('netcatty_hosts_v1')?.includes('QA-Pulled'));
   await page.waitForFunction(()=>document.body.innerText.includes('Restored and verified') || document.body.innerText.includes('已恢复并核对'));
   await page.waitForFunction(()=>!document.body.innerText.includes('Restored and verified') && !document.body.innerText.includes('已恢复并核对'));
   await webdav.getByRole('button',{name:/Pull \/ Restore|拉取恢复/}).click();
   await page.waitForFunction(()=>window.__requests.filter(r=>r.method==='GET').length>=2);
   await page.waitForFunction(()=>document.body.innerText.includes('Restored and verified') || document.body.innerText.includes('已恢复并核对'));
   await page.evaluate(()=>window.netcatty.closeSettingsWindow());
   const visibleHost=page.locator('[data-section="vault-host-list"]').getByText('QA-Pulled',{exact:true});
   await visibleHost.waitFor();
   assert.equal(await page.locator('input[placeholder*="SSH"]:visible').first().inputValue(),'');
   assert.ok(await page.evaluate(()=>window.__requests.every(r=>['GET','HEAD','PROPFIND'].includes(r.method)) && window.__errors.length===0));
   await page.screenshot({path:'webdav-smoke-results/verify-home.png'});
   await page.reload();
   await visibleHost.waitFor();
   assert.deepEqual(errors,[]);
   console.log('PASS encrypted WebDAV → manual restore → visible vault host without restart → persisted after reload');
  }finally{await page.close();}
 }
}finally{await browser.close();server.close();}
