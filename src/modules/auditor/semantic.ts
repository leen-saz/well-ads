// Part 3 of the auditor: semantic checks, the ones that ask «does this number mean what the verdict says it means?» rather
// than «is it arithmetically right?». Added after the 2026-11 sales audit: a period of leads too young to have closed was
// judged «disaster»; a lead target was held against a leads-plus-chats rate; the CRM copy had no lead for 15 days and nobody
// said so; and 130 of 132 closings had no ad. Pure: reads the raw dash.json and the claim, no clock (the data's own end day is "now").
import { type AuditConfig, type Claim, type Finding, type StepKey } from './contract';
import { type Facts, type Raw, dayAdd, rowsOf } from './facts';

export interface Run { findings: Finding[]; checked: number }
const CRM_SIDE: StepKey[] = ['sale', 'cpa', 'roas'];
const MATURITY_DAYS = 30, YOUNG_SHARE = 0.5, STALE_DAYS = 2, TIED_FLOOR = 0.2, MIN_CLOSINGS = 5;
const n = (v: unknown): number => { const x = Number(v); return Number.isFinite(x) ? x : 0; };
const pc = (v: number) => v.toFixed(0);

export function semantic(c: Claim, f: Facts, d: Raw, cfg: AuditConfig): Run {
  const r: Run = { findings: [], checked: 0 };
  const add = (x: Finding) => { r.findings.push(x); };
  const asOf = d.range?.end || c.to;

  // 1. Period maturity: most of the period's leads are younger than the closing window, so closings, cost per closing and
  // return are not measurable yet. A verdict that calls a CRM-side step «weak» on such a period is judging a 0, not a result.
  const byDay = new Map<string, number>();
  for (const x of rowsOf(d)) { const day = String(x[1]); if (day >= c.from && day <= c.to && d.ads?.[String(x[0])]) byDay.set(day, (byDay.get(day) ?? 0) + n(x[5]) + n(x[6])); }
  const cut = dayAdd(asOf, -MATURITY_DAYS);
  let young = 0, all = 0;
  for (const [day, k] of byDay) { all += k; if (day > cut) young += k; }
  // By payment day the cards show the return and cost per customer as cash ÷ spend of the period: not «too early», so not challenged
  if (all > 0 && d.crm && c.by === 'lead') {
    const weakCrm = c.steps.filter(s => CRM_SIDE.includes(s.key) && (s.level === 'bad') && !s.unattributed);
    r.checked++;
    if (young / all >= YOUNG_SHARE && weakCrm.length)
      for (const s of weakCrm) add({ id: 'immature_period_judged', kind: 'challenge', effect: 'contradicts', step: s.key,
        text: { ar: `${pc(100 * young / all)}% من ليدز الفترة أحدث من ${MATURITY_DAYS} يوم: إقفالاتها ما نضجت، فالحكم عليها بالضعف (حتى بيوم الدفع) حكم على صفر مو على نتيجة. المفروض «لسه بدري».`,
          en: `${pc(100 * young / all)}% of the period's leads are younger than ${MATURITY_DAYS} days: their closings have not matured, so calling this step weak (by lead day) judges a zero, not a result. It should read “too early”.` },
        needs: { ar: `نفس الفترة بعد ${MATURITY_DAYS} يوم، أو الليدز الناضجة فقط.`, en: `The same period after ${MATURITY_DAYS} days, or mature leads only.` } });
  }

  // 2. Numerator and target must match: a lead target (form leads) held against a rate that counts chats too.
  const lead = c.steps.find(s => s.key === 'lead');
  if (lead?.now != null && lead.target != null && f.scope.clicks > 0 && f.scope.chats > 0) {
    r.checked++;
    const withChats = f.scope.c2r, leadsOnly = (100 * f.scope.leads) / f.scope.clicks;
    if (withChats != null && Math.abs(lead.now - withChats) <= cfg.tol * 2 && Math.abs(withChats - leadsOnly) > 0.1 * Math.max(withChats, 0.01))
      add({ id: 'numerator_target_mismatch', kind: 'challenge', effect: 'weakens', step: 'lead',
        text: { ar: `«من نقرة إلى ليد» (${withChats.toFixed(2)}%) يعد المحادثات مع الليدز، بس الهدف (${lead.target}%) هدف ليدز فقط. بالليدز لحالها النسبة ${leadsOnly.toFixed(2)}%.`,
          en: `Click to lead (${withChats.toFixed(2)}%) counts chats with leads, but its target (${lead.target}%) is a leads-only target. On leads alone the rate is ${leadsOnly.toFixed(2)}%.` },
        needs: { ar: 'نفس البسط والمقام للنسبة والهدف.', en: 'The same numerator and denominator for the rate and its target.' } });
  }

  // 3. The CRM copy has no recent lead while the ads keep reporting leads: every CRM-side number is incomplete.
  const crm = (d.crm ?? {}) as { newest_lead_at?: string | null };
  if (d.crm && crm.newest_lead_at !== undefined) {
    r.checked++;
    const newest = String(crm.newest_lead_at ?? '').slice(0, 10), recent = [...byDay.entries()].filter(([day]) => day >= dayAdd(asOf, -1)).reduce((a, [, k]) => a + k, 0);
    const lag = newest ? (Date.parse(asOf + 'T00:00:00Z') - Date.parse(newest + 'T00:00:00Z')) / 864e5 : null;
    const adsRecent = rowsOf(d).some(x => String(x[1]) >= dayAdd(asOf, -1) && n(x[5]) + n(x[6]) > 0) || recent > 0;
    if (lag != null && lag >= STALE_DAYS && adsRecent && c.steps.some(s => CRM_SIDE.includes(s.key)))
      add({ id: 'crm_stale', kind: 'integrity', effect: 'contradicts', step: 'verdict',
        text: { ar: `آخر ليد في نسخة نظام العملاء قبل ${Math.round(lag)} يوم والإعلانات تجيب ليدز جديدة: مزامنة الليدز واقفة، فكل رقم من نظام العملاء (إقفالات، مدفوع، عائد) ناقص.`,
          en: `The newest lead in the CRM copy is ${Math.round(lag)} days old while the ads keep reporting leads: the lead sync has stopped, so every CRM-side figure (closings, paid, return) is incomplete.` },
        needs: { ar: 'إصلاح مزامنة الليدز ثم إعادة الحكم.', en: 'Fix the lead sync, then judge again.' } });
  }

  // 4. Attribution coverage: the ad-level cost and return stand on the few closings tied to an ad.
  if (f.crm.linked && f.crm.closingsAll >= MIN_CLOSINGS) {
    const adLevel = c.steps.filter(s => (s.key === 'cpa' || s.key === 'roas') && !s.unattributed);
    r.checked++;
    const share = f.crm.bookedAll / f.crm.closingsAll;
    if (share < TIED_FLOOR && adLevel.length)
      add({ id: 'attribution_coverage_low', kind: 'challenge', effect: 'weakens', step: adLevel[0]!.key,
        text: { ar: `${f.crm.bookedAll} إقفالة فقط من ${f.crm.closingsAll} مربوطة بإعلان (${pc(100 * share)}%): العائد وتكلفة العميل على مستوى الإعلان مبنية على نسبة صغيرة، والأدق يكون على مستوى المصدر.`,
          en: `Only ${f.crm.bookedAll} of ${f.crm.closingsAll} closings are tied to an ad (${pc(100 * share)}%): ad-level return and cost per customer rest on a small share; source-level is the sounder view.` },
        needs: { ar: 'ربط الإقفالات بإعلاناتها في نظام العملاء، أو الحكم بمستوى المصدر.', en: 'Closings tied to their ads in the CRM, or a source-level verdict.' } });
  }
  return r;
}
