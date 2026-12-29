import { WindowsApps } from './windows-apps.mjs';
import { runBatch, windowSetChanged } from './batch.mjs';
import { CUA_VERSION, CUA_HOST_BUNDLE_ID } from './manifest.mjs';
const fields = {
  get_window_state: ['query', 'include_screenshot', 'max_elements', 'max_depth'],
  click: ['element_token', 'x', 'y', 'button', 'count', 'action', 'modifier'],
  type_text: ['element_token', 'x', 'y', 'text'],
  press_key: ['element_token', 'x', 'y', 'key', 'modifiers'],
  hotkey: ['element_token', 'x', 'y', 'keys'],
  scroll: ['element_token', 'x', 'y', 'direction', 'amount', 'by'],
  set_value: ['element_token', 'value'],
};
const actions = new Set(['status', 'list_apps', 'launch_app', 'list_windows', 'end_session', 'batch', ...Object.keys(fields)]);
const errorText = e => e?.inner?.reason || e?.message || String(e);
export function structured(result) {
  if (result?.isError) throw new Error(result.content?.filter(c => c.type === 'text').map(c => c.text).join('\n') || 'Cua 操作失败。');
  return result?.structuredContent || {};
}
function windowNumber(value) {
  if (!/^[1-9]\d*$/.test(String(value)) || !Number.isSafeInteger(Number(value))) throw new Error('窗口标识无效，请重新列出窗口。');
  return Number(value);
}

// macOS can list hidden windows before they are presented as dialogs.
function visibleWindowIds(windows, pid) {
  return new Set(windows.filter(w => w.pid === pid && w.is_on_screen !== false).map(w => w.window_id));
}


export class ComputerUseService {
  constructor({ host, control, expectedBundleId = CUA_HOST_BUNDLE_ID, platform = process.platform, windowsApps = new WindowsApps() }) {
    Object.assign(this, { host, control, expectedBundleId, platform, windowsApps });
    this.phase = control.settings().enabled ? 'not-checked' : 'disabled';
    this.error = ''; this.permissions = null; this.snapshots = new Map();
    for (const key of ['owner','epoch','inFlight','suspended']) Object.defineProperty(this, key, { get: () => control[key] });
    for (const method of ['settings','guard','changed','authorize']) this[method] = (...args) => control[method](...args);
    host.onExit = message => { this.error = message; this.phase = 'error'; void control.stop('driver-exit').catch(() => {}); };
  }
  status() { return { platform: this.platform, version: CUA_VERSION, supported: this.host.supported,
    phase: !this.settings().enabled ? 'disabled' : this.phase, permissions: this.permissions,
    error: this.error, captureVerified: Boolean(this.captureVerified) }; }
  async check({ restart = false, duringControl = false } = {}) {
    if (!this.settings().enabled || !this.host.supported) return this.status();
    if (this.owner && !duringControl) return this.status();
    if (this.checking) return this.checking;
    const epoch = this.epoch;
    this.checking = (async () => {
      this.phase = 'starting'; this.error = ''; this.changed();
      try {
        if (restart) { await this.host.stop(); this.captureVerified = false; }
        // Windows has no TCC grants. Its check_permissions tool starts legacy
        // PowerShell for optional integrity metadata and reports UIA as a
        // constant; readiness must use the actual capability probes below.
        const p = this.platform === 'win32' ? null : structured(await this.host.call('check_permissions'));
        if (epoch !== this.epoch) return this.status();
        const health = structured(await this.host.call('health_report', { include: this.platform === 'win32' ? ['ax_capability', 'screen_capture_capability'] : ['bundle_identity'] }));
        if (epoch !== this.epoch) return this.status();
        if (this.platform === 'win32') {
          // EmbeddedCuaDriverHost.start authenticates the spawned PID and Host
          // ID before handing us the transport; Windows has no TCC attribution.
          const identityOk = Number(this.host.connection?.pid) > 0 && this.host.connection?.driverVersion === CUA_VERSION;
          this.permissions = { hostIdentity: identityOk,
            accessibility: health.checks?.some(c => c.name === 'ax_capability' && c.status === 'pass') === true,
            screenRecording: health.checks?.some(c => c.name === 'screen_capture_capability' && c.status === 'pass') === true };
          if (!identityOk) throw new Error('Windows 驱动身份检查未通过，请重新检查。');
          this.phase = this.permissions.accessibility && this.permissions.screenRecording ? 'ready' : 'error';
          if (this.phase !== 'ready') this.error = 'Windows UI Automation 或屏幕捕获不可用，请确认当前桌面已登录并解锁。';
        } else {
        const identity = health.checks?.find(c => c.name === 'bundle_identity');
        const identityOk = p.source?.attribution === 'host' && p.source?.host_bundle_id === this.expectedBundleId
          && identity?.status === 'pass' && identity.data?.bundle_identifier === this.expectedBundleId
          && identity.data?.identity_source === 'parent_application' && identity.data?.parent_process_id === process.pid;
        this.permissions = { accessibility: p.accessibility === true, screenRecording: p.screen_recording === true,
          hostIdentity: identityOk, bundleId: identity.data?.bundle_identifier || p.source?.host_bundle_id };
        if (!identityOk) throw new Error('驱动未归属当前 Moss 应用。请从应用程序文件夹打开打包后的 Moss。');
        this.phase = p.accessibility && p.screen_recording ? 'ready' : 'needs-permission';
        }
      } catch (error) { if (epoch === this.epoch) { this.phase = 'error'; this.error = errorText(error); } }
      this.changed(); return this.status();
    })().finally(() => { this.checking = null; });
    return this.checking;
  }
  async ensureReady(session, epoch) {
    if (!this.permissions?.hostIdentity || !this.permissions.accessibility || !this.permissions.screenRecording || !this.host.client) {
      await this.check({ duringControl: true });
    }
    this.guard(session, epoch);
    if (!this.permissions?.hostIdentity || !this.permissions.accessibility || !this.permissions.screenRecording) {
      throw new Error(this.error || (this.platform === 'win32' ? 'Windows 电脑操控尚未就绪，请返回 App 重新检查。' : '请在系统设置开启辅助功能和屏幕录制，然后回到电脑操控 App重新检查。'));
    }
  }
  async listApps(signal) {
    const result = structured(await this.host.call('list_apps', {}, signal));
    if (this.platform === 'win32') return this.windowsApps.list(result.apps || [], signal);
    return (result.apps || []).filter(a => a.kind === 'desktop' && a.bundle_id)
      .map(a => ({ name: a.name, bundleId: a.bundle_id, running: a.running, pid: a.pid }));
  }

  invalidateTargets() {
    this.macApps = null;
    this.snapshots.clear();
  }

  async verifyMacApp(app, signal) {
    try {
      const current = await this.host.runningApplication(app.bundleId, signal);
      if (!app.running || !current || current.pid !== app.pid || !Number.isSafeInteger(current.pid) || current.pid <= 0
        || !Number.isSafeInteger(current.started) || current.started <= 0 || !current.executable
        || (app.identity && (current.started !== app.identity.started || current.executable !== app.identity.executable))) {
        throw new Error('应用未运行、存在多个实例或进程已变化，请重新列出应用和窗口。');
      }
      app.identity = current;
    } catch (error) {
      this.invalidateTargets();
      throw error;
    }
  }

  async observe(args, { key, bundleId, visibleWindows, signal, session, epoch }, options, baseline) {
    const result = await this.host.call('get_window_state', {
      ...args, tree_format: 'elements',
      max_elements: Math.min(Math.max(Number(args.max_elements) || 600, 1), 1500),
      max_depth: Math.min(Math.max(Number(args.max_depth) || 25, 1), 40),
      timeout_ms: 5000, max_image_dimension: options.max_image_dimension ?? 1440,
    }, signal);
    this.guard(session, epoch);
    this.snapshots.clear();
    if (!result.isError) {
      const state = structured(result);
      const hasImage = result.content?.some(c => c.type === 'image') === true;
      const elements = state.elements || [];
      const tokens = new Set(elements.map(e => e.element_token));
      // Cua may omit non-interactive rows even on a successful walk. Match only
      // controls present in both reads and preserve elements_complete in output.
      const indexed = elements.length > 0 && tokens.size === elements.length
        && elements.every(e => Number.isSafeInteger(e.element_index) && e.element_index >= 0 && e.element_index < 1e8 && e.element_token)
        && new Set(elements.map(e => e.element_index)).size === elements.length;
      const comparable = indexed && !args.query && !state.degraded && !state.degraded_reason && !state.truncated;
      const snapshot = { id: state.snapshot_id, bundleId, visibleWindows, captureId: state.capture_id, time: Date.now(),
        hasImage, frameValid: state.screenshot_frame_valid,
        compact: !!options.compact, max_image_dimension: options.max_image_dimension,
        aliases: indexed && options.compact ? new Map(elements.map(e => [String(e.element_index), e.element_token])) : undefined,
        tokens, width: state.screenshot_width, height: state.screenshot_height, elements: comparable ? elements : undefined };
      this.snapshots.set(key, snapshot);
      result.snapshot = snapshot;
      if (comparable && baseline?.elements && Date.now() - baseline.time <= 60_000) result.baseline = baseline;
      if (hasImage) this.captureVerified = true;
    }
    return result;
  }

  async invoke(input, session, outerSignal) {
    this.control.assertLocal(session);
    if (!actions.has(input?.action)) throw new Error('不支持的电脑操控操作。');
    if (input.action === 'status') {
      const status = this.control.status();
      return { structuredContent: status, content: [] };
    }
    if (input.action === 'end_session') { await this.control.finish(session.id); return { content: [{ type: 'text', text: '控制已结束。' }] }; }
    return this.control.run(session, outerSignal, async (signal, epoch) => {
      this.owner.action = input.action;
      try {
        await this.ensureReady(session, epoch);
        const batch = input.action === 'batch';
        const execute = request => this.execute(request, session, signal, epoch, batch);
        const result = batch
          ? await runBatch(input, this.snapshots.values().next().value, execute)
          : await execute(input);
        if (batch && result.isError) this.snapshots.clear();
        this.phase = 'ready'; this.error = '';
        return result;
      } catch (error) {
        this.error = errorText(error);
        if (!signal.aborted && /timeout|closed|connection/i.test(this.error)) await this.control.stop('transport-error', session.id);
        throw error;
      }
    });
  }

  async execute(input, session, signal, epoch, batch) {
    this.guard(session, epoch);
    // Reuse discovery within a run, never as proof of a live process.
    const mac = this.platform === 'darwin';
    const bound = mac && input.snapshot_id ? this.snapshots.values().next().value : undefined;
    const pinnedId = bound && bound.id === input.snapshot_id && Date.now() - bound.time <= 60_000
      ? bound.bundleId : undefined;
    const known = mac && input.action !== 'list_apps' && input.action !== 'launch_app'
      && this.macApps?.some(a => a.running && (a.bundleId === input.app
        || (a.bundleId === pinnedId && a.name === input.app)));
    const apps = known ? this.macApps : await this.listApps(signal);
    this.guard(session, epoch);
    if (mac) this.macApps = apps;
    if (input.action === 'list_apps') {
      const q = String(input.query || '').toLowerCase();
      const result = { apps: apps.filter(a => !q || `${a.name} ${a.bundleId} ${a.launch?.aumid || ''}`.toLowerCase().includes(q)).map(a => ({ name: a.name, bundleId: a.bundleId, running: a.running })) };
      return { structuredContent: result, content: [] };
    }
    const matches = apps.filter(a => a.bundleId === input.app || a.name === input.app);
    if (matches.length !== 1) throw new Error('应用不存在或名称不唯一，请先 list_apps，再使用准确 bundleId 应用标识。');
    let app = matches[0]; this.owner.app = { name: app.name, bundleId: app.bundleId }; this.changed();
    // Pin the target before first approval and foreground escalation.
    // Every operation compares it to a live lookup after authorization.
    if (mac && input.action !== 'launch_app' && (!app.identity || (input.foreground && !this.owner.foreground))) {
      await this.verifyMacApp(app, signal);
      this.guard(session, epoch);
    }
    await this.authorize(session, app, input.foreground === true, signal, epoch);
    this.guard(session, epoch);
    const cuaSession = this.owner.runId;
    if (input.action === 'launch_app') {
      if (mac) this.invalidateTargets();
      const result = await this.host.call('launch_app', { ...(app.launch || { bundle_id: app.bundleId }), session: cuaSession }, signal);
      if (this.platform === 'win32') result.content = [...(result.content || []), { type: 'text', text: '启动后请重新 list_apps，选择实际运行的应用标识并列出窗口。启动入口和运行进程分别授权。' }];
      return result;
    }
    const previous = app;
    if (mac) await this.verifyMacApp(app, signal);
    else app = (await this.listApps(signal)).find(a => a.bundleId === previous.bundleId && a.running);
    this.guard(session, epoch);
    if (!app) throw new Error('应用未运行或进程已变化，请重新列出应用和窗口，必要时先 launch_app。');
    const processes = app.processes || [{ pid: app.pid }];
    const allWindows = [];
    for (const process of processes) {
      if (!Number.isSafeInteger(process.pid) || process.pid <= 0) continue;
      if (this.platform === 'win32' && !previous.processes.some(p => p.pid === process.pid && p.started === process.started)) continue;
      const data = structured(await this.host.call('list_windows', { pid: process.pid, session: cuaSession }, signal));
      this.guard(session, epoch);
      allWindows.push(...(data.windows || []).filter(w => w.pid === process.pid &&
        (!app.aumid || process.windows.some(binding => binding.hwnd === Number(w.window_id) && binding.aumid === app.aumid))));
    }
    if (input.action === 'list_windows') return { content: [{ type: 'text', text: JSON.stringify({ windows: allWindows }) }], structuredContent: { windows: allWindows } };
    const windowId = windowNumber(input.window_id);
    const selectedWindow = allWindows.find(w => String(w.window_id) === String(windowId));
    if (!selectedWindow) throw new Error('目标窗口已关闭或不属于该应用，请重新列出窗口。');
    const selectedProcess = processes.find(p => p.pid === selectedWindow.pid);
    const args = { pid: selectedProcess.pid, window_id: windowId, session: cuaSession };
    for (const key of fields[input.action]) {
      if (key === 'action') { if (input.ax_action !== undefined) args.action = input.ax_action; }
      else if (input[key] !== undefined) args[key] = input[key];
    }
    const key = JSON.stringify([app.bundleId, selectedProcess.pid, selectedProcess.started ?? app.identity?.started,
      app.identity?.executable, windowId]);
    const observing = input.action === 'get_window_state';
    const snapshot = this.snapshots.get(key);
    const visibleWindows = mac && (observing || batch) ? visibleWindowIds(allWindows, selectedProcess.pid) : undefined;
    if (!observing) {
      if (!snapshot || snapshot.id !== input.snapshot_id || Date.now() - snapshot.time > 60_000) throw new Error('需要先获取当前窗口的新快照，再使用它的 snapshot_id 执行动作。');
      if (batch && windowSetChanged(snapshot.visibleWindows, visibleWindows)) throw new Error('应用可见窗口已变化，已停止批量操作。');
      if (args.element_token) {
        args.element_token = snapshot.aliases?.get(args.element_token) ?? args.element_token;
        if (!snapshot.tokens.has(args.element_token)) throw new Error('元素不属于当前窗口快照。');
      }
      if (args.x !== undefined || args.y !== undefined) {
        if (!snapshot.hasImage || snapshot.frameValid === false
          || !Number.isFinite(snapshot.width) || !Number.isFinite(snapshot.height)
          || snapshot.width <= 0 || snapshot.height <= 0) {
          throw new Error('当前快照没有有效的截图坐标范围，请重新获取包含截图的窗口状态。');
        }
        if (!Number.isFinite(args.x) || !Number.isFinite(args.y) || args.x < 0 || args.y < 0 || args.x >= snapshot.width || args.y >= snapshot.height) throw new Error('坐标不在当前窗口截图内。');
        if (input.action === 'click') args.capture_id = snapshot.captureId;
      }
      if (input.action === 'click' && !args.element_token && args.x === undefined) throw new Error('点击需要元素 token 或截图坐标。');
      if (input.action === 'set_value' && !args.element_token) throw new Error('设置控件值需要元素 token。');
      if (typeof args.text === 'string' && args.text.length > 10000) throw new Error('单次输入最多 10000 字符。');
      if (input.action !== 'set_value') args.delivery_mode = input.foreground === true ? 'foreground' : 'background';
      this.snapshots.delete(key);
    }
    this.guard(session, epoch);
    if (this.platform === 'win32') {
      if (args.action === 'press') delete args.action;
      if (args.action && !['invoke', 'expand'].includes(args.action)) throw new Error('Windows 元素动作仅支持 invoke 或 expand。');
      await this.windowsApps.verify(selectedProcess, signal, app.aumid, windowId);
      this.guard(session, epoch);
    }
    // Driver 0.88 folds hotkeys into press_key. Keep Moss's public contract.
    if (input.action === 'hotkey') {
      args.key = args.keys.at(-1);
      args.modifiers = args.keys.slice(0, -1);
      delete args.keys;
    }
    const context = { key, bundleId: app.bundleId, visibleWindows, signal, session, epoch };
    const result = observing ? await this.observe(args, context, input,
      input.since && input.since === snapshot?.id ? snapshot : undefined)
      : await this.host.call(input.action === 'hotkey' ? 'press_key' : input.action, args, signal);
    if (!observing && !result.isError && input.observe_after) {
      // The action may have closed the window. Never replay it on a failed read.
      this.guard(session, epoch);
      try {
        if (mac) await this.verifyMacApp(app, signal);
        else await this.windowsApps.verify(selectedProcess, signal, app.aumid, windowId);
        this.guard(session, epoch);
        const target = { pid: selectedProcess.pid, session: cuaSession };
        const data = structured(await this.host.call('list_windows', target, signal));
        this.guard(session, epoch);
        if (!data.windows?.some(w => w.pid === target.pid && String(w.window_id) === String(windowId))) {
          throw new Error('原窗口已关闭或归属已变化。');
        }
        if (mac) context.visibleWindows = visibleWindowIds(data.windows, target.pid);
        const observation = await this.observe({ ...target, window_id: windowId,
          include_screenshot: input.observe_after === 'full' }, context, snapshot,
          input.observe_after === 'diff' ? snapshot : undefined);
        structured(observation);
        result.observation = observation;
      } catch (error) {
        this.guard(session, epoch);
        result.content = [...(result.content || []), { type: 'text',
          text: `动作后读取窗口失败，请重新观察，勿直接重复动作。\n${errorText(error)}` }];
      }
    }
    return result;
  }
  async finish(runId) {
    try { if (this.host.client) await this.host.call('end_session', { session: runId }); }
    finally { this.invalidateTargets(); }
  }
  async stop() {
    this.invalidateTargets(); this.captureVerified = false; this.permissions = null;
    this.phase = 'stopping'; this.changed();
    try { await this.host.stop(); this.phase = this.settings().enabled ? 'not-checked' : 'disabled'; }
    catch (error) { this.error = `停止失败：${errorText(error)}`; this.phase = 'error'; throw error; }
  }
}
