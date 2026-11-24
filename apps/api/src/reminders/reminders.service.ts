import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, type Reminder, type User } from '@prisma/client';
import {
  REMINDER_RECENT_MS,
  notificationText,
  reminderNotifyAt,
  reminderState,
  reminderTiming,
  reminderVisibleToKids,
  reminderWhen,
  reminderWhenText,
  type ReminderInput,
  type ReminderUpdate,
} from '@chorly/shared';
import { DateTime } from 'luxon';
import type { RequestUser } from '../common/session/session.types';
import { PrismaService } from '../prisma.service';
import { PushService } from '../push/push.service';

const TZ = process.env.TIMEZONE || 'Asia/Jerusalem';
const REMINDERS_URL = '/reminders';

type Person = Pick<User, 'id' | 'displayName' | 'role'>;
type Row = Reminder & { createdBy: Person; assignee: Person };

const PERSON = { select: { id: true, displayName: true, role: true } } as const;

function firstName(name: string) {
  return name.trim().split(/\s+/)[0] || name;
}

@Injectable()
export class RemindersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly push: PushService,
  ) {}

  private view(row: Row, now: DateTime) {
    return {
      id: row.id,
      title: row.title,
      note: row.note,
      createdById: row.createdById,
      assigneeId: row.assigneeId,
      when: reminderWhen(row),
      closedAt: row.closedAt,
      createdAt: row.createdAt,
      ...reminderState(row, now, TZ),
    };
  }

  private visible(user: RequestUser, row: Row) {
    return user.role !== 'child' || reminderVisibleToKids(row.createdBy.role, row.assignee.role);
  }

  // Open reminders, repeating ones (open or not, for "coming up"), and what was closed in the last day.
  async list(user: RequestUser) {
    const now = DateTime.now();
    const rows = await this.prisma.reminder.findMany({
      where: {
        tenantId: user.tenantId,
        cancelledAt: null,
        assignee: { isActive: true },
        OR: [{ closedAt: null }, { repeat: { not: Prisma.AnyNull } }, { closedAt: { gte: new Date(Date.now() - REMINDER_RECENT_MS) } }],
      },
      include: { createdBy: PERSON, assignee: PERSON },
      orderBy: { createdAt: 'asc' },
    });
    return rows.filter((row) => this.visible(user, row)).map((row) => this.view(row, now));
  }

  private async find(user: RequestUser, id: string) {
    const row = await this.prisma.reminder.findFirst({
      where: { id, tenantId: user.tenantId, cancelledAt: null },
      include: { createdBy: PERSON, assignee: PERSON },
    });
    if (!row || !this.visible(user, row)) throw new NotFoundException('Reminder not found');
    return row;
  }

  private async assignee(user: RequestUser, assigneeId: string) {
    const member = await this.prisma.user.findFirst({
      where: { id: assigneeId, tenantId: user.tenantId, isActive: true },
      select: { id: true, displayName: true, role: true },
    });
    if (!member) throw new BadRequestException('No such family member');
    return member;
  }

  async create(user: RequestUser, body: ReminderInput) {
    await this.assignee(user, body.assigneeId);
    const timing = reminderTiming(body.when);
    // A repeating reminder set after its time today starts with the next occurrence, instead of
    // starting out late (or missed, when it starts on an earlier date).
    const now = DateTime.now();
    const first = reminderState({ ...timing, closedOn: null, closedAt: null }, now, TZ);
    const skipFirst = body.when.type === 'repeat' && first.open && first.overdue;
    const row = await this.prisma.reminder.create({
      data: {
        tenantId: user.tenantId,
        title: body.title,
        note: body.note || null,
        createdById: user.id,
        assigneeId: body.assigneeId,
        ...this.timingData(timing),
        ...(skipFirst ? { closedOn: first.day } : {}),
      },
      include: { createdBy: PERSON, assignee: PERSON },
    });
    void this.announce(user, row);
    return this.view(row, DateTime.now());
  }

  // The "it's time" push for an occurrence whose time already passed would only repeat the "new reminder" one.
  private timingData(timing: ReturnType<typeof reminderTiming>) {
    const now = DateTime.now();
    const state = reminderState({ ...timing, closedOn: null, closedAt: null }, now, TZ);
    const passed = state.day && state.day <= (now.setZone(TZ).toISODate() || '') && reminderNotifyAt(state.day, timing.dueTime, TZ) <= now;
    return {
      dueDate: timing.dueDate,
      dueTime: timing.dueTime,
      repeat: (timing.repeat ?? Prisma.DbNull) as Prisma.InputJsonValue,
      notifiedOn: passed ? state.day : null,
    };
  }

  async update(user: RequestUser, id: string, body: ReminderUpdate) {
    const row = await this.find(user, id);
    if (row.createdById !== user.id) throw new ForbiddenException('Only whoever set the reminder can change it');
    const data: Prisma.ReminderUncheckedUpdateInput = {};
    if (body.title !== undefined) data.title = body.title;
    if (body.note !== undefined) data.note = body.note || null;
    if (body.assigneeId !== undefined && body.assigneeId !== row.assigneeId) {
      await this.assignee(user, body.assigneeId);
      // Someone new starts from scratch.
      Object.assign(data, { assigneeId: body.assigneeId, closedAt: null, closedOn: null, prevClosedOn: null, notifiedOn: null });
    }
    if (body.when) {
      Object.assign(data, this.timingData(reminderTiming(body.when)));
    }
    const updated = await this.prisma.reminder.update({ where: { id }, data, include: { createdBy: PERSON, assignee: PERSON } });
    if (updated.assigneeId !== row.assigneeId) void this.announce(user, updated);
    return this.view(updated, DateTime.now());
  }

  async cancel(user: RequestUser, id: string) {
    const row = await this.find(user, id);
    if (row.createdById !== user.id) throw new ForbiddenException('Only whoever set the reminder can cancel it');
    await this.prisma.reminder.update({ where: { id }, data: { cancelledAt: new Date() } });
    return { ok: true };
  }

  // Checked or dismissed, it's the same: closed. Safe to send twice.
  async close(user: RequestUser, id: string) {
    const row = await this.find(user, id);
    if (row.assigneeId !== user.id) throw new ForbiddenException('Only the person it is for can close it');
    const now = DateTime.now();
    const state = reminderState(row, now, TZ);
    if (!state.open) return this.view(row, now);
    const isRepeat = reminderWhen(row).type === 'repeat';
    // Only from the state just read, so a double tap can't move the undo point.
    const { count } = await this.prisma.reminder.updateMany({
      where: { id, closedAt: row.closedAt, closedOn: row.closedOn },
      data: {
        closedAt: new Date(),
        closedOn: isRepeat ? state.day : row.dueDate ?? now.setZone(TZ).toISODate(),
        prevClosedOn: row.closedOn,
      },
    });
    const updated = await this.find(user, id);
    if (count > 0 && row.createdById !== user.id) {
      void this.push.sendToUsers([row.createdById], 'reminders', (locale) => ({
        ...notificationText.reminderClosed(locale, firstName(user.displayName), row.title),
        url: REMINDERS_URL,
      }));
    }
    return this.view(updated, DateTime.now());
  }

  async reopen(user: RequestUser, id: string) {
    const row = await this.find(user, id);
    if (row.assigneeId !== user.id) throw new ForbiddenException('Only the person it is for can reopen it');
    if (!row.closedAt) return this.view(row, DateTime.now());
    const updated = await this.prisma.reminder.update({
      where: { id },
      data: { closedAt: null, closedOn: row.prevClosedOn, prevClosedOn: null },
      include: { createdBy: PERSON, assignee: PERSON },
    });
    return this.view(updated, DateTime.now());
  }

  // Tells the assignee someone set them a reminder. Nobody needs telling about their own.
  private async announce(user: RequestUser, row: Row) {
    if (row.assigneeId === user.id) return;
    const when = reminderWhen(row);
    const state = reminderState(row, DateTime.now(), TZ);
    const day = when.type === 'repeat' ? (state.open ? state.day : state.nextDay) : when.type === 'once' ? when.date : null;
    await this.push.sendToUsers([row.assigneeId], 'reminders', (locale) => ({
      ...notificationText.reminderNew(locale, firstName(user.displayName), row.title, day ? reminderWhenText(day, row.dueTime, locale, TZ) : null),
      url: REMINDERS_URL,
    }));
  }
}
