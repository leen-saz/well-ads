// A red notice at the top of the overview when the CRM copy has had no new lead for 24 h while the ads keep reporting leads:
// the sync is not delivering, so closings and paid below are incomplete. Reads dash.json's crm block (analytics.ts crmFreshness).
import { type Dash } from './numbers';
import { crmFreshness } from './analytics';
import { T } from './lang';

const span = (h: number | null) => (h == null ? '—' : h < 48 ? `${Math.round(h)} ${T('ساعة', 'h')}` : `${Math.round(h / 24)} ${T('يوم', 'days')}`);

export function CrmStale({ data }: { data: Dash }) {
  const f = crmFreshness(data);
  if (!f?.stale) return null;
  return (
    <div role="alert" className="rounded-lg border border-destructive/40 bg-destructive/5 px-4 py-3 text-sm text-destructive">
      <b>{T('أرقام نظام العملاء قديمة', 'CRM numbers are out of date')}</b>
      {' · '}
      {T(`آخر ليد وصلنا قبل ${span(f.leadAgeH)}، وآخر دفعة قبل ${span(f.paidAgeH)}، والإعلانات تجيب ليدز جديدة. الإقفالات والمدفوع في هالصفحة ناقصة لين تنحل المزامنة.`,
        `The newest lead we have is ${span(f.leadAgeH)} old and the newest payment ${span(f.paidAgeH)}, while the ads keep reporting leads. Closings and paid on this page are incomplete until the sync is fixed.`)}
    </div>
  );
}
