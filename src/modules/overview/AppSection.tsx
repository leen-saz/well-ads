// «التطبيق»: the app's own numbers under the leads section: installs, sign-ups, closings (successful payments), revenue and
// the install → sign-up → booking → payment rates, an app funnel, and the slots that wait for later data. The numbers come from
// the optional dash.app block (app.ts); with none, every slot reads «بانتظار الربط» (never a zero). Same period and the same
// month-over-month comparison as the cards above (compare.ts).
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import type { Dash } from './numbers';
import { waiting } from './numbers';
import { APP_STEPS, type AppSums, appBlock, appCompare, appSums, rate } from './app';
import { Delta } from './Delta';
import { NO_PREV, NO_PREV_EN } from './compare';
import { fixed, qty, sar } from './format';
import { T } from './lang';

interface Props { data: Dash; from: string; to: string }

const pctText = (v: number | null): string => (v == null ? waiting() : `${fixed(v, 1)}%`);

interface Slot { label: string; value: string; now: number | null; was: number | null; sub: string; lowerIsBetter?: boolean | null }

function Stat({ s, ok }: { s: Slot; ok: boolean }) {
  const have = s.now != null;
  return (
    <Card className="@container/card" data-slot-state={have ? 'value' : 'waiting'}>
      <CardHeader>
        <CardDescription>{s.label}</CardDescription>
        <CardTitle className={`${have ? 'text-2xl font-semibold tabular-nums' : 'text-base font-medium text-muted-foreground'} whitespace-nowrap @[280px]/card:text-3xl`}>{s.value}</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-1 text-sm text-muted-foreground">
        {have && ok && <Delta now={s.now} was={s.was} lowerIsBetter={s.lowerIsBetter ?? false} />}
        <div>{s.sub}</div>
      </CardContent>
    </Card>
  );
}

// Slots that wait for data we do not have yet: visibly labelled, never a number
function Soon({ title, note }: { title: string; note: string }) {
  return (
    <Card className="border-dashed bg-muted/30" data-slot-state="soon">
      <CardHeader>
        <CardDescription>{title}</CardDescription>
        <CardTitle className="flex items-center gap-2 text-base font-medium text-muted-foreground"><Badge variant="outline">{T('قريباً', 'Soon')}</Badge></CardTitle>
      </CardHeader>
      <CardContent className="text-sm text-muted-foreground">{note}</CardContent>
    </Card>
  );
}

export function AppFunnel({ sums }: { sums: AppSums | null }) {
  const vals = APP_STEPS.map(s => (sums ? sums[s.key] : null));
  const top = Math.max(1, ...vals.map(v => v ?? 0));
  return (
    <ol className="grid gap-3" aria-label={T('قمع التطبيق', 'App funnel')}>
      {APP_STEPS.map((s, i) => {
        const v = vals[i]!, prev = i ? vals[i - 1]! : null;
        const r = i ? rate(v, prev) : null;
        return (
          <li key={s.key} className="grid gap-1">
            <div className="flex items-baseline justify-between gap-2 text-sm">
              <span className="font-medium">{T(s.ar, s.en)}</span>
              <span className="tabular-nums text-muted-foreground">{v == null ? waiting() : qty(v)}{i > 0 && v != null && r != null && <> · <span dir="ltr">{fixed(r, 1)}%</span> {T('من المرحلة اللي قبلها', 'of the step before')}</>}</span>
            </div>
            {/* The bar starts at the reading edge; an empty slot is a dashed outline */}
            <div className={`h-3 rounded-full ${v == null ? 'border border-dashed border-muted-foreground/40' : 'bg-muted'}`} role="presentation">
              {v != null && <div className="h-full rounded-full bg-primary" style={{ width: `${Math.max(2, (100 * v) / top)}%` }} />}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

export function AppSection({ data, from, to }: Props) {
  const head = (
    <CardHeader>
      <CardTitle>{T('التطبيق', 'App')}</CardTitle>
      <CardDescription>{T('أرقام تطبيق Well من PostHog، مجمّعة لكل يوم بدون بيانات أشخاص. تحميل ثم تسجيل ثم حجز ثم دفع.', 'The Well app’s numbers from PostHog, aggregated per day with no personal data. Install, sign-up, booking, payment.')}</CardDescription>
    </CardHeader>
  );
  // One department: the app's events carry no department, so its numbers are the account's and are not shown inside one
  if (data.deptScoped) {
    return <Card>{head}<CardContent className="text-sm text-muted-foreground">{T('أرقام التطبيق للحساب كله وما تتقسم على الأقسام. اختر «كل الأقسام» عشان تشوفها.', 'App numbers belong to the whole account and are not split by department. Choose “All departments” to see them.')}</CardContent></Card>;
  }
  const block = appBlock(data);
  const now = appSums(block, from, to);
  const cmp = appCompare(block, from, to);
  const ok = !!cmp;
  const was = cmp?.sums ?? null;
  const w = waiting();
  const num = (v: number | null | undefined) => (v == null ? w : qty(v));
  const last = (k: keyof AppSums) => (ok && was ? T(`الشهر الماضي ${qty(was[k])}`, `Last month: ${qty(was[k])}`) : now ? T(NO_PREV, NO_PREV_EN) : '');
  const waitNote = T('يظهر أول ما يوصل ربط PostHog', 'Shows as soon as PostHog is linked');
  const rates = [
    { label: T('تحميل إلى تسجيل', 'Install to sign-up'), a: 'signups', b: 'installs' },
    { label: T('تسجيل إلى حجز', 'Sign-up to booking'), a: 'bookings_started', b: 'signups' },
    { label: T('حجز إلى دفع', 'Booking to payment'), a: 'payments', b: 'bookings_started' },
  ] as const;
  const cards: Slot[] = [
    { label: T('التحميلات', 'Installs'), value: num(now?.installs), now: now?.installs ?? null, was: was?.installs ?? null, sub: now ? last('installs') : waitNote },
    { label: T('التسجيلات', 'Sign-ups'), value: num(now?.signups), now: now?.signups ?? null, was: was?.signups ?? null, sub: now ? last('signups') : waitNote },
    { label: T('الإقفالات', 'Closings'), value: num(now?.payments), now: now?.payments ?? null, was: was?.payments ?? null, sub: now ? last('payments') : T('الدفعات الناجحة. ' + waitNote, 'Successful payments. ' + waitNote) },
    { label: T('الإيراد', 'Revenue'), value: now ? sar(now.revenue_sar) : w, now: now?.revenue_sar ?? null, was: was?.revenue_sar ?? null, sub: now ? (ok && was ? T(`الشهر الماضي ${sar(was.revenue_sar)}`, `Last month: ${sar(was.revenue_sar)}`) : T(NO_PREV, NO_PREV_EN)) : T('ريال، من الدفعات الناجحة. ' + waitNote, 'SAR, from successful payments. ' + waitNote) },
    ...rates.map(r => {
      const v = rate(now?.[r.a] ?? null, now?.[r.b] ?? null), p = ok && was ? rate(was[r.a], was[r.b]) : null;
      return { label: r.label, value: pctText(v), now: v, was: p, sub: now ? T('من المرحلة اللي قبلها', 'of the step before') : waitNote };
    }),
  ];
  return (
    <section className="grid gap-4" aria-label={T('التطبيق', 'App')} data-app-section>
      <Card>
        {head}
        {block?.updated_at && <CardContent className="-mt-2 text-xs text-muted-foreground">{T('آخر تحديث', 'Updated')} <span dir="ltr">{block.updated_at.slice(0, 16).replace('T', ' ')}</span></CardContent>}
      </Card>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {cards.map(c => <Stat key={c.label} s={c} ok={ok} />)}
      </div>
      <Card>
        <CardHeader>
          <CardTitle>{T('قمع التطبيق', 'App funnel')}</CardTitle>
          <CardDescription>{now ? T('كل مرحلة ونسبتها من اللي قبلها في الفترة المختارة.', 'Each step and its share of the step before, over the chosen period.') : T('بانتظار الربط: القمع يرسم نفسه أول ما توصل أرقام التطبيق.', 'Awaiting link: the funnel draws itself once the app numbers arrive.')}</CardDescription>
        </CardHeader>
        <CardContent><AppFunnel sums={now} /></CardContent>
      </Card>
      {/* Reserved for later: what the ads cost per install and per payment needs the installs tied to ads (Airbridge) */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Soon title={T('تكلفة إعلانات التطبيق', 'App ad cost')} note={T('صرف إعلانات التحميل مقابل أحداث التطبيق.', 'Install-ad spend against app events.')} />
        <Soon title={T('تكلفة التحميل (CPI)', 'Cost per install (CPI)')} note={T('الصرف ÷ التحميلات.', 'Spend ÷ installs.')} />
        <Soon title={T('العائد على الصرف (ROAS)', 'Return on ad spend (ROAS)')} note={T('إيراد التطبيق ÷ صرف إعلاناته.', 'App revenue ÷ its ad spend.')} />
        <Soon title={T('التقسيم حسب المنصة', 'Split by platform')} note={T('التحميلات ما لها ربط Airbridge للحين، فما نقدر ننسبها لمنصة.', 'Installs have no Airbridge attribution yet, so they cannot be tied to a platform.')} />
      </div>
    </section>
  );
}
