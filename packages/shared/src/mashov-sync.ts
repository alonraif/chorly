import { Prisma, type PrismaClient } from '@prisma/client';
import {
  MashovClient,
  MashovLoginFailed,
  MashovMfaRequired,
  homeworkTitle,
  planHomework,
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
      for (const link of links) {
        const entries = await client.homework(link.studentGuid);
        const known = new Set(
          (
            await prisma.choreDefinition.findMany({
              where: { tenantId, source: MASHOV_SOURCE, externalId: { startsWith: `${link.studentGuid}:` } },
              select: { externalId: true },
            })
          ).map((c) => c.externalId!),
        );
        const planned = planHomework(entries, {
          studentGuid: link.studentGuid,
          now: opts.now ?? new Date(),
          zone: opts.zone,
          dueTime: integration.dueTime,
          lookbackDays: opts.lookbackDays ?? 3,
          known,
        });

        for (const hw of planned) {
          const title = homeworkTitle(hw.subject, hw.task);
          try {
            const chore = await prisma.choreDefinition.create({
              data: {
                tenantId,
                title_en: title,
                title_he: title,
                description: hw.subject ? `${hw.subject}\n${hw.task}` : hw.task,
                hasReward: integration.hasReward,
                rewardAmount: integration.hasReward ? integration.rewardAmount : null,
                allowNotes: true,
                allowPhotoProof: true,
                scheduleJson: { type: 'one_time', oneTimeDueAt: hw.dueAt.toISOString(), gracePeriodMinutes: 60 },
                assignmentJson: { mode: 'fixed', assigneeIds: [link.userId] },
                lastAssignedUserId: link.userId,
                source: MASHOV_SOURCE,
                externalId: hw.key,
                instances: {
                  create: { tenantId, dueAt: hw.dueAt, assignments: { create: [{ userId: link.userId }] } },
                },
              },
            });
            imported.push({ choreId: chore.id, userId: link.userId, title, dueAt: hw.dueAt });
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

  return { status, previousStatus, imported, error };
}
