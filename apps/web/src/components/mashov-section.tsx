'use client';

import { FormEvent, useEffect, useState } from 'react';
import { api } from '../lib/api';
import { t, tn } from '../lib/i18n';
import { useSession } from '../lib/session';
import { errorMessage, Switch, useUi } from './ui';

type Settings = {
  semel: string;
  year: string;
  username: string;
  enabled: boolean;
  dueTime: string;
  hasReward: boolean;
  rewardAmount: string | null;
};
type Status = { lastRunAt: string | null; lastStatus: string | null; lastError: string | null; lastImported: number };
type Link = { userId: string; studentGuid: string; displayName: string };
type MashovState = { keyConfigured: boolean; configured: boolean; settings: Settings | null; status: Status | null; links: Link[] };
type Student = { guid: string; name: string };
type TestResult = { ok: true; students: Student[] } | { ok: false; status: string; error: string };

// Mashov's school year is named after the year it ends in (September 2026 – June 2027 is 2027).
function currentSchoolYear() {
  const now = new Date();
  return String(now.getMonth() >= 7 ? now.getFullYear() + 1 : now.getFullYear());
}

const blank: Settings = { semel: '', year: currentSchoolYear(), username: '', enabled: true, dueTime: '19:00', hasReward: false, rewardAmount: null };

// Homework from Mashov, the school system, turned into chores for the kids every school day at 16:00.
export function MashovSection() {
  const { kids } = useSession();
  const { toast, confirm } = useUi();
  const [state, setState] = useState<MashovState | null>(null);
  const [draft, setDraft] = useState<Settings>(blank);
  const [password, setPassword] = useState('');
  const [students, setStudents] = useState<Student[] | null>(null);
  const [links, setLinks] = useState<Record<string, string>>({});
  const [manualGuid, setManualGuid] = useState('');
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);

  function apply(next: MashovState) {
    setState(next);
    if (next.settings) setDraft(next.settings);
    setLinks(Object.fromEntries(next.links.map((l) => [l.studentGuid, l.userId])));
  }

  useEffect(() => {
    api.get('/family/mashov').then(apply).catch(() => undefined);
  }, []);

  async function run<T>(fn: () => Promise<T>, failText: string): Promise<T | undefined> {
    setBusy(true);
    try {
      return await fn();
    } catch (err) {
      toast(errorMessage(err, failText), 'error');
      return undefined;
    } finally {
      setBusy(false);
    }
  }

  async function test() {
    const res: TestResult | undefined = await run(() => api.post('/family/mashov/test'), t('mashov.couldNotConnect'));
    if (!res) return;
    if (res.ok) {
      setStudents(res.students);
      toast(t('mashov.connected'));
    } else {
      toast(res.status === 'mfa_required' ? t('mashov.statusMfa') : t('mashov.statusLoginFailed'), 'error');
    }
    api.get('/family/mashov').then(apply).catch(() => undefined);
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    const body = {
      ...draft,
      rewardAmount: draft.hasReward ? draft.rewardAmount || null : null,
      ...(password ? { password } : {}),
    };
    const next: MashovState | undefined = await run(() => api.put('/family/mashov', body), t('mashov.couldNotSave'));
    if (!next) return;
    apply(next);
    setPassword('');
    toast(t('mashov.saved'));
    await test();
  }

  async function saveLinks() {
    const known = new Map<string, string>([
      ...(state?.links ?? []).map((l) => [l.studentGuid, l.displayName] as const),
      ...(students ?? []).map((s) => [s.guid, s.name] as const),
    ]);
    const body = {
      links: Object.entries(links)
        .filter(([, userId]) => userId)
        .map(([studentGuid, userId]) => ({ studentGuid, userId, displayName: known.get(studentGuid) || '' })),
    };
    const next: MashovState | undefined = await run(() => api.put('/family/mashov/links', body), t('mashov.couldNotSave'));
    if (next) {
      apply(next);
      toast(t('mashov.saved'));
    }
  }

  async function syncNow() {
    const res: { status: string; imported: number; error: string | null } | undefined = await run(
      () => api.post('/family/mashov/run'),
      t('mashov.couldNotConnect'),
    );
    if (!res) return;
    if (res.status === 'ok') toast(tn('mashov.imported', res.imported));
    else toast(statusText(res.status), 'error');
    api.get('/family/mashov').then(apply).catch(() => undefined);
  }

  async function remove() {
    const ok = await confirm({ title: t('mashov.removeTitle'), body: t('mashov.removeBody'), confirmLabel: t('mashov.remove'), danger: true });
    if (!ok) return;
    const res = await run(() => api.delete('/family/mashov'), t('mashov.couldNotSave'));
    if (!res) return;
    setStudents(null);
    setDraft(blank);
    api.get('/family/mashov').then(apply).catch(() => undefined);
  }

  if (!state) return null;

  const configured = state.configured;
  const status = state.status;
  const pill = !configured || !draft.enabled ? 'off' : status?.lastStatus && status.lastStatus !== 'ok' ? 'problem' : 'on';
  // Students from the last test, plus ones already linked (the list survives a page reload that way).
  const rows: Student[] = [
    ...(students ?? []),
    ...state.links.filter((l) => !students?.some((s) => s.guid === l.studentGuid)).map((l) => ({ guid: l.studentGuid, name: l.displayName })),
    ...Object.keys(links)
      .filter((g) => !students?.some((s) => s.guid === g) && !state.links.some((l) => l.studentGuid === g))
      .map((g) => ({ guid: g, name: '' })),
  ];

  return (
    <section className="section">
      <div className="section-head">
        <h2>{t('mashov.title')}</h2>
        <span className={`pill ${pill === 'on' ? 'pill-success' : pill === 'problem' ? 'pill-danger' : 'pill-neutral'}`}>
          {t(pill === 'on' ? 'mashov.statusOn' : pill === 'problem' ? 'mashov.statusProblem' : 'mashov.statusOff')}
        </span>
      </div>
      <div className="display-link-card mashov-card">
        <p className="small muted">{t('mashov.hint')}</p>

        {!state.keyConfigured && <p className="callout callout-error">{t('mashov.noKey')}</p>}

        {configured && status?.lastStatus && (
          <p className={`callout ${status.lastStatus === 'ok' ? 'callout-info' : 'callout-error'}`} role="status">
            {statusText(status.lastStatus)}
            {status.lastStatus !== 'ok' && status.lastError && (
              <span className="small muted mashov-error" dir="ltr">
                {status.lastError}
              </span>
            )}
            {status.lastRunAt && status.lastStatus === 'ok' && (
              <>
                {' '}
                {t('mashov.lastRun', { when: new Date(status.lastRunAt).toLocaleString(), count: String(status.lastImported) })}
              </>
            )}
          </p>
        )}

        {!open && configured ? (
          <div className="display-link-actions">
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setOpen(true)}>
              {t('mashov.edit')}
            </button>
            <button type="button" className="btn btn-secondary btn-sm" disabled={busy || !state.links.length} onClick={syncNow}>
              {t('mashov.syncNow')}
            </button>
          </div>
        ) : !open ? (
          <div className="display-link-actions">
            <button type="button" className="btn btn-secondary btn-sm" disabled={!state.keyConfigured} onClick={() => setOpen(true)}>
              {t('mashov.connect')}
            </button>
          </div>
        ) : null}

        {open && (
          <form className="stack" onSubmit={save}>
            <div className="mashov-grid">
              <label className="field">
                <span className="field-label-sm">{t('mashov.semel')}</span>
                <input
                  className="input"
                  dir="ltr"
                  inputMode="numeric"
                  required
                  value={draft.semel}
                  onChange={(e) => setDraft({ ...draft, semel: e.target.value.replace(/\D/g, '') })}
                />
              </label>
              <label className="field">
                <span className="field-label-sm">{t('mashov.year')}</span>
                <input
                  className="input"
                  dir="ltr"
                  inputMode="numeric"
                  required
                  maxLength={4}
                  value={draft.year}
                  onChange={(e) => setDraft({ ...draft, year: e.target.value.replace(/\D/g, '') })}
                />
              </label>
            </div>
            <label className="field">
              <span className="field-label-sm">{t('mashov.username')}</span>
              <input
                className="input"
                dir="ltr"
                autoComplete="off"
                required
                value={draft.username}
                onChange={(e) => setDraft({ ...draft, username: e.target.value })}
              />
            </label>
            <label className="field">
              <span className="field-label-sm">{t('common.password')}</span>
              <input
                className="input"
                dir="ltr"
                type="password"
                autoComplete="new-password"
                required={!configured}
                placeholder={configured ? t('mashov.passwordUnchanged') : ''}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
              <span className="field-hint">{t('mashov.passwordHint')}</span>
            </label>
            <label className="field">
              <span className="field-label-sm">{t('mashov.dueTime')}</span>
              <input
                className="input"
                dir="ltr"
                type="time"
                required
                value={draft.dueTime}
                onChange={(e) => setDraft({ ...draft, dueTime: e.target.value })}
              />
              <span className="field-hint">{t('mashov.dueTimeHint')}</span>
            </label>
            <Switch checked={draft.enabled} onChange={(enabled) => setDraft({ ...draft, enabled })} label={t('mashov.enabled')} hint={t('mashov.enabledHint')} />
            <Switch checked={draft.hasReward} onChange={(hasReward) => setDraft({ ...draft, hasReward })} label={t('mashov.reward')} />
            {draft.hasReward && (
              <label className="field">
                <span className="field-label-sm">{t('mashov.rewardAmount')}</span>
                <input
                  className="input"
                  dir="ltr"
                  inputMode="decimal"
                  value={draft.rewardAmount ?? ''}
                  onChange={(e) => setDraft({ ...draft, rewardAmount: e.target.value.replace(/[^\d.]/g, '') })}
                />
              </label>
            )}
            <div className="display-link-actions">
              <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>
                {busy ? t('common.saving') : t('mashov.saveAndTest')}
              </button>
              <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => setOpen(false)}>
                {t('common.cancel')}
              </button>
              {configured && (
                <button type="button" className="btn btn-ghost-danger btn-sm" disabled={busy} onClick={remove}>
                  {t('mashov.remove')}
                </button>
              )}
            </div>
          </form>
        )}

        {configured && (rows.length > 0 || students) && (
          <div className="stack">
            <h3 className="field-label">{t('mashov.studentsTitle')}</h3>
            {rows.length === 0 && <p className="small muted">{t('mashov.noStudents')}</p>}
            {rows.map((s) => (
              <label key={s.guid} className="field">
                <span className="field-label-sm">
                  <bdi>{s.name || s.guid}</bdi>
                </span>
                <select className="input" value={links[s.guid] ?? ''} onChange={(e) => setLinks({ ...links, [s.guid]: e.target.value })}>
                  <option value="">{t('mashov.notLinked')}</option>
                  {kids.map((k) => (
                    <option key={k.id} value={k.id}>
                      {k.displayName}
                    </option>
                  ))}
                </select>
              </label>
            ))}
            <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={saveLinks}>
              {t('mashov.saveLinks')}
            </button>
          </div>
        )}

        {configured && students && students.length === 0 && (
          <div className="stack">
            <label className="field">
              <span className="field-label-sm">{t('mashov.manualGuid')}</span>
              <input className="input" dir="ltr" value={manualGuid} onChange={(e) => setManualGuid(e.target.value.trim())} />
              <span className="field-hint">{t('mashov.manualGuidHint')}</span>
            </label>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={!manualGuid}
              onClick={() => {
                setLinks({ ...links, [manualGuid]: '' });
                setManualGuid('');
              }}
            >
              {t('common.add')}
            </button>
          </div>
        )}
      </div>
    </section>
  );
}

function statusText(status: string) {
  if (status === 'ok') return t('mashov.statusOk');
  if (status === 'mfa_required') return t('mashov.statusMfa');
  if (status === 'login_failed') return t('mashov.statusLoginFailed');
  return t('mashov.statusError');
}
