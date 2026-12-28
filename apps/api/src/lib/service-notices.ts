import { prisma } from '@zcloud/database';
import type { FastifyInstance } from 'fastify';
import { authOrigin } from './auth.js';
import { sendAccountEmail } from './email-verification.js';
import { agent } from './instances.js';
import { readSmtp } from './integration-settings.js';
import { accountMail } from './mail-template.js';

const minute = 60_000;
const hour = 60 * minute;
const offlineDelay = 5 * minute;
const cooldown = 6 * hour;
type BotStatus = { identity: string; desired: string; container: string; health?: string | null; state: string | null };
type NodeSnapshot = { node: string; statuses: BotStatus[] };
const failedContainers = new Set(['missing', 'dead', 'exited', 'restarting']);

async function readNodeStatus() {
  const snapshot = await agent<NodeSnapshot>('service-status');
  if (!snapshot.node || !Array.isArray(snapshot.statuses)) throw new Error('Status node tidak valid.');
  return new Map(snapshot.statuses.map(row => [row.identity, row]));
}

const wib = new Intl.DateTimeFormat('id-ID', {
  dateStyle: 'long', timeStyle: 'short', timeZone: 'Asia/Jakarta',
});

// A unique event and conditional lease coordinate multiple API replicas.
// An unsuccessful delivery becomes eligible again after ten minutes.
async function deliver(id: string, now: Date, email: string, title: string, intro: string, path: string, delay = 0) {
  await prisma.serviceNotice.createMany({
    data: [{ id, firstSeen: now, retryAt: new Date(now.getTime() + delay) }], skipDuplicates: true,
  });
  // A recovery rearms the next incident, but never shortens the mute or SMTP lease.
  if (delay) {
    await prisma.serviceNotice.updateMany({ where: { id, recovered: true },
      data: { recovered: false, firstSeen: now, sentAt: null } });
  }
  const retryAt = new Date(now.getTime() + 10 * minute);
  const claim = await prisma.serviceNotice.updateMany({
    where: { id, recovered: false, firstSeen: { lte: new Date(now.getTime() - delay) }, sentAt: null, retryAt: { lte: now } }, data: { retryAt },
  });
  if (!claim.count) return;
  const mail = accountMail(title, intro, new URL(path, authOrigin).href, 'Buka panel zCloud',
    'Periksa status terbaru di panel Anda.', 'Email otomatis untuk layanan zCloud Anda.');
  if (await sendAccountEmail(email, title, mail.text, mail.html)) {
    await prisma.serviceNotice.updateMany({ where: { id, retryAt }, data: { sentAt: now, ...(delay && { retryAt: new Date(now.getTime() + cooldown) }) } });
  }
}

export async function checkServiceNotices(now = new Date()) {
  if (!authOrigin || !await readSmtp()) return;
  const statuses = await readNodeStatus().catch(() => null);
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
    const recovered: string[] = [];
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
      const status = statuses?.get(bot.engineIdentity);
      if (!status) continue;
      const unhealthy = status.container === 'running' && status.health === 'unhealthy';
      if (status.desired === 'stopped' || (!unhealthy && status.container === 'running' &&
          ['connected', 'unpaired', 'pairing'].includes(status.state ?? ''))) {
        recovered.push(id);
        continue;
      }
      if (status.desired !== 'running') continue;
      const crashed = failedContainers.has(status.container);
      const offline = status.container === 'running' &&
        (status.state === 'disconnected' || status.state === 'logged_out');
      if (crashed || unhealthy || offline) {
        await deliver(id, now, sub.user.email,
          crashed ? 'Container bot zCloud berhenti' : unhealthy ? 'Bot zCloud tidak merespons' : 'WhatsApp bot zCloud terputus',
          crashed ? `${bot.name} seharusnya berjalan, tetapi container tidak aktif. Periksa log dan status instance di panel.`
            : unhealthy ? `${bot.name} masih berjalan, tetapi pemeriksaan kesehatan gagal. Periksa log dan status instance di panel.`
            : `${bot.name} belum terhubung kembali. Periksa koneksi WhatsApp dan tautkan ulang jika diperlukan.`,
          '/instances/' + bot.id, offlineDelay).catch(() => { failures++; });
      }
    }
    if (recovered.length) {
      await prisma.serviceNotice.updateMany({ where: { id: { in: recovered }, recovered: false },
        data: { recovered: true } });
    }
  }
  await prisma.serviceNotice.deleteMany({ where: { id: { startsWith: 'expiry:' },
    firstSeen: { lt: new Date(now.getTime() - 30 * 24 * hour) } } });
  if (!statuses) throw new Error('Status agent tidak tersedia.');
  if (failures) throw new Error('Pengiriman notifikasi tertunda.');
}

export function registerServiceNotices(app: FastifyInstance) {
  let running: Promise<void> | undefined;
  const tick = () => {
    running ??= checkServiceNotices().catch(error => app.log.warn(
      error?.message === 'Status agent tidak tersedia.' ? 'Status agent tidak tersedia. Peringatan bot ditunda.'
        : 'Pemeriksaan notifikasi layanan tertunda.'))
      .finally(() => { running = undefined; });
  };
  const timer = setInterval(tick, minute);
  timer.unref();
  app.addHook('onReady', async () => { tick(); });
  app.addHook('onClose', async () => { clearInterval(timer); await running; });
}
