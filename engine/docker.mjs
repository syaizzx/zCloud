import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';

export const MIB = 1024 ** 2;
const ownerLabel = 'io.zcloud.node';
const instanceLabel = 'io.zcloud.instance';

export function docker(args, input, inherited = false, env = process.env) {
  const result = spawnSync('docker', args, {
    encoding: 'utf8', input, env, timeout: inherited ? 600000 : 30000, maxBuffer: 2 * MIB,
    stdio: inherited ? 'inherit' : 'pipe',
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(result.stderr?.trim() || `Docker gagal menjalankan ${args[0]}.`);
  }
  return inherited ? '' : (args[1] === 'logs' ? result.stdout + result.stderr : result.stdout).trim();
}

export function physicalCapacity() {
  const info = JSON.parse(docker(['info', '--format', '{{json .}}']));
  const { ID, NCPU, MemTotal, CpuCfsQuota, MemoryLimit, SwapLimit, PidsLimit } = info;
  if (!ID || !Number.isSafeInteger(NCPU) || !Number.isSafeInteger(MemTotal) || NCPU < 1 || MemTotal < MIB) {
    throw new Error('Kapasitas Docker tidak dapat dibaca.');
  }
  if (!CpuCfsQuota || !MemoryLimit || !SwapLimit || !PidsLimit) {
    throw new Error('Docker Engine harus mendukung batas CPU, RAM, swap, dan PID.');
  }
  return { engine_id: ID, cpu_milli: NCPU * 1000, memory_mib: Math.floor(MemTotal / MIB) };
}

export function requireNodeEngine(node) {
  const physical = physicalCapacity();
  if (physical.engine_id !== node.engine_id) throw new Error('Database node ini terdaftar pada Docker Engine lain.');
  return physical;
}

export const runtimeImage = runtime => (runtime === 'whatsapp' && process.env.ZCLOUD_WHATSAPP_IMAGE_ID) || `zcloud-${runtime}:local`;

export function whatsappReady(inspect = docker) {
  const image = process.env.ZCLOUD_WHATSAPP_IMAGE_ID;
  if (!/^sha256:[0-9a-f]{64}$/.test(image ?? '')) return false;
  try {
    return inspect(['image', 'inspect', image, '--format', '{{.Id}}']) === image;
  } catch { return false; }
}

export function resources(node, row) {
  const name = `zc-${node.scope}-${row.id}`;
  const filters = [
    '--filter', `label=${ownerLabel}=${node.scope}`,
    '--filter', `label=${instanceLabel}=${row.id}`,
  ];
  const labels = [
    '--label', `${ownerLabel}=${node.scope}`,
    '--label', `${instanceLabel}=${row.id}`,
  ];
  return { name, volume: `${name}-session`, network: `${name}-net`, filters, labels };
}

export function collectUsage(node, rows) {
  requireNodeEngine(node);
  const identities = new Map(rows.map(row => [resources(node, row).name, row.identity]));
  const active = docker(['container', 'ls', '--filter', `label=${ownerLabel}=${node.scope}`, '--format', '{{.Names}}']);
  const names = active ? active.split('\n').filter(name => identities.has(name)) : [];
  const samples = [];
  for (let start = 0; start < names.length; start += 100) {
    const output = docker(['container', 'stats', '--no-stream', '--format', '{{json .}}', ...names.slice(start, start + 100)]);
    for (const line of output.split('\n').filter(Boolean)) {
      const { Name, CPUPerc, MemUsage } = JSON.parse(line);
      const cpuMilli = /^\d+(?:\.\d+)?%$/.test(CPUPerc) ? Number.parseFloat(CPUPerc) * 10 : NaN;
      const used = /^(\d+(?:\.\d+)?)\s*(B|[kKMGT]i?B)\s*(?:\/|$)/.exec(MemUsage);
      const units = { B: 1, kB: 1e3, KB: 1e3, MB: 1e6, GB: 1e9, TB: 1e12, KiB: 1024, MiB: MIB, GiB: 1024 ** 3, TiB: 1024 ** 4 };
      const identity = identities.get(Name);
      if (identity && used && units[used[2]] && Number.isFinite(cpuMilli)) {
        samples.push({ identity, cpuMilli, memoryMiB: Number(used[1]) * units[used[2]] / MIB });
      }
    }
  }
  return { running: names.length, samples };
}

export function containerId(resource) {
  const result = docker(['container', 'ls', '--all', ...resource.filters, '--format', '{{.ID}}']);
  if (result.includes('\n')) throw new Error('Lebih dari satu container ditemukan untuk instance ini.');
  return result || null;
}

export function inspectContainer(id) {
  if (!id) return { status: 'missing' };
  const { Id, State, HostConfig } = JSON.parse(docker(['container', 'inspect', id]))[0];
  return {
    id: Id, status: State.Status, health: State.Health?.Status ?? null,
    configured_cpu_milli: HostConfig.NanoCpus / 1e6,
    configured_memory_mib: HostConfig.Memory / MIB,
  };
}

function assertOwned(kind, name, node, row) {
  const items = docker([kind, 'ls', '--filter', `name=${name}`, '--format', '{{.Name}}']).split('\n');
  if (!items.includes(name)) return false;
  const labels = JSON.parse(docker([kind, 'inspect', name, '--format', '{{json .Labels}}']));
  if (labels?.[ownerLabel] !== node.scope || labels?.[instanceLabel] !== row.id) {
    throw new Error(`Resource Docker dengan nama ${name} bukan milik instance ini.`);
  }
  return true;
}

export function configureDisk(action, volume, row) {
  const root = process.env.ZCLOUD_XFS_STORAGE_DIR;
  if (!root || !/^\/[-a-zA-Z0-9_./]+$/.test(root) || root.split('/').some(part => part === '..')) {
    throw new Error('Direktori kuota XFS belum dikonfigurasi.');
  }
  // Recovery builds its own helper without replacing the installed image tag.
  const helper = process.env.ZCLOUD_RESTORE_QUOTA_IMAGE;
  if (helper && !/^sha256:[0-9a-f]{64}$/.test(helper)) throw new Error('Image kuota pemulihan tidak valid.');
  docker(['run', '--rm', '--network', 'none', '--cap-drop', 'ALL',
    '--cap-add', 'SYS_ADMIN', '--cap-add', 'CHOWN', '--cap-add', 'DAC_OVERRIDE', '--cap-add', 'FOWNER',
    '--security-opt', 'no-new-privileges', '--mount', `type=bind,source=${root},target=/storage`,
    helper || 'zcloud-quota:local', action, ...(row ? [volume, String(row.storage_project), String(row.storage_mib)] : [])]);
  return root;
}

export function prepareSessionVolume(node, row, verifyOnly = false) {
  const resource = resources(node, row);
  const exists = assertOwned('volume', resource.volume, node, row);
  if (verifyOnly && (!exists || !row.storage_project)) throw new Error('Volume restore atau kuota tidak tersedia.');
  const volumeOptions = [];
  if (row.storage_project) {
    const root = configureDisk(exists ? 'verify' : 'create', resource.volume, row);
    const device = `${root}/${resource.volume}`;
    if (exists) {
      const options = JSON.parse(docker(['volume', 'inspect', resource.volume, '--format', '{{json .Options}}']));
      if (options?.device !== device) throw new Error('Volume instance tidak terpasang pada penyimpanan terkuota.');
    }
    volumeOptions.push('--opt', 'type=none', '--opt', 'o=bind', '--opt', `device=${device}`);
  }
  if (!exists) docker(['volume', 'create', ...resource.labels, ...volumeOptions, resource.volume]);
  return resource.volume;
}

export function applyDesired(node, row, sessionKey, imageId) {
  const resource = resources(node, row);
  let id = containerId(resource);
  if (row.desired === 'deleting') {
    if (id) docker(['container', 'rm', '--force', id]);
    if (assertOwned('volume', resource.volume, node, row)) docker(['volume', 'rm', resource.volume]);
    if (row.storage_project) configureDisk('delete', resource.volume, row);
    if (assertOwned('network', resource.network, node, row)) docker(['network', 'rm', resource.network]);
    return { status: 'deleted' };
  }
  if (row.parked) {
    if (id) {
      docker(['container', 'stop', '--timeout', '8', id]);
      docker(['container', 'rm', id]);
    }
    return { status: 'parked' };
  }
  if (!id && row.desired === 'running') {
    if (row.runtime === 'whatsapp' && !sessionKey) throw new Error('Kunci sesi instance tidak tersedia.');
    const image = imageId ?? docker(['image', 'inspect', runtimeImage(row.runtime), '--format', '{{.Id}}']);
    prepareSessionVolume(node, row);
    if (!assertOwned('network', resource.network, node, row)) {
      const bridge = 'zcb' + createHash('sha256').update(resource.network).digest('hex').slice(0, 12);
      docker(['network', 'create', '--ipv6=false', '--opt', `com.docker.network.bridge.name=${bridge}`, ...resource.labels, resource.network]);
    }
    const secretEnv = sessionKey ? { ...process.env, ZCLOUD_SESSION_KEY: sessionKey } : process.env;
    const envFlags = sessionKey ? ['--env', 'ZCLOUD_SESSION_KEY'] : [];
    id = docker([
      'container', 'create', '--name', resource.name, ...resource.labels,
      '--network', resource.network, '--restart', 'unless-stopped', '--init', '--read-only',
      '--tmpfs', '/tmp:rw,noexec,nosuid,nodev,size=16m,mode=1777',
      '--user', '1000:1000', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges',
      '--cpus', String(row.cpu_milli / 1000), '--memory', `${row.memory_mib}m`,
      '--memory-swap', `${row.memory_mib}m`, '--pids-limit', '96',
      '--log-driver', 'local', '--log-opt', 'max-size=5m', '--log-opt', 'max-file=2',
      '--mount', `type=volume,source=${resource.volume},target=/state`, ...envFlags, image,
    ], undefined, false, secretEnv);
  }
  const current = inspectContainer(id);
  if (row.desired === 'running' && ['created', 'exited'].includes(current.status)) {
    docker(['container', 'start', id]);
  } else if (row.desired === 'stopped' && ['running', 'restarting'].includes(current.status)) {
    docker(['container', 'stop', '--timeout', '8', id]);
  }
  return inspectContainer(id);
}

export function replaceRuntime(node, row, sessionKey, nextImage) {
  const resource = resources(node, row);
  const oldContainer = containerId(resource);
  if (row.parked || row.desired === 'deleting' || !oldContainer) return;
  const previousImage = docker(['container', 'inspect', oldContainer, '--format', '{{.Image}}']);
  if (previousImage === nextImage) return;
  docker(['container', 'stop', '--timeout', '8', oldContainer]);
  docker(['container', 'rm', oldContainer]);
  if (row.desired === 'stopped') return;

  try {
    const started = applyDesired(node, row, sessionKey, nextImage);
    const wait = new Int32Array(new SharedArrayBuffer(4));
    const deadline = Date.now() + 30_000;
    do {
      const observed = inspectContainer(started.id);
      if (observed.status === 'running' && observed.health === 'healthy') return;
      if (observed.status !== 'running' || observed.health === 'unhealthy') break;
      Atomics.wait(wait, 0, 0, 1000);
    } while (Date.now() < deadline);
    throw new Error('Image baru tidak sehat.');
  } catch (error) {
    const replacement = containerId(resource);
    if (replacement) {
      docker(['container', 'stop', '--timeout', '8', replacement]);
      docker(['container', 'rm', replacement]);
    }
    applyDesired(node, row, sessionKey, previousImage);
    throw error;
  }
}
