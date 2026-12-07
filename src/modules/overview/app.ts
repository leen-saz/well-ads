// The app block of the dash data: the app's own daily aggregates (installs, sign-ups, the booking funnel, payments, revenue),
// filled later by a separate PostHog step (hourly job, read-only key, aggregates only: no per-user data ever reaches this file).
// Until then the block is absent and every number reads «بانتظار الربط». Pure functions; AppSection.tsx only draws them.
//
// The contract (also in docs/app-analytics.md):
//   dash.app = { updated_at?: ISO time, source?: string, rows: AppDay[] }   (rows may also be tuples: see appBlock)
//   AppDay   = { day: 'YYYY-MM-DD' (Riyadh), installs, signups, bookings_started, checkouts_started, payments, revenue_sar }
//   installs = Application Installed · signups = yakeen_verified · bookings_started = booking_started · checkouts_started =
//   checkout_started · payments = payment_succeeded (successful payments = the app's closings) · revenue_sar = Σ price_minor / 100
// Test users are excluded upstream (cohort), not here.
import type { Dash } from './numbers';
import { monthWindow } from './compare';

export interface AppDay { day: string; installs: number; signups: number; bookings_started: number; checkouts_started: number; payments: number; revenue_sar: number }
export interface AppBlock { rows: AppDay[]; updated_at?: string; source?: string }
export type AppMetric = Exclude<keyof AppDay, 'day'>;
export const APP_METRICS: AppMetric[] = ['installs', 'signups', 'bookings_started', 'checkouts_started', 'payments', 'revenue_sar'];

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const nonNeg = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);

// The loader: the block is optional and untrusted. Anything that is not a valid daily row is dropped (a bad day, a negative or
// missing count), repeated days keep the last one, and a block with no valid row is no block (null, never zeros).
export function appBlock(d: Dash): AppBlock | null {
  const raw = d.app as { rows?: unknown; updated_at?: unknown; source?: unknown } | null | undefined;
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.rows)) return null;
  const by = new Map<string, AppDay>();
  for (const row of raw.rows as unknown[]) {
    // The pipeline (pipeline/posthog) writes each day as a tuple [day, installs, signups, bookings_started, checkouts_started,
    // payments, revenue_sar]; the object form below is accepted too, so either writer fits.
    const r = (Array.isArray(row) && row.length >= 7
      ? { day: row[0], installs: row[1], signups: row[2], bookings_started: row[3], checkouts_started: row[4], payments: row[5], revenue_sar: row[6] }
      : row) as Record<string, unknown> | null;
    if (!r || typeof r !== 'object' || typeof r.day !== 'string' || !DAY.test(r.day)) continue;
    const v = APP_METRICS.map(k => nonNeg(r[k]));
    if (v.some(x => x == null)) continue;
    by.set(r.day, { day: r.day, installs: v[0]!, signups: v[1]!, bookings_started: v[2]!, checkouts_started: v[3]!, payments: v[4]!, revenue_sar: v[5]! });
  }
  if (!by.size) return null;
  const out: AppBlock = { rows: [...by.values()].sort((a, b) => (a.day < b.day ? -1 : 1)) };
  if (typeof raw.updated_at === 'string') out.updated_at = raw.updated_at;
  if (typeof raw.source === 'string') out.source = raw.source;
  return out;
}

export type AppSums = Record<AppMetric, number>;
// Totals for [from, to]; null when the block has no row in that window (nothing measured: not a zero)
export function appSums(b: AppBlock | null, from: string, to: string): AppSums | null {
  if (!b) return null;
  const o = Object.fromEntries(APP_METRICS.map(k => [k, 0])) as AppSums;
  let any = false;
  for (const r of b.rows) {
    if (r.day < from || r.day > to) continue;
    any = true;
    for (const k of APP_METRICS) o[k] += r[k];
  }
  return any ? o : null;
}

// The app's own comparison with the same days of last month (the window of compare.ts): only when the block reaches back
// that far and last month's window holds a row with something in it; never a percentage against zero.
export function appCompare(b: AppBlock | null, from: string, to: string): { from: string; to: string; sums: AppSums } | null {
  const w = monthWindow(from, to);
  if (!b || !w || !b.rows.length || w[0] < b.rows[0]!.day) return null;
  const s = appSums(b, w[0], w[1]);
  return s && APP_METRICS.some(k => s[k] > 0) ? { from: w[0], to: w[1], sums: s } : null;
}

// Conversion between two steps of the journey, as a percentage of the first; null while either side is missing or the first is 0
export const rate = (num: number | null | undefined, den: number | null | undefined): number | null => (num == null || !den ? null : (100 * num) / den);

export interface AppStep { key: 'installs' | 'signups' | 'bookings_started' | 'checkouts_started' | 'payments'; ar: string; en: string }
// The funnel: install → sign-up → booking → checkout → successful payment
export const APP_STEPS: AppStep[] = [
  { key: 'installs', ar: 'التحميلات', en: 'Installs' },
  { key: 'signups', ar: 'التسجيلات', en: 'Sign-ups' },
  { key: 'bookings_started', ar: 'بدء الحجز', en: 'Booking started' },
  { key: 'checkouts_started', ar: 'بدء الدفع', en: 'Checkout started' },
  { key: 'payments', ar: 'دفع ناجح', en: 'Successful payment' },
];
