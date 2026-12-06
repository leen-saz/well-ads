import { describe, expect, it } from 'vitest';
import { outcome, sourceReturn, sourceFamily } from './analytics';
import { J, judgeFunnel, judgeInput, configTargets, formats } from './judge';
import type { Dash } from './numbers';

// Fictional: a lead-form ad (TikTok) and a chat ad (Meta). Leads come on the last 7 days only, so none is mature.
const day = (n: number) => `2026-11-${String(n).padStart(2, '0')}`;
const dash = (): Dash => {
  const rows: unknown[][] = [];
  for (let n = 21; n <= 27; n++) { rows.push(['t1', day(n), 100, 10000, 100, 10, 0], ['m1', day(n), 50, 5000, 50, 0, 10]); }
  return {
    ads: { t1: { name: 'a', campaign: 'c', platform: 'tiktok', goal: 'lead' }, m1: { name: 'b', campaign: 'c', platform: 'facebook', goal: 'messages' } },
    rows, range: { start: day(1), end: day(28), today: day(28) },
    crm: { rows: [], paid_all: [[day(1), day(24), 1000, 'tiktok_ads'], [day(2), day(25), 500, 'facebook'], [day(3), day(26), 200, 'whatsapp_organic']] },
  } as unknown as Dash;
};

describe('overview: lead rate uses form leads and the lead ads’ clicks', () => {
  it('leads only over lead-ad clicks; chats stay separate', () => {
    const a = outcome(dash(), day(21), day(27), 'paid');
    expect(a.leads).toBe(70);
    expect(a.conv).toBe(70);
    expect(a.leadClicks).toBe(700);
    expect(a.clickToLead).toBeCloseTo(10, 5);
    expect(a.cplSpend).toBe(700);
    expect(a.cplLeads).toBe(70);
  });
});

describe('overview: a period of young leads', () => {
  it('lead day: sale, cost per closing and return are «too early», not a verdict', () => {
    const d = dash();
    const v = judgeFunnel(d, day(21), day(27), 'lead', undefined, configTargets(d));
    expect(v.immature).toBe(true);
    for (const k of ['sale', 'cpa', 'roas'] as const) {
      const st = v.steps.find(x => x.key === k)!;
      expect(st.level).toBe('na');
      expect(st.young).toBe(true);
    }
    expect(v.payer.text).toBe('لسه بدري');
    expect(v.e2e).toBeNull();
    expect(v.payDayNote).toBeNull();
  });

  it('payment day: not «too early»; return and cost per customer are paid ÷ spend and spend ÷ closings, same as the cards', () => {
    const d = dash();
    const a = outcome(d, day(21), day(27), 'paid');
    expect(a.closings).toBe(3);
    expect(a.paid).toBe(1700);
    expect(a.spend).toBe(1050);
    const v = judgeFunnel(d, day(21), day(27), 'paid', undefined, configTargets(d));
    expect(v.immature).toBe(false);
    expect(v.payer.young).toBeUndefined();
    expect(v.payer.closings).toBe(3);
    expect(v.payer.value).toBeCloseTo(a.cac as number, 5);
    expect(v.payer.value).toBeCloseTo(1050 / 3, 5);
    const roas = v.steps.find(x => x.key === 'roas')!;
    expect(roas.young).toBeUndefined();
    expect(roas.level).not.toBe('na');
    expect(roas.now).toBeCloseTo(a.mer as number, 5);
    expect(roas.now).toBeCloseTo(1700 / 1050, 5);
    expect(v.payDayNote).toContain('المبيعات في الفترة ÷ صرف الفترة');
    expect(v.payDayNote).toContain('أقدم');
  });

  it('payment day note is in English too', () => {
    const d = dash();
    const v = J.judge(judgeInput(d, day(21), day(27), 'paid', undefined, 30), configTargets(d), 'en', formats());
    expect(v.payDayNote).toBe('Return and cost per customer by payment day: cash in the period ÷ spend of the period, including payments from older leads.');
  });
});

describe('overview: return by source when closings are not tied to ads', () => {
  it('maps CRM sources to platform families and divides paid by that platform’s spend', () => {
    expect(sourceFamily('facebook')).toBe('meta');
    expect(sourceFamily('tiktok_ads')).toBe('tiktok');
    expect(sourceFamily('whatsapp_organic')).toBeNull();
    const r = sourceReturn(dash(), day(21), day(27), 'paid');
    const tt = r.find(x => x.family === 'tiktok')!, meta = r.find(x => x.family === 'meta')!;
    expect(tt).toMatchObject({ spend: 700, paid: 1000, closings: 1 });
    expect(tt.roas).toBeCloseTo(1000 / 700, 5);
    expect(meta.paid).toBe(500);
  });
});
