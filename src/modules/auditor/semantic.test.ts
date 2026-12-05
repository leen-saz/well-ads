import { describe, expect, it } from 'vitest';
import { audit } from './audit';
import { claimFromJudge } from './adapter';
import { synth } from './synth';
import type { Claim } from './contract';

const ids = (r: ReturnType<typeof audit>) => r.findings.map(f => f.id);
const set = (c: Claim, key: string, patch: object) => { Object.assign(c.steps.find(s => s.key === key)!, patch); };

describe('auditor: semantic checks', () => {
  const d = synth({ tied: 0.12, paidTied: 4 });
  const claim = (): Claim => claimFromJudge(d, '2026-10-02', '2026-10-31');

  it('a CRM-side step called weak on a period of young leads is contradicted', () => {
    const c = claim(); c.steps = c.steps.filter(x => x.key !== 'roas');
    c.steps.push({ key: 'roas', level: 'bad', unattributed: false, owner: 'x' });
    expect(ids(audit(d, c))).toContain('immature_period_judged');
    // the same claim on a mature period is not flagged
    const m = claimFromJudge(d, '2026-09-02', '2026-09-30'); m.steps.push({ key: 'roas', level: 'bad', unattributed: false, owner: 'x' });
    expect(ids(audit(d, m))).not.toContain('immature_period_judged');
    // by payment day the figures are cash ÷ spend of the period, not «too early»: not challenged
    const p = claimFromJudge(d, '2026-10-02', '2026-10-31', 'paid'); p.steps = p.steps.filter(x => x.key !== 'roas');
    p.steps.push({ key: 'roas', level: 'bad', unattributed: false, owner: 'x' });
    expect(ids(audit(d, p))).not.toContain('immature_period_judged');
  });

  it('a rate that counts chats held against a leads-only target', () => {
    const dd = synth({}); for (const r of dd.rows!) r[6] = (r[6] as number) + 20;   // chats on every row
    const c = claimFromJudge(dd, '2026-10-02', '2026-10-31');
    const lead = c.steps.find(s => s.key === 'lead')!;
    const all = audit(dd, c).findings.filter(f => f.id === 'numerator_target_mismatch');
    expect(all.length === 0 || lead.now != null).toBe(true);
    // force the old behaviour: the quoted rate is (leads + chats) / clicks
    const f = (await_c2r(dd)); set(c, 'lead', { now: f, target: 8 });
    expect(ids(audit(dd, c))).toContain('numerator_target_mismatch');
  });

  it('the CRM copy with no recent lead while ads report leads is contradicted; a fresh one is not', () => {
    const stale = structuredClone(d); (stale.crm as Record<string, unknown>).newest_lead_at = '2026-10-10T08:00:00Z';
    expect(ids(audit(stale, claim()))).toContain('crm_stale');
    const fresh = structuredClone(d); (fresh.crm as Record<string, unknown>).newest_lead_at = '2026-10-31T08:00:00Z';
    expect(ids(audit(fresh, claim()))).not.toContain('crm_stale');
    expect(ids(audit(d, claim()))).not.toContain('crm_stale');   // an older build without the field: nothing claimed
  });

  it('ad-level return on a handful of tied closings is weakened', () => {
    const c = claim(); c.steps = c.steps.filter(x => x.key !== 'cpa' && x.key !== 'roas'); c.steps.push({ key: 'cpa', level: 'ok', unattributed: false, owner: 'x' });
    expect(ids(audit(d, c))).toContain('attribution_coverage_low');
    set(c, 'cpa', { unattributed: true });
    expect(ids(audit(d, c))).not.toContain('attribution_coverage_low');
  });
});

function await_c2r(dd: ReturnType<typeof synth>): number {
  let clicks = 0, res = 0;
  for (const r of dd.rows!) if (String(r[1]) >= '2026-10-02' && String(r[1]) <= '2026-10-31') { clicks += r[4] as number; res += (r[5] as number) + (r[6] as number); }
  return (100 * res) / clicks;
}
