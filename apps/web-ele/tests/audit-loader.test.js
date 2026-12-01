import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createAuditLoader } from '../src/api/core/audit-loader.ts';

test('createAuditLoader runs one fresh read after a refresh during an in-flight read', async () => {
  let releaseFirst;
  const reads = [];
  const load = createAuditLoader(async () => {
    reads.push(reads.length + 1);
    if (reads.length === 1) await new Promise((resolve) => { releaseFirst = resolve; });
  });

  const first = load();
  await load();
  await load();
  assert.equal(reads.length, 1);
  releaseFirst();
  await first;
  assert.deepEqual(reads, [1, 2]);

  await load();
  assert.deepEqual(reads, [1, 2, 3]);
});

test('createAuditLoader can read again after an error', async () => {
  let reads = 0;
  const load = createAuditLoader(async () => {
    reads += 1;
    if (reads === 1) throw new Error('network');
  });
  await assert.rejects(load(), /network/);
  await load();
  assert.equal(reads, 2);
});
