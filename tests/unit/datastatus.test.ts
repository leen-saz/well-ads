import { describe, expect, it } from 'vitest';
import { dataStatus } from '../../src/lib/datastatus';

const NOW = Date.parse('2026-01-10T12:00:00Z');
const ago = (h: number) => new Date(NOW - h * 36e5).toISOString();
const bucket = (o: { dash?: string | null; status?: unknown; refresh?: unknown }) => ({
  head: async () => (o.dash ? { uploaded: new Date(o.dash) } : null),
  get: async (k: string) => { const v = k.endsWith('data-status.json') ? o.status : o.refresh; return v === undefined ? null : { text: async () => JSON.stringify(v) }; },
});

describe('dataStatus', () => {
  it('fresh data with a synced CRM is ok', async () => {
    const s = await dataStatus(bucket({ dash: ago(1), status: { crm_present: true, crm_synced: ago(1) }, refresh: { ok: true } }), NOW);
    expect(s).toMatchObject({ level: 'ok', warnings: [], dash_age_hours: 1, dispatch: 'ok' });
  });
  it('3 hours is a warning, 6 hours is stale for everyone', async () => {
    expect((await dataStatus(bucket({ dash: ago(4) }), NOW))).toMatchObject({ level: 'warn', warnings: ['data_old'] });
    expect((await dataStatus(bucket({ dash: ago(7) }), NOW))).toMatchObject({ level: 'stale', warnings: ['data_very_old'] });
  });
  it('no dash.json at all is stale', async () => {
    expect(await dataStatus(bucket({ dash: null }), NOW)).toMatchObject({ level: 'stale', warnings: ['no_data'], dash_age_hours: null });
  });
  it('a dash.json built without the CRM block is flagged, an old CRM sync too', async () => {
    expect((await dataStatus(bucket({ dash: ago(1), status: { crm_present: false, crm_synced: null } }), NOW)).warnings).toEqual(['crm_missing']);
    expect((await dataStatus(bucket({ dash: ago(1), status: { crm_present: true, crm_synced: ago(30) } }), NOW)).warnings).toEqual(['crm_old']);
  });
  it('ads report leads but the newest CRM lead is over 24 h old: crm_leads_stale, even though the sync itself ran an hour ago', async () => {
    const st = { crm_present: true, crm_synced: ago(1), crm_newest_lead: ago(30), crm_newest_paid: ago(400), ads_leads_recent: 40 };
    const s = await dataStatus(bucket({ dash: ago(1), status: st }), NOW);
    expect(s.warnings).toEqual(['crm_leads_stale']);
    expect(s).toMatchObject({ level: 'warn', crm_newest_lead_age_hours: 30, crm_newest_paid_age_hours: 400 });
    // no ad leads (a quiet weekend) or a fresh lead: nothing to say
    expect((await dataStatus(bucket({ dash: ago(1), status: { ...st, ads_leads_recent: 0 } }), NOW)).warnings).toEqual([]);
    expect((await dataStatus(bucket({ dash: ago(1), status: { ...st, crm_newest_lead: ago(2) } }), NOW)).warnings).toEqual([]);
  });
  it('the Supabase read of one run: reported in MB, and above the limit it is a warning', async () => {
    const eg = (mb: number) => ({ crm_present: true, crm_synced: ago(1), egress: { mb, tables: { crm_leads: mb / 2, ads: 1, bad: 'x' }, at: ago(1) } });
    const ok = await dataStatus(bucket({ dash: ago(1), status: eg(2) }), NOW);
    expect(ok.warnings).toEqual([]);
    expect(ok.egress).toEqual({ mb: 2, per_day_mb: 48, tables: { crm_leads: 1, ads: 1 }, at: ago(1) });
    expect((await dataStatus(bucket({ dash: ago(1), status: eg(6) }), NOW)).warnings).toEqual(['egress_high']);
    expect((await dataStatus(bucket({ dash: ago(1), status: { crm_present: true, crm_synced: ago(1) } }), NOW)).egress).toBeNull();
  });
  it('a failed dispatch is a warning even while the data is still fresh', async () => {
    const s = await dataStatus(bucket({ dash: ago(1), refresh: { at: ago(0.2), ok: false, status: 403 } }), NOW);
    expect(s).toMatchObject({ level: 'warn', warnings: ['dispatch_failed'], dispatch: 'failed' });
  });
  it('reports each non-blocking step with its last success, and a failed one is a warning', async () => {
    const steps = { crm: { ok: false, at: ago(1), last_ok: ago(30) }, suggest: { ok: true, at: ago(1), last_ok: ago(1) }, rogue: { ok: false } };
    const s = await dataStatus(bucket({ dash: ago(1), status: { crm_present: true, crm_synced: ago(1), steps } }), NOW);
    expect(s.warnings).toEqual(['step_failed']);
    expect(s.level).toBe('warn');
    expect(s.steps.crm).toEqual({ ok: false, at: ago(1), last_ok: ago(30), age_hours: 1, last_ok_age_hours: 30 });
    expect(s.steps.suggest?.ok).toBe(true);
    expect(Object.keys(s.steps).sort()).toEqual(['crm', 'suggest']);   // unknown names are dropped
  });
  it('an older data-status.json without steps says nothing about them', async () => {
    const s = await dataStatus(bucket({ dash: ago(1), status: { crm_present: true, crm_synced: ago(1) } }), NOW);
    expect(s.steps).toEqual({});
    expect(s.warnings).toEqual([]);
  });
  it('without the bucket nothing is claimed; unreadable JSON is ignored', async () => {
    expect((await dataStatus(undefined, NOW)).level).toBe('unknown');
    const b = { head: async () => ({ uploaded: new Date(NOW - 36e5) }), get: async () => ({ text: async () => '{oops' }) };
    expect((await dataStatus(b, NOW)).level).toBe('ok');
  });
  it('answers codes and numbers only, no words', async () => {
    const s = await dataStatus(bucket({ dash: ago(9), status: { crm_present: false }, refresh: { ok: false } }), NOW);
    for (const w of s.warnings) expect(w).toMatch(/^[a-z_]+$/);
  });
});
