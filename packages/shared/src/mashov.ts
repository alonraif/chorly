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

  private async getHomework(guid: string): Promise<Response> {
    return this.fetchImpl(API + `students/${encodeURIComponent(guid)}/homework`, {
      headers: { 'User-Agent': UA, Accept: 'application/json', [CSRF_HEADER]: this.csrf, Cookie: this.cookieHeader() },
      signal: AbortSignal.timeout(30_000),
    });
  }

  // Logs in again once when the saved session has expired.
  async homework(guid: string): Promise<MashovHomework[]> {
    if (!this.hasSession()) await this.login();
    let res = await this.getHomework(guid);
    if (res.status === 401 || res.status === 403) {
      await this.login();
      res = await this.getHomework(guid);
    }
    if (!res.ok) throw new Error(`Mashov homework: HTTP ${res.status}`);
    this.keepCookies(res);
    const data = await res.json();
    return Array.isArray(data) ? data : [];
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

// Next day the kids are at school (Sunday–Friday) after `day`.
export function nextSchoolDay(day: DateTime): DateTime {
  let d = day.plus({ days: 1 });
  if (d.weekday === 6) d = d.plus({ days: 1 });
  return d;
}

export type PlannedHomework = {
  key: string;
  subject: string;
  task: string;
  dueAt: Date;
};

// Which homework entries become chores: real homework from the last `lookbackDays` days,
// not already imported, and still due in the future. Undated homework is due on the next school day.
export function planHomework(
  entries: MashovHomework[],
  opts: { studentGuid: string; now: Date; zone: string; dueTime: string; lookbackDays: number; known: Set<string> },
): PlannedHomework[] {
  const now = DateTime.fromJSDate(opts.now).setZone(opts.zone);
  const today = now.startOf('day');
  const since = today.minus({ days: opts.lookbackDays });
  const [hh, mm] = opts.dueTime.split(':').map(Number);
  const out: PlannedHomework[] = [];

  for (const h of entries) {
    if (!h?.lessonDate || !hasHomework(h.homework)) continue;
    const key = entryKey(h, opts.studentGuid);
    if (opts.known.has(key)) continue;
    const assigned = lessonDate(h, opts.zone);
    if (!assigned.isValid || assigned < since) continue;

    const text = h.homework!.split(/\s+/).filter(Boolean).join(' ');
    const { due, label } = dueDate(text, assigned);
    let day = due;
    if (!day && label === 'next_week') {
      const sunday = weekStart(assigned).plus({ days: 7 });
      day = sunday > today ? sunday : null;
    }
    if (!day) day = nextSchoolDay(today);

    const dueAt = day.set({ hour: hh, minute: mm, second: 0, millisecond: 0 });
    if (dueAt <= now) continue;
    out.push({ key, subject: (h.subjectName || '').trim(), task: text, dueAt: dueAt.toUTC().toJSDate() });
  }
  return out.sort((a, b) => +a.dueAt - +b.dueAt);
}

export function homeworkTitle(subject: string, task: string, max = 60): string {
  const short = task.length > max ? `${task.slice(0, max - 1).trimEnd()}…` : task;
  return subject ? `${subject}: ${short}` : short;
}
