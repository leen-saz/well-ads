"""PostHog HogQL query client (read-only). One POST per query to /api/projects/<id>/query/ with a Bearer key.

Hard timeout per request, retries with backoff for 429 / 5xx / network (common.retry_call, with its own small budget so a sick
PostHog can never eat the job). The key is read from the environment by the caller and sent in one header: it is never printed,
and error messages carry the status code only, never the response text (which can echo the query).
"""
import json, os, socket, sys, urllib.error, urllib.request

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from common import RetryBudget, retry_call  # noqa: E402

HOST = "https://eu.posthog.com"
PROJECT_ID = 191204          # «Well App»
TIMEOUT_S = 45               # hard cap for one request
TRIES = 4
RETRY_BUDGET_S = 90          # total seconds this step may sleep between retries


def _post(url, body, key, timeout):
    req = urllib.request.Request(url, data=json.dumps(body).encode(), method="POST",
                                 headers={"Authorization": "Bearer " + key, "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return json.load(r)
    except urllib.error.HTTPError as ex:
        raise RuntimeError(f"HTTP {ex.code}") from None
    except (urllib.error.URLError, socket.timeout, TimeoutError, ConnectionError, ValueError) as ex:
        # ValueError: a body that is not JSON. Network and parse trouble share the transient "HTTP 0" prefix.
        raise RuntimeError(f"HTTP 0: network {type(ex).__name__}") from None


def query(hogql, key, host=HOST, project=PROJECT_ID, timeout=TIMEOUT_S, post=_post, sleep=None, name="well-ads app analytics"):
    """Runs one HogQL query, returns its result rows (list of lists)."""
    if not key:
        raise RuntimeError("POSTHOG_API_KEY is not set")
    if not str(host).startswith("https://"):
        raise RuntimeError("PostHog host must be https")
    url = f"{host.rstrip('/')}/api/projects/{int(project)}/query/"
    body = {"name": name, "query": {"kind": "HogQLQuery", "query": hogql}}
    kw = {"budget": RetryBudget(RETRY_BUDGET_S), "tries": TRIES}
    if sleep:
        kw["sleep"] = sleep
    res = retry_call(post, url, body, key, timeout, **kw)
    rows = res.get("results") if isinstance(res, dict) else None
    if not isinstance(rows, list):
        raise RuntimeError("PostHog answer has no results")
    return rows
