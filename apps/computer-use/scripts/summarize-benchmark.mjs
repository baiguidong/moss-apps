import fs from 'node:fs';
import assert from 'node:assert/strict';

// Summarize complete, successful microbenchmark runs only.
const groups = new Map();
for (const line of fs.readFileSync(process.argv[2], 'utf8').trim().split('\n')) {
  const row = JSON.parse(line);
  const name = row.group || 'run';
  if (!groups.has(name)) groups.set(name, []);
  groups.get(name).push(row);
}
for (const [group, rows] of groups) {
  const keys = ['full', 'ax'];
  if ('type_text' in rows[0]) keys.push('type_text');
  for (const [i, row] of rows.entries()) {
    assert.equal(row.iteration, i);
    assert.ok(keys.every(k => Number.isFinite(row[k]) && row[k] >= 0));
    row.total = keys.reduce((sum,k) => sum + row[k], 0);
  }
  for (const key of [...keys, 'total']) {
    const sorted = rows.map(r=>r[key]).sort((a,b)=>a-b);
    const mean = sorted.reduce((sum,n)=>sum+n,0)/sorted.length;
    const percentile = p => sorted[Math.ceil(p * sorted.length)-1];
    console.log(JSON.stringify({group, key, count: rows.length, mean, p50: percentile(.5), p95: percentile(.95)}));
  }
}
