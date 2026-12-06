"""Builds, checks and stores the `app` block of dash.json, and attaches it at build time.

Contract (agreed with the overview UI): data["app"] = {"synced": "<iso>", "rows": [[day, installs, signups, bookings_started,
checkouts_started, payments, revenue_sar], ...]}: one row per Riyadh day, ascending, numbers only, revenue rounded to 2 decimals.
The block is absent when the step has not run, and the previous one stays when PostHog fails (the file lives in the Actions cache).
Outside the contract, kept apart: data["app_extra"] = {"cols": [day, otp_verified, consults, other_currency_payments], "rows": [...]}.

Logs carry day names and counts of rows only, never figures: the repo is public.
"""
import json, os
from datetime import date, datetime, timedelta, timezone

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DEFAULT_PATH = os.environ.get("POSTHOG_APP_DATA") or os.path.join(HERE, "posthog-data", "app.json")
REVENUE_DAY_CAP_SAR = 150_000   # one day above this is suspicious (test payments, a wrong unit): warn
EXTRA_COLS = ["day", "otp_verified", "consults", "other_currency_payments"]


def _n(x):
    try:
        v = float(x)
    except (TypeError, ValueError):
        return 0.0
    return v if v == v else 0.0   # NaN -> 0


def build(activity, payments, start, today):
    """Merges the two query results into (rows, extra_rows), one per day from `start` to `today` (zero-filled)."""
    act = {str(r[0])[:10]: r for r in activity}
    pay = {str(r[0])[:10]: r for r in payments}
    d, end = date.fromisoformat(start), today
    rows, extra = [], []
    while d <= end:
        k = d.isoformat()
        a, p = act.get(k), pay.get(k)
        g = lambda r, i: _n(r[i]) if r and len(r) > i else 0.0  # noqa: E731
        rows.append([k, int(g(a, 1)), int(g(a, 2)), int(g(a, 4)), int(g(a, 5)), int(g(p, 1)), round(g(p, 2), 2)])
        extra.append([k, int(g(a, 3)), int(g(a, 6)), int(g(p, 3))])
        d += timedelta(days=1)
    return rows, extra


def check(rows):
    """(errors, warnings) as short texts with no figures. Errors stop the publish; warnings only go to the log."""
    errs, warns = [], []
    last = None
    for r in rows:
        if not (isinstance(r, list) and len(r) == 7):
            errs.append("a row does not have 7 columns")
            continue
        day = str(r[0])
        if last is not None and day <= last:
            errs.append("days are not ascending")
        last = day
        if any(not isinstance(x, (int, float)) or isinstance(x, bool) for x in r[1:]):
            errs.append("a row has a non-number")
            continue
        if r[1] < 0:
            errs.append(f"{day}: negative installs")
        if r[5] < 0:
            errs.append(f"{day}: negative payments")
        if r[6] < 0:
            errs.append(f"{day}: negative revenue")
        if r[5] > 0 and r[6] == 0:
            warns.append(f"{day}: payments but zero revenue (price_minor missing?)")
        if r[5] == 0 and r[6] > 0:
            warns.append(f"{day}: revenue but zero payments")
        if r[6] > REVENUE_DAY_CAP_SAR:
            warns.append(f"{day}: revenue above the sanity cap")
    return sorted(set(errs)), warns


def has_activity(block):
    """True when the block holds any non-zero number: an empty or all-zero window is not a result worth publishing over real data."""
    rows = (block or {}).get("rows") if isinstance(block, dict) else None
    return any(isinstance(r, list) and any(isinstance(x, (int, float)) and x for x in r[1:]) for r in (rows or []))


def guard(prev, new, reason=""):
    """None to publish, or a text for refusing: a block with no activity after a previous one that had some, unless a reason is given
    (the same idea as the live-ads drop guard in validate_dash.py)."""
    if has_activity(prev) and not has_activity(new) and not (reason or "").strip():
        return "the new app block has no activity but the previous one had: refused (set posthog_empty_reason in the run if this is real)"
    return None


def load(path=DEFAULT_PATH):
    try:
        with open(path, encoding="utf-8") as f:
            d = json.load(f)
        return d if isinstance(d, dict) else None
    except (OSError, ValueError):
        return None


def save(block, extra, path=DEFAULT_PATH):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump({**block, "extra": extra}, f, separators=(",", ":"))
    os.replace(tmp, path)


def now_iso():
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def attach(data, path=DEFAULT_PATH):
    """Used by build.py: puts `app` (and `app_extra`) into the dash data when the file is valid; otherwise leaves the data without them."""
    d = load(path)
    if not d or not isinstance(d.get("rows"), list) or not isinstance(d.get("synced"), str):
        return None
    errs, _ = check(d["rows"])
    if errs:
        print("::warning title=posthog::the stored app block is invalid, this dash.json has no app block")
        return None
    data["app"] = {"synced": d["synced"], "rows": d["rows"]}
    ex = d.get("extra")
    if isinstance(ex, list) and len(ex) == len(d["rows"]):
        data["app_extra"] = {"cols": EXTRA_COLS, "rows": ex}
    return data["app"]


def strip(data):
    """The app numbers are company-wide, so the per-department and creative copies must not carry them."""
    for k in ("app", "app_extra"):
        data.pop(k, None)
    return data
