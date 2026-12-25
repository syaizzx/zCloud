import { createServer } from 'node:net';
import { rmSync } from 'node:fs';
import { Browsers, DisconnectReason, makeWASocket } from '@whiskeysockets/baileys';
import { authSession, removeAuth } from './auth.mjs';

const controlPath = '/tmp/zcloud-control.sock';
const logger = { level: 'silent', child: () => logger };
for (const method of ['trace', 'debug', 'info', 'warn', 'error', 'fatal']) logger[method] = () => {};
const qrTtl = 30_000;
const startup = authSession(true);
let state = startup ? 'disconnected' : 'unpaired';
let connection, attempt, reconnectTimer, attemptTimer, lastDisconnectCode;
let retries = 0;

function transition(next) {
  if (next !== state) console.log(`WhatsApp: ${next}`);
  state = next;
}

function closeConnection() {
  const previous = connection;
  connection = undefined;
  previous?.socket.end();
}

function clearAttempt(cancelConnection = true) {
  clearTimeout(attemptTimer);
  clearTimeout(reconnectTimer);
  if (attempt) {
    if (cancelConnection) {
      attempt.auth.discard();
      closeConnection();
    }
    attempt.credential = undefined;
    attempt.phone = undefined;
  }
  attempt = undefined;
}

function status(includeCredential = false) {
  if (!attempt) return { state, ...(lastDisconnectCode ? { lastDisconnectCode } : {}) };
  const valid = attempt.credential && Date.now() < attempt.credential.expiresAt;
  return {
    state, method: attempt.method, expiresAt: valid ? attempt.credential.expiresAt : attempt.deadline,
    ...(includeCredential && valid ? { [attempt.method === 'qr' ? 'qr' : 'code']: attempt.credential.value } : {}),
  };
}

function failStorage() {
  console.error('WhatsApp: gagal menyimpan sesi.');
  process.exit(1);
}

function connect(auth, pending) {
  const socket = makeWASocket({
    auth: auth.state, logger, browser: Browsers.ubuntu('Chrome'),
    syncFullHistory: false, markOnlineOnConnect: false, qrTimeout: qrTtl,
    connectTimeoutMs: 15_000, defaultQueryTimeoutMs: 15_000,
  });
  const current = { socket };
  connection = current;
  socket.ev.on('creds.update', update => {
    if (connection !== current) return;
    try { auth.update(update); }
    catch { failStorage(); }
  });
  socket.ev.on('connection.update', async update => {
    if (connection !== current) return;
    if (update.isNewLogin && attempt === pending && pending) pending.credential = undefined;
    if (update.qr && pending && attempt === pending) {
      if (pending.method === 'qr') {
        pending.credential = { value: update.qr, expiresAt: Math.min(Date.now() + qrTtl, pending.deadline) };
      } else if (!current.codeRequested) {
        current.codeRequested = true;
        try {
          const code = await socket.requestPairingCode(pending.phone);
          if (connection === current && attempt === pending) {
            pending.credential = { value: code, expiresAt: pending.deadline };
          }
        } catch {
          if (connection === current && attempt === pending) {
            clearAttempt();
            transition('pairing_failed');
          }
        }
      }
    }
    if (connection !== current) return;
    if (update.connection === 'open') {
      try { auth.persist(); }
      catch { failStorage(); }
      retries = 0;
      lastDisconnectCode = undefined;
      clearAttempt(false);
      transition('connected');
    } else if (update.connection === 'close') {
      connection = undefined;
      const code = update.lastDisconnect?.error?.output?.statusCode;
      lastDisconnectCode = Number.isInteger(code) ? code : undefined;
      if (attempt && attempt === pending && ![DisconnectReason.loggedOut, DisconnectReason.restartRequired].includes(code)) {
        clearAttempt();
        transition('pairing_failed');
        return;
      }
      if (code === DisconnectReason.loggedOut) {
        auth.discard();
        try { removeAuth(); }
        catch { failStorage(); }
        clearAttempt();
        transition('logged_out');
        return;
      }
      // Baileys expects a new socket on the same credentials after successful pairing.
      if (!attempt) transition('disconnected');
      const delay = code === DisconnectReason.restartRequired ? 500 : Math.min(1000 * 2 ** Math.min(retries++, 6), 60_000);
      reconnectTimer = setTimeout(() => connect(auth, attempt), delay);
    }
  });
  socket.ev.on('messages.upsert', async ({ type, messages }) => {
    if (type !== 'notify' || connection !== current || state !== 'connected') return;
    for (const message of messages) {
      const jid = message.key.remoteJid;
      const text = message.message?.conversation ?? message.message?.extendedTextMessage?.text;
      if (message.key.fromMe || !/@(s\.whatsapp\.net|lid)$/.test(jid ?? '') ||
          !['faq', '/faq'].includes(text?.trim().toLowerCase())) continue;
      try { await socket.sendMessage(jid, { text: 'Halo! Ini bot FAQ uji zCloud.' }); }
      catch { console.error('WhatsApp: gagal membalas FAQ.'); }
    }
  });
}

function control(request) {
  switch (request.action) {
    case 'whatsapp-status': return status();
    case 'pairing': return status(true);
    case 'cancel-pairing':
      if (attempt) {
        clearAttempt();
        transition('unpaired');
      }
      return status();
    case 'pair': {
      if (['connected', 'disconnected'].includes(state)) throw new Error('Instance sudah memiliki sesi WhatsApp.');
      const { phone, method } = request;
      if (!['qr', 'code'].includes(method) || (method === 'code' && !/^[1-9][0-9]{6,14}$/.test(phone ?? ''))) {
        throw new Error('Metode atau nomor pairing tidak valid.');
      }
      if (attempt?.method === method && attempt.phone === phone) return status(true);
      clearAttempt();
      lastDisconnectCode = undefined;
      attempt = { method, phone, deadline: Date.now() + (method === 'qr' ? 120_000 : 60_000), auth: authSession() };
      attemptTimer = setTimeout(() => { clearAttempt(); transition('pairing_expired'); }, attempt.deadline - Date.now());
      transition('pairing');
      connect(attempt.auth, attempt);
      return status();
    }
    default: throw new Error('Operasi runtime tidak didukung.');
  }
}

process.umask(0o077);
rmSync(controlPath, { force: true });
const server = createServer(client => {
  client.setEncoding('utf8');
  client.setTimeout(5000, () => client.destroy());
  client.on('error', () => {});
  let input = '';
  client.on('data', chunk => {
    input += chunk;
    if (input.length > 2048) { client.destroy(); return; }
    if (!input.includes('\n')) return;
    client.removeAllListeners('data');
    try { client.end(JSON.stringify(control(JSON.parse(input)))); }
    catch (error) { client.end(JSON.stringify({ error: error instanceof SyntaxError ? 'Permintaan tidak valid.' : error.message })); }
  });
});
server.listen(controlPath, () => {
  console.log(`WhatsApp runtime siap: ${state}`);
  if (startup) connect(startup);
});
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.once(signal, () => {
    clearAttempt();
    closeConnection();
    server.close();
  });
}
