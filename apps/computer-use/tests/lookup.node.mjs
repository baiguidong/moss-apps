import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CuaDriverHost } from '../src/native/driver-host.mjs';

test('an exited preview process stays disabled until the driver restarts', async () => {
  const host = new CuaDriverHost({});
  let attempts = 0;
  host.previewHelper = { async read() { attempts++; throw Error('exit'); }, stop() {} };
  await assert.rejects(host.windowPreview({}), /exit/);
  assert.equal(await host.windowPreview({}), null);
  assert.equal(attempts, 1);
  host.closeLookup();
  assert.equal(host.previewUnavailable, false);
});

test('macOS lookup reuses the process, terminates on stop and rejects cancelled calls', { skip: process.platform !== 'darwin' }, async () => {
  const host = new CuaDriverHost({});
  host.lookupPath = '/bin/cat';
  try {
    assert.equal(await host.runningApplication('first'), 'first');
    const child = host.helper.lookup.child;
    assert.equal(await host.runningApplication('second'), 'second');
    assert.equal(host.helper.lookup.child, child);
    const controller = new AbortController();
    const pending = host.runningApplication('third', controller.signal);
    controller.abort();
    await assert.rejects(pending, { name: 'AbortError' });
    assert.ok(child.killed);
    assert.equal(await host.runningApplication('fresh'), 'fresh');
    const current = host.helper.lookup.child;
    await host.stop();
    assert.ok(current.killed);
  } finally {
    await host.stop();
  }
});
