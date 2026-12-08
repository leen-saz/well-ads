// The auditor on made-up data in Leen's proportions: it recomputes what the judge says, catches a deliberately corrupted
// verdict, argues against «no problem» when the CRM has closings the ads do not own, and replays the judge over history.
import { describe, expect, it } from 'vitest';
import { audit as runAudit } from './audit';
import { claimFromJudge } from './adapter';
import { backtest } from './backtest';
import { DEFAULT_CONFIG, OWNER_RULE, type Claim } from './contract';
import { recompute } from './facts';
import { synth } from './synth';
import checksSrc from './checks.ts?raw';
import advocateSrc from './advocate.ts?raw';
import { J } from '../overview/judge';
import { outcome } from '../overview/analytics';

const from = '2026-10-02', to = '2026-10-31';
// Every audit in this file goes through here, so the last block can tell which finding ids the tests really produced
const seen = new Set<string>();
const audit = (...a: Parameters<typeof runAudit>) => { const r = runAudit(...a); for (const f of r.findings) seen.add(f.id); return r; };
const ids = (r: ReturnType<typeof audit>) => r.findings.map(f => f.id);

describe('auditor: Leen\'s proportions', () => {
  const d = synth();
  it('the synthetic data has her proportions', () => {
    const o = outcome(d, '2026-09-02', to);
    expect(o.impr).toBeGreaterThan(3_800_000); expect(o.impr).toBeLessThan(4_400_000);
    expect(o.leads + o.conv).toBeGreaterThan(3600); expect(o.leads + o.conv).toBeLessThan(4600);
    expect(o.closingsAll).toBe(48);
    expect(o.bookedAll).toBeLessThan(o.closingsAll);
  });

  it('recomputes every number the judge quotes: no mismatch on an honest verdict', () => {
    const r = audit(d, claimFromJudge(d, from, to));
    expect(ids(r).filter(i => i.startsWith('mismatch') || i.startsWith('chain') || i.startsWith('owner'))).toEqual([]);
    expect(r.checked).toBeGreaterThan(8);
  });

  it('the independent facts equal the judge\'s numbers (two code paths, one truth)', () => {
    const f = recompute(d, from, to), o = outcome(d, from, to);
    expect(f.scope.ctr).toBeCloseTo(o.ctr!, 9); expect(f.scope.c2r).toBeCloseTo(o.clickToResult!, 9);
    expect(f.scope.cpm).toBeCloseTo(o.cpm!, 9); expect(f.crm.closeRate).toBeCloseTo(o.closeRate!, 9);
    expect(f.crm.closingsAll).toBe(o.closingsAll); expect(f.crm.bookedAll).toBe(o.bookedAll);
  });

  it('app-install ads are ignored by both paths: the audit finds no mismatch and the numbers stay the lead funnel\'s', () => {
    const base = recompute(d, from, to);
    const extra = JSON.parse(JSON.stringify(d)) as typeof d & { ads: Record<string, Record<string, unknown>>; rows: unknown[][] };
    extra.ads['app1'] = { name: 'Well App', campaign: 'App install', platform: 'tiktok', goal: 'app_install', dept: 'brand' };
    for (let day = from; day <= to; day = new Date(Date.parse(day) + 864e5).toISOString().slice(0, 10)) extra.rows.push(['app1', day, 500, 90000, 4000, 30, 10]);
    const f = recompute(extra, from, to), o = outcome(extra, from, to);
    expect(f.scope).toEqual(base.scope);
    expect(f.scope.ctr).toBeCloseTo(o.ctr!, 9); expect(f.scope.cpm).toBeCloseTo(o.cpm!, 9); expect(f.scope.c2r).toBeCloseTo(o.clickToResult!, 9);
    const r = audit(extra, claimFromJudge(extra, from, to));
    expect(ids(r).filter(i => i.startsWith('mismatch') || i.startsWith('chain') || i.startsWith('owner'))).toEqual([]);
  });

  it('partial attribution: the judge names the sales gap itself (whole CRM); a «no problem» claim is still contradicted', () => {
    // Few leads tied to ads: the marketing judge reads lead to closing on the whole CRM (48 closings in ~4K results)
    // A period of mature leads (older than the 30-day window): a young period is «too early», not judged (see maturity.test.ts)
    const dd = synth({ tied: 0.12, paidTied: 4 });
    const c = claimFromJudge(dd, '2026-09-02', '2026-09-30');
    expect(c.steps.find(s => s.key === 'sale')!.level).toBe('bad');
    expect(c.verdict.level).toBe('bad');
    expect(ids(audit(dd, c))).not.toContain('silent_below_floor');
    // The check that caught the old judge's silence still fires on a claim that says «no problem»
    const lie = structuredClone(c);
    lie.verdict = { ...lie.verdict, step: null, level: 'ok', owner: null };
    for (const s of lie.steps) s.level = 'ok';
    const r = audit(dd, lie);
    expect(r.status).toBe('contradicted');
    expect(ids(r)).toContain('silent_below_floor');
    expect(r.verdict.findings.find(f => f.id === 'silent_below_floor')!.needs?.en).toMatch(/Tie closings/);
  });

  it('a clean healthy period is confirmed', () => {
    // Targets this period meets (the defaults are stricter than the synthetic shop)
    const healthy = { ...synth({ paidAll: 300, paidTied: 140, tied: 0.6, c2r: 0.09, ctr: 0.02 }),
      funnel_targets: { ctr: 1, clickToLead: 5, leadToClose: 1, cpl: 100000, costShare: 100, roas: 0.01 } };
    const c = claimFromJudge(healthy, from, to);
    const r = audit(healthy, c);
    expect(c.verdict.level).toBe('ok');
    expect(r.findings.filter(f => f.effect === 'contradicts')).toEqual([]);
  });

  it('tied to the judge: the owner table is the judge\'s', () => {
    // Every step of the shared rules file (pipeline/dash/00-judge.js), and the CRM owner of an unlinked step
    for (const r of J.RULES) expect(OWNER_RULE[r.key]).toEqual({ ar: J.OWNERS[r.owner].who[0], en: J.OWNERS[r.owner].who[1] });
    expect(OWNER_RULE.crm).toEqual({ ar: J.OWNERS.crm.who[0], en: J.OWNERS.crm.who[1] });
  });
});

describe('auditor: one status for the whole screen', () => {
  it('an honest verdict with every step confirmed stays confirmed, with nothing listed under others', () => {
    const d = synth(), c = structuredClone(claimFromJudge(d, from, to));
    const r = audit(d, c);
    if (r.status === 'confirmed') expect(r.others).toEqual({ contradicted: [], weakened: [] });
    expect(['confirmed', 'weakened', 'contradicted'].indexOf(r.status)).toBeGreaterThanOrEqual(['confirmed', 'weakened', 'contradicted'].indexOf(r.verdict.status));
  });
});

describe('auditor: a deliberately corrupted verdict is caught', () => {
  const d = synth();
  const honest = (): Claim => claimFromJudge(d, from, to);
  const corrupt = (f: (c: Claim) => void) => { const c = structuredClone(honest()); f(c); return audit(d, c); };

  it('a quoted rate that is off', () => {
    const r = corrupt(c => { const s = c.steps.find(x => x.key === 'click')!; s.now = s.now! * 1.4; });
    // The headline names the sale step, so the wrong click figure shows on the click step's own audit
    expect(r.steps.click!.status).toBe('contradicted');
    expect(ids(r)).toContain('mismatch_now');
    // One status for the screen: never «confirmed» while a step is contradicted, even though the headline's own findings are clean
    expect(ids({ findings: r.verdict.findings } as ReturnType<typeof audit>)).not.toContain('mismatch_now');
    expect(r.status).toBe('contradicted');
    expect(r.others.contradicted).toContain('click');
    // (chain_product needs the sale figure, which the adapter leaves out: the judge reads it on the whole CRM)
  });
  it('a wrong owner', () => {
    const c = honest(); c.verdict.step = c.steps.find(s => s.level !== 'ok')?.key ?? 'sale'; c.verdict.level = 'bad'; c.verdict.owner = 'المشتري الإعلامي';
    c.steps.find(s => s.key === c.verdict.step)!.level = 'bad';
    if (c.verdict.step !== 'cpm' && c.verdict.step !== 'cpl') expect(ids(audit(d, c))).toContain('owner_mismatch');
  });
  it('«no problem» with a step below its target', () => {
    const r = corrupt(c => { c.verdict = { step: null, level: 'ok', owner: null }; c.steps.forEach(s => { s.level = 'ok'; s.unattributed = false; }); });
    expect(r.status).toBe('contradicted');
    expect(ids(r)).toContain('ok_below_target');
  });
  it('confidence «high» with poor coverage; SAR bigger than all spend; inverted range', () => {
    const r = corrupt(c => { c.verdict.confidence = 'high'; c.verdict.sarAtStake = 1e12; c.verdict.range = { best: 1, worst: 5 }; });
    expect(ids(r)).toEqual(expect.arrayContaining(['confidence_too_high', 'sar_over_spend', 'range_inverted']));
  });
  it('a quoted coverage that is not the data\'s', () => {
    expect(ids(corrupt(c => { c.verdict.coverage = 0.9; }))).toContain('mismatch_coverage');
  });
  it('more CRM leads tied to ads than platform results: the judge\'s 100% coverage is honest, a lower figure is not', () => {
    // Every result in the CRM, plus a fifth more tied leads than the platforms report: the raw ratio passes 1
    const dd = synth({ tied: 1 });
    const res = (dd.rows ?? []).filter(r => String(r[1]) >= from && String(r[1]) <= to).reduce((a, r) => a + (r[5] as number), 0);
    for (let i = 0; i < Math.round(res * 0.2); i++) dd.crm.rows.push(['meta|1', '2026-10-15', '', false, 0]);
    expect(recompute(dd, from, to).crm.coverage!).toBeGreaterThan(1);
    const c = claimFromJudge(dd, from, to);
    expect(c.verdict.coverage).toBe(1);
    expect(ids(audit(dd, c))).not.toContain('mismatch_coverage');
    const low = structuredClone(c); low.verdict.coverage = 0.9;
    expect(ids(audit(dd, low))).toContain('mismatch_coverage');
  });
  it('SAR parts that do not add up to the total', () => {
    const r = corrupt(c => { c.steps[0]!.sarAtStake = 100; c.steps[1]!.sarAtStake = 50; c.verdict.sarAtStake = 400; c.verdict.step = null; c.verdict.level = 'ok'; });
    expect(ids(r)).toContain('sar_sum');
  });
  it('a verdict on a step below the minimum sample', () => {
    const tiny = synth({ days: 20, impr: 40_000, paidAll: 2, paidTied: 1 });
    const c = claimFromJudge(tiny, '2026-10-18', '2026-10-31');
    c.verdict = { step: 'sale', level: 'bad', owner: OWNER_RULE.sale.ar }; c.steps.find(s => s.key === 'sale')!.level = 'bad';
    expect(ids(audit(tiny, c))).toContain('below_min_sample');
  });
});

describe('auditor: every integrity check has a test that trips it', () => {
  const d = synth();
  const honest = (): Claim => claimFromJudge(d, from, to);
  const corrupt = (f: (c: Claim) => void, data = d, base: Claim = honest()) => { const c = structuredClone(base); f(c); return audit(data, c); };

  it('a quoted earlier-period figure or usual level that is off', () => {
    expect(ids(corrupt(c => { c.steps.find(s => s.key === 'click')!.prev = 99; }))).toContain('mismatch_prev');
    expect(ids(corrupt(c => { c.steps.find(s => s.key === 'click')!.median = 99; }))).toContain('mismatch_median');
  });
  it('a negative SAR at stake', () => {
    expect(ids(corrupt(c => { c.steps[0]!.sarAtStake = -5; }))).toContain('sar_negative');
  });
  it('a SAR at stake that is not the shortfall formula when the judge states that method', () => {
    const r = corrupt(c => { c.sarMethod = 'shortfall'; const s = c.steps.find(x => x.key === 'click')!; s.target = 0.7; s.sarAtStake = 123456; });
    expect(ids(r)).toContain('sar_recompute');
  });
  it('a named step that is itself fine, and a verdict level that differs from its step', () => {
    const named = corrupt(c => { c.verdict = { step: 'click', level: 'bad', owner: OWNER_RULE.click.ar }; c.steps.find(s => s.key === 'click')!.level = 'ok'; });
    expect(ids(named)).toContain('named_step_not_weak');
    const lvl = corrupt(c => { c.verdict = { step: 'click', level: 'watch', owner: OWNER_RULE.click.ar }; c.steps.find(s => s.key === 'click')!.level = 'bad'; });
    expect(ids(lvl)).toContain('level_mismatch');
  });
  it('a step owner that is not the rule table\'s', () => {
    expect(ids(corrupt(c => { c.steps[0]!.owner = 'nobody'; }))).toContain('owner_mismatch_step');
  });
  it('confidence above «low» when coverage is under the low line', () => {
    const poor = synth({ tied: 0.12, paidTied: 4 });
    const base = claimFromJudge(poor, from, to);
    const r = corrupt(c => { c.verdict.confidence = 'medium'; }, poor, base);
    expect(recompute(poor, from, to).crm.coverage!).toBeLessThan(0.3);
    expect(ids(r)).toContain('confidence_vs_coverage');
    expect(r.findings.find(f => f.id === 'confidence_vs_coverage')!.effect).toBe('weakens');
  });
  it('the rates must multiply to the end to end rate (chain_product), and an exact set passes', () => {
    const f = recompute(d, from, to);
    const click = f.scope.ctr!, lead = f.scope.c2r!;
    const exact = (f.crm.booked / f.scope.impr / f.crm.coverage!) / ((click / 100) * (lead / 100)) * 100;
    const set = (sale: number) => (c: Claim) => {
      c.steps.find(s => s.key === 'click')!.now = click; c.steps.find(s => s.key === 'lead')!.now = lead;
      const x = c.steps.find(s => s.key === 'sale')!; x.now = sale; x.unattributed = false;
    };
    expect(ids(corrupt(set(exact)))).not.toContain('chain_product');
    expect(ids(corrupt(set(exact * 1.5)))).toContain('chain_product');
  });
});

describe('auditor: the devil\'s advocate', () => {
  const claimWith = (d: ReturnType<typeof synth>, level: 'bad' | 'ok', step: Claim['verdict']['step'], tweak?: (c: Claim) => void): Claim => {
    const c = claimFromJudge(d, from, to);
    c.verdict = { step, level, owner: step ? OWNER_RULE[step].ar : null };
    for (const s of c.steps) { s.level = s.key === step ? level : 'ok'; }
    tweak?.(c);
    return c;
  };
  it('timing artifact: a recent cohort that has not had time to close weakens a weak sale step', () => {
    const d = synth({ lagDays: 12 });
    const r = audit(d, claimWith(d, 'bad', 'sale'));
    expect(ids(r)).toContain('timing_artifact');
    expect(r.status).not.toBe('confirmed');
  });
  it('attribution gap larger than the effect', () => {
    // 48 closings in the CRM, 200 results only in the period: even the worst case could pass the floor
    const d = synth({ days: 20, impr: 100_000, paidAll: 48, paidTied: 2, tied: 0.5 });
    const c = claimWith(d, 'bad', 'sale', c2 => { c2.steps.find(s => s.key === 'sale')!.unattributed = false; });
    expect(ids(audit(d, c))).toEqual(expect.arrayContaining(['attribution_gap_exceeds_effect']));
  });
  it('default target: a floor nobody set weakens a verdict that rests on it alone', () => {
    const d = synth();
    const c = claimWith(d, 'bad', 'click', c2 => { const s = c2.steps.find(x => x.key === 'click')!; s.now = 0.6; s.prev = 0.62; s.median = 0.61; s.targetEdited = false; });
    expect(ids(audit(d, c))).toContain('default_target');
    const edited = claimWith(d, 'bad', 'click', c2 => { const s = c2.steps.find(x => x.key === 'click')!; s.now = 0.6; s.prev = 0.62; s.median = 0.61; s.targetEdited = true; });
    expect(ids(audit(d, edited))).not.toContain('default_target');
  });
  it('Simpson: a total under the floor while every platform is above it', () => {
    // two platforms, each at the floor-plus rate, but the total pulled under by mix is impossible for a plain ratio of sums;
    // build it on the click-to-lead step through the claim: the total is quoted weak, every platform is clearly fine
    const d = synth({ c2r: 0.09 });
    const c = claimWith(d, 'bad', 'lead', c2 => { const s = c2.steps.find(x => x.key === 'lead')!; s.now = 1.2; s.targetEdited = true; });
    const ph = ids(audit(d, c));
    expect(ph).toContain('simpson_mix');
  });
  it('small sample is contradicted when far below the minimum', () => {
    const d = synth({ days: 14, impr: 300, paidAll: 1, paidTied: 0 });
    const r = audit(d, claimWith(d, 'bad', 'click'));
    expect(r.findings.find(f => f.id === 'small_sample')?.effect).toBe('contradicts');
  });
});

describe('auditor: the findings no test produced before', () => {
  const quiet = (d: ReturnType<typeof synth>, tweak?: (c: Claim) => void): Claim => {
    const c = claimFromJudge(d, from, to);
    c.verdict = { step: null, level: 'ok', owner: null };
    for (const s of c.steps) s.level = 'ok';
    tweak?.(c);
    return c;
  };
  it('«no problem» while a step is still marked weak', () => {
    const d = synth();
    const r = audit(d, quiet(d, c => { const s = c.steps.find(x => x.key === 'click')!; s.level = 'bad'; s.unattributed = false; }));
    expect(ids(r)).toContain('ok_with_weak_step');
    expect(r.status).toBe('contradicted');
  });
  it('«no problem» with no CRM connected covers the ads only', () => {
    const d = synth();
    delete (d as { crm?: unknown }).crm;
    const r = audit(d, quiet(d));
    expect(r.findings.find(f => f.id === 'ok_without_crm')?.effect).toBe('weakens');
    expect(ids(audit(synth(), quiet(synth())))).not.toContain('ok_without_crm');
  });
  it('a quoted closing-rate range that is not the one the data gives', () => {
    const d = synth();
    expect(ids(audit(d, quiet(d, c => { c.verdict.range = { best: 99, worst: 98 }; })))).toContain('range_mismatch');
  });
  it('«no problem» while the floor sits inside the range the attribution gap leaves open', () => {
    // Few closings tied to an ad, many more in the CRM with no ad: under the floor at worst, over it at best
    const d = synth({ days: 20, impr: 100_000, paidAll: 48, paidTied: 2, tied: 0.5 });
    const r = audit(d, quiet(d, c => { c.steps.find(s => s.key === 'sale')!.unattributed = false; }));
    expect(r.findings.find(f => f.id === 'attribution_range_straddles')?.effect).toBe('weakens');
  });
  it('Simpson, the other way: a fine total hiding a platform under the floor', () => {
    // One platform with about a third of the impressions gets a click rate under the floor; the total stays above it
    const d = synth();
    for (const r of d.rows as unknown[][]) if (String(r[0]).startsWith('snap|')) r[4] = Math.round((r[3] as number) * 0.003);
    const r = audit(d, quiet(d));
    expect(recompute(d, from, to).scope.ctr!).toBeGreaterThan(0.7);
    expect(r.findings.find(f => f.id === 'simpson_hidden')?.text.en).toMatch(/snap/);
  });
  it('a comparison period with data on few of its days', () => {
    const d = synth({ days: 90 });
    const full = (c: Claim) => { c.verdict = { step: 'click', level: 'bad', owner: OWNER_RULE.click.ar }; const s = c.steps.find(x => x.key === 'click')!; s.level = 'bad'; s.prev = 1; };
    const before = claimFromJudge(d, from, to); full(before);
    expect(ids(audit(d, before))).not.toContain('prev_period_holes');
    // Keep one day in three of the 30 days before the period
    const f = recompute(d, from, to);
    d.rows = (d.rows as unknown[][]).filter(r => { const day = String(r[1]); return day < f.prev.from || day > f.prev.to || Number(day.slice(8)) % 3 === 0; });
    const c = claimFromJudge(d, from, to); full(c);
    expect(ids(audit(d, c))).toContain('prev_period_holes');
  });
});

describe('auditor: back-test on history', () => {
  it('replays the judge over past windows and reports counts only', () => {
    const d = synth({ days: 120, impr: 8_000_000, paidAll: 90, paidTied: 30 });
    const b = backtest(d, to, { back: 70 });
    expect(b.windows).toBeGreaterThan(5);
    expect(b.said.problem + b.said.ok).toBe(b.windows);
    expect(b.confirmed + b.weakened + b.contradicted).toBe(b.windows);
    expect(b.silent + b.wrong).toBeLessThanOrEqual(b.contradicted);
    // counts only: every value is an integer, no figure or date in the result
    const flat = JSON.stringify(b);
    expect(flat).not.toMatch(/\d{4}-\d{2}-\d{2}/);
    for (const v of [b.windows, b.confirmed, b.weakened, b.contradicted, b.silent, b.wrong, b.flips, b.skipped, ...Object.values(b.byCheck)]) expect(Number.isInteger(v)).toBe(true);
  });
  it('is silent about windows without data', () => {
    expect(backtest({ ads: {}, rows: [], range: { start: '2026-01-01', end: to } } as never, to).windows).toBe(0);
  });
});

describe('auditor: chain_product holds on any data, within the rounding of the quoted rates only', () => {
  // A grid of made-up shops, from rates at the floors to well above them. The three true rates multiply to the end to end
  // rate by identity. Each quoted rate may be off by the declared tolerance (rounding): any mix of that must pass. One rate
  // wrong by more than the rounding of all three could hide must not.
  const tol = DEFAULT_CONFIG.tol;
  const shops: Parameters<typeof synth>[0][] = [];
  for (const seed of [3, 7, 11, 19]) for (const [ctr, c2r, tied, paidTied] of [[0.007, 0.015, 0.9, 12], [0.007, 0.03, 0.35, 16], [0.012, 0.02, 0.9, 8],
    [0.017, 0.058, 0.35, 16], [0.035, 0.12, 0.7, 60], [0.035, 0.12, 0.9, 400]] as const) shops.push({ seed, ctr, c2r, tied, paidTied, paidAll: paidTied + 10 });
  const cases = shops.map(o => {
    const d = synth(o), f = recompute(d, from, to);
    return { d, base: claimFromJudge(d, from, to), rates: [f.scope.ctr!, f.scope.c2r!, f.crm.closeRate!] as const };
  });
  const product = (rs: readonly number[]) => rs.reduce((x, v) => (x * v) / 100, 1);
  const chain = (d: ReturnType<typeof synth>, base: Claim, rates: readonly number[]) => {
    const c = structuredClone(base);
    (['click', 'lead', 'sale'] as const).forEach((k, i) => { const s = c.steps.find(x => x.key === k)!; s.now = rates[i]!; s.unattributed = false; });
    return ids(audit(d, c)).includes('chain_product');
  };

  it('the grid spans rates at the floors to well above them', () => {
    const ps = cases.map(c => product(c.rates));
    expect(cases.length).toBe(24);
    expect(Math.min(...cases.map(c => c.rates[0]))).toBeLessThan(1);
    expect(Math.max(...ps)).toBeGreaterThan(25 * Math.min(...ps));
    for (const c of cases) expect(c.rates.every(x => x > 0)).toBe(true);
  });
  it('every rate off by up to the tolerance, in any direction, never trips it (no false alarm)', () => {
    let tripped = 0;
    for (const c of cases) for (let m = 0; m < 8; m++) if (chain(c.d, c.base, c.rates.map((x, i) => x + ((m >> i) & 1 ? tol : -tol)))) tripped++;
    expect(tripped).toBe(0);
  });
  it('one rate wrong by more than the rounding of all three could hide always trips it (no miss)', () => {
    let missed = 0;
    for (const c of cases) {
      // The share of the product that rounding of the three quoted rates can move it by
      const w = c.rates.reduce((x, v) => x * (1 + tol / (v - tol)), 1) - 1;
      for (let i = 0; i < 3; i++) for (const sign of [1, -1])
        if (!chain(c.d, c.base, c.rates.map((x, j) => (j === i ? x * (1 + sign * 2.5 * w) : x)))) missed++;
    }
    expect(missed).toBe(0);
  });
});

describe('auditor: sar_sum allows the rounding of the amounts it adds, and no more', () => {
  // SAR amounts are quoted in whole riyals, so each may be off by 0.5 and so may the total: n parts and a total can differ
  // by 0.5 × (n + 1) from honest rounding alone. A fixed 0.5 slack flagged an honest verdict as soon as it had two parts.
  const d = synth();
  const sumCheck = (parts: number[], total: number) => {
    const c = structuredClone(claimFromJudge(d, from, to));
    c.steps.forEach((s, i) => { s.sarAtStake = parts[i] ?? null; });
    c.verdict = { ...c.verdict, step: null, level: 'ok', sarAtStake: total };
    return ids(audit(d, c)).includes('sar_sum');
  };
  it('parts and a total rounded the honest way never trip it', () => {
    // true parts 10.5 each, true total 31.5: parts round up to 11, the total to 32 (or 31)
    expect(sumCheck([11, 11, 11], 32)).toBe(false);
    expect(sumCheck([10, 10, 10], 31)).toBe(false);
    expect(sumCheck([11, 11], 22)).toBe(false);
  });
  it('a total beyond that rounding still trips it', () => {
    expect(sumCheck([11, 11, 11], 35.5)).toBe(true);
    expect(sumCheck([11, 11, 11], 30.4)).toBe(true);
    expect(sumCheck([100, 50], 400)).toBe(true);
  });
});

// Keep this block last: it reads what the tests above produced.
describe('auditor: no finding id without a test that produces it', () => {
  it('every id in checks.ts and advocate.ts came out of an audit in this file', () => {
    const src = `${checksSrc}\n${advocateSrc}`;
    const declared = [...src.matchAll(/\bid: (['`])([a-z_${}]+)\1/g)].map(m => m[2]!)
      .flatMap(id => (id.includes('${what}') ? ['now', 'prev', 'median'].map(w => id.replace('${what}', w)) : [id]));
    expect(declared.length).toBeGreaterThan(25);
    expect(declared.filter(id => id.includes('$'))).toEqual([]);
    expect(declared.filter(id => !seen.has(id)).sort()).toEqual([]);
  });
});
