import { PrismaClient } from '@prisma/client';
import { DateTime } from 'luxon';
import { notificationText, reminderNotifyAt, reminderState } from '@chorly/shared';
import { APP_BASE_URL, TENANT_ID_FILTER, TZ } from './lib/config';
import { notifyUser } from './lib/notify';

const prisma = new PrismaClient();

// A worker that was down longer than this doesn't send stale "it's time" pushes when it comes back.
const LATE_LIMIT_MINUTES = 60;

function firstName(name: string) {
  return name.trim().split(/\s+/)[0] || name;
}

// Runs every minute: tells the assignee when an open reminder's time comes (all-day ones in the morning),
// once per occurrence. Reminders without a due time only get the push sent when they were set.
async function runForTenant(tenantId: string) {
  const now = DateTime.now().setZone(TZ);
  const rows = await prisma.reminder.findMany({
    where: { tenantId, cancelledAt: null, dueDate: { not: null }, assignee: { isActive: true } },
    include: { assignee: true, createdBy: { select: { displayName: true } } },
  });
  let sent = 0;
  for (const row of rows) {
    const state = reminderState(row, now, TZ);
    if (!state.open || !state.day || row.notifiedOn === state.day) continue;
    const at = reminderNotifyAt(state.day, row.dueTime, TZ);
    if (at > now || now.diff(at, 'minutes').minutes > LATE_LIMIT_MINUTES) continue;
    // Claim it first, so an overlapping run can't send it twice.
    const { count } = await prisma.reminder.updateMany({ where: { id: row.id, notifiedOn: row.notifiedOn }, data: { notifiedOn: state.day } });
    if (count === 0) continue;
    const from = row.createdById === row.assigneeId ? null : firstName(row.createdBy.displayName);
    await notifyUser(prisma, row.assignee, 'reminders', {
      ...notificationText.reminderDue(row.assignee.locale, row.title, from, row.note),
      url: `${APP_BASE_URL}/reminders`,
    });
    sent += 1;
  }
  if (sent) console.log('[worker:reminders-due] tenant done', { tenantId, sent });
}

async function main() {
  const tenants = await prisma.tenant.findMany({ where: TENANT_ID_FILTER ? { id: TENANT_ID_FILTER } : undefined });
  for (const tenant of tenants) await runForTenant(tenant.id);
}

main().catch((e) => { console.error(e); process.exit(1); }).finally(async () => { await prisma.$disconnect(); });
