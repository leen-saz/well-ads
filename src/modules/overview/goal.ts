// The goal filter (الهدف): all, leads, conversations or app. Like the department filter it filters once, on the data, so every
// card, chart, funnel and table below sees the same ads. The choice lives in the address (?goal=app_install). It composes with
// the department filter (dept.ts); a department manager's scope is the department filter's and is untouched here.
import { type Dash, goalName } from './numbers';
import { T } from './lang';

export const GOAL_PARAM = 'goal';
export type GoalKey = 'all' | 'lead' | 'messages' | 'app_install';
export const GOAL_KEYS: GoalKey[] = ['all', 'lead', 'messages', 'app_install'];
// The filter's own short names: الكل / ليدز / محادثات / تطبيق
export const goalFilterName = (g: GoalKey): string => (g === 'all' ? T('الكل', 'All') : goalName(g));

export const readGoal = (): string | null => (typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get(GOAL_PARAM));
export function writeGoal(key: GoalKey): void {
  try {
    const u = new URL(window.location.href);
    if (key === 'all') u.searchParams.delete(GOAL_PARAM); else u.searchParams.set(GOAL_PARAM, key);
    window.history.replaceState(window.history.state, '', u.pathname + u.search + u.hash);
  } catch { /* the address stays as it was */ }
}

// What the URL's ?goal= means: one of the four, else all
export const resolveGoal = (raw: string | null | undefined): GoalKey => (GOAL_KEYS.includes(raw as GoalKey) ? (raw as GoalKey) : 'all');

// The data with only this goal's ads and rows. The CRM's paid list (paid_all) has no ad on it, so it can't be split by goal:
// it is dropped and closings become the ad-linked ones (same as a department or platform filter). The app block belongs to the
// app goal only: under leads or conversations it is dropped.
export function filterGoal(d: Dash, goal: GoalKey): Dash {
  if (goal === 'all') return d;
  const ads = Object.fromEntries(Object.entries(d.ads ?? {}).filter(([, a]) => (a?.goal || 'other') === goal));
  const crm = (d as { crm?: { rows?: unknown[][]; paid_all?: unknown[][] } }).crm;
  const out: Dash & { crm?: unknown } = { ...d, ads, goalScoped: goal, rows: (d.rows ?? []).filter(r => ads[String(r[0])]) };
  if (crm) out.crm = { ...crm, paid_all: undefined, rows: (crm.rows ?? []).filter(r => ads[String(r[0])]) };
  if (goal !== 'app_install') delete out.app;
  return out;
}
