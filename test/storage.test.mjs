import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openStore, reserve, saveNode, savePlan, setParked, storageCapacity, upgradePlan } from '../engine/store.mjs';

test('disk reservations include parked volumes and roll back failed creates and upgrades', t => {
  const root = mkdtempSync(join(tmpdir(), 'zc-storage-'));
  const db = openStore(root);
  t.after(() => { db.close(); rmSync(root, { recursive: true }); });
  saveNode(db, 'test', 2000, 4096, { engine_id: 'fixture', cpu_milli: 2000, memory_mib: 4096 });
  savePlan(db, 'starter', 500, 512);
  savePlan(db, 'medium', 1000, 1024);
  t.mock.property(process, 'env', { ...process.env, ZCLOUD_XFS_STORAGE_DIR: '', ZCLOUD_STORAGE_BUDGET_MIB: '1536' });
  reserve(db, 'legacy', 'starter', 'whatsapp');
  process.env.ZCLOUD_XFS_STORAGE_DIR = root;
  const row = reserve(db, 'bot', 'starter', 'whatsapp');
  setParked(db, row, true);
  assert.deepEqual(storageCapacity(db), { allocated: 1024, available: 512, budget: 1536, legacy: 1 });
  assert.throws(() => reserve(db, 'other', 'starter', 'whatsapp'), /Kapasitas disk/);
  assert.equal(db.prepare('SELECT count(*) AS n FROM instances').get().n, 2);
  const spec = { identity: row.identity, cpu: 1000, memory: 1024, storage: 2048 };
  assert.throws(() => upgradePlan(db, 'bot', 'medium', spec), /Kapasitas disk/);
  upgradePlan(db, 'bot', 'medium', { ...spec, storage: 1536 });
  assert.equal(storageCapacity(db).available, 0);
});
