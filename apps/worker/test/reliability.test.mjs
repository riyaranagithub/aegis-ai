import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import test from 'node:test';
import {
  buildDefaultJobOptions,
  buildDeterministicJobId,
  calculateBackoffMs,
} from '../dist/queues.js';

test('buildDeterministicJobId is deterministic and BullMQ-safe (no colons)', () => {
  const id1 = buildDeterministicJobId('workflow.run', 'wf:1024:attempt:1');
  const id2 = buildDeterministicJobId('workflow.run', 'wf:1024:attempt:1');
  const id3 = buildDeterministicJobId('workflow.run', 'wf:1024:attempt:2');

  assert.equal(id1, id2);
  assert.notEqual(id1, id3);
  assert.equal(id1.includes(':'), false);
  assert.match(id1, /^[a-zA-Z0-9_-]+$/);
});

test('calculateBackoffMs grows exponentially and respects maxMs cap', () => {
  const a1 = calculateBackoffMs(1, 1000, 10_000);
  const a2 = calculateBackoffMs(2, 1000, 10_000);
  const a3 = calculateBackoffMs(3, 1000, 10_000);
  const a8 = calculateBackoffMs(8, 1000, 10_000);

  assert.ok(a1 >= 1000 && a1 <= 1250);
  assert.ok(a2 >= 2000 && a2 <= 2500);
  assert.ok(a3 >= 4000 && a3 <= 4500);
  assert.ok(a8 <= 10_000);
});

test('buildDefaultJobOptions configures retries, exponential backoff, and retains failed jobs', () => {
  const opts = buildDefaultJobOptions();
  assert.equal(opts.removeOnFail, false);
  assert.ok(typeof opts.attempts === 'number' && opts.attempts >= 1);
  assert.deepEqual(opts.backoff, {
    type: 'exponential',
    delay: 1000,
  });

  const overridden = buildDefaultJobOptions({ jobId: 'custom_1', attempts: 5 });
  assert.equal(overridden.jobId, 'custom_1');
  assert.equal(overridden.attempts, 5);
  assert.equal(overridden.removeOnFail, false);
});

test('worker entrypoint exits cleanly when REDIS_URL is unset', () => {
  const entry = resolve('dist/index.js');
  const env = { ...process.env };
  delete env.REDIS_URL;

  const result = spawnSync(process.execPath, [entry], {
    env,
    encoding: 'utf8',
  });

  assert.equal(result.status, 0);
  assert.match(result.stderr, /REDIS_URL is not configured/);
});
