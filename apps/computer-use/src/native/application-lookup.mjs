import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

// Single-flight JSON lines over private pipes. Keep process startup off the
// hot path but always query the OS again for the identity of the target.
export class ApplicationLookup {
  constructor(command, args = [], timeout = 3000, maxLength = 16384) {
    Object.assign(this, { command, args, timeout, maxLength });
  }
  async read(request, signal) {
    signal?.throwIfAborted();
    if (this.lookup?.pending) throw new Error('Concurrent application lookup');
    if (!this.lookup) {
      const child = spawn(this.command, this.args, { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
      const lookup = this.lookup = { child };
      const fail = error => {
        if (this.lookup === lookup) this.stop(error);
      };
      child.once('error', fail);
      child.stdin.on('error', fail);
      child.once('exit', () => fail(new Error('Application helper exited')));
      const lines = createInterface({ input: child.stdout });
      lines.on('error', fail);
      lines.on('line', line => {
        try {
          if (!lookup.pending || line.length > this.maxLength) throw new Error('Unexpected application response');
          const value = JSON.parse(line);
          lookup.pending.resolve(value);
          lookup.pending = null;
        } catch (error) { fail(error); }
      });
    }
    const lookup = this.lookup;
    const abort = () => this.stop(signal.reason);
    const timer = setTimeout(() => this.stop(new Error('Application lookup timeout')), this.timeout);
    signal?.addEventListener('abort', abort, { once: true });
    try {
      return await new Promise((resolve, reject) => {
        lookup.pending = { resolve, reject };
        lookup.child.stdin.write(JSON.stringify(request) + '\n');
      });
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
    }
  }
  stop(error = new Error('Application helper stopped')) {
    const lookup = this.lookup;
    this.lookup = null;
    lookup?.pending?.reject(error);
    lookup?.child.kill();
  }
}
