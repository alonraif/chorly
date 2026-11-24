import { DateTime } from 'luxon';
import { describe, expect, it } from 'vitest';
import { lastReminderDay, nextReminderDay, reminderState, reminderVisibleToKids, reminderNotifyAt, type ReminderRecord } from '../src/reminders';

const Z = 'Asia/Jerusalem';
const at = (iso: string) => DateTime.fromISO(iso, { zone: Z });
const rec = (r: Partial<ReminderRecord>): ReminderRecord => ({ dueDate: null, dueTime: null, repeat: null, closedOn: null, closedAt: null, ...r });

// 2026-11-24 is a Tuesday.
const drums = rec({ dueDate: '2026-11-01', dueTime: '17:00', repeat: { freq: 'weekly', days: [2] } });

describe('repeating days', () => {
  it('finds the latest and next weekly day', () => {
    expect(lastReminderDay(drums, '2026-11-24', Z)).toBe('2026-11-24');
    expect(lastReminderDay(drums, '2026-11-26', Z)).toBe('2026-11-24');
    expect(nextReminderDay(drums, '2026-11-24', Z)).toBe('2026-12-01');
  });
  it('does not start before the first day', () => {
    const later = rec({ ...drums, dueDate: '2026-11-25' });
    expect(lastReminderDay(later, '2026-11-24', Z)).toBeNull();
    expect(nextReminderDay(later, '2026-11-20', Z)).toBe('2026-12-01');
  });
  it('puts day 31 on the last day of a short month', () => {
    const monthly = rec({ dueDate: '2026-01-01', repeat: { freq: 'monthly', day: 31 } });
    expect(lastReminderDay(monthly, '2026-11-30', Z)).toBe('2026-11-30');
    expect(nextReminderDay(monthly, '2026-11-30', Z)).toBe('2026-12-31');
  });
});

describe('reminderState', () => {
  it('opens a repeating reminder on its day and keeps it open until closed', () => {
    const fresh = rec({ ...drums, dueDate: '2026-11-18' });
    expect(reminderState(fresh, at('2026-11-23T12:00'), Z)).toMatchObject({ open: false, nextDay: '2026-11-24' });
    // A missed one stays open, overdue, until it's closed or the next one takes its place.
    expect(reminderState(drums, at('2026-11-23T12:00'), Z)).toMatchObject({ open: true, day: '2026-11-17', overdue: true });
    expect(reminderState(drums, at('2026-11-24T09:00'), Z)).toMatchObject({ open: true, day: '2026-11-24', overdue: false });
    expect(reminderState(drums, at('2026-11-24T18:00'), Z)).toMatchObject({ open: true, overdue: true });
    expect(reminderState(drums, at('2026-11-27T09:00'), Z)).toMatchObject({ open: true, day: '2026-11-24' });
  });
  it('stays closed until the next occurrence', () => {
    const closed = { ...drums, closedOn: '2026-11-24', closedAt: new Date() };
    expect(reminderState(closed, at('2026-11-26T09:00'), Z)).toMatchObject({ open: false, day: '2026-11-24', nextDay: '2026-12-01' });
    expect(reminderState(closed, at('2026-12-01T09:00'), Z)).toMatchObject({ open: true, day: '2026-12-01' });
  });
  it('keeps one-offs open from the start, overdue only after their day when all-day', () => {
    const once = rec({ dueDate: '2026-11-26' });
    expect(reminderState(once, at('2026-11-24T09:00'), Z)).toMatchObject({ open: true, overdue: false });
    expect(reminderState(once, at('2026-11-26T23:00'), Z)).toMatchObject({ overdue: false });
    expect(reminderState(once, at('2026-11-27T00:30'), Z)).toMatchObject({ overdue: true });
    expect(reminderState(rec({}), at('2026-11-24T09:00'), Z)).toMatchObject({ open: true, day: null, overdue: false });
    expect(reminderState(rec({ closedAt: new Date() }), at('2026-11-24T09:00'), Z).open).toBe(false);
  });
});

describe('notify time', () => {
  it('uses the time, or the morning for all-day reminders', () => {
    expect(reminderNotifyAt('2026-11-24', '17:00', Z).toISO()).toBe('2026-11-24T17:00:00.000+02:00');
    expect(reminderNotifyAt('2026-11-24', null, Z).toFormat('HH:mm')).toBe('08:00');
  });
});

describe('visibility', () => {
  it('hides only grown-ups’ reminders to grown-ups from kids', () => {
    expect(reminderVisibleToKids('parent', 'parent')).toBe(false);
    expect(reminderVisibleToKids('parent', 'child')).toBe(true);
    expect(reminderVisibleToKids('child', 'parent')).toBe(true);
    expect(reminderVisibleToKids('child', 'child')).toBe(true);
  });
});
