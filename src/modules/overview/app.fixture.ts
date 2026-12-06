// SYNTHETIC data for tests only (the repo is public): invented round numbers, no real counts, names or ids.
import type { Dash } from './numbers';

const day = (n: number) => `2026-10-${String(n).padStart(2, '0')}`;

// 10 days of the app block: installs 100/day, 40% sign up, 50% of those start a booking, and so on
export const APP_ROWS = Array.from({ length: 10 }, (_, i) => ({
  day: day(i + 1), installs: 100, signups: 40, bookings_started: 20, checkouts_started: 10, payments: 5, revenue_sar: 500,
}));

export const APP_DASH = {
  range: { start: '2026-10-01', end: '2026-10-10', today: '2026-10-11' },
  ads: {
    a1: { name: 'Well App | A', campaign: 'App | Install', platform: 'tiktok', goal: 'app_install', dept: 'brand' },
    l1: { name: 'IV Drip', campaign: 'IV | Leads', platform: 'instagram', goal: 'lead', dept: 'iv' },
    m1: { name: 'Chat', campaign: 'Chats', platform: 'snap', goal: 'messages', dept: 'iv' },
  },
  // [key, day, spend, impr, clicks, leads, conv(, installs)]: a1 carries platform «lead» columns that must never count as leads
  rows: [
    ['a1', day(1), 50, 5000, 100, 7, 3],
    ['l1', day(1), 100, 1000, 10, 4, 0],
    ['m1', day(2), 80, 800, 8, 0, 5],
  ],
  app: { updated_at: '2026-10-10T20:00:00Z', source: 'fixture', rows: APP_ROWS },
} as unknown as Dash;
