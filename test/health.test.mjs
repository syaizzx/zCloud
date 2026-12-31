import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { probe, workerClock } from '../apps/api/src/lib/health.ts';

test('provisioning age only resets on a progress signal', () => {
  let now = 0;
  const clock = workerClock(() => now);
  now = 119999;
  assert.equal(clock.age(), 119);
  now++;
  assert.equal(clock.age(), 120);
  now += 90000;
  assert.equal(clock.age(), 210);
  clock.progress();
  assert.equal(clock.age(), 0);
});

test('a stuck health check times out once and never piles up concurrent requests', async () => {
  let calls = 0;
  let finish;
  const check = probe(() => {
    calls++;
    return calls > 1 ? Promise.resolve(true) : new Promise(resolve => { finish = resolve; });
  }, 25);
  const batch = await Promise.all(Array.from({ length: 20 }, check));
  assert.ok(batch.every(value => value === false));
  assert.equal(await check(), false);
  assert.equal(calls, 1);
  finish(true);
  await delay(1100);
  assert.equal(await check(), true);
  assert.equal(calls, 2);
});

test('a failed dependency returns an unavailable status without its exception', async () => {
  const check = probe(async () => { throw new Error('private fixture'); });
  assert.equal(await check(), false);
});
