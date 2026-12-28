import { createHash } from 'node:crypto';
import { prisma } from '@zcloud/database';

// Share fixed windows across replicas and restarts. A rejected attempt never
// extends the window. Keep raw addresses out of the table.
export async function allowLogin(scope: 'ip' | 'pair' | 'email', value: string) {
  const key = createHash('sha256').update(scope + ':' + value).digest('hex');
  const limit = { ip: 15, pair: 10, email: 60 }[scope];
  const rows = await prisma.$queryRaw<{ attempts: number }[]>`
    INSERT INTO login_limits AS bucket (id, attempts, expires)
    VALUES (${key}, 1, CURRENT_TIMESTAMP + interval '10 minutes')
    ON CONFLICT (id) DO UPDATE SET
      attempts = CASE WHEN bucket.expires <= CURRENT_TIMESTAMP THEN 1 ELSE bucket.attempts + 1 END,
      expires = CASE WHEN bucket.expires <= CURRENT_TIMESTAMP THEN EXCLUDED.expires ELSE bucket.expires END
    WHERE bucket.expires <= CURRENT_TIMESTAMP OR bucket.attempts < ${limit}
    RETURNING attempts
  `;
  return rows.length === 1;
}
