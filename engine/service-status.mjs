import { docker, requireNodeEngine, resources } from './docker.mjs';

// The existing WhatsApp healthcheck reports only public connection state.
// Select the last successful sample, never return raw health output to the API.
const format = '{{.Id}} {{.State.Status}} {{if index .State "Health"}}{{.State.Health.Status}} ' +
  '{{$last := ""}}{{range .State.Health.Log}}{{$last = .Output}}{{end}}{{json $last}}{{else}}none ""{{end}}';
const states = new Set(['connected', 'disconnected', 'logged_out', 'pairing', 'unpaired']);

function parseState(output) {
  try {
    const { state } = JSON.parse(JSON.parse(output));
    return states.has(state) ? state : null;
  } catch { return null; }
}

export function serviceStatus(node, rows, run = docker) {
  if (run === docker) requireNodeEngine(node);
  const listing = run(['container', 'ls', '--all', '--no-trunc', '--filter', 'label=io.zcloud.node=' + node.scope,
    '--format', '{{.ID}} {{.Names}} {{.Label "io.zcloud.instance"}}']);
  const ids = new Map();
  for (const line of listing.split('\n').filter(Boolean)) {
    const [id, name, instance] = line.split(' ');
    if (!/^[a-f0-9]{64}$/.test(id) || !instance || ids.has(instance)) throw new Error('Invalid node inventory');
    ids.set(instance, { id, name });
  }
  const statuses = [];
  const pending = new Map();
  for (const row of rows) {
    const item = ids.get(row.id);
    const result = { identity: row.identity, desired: row.parked ? 'stopped' : row.desired,
      container: item ? 'unknown' : 'missing', health: null, state: null };
    statuses.push(result);
    if (item && item.name === resources(node, row).name && result.desired === 'running') pending.set(item.id, result);
  }
  const targets = [...pending.keys()];
  for (let offset = 0; offset < targets.length; offset += 100) {
    const output = run(['container', 'inspect', '--format', format, ...targets.slice(offset, offset + 100)]);
    for (const line of output.split('\n')) {
      const match = /^(\w+) (\w+) (\w+) (.*)$/.exec(line);
      if (!match) continue;
      const [, id, status, health, raw] = match;
      const result = pending.get(id);
      if (!result) continue;
      result.container = status;
      result.health = health === 'none' ? null : health;
      if (status === 'running' && health === 'healthy') result.state = parseState(raw);
    }
  }
  return { node: node.scope, statuses };
}
