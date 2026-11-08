import { DateTime } from 'luxon';
import { describe, expect, it } from 'vitest';
import { MashovClient, MashovLoginFailed, MashovMfaRequired, dueDate, hasHomework, homeworkTitle, planHomework, studentsFromLogin } from '../src/mashov';

const Z = 'Asia/Jerusalem';
const day = (iso: string) => DateTime.fromISO(iso, { zone: Z }).startOf('day');
const due = (text: string, assigned: string) => {
  const r = dueDate(text, day(assigned));
  return r.due ? r.due.toISODate() : r.label;
};

describe('hasHomework', () => {
  it('drops empty and "no homework" entries', () => {
    expect(hasHomework('')).toBe(false);
    expect(hasHomework('   ')).toBe(false);
    expect(hasHomework(null)).toBe(false);
    expect(hasHomework('אין')).toBe(false);
    expect(hasHomework('אין שיעורי בית')).toBe(false);
    expect(hasHomework('היום לא שיעורי בית')).toBe(false);
  });
  it('keeps real homework, including words that start with אין', () => {
    expect(hasHomework('לפתור תרגילים 1-5 בעמוד 20')).toBe(true);
    expect(hasHomework('אינטגרלים: תרגילים 3,4')).toBe(true);
  });
});

describe('dueDate', () => {
  // 2026-11-08 is a Sunday.
  it('reads explicit dates', () => {
    expect(due('להגיש עד 25.11', '2026-11-08')).toBe('2026-11-25');
    expect(due('להגיש ב-3/1', '2026-12-20')).toBe('2027-01-03');
    expect(due('עבודה 10.11.26', '2026-11-08')).toBe('2026-11-10');
  });
  it('reads weekdays', () => {
    expect(due('ליום שישי', '2026-11-08')).toBe('2026-11-13');
    expect(due('עד יום ראשון', '2026-11-08')).toBe('2026-11-15');
    expect(due('בשבוע הבא ביום שני', '2026-11-08')).toBe('2026-11-16');
    expect(due('ליום שני', '2026-11-08')).toBe('2026-11-09');
  });
  it('reads tomorrow, next lesson, next week', () => {
    expect(due('למחר לקרוא פרק 2', '2026-11-08')).toBe('2026-11-09');
    expect(due('לשיעור הבא', '2026-11-08')).toBe('next_lesson');
    expect(due('לשבוע הבא', '2026-11-08')).toBe('next_week');
    expect(due('לקרוא פרק 3', '2026-11-08')).toBe('not_stated');
  });
});

describe('planHomework', () => {
  const base = { studentGuid: 'kid-1', zone: Z, dueTime: '08:00', lookbackDays: 3, known: new Set<string>() };
  // Sunday 2026-11-08 16:00 local.
  const now = DateTime.fromISO('2026-11-08T16:00', { zone: Z }).toJSDate();

  it('turns new homework into chores due at the due time, skipping old, past and known entries', () => {
    const entries = [
      { lessonId: 1, groupId: 9, lessonDate: '2026-11-08T00:00:00', homework: 'למחר   תרגיל 4', subjectName: 'מתמטיקה ' },
      { lessonId: 2, groupId: 9, lessonDate: '2026-11-08T00:00:00', homework: 'אין' },
      { lessonId: 3, groupId: 9, lessonDate: '2026-10-20T00:00:00', homework: 'ישן' },
      { lessonId: 4, groupId: 9, lessonDate: '2026-11-05T00:00:00', homework: 'למחר' }, // due 6/11: past
      { lessonId: 5, groupId: 8, lessonDate: '2026-11-08T00:00:00', homework: 'לקרוא פרק 3', subjectName: 'ספרות' },
      { lessonId: 6, groupId: 8, lessonDate: '2026-11-08T00:00:00', homework: 'כבר יובא' },
    ];
    const plan = planHomework(entries, { ...base, now, known: new Set(['kid-1:8:6']) });
    expect(plan.map((p) => [p.key, p.subject, p.task, DateTime.fromJSDate(p.dueAt).setZone(Z).toISO({ suppressMilliseconds: true })])).toEqual([
      ['kid-1:9:1', 'מתמטיקה', 'למחר תרגיל 4', '2026-11-09T08:00:00+02:00'],
      ['kid-1:8:5', 'ספרות', 'לקרוא פרק 3', '2026-11-09T08:00:00+02:00'],
    ]);
  });

  it('puts undated homework on the next school day, skipping Saturday', () => {
    const friday = DateTime.fromISO('2026-11-13T16:00', { zone: Z }).toJSDate();
    const plan = planHomework([{ lessonId: 1, groupId: 1, lessonDate: '2026-11-13T00:00:00', homework: 'לקרוא' }], { ...base, now: friday });
    expect(DateTime.fromJSDate(plan[0].dueAt).setZone(Z).toISODate()).toBe('2026-11-15');
  });
});

describe('helpers', () => {
  it('shortens long titles', () => {
    expect(homeworkTitle('אנגלית', 'a'.repeat(100)).length).toBe('אנגלית: '.length + 60);
    expect(homeworkTitle('', 'קצר')).toBe('קצר');
  });
  it('lists a parent login’s children', () => {
    const data = { credential: { semel: 1 }, accessToken: { children: [{ childGuid: 'g1', privateName: 'אדם', familyName: 'כהן' }] } };
    expect(studentsFromLogin(data)).toEqual([{ guid: 'g1', name: 'אדם כהן' }]);
  });
});

describe('MashovClient.login', () => {
  const creds = { semel: '123', year: '2027', username: 'u', password: 'p' };
  const reply = (status: number, body: unknown, headers: Record<string, string> = {}) =>
    async () => new Response(JSON.stringify(body), { status, headers }) as Response;

  it('treats a 403 with Reason MfaRequired as a code request and keeps the challenge id', async () => {
    const client = new MashovClient(creds, null, reply(403, { challengeId: 'ch-1' }, { Reason: 'MfaRequired' }) as any);
    await expect(client.login()).rejects.toMatchObject({ constructor: MashovMfaRequired, challengeId: 'ch-1' });
  });

  it('reports other refusals with their reason', async () => {
    const client = new MashovClient(creds, null, reply(403, {}, { Reason: 'ForceLoginProviderIdm' }) as any);
    await expect(client.login()).rejects.toThrow(/ForceLoginProviderIdm/);
    await expect(client.login()).rejects.toBeInstanceOf(MashovLoginFailed);
  });

  it('sends saved cookies (e.g. a remembered device) with the login', async () => {
    let sent = '';
    const fetchImpl = async (_url: string, init: any) => {
      sent = init.headers.Cookie;
      return new Response(JSON.stringify({ credential: { semel: 123 } }), { status: 200, headers: { 'X-Csrf-Token': 't' } });
    };
    const client = new MashovClient(creds, { cookies: { MashovDevice: 'keep-me' }, csrf: '' }, fetchImpl as any);
    await client.login();
    expect(sent).toContain('MashovDevice=keep-me');
    expect(client.session()).toEqual({ cookies: { MashovDevice: 'keep-me' }, csrf: 't' });
  });
});
