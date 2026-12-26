import assert from 'node:assert/strict';
import { createRequire, syncBuiltinESMExports } from 'node:module';
import { test } from 'node:test';

const require = createRequire(import.meta.url);
const children = require('node:child_process');

for (const healthy of [true, false]) {
  test(healthy ? 'rolling update reuses the customer volume and key' : 'unhealthy image rolls back with customer data intact', async t => {
    const node = { scope: 'fixture', name: 'local' };
    const row = { id: 'bot', desired: 'running', runtime: 'whatsapp', cpu_milli: 500, memory_mib: 512 };
    let container = { id: 'original', image: 'old-image', status: 'running' };
    const created = [];
    const volume = 'zc-fixture-bot-session';
    const network = 'zc-fixture-bot-net';

    t.mock.method(children, 'spawnSync', (cmd, args, options) => {
      assert.equal(cmd, 'docker');
      const [resource, action] = args;
      let stdout = '';
      if (resource === 'container' && action === 'ls') stdout = container?.id ?? '';
      else if (resource === 'container' && action === 'inspect') {
        if (args.at(-1) === '{{.Image}}') stdout = container.image;
        else stdout = JSON.stringify([{ Id: container.id, State: {
          Status: container.status, Health: { Status: container.image === 'old-image' || healthy ? 'healthy' : 'unhealthy' },
        }, HostConfig: { NanoCpus: 500_000_000, Memory: 536_870_912 } }]);
      } else if (resource === 'container' && action === 'stop') container.status = 'exited';
      else if (resource === 'container' && action === 'rm') {
        assert.equal(args.length, 3);
        container = null;
      } else if ((resource === 'volume' || resource === 'network') && action === 'ls') {
        stdout = resource === 'volume' ? volume : network;
      } else if ((resource === 'volume' || resource === 'network') && action === 'inspect') {
        stdout = JSON.stringify({ 'io.zcloud.node': 'fixture', 'io.zcloud.instance': 'bot' });
      } else if (resource === 'container' && action === 'create') {
        assert.equal(options.env.ZCLOUD_SESSION_KEY, 'original-key');
        assert.ok(args.includes(`type=volume,source=${volume},target=/state`));
        assert.ok(args.includes('0.5'));
        assert.ok(args.includes('512m'));
        container = { id: 'replacement', image: args.at(-1), status: 'created' };
        created.push(container.image);
        stdout = container.id;
      } else if (resource === 'container' && action === 'start') container.status = 'running';
      else assert.fail(`Unexpected Docker action: ${args.join(' ')}`);
      return { status: 0, stdout, stderr: '' };
    });
    syncBuiltinESMExports();
    try {
      const { replaceRuntime } = await import('../engine/docker.mjs');
      const update = () => replaceRuntime(node, row, 'original-key', 'new-image');
      if (healthy) update();
      else assert.throws(update, /Image baru tidak sehat/);
      assert.deepEqual(created, healthy ? ['new-image'] : ['new-image', 'old-image']);
      assert.equal(container.status, 'running');
    } finally {
      t.mock.restoreAll();
      syncBuiltinESMExports();
    }
  });
}
