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

export const runtimeImage = runtime => `zcloud-${runtime}:local`;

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

export function applyDesired(node, row, sessionKey, imageId) {
  const resource = resources(node, row);
  let id = containerId(resource);
  if (row.desired === 'deleting') {
    if (id) docker(['container', 'rm', '--force', id]);
    if (assertOwned('volume', resource.volume, node, row)) docker(['volume', 'rm', resource.volume]);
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
    if (!assertOwned('volume', resource.volume, node, row)) {
      docker(['volume', 'create', ...resource.labels, resource.volume]);
    }
    if (!assertOwned('network', resource.network, node, row)) {
      docker(['network', 'create', ...resource.labels, resource.network]);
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
