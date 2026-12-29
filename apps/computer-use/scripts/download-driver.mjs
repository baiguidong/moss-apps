#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { unzipSync } from 'fflate';
import { fileURLToPath } from 'node:url';
import { CUA_VERSION, CUA_ARTIFACTS, CUA_TOOLS } from '../src/native/manifest.mjs';

const uiRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const arg = (name) => process.argv.find(s => s.startsWith(`--${name}=`))?.slice(name.length + 3);
const target = arg('target') || `${process.platform}-${process.arch}`;
const artifacts = CUA_ARTIFACTS[target];
if (!artifacts) {
  throw new Error(`Unsupported Computer Use target: ${target}`);
}
const root = path.join(uiRoot, 'dist', 'native', 'resources', 'computer-use');
const output = path.join(root, CUA_VERSION, target);
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const files = [], archives = [];
await fs.mkdir(root, { recursive: true });
for (const [i, artifact] of artifacts.entries()) {
  const local = arg(i ? 'notices-archive' : 'archive');
  const source = `https://github.com/trycua/cua/releases/download/cua-driver-rs-v${CUA_VERSION}/${artifact.filename}`;
  const cache = local || path.join(os.tmpdir(), 'moss-cua-artifacts', artifact.filename);
  let bytes = await fs.readFile(cache).catch(() => null);
  if (!bytes) {
    const response = await fetch(source, { signal: AbortSignal.timeout(300_000) });
    if (!response.ok) throw new Error(`Cua download failed: HTTP ${response.status}`);
    bytes = Buffer.from(await response.arrayBuffer());
  }
  if (hash(bytes) !== artifact.sha256) throw new Error('Cua archive checksum mismatch.');
  if (!local) {
    await fs.mkdir(path.dirname(cache), { recursive: true });
    await fs.writeFile(cache, bytes);
  }
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'moss-cua-package-'));
  try {
    const archive = path.join(temp, artifact.filename);
    await fs.writeFile(archive, bytes);
    const zipped = artifact.filename.endsWith('.zip') ? unzipSync(bytes) : null;
    if (!zipped) execFileSync('tar', ['-xzf', archive, '-C', temp]);
    await fs.mkdir(output, { recursive: true });
    archives.push({ source, sha256: artifact.sha256 });
    for (const member of artifact.files) {
      const name = path.posix.basename(member);
      const data = zipped ? Buffer.from(zipped[`${artifact.directory}/${member}`]) : await fs.readFile(path.join(temp, artifact.directory, member));
      await fs.writeFile(path.join(output, name), data, { mode: name.startsWith('cua-') ? 0o755 : 0o644 });
      files.push({ name, size: data.length, sha256: hash(data) });
    }
  } finally {
    await fs.rm(temp, { recursive: true, force: true });
  }
}
if (target.startsWith('darwin-')) {
  const driver = path.join(output, 'cua-driver');
  execFileSync('codesign', ['--verify', driver]);
  const arch = execFileSync('lipo', ['-archs', driver], { encoding: 'utf8' }).trim();
  if (arch !== (target === 'darwin-arm64' ? 'arm64' : 'x86_64')) throw new Error(`Unexpected driver architecture: ${arch}`);
}
await fs.writeFile(path.join(output, 'manifest.json'), JSON.stringify({ version: CUA_VERSION, target, archives, files }, null, 2) + '\n');
await fs.writeFile(path.join(root, 'policy.yaml'), JSON.stringify({ allow: { tools: CUA_TOOLS } }, null, 2) + '\n');
console.log(`Cua ${CUA_VERSION} ${target}: ${files.reduce((n, f) => n + f.size, 0)} bytes staged (no standalone App).`);
