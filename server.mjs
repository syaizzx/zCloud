import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { renderPlans, renderPlanSummary } from './web/plans.mjs';

const port = Number(process.env.PORT ?? 3000);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('PORT harus berupa angka antara 1 dan 65535.');
}

const readWeb = name => readFile(new URL(`./web/${name}`, import.meta.url), 'utf8');
const [index, account, style, landingScript, accountScript] = await Promise.all([
  readWeb('index.html'), readWeb('account.html'), readWeb('style.css'), readWeb('landing.js'), readWeb('account.js'),
]);
const page = index.replace('{{plans}}', renderPlans());
const assets = new Map([
  ['/style.css', [style, 'text/css; charset=utf-8']],
  ['/landing.js', [landingScript, 'application/javascript; charset=utf-8']],
  ['/account.js', [accountScript, 'application/javascript; charset=utf-8']],
]);

function renderAccount(register, planId) {
  const fields = {
    tabTitle: register ? 'Daftar' : 'Masuk',
    title: register ? 'Buat akun zCloud' : 'Masuk ke zCloud',
    headline: register ? 'Mulai dengan <em>zCloud.</em>' : 'Selamat <em>datang kembali.</em>',
    alternateUrl: register ? '/masuk' : '/daftar',
    alternateLabel: register ? 'Masuk' : 'Daftar',
    alternatePrompt: register ? 'Sudah punya akun?' : 'Belum punya akun?',
    nameField: register ? '<label for="name">Nama lengkap</label><input id="name" autocomplete="name" required>' : '',
    passwordAutocomplete: register ? 'new-password' : 'current-password',
    passwordRule: register ? 'minlength="8" placeholder="Minimal 8 karakter"' : '',
    button: register ? 'Daftar' : 'Masuk',
    plan: register ? renderPlanSummary(planId) : '',
  };
  return account.replace(/\{\{(\w+)\}\}/g, (_, name) => fields[name]);
}

const securityHeaders = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Content-Security-Policy': [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self' https://fonts.googleapis.com",
    "font-src https://fonts.gstatic.com",
    "connect-src 'self'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
    "form-action 'none'",
  ].join('; '),
};

const landingHeaders = {
  'Content-Security-Policy': securityHeaders['Content-Security-Policy'].replace(
    "style-src 'self'", "style-src 'self' 'unsafe-inline'",
  ),
};

function send(request, response, status, type, body, headers = {}) {
  response.writeHead(status, {
    ...securityHeaders,
    'Content-Type': type,
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    ...headers,
  });
  response.end(request.method === 'HEAD' ? undefined : body);
}

const server = createServer((request, response) => {
  const [path, search] = request.url.split('?', 2);
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return send(request, response, 405, 'text/plain; charset=utf-8',
      'Method Not Allowed', { Allow: 'GET, HEAD' });
  }
  if (path === '/healthz') {
    return send(request, response, 200, 'application/json; charset=utf-8',
      JSON.stringify({ status: 'ok', service: 'zcloud-web', uptimeSeconds: Math.floor(process.uptime()) }));
  }
  if (path === '/') {
    return send(request, response, 200, 'text/html; charset=utf-8', page, landingHeaders);
  }
  if (path === '/masuk' || path === '/daftar') {
    const planId = new URLSearchParams(search).get('paket');
    return send(request, response, 200, 'text/html; charset=utf-8', renderAccount(path === '/daftar', planId));
  }
  const asset = assets.get(path);
  if (asset) {
    const [body, type] = asset;
    return send(request, response, 200, type, body);
  }
  return send(request, response, 404, 'text/plain; charset=utf-8', 'Halaman tidak ditemukan.');
});

server.listen(port, '0.0.0.0', () => console.log(`zCloud listening on port ${port}`));
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => server.close());
}
