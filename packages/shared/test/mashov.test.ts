import { DateTime } from 'luxon';
import { describe, expect, it } from 'vitest';
import { MashovClient, MashovLoginFailed, MashovMfaRequired, dueDate, hasHomework, homeworkDescription, homeworkTitle, planHomework, studentsFromLogin } from '../src/mashov';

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
  const base = { studentGuid: 'kid-1', zone: Z, doneBy: '19:00', lookbackDays: 3 };
  const local = (d: Date) => DateTime.fromJSDate(d).setZone(Z).toFormat("ccc yyyy-MM-dd HH:mm");
  // Sunday 2026-11-08 16:00 local.
  const now = DateTime.fromISO('2026-11-08T16:00', { zone: Z }).toJSDate();
  // Math group 714 meets Tuesday (3) and Thursday (5); 1 = Sunday … 6 = Friday, as in Mashov.
  const calendar = {
    slots: [
      { groupId: '714', day: 3 },
      { groupId: '714', day: 5 },
      { groupId: '799', day: 1 },
    ],
    holidays: [{ start: '2026-11-10', end: '2026-11-10' }],
  };

  it('is due the evening before the lesson, with the topic, skipping old and past entries', () => {
    const entries = [
      { lessonId: 1, groupId: 9, lessonDate: '2026-11-08T00:00:00', homework: 'למחר   תרגיל 4', subjectName: 'מתמטיקה ', remark: 'שברים' },
      { lessonId: 2, groupId: 9, lessonDate: '2026-11-08T00:00:00', homework: 'אין' },
      { lessonId: 3, groupId: 9, lessonDate: '2026-10-20T00:00:00', homework: 'ישן' },
      { lessonId: 4, groupId: 9, lessonDate: '2026-11-06T00:00:00', homework: 'עד 8.11' }, // done by Sat 19:00: past
      { lessonId: 5, groupId: 9, lessonDate: '2026-11-08T00:00:00', homework: 'ליום רביעי', subjectName: 'ספרות' },
    ];
    const plan = planHomework(entries, { ...base, now });
    expect(plan.map((p) => [p.key, p.subject, p.topic, p.task, p.dueDay, local(p.dueAt)])).toEqual([
      ['kid-1:9:1', 'מתמטיקה', 'שברים', 'למחר תרגיל 4', '2026-11-09', 'Sun 2026-11-08 19:00'],
      ['kid-1:9:5', 'ספרות', '', 'ליום רביעי', '2026-11-11', 'Tue 2026-11-10 19:00'],
    ]);
  });

  it('uses the group’s next lesson in the timetable when no date is written, skipping holidays', () => {
    // Given Friday 6/11; next 714 lesson is Tue 10/11, a holiday, so Thu 12/11: done by Wed 19:00.
    const entries = [{ lessonId: 7, groupId: 714, lessonDate: '2026-11-06T00:00:00', homework: '72-75', subjectName: 'מתמטיקה', remark: 'קשר בין תרגילים' }];
    const [p] = planHomework(entries, { ...base, now, calendar });
    expect([p.dueDay, local(p.dueAt)]).toEqual(['2026-11-12', 'Wed 2026-11-11 19:00']);
  });

  it('"next week" is the group’s first lesson next week', () => {
    const entries = [{ lessonId: 8, groupId: 799, lessonDate: '2026-11-08T00:00:00', homework: 'לשבוע הבא לקרוא' }];
    const [p] = planHomework(entries, { ...base, now, calendar });
    expect(p.dueDay).toBe('2026-11-15');
  });

  it('without the timetable, undated homework is for the next school day, skipping Saturday', () => {
    const friday = DateTime.fromISO('2026-11-13T16:00', { zone: Z }).toJSDate();
    const plan = planHomework([{ lessonId: 1, groupId: 1, lessonDate: '2026-11-13T00:00:00', homework: 'לקרוא' }], { ...base, now: friday });
    expect([plan[0].dueDay, local(plan[0].dueAt)]).toEqual(['2026-11-15', 'Sat 2026-11-14 19:00']);
  });
});

describe('helpers', () => {
  it('builds the title and text with the topic, shortening long ones', () => {
    const hw = { subject: 'מתמטיקה', topic: 'קשר בין תרגילים', task: '72-75' };
    expect(homeworkTitle(hw)).toBe('מתמטיקה – קשר בין תרגילים: 72-75');
    expect(homeworkDescription(hw)).toBe('מתמטיקה – קשר בין תרגילים\nשיעורי בית: 72-75');
    expect(homeworkTitle({ subject: 'אנגלית', topic: '', task: 'a'.repeat(100) }).length).toBe('אנגלית: '.length + 60);
    expect(homeworkTitle({ subject: '', topic: '', task: 'קצר' })).toBe('קצר');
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
