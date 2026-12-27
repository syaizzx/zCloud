import { readFileSync, existsSync } from 'node:fs';
// Local Snap and status endpoints, with no account or external network.
const realFetch = globalThis.fetch;
const orders = new Map();
globalThis.fetch = async (input, init) => {
  const url = new URL(String(input));
  if (url.host === 'app.sandbox.midtrans.com' && url.pathname === '/snap/v1/transactions') {
    const { transaction_details: { order_id, gross_amount }, expiry } = JSON.parse(init.body);
    if (expiry.unit !== 'minutes' || expiry.duration > 30 || orders.has(order_id)) return new Response(null, { status: 400 });
    orders.set(order_id, gross_amount);
    return Response.json({ redirect_url: url.origin + '/snap/' + order_id });
  }
  if (url.host === 'api.sandbox.midtrans.com') {
    const path = process.env.ZC_TEST_MIDTRANS_STATUS;
    const status = path && existsSync(path) ? readFileSync(path, 'utf8') : 'settlement';
    const id = url.pathname.split('/')[2];
    return Response.json({ order_id: id, currency: 'IDR', gross_amount: orders.get(id) + '.00', transaction_status: status });
  }
  return realFetch(input, init);
};
