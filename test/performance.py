"""Bounded load on the disposable Linux Docker stack in backup-worker.sh."""
import concurrent.futures
import hashlib
import http.client
import ipaddress
import json
import math
from pathlib import Path
import re
import secrets
import shutil
import subprocess
import sys
import time
import traceback
from collections import defaultdict


def require(ok, reason):
    if not ok:
        raise RuntimeError(reason)


def emit(event, **data):
    print(json.dumps(dict(event=event, utc=time.strftime('%FT%TZ', time.gmtime()), **data)), flush=True)


def docker(*args, stdin=None):
    return subprocess.run(['docker', *args], input=stdin, text=True, capture_output=True,
                          timeout=25, check=True).stdout.strip()


def host_cpu():
    ticks = list(map(int, Path('/proc/stat').read_text().splitlines()[0].split()[1:9]))
    return sum(ticks), sum(ticks[3:5])


class Guard:
    def __init__(self):
        self.prev = host_cpu()
        self.last = time.monotonic()
        self.high = 0
        self.busy = 0
        self.check()

    def check(self):
        mem = int(re.search(r'MemAvailable:\s+(\d+)', Path('/proc/meminfo').read_text())[1]) // 1024
        disk = min(shutil.disk_usage(p).free for p in ('.', '/var/lib/docker')) >> 20
        require(mem >= 2048, 'RAM below 2 GiB')
        require(disk >= 10240, 'disk below 10 GiB')
        now = time.monotonic()
        if now - self.last >= 4:
            total, idle = host_cpu()
            self.busy = round(100 * (1 - (idle - self.prev[1]) / max(1, total - self.prev[0])), 1)
            self.high = self.high + now - self.last if self.busy >= 85 else 0
            self.prev, self.last = (total, idle), now
            require(self.high < 20, 'sustained CPU load')
        return dict(host_cpu_pct=self.busy, free_ram_mib=mem, free_disk_mib=disk)


def summary(values):
    ordered = sorted(values)
    return dict(n=len(values), p50_ms=ordered[(len(values)-1)//2],
                p95_ms=ordered[math.ceil(.95 * len(values))-1], max_ms=ordered[-1])


class Stack:
    def __init__(self, project, scope):
        require(re.fullmatch('zcworker[a-f0-9]{20}', project) and re.fullmatch('[a-f0-9]{32}', scope),
                'invalid QA identity')
        self.guard = Guard()
        self.scope = scope
        self.services = {}
        for name in ('postgres', 'agent', 'web', 'api', 'proxy'):
            cid = docker('ps', '-q', '--filter', 'label=com.docker.compose.project=' + project,
                         '--filter', 'label=com.docker.compose.service=' + name)
            require(re.fullmatch('[a-f0-9]{12}', cid), 'missing QA ' + name)
            self.services[name] = cid
        network = project + '_default'
        require(docker('network', 'inspect', '-f', '{{.Internal}}', network) == 'true', 'external network')
        addr = docker('inspect', '-f', '{{(index .NetworkSettings.Networks "' + network +
                      '").IPAddress}}', self.services['proxy'])
        require(ipaddress.IPv4Address(addr).is_private, 'unexpected proxy address')
        self.addr = addr
        self.cookies = [secrets.token_urlsafe(32) for _ in range(3)]
        self.prev = {}
        self.started = time.monotonic()

    def sql(self, query):
        return docker('exec', '-i', self.services['postgres'], 'psql', '-XqAt', '-v', 'ON_ERROR_STOP=1',
                      '-U', 'qa', '-d', 'qa', stdin=query)

    def seed(self):
        require(self.sql('SELECT count(*) FROM users') == '0', 'QA database must be empty')
        queries = ['BEGIN;']
        for i, cookie in enumerate(self.cookies):
            digest = hashlib.sha256(cookie.encode()).hexdigest()
            queries.append(f"""
INSERT INTO users (id,name,email,"passwordHash","emailVerifiedAt","updatedAt")
  VALUES ('u{i}','QA','u{i}@example.test','disabled',now(),now());
INSERT INTO sessions (id,"userId","tokenHash","expiresAt")
  VALUES ('s{i}','u{i}','{digest}',now()+interval '26 hours');
INSERT INTO orders (id,"userId","planId",status,"amountIDR","idempotencyKey","updatedAt")
  SELECT 'o{i}','u{i}',id,'PAID',45000,'qa{i}',now() FROM plans WHERE slug='starter';
INSERT INTO invoices (id,number,"userId","orderId","amountIDR",status,"dueAt","paidAt","updatedAt")
  VALUES ('i{i}','QA{i}','u{i}','o{i}',45000,'PAID',now(),now(),now());
INSERT INTO payments (id,"invoiceId",provider,"externalId","amountIDR",status,"paidAt","updatedAt")
  VALUES ('p{i}','i{i}','manual','qa{i}',45000,'SETTLED',now(),now());""")
        self.sql(''.join(queries) + 'COMMIT;')

    def request(self, path, user=0):
        conn = http.client.HTTPConnection(self.addr, 80, timeout=5)
        start = time.monotonic()
        try:
            headers = {'Cookie': 'zcloud_session=' + self.cookies[user]} if path.startswith('/api/') else {}
            conn.request('GET', path, headers=headers)
            response = conn.getresponse()
            body = response.read()
            ms = round(1000 * (time.monotonic() - start), 2)
            require(response.status == 200, f'{path} HTTP {response.status}')
            if path == '/':
                require(b'zCloud' in body, 'web content')
            else:
                result = json.loads(body)
                if path == '/api/instances':
                    require(len(result['instances']) == 1 and result['instances'][0]['available']
                            and result['user']['id'] == f'u{user}', 'instance mismatch')
                elif path == '/api/billing/overview':
                    require(len(result['invoices']) == 1 and result['invoices'][0]['status'] == 'PAID'
                            and result['invoices'][0]['number'] == f'QA{user}', 'invoice mismatch')
                elif path == '/api/billing/availability':
                    require(result['runtimeReady'] and result['free']['cpuMilli'] == 500, 'stock mismatch')
                elif path == '/api/plans':
                    require(result['source'] == 'postgres' and len(result['plans']) == 4, 'plans fallback')
                else:
                    require(result['status'] == 'ok', 'readiness')
            return ms
        finally:
            conn.close()

    def sample(self, phase, steady=False):
        stats = self.guard.check()
        bots = sorted(docker('ps', '-aq', '--filter', 'label=io.zcloud.node=' + self.scope).split())
        services = dict(self.services)
        services.update({f'bot{i}': cid for i, cid in enumerate(bots)})
        require(len(bots) <= 3 and (not steady or len(bots) == 3), 'bot count')
        info = docker('inspect', '-f', '{{.State.Pid}} {{.RestartCount}} {{.State.OOMKilled}} '
                      '{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}} '
                      '{{.State.Status}} {{.ID}} {{.HostConfig.LogConfig.Type}}',
                      *services.values()).splitlines()
        now = time.monotonic()
        rss, cpu, logs = {}, {}, 0
        for name, line in zip(services, info, strict=True):
            pid, restarts, oom, health, state, cid, driver = line.split()
            if phase == 'provision' and name.startswith('bot') and state == 'created':
                continue
            require(pid != '0' and restarts == '0' and oom == 'false', 'process failure ' + name)
            if steady and name.startswith('bot'):
                require(health == 'healthy', 'bot unhealthy')
            group = Path('/sys/fs/cgroup') / Path('/proc', pid, 'cgroup').read_text().strip().split('::')[1].lstrip('/')
            usage = int((group / 'cpu.stat').read_text().split()[1])
            if name in self.prev and self.prev[name][0] == pid:
                _, previous, then = self.prev[name]
                cpu[name] = round((usage - previous) / (now - then) / 10000, 2)
            self.prev[name] = (pid, usage, now)
            rss[name] = round(int((group / 'memory.current').read_text()) / 1048576, 2)
            # Docker's local driver may leave LogPath empty. Count only this QA container's logs.
            folder = Path('/var/lib/docker/containers', cid)
            require(folder.is_dir() and driver in ('local', 'json-file'), 'unsupported Docker log layout')
            pattern = 'local-logs/container.log*' if driver == 'local' else cid + '-json.log*'
            logs += sum(p.stat().st_size for p in folder.glob(pattern))
        row = self.sql("""
SELECT (SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid()),
       pg_database_size(current_database()),
       (SELECT count(*) FROM invoices WHERE status='PAID' AND "subscriptionId" IS NULL),
       (SELECT count(*) FROM subscriptions WHERE status='ACTIVE'),
       (SELECT count(*) FROM managed_instances),
       (SELECT coalesce(max("provisioningAttempts"),0) FROM invoices);
""")
        connections, size, queue, active, instances, attempts = map(int, row.split('|'))
        emit('sample', phase=phase, elapsed_s=round(now-self.started, 1), **stats,
             cpu_pct=cpu, memory_mib=rss, log_bytes=logs, pg_bytes=size, connections=connections,
             queue=queue, active=active, instances=instances, attempts=attempts)
        require(connections < 60 and attempts < 10, 'database or retry guard')
        if steady:
            require((queue, active, instances) == (0, 3, 3), 'provisioning drift')
        return active

    def ready(self):
        start = time.monotonic()
        while True:
            try:
                self.request('/readyz')
                return time.monotonic() - start
            except (OSError, http.client.HTTPException, RuntimeError):
                if time.monotonic() - start > 45:
                    raise
                time.sleep(1)


ROUTES = ['/api/instances', '/api/billing/overview', '/api/billing/availability', '/api/plans', '/']


def exercise(stack, phase, clients, rounds, period):
    start = time.monotonic()
    results = defaultdict(list)
    samples = 0
    with concurrent.futures.ThreadPoolExecutor(max_workers=clients) as pool:
        for i in range(rounds):
            stack.guard.check()
            pending = []
            for j in range(clients):
                path = ROUTES[(i+j) % len(ROUTES)]
                pending.append((path, pool.submit(stack.request, path, (i+j) % 3)))
            for path, task in pending:
                results[path].append(task.result())
            if (i+1) % (12 if phase == 'soak' else 10) == 0:
                stack.request('/readyz')
                stack.sample(phase, steady=True)
                samples += 1
            delay = start + (i+1)*period - time.monotonic()
            if delay > 0:
                time.sleep(delay)
            else:
                # Never issue a burst to catch up after a slow response.
                start -= delay
    api = [ms for path, values in results.items() if path.startswith('/api/') for ms in values]
    emit('latency', phase=phase, clients=clients, samples=samples, api=summary(api),
         routes={path: summary(values) for path, values in results.items()})
    require(summary(api)['p95_ms'] < 2000, 'API p95 guard')


def main(project, scope, mode):
    require(mode in ('--performance', '--soak'), 'invalid mode')
    stack = Stack(project, scope)
    stack.ready()
    stack.request('/')
    stack.sample('idle')
    for _ in range(3):
        time.sleep(5)
        stack.guard.check()
    stack.sample('idle')
    stack.seed()
    start = time.monotonic()
    while stack.sample('provision') != 3:
        require(time.monotonic() - start < 120, 'queue stalled')
        time.sleep(4)
    emit('provisioned', seconds=round(time.monotonic()-start, 2))
    for clients in (1, 2, 4):
        exercise(stack, 'ramp'+str(clients), clients, 30, 1)
    restart = time.monotonic()
    docker('restart', '-t', '10', stack.services['api'])
    stack.ready()
    for i in range(3):
        stack.request('/api/instances', i)
    stack.sample('recovered', steady=True)
    emit('recovered', seconds=round(time.monotonic()-restart, 2))
    if mode == '--soak':
        start = time.monotonic()
        emit('soak_start', hours=24)
        for hour in range(24):
            exercise(stack, 'soak', 1, 720, 5)
            emit('hour', completed=hour+1, elapsed_s=round(time.monotonic()-start, 1))
        require(time.monotonic()-start >= 86400, 'incomplete soak')
    emit('pass', mode=mode)


if __name__ == '__main__':
    try:
        if sys.argv[1:] == ['--preflight']:
            emit('preflight', **Guard().check())
        else:
            main(*sys.argv[1:])
    except Exception as exc:
        emit('fail', reason=str(exc) if isinstance(exc, RuntimeError) else type(exc).__name__,
             line=next(frame.lineno for frame in reversed(traceback.extract_tb(exc.__traceback__))
                       if frame.filename == __file__))
        sys.exit(1)
