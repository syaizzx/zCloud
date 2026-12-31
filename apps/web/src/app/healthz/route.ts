// Internal Next.js probe. Caddy routes the public /healthz to the API.
export const dynamic = 'force-dynamic';

export function GET() {
  return Response.json({ status: 'ok', service: 'zcloud-web' });
}
