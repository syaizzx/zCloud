import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { whatsappReady } from '../engine/docker.mjs';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { allocation, atomic, getInstance, openStore, reserve, saveNode, savePlan, setDesired, setParked, upgradePlan } from '../engine/store.mjs';

test('only the validated runtime image can enable sales', t => {
  t.mock.property(process, 'env', { ...process.env, ZCLOUD_WHATSAPP_IMAGE_ID: '' });
  assert.equal(whatsappReady(() => 'old-image'), false);
  const image = 'sha256:' + 'a'.repeat(64);
  process.env.ZCLOUD_WHATSAPP_IMAGE_ID = image;
  assert.equal(whatsappReady(() => { throw new Error('missing'); }), false);
  assert.equal(whatsappReady(() => 'sha256:' + 'b'.repeat(64)), false);
  assert.equal(whatsappReady(args => {
    assert.equal(args[2], image);
    return image;
  }), true);
});

test('archiving frees resources and keeps the original instance and session key', () => {
  const directory = mkdtempSync(join(tmpdir(), 'zcloud-engine-test-'));
  const db = openStore(directory);
  try {
    saveNode(db, 'node', 500, 512, { engine_id: 'fixture', cpu_milli: 500, memory_mib: 512 });
    savePlan(db, 'starter', 500, 512);
    const first = reserve(db, 'first', 'starter', 'whatsapp');
    const session = () => db.prepare('SELECT secret FROM session_keys WHERE instance_id = ?').get('first').secret;
    const secret = session();
    setDesired(db, first.id, 'stopped');
    assert.equal(allocation(db).instances, 1);
    setDesired(db, first.id, 'running');
    atomic(db, () => setParked(db, first, true));
    assert.equal(allocation(db).cpu_milli, 0);
    assert.equal(allocation(db).memory_mib, 0);
    assert.throws(() => setDesired(db, first.id, 'running'), /belum aktif/);
    reserve(db, 'second', 'starter', 'whatsapp');
    assert.throws(() => atomic(db, () => setParked(db, getInstance(db, first.id), false)), /Kapasitas/);
    assert.equal(getInstance(db, first.id).parked, 1);
    db.prepare('DELETE FROM instances WHERE id = ?').run('second');
    atomic(db, () => setParked(db, getInstance(db, first.id), false));
    assert.equal(getInstance(db, first.id).identity, first.identity);
    assert.equal(session(), secret);
    assert.equal(allocation(db).memory_mib, 512);

    const cli = fileURLToPath(new URL('../engine/cli.mjs', import.meta.url));
    const snapshot = execFileSync(process.execPath, [cli, 'node', 'backup'], {
      env: { ...process.env, ZCLOUD_STATE_DIR: directory, NODE_NO_WARNINGS: '1' },
    });
    const snapshotPath = join(directory, 'snapshot.sqlite');
    writeFileSync(snapshotPath, snapshot);
    const restored = new DatabaseSync(snapshotPath, { readOnly: true });
    try {
      assert.equal(restored.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
      assert.equal(restored.prepare("SELECT secret FROM session_keys WHERE instance_id = 'first'").get().secret, secret);
    } finally { restored.close(); }
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('SQLite databases from older installs retain instance identities and allocations', () => {
  const directory = mkdtempSync(join(tmpdir(), 'zcloud-engine-migration-'));
  try {
    const old = new DatabaseSync(join(directory, 'node.sqlite'));
    try {
      old.exec(`
        CREATE TABLE instances (id TEXT PRIMARY KEY, plan_id TEXT, cpu_milli INTEGER, memory_mib INTEGER,
          runtime TEXT, desired TEXT, identity TEXT) STRICT;
        INSERT INTO instances VALUES ('old', 'starter', 500, 512, 'whatsapp', 'stopped', 'old-identity');
      `);
    } finally { old.close(); }

    const db = openStore(directory);
    try {
      const row = getInstance(db, 'old');
      assert.equal(row.parked, 0);
      assert.equal(row.identity, 'old-identity');
      assert.equal(allocation(db).memory_mib, 512);
    } finally { db.close(); }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('upgrade reserves only the delta and preserves identity and session across retries', () => {
  const directory = mkdtempSync(join(tmpdir(), 'zcloud-upgrade-'));
  const db = openStore(directory);
  try {
    saveNode(db, 'node', 1000, 1024, { engine_id: 'fixture', cpu_milli: 1000, memory_mib: 1024 });
    savePlan(db, 'starter', 500, 512);
    savePlan(db, 'medium', 1000, 1024);
    const first = reserve(db, 'first', 'starter', 'whatsapp');
    const session = () => db.prepare('SELECT secret FROM session_keys WHERE instance_id = ?').get('first').secret;
    const secret = session();
    const second = reserve(db, 'second', 'starter', 'whatsapp');
    const upgrade = () => upgradePlan(db, first.id, 'medium', { identity: first.identity, cpu: 1000, memory: 1024, storage: 2048 });
    assert.throws(upgrade, /Kapasitas/);
    assert.equal(getInstance(db, first.id).plan_id, 'starter');
    atomic(db, () => setParked(db, second, true));
    assert.equal(upgrade().storage_mib, 2048);
    assert.equal(upgrade().identity, first.identity);
    assert.equal(session(), secret);
    assert.equal(allocation(db).cpu_milli, 1000);
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
