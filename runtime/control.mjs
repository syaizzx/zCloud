import { readFileSync } from 'node:fs';
import { createConnection } from 'node:net';
import terminal from 'qrcode-terminal';

const request = readFileSync(0, 'utf8');
const socket = createConnection('/tmp/zcloud-control.sock');
socket.setTimeout(5000, () => socket.destroy(new Error('Runtime tidak merespons.')));
socket.once('connect', () => socket.write(`${request}\n`));
socket.setEncoding('utf8');
let response = '';
socket.on('data', chunk => { response += chunk; });
socket.once('error', error => { console.error(error.message); process.exitCode = 1; });
socket.once('end', () => {
  if (!response) return;
  const result = JSON.parse(response);
  if (result.error) {
    console.error(result.error);
    process.exitCode = 1;
    return;
  }
  if (process.argv.includes('--json')) return console.log(JSON.stringify(result));
  const { qr, ...status } = result;
  if (qr) terminal.generate(qr, { small: true }, display => console.log(display));
  console.log(JSON.stringify(status, null, 2));
});
