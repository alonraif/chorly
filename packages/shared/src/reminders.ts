import { DateTime } from 'luxon';
import { z } from 'zod';
import type { Locale } from './types';

// A reminder (or task) is a note from one family member to another, or to themselves: "bring your gym
// clothes", "drum lesson". Unlike a chore it has one assignee, needs no approval and pays nothing.
// Only the assignee closes it, only the creator changes or cancels it.
//
// Dates are local calendar dates (YYYY-MM-DD) and times local "HH:MM", in the family's time zone.
// A repeating reminder has at most one occurrence a day, so a closed occurrence is kept as its date.

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

// Weekdays are 0 (Sunday) … 6 (Saturday). A monthly day past the end of a short month falls on its last day.
export const ReminderRepeatSchema = z.discriminatedUnion('freq', [
  z.object({ freq: z.literal('daily') }).strict(),
  z.object({ freq: z.literal('weekly'), days: z.array(z.number().int().min(0).max(6)).min(1).max(7) }).strict(),
  z.object({ freq: z.literal('monthly'), day: z.number().int().min(1).max(31) }).strict(),
]);
export type ReminderRepeat = z.infer<typeof ReminderRepeatSchema>;

// 'none': no due time, open until closed. 'once': on a date, optionally at a time. 'repeat': from `date` on.
export const ReminderWhenSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('none') }).strict(),
  z.object({ type: z.literal('once'), date: isoDate, time: hhmm.nullish() }).strict(),
  z.object({ type: z.literal('repeat'), repeat: ReminderRepeatSchema, date: isoDate, time: hhmm.nullish() }).strict(),
]);
export type ReminderWhen = z.infer<typeof ReminderWhenSchema>;

export const ReminderInputSchema = z
  .object({
    title: z.string().trim().min(1).max(120),
    note: z.string().trim().max(500).nullish(),
    assigneeId: z.string().min(1),
    when: ReminderWhenSchema,
  })
  .strict();
export type ReminderInput = z.infer<typeof ReminderInputSchema>;

export const ReminderUpdateSchema = ReminderInputSchema.partial().strict();
export type ReminderUpdate = z.infer<typeof ReminderUpdateSchema>;

// All-day reminders are announced at this local time on their day.
export const REMINDER_ALL_DAY_NOTIFY = '08:00';
// Closed reminders stay in view this long, so a mistaken tap can be taken back.
export const REMINDER_RECENT_MS = 24 * 60 * 60 * 1000;

// The stored shape: `dueDate` is the date of a one-off, or the first day of a repeating one.
export type ReminderTiming = {
  dueDate: string | null;
  dueTime: string | null;
  repeat: unknown;
};
export type ReminderRecord = ReminderTiming & {
  closedOn: string | null;
  closedAt: Date | null;
};

export function reminderWhen(r: ReminderTiming): ReminderWhen {
  const repeat = r.repeat ? ReminderRepeatSchema.safeParse(r.repeat) : null;
  if (repeat?.success && r.dueDate) return { type: 'repeat', repeat: repeat.data, date: r.dueDate, time: r.dueTime };
  if (r.dueDate) return { type: 'once', date: r.dueDate, time: r.dueTime };
  return { type: 'none' };
}

export function reminderTiming(when: ReminderWhen): ReminderTiming {
  if (when.type === 'none') return { dueDate: null, dueTime: null, repeat: null };
  if (when.type === 'once') return { dueDate: when.date, dueTime: when.time ?? null, repeat: null };
  return { dueDate: when.date, dueTime: when.time ?? null, repeat: when.repeat };
}

function day(iso: string, tz: string) {
  return DateTime.fromISO(iso, { zone: tz }).startOf('day');
}

function matches(repeat: ReminderRepeat, d: DateTime) {
  if (repeat.freq === 'daily') return true;
  if (repeat.freq === 'weekly') return repeat.days.includes(d.weekday % 7);
  return d.day === Math.min(repeat.day, d.daysInMonth ?? 31);
}

// The latest day on or before `todayIso` the reminder falls on, not before it starts.
export function lastReminderDay(r: ReminderTiming, todayIso: string, tz: string): string | null {
  const when = reminderWhen(r);
  if (when.type === 'none') return null;
  if (when.type === 'once') return when.date <= todayIso ? when.date : null;
  const start = day(when.date, tz);
  let d = day(todayIso, tz);
  for (let i = 0; i <= 31 && d >= start; i += 1, d = d.minus({ days: 1 })) {
    if (matches(when.repeat, d)) return d.toISODate();
  }
  return null;
}

// The first day after `todayIso` the reminder falls on.
export function nextReminderDay(r: ReminderTiming, todayIso: string, tz: string): string | null {
  const when = reminderWhen(r);
  if (when.type === 'none') return null;
  if (when.type === 'once') return when.date > todayIso ? when.date : null;
  const start = day(when.date, tz);
  let d = day(todayIso, tz).plus({ days: 1 });
  if (d < start) d = start;
  for (let i = 0; i < 62; i += 1, d = d.plus({ days: 1 })) {
    if (matches(when.repeat, d)) return d.toISODate();
  }
  return null;
}

// The moment an occurrence is due: its time, or the start of its day for an all-day one.
export function reminderDueAt(dayIso: string, time: string | null, tz: string) {
  const [hour, minute] = (time || '00:00').split(':').map(Number);
  return day(dayIso, tz).set({ hour, minute });
}

// When the assignee gets the "it's time" push for an occurrence.
export function reminderNotifyAt(dayIso: string, time: string | null, tz: string) {
  return reminderDueAt(dayIso, time || REMINDER_ALL_DAY_NOTIFY, tz);
}

export type ReminderState = {
  // Waiting for the assignee. A repeating reminder is open only from the day of its occurrence.
  open: boolean;
  // The occurrence this is about: the open one, or else the one closed last. Null for no due time.
  day: string | null;
  dueAt: string | null;
  overdue: boolean;
  // The following occurrence of a repeating reminder, or a one-off still ahead.
  nextDay: string | null;
};

export function reminderState(r: ReminderRecord, now: DateTime, tz: string): ReminderState {
  const local = now.setZone(tz);
  const todayIso = local.toISODate() || '';
  const when = reminderWhen(r);
  const dueAtOf = (d: string | null) => (d ? reminderDueAt(d, r.dueTime, tz) : null);
  const overdueOf = (d: string | null) => {
    if (!d) return false;
    return r.dueTime ? dueAtOf(d)! < local : d < todayIso;
  };

  if (when.type !== 'repeat') {
    const open = !r.closedAt;
    const d = when.type === 'once' ? when.date : null;
    return { open, day: d, dueAt: dueAtOf(d)?.toUTC().toISO() ?? null, overdue: open && overdueOf(d), nextDay: null };
  }

  const last = lastReminderDay(r, todayIso, tz);
  const open = !!last && (!r.closedOn || last > r.closedOn);
  const d = open ? last : r.closedOn;
  return {
    open,
    day: d,
    dueAt: dueAtOf(d)?.toUTC().toISO() ?? null,
    overdue: open && overdueOf(last),
    nextDay: nextReminderDay(r, todayIso, tz),
  };
}

// "today", "tomorrow at 17:00", "Thu 12/11 at 17:00", in the recipient's language.
export function reminderWhenText(dayIso: string, time: string | null, locale: Locale, tz: string, now = DateTime.now()) {
  const d = day(dayIso, tz).setLocale(locale === 'he' ? 'he' : 'en');
  const today = now.setZone(tz).startOf('day');
  const diff = Math.round(d.diff(today, 'days').days);
  const label =
    diff === 0 ? (locale === 'he' ? 'היום' : 'today') : diff === 1 ? (locale === 'he' ? 'מחר' : 'tomorrow') : d.toFormat('ccc d/M');
  if (!time) return label;
  return locale === 'he' ? `${label} ב-${time}` : `${label} at ${time}`;
}

// Kids don't see what grown-ups set for each other or for themselves. Everything else is open to the family.
export function reminderVisibleToKids(creatorRole: string, assigneeRole: string) {
  return creatorRole === 'child' || assigneeRole === 'child';
}
