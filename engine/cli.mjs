import { serviceStatus } from './service-status.mjs';
import { execFileSync } from 'node:child_process';
import { createReadStream, mkdtempSync, rmSync } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { storageCapacity, allocation, atomic, getInstance, getNode, openStore, reserve, saveNode, savePlan, setDesired, setParked, upgradePlan } from './store.mjs';
import { applyDesired, collectUsage, configureDisk, containerId, docker, inspectContainer, physicalCapacity, prepareSessionVolume, requireNodeEngine, replaceRuntime, resources, runtimeImage, whatsappReady } from './docker.mjs';

const help = `zCloud node engine (akses operator Docker)
  node set ID --cpu-milli NUM --memory-mib NUM
  node status
  node metrics
  node service-status
  node bootstrap
  node rebind --yes
  node verify-restore
  plan set ID --cpu-milli NUM --memory-mib NUM
  plan list
  runtime build [whatsapp|smoke]
  runtime rollout
  node backup
  node scope
  instance create ID --plan ID [--runtime whatsapp|smoke]
  instance allocation ID
  instance prepare-storage ID
  instance list
  instance status|stats|logs|start|stop|restart ID
  instance delete ID --yes
  instance pair ID --method qr|code [--phone NUM]
  instance pairing|cancel-pairing|whatsapp-status ID
  reconcile

ZCLOUD_STATE_DIR menentukan lokasi database node.`;

function id(value, label = 'ID') {
  if (!/^[a-z0-9][a-z0-9-]{0,31}$/.test(value ?? '')) throw new Error(`${label} tidak valid.`);
  return value;
}

function amount(value, label, minimum) {
  if (!/^[1-9][0-9]{0,7}$/.test(value ?? '') || Number(value) < minimum) {
    throw new Error(`${label} minimal ${minimum}.`);
  }
  return Number(value);
}

function runtimeName(value = 'whatsapp') {
  if (!['whatsapp', 'smoke'].includes(value)) throw new Error('Runtime harus whatsapp atau smoke.');
  return value;
}

function args(raw, options = {}) {
  const parsed = parseArgs({ args: raw, options, allowPositionals: true });
  if (parsed.positionals.length !== 1) throw new Error('Masukkan satu ID.');
  return { identifier: id(parsed.positionals[0]), ...parsed.values };
}

const resourceOptions = {
  'cpu-milli': { type: 'string' }, 'memory-mib': { type: 'string' },
};
const show = value => console.log(JSON.stringify(value, null, 2));

function reconcile(db, identifier, identity) {
  return atomic(db, () => {
    const node = getNode(db);
    requireNodeEngine(node);
    const row = getInstance(db, identifier, identity);
    const sessionKey = db.prepare('SELECT secret FROM session_keys WHERE instance_id = ?').get(identifier)?.secret;
    const observed = applyDesired(node, row, sessionKey);
    if (observed.status === 'deleted') {
      db.prepare('DELETE FROM instances WHERE id = ?').run(identifier);
    }
    return { ...row, observed };
  });
}

function operate(db, action, identifier, options) {
  const identity = process.env.ZCLOUD_INSTANCE_IDENTITY;
  if (['start', 'stop', 'delete'].includes(action)) {
    if (action === 'delete' && !options.yes) throw new Error('Penghapusan sesi memerlukan --yes.');
    requireNodeEngine(getNode(db));
    setDesired(db, identifier, { start: 'running', stop: 'stopped', delete: 'deleting' }[action], identity);
    return show(reconcile(db, identifier, identity));
  }
  return atomic(db, () => {
    const node = getNode(db);
    requireNodeEngine(node);
    const row = getInstance(db, identifier, identity);
    const container = containerId(resources(node, row));
    if (action === 'status') return show({ ...row, observed: inspectContainer(container) });
    if (!container || row.desired === 'deleting') throw new Error('Container instance tidak tersedia.');
    switch (action) {
      case 'restart':
        if (row.desired !== 'running') throw new Error('Jalankan instance dengan start terlebih dahulu.');
        docker(['container', 'restart', '--timeout', '8', container]);
        return show(inspectContainer(container));
      case 'logs':
        return console.log(docker(['container', 'logs', '--tail', '100', container]));
      case 'stats': {
        const stats = docker(['container', 'stats', '--no-stream', '--format', '{{json .}}', container]);
        return show({ ...row, observed: inspectContainer(container), usage: stats ? JSON.parse(stats) : null });
      }
      default: {
        if (row.runtime !== 'whatsapp' || row.desired !== 'running') throw new Error('Runtime WhatsApp harus berjalan.');
        if (action === 'pair') {
          if (!['qr', 'code'].includes(options.method)) throw new Error('Metode pairing harus qr atau code.');
          if (options.method === 'code' && !/^\+?[1-9][0-9]{6,14}$/.test(options.phone ?? '')) {
            throw new Error('Masukkan nomor internasional, misalnya +628123456789.');
          }
          if (options.method === 'qr' && options.phone) throw new Error('Nomor hanya dipakai untuk kode pairing.');
        }
        const request = { action, method: options.method, phone: options.phone?.replace(/^\+/, '') };
        const format = action === 'pairing' && process.env.ZCLOUD_RAW_PAIRING === '1' ? ['--json'] : [];
        return console.log(docker(['container', 'exec', '-i', container, 'node', 'control.mjs', ...format], JSON.stringify(request)));
      }
    }
  });
}

async function main(argv) {
  const [group, action, ...raw] = argv;
  if (!group || group === '--help') return console.log(help);
  if (group === 'runtime' && action === 'build' && raw.length <= 1) {
    const runtime = runtimeName(raw[0]);
    const directory = fileURLToPath(new URL('../runtime/', import.meta.url));
    if (runtime === 'whatsapp') {
      const helper = fileURLToPath(new URL('../infra/prepare-runtime.sh', import.meta.url));
      const image = execFileSync('bash', [helper], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }).trim();
      return docker(['tag', image, 'zcloud-whatsapp:local']);
    }
    return docker(['build', '--file', join(directory, `Dockerfile.${runtime}`), '--tag', `zcloud-${runtime}:local`, directory], undefined, true);
  }
  const path = process.env.ZCLOUD_STATE_DIR ?? join(process.env.XDG_STATE_HOME ?? join(homedir(), '.local', 'state'), 'zcloud');
  process.umask(0o077);
  const db = openStore(path);
  try {
    if (group === 'node' && action === 'check-storage' && !raw.length) return configureDisk('check');
    if (group === 'node' && action === 'scope' && !raw.length) {
      const node = getNode(db);
      requireNodeEngine(node);
      return console.log(node.scope);
    }
    if (group === 'node' && action === 'verify-restore' && !raw.length) {
      const node = getNode(db);
      const physical = requireNodeEngine(node);
      const disk = storageCapacity(db);
      if (!disk || disk.allocated > disk.budget || node.cpu_milli > physical.cpu_milli || node.memory_mib > physical.memory_mib) {
        throw new Error('Kapasitas node restore tidak cukup.');
      }
      for (const row of db.prepare('SELECT * FROM instances').all()) {
        if (row.desired === 'deleting') throw new Error('Instance belum stabil.');
        prepareSessionVolume(node, row, true);
      }
      return console.log(node.scope);
    }
    if (group === 'node' && action === 'rebind' && raw.length === 1 && raw[0] === '--yes') {
      return show(atomic(db, () => {
        const node = getNode(db);
        const physical = physicalCapacity();
        if (node.engine_id === physical.engine_id) return node;
        if (node.cpu_milli > physical.cpu_milli || node.memory_mib > physical.memory_mib) {
          throw new Error('Kapasitas host pengganti lebih kecil dari kuota node backup.');
        }
        if (docker(['container', 'ls', '--all', '--filter', `label=io.zcloud.node=${node.scope}`, '--format', '{{.ID}}'])) {
          throw new Error('Host pengganti sudah memiliki container dengan penanda node ini.');
        }
        db.prepare('UPDATE node SET engine_id = ? WHERE id = 1').run(physical.engine_id);
        return getNode(db);
      }));
    }
    if (group === 'node' && action === 'backup' && !raw.length) {
      const directory = mkdtempSync(join(tmpdir(), 'zcloud-backup-'));
      const file = join(directory, 'node.sqlite');
      try {
        db.prepare('VACUUM INTO ?').run(file);
        await pipeline(createReadStream(file), process.stdout);
      } finally { rmSync(directory, { recursive: true, force: true }); }
      return;
    }
    if (group === 'runtime' && action === 'rollout' && !raw.length) {
      const node = getNode(db);
      requireNodeEngine(node);
      const image = docker(['image', 'inspect', runtimeImage('whatsapp'), '--format', '{{.Id}}']);
      const rows = db.prepare("SELECT id FROM instances WHERE runtime = 'whatsapp' AND parked = 0 ORDER BY id").all();
      for (const { id: identifier } of rows) {
        try {
          atomic(db, () => {
            const row = getInstance(db, identifier);
            const secret = db.prepare('SELECT secret FROM session_keys WHERE instance_id = ?').get(identifier)?.secret;
            replaceRuntime(node, row, secret, image);
          });
        } catch (error) {
          console.error(`${identifier}: ${error.message}`);
          process.exitCode = 1;
        }
      }
      return;
    }
    if (group === 'node' && action === 'bootstrap' && !raw.length) {
      const physical = physicalCapacity();
      const existing = db.prepare('SELECT * FROM node WHERE id = 1').get();
      if (!existing) {
        const cpu = physical.cpu_milli - Math.max(250, Math.ceil(physical.cpu_milli / 4));
        const memory = Math.max(0, physical.memory_mib - Math.max(768, Math.ceil(physical.memory_mib / 4)));
        saveNode(db, 'lokal', cpu, memory, physical);
      } else if (existing.engine_id !== physical.engine_id) {
        throw new Error('Database node ini terdaftar pada Docker Engine lain.');
      }
      const seed = db.prepare('INSERT OR IGNORE INTO plans VALUES (?, ?, ?)');
      atomic(db, () => {
        seed.run('play', 250, 256);
        seed.run('starter', 500, 512);
        seed.run('medium', 1000, 1024);
        seed.run('high', 2000, 2048);
      });
      return show(getNode(db));
    }
    if (group === 'node' && action === 'set') {
      const options = args(raw, resourceOptions);
      return show(saveNode(db, options.identifier, amount(options['cpu-milli'], 'CPU millicore', 1),
        amount(options['memory-mib'], 'RAM MiB', 16), physicalCapacity()));
    }
    if (group === 'node' && action === 'status' && !raw.length) {
      const node = getNode(db);
      const physical = requireNodeEngine(node);
      const allocated = allocation(db);
      const disk = storageCapacity(db);
      return show({ node, physical, allocated, disk, runtimeReady: whatsappReady(), available: {
        storage_mib: disk?.available,
        cpu_milli: node.cpu_milli - allocated.cpu_milli,
        memory_mib: node.memory_mib - allocated.memory_mib,
      } });
    }
    if (group === 'node' && action === 'service-status' && !raw.length) {
      const rows = db.prepare("SELECT id, identity, desired, parked FROM instances WHERE runtime = 'whatsapp' AND desired != 'deleting'").all();
      return console.log(JSON.stringify(serviceStatus(getNode(db), rows)));
    }
    if (group === 'node' && action === 'metrics' && !raw.length) {
      return show(collectUsage(getNode(db), db.prepare("SELECT id, identity FROM instances WHERE desired != 'deleting'").all()));
    }
    if (group === 'plan' && action === 'set') {
      const options = args(raw, resourceOptions);
      return show(savePlan(db, options.identifier, amount(options['cpu-milli'], 'CPU millicore', 1),
        amount(options['memory-mib'], 'RAM MiB', 16)));
    }
    if (group === 'plan' && action === 'list' && !raw.length) {
      return show(db.prepare('SELECT * FROM plans ORDER BY id').all());
    }
    if (group === 'instance' && ['create', 'upgrade'].includes(action)) {
      const options = args(raw, { plan: { type: 'string' }, runtime: { type: 'string' } });
      const identity = process.env.ZCLOUD_INSTANCE_IDENTITY;
      const expected = identity ? { identity,
        cpu: amount(process.env.ZCLOUD_ORDER_CPU, 'CPU millicore', 1),
        memory: amount(process.env.ZCLOUD_ORDER_MEMORY, 'RAM MiB', 16),
        storage: amount(process.env.ZCLOUD_ORDER_STORAGE ?? '1024', 'Disk MiB', 1),
      } : undefined;
      const runtime = runtimeName(options.runtime);
      const node = getNode(db);
      const physical = requireNodeEngine(node);
      if (node.cpu_milli > physical.cpu_milli || node.memory_mib > physical.memory_mib) {
        throw new Error('Kapasitas fisik berubah. Sesuaikan anggaran dengan node set.');
      }
      docker(['image', 'inspect', runtimeImage(runtime), '--format', '{{.Id}}']);
      if (action === 'upgrade') {
        if (!expected) throw new Error('Identitas instance diperlukan.');
        const plan = id(options.plan, 'Paket');
        upgradePlan(db, options.identifier, plan, expected);
        return show(atomic(db, () => {
          const row = getInstance(db, options.identifier, identity);
          if (row.plan_id !== plan || row.parked || row.desired === 'deleting') throw new Error('Status instance berubah.');
          const resource = resources(node, row);
          const container = containerId(resource);
          if (row.storage_project) configureDisk('resize', resource.volume, row);
          if (container) docker(['container', 'update', '--cpus', String(row.cpu_milli / 1000),
            '--memory', row.memory_mib + 'm', '--memory-swap', row.memory_mib + 'm', container]);
          const secret = db.prepare('SELECT secret FROM session_keys WHERE instance_id = ?').get(row.id)?.secret;
          const observed = applyDesired(node, row, secret);
          if ((row.desired === 'running' && observed.status !== 'running') ||
              (observed.id && (observed.configured_cpu_milli !== row.cpu_milli || observed.configured_memory_mib !== row.memory_mib))) {
            throw new Error('Batas instance belum diterapkan.');
          }
          return { ...row, observed };
        }));
      }
      reserve(db, options.identifier, id(options.plan, 'Paket'), runtime, expected);
      return show(reconcile(db, options.identifier, identity));
    }
    if (group === 'instance' && action === 'prepare-storage') {
      const { identifier } = args(raw);
      return atomic(db, () => {
        const node = getNode(db);
        requireNodeEngine(node);
        const row = getInstance(db, identifier);
        if (row.desired === 'deleting') throw new Error('Instance sedang dihapus.');
        return show({ volume: prepareSessionVolume(node, row) });
      });
    }
    if (group === 'instance' && ['park', 'resume'].includes(action)) {
      const { identifier } = args(raw);
      const identity = process.env.ZCLOUD_INSTANCE_IDENTITY;
      const parked = action === 'park';
      return show(atomic(db, () => {
        const node = getNode(db);
        const physical = requireNodeEngine(node);
        const row = getInstance(db, identifier, identity);
        const secret = db.prepare('SELECT secret FROM session_keys WHERE instance_id = ?').get(identifier)?.secret;
        if (!parked && row.parked && (node.cpu_milli > physical.cpu_milli || node.memory_mib > physical.memory_mib)) {
          throw new Error('Kapasitas CPU/RAM node tidak cukup untuk paket ini.');
        }
        setParked(db, row, parked);
        const observed = applyDesired(node, { ...row, parked }, secret);
        return { ...row, parked, observed };
      }));
    }
    if (group === 'instance' && action === 'allocation') {
      const { identifier } = args(raw);
      const node = getNode(db);
      requireNodeEngine(node);
      // A reservation can exist without a container, or Docker cleanup can be incomplete.
      const { filters } = resources(node, { id: identifier });
      const allocated = Boolean(db.prepare('SELECT 1 FROM instances WHERE id = ?').get(identifier)
        || docker(['container', 'ls', '--all', '--quiet', ...filters])
        || docker(['volume', 'ls', '--quiet', ...filters])
        || docker(['network', 'ls', '--quiet', ...filters]));
      return show({ allocated });
    }
    if (group === 'instance' && action === 'list' && !raw.length) {
      return show(db.prepare('SELECT * FROM instances ORDER BY id').all());
    }
    if (group === 'instance' && ['status', 'stats', 'logs', 'start', 'stop', 'restart', 'delete',
      'pair', 'pairing', 'cancel-pairing', 'whatsapp-status'].includes(action)) {
      const flags = action === 'delete' ? { yes: { type: 'boolean' } } : action === 'pair'
        ? { method: { type: 'string' }, phone: { type: 'string' } } : {};
      const options = args(raw, flags);
      return operate(db, action, options.identifier, options);
    }
    if (group === 'reconcile' && !action) {
      const rows = db.prepare('SELECT id FROM instances ORDER BY id').all();
      let failed = false;
      for (const { id: identifier } of rows) {
        try { show(reconcile(db, identifier)); }
        catch (error) { failed = true; console.error(`${identifier}: ${error.message}`); }
      }
      if (failed) process.exitCode = 1;
      return;
    }
    throw new Error('Perintah tidak dikenal. Gunakan --help.');
  } finally {
    db.close();
  }
}

try { await main(process.argv.slice(2)); }
catch (error) { console.error(`zCloud: ${error.message}`); process.exitCode = 1; }
