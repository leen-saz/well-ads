// التحليلات: كروت الأرقام، والرسم اليومي، وحصة المنصات، ووتيرة الشهر، والأقسام، وتكلفة الليد حسب اليوم، وجدول الإعلانات.
// البيانات من /api/overview/data (نفس /dash.json)، والحساب كله في numbers.ts.
import * as React from 'react';
import { Direction } from 'radix-ui';
import { Skeleton } from '@/components/ui/skeleton';
import { lastDay } from './numbers';
import { PeriodFilter, type Period } from './PeriodFilter';
import { useDash } from './useDash';
import { T, pageLang } from './lang';
import { SectionCards } from './SectionCards';
import { OverviewSkeleton } from './Skeletons';
import { DeptsCard, HeatCard, PaceCard, ShareCard, WinsCard } from './AnalyticsCards';
import { OutcomeCards, SourceReturnCard } from './OutcomeCards';
import { HeadlineCards } from './HeadlineCards';
import { CrmStale } from './CrmStale';
import { longDay } from './format';
import { DeptFilter, readDept, writeDept } from './DeptFilter';
import { deptOptions, filterDept, resolveDept } from './dept';
import { GoalFilter } from './GoalFilter';
import { type GoalKey, filterGoal, readGoal, resolveGoal, writeGoal } from './goal';
import { AppSection } from './AppSection';

// The chart (Recharts) and the ads table (TanStack Table, menus, the sheet) are separate files: the numbers above them
// draw first. The chart starts loading at once; the table only when it is about to scroll into view.
const TrendChart = React.lazy(() => import('./TrendChart').then(m => ({ default: m.TrendChart })));
const AdsTable = React.lazy(() => import('./AdsTable').then(m => ({ default: m.AdsTable })));

// Renders its children once the placeholder comes within a screen of the viewport
function WhenNear({ minHeight, children }: { minHeight: number; children: React.ReactNode }) {
  const ref = React.useRef<HTMLDivElement>(null);
  const [near, setNear] = React.useState(false);
  React.useEffect(() => {
    const el = ref.current;
    if (!el || near) return;
    if (typeof IntersectionObserver === 'undefined') { setNear(true); return; }
    const io = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) setNear(true); }, { rootMargin: '100% 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, [near]);
  const box = <Skeleton className="rounded-xl" style={{ minHeight }} />;
  return near ? <React.Suspense fallback={box}>{children}</React.Suspense> : <div ref={ref}>{box}</div>;
}

// A folded section: closed until opened, and its content (charts measure their width) is only drawn while it is open
function Fold({ title, open0 = false, children }: { title: string; open0?: boolean; children: React.ReactNode }) {
  const [open, setOpen] = React.useState(open0);
  return (
    <details data-fold open={open} onToggle={e => setOpen(e.currentTarget.open)} className="rounded-xl border bg-card text-card-foreground shadow-xs">
      <summary className="cursor-pointer px-6 py-4 font-semibold select-none">{title}</summary>
      {open && <div className="grid gap-4 p-4 pt-0 [&>*]:min-w-0 [&>.grid>*]:min-w-0">{children}</div>}
    </details>
  );
}

export default function Overview() {
  const { data: all, error } = useDash();
  const [period, setPeriod] = React.useState<Period | null>(null);
  const [deptRaw, setDeptRaw] = React.useState<string | null>(readDept);
  // The department's own numbers feed every card, chart, funnel and table below (dept.ts)
  const dept = all ? resolveDept(all, deptRaw) : 'all';
  // The goal (leads / conversations / app) narrows the same data further; it composes with the department (goal.ts)
  const [goalRaw, setGoalRaw] = React.useState<string | null>(readGoal);
  const goal = resolveGoal(goalRaw);
  const data = React.useMemo(() => (all ? filterGoal(filterDept(all, dept), goal) : null), [all, dept, goal]);

  if (error) return <p className="ui text-destructive">{error}</p>;
  if (!all || !data) return <OverviewSkeleton />;
  const to = lastDay(data);
  if (!to) return <p className="ui text-muted-foreground">{T('ما فيه أرقام للحين.', 'No numbers yet.')}</p>;
  // Days are the data's own (Riyadh) days: today, the last full day (range.end) and the first day the data has
  const ctx = { today: data.range?.today || to, last: to, min: data.range?.start || to };
  const from = period?.from ?? to;
  const end = period?.to ?? to;

  return (
    // Radix menus, selects and the sheet open in their own layer: tell them the page direction (Arabic RTL, English LTR)
    <Direction.Provider dir={pageLang() === 'en' ? 'ltr' : 'rtl'}>
    {/* min-w-0: a wide table or chart scrolls inside its card instead of widening the page on a phone */}
    <div className="ui grid gap-4 [&>*]:min-w-0 [&>.grid>*]:min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">{period ? T(`من ${longDay(from)} إلى ${longDay(end)}، مقارنة بنفس الأيام من الشهر الماضي`, `${longDay(from)} to ${longDay(end)}, compared with the same days of last month`) : ''}</p>
        <div className="flex flex-wrap items-center gap-2">
          <DeptFilter value={dept} options={deptOptions(all)} onChange={k => { setDeptRaw(k); writeDept(k); }} />
          <GoalFilter value={goal} onChange={(k: GoalKey) => { setGoalRaw(k); writeGoal(k); }} />
          <PeriodFilter id="overview" def="30" ctx={ctx} onChange={setPeriod} />
        </div>
      </div>
      {/* The whole CRM copy, not the department's slice: staleness is the sync's, not a department's */}
      <CrmStale data={all} />
      {period && <>
      {/* The five headline numbers, and the return by source right under them; everything else is folded into the details */}
      <HeadlineCards data={data} from={from} to={end} goal={goal} />
      <SourceReturnCard data={data} from={from} to={end} />
      {/* The app's own numbers (empty slots until PostHog data arrives): a folded detail; not under a leads-only or conversations-only goal */}
      {(goal === 'all' || goal === 'app_install') && <Fold title={T('التطبيق', 'App')} open0={goal === 'app_install'}><AppSection data={data} from={from} to={end} /></Fold>}
      <Fold title={T('تفاصيل', 'Details')}>
        <SectionCards data={data} from={from} to={end} goal={goal} />
        {/* The lead journey (closings, return, funnel) is about leads: it steps aside when the goal is the app */}
        {goal !== 'app_install' && <OutcomeCards data={data} from={from} to={end} />}
        <React.Suspense fallback={<Skeleton className="h-[640px] rounded-xl" />}><TrendChart data={data} from={from} to={end} /></React.Suspense>
        <div className="grid gap-4 lg:grid-cols-2">
          <ShareCard data={data} from={from} to={end} />
          <PaceCard data={data} from={from} to={end} />
        </div>
        <div className="grid gap-4 lg:grid-cols-2">
          <WinsCard data={data} from={from} to={end} />
          {/* One department chosen: the departments card would be that single row, so it steps aside */}
          {dept === 'all' && <DeptsCard data={data} from={from} to={end} />}
        </div>
        <div className="grid gap-4">
          <HeatCard data={data} from={from} to={end} />
        </div>
        <WhenNear minHeight={1040}><AdsTable data={data} from={from} to={end} /></WhenNear>
      </Fold>
      </>}
    </div>
    </Direction.Provider>
  );
}
