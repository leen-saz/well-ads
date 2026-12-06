// How fresh the numbers are, read only from R2 (two tiny objects and one HEAD): no Supabase round trip, so it is cheap
// enough for every page and for /api/health. Codes only, never words: the pages turn a code into plain text.
//   site/dash.json            uploaded time = when the last refresh finished
//   site/data-status.json     {built_at, crm_present, crm_synced}, written by refresh.yml next to dash.json
//   site/refresh-status.json  {at, ok, status}, written by the hourly dispatch (src/lib/cron.ts), also when it fails
export interface StatusBucket {
  head?(key: string): Promise<{ uploaded: Date } | null>;
  get?(key: string): Promise<{ text(): Promise<string> } | null>;
  put?(key: string, value: string, o?: { httpMetadata?: { contentType: string } }): Promise<unknown>;
}
export type DataWarning = 'no_data' | 'data_old' | 'data_very_old' | 'crm_missing' | 'crm_old' | 'dispatch_failed' | 'step_failed' | 'crm_leads_stale' | 'egress_high';
// The non-blocking pipeline steps (pipeline/step_status.py): the run goes on when one fails, so each reports its own result
export const STEP_NAMES = ['tiktok', 'crm', 'posthog', 'suggest', 'learn', 'critic', 'execute'] as const;
export type StepName = (typeof STEP_NAMES)[number];
export interface StepState { ok: boolean | null; at: string | null; last_ok: string | null; age_hours: number | null; last_ok_age_hours: number | null }
export interface DataStatus {
  level: 'ok' | 'warn' | 'stale' | 'unknown';
  warnings: DataWarning[];
  dash_age_hours: number | null;
  crm_age_hours: number | null;
  // Age of the newest lead and the newest payment in the CRM copy (not of the last sync). The ads' recent lead count stays inside (no figures here)
  crm_newest_lead_age_hours: number | null;
  crm_newest_paid_age_hours: number | null;
  // What the last hourly run read from Supabase, in MB (table names and MB only): the free plan allows 5 GB a month
  egress: { mb: number; per_day_mb: number; tables: Record<string, number>; at: string | null } | null;
  dispatch: 'ok' | 'failed' | 'unknown';
  dispatch_at: string | null;
  steps: Partial<Record<StepName, StepState>>;
}

// One hourly run above this many MB warns (4 MB x 24 h is about 100 MB a day; the free plan's 5 GB a month is about 160 MB a day)
export const EGRESS_WARN_MB = 5;
export const REFRESH_STATUS_KEY = 'site/refresh-status.json';
// The refresh runs hourly: 3 h means at least two runs were missed (warning), 6 h is a banner for everyone
export const WARN_HOURS = 3;
export const STALE_HOURS = 6;
const CRM_WARN_HOURS = 6;
// The ads report new leads but the CRM copy has none for this long: the lead sync is not delivering
export const CRM_LEADS_STALE_HOURS = 24;

const hours = (iso: string | null | undefined, now: number): number | null => {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(t) ? Math.max(0, Math.round(((now - t) / 36e5) * 10) / 10) : null;
};
async function json<T>(b: StatusBucket, key: string): Promise<T | null> {
  try { const o = await b.get?.(key); return o ? (JSON.parse(await o.text()) as T) : null; } catch { return null; }
}

export async function dataStatus(files: StatusBucket | undefined, now = Date.now()): Promise<DataStatus> {
  if (!files?.head) return { level: 'unknown', warnings: [], dash_age_hours: null, crm_age_hours: null, crm_newest_lead_age_hours: null, crm_newest_paid_age_hours: null, egress: null, dispatch: 'unknown', dispatch_at: null, steps: {} };
  let uploaded: string | null = null;
  try { uploaded = (await files.head('site/dash.json'))?.uploaded.toISOString() ?? null; } catch { /* unreadable: treated as no data */ }
  const [st, disp] = await Promise.all([
    json<{ crm_present?: boolean; crm_synced?: string | null; crm_newest_lead?: string | null; crm_newest_paid?: string | null; ads_leads_recent?: number | null; egress?: { mb?: unknown; tables?: unknown; at?: unknown }; steps?: Record<string, { ok?: boolean | null; at?: string | null; last_ok?: string | null }> }>(files, 'site/data-status.json'),
    json<{ at?: string; ok?: boolean }>(files, REFRESH_STATUS_KEY),
  ]);
  const warnings: DataWarning[] = [];
  const dash = hours(uploaded, now);
  if (dash == null) warnings.push('no_data');
  else if (dash >= STALE_HOURS) warnings.push('data_very_old');
  else if (dash >= WARN_HOURS) warnings.push('data_old');
  // The status file is newer than this feature on old builds: without it nothing is said about the CRM
  const crm = hours(st?.crm_synced, now);
  if (st) {
    if (st.crm_present === false) warnings.push('crm_missing');
    else if (crm != null && crm >= CRM_WARN_HOURS) warnings.push('crm_old');
  }
  const newestLead = hours(st?.crm_newest_lead, now), newestPaid = hours(st?.crm_newest_paid, now);
  const adsLeads = typeof st?.ads_leads_recent === 'number' ? st.ads_leads_recent : null;
  if (st?.crm_present !== false && newestLead != null && newestLead >= CRM_LEADS_STALE_HOURS && (adsLeads ?? 0) > 0) warnings.push('crm_leads_stale');
  const steps: Partial<Record<StepName, StepState>> = {};
  for (const name of STEP_NAMES) {
    const x = st?.steps?.[name];
    if (!x || typeof x !== 'object') continue;
    const at = typeof x.at === 'string' ? x.at : null, ok_at = typeof x.last_ok === 'string' ? x.last_ok : null;
    steps[name] = { ok: typeof x.ok === 'boolean' ? x.ok : null, at, last_ok: ok_at, age_hours: hours(at, now), last_ok_age_hours: hours(ok_at, now) };
  }
  if (Object.values(steps).some(x => x.ok === false)) warnings.push('step_failed');
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);
  const egMb = num(st?.egress?.mb);
  const egTables: Record<string, number> = {};
  if (egMb != null && st?.egress?.tables && typeof st.egress.tables === 'object') {
    for (const [k, v] of Object.entries(st.egress.tables as Record<string, unknown>)) { const n = num(v); if (n != null) egTables[k.slice(0, 40)] = n; }
  }
  const egress = egMb == null ? null : { mb: egMb, per_day_mb: Math.round(egMb * 24), tables: egTables, at: typeof st?.egress?.at === 'string' ? st.egress.at : null };
  if (egress && egress.mb > EGRESS_WARN_MB) warnings.push('egress_high');
  const dispatch = disp ? (disp.ok === false ? 'failed' : 'ok') : 'unknown';
  if (dispatch === 'failed') warnings.push('dispatch_failed');
  const level = warnings.includes('no_data') || warnings.includes('data_very_old') ? 'stale' : warnings.length ? 'warn' : 'ok';
  return { level, warnings, dash_age_hours: dash, crm_age_hours: crm, crm_newest_lead_age_hours: newestLead, crm_newest_paid_age_hours: newestPaid, egress, dispatch, dispatch_at: disp?.at ?? null, steps };
}
