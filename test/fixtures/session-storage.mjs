// Run only in a disposable runtime container with a fresh tmpfs on /state.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import fs from 'node:fs/promises';

assert.equal(process.env.ZCLOUD_QA_TMPFS, 'yes');
const path = '/state/whatsapp-session.enc';
assert.ok(!existsSync(path));
const { writeFile } = fs;
let writes = 0;
fs.writeFile = async (...args) => { writes++; return writeFile(...args); };
syncBuiltinESMExports();
process.env.ZCLOUD_SESSION_KEY = randomBytes(32).toString('base64');
const { authSession, removeAuth } = await import('../../runtime/auth.mjs');
const session = authSession();
await session.persist();
await Promise.all(Array.from({ length: 100 }, (_, i) => session.state.keys.set({
  session: { [i]: Buffer.from('synthetic-' + i) },
})));
assert.equal(writes, 2);
assert.ok(!readFileSync(path).includes('synthetic'));
const restored = authSession(true);
const data = await restored.state.keys.get('session', ['0', '99']);
assert.equal(data[99].toString(), 'synthetic-99');
assert.equal(data[0].toString(), 'synthetic-0');
const warnings = [];
const warn = console.warn;
console.warn = (...args) => warnings.push(args);
try {
  await restored.state.keys.set({ session: { large: Buffer.alloc(1100000, 42) } });
  await restored.update({ registered: true });
} finally {
  console.warn = warn;
}
assert.equal(warnings.length, 1);
assert.deepEqual(Object.keys(warnings[0][1]).sort(), ['bytes', 'bytesWritten', 'elapsedMs', 'writes']);
assert.ok(warnings[0][1].bytes > 1048576);
const saving = restored.update({ registered: true });
restored.discard();
removeAuth();
await saving;
assert.equal(authSession(true), null);
console.log('PASS: 100 concurrent updates, encrypted restore and discard');
