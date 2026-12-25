import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';

const port = Number(process.env.PORT ?? 3000);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('PORT harus berupa angka antara 1 dan 65535.');
}

const page = await readFile(new URL('./web/index.html', import.meta.url));
const securityHeaders = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Content-Security-Policy': [
    "default-src 'none'",
    "script-src 'self' 'unsafe-inline'",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src https://fonts.gstatic.com",
    "connect-src 'self'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
  ].join('; '),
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
  const path = request.url.split('?', 1)[0];
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return send(request, response, 405, 'text/plain; charset=utf-8',
      'Method Not Allowed', { Allow: 'GET, HEAD' });
  }
  if (path === '/healthz') {
    return send(request, response, 200, 'application/json; charset=utf-8',
      JSON.stringify({ status: 'ok', service: 'zcloud-web', uptimeSeconds: Math.floor(process.uptime()) }));
  }
  if (path === '/') {
    return send(request, response, 200, 'text/html; charset=utf-8', page);
  }
  return send(request, response, 404, 'text/plain; charset=utf-8', 'Halaman tidak ditemukan.');
});

server.listen(port, '0.0.0.0', () => console.log(`zCloud listening on port ${port}`));
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => server.close());
}
