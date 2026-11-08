import { Prisma, type PrismaClient } from '@prisma/client';
import {
  MashovClient,
  MashovLoginFailed,
  MashovMfaRequired,
  homeworkDescription,
  homeworkTitle,
  planHomework,
  type LessonCalendar,
  type MashovHoliday,
  type MashovSession,
} from './mashov';
import { decryptSecret, decryptStoredSecret, encryptSecret, SecretUnreadable } from './secret-box';

// One Mashov homework sync for a family: shared by the 16:00 worker job and the parent's "Sync now".
// Server-only: import '@chorly/shared/dist/mashov-sync'.

export const MASHOV_SOURCE = 'mashov';

export type MashovStatus = 'ok' | 'mfa_required' | 'login_failed' | 'error';

export type ImportedHomework = { choreId: string; userId: string; title: string; dueAt: Date };

export type MashovSyncResult = {
  status: MashovStatus;
  previousStatus: string | null;
  imported: ImportedHomework[];
  // Open homework chores whose text or due time changed (e.g. the teacher edited it).
  updated: number;
  error?: string;
};

export type MashovSyncOptions = {
  zone: string;
  now?: Date;
  // Only homework given in the last N days is imported (so the first sync isn't a flood).
  lookbackDays?: number;
  fetchImpl?: typeof fetch;
};

export async function syncMashovHomework(
  prisma: PrismaClient,
  tenantId: string,
  opts: MashovSyncOptions,
): Promise<MashovSyncResult | null> {
  const integration = await prisma.mashovIntegration.findUnique({ where: { tenantId } });
  if (!integration) return null;
  const previousStatus = integration.lastStatus;
  const links = await prisma.mashovStudentLink.findMany({
    where: { tenantId, user: { isActive: true, role: 'child' } },
  });

  const imported: ImportedHomework[] = [];
  let updated = 0;
  let status: MashovStatus = 'ok';
  let error: string | undefined;

  let session: MashovSession | null = null;
  if (integration.sessionEnc) {
    try {
      session = JSON.parse(decryptSecret(integration.sessionEnc));
    } catch {
      session = null;
    }
  }

  try {
    const client = new MashovClient(
      {
        semel: integration.semel,
        year: integration.year,
        username: integration.username,
        password: decryptStoredSecret(integration.passwordEnc),
      },
      session,
      opts.fetchImpl,
    );

    try {
      // Without the timetable, undated homework is due the next school day.
      let holidays: MashovHoliday[] = [];
      try {
        holidays = await client.holidays();
      } catch {
        holidays = [];
      }

      for (const link of links) {
        const entries = await client.homework(link.studentGuid);
        let calendar: LessonCalendar | undefined;
        try {
          calendar = { slots: await client.timetable(link.studentGuid), holidays };
        } catch {
          calendar = undefined;
        }
        const existing = new Map(
          (
            await prisma.choreDefinition.findMany({
              where: { tenantId, source: MASHOV_SOURCE, externalId: { startsWith: `${link.studentGuid}:` } },
              include: { instances: { select: { id: true, dueAt: true, status: true } } },
            })
          ).map((c) => [c.externalId!, c]),
        );
        const planned = planHomework(entries, {
          studentGuid: link.studentGuid,
          now: opts.now ?? new Date(),
          zone: opts.zone,
          doneBy: integration.dueTime,
          lookbackDays: opts.lookbackDays ?? 3,
          calendar,
        });

        for (const hw of planned) {
          const title = homeworkTitle(hw);
          const description = homeworkDescription(hw);
          const schedule = { type: 'one_time', oneTimeDueAt: hw.dueAt.toISOString(), gracePeriodMinutes: 60 };

          const chore = existing.get(hw.key);
          if (chore) {
            // Already imported: keep an open one in step with Mashov; leave deleted or finished ones alone.
            const instance = chore.instances.length === 1 ? chore.instances[0] : null;
            if (chore.deletedAt || !instance || instance.status !== 'assigned') continue;
            const moved = +instance.dueAt !== +hw.dueAt;
            if (!moved && chore.title_he === title && chore.description === description) continue;
            await prisma.$transaction([
              prisma.choreDefinition.update({
                where: { id: chore.id },
                data: { title_en: title, title_he: title, description, ...(moved ? { scheduleJson: schedule } : {}) },
              }),
              ...(moved ? [prisma.choreInstance.update({ where: { id: instance.id }, data: { dueAt: hw.dueAt } })] : []),
            ]);
            updated += 1;
            continue;
          }

          try {
            const created = await prisma.choreDefinition.create({
              data: {
                tenantId,
                title_en: title,
                title_he: title,
                description,
                hasReward: integration.hasReward,
                rewardAmount: integration.hasReward ? integration.rewardAmount : null,
                allowNotes: true,
                allowPhotoProof: true,
                scheduleJson: schedule,
                assignmentJson: { mode: 'fixed', assigneeIds: [link.userId] },
                lastAssignedUserId: link.userId,
                source: MASHOV_SOURCE,
                externalId: hw.key,
                instances: {
                  create: { tenantId, dueAt: hw.dueAt, assignments: { create: [{ userId: link.userId }] } },
                },
              },
            });
            imported.push({ choreId: created.id, userId: link.userId, title, dueAt: hw.dueAt });
          } catch (err) {
            // Imported meanwhile by another run.
            if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') continue;
            throw err;
          }
        }
      }
    } finally {
      // Keep the (possibly renewed) Mashov session so the next run doesn't have to log in.
      await prisma.mashovIntegration.update({
        where: { tenantId },
        data: { sessionEnc: client.hasSession() ? encryptSecret(JSON.stringify(client.session())) : null },
      });
    }
  } catch (err: any) {
    if (err instanceof MashovMfaRequired) status = 'mfa_required';
    else if (err instanceof MashovLoginFailed || err instanceof SecretUnreadable) status = 'login_failed';
    else status = 'error';
    error = String(err?.message || err).slice(0, 500);
  }

  await prisma.mashovIntegration.update({
    where: { tenantId },
    data: {
      lastRunAt: opts.now ?? new Date(),
      lastStatus: status,
      lastError: error ?? null,
      lastImported: imported.length,
      ...(status === 'mfa_required' || status === 'login_failed' ? { sessionEnc: null } : {}),
    },
  });

  return { status, previousStatus, imported, updated, error };
}
