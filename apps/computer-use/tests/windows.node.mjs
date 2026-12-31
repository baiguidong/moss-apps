import { CUA_VERSION } from '../src/native/manifest.mjs';
import { normalizeResult } from '../src/tool/result.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WindowsApps } from '../src/native/windows-apps.mjs';
import { ComputerUseService } from '../src/native/service.mjs';
import { DesktopControlSession } from '@moss/app-runtime/desktop-control';

const row = (pid, executable = 'C:\\Apps\\editor.exe', started = '2026-10-11T01:00:00Z') => ({ pid, executable, started });
const canonicalize = async value => typeof value === 'string' && /^[a-z]:\\[^"\r\n]*\.exe$/i.test(value) ? value.toLowerCase() : null;

test('Windows native process probe reuses one helper and validates a live process', { skip: process.platform !== 'win32' }, async () => {
  const apps = new WindowsApps();
  try {
    const current = (await apps.processes()).find(p => p.pid === process.pid);
    assert.ok(current);
    const child = apps.probe.lookup.child;
    const checked = await apps.verify(current);
    assert.equal(checked.pid, process.pid);
    assert.equal(apps.probe.lookup.child, child);
    await assert.rejects(apps.verify({ ...current, started: 'replaced' }), /进程已变化/);
    apps.stop();
    assert.equal(child.killed, true);
  } finally {
    apps.stop();
  }
});

test('Windows binds null-ID and UWP running processes by executable, never shortcut basename', async () => {
  const apps = new WindowsApps({ readStartApps: async () => [], readProcesses: async () => [row(42), row(43), row(44, 'C:\\Other\\editor.exe')], canonicalize });
  const result = await apps.list([
    { pid: 42, running: true, kind: 'desktop', bundle_id: null },
    { pid: 43, running: true, kind: 'desktop', bundle_id: null },
    { pid: 44, running: true, kind: 'desktop', bundle_id: 'fake', name: 'Editor', launch_path: '"C:\\Apps\\editor.exe"' },
    { kind: 'uwp', bundle_id: 'Microsoft.WindowsNotepad_8wekyb3d8bbwe!App', name: 'Notepad' },
    { kind: 'desktop', name: 'Unsafe', launch_path: '"C:\\Apps\\shell.exe" /c payload' },
  ]);
  assert.equal(result.length, 3);
  assert.deepEqual(result.find(a => a.executable === 'c:\\apps\\editor.exe').processes.map(p => p.pid), [42, 43]);
  assert.equal(result.find(a => a.executable === 'c:\\other\\editor.exe').processes[0].pid, 44);
  const packaged = result.find(a => a.launch.aumid);
  assert.match(packaged.bundleId, /^win32\.aumid\.[a-f0-9]{64}$/);
  assert.equal(packaged.running, false);
});
test('Windows rejects PID reuse and unreadable process paths', async () => {
  const apps = new WindowsApps({ readProcesses: async () => [row(42, 'C:\\Apps\\editor.exe', 'new'), row(43, null)], canonicalize });
  await assert.rejects(apps.verify({ ...row(42), executable: 'c:\\apps\\editor.exe' }), /进程已变化/);
  assert.equal((await apps.processes()).length, 1);
});

function fixture({ checks = ['ax_capability', 'screen_capture_capability'], reused = false } = {}) {
  const calls = [], grants = [], session = { id: 'windows', originChannel: 'desktop' };
  let settings = { enabled: true }, processReads = 0;
  const windowsApps = new WindowsApps({ canonicalize, readStartApps: async () => [], readProcesses: async () => {
    processReads++;
    return [row(42, 'C:\\Apps\\editor.exe', reused && processReads >= 3 ? 'reused' : 'original')];
  } });
  const host = { supported: true, client: {}, connection: { pid: 7, driverVersion: CUA_VERSION }, async call(name, args) {
    calls.push({ name, args });
    if (name === 'check_permissions') throw new Error('Legacy PowerShell integrity diagnostics are unavailable');
    const data = name === 'health_report' ? { checks: checks.map(name => ({ name, status: 'pass' })) }
      : name === 'list_apps' ? { apps: [{ pid: 42, running: true, kind: 'desktop', name: 'Editor' }] }
      : name === 'list_windows' ? { windows: [{ pid: 42, window_id: 123 }] }
      : name === 'get_window_state' ? { snapshot_id: 's00000001', elements: [{ element_token: 's00000001:1' }] } : {};
    return { content: [], structuredContent: data };
  }, async stop() {} };
  const control = new DesktopControlSession({ getSettings: () => settings, saveSettings: s => { settings = s; }, requestAccess: async request => { grants.push(request); return 'always'; } });
  const service = new ComputerUseService({ host, control, platform: 'win32', windowsApps }); control.adapter = service;
  return { host, service, calls, grants, session };
}
test('a packaged app grant only exposes its own HWNDs in a shared frame host', async () => {
  const { service, session, host } = fixture();
  const calculator = 'Microsoft.WindowsCalculator_test!App', settings = 'Windows.Settings_test!App';
  const frame = { ...row(42, 'C:\\Windows\\System32\\ApplicationFrameHost.exe'),
    windows: [{ hwnd: 123, aumid: calculator }, { hwnd: 124, aumid: settings }] };
  service.windowsApps = new WindowsApps({ canonicalize, readProcesses: async () => [frame],
    readStartApps: async () => [{ kind: 'uwp', bundle_id: calculator, name: '计算器' }] });
  const call = host.call.bind(host);
  host.call = async (name, args) => name === 'list_windows'
    ? { structuredContent: { windows: [123, 124].map(window_id => ({ pid: 42, window_id })) } } : call(name, args);
  const apps = await service.listApps();
  assert.ok(!apps.some(a => a.executable));
  const target = apps.find(a => a.aumid === calculator);
  assert.notEqual(target.bundleId, apps.find(a => !a.running).bundleId);
  const result = await service.invoke({ action: 'list_windows', app: target.bundleId }, session);
  assert.deepEqual(result.structuredContent.windows.map(w => w.window_id), [123]);
  await assert.rejects(service.invoke({ action: 'get_window_state', app: target.bundleId, window_id: '124' }, session), /不属于/);
  frame.windows[0] = { hwnd: 123, aumid: settings };
  await assert.rejects(service.windowsApps.verify(target.processes[0], undefined, calculator, 123), /所属应用已变化/);
});
test('Windows uses live UIA/capture probes and authenticated embedded connection, without TCC', async () => {
  const { service, calls } = fixture();
  const status = await service.check();
  assert.equal(status.phase, 'ready');
  assert.equal(Object.hasOwn(status.permissions, 'elevated'), false);
  assert.equal(calls.some(c => c.name === 'check_permissions'), false);
  assert.equal(status.permissions.hostIdentity, true);
  assert.deepEqual(calls.find(c => c.name === 'health_report').args.include, ['ax_capability', 'screen_capture_capability']);
  const failed = fixture({ checks: ['ax_capability'] });
  assert.equal((await failed.service.check()).phase, 'error');
  await assert.rejects(failed.service.invoke({ action: 'list_apps' }, failed.session), /屏幕捕获/);
  const noUia = fixture({ checks: ['screen_capture_capability'] });
  assert.equal((await noUia.service.check()).permissions.accessibility, false);
  await assert.rejects(noUia.service.invoke({ action: 'list_apps' }, noUia.session), /UI Automation/);
});
test('Windows authorizes the discovered executable, dispatches UIA expand, and consumes snapshots', async () => {
  const { service, session, calls, grants } = fixture();
  const [app] = await service.listApps();
  const state = (await service.invoke({ action: 'get_window_state', app: app.bundleId, window_id: '123' }, session)).structuredContent;
  assert.equal(calls.find(c => c.name === 'get_window_state').args.tree_format, 'elements');
  const input = { action: 'click', app: app.bundleId, window_id: '123', snapshot_id: state.snapshot_id, element_token: 's00000001:1', ax_action: 'expand' };
  await service.invoke(input, session);
  const click = calls.find(c => c.name === 'click');
  assert.equal(click.args.pid, 42); assert.equal(click.args.action, 'expand'); assert.equal(click.args.delivery_mode, 'background');
  assert.equal(grants[0].app.bundleId, app.bundleId);
  await assert.rejects(service.invoke(input, session), /新快照/);
});
test('Windows refuses an observed HWND when its PID was recycled before observation', async () => {
  const { service, session, calls } = fixture({ reused: true });
  const [app] = await service.listApps();
  await assert.rejects(service.invoke({ action: 'get_window_state', app: app.bundleId, window_id: '123' }, session), /不属于|进程已变化/);
  assert.equal(calls.some(c => c.name === 'get_window_state'), false);
});

test('Windows reads one desktop inventory and revalidates the exact PID for repeated UIA clicks', async () => {
  const { host, service, session, calls } = fixture();
  const probed = [];
  let startMenus = 0, snapshot = 0;
  service.windowsApps = new WindowsApps({
    canonicalize,
    readStartApps: async () => { startMenus++; return []; },
    readProcesses: async (signal, pid) => { probed.push(pid); return [row(42)]; },
  });
  const call = host.call.bind(host);
  host.call = async (name, args) => {
    const result = await call(name, args);
    if (name === 'get_window_state') {
      const id = 's' + (++snapshot).toString(16).padStart(8, '0');
      result.structuredContent = { snapshot_id: id,
        elements: ['1', '2', '3', 'Multiply', '8', 'Equals', 'Clear'].map((label, i) => ({
          role: 'Button', label, element_index: i, element_token: id + ':' + i, enabled: true,
        })) };
    }
    if (name === 'click') result.structuredContent = { route: 'accessibility', effect: 'unverifiable' };
    return result;
  };
  const initial = await service.invoke({ action: 'open_app', app: 'editor.exe' }, session);
  const labels = ['Clear', '1', '2', '3', 'Multiply', '2', '3', '8', 'Equals'];
  const first = await service.invoke({ action: 'click_sequence', app: initial.structuredContent.app,
    window_id: '123', snapshot_id: initial.snapshot.id, labels, finish: true }, session);
  assert.deepEqual(first.structuredContent.clicked, labels);
  const next = await service.invoke({ action: 'continue_clicks', labels }, session);
  assert.deepEqual(next.structuredContent.clicked, labels);
  assert.equal(startMenus, 1);
  assert.equal(probed.filter(pid => !pid).length, 1);
  assert.ok(probed.filter(pid => pid === 42).length >= 36);
  assert.equal(calls.filter(c => c.name === 'click').length, 18);
  assert.equal(calls.filter(c => c.name === 'list_apps').length, 1);
});

test('discovery and status keep their data in the first normalized text block with timing metadata', async () => {
  const { service, session } = fixture();
  for (const action of ['list_apps', 'status']) {
    const result = await service.invoke({ action }, session);
    const normalized = normalizeResult({ ...result, structuredContent: { ...result.structuredContent, moss: { action, elapsed_ms: 1 } } });
    assert.equal(normalized.content.length, 1);
    const payload = JSON.parse(normalized.content[0].text);
    assert.equal(payload.moss.action, action);
    if (action === 'list_apps') { assert.equal(payload.apps.length, 1); assert.equal(typeof payload.apps[0].bundleId, 'string'); }
    else assert.equal(payload.enabled, true);
  }
});
