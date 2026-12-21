import React, { useEffect, useMemo, useState } from 'react';
import { CityName, LocaleItem, MemberItem, TK_CATEGORY_LABELS, TkCategory } from '../types/lnatk';
import MagicBento from './MagicBento';
import { GlassPanel, GLASS_INPUT, GLASS_SELECT } from './glass/GlassPanel';

interface Props {
  members: MemberItem[];
  locales: LocaleItem[];
  rollup: (memberId: string) => { weeksDuty: number };
  monthLabel: string;
  isDark?: boolean;
  lockedCity?: CityName;
}

type Status = 'active' | 'inactive' | 'hold';
const STATUS_META: Record<Status, { label: string; color: string }> = {
  active: { label: 'Active', color: '#10b981' },
  inactive: { label: 'Inactive', color: '#f43f5e' },
  hold: { label: 'On hold', color: '#f59e0b' },
};
const BUCKETS = [
  { key: 'd34', label: '3–4 weeks duty', color: '#10b981' },
  { key: 'd12', label: '1–2 weeks duty', color: '#38bdf8' },
  { key: 'none', label: 'No duty', color: '#f43f5e' },
  { key: 'hold', label: 'On hold', color: '#a1a1aa' },
] as const;
type BucketKey = (typeof BUCKETS)[number]['key'];

function StatCard({ label, value, color }: { label: string; value: number; color?: string }) {
  return (
    <div className="flex flex-col justify-between h-full p-4 bg-transparent transition-colors duration-120">
      <div className="flex items-center gap-1.5 font-mono uppercase text-[11px] font-semibold text-app-muted tracking-[0.06em]">
        {color && <span className="w-2 h-2 rounded-full shrink-0" style={{ background: color }} />}
        <span className="truncate">{label}</span>
      </div>
      <div className="text-2xl font-bold font-mono tracking-tight tabular-nums mt-3" style={{ color: color ?? 'inherit' }}>
        {value}
      </div>
    </div>
  );
}

function Donut({ counts, total }: { counts: Record<Status, number>; total: number }) {
  const R = 45;
  const C = 2 * Math.PI * R;
  let offset = 0;
  return (
    <svg
      viewBox="0 0 120 120"
      className="w-36 h-36 shrink-0"
      role="img"
      aria-label={`Active ${counts.active}, inactive ${counts.inactive}, on hold ${counts.hold}, of ${total} TKs`}
    >
      <circle cx="60" cy="60" r={R} fill="none" stroke="currentColor" strokeOpacity="0.08" strokeWidth="10" />
      {total > 0 &&
        (Object.keys(STATUS_META) as Status[]).map((k) => {
          const len = (counts[k] / total) * C;
          const el = (
            <circle
              key={k}
              cx="60"
              cy="60"
              r={R}
              fill="none"
              stroke={STATUS_META[k].color}
              strokeWidth="10"
              strokeDasharray={`${len} ${C - len}`}
              strokeDashoffset={-offset}
              transform="rotate(-90 60 60)"
              className="transition-all duration-300"
            />
          );
          offset += len;
          return el;
        })}
      <text x="60" y="58" textAnchor="middle" className="fill-current text-app font-mono font-bold" fontSize="22">
        {total}
      </text>
      <text x="60" y="73" textAnchor="middle" className="fill-current text-app-muted font-mono uppercase" fontSize="9">
        TKs
      </text>
    </svg>
  );
}

function StatusDonutCard({ counts, total }: { counts: Record<Status, number>; total: number }) {
  return (
    <div className="flex flex-col justify-between h-full p-4 sm:p-5 space-y-3 bg-transparent">
      <h4 className="text-xs font-semibold text-app">Active, inactive and on hold</h4>
      <div className="flex flex-wrap items-center gap-4 my-auto">
        <Donut counts={counts} total={total} />
        <ul className="space-y-1.5 text-xs sm:text-sm">
          {(Object.keys(STATUS_META) as Status[]).map((k) => (
            <li key={k} className="flex items-center gap-2">
              <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: STATUS_META[k].color }} />
              <span className="text-app">{STATUS_META[k].label}</span>
              <span className="font-mono font-semibold text-app tabular-nums">{counts[k]}</span>
              <span className="text-xs text-app-muted font-mono">
                {total ? Math.round((counts[k] / total) * 100) : 0}%
              </span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function StackBar({ parts, max }: { parts: Array<{ label: string; color: string; n: number }>; max: number }) {
  const total = parts.reduce((a, p) => a + p.n, 0);
  return (
    <div className="flex items-center gap-2">
      <div
        className="flex-1 h-5 rounded-full bg-[var(--surface-2-subtle)] border border-divider overflow-hidden flex"
        style={{ maxWidth: '100%' }}
      >
        <div className="flex h-full rounded-full overflow-hidden" style={{ width: `${max ? (total / max) * 100 : 0}%` }}>
          {parts.map((p) =>
            p.n > 0 ? (
              <div
                key={p.label}
                title={`${p.label}: ${p.n}`}
                className="h-full flex items-center justify-center text-[10px] font-semibold text-white font-mono"
                style={{ width: `${(p.n / total) * 100}%`, background: p.color }}
              >
                {p.n}
              </div>
            ) : null
          )}
        </div>
      </div>
      <span className="w-8 text-right text-xs font-mono text-app tabular-nums">{total}</span>
    </div>
  );
}

const Legend = ({ items }: { items: Array<{ label: string; color: string }> }) => (
  <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-app-muted">
    {items.map((i) => (
      <span key={i.label} className="inline-flex items-center gap-1.5">
        <span className="w-2 h-2 rounded-full shrink-0" style={{ background: i.color }} />
        {i.label}
      </span>
    ))}
  </div>
);

function ByCategoryBarsCard({
  categories,
  rows,
  catMax,
}: {
  categories: TkCategory[];
  rows: Array<{ category: TkCategory; status: Status }>;
  catMax: number;
}) {
  return (
    <div className="flex flex-col justify-between h-full p-4 sm:p-5 space-y-3 bg-transparent">
      <h4 className="text-xs font-semibold text-app">By category</h4>
      <div className="space-y-2.5 my-auto">
        {categories.map((c) => {
          const cr = rows.filter((r) => r.category === c);
          return (
            <div key={c} className="space-y-0.5">
              <div className="text-xs text-app">{TK_CATEGORY_LABELS[c]}</div>
              <StackBar
                max={catMax}
                parts={(Object.keys(STATUS_META) as Status[]).map((k) => ({
                  label: STATUS_META[k].label,
                  color: STATUS_META[k].color,
                  n: cr.filter((r) => r.status === k).length,
                }))}
              />
            </div>
          );
        })}
      </div>
      <Legend items={(Object.keys(STATUS_META) as Status[]).map((k) => STATUS_META[k])} />
    </div>
  );
}

function StatusesByCityCard({
  groups,
  groupMax,
  localeId,
  city,
}: {
  groups: Array<{ name: string; rows: Array<{ bucket: BucketKey }> }>;
  groupMax: number;
  localeId: number | 'all';
  city: 'all' | CityName;
}) {
  return (
    <div className="flex flex-col justify-between h-full p-4 sm:p-5 space-y-3 bg-transparent">
      <h4 className="text-xs font-semibold text-app">
        Total of statuses{localeId === 'all' && city === 'all' ? ' by city' : localeId === 'all' ? ` in ${city}` : ''}
      </h4>
      <div className="space-y-2.5 my-auto">
        {groups.map((g) => (
          <div key={g.name} className="space-y-0.5">
            <div className="text-xs text-app">{g.name}</div>
            <StackBar
              max={groupMax}
              parts={BUCKETS.map((b) => ({
                label: b.label,
                color: b.color,
                n: g.rows.filter((r) => r.bucket === b.key).length,
              }))}
            />
          </div>
        ))}
        {groups.length === 0 && <p className="text-xs text-app-muted">No TKs yet.</p>}
      </div>
      <Legend items={BUCKETS.map((b) => ({ label: b.label, color: b.color }))} />
    </div>
  );
}

/** Sort by city, then locale, then last word of fullName, then first name. */
const dirSort = (
  a: { city: string; locale: string; fullName: string },
  b: { city: string; locale: string; fullName: string }
) => {
  const cmp = (x: string, y: string) => x.localeCompare(y, 'en', { sensitivity: 'base' });
  const last = (n: string) => {
    const p = n.trim().split(/\s+/);
    return p[p.length - 1];
  };
  const first = (n: string) => {
    const p = n.trim().split(/\s+/);
    return p.slice(0, -1).join(' ');
  };
  return (
    cmp(a.city, b.city) ||
    cmp(a.locale, b.locale) ||
    cmp(last(a.fullName), last(b.fullName)) ||
    cmp(first(a.fullName), first(b.fullName))
  );
};

function DirectoryTable({
  title,
  rows,
  emptyMsg,
}: {
  title: string;
  rows: Array<{ fullName: string; locale: string; city: string }>;
  emptyMsg: string;
}) {
  return (
    <GlassPanel title={`${title} (${rows.length})`} bodyClassName="p-0">
      {rows.length === 0 ? (
        <p className="p-4 text-xs text-app-muted font-mono">{emptyMsg}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-separate border-spacing-0">
            <thead>
              <tr className="sticky top-0 z-10 bg-[var(--glass-strong)] border-b border-divider font-mono uppercase text-[10px] tracking-[0.06em] text-app-muted">
                <th className="py-2.5 px-3 w-8">#</th>
                <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Name</th>
                <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Locale</th>
                <th className="py-2.5 px-3 font-semibold whitespace-nowrap">City</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr
                  key={`${r.fullName}-${r.locale}-${i}`}
                  className={`h-10 border-b border-divider hover:bg-white/[0.05] dark:hover:bg-white/[0.05] transition-colors ${
                    i % 2 === 1 ? 'bg-black/[0.025] dark:bg-white/[0.025]' : ''
                  }`}
                >
                  <td className="px-3 font-mono text-[11px] text-app-muted tabular-nums">{i + 1}</td>
                  <td className="px-3 whitespace-nowrap font-medium text-app">{r.fullName}</td>
                  <td className="px-3 whitespace-nowrap text-app-muted">{r.locale}</td>
                  <td className="px-3 whitespace-nowrap text-app-muted">{r.city}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </GlassPanel>
  );
}

export default function TkOverview({ members, locales, rollup, monthLabel, isDark: isDarkProp, lockedCity }: Props) {
  const [city, setCity] = useState<'all' | CityName>(lockedCity ?? 'all');
  const [localeId, setLocaleId] = useState<number | 'all'>('all');
  const [dirSearch, setDirSearch] = useState('');

  const [systemDark, setSystemDark] = useState(() =>
    typeof document !== 'undefined' ? document.documentElement.classList.contains('dark') : true
  );

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const observer = new MutationObserver(() => {
      setSystemDark(document.documentElement.classList.contains('dark'));
    });
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    return () => observer.disconnect();
  }, []);

  const isDark = isDarkProp ?? systemDark;

  // Directory tables: district TKs and trainees with locale / city info
  const directoryRows = useMemo(() => {
    const q = dirSearch.toLowerCase();
    return members
      .filter((m) => !m.leftAt)
      .flatMap((m) => {
        const loc = locales.find((l) => l.id === m.localeId);
        if (!loc) return [];
        const cat = m.category ?? 'locale';
        if (cat !== 'district' && cat !== 'trainee') return [];
        const row = { fullName: m.fullName, locale: loc.name, city: loc.city, category: cat };
        if (
          q &&
          !row.fullName.toLowerCase().includes(q) &&
          !row.locale.toLowerCase().includes(q) &&
          !row.city.toLowerCase().includes(q)
        )
          return [];
        return [row];
      })
      .sort(dirSort);
  }, [members, locales, dirSearch]);

  const districtRows = useMemo(() => directoryRows.filter((r) => r.category === 'district'), [directoryRows]);
  const traineeRows = useMemo(() => directoryRows.filter((r) => r.category === 'trainee'), [directoryRows]);

  const rows = useMemo(() => {
    return members
      .filter((m) => !m.leftAt)
      .flatMap((m) => {
        const loc = locales.find((l) => l.id === m.localeId);
        if (!loc) return [];
        if (city !== 'all' && loc.city !== city) return [];
        if (localeId !== 'all' && loc.id !== localeId) return [];
        const duty = rollup(m.id).weeksDuty;
        const status: Status = m.onHold ? 'hold' : duty > 0 ? 'active' : 'inactive';
        const bucket: BucketKey = m.onHold ? 'hold' : duty >= 3 ? 'd34' : duty >= 1 ? 'd12' : 'none';
        return [
          {
            city: loc.city,
            locale: loc.name,
            localeId: loc.id,
            category: (m.category ?? 'locale') as TkCategory,
            status,
            bucket,
          },
        ];
      });
  }, [members, locales, rollup, city, localeId]);

  const counts: Record<Status, number> = { active: 0, inactive: 0, hold: 0 };
  rows.forEach((r) => {
    counts[r.status]++;
  });
  const total = rows.length;

  const categories = Object.keys(TK_CATEGORY_LABELS) as TkCategory[];
  const catMax = Math.max(1, ...categories.map((c) => rows.filter((r) => r.category === c).length));

  // Chart 3 groups: locales (if a city/locale is chosen) or the three cities + overall.
  const groups: Array<{ name: string; rows: typeof rows }> = useMemo(() => {
    if (localeId !== 'all' || city !== 'all') {
      const ids = [...new Set(rows.map((r) => r.localeId))];
      return ids.map((id) => ({
        name: locales.find((l) => l.id === id)?.name ?? '',
        rows: rows.filter((r) => r.localeId === id),
      }));
    }
    return [
      { name: 'All districts', rows },
      ...(['Santa Rosa', 'Biñan', 'San Pedro'] as CityName[]).map((c) => ({
        name: c,
        rows: rows.filter((r) => r.city === c),
      })),
    ];
  }, [rows, locales, city, localeId]);
  const groupMax = Math.max(1, ...groups.map((g) => g.rows.length));

  const cityLocales = locales.filter((l) => city === 'all' || l.city === city);
  const cityRowSpan = groups.length > 5 ? 4 : 3;

  return (
    <section className="max-w-4xl mx-auto space-y-5 select-text">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-app">TK Overview — {monthLabel}</h2>
          <p className="text-xs text-app-muted mt-0.5">
            Active = ≥1 duty in month · Inactive = no duty · Hold set in Members
          </p>
        </div>
        <div className="flex gap-2">
          {!lockedCity && <select
            className={GLASS_SELECT}
            aria-label="City"
            value={city}
            onChange={(e) => {
              setCity(e.target.value as 'all' | CityName);
              setLocaleId('all');
            }}
          >
            <option value="all">All cities</option>
            {(['Santa Rosa', 'Biñan', 'San Pedro'] as CityName[]).map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>}
          <select
            className={GLASS_SELECT}
            aria-label="Locale"
            value={localeId}
            onChange={(e) => setLocaleId(e.target.value === 'all' ? 'all' : Number(e.target.value))}
          >
            <option value="all">All locales</option>
            {cityLocales.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      <MagicBento
        theme={isDark ? 'dark' : 'light'}
        columns={4}
        rowHeight={120}
        gap={12}
        radius={20}
        glowColor="#8b5cf6"
        enableBorderGlow
        enableSpotlight
        spotlightRadius={260}
        enableStars={false}
        enableTilt={false}
        enableMagnetism={false}
        clickEffect={false}
        intro
        items={[
          { content: <StatCard label="Total TKs" value={total} /> },
          { content: <StatCard label="Active" value={counts.active} color={STATUS_META.active.color} /> },
          { content: <StatCard label="Inactive" value={counts.inactive} color={STATUS_META.inactive.color} /> },
          { content: <StatCard label="On hold" value={counts.hold} color={STATUS_META.hold.color} /> },
          { content: <StatusDonutCard counts={counts} total={total} />, colSpan: 2, rowSpan: 3 },
          {
            content: <ByCategoryBarsCard categories={categories} rows={rows} catMax={catMax} />,
            colSpan: 2,
            rowSpan: 3,
          },
          {
            content: <StatusesByCityCard groups={groups} groupMax={groupMax} localeId={localeId} city={city} />,
            colSpan: 4,
            rowSpan: cityRowSpan,
          },
        ]}
      />

      {/* Directory section: District TK and Trainees */}
      <div className="space-y-3 pt-2">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-base font-semibold text-app">Directory</h3>
          <input
            type="text"
            placeholder="Search by name, locale, or city…"
            value={dirSearch}
            onChange={(e) => setDirSearch(e.target.value)}
            className={`${GLASS_INPUT} w-full sm:w-72`}
          />
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <DirectoryTable title="District TK" rows={districtRows} emptyMsg="No district TKs yet" />
          <DirectoryTable title="Trainees" rows={traineeRows} emptyMsg="No trainees yet" />
        </div>
      </div>
    </section>
  );
}
