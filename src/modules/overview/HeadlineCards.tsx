// The five headline cards: spend, lead results, installs, sales (CRM + app) and return (all sales ÷ all spend). Each keeps the
// change against the same days of last month and follows the period, department and goal filters (headline.ts).
import { Card, CardAction, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { TrendingDown, TrendingUp } from 'lucide-react';
import { type Dash, change, waiting } from './numbers';
import { headline } from './headline';
import { NO_PREV, NO_PREV_EN } from './compare';
import { fixed, qty, sar } from './format';
import { T } from './lang';

interface Props { data: Dash; from: string; to: string; goal?: string }

interface Item { label: string; value: string; now: number | null; was: number | null; lowerIsBetter: boolean | null; lines: string[]; hint?: string; wait?: boolean }

export function HeadlineCards({ data, from, to, goal = 'all' }: Props) {
  const h = headline(data, from, to, goal);
  const { now, was } = h;
  const ok = !!was;
  const w = waiting();
  const na = T('لا ينطبق مع هذا الهدف', 'Not applicable with this goal');
  const last = (v: string) => (ok ? T(`الشهر الماضي ${v}`, `Last month: ${v}`) : T(NO_PREV, NO_PREV_EN));
  const crm = now.crmSales == null ? T('CRM غير مربوط', 'CRM not linked') : `CRM ${sar(now.crmSales)}`;
  const app = h.appScoped ? T('التطبيق للحساب كله', 'App is account-wide') : now.appSales == null ? T('التطبيق بانتظار الربط', 'App: awaiting link') : T(`التطبيق ${sar(now.appSales)}`, `App ${sar(now.appSales)}`);
  const items: Item[] = [
    { label: T('الصرف', 'Spend'), value: sar(now.spend), now: now.spend, was: was?.spend ?? null, lowerIsBetter: null, lines: [last(sar(was?.spend ?? 0)), T('كل المنصات', 'All platforms')] },
    { label: T('نتائج الليدز', 'Lead results'), value: now.leads == null ? '—' : qty(now.leads), now: now.leads, was: was?.leads ?? null, lowerIsBetter: false,
      lines: now.leads == null ? [na] : [last(qty(was?.leads ?? 0)), T('ليدز النماذج + المحادثات', 'Form leads + chats')] },
    { label: T('نتائج التحميلات', 'Installs'), value: now.installs == null ? (goal === 'lead' || goal === 'messages' ? '—' : w) : qty(now.installs), now: now.installs, was: was?.installs ?? null, lowerIsBetter: false,
      lines: now.installs == null ? [goal === 'lead' || goal === 'messages' ? na : T('يظهر أول ما توصل أرقام التطبيق', 'Shows once the app numbers arrive')] : [last(was?.installs == null ? '—' : qty(was.installs)), h.appLinked ? T('من التطبيق', 'From the app') : T('من عدّاد المنصة', 'From the platform’s count')], wait: now.installs == null && goal !== 'lead' && goal !== 'messages' },
    { label: T('المبيعات', 'Sales'), value: now.sales == null ? w : sar(now.sales), now: now.sales, was: was?.sales ?? null, lowerIsBetter: false,
      lines: [`${crm} · ${app}`, T('تُحسب كل مصدر لحاله: مبيعة موجودة في النظامين تُحسب مرتين', 'Each source is counted on its own: a sale in both systems counts twice'), ...(now.sales != null ? [last(was?.sales == null ? '—' : sar(was.sales))] : [])], wait: now.sales == null },
    { label: T('العائد على الصرف (ROAS)', 'Return on ad spend (ROAS)'), value: now.roas == null ? w : `${fixed(now.roas, 2)}×`, now: now.roas, was: was?.roas ?? null, lowerIsBetter: false,
      lines: [T('كل المبيعات ÷ كل الصرف', 'All sales ÷ all spend'), T('إجمالي بدون تقسيم، لأن مبيعات التطبيق ما تنسب لمنصات للحين', 'Blended: app sales are not attributed to platforms yet'),
        ...(now.sales != null ? [`${sar(now.sales)} ÷ ${sar(now.spend)}`] : [])], wait: now.roas == null },
  ];
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-5 *:data-[slot=card]:bg-gradient-to-t *:data-[slot=card]:from-primary/5 *:data-[slot=card]:to-card *:data-[slot=card]:shadow-xs" data-headline>
      {items.map(c => {
        const d = change(c.now, c.was);
        const good = d == null || c.lowerIsBetter == null ? null : c.lowerIsBetter ? d < 0 : d > 0;
        const Icon = d != null && d < 0 ? TrendingDown : TrendingUp;
        return (
          <Card key={c.label} className="@container/card">
            <CardHeader>
              <CardDescription>{c.label}</CardDescription>
              <CardTitle className={`${c.wait ? 'text-base font-medium text-muted-foreground' : 'text-2xl font-semibold tabular-nums'} whitespace-nowrap`}>{c.value}</CardTitle>
              {d != null && (
                <CardAction>
                  <Badge variant="outline" className={good == null ? '' : good ? 'text-primary' : 'text-destructive'}>
                    <Icon /><span dir="ltr">{d > 0 ? '+' : ''}{d.toFixed(1)}%</span>
                  </Badge>
                </CardAction>
              )}
            </CardHeader>
            <CardFooter className="flex-col items-stretch gap-1 text-sm text-muted-foreground">
              {c.lines.map((l, i) => <div key={i} className={i === 0 ? '' : 'text-xs'}>{l}</div>)}
            </CardFooter>
          </Card>
        );
      })}
    </div>
  );
}
