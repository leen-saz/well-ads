// /api/connectors/*. Port of web/lib/routes/connectors/*.js (#43). Values go to Supabase Vault through the
// service-role-only RPCs of 005_connectors.sql and never come back to the browser; audit logs names only.
import {
  env, sb, json, html, readJson, handle, requireUser, audit, sign, verify, readCookie, loadProfile, sessionFor, atLeast,
  type AuthEnv, type Cfg, type Session,
} from '../../lib/auth';
import { WELL_COMPANY } from '../../lib/tenant';
import { saveValues } from '../../lib/vault';
import { dropTokens } from '../../mcp/vault';
import { pkce, registerClient, authorizeUrl as mcpAuthorizeUrl, exchangeCode } from '../../lib/mcp-oauth';
import { PLATFORMS, OAUTH, byId, appCreds, authorizeUrl, exchange, oauth1, check, pullState, type Platform, type Values, type Exchanged, CORE } from '../../lib/connectors';

type Row = Record<string, unknown>;
const rows = (d: unknown): Row[] => (Array.isArray(d) ? (d as Row[]) : []);
const vars = (e: AuthEnv) => e as unknown as Record<string, unknown>;

const OAUTH_COOKIE = '__Secure-well_oauth'; // not __Host-: its path is /api/connectors/ only
const redirectFor = (request: Request) => new URL('/api/connectors/callback', request.url).toString();

// ---- Vault writes: src/lib/vault.ts (shared with the Social tab's page chooser)
async function dropPlatform(cfg: Cfg, user: Session, p: Platform): Promise<void> {
  const old = await sb(cfg, `/rest/v1/connections?platform=eq.${encodeURIComponent(p.id)}&select=names`, { admin: true });
  const names = ((old.ok ? rows(old.data)[0] : undefined)?.names as string[] | undefined) || [];
  if (names.length) await dropTokens(cfg, user.co, names);
  await sb(cfg, `/rest/v1/connections?platform=eq.${encodeURIComponent(p.id)}`, { method: 'DELETE', admin: true });
  await audit(cfg, user, 'connector_removed', { target: { platform: p.id, names } });
}

// ---- list: platforms and their status. No secret value: names, status and account ids only.
export const list = {
  GET: handle(async (request, e) => {
    const { cfg } = await requireUser(request, e, 'connectors', { well: true });
    const base = 'platform,method,names,shown,connected_by,connected_at,expires_at,checked';
    // 047 adds the real state of TikTok's sign-in; until it is applied the old columns are read
    let r = await sb(cfg, `/rest/v1/connections?select=${base},refresh_ok_at,refresh_failed_at`, { admin: true });
    if (!r.ok) r = await sb(cfg, `/rest/v1/connections?select=${base}`, { admin: true });
    if (!r.ok) return json(500, { error: 'ما قدرت أقرأ حالة الربط. تأكد إن 005_connectors.sql انطبق على القاعدة' });
    const by = Object.fromEntries(rows(r.data).map(x => [String(x.platform), x]));
    // Platforms the hourly pull reads with keys kept in GitHub secrets: the last ad write and the last metric day of each
    const PULL: Record<string, string> = { meta: 'meta', google: 'google_ads', snap: 'snap', tiktok: 'tiktok' };
    // One row per platform is enough (a single 5000-row read is cut at 1000 and could hold only one platform)
    const first = async (path: string, field: string) => { const r = await sb(cfg, path, { admin: true }); const x = r.ok ? rows(r.data)[0] : undefined; return x ? String(x[field] ?? '') || null : null; };
    const pulls = new Map<string, { live: boolean; last: string | null }>();
    await Promise.all(Object.keys(PULL).map(async k => {
      const [ad, day] = await Promise.all([
        first(`/rest/v1/ads?select=updated_at&platform=eq.${k}&order=updated_at.desc&limit=1`, 'updated_at'),
        first(`/rest/v1/ad_metrics?select=day,ads!inner(platform)&ads.platform=eq.${k}&order=day.desc&limit=1`, 'day'),
      ]);
      pulls.set(PULL[k] as string, pullState(ad, day));
    }));
    const platforms = PLATFORMS.map(p => {
      const c = by[p.id] || null;
      const o = OAUTH[p.id];
      const required = p.fields.filter(f => !f.optional && !f.manual).map(f => f.env);
      for (const name of o?.needs || []) if (!required.includes(name)) required.push(name);
      const have = new Set<string>(c ? (c.names as string[]) || [] : []);
      const expires = c?.expires_at as string | null | undefined;
      // TikTok stays on MCP: 'mcp' (Grok's branch) until it is signed in to TikTok's MCP server from here.
      // 'github' = keys live in GitHub secrets and the hourly pull is delivering: working, but not connected from this page
      const pull = pulls.get(p.id);
      const own = !c ? 'none' : expires && new Date(expires) < new Date() ? 'expired' : required.every(n => have.has(n)) ? 'ok' : 'partial';
      const status = p.mcp && !have.size ? 'mcp' : own !== 'ok' && pull?.live ? 'github' : own;
      const shown = (c?.shown as Values | undefined) || {};
      return {
        id: p.id, name: p.name, group: p.group, core: CORE[p.id] || null, fetch: !!p.fetch, mcp: !!p.mcp, docs: p.docs, help: p.help,
        oauth: !!o, oauthReady: !!(o && (o.mcpOAuth || appCreds(p, vars(e)))), expiresNote: o?.expires || null, logo: p.logo || null, color: p.color || null,
        fields: p.fields.map(f => ({ env: f.env, label: f.label, secret: f.secret, type: f.type, optional: !!f.optional, manual: !!f.manual,
          placeholder: f.placeholder || '', saved: have.has(f.env), shown: !f.secret && c ? shown[f.env] || '' : '' })),
        status, lastPull: pull?.last || null, refreshedAt: (c?.refresh_ok_at as string | null | undefined) || null,
        refreshFailedAt: (c?.refresh_failed_at as string | null | undefined) || null, method: c && c.method, by: c && c.connected_by, at: c && c.connected_at, expires: c && c.expires_at, checked: c && c.checked,
      };
    });
    return json(200, { platforms });
  }),
};

// ---- save: keys by hand, per the platform's docs. An empty field keeps the saved value.
const MAX = 20000; // a service account JSON is a few thousand characters
export const save = {
  POST: handle(async (request, e) => {
    // Replacing an ad platform's keys or account ids changes what the hourly pull reads: an approval, not an edit
    const { cfg, user } = await requireUser(request, e, 'connectors', { write: true, approve: true, well: true });
    const body = await readJson(request, 100000);
    const p = byId(body.platform);
    if (!p || p.mcp) return json(400, { error: 'منصة غير معروفة' });
    const given = (body.values && typeof body.values === 'object' ? body.values : {}) as Row;
    const values: Values = {}, shown: Values = {};
    for (const f of p.fields) {
      const raw = given[f.env];
      const v = typeof raw === 'string' ? raw.trim() : '';
      if (!v) continue;
      if (v.length > MAX) return json(400, { error: `${f.label}: القيمة طويلة` });
      values[f.env] = v;
      if (!f.secret) shown[f.env] = v;
    }
    if (!Object.keys(values).length) return json(400, { error: 'عبّئ خانة وحدة على الأقل' });
    const t = await check(p, values).catch(() => ({ ok: false, msg: 'ما قدرت أجرّب المفتاح' }));
    if (t && !t.ok) return json(400, { error: t.msg });
    await saveValues(cfg, user, p, 'key', values, { shown, checked: t ? t.msg : null });
    return json(200, { ok: true, checked: t ? t.msg : null });
  }),
};

// ---- disconnect: wipes the platform's values and status. The pipeline falls back to old GitHub secrets if any.
export const disconnect = {
  POST: handle(async (request, e) => {
    const { cfg, user } = await requireUser(request, e, 'connectors', { write: true, approve: true, well: true });
    const p = byId((await readJson(request)).platform);
    if (!p) return json(400, { error: 'منصة غير معروفة' });
    await dropPlatform(cfg, user, p);
    return json(200, { ok: true });
  }),
};

// ---- start: the "Connect" button. Signed state tied to a short SameSite=Lax nonce cookie (it comes back with the platform's redirect).
// MCP sign-in (TikTok): register a client for this redirect, PKCE verifier in the short nonce cookie,
// client id in the signed state.
async function startMcp(request: Request, cfg: Cfg, uid: string, platform: string): Promise<Response> {
  const redirect = redirectFor(request);
  let clientId: string;
  try { clientId = await registerClient(redirect); } catch { return html(502, 'ما قدرت أبدأ الربط مع تيك توك. جرّب بعد دقيقة.'); }
  const { verifier, challenge } = await pkce();
  const nonce = crypto.randomUUID();
  const state = await sign({ uid, p: platform, n: nonce, c: clientId, exp: Date.now() + 10 * 60 * 1000 }, cfg.secret, 'oauth');
  return new Response(null, { status: 302, headers: {
    location: mcpAuthorizeUrl({ clientId, redirect, state, challenge }),
    'set-cookie': `${OAUTH_COOKIE}=${encodeURIComponent(`${nonce}.${verifier}`)}; Path=/api/connectors/; HttpOnly; Secure; SameSite=Lax; Max-Age=600`,
    'cache-control': 'no-store',
  } });
}

export const start = {
  GET: handle(async (request, e) => {
    const { cfg, user } = await requireUser(request, e, 'connectors', { well: true, write: true, approve: true });
    const p = byId(new URL(request.url).searchParams.get('platform'));
    const o = p ? OAUTH[p.id] : undefined;
    if (!p || !o) return html(400, 'المنصة ما تدعم زر الربط.');
    if (o.mcpOAuth) return startMcp(request, cfg, user.uid, p.id);
    const app = appCreds(p, vars(e));
    if (!app) return html(400, 'بيانات تطبيق المنصة ناقصة في إعدادات السيرفر. أضفها كأسرار في Cloudflare.');
    const nonce = crypto.randomUUID();
    const state = await sign({ uid: user.uid, p: p.id, n: nonce, exp: Date.now() + 10 * 60 * 1000 }, cfg.secret, 'oauth');
    let location = authorizeUrl(p, { id: app.id, redirect: redirectFor(request), state }), cookie = nonce;
    if (o.v1) { // X: request token first; its temporary secret stays in the cookie until the redirect back
      const rt = await oauth1(o.request as string, { key: app.id, secret: app.secret, extra: { oauth_callback: `${redirectFor(request)}?state=${encodeURIComponent(state)}` } });
      location = `${o.authorize}?oauth_token=${encodeURIComponent(rt.oauth_token ?? '')}`;
      cookie = `${nonce}.${rt.oauth_token_secret ?? ''}`;
    }
    return new Response(null, { status: 302, headers: {
      location,
      'set-cookie': `${OAUTH_COOKIE}=${encodeURIComponent(cookie)}; Path=/api/connectors/; HttpOnly; Secure; SameSite=Lax; Max-Age=600`,
      'cache-control': 'no-store',
    } });
  }),
};

// ---- callback: the platform's redirect. The Strict session cookie does not come with a cross-site redirect,
// so the signed state + nonce cookie prove the request, and the user's rights are read from the DB.
// After saving, a small page navigates back to the connectors page (same-site, so the session works again).
const back = (to: string, cookieOff: boolean) => new Response(
  `<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=${to}"><title>Well</title><p style="font-family:system-ui;padding:40px">جاري الرجوع لصفحة الربط…</p>`,
  { status: 200, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer',
    ...(cookieOff ? { 'set-cookie': `${OAUTH_COOKIE}=; Path=/api/connectors/; HttpOnly; Secure; SameSite=Lax; Max-Age=0` } : {}) } });

type State = { uid?: string; p?: string; n?: string; c?: string };

export const callback = {
  GET: async (request: Request, e: AuthEnv): Promise<Response> => {
    let cfg: Cfg;
    try { cfg = env(e); } catch { return html(503, 'الإعداد غير مكتمل.'); }
    const q = new URL(request.url).searchParams;
    const st = (await verify(q.get('state'), cfg.secret, Date.now(), 'oauth')) as unknown as State | null;
    const [nonce, tokenSecret] = (readCookie(request, OAUTH_COOKIE) || '').split('.');
    if (!st || !st.p || !st.uid || !nonce || st.n !== nonce) return back('/connectors/?err=state', true);
    const p = byId(st.p);
    const o = OAUTH[st.p];
    const v1 = !!o?.v1;
    const code = q.get('auth_code') || q.get('code') || '';
    if (q.get('error') || q.get('denied') || !(v1 ? q.get('oauth_verifier') : code)) return back(`/connectors/?err=denied&p=${encodeURIComponent(st.p)}`, true);
    const profile = await loadProfile(cfg, st.uid);
    const user = profile && profile.active !== false ? sessionFor(profile, cfg) : null;
    if (!user || user.co !== WELL_COMPANY || !p || !o || !atLeast(user, 'connectors', 'approve', cfg)) return back('/connectors/?err=access', true);
    if (o.mcpOAuth) {
      // TikTok MCP: the code + the PKCE verifier from the nonce cookie + the client id from the signed state
      try {
        if (!st.c || !tokenSecret) throw new Error('no verifier');
        const t = await exchangeCode({ clientId: st.c, code, verifier: tokenSecret, redirect: redirectFor(request) });
        await saveValues(cfg, user, p, 'oauth', { TIKTOK_MCP_CLIENT_ID: st.c, TIKTOK_MCP_REFRESH_TOKEN: t.refresh },
          { expiresIn: t.refreshExpiresIn, clearExpiry: true, checked: 'انربط الحساب مع تيك توك' });
      } catch (err) {
        console.error('connector mcp oauth', p.id, err instanceof Error ? err.message : 'error');
        return back(`/connectors/?err=exchange&p=${encodeURIComponent(p.id)}`, true);
      }
      return back(`/connectors/?ok=${encodeURIComponent(p.id)}`, true);
    }
    const app = appCreds(p, vars(e));
    if (!app) return back('/connectors/?err=access', true);
    try {
      let got: Exchanged;
      if (v1) {
        const t = await oauth1(o.access as string, { key: app.id, secret: app.secret, token: q.get('oauth_token') || '', tokenSecret: tokenSecret || '', extra: { oauth_verifier: q.get('oauth_verifier') || '' } });
        const s = o.store || {};
        if (!t.oauth_token || !t.oauth_token_secret || !s.token || !s.secret || !s.id || !s.key) throw new Error('no token');
        got = { values: { [s.token]: t.oauth_token, [s.secret]: t.oauth_token_secret, [s.id]: app.id, [s.key]: app.secret } };
      } else {
        got = await exchange(p, { code, redirect: redirectFor(request), ...app });
      }
      await saveValues(cfg, user, p, 'oauth', got.values, { expiresIn: got.expiresIn || null, shown: got.shown, drop: got.drop,
        checked: got.pick ? 'ينتظر اختيار الصفحة' : 'انربط من صفحة المنصة' });
      // Several pages granted: the owner chooses which one on the Social tab (nothing is bound until then)
      if (got.pick) return back('/social/?pick=1', true);
    } catch (err) {
      console.error('connector oauth', p.id, err instanceof Error ? err.message : 'error');
      return back(`/connectors/?err=exchange&p=${encodeURIComponent(p.id)}`, true);
    }
    return back(`/connectors/?ok=${encodeURIComponent(p.id)}`, true);
  },
};

// ---- Account health and groups (docs/PRD.md §3.4, milestone M5; src/lib/account-health.ts). Well only, like the rest of this
// group (connections has no company column). Reading needs the tab; «افحص الحين» and the groups need an approver.
const HEALTH_NAMES: Record<string, string> = Object.fromEntries(PLATFORMS.map(p => [p.id, p.name]));
const RECHECK_MS = 60_000;

export const health = {
  GET: handle(async (request, e) => {
    const { cfg, user } = await requireUser(request, e, 'connectors', { well: true });
    const [h, g, m, w] = await Promise.all([
      sb(cfg, `/rest/v1/account_health?company_id=eq.${user.co}&select=platform,status,probed,last_check_at,first_failed_at,grace_until,error_code,expires_at&order=platform.asc`, { admin: true }),
      sb(cfg, `/rest/v1/account_groups?company_id=eq.${user.co}&select=id,name,created_at&order=name.asc`, { admin: true }),
      sb(cfg, `/rest/v1/account_group_members?company_id=eq.${user.co}&select=group_id,platform,account_ref`, { admin: true }),
      sb(cfg, `/rest/v1/account_permissions?company_id=eq.${user.co}&select=platform,state,missing,code,checked_at`, { admin: true }),
    ]);
    if (!h.ok) return json(200, { missing: true, accounts: [], groups: [], can: { approve: atLeast(user, 'connectors', 'approve', cfg) } });
    const members = rows(m.data);
    return json(200, {
      accounts: rows(h.data),
      // What each connection may write (M12a); empty before 044 is applied
      access: w.ok ? rows(w.data) : [],
      groups: rows(g.data).map(x => ({ ...x, members: members.filter(y => y.group_id === x.id).map(y => y.platform) })),
      can: { approve: atLeast(user, 'connectors', 'approve', cfg) },
    });
  }),
};

// «افحص الحين»: the hourly check, run now. Once a minute at most (the newest check time decides), read-only on the platforms.
export const recheck = {
  POST: handle(async (request, e) => {
    const { cfg, user } = await requireUser(request, e, 'connectors', { write: true, approve: true, well: true });
    const last = await sb(cfg, `/rest/v1/account_health?company_id=eq.${user.co}&select=last_check_at&order=last_check_at.desc.nullslast&limit=1`, { admin: true });
    if (!last.ok) return json(503, { error: 'جزء من النظام ما اكتمل تجهيزه. بلّغ الإدارة.' });
    const at = Date.parse(String(rows(last.data)[0]?.last_check_at || ''));
    if (Number.isFinite(at) && Date.now() - at < RECHECK_MS) return json(429, { error: 'انفحصت الحسابات قبل أقل من دقيقة. جرّب بعد شوي' });
    const { runAccountHealth } = await import('../../lib/account-health');
    const { runWriteAccess } = await import('../../lib/write-access');
    const [r, perms] = await Promise.all([runAccountHealth(cfg, vars(e) as never, { all: true, names: HEALTH_NAMES }), runWriteAccess(cfg, vars(e) as never).catch(() => 0)]);
    await audit(cfg, user, 'accounts_checked', { target: { checked: r.checked, permissions: perms } });
    return json(200, { ok: true, checked: r.checked });
  }),
};

// Groups: a name and the platforms in it. POST creates or replaces one (by id), DELETE removes it.
const GROUP_NAME = /^[\p{L}\p{N} _\-.]{1,60}$/u;
export const groups = {
  POST: handle(async (request, e) => {
    const { cfg, user } = await requireUser(request, e, 'connectors', { write: true, approve: true, well: true });
    const body = await readJson(request);
    const name = String(body.name ?? '').trim();
    if (!GROUP_NAME.test(name)) return json(400, { error: 'اسم المجموعة من حرف إلى 60، بدون رموز' });
    const plats = [...new Set(Array.isArray(body.members) ? (body.members as unknown[]).map(String) : [])];
    if (!plats.length || plats.length > 40 || plats.some(p => !byId(p))) return json(400, { error: 'اختر حساب واحد على الأقل من الحسابات المعروفة' });
    const id = body.id == null ? null : parseInt(String(body.id), 10);
    let gid: number;
    if (id) {
      const u = await sb(cfg, `/rest/v1/account_groups?id=eq.${id}&company_id=eq.${user.co}`, { method: 'PATCH', admin: true, headers: { Prefer: 'return=representation' }, body: { name } });
      if (!u.ok) return json(u.status === 409 ? 409 : 500, { error: u.status === 409 ? 'فيه مجموعة بنفس الاسم' : 'ما انحفظت المجموعة' });
      if (!rows(u.data).length) return json(404, { error: 'المجموعة مو موجودة' });
      gid = id;
      await sb(cfg, `/rest/v1/account_group_members?group_id=eq.${gid}&company_id=eq.${user.co}`, { method: 'DELETE', admin: true });
    } else {
      const c = await sb(cfg, '/rest/v1/account_groups', { method: 'POST', admin: true, headers: { Prefer: 'return=representation' }, body: { company_id: user.co, name, created_by: user.email } });
      if (!c.ok) return json(c.status === 409 ? 409 : 500, { error: c.status === 409 ? 'فيه مجموعة بنفس الاسم' : 'ما انحفظت المجموعة' });
      gid = Number(rows(c.data)[0]?.id);
    }
    const m = await sb(cfg, '/rest/v1/account_group_members', { method: 'POST', admin: true, body: plats.map(p => ({ group_id: gid, company_id: user.co, platform: p, account_ref: '' })) });
    if (!m.ok) return json(500, { error: 'ما انحفظت حسابات المجموعة' });
    await audit(cfg, user, id ? 'account_group_updated' : 'account_group_created', { target: { id: gid, members: plats } });
    return json(200, { ok: true, id: gid });
  }),
  DELETE: handle(async (request, e) => {
    const { cfg, user } = await requireUser(request, e, 'connectors', { write: true, approve: true, well: true });
    const id = parseInt(String((await readJson(request)).id), 10);
    if (!id) return json(400, { error: 'طلب غير صحيح' });
    const r = await sb(cfg, `/rest/v1/account_groups?id=eq.${id}&company_id=eq.${user.co}`, { method: 'DELETE', admin: true, headers: { Prefer: 'return=representation' } });
    if (!r.ok || !rows(r.data).length) return json(404, { error: 'المجموعة مو موجودة' });
    await audit(cfg, user, 'account_group_deleted', { target: { id } });
    return json(200, { ok: true });
  }),
};
