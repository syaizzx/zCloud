import { createServer } from 'node:net';
import { mkdirSync, rmSync } from 'node:fs';
import { Browsers, DisconnectReason, makeWASocket } from '@itsukichan/baileys';
import { authSession, removeAuth } from './auth.mjs';
const { onMessage } = await import('../bot/index.mjs');

const controlPath = '/tmp/zcloud-control.sock';
const dataDir = '/state/bot';
// Never forward arbitrary provider payloads, messages, JIDs or credentials.
function diagnostic(error) {
  const kind = [TypeError, RangeError, SyntaxError, ReferenceError].find(type => error instanceof type)?.name ?? 'Error';
  const code = error?.code;
  const status = error?.output?.statusCode;
  const frame = typeof error?.stack === 'string' && error.stack.match(/\n +at [^\n]*?\/bot\/[\w./-]+:(\d+):(\d+)/);
  return {
    kind,
    code: ['ETIMEDOUT', 'ECONNRESET', 'ECONNREFUSED', 'ENOTFOUND', 'ENOENT', 'ENOSPC', 'EACCES'].includes(code) ? code : undefined,
    status: Number.isInteger(status) && status >= 100 && status <= 599 ? status : undefined,
    location: frame ? 'bot:' + frame[1] + ':' + frame[2] : undefined,
  };
}

const logger = { level: 'warn', child: () => logger };
for (const method of ['trace', 'debug', 'info']) logger[method] = () => {};
for (const method of ['warn', 'error', 'fatal']) {
  logger[method] = value => console.warn('Baileys', method, diagnostic(value?.err ?? value?.error ?? value));
}
const qrTtl = 30_000;
const qrAttemptTtl = 120_000;
const codeRequestTtl = 45_000;
const codeDisplayTtl = 60_000;
const linkCompletionTtl = 30_000;
const startup = authSession(true);
let state = startup ? 'disconnected' : 'unpaired';
let connection, attempt, reconnectTimer, attemptTimer, lastDisconnectCode;
let retries = 0;
let pairingFailure;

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
  if (!attempt) return {
    state,
    ...(lastDisconnectCode ? { lastDisconnectCode } : {}),
    ...(pairingFailure ? { pairingFailure } : {}),
  };
  const now = Date.now();
  const valid = attempt.credential && now < attempt.credential.expiresAt;
  const expiresAt = valid ? attempt.credential.expiresAt : attempt.deadline;
  return {
    state, method: attempt.method, stage: attempt.stage, expiresAt,
    expiresInSeconds: Math.max(0, Math.ceil((expiresAt - now) / 1000)),
    ...(includeCredential && valid ? { [attempt.method === 'qr' ? 'qr' : 'code']: attempt.credential.value } : {}),
  };
}

function endAttempt(next, reason, statusCode) {
  pairingFailure = { stage: attempt.stage, reason, ...(statusCode ? { statusCode } : {}) };
  clearAttempt();
  transition(next);
}

function setAttemptDeadline(pending, duration) {
  clearTimeout(attemptTimer);
  pending.deadline = Date.now() + duration;
  attemptTimer = setTimeout(() => {
    if (attempt === pending) endAttempt('pairing_expired', 'deadline_elapsed');
  }, duration);
}

function codeFrom(error) {
  return [error?.data, error?.output?.statusCode]
    .find(code => Number.isInteger(code) && code >= 100 && code <= 599);
}

function failStorage() {
  console.error('WhatsApp: gagal menyimpan sesi.');
  process.exit(1);
}

function connect(auth, pending) {
  const socket = makeWASocket({
    auth: auth.state, logger, browser: Browsers.ubuntu('Chrome'),
    printQRInTerminal: false, syncFullHistory: false, markOnlineOnConnect: false, qrTimeout: qrTtl,
    connectTimeoutMs: 15_000, defaultQueryTimeoutMs: 15_000,
  });
  const current = { socket };
  connection = current;
  socket.ev.on('creds.update', update => {
    if (connection !== current) return;
    void auth.update(update).catch(failStorage);
  });
  socket.ev.on('connection.update', async update => {
    if (connection !== current) return;
    if (pending && attempt === pending) {
      if (update.isNewLogin && pending.stage !== 'finishing_link') {
        pending.credential = undefined;
        pending.stage = 'finishing_link';
        setAttemptDeadline(pending, linkCompletionTtl);
      } else if (update.qr && pending.stage !== 'finishing_link') {
        if (pending.method === 'qr') {
          pending.stage = 'qr_ready';
          pending.credential = { value: update.qr, expiresAt: Math.min(Date.now() + qrTtl, pending.deadline) };
        } else if (pending.stage === 'waiting_for_whatsapp') {
          pending.stage = 'requesting_code';
          try {
            const code = await socket.requestPairingCode(pending.phone);
            if (connection === current && attempt === pending && pending.stage === 'requesting_code') {
              pending.stage = 'code_ready';
              setAttemptDeadline(pending, codeDisplayTtl);
              pending.credential = { value: code, expiresAt: pending.deadline };
            }
          } catch (error) {
            if (connection === current && attempt === pending && pending.stage === 'requesting_code') {
              const statusCode = codeFrom(error);
              endAttempt('pairing_failed', 'code_request_failed', statusCode);
            }
          }
        }
      }
    }
    if (connection !== current) return;
    if (update.connection === 'open') {
      try { await auth.persist(); }
      catch { failStorage(); }
      if (connection !== current) return;
      retries = 0;
      lastDisconnectCode = undefined;
      pairingFailure = undefined;
      clearAttempt(false);
      transition('connected');
    } else if (update.connection === 'close') {
      connection = undefined;
      const code = update.lastDisconnect?.error?.output?.statusCode;
      lastDisconnectCode = Number.isInteger(code) ? code : undefined;
      if (attempt && attempt === pending && ![DisconnectReason.loggedOut, DisconnectReason.restartRequired].includes(code)) {
        endAttempt('pairing_failed', 'connection_closed', lastDisconnectCode);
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
      if (connection !== current || state !== 'connected') break;
      const jid = message.key.remoteJid;
      if (message.key.fromMe || !/@(s\.whatsapp\.net|lid|g\.us)$/.test(jid ?? '')) continue;
      const text = message.message?.conversation ?? message.message?.extendedTextMessage?.text;
      const reply = content => socket.sendMessage(jid, typeof content === 'string' ? { text: content } : content);
      try { await onMessage({ message, jid, text, reply, socket, dataDir }); }
      catch (error) { console.error('Bot: gagal memproses pesan.', diagnostic(error)); }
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
      pairingFailure = undefined;
      attempt = { method, phone, stage: 'waiting_for_whatsapp', auth: authSession() };
      setAttemptDeadline(attempt, method === 'qr' ? qrAttemptTtl : codeRequestTtl);
      transition('pairing');
      connect(attempt.auth, attempt);
      return status();
    }
    default: throw new Error('Operasi runtime tidak didukung.');
  }
}

process.umask(0o077);
mkdirSync(dataDir, { recursive: true, mode: 0o700 });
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
