import { randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export function openStore(directory) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(join(directory, 'node.sqlite'));
  db.exec(`
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 75000;
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS node (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      scope TEXT NOT NULL,
      engine_id TEXT NOT NULL,
      name TEXT NOT NULL,
      cpu_milli INTEGER NOT NULL,
      memory_mib INTEGER NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS plans (
      id TEXT PRIMARY KEY,
      cpu_milli INTEGER NOT NULL,
      memory_mib INTEGER NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS instances (
      id TEXT PRIMARY KEY,
      plan_id TEXT NOT NULL REFERENCES plans (id),
      cpu_milli INTEGER NOT NULL,
      memory_mib INTEGER NOT NULL,
      runtime TEXT NOT NULL CHECK (runtime IN ('whatsapp', 'smoke')),
      desired TEXT NOT NULL CHECK (desired IN ('running', 'stopped', 'deleting')),
      identity TEXT,
      storage_mib INTEGER NOT NULL DEFAULT 1024,
      storage_project INTEGER,
      parked INTEGER NOT NULL DEFAULT 0 CHECK (parked IN (0, 1))
    ) STRICT;
    CREATE TABLE IF NOT EXISTS storage_projects (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      instance_id TEXT NOT NULL UNIQUE REFERENCES instances(id) ON DELETE CASCADE
    ) STRICT;
    CREATE TABLE IF NOT EXISTS session_keys (
      instance_id TEXT PRIMARY KEY REFERENCES instances(id) ON DELETE CASCADE,
      secret TEXT NOT NULL
    ) STRICT;
  `);
  atomic(db, () => {
    const columns = new Set(db.prepare('PRAGMA table_info(instances)').all().map(column => column.name));
    if (!columns.has('storage_mib')) db.exec('ALTER TABLE instances ADD COLUMN storage_mib INTEGER NOT NULL DEFAULT 1024');
    if (!columns.has('storage_project')) db.exec('ALTER TABLE instances ADD COLUMN storage_project INTEGER');
    if (!columns.has('parked')) db.exec('ALTER TABLE instances ADD COLUMN parked INTEGER NOT NULL DEFAULT 0 CHECK (parked IN (0, 1))');
    if (!columns.has('identity')) {
      db.exec('ALTER TABLE instances ADD COLUMN identity TEXT');
    }
    db.exec("UPDATE instances SET identity = lower(hex(randomblob(16))) WHERE identity IS NULL");
  });
  return db;
}

export function atomic(db, operation) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = operation();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function getNode(db) {
  const node = db.prepare('SELECT * FROM node WHERE id = 1').get();
  if (!node) throw new Error('Daftarkan node lokal terlebih dahulu dengan node set.');
  return node;
}

export const allocation = db => db.prepare(`
  SELECT coalesce(sum(cpu_milli), 0) AS cpu_milli,
         coalesce(sum(memory_mib), 0) AS memory_mib,
         count(*) AS instances
  FROM instances WHERE parked = 0
`).get();

export function saveNode(db, name, cpu, memory, physical) {
  if (cpu > physical.cpu_milli || memory > physical.memory_mib) {
    throw new Error('Kapasitas node melebihi kapasitas yang dilaporkan Docker.');
  }
  return atomic(db, () => {
    const current = db.prepare('SELECT engine_id FROM node WHERE id = 1').get();
    if (current && current.engine_id !== physical.engine_id) throw new Error('Database node ini terdaftar pada Docker Engine lain.');
    const used = allocation(db);
    if (cpu < used.cpu_milli || memory < used.memory_mib) {
      throw new Error('Kapasitas baru lebih kecil dari alokasi instance aktif.');
    }
    db.prepare(`
      INSERT INTO node VALUES (1, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET name = excluded.name,
        cpu_milli = excluded.cpu_milli, memory_mib = excluded.memory_mib
    `).run(randomUUID().replaceAll('-', ''), physical.engine_id, name, cpu, memory);
    return getNode(db);
  });
}

export function savePlan(db, id, cpu, memory) {
  db.prepare(`
    INSERT INTO plans VALUES (?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET cpu_milli = excluded.cpu_milli, memory_mib = excluded.memory_mib
  `).run(id, cpu, memory);
  return db.prepare('SELECT * FROM plans WHERE id = ?').get(id);
}

export function getInstance(db, id, expectedIdentity) {
  const row = db.prepare('SELECT * FROM instances WHERE id = ?').get(id);
  if (!row || (expectedIdentity && row.identity !== expectedIdentity)) throw new Error(`Instance ${id} tidak ditemukan.`);
  return row;
}

// Parked instances retain their files until permanent removal.
export function storageCapacity(db) {
  if (!process.env.ZCLOUD_XFS_STORAGE_DIR) return;
  const budget = Number(process.env.ZCLOUD_STORAGE_BUDGET_MIB);
  if (!Number.isSafeInteger(budget) || budget < 1) throw new Error('Anggaran disk belum valid. Jalankan installer.');
  const { allocated, legacy } = db.prepare(`
    SELECT coalesce(sum(storage_mib) FILTER (WHERE storage_project IS NOT NULL), 0) AS allocated,
           count(*) FILTER (WHERE storage_project IS NULL) AS legacy FROM instances
  `).get();
  return { budget, allocated, available: Math.max(0, budget - allocated), legacy };
}

function requireStorage(db, amount) {
  const disk = storageCapacity(db);
  if (!disk || amount > disk.available) throw new Error('Kapasitas disk node tidak cukup untuk paket ini.');
}

function requireCapacity(db, node, cpu, memory) {
  const used = allocation(db);
  if (used.cpu_milli + cpu > node.cpu_milli || used.memory_mib + memory > node.memory_mib) {
    throw new Error('Kapasitas CPU/RAM node tidak cukup untuk paket ini.');
  }
}

export function setParked(db, row, parked) {
  if (row.desired === 'deleting') throw new Error('Instance sedang dihapus.');
  if (!parked && row.parked) requireCapacity(db, getNode(db), row.cpu_milli, row.memory_mib);
  db.prepare('UPDATE instances SET parked = ? WHERE id = ?').run(Number(parked), row.id);
}

export function reserve(db, id, planId, runtime, expected) {
  return atomic(db, () => {
    const node = getNode(db);
    const existing = db.prepare('SELECT * FROM instances WHERE id = ?').get(id);
    if (existing) {
      if ((expected && (existing.identity !== expected.identity || existing.cpu_milli !== expected.cpu || existing.memory_mib !== expected.memory)) || existing.parked || existing.plan_id !== planId || existing.runtime !== runtime || existing.desired === 'deleting') {
        throw new Error('ID instance sudah dipakai oleh konfigurasi lain atau sedang dihapus.');
      }
      return existing;
    }
    const plan = db.prepare('SELECT * FROM plans WHERE id = ?').get(planId);
    if (!plan) throw new Error(`Paket ${planId} tidak ditemukan.`);
    if (expected && (plan.cpu_milli !== expected.cpu || plan.memory_mib !== expected.memory)) {
      throw new Error('Batas CPU/RAM paket node berbeda dari pesanan.');
    }
    requireCapacity(db, node, plan.cpu_milli, plan.memory_mib);
    db.prepare("INSERT INTO instances (id, plan_id, cpu_milli, memory_mib, runtime, desired, identity) VALUES (?, ?, ?, ?, ?, 'running', ?)")
      .run(id, planId, plan.cpu_milli, plan.memory_mib, runtime, expected?.identity ?? randomUUID().replaceAll('-', ''));
    const storageMiB = expected?.storage ?? 1024;
    if (process.env.ZCLOUD_XFS_STORAGE_DIR) {
      requireStorage(db, storageMiB);
      const project = db.prepare('INSERT INTO storage_projects (instance_id) VALUES (?)').run(id).lastInsertRowid;
      db.prepare('UPDATE instances SET storage_project = ?, storage_mib = ? WHERE id = ?').run(project, storageMiB, id);
    } else {
      db.prepare('UPDATE instances SET storage_mib = ? WHERE id = ?').run(storageMiB, id);
    }
    if (runtime === 'whatsapp') {
      db.prepare('INSERT INTO session_keys VALUES (?, ?)').run(id, randomBytes(32).toString('base64'));
    }
    return getInstance(db, id);
  });
}

export function setDesired(db, id, desired, expectedIdentity) {
  return atomic(db, () => {
    const row = getInstance(db, id, expectedIdentity);
    if (row.parked && desired === 'running') throw new Error('Langganan instance belum aktif.');
    if (row.desired === 'deleting' && desired !== 'deleting') {
      throw new Error('Instance sedang dihapus.');
    }
    db.prepare('UPDATE instances SET desired = ? WHERE id = ?').run(desired, id);
  });
}

// Reserve the larger allocation before touching Docker. A retry after a timeout
// can safely reapply the same limits to the same instance.
export function upgradePlan(db, id, planId, expected) {
  return atomic(db, () => {
    const row = getInstance(db, id, expected.identity);
    const plan = db.prepare('SELECT * FROM plans WHERE id = ?').get(planId);
    if (!plan || plan.cpu_milli !== expected.cpu || plan.memory_mib !== expected.memory ||
        row.cpu_milli > expected.cpu || row.memory_mib > expected.memory || row.storage_mib > expected.storage) {
      throw new Error('Batas CPU/RAM paket node berbeda dari pesanan.');
    }
    if (row.desired === 'deleting') throw new Error('Instance sedang dihapus.');
    if (row.storage_project) requireStorage(db, expected.storage - row.storage_mib);
    requireCapacity(db, getNode(db), expected.cpu - (row.parked ? 0 : row.cpu_milli),
      expected.memory - (row.parked ? 0 : row.memory_mib));
    db.prepare('UPDATE instances SET plan_id=?, cpu_milli=?, memory_mib=?, storage_mib=?, parked=0 WHERE id=?')
      .run(planId, expected.cpu, expected.memory, expected.storage, id);
    return getInstance(db, id, expected.identity);
  });
}
