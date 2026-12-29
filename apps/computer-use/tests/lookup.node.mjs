import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CuaDriverHost } from '../src/native/driver-host.mjs';

test('macOS lookup reuses the process, terminates on stop and rejects cancelled calls', { skip: process.platform !== 'darwin' }, async () => {
  const host = new CuaDriverHost({});
  host.lookupPath = '/bin/cat';
  try {
    assert.equal(await host.runningApplication('first'), 'first');
    const child = host.lookup.child;
    assert.equal(await host.runningApplication('second'), 'second');
    assert.equal(host.lookup.child, child);
    const controller = new AbortController();
    const pending = host.runningApplication('third', controller.signal);
    controller.abort();
    await assert.rejects(pending, { name: 'AbortError' });
    assert.ok(child.killed);
    assert.equal(await host.runningApplication('fresh'), 'fresh');
    const current = host.lookup.child;
    await host.stop();
    assert.ok(current.killed);
  } finally {
    await host.stop();
  }
});
