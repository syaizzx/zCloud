import assert from 'node:assert/strict';
import { test } from 'node:test';
import { day, upgradeQuote } from '../apps/api/src/lib/subscriptions.ts';

test('upgrade charges remaining days at the destination rate, rounded once', () => {
  const plan = { priceIDR: 30000, durationDays: 30 };
  const now = new Date('2026-01-08T00:00:00Z');
  const end = days => new Date(now.getTime() + days * day);
  assert.deepEqual(upgradeQuote(plan, end(23), now), { days: 23, amountIDR: 23000 });
  assert.deepEqual(upgradeQuote(plan, end(0.5), now), { days: 1, amountIDR: 1000 });
  assert.deepEqual(upgradeQuote(plan, end(53), now), { days: 53, amountIDR: 53000 });
  assert.equal(upgradeQuote(plan, now, now), null);
  assert.equal(upgradeQuote(plan, end(-1), now), null);
});
