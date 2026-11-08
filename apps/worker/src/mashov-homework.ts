import { PrismaClient } from '@prisma/client';
import { notificationText } from '@chorly/shared';
import { syncMashovHomework } from '@chorly/shared/dist/mashov-sync';
import { hasSecretKey } from '@chorly/shared/dist/secret-box';
import { APP_BASE_URL, TENANT_ID_FILTER, TZ } from './lib/config';
import { notifyUser } from './lib/notify';

// Pulls each family's homework from Mashov and adds it as chores for the kids (Sunday–Friday 16:00).

const prisma = new PrismaClient();

async function main() {
  if (!hasSecretKey()) {
    console.warn('[worker:mashov] INTEGRATIONS_ENC_KEY not set, skipping');
    return;
  }
  const integrations = await prisma.mashovIntegration.findMany({
    where: { enabled: true, ...(TENANT_ID_FILTER ? { tenantId: TENANT_ID_FILTER } : {}) },
    select: { tenantId: true },
  });

  for (const { tenantId } of integrations) {
    const result = await syncMashovHomework(prisma, tenantId, { zone: TZ });
    if (!result) continue;
    console.log('[worker:mashov]', { tenantId, status: result.status, imported: result.imported.length, error: result.error });

    // One push per kid, listing their new homework.
    const byKid = new Map<string, string[]>();
    for (const hw of result.imported) byKid.set(hw.userId, [...(byKid.get(hw.userId) ?? []), hw.title]);
    for (const [userId, titles] of byKid) {
      const kid = await prisma.user.findUnique({ where: { id: userId } });
      if (!kid) continue;
      await notifyUser(prisma, kid, 'choreChanges', { ...notificationText.homeworkAdded(kid.locale, titles), url: `${APP_BASE_URL}/child` });
    }

    // Tell the parents once when the login stops working, not on every run.
    if ((result.status === 'mfa_required' || result.status === 'login_failed') && result.status !== result.previousStatus) {
      const parents = await prisma.user.findMany({ where: { tenantId, isActive: true, isAdmin: true } });
      for (const parent of parents) {
        await notifyUser(prisma, parent, 'parentDigest', {
          ...notificationText.mashovProblem(parent.locale, result.status === 'mfa_required'),
          url: `${APP_BASE_URL}/admin/users`,
        });
      }
    }
  }
}

main()
  .catch((err) => {
    console.error('[worker:mashov] failed', err?.message || err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
