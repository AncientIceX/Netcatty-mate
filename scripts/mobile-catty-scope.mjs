import assert from 'node:assert/strict';
import { stripTypeScriptTypes } from 'node:module';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { createAndroidPrivacyService } from '../infrastructure/mobile/androidPrivacy.ts';
import { createCattyToolsFromCatalog, withCattyToolContext } from '../infrastructure/ai/harness/capabilityTools.ts';
import { initializeModelPrivacy } from '../infrastructure/ai/harness/modelPrivacy.ts';
import { ToolResultDedup } from '../infrastructure/ai/harness/toolResultDedup.ts';

const writes = [];
const window = { innerWidth: 412, setTimeout, clearTimeout, __createAndroidPrivacyService: createAndroidPrivacyService,
  NativeBridge: { getHomeDirSync: () => '/sandbox', sshExecOnSession(reqId, sid, config, command) {
    writes.push([sid, config, command]);
    window.__onNativeEvent('async_response', Buffer.from(JSON.stringify({ reqId, success: true, stdout: 'fixture-ok', exitCode: 0 })).toString('base64'));
  } } };
const realm = vm.createContext({ window, document: { documentElement: { setAttribute() {} } }, navigator: { userAgent: 'Android' },
  localStorage: { getItem: () => null, setItem() {} }, TextEncoder, TextDecoder, crypto, URL, URLSearchParams, atob, btoa, console, queueMicrotask });
const source = readFileSync(process.env.BRIDGE_SOURCE || 'infrastructure/mobile/androidBridgePolyfill.ts', 'utf8');
vm.runInContext(stripTypeScriptTypes(source.replace(/export function /g, 'function ')) + '\ninstallAndroidBridgePolyfill();', realm);
const bridge = window.netcatty;
const make = (sessionId) => ({sessionId, label: sessionId, protocol: 'ssh', connected: true, hostname: 'test.example', hostId: 'same',
  password: 'never-export', hostChain: [{hostId: 'jump', privateKey: 'never-export'}]});
let sessions = [make('alpha'), {...make('beta'), connected: false}, make('')];
async function chat(id, mode, scope) {
  await initializeModelPrivacy(bridge, id);
  const {tools, toolsContext} = createCattyToolsFromCatalog(bridge, () => ({sessions:scope(),workspaceId:'work'}), [], mode, undefined, id, undefined, new ToolResultDedup());
  return (name, args = {}) => withCattyToolContext(tools[name], toolsContext[name]).execute(args);
}
const call = await chat('one','auto',()=>sessions);
const other = await chat('two','observer',()=>[make('gamma')]);
const env = await call('get_environment', {scopedSessionIds:['gamma']});
assert.equal(env.error, undefined, env.error);
assert.equal(env.environment,'netcatty-terminal');
assert.equal(env.hostCount,2);
assert.equal(JSON.stringify(env.hosts.map(h=>[h.sessionId,h.connected])),JSON.stringify([['alpha',true],['beta',false]]));
assert(!JSON.stringify(env).includes('never-export'));
assert.equal((await other('get_environment')).hosts[0].sessionId,'gamma');
const exec = (fn,sessionId) => fn('terminal_execute',{sessionId,command:'printf fixture-ok'});
assert.match((await exec(call,'gamma')).error,/scope/);
assert.match((await exec(other,'gamma')).error,/Observer/);
assert.match((await exec(call,'beta')).error,/connect/i);
assert.equal((await exec(call,'alpha')).stdout,'fixture-ok');
sessions = [{...make('beta'), label:'renamed'}, make('delta')];
const changed = await call('get_environment');
assert.equal((await call('workspace_get_info')).sessions[0].label,'renamed');
assert.equal((await call('workspace_get_session_info',{sessionId:'beta'})).label,'renamed');
assert.equal(changed.hosts[0].label,'renamed');
assert.equal(changed.hosts[0].connected,true);
assert.equal(changed.hosts[1].sessionId,'delta');
assert.match((await exec(call,'alpha')).error,/scope/);
assert.equal((await exec(call,'beta')).exitCode,0);
assert.deepEqual(writes,[['alpha','','printf fixture-ok'],['beta','','printf fixture-ok']]);
sessions=[];
assert.equal((await call('get_environment')).hostCount,0);
assert.equal((await bridge.aiCapability('netcatty/unknown',{},'one')).ok,false);
console.log('PASS Android Catty live scoped environment, privacy, isolation, reconnect, rename, close, observer and SSH native dispatch fixture');
