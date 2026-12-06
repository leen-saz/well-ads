// The five headline numbers at the top of the analytics page (Leen, 2026-12-06): spend, lead results, installs, sales and return.
// Pure functions over the filtered data (period, department and goal already applied), so the cards follow every filter.
//   1 spend     all platforms, every goal
//   2 leads     form leads + messaging chats (as «النتائج» always was); app-install ads never count
//   3 installs  the app's own installs (dash.app, PostHog); without that block, the platforms' install counts if the data has them
//   4 sales     CRM paid money + app payments (dash.app revenue_sar), counted separately: a sale present in both systems counts twice
//               (no de-duplication yet, the card says so)
//   5 return    all sales ÷ all spend, blended: app sales are not attributed to platforms yet
// null = not available (never a zero): the cards say «بانتظار الربط» / «غير مربوط».
import { type Dash, summarize } from './numbers';
import { appBlock, appCompare, appSums } from './app';
import { compareWindow } from './compare';
import { outcome } from './analytics';

export interface Period { spend: number; leads: number | null; installs: number | null; crmSales: number | null; appSales: number | null; sales: number | null; roas: number | null }
export interface Headline { now: Period; was: Period | null; appLinked: boolean; crmLinked: boolean; appScoped: boolean }

const sumOrNull = (a: number | null, b: number | null): number | null => (a == null && b == null ? null : (a ?? 0) + (b ?? 0));

function period(d: Dash, from: string, to: string, goal: string): Period {
  const t = summarize(d, from, to);
  const o = outcome(d, from, to, 'paid');
  const crmSales = o.crm || (!!(d.deptScoped || d.goalScoped) && o.crmLinked) ? o.paid : null;
  const a = appSums(appBlock(d), from, to);
  const appSales = a ? a.revenue_sar : null;
  const sales = sumOrNull(crmSales, appSales);
  return {
    spend: t.spend,
    leads: goal === 'app_install' ? null : t.results,
    installs: goal === 'lead' || goal === 'messages' ? null : a ? a.installs : t.installs,
    crmSales, appSales, sales,
    roas: sales != null && t.spend > 0 ? sales / t.spend : null,
  };
}

// goal: the page's goal filter. The app block is not split by department, so under a department it is absent (dept.ts)
export function headline(d: Dash, from: string, to: string, goal = 'all'): Headline {
  const now = period(d, from, to, goal);
  const win = compareWindow(d, from, to);
  let was = win ? period(d, win.from, win.to, goal) : null;
  // The app's own earlier window must be valid too, or the app half of the comparison would be a false rise or drop: without it
  // the cards that include the app (installs, sales, return) show no change rather than a wrong one
  if (was && appBlock(d) && !appCompare(appBlock(d), from, to)) was = { ...was, installs: null, appSales: null, sales: null, roas: null };
  return { now, was, appLinked: !!appBlock(d), crmLinked: now.crmSales != null, appScoped: !!d.deptScoped };
}
