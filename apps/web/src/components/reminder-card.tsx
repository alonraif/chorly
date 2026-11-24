'use client';

import { useCallback, useState } from 'react';
import { api } from '../lib/api';
import { firstName, relativeTime } from '../lib/format';
import { t } from '../lib/i18n';
import { dayLabel, repeatLabel, todayIso, upcomingDay, whenSummary, type Reminder } from '../lib/reminders';
import { useSession } from '../lib/session';
import { Avatar } from './avatar';
import { Icon } from './icon';
import { errorMessage, Sheet, useUi } from './ui';

// Close (done or dismissed, the same thing), take it back, or cancel one you set. Updates the list
// right away and reloads after; a close comes with an Undo in the details sheet for a day.
export function useReminderActions(setList: (fn: (prev: Reminder[]) => Reminder[]) => void, reload: () => void) {
  const { toast, confirm } = useUi();
  const [busy, setBusy] = useState<Set<string>>(new Set());

  const run = useCallback(
    async (r: Reminder, path: string, optimistic: Partial<Reminder>, done?: string) => {
      if (busy.has(r.id)) return;
      setBusy((prev) => new Set(prev).add(r.id));
      setList((prev) => prev.map((x) => (x.id === r.id ? { ...x, ...optimistic } : x)));
      try {
        await api.post(`/reminders/${r.id}/${path}`, {});
        if (done) toast(done);
      } catch (err) {
        toast(errorMessage(err, t('reminders.couldNotUpdate')), 'error');
      } finally {
        setBusy((prev) => {
          const next = new Set(prev);
          next.delete(r.id);
          return next;
        });
        reload();
      }
    },
    [busy, setList, reload, toast],
  );

  const close = useCallback((r: Reminder) => run(r, 'close', { open: false, overdue: false, closedAt: new Date().toISOString() }), [run]);
  const reopen = useCallback((r: Reminder) => run(r, 'reopen', { open: true, closedAt: null }, t('reminders.reopened')), [run]);

  const cancel = useCallback(
    async (r: Reminder) => {
      const ok = await confirm({ title: t('reminders.cancelTitle', { title: r.title }), body: t('reminders.cancelBody'), confirmLabel: t('reminders.cancelConfirm'), danger: true });
      if (!ok) return false;
      try {
        await api.delete(`/reminders/${r.id}`);
        setList((prev) => prev.filter((x) => x.id !== r.id));
        toast(t('reminders.cancelled'));
        return true;
      } catch (err) {
        toast(errorMessage(err, t('reminders.couldNotUpdate')), 'error');
        return false;
      } finally {
        reload();
      }
    },
    [confirm, setList, reload, toast],
  );

  return { close, reopen, cancel, busy };
}

// "From Dad", "For Noa", "Dad → Noa", or nothing for your own note to yourself.
function whoLine(r: Reminder, meId: string, nameOf: (id: string) => string) {
  if (r.createdById === r.assigneeId) return r.assigneeId === meId ? null : t('reminders.forName', { name: nameOf(r.assigneeId) });
  if (r.assigneeId === meId) return t('reminders.fromName', { name: nameOf(r.createdById) });
  if (r.createdById === meId) return t('reminders.forName', { name: nameOf(r.assigneeId) });
  return t('reminders.fromTo', { from: nameOf(r.createdById), to: nameOf(r.assigneeId) });
}

function statusLine(r: Reminder) {
  if (!r.open) {
    const next = upcomingDay(r);
    if (r.closedAt && Date.now() - Date.parse(r.closedAt) < 24 * 60 * 60 * 1000) return t('reminders.closedAgo', { ago: relativeTime(r.closedAt) });
    return next ? dayLabel(next, r.when.type === 'repeat' ? r.when.time : null) : '';
  }
  if (!r.day) return t('reminders.noDueTime');
  const time = r.when.type === 'none' ? null : r.when.time;
  const label = dayLabel(r.day, time);
  return r.overdue ? (r.day < todayIso() ? t('reminders.missedOn', { when: label }) : t('reminders.overdueAt', { when: label })) : label;
}

export function ReminderCard({
  reminder: r,
  onOpen,
  onClose,
  busy,
  compact,
}: {
  reminder: Reminder;
  onOpen: (r: Reminder) => void;
  onClose: (r: Reminder) => void;
  busy?: boolean;
  compact?: boolean;
}) {
  const { me, people } = useSession();
  const nameOf = (id: string) => firstName(people.find((p) => p.id === id)?.displayName || '?');
  const mine = r.assigneeId === me.id;
  const closed = !r.open;
  const canCheck = mine && r.open && !busy;
  const who = whoLine(r, me.id, nameOf);
  const assignee = people.find((p) => p.id === r.assigneeId);
  const sub = [statusLine(r), who].filter(Boolean).join(' · ');
  return (
    <li className={`reminder-card ${compact ? 'is-compact' : ''} ${closed ? 'is-closed' : ''} ${r.overdue ? 'is-overdue' : ''}`}>
      <button
        type="button"
        className="kid-check reminder-check"
        onClick={() => canCheck && onClose(r)}
        disabled={!canCheck}
        aria-pressed={closed}
        aria-label={mine ? t('reminders.closeOne', { title: r.title }) : t('reminders.onlyAssignee', { name: nameOf(r.assigneeId) })}
      >
        <Icon name="check" size={compact ? 16 : 20} />
      </button>
      <button type="button" className="reminder-main" onClick={() => onOpen(r)}>
        <span className="reminder-title">
          {r.when.type === 'repeat' && <Icon name="repeat" size={14} />}
          <bdi>{r.title}</bdi>
        </span>
        {sub && <span className="reminder-sub">{sub}</span>}
        {r.note && !compact && <span className="reminder-note"><bdi>{r.note}</bdi></span>}
      </button>
      {!mine && assignee && <Avatar user={assignee} size={compact ? 26 : 30} />}
    </li>
  );
}

// Everything about one reminder, with what this member may do to it.
export function ReminderSheet({
  reminder: r,
  onDismiss,
  onCloseReminder,
  onReopen,
  onEdit,
  onCancel,
}: {
  reminder: Reminder | null;
  onDismiss: () => void;
  onCloseReminder: (r: Reminder) => void;
  onReopen: (r: Reminder) => void;
  onEdit: (r: Reminder) => void;
  onCancel: (r: Reminder) => void;
}) {
  const { me, people } = useSession();
  if (!r) return null;
  const person = (id: string) => people.find((p) => p.id === id);
  const nameOf = (id: string) => (id === me.id ? t('reminders.me') : firstName(person(id)?.displayName || '?'));
  const isAssignee = r.assigneeId === me.id;
  const isCreator = r.createdById === me.id;
  const recentlyClosed = !r.open && !!r.closedAt && Date.now() - Date.parse(r.closedAt) < 24 * 60 * 60 * 1000;
  const next = upcomingDay(r);
  const time = r.when.type === 'none' ? null : r.when.time;

  return (
    <Sheet
      open
      onClose={onDismiss}
      title={<bdi>{r.title}</bdi>}
      subtitle={r.when.type === 'repeat' ? repeatLabel(r.when.repeat, r.when.time) : whenSummary(r.when)}
      size="sm"
      footer={
        <>
          {isCreator && (
            <button type="button" className="btn btn-ghost-danger" onClick={() => onCancel(r)}>
              <Icon name="trash" size={18} /> {t('reminders.cancelReminder')}
            </button>
          )}
          <span className="spacer" />
          {isCreator && (
            <button type="button" className="btn btn-secondary" onClick={() => onEdit(r)}>
              <Icon name="edit" size={18} /> {t('common.edit')}
            </button>
          )}
          {isAssignee && r.open && (
            <button type="button" className="btn btn-primary" onClick={() => onCloseReminder(r)}>
              <Icon name="check" size={18} /> {t('reminders.closeAction')}
            </button>
          )}
          {isAssignee && recentlyClosed && (
            <button type="button" className="btn btn-secondary" onClick={() => onReopen(r)}>
              {t('reminders.undo')}
            </button>
          )}
        </>
      }
    >
      <div className="stack">
        <div className="reminder-people">
          <span className="reminder-person">
            <Avatar user={person(r.createdById) || { id: r.createdById, displayName: '?' }} size={28} />
            <span>
              <span className="small muted">{t('reminders.setBy')}</span>
              <strong>{nameOf(r.createdById)}</strong>
            </span>
          </span>
          <Icon name="arrowRight" size={18} />
          <span className="reminder-person">
            <Avatar user={person(r.assigneeId) || { id: r.assigneeId, displayName: '?' }} size={28} />
            <span>
              <span className="small muted">{t('reminders.forLabel')}</span>
              <strong>{nameOf(r.assigneeId)}</strong>
            </span>
          </span>
        </div>
        {r.note && <p className="reminder-note-full"><bdi>{r.note}</bdi></p>}
        <p className="muted small">
          {r.open
            ? r.day
              ? r.overdue
                ? t('reminders.statusOverdue', { when: dayLabel(r.day, time) })
                : t('reminders.statusDue', { when: dayLabel(r.day, time) })
              : t('reminders.statusOpen')
            : recentlyClosed
              ? t('reminders.statusClosed', { ago: relativeTime(r.closedAt!) })
              : ''}
          {!r.open && next ? `${recentlyClosed ? ' · ' : ''}${t('reminders.statusNext', { when: dayLabel(next, time) })}` : ''}
        </p>
        {!isAssignee && r.open && <p className="callout callout-info">{t('reminders.onlyAssigneeLong', { name: nameOf(r.assigneeId) })}</p>}
      </div>
    </Sheet>
  );
}
