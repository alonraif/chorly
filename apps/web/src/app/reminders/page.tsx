'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../../lib/api';
import { t } from '../../lib/i18n';
import { useAutoRefresh } from '../../lib/refresh';
import { byDue, isCurrent, recentlyClosed, upcomingDay, type Reminder } from '../../lib/reminders';
import { useSession } from '../../lib/session';
import { Icon } from '../../components/icon';
import { ReminderCard, ReminderSheet, useReminderActions } from '../../components/reminder-card';
import { ReminderEditor } from '../../components/reminder-editor';
import { EmptyState, errorMessage, Segmented } from '../../components/ui';

type Filter = 'mine' | 'sent' | 'all';

export default function RemindersPage() {
  const { me } = useSession();
  const [list, setList] = useState<Reminder[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState<Filter>('mine');
  const [openId, setOpenId] = useState<string | null>(null);
  const [editor, setEditor] = useState<{ open: boolean; reminder?: Reminder | null }>({ open: false });

  const load = useCallback(async () => {
    try {
      setList(await api.get('/reminders'));
      setError('');
    } catch (err) {
      setError(errorMessage(err, t('reminders.couldNotLoad')));
    } finally {
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    load();
    if (window.location.hash === '#new') setEditor({ open: true });
  }, [load]);
  useAutoRefresh(load);

  const { close, reopen, cancel, busy } = useReminderActions(setList, load);

  const shown = useMemo(
    () =>
      list.filter((r) =>
        filter === 'mine' ? r.assigneeId === me.id : filter === 'sent' ? r.createdById === me.id && r.assigneeId !== me.id : true,
      ),
    [list, filter, me.id],
  );
  const current = shown.filter(isCurrent).sort(byDue);
  const upcoming = shown
    .filter((r) => !isCurrent(r) && !recentlyClosed(r) && upcomingDay(r))
    .sort((a, b) => (upcomingDay(a) || '').localeCompare(upcomingDay(b) || ''));
  const closed = shown.filter(recentlyClosed).sort((a, b) => (b.closedAt || '').localeCompare(a.closedAt || ''));
  const opened = list.find((r) => r.id === openId) || null;

  const card = (r: Reminder, compact?: boolean) => (
    <ReminderCard key={r.id} reminder={r} onOpen={(x) => setOpenId(x.id)} onClose={close} busy={busy.has(r.id)} compact={compact} />
  );

  return (
    <div className="page reminders-page">
      <header className="page-header">
        <div>
          <h1>{t('nav.reminders')}</h1>
          <p className="muted">{t('reminders.subtitle')}</p>
        </div>
        <button type="button" className="btn btn-primary" onClick={() => setEditor({ open: true })}>
          <Icon name="plus" size={18} /> {t('reminders.new')}
        </button>
      </header>

      <div className="filter-row">
        <Segmented<Filter>
          label={t('reminders.show')}
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'mine', label: t('reminders.filterMine') },
            { value: 'sent', label: t('reminders.filterSent') },
            { value: 'all', label: t('common.everyone') },
          ]}
        />
      </div>

      {error && <p className="callout callout-error">{error}</p>}

      {!loaded ? (
        <div className="skeleton-list"><span /><span /></div>
      ) : current.length + upcoming.length + closed.length === 0 ? (
        <div className="list-card">
          <EmptyState
            icon="bell"
            title={filter === 'sent' ? t('reminders.emptySent') : filter === 'mine' ? t('reminders.emptyMine') : t('reminders.emptyAll')}
            action={
              <button type="button" className="btn btn-primary btn-sm" onClick={() => setEditor({ open: true })}>
                <Icon name="plus" size={16} /> {t('reminders.new')}
              </button>
            }
          >
            {t('reminders.emptyHint')}
          </EmptyState>
        </div>
      ) : (
        <>
          {current.length > 0 && (
            <section className="kid-section">
              <h2 className="kid-section-title">{t('reminders.now')}</h2>
              <ul className="reminder-list">{current.map((r) => card(r))}</ul>
            </section>
          )}
          {upcoming.length > 0 && (
            <section className="kid-section">
              <h2 className="kid-section-title">{t('kid.comingUp')}</h2>
              <ul className="reminder-list">{upcoming.map((r) => card(r, true))}</ul>
            </section>
          )}
          {closed.length > 0 && (
            <section className="kid-section">
              <h2 className="kid-section-title">{t('reminders.recentlyClosed')}</h2>
              <ul className="reminder-list">{closed.map((r) => card(r, true))}</ul>
            </section>
          )}
        </>
      )}

      <ReminderSheet
        reminder={opened}
        onDismiss={() => setOpenId(null)}
        onCloseReminder={(r) => {
          setOpenId(null);
          close(r);
        }}
        onReopen={(r) => {
          setOpenId(null);
          reopen(r);
        }}
        onEdit={(r) => {
          setOpenId(null);
          setEditor({ open: true, reminder: r });
        }}
        onCancel={async (r) => {
          if (await cancel(r)) setOpenId(null);
        }}
      />

      <ReminderEditor
        open={editor.open}
        reminder={editor.reminder}
        onClose={() => {
          setEditor({ open: false });
          if (window.location.hash) window.history.replaceState(null, '', '/reminders');
        }}
        onSaved={load}
      />
    </div>
  );
}
