import { prisma } from '@zcloud/database';
import type { FastifyInstance } from 'fastify';
import { authOrigin } from './auth.js';
import { sendAccountEmail } from './email-verification.js';
import { agent } from './instances.js';
import { readSmtp } from './integration-settings.js';
import { accountMail } from './mail-template.js';

const minute = 60_000;
const hour = 60 * minute;
const wib = new Intl.DateTimeFormat('id-ID', {
  dateStyle: 'long', timeStyle: 'short', timeZone: 'Asia/Jakarta',
});

// A unique event and conditional lease coordinate multiple API replicas.
// An unsuccessful delivery becomes eligible again after ten minutes.
async function deliver(id: string, now: Date, email: string, title: string, intro: string, path: string, delay = 0) {
  await prisma.serviceNotice.createMany({
    data: [{ id, firstSeen: now, retryAt: new Date(now.getTime() + delay) }], skipDuplicates: true,
  });
  const retryAt = new Date(now.getTime() + 10 * minute);
  const claim = await prisma.serviceNotice.updateMany({
    where: { id, sentAt: null, retryAt: { lte: now } }, data: { retryAt },
  });
  if (!claim.count) return;
  const mail = accountMail(title, intro, new URL(path, authOrigin).href, 'Buka panel zCloud',
    'Periksa status terbaru di panel Anda.', 'Email otomatis untuk layanan zCloud Anda.');
  if (await sendAccountEmail(email, title, mail.text, mail.html)) {
    await prisma.serviceNotice.updateMany({ where: { id, retryAt }, data: { sentAt: now } });
  }
}

export async function checkServiceNotices(now = new Date()) {
  if (!authOrigin || !await readSmtp()) return;
  let cursor = '';
  let failures = 0;
  for (;;) {
    const batch = await prisma.subscription.findMany({
      where: { id: { gt: cursor }, status: 'ACTIVE', expiresAt: { gt: now },
        user: { role: 'CUSTOMER', status: 'ACTIVE', emailVerifiedAt: { not: null } } },
      select: { id: true, userId: true, expiresAt: true, user: { select: { email: true } },
        plan: { select: { name: true, isTrial: true } },
        managedInstance: { select: { id: true, name: true, ownerId: true, purgedAt: true,
          runtime: true, engineId: true, engineIdentity: true } } },
      orderBy: { id: 'asc' }, take: 25,
    });
    if (!batch.length) break;
    for (const sub of batch) {
      cursor = sub.id;
      const bot = sub.managedInstance;
      if (!bot || bot.purgedAt || bot.ownerId !== sub.userId || !sub.expiresAt) continue;
      const remaining = sub.expiresAt.getTime() - now.getTime();
      // A three-day trial should not receive an expiry notice immediately on activation.
      if (remaining <= (sub.plan.isTrial ? 24 : 72) * hour) {
        const window = remaining <= 24 * hour ? 24 : 72;
        const action = sub.plan.isTrial ? 'Pilih paket berbayar untuk melanjutkan.' : 'Perpanjang agar bot tetap aktif.';
        await deliver(`expiry:${sub.id}:${sub.expiresAt.getTime()}:${window}`, now, sub.user.email,
          'Masa aktif bot zCloud segera berakhir',
          `${bot.name} (${sub.plan.name}) berakhir pada ${wib.format(sub.expiresAt)} WIB. ${action}`,
          '/billing').catch(() => { failures++; });
      }
      if (bot.runtime !== 'whatsapp') continue;
      const id = 'offline:' + bot.id;
      const status = await agent<{ state: string }>('whatsapp-status', bot).catch(() => null);
      // An unreachable agent is not evidence of WhatsApp logout.
      if (status?.state === 'connected') {
        await prisma.serviceNotice.deleteMany({ where: { id } });
      } else if (status?.state === 'disconnected' || status?.state === 'logged_out') {
        await deliver(id, now, sub.user.email, 'WhatsApp bot zCloud terputus',
          `${bot.name} belum terhubung kembali. Periksa koneksi WhatsApp dan tautkan ulang jika diperlukan.`,
          '/instances/' + bot.id, 5 * minute).catch(() => { failures++; });
      }
    }
  }
  await prisma.serviceNotice.deleteMany({ where: { id: { startsWith: 'expiry:' },
    firstSeen: { lt: new Date(now.getTime() - 30 * 24 * hour) } } });
  if (failures) throw new Error('Pengiriman notifikasi tertunda.');
}

export function registerServiceNotices(app: FastifyInstance) {
  let running: Promise<void> | undefined;
  const tick = () => {
    running ??= checkServiceNotices().catch(() => app.log.warn('Pemeriksaan notifikasi layanan tertunda.'))
      .finally(() => { running = undefined; });
  };
  const timer = setInterval(tick, minute);
  timer.unref();
  app.addHook('onReady', async () => { tick(); });
  app.addHook('onClose', async () => { clearInterval(timer); await running; });
}
