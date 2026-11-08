import { DateTime } from 'luxon';

// Mashov (web.mashov.info) homework: the login/homework client and the homework text parsing.
// Ported from mashov_report.py. Server-only: import '@chorly/shared/dist/mashov'.

// Fixed host: requests only ever go to Mashov, never to a user-supplied address.
const API = 'https://web.mashov.info/api/';
const APP_NAME = 'info.mashov.students';
const API_VERSION = '3.20210425';
const CSRF_HEADER = 'x-csrf-token';
const UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';

export class MashovMfaRequired extends Error {
  constructor(
    message: string,
    readonly challengeId?: string,
  ) {
    super(message);
  }
}
export class MashovLoginFailed extends Error {}

export type MashovCredentials = { semel: string; year: string; username: string; password: string };
export type MashovSession = { cookies: Record<string, string>; csrf: string };
export type MashovStudent = { guid: string; name: string };
export type MashovLessonSlot = { groupId: string; day: number };
export type MashovHoliday = { start: string; end: string }; // ISO days, inclusive
export type MashovHomework = {
  lessonId?: number | string;
  groupId?: number | string;
  lessonDate: string;
  homework?: string | null;
  remark?: string | null;
  subjectName?: string | null;
  studentGuid?: string;
};

type FetchFn = typeof fetch;

export class MashovClient {
  private cookies: Record<string, string>;
  private csrf: string;

  constructor(
    private readonly creds: MashovCredentials,
    session: MashovSession | null = null,
    private readonly fetchImpl: FetchFn = fetch,
  ) {
    this.cookies = { ...(session?.cookies ?? {}) };
    this.csrf = session?.csrf ?? '';
  }

  hasSession() {
    return !!this.csrf;
  }

  session(): MashovSession {
    return { cookies: { ...this.cookies }, csrf: this.csrf };
  }

  private cookieHeader() {
    return Object.entries(this.cookies)
      .map(([k, v]) => `${k}=${v}`)
      .join('; ');
  }

  private keepCookies(res: Response) {
    const list = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
    for (const line of list) {
      const pair = line.split(';', 1)[0];
      const eq = pair.indexOf('=');
      if (eq > 0) this.cookies[pair.slice(0, eq).trim()] = pair.slice(eq + 1).trim();
    }
  }

  // Logs in and returns the students this account can see (a parent's children).
  async login(): Promise<MashovStudent[]> {
    const body = {
      semel: Number(this.creds.semel),
      year: Number(this.creds.year),
      username: this.creds.username,
      password: this.creds.password,
      appName: APP_NAME,
      apiVersion: API_VERSION,
      appVersion: API_VERSION,
      appBuild: API_VERSION,
      deviceUuid: 'chrome',
      devicePlatform: 'chrome',
      deviceManufacturer: 'mac',
      deviceModel: 'desktop',
      deviceVersion: '130',
    };
    // Cookies are kept: Mashov's own long-lived ones (like a remembered device) must go back with the login.
    this.csrf = '';
    const res = await this.fetchImpl(API + 'login', {
      method: 'POST',
      headers: { 'User-Agent': UA, Accept: 'application/json', 'Content-Type': 'application/json', Cookie: this.cookieHeader() },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(30_000),
    });
    const data: any = await res.json().catch(() => null);
    this.keepCookies(res);
    // Mashov refuses with 403 and says why in the Reason header, e.g. MfaRequired, ChangePass,
    // ForceLoginProviderIdm (the school only allows the Ministry of Education login), NoParentsAccess.
    const reason = res.headers.get('reason') || '';
    const challengeId = data && typeof data === 'object' ? data.challengeId || data.mfaChallengeId : undefined;

    if (reason === 'MfaRequired' || challengeId) {
      throw new MashovMfaRequired('Mashov asked for a verification code (MFA)', challengeId);
    }
    if (res.status !== 200 || !data || !data.credential) {
      const msg = data && typeof data === 'object' && typeof data.message === 'string' ? data.message : '';
      throw new MashovLoginFailed(`Login failed: HTTP ${res.status}${reason ? ` ${reason}` : ''}${msg ? ` ${msg}` : ''}`);
    }
    if (String(data.credential.semel) !== String(this.creds.semel)) {
      throw new MashovLoginFailed(`Logged in to school ${data.credential.semel}, expected ${this.creds.semel}`);
    }
    this.csrf = res.headers.get(CSRF_HEADER) || '';
    if (!this.csrf) throw new MashovLoginFailed('Login succeeded but no CSRF token was returned');
    return studentsFromLogin(data);
  }

  private get(path: string): Promise<Response> {
    return this.fetchImpl(API + path, {
      headers: { 'User-Agent': UA, Accept: 'application/json', [CSRF_HEADER]: this.csrf, Cookie: this.cookieHeader() },
      signal: AbortSignal.timeout(30_000),
    });
  }

  // GET with the saved session; logs in again once when it has expired.
  private async getJson(path: string): Promise<any> {
    if (!this.hasSession()) await this.login();
    let res = await this.get(path);
    if (res.status === 401 || res.status === 403) {
      await this.login();
      res = await this.get(path);
    }
    if (!res.ok) throw new Error(`Mashov ${path.split('/').pop()}: HTTP ${res.status}`);
    this.keepCookies(res);
    return res.json();
  }

  async homework(guid: string): Promise<MashovHomework[]> {
    const data = await this.getJson(`students/${encodeURIComponent(guid)}/homework`);
    return Array.isArray(data) ? data : [];
  }

  // The student's weekly lessons. `day` is 1 = Sunday … 6 = Friday.
  async timetable(guid: string): Promise<MashovLessonSlot[]> {
    const data = await this.getJson(`students/${encodeURIComponent(guid)}/timetable`);
    if (!Array.isArray(data)) return [];
    return data
      .map((x: any) => x?.timeTable)
      .filter((t: any) => t && t.groupId != null && Number.isInteger(t.day))
      .map((t: any) => ({ groupId: String(t.groupId), day: t.day as number }));
  }

  async holidays(): Promise<MashovHoliday[]> {
    const data = await this.getJson('holidays');
    if (!Array.isArray(data)) return [];
    return data
      .filter((h: any) => typeof h?.startDate === 'string' && typeof h?.endDate === 'string')
      .map((h: any) => ({ start: h.startDate.slice(0, 10), end: h.endDate.slice(0, 10) }));
  }
}

export function studentsFromLogin(data: any): MashovStudent[] {
  const children: any[] = Array.isArray(data?.accessToken?.children) ? data.accessToken.children : [];
  const out = children
    .filter((c) => c && typeof c.childGuid === 'string')
    .map((c) => ({ guid: c.childGuid as string, name: [c.privateName, c.familyName].filter(Boolean).join(' ').trim() }));
  // A student's own login: the student is the account itself.
  if (out.length === 0 && data?.credential?.userType === 'student' && typeof data.credential.userId === 'string') {
    out.push({ guid: data.credential.userId, name: data.accessToken?.displayName || '' });
  }
  return out;
}

// ----------------------------------------------------------------------------- filtering

const HEB = '֐-׿';
// "אין", "אין שיעורי בית" at the start, or "לא שיעורי בית" anywhere. (JS \b doesn't see Hebrew letters.)
const NO_HOMEWORK = new RegExp(`^\\s*(אין|אין\\s*שיעורי\\s*בית)(?![${HEB}\\w])|לא\\s*שיעורי\\s*בית`, 'u');

export function hasHomework(text: string | null | undefined): boolean {
  if (!text || !text.trim()) return false;
  return !NO_HOMEWORK.test(text);
}

// ----------------------------------------------------------------------------- due dates

// Luxon weekday: Monday=1 … Sunday=7.
const WEEKDAYS: Record<string, number> = { ראשון: 7, שני: 1, שלישי: 2, רביעי: 3, חמישי: 4, שישי: 5, שבת: 6 };
const EXPLICIT_DATE = /(?<!\d)(\d{1,2})[./](\d{1,2})(?:[./](\d{2,4}))?(?!\d)/;
const WEEKDAY_RE = new RegExp(`יום\\s+(ראשון|שני|שלישי|רביעי|חמישי|שישי|שבת)(?![${HEB}])`);
const TOMORROW_RE = new RegExp(`(?<![${HEB}])ל?מחר(?![${HEB}])`);
const NEXT_LESSON_RE = /לשיעור\s+הבא/;
const NEXT_WEEK_RE = /(?:ב|עד\s+|ל)?שבוע\s+הבא/;

export type DueLabel = '' | 'next_lesson' | 'next_week' | 'not_stated';

// Israeli week starts on Sunday.
function weekStart(d: DateTime): DateTime {
  return d.minus({ days: d.weekday % 7 }).startOf('day');
}

function nextWeekday(after: DateTime, wd: number): DateTime {
  const delta = (((wd - after.weekday) % 7) + 7) % 7 || 7;
  return after.plus({ days: delta });
}

// `assigned` is a day (start of day, in the family's time zone). Returns the due day, or null and why.
export function dueDate(text: string, assigned: DateTime): { due: DateTime | null; label: DueLabel } {
  const m = EXPLICIT_DATE.exec(text);
  if (m) {
    const d = Number(m[1]);
    const mo = Number(m[2]);
    if (d >= 1 && d <= 31 && mo >= 1 && mo <= 12) {
      let y = m[3] ? Number(m[3]) : assigned.year;
      if (y < 100) y += 2000;
      let due = DateTime.fromObject({ year: y, month: mo, day: d }, { zone: assigned.zone });
      if (due.isValid) {
        if (!m[3] && due < assigned.minus({ days: 60 })) due = due.plus({ years: 1 });
        return { due, label: '' };
      }
    }
  }

  const w = WEEKDAY_RE.exec(text);
  if (w) {
    let due = nextWeekday(assigned, WEEKDAYS[w[1]]);
    if (NEXT_WEEK_RE.test(text) && +weekStart(due) === +weekStart(assigned)) due = due.plus({ days: 7 });
    return { due, label: '' };
  }

  if (TOMORROW_RE.test(text)) return { due: assigned.plus({ days: 1 }), label: '' };
  if (NEXT_LESSON_RE.test(text)) return { due: null, label: 'next_lesson' };
  if (NEXT_WEEK_RE.test(text)) return { due: null, label: 'next_week' };
  return { due: null, label: 'not_stated' };
}

// ----------------------------------------------------------------------------- entries

export function entryKey(h: MashovHomework, studentGuid: string): string {
  return `${h.studentGuid || studentGuid}:${h.groupId ?? ''}:${h.lessonId ?? ''}`;
}

// The lesson day as written by Mashov (local time, no zone).
export function lessonDate(h: MashovHomework, zone: string): DateTime {
  return DateTime.fromISO(h.lessonDate.slice(0, 10), { zone }).startOf('day');
}

// The timetable and holidays, for working out when the next lesson is.
export type LessonCalendar = { slots: MashovLessonSlot[]; holidays: MashovHoliday[] };

function isHoliday(day: DateTime, holidays: MashovHoliday[]): boolean {
  const iso = day.toISODate()!;
  return holidays.some((h) => iso >= h.start && iso <= h.end);
}

// Next day the kids are at school (Sunday–Friday, not a holiday) after `day`.
export function nextSchoolDay(day: DateTime, holidays: MashovHoliday[] = []): DateTime {
  let d = day.plus({ days: 1 });
  for (let i = 0; i < 60 && (d.weekday === 6 || isHoliday(d, holidays)); i++) d = d.plus({ days: 1 });
  return d;
}

// The first day after `after` that this group has a lesson, skipping holidays. Null when the
// group isn't in the timetable (or has no lesson in the next 8 weeks).
export function nextLessonDay(groupId: string | number | undefined, after: DateTime, cal: LessonCalendar): DateTime | null {
  if (groupId == null) return null;
  // Timetable day: 1 = Sunday … 7 = Saturday; Luxon weekday: Monday = 1 … Sunday = 7.
  const days = new Set(cal.slots.filter((s) => s.groupId === String(groupId)).map((s) => s.day));
  if (days.size === 0) return null;
  for (let i = 1; i <= 56; i++) {
    const d = after.plus({ days: i });
    if (days.has((d.weekday % 7) + 1) && !isHoliday(d, cal.holidays)) return d;
  }
  return null;
}

export type PlannedHomework = {
  key: string;
  subject: string;
  topic: string;
  task: string;
  // The day of the lesson it's for, and when it should be done: the evening before.
  dueDay: string;
  dueAt: Date;
};

// The day the homework is for: the date the teacher wrote; otherwise the group's next lesson in
// the timetable ("לשבוע הבא": its first lesson next week); otherwise the next school day.
export function homeworkDueDay(h: MashovHomework, text: string, assigned: DateTime, today: DateTime, cal?: LessonCalendar): DateTime {
  const { due, label } = dueDate(text, assigned);
  if (due) return due;
  const holidays = cal?.holidays ?? [];
  if (label === 'next_week') {
    const saturday = weekStart(assigned).plus({ days: 6 });
    return (cal && nextLessonDay(h.groupId, saturday, cal)) || nextSchoolDay(saturday, holidays);
  }
  return (cal && nextLessonDay(h.groupId, assigned, cal)) || nextSchoolDay(today, holidays);
}

// Which homework entries become chores: real homework from the last `lookbackDays` days that
// should be done at `doneBy` ("HH:MM") the evening before the lesson, while that's still ahead.
export function planHomework(
  entries: MashovHomework[],
  opts: { studentGuid: string; now: Date; zone: string; doneBy: string; lookbackDays: number; calendar?: LessonCalendar },
): PlannedHomework[] {
  const now = DateTime.fromJSDate(opts.now).setZone(opts.zone);
  const today = now.startOf('day');
  const since = today.minus({ days: opts.lookbackDays });
  const [hh, mm] = opts.doneBy.split(':').map(Number);
  const out: PlannedHomework[] = [];

  for (const h of entries) {
    if (!h?.lessonDate || !hasHomework(h.homework)) continue;
    const assigned = lessonDate(h, opts.zone);
    if (!assigned.isValid || assigned < since) continue;

    const text = h.homework!.split(/\s+/).filter(Boolean).join(' ');
    const day = homeworkDueDay(h, text, assigned, today, opts.calendar);
    const dueAt = day.minus({ days: 1 }).set({ hour: hh, minute: mm, second: 0, millisecond: 0 });
    if (dueAt <= now) continue;
    out.push({
      key: entryKey(h, opts.studentGuid),
      subject: (h.subjectName || '').trim(),
      topic: (h.remark || '').split(/\s+/).filter(Boolean).join(' '),
      task: text,
      dueDay: day.toISODate()!,
      dueAt: dueAt.toUTC().toJSDate(),
    });
  }
  return out.sort((a, b) => +a.dueAt - +b.dueAt);
}

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);

// "מתמטיקה – קשר בין תרגילים: 72-75"
export function homeworkTitle(hw: { subject: string; topic: string; task: string }, max = 60): string {
  const head = [hw.subject, hw.topic && clip(hw.topic, 40)].filter(Boolean).join(' – ');
  const task = clip(hw.task, max);
  return head ? `${head}: ${task}` : task;
}

// The full text shown in the chore, like Mashov shows it.
export function homeworkDescription(hw: { subject: string; topic: string; task: string }): string {
  const head = [hw.subject, hw.topic].filter(Boolean).join(' – ');
  return head ? `${head}\nשיעורי בית: ${hw.task}` : hw.task;
}
