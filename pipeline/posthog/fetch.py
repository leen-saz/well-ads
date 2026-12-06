#!/usr/bin/env python3
"""Hourly PostHog (project «Well App») pull for the overview's app numbers. Read-only, two small HogQL queries, 92 days by Riyadh day.

Run as `python step_status.py run posthog -- python -m posthog.fetch` from pipeline/. Writes pipeline/posthog-data/app.json (restored from and
saved to the Actions cache with the other data files). On any failure the previous file stays and the exit code is 1, which only marks the
step failed in data-status.json: the refresh itself never stops. POSTHOG_API_KEY comes from the production environment secret; it is never printed.
Env: POSTHOG_EMPTY_REASON (non-empty lets an all-zero window replace a non-empty one), POSTHOG_HOST / POSTHOG_PROJECT_ID (tests and staging only).
"""
import os, sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from common import error_code  # noqa: E402
from posthog import client, merge, queries  # noqa: E402


def run(key, path=merge.DEFAULT_PATH, reason="", today=None, send=client.query, log=print):
    """Returns 0 when the file was written (or kept on purpose), 1 when nothing new was published."""
    if not key:
        log("::warning title=posthog::POSTHOG_API_KEY is not set: the PostHog step is skipped, the previous app block stays")
        return 1
    today = today or queries.riyadh_today()
    start = queries.window_start(today)
    try:
        activity = send(queries.activity_sql(start), key)
        payments = send(queries.payments_sql(start), key)
    except Exception as ex:  # noqa: BLE001 - nothing the upstream says is printed, only a short code
        log(f"::warning title=posthog::PostHog pull failed ({error_code(ex) if isinstance(ex, RuntimeError) else type(ex).__name__}): the previous app block stays")
        return 1
    rows, extra = merge.build(activity, payments, start, today)
    errs, warns = merge.check(rows)
    for w in warns:
        log(f"::warning title=posthog::{w}")
    if errs:
        log("::warning title=posthog::the pulled app block failed validation (" + "; ".join(errs) + "): the previous one stays")
        return 1
    block = {"synced": merge.now_iso(), "rows": rows}
    refusal = merge.guard(merge.load(path), block, reason)
    if refusal:
        log("::warning title=posthog::" + refusal)
        return 1
    merge.save(block, extra, path)
    log(f"posthog: app block written, {len(rows)} days from {start}")
    return 0


def main():
    reason = os.environ.get("POSTHOG_EMPTY_REASON", "")
    if os.environ.get("POSTHOG_HOST") or os.environ.get("POSTHOG_PROJECT_ID"):
        host = os.environ.get("POSTHOG_HOST") or client.HOST
        project = int(os.environ.get("POSTHOG_PROJECT_ID") or client.PROJECT_ID)
        send = lambda q, k: client.query(q, k, host=host, project=project)  # noqa: E731
    else:
        send = client.query
    return run(os.environ.get("POSTHOG_API_KEY", ""), reason=reason, send=send)


if __name__ == "__main__":
    sys.exit(main())
