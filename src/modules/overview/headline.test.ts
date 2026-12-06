// The five headline numbers: spend, lead results, installs, sales (CRM + app, counted separately) and blended return.
import { describe, expect, it } from 'vitest';
import { APP_DASH } from './app.fixture';
import { headline } from './headline';
import { filterGoal } from './goal';
import { filterDept } from './dept';
import type { Dash } from './numbers';

const FROM = '2026-10-01', TO = '2026-10-10';
const crm = { rows: [['l1', '2026-10-01', '2026-10-05', true, 300]], paid_all: [['2026-10-01', '2026-10-05', 300, 'x'], ['2026-10-02', '2026-10-06', 200, 'y']] };
const D = { ...APP_DASH, crm } as unknown as Dash;
const NOAPP = { ...D, app: undefined } as Dash;

describe('headline cards', () => {
  it('spend, lead results (leads + chats, never the app ad’s), installs from the app block', () => {
    const h = headline(D, FROM, TO).now;
    expect(h.spend).toBe(230);
    expect(h.leads).toBe(9);
    expect(h.installs).toBe(1000);
  });
  it('sales = CRM paid + app revenue, split kept, ROAS = all sales ÷ all spend', () => {
    const h = headline(D, FROM, TO).now;
    expect([h.crmSales, h.appSales, h.sales]).toEqual([500, 5000, 5500]);
    expect(h.roas).toBeCloseTo(5500 / 230, 9);
  });
  it('no app block: app parts are null (never a zero), the CRM half still shows, ROAS is the CRM’s', () => {
    const h = headline(NOAPP, FROM, TO);
    expect([h.now.installs, h.now.appSales, h.now.sales, h.appLinked]).toEqual([null, null, 500, false]);
    expect(h.now.roas).toBeCloseTo(500 / 230, 9);
  });
  it('no CRM and no app: sales and ROAS wait', () => {
    const h = headline({ ...APP_DASH, app: undefined } as Dash, FROM, TO).now;
    expect([h.crmSales, h.sales, h.roas]).toEqual([null, null, null]);
  });
  it('the goal filter: leads/conversations have no installs, the app goal has no lead results', () => {
    expect(headline(filterGoal(D, 'lead'), FROM, TO, 'lead').now.installs).toBeNull();
    expect(headline(filterGoal(D, 'app_install'), FROM, TO, 'app_install').now.leads).toBeNull();
    expect(headline(filterGoal(D, 'app_install'), FROM, TO, 'app_install').now.spend).toBe(50);
  });
  it('a department never shows the account’s app numbers', () => {
    const h = headline(filterDept(D, 'iv'), FROM, TO);
    expect([h.now.appSales, h.appScoped]).toEqual([null, true]);
  });
  it('no comparison without last month’s data', () => { expect(headline(D, FROM, TO).was).toBeNull(); });
});
