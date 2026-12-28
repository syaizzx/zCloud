import assert from 'node:assert/strict';
import { test } from 'node:test';
import { serviceStatus } from '../engine/service-status.mjs';

test('node inventory batches Docker inspection and exposes only known WhatsApp states', () => {
  const rows = Array.from({ length: 205 }, (_, i) => ({
    id: 'bot-' + i, identity: 'key-' + i, desired: 'running', parked: i === 203,
  }));
  const inventory = rows.slice(0, 204).map((row, i) =>
    [i.toString(16).padStart(64, '0'), 'zc-qa-' + row.id, row.id].join(' '));
  const batches = [];
  const result = serviceStatus({ scope: 'qa' }, rows, args => {
    if (args[1] === 'ls') return inventory.join('\n');
    assert.equal(args[1], 'inspect');
    const ids = args.slice(4);
    batches.push(ids.length);
    return ids.map(id => {
      const i = Number.parseInt(id, 16);
      if (i === 0) return id + ' exited none ""';
      if (i === 1) return id + ' running healthy "malformed"';
      if (i === 4) return id + ' running unhealthy "private"';
      const data = JSON.stringify({ state: i === 2 ? 'unexpected' : 'connected', extra: 'private' });
      return id + ' running healthy ' + JSON.stringify(data);
    }).join('\n');
  });
  assert.deepEqual(batches, [100, 100, 3]);
  assert.equal(result.node, 'qa');
  assert.equal(result.statuses[0].container, 'exited');
  assert.equal(result.statuses[1].state, null);
  assert.equal(result.statuses[2].state, null);
  assert.equal(result.statuses[3].state, 'connected');
  assert.equal(result.statuses[4].container, 'running');
  assert.equal(result.statuses[4].health, 'unhealthy');
  assert.equal(result.statuses[4].state, null);
  assert.equal(result.statuses[203].desired, 'stopped');
  assert.equal(result.statuses[204].container, 'missing');
  assert.ok(!JSON.stringify(result).includes('private'));
});
