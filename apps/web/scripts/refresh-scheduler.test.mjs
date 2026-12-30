import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { createRefreshScheduler } from '../app/admin/refresh-scheduler.ts';

test('coalesces a burst of attendance notifications into one refresh', async () => {
  let calls = 0;
  const scheduler = createRefreshScheduler(async () => { calls++; }, () => assert.fail('refresh failed'), 20);
  try {
    for (let i = 0; i < 300; i++) scheduler.schedule();
    await delay(60);
    assert.equal(calls, 1);
    scheduler.schedule();
    await delay(60);
    assert.equal(calls, 2);
  } finally { scheduler.stop(); }
});

test('queues one follow-up refresh without overlapping a slow refresh', async () => {
  let calls = 0;
  let release;
  let started;
  const firstStarted = new Promise((resolve) => { started = resolve; });
  const gate = new Promise((resolve) => { release = resolve; });
  const scheduler = createRefreshScheduler(async () => {
    calls++;
    if (calls === 1) { started(); await gate; }
  }, () => assert.fail('refresh failed'), 10);
  try {
    scheduler.schedule();
    await firstStarted;
    for (let i = 0; i < 300; i++) scheduler.schedule();
    await delay(30);
    assert.equal(calls, 1);
    release();
    await delay(40);
    assert.equal(calls, 2);
  } finally { release(); scheduler.stop(); }
});

test('stopping cancels a pending refresh', async () => {
  let calls = 0;
  const scheduler = createRefreshScheduler(async () => { calls++; }, () => assert.fail('refresh failed'), 20);
  scheduler.schedule();
  scheduler.stop();
  await delay(40);
  assert.equal(calls, 0);
});
