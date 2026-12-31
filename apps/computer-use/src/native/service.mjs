import { WindowsApps } from './windows-apps.mjs';
import { setTimeout as delay } from 'node:timers/promises';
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
const actions = new Set(['status', 'list_apps', 'launch_app', 'open_app', 'list_windows', 'end_session', 'batch', 'click_sequence', 'continue_clicks', ...Object.keys(fields)]);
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

function packagedWindowIds(process, aumid) {
  return new Set(process.windows.filter(w => w.aumid === aumid).map(w => w.hwnd));
}

function windowFrame(state) {
  return state?.elements?.find(row => row.role === 'AXWindow' && row.depth === 0)?.frame;
}

function mismatchedFrame(state) {
  const root = windowFrame(state);
  const bounds = state?.window_bounds;
  if (root && bounds && (Math.abs(root.w - bounds.width) > 4 || Math.abs(root.h - bounds.height) > 4)) return root;
}

function streamFailed(result) {
  return !result.isError && !result.content?.some(c => c.type === 'image') &&
    result.content?.some(c => c.type === 'text' &&
      /^Screenshot unavailable: capture_unavailable: .*SCScreenshotManager.*(?:-3811|无法开始流播放|failed to start streaming)/i.test(c.text));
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
    this.lastSequence = null;
    this.macApps = null;
    this.windowsApps.stop?.();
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

  async observe(args, { key, bundleId, visibleWindows, signal, session, epoch, targetApp }, options, baseline) {
    const read = () => this.host.call('get_window_state', {
      ...args, tree_format: 'elements',
      max_elements: Math.min(Math.max(Number(args.max_elements) || 600, 1), 1500),
      max_depth: Math.min(Math.max(Number(args.max_depth) || 25, 1), 40),
      timeout_ms: 5000, max_image_dimension: options.max_image_dimension ?? 1440,
    }, signal);
    let result = await read();
    this.guard(session, epoch);
    this.snapshots.clear();
    // Stage Manager can keep background windows transformed indefinitely.
    // Retry a changing frame once, never input. An independent preview is
    // visual evidence only: it does not share the driver's pixel space.
    if (this.platform === 'darwin' && args.include_screenshot !== false && !result.isError) {
      if (streamFailed(result) || (mismatchedFrame(result.structuredContent) && options.action === 'get_window_state')) {
        await delay(100, undefined, { signal });
        this.guard(session, epoch);
        await this.verifyMacApp(targetApp, signal);
        this.guard(session, epoch);
        result = await read();
        this.guard(session, epoch);
      }
      const state = result.structuredContent;
      const missingStream = streamFailed(result);
      const frame = !result.isError && (missingStream ? windowFrame(state) : mismatchedFrame(state));
      if (frame) {
        state.screenshot_frame_valid = false;
        const image = result.content?.find(c => c.type === 'image' && c.data);
        if ((image || missingStream) && this.permissions?.screenRecording && this.host.windowPreview &&
            frame.w > 0 && frame.h > 0 && !state.degraded && !state.degraded_reason) {
          const scale = Math.min(1, (options.max_image_dimension ?? 1440) / Math.max(frame.w, frame.h));
          const query = { bundleID: bundleId, pid: args.pid, windowID: args.window_id,
            width: Math.round(frame.w * scale), height: Math.round(frame.h * scale) };
          const preview = await this.host.windowPreview(query, signal).catch(() => null);
          this.guard(session, epoch);
          await this.verifyMacApp(targetApp, signal);
          this.guard(session, epoch);
          if (preview?.data && preview.width === query.width && preview.height === query.height) {
            const replacement = { type: 'image', mimeType: 'image/jpeg', data: preview.data };
            if (image) Object.assign(image, replacement);
            else result.content.push(replacement);
            Object.assign(state, { screenshot_width: preview.width, screenshot_height: preview.height, screenshot_source: 'window_preview' });
          }
        }
      }
    }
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
      const snapshot = { id: state.snapshot_id, key, bundleId, targetApp, visibleWindows, captureId: state.capture_id, time: Date.now(),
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
    const followUp = input.action === 'continue_clicks';
    const sequence = input.action === 'click_sequence' || followUp;
    const response = await this.control.run(session, outerSignal, async (signal, epoch) => {
      this.owner.action = input.action;
      try {
        const prior = this.lastSequence;
        this.lastSequence = null;
        await this.ensureReady(session, epoch);
        const batch = input.action === 'batch' || sequence;
        const execute = request => this.execute(request, session, signal, epoch, batch);
        let result;
        if (followUp) {
          result = await this.continueClicks(input.labels, prior, session, signal, epoch, execute);
        } else if (batch) {
          let initial = this.snapshots.values().next().value;
          let request = input;
          if (sequence && initial?.frameValid === false && initial.elements &&
            initial.id === input.snapshot_id && Date.now() - initial.time <= 60_000) {
            // Rebind by exact labels on a fresh AX read before any input.
            const fresh = await execute({ app: input.app, window_id: input.window_id, action: 'get_window_state',
              include_screenshot: false, compact: true, max_image_dimension: initial.max_image_dimension });
            if (!fresh.snapshot?.elements || initial.key !== fresh.snapshot.key ||
              windowSetChanged(initial.visibleWindows, fresh.snapshot.visibleWindows)) {
              this.snapshots.clear();
              throw new Error('窗口或进程已变化，未点击。请使用 open_app 重新观察。');
            }
            initial = fresh.snapshot;
            request = { ...input, snapshot_id: initial.id };
          }
          result = await runBatch(request, initial, execute);
        } else if (input.action === 'open_app') {
          result = await this.openApp(input.app, session, signal, epoch);
        } else {
          result = await execute(input);
        }
        if (batch && result.isError) this.snapshots.clear();
        if (sequence && !result.isError && result.observation?.snapshot?.elements) {
          // Keep only a target identity. No images, controls, grants, snapshot
          // tokens or foreground privileges survive the end of the run.
          const { key, targetApp, visibleWindows, time } = result.observation.snapshot;
          this.lastSequence = { key, targetApp, visibleWindows, time, sessionId: session.id,
            window_id: followUp ? prior.window_id : input.window_id };
          result.structuredContent.follow_up = 'Same window: call continue_clicks with just the new labels. It re-observes locally.';
        }
        this.phase = 'ready'; this.error = '';
        return result;
      } catch (error) {
        this.error = errorText(error);
        if (!signal.aborted && /timeout|closed|connection/i.test(this.error)) await this.control.stop('transport-error', session.id);
        throw error;
      }
    });
    if (!response.isError && sequence && (followUp || input.finish === true)) {
      try {
        await this.control.finish(session.id);
        response.structuredContent.session_ended = true;
      } catch (error) {
        response.structuredContent.end_session_error = errorText(error);
      }
    }
    return response;
  }

  async continueClicks(labels, prior, session, signal, epoch, execute) {
    if (!prior || prior.sessionId !== session.id || Date.now() - prior.time > 600_000) {
      throw new Error('当前会话没有可继续的窗口，请使用 open_app 重新观察。');
    }
    const target = { app: prior.targetApp.bundleId, window_id: prior.window_id };
    const read = await this.execute({ ...target, action: 'get_window_state', compact: true,
      include_screenshot: false, max_image_dimension: 768 }, session, signal, epoch, false, [prior.targetApp]);
    const initial = read.snapshot;
    if (!initial?.elements || initial.key !== prior.key || windowSetChanged(initial.visibleWindows, prior.visibleWindows)) {
      this.snapshots.clear();
      throw new Error('窗口或进程已变化，未点击。请使用 open_app 重新观察。');
    }
    return runBatch({ action: 'click_sequence', ...target, snapshot_id: initial.id, labels }, initial, execute);
  }

  async openApp(name, session, signal, epoch) {
    const run = (input, apps) => this.execute(input, session, signal, epoch, false, apps);
    let apps = await this.listApps(signal);
    this.guard(session, epoch);
    let matches = apps.filter(row => row.bundleId === name || row.name === name ||
      (this.platform === 'win32' && row.name.split(' · ')[0] === name));
    if (!matches.length && this.platform === 'darwin' && this.host.matchingApplications) {
      const ids = await this.host.matchingApplications(name, apps.map(row => row.bundleId), signal);
      this.guard(session, epoch);
      matches = apps.filter(row => ids.includes(row.bundleId));
    }
    const running = matches.filter(row => row.running);
    let app = running.length === 1 ? running[0] : matches.length === 1 ? matches[0] : null;
    if (!app) throw new Error('未找到唯一的目标应用，请先 list_apps，再指定准确的 bundleId。');
    const opening = !app.running;
    if (!app.running) {
      const launch = await run({ action: 'launch_app', app: app.bundleId }, apps);
      if (launch.isError) return launch;
      const launched = app;
      app = null;
      const attempts = this.platform === 'darwin' ? 12 : 4;
      for (let attempt = 0; attempt < attempts; attempt++) {
        if (attempt) await delay(150, undefined, { signal });
        this.guard(session, epoch);
        if (this.platform === 'darwin') {
          const identity = await this.host.runningApplication(launched.bundleId, signal);
          this.guard(session, epoch);
          if (!identity) continue;
          app = { ...launched, running: true, pid: identity.pid, identity };
          apps = [app];
          break;
        }
        apps = await this.listApps(signal);
        this.guard(session, epoch);
        app = apps.find(a => a.running && (a.bundleId === launched.bundleId ||
          (launched.launch?.aumid && a.aumid === launched.launch.aumid)));
        if (app) break;
      }
      if (!app) return launch;
    }
    const target = { app: app.bundleId };
    let result, windows;
    for (let attempt = 0; ; attempt++) {
      result = await run({ ...target, action: 'list_windows' }, apps);
      windows = structured(result).windows.filter(w => w.is_on_screen !== false && !w.layer);
      if (windows.length || !opening || attempt === 4) break;
      await delay(150, undefined, { signal });
    }
    if (windows.length !== 1) {
      return { content: [], structuredContent: { ...target, windows: result.structuredContent.windows } };
    }
    const state = await run({ ...target, action: 'get_window_state', window_id: String(windows[0].window_id),
      compact: true, max_image_dimension: 768 }, apps);
    if (!state.isError) state.structuredContent.app = app.bundleId;
    return state;
  }

  async execute(input, session, signal, epoch, batch, discovered) {
    this.guard(session, epoch);
    // Reuse discovery only for routing, never as proof of a live process.
    const mac = this.platform === 'darwin';
    const bound = input.snapshot_id ? this.snapshots.values().next().value : undefined;
    const pinnedId = bound && bound.id === input.snapshot_id && Date.now() - bound.time <= 60_000
      ? bound.bundleId : undefined;
    const known = mac && input.action !== 'list_apps' && input.action !== 'launch_app'
      && this.macApps?.some(a => a.running && (a.bundleId === input.app
        || (a.bundleId === pinnedId && a.name === input.app)));
    const pinned = !mac && pinnedId && input.app === pinnedId ? bound.targetApp : undefined;
    const apps = discovered ?? (known ? this.macApps : pinned ? [pinned] : await this.listApps(signal));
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
    else if (!pinned) {
      const live = [];
      for (const process of previous.processes) {
        const current = await this.windowsApps.verify(process, signal);
        this.guard(session, epoch);
        if (!app.aumid || current.windows.some(w => w.aumid === app.aumid)) live.push(current);
      }
      app = live.length ? { ...previous, processes: live } : null;
    }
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
    const visibleWindows = visibleWindowIds(allWindows, selectedProcess.pid);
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
      const current = await this.windowsApps.verify(selectedProcess, signal, app.aumid, windowId);
      if (app.aumid && batch && windowSetChanged(packagedWindowIds(current, app.aumid), packagedWindowIds(selectedProcess, app.aumid))) {
        throw new Error('应用可见窗口已变化，已停止批量操作。');
      }
      this.guard(session, epoch);
    }
    // Driver 0.88 folds hotkeys into press_key. Keep Moss's public contract.
    if (input.action === 'hotkey') {
      args.key = args.keys.at(-1);
      args.modifiers = args.keys.slice(0, -1);
      delete args.keys;
    }
    const context = { key, bundleId: app.bundleId, targetApp: app, visibleWindows, signal, session, epoch };
    const result = observing ? await this.observe(args, context, input,
      input.since && input.since === snapshot?.id ? snapshot : undefined)
      : await this.host.call(input.action === 'hotkey' ? 'press_key' : input.action, args, signal);
    if (!observing && !result.isError && input.observe_after) {
      // The action may have closed the window. Never replay it on a failed read.
      this.guard(session, epoch);
      try {
        if (mac) await this.verifyMacApp(app, signal);
        else {
          const current = await this.windowsApps.verify(selectedProcess, signal, app.aumid, windowId);
          selectedProcess.windows = current.windows;
        }
        this.guard(session, epoch);
        const target = { pid: selectedProcess.pid, session: cuaSession };
        const data = structured(await this.host.call('list_windows', target, signal));
        this.guard(session, epoch);
        if (!data.windows?.some(w => w.pid === target.pid && String(w.window_id) === String(windowId))) {
          throw new Error('原窗口已关闭或归属已变化。');
        }
        context.visibleWindows = visibleWindowIds(data.windows.filter(w => !app.aumid ||
          selectedProcess.windows.some(binding => binding.hwnd === Number(w.window_id) && binding.aumid === app.aumid)), target.pid);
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
    finally {
      this.macApps = null;
      this.snapshots.clear();
      if (!this.lastSequence) this.windowsApps.stop?.();
    }
  }
  async stop() {
    this.invalidateTargets(); this.captureVerified = false; this.permissions = null;
    this.phase = 'stopping'; this.changed();
    try { await this.host.stop(); this.phase = this.settings().enabled ? 'not-checked' : 'disabled'; }
    catch (error) { this.error = `停止失败：${errorText(error)}`; this.phase = 'error'; throw error; }
  }
}
