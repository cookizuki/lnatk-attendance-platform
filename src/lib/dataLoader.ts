import { supabase } from './supabaseApi';
import {
  TkCategory,
  AttendanceLogItem, AttendanceStatus, EventItem, LocaleItem, MemberItem, MonthlyReport, SessionItem,
} from '../types/lnatk';

export interface RawSession {
  id: string; type: SessionItem['type']; date: string; allowed: AttendanceStatus[];
  opensAt: string; liveClosesAt: string | null; entriesCloseAt: string; confirmViewing: boolean;
  dayNumber: number | null; eventName: string | null;
}
export interface RawSheet {
  members: MemberItem[]; sessions: RawSession[];
  logs: Array<{ memberId: string; sessionId: string; status: AttendanceStatus; source: AttendanceLogItem['source'];
    attendedVia: AttendanceLogItem['attendedVia']; confirmed: boolean; updatedAt: string }>;
}
export interface OfficerMonth extends RawSheet {
  locales: Array<{ id: number; city: LocaleItem['city']; name: string; code: string; coordinator: string | null;
    contact: string | null; active: boolean }>;
  reports: MonthlyReport[];
}

export async function ensureSessions() {
  await supabase.rpc('ensure_sessions');
}

/** Ensures real session rows exist for a specific 'YYYY-MM' month. */
export async function ensureMonthSessions(monthYear: string): Promise<void> {
  await supabase.rpc('ensure_month_sessions_for_month', { p_month: monthYear });
}

export async function fetchOfficerMonth(month: string): Promise<OfficerMonth> {
  const { data, error } = await supabase.rpc('officer_load_month', { p_month: month });
  if (error) throw new Error(error.message);
  return data as OfficerMonth;
}

export async function fetchCoordinatorReport(localeId: number, pin: string, month: string) {
  const { data, error } = await supabase.rpc('get_coordinator_report', {
    p_locale_id: localeId, p_pin: pin, p_month: month,
  });
  if (error) throw new Error(error.message);
  if (data && data.ok === false) throw new Error(data.error);
  return (data?.report ?? null) as MonthlyReport | null;
}

function formatDate(y: number, m: number, d: number): string {
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function parseDate(dateStr: string) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return { y, m, d };
}

function addDays(dateStr: string, n: number): string {
  const { y, m, d } = parseDate(dateStr);
  const dt = new Date(y, m - 1, d + n);
  return formatDate(dt.getFullYear(), dt.getMonth() + 1, dt.getDate());
}

function getMondayOfDate(dateStr: string): string {
  const { y, m, d } = parseDate(dateStr);
  const dt = new Date(y, m - 1, d);
  const dayOfWeek = dt.getDay(); // 0 = Sun, 1 = Mon ...
  const diff = (dayOfWeek + 6) % 7;
  return addDays(dateStr, -diff);
}

/**
 * Decorates server-returned sessions with week numbers, labels, and statusWindow.
 *
 * The server (ensure_month_sessions) guarantees that all regular sessions exist as
 * real DB rows before the load RPCs run, so this function ONLY decorates what the
 * server returned — it no longer generates fake "gen-*" sessions.
 *
 * Week ordering and SPBB-week identification still use the same Saturday-anchored
 * calendar so the week numbers and date ranges in the header remain correct even
 * when a week's sessions come in with unusual ordering.
 */
export function decorateSessions(raw: RawSession[], monthYear?: string, now = new Date()): SessionItem[] {
  const targetMonth =
    monthYear ?? (raw.length > 0 ? raw[0].date.slice(0, 7) : formatDate(now.getFullYear(), now.getMonth() + 1, 1).slice(0, 7));

  const [year, month] = targetMonth.split('-').map(Number);
  const daysInMonth = new Date(year, month, 0).getDate();

  // 1. Build the canonical Monday list for this month from the calendar
  //    (anchored to Saturdays falling in monthYear, same rule as the server).
  const normalMondays: string[] = [];
  for (let d = 1; d <= daysInMonth; d++) {
    const dt = new Date(year, month - 1, d);
    if (dt.getDay() === 6) { // Saturday
      normalMondays.push(addDays(formatDate(year, month, d), -5));
    }
  }

  // 2. Include any extra weeks present in raw (e.g. SPBB sessions anchored to a
  //    different Saturday, or sessions whose Monday falls outside the month).
  const allMondays = new Set<string>(normalMondays);
  for (const s of raw) {
    allMondays.add(getMondayOfDate(s.date));
  }
  const sortedMondays = [...allMondays].sort();

  // 3. Enrich SPBB and Practice dayNumber/eventName from raw data
  const enriched = raw.map((s) => ({ ...s })); // shallow clone to avoid mutating prop

  const byWeek = new Map<string, typeof enriched>();
  for (const mon of sortedMondays) byWeek.set(mon, []);
  for (const s of enriched) {
    const mon = getMondayOfDate(s.date);
    byWeek.get(mon)?.push(s);
  }

  for (const [, weekSessions] of byWeek) {
    const hasSpbb = weekSessions.some((s) => s.type === 'SPBB');
    if (!hasSpbb) continue;

    const spbbList = weekSessions.filter((s) => s.type === 'SPBB').sort((a, b) => a.date.localeCompare(b.date));
    spbbList.forEach((s, idx) => { if (!s.dayNumber) s.dayNumber = idx + 1; });

    const pracList = weekSessions.filter((s) => s.type === 'Practice').sort((a, b) => a.date.localeCompare(b.date));
    pracList.forEach((s, idx) => {
      if (!s.dayNumber && !s.eventName) { s.eventName = 'SPBB'; s.dayNumber = idx + 1; }
    });
  }

  // 4. Sort sessions by date and type rank
  const rank: Record<string, number> = { PM: 1, CPMWS: 1, WS: 2, Practice: 3, TG: 4, SPBB: 5 };
  const sorted = [...enriched].sort(
    (a, b) => a.date.localeCompare(b.date) || (rank[a.type] ?? 9) - (rank[b.type] ?? 9)
  );

  // 5. Decorate with weekNum, labels, statusWindow
  return sorted.map((s) => {
    const mon = getMondayOfDate(s.date);
    const weekNum = sortedMondays.indexOf(mon) + 1;
    const t = now.getTime();
    const opens = s.opensAt ? new Date(s.opensAt).getTime() : 0;
    const closes = s.entriesCloseAt ? new Date(s.entriesCloseAt).getTime() : 0;
    const liveEnd = s.liveClosesAt ? new Date(s.liveClosesAt).getTime() : null;
    const statusWindow: SessionItem['statusWindow'] =
      (s as unknown as SessionItem).statusWindow ??
      (t < opens || t > closes ? 'closed' : liveEnd !== null && t <= liveEnd ? 'live' : 'open');
    const isSpbb = s.type === 'SPBB';
    return {
      id: s.id,
      type: s.type,
      label: isSpbb
        ? `${s.eventName ?? 'SPBB'} D${s.dayNumber ?? ''}`
        : s.type === 'Practice' && s.eventName
        ? `${s.eventName} Practice D${s.dayNumber ?? ''}`
        : `Week ${weekNum} ${s.type}`,
      shortLabel: isSpbb ? `SPBB D${s.dayNumber ?? ''}` : s.type === 'Practice' ? 'PRAC' : s.type,
      date: s.date,
      weekNum,
      code: null,
      confirmViewing: s.confirmViewing,
      allowed: s.allowed,
      statusWindow,
    };
  });
}

export function mapLogs(raw: RawSheet['logs']): Record<string, AttendanceLogItem> {
  const out: Record<string, AttendanceLogItem> = {};
  raw.forEach((l) => {
    out[`${l.memberId}_${l.sessionId}`] = {
      memberId: l.memberId, sessionId: l.sessionId, status: l.status, source: l.source,
      attendedVia: l.attendedVia, confirmed: l.confirmed,
      updatedAt: new Date(l.updatedAt).toLocaleString('en-PH', { dateStyle: 'short', timeStyle: 'short' }),
    };
  });
  return out;
}

export function mapLocales(rows: OfficerMonth['locales']): LocaleItem[] {
  return rows.map((l) => ({
    id: l.id, city: l.city, name: l.name, code: l.code ?? '', coordinator: l.coordinator ?? '',
    contact: l.contact ?? '', pin: '', failedAttempts: 0, active: l.active,
  }));
}

export function formatReports(rows: MonthlyReport[]): MonthlyReport[] {
  return rows.map((r) => ({
    ...r,
    submittedAt: new Date(r.submittedAt).toLocaleString('en-PH', { dateStyle: 'medium', timeStyle: 'short' }),
  }));
}

// ---- Upcoming events -------------------------------------------------------
interface EventRow {
  id: string; title: string; event_date: string; end_date: string | null;
  start_time: string | null; location: string | null; details: string | null;
}
const mapEvents = (rows: EventRow[]): EventItem[] =>
  rows.map((r) => ({
    id: r.id, title: r.title, date: r.event_date, endDate: r.end_date,
    time: r.start_time ? r.start_time.slice(0, 5) : null,
    location: r.location ?? '', details: r.details ?? '',
  }));

/** Public: only events that haven't finished yet. */
export async function fetchUpcomingEvents(): Promise<EventItem[]> {
  const { data, error } = await supabase.rpc('get_upcoming_events');
  if (error) throw new Error(error.message);
  return mapEvents((data ?? []) as EventRow[]);
}

/** Officers: everything, including past events. */
export async function officerFetchEvents(): Promise<EventItem[]> {
  const { data, error } = await supabase.from('events').select('*').order('event_date', { ascending: false });
  if (error) throw new Error(error.message);
  return mapEvents((data ?? []) as EventRow[]);
}

export async function officerSaveEvent(ev: Omit<EventItem, 'id'> & { id?: string }): Promise<string> {
  const row = {
    title: ev.title, event_date: ev.date, end_date: ev.endDate || null, start_time: ev.time || null,
    location: ev.location || null, details: ev.details || null,
  };
  if (ev.id) {
    const { error } = await supabase.from('events').update(row).eq('id', ev.id);
    if (error) throw new Error(error.message);
    return ev.id;
  }
  const { data: u } = await supabase.auth.getUser();
  const { data, error } = await supabase.from('events').insert({ ...row, created_by: u.user?.id ?? null }).select('id').single();
  if (error) throw new Error(error.message);
  return data.id as string;
}

export async function officerDeleteEvent(id: string) {
  const { error } = await supabase.from('events').delete().eq('id', id);
  if (error) throw new Error(error.message);
}

// ---- Officer-only TK category / hold ---------------------------------------
export interface MemberProfile { category: TkCategory; onHold: boolean; holdReason: string }

export async function fetchMemberProfiles(): Promise<Record<string, MemberProfile>> {
  const { data, error } = await supabase.rpc('officer_member_profiles');
  if (error) throw new Error(error.message);
  const out: Record<string, MemberProfile> = {};
  ((data ?? []) as Array<MemberProfile & { id: string }>).forEach((r) => {
    out[r.id] = { category: r.category, onHold: r.onHold, holdReason: r.holdReason };
  });
  return out;
}

export async function officerUpdateMembers(
  ids: string[],
  patch: { category?: TkCategory; onHold?: boolean; holdReason?: string }
) {
  const row: Record<string, unknown> = {};
  if (patch.category !== undefined) row.category = patch.category;
  if (patch.onHold !== undefined) row.on_hold = patch.onHold;
  if (patch.holdReason !== undefined) row.hold_reason = patch.holdReason || null;
  const { error } = await supabase.from('members').update(row).in('id', ids);
  if (error) throw new Error(error.message);
}
