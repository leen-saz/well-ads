#!/usr/bin/env python3
"""فحص صحة البيانات بعد كل تحديث (يشتغل دائماً: `if: always()`، حتى لو فشلت خطوة قبله). إذا فيه مشكلة يفشل الـworkflow، وGitHub يرسل إيميل تنبيه تلقائياً.

يفشل (= إيميل) بس في 4 تشغيلات باليوم (9 الصبح، 1 الظهر، 5 العصر، 9 الليل بتوقيت الرياض) عشان ما يزعج كل ساعة.
باقي الساعات يكتب المشكلة في ملخص التشغيل بس.
- منصة فشل سحبها.
- بيانات تيك توك (روتين موج) متأخرة أكثر من 6 ساعات.
- منصة آخر يوم فيها أقدم من أمس.
- نشر موقوف بحارس نزول الإعلانات المفعّلة (ينبّه فوراً بأي ساعة).
- حملات صرفت آخر 7 أيام وما انعرف قسمها من اسمها (تحتاج تسمية صح).
"""
import json, os, sys
from datetime import date, datetime, timedelta, timezone

RIYADH = timezone(timedelta(hours=3))
ALERT_HOURS = {9, 13, 17, 21}
DASH_PATH = os.path.join("web", "public", "dash.json")   # the built site data (the workflow runs this from pipeline/)


def crm_stale(dash, now, hours=24):
    """A problem line when the newest CRM lead is older than `hours` while the ads report leads on the last two days
    (dash.json, the built site data). None when fine or when the build has no CRM block (nothing is claimed then)."""
    crm = (dash or {}).get("crm") or {}
    newest = crm.get("newest_lead_at")
    if not newest:
        return None
    try:
        age = (now - datetime.fromisoformat(str(newest).replace("Z", "+00:00"))).total_seconds() / 3600
    except ValueError:
        return None
    rows = [r for r in (dash.get("rows") or []) if isinstance(r, list) and len(r) > 5]
    days = sorted({str(r[1]) for r in rows})[-2:]
    if age >= hours and any((r[5] or 0) > 0 for r in rows if str(r[1]) in days):
        return f"الـCRM: آخر ليد وصل قبل {age / 24:.0f} يوم والإعلانات تجيب ليدز جديدة (مزامنة الليدز واقفة)"
    return None


def check(data, now):
    problems, notes = [], []
    today = now.date()
    for name, p in (data.get("platforms") or {}).items():
        if not isinstance(p, dict):
            continue
        if p.get("ok") is False:
            problems.append(f"{name}: السحب فشل — {str(p.get('error') or '')[:160]}")
        end = p.get("coverage_end")
        if end and date.fromisoformat(end[:10]) < today - timedelta(days=1):
            problems.append(f"{name}: آخر بيانات {end[:10]}")
    tt = (data.get("platforms") or {}).get("tiktok") or {}
    if tt.get("synced_at"):
        lag = (now - datetime.fromisoformat(tt["synced_at"])).total_seconds() / 3600
        if lag > 6:
            problems.append(f"tiktok: آخر مزامنة من روتين موج قبل {lag:.0f} ساعة")
    since = (today - timedelta(days=7)).isoformat()
    ads = data.get("ads") or {}
    spent = {}
    for k, d, sp, *_ in data.get("rows") or []:
        a = ads.get(k)
        if d >= since and sp and a and a.get("dept") in (None, "", "brand"):
            spent[a.get("campaign") or "?"] = spent.get(a.get("campaign") or "?", 0) + sp
    for camp, sp in sorted(spent.items(), key=lambda x: -x[1])[:10]:
        # The notes go to the public Actions log and step summary: the spend only with PIPELINE_DEBUG=1
        notes.append(f"حملة بدون قسم واضح من اسمها: {camp}" + (f" (صرف {sp:.0f} ريال آخر 7 أيام)" if os.environ.get("PIPELINE_DEBUG") == "1" else " (صرفت آخر 7 أيام)"))
    stale = crm_stale(load(DASH_PATH), now)
    if stale:
        problems.append(stale)
    return problems, notes


def load(path="data.json"):
    """The run's data file, or None when an earlier step failed before writing it (the step runs with `if: always()`)."""
    try:
        with open(path, encoding="utf-8") as f:
            data = json.load(f)
        return data if isinstance(data, dict) else None
    except (OSError, ValueError):
        return None


def blocked_publish(path="live-drop.json"):
    """Platforms whose live ads dropped by more than half, so fetch_data.py refused to publish (it writes this marker before exiting).
    Returns a problem line or None. Needs no figures, only platform names."""
    try:
        with open(path, encoding="utf-8") as f:
            d = json.load(f)
    except (OSError, ValueError):
        return None
    names = [str(n) for n in (d.get("blocked") or []) if n] if isinstance(d, dict) else []
    if not names:
        return None
    return ("النشر موقوف: الإعلانات المفعّلة نزلت أكثر من النصف في " + "، ".join(names) +
            " والداشبورد ما انحدّث. إذا النزول حقيقي شغّل refresh يدوياً مع live_drop_reason، وإذا لا راجع المنصة.")


def main():
    data = load()
    now = datetime.now(RIYADH)
    problems, notes = check(data, now) if data is not None else (["ما فيه ملف بيانات لهذا التشغيل: خطوة سابقة فشلت قبل ما تكتبه"], [])
    block = blocked_publish()
    if block:
        problems.insert(0, block)
    lines = ["## صحة البيانات", ""] + ([f"- ❌ {p}" for p in problems] or ["- ✅ كل المنصات محدّثة"]) + [""] + [f"- ⚠️ {n}" for n in notes]
    print("\n".join(lines))
    out = os.environ.get("GITHUB_STEP_SUMMARY")
    if out:
        open(out, "a", encoding="utf-8").write("\n".join(lines) + "\n")
    # A blocked publish alerts at once, in any hour (the 4-times-a-day throttle left it unseen for up to 53 hours)
    if problems and (block or now.hour in ALERT_HOURS or os.environ.get("HEALTH_ALWAYS")):
        sys.exit(1)


if __name__ == "__main__":
    main()
