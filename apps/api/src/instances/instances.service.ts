import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, type InstanceStatus } from '@prisma/client';
import { DateTime } from 'luxon';
import type { Request } from 'express';
import { PrismaService } from '../prisma.service';
import { ProofsService } from '../proofs/proofs.service';
import { PushService } from '../push/push.service';
import { ChoresService } from '../chores/chores.service';
import { AssignmentConfigSchema, FRESH_LOCATION_MS, choreName, notificationText, type ApproveInstanceDto, type MarkDoneDto, type RejectInstanceDto } from '@chorly/shared';
import type { RequestUser } from '../common/session/session.types';

const TZ = process.env.TIMEZONE || 'Asia/Jerusalem';

function activeDoneUserIds(instance: { completions: Array<{ userId: string; undoneAt: Date | null }> }) {
  return new Set(instance.completions.filter((c) => !c.undoneAt).map((c) => c.userId));
}

// Proofs are shown to parents and to whoever took them, never to siblings.
function visibleProofs(photoKeys: unknown, actor: RequestUser) {
  const byUser = (photoKeys as Record<string, string[]> | null) ?? {};
  return Object.entries(byUser)
    .filter(([userId]) => actor.isAdmin || userId === actor.id)
    .flatMap(([userId, keys]) => keys.map((key) => ({ userId, key, isVideo: !key.endsWith('.jpg') })));
}

// The photo to put on a "ready for approval" push: whoever just finished first, then anyone else's.
// Clips can't be shown in a notification, so only photos count.
function proofPhoto(photoKeys: Record<string, string[]>, firstUserId: string) {
  const keys = [...(photoKeys[firstUserId] ?? []), ...Object.values(photoKeys).flat()];
  return keys.find((key) => key.endsWith('.jpg'));
}

// A parent's own chore skips Approvals, even one shared with a kid: they did it, or were there for it.
function approvesOwnChore(instance: { assignments: Array<{ userId: string }> }, actor: RequestUser) {
  return actor.isAdmin && instance.assignments.some((a) => a.userId === actor.id);
}

function instanceStatusFromCompletion(
  assignmentConfig: unknown,
  assignedIds: string[],
  completedUserIds: Set<string>,
): InstanceStatus {
  const assignment = AssignmentConfigSchema.parse(assignmentConfig);
  if (assignment.shared || assignment.mode === 'together') {
    return assignedIds.some((id) => completedUserIds.has(id)) ? 'done' : 'assigned';
  }
  const primary = assignedIds[0];
  if (!primary) return 'assigned';
  return completedUserIds.has(primary) ? 'done' : 'assigned';
}

// "today", "tomorrow at 17:00", "Thu 12/11 at 17:00", in the recipient's language.
function whenText(dueAt: Date, locale: 'en' | 'he') {
  const due = DateTime.fromJSDate(dueAt).setZone(TZ).setLocale(locale === 'he' ? 'he' : 'en');
  const today = DateTime.now().setZone(TZ).startOf('day');
  const days = Math.round(due.startOf('day').diff(today, 'days').days);
  const time = due.toFormat('HH:mm');
  const hasTime = time !== '00:00';
  const day = days === 0
    ? (locale === 'he' ? 'היום' : 'today')
    : days === 1
      ? (locale === 'he' ? 'מחר' : 'tomorrow')
      : due.toFormat('ccc d/M');
  if (!hasTime) return day;
  return locale === 'he' ? `${day} ב-${time}` : `${day} at ${time}`;
}

@Injectable()
export class InstancesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly push: PushService,
    private readonly chores: ChoresService,
    private readonly proofs: ProofsService,
  ) {}

  async list(tenantId: string, actor: RequestUser, from: Date, to: Date, userId?: string) {
    await this.chores.materializeAllThrough(tenantId, to);
    const instances = await this.prisma.choreInstance.findMany({
      where: {
        tenantId,
        dueAt: { gte: from, lte: to },
        AND: [
          ...(userId ? [{ assignments: { some: { userId } } }] : []),
          // Parents' chores are private from kids, whatever the query asks for, unless the kid shares the chore.
          ...(actor.isAdmin
            ? []
            : [{
                OR: [
                  { assignments: { none: { user: { role: 'parent' as const } } } },
                  { assignments: { some: { userId: actor.id } } },
                ],
              }]),
        ],
      },
      include: {
        chore: { include: { requiredPlace: { select: { id: true, name: true } } } },
        assignments: { include: { user: true } },
        completions: true,
      },
      orderBy: { dueAt: 'asc' },
    });

    return instances.map((instance) => {
      const doneByUserId: Record<string, { doneAt: string; undoneAt: string | null }> = {};
      for (const completion of instance.completions) {
        doneByUserId[completion.userId] = {
          doneAt: completion.doneAt.toISOString(),
          undoneAt: completion.undoneAt ? completion.undoneAt.toISOString() : null,
        };
      }

      return {
        id: instance.id,
        choreId: instance.choreId,
        chore: {
          title_en: instance.chore.title_en,
          title_he: instance.chore.title_he,
          hasReward: instance.chore.hasReward,
          description: instance.chore.description,
          place: instance.chore.requiredPlace && instance.chore.placeRule
            ? { id: instance.chore.requiredPlace.id, name: instance.chore.requiredPlace.name, rule: instance.chore.placeRule }
            : null,
        },
        dueAt: instance.dueAt.toISOString(),
        status: instance.status,
        approvedAt: instance.approvedAt ? instance.approvedAt.toISOString() : null,
        approvedByUserId: instance.approvedByUserId,
        rewardAmount: instance.rewardAmount?.toString() ?? null,
        proofs: visibleProofs(instance.photoKeys, actor),
        assignments: instance.assignments.map((a) => ({
          userId: a.userId,
          displayName: a.user.displayName,
          locale: a.user.locale,
          role: a.user.role,
        })),
        doneByUserId,
      };
    });
  }

  private async getInstanceOrThrow(tenantId: string, id: string) {
    const instance = await this.prisma.choreInstance.findFirst({
      where: { tenantId, id },
      include: {
        chore: true,
        assignments: true,
        completions: true,
      },
    });
    if (!instance) throw new NotFoundException('Instance not found');
    return instance;
  }

  // Place-bound chores: the member has to be at the place now, or to have been there that day.
  // Parents are trusted to mark their own chores. The client reads the message to explain it in the member's language.
  private async assertPlaceRule(
    instance: { dueAt: Date; chore: { requiredPlaceId: string | null; placeRule: 'at_place' | 'visited' | null } },
    actor: RequestUser,
  ) {
    const { requiredPlaceId: placeId, placeRule: rule } = instance.chore;
    if (actor.isAdmin || !placeId || !rule) return;

    const location = await this.prisma.userLocation.findUnique({ where: { userId: actor.id } });
    const hereNow = !!location && location.placeId === placeId && Date.now() - location.updatedAt.getTime() <= FRESH_LOCATION_MS;
    if (hereNow) return;
    if (rule === 'visited') {
      const since = DateTime.fromJSDate(instance.dueAt).setZone(TZ).startOf('day').toUTC().toJSDate();
      const visit = await this.prisma.placeVisit.findFirst({ where: { userId: actor.id, placeId, arrivedAt: { gte: since } } });
      if (visit) return;
    }
    throw new ForbiddenException(`place_required:${rule}`);
  }

  async markDone(tenantId: string, instanceId: string, actor: RequestUser, body: MarkDoneDto) {
    const instance = await this.getInstanceOrThrow(tenantId, instanceId);
    if (!instance.assignments.some((a) => a.userId === actor.id)) {
      throw new ForbiddenException('User is not assigned to this instance');
    }

    await this.assertPlaceRule(instance, actor);

    for (const key of body.photoKeys ?? []) {
      if (!this.proofs.isKeyFor(actor.id, key) || !(await this.proofs.exists(instanceId, key))) {
        throw new BadRequestException('Unknown proof');
      }
    }

    await this.prisma.choreCompletion.upsert({
      where: { instanceId_userId: { instanceId, userId: actor.id } },
      create: { instanceId, userId: actor.id },
      update: { doneAt: new Date(), undoneAt: null },
    });

    const notesObj = (instance.notes as Record<string, string> | null) ?? {};
    const photoObj = (instance.photoKeys as Record<string, string[]> | null) ?? {};
    if (body.note !== undefined) notesObj[actor.id] = body.note;
    if (body.photoKeys !== undefined) photoObj[actor.id] = body.photoKeys;

    const refreshed = await this.getInstanceOrThrow(tenantId, instanceId);
    const status = instanceStatusFromCompletion(
      refreshed.chore.assignmentJson,
      refreshed.assignments.map((a) => a.userId),
      activeDoneUserIds(refreshed),
    );

    const updated = await this.prisma.choreInstance.update({
      where: { id: instanceId },
      data: {
        status,
        notes: notesObj,
        photoKeys: photoObj,
      },
    });

    if (status === 'done' && !instance.approvedAt && approvesOwnChore(instance, actor)) {
      return this.approve(tenantId, instanceId, actor, {});
    }

    if (status === 'done' && instance.status !== 'done') {
      // A paid chore with no set amount needs the parent to type one, so that one opens the app instead.
      const quickApprove = !(refreshed.chore.hasReward && refreshed.chore.rewardAmount == null);
      const image = proofPhoto(photoObj, actor.id);
      void this.push.sendToParents(tenantId, 'readyForApproval', (locale) => ({
        ...notificationText.readyForApproval(locale, actor.displayName, choreName(refreshed.chore, locale)),
        url: '/parent/review',
        approval: quickApprove || image
          ? {
              instanceId,
              image: image ? `/api/instances/${instanceId}/proofs/${image}` : undefined,
              canApprove: quickApprove,
              strings: notificationText.approvalActions(locale),
            }
          : undefined,
      }), actor.id);
    }

    return updated;
  }

  async uploadProof(tenantId: string, instanceId: string, actor: RequestUser, req: Request) {
    const instance = await this.getInstanceOrThrow(tenantId, instanceId);
    if (!instance.assignments.some((a) => a.userId === actor.id)) {
      throw new ForbiddenException('User is not assigned to this instance');
    }
    if (instance.status !== 'assigned') throw new BadRequestException('This chore is already done');

    const key = await this.proofs.save(instanceId, actor.id, req.headers['content-type'], Number(req.headers['content-length'] || 0), req);
    return { key };
  }

  async proofPath(tenantId: string, instanceId: string, key: string, actor: RequestUser) {
    const instance = await this.getInstanceOrThrow(tenantId, instanceId);
    const proof = visibleProofs(instance.photoKeys, actor).find((p) => p.key === key);
    // Keys stored before keys were checked on mark-done may not be ones save() made.
    if (!proof || !this.proofs.isKeyFor(proof.userId, proof.key)) throw new NotFoundException('Proof not found');
    return this.proofs.path(instanceId, proof.key);
  }

  async undo(tenantId: string, instanceId: string, actor: RequestUser) {
    const instance = await this.getInstanceOrThrow(tenantId, instanceId);
    if (!instance.assignments.some((a) => a.userId === actor.id)) {
      throw new ForbiddenException('User is not assigned to this instance');
    }

    const wasApproved = instance.status === 'approved';
    if (wasApproved && !(instance.approvedByUserId === actor.id && approvesOwnChore(instance, actor))) {
      throw new BadRequestException('Approved chores cannot be undone');
    }

    // One check-off finished a shared chore for everyone, so anyone on it can take that back.
    const together = AssignmentConfigSchema.parse(instance.chore.assignmentJson).mode === 'together';

    await this.prisma.choreCompletion.updateMany({
      where: { instanceId, undoneAt: null, ...(together ? {} : { userId: actor.id }) },
      data: { undoneAt: new Date() },
    });

    const refreshed = await this.getInstanceOrThrow(tenantId, instanceId);
    const status = instanceStatusFromCompletion(
      refreshed.chore.assignmentJson,
      refreshed.assignments.map((a) => a.userId),
      activeDoneUserIds(refreshed),
    );

    const photoObj = { ...((instance.photoKeys as Record<string, string[]> | null) ?? {}) };
    if (together) {
      for (const userId of Object.keys(photoObj)) delete photoObj[userId];
      await this.proofs.removeForInstances([instanceId]);
    } else {
      delete photoObj[actor.id];
      await this.proofs.removeForUser(instanceId, actor.id);
    }

    if (wasApproved) {
      const [, updated] = await this.prisma.$transaction([
        this.prisma.moneyLedger.deleteMany({ where: { instanceId, type: 'earn' } }),
        this.prisma.choreInstance.update({
          where: { id: instanceId },
          data: { status, photoKeys: photoObj, approvedAt: null, approvedByUserId: null, rewardAmount: null },
        }),
      ]);
      return updated;
    }

    return this.prisma.choreInstance.update({ where: { id: instanceId }, data: { status, photoKeys: photoObj } });
  }

  async approve(tenantId: string, instanceId: string, actor: RequestUser, body: ApproveInstanceDto) {
    const instance = await this.getInstanceOrThrow(tenantId, instanceId);
    if (!actor.isAdmin) throw new ForbiddenException('Admin is required to approve');
    if (instance.approvedAt) throw new BadRequestException('Instance already approved');
    if (instance.status !== 'done') throw new BadRequestException('Only done instances can be approved');

    const assignment = AssignmentConfigSchema.parse(instance.chore.assignmentJson);
    const assignedIds = instance.assignments.map((a) => a.userId);
    const doneSet = activeDoneUserIds(instance);

    const together = assignment.mode === 'together';
    let creditedUsers: string[] = [];
    if (together) {
      creditedUsers = assignedIds;
    } else if (assignment.shared) {
      creditedUsers = assignedIds.filter((id) => doneSet.has(id));
    } else {
      const primary = assignedIds[0];
      if (primary && doneSet.has(primary)) {
        creditedUsers = [primary];
      }
    }

    // Rewards are for kids: a parent's turn on a paid chore earns nothing.
    const earners = await this.prisma.user.findMany({
      where: { id: { in: creditedUsers }, role: 'child' },
      select: { id: true },
    });
    const hasReward = instance.chore.hasReward && earners.length > 0;
    const rewardAmountRaw = body.rewardAmount ?? instance.chore.rewardAmount?.toString();
    if (hasReward && !rewardAmountRaw) {
      throw new BadRequestException('rewardAmount is required for reward chores');
    }

    const rewardAmountDecimal = hasReward && rewardAmountRaw ? new Prisma.Decimal(rewardAmountRaw) : null;
    // The reward prices the chore, so kids doing it together split it rather than each earning all of it.
    const earnedEach = rewardAmountDecimal && together
      ? rewardAmountDecimal.div(earners.length).toDecimalPlaces(2, Prisma.Decimal.ROUND_DOWN)
      : rewardAmountDecimal;

    const result = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.choreInstance.update({
        where: { id: instanceId },
        data: {
          status: 'approved',
          approvedAt: new Date(),
          approvedByUserId: actor.id,
          rewardAmount: rewardAmountDecimal,
          photoKeys: Prisma.DbNull,
        },
      });

      if (hasReward && earnedEach) {
        await tx.moneyLedger.createMany({
          data: earners.map(({ id: userId }) => ({
            tenantId,
            userId,
            type: 'earn',
            amount: earnedEach,
            instanceId,
          })),
        });
      }

      return updated;
    });

    await this.proofs.removeForInstances([instanceId]);

    const reward = hasReward && earnedEach ? earnedEach.toString() : null;
    // Parents earn nothing, so a message with an amount is only for the kids.
    const told = reward ? earners.map((e) => e.id) : creditedUsers;
    // A parent approving their own chore doesn't need to be told.
    void this.push.sendToUsers(told.filter((id) => id !== actor.id), 'approved', (locale) => ({
      ...notificationText.approved(locale, choreName(instance.chore, locale), reward),
      url: '/child',
    }));

    return result;
  }

  async reject(tenantId: string, instanceId: string, actor: RequestUser, body: RejectInstanceDto) {
    const instance = await this.getInstanceOrThrow(tenantId, instanceId);
    if (!actor.isAdmin) throw new ForbiddenException('Admin is required to reject');
    if (instance.status !== 'done') throw new BadRequestException('Only done instances can be rejected');

    const doneUserIds = [...activeDoneUserIds(instance)];

    const result = await this.prisma.$transaction(async (tx) => {
      await tx.choreCompletion.updateMany({
        where: { instanceId, undoneAt: null },
        data: { undoneAt: new Date() },
      });
      return tx.choreInstance.update({ where: { id: instanceId }, data: { status: 'assigned', photoKeys: Prisma.DbNull } });
    });

    await this.proofs.removeForInstances([instanceId]);

    // A parent rejecting their own chore doesn't need to be told.
    void this.push.sendToUsers(doneUserIds.filter((id) => id !== actor.id), 'rejected', (locale) => ({
      ...notificationText.rejected(locale, choreName(instance.chore, locale), body.reason ?? null),
      url: '/child',
    }));

    return result;
  }

  // Cancels one occurrence. The slot is remembered so the series doesn't regenerate it,
  // and later occurrences (and who they're assigned to) stay as they are.
  async remove(tenantId: string, instanceId: string, actor: RequestUser) {
    const instance = await this.getInstanceOrThrow(tenantId, instanceId);
    if (instance.status === 'approved') throw new BadRequestException('Approved instances cannot be removed');
    await this.prisma.$transaction([
      this.prisma.skippedOccurrence.upsert({
        where: { choreId_occurrenceAt: { choreId: instance.choreId, occurrenceAt: instance.dueAt } },
        create: { choreId: instance.choreId, occurrenceAt: instance.dueAt, kind: 'cancelled' },
        update: { kind: 'cancelled' },
      }),
      this.prisma.choreInstance.delete({ where: { id: instanceId } }),
    ]);
    await this.proofs.removeForInstances([instanceId]);

    // Only worth telling about something that hasn't already passed.
    if (instance.dueAt.getTime() >= DateTime.now().setZone(TZ).startOf('day').toMillis()) {
      void this.push.sendToUsers(
        instance.assignments.map((a) => a.userId).filter((id) => id !== actor.id),
        'choreChanges',
        (locale) => ({ ...notificationText.choreCancelled(locale, choreName(instance.chore, locale), whenText(instance.dueAt, locale)), url: '/child' }),
      );
    }
    return { ok: true };
  }

  async update(tenantId: string, instanceId: string, patch: { dueAt?: string; assigneeUserId?: string }, actor: RequestUser) {
    const instance = await this.getInstanceOrThrow(tenantId, instanceId);
    if (instance.status === 'approved') {
      throw new BadRequestException('Approved instances cannot be edited');
    }

    if (patch.assigneeUserId) {
      const nextAssignee = await this.prisma.user.findFirst({
        where: {
          id: patch.assigneeUserId,
          tenantId,
          isActive: true,
        },
        select: { id: true },
      });
      if (!nextAssignee) {
        throw new BadRequestException('Assignee must be an active member of this family');
      }
    }

    const dueAt = patch.dueAt ? new Date(patch.dueAt) : undefined;
    if (dueAt && Number.isNaN(dueAt.getTime())) {
      throw new BadRequestException('Invalid dueAt');
    }

    try {
      const updated = await this.prisma.$transaction(async (tx) => {
        if (patch.assigneeUserId) {
          await tx.choreCompletion.deleteMany({ where: { instanceId } });
          await tx.instanceAssignment.deleteMany({ where: { instanceId } });
          await tx.instanceAssignment.create({
            data: { instanceId, userId: patch.assigneeUserId! },
          });
        }

        // Moving it frees its scheduled slot; remember that so the series doesn't fill it again.
        if (dueAt && dueAt.getTime() !== instance.dueAt.getTime()) {
          await tx.skippedOccurrence.upsert({
            where: { choreId_occurrenceAt: { choreId: instance.choreId, occurrenceAt: instance.dueAt } },
            create: { choreId: instance.choreId, occurrenceAt: instance.dueAt, kind: 'moved' },
            update: {},
          });
          await tx.skippedOccurrence.deleteMany({ where: { choreId: instance.choreId, occurrenceAt: dueAt, kind: 'moved' } });
        }

        return tx.choreInstance.update({
          where: { id: instanceId },
          data: {
            dueAt,
            status: patch.assigneeUserId ? 'assigned' : undefined,
            photoKeys: patch.assigneeUserId ? Prisma.DbNull : undefined,
            approvedAt: null,
            approvedByUserId: null,
          },
          include: {
            chore: true,
            assignments: { include: { user: true } },
            completions: true,
          },
        });
      });

      if (patch.assigneeUserId) await this.proofs.removeForInstances([instanceId]);
      this.notifyChanged(instance, updated, actor);

      const doneByUserId: Record<string, { doneAt: string; undoneAt: string | null }> = {};
      for (const completion of updated.completions) {
        doneByUserId[completion.userId] = {
          doneAt: completion.doneAt.toISOString(),
          undoneAt: completion.undoneAt ? completion.undoneAt.toISOString() : null,
        };
      }

      return {
        id: updated.id,
        choreId: updated.choreId,
        chore: {
          title_en: updated.chore.title_en,
          title_he: updated.chore.title_he,
          hasReward: updated.chore.hasReward,
          description: updated.chore.description,
        },
        dueAt: updated.dueAt.toISOString(),
        status: updated.status,
        approvedAt: updated.approvedAt ? updated.approvedAt.toISOString() : null,
        rewardAmount: updated.rewardAmount?.toString() ?? null,
        assignments: updated.assignments.map((a) => ({
          userId: a.userId,
          displayName: a.user.displayName,
          locale: a.user.locale,
        })),
        doneByUserId,
      };
    } catch (error: any) {
      if (error?.code === 'P2002') {
        throw new BadRequestException('Another occurrence already exists at this due date/time');
      }
      throw error;
    }
  }
  // Tell the people on it what changed: whoever lost it hears it's cancelled for them, whoever got it hears it's theirs,
  // and whoever kept it hears the new time.
  private notifyChanged(
    before: { dueAt: Date; assignments: Array<{ userId: string }>; chore: { title_en: string; title_he: string } },
    after: { dueAt: Date; assignments: Array<{ userId: string }> },
    actor: RequestUser,
  ) {
    const was = new Set(before.assignments.map((a) => a.userId));
    const now = new Set(after.assignments.map((a) => a.userId));
    const notMe = (id: string) => id !== actor.id;
    const moved = before.dueAt.getTime() !== after.dueAt.getTime();
    const chore = before.chore;
    const removed = [...was].filter((id) => !now.has(id)).filter(notMe);
    const added = [...now].filter((id) => !was.has(id)).filter(notMe);
    const kept = moved ? [...now].filter((id) => was.has(id)).filter(notMe) : [];
    void this.push.sendToUsers(removed, 'choreChanges', (locale) => ({
      ...notificationText.choreCancelled(locale, choreName(chore, locale), whenText(before.dueAt, locale)), url: '/child',
    }));
    void this.push.sendToUsers(added, 'choreChanges', (locale) => ({
      ...notificationText.choreAssigned(locale, choreName(chore, locale), whenText(after.dueAt, locale)), url: '/child',
    }));
    void this.push.sendToUsers(kept, 'choreChanges', (locale) => ({
      ...notificationText.choreMoved(locale, choreName(chore, locale), whenText(after.dueAt, locale)), url: '/child',
    }));
  }
}
