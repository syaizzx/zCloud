import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { chmodSync, chownSync } from 'node:fs';

const run = promisify(execFile);
const cli = fileURLToPath(new URL('./cli.mjs', import.meta.url));
const socket = process.env.ZCLOUD_AGENT_SOCKET ?? '/var/lib/zcloud-agent/agent.sock';
const idPattern = /^[a-z0-9][a-z0-9-]{0,31}$/;
const identityPattern = /^[a-f0-9]{32}$/;
const actions = new Set(['allocation', 'status', 'stats', 'logs', 'start', 'stop', 'restart', 'pair', 'pairing', 'cancel-pairing', 'whatsapp-status', 'park', 'resume', 'purge']);

function requestArgs(input) {
  if (input.action === 'capacity') return ['node', 'status'];
  if (input.action === 'service-status') return ['node', 'service-status'];
  if (input.action === 'metrics') return ['node', 'metrics'];
  if (input.action === 'list') return ['instance', 'list'];
  if (['provision', 'upgrade'].includes(input.action)) {
    if (typeof input.engineId !== 'string' || !/^order-[a-f0-9]{26}$/.test(input.engineId) ||
        typeof input.identity !== 'string' || !identityPattern.test(input.identity) ||
        typeof input.plan !== 'string' || !idPattern.test(input.plan) ||
        !Number.isSafeInteger(input.cpu) || input.cpu < 1 || input.cpu > 99_999_999 ||
        !Number.isSafeInteger(input.memory) || input.memory < 16 || input.memory > 99_999_999 ||
        (input.storage !== undefined && (!Number.isSafeInteger(input.storage) || input.storage < 1 || input.storage > 99_999_999))) {
      throw new Error('invalid_request');
    }
    return ['instance', input.action === 'upgrade' ? 'upgrade' : 'create', input.engineId, '--plan', input.plan, '--runtime', 'whatsapp'];
  }
  if (!actions.has(input.action) || !idPattern.test(input.engineId ?? '') || !identityPattern.test(input.identity ?? '')) {
    throw new Error('invalid_request');
  }
  if (input.action === 'purge') return ['instance', 'delete', input.engineId, '--yes'];
  const args = ['instance', input.action, input.engineId];
  if (input.action === 'pair') {
    if (input.method === 'qr') args.push('--method', 'qr');
    else if (input.method === 'code' && /^\+?[1-9][0-9]{6,14}$/.test(input.phone ?? '')) {
      args.push('--method', 'code', '--phone', input.phone);
    } else throw new Error('invalid_request');
  }
  return args;
}

const server = createServer(async (request, response) => {
  const send = (status, value) => {
    response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    response.end(JSON.stringify(value));
  };
  if (request.method === 'GET' && request.url === '/healthz') return send(200, { status: 'ok' });
  if (request.method !== 'POST' || request.url !== '/instance') return send(404, { error: 'not_found' });

  let input;
  let args;
  try {
    let raw = '';
    request.setEncoding('utf8');
    for await (const chunk of request) {
      raw += chunk;
      if (raw.length > 2048) return send(413, { error: 'invalid_request' });
    }
    input = JSON.parse(raw);
    args = requestArgs(input);
  } catch {
    return send(400, { error: 'invalid_request' });
  }

  try {
    const { stdout } = await run(process.execPath, ['--disable-warning=ExperimentalWarning', cli, ...args], {
      timeout: 28_000, maxBuffer: input.action === 'service-status' ? 4 * 1024 ** 2 : 256 * 1024,
      env: { ...process.env, ZCLOUD_INSTANCE_IDENTITY: input.identity ?? '', ZCLOUD_RAW_PAIRING: '1',
        ZCLOUD_ORDER_CPU: String(input.cpu ?? ''), ZCLOUD_ORDER_MEMORY: String(input.memory ?? ''), ZCLOUD_ORDER_STORAGE: String(input.storage ?? 1024) },
    });
    if (input.action === 'logs') return send(200, { logs: stdout.trim() });
    send(200, JSON.parse(stdout));
  } catch (error) {
    const code = error?.stderr?.includes('tidak ditemukan') ? 'missing_instance' : 'engine_unavailable';
    if (['provision', 'resume', 'upgrade'].includes(input.action) && /Kapasitas (CPU\/RAM|disk) node tidak cukup/.test(error?.stderr)) {
      return send(409, { error: 'capacity' });
    }
    if (['provision', 'upgrade'].includes(input.action) && /Batas CPU\/RAM paket node berbeda|Paket [a-z0-9-]+ tidak ditemukan/.test(error?.stderr ?? '')) {
      return send(422, { error: 'plan_mismatch' });
    }
    send(code === 'missing_instance' ? 404 : 503, { error: code });
  }
});

server.on('error', error => { console.error(`zCloud agent: ${error.message}`); process.exitCode = 1; });
server.listen(socket, () => {
  const group = process.env.ZCLOUD_AGENT_GROUP;
  chmodSync(socket, group ? 0o660 : 0o600);
  if (group) chownSync(socket, process.getuid(), Number(group));
  console.log(`zCloud agent siap di ${socket}`);
});
for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => server.close());
