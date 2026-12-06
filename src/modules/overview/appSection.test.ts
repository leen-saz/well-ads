// The app section drawn on the server: empty slots say «بانتظار الربط» (never a zero), the reserved slots say «قريباً»,
// and with the synthetic block the numbers and rates appear. Department scope hides the account's app numbers.
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { AppSection } from './AppSection';
import { APP_DASH } from './app.fixture';
import { filterDept } from './dept';
import type { Dash } from './numbers';

const html = (d: Dash) => renderToStaticMarkup(createElement(AppSection, { data: d, from: '2026-10-01', to: '2026-10-10' }));
const EMPTY = { ...APP_DASH, app: undefined } as Dash;

describe('AppSection', () => {
  it('without the app block: every slot waits, no fake zero, the reserved slots are labelled', () => {
    const h = html(EMPTY);
    expect(h).toContain('التطبيق');
    expect(h).toContain('بانتظار الربط');
    for (const w of ['التحميلات', 'التسجيلات', 'الإقفالات', 'الإيراد', 'تحميل إلى تسجيل', 'تسجيل إلى حجز', 'حجز إلى دفع', 'قمع التطبيق']) expect(h).toContain(w);
    for (const w of ['تكلفة إعلانات التطبيق', 'تكلفة التحميل (CPI)', 'العائد على الصرف (ROAS)', 'التقسيم حسب المنصة', 'قريباً', 'Airbridge']) expect(h).toContain(w);
    expect(h).not.toMatch(/>0</);
    expect(h).not.toContain('NaN');
    expect(h).not.toContain('Infinity');
  });
  it('with the synthetic block: totals and rates', () => {
    const h = html(APP_DASH);
    expect(h).toContain('1,000');            // installs
    expect(h).toContain('>40%<');            // install → sign-up
    expect(h).toContain('>50%<');            // sign-up → booking
    expect(h).toContain('>25%<');            // booking → payment
    expect(h).toContain('5,000 ريال');         // revenue
    expect(h).not.toContain('NaN');
  });
  it('inside one department the account’s app numbers are not shown', () => {
    const h = html(filterDept(APP_DASH, 'iv'));
    expect(h).toContain('ما تتقسم على الأقسام');
    expect(h).not.toContain('1,000');
  });
});
