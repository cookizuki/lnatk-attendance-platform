import React, { useState, useEffect, useMemo } from 'react';
import {
  CityName,
  PortalRole,
  OfficerTab,
  AttendanceStatus,
  statusLabel,
  TK_CATEGORY_LABELS,
  TkCategory,
  statusShort,
  LocaleItem,
  SessionItem,
  MemberItem,
  AttendanceLogItem,
  EditHistoryItem,
  EventItem,
  MonthlyReport,
} from './types/lnatk';
import { INITIAL_LOCALES, INITIAL_SESSIONS, buildSeedData } from './data/seedData';
import {
  updateTableCellStatus,
  submitCoordinatorBatchRoster,
  signInOfficer,
  signOutOfficer,
  coordinatorLogin,
  submitCoordinatorReport,
  markReportReviewed,
  officerAddMember,
  officerRenameMember,
  officerSetMemberLeft,
  officerCreateLocale,
  officerSaveLocale,
  officerSetLocaleActive,
  officerMoveMembers,
  officerEditAttendanceCell,
  officerCreateSpbbEvent,
  officerDeleteSpbbEvent,
  subscribeToAttendanceChanges,
  fetchActiveLocales,
  fetchLocaleDutySheet,
  supabase,
  isSupabaseConfigured,
} from './lib/supabaseApi';

import {
  ensureSessions,
  ensureMonthSessions,
  fetchOfficerMonth,
  fetchCoordinatorReport,
  decorateSessions,
  mapLogs,
  mapLocales,
  formatReports,
  RawSheet,
  RawSession,
  fetchUpcomingEvents,
  officerFetchEvents,
  fetchMemberProfiles,
  officerUpdateMembers,
  officerSaveEvent,
  officerDeleteEvent,
} from './lib/dataLoader';
import CoordinatorReportForm from './components/CoordinatorReportForm';
import OfficerReports from './components/OfficerReports';
import MemberManager from './components/MemberManager';
import LocaleManager from './components/LocaleManager';
import SpbbManager from './components/SpbbManager';
import UpcomingEvents from './components/UpcomingEvents';
import EventsManager from './components/EventsManager';
import TkOverview from './components/TkOverview';
import SquishSwitch from './components/SquishSwitch';
import { Sun, Moon } from 'lucide-react';
import { GlassPanel, GLASS_INPUT, GLASS_SELECT, GLASS_BTN, GLASS_BTN_PRIMARY } from './components/glass/GlassPanel';
import { downloadExcel, printPdf, LocaleSummaryRow, MemberStatusRow } from './lib/exportReport';

/** "Jero Belgica" -> "Belgica, Jero". Names already written "Surname, First" are kept as typed. */
const surnameFirst = (name: string): string => {
  const t = name.trim();
  if (t.includes(',')) return t;
  const parts = t.split(/\s+/);
  if (parts.length < 2) return t;
  const last = parts.pop() as string;
  return `${last}, ${parts.join(' ')}`;
};

const currentMonthManila = () => new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 7);
const PLACEHOLDER_LOCALE: LocaleItem = {
  id: 0, city: 'Santa Rosa', name: '…', code: '', coordinator: '', contact: '', pin: '', failedAttempts: 0, active: true,
};
const OFFICER_TAB_LABELS: Record<string, string> = {
  grid: 'Duty Sheet',
  dashboard: 'Overall Status',
  inbox: 'Live Venue Board',
  reports: 'Coordinator Reports',
  admin: 'Members',
  events: 'SPBB Days',
  upcoming: 'Upcoming Events',
  overview: 'TK Overview',
};

const NAME_COL_MIN = 96;
const NAME_COL_MAX = 520;
const NAME_COL_DEFAULT = 160;
const NAME_COL_STORAGE_KEY = 'duty_name_col_width';


const CELL_TONE: Record<string, string> = {
  S: 'text-emerald-700 dark:text-emerald-300 bg-emerald-500/10',
  P: 'text-brand-700 dark:text-brand-300 bg-brand-500/15',
  D: 'text-amber-700 dark:text-amber-300 bg-amber-500/10',
  A: 'text-rose-600 dark:text-rose-400 bg-rose-500/10',
  N: 'text-zinc-400 dark:text-zinc-500',
  K: 'text-sky-700 dark:text-sky-300 bg-sky-500/10',
  NP: 'text-violet-700 dark:text-violet-300 bg-violet-500/15 underline decoration-dotted',
};

// Practice reuses D and S, so give them their own colours (not duty colours).
const PRACTICE_TONE: Record<string, string> = {
  ...CELL_TONE,
  D: 'text-teal-700 dark:text-teal-300 bg-teal-500/10',
  S: 'text-lime-700 dark:text-lime-300 bg-lime-500/10',
};

export default function LnatkApp() {
  const seed = useMemo(() => buildSeedData(), []);
  const [darkMode, setDarkMode] = useState(() => {
    if (typeof window !== 'undefined') {
      const saved = localStorage.getItem('lnatk_theme');
      if (saved === 'dark') return true;
      if (saved === 'light') return false;
    }
    return true;
  });
  const [role, setRole] = useState<PortalRole>('landing');
  const [loginStep, setLoginStep] = useState<'stack' | 'tk' | 'coordinator' | 'officer'>('stack');
  const [officerTab, setOfficerTab] = useState<OfficerTab>('grid');

  const [locales, setLocales] = useState<LocaleItem[]>(isSupabaseConfigured ? [] : INITIAL_LOCALES);
  const [sessions, setSessions] = useState<SessionItem[]>(
    isSupabaseConfigured ? [] : decorateSessions(INITIAL_SESSIONS as unknown as RawSession[], '2026-10')
  );
  const [members, setMembers] = useState<MemberItem[]>(isSupabaseConfigured ? [] : seed.members);
  const [reports, setReports] = useState<MonthlyReport[]>([]);
  const [coordTab, setCoordTab] = useState<'duty' | 'report'>('duty');
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(typeof window !== 'undefined' && window.innerWidth >= 768);
  const [coordLocaleId, setCoordLocaleId] = useState<number>(1);
  const [logs, setLogs] = useState<Record<string, AttendanceLogItem>>(isSupabaseConfigured ? {} : seed.logs);
  const [reportMonth, setReportMonth] = useState<string>(isSupabaseConfigured ? currentMonthManila() : '2026-10');
  const [dataLoading, setDataLoading] = useState<boolean>(isSupabaseConfigured);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const [events, setEvents] = useState<EventItem[]>([]);
  const [weekView, setWeekView] = useState<number | 'all'>('all');
  const [fullNames, setFullNames] = useState(false);
  const [hoveredDutyRow, setHoveredDutyRow] = useState<number | null>(null);
  const [nameColWidth, setNameColWidth] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem(NAME_COL_STORAGE_KEY));
      if (Number.isFinite(saved) && saved >= NAME_COL_MIN && saved <= NAME_COL_MAX) return saved;
    } catch {
      /* storage unavailable */
    }
    return NAME_COL_DEFAULT;
  });
  const weekViewInit = React.useRef('');
  const [editHistory, setEditHistory] = useState<EditHistoryItem[]>([
    {
      id: 'ed-1',
      memberName: 'Santos, Alyssa',
      localeName: 'Dila',
      sessionLabel: 'Week 3 TG',
      oldStatus: 'A',
      newStatus: 'S',
      by: 'Daniel Reyes',
      at: 'Oct 19, 8:14 PM',
      reason: 'Confirmed viewing submission with coordinator',
    },
  ]);

  // Regular TK & Officer Locale State
  const [selectedCity, setSelectedCity] = useState<CityName>('Santa Rosa');
  const [selectedLocaleId, setSelectedLocaleId] = useState<number>(1);
  const [memberSearch, setMemberSearch] = useState('');

  // Coordinator State
  const [coordCodeInput, setCoordCodeInput] = useState('SR-DILA');
  const [coordPinInput, setCoordPinInput] = useState('');
  const [coordSessionId, setCoordSessionId] = useState('w4-tg');
  const [coordDraft, setCoordDraft] = useState<Record<string, AttendanceStatus>>({});

  // Officer Live Board Filters
  const [liveCityFilter, setLiveCityFilter] = useState<string>('ALL');
  const [liveLocaleFilter, setLiveLocaleFilter] = useState<string>('ALL');
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [officerEmail, setOfficerEmail] = useState('');
  const [officerPassword, setOfficerPassword] = useState('');
  const [officerBusy, setOfficerBusy] = useState(false);
  const [officerCityName, setOfficerCityName] = useState<string | null>(null);
  const [officerDistrictWide, setOfficerDistrictWide] = useState(true);

  useEffect(() => {
    // Sync initial theme once on mount
    document.documentElement.classList.toggle('dark', darkMode);
    document.documentElement.classList.toggle('light', !darkMode);
  }, []);

  const handleThemeChange = (next: boolean) => {
    document.documentElement.classList.add('theme-switching');
    document.documentElement.classList.toggle('dark', next);
    document.documentElement.classList.toggle('light', !next);
    try {
      localStorage.setItem('lnatk_theme', next ? 'dark' : 'light');
    } catch {
      /* ignore quota or privacy errors */
    }
    setDarkMode(next);
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        document.documentElement.classList.remove('theme-switching');
      });
    });
  };

  const triggerToast = (msg: string) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(null), 2800);
  };

  const loadPublicLocales = async (step: 'tk' | 'coordinator') => {
    if (isSupabaseConfigured) {
      try {
        const rows = await fetchActiveLocales();
        const next = rows.map((l) => ({
          id: l.locale_id, city: l.city_name, locale: l.locale_name, name: l.locale_name,
          code: '', coordinator: l.coordinator_name ?? '', contact: '', pin: '', failedAttempts: 0, active: true,
        } as LocaleItem));
        setLocales(next);
        if (next[0]) {
          setSelectedCity(next[0].city);
          setSelectedLocaleId(next[0].id);
          setCoordLocaleId(next[0].id);
        }
      } catch (err) {
        triggerToast(err instanceof Error ? err.message : 'Could not load locales');
        return;
      }
    }
    setLoginStep(step);
  };

  const currentLocale = useMemo(
    () => locales.find((l) => l.id === selectedLocaleId) ?? locales[0] ?? PLACEHOLDER_LOCALE,
    [locales, selectedLocaleId]
  );

  const reportMonthLabel = useMemo(() => {
    const [y, m] = reportMonth.split('-').map(Number);
    const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    return `${months[m - 1]} ${y}`;
  }, [reportMonth]);
  const weekNums = useMemo(() => [...new Set(sessions.map((s) => s.weekNum))].sort((a, b) => a - b), [sessions]);
  const weekLabel = (w: number) => {
    const ds = sessions.filter((s) => s.weekNum === w).map((s) => s.date).sort();
    if (!ds.length) return `WEEK ${w}`;
    const shortMonths = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
    const f = (d: string) => {
      const parts = d.split('-');
      const m = Number(parts[1]);
      const day = Number(parts[2]);
      return `${shortMonths[m - 1]} ${day}`;
    };
    return `WEEK ${w} (${f(ds[0])} – ${f(ds[ds.length - 1])})`;
  };
  const liveTg = useMemo(
    () => sessions.find((s) => (s.type === 'TG' || s.type === 'SPBB') && s.statusWindow === 'live'),
    [sessions]
  );

  const currentWeekNum = useMemo(() => {
    const now = new Date();
    const day = now.getDay();
    const diff = (day + 6) % 7;
    const monDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() - diff);
    const monday = `${monDate.getFullYear()}-${String(monDate.getMonth() + 1).padStart(2, '0')}-${String(monDate.getDate()).padStart(2, '0')}`;
    const maxDate = (w: number) => sessions.filter((s) => s.weekNum === w).map((s) => s.date).sort().pop() ?? '';
    return weekNums.find((w) => maxDate(w) >= monday) ?? weekNums[weekNums.length - 1];
  }, [sessions, weekNums]);

  // Phones start on the current week; larger screens start on all weeks.
  useEffect(() => {
    const key = `${reportMonth}:${weekNums.length}`;
    if (!weekNums.length || weekViewInit.current === key) return;
    weekViewInit.current = key;
    setWeekView(typeof window !== 'undefined' && window.innerWidth < 768 ? currentWeekNum : 'all');
  }, [reportMonth, weekNums, currentWeekNum]);

  // Demo fallback: update generated sessions when reportMonth changes without Supabase
  useEffect(() => {
    if (isSupabaseConfigured) return;
    setSessions(decorateSessions(INITIAL_SESSIONS as unknown as RawSession[], reportMonth));
  }, [reportMonth]);

  const liveTgId = useMemo(() => {
    const tgs = sessions.filter((s) => s.type === 'TG' || s.type === 'SPBB').sort((a, b) => a.date.localeCompare(b.date));
    return (
      tgs.find((s) => s.statusWindow === 'live') ?? tgs.find((s) => s.statusWindow === 'open') ?? tgs[tgs.length - 1]
    )?.id ?? 'w4-tg';
  }, [sessions]);

  const applySheet = (sheet: RawSheet, localeId: number | null) => {
    setSessions(decorateSessions(sheet.sessions, reportMonth));
    setMembers((prev) =>
      localeId === null
        ? sheet.members
        : [...prev.filter((m) => m.localeId !== localeId), ...sheet.members.map((m) => ({ ...m, localeId, leftAt: m.leftAt ?? null }))]
    );
    setLogs((prev) => ({ ...(localeId === null ? {} : prev), ...mapLogs(sheet.logs) }));
  };

  // Public locale selectors load only when TK or coordinator access is chosen.
  useEffect(() => {
    if (!isSupabaseConfigured) return;
    (async () => {
      try {
        fetchUpcomingEvents().then(setEvents).catch(() => undefined);
        await ensureSessions();
        setLoadError(null);
      } catch (err) {
        setLoadError(err instanceof Error ? err.message : 'Could not reach Supabase');
      } finally {
        setDataLoading(false);
      }
    })();
  }, [reloadTick]);

  // Supabase: Regular TK / Coordinator load their own locale only
  useEffect(() => {
    if (!isSupabaseConfigured || (role !== 'tk' && role !== 'coordinator')) return;
    let cancelled = false;
    (async () => {
      try {
        // Ensure real session rows exist for this month before loading.
        // If it fails, log and continue — the load RPC may still return existing rows.
        await ensureMonthSessions(reportMonth).catch((e: unknown) =>
          console.warn('[ensureMonthSessions]', e instanceof Error ? e.message : e)
        );
        if (cancelled) return;
        const sheet = await fetchLocaleDutySheet(selectedLocaleId, reportMonth);
        if (!cancelled) applySheet(sheet as unknown as RawSheet, selectedLocaleId);
      } catch (err) {
        triggerToast(err instanceof Error ? err.message : 'Could not load the sheet');
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [role, selectedLocaleId, reportMonth, reloadTick]);

  // Supabase: Officer loads everything (+ live updates)
  useEffect(() => {
    if (!isSupabaseConfigured || role !== 'officer') return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = async () => {
      try {
        // Ensure real session rows exist for this month before loading.
        // If it fails, log and continue — the load RPC may still return existing rows.
        await ensureMonthSessions(reportMonth).catch((e: unknown) =>
          console.warn('[ensureMonthSessions]', e instanceof Error ? e.message : e)
        );
        if (cancelled) return;
        const [d, profiles] = await Promise.all([
          fetchOfficerMonth(reportMonth),
          fetchMemberProfiles().catch(() => ({} as Awaited<ReturnType<typeof fetchMemberProfiles>>)),
        ]);
        if (cancelled) return;
        const officerLocales = mapLocales(d.locales);
        setLocales(officerLocales);
        if (officerLocales[0]) {
          setSelectedCity(officerLocales[0].city);
          if (officerCityName) setSelectedLocaleId(officerLocales[0].id);
        }
        applySheet({ ...d, members: d.members.map((m) => ({ ...m, ...(profiles[m.id] ?? {}) })) }, null);
        setReports(formatReports(d.reports));
      } catch (err) {
        triggerToast(err instanceof Error ? err.message : 'Could not load officer data');
      }
    };
    officerFetchEvents().then((ev) => { if (!cancelled) setEvents(ev); }).catch(() => undefined);
    load();
    const ch = subscribeToAttendanceChanges(() => {
      clearTimeout(timer);
      timer = setTimeout(load, 1500);
    });
    return () => { cancelled = true; clearTimeout(timer); supabase.removeChannel(ch); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [role, reportMonth, reloadTick, officerCityName]);

  // Supabase: coordinator re-opens their submitted report
  useEffect(() => {
    if (!isSupabaseConfigured || role !== 'coordinator' || coordTab !== 'report') return;
    fetchCoordinatorReport(selectedLocaleId, coordPinInput, reportMonth)
      .then((r) => {
        if (!r) return;
        const [fr] = formatReports([r]);
        setReports((prev) => [fr, ...prev.filter((x) => !(x.localeId === fr.localeId && x.month === fr.month))]);
      })
      .catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [role, coordTab, selectedLocaleId, reportMonth]);

  useEffect(() => {
    if (liveTg) setCoordSessionId(liveTg.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liveTg]);

  const getWeekBestStatus = (memberId: string, weekNum: number): string => {
    const rank: Record<string, number> = { P: 5, S: 4, D: 3, A: 2, N: 1, '-': 0 };
    let best = '-';
    sessions
      .filter((s) => s.weekNum === weekNum && s.type !== 'Practice')
      .forEach((s) => {
        const lg = logs[`${memberId}_${s.id}`];
        if (lg && lg.confirmed && rank[lg.status] > rank[best]) {
          best = lg.status;
        }
      });
    return best;
  };

  const computeMemberRollup = (memberId: string) => {
    let weeksDuty = 0;
    const weekMarkers: Record<number, string> = {};
    for (const w of weekNums) {
      const mk = getWeekBestStatus(memberId, w);
      weekMarkers[w] = mk;
      if (mk === 'S' || mk === 'P') weeksDuty++;
    }
    const bucket =
      weeksDuty >= 3 ? '3-4 Weeks Duty' : weeksDuty >= 1 ? '1-2 Weeks Duty' : 'No Duty';
    return { weeksDuty, bucket, weekMarkers };
  };

  const computeLocaleSummary = (localeId: number) => {
    const locMembers = members.filter((m) => m.localeId === localeId && !m.leftAt);
    let duty34 = 0,
      duty12 = 0,
      noDuty = 0;
    locMembers.forEach((m) => {
      const r = computeMemberRollup(m.id);
      if (r.bucket === '3-4 Weeks Duty') duty34++;
      else if (r.bucket === '1-2 Weeks Duty') duty12++;
      else noDuty++;
    });
    return { total: locMembers.length, duty34, duty12, noDuty };
  };

  const handleCellChange = async (
    memberId: string,
    sessionId: string,
    newStatus: AttendanceStatus,
    sourceRole: 'self' | 'coordinator' | 'officer'
  ) => {
    const key = `${memberId}_${sessionId}`;
    const prev = logs[key]?.status ?? 'N';
    const prevLog = logs[key];
    const member = members.find((m) => m.id === memberId);
    const sess = sessions.find((s) => s.id === sessionId);
    if (!member || !sess) return;

    setLogs((prevLogs) => ({
      ...prevLogs,
      [key]: {
        memberId,
        sessionId,
        status: newStatus,
        source: sourceRole,
        attendedVia: 'live',
        confirmed: true,
        updatedAt: 'Just now',
      },
    }));

    setEditHistory((prevHist) => [
      {
        id: `ed-${Date.now()}`,
        memberName: member.fullName,
        localeName: currentLocale.name,
        sessionLabel: sess.label,
        oldStatus: prev,
        newStatus,
        by:
          sourceRole === 'officer'
            ? 'Daniel Reyes (Officer)'
            : sourceRole === 'coordinator'
            ? `${currentLocale.coordinator} (Coordinator)`
            : `${member.fullName} (Regular TK)`,
        at: 'Just now',
        reason: 'Direct table edit',
      },
      ...prevHist,
    ]);

    triggerToast(`${member.fullName} (${sess.label}) → ${newStatus}`);

    try {
      if (sourceRole === 'officer') {
        if (isSupabaseConfigured) {
          await officerEditAttendanceCell({
            memberId, sessionId, oldStatus: prev as AttendanceStatus, newStatus, reason: 'Officer inline sheet edit',
          });
        }
      } else {
        await updateTableCellStatus({
          localeId: member.localeId,
          memberId,
          sessionId,
          status: newStatus,
          source: sourceRole,
          localeCode: sourceRole === 'coordinator' ? String(currentLocale.id) : undefined,
          pin: sourceRole === 'coordinator' ? coordPinInput : undefined,
        });
      }
    } catch (err) {
      if (isSupabaseConfigured) {
        triggerToast(err instanceof Error ? err.message : 'Update rejected');
        setLogs((p) => {
          const n = { ...p };
          if (prevLog) n[key] = prevLog;
          else delete n[key];
          return n;
        });
      }
    }
  };

  const handleCoordinatorBatchSubmit = async () => {
    if (!liveTg) {
      triggerToast('The roster is only open while a TG or SPBB day is live.');
      return;
    }
    const keys = Object.keys(coordDraft);
    if (keys.length === 0) {
      triggerToast('Tap S / P / D / A on at least one member first.');
      return;
    }

    setLogs((prevLogs) => {
      const next = { ...prevLogs };
      keys.forEach((mId) => {
        next[`${mId}_${coordSessionId}`] = {
          memberId: mId,
          sessionId: coordSessionId,
          status: coordDraft[mId],
          source: 'coordinator',
          attendedVia: 'live',
          confirmed: true,
          updatedAt: 'Just now',
        };
      });
      return next;
    });

    setCoordDraft({});
    triggerToast(`Submitted ${keys.length} entries to ${currentLocale.name} table`);

    try {
      await submitCoordinatorBatchRoster({
        localeCode: String(currentLocale.id),
        pin: coordPinInput,
        sessionId: coordSessionId,
        entries: keys.map((mId) => ({ member_id: mId, status: coordDraft[mId] })),
      });
    } catch (err) {
      if (isSupabaseConfigured) {
        triggerToast(err instanceof Error ? err.message : 'Submission rejected');
        setReloadTick((n) => n + 1);
      }
    }
  };

  const unreadReports = reports.filter((r) => !r.reviewed).length;
  const closeSidebarOnMobile = () => {
    if (typeof window !== 'undefined' && window.innerWidth < 768) setSidebarOpen(false);
  };

  const buildLocaleRows = (): LocaleSummaryRow[] =>
    locales.map((l) => ({ city: l.city, locale: l.name, ...computeLocaleSummary(l.id) }));

  const buildMemberRows = (): MemberStatusRow[] =>
    locales.flatMap((loc) =>
      members
        .filter((m) => m.localeId === loc.id && !m.leftAt)
        .map((m) => {
          const r = computeMemberRollup(m.id);
          return {
            city: loc.city,
            locale: loc.name,
            name: m.fullName,
            category: TK_CATEGORY_LABELS[m.category ?? 'locale'],
            hold: m.onHold ? 'Yes' : '',
            weeks: weekNums.map((w) => r.weekMarkers[w]),
            weeksDuty: r.weeksDuty,
            status: r.bucket,
          };
        })
    );

  const handleDownloadExcel = async () => {
    const rows = reports
      .filter((r) => r.month === reportMonth)
      .map((r) => {
        const loc = locales.find((l) => l.id === r.localeId);
        return {
          city: loc?.city ?? '',
          locale: loc?.name ?? '',
          month: r.month,
          position: r.position,
          coordinator: r.coordinatorName,
          tkConcerns: r.tkConcerns.map((c) => `${c.name} - ${c.text}`).join('\n'),
          general: r.general,
          actions: r.actions,
          other: r.other,
          submittedAt: r.submittedAt,
        };
      });
    try {
      await downloadExcel(reportMonthLabel, buildLocaleRows(), buildMemberRows(), rows);
    } catch {
      triggerToast('Could not create the Excel file.');
    }
  };

  const handleDownloadPdf = () => {
    if (!printPdf(reportMonthLabel, buildLocaleRows(), buildMemberRows())) {
      triggerToast('Allow pop-ups to download the PDF.');
    }
  };

  const handleSubmitReport = async (r: Omit<MonthlyReport, 'id' | 'submittedAt' | 'reviewed'>) => {
    const submittedAt = new Date().toLocaleString('en-PH', { dateStyle: 'medium', timeStyle: 'short' });
    try {
      if (isSupabaseConfigured) {
        await submitCoordinatorReport({
          localeId: r.localeId, pin: coordPinInput, month: r.month, position: r.position, name: r.coordinatorName,
          tkConcerns: r.tkConcerns, general: r.general, actions: r.actions, other: r.other,
        });
      }
    } catch (err) {
      triggerToast(err instanceof Error ? err.message : 'Report was not sent');
      return;
    }
    setReports((prev) => [
      { ...r, id: `rep-${r.localeId}-${r.month}`, submittedAt, reviewed: false },
      ...prev.filter((x) => !(x.localeId === r.localeId && x.month === r.month)),
    ]);
    triggerToast('Report sent to the officers');
  };

  const handleReview = (r: MonthlyReport) => {
    setReports((prev) => prev.map((x) => (x.id === r.id ? { ...x, reviewed: true } : x)));
    if (isSupabaseConfigured) markReportReviewed(r.localeId, r.month).catch(() => undefined);
  };

  const persist = async (fn: () => Promise<unknown>): Promise<boolean> => {
    if (!isSupabaseConfigured) return true;
    try {
      await fn();
      return true;
    } catch (err) {
      triggerToast(err instanceof Error ? err.message : 'Change was not saved');
      return false;
    }
  };
  const todayStr = () => new Date().toISOString().slice(0, 10);

  const handleSaveEvent = async (ev: Omit<EventItem, 'id'> & { id?: string }): Promise<boolean> => {
    let id = ev.id ?? `ev-${Date.now()}`;
    if (isSupabaseConfigured) {
      try {
        id = await officerSaveEvent(ev);
      } catch (err) {
        triggerToast(err instanceof Error ? err.message : 'Could not save the event');
        return false;
      }
    }
    setEvents((prev) => [{ ...ev, id }, ...prev.filter((e) => e.id !== id)]);
    triggerToast(ev.id ? 'Event updated' : 'Event added');
    return true;
  };
  const handleDeleteEvent = async (id: string) => {
    if (isSupabaseConfigured) {
      try {
        await officerDeleteEvent(id);
      } catch (err) {
        triggerToast(err instanceof Error ? err.message : 'Could not delete the event');
        return;
      }
    }
    setEvents((prev) => prev.filter((e) => e.id !== id));
    triggerToast('Event deleted');
  };

  const handleCreateSpbb = async (eventName: string, dates: string[], liveStart: string, liveEnd: string): Promise<boolean> => {
    if (!isSupabaseConfigured) {
      triggerToast('Connect Supabase to create SPBB days.');
      return false;
    }
    try {
      await officerCreateSpbbEvent(eventName, dates, liveStart, liveEnd);
    } catch (err) {
      triggerToast(err instanceof Error ? err.message : 'Could not create the event');
      return false;
    }
    triggerToast(`${eventName} created`);
    setReloadTick((n) => n + 1);
    return true;
  };
  const handleDeleteSpbb = async (eventName: string) => {
    if (!isSupabaseConfigured) return;
    try {
      await officerDeleteSpbbEvent(eventName);
      triggerToast(`${eventName} deleted`);
      setReloadTick((n) => n + 1);
    } catch (err) {
      triggerToast(err instanceof Error ? err.message : 'Could not delete the event');
    }
  };

  const handleUpdateMembers = async (
    ids: string[],
    patch: { category?: TkCategory; onHold?: boolean; holdReason?: string }
  ) => {
    if (!(await persist(() => officerUpdateMembers(ids, patch)))) return;
    setMembers((prev) =>
      prev.map((m) => (ids.includes(m.id) ? { ...m, ...patch } : m))
    );
    if (patch.category !== undefined) triggerToast(ids.length === 1 ? 'Category updated' : `${ids.length} categories updated`);
    else if (patch.onHold !== undefined) triggerToast(patch.onHold ? 'Put on hold' : 'Hold released');
  };

  const handleAddMember = async (name: string) => {
    const clean = name.trim();
    if (!clean) return;
    let id = `m-${Date.now()}`;
    if (isSupabaseConfigured) {
      try {
        id = await officerAddMember(currentLocale.id, clean);
      } catch (err) {
        triggerToast(err instanceof Error ? err.message : 'Could not add member');
        return;
      }
    }
    setMembers((prev) => [...prev, { id, localeId: currentLocale.id, fullName: clean, joinedAt: todayStr(), leftAt: null }]);
    triggerToast(`${clean} added to ${currentLocale.name}`);
  };
  const handleRenameMember = async (id: string, name: string) => {
    if (!(await persist(() => officerRenameMember(id, name)))) return;
    setMembers((prev) => prev.map((m) => (m.id === id ? { ...m, fullName: name } : m)));
    triggerToast('Name updated');
  };
  const handleSetLeft = async (id: string, leftAt: string | null) => {
    if (!(await persist(() => officerSetMemberLeft(id, leftAt)))) return;
    setMembers((prev) => prev.map((m) => (m.id === id ? { ...m, leftAt } : m)));
    triggerToast(leftAt ? 'Member removed' : 'Member restored');
  };

  const CELL_WIDTH = 'w-11 min-w-[2.75rem] max-w-[2.75rem] shrink-0';

  const saveNameColWidth = (width: number) => {
    try {
      localStorage.setItem(NAME_COL_STORAGE_KEY, String(width));
    } catch {
      /* storage unavailable */
    }
  };

  const startNameColResize = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const handle = e.currentTarget;
    const startX = e.clientX;
    const startWidth = nameColWidth;
    let latest = startWidth;
    try {
      handle.setPointerCapture(e.pointerId);
    } catch {
      /* pointer capture unavailable */
    }
    const prevUserSelect = document.body.style.userSelect;
    document.body.style.userSelect = 'none';
    const onMove = (ev: PointerEvent) => {
      latest = Math.min(NAME_COL_MAX, Math.max(NAME_COL_MIN, Math.round(startWidth + ev.clientX - startX)));
      setNameColWidth(latest);
    };
    const finish = () => {
      handle.removeEventListener('pointermove', onMove);
      handle.removeEventListener('pointerup', finish);
      handle.removeEventListener('pointercancel', finish);
      handle.removeEventListener('lostpointercapture', finish);
      document.body.style.userSelect = prevUserSelect;
      saveNameColWidth(latest);
    };
    handle.addEventListener('pointermove', onMove);
    handle.addEventListener('pointerup', finish);
    handle.addEventListener('pointercancel', finish);
    handle.addEventListener('lostpointercapture', finish);
  };

  const setAndSaveNameColWidth = (width: number) => {
    const next = Math.min(NAME_COL_MAX, Math.max(NAME_COL_MIN, Math.round(width)));
    setNameColWidth(next);
    saveNameColWidth(next);
  };

  const renderEditableDutyTable = (sourceRole: 'self' | 'coordinator' | 'officer') => {
    const sorted = [...members]
      .filter(
        (m) =>
          m.localeId === currentLocale.id &&
          !m.leftAt &&
          m.fullName.toLowerCase().includes(memberSearch.toLowerCase())
      )
      .sort((a, b) =>
        a.fullName.localeCompare(b.fullName, 'en', { sensitivity: 'base' })
      );

    const visibleWeeks = weekView === 'all' || !weekNums.includes(weekView) ? weekNums : [weekView];
    const chip = (active: boolean) =>
      `shrink-0 px-3.5 py-2 rounded-xl border text-left leading-tight transition-all cursor-pointer ${
        active
          ? 'bg-gradient-to-r from-[var(--accent)] to-[var(--accent-light)] border-transparent text-white font-semibold shadow-sm'
          : 'border-[var(--glass-border)] bg-[var(--glass)] text-app-muted hover:text-app hover:bg-[var(--glass-strong)]'
      }`;
    const legendChip = (cls: string, text: string) => (
      <span className={`inline-flex items-center justify-center min-w-[1.5rem] px-1.5 py-0.5 rounded font-mono text-[11px] font-semibold ${cls}`}>{text}</span>
    );
    const autoFitNameCol = () => {
      try {
        const ctx = document.createElement('canvas').getContext('2d');
        if (!ctx) return;
        ctx.font = '500 12px Inter, system-ui, sans-serif';
        const widestName = sorted.reduce((max, m) => Math.max(max, ctx.measureText(m.fullName).width), 0);
        const indexWidth = 6 + 8 + String(sorted.length || 1).length * 7;
        setAndSaveNameColWidth(widestName + indexWidth + 16 + 10);
      } catch {
        /* ignore */
      }
    };

    return (
      <>
      <div className="px-3 sm:px-4 py-3 space-y-2.5 border-b border-divider bg-transparent">
        <div className="flex gap-1.5 overflow-x-auto pb-1" role="tablist" aria-label="Weeks">
          {weekNums.map((w) => (
            <button key={w} role="tab" aria-selected={weekView === w} onClick={() => setWeekView(w)} className={chip(weekView === w)}>
              <div className="text-xs font-semibold">
                Week {w}
                {w === currentWeekNum && <span className="ml-1.5 inline-block w-1.5 h-1.5 rounded-full bg-emerald-400 align-middle" title="This week" />}
              </div>
              <div className="text-[10px] opacity-70">{weekLabel(w).replace(/^WEEK \d+ \(|\)$/g, '')}</div>
            </button>
          ))}
          <button role="tab" aria-selected={weekView === 'all'} onClick={() => setWeekView('all')} className={chip(weekView === 'all')}>
            <div className="text-xs font-semibold">All weeks</div>
            <div className="text-[10px] opacity-70">Full month</div>
          </button>
        </div>
        <details className="text-xs">
          <summary className="cursor-pointer text-app-muted hover:text-app py-1">What do the letters mean?</summary>
          <div className="mt-2 space-y-2 text-app">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
              <span className="font-semibold text-app-muted">PM, WS, TG, SPBB</span>
              <span>{legendChip(CELL_TONE.D, 'D')} Dumalo</span>
              <span>{legendChip(CELL_TONE.S, 'S')} Sumayaw</span>
              <span>{legendChip(CELL_TONE.P, 'P')} Program</span>
              <span>{legendChip(CELL_TONE.A, 'A')} Absent</span>
              <span>{legendChip(CELL_TONE.N, 'N')} No Attendance</span>
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
              <span className="font-semibold text-app-muted">Practice</span>
              <span>{legendChip(PRACTICE_TONE.A, 'A')} Absent</span>
              <span>{legendChip(PRACTICE_TONE.K, 'K')} Kids TK</span>
              <span>{legendChip(PRACTICE_TONE.D, 'D')} District TK</span>
              <span>{legendChip(PRACTICE_TONE.S, 'S')} Self Study</span>
              <span>{legendChip(PRACTICE_TONE.NP, 'N')} No Practice</span>
              <span>{legendChip(PRACTICE_TONE.N, 'N')} No Attendance</span>
            </div>
            <p className="text-app-muted">Each column locks when its entry window ends. The batch roster (coordinators) only opens while TG or an SPBB day is live. A green dot on a column means it is open for entries. Closed columns are locked; ask an officer to change them.</p>
          </div>
        </details>
      </div>
      {/* Two-pane attendance grid */}
      <div className="h-[calc(100dvh-64px)] overflow-y-auto bg-transparent">
        <div className="flex">
          {/* Left pane: names (resizable column) */}
          <div
            className="duty-names-pane relative shrink-0 border-r border-divider-strong shadow-[4px_0_16px_-4px_rgba(0,0,0,0.35)] z-20"
            style={{ width: `${nameColWidth}px` }}
          >
            <div className="sticky top-0 z-10 h-14 flex items-center px-2.5 font-semibold text-xs text-app bg-[var(--glass-strong)] border-b border-divider-strong">
              Name
            </div>
            {sorted.map((m, idx) => {
              const isHovered = hoveredDutyRow === idx;
              const isStriped = idx % 2 === 1;
              return (
                <div
                  key={m.id}
                  className={`h-11 flex items-center px-2 whitespace-nowrap text-xs font-medium text-app border-b border-divider transition-colors ${
                    isHovered ? '!bg-white/[0.08] dark:!bg-white/[0.08]' : isStriped ? 'bg-black/[0.025] dark:bg-white/[0.025]' : 'bg-transparent'
                  }`}
                  onMouseEnter={() => setHoveredDutyRow(idx)}
                  onMouseLeave={() => setHoveredDutyRow(null)}
                  onTouchStart={() => setHoveredDutyRow(idx)}
                  onTouchEnd={() => setHoveredDutyRow(null)}
                >
                  <span className="pl-1.5 pr-2 font-mono text-[10px] text-app-muted tabular-nums shrink-0">{idx + 1}</span>
                  <span title={m.fullName} className="truncate">{m.fullName}</span>
                </div>
              );
            })}
            {/* Drag handle: drag to resize the name column, double-click to fit names */}
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize name column"
              aria-valuemin={NAME_COL_MIN}
              aria-valuemax={NAME_COL_MAX}
              aria-valuenow={nameColWidth}
              tabIndex={0}
              title="Drag to resize name column (double-click to fit names)"
              onPointerDown={startNameColResize}
              onDoubleClick={autoFitNameCol}
              onKeyDown={(e) => {
                if (e.key === 'ArrowLeft') {
                  e.preventDefault();
                  setAndSaveNameColWidth(nameColWidth - 16);
                } else if (e.key === 'ArrowRight') {
                  e.preventDefault();
                  setAndSaveNameColWidth(nameColWidth + 16);
                }
              }}
              className="group absolute inset-y-0 right-0 z-30 flex w-3 translate-x-1/2 cursor-col-resize touch-none items-start justify-center outline-none focus-visible:bg-[var(--accent)]/10"
            >
              <span className="mt-4 h-6 w-1 rounded-full bg-app-muted/60 transition-colors group-hover:bg-[var(--accent)] group-active:bg-[var(--accent)] group-focus-visible:bg-[var(--accent)]" />
            </div>
          </div>

          {/* Right pane: session cells */}
          <div className="flex-1 min-w-0 overflow-x-auto overscroll-x-contain">
            <div className="w-max">
              {/* Header row - 2 rows: Top for week spanning, Bottom for session headers */}
              <div className="sticky top-0 z-10 h-14 flex bg-[var(--glass-strong)] border-b border-divider-strong">
              {visibleWeeks.map((w) => {
                const wSessions = sessions.filter((s) => s.weekNum === w);
                return (
                  <div key={w} className="flex flex-col border-r border-divider-strong shrink-0">
                    {/* Top row: Week label spanning all columns of that week */}
                    <div className="h-6 px-2 flex items-center border-b border-divider bg-[var(--glass-strong)] overflow-hidden">
                      <span className="sticky left-0 font-mono text-[10px] font-semibold tracking-wider text-app whitespace-nowrap">
                        {weekLabel(w)}
                      </span>
                    </div>
                    {/* Bottom row: individual column headers */}
                    <div className="h-8 flex bg-[var(--glass-strong)]">
                      {wSessions.map((s) => (
                        <div
                          key={s.id}
                          className={`${CELL_WIDTH} border-r border-divider text-center font-mono leading-tight py-1 px-0.5 flex flex-col justify-center`}
                        >
                          <div className={`font-semibold text-[11px] ${s.type === 'TG' ? 'text-[var(--accent)]' : 'text-app'}`}>
                            {s.shortLabel}
                          </div>
                          <div className="text-[9px] text-app-muted font-normal">
                            {s.date.slice(5)}
                            {s.statusWindow !== 'closed' && (
                              <span className="ml-0.5 inline-block w-1.5 h-1.5 rounded-full bg-emerald-500 align-middle" title="Open for entries" />
                            )}
                          </div>
                        </div>
                      ))}
                      <div className={`${CELL_WIDTH} text-center font-mono py-1 px-0.5 flex items-center justify-center`}>
                        <span className="text-[10px] font-semibold text-app-muted">Week {w}</span>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Body rows */}
            {sorted.map((m, idx) => {
              const rollup = computeMemberRollup(m.id);
              const isHovered = hoveredDutyRow === idx;
              const isStriped = idx % 2 === 1;
              return (
                <div
                  key={m.id}
                  className={`h-11 flex border-b border-divider transition-colors ${
                    isHovered ? '!bg-white/[0.08] dark:!bg-white/[0.08]' : isStriped ? 'bg-black/[0.025] dark:bg-white/[0.025]' : 'bg-transparent'
                  }`}
                  onMouseEnter={() => setHoveredDutyRow(idx)}
                  onMouseLeave={() => setHoveredDutyRow(null)}
                  onTouchStart={() => setHoveredDutyRow(idx)}
                  onTouchEnd={() => setHoveredDutyRow(null)}
                >
                  {visibleWeeks.map((w) => {
                    const wSessions = sessions.filter((s) => s.weekNum === w);
                    const wkBest = rollup.weekMarkers[w];
                    const wkDot =
                      wkBest === 'S' || wkBest === 'P'
                        ? 'text-emerald-700 dark:text-emerald-300 font-bold'
                        : wkBest === 'D'
                        ? 'text-amber-600 dark:text-amber-400 font-semibold'
                        : 'text-app-muted';

                    return (
                      <div key={w} className="flex border-r border-divider-strong shrink-0">
                        {wSessions.map((s) => {
                          const locked = sourceRole !== 'officer' && s.statusWindow === 'closed';
                          const isFuture = s.statusWindow === 'closed' && s.date > todayStr();
                          const lg = logs[`${m.id}_${s.id}`] ?? { status: 'N' as AttendanceStatus };
                          const tone = (s.type === 'Practice' ? PRACTICE_TONE : CELL_TONE)[lg.status] ?? CELL_TONE.N;

                          return (
                            <div key={s.id} className={`${CELL_WIDTH} border-r border-divider flex items-center justify-center p-0.5`}>
                              {isFuture && sourceRole !== 'officer' ? (
                                <div
                                  className="w-10 h-10 sm:h-8 rounded-md font-mono text-xs flex items-center justify-center border border-dashed border-app-strong text-app-muted opacity-40 cursor-not-allowed"
                                  title="Future session not open yet"
                                >
                                  -
                                </div>
                              ) : (
                                <div className={`relative inline-flex items-center justify-center w-10 h-10 sm:h-8 rounded-md font-mono font-semibold text-sm sm:text-xs focus-within:ring-2 focus-within:ring-brand-500 ${tone} ${locked ? 'opacity-50' : ''}`}>
                                  <span className="pointer-events-none">{statusShort(lg.status)}</span>
                                  <select
                                    aria-label={`${m.fullName} ${s.label}`}
                                    value={lg.status}
                                    onChange={(e) =>
                                      handleCellChange(m.id, s.id, e.target.value as AttendanceStatus, sourceRole)
                                    }
                                    disabled={locked}
                                    className={`absolute inset-0 w-full h-full opacity-0 ${locked ? 'cursor-not-allowed' : 'cursor-pointer'}`}
                                  >
                                    {s.allowed.map((st) => (
                                      <option
                                        key={st}
                                        value={st}
                                        className="bg-surface text-app"
                                      >
                                        {statusLabel(st, s.type)}
                                      </option>
                                    ))}
                                  </select>
                                </div>
                              )}
                            </div>
                          );
                        })}
                        <div className={`${CELL_WIDTH} flex items-center justify-center font-mono text-xs ${wkDot}`}>
                          {wkBest}
                        </div>
                      </div>
                    );
                  })}
                </div>
              );
            })}
            </div>
          </div>
        </div>
      </div>
      </>
    );
  };

  const locSummary = computeLocaleSummary(currentLocale.id);
  const cityLocales = locales.filter((l) => l.city === selectedCity);
  const officerCities = [...new Set(locales.map((l) => l.city))];
  const scopedCityLabel = officerCityName
    ? (/\bcity\b/i.test(officerCityName) ? officerCityName : `${officerCityName} City`)
    : null;

  if (isSupabaseConfigured && (dataLoading || loadError || (role !== 'landing' && locales.length === 0))) {
    return (
      <div className="h-full flex flex-col items-center justify-center gap-3 p-6 text-center bg-page text-app">
        <div className="font-bold tracking-widest text-sm">COMBINED CITIES ATTENDANCE PLATFORM</div>
        {loadError ? (
          <>
            <p className="text-xs text-rose-500 max-w-xs">{loadError}</p>
            <button
              onClick={() => { setLoadError(null); setDataLoading(true); setReloadTick((n) => n + 1); }}
              className="px-4 py-2 rounded-xl bg-brand-800 text-white text-xs font-semibold"
            >
              Try again
            </button>
          </>
        ) : (
          <p className="text-xs text-app-muted">{dataLoading ? 'Loading…' : 'No locales found. Did you run the SQL migrations?'}</p>
        )}
      </div>
    );
  }

  return (
    <div className="h-full overflow-hidden bg-page text-app flex select-none">
      {/* Left Sidebar (Hidden on Landing Log-In View) */}
      {role === 'officer' && (
        <>
        {sidebarOpen && (
          <div className="fixed inset-0 z-30 bg-black/50 md:hidden" onClick={() => setSidebarOpen(false)} />
        )}
        <aside
          className={`${
            sidebarOpen ? 'translate-x-0' : '-translate-x-full md:hidden'
          } fixed md:static inset-y-0 left-0 z-40 w-64 shrink-0 glass-sidebar flex flex-col justify-between transition-transform`}
        >
          <div className="flex flex-col flex-1 min-h-0">
            <div className="h-14 px-4 border-b border-divider flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-[var(--accent)] to-[var(--accent-light)] text-white flex items-center justify-center font-mono font-bold text-xs shadow-sm">
                  TK
                </div>
                <span className="font-semibold text-sm tracking-tight text-app">{officerCityName ? scopedCityLabel : 'Combined Cities'}</span>
              </div>
              <button
                onClick={() => setSidebarOpen(false)}
                aria-label="Hide menu"
                title="Hide menu"
                className="p-2 rounded-xl text-app-muted hover:text-app hover:bg-[var(--glass)] transition-colors"
              >
                <span className="md:hidden"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M18 6 6 18" /><path d="m6 6 12 12" /></svg></span>
                <span className="hidden md:inline"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2" /><path d="M9 3v18" /><path d="m16 9-3 3 3 3" /></svg></span>
              </button>
            </div>

            {/* Officer Modules & 18-Locale Tree */}
            {role === 'officer' && (
            <div className="flex-1 overflow-y-auto px-2.5 py-3 space-y-4">
              <div className="space-y-1">
                <div className="px-3 pb-1 text-[10px] font-mono uppercase tracking-[0.08em] text-app-muted font-semibold">
                  Officer Modules
                </div>
                {[
                  { id: 'grid', label: 'Duty Sheet' },
                  { id: 'dashboard', label: 'Overall Status' },
                  { id: 'overview', label: 'TK Overview' },
                  { id: 'reports', label: 'Coordinator Reports' },
                  { id: 'upcoming', label: 'Upcoming Events' },
                  { id: 'admin', label: 'Members' },
                  { id: 'locales', label: 'Locales' },
                  { id: 'events', label: 'SPBB Days' },
                  { id: 'inbox', label: 'Live Venue Board (Per Locale)' },
                ].map((t) => {
                  const active = role === 'officer' && officerTab === t.id;
                  return (
                    <button
                      key={t.id}
                      onClick={() => {
                        setRole('officer');
                        setOfficerTab(t.id as OfficerTab);
                        closeSidebarOnMobile();
                      }}
                      className={`w-full px-3 py-2 rounded-xl text-xs text-left transition-all ${
                        active
                          ? 'bg-[var(--accent)]/18 text-[var(--accent)] font-semibold border border-[var(--accent)]/30 shadow-sm'
                          : 'text-app-muted hover:text-app hover:bg-[var(--glass)] font-medium border border-transparent'
                      }`}
                    >
                      <span className="flex items-center justify-between">
                        {t.label}
                        {t.id === 'reports' && unreadReports > 0 && (
                          <span className="ml-2 px-1.5 py-0.2 rounded-full bg-[var(--accent)] text-white text-[10px] font-mono">
                            {unreadReports}
                          </span>
                        )}
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="space-y-2 pt-3 border-t border-divider">
                <div className="px-3 text-[10px] font-mono uppercase tracking-[0.08em] text-app-muted font-semibold">
                  {officerDistrictWide ? '18 Locales (3 Cities)' : scopedCityLabel}
                </div>
                {officerCities.map((city) => (
                  <div key={city} className="space-y-0.5">
                    <div className="px-3 py-0.5 text-[10px] font-semibold text-app-muted">{city}</div>
                    {locales
                      .filter((l) => l.city === city)
                      .map((l) => {
                        const active = selectedLocaleId === l.id;
                        return (
                          <button
                            key={l.id}
                            onClick={() => {
                              setSelectedCity(l.city);
                              setSelectedLocaleId(l.id);
                              closeSidebarOnMobile();
                            }}
                            className={`w-full px-3 py-1.5 rounded-xl text-xs flex items-center justify-between transition-all ${
                              active
                                ? 'bg-[var(--accent)]/18 text-[var(--accent)] font-semibold border border-[var(--accent)]/30'
                                : 'text-app-muted hover:text-app hover:bg-[var(--glass)] border border-transparent'
                            }`}
                          >
                            <span className="truncate">{l.name}</span>
                            <span className="font-mono text-[10px] opacity-75 shrink-0">{(l.code || '').split('-')[1]}</span>
                          </button>
                        );
                      })}
                  </div>
                ))}
              </div>
            </div>
            )}
          </div>
        </aside>
        </>
      )}

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0 h-full overflow-hidden">
        <header className="glass-nav sticky top-0 z-30 min-h-[3.5rem] sm:h-14 shrink-0 px-3 sm:px-6 py-2 sm:py-0 flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
          <div className="flex items-center gap-2 text-sm min-w-0">
            {role === 'officer' && (
              <button
                onClick={() => setSidebarOpen(!sidebarOpen)}
                aria-label={sidebarOpen ? 'Hide menu' : 'Show menu'}
                aria-expanded={sidebarOpen}
                title="Show menu"
                className={`p-2 rounded-xl border border-[var(--glass-border)] bg-[var(--glass)] hover:bg-[var(--glass-strong)] text-app transition-all ${sidebarOpen ? 'md:hidden' : ''}`}
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2" /><path d="M9 3v18" /><path d="m14 9 3 3-3 3" /></svg>
              </button>
            )}
            {role === 'landing' ? (
              <span className="font-bold tracking-widest text-xs sm:text-sm">COMBINED CITIES ATTENDANCE PLATFORM</span>
            ) : role === 'officer' ? (
              <span className="font-semibold truncate text-app">
                {OFFICER_TAB_LABELS[officerTab]}
                {(officerTab === 'grid' || officerTab === 'admin') && ` — ${currentLocale.name}`}
                {scopedCityLabel && <span className="ml-2 text-[10px] text-app-muted">{scopedCityLabel}</span>}
              </span>
            ) : (
              <>
                <span className="text-app-muted font-medium hidden sm:inline">{currentLocale.city}</span>
                <span className="text-app-muted/60 hidden sm:inline">/</span>
                <span className="font-semibold truncate text-app">{currentLocale.name}</span>
              </>
            )}
          </div>
          <div className={`flex items-center gap-2 shrink-0 grow sm:grow-0 justify-end ${role === 'landing' ? '' : 'w-full sm:w-auto'}`}>
            {role !== 'landing' && isSupabaseConfigured && (
              <input
                type="month"
                value={reportMonth}
                onChange={(e) => e.target.value && setReportMonth(e.target.value)}
                className="h-10 px-3 flex-1 min-w-0 sm:flex-none sm:w-[8.75rem] rounded-xl border border-[var(--glass-border)] bg-[var(--glass)] text-xs text-app font-mono focus:outline-none focus:ring-2 focus:ring-[var(--accent)]/60 [color-scheme:light] dark:[color-scheme:dark]"
              />
            )}
            <div className="relative z-10 flex items-center gap-1.5 shrink-0">
              <Sun size={14} className="hidden sm:inline-block text-app-muted shrink-0" aria-hidden="true" />
              <SquishSwitch
                checked={darkMode}
                onChange={handleThemeChange}
                ariaLabel="Toggle dark mode"
                width={54}
                height={28}
                radius={9999}
                speed={55}
                stretch={36}
                trackColor={darkMode ? 'rgba(255,255,255,0.14)' : 'rgba(0,0,0,0.12)'}
                trackOnColor={darkMode ? '#8b5cf6' : '#6d3fe0'}
                thumbColor="#ffffff"
                thumbOnColor="#ffffff"
                colorDuration={220}
              />
              <Moon size={14} className="hidden sm:inline-block text-app-muted shrink-0" aria-hidden="true" />
            </div>
            {role !== 'landing' && (
              <button
                onClick={async () => {
                  try {
                    if (isSupabaseConfigured) await signOutOfficer();
                  } catch {
                    /* already signed out */
                  }
                  setOfficerPassword('');
                  setOfficerCityName(null);
                  setOfficerDistrictWide(true);
                  setLocales(isSupabaseConfigured ? [] : INITIAL_LOCALES);
                  setMembers(isSupabaseConfigured ? [] : seed.members);
                  setLogs(isSupabaseConfigured ? {} : seed.logs);
                  setReports([]);
                  setSessions(isSupabaseConfigured ? [] : decorateSessions(INITIAL_SESSIONS as unknown as RawSession[], reportMonth));
                  setCoordPinInput('');
                  setCoordTab('duty');
                  setLoginStep('stack');
                  setRole('landing');
                }}
                className={GLASS_BTN}
              >
                Log Out
              </button>
            )}
          </div>
        </header>

        <main className="flex-1 overflow-y-auto p-3 sm:p-6 bg-transparent">
          {/* VIEW 1: CENTERED LOG-IN SCREEN */}
          {role === 'landing' && (
            <section className="min-h-[calc(100vh-6.5rem)] flex flex-col items-center justify-center">
              <div className="w-full max-w-sm md:max-w-4xl md:grid md:grid-cols-2 md:gap-10 md:items-start space-y-8 md:space-y-0">
              <div className="space-y-5">
                <div className="text-center space-y-1.5">
                  <div className="inline-flex items-center justify-center w-10 h-10 rounded-2xl bg-brand-800 text-white font-mono font-bold text-sm">
                    TK
                  </div>
                  <h1 className="text-xl font-bold tracking-widest uppercase text-app">Log-In</h1>
                  <p className="text-xs text-app-muted">Combined Cities Attendance Platform</p>
                </div>

                <div className="glass-panel overflow-hidden">
                  {loginStep === 'stack' && (
                    <div className="divide-y divide-divider">
                      <button
                        onClick={() => { void loadPublicLocales('tk'); }}
                        className="w-full py-5 px-6 text-center hover:bg-[var(--glass-strong)] transition-colors"
                      >
                        <div className="text-base font-semibold text-app">Regular TK</div>
                        <div className="text-[11px] text-app-muted mt-0.5">
                          Select your city & locale · View & edit locale table
                        </div>
                      </button>
                      <button
                        onClick={() => { void loadPublicLocales('coordinator'); }}
                        className="w-full py-5 px-6 text-center hover:bg-[var(--glass-strong)] transition-colors"
                      >
                        <div className="text-base font-semibold text-app">Coordinator</div>
                        <div className="text-[11px] text-app-muted mt-0.5">
                          Choose your locale + PIN · Submit TG roster & monthly report
                        </div>
                      </button>
                      <button
                        onClick={() => setLoginStep('officer')}
                        className="w-full py-5 px-6 text-center hover:bg-[var(--glass-strong)] transition-colors"
                      >
                        <div className="text-base font-semibold text-app">Officer</div>
                        <div className="text-[11px] text-app-muted mt-0.5">
                          District or city officer login
                        </div>
                      </button>
                    </div>
                  )}

                  {loginStep === 'tk' && (
                    <div className="p-6 space-y-4">
                      <div className="flex items-center justify-between">
                        <button onClick={() => setLoginStep('stack')} className="text-xs text-app-muted hover:text-app transition-colors">
                          ← Back
                        </button>
                        <span className="text-[11px] font-mono uppercase tracking-wider font-semibold text-brand-400">Regular TK</span>
                      </div>
                      <div className="space-y-3">
                        <div>
                          <label className="block text-xs font-mono uppercase tracking-wider text-app-muted mb-1">Select City</label>
                          <select
                            value={selectedCity}
                            onChange={(e) => {
                              const city = e.target.value as CityName;
                              setSelectedCity(city);
                              const first = locales.find((l) => l.city === city);
                              if (first) setSelectedLocaleId(first.id);
                            }}
                            className={GLASS_SELECT}
                          >
                            <option value="Santa Rosa">Santa Rosa</option>
                            <option value="Biñan">Biñan</option>
                            <option value="San Pedro">San Pedro</option>
                          </select>
                        </div>
                        <div>
                          <label className="block text-xs font-mono uppercase tracking-wider text-app-muted mb-1">Select Locale</label>
                          <select
                            value={selectedLocaleId}
                            onChange={(e) => setSelectedLocaleId(Number(e.target.value))}
                            className={GLASS_SELECT}
                          >
                            {cityLocales.map((l) => (
                              <option key={l.id} value={l.id}>
                                {l.name}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>
                      <button
                        onClick={() => setRole('tk')}
                        className={GLASS_BTN_PRIMARY}
                      >
                        Enter Locale Table
                      </button>
                    </div>
                  )}

                  {loginStep === 'coordinator' && (
                    <div className="p-6 space-y-4">
                      <div className="flex items-center justify-between">
                        <button onClick={() => setLoginStep('stack')} className="text-xs text-app-muted hover:text-app transition-colors">
                          ← Back
                        </button>
                        <span className="text-[11px] font-mono uppercase tracking-wider font-semibold text-brand-400">Coordinator</span>
                      </div>
                      <div className="space-y-3">
                        <div>
                          <label className="block text-xs font-mono uppercase tracking-wider text-app-muted mb-1">Your Locale</label>
                          <select
                            value={coordLocaleId}
                            onChange={(e) => setCoordLocaleId(Number(e.target.value))}
                            className={GLASS_SELECT}
                          >
                            {(['Santa Rosa', 'Biñan', 'San Pedro'] as CityName[]).map((city) => (
                              <optgroup key={city} label={city}>
                                {locales.filter((l) => l.city === city).map((l) => (
                                  <option key={l.id} value={l.id}>{l.name}</option>
                                ))}
                              </optgroup>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="block text-xs font-mono uppercase tracking-wider text-app-muted mb-1">Coordinator PIN</label>
                          <input
                            type="password"
                            inputMode="numeric"
                            value={coordPinInput}
                            onChange={(e) => setCoordPinInput(e.target.value)}
                            className={GLASS_INPUT}
                          />
                        </div>
                      </div>
                      <button
                        onClick={async () => {
                            const found = locales.find((l) => l.id === coordLocaleId);
                          if (!found) return;
                          if (isSupabaseConfigured) {
                            try {
                              await coordinatorLogin(String(found.id), coordPinInput);
                            } catch (err) {
                              triggerToast(err instanceof Error ? err.message : 'Invalid PIN');
                              return;
                            }
                          } else if (coordPinInput !== found.pin) {
                            triggerToast('Invalid PIN (demo PIN: 1234)');
                            return;
                          }
                          setSelectedCity(found.city);
                          setSelectedLocaleId(found.id);
                          setCoordTab('duty');
                          setRole('coordinator');
                        }}
                        className={GLASS_BTN_PRIMARY}
                      >
                        Unlock Coordinator Account
                      </button>
                    </div>
                  )}

                  {loginStep === 'officer' && (
                    <div className="p-6 space-y-4">
                      <div className="flex items-center justify-between">
                        <button onClick={() => setLoginStep('stack')} className="text-xs text-app-muted hover:text-app transition-colors">
                          ← Back
                        </button>
                        <span className="text-[11px] font-mono uppercase tracking-wider font-semibold text-brand-400">District Officer</span>
                      </div>
                      <div className="space-y-3">
                        <input
                          type="email"
                          placeholder="Officer email"
                          value={officerEmail}
                          onChange={(e) => setOfficerEmail(e.target.value)}
                          className={GLASS_INPUT}
                        />
                        <input
                          type="password"
                          placeholder="Password"
                          value={officerPassword}
                          onChange={(e) => setOfficerPassword(e.target.value)}
                          className={GLASS_INPUT}
                        />
                      </div>
                      <button
                        disabled={officerBusy}
                        onClick={async () => {
                          if (isSupabaseConfigured) {
                            setOfficerBusy(true);
                            try {
                              const { officerScope } = await signInOfficer(officerEmail.trim(), officerPassword);
                              setLocales([]);
                              setMembers([]);
                              setLogs({});
                              setReports([]);
                              setSessions([]);
                              const scopedCity = officerScope.city_name;
                              setOfficerCityName(scopedCity);
                              setOfficerDistrictWide(officerScope.district_wide);
                              if (scopedCity) {
                                setLiveCityFilter('ALL');
                                setLiveLocaleFilter('ALL');
                              } else {
                                setLiveCityFilter('ALL');
                                setLiveLocaleFilter('ALL');
                              }
                            } catch (err) {
                              triggerToast(err instanceof Error ? err.message : 'Officer sign-in failed');
                              setOfficerBusy(false);
                              return;
                            }
                            setOfficerBusy(false);
                          }
                          setOfficerPassword('');
                          setRole('officer');
                          setOfficerTab('grid');
                        }}
                        className={GLASS_BTN_PRIMARY}
                      >
                        Sign In to Officer Workspace
                      </button>
                    </div>
                  )}
                </div>
              </div>
              <UpcomingEvents events={events} />
              </div>
            </section>
          )}

          {/* VIEW 2: REGULAR TK VIEW */}
          {role === 'tk' && (
            <section className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={selectedCity}
                    onChange={(e) => {
                      const c = e.target.value as CityName;
                      setSelectedCity(c);
                      const first = locales.find((l) => l.city === c);
                      if (first) setSelectedLocaleId(first.id);
                    }}
                    className="px-3 py-1.5 rounded-xl border border-[var(--glass-border)] bg-[var(--glass)] text-xs font-semibold text-app outline-none focus:border-brand-500 transition-colors"
                  >
                    <option value="Santa Rosa">Santa Rosa</option>
                    <option value="Biñan">Biñan</option>
                    <option value="San Pedro">San Pedro</option>
                  </select>
                  <select
                    value={selectedLocaleId}
                    onChange={(e) => setSelectedLocaleId(Number(e.target.value))}
                    className="px-3 py-1.5 rounded-xl border border-[var(--glass-border)] bg-[var(--glass)] text-xs font-semibold text-app outline-none focus:border-brand-500 transition-colors"
                  >
                    {cityLocales.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.name}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    placeholder="Find your name..."
                    value={memberSearch}
                    onChange={(e) => setMemberSearch(e.target.value)}
                    className="px-3 py-1.5 w-48 rounded-xl border border-[var(--glass-border)] bg-[var(--glass)] text-xs text-app placeholder:text-app-muted outline-none focus:border-brand-500 transition-colors"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-1.5 text-xs font-mono">
                  <div className="px-3 py-1 rounded-xl bg-[var(--glass)] border border-[var(--glass-border)]">
                    3-4 Weeks Duty: <strong className="text-emerald-500">{locSummary.duty34}</strong>
                  </div>
                  <div className="px-3 py-1 rounded-xl bg-[var(--glass)] border border-[var(--glass-border)]">
                    1-2 Weeks Duty: <strong className="text-brand-400">{locSummary.duty12}</strong>
                  </div>
                  <div className="px-3 py-1 rounded-xl bg-[var(--glass)] border border-[var(--glass-border)]">
                    No Duty: <strong className="text-rose-400">{locSummary.noDuty}</strong>
                  </div>
                </div>
              </div>

              <div className="glass-panel overflow-hidden">
                <div className="px-4 py-3 bg-[var(--glass-strong)] border-b border-divider flex items-center justify-between text-xs">
                  <span className="font-semibold text-app">
                    {currentLocale.city} — Locale of {currentLocale.name} Regular Duty Sheet
                  </span>
                  <span className="font-mono text-[11px] text-brand-400 bg-brand-500/10 px-2.5 py-0.5 rounded-full border border-brand-500/20">
                    Regular TK · Click Any Cell to Edit
                  </span>
                </div>
                {renderEditableDutyTable('self')}
              </div>
            </section>
          )}

          {/* VIEW 3: COORDINATOR VIEW */}
          {role === 'coordinator' && (
            <div className="flex gap-1.5 mb-4 p-1 rounded-2xl glass-panel w-fit">
              {([['duty', 'Duty Sheet'], ['report', 'Monthly Report']] as const).map(([id, lbl]) => (
                <button
                  key={id}
                  onClick={() => setCoordTab(id)}
                  className={`px-4 py-2 rounded-xl text-xs font-semibold transition-all ${
                    coordTab === id
                      ? 'bg-[var(--glass-strong)] text-app shadow-sm border border-[var(--glass-border)]'
                      : 'text-app-muted hover:text-app'
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>
          )}
          {role === 'coordinator' && coordTab === 'report' && (
            <CoordinatorReportForm
              key={`${currentLocale.id}-${reportMonth}`}
              locale={currentLocale}
              members={members}
              month={reportMonth}
              monthLabel={reportMonthLabel}
              existing={reports.find((r) => r.localeId === currentLocale.id && r.month === reportMonth)}
              onSubmit={handleSubmitReport}
            />
          )}
          {role === 'coordinator' && coordTab === 'duty' && (
            <section className="space-y-4">
              <div className="max-w-xl mx-auto w-full">
                <GlassPanel
                  title={`Batch ${liveTg?.type === 'SPBB' ? 'SPBB' : 'TG'} Duty Roster`}
                  meta={liveTg ? 'Live Session' : 'Roster Inactive'}
                >
                  <p className="text-xs text-app-muted mb-4">
                    Mark multiple members for the live {liveTg?.type === 'SPBB' ? 'SPBB day' : 'TG'} at once and submit to the locale table.
                  </p>

                  <div className="flex items-center justify-between gap-2 rounded-xl border border-[var(--glass-border)] bg-[var(--glass)] px-3.5 py-2.5 text-xs text-app mb-4">
                    <span className="text-app-muted">Session</span>
                    {liveTg ? (
                      <span className="font-semibold flex items-center gap-1.5">
                        <span className="inline-block w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                        {liveTg.label} · {liveTg.date} · Live now
                      </span>
                    ) : (
                      <span className="font-semibold text-amber-500">Not live</span>
                    )}
                  </div>
                  {!liveTg && (
                    <p className="text-xs text-app-muted">
                      This roster is only open while the TG or an SPBB day is live. Outside of that, use the duty sheet below or ask an officer.
                    </p>
                  )}

                  {liveTg && (
                    <>
                      <div className="divide-y divide-divider rounded-xl border border-[var(--glass-border)] bg-[var(--glass)] max-h-96 overflow-y-auto mb-4">
                        {members
                          .filter((m) => m.localeId === currentLocale.id && !m.leftAt)
                          .map((m) => {
                            const cur = coordDraft[m.id] ?? logs[`${m.id}_${coordSessionId}`]?.status ?? 'N';
                            return (
                              <div key={m.id} className="px-3.5 py-2.5 flex items-center justify-between text-xs hover:bg-[var(--glass-strong)] transition-colors">
                                <span className="font-medium text-app">{m.fullName}</span>
                                <div className="flex items-center gap-1">
                                  {(['S', 'P', 'D', 'A'] as AttendanceStatus[]).filter((st) => liveTg?.allowed.includes(st)).map((st) => (
                                    <button
                                      key={st}
                                      onClick={() => setCoordDraft((prev) => ({ ...prev, [m.id]: st }))}
                                      className={`w-7 h-7 rounded-lg font-mono text-xs font-semibold border transition-all ${
                                        cur === st
                                          ? 'bg-brand-600 text-white border-brand-500 shadow-sm'
                                          : 'bg-[var(--glass)] border-[var(--glass-border)] text-app hover:bg-[var(--glass-strong)]'
                                      }`}
                                    >
                                      {st}
                                    </button>
                                  ))}
                                </div>
                              </div>
                            );
                          })}
                      </div>

                      <button
                        onClick={handleCoordinatorBatchSubmit}
                        className={GLASS_BTN_PRIMARY}
                      >
                        Submit Coordinator Batch
                      </button>
                    </>
                  )}
                </GlassPanel>
              </div>

              <div className="glass-panel overflow-hidden">
                <div className="px-4 py-3 bg-[var(--glass-strong)] border-b border-divider flex items-center justify-between text-xs">
                  <span className="font-semibold text-app">
                    {currentLocale.city} — Locale of {currentLocale.name} Regular Duty Sheet
                  </span>
                  <span className="font-mono text-[11px] text-brand-400 bg-brand-500/10 px-2.5 py-0.5 rounded-full border border-brand-500/20">
                    Editable Table · Auto-Syncs
                  </span>
                </div>
                {renderEditableDutyTable('coordinator')}
              </div>
            </section>
          )}

          {/* VIEW 4: OFFICER WORKSPACE */}
          {role === 'officer' && officerTab === 'grid' && (
            <section className="space-y-4">
              <div className="glass-panel overflow-hidden">
                {renderEditableDutyTable('officer')}
              </div>
            </section>
          )}

          {role === 'officer' && officerTab === 'dashboard' && (
            <section className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h3 className="text-sm font-semibold text-app">All Locales — {reportMonthLabel}</h3>
                <div className="flex gap-2">
                  <button onClick={handleDownloadExcel} className={GLASS_BTN_PRIMARY}>
                    Download Excel
                  </button>
                  <button onClick={handleDownloadPdf} className={GLASS_BTN}>
                    Download PDF
                  </button>
                </div>
              </div>
              {officerCities.map((city) => (
                <GlassPanel
                  key={city}
                  title={city}
                  meta="Monthly Breakdown"
                  bodyClassName="p-0 overflow-x-auto"
                >
                  <table className="w-full text-left text-xs border-collapse">
                    <thead className="bg-[var(--glass-strong)] border-b border-divider font-mono uppercase text-[10px] text-app-muted">
                      <tr>
                        <th className="py-2.5 px-4">Locale</th>
                        <th className="py-2.5 px-3 text-right">3–4 Weeks</th>
                        <th className="py-2.5 px-3 text-right">1–2 Weeks</th>
                        <th className="py-2.5 px-3 text-right">No Duty</th>
                        <th className="py-2.5 px-4 text-right">Total</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-divider">
                      {locales
                        .filter((l) => l.city === city)
                        .map((loc, idx) => {
                          const s = computeLocaleSummary(loc.id);
                          return (
                            <tr key={loc.id} className={`transition-colors hover:bg-[var(--glass-strong)] ${idx % 2 === 1 ? 'bg-[var(--glass)]' : ''}`}>
                              <td className="py-2.5 px-4 font-medium text-app">{loc.name}</td>
                              <td className="py-2.5 px-3 text-right font-mono text-emerald-500 font-semibold">
                                {s.duty34}
                              </td>
                              <td className="py-2.5 px-3 text-right font-mono text-brand-400 font-semibold">
                                {s.duty12}
                              </td>
                              <td className="py-2.5 px-3 text-right font-mono text-rose-400 font-semibold">
                                {s.noDuty}
                              </td>
                              <td className="py-2.5 px-4 text-right font-mono font-semibold text-app">{s.total}</td>
                            </tr>
                          );
                        })}
                    </tbody>
                  </table>
                </GlassPanel>
              ))}
            </section>
          )}

          {role === 'officer' && officerTab === 'inbox' && (
            <section className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h3 className="text-sm font-semibold text-app">Live Venue Board (Saturday TG — Per Locale)</h3>
                <div className="flex items-center gap-2">
                  {officerDistrictWide && <select
                    value={liveCityFilter}
                    onChange={(e) => {
                      setLiveCityFilter(e.target.value);
                      setLiveLocaleFilter('ALL');
                    }}
                    className="px-3 py-1.5 rounded-xl border border-[var(--glass-border)] bg-[var(--glass)] text-xs text-app outline-none focus:border-brand-500 transition-colors"
                  >
                    <option value="ALL">All Cities (3)</option>
                    {officerCities.map((city) => (
                      <option key={city} value={city}>{city} ({locales.filter((l) => l.city === city).length})</option>
                    ))}
                  </select>}
                  <select
                    value={liveLocaleFilter}
                    onChange={(e) => setLiveLocaleFilter(e.target.value)}
                    className="px-3 py-1.5 rounded-xl border border-[var(--glass-border)] bg-[var(--glass)] text-xs font-semibold text-app outline-none focus:border-brand-500 transition-colors"
                  >
                    <option value="ALL">All Locales (Per-Locale View)</option>
                    {locales
                      .filter((l) => liveCityFilter === 'ALL' || l.city === liveCityFilter)
                      .map((l) => (
                        <option key={l.id} value={String(l.id)}>
                          {l.city} — {l.name}
                        </option>
                      ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {locales
                  .filter(
                    (l) =>
                      (liveCityFilter === 'ALL' || l.city === liveCityFilter) &&
                      (liveLocaleFilter === 'ALL' || String(l.id) === liveLocaleFilter)
                  )
                  .map((loc) => {
                    const locMembers = members.filter((m) => m.localeId === loc.id && !m.leftAt);
                    return (
                      <GlassPanel
                        key={loc.id}
                        title={`${loc.city} — ${loc.name}`}
                        meta={loc.code}
                        bodyClassName="p-0"
                      >
                        <div className="divide-y divide-divider">
                          {locMembers.map((m, mIdx) => {
                            const lg = logs[`${m.id}_${liveTgId}`] ?? { status: 'N', source: 'self' };
                            return (
                              <div key={m.id} className={`px-4 py-2 flex items-center justify-between text-xs text-app transition-colors hover:bg-[var(--glass-strong)] ${mIdx % 2 === 1 ? 'bg-[var(--glass)]' : ''}`}>
                                <span>{m.fullName}</span>
                                <span className="font-mono font-bold">{lg.status}</span>
                              </div>
                            );
                          })}
                        </div>
                      </GlassPanel>
                    );
                  })}
              </div>
            </section>
          )}
          {role === 'officer' && officerTab === 'reports' && (
            <OfficerReports
              locales={locales}
              reports={reports}
              month={reportMonth}
              monthLabel={reportMonthLabel}
              onReview={handleReview}
            />
          )}

          {role === 'officer' && officerTab === 'overview' && (
            <TkOverview members={members} locales={locales} rollup={computeMemberRollup} monthLabel={reportMonthLabel} isDark={darkMode} lockedCity={!officerDistrictWide ? currentLocale.city : undefined} />
          )}

          {role === 'officer' && officerTab === 'upcoming' && (
            <EventsManager events={events} onSave={handleSaveEvent} onDelete={handleDeleteEvent} readOnly={!officerDistrictWide} />
          )}

          {role === 'officer' && officerTab === 'events' && (
            <SpbbManager
              sessions={sessions}
              monthLabel={reportMonthLabel}
              onCreate={handleCreateSpbb}
              onDelete={handleDeleteSpbb}
            />
          )}

          {role === 'officer' && officerTab === 'admin' && (
            <MemberManager
              locale={currentLocale}
              members={members}
              onAdd={handleAddMember}
              onRename={handleRenameMember}
              onRemove={(id) => handleSetLeft(id, todayStr())}
              onRestore={(id) => handleSetLeft(id, null)}
              onUpdate={handleUpdateMembers}
            />
          )}

          {role === 'officer' && officerTab === 'locales' && (
            <LocaleManager
              locales={locales}
              members={members}
              city={currentLocale.city}
              onCreate={async (city, draft, pin) => {
                try {
                  const id = await officerCreateLocale(city, draft, pin);
                  const made: LocaleItem = { id, city, name: draft.name.trim(), code: draft.code.trim(), coordinator: draft.coordinator.trim(), contact: draft.contact.trim(), pin: '', failedAttempts: 0, active: true };
                  setLocales((prev) => [...prev, made]);
                  triggerToast(`${made.name} created`);
                  return made;
                } catch (err) { triggerToast(err instanceof Error ? err.message : 'Could not create locale'); return null; }
              }}
              onSave={async (id, draft) => {
                try {
                  await officerSaveLocale(id, draft);
                  setLocales((prev) => prev.map((l) => l.id === id ? { ...l, name: draft.name.trim(), code: draft.code.trim(), coordinator: draft.coordinator.trim(), contact: draft.contact.trim() } : l));
                  triggerToast('Locale updated');
                } catch (err) { triggerToast(err instanceof Error ? err.message : 'Could not update locale'); }
              }}
              onSetActive={async (id, active) => {
                try {
                  await officerSetLocaleActive(id, active);
                  setLocales((prev) => prev.map((l) => l.id === id ? { ...l, active } : l));
                  triggerToast(active ? 'Locale reactivated' : 'Locale deactivated');
                } catch (err) { triggerToast(err instanceof Error ? err.message : 'Could not update locale status'); }
              }}
              onMoveMembers={async (ids, localeId) => {
                try {
                  await officerMoveMembers(ids, localeId);
                  setMembers((prev) => prev.map((m) => ids.includes(m.id) ? { ...m, localeId } : m));
                  triggerToast(`${ids.length} members moved`);
                  setReloadTick((n) => n + 1);
                } catch (err) { triggerToast(err instanceof Error ? err.message : 'Could not move members'); }
              }}
            />
          )}
        </main>
      </div>

      {toastMsg && (
        <div role="status" aria-live="polite" className="fixed bottom-4 left-4 right-4 sm:left-auto sm:max-w-sm z-50 px-4 py-3 rounded-2xl glass-panel text-app text-sm sm:text-xs font-medium shadow-lg" style={{ marginBottom: 'env(safe-area-inset-bottom)' }}>
           {toastMsg}
        </div>
      )}
    </div>
  );
}
