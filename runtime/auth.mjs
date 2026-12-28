import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { setImmediate } from 'node:timers/promises';
import { readFileSync, renameSync, rmSync } from 'node:fs';
import { BufferJSON, initAuthCreds, proto } from '@itsukichan/baileys';

const path = '/state/whatsapp-session.enc';
const algorithm = 'aes-256-gcm';
const key = Buffer.from(process.env.ZCLOUD_SESSION_KEY ?? '', 'base64');
delete process.env.ZCLOUD_SESSION_KEY;
if (key.length !== 32) throw new Error('Kunci penyimpanan sesi tidak tersedia.');

function read() {
  let contents;
  try { contents = readFileSync(path); }
  catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  if (contents.length < 29 || contents[0] !== 1) throw new Error('Format sesi WhatsApp tidak didukung.');
  const decipher = createDecipheriv(algorithm, key, contents.subarray(1, 13));
  decipher.setAuthTag(contents.subarray(13, 29));
  const plain = Buffer.concat([decipher.update(contents.subarray(29)), decipher.final()]);
  return JSON.parse(plain.toString(), BufferJSON.reviver);
}

export function removeAuth() {
  rmSync(path, { force: true });
  rmSync(`${path}.tmp`, { force: true });
}

// All sessions share the temporary path. A discarded writer must finish
// before a new pairing can publish its snapshot.
let writer = Promise.resolve();

export function authSession(restore = false) {
  const stored = restore ? read() : null;
  if (restore && !stored) return null;
  const data = stored ?? { creds: initAuthCreds(), keys: {} };
  let persistent = restore;

  let pending;
  let lastReport = 0;
  let bytesWritten = 0;
  let writes = 0;
  function save() {
    if (!persistent) return Promise.resolve();
    if (pending) return pending;
    pending = writer.then(async () => {
      await setImmediate();
      pending = undefined;
      await flush();
    });
    writer = pending.catch(() => {});
    return pending;
  }

  async function flush() {
    if (!persistent) return;
    const start = performance.now();
    const iv = randomBytes(12);
    const cipher = createCipheriv(algorithm, key, iv);
    const body = Buffer.concat([cipher.update(JSON.stringify(data, BufferJSON.replacer)), cipher.final()]);
    await writeFile(`${path}.tmp`, Buffer.concat([Buffer.from([1]), iv, cipher.getAuthTag(), body]), {
      mode: 0o600, flush: true,
    });
    // No await between the final check and the atomic rename.
    if (!persistent) return rmSync(`${path}.tmp`, { force: true });
    renameSync(`${path}.tmp`, path);
    const elapsed = Math.round(performance.now() - start);
    bytesWritten += body.length + 29;
    writes++;
    if (Date.now() - lastReport >= 60_000 && (elapsed >= 100 || body.length >= 1048576 || bytesWritten >= 16777216)) {
      console.warn('WhatsApp: beban penyimpanan sesi', { elapsedMs: elapsed, bytes: body.length + 29, writes, bytesWritten });
      lastReport = Date.now();
      writes = bytesWritten = 0;
    }
  }

  return {
    state: {
      creds: data.creds,
      keys: {
        async get(type, ids) {
          const group = data.keys[type];
          const entries = new Map();
          for (const id of ids) {
            let value = group?.[id];
            if (value != null && type === 'app-state-sync-key') value = proto.Message.AppStateSyncKeyData.fromObject(value);
            if (value != null) entries.set(id, value);
          }
          return Object.fromEntries(entries);
        },
        async set(updates) {
          for (const [type, records] of Object.entries(updates)) {
            const group = data.keys[type] ?? (data.keys[type] = Object.create(null));
            for (const [id, value] of Object.entries(records)) {
              if (value == null) delete group[id];
              else Object.defineProperty(group, id, { value, writable: true, enumerable: true, configurable: true });
            }
          }
          await save();
        },
      },
    },
    update(update) { Object.assign(data.creds, update); return save(); },
    persist() { persistent = true; return save(); },
    discard() { persistent = false; },
  };
}
