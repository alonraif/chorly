'use client';

import { FormEvent, useEffect, useState } from 'react';
import { api } from '../lib/api';
import { firstName, weekdayName, WEEKDAYS } from '../lib/format';
import { t } from '../lib/i18n';
import { repeatLabel, todayIso, whenSummary, type Reminder, type ReminderRepeat, type ReminderWhen } from '../lib/reminders';
import { useSession } from '../lib/session';
import { Avatar } from './avatar';
import { Icon } from './icon';
import { errorMessage, Segmented, Sheet, useUi } from './ui';

type WhenType = ReminderWhen['type'];
type Freq = ReminderRepeat['freq'];

type Draft = {
  title: string;
  note: string;
  assigneeId: string;
  type: WhenType;
  date: string;
  time: string;
  freq: Freq;
  days: number[];
  monthDay: number;
};

function draftFrom(reminder: Reminder | null, defaultAssignee: string): Draft {
  const today = todayIso();
  const base: Draft = {
    title: '',
    note: '',
    assigneeId: defaultAssignee,
    type: 'none',
    date: today,
    time: '',
    freq: 'weekly',
    days: [new Date().getDay()],
    monthDay: Number(today.slice(8, 10)),
  };
  if (!reminder) return base;
  const when = reminder.when;
  const next: Draft = { ...base, title: reminder.title, note: reminder.note || '', assigneeId: reminder.assigneeId, type: when.type };
  if (when.type === 'none') return next;
  next.date = when.date;
  next.time = when.time || '';
  if (when.type === 'repeat') {
    next.freq = when.repeat.freq;
    if (when.repeat.freq === 'weekly') next.days = when.repeat.days;
    if (when.repeat.freq === 'monthly') next.monthDay = when.repeat.day;
  }
  return next;
}

function buildWhen(d: Draft): ReminderWhen {
  const time = d.time || null;
  if (d.type === 'none') return { type: 'none' };
  if (d.type === 'once') return { type: 'once', date: d.date, time };
  const repeat: ReminderRepeat =
    d.freq === 'daily' ? { freq: 'daily' } : d.freq === 'weekly' ? { freq: 'weekly', days: [...d.days].sort() } : { freq: 'monthly', day: d.monthDay };
  return { type: 'repeat', repeat, date: d.date, time };
}

// New reminder, or changes to one you set. `forId` picks who it's for when starting from someone's page.
export function ReminderEditor({
  open,
  reminder,
  forId,
  onClose,
  onSaved,
}: {
  open: boolean;
  reminder?: Reminder | null;
  forId?: string | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { me, people } = useSession();
  const { toast } = useUi();
  const isEdit = !!reminder;
  const [draft, setDraft] = useState<Draft>(() => draftFrom(null, me.id));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setError('');
    setDraft(draftFrom(reminder ?? null, forId || me.id));
  }, [open, reminder, forId, me.id]);

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft((prev) => ({ ...prev, [key]: value }));

  function toggleDay(day: number) {
    setDraft((prev) => ({ ...prev, days: prev.days.includes(day) ? prev.days.filter((d) => d !== day) : [...prev.days, day] }));
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');
    const title = draft.title.trim();
    if (!title) return setError(t('reminders.errTitle'));
    if (draft.type !== 'none' && !draft.date) return setError(t('editor.errDate'));
    if (draft.type === 'repeat' && draft.freq === 'weekly' && draft.days.length === 0) return setError(t('editor.errDay'));
    const body = { title, note: draft.note.trim() || null, assigneeId: draft.assigneeId, when: buildWhen(draft) };
    setSaving(true);
    try {
      if (isEdit) {
        await api.patch(`/reminders/${reminder!.id}`, body);
        toast(t('reminders.saved'));
      } else {
        await api.post('/reminders', body);
        const person = people.find((p) => p.id === draft.assigneeId);
        toast(draft.assigneeId === me.id || !person ? t('reminders.addedSelf') : t('reminders.added', { name: firstName(person.displayName) }));
      }
      onSaved();
      onClose();
    } catch (err) {
      setError(errorMessage(err, t('reminders.couldNotSave')));
    } finally {
      setSaving(false);
    }
  }

  const who = people.find((p) => p.id === draft.assigneeId);
  const summary = [
    who ? (who.id === me.id ? t('reminders.forYou') : t('reminders.forName', { name: firstName(who.displayName) })) : null,
    whenSummary(buildWhen(draft)),
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={isEdit ? t('reminders.editTitle') : t('reminders.new')}
      size="lg"
      footer={
        <>
          <span className="spacer" />
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button type="submit" form="reminder-editor" className="btn btn-primary" disabled={saving}>
            {saving ? t('common.saving') : isEdit ? t('editor.saveChanges') : t('reminders.add')}
          </button>
        </>
      }
    >
      <form id="reminder-editor" className="stack-lg" onSubmit={onSubmit} noValidate>
        <div className="field">
          <label className="field-label" htmlFor="reminder-title">{t('reminders.what')}</label>
          <input
            id="reminder-title"
            className="input input-lg"
            placeholder={t('reminders.whatPlaceholder')}
            value={draft.title}
            onChange={(e) => set('title', e.target.value)}
            maxLength={120}
            autoComplete="off"
            data-autofocus
          />
        </div>

        <div className="field">
          <span className="field-label">{t('reminders.forWhom')}</span>
          <div className="chip-row" role="radiogroup" aria-label={t('reminders.forWhom')}>
            {people.map((person) => {
              const on = draft.assigneeId === person.id;
              return (
                <button
                  key={person.id}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  className={`chip chip-person ${on ? 'is-on' : ''}`}
                  onClick={() => set('assigneeId', person.id)}
                >
                  <Avatar user={person} size={26} />
                  {person.id === me.id ? t('reminders.me') : firstName(person.displayName)}
                  {on && <Icon name="check" size={16} />}
                </button>
              );
            })}
          </div>
          <p className="field-hint">{t('reminders.whoClosesHint')}</p>
        </div>

        <div className="field">
          <span className="field-label">{t('reminders.when')}</span>
          <Segmented<WhenType>
            label={t('reminders.when')}
            value={draft.type}
            onChange={(v) => set('type', v)}
            options={[
              { value: 'none', label: t('reminders.whenNone') },
              { value: 'once', label: t('reminders.whenOnce') },
              { value: 'repeat', label: t('reminders.whenRepeat') },
            ]}
          />

          {draft.type === 'repeat' && (
            <>
              <Segmented<Freq>
                label={t('editor.howOftenLabel')}
                value={draft.freq}
                onChange={(v) => set('freq', v)}
                options={[
                  { value: 'daily', label: t('editor.daily') },
                  { value: 'weekly', label: t('editor.weekly') },
                  { value: 'monthly', label: t('editor.monthly') },
                ]}
              />
              {draft.freq === 'weekly' && (
                <div className="day-picker" role="group" aria-label={t('editor.days')}>
                  {WEEKDAYS.map((d, index) => {
                    const on = draft.days.includes(index);
                    return (
                      <button
                        key={d.code}
                        type="button"
                        className={`day-dot ${on ? 'is-on' : ''}`}
                        aria-pressed={on}
                        aria-label={weekdayName(d.code, 'long')}
                        onClick={() => toggleDay(index)}
                      >
                        {weekdayName(d.code, 'short')}
                      </button>
                    );
                  })}
                </div>
              )}
              {draft.freq === 'monthly' && (
                <label className="field">
                  <span className="field-label-sm">{t('reminders.dayOfMonth')}</span>
                  <select className="input" value={draft.monthDay} onChange={(e) => set('monthDay', Number(e.target.value))}>
                    {Array.from({ length: 31 }, (_, i) => i + 1).map((n) => (
                      <option key={n} value={n}>
                        {repeatLabel({ freq: 'monthly', day: n })}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </>
          )}

          {draft.type !== 'none' && (
            <div className="row-2">
              <label className="field">
                <span className="field-label-sm">{draft.type === 'repeat' ? t('reminders.starting') : t('editor.date')}</span>
                <input className="input" type="date" value={draft.date} onChange={(e) => set('date', e.target.value)} />
              </label>
              <label className="field">
                <span className="field-label-sm">{t('reminders.time')}</span>
                <input className="input" type="time" value={draft.time} onChange={(e) => set('time', e.target.value)} />
              </label>
            </div>
          )}
          <p className="field-hint">
            {draft.type === 'none' ? t('reminders.whenNoneHint') : draft.time ? t('reminders.timeHint') : t('reminders.allDayHint')}
            {draft.type !== 'none' && draft.time && (
              <>
                {' '}
                <button type="button" className="link-btn" onClick={() => set('time', '')}>
                  {t('reminders.clearTime')}
                </button>
              </>
            )}
          </p>
        </div>

        <div className="field">
          <label className="field-label" htmlFor="reminder-note">{t('reminders.note')}</label>
          <textarea
            id="reminder-note"
            className="input"
            rows={2}
            maxLength={500}
            placeholder={t('reminders.notePlaceholder')}
            value={draft.note}
            onChange={(e) => set('note', e.target.value)}
          />
        </div>

        <div className="summary-card">
          <Icon name="bell" size={18} />
          <span>
            {draft.title.trim() ? <bdi><strong>{draft.title.trim()}</strong></bdi> : t('reminders.new')} · {summary}
          </span>
        </div>

        {error && <p className="callout callout-error" role="alert">{error}</p>}
      </form>
    </Sheet>
  );
}
