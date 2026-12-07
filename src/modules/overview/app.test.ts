// The app goal and its slots: goal model, the optional app block, the goal filter, and that app installs never count as leads.
import { describe, expect, it } from 'vitest';
import { APP_DASH, APP_ROWS } from './app.fixture';
import { appBlock, appCompare, appSums, rate } from './app';
import { filterGoal, resolveGoal } from './goal';
import { filterDept } from './dept';
import { byAd, countsAsLead, goalName, isAppInstall, summarize, waiting } from './numbers';
import { outcome } from './analytics';
import { adStats, ideas } from './creatives';
import type { Dash } from './numbers';

const FROM = '2026-10-01', TO = '2026-10-10';
const withInstalls = (n: number): Dash => ({ ...APP_DASH, rows: APP_DASH.rows!.map(r => (r[0] === 'a1' ? [...r, n] : r)) });

describe('app goal: never a lead', () => {
  it('app_install is its own goal and never counts as a lead', () => {
    expect(isAppInstall({ goal: 'app_install' })).toBe(true);
    expect(countsAsLead({ goal: 'app_install' })).toBe(false);
    expect(countsAsLead({ goal: 'lead' })).toBe(true);
    expect(goalName('app_install')).toBe('تطبيق');
  });
  it('its platform lead columns are not results, its spend stays out of cost per result, installs wait (null, never 0)', () => {
    const t = summarize(APP_DASH, FROM, TO);
    expect(t.spend).toBe(230);
    expect(t.results).toBe(9);              // 4 leads + 5 chats; the app ad's 7 + 3 do not count
    expect(t.cprSpend).toBe(180);           // 230 minus the app ad's 50
    expect(t.cpr).toBe(20);
    expect(t.installs).toBeNull();
    expect(t.cpi).toBeNull();
  });
  it('with installs in the data: CPI = app spend ÷ installs', () => {
    const t = summarize(withInstalls(25), FROM, TO);
    expect(t.installs).toBe(25);
    expect(t.cpi).toBe(2);
  });
  it('the ads table: an app ad has results = installs and cost = CPI, null while there are none', () => {
    const a = byAd(APP_DASH, FROM, TO).find(r => r.key === 'a1')!;
    expect(a.installs).toBeNull();
    expect(a.cpr).toBeNull();
    const b = byAd(withInstalls(25), FROM, TO).find(r => r.key === 'a1')!;
    expect([b.results, b.cpr]).toEqual([25, 2]);
    const l = byAd(APP_DASH, FROM, TO).find(r => r.key === 'l1')!;
    expect([l.results, l.cpr, l.installs]).toEqual([4, 25, null]);
  });
  it('the lead journey leaves app ads out: no spend, no clicks, no leads', () => {
    const o = outcome(APP_DASH, FROM, TO);
    expect(o.spend).toBe(180);
    expect(o.leads).toBe(4);
    expect(o.cpl).toBe(25);
    expect(o.cplSpend).toBe(100);
  });
  it('creatives: an app idea has its own result, CPI and click→install, never leads', () => {
    const st = adStats(APP_DASH, FROM, TO).find(x => x.key === 'a1')!;
    expect([st.leads, st.conv, st.results, st.leadSpend, st.leadN, st.cpl]).toEqual([0, 0, 0, 0, 0, null]);
    expect(st.app).toBe(true);
    expect([st.installsOrNull, st.cpi, st.clickToInstall]).toEqual([null, null, null]);
    const w = adStats(withInstalls(20), FROM, TO).find(x => x.key === 'a1')!;
    expect([w.installsOrNull, w.cpi, w.clickToInstall]).toEqual([20, 2.5, 0.2]);
    const idea = ideas(APP_DASH, FROM, TO).find(i => i.name === 'Well App | A')!;
    expect(idea.app).toBe(true);
    expect(idea.cpl).toBeNull();
  });
  it('the waiting word', () => { expect(waiting()).toBe('بانتظار الربط'); });
});

describe('goal filter', () => {
  it('reads ?goal=: the four known values, anything else is all', () => {
    expect(['lead', 'messages', 'app_install', 'all'].map(resolveGoal)).toEqual(['lead', 'messages', 'app_install', 'all']);
    expect([null, '', 'x', 'profile'].map(resolveGoal)).toEqual(['all', 'all', 'all', 'all']);
  });
  it('all leaves the data as it is', () => { expect(filterGoal(APP_DASH, 'all')).toBe(APP_DASH); });
  it('keeps only that goal’s ads and rows everywhere', () => {
    const d = filterGoal(APP_DASH, 'lead');
    expect(Object.keys(d.ads!)).toEqual(['l1']);
    expect(d.rows!.length).toBe(1);
    expect(summarize(d, FROM, TO).spend).toBe(100);
    expect(byAd(filterGoal(APP_DASH, 'app_install'), FROM, TO).map(r => r.key)).toEqual(['a1']);
  });
  it('the app block belongs to the app goal only', () => {
    expect(filterGoal(APP_DASH, 'lead').app).toBeUndefined();
    expect(filterGoal(APP_DASH, 'messages').app).toBeUndefined();
    expect(filterGoal(APP_DASH, 'app_install').app).toBeDefined();
  });
  it('composes with the department filter; a department never carries the account’s app numbers', () => {
    const d = filterGoal(filterDept(APP_DASH, 'iv'), 'lead');
    expect(Object.keys(d.ads!)).toEqual(['l1']);
    expect(filterDept(APP_DASH, 'iv').app).toBeUndefined();
    expect(filterDept(APP_DASH, 'brand').app).toBeUndefined();
    // a department's goal-filtered data drops the CRM's ad-less paid list, like a department does
    expect(filterGoal(APP_DASH, 'lead').goalScoped).toBe('lead');
  });
});

describe('app block: the loader', () => {
  it('is optional: none, junk or empty is null, never zeros', () => {
    expect(appBlock({} as Dash)).toBeNull();
    expect(appBlock({ app: null } as unknown as Dash)).toBeNull();
    expect(appBlock({ app: { rows: 'x' } } as unknown as Dash)).toBeNull();
    expect(appBlock({ app: { rows: [] } } as unknown as Dash)).toBeNull();
    expect(appSums(null, FROM, TO)).toBeNull();
  });
  it('drops bad rows and keeps the last of a repeated day, sorted', () => {
    const good = APP_ROWS[0]!;
    const b = appBlock({ app: { rows: [{ ...APP_ROWS[2]! }, { ...good, day: 'nope' }, { ...good, installs: -1 }, { ...good, signups: null }, { ...good, installs: 7 }, { ...good, installs: 9 }, null] } } as unknown as Dash)!;
    expect(b.rows.map(r => [r.day, r.installs])).toEqual([['2026-10-01', 9], ['2026-10-03', 100]]);
  });
  it('sums a period; no row in it means nothing measured (null)', () => {
    const b = appBlock(APP_DASH)!;
    expect(appSums(b, FROM, TO)).toEqual({ installs: 1000, signups: 400, bookings_started: 200, checkouts_started: 100, payments: 50, revenue_sar: 5000 });
    expect(appSums(b, '2026-10-02', '2026-10-03')!.installs).toBe(200);
    expect(appSums(b, '2026-11-01', '2026-11-05')).toBeNull();
  });
  it('compares with last month only when the block reaches back and that window has something', () => {
    const b = appBlock(APP_DASH)!;
    expect(appCompare(b, '2026-10-05', '2026-10-10')).toBeNull();      // 5–10 Sep: before the block starts
    const long = appBlock({ app: { rows: [{ ...APP_ROWS[0]!, day: '2026-09-05' }, ...APP_ROWS] } } as unknown as Dash)!;
    expect(appCompare(long, '2026-10-05', '2026-10-10')!.sums.installs).toBe(100);
    const zero = appBlock({ app: { rows: [{ day: '2026-09-05', installs: 0, signups: 0, bookings_started: 0, checkouts_started: 0, payments: 0, revenue_sar: 0 }, ...APP_ROWS] } } as unknown as Dash)!;
    expect(appCompare(zero, '2026-10-05', '2026-10-10')).toBeNull();   // nothing to compare with: never a % against zero
  });
  it('conversion rates are percentages of the step before; missing or zero stays null', () => {
    expect(rate(40, 100)).toBe(40);
    expect(rate(null, 100)).toBeNull();
    expect(rate(5, 0)).toBeNull();
    expect(rate(5, null)).toBeNull();
  });
});

describe('app block rows from the pipeline', () => {
  it('accepts the tuple form [day, installs, signups, bookings, checkouts, payments, revenue] as well as objects', () => {
    const d = { ...APP_DASH, app: { synced: '2026-12-07T09:00:00Z', rows: [['2026-10-02', 10, 4, 3, 2, 1, 250.5], { day: '2026-10-03', installs: 5, signups: 2, bookings_started: 1, checkouts_started: 1, payments: 0, revenue_sar: 0 }, ['bad', 1, 1, 1, 1, 1, 1], ['2026-10-04', -1, 0, 0, 0, 0, 0]] } } as unknown as Dash;
    const b = appBlock(d);
    expect(b?.rows.map(r => r.day)).toEqual(['2026-10-02', '2026-10-03']);
    expect(b?.rows[0]).toEqual({ day: '2026-10-02', installs: 10, signups: 4, bookings_started: 3, checkouts_started: 2, payments: 1, revenue_sar: 250.5 });
    expect(appSums(b, '2026-10-01', '2026-10-10')?.installs).toBe(15);
  });
});
