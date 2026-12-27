import assert from 'node:assert/strict';
import { test } from 'node:test';
import { day, upgradeQuote } from '../apps/api/src/lib/subscriptions.ts';

const now = new Date('2026-01-08T00:00:00Z');
const quote = (from, to, days) => upgradeQuote(from, to, new Date(now.getTime() + days * day), now);
const play = { priceIDR: 0, durationDays: 3 };
const starter = { priceIDR: 45000, durationDays: 30 };
const medium = { priceIDR: 89000, durationDays: 30 };
const high = { priceIDR: 159000, durationDays: 30 };

test('only remaining days are upgraded, including prepaid months', () => {
  assert.deepEqual(quote(starter, medium, 23), { days: 23, amountIDR: 33733 });
  assert.deepEqual(quote(starter, medium, 53), { days: 53, amountIDR: 77733 });
  assert.deepEqual(quote(play, starter, 0.5), { days: 1, amountIDR: 1500 });
  assert.equal(quote(starter, medium, 0), null);
  assert.equal(quote(starter, medium, -1), null);
  assert.equal(quote(medium, starter, 30), null);
});

test('renewing before upgrade and upgrading in stages provide no discount', () => {
  for (let days = 1; days <= 365; days++) {
    for (const [from, to] of [[starter, medium], [starter, high], [medium, high]]) {
      assert.equal(from.priceIDR + quote(from, to, days + 30).amountIDR,
        quote(from, to, days).amountIDR + to.priceIDR);
    }
    assert.equal(quote(starter, medium, days).amountIDR + quote(medium, high, days).amountIDR,
      quote(starter, high, days).amountIDR);
  }
});
