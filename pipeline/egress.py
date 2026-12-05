"""Counts the bytes Supabase sends back to the pipeline (egress), per table, with no row content and no secrets.

Supabase bills egress on the response bytes. urllib neither asks for gzip nor decodes it, so every JSON page used to travel
uncompressed. `open_response` asks for gzip, decodes it, and records the bytes that really crossed the wire per table.
Each process adds its numbers to pipeline/egress.json (one file per workflow run); `step_status.py merge` copies the totals
into data-status.json, and the Worker warns in /api/v1/health when one run reads more than EGRESS_WARN_MB.
"""
import atexit, gzip, json, os, re, urllib.request

FILE = os.environ.get("EGRESS_FILE") or os.path.join(os.path.dirname(os.path.abspath(__file__)), "egress.json")
_tables = {}
_registered = False
_TABLE = re.compile(r"/rest/v1/(?:rpc/)?([A-Za-z0-9_]+)")


def table_of(path):
    m = _TABLE.search(path or "")
    return m.group(1) if m else "other"


def record(path, wire, decoded=None):
    global _registered
    t = _tables.setdefault(table_of(path), {"requests": 0, "wire": 0, "decoded": 0})
    t["requests"] += 1
    t["wire"] += int(wire)
    t["decoded"] += int(wire if decoded is None else decoded)
    if not _registered:
        _registered = True
        atexit.register(flush)


def read_body(res, path):
    """The response body, decoded when gzip, and counted (wire bytes = what Supabase bills)."""
    raw = res.read()
    body = raw
    if (res.headers.get("Content-Encoding") or "").lower() == "gzip" and raw:
        body = gzip.decompress(raw)
    record(path, len(raw), len(body))
    return body


def open_response(req, path, timeout, headers_out=None):
    """urlopen with gzip asked for. Returns (body bytes). Raises the same HTTPError as urlopen.
    headers_out (a dict) receives the response headers, lower-cased, when given."""
    req.add_header("Accept-Encoding", "gzip")
    with urllib.request.urlopen(req, timeout=timeout) as res:
        if headers_out is not None:
            headers_out.update({k.lower(): v for k, v in res.headers.items()})
        return read_body(res, path)


def snapshot():
    return {k: dict(v) for k, v in _tables.items()}


def mb(n):
    return round(n / 1_000_000, 2)


def summary(tables=None):
    tables = _tables if tables is None else tables
    wire = sum(t["wire"] for t in tables.values())
    return {"mb": mb(wire), "tables": {k: mb(v["wire"]) for k, v in sorted(tables.items(), key=lambda kv: -kv[1]["wire"])}}


def flush():
    """Adds this process's counts to the run's file and prints one line (table names and MB only)."""
    if not _tables:
        return
    run = os.environ.get("GITHUB_RUN_ID") or "local"
    try:
        with open(FILE, encoding="utf-8") as f:
            old = json.load(f)
        if old.get("run") != run:
            old = {}
    except (OSError, ValueError):
        old = {}
    tables = old.get("tables") or {}
    for k, v in _tables.items():
        t = tables.setdefault(k, {"requests": 0, "wire": 0, "decoded": 0})
        for f in ("requests", "wire", "decoded"):
            t[f] += v[f]
    try:
        with open(FILE, "w", encoding="utf-8") as f:
            json.dump({"run": run, "tables": tables}, f)
    except OSError:
        pass
    s = summary(_tables)
    print("egress: this step read " + str(s["mb"]) + " MB from Supabase (" + ", ".join(f"{k} {v}" for k, v in s["tables"].items()) + ")")
    _tables.clear()
