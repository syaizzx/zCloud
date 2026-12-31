// Offline recovery drill only. Accept only a synthetic session, never a real number.
import { EventEmitter } from 'node:events';
export { BufferJSON, initAuthCreds, proto, DisconnectReason } from './codec.mjs';
export const Browsers = { ubuntu: () => ['QA', 'Offline', '1'] };
export function makeWASocket({ auth }) {
  if (auth.creds.recoveryTest !== 'synthetic-only') throw new Error('Expected synthetic session');
  const ev = new EventEmitter();
  setImmediate(() => ev.emit('connection.update', { connection: 'open' }));
  return { ev, end() { ev.removeAllListeners(); } };
}
