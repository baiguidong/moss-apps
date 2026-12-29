import { app, BrowserWindow, ipcMain, powerMonitor, shell } from 'electron';
import fs from 'node:fs/promises';
import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';

const option = name => process.argv.find(v => v.startsWith('--'+name+'='))?.split('=')[1];
const source = option('package'), core = option('core'), count = Number(option('runs') || 20);
if (!source || !core || !Number.isInteger(count) || count < 1 || process.platform !== 'darwin') throw Error('Requires macOS, --core=PATH --package=PATH [--runs=20]');
const { AppRuntimeHost } = await import(path.resolve(core, 'packages/app-runtime/src/host/index.mjs'));
const { createAppSignaturePayload, writePackageChecksums } = await import(path.resolve(core,'packages/app-runtime/src/packages/index.mjs'));
const { createDesktopControlFeature } = await import(path.resolve(core,'ui/src/desktop-control/feature.mjs'));
const root = mkdtempSync(path.join(os.tmpdir(),'moss-native-electron-'));
app.setPath('userData', path.join(root,'user-data'));
app.commandLine.appendSwitch('disable-gpu');
let runtime, window, target;
let phase = 'install';
const settingsRequestOptions = { timeoutMs: 60000 }; // Match the App UI's cold-start budget.

const targetBundleId = 'ai.moss.benchmark.x' + process.pid;
let settings = { enabled:false, apps:[{bundleId:targetBundleId,name:'Moss migration test'}] };
const feature = createDesktopControlFeature({ app, ipcMain, powerMonitor, shell, getMainWindow:() => window, getRuntime:() => runtime,
  getSettings:() => settings, saveSettings:value => {settings=value;}, publish() {}, expectedBundleId:'com.github.Electron' });
const timeout = setTimeout(() => { target?.kill(); console.error('Native integration timed out', phase); app.exit(1); }, 300000);
void (async () => { try {
  const fixture = path.join(root,'fixture');
  await fs.cp(source,fixture,{recursive:true});
  const manifest = JSON.parse(await fs.readFile(path.join(fixture,'app.moss.json'),'utf8'));
  let trustedPublishers;
  {
    const checksums = await writePackageChecksums(fixture), {publicKey,privateKey} = generateKeyPairSync('ed25519');
    const metadata = {schemaVersion:1,algorithm:'ed25519',publisherId:manifest.publisher.id,keyId:'isolated-test'};
    await fs.writeFile(path.join(fixture,'app-signature.json'),JSON.stringify({...metadata,signature:sign(null,createAppSignaturePayload(manifest,checksums,metadata),privateKey).toString('base64')}));
    trustedPublishers = {[manifest.publisher.id]:{'isolated-test':publicKey.export({type:'spki',format:'pem'})}};
  }
  await app.whenReady();
  runtime = new AppRuntimeHost({rootDir:path.join(root,'host'),nativeAdapterHost:feature,
    nativePublishers:[manifest.publisher.id], trustedPublishers});
  await runtime.initialize(); await runtime.installFromDirectory(fixture);
  const pkg = await runtime.getActivePackage(manifest.id), instance = await runtime.ensureDefaultInstance(manifest.id);
  assert.equal(pkg.trust.status,'trusted');
  assert.equal(runtime.nativeAvailable(pkg),true);
  const bundle = path.join(root,'MossMigrationTest.app'), binary = path.join(bundle,'Contents/MacOS/Test');
  const valueFile = path.join(root,'typed-value.txt');
  await fs.mkdir(path.dirname(binary),{recursive:true});
  await fs.writeFile(path.join(bundle,'Contents/Info.plist'),`<?xml version="1.0"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>${targetBundleId}</string><key>CFBundleName</key><string>Moss Migration Test</string><key>CFBundleExecutable</key><string>Test</string><key>CFBundlePackageType</key><string>APPL</string></dict></plist>`);

  execFileSync('xcrun',['swiftc',fileURLToPath(new URL('../tests/ControlFixture.swift',import.meta.url)),'-o',binary]);
  execFileSync('codesign',['--force','--sign','-',bundle]);
  target = spawn(binary,[valueFile]);
  const session = {id:'bench',title:'Benchmark',appIds:[manifest.id],sessionKind:'chat',originChannel:'desktop',agentMode:'local'};
  const preload = path.join(root,'bench.cjs');
  await fs.writeFile(preload, "const {ipcRenderer,contextBridge}=require('electron');contextBridge.exposeInMainWorld('runTool',q=>ipcRenderer.invoke('bench',q))");
  window = new BrowserWindow({show:false,webPreferences:{preload,contextIsolation:true,sandbox:true}});
  ipcMain.handle('bench',(event,request)=>{
    assert.equal(event.senderFrame,window.webContents.mainFrame);
    return runtime.invokeToolContribution(manifest.id+'/computer_use',{request},{sessionRecord:session,signal:new AbortController().signal});
  });
  await window.loadURL('data:text/html,<title>Core tool benchmark</title>');
  const cdp = window.webContents.debugger;
  cdp.attach('1.3');
  const sleep = ms => new Promise(resolve=>setTimeout(resolve,ms));
  await sleep(1500);
  const begin = performance.now();
  const status = await runtime.requestHostCapability(manifest.id, instance.id, 'moss.host/v1','native.settings',{operation:'enable',enabled:true},settingsRequestOptions);
  assert.equal(status.phase,'ready',status.error);
  console.log(JSON.stringify({version:manifest.version,driver:status.version,startup:performance.now()-begin}));
  const timings = {};
  let iteration = -2;
  async function invoke(request,label=request.action) {
    phase = label;
    const t = performance.now();
    const response = await cdp.sendCommand('Runtime.evaluate',{expression:'runTool('+JSON.stringify(request)+')',awaitPromise:true,returnByValue:true});
    const ms = performance.now()-t;
    if (response.exceptionDetails) throw Error(response.exceptionDetails.exception?.description);
    const result = response.result.value;
    assert.ok(!result.isError, result.content.find(c=>c.type==='text')?.text);
    if (iteration>=0) timings[label]=ms;
    return result;
  }
  const data = r => JSON.parse(r.content.find(c=>c.type==='text').text);
  const list = data(await invoke({action:'list_windows',app:targetBundleId}));
  const match = list.windows.find(w=>w.pid===target.pid);
  assert.ok(match,'Fixture window not found');
  const dest = {app:targetBundleId,window_id:String(match.window_id)};
  for (;iteration<count;iteration++) {
    const shot = await invoke({...dest,action:'get_window_state'},'full');
    assert.ok(shot.content.some(c=>c.type==='image' && c.data));
    const state = data(await invoke({...dest,action:'get_window_state',include_screenshot:false},'ax'));
    const field = state.elements.find(e=>/textfield/i.test(e.role));
    assert.ok(field?.element_token);
    if (process.argv.includes('--observe-only')) {
      if (iteration>=0) console.log(JSON.stringify({iteration,...timings}));
      continue;
    }
    const text = 'Moss 输入 '+iteration;
    await invoke({...dest,action:'type_text',snapshot_id:state.snapshot_id,element_token:field.element_token,text});
    for(let i=0;i<30;i++) {
      if ((await fs.readFile(valueFile,'utf8').catch(()=>'' )).includes(text)) break;
      await sleep(30);
    }
    assert.ok((await fs.readFile(valueFile,'utf8')).includes(text),'Native text missing');
    if(iteration>=0) console.log(JSON.stringify({iteration,...timings}));
  }
  if (!process.argv.includes('--observe-only')) {
    const state = data(await invoke({...dest,action:'get_window_state',include_screenshot:false}));
    await invoke({...dest,action:'hotkey',keys:['cmd','a'],snapshot_id:state.snapshot_id});
    const selected = data(await invoke({...dest,action:'get_window_state',include_screenshot:false}));
    await invoke({...dest,action:'type_text',snapshot_id:selected.snapshot_id,text:'Moss 验证'});
    await sleep(200);
    assert.equal(await fs.readFile(valueFile,'utf8'),'Moss 验证','Select-all and replace failed');
  }
  await invoke({action:'end_session'});
  console.log(JSON.stringify({passed:count}));
} catch(error) {
  console.error(phase,error);
  process.exitCode=1;
} finally {
  clearTimeout(timeout);
  target?.kill();
  await feature.stop('benchmark');
  await runtime?.shutdown();
  await fs.rm(root,{recursive:true,force:true});
  app.exit(process.exitCode || 0);
} })();
