// Run only inside a candidate runtime with no network, secrets or customer volumes.
import { BufferJSON, initAuthCreds, proto, Browsers, DisconnectReason, makeWASocket } from '../bot/baileys.mjs';
import { onMessage } from '../bot/index.mjs';

const functions = [onMessage, makeWASocket, initAuthCreds, BufferJSON?.replacer, BufferJSON?.reviver,
  proto?.Message?.AppStateSyncKeyData?.fromObject, Browsers?.ubuntu];
if (functions.some(fn => typeof fn !== 'function') ||
    !Number.isInteger(DisconnectReason?.loggedOut) || !Number.isInteger(DisconnectReason?.restartRequired)) {
  throw new Error('Adapter WhatsApp atau handler bot tidak kompatibel.');
}
console.log('zcloud-adapter-ok');
