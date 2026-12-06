// كروت الأرقام: كل رقم مع نسبة تغيّره عن نفس المدة اللي قبلها، وخط صغير لمشيه خلال الفترة
import * as React from 'react';
import { TrendingDown, TrendingUp } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Card, CardAction, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { type Dash, change, mover, platformName, summarize, waiting } from './numbers';
import { NO_PREV, NO_PREV_EN, compareWindow } from './compare';
import { type Bucket, buckets } from './analytics';
import { pct, qty, sar } from './format';
import { T } from './lang';

type Card = { label: string; value: string; d: number | null; lowerIsBetter: boolean | null; note: string; sub?: string | undefined; points: (number | null)[]; why?: string | null };
interface Props { data: Dash; from: string; to: string; goal?: string }

// Recharts (the biggest library on the page) loads after the cards: until then the line's space is kept empty
const SparkLine = React.lazy(() => import('./Spark'));
function Spark({ points }: { points: (number | null)[] }) {
  if (points.filter(v => v != null).length < 2) return null;
  return <React.Suspense fallback={<div className="h-10 w-full" aria-hidden="true" />}><SparkLine points={points} /></React.Suspense>;
}
const per = (a: number, b: number) => (b > 0 ? a / b : null);

export function SectionCards({ data, from, to, goal = 'all' }: Props) {
  const now = summarize(data, from, to);
  // Last month's same days (compare.ts); none when that window is outside the data, has a platform gap or holds nothing
  const win = compareWindow(data, from, to);
  const ok = !!win;
  const was = win ? summarize(data, win.from, win.to) : summarize(data, to, to);
  const vs = (a: number | null, b: number | null) => (ok ? change(a, b) : null);
  // lowerIsBetter: a drop in cost per result is good news; spend is neither good nor bad (null)
  // The 'why' line: the platform that moved the number most (shadcn dashboard-01 card footer)
  const why = (field: 'spend' | 'res', fmt: (n: number) => string) => {
    if (!ok) return null;
    const m = mover(data, from, to, win!.from, win!.to, field);
    if (!m) return null;
    const sign = m.delta > 0 ? '+' : '−';
    return m.delta > 0 ? T(`أكبر زيادة من ${platformName(m.platform)}: ${sign}${fmt(Math.abs(m.delta))}`, `Biggest rise from ${platformName(m.platform)}: ${sign}${fmt(Math.abs(m.delta))}`)
      : T(`أكبر نزول من ${platformName(m.platform)}: ${sign}${fmt(Math.abs(m.delta))}`, `Biggest drop from ${platformName(m.platform)}: ${sign}${fmt(Math.abs(m.delta))}`);
  };
  const bk = buckets(data, from, to);
  const line = (f: (b: Bucket) => number | null) => bk.map(f);
  const appGoal = goal === 'app_install';
  const lastMonth = (v: string) => (ok ? T(`الشهر الماضي ${v}`, `Last month: ${v}`) : T(NO_PREV, NO_PREV_EN));
  // The app goal: installs from the platform when the data has them, else «بانتظار الربط» (never a zero); CPI = spend ÷ installs
  const appCards: Card[] = [
    { label: T('الصرف', 'Spend'), value: sar(now.spend), d: vs(now.spend, was.spend), lowerIsBetter: null, note: lastMonth(sar(was.spend)), points: line(b => b.spend), why: why('spend', sar) },
    { label: T('التحميلات', 'Installs'), value: now.installs == null ? waiting() : qty(now.installs), d: vs(now.installs, was.installs), lowerIsBetter: false, note: now.installs == null ? T('من عدّاد المنصة نفسه، يظهر أول ما يوصل', 'From the platform’s own install count, shows once it arrives') : lastMonth(was.installs == null ? '—' : qty(was.installs)), points: [] },
    { label: T('تكلفة التحميل (CPI)', 'Cost per install (CPI)'), value: now.cpi == null ? waiting() : sar(now.cpi), d: vs(now.cpi, was.cpi), lowerIsBetter: true, note: now.cpi == null ? T('الصرف ÷ التحميلات', 'Spend ÷ installs') : T(`${sar(now.appSpend)} ÷ ${qty(now.installs ?? 0)} تحميل`, `${sar(now.appSpend)} ÷ ${qty(now.installs ?? 0)} installs`), points: [] },
    { label: T('نسبة النقر', 'Click rate'), value: pct(now.ctr), d: vs(now.ctr, was.ctr), lowerIsBetter: false, note: lastMonth(pct(was.ctr)), sub: T(`${qty(now.clicks)} نقرة من ${qty(now.impr)} ظهور`, `${qty(now.clicks)} clicks from ${qty(now.impr)} impressions`), points: line(b => { const r = per(b.clicks, b.impr); return r == null ? null : 100 * r; }) },
    { label: T('نقرة إلى تحميل', 'Click to install'), value: now.installs == null || !now.clicks ? waiting() : pct(now.installs / now.clicks), d: null, lowerIsBetter: false, note: T('التحميلات ÷ النقرات', 'Installs ÷ clicks'), points: [] },
  ];
  const cards: Card[] = appGoal ? appCards : [
    { label: T('الصرف', 'Spend'), value: sar(now.spend), d: vs(now.spend, was.spend), lowerIsBetter: null, note: ok ? T(`الشهر الماضي ${sar(was.spend)}`, `Last month: ${sar(was.spend)}`) : T(NO_PREV, NO_PREV_EN), points: line(b => b.spend), why: why('spend', sar) },
    { label: T('النتائج', 'Results'), value: qty(now.results), d: vs(now.results, was.results), lowerIsBetter: false, note: ok ? T(`الشهر الماضي ${qty(was.results)}`, `Last month: ${qty(was.results)}`) : T(NO_PREV, NO_PREV_EN), sub: T('الليدز والمحادثات', 'Leads and conversations'), points: line(b => b.results), why: why('res', qty) },
    { label: T('تكلفة النتيجة', 'Cost per result'), value: sar(now.cpr), d: vs(now.cpr, was.cpr), lowerIsBetter: true, note: ok ? T(`الشهر الماضي ${sar(was.cpr)}`, `Last month: ${sar(was.cpr)}`) : T(NO_PREV, NO_PREV_EN),
      // The basis next to the cost; app-install ads' spend is not in it (their result is an install, not a lead or a chat)
      sub: now.results ? T(`${sar(now.cprSpend)} ÷ ${qty(now.results)} نتيجة${now.appSpend > 0 ? '، بدون صرف إعلانات التطبيق' : ''}`, `${sar(now.cprSpend)} ÷ ${qty(now.results)} results${now.appSpend > 0 ? ', without app-install ad spend' : ''}`) : undefined,
      points: line(b => per(b.spend - b.appSpend, b.results)) },
    { label: T('نسبة النقر', 'Click rate'), value: pct(now.ctr), d: vs(now.ctr, was.ctr), lowerIsBetter: false, note: ok ? T(`الشهر الماضي ${pct(was.ctr)}`, `Last month: ${pct(was.ctr)}`) : T(NO_PREV, NO_PREV_EN), sub: T(`${qty(now.clicks)} نقرة من ${qty(now.impr)} ظهور`, `${qty(now.clicks)} clicks from ${qty(now.impr)} impressions`), points: line(b => { const r = per(b.clicks, b.impr); return r == null ? null : 100 * r; }) },
  ];
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4 *:data-[slot=card]:bg-gradient-to-t *:data-[slot=card]:from-primary/5 *:data-[slot=card]:to-card *:data-[slot=card]:shadow-xs">
      {cards.map(c => {
        const good = c.d == null || c.lowerIsBetter == null ? null : c.lowerIsBetter ? c.d < 0 : c.d > 0;
        const Icon = c.d != null && c.d < 0 ? TrendingDown : TrendingUp;
        return (
          <Card key={c.label} className="@container/card">
            <CardHeader>
              <CardDescription>{c.label}</CardDescription>
              <CardTitle className="text-2xl font-semibold whitespace-nowrap tabular-nums @[280px]/card:text-3xl">{c.value}</CardTitle>
              {c.d != null && (
                <CardAction>
                  <Badge variant="outline" className={good == null ? '' : good ? 'text-primary' : 'text-destructive'}>
                    <Icon />
                    <span dir="ltr">{c.d > 0 ? '+' : ''}{c.d.toFixed(1)}%</span>
                  </Badge>
                </CardAction>
              )}
            </CardHeader>
            <CardFooter className="flex-col items-stretch gap-2 text-sm text-muted-foreground">
              <Spark points={c.points} />
              {c.why && <div className="font-medium text-foreground">{c.why}</div>}
              <div>{c.note}</div>
              {c.sub && <div>{c.sub}</div>}
            </CardFooter>
          </Card>
        );
      })}
    </div>
  );
}
