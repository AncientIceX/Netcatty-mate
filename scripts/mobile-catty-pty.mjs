// Node >=22.13. Exercise the actual standalone Android bridge. No SSH server.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
import vm from 'node:vm';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {setTimeout as delay} from 'node:timers/promises';

const writes = [], visible = [], connected = new Map(), timers = new Set();
let forbidden = 0, invalid = false;
const b64 = value => Buffer.from(value).toString('base64');
const event = (name, payload) => window.__onNativeEvent(name,b64(JSON.stringify(payload)));
const output = (id, data) => window.__onTerminalBytesB64(id,b64(data));
const native = {
  getHomeDirSync: () => '/sandbox',
  sshExecOnSession() { forbidden++; throw Error('Independent exec forbidden'); },
  connectSshSession(reqId,json) {
    const {sessionId} = JSON.parse(json);
    connected.set(sessionId,reqId);
    event('ssh_connected',{sessionId,reqId});
  },
  closeSession(id) { connected.delete(id); },
  writeTerminalBytesB64(id,data) { writes.push({id,user:Buffer.from(data,'base64').toString()}); },
  writeAiSshPty(id,connection,token,data,interrupt) {
    if (connected.get(id) !== connection) return false;
    writes.push({id,connection,token,line:Buffer.from(data,'base64').toString(),interrupt});
    return true;
  },
};
const window = {innerWidth:412,NativeBridge:native,
  setTimeout(fn,ms) { const timer={fn,ms}; timers.add(timer); return timer; },
  clearTimeout(timer) { timers.delete(timer); },
  __createAndroidPrivacyService:()=>({restore(chat,v) {
    if (invalid || !['one','two'].includes(chat)) throw Error('unavailable');
    return v;
  }}),
};
const context=vm.createContext({window,document:{documentElement:{setAttribute(){}}},navigator:{userAgent:'Android'},
  localStorage:{getItem:()=>null,setItem(){}},TextEncoder,TextDecoder,crypto,URL,URLSearchParams,atob,btoa,console,queueMicrotask});
const source=readFileSync(process.env.BRIDGE_SOURCE||'infrastructure/mobile/androidBridgePolyfill.ts','utf8');
vm.runInContext(stripTypeScriptTypes(source.replace(/export function /g,'function '))+'\ninstallAndroidBridgePolyfill();',context);
const bridge=window.netcatty;
const connect = sessionId => bridge.startSSHSession({sessionId});
const exec = (id='a',chat='one',cmd='pwd') => bridge.aiExec(id,cmd,chat);
const prompt = id => output(id,'\r\nuser@host:~$ ');
const blocked = async (...args) => {
  const n=writes.length;
  assert.ok((await exec(...args)).error);
  assert.equal(writes.length,n);
};
await blocked();
await connect('a');
await blocked();
for (const id of ['a','b']) {
  if (id==='b') await connect(id);
  bridge.onSessionData(id,data=>visible.push([id,data]));
  prompt(id);
}
await blocked('a','unknown');
await blocked('a','one','date\rwhoami');
const first=exec(), a=writes.at(-1);
assert.match(a.line,/pwd/);
assert.equal(visible.length,2); // no synthetic display
await blocked('a','two');
const second=exec('b','two'), b=writes.at(-1);
const frame=(t,out,code=0)=>`\x1b]6339;${t}B\x07${out}\x1b]6339;${t}E${code}\x07`;
output('a',a.line+frame(b.token,'foreign'));
for(const byte of Buffer.from(frame(a.token,'雪\r\n',7))) output('a',[byte]);
assert.equal((await first).stdout,'雪\n');
assert.equal((await first).exitCode,7);
await bridge.aiCattyCancelExec('one');
assert.equal(writes.length,2);
await bridge.aiSetChatSessionCancelled('two',true);
assert.match((await second).error,/cancel/i);
assert.equal(writes.at(-1).interrupt,true);
assert.equal(writes.at(-1).token,b.token);
prompt('a');
await blocked('a','two');
await bridge.aiSetChatSessionCancelled('two',false);
const active=exec(), old=writes.at(-1);
await connect('a');
assert.match((await active).error,/disconnect/i);
await bridge.aiCattyCancelExec('one');
assert.equal(writes.at(-1),old);
prompt('a');
const resumed=exec('a','two'), fresh=writes.at(-1);
event('terminal_exit',{sessionId:'a',reqId:old.connection});
output('a',frame(old.token,'old')+frame(fresh.token,'current'));
assert.equal((await resumed).stdout,'current');
prompt('a');
const takeover=exec();
output('a','Password: ');
bridge.writeToSession('a','typed');
assert.ok((await takeover).error);
assert.equal(writes.at(-1).user,'typed');
prompt('a');
await blocked();
bridge.writeToSession('a','\r');
output('a','Password: ');
await blocked();
prompt('a');
bridge.writeToSession('a','first\nsecond\n',{lineDelayMs:50});
prompt('a');
await blocked();
bridge.interruptSession('a',undefined,{cancelPendingWritesOnly:true});
const timeout=exec();
[...timers].find(t=>t.ms===30000).fn();
assert.match((await timeout).error,/timed out/);
assert.equal(writes.at(-1).interrupt,true);
prompt('a');
const retired=exec();
invalid=true;
output('a',frame(writes.at(-1).token,'private'));
assert.equal((await retired).stdout,undefined);
invalid=false;
prompt('a');
const lost=exec();
event('terminal_error',{sessionId:'a'});
assert.match((await lost).error,/disconnect/i);
await blocked();
assert.equal(timers.size,0);

// Linux util-linux script allocates a real, persistent, echoing PTY. Only
// forward the bridge's bytes. No synthetic prompt/echo/result in this test.
if (process.platform==='linux') {
  await connect('local-fixture');
  let screen='';
  bridge.onSessionData('local-fixture',data=>{screen+=data;});
  const proc=spawn('script',['-qefc','bash --noprofile --norc -i','/dev/null'],{
    cwd:'/',env:{PATH:'/usr/bin:/bin',TERM:'xterm-256color',PS1:'fixture$ ',HISTFILE:'/dev/null',LC_ALL:'C.UTF-8'},timeout:8000,
  });
  const closed=once(proc,'close');
  proc.stdout.on('data',chunk=>output('local-fixture',chunk));
  native.writeAiSshPty=(id,connection,token,data,interrupt)=>{
    assert.equal(id,'local-fixture');
    proc.stdin.write(interrupt?'\x03':Buffer.from(data,'base64'));
    return true;
  };
  const ready=async()=>{
    for(let i=0;i<200 && !screen.endsWith('fixture$ ');i++) await delay(10);
    assert.ok(screen.endsWith('fixture$ '));
  };
  const run=async cmd=>{
    await ready();
    screen='';
    const result=await Promise.race([exec('local-fixture','one',cmd),delay(2500,null,{ref:false})]);
    assert.ok(result && !result.error,result?.error);
    assert.ok(screen.includes(cmd),JSON.stringify(screen));
    return result;
  };
  try {
    assert.equal((await run('cd /usr')).exitCode,0);
    assert.equal((await run('pwd')).stdout,'/usr\n');
    assert.match(screen,/\/usr\r?\n/);
    assert.equal((await run('printf hello')).stdout,'hello');
    assert.equal((await run('false')).exitCode,1);
  } finally { proc.stdin.end('exit\r'); await closed; }
  console.log('PASS persistent Bash PTY echo, cd, pwd, no newline, nonzero exit');
}
assert.equal(forbidden,0);
console.log('PASS real bridge isolation, cancellation, timeout, input, paste, privacy, reconnect, no exec');
