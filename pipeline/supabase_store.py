#!/usr/bin/env python3
"""قراءة وكتابة لوحة الإعلانات في Supabase.

المفتاح السرّي (service role) يبقى على السيرفر وGitHub Actions فقط.
الواجهة الثابتة تُبنى من data.json بعد القراءة هنا، ولا يصل المفتاح للمتصفح.
إذا غاب SUPABASE_URL أو SUPABASE_SERVICE_ROLE_KEY ترجع الدوال None ويتابع السحب على الملف المحلي.
"""
import json, os, urllib.error, urllib.parse, urllib.request

import egress

PAGE = 1000
CHUNK_BYTES = 1_500_000


def _dotenv():
    here = os.path.dirname(os.path.abspath(__file__))
    found = {}
    for path in (os.path.join(here, ".env"), os.path.join(os.path.dirname(here), ".env")):
        if not os.path.exists(path):
            continue
        for line in open(path, encoding="utf-8"):
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, value = line.split("=", 1)
            found.setdefault(key.strip(), value.strip().strip('"').strip("'"))
    return found


def credentials():
    """(url, service_role_key) أو (None, None). لا يطبع المفتاح."""
    env = _dotenv()
    url = (os.environ.get("SUPABASE_URL") or env.get("SUPABASE_URL") or "").strip().rstrip("/")
    key = (os.environ.get("SUPABASE_SERVICE_ROLE_KEY") or env.get("SUPABASE_SERVICE_ROLE_KEY") or "").strip()
    if not url or not key:
        return None, None
    return url, key


def enabled():
    url, key = credentials()
    return bool(url and key)


def _chunks(rows, limit=CHUNK_BYTES):
    batch, size = [], 2
    for row in rows:
        raw = json.dumps(row, ensure_ascii=False, separators=(",", ":")).encode()
        if batch and size + len(raw) > limit:
            yield batch
            batch, size = [], 2
        batch.append(row)
        size += len(raw) + 1
    if batch:
        yield batch


def _request(method, path, payload=None, extra_headers=None, transport=None, headers_out=None):
    url, key = credentials()
    if not url or not key:
        raise RuntimeError("supabase credentials missing")
    headers = {
        "apikey": key,
        "Authorization": "Bearer " + key,
        "Content-Type": "application/json",
        "Accept": "application/json",
    }
    if extra_headers:
        headers.update(extra_headers)
    data = None if payload is None else json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode()
    if transport:
        got = transport(method, url + path, data, headers)
        if headers_out is not None and isinstance(got, tuple):   # tests: (body, response headers)
            headers_out.update(got[1])
            return got[0]
        return got
    req = urllib.request.Request(url + path, data=data, headers=headers, method=method)
    try:
        body = egress.open_response(req, path, 120, headers_out)   # asks for gzip, decodes it, counts the bytes on the wire
        return json.loads(body) if body else None
    except urllib.error.HTTPError as ex:
        detail = ex.read().decode(errors="replace")[:300]
        raise RuntimeError(f"supabase HTTP {ex.code}: {detail}") from None


# Only what bundle_from_parts reads. `ads` also has name/campaign/ad_group/format/goal/link columns, but they repeat what `doc`
# already holds, so reading them was pure egress; ad_metrics and dashboard_state were already exactly these columns.
ADS_COLUMNS = "ad_key,platform,status,live,preview_url,video,doc"
METRIC_COLUMNS = "ad_key,day,spend,impressions,clicks,leads,conversations"


def _paginate(table, order, transport=None, select="*"):
    rows, start = [], 0
    while True:
        got = _request(
            "GET",
            f"/rest/v1/{table}?select={select}&order={order}",
            extra_headers={"Range-Unit": "items", "Range": f"{start}-{start + PAGE - 1}"},
            transport=transport,
        ) or []
        rows.extend(got)
        if len(got) < PAGE:
            return rows
        start += PAGE


def ad_record(key, ad):
    ad = ad or {}
    return {
        "ad_key": key,
        "platform": ad.get("platform") or "",
        "name": ad.get("name") or "",
        "campaign": ad.get("campaign") or "",
        "ad_group": ad.get("group") or "",
        "format": ad.get("format") or "",
        "status": ad.get("status") or "",
        "live": bool(ad.get("live")),
        "goal": ad.get("goal") or "",
        "preview_url": ad.get("preview_url") or None,
        "video": ad.get("video") or None,
        "link": ad.get("link") or None,
        "doc": ad,
    }


def metric_record(row):
    padded = list(row) + [0, 0, 0, 0, 0, 0]
    return {
        "ad_key": padded[0],
        "day": padded[1],
        "spend": round(float(padded[2] or 0), 2),
        "impressions": int(padded[3] or 0),
        "clicks": int(padded[4] or 0),
        "leads": round(float(padded[5] or 0), 2),
        "conversations": int(padded[6] or 0),
    }


def state_record(data):
    keep = {k: v for k, v in data.items() if k not in ("ads", "rows")}
    return {"id": 1, "doc": keep}


def bundle_from_parts(ads_rows, metric_rows, state_rows):
    ads = {}
    for row in ads_rows or []:
        doc = row.get("doc")
        if isinstance(doc, str):
            doc = json.loads(doc)
        if not isinstance(doc, dict):
            doc = {}
        doc.setdefault("platform", row.get("platform"))
        doc["status"] = row.get("status") if row.get("status") not in (None, "") else doc.get("status")
        doc["live"] = bool(row.get("live"))
        if row.get("preview_url"):
            doc["preview_url"] = row["preview_url"]
        if row.get("video"):
            doc["video"] = row["video"]
        ads[row["ad_key"]] = doc
    metrics = []
    for row in metric_rows or []:
        day = row.get("day") or ""
        metrics.append([
            row["ad_key"], str(day)[:10],
            float(row.get("spend") or 0), int(row.get("impressions") or 0), int(row.get("clicks") or 0),
            float(row.get("leads") or 0), int(row.get("conversations") or 0),
        ])
    state = {}
    if state_rows:
        doc = state_rows[0].get("doc") or {}
        if isinstance(doc, str):
            doc = json.loads(doc)
        state = doc if isinstance(doc, dict) else {}
    out = dict(state)
    out["ads"] = ads
    out["rows"] = sorted(metrics, key=lambda r: (r[1], r[0]))
    return out


def load_bundle(transport=None):
    """data.json من القاعدة، أو None إذا القاعدة فاضية."""
    ads = _paginate("ads", "ad_key.asc", transport=transport, select=ADS_COLUMNS)
    metrics = _paginate("ad_metrics", "day.asc,ad_key.asc", transport=transport, select=METRIC_COLUMNS)
    state = _request("GET", "/rest/v1/dashboard_state?id=eq.1&select=doc", transport=transport) or []
    if not ads and not metrics and not state:
        return None
    return bundle_from_parts(ads, metrics, state)


def state_stamp(transport=None):
    """generated_at of the stored dashboard state (one tiny value), or None. save_bundle writes the state LAST, so a stamp equal to the
    one in the local data.json means ads and ad_metrics were saved by that same run."""
    got = _request("GET", "/rest/v1/dashboard_state?id=eq.1&select=stamp:doc->>generated_at", transport=transport) or []
    return (got[0].get("stamp") if got and isinstance(got[0], dict) else None) or None


def row_count(table, transport=None):
    """Exact number of rows of a table from the Content-Range header of a one-row read (no row content comes back), or None."""
    out = {}
    _request("GET", f"/rest/v1/{table}?select=ad_key&limit=1", extra_headers={"Prefer": "count=exact"}, transport=transport, headers_out=out)
    total = (out.get("content-range") or "").rsplit("/", 1)[-1]
    return int(total) if total.isdigit() else None


def matches_database(data, transport=None):
    """True when the database already holds exactly this data: same state stamp (written last by save_bundle), same number of ads and
    of daily rows. Any doubt (an error, a missing count, a different number) is False and the caller reads the whole history."""
    try:
        if not data or not data.get("ads") or not data.get("generated_at"):
            return False
        if state_stamp(transport) != data.get("generated_at"):
            return False
        want_rows = sum(1 for r in (data.get("rows") or []) if r and r[0])
        return row_count("ads", transport) == len(data["ads"]) and row_count("ad_metrics", transport) == want_rows
    except Exception:  # noqa: BLE001
        return False


def roundtrip(data):
    """What load_bundle would return after save_bundle(data): the same records, rounded and normalised the same way the database
    stores them. Used instead of re-reading the whole history when the local data.json is the copy the database already holds."""
    ads = [ad_record(k, v) for k, v in (data.get("ads") or {}).items()]
    metrics = [metric_record(r) for r in (data.get("rows") or []) if r and r[0]]
    # jsonb gives numbers and strings back as plain JSON values: a dumps/loads pass reproduces that
    return json.loads(json.dumps(bundle_from_parts(ads, metrics, [state_record(data)]), ensure_ascii=False))


def _upsert(table, rows, on_conflict, transport=None):
    if not rows:
        return
    prefer = "resolution=merge-duplicates,return=minimal"
    for batch in _chunks(rows):
        _request(
            "POST",
            f"/rest/v1/{table}?on_conflict={on_conflict}",
            batch,
            extra_headers={"Prefer": prefer},
            transport=transport,
        )


def _delete_window_orphans(prefix, start, end, keep, transport=None):
    """Deletes the rows of one platform inside [start, end] that the fresh fetch did not return.

    It runs only after the fresh rows were written (upsert first), so a failed or empty fetch can never leave a hole.
    keep is a set of (ad_key, day)."""
    path = (
        "/rest/v1/ad_metrics?select=ad_key,day"
        f"&ad_key=like.{prefix}*&day=gte.{start}&day=lte.{end}&order=ad_key.asc,day.asc"
    )
    old, offset = [], 0
    while True:
        got = _request("GET", path, extra_headers={"Range-Unit": "items", "Range": f"{offset}-{offset + PAGE - 1}"},
                       transport=transport) or []
        old.extend(got)
        if len(got) < PAGE:
            break
        offset += PAGE
    gone = {}
    for r in old:
        if (r["ad_key"], str(r["day"])[:10]) not in keep:
            gone.setdefault(r["ad_key"], []).append(str(r["day"])[:10])
    for key, days in gone.items():
        for i in range(0, len(days), 100):
            part = ",".join(days[i:i + 100])
            _request("DELETE", f"/rest/v1/ad_metrics?ad_key=eq.{urllib.parse.quote(key, safe='')}&day=in.({part})",
                     extra_headers={"Prefer": "return=minimal"}, transport=transport)


def _delete_orphan_metrics(rows, range_start=None, ok_prefixes=None, transport=None):
    """بعد ما انكتبت الصفوف الجديدة كلها: يمسح من القاعدة الصفوف اللي مو فيها (استبدال كامل بدون نافذة ضياع).

    قبل كان يمسح كل شي أول ثم يكتب بدفعات، فلو فشلت دفعة تبقى القاعدة ناقصة والتشغيل الساعي ما يرجّع التاريخ.
    It never deletes days older than range_start (history the pull cannot refetch, e.g. before the Meta window) and,
    when ok_prefixes is given, never touches a platform whose pull failed.
    """
    keep = {(r["ad_key"], r["day"]) for r in rows}
    old = _paginate("ad_metrics", "ad_key.asc,day.asc", transport=transport)
    gone = {}
    for r in old:
        day = str(r["day"])[:10]
        if range_start and day < range_start:
            continue
        if ok_prefixes is not None and r["ad_key"][:1] not in ok_prefixes:
            continue
        if (r["ad_key"], day) not in keep:
            gone.setdefault(r["ad_key"], []).append(day)
    for key, days in gone.items():
        for i in range(0, len(days), 100):
            part = ",".join(days[i:i + 100])
            _request("DELETE", f"/rest/v1/ad_metrics?ad_key=eq.{urllib.parse.quote(key, safe='')}&day=in.({part})",
                     extra_headers={"Prefer": "return=minimal"}, transport=transport)


def save_bundle(data, recent_from=None, ok_prefixes=None, full=False, transport=None):
    """يحفظ الإعلانات والحالة. الأيام القديمة تبقى. النافذة المعادة تُستبدل للمنصات التي نجح سحبها.

    full=True (القاعدة فاضية أو التعبئة الأولى أو سحب كامل) يستبدل صفوف الأيام كلها.
    """
    ads = [ad_record(k, v) for k, v in (data.get("ads") or {}).items()]
    _upsert("ads", ads, "ad_key", transport=transport)
    rows = [metric_record(r) for r in (data.get("rows") or []) if r and r[0]]
    range_start = (data.get("range") or {}).get("start")
    if full or not recent_from:
        _upsert("ad_metrics", rows, "ad_key,day", transport=transport)
        if full and rows:   # an empty fetch must never wipe the history
            _delete_orphan_metrics(rows, range_start=range_start,
                                   ok_prefixes=None if ok_prefixes is None else set(ok_prefixes), transport=transport)
    else:
        prefixes = list(ok_prefixes or [])
        end = (data.get("range") or {}).get("today") or recent_from
        fresh = [r for r in rows if r["day"] >= recent_from and (not prefixes or r["ad_key"][:1] in prefixes)]
        # write first, then remove only what the fresh fetch no longer returns. A platform that returned nothing
        # keeps its window (an empty 200 or a failure after the write must never leave a hole).
        _upsert("ad_metrics", fresh, "ad_key,day", transport=transport)
        for prefix in prefixes:
            keep = {(r["ad_key"], r["day"]) for r in fresh if r["ad_key"][:1] == prefix}
            if keep:
                _delete_window_orphans(prefix, recent_from, end, keep, transport=transport)
    _upsert("dashboard_state", [state_record(data)], "id", transport=transport)
