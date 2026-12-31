import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ComputerUseService } from '../src/native/service.mjs';
import { DesktopControlSession } from '@moss/app-runtime/desktop-control';

const session = { id: 'one', title: 'Test', agentMode: 'local', sessionKind: 'chat', originChannel: 'desktop' };
function fixture(overrides = {}) {
  const calls = []; let config = { enabled: true, apps: [] };
  let snapshot = 0;
  const host = { supported: true, client: {},
    async runningApplication(bundleId) {
      calls.push({ name: 'runningApplication', bundleId });
      return { pid: 42, started: 1234, executable: '/Applications/Example.app/Contents/MacOS/Example' };
    },
    async call(name, args) {
      calls.push({ name, args });
      const data = name === 'list_apps' ? { apps: [{ name: 'Example', kind: 'desktop', bundle_id: 'com.example.app', running: true, pid: 42 }] }
        : name === 'list_windows' ? { windows: [{ window_id: 100, pid: 42 }] }
        : name === 'get_window_state' ? { snapshot_id: `s${(++snapshot).toString(16).padStart(8, '0')}`, capture_id: `capture-${snapshot}`, screenshot_width: 600, screenshot_height: 400,
          elements: [{ element_token: `s${snapshot.toString(16).padStart(8, '0')}:1` }] }
        : name === 'check_permissions' ? { accessibility: true, screen_recording: true, source: { attribution: 'host', host_bundle_id: 'com.moss.ai' } }
        : name === 'health_report' ? { checks: [{ name: 'bundle_identity', status: 'pass', data: { bundle_identifier: 'com.moss.ai', identity_source: 'parent_application', parent_process_id: process.pid } }] } : {};
      return { content: name === 'get_window_state' && args.include_screenshot !== false
        ? [{ type: 'image', mimeType: 'image/png', data: 'test-image' }]
        : [{ type: 'text', text: 'ok' }], structuredContent: data };
    },
    async stop() { calls.push({ name: 'STOP' }); this.client = null; },
  };
  const control = new DesktopControlSession({ getSettings: () => config, saveSettings: v => { config = v; }, requestAccess: async () => 'session', ...overrides });
  const service = new ComputerUseService({ host, control, platform: 'darwin' });
  control.adapter = service;
  // Public lifecycle belongs to the real Host broker; driver state stays on the adapter.
  const api = new Proxy(service, { get: (target, name) => ['stop','finish','beginTurn','disposeSession','revoke'].includes(name) ? control[name].bind(control) : typeof target[name] === 'function' ? target[name].bind(target) : target[name] });
  service.permissions = { hostIdentity: true, accessibility: true, screenRecording: true };
  const observe = () => service.invoke({ action: 'get_window_state', app: 'com.example.app', window_id: '100' }, session);
  return { service: api, host, calls, observe, config: () => config };
}

test('hotkey uses press_key while preserving the approved window and delivery mode', async () => {
  const { service, calls, observe } = fixture();
  const state = (await observe()).structuredContent;
  await service.invoke({ action:'hotkey', app:'com.example.app', window_id:'100',
    snapshot_id:state.snapshot_id, keys:['cmd','shift','z'] }, session);
  const { args } = calls.find(c => c.name === 'press_key');
  assert.equal(args.key, 'z');
  assert.deepEqual(args.modifiers, ['cmd','shift']);
  assert.equal(args.pid, 42);
  assert.equal(args.window_id, 100);
  assert.equal(args.delivery_mode, 'background');
  assert.ok(args.session && !args.keys);
  assert.ok(!calls.some(c => c.name === 'hotkey'));
});

test('app grant is required even when a caller supplies a PID or foreign target', async () => {
  const { service, calls } = fixture({ requestAccess: async () => 'deny' });
  await assert.rejects(service.invoke({ action: 'click', app: 'com.example.app', pid: 9, target: { pid: 9 }, window_id: '100' }, session), /未允许/);
  assert.equal(calls.some(c => c.name === 'click'), false);
});
test('actions bind to the authorized app and consume the observed snapshot', async () => {
  const { service, calls, observe } = fixture();
  const state = (await observe()).structuredContent;
  const input = { action: 'click', app: 'com.example.app', window_id: '100', snapshot_id: state.snapshot_id, element_token: state.elements[0].element_token, pid: 900, target: { kind: 'desktop' } };
  await service.invoke(input, session);
  const click = calls.find(c => c.name === 'click');
  assert.equal(click.args.pid, 42); assert.equal(click.args.window_id, 100); assert.equal(click.args.target, undefined);
  assert.equal(click.args.delivery_mode, 'background');
  await assert.rejects(service.invoke(input, session), /新快照/);
});
test('rejects out-of-window pixels, foreign elements and unsafe window integers', async () => {
  const { service, observe } = fixture();
  const s = (await observe()).structuredContent;
  const base = { action: 'click', app: 'com.example.app', window_id: '100', snapshot_id: s.snapshot_id };
  await assert.rejects(service.invoke({ ...base, x: 600, y: 0 }, session), /坐标/);
  await assert.rejects(service.invoke({ ...base, element_token: 's000000ff:1' }, session), /元素/);
  await assert.rejects(service.invoke({ ...base, window_id: '9007199254740993' }, session), /标识/);
});
test('foreground needs a separate grant and it expires with the control run', async () => {
  const requests = [];
  const { service, observe } = fixture({ requestAccess: async request => { requests.push(request.foreground); return 'session'; } });
  const s = (await observe()).structuredContent;
  await service.invoke({ action: 'press_key', app: 'com.example.app', window_id: '100', snapshot_id: s.snapshot_id, key: 'tab', foreground: true }, session);
  assert.deepEqual(requests, [false, true]);
  await service.finish(session.id);
  const next = (await observe()).structuredContent;
  await service.invoke({ action: 'press_key', app: 'com.example.app', window_id: '100', snapshot_id: next.snapshot_id, key: 'tab', foreground: true }, session);
  assert.deepEqual(requests, [false, true, true]);
});
test('pixel actions require an image with valid dimensions, while AX-only observations remain usable', async () => {
  const invalidCaptures = [
    result => { result.content = []; },
    result => { delete result.structuredContent.screenshot_width; },
    result => { result.structuredContent.screenshot_height = 0; },
    result => { result.structuredContent.screenshot_width = '600'; },
    result => { result.structuredContent.screenshot_frame_valid = false; },
  ];
  for (const invalidate of invalidCaptures) {
    const { service, host, calls, observe } = fixture();
    const call = host.call.bind(host);
    host.call = async (name, args) => {
      const result = await call(name, args);
      if (name === 'get_window_state') invalidate(result);
      return result;
    };
    const state = (await observe()).structuredContent;
    await assert.rejects(service.invoke({ action: 'type_text', app: 'com.example.app', window_id: '100',
      snapshot_id: state.snapshot_id, x: 10, y: 10, text: 'hello' }, session), /截图坐标范围/);
    assert.equal(calls.some(c => c.name === 'type_text'), false);
    await service.invoke({ action: 'click', app: 'com.example.app', window_id: '100',
      snapshot_id: state.snapshot_id, element_token: state.elements[0].element_token }, session);
    assert.equal(calls.filter(c => c.name === 'click').length, 1);
  }
});
test('valid pixel clicks use the observed capture identity and consume the snapshot', async () => {
  const { service, calls, observe } = fixture();
  const state = (await observe()).structuredContent;
  const input = { action: 'click', app: 'com.example.app', window_id: '100',
    snapshot_id: state.snapshot_id, x: 0, y: 0, count: 2 };
  await service.invoke(input, session);
  assert.deepEqual(calls.find(c => c.name === 'click').args, {
    pid: 42, window_id: 100, session: service.owner.runId,
    x: 0, y: 0, count: 2, capture_id: state.capture_id, delivery_mode: 'background',
  });
  await assert.rejects(service.invoke(input, session), /新快照/);
});
test('stopping during authorization prevents all subsequent native input', async () => {
  let allow; const approval = new Promise(resolve => { allow = resolve; });
  const { service, calls } = fixture({ requestAccess: () => approval });
  const request = service.invoke({ action: 'launch_app', app: 'com.example.app' }, session);
  await new Promise(resolve => setImmediate(resolve));
  await service.stop(); allow('always');
  await assert.rejects(request, /已停止/);
  assert.equal(calls.some(c => c.name === 'launch_app'), false);
  await assert.rejects(service.invoke({ action: 'list_apps' }, session), /已停止/);
});
test('another session cannot interleave and remote/unattended sessions are denied', async () => {
  const { service, observe } = fixture(); await observe();
  await assert.rejects(service.invoke({ action: 'list_apps' }, { ...session, id: 'two' }), /另一个/);
  for (const other of [{ agentMode: 'remote-direct' }, { sessionKind: 'cron' }, { originChannel: 'app:test' }, { isSubAgent: true }]) {
    await assert.rejects(service.invoke({ action: 'list_apps' }, { ...session, ...other }), /本机交互式/);
  }
});
test('stop between permission and identity checks does not relaunch the driver', async () => {
  const { service, host, calls } = fixture(); let release;
  host.call = async name => { calls.push({ name }); return new Promise(resolve => { release = resolve; }); };
  const check = service.check(); await new Promise(resolve => setImmediate(resolve));
  await service.stop(); release({ structuredContent: {}, content: [] }); await check;
  assert.equal(calls.some(c => c.name === 'health_report'), false);
});

test('macOS reuses discovery but verifies the live target and window for each operation', async () => {
  const { service, calls, observe } = fixture();
  await service.invoke({ action: 'list_apps' }, session);
  await service.invoke({ action: 'list_windows', app: 'com.example.app' }, session);
  const state = (await observe()).structuredContent;
  await service.invoke({ action: 'click', app: 'com.example.app', window_id: '100',
    snapshot_id: state.snapshot_id, element_token: state.elements[0].element_token }, session);
  await observe();
  const count = name => calls.filter(c => c.name === name).length;
  assert.equal(count('list_apps'), 1);
  assert.equal(count('list_windows'), 4);
  assert.equal(count('runningApplication'), 5);
  await service.finish(session.id);
  await observe();
  assert.equal(count('list_apps'), 2);
  await service.invoke({ action: 'list_apps' }, session);
  assert.equal(count('list_apps'), 3);
});

test('macOS rejects a missing or ambiguous match, PID reuse, and executable changes', async () => {
  for (const change of [null, { pid: 43 }, { started: 5678 }, { executable: '/other/Example' }]) {
    const { service, host, calls, observe } = fixture();
    const state = (await observe()).structuredContent;
    const lookup = host.runningApplication;
    host.runningApplication = async id => change && { ...await lookup(id), ...change };
    const click = { action: 'click', app: 'com.example.app', window_id: '100',
      snapshot_id: state.snapshot_id, element_token: state.elements[0].element_token };
    await assert.rejects(service.invoke(click, session), /进程已变化/);
    host.runningApplication = lookup;
    await assert.rejects(service.invoke(click, session), /新快照/);
    assert.equal(calls.some(c => c.name === 'click'), false);
  }
});

test('macOS rechecks identity after approval and stops before window access on replacement', async () => {
  const { host, calls, observe } = fixture({ requestAccess: async () => {
    host.runningApplication = async () => ({ pid: 42, started: 5678, executable: '/Applications/Example.app/Contents/MacOS/Example' });
    return 'session';
  } });
  await assert.rejects(observe(), /进程已变化/);
  assert.equal(calls.some(c => c.name === 'list_windows'), false);
});

test('macOS refuses an old snapshot even after explicit rediscovery of a reused PID', async () => {
  const { service, host, calls, observe } = fixture();
  const state = (await observe()).structuredContent;
  await service.invoke({ action: 'list_apps' }, session);
  const lookup = host.runningApplication;
  host.runningApplication = async id => ({ ...await lookup(id), started: 5678 });
  await assert.rejects(service.invoke({ action: 'click', app: 'com.example.app', window_id: '100',
    snapshot_id: state.snapshot_id, element_token: state.elements[0].element_token }, session), /新快照/);
  assert.equal(calls.some(c => c.name === 'click'), false);
});

test('revocation during live lookup prevents window access', async () => {
  const { service, host, calls, observe } = fixture();
  await observe();
  const lookup = host.runningApplication;
  host.runningApplication = async id => {
    await service.revoke(id);
    return lookup(id);
  };
  await assert.rejects(observe(), /已停止/);
  assert.equal(calls.filter(c => c.name === 'list_windows').length, 1);
});

test('post-action observations issue a usable, single-use snapshot with the requested image mode', async () => {
  const { service, calls, observe } = fixture();
  const state = (await observe()).structuredContent;
  const click = { action: 'click', app: 'com.example.app', window_id: '100' };
  const first = await service.invoke({ ...click, snapshot_id: state.snapshot_id,
    element_token: state.elements[0].element_token, observe_after: 'ax' }, session);
  const ax = first.observation.structuredContent;
  assert.notEqual(ax.snapshot_id, state.snapshot_id);
  await assert.rejects(service.invoke({ ...click, snapshot_id: ax.snapshot_id, x: 1, y: 1 }, session), /截图坐标/);
  const second = await service.invoke({ ...click, snapshot_id: ax.snapshot_id,
    element_token: ax.elements[0].element_token, observe_after: 'full' }, session);
  const pixel = { ...click, snapshot_id: second.observation.structuredContent.snapshot_id, x: 1, y: 1 };
  await service.invoke(pixel, session);
  await assert.rejects(service.invoke(pixel, session), /新快照/);
  assert.equal(calls.filter(c => c.name === 'click').length, 3);
  assert.equal(calls.filter(c => c.name === 'list_apps').length, 1);
});

test('window lost after click keeps the action result and never retries or captures another window', async () => {
  const { service, host, calls, observe } = fixture();
  const state = (await observe()).structuredContent;
  const call = host.call.bind(host);
  let clicked = false;
  host.call = async (name, args) => {
    const result = await call(name, args);
    if (name === 'click') { clicked = true; result.structuredContent.effect = 'unverifiable'; }
    if (clicked && name === 'list_windows') result.structuredContent.windows[0].pid = 43;
    return result;
  };
  const result = await service.invoke({ action: 'click', app: 'com.example.app', window_id: '100',
    snapshot_id: state.snapshot_id, element_token: state.elements[0].element_token, observe_after: 'full' }, session);
  assert.equal(result.structuredContent.effect, 'unverifiable');
  assert.match(result.content.at(-1).text, /勿直接重复动作/);
  assert.equal(result.observation, undefined);
  assert.equal(calls.filter(c => c.name === 'click').length, 1);
  assert.equal(calls.filter(c => c.name === 'get_window_state').length, 1);
});

async function batchFixture(change = () => {}) {
  const f = fixture();
  const call = f.host.call.bind(f.host);
  let reads = 0;
  f.host.call = async (name, args) => {
    const result = await call(name, args);
    if (name === 'get_window_state') {
      const state = result.structuredContent;
      state.elements_complete = false; // Cua may omit static labels.
      state.elements = ['One', 'Two'].map((label, element_index) => ({
        label, element_index, element_token: `${state.snapshot_id}:${element_index}`, enabled: true, role: 'AXButton',
      }));
      change(state, ++reads);
    }
    if (name === 'click') result.structuredContent = { effect: 'unverifiable', route: 'accessibility' };
    return result;
  };
  const target = { app: 'com.example.app', window_id: '100' };
  const read = { ...target, action: 'get_window_state', compact: true, max_image_dimension: 768 };
  const initial = await f.service.invoke(read, session);
  const batch = { ...target, action: 'batch', snapshot_id: initial.structuredContent.snapshot_id, observe_after: 'diff',
    steps: ['0', '1'].map(element_token => ({ action: 'click', element_token })) };
  return { ...f, read, initial, batch };
}

test('open_app resolves a localized name only among discovered targets and waits for the new window', async () => {
  const { service, host, calls } = fixture();
  const call = host.call.bind(host);
  let launched = false, scans = 0;
  host.matchingApplications = async (name, ids) => {
    assert.equal(name, '示例');
    assert.deepEqual(ids, ['com.example.app']);
    return ['com.example.app', 'com.not.discovered'];
  };
  host.call = async (name, args) => {
    const result = await call(name, args);
    if (name === 'list_apps') result.structuredContent.apps[0].running = launched;
    if (name === 'launch_app') launched = true;
    if (name === 'list_windows') result.structuredContent.windows[0].is_on_screen = ++scans > 1;
    return result;
  };
  const result = await service.invoke({ action: 'open_app', app: '示例' }, session);
  assert.equal(result.structuredContent.app, 'com.example.app');
  assert.equal(calls.filter(c => c.name === 'launch_app').length, 1);
  assert.equal(calls.filter(c => c.name === 'list_apps').length, 1);
  assert.equal(calls.filter(c => c.name === 'get_window_state').length, 1);
});

test('open_app leaves multiple visible windows for explicit selection', async () => {
  const { service, host, calls } = fixture();
  const call = host.call.bind(host);
  host.call = async (name, args) => {
    const result = await call(name, args);
    if (name === 'list_windows') result.structuredContent.windows.push({ pid: 42, window_id: 101 });
    return result;
  };
  const result = await service.invoke({ action: 'open_app', app: 'Example' }, session);
  assert.equal(result.structuredContent.windows.length, 2);
  assert.equal(calls.some(c => c.name === 'get_window_state'), false);
});

test('retries only the read when a launch animation disagrees with the AX window size', async () => {
  for (const settlesAt of [2, Infinity]) {
    const { service, host, calls, observe } = fixture();
    const call = host.call.bind(host);
    let reads = 0;
    host.call = async (name, args) => {
      const result = await call(name, args);
      if (name === 'get_window_state') {
        const state = result.structuredContent;
        state.window_bounds = ++reads >= settlesAt ? { width: 230, height: 408 } : { width: 46, height: 101 };
        Object.assign(state.elements[0], { role: 'AXWindow', depth: 0, frame: { w: 230, h: 408 } });
      }
      return result;
    };
    const result = await observe();
    assert.equal(reads, 2);
    assert.equal(result.structuredContent.screenshot_frame_valid === false, settlesAt === Infinity);
    assert.equal(result.structuredContent.degraded_reason, undefined);
    assert.equal(calls.some(c => c.name === 'click'), false);
    if (settlesAt === Infinity) await assert.rejects(service.invoke({ action: 'click', app: 'com.example.app', window_id: '100',
      snapshot_id: result.snapshot.id, x: 2, y: 2 }, session), /截图坐标范围/);
  }
});

test('a screen stream startup failure retries one read, without retrying input or overriding denied capture', async () => {
  for (const mode of ['recover', 'preview', 'denied']) {
    const { service, host, observe, calls } = fixture();
    const call = host.call.bind(host);
    let reads = 0, previews = 0;
    host.call = async (name, args) => {
      const result = await call(name, args);
      if (name !== 'get_window_state') return result;
      reads++;
      if (mode === 'recover' && reads === 2) return result;
      result.content = [{ type: 'text', text: 'Screenshot unavailable: capture_unavailable: SCScreenshotManager ' +
        (mode === 'denied' ? 'permission denied' : '无法开始流播放') }];
      Object.assign(result.structuredContent.elements[0], { role: 'AXWindow', depth: 0, frame: { w: 230, h: 408 } });
      return result;
    };
    host.windowPreview = async () => { previews++; return { data: 'preview', width: 230, height: 408 }; };
    const result = await observe();
    assert.equal(reads, mode === 'denied' ? 1 : 2);
    assert.equal(previews, mode === 'preview' ? 1 : 0);
    assert.equal(result.snapshot.hasImage, mode !== 'denied');
    if (mode === 'preview') {
      assert.equal(result.snapshot.frameValid, false);
      assert.equal(result.structuredContent.screenshot_source, 'window_preview');
    }
    assert.ok(!calls.some(c => c.name === 'click'));
  }
});

test('a Stage Manager preview is scoped to the verified process and is never used for pixel clicks', async () => {
  for (const mode of ['full', 'failed', 'moved', 'missing', 'revoked']) {
    const { service, host, calls, observe } = fixture();
    const call = host.call.bind(host);
    host.call = async (name, args) => {
      const result = await call(name, args);
      if (name === 'get_window_state') {
        const state = result.structuredContent;
        state.window_bounds = { width: 47, height: 102 };
        Object.assign(state.elements[0], { role: 'AXWindow', depth: 0, frame: { w: 230, h: 408 } });
        if (mode === 'missing') result.content = [];
      }
      return result;
    };
    let previews = 0;
    host.windowPreview = async query => {
      previews++;
      assert.deepEqual(query, { pid: 42, bundleID: 'com.example.app', windowID: 100, width: 230, height: 408 });
      if (mode === 'failed') throw Error('Capture failed');
      if (mode === 'moved') host.runningApplication = async () => null;
      if (mode === 'revoked') await service.revoke('com.example.app');
      return { width: 230, height: 408, data: 'preview' };
    };
    if (mode === 'moved' || mode === 'revoked') {
      await assert.rejects(observe());
      assert.equal(service.snapshots.size, 0);
      continue;
    }
    const result = await observe();
    assert.equal(previews, mode === 'missing' ? 0 : 1);
    assert.equal(result.snapshot.frameValid, false);
    assert.equal(result.content[0]?.data, mode === 'full' ? 'preview' : mode === 'failed' ? 'test-image' : undefined);
    await assert.rejects(service.invoke({ action: 'click', app: 'com.example.app', window_id: '100',
      snapshot_id: result.snapshot.id, x: 2, y: 2 }, session), /截图坐标范围/);
    assert.equal(calls.filter(c => c.name === 'click').length, 0);
  }
});

test('open_app and click_sequence rebind keypad IDs across shifted indices, read the display and finish', async () => {
  const { service, host, calls } = fixture();
  const call = host.call.bind(host);
  const labels = ['全部清除', '3', '4', '5', '乘', '2', '3', '4', '等于'];
  const buttons = ['全部清除', '乘', '4', '5', '6', '2', '3', '等于'];
  const delivered = [];
  let current;
  host.call = async (name, args) => {
    const result = await call(name, args);
    if (name === 'click') {
      delivered.push(current.find(x => x.element_token === args.element_token).label);
      result.structuredContent.effect = 'unverifiable';
    }
    if (name === 'get_window_state') {
      const state = result.structuredContent;
      current = state.elements = buttons.map((label, i) => {
        const element_index = i + (delivered.length ? 3 : 4);
        return { label, role: 'AXButton', automation_id: 'button' + i, frame: { x: i * 50, y: 10, w: 48, h: 48 },
          element_index, element_token: state.snapshot_id + ':' + element_index };
      });
    }
    return result;
  };
  const read = await service.invoke({ action: 'open_app', app: 'Example' }, session);
  assert.equal(read.snapshot.compact, true);
  const request = { action: 'click_sequence', app: read.structuredContent.app, window_id: '100',
    snapshot_id: read.snapshot.id, labels, finish: true };
  const result = await service.invoke(request, session);
  assert.deepEqual(delivered, labels);
  assert.deepEqual(result.structuredContent.clicked, labels);
  assert.equal(result.structuredContent.session_ended, true);
  assert.equal(result.observation.snapshot.hasImage, true);
  assert.equal(calls.filter(c => c.name === 'list_apps').length, 1);
  assert.equal(calls.filter(c => c.name === 'get_window_state' && c.args.include_screenshot !== false).length, 2);
  assert.equal(service.owner, null);
  assert.equal(service.snapshots.size, 0);
});

test('unstable pixel geometry rechecks a named sequence locally without accepting stale IDs or retrying clicks', async () => {
  const { service, batch, initial, calls } = await batchFixture();
  initial.snapshot.frameValid = false;
  const request = { action: 'click_sequence', app: batch.app, window_id: batch.window_id,
    labels: ['Two', 'One'], snapshot_id: batch.snapshot_id, finish: true };
  await assert.rejects(service.invoke({ ...request, snapshot_id: 'stale' }, session), /快照/);
  assert.equal(calls.filter(c => c.name === 'click').length, 0);
  const result = await service.invoke(request, session);
  assert.deepEqual(result.structuredContent.clicked, request.labels);
  assert.deepEqual(calls.filter(c => c.name === 'click').map(c => c.args.element_token),
    ['s00000002:1', 's00000003:0']);
});

test('a follow-up takes a new snapshot after releasing control without rediscovering every app', async () => {
  const { service, batch, calls } = await batchFixture();
  const labels = ['One', 'Two'];
  await service.invoke({ action: 'click_sequence', app: batch.app, window_id: batch.window_id,
    labels, snapshot_id: batch.snapshot_id, finish: true }, session);
  assert.equal(service.owner, null);
  assert.equal(service.snapshots.size, 0);
  calls.length = 0;
  const result = await service.invoke({ action: 'continue_clicks', labels: ['Two', 'One', 'One'] }, session);
  assert.deepEqual(result.structuredContent.clicked, ['Two', 'One', 'One']);
  assert.equal(result.structuredContent.session_ended, true);
  assert.equal(calls.filter(c => c.name === 'list_apps').length, 0);
  assert.equal(calls.filter(c => c.name === 'get_window_state').length, 4);
  assert.deepEqual(calls.filter(c => c.name === 'click').map(c => c.args.element_token),
    ['s00000004:1', 's00000005:0', 's00000006:0']);
  assert.equal(service.owner, null);
});

test('follow-ups cannot cross sessions, reuse a changed target or resume after stop', async () => {
  for (const mode of ['session', 'process', 'window', 'expired', 'stop']) {
    const { service, batch, calls, host } = await batchFixture();
    const labels = ['One', 'Two'];
    await service.invoke({ action: 'click_sequence', app: batch.app, window_id: batch.window_id,
      labels, snapshot_id: batch.snapshot_id, finish: true }, session);
    calls.length = 0;
    if (mode === 'process') {
      const lookup = host.runningApplication;
      host.runningApplication = async id => ({ ...await lookup(id), started: 9123 });
    }
    if (mode === 'window') {
      const call = host.call.bind(host);
      host.call = async (name, args) => {
        const result = await call(name, args);
        if (name === 'list_windows') result.structuredContent.windows.push({ pid: 42, window_id: 101 });
        return result;
      };
    }
    if (mode === 'expired') service.lastSequence.time -= 610000;
    if (mode === 'stop') { await service.stop(); service.beginTurn(session.id); }
    await assert.rejects(service.invoke({ action: 'continue_clicks', labels },
      mode === 'session' ? { ...session, id: 'other' } : session), /进程已变化|窗口/);
    assert.equal(calls.filter(c => c.name === 'click').length, 0);
  }
});

test('named clicks reject missing or ambiguous buttons before the first action and stop on replacement', async () => {
  for (const mode of ['missing', 'ambiguous', 'id', 'frame', 'index']) {
    const { service, batch, calls } = await batchFixture((state, n) => {
      const target = state.elements[1];
      if (mode !== 'index') Object.assign(target, { automation_id: 'two', frame: { x: 5, y: 8, w: 9, h: 9 } });
      if (mode === 'ambiguous') state.elements[0].label = 'Two';
      if (n === 2) {
        if (mode === 'id') target.automation_id = 'replacement';
        if (mode === 'frame') target.frame.x++;
        if (mode === 'index') target.element_index++;
      }
    });
    const request = { action: 'click_sequence', app: batch.app, window_id: batch.window_id, snapshot_id: batch.snapshot_id,
      labels: ['One', mode === 'missing' ? 'Other' : 'Two'] };
    if (mode === 'missing' || mode === 'ambiguous') {
      await assert.rejects(service.invoke(request, session), /唯一定位/);
      assert.equal(calls.filter(c => c.name === 'click').length, 0);
    } else {
      const result = await service.invoke(request, session);
      assert.equal(result.structuredContent.stopped_at, 2);
      assert.deepEqual(result.structuredContent.clicked, ['One']);
      assert.equal(calls.filter(c => c.name === 'click').length, 1);
    }
  }
});

test('a batch resolves original controls to fresh tokens, combines identical evidence and carries preview settings', async () => {
  const { service, calls, batch, initial } = await batchFixture();
  const result = await service.invoke(batch, session);
  assert.deepEqual(calls.filter(c => c.name === 'click').map(c => c.args.element_token), ['s00000001:0', 's00000002:1']);
  assert.deepEqual(result.structuredContent.results[0].steps, [1, 2]);
  assert.equal(result.observation.baseline.id, initial.structuredContent.snapshot_id);
  assert.ok(calls.filter(c => c.name === 'get_window_state').every(c => c.args.max_image_dimension === 768));
  await assert.rejects(service.invoke(batch, session), /快照/);
});

test('macOS batch reuses the snapshot app name and revalidates the live target on every action and read', async () => {
  const { service, batch, calls } = await batchFixture();
  calls.length = 0;
  batch.app = 'Example';
  batch.steps = Array(5).fill(batch.steps[0]);
  const result = await service.invoke(batch, session);
  assert.ok(!result.isError);
  assert.equal(calls.filter(c => c.name === 'list_apps').length, 0);
  assert.equal(calls.filter(c => c.name === 'runningApplication').length, 10);
  assert.equal(calls.filter(c => c.name === 'list_windows').length, 10);
  assert.equal(calls.filter(c => c.name === 'click').length, 5);
  assert.equal(calls.filter(c => c.name === 'get_window_state').length, 5);
});

test('macOS snapshot names cannot select an ambiguous target or a restarted app', async () => {
  for (const ambiguous of [true, false]) {
    const { service, batch, calls, host } = await batchFixture();
    batch.app = 'Example';
    if (ambiguous) service.macApps.push({ name: 'Example', bundleId: 'com.example.other', running: true, pid: 75 });
    else {
      const lookup = host.runningApplication;
      host.runningApplication = async id => ({ ...await lookup(id), started: 6666 });
    }
    const result = await service.invoke(batch, session);
    assert.equal(result.isError, true);
    assert.match(result.structuredContent.reason, ambiguous ? /名称不唯一/ : /进程已变化/);
    assert.ok(!calls.some(c => c.name === 'click'));
  }
});

test('batch stops on immediate or delayed window and foreground notices in either Cua text channel', async () => {
  for (const warning of [
    '\u{1FA9F} Action opened new window(s): Example.',
    '\u{1F500} Action caused a different app to become frontmost.',
    '\u{1FA9F} After the previous action returned, it opened new window(s): Example.',
    '\u{1F500} After the previous action returned, a different app became frontmost.',
  ]) {
    for (const channel of ['summary', 'content']) {
      const { service, batch, host, calls } = await batchFixture();
      const call = host.call.bind(host);
      host.call = async (name, args) => {
        const result = await call(name, args);
        if (name === 'click') {
          if (channel === 'summary') result.structuredContent.summary = 'Clicked.\n\n' + warning;
          else result.content.push({ type: 'text', text: warning });
        }
        return result;
      };
      const result = await service.invoke(batch, session);
      assert.equal(result.isError, true);
      assert.equal(result.structuredContent.stopped_at, 1);
      assert.ok(result.structuredContent.reason.includes(warning));
      assert.equal(calls.filter(c => c.name === 'click').length, 1);
    }
  }
});

test('batch stops on structured signals even when Cua omits the warning text', async () => {
  for (const signal of [
    { new_windows: [{ pid: 42 }] }, { earlier_new_windows: [{ pid: 42 }] },
    { foreground_changed: true }, { earlier_foreground_changed: true },
  ]) {
    const { service, batch, host, calls } = await batchFixture();
    const call = host.call.bind(host);
    host.call = async (name, args) => {
      const result = await call(name, args);
      if (name === 'click') Object.assign(result.structuredContent, signal);
      return result;
    };
    const result = await service.invoke(batch, session);
    assert.equal(result.isError, true);
    assert.equal(result.structuredContent.stopped_at, 1);
    assert.match(result.structuredContent.reason, /新窗口|前台应用/);
    assert.equal(calls.filter(c => c.name === 'click').length, 1);
  }
});

test('macOS batch stops when an existing hidden window appears, including between steps', async () => {
  for (const [appearAt, step, clicks] of [[1, 1, 0], [2, 1, 1], [3, 2, 1]]) {
    const { service, batch, host, calls } = await batchFixture();
    const call = host.call.bind(host);
    let scans = 0;
    host.call = async (name, args) => {
      const result = await call(name, args);
      if (name === 'list_windows') {
        result.structuredContent.windows.unshift({ pid: 42, window_id: 200, is_on_screen: ++scans >= appearAt });
      }
      return result;
    };
    const result = await service.invoke(batch, session);
    assert.equal(result.isError, true);
    assert.equal(result.structuredContent.stopped_at, step);
    assert.match(result.structuredContent.reason, /可见窗口/);
    assert.equal(calls.filter(c => c.name === 'click').length, clicks);
    assert.equal(service.snapshots.size, 0);
  }
});

test('batch validates all targets up front and rejects unknown indices without any click', async () => {
  const { service, batch, calls } = await batchFixture();
  batch.steps[1].element_token = '8';
  await assert.rejects(service.invoke(batch, session), /目标控件/);
  assert.ok(!calls.some(c => c.name === 'click'));
});

test('batch stops before a changed, ambiguous, disabled or truncated next control', async () => {
  for (const change of [
    s => { s.elements[1].label = 'Other'; },
    s => { s.elements[0].label = 'Two'; },
    s => { s.elements[1].enabled = false; },
    s => { s.truncated = true; },
    s => { s.degraded = true; },
  ]) {
    const { service, batch, calls } = await batchFixture((s, n) => { if (n === 2) change(s); });
    const result = await service.invoke(batch, session);
    assert.equal(result.isError, true);
    assert.equal(result.structuredContent.stopped_at, 2);
    assert.equal(calls.filter(c => c.name === 'click').length, 1);
  }
});

test('batch rejects expired baselines and a revoked session', async () => {
  const { service, batch, initial, calls } = await batchFixture();
  initial.snapshot.time -= 61000;
  await assert.rejects(service.invoke(batch, session), /快照/);
  await service.revoke(batch.app);
  await assert.rejects(service.invoke(batch, session), /已停止/);
  assert.ok(!calls.some(c => c.name === 'click'));
});

test('since is restricted to the same valid observation, without leaking control metadata to Cua', async () => {
  const { service, initial, read, calls } = await batchFixture();
  const result = await service.invoke({ ...read, since: initial.snapshot.id }, session);
  assert.equal(result.baseline.id, initial.snapshot.id);
  assert.equal(calls.at(-1).args.since, undefined);
  assert.equal(calls.at(-1).args.compact, undefined);
  const stale = await service.invoke({ ...read, since: initial.snapshot.id }, session);
  assert.equal(stale.baseline, undefined);
});
