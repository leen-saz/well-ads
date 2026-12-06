"""HogQL for the app block: two small queries, each returns one row per Riyadh day. Aggregates only: no person, distinct id or email is selected.

Test and internal people are excluded with `person_id NOT IN COHORT <id>` (HogQL grammar: `NOT? IN COHORT`, right side a cohort id or name).
Days are Asia/Riyadh: `toDate(toTimeZone(timestamp, 'Asia/Riyadh'))`, and the window starts at Riyadh midnight.

Counting rules (also in docs/runbook.md):
- installs      = events `Application Installed`
- signups       = distinct persons with `yakeen_verified` that day (a completed sign-up); `otp_verified` distinct persons is kept apart
- bookings / checkouts started = distinct persons with `booking_started` / `checkout_started` (a funnel step reached, not retries)
- consults      = events `consult_connected` (kept apart)
- payments      = distinct payments: `payment_succeeded` events grouped by the first payment/order identifier property the event carries
                  (PAYMENT_ID_PROPS, in order), and by the event's own uuid when it carries none; revenue = price_minor / 100 for those in SAR.
                  Payments in another currency are counted apart (`other_currency`), never added to SAR revenue.
"""
import os, re
from datetime import datetime, timedelta, timezone

TZ = "Asia/Riyadh"
RIYADH = timezone(timedelta(hours=3))   # no daylight saving
COHORT_ID = 143312                      # test + internal people
WINDOW_DAYS = 92
_IDENT = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")


def payment_id_props():
    """Event properties that identify one payment, first non-empty wins. POSTHOG_PAYMENT_ID_PROPS (comma list) overrides; names are validated."""
    raw = os.environ.get("POSTHOG_PAYMENT_ID_PROPS") or "payment_id,order_id,transaction_id"
    names = [n.strip() for n in raw.split(",") if n.strip()]
    if not names or not all(_IDENT.match(n) for n in names):
        raise ValueError("POSTHOG_PAYMENT_ID_PROPS must be a comma list of property names")
    return names


def riyadh_today(now=None):
    return (now or datetime.now(timezone.utc)).astimezone(RIYADH).date()


def window_start(today, days=WINDOW_DAYS):
    """First Riyadh day of the window (today included, `days` days in all), as YYYY-MM-DD."""
    return (today - timedelta(days=days - 1)).isoformat()


def _since(start):
    datetime.strptime(start, "%Y-%m-%d")  # never put anything but a date into the SQL
    return f"timestamp >= toDateTime('{start} 00:00:00', '{TZ}')"


def activity_sql(start):
    """Installs, sign-ups, funnel starts, consults per day. Columns: day, installs, signups, otp, bookings, checkouts, consults."""
    return f"""SELECT toString(toDate(toTimeZone(timestamp, '{TZ}'))) AS day,
  countIf(event = 'Application Installed') AS installs,
  uniqIf(person_id, event = 'yakeen_verified') AS signups,
  uniqIf(person_id, event = 'otp_verified') AS otp,
  uniqIf(person_id, event = 'booking_started') AS bookings,
  uniqIf(person_id, event = 'checkout_started') AS checkouts,
  countIf(event = 'consult_connected') AS consults
FROM events
WHERE event IN ('Application Installed', 'yakeen_verified', 'otp_verified', 'booking_started', 'checkout_started', 'consult_connected')
  AND {_since(start)}
  AND person_id NOT IN COHORT {COHORT_ID}
GROUP BY day
ORDER BY day"""


def payments_sql(start, id_props=None):
    """Distinct payments and SAR revenue per day. Columns: day, payments, revenue_sar, other_currency."""
    props = id_props or payment_id_props()
    key = ", ".join(f"nullIf(toString(properties.{p}), '')" for p in props)
    return f"""SELECT day, countIf(cur = 'SAR') AS payments, sumIf(minor, cur = 'SAR') / 100 AS revenue_sar, countIf(cur != 'SAR') AS other_currency
FROM (
  SELECT min(toDate(toTimeZone(timestamp, '{TZ}'))) AS day,
    coalesce({key}, toString(uuid)) AS pay_key,
    max(coalesce(upper(toString(properties.currency)), '')) AS cur,
    max(toFloat(properties.price_minor)) AS minor
  FROM events
  WHERE event = 'payment_succeeded'
    AND {_since(start)}
    AND person_id NOT IN COHORT {COHORT_ID}
  GROUP BY pay_key
)
GROUP BY day
ORDER BY day"""
