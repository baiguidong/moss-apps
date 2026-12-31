import path from 'node:path';
import fs from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { ApplicationLookup } from './application-lookup.mjs';
import { packagedWindowProbe } from './windows-packaged-windows.mjs';

const execute = promisify(execFile);
const id = (kind, value) => `win32.${kind}.${createHash('sha256').update(value).digest('hex')}`;

// Never authorize by Cua's shortcut/basename association. Bind running targets
// to a canonical executable and creation time from the OS, including PID reuse.
const powershell = path.win32.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');

async function runPowerShell(script, signal) {
  const { stdout } = await execute(powershell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')],
    { windowsHide: true, encoding: 'utf8', timeout: 10000, maxBuffer: 8 * 1024 * 1024, signal });
  const rows = stdout.trim() ? JSON.parse(stdout.replace(/^\uFEFF/, '')) : [];
  return Array.isArray(rows) ? rows : [rows];
}

// Only a numeric PID crosses stdin. PID 0 enumerates processes for discovery.
// Compile the window probe just once, then re-check the live PID on every read.
const probeScript = `[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
$ErrorActionPreference = 'Stop'
${packagedWindowProbe}
while ($null -ne ($line = [Console]::ReadLine())) {
  $targetPid = [int]::Parse($line)
  $packagedWindows = [MossPackagedWindows]::Read($targetPid)
  $processes = if ($targetPid) { Get-Process -Id $targetPid -ErrorAction SilentlyContinue } else { Get-Process }
  $rows = @(foreach ($proc in $processes) {
    try {
      if ($proc.Path -and $proc.StartTime) {
        @{ pid = $proc.Id; executable = $proc.Path; started = $proc.StartTime.ToUniversalTime().ToString('o'); windows = $packagedWindows[$proc.Id] }
      }
    } catch { continue } finally { $proc.Dispose() }
  })
  [Console]::WriteLine((ConvertTo-Json -InputObject $rows -Depth 4 -Compress))
}`;

export async function readWindowsStartApps(signal) {
  const script = `[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
$ErrorActionPreference = 'Stop'
@(Get-StartApps | Where-Object { $_.Name -and $_.AppID } | ForEach-Object {
  @{ kind = 'uwp'; name = [string]$_.Name; bundle_id = [string]$_.AppID }
}) | ConvertTo-Json -Compress`;
  return runPowerShell(script, signal);
}

export async function canonicalExecutable(value) {
  if (typeof value !== 'string' || !/^[a-z]:\\[^\0\r\n"<>|]*\.exe$/i.test(value)) return null;
  try { return (await fs.realpath(value)).replace(/^\\\\\?\\/, '').toLowerCase(); }
  catch { return null; }
}

export class WindowsApps {
  constructor({ readProcesses, readStartApps = readWindowsStartApps, canonicalize = canonicalExecutable } = {}) {
    if (!readProcesses) {
      this.probe = new ApplicationLookup(powershell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand',
        Buffer.from(probeScript, 'utf16le').toString('base64')], 10000, 8 * 1024 * 1024);
      readProcesses = (signal, pid = 0) => this.probe.read(pid, signal);
    }
    Object.assign(this, { readProcesses, readStartApps, canonicalize });
  }
  stop() { this.probe?.stop(); }
  async processes(signal, pid) {
    const result = [];
    for (const row of await this.readProcesses(signal, pid)) {
      if (!Number.isSafeInteger(row.pid) || row.pid <= 0 || typeof row.started !== 'string' || !row.started) continue;
      const executable = await this.canonicalize(row.executable);
      if (executable) result.push({ pid: row.pid, executable, started: row.started, windows: row.windows || [] });
    }
    return result;
  }
  async list(rows, signal) {
    const processes = await this.processes(signal), byPid = new Map(processes.map(p => [p.pid, p]));
    const apps = new Map();
    const addExecutable = (executable, name, process) => {
      // A saved grant to the frame host would cover unrelated packaged apps.
      if (path.win32.basename(executable) === 'applicationframehost.exe') return;
      const bundleId = id('exe', executable);
      const app = apps.get(bundleId) || { bundleId, name, running: false, processes: [], launch: { path: executable }, executable };
      if (process && !app.processes.some(p => p.pid === process.pid)) app.processes.push(process);
      app.running = app.processes.length > 0;
      apps.set(bundleId, app);
    };
    const registered = await this.readStartApps(signal).catch(error => {
      if (signal?.aborted) throw error;
      return [];
    });
    const names = new Map();
    for (const row of [...rows, ...registered]) {
      const process = row.running && byPid.get(row.pid);
      if (process) {
        // The shortcut's display name can refer to a different executable with
        // the same basename. Show the actual executable path in the grant UI.
        addExecutable(process.executable, `${path.win32.basename(process.executable)} · ${process.executable}`, process);
      }
      if (row.kind === 'uwp' && typeof row.bundle_id === 'string' && /^[\w.-]+![\w.-]+$/.test(row.bundle_id)) {
        const bundleId = id('aumid', row.bundle_id);
        names.set(row.bundle_id, row.name);
        apps.set(bundleId, { bundleId, name: `${row.name} · 启动入口`, running: false, processes: [], launch: { aumid: row.bundle_id } });
      } else if (row.kind === 'desktop' && typeof row.launch_path === 'string') {
        // Shortcuts with arbitrary arguments are not forwarded. Running apps
        // remain discoverable even when their shortcut cannot be safely used.
        const raw = row.launch_path.match(/^"([^"\r\n]+\.exe)"$/i)?.[1] || row.launch_path;
        const executable = await this.canonicalize(raw);
        if (executable) addExecutable(executable, `${row.name} · ${executable}`);
      }
    }
    for (const process of processes) {
      for (const { hwnd, aumid } of process.windows) {
        if (!/^[\w.-]+![\w.-]+$/.test(aumid) || !Number.isSafeInteger(hwnd) || hwnd <= 0) continue;
        const bundleId = id('packaged', aumid);
        const app = apps.get(bundleId) || { bundleId, aumid, name: `${names.get(aumid) || aumid} · ${aumid}`,
          launch: { aumid }, running: true, processes: [] };
        if (!app.processes.includes(process)) app.processes.push(process);
        apps.set(bundleId, app);
      }
    }
    return [...apps.values()];
  }
  async verify(process, signal, aumid, hwnd) {
    const current = (await this.processes(signal, process.pid)).find(p => p.pid === process.pid);
    if (!current || current.executable !== process.executable || current.started !== process.started) {
      throw new Error('应用进程已变化，请重新列出应用和窗口。');
    }
    if (aumid && !current.windows.some(w => w.aumid === aumid && w.hwnd === hwnd)) {
      throw new Error('目标窗口所属应用已变化，请重新列出窗口。');
    }
    return current;
  }
}
