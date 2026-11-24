import { DateTime } from 'luxon';
import type { ReminderRepeat, ReminderWhen } from '@chorly/shared';
import { dayListLabel, friendlyDay, now, TZ, WEEKDAYS } from './format';
import { t } from './i18n';

export type { ReminderRepeat, ReminderWhen };

// As the API sends it: the reminder plus where it stands right now (see reminderState in @chorly/shared).
export type Reminder = {
  id: string;
  title: string;
  note: string | null;
  createdById: string;
  assigneeId: string;
  when: ReminderWhen;
  closedAt: string | null;
  createdAt: string;
  open: boolean;
  day: string | null;
  dueAt: string | null;
  overdue: boolean;
  nextDay: string | null;
};

export function todayIso() {
  return now().toISODate() || '';
}

// "Today · 17:00", "Thursday", "Tue, Dec 1 · 08:30"
export function dayLabel(day: string, time?: string | null) {
  const label = friendlyDay(DateTime.fromISO(day, { zone: TZ }));
  return time ? `${label} · ${time}` : label;
}

export function repeatLabel(repeat: ReminderRepeat, time?: string | null) {
  const base =
    repeat.freq === 'daily'
      ? t('sched.everyDay')
      : repeat.freq === 'weekly'
        ? dayListLabel(repeat.days.map((d) => WEEKDAYS[d].code))
        : t('reminders.monthlyOn', { day: repeat.day });
  return time ? t('sched.at', { base, time }) : base;
}

export function whenSummary(when: ReminderWhen) {
  if (when.type === 'none') return t('reminders.noDueTime');
  if (when.type === 'once') return dayLabel(when.date, when.time);
  return repeatLabel(when.repeat, when.time);
}

// Due now or before (or with no due time), as opposed to a one-off still ahead or a repeat between occurrences.
export function isCurrent(r: Reminder) {
  return r.open && (!r.day || r.day <= todayIso());
}

// What comes next: a one-off still ahead, or the next occurrence of a repeating one that isn't open now.
export function upcomingDay(r: Reminder) {
  if (r.open) return r.day && r.day > todayIso() ? r.day : null;
  return r.when.type === 'repeat' ? r.nextDay : null;
}

export function recentlyClosed(r: Reminder) {
  return !r.open && !!r.closedAt && DateTime.fromISO(r.closedAt) > DateTime.now().minus({ days: 1 });
}

export function byDue(a: Reminder, b: Reminder) {
  const key = (r: Reminder) => r.dueAt || `~${r.createdAt}`;
  return key(a).localeCompare(key(b));
}
