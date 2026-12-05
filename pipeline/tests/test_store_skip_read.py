import json, os, sys, unittest
from unittest import mock
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import supabase_store as store


class FakeDb:
    """Stores what save_bundle writes, answers what load_bundle / matches_database read. Numbers go through JSON like jsonb does."""
    def __init__(self):
        self.t = {"ads": {}, "ad_metrics": {}, "dashboard_state": {}}
        self.calls = []

    def __call__(self, method, url, data, headers):
        path = url.split("/rest/v1/", 1)[1]
        table = path.split("?")[0]
        self.calls.append((method, table, path))
        if method == "POST":
            key = {"ads": ("ad_key",), "ad_metrics": ("ad_key", "day"), "dashboard_state": ("id",)}[table]
            for r in json.loads(data):
                self.t[table][tuple(r[k] for k in key)] = json.loads(json.dumps(r))
            return None
        if method != "GET":
            return None
        rows = list(self.t[table].values())
        if "count=exact" in (headers.get("Prefer") or ""):
            return rows[:1], {"content-range": f"0-0/{len(rows)}"}
        if "stamp:doc->>generated_at" in path:
            return [{"stamp": r["doc"].get("generated_at")} for r in rows]
        if table == "ads":
            rows.sort(key=lambda r: r["ad_key"])
        if table == "ad_metrics":
            rows.sort(key=lambda r: (r["day"], r["ad_key"]))
        rng = headers.get("Range")
        if rng:
            a, b = (int(x) for x in rng.split("-"))
            rows = rows[a:b + 1]
        return rows


def sample():
    ads = {"m1": {"platform": "meta", "name": "إعلان", "campaign": "c", "group": "g", "format": "video", "status": "نشط", "live": True, "goal": "lead", "text": "x", "link": "https://a", "preview_url": "p", "video": None},
           "s2": {"platform": "snap", "name": "ب", "status": "متوقف", "live": False}}
    rows = [["m1", "2026-11-01", 12.3456, 100.0, 5, 2.0, 1], ["m1", "2026-11-02", 0.1 + 0.2, 90, 4.0, 0, 0], ["s2", "2026-11-02", 7, 10, 1, 1.5, 0]]
    return {"generated_at": "2026-12-05T10:07", "range": {"start": "2026-11-01", "today": "2026-12-05"}, "mode": "recent", "organic": {"a": [1, 2]},
            "platforms": {"meta": {"ok": True}}, "ads": ads, "rows": rows}


class SkipRead(unittest.TestCase):
    def setUp(self):
        p = mock.patch.object(store, "credentials", return_value=("https://sb.example", "k"))
        p.start(); self.addCleanup(p.stop)
        self.db = FakeDb()
        store.save_bundle(sample(), full=True, transport=self.db)

    def test_roundtrip_equals_what_the_database_returns(self):
        # the parity guarantee: skipping the read gives the same history as reading it
        self.assertEqual(store.roundtrip(sample()), store.load_bundle(transport=self.db))

    def test_matches_when_stamp_and_counts_agree(self):
        self.assertTrue(store.matches_database(sample(), transport=self.db))

    def test_any_difference_means_read_everything(self):
        d = sample(); d["generated_at"] = "2026-12-05T11:07"
        self.assertFalse(store.matches_database(d, transport=self.db))     # file newer: the save failed last time
        d = sample(); d["rows"].append(["s2", "2026-11-03", 1, 1, 1, 1, 1])
        self.assertFalse(store.matches_database(d, transport=self.db))     # a daily row the database lacks
        d = sample(); d["ads"]["g9"] = {"platform": "google"}
        self.assertFalse(store.matches_database(d, transport=self.db))     # an ad the database lacks
        self.db.t["ads"][("old",)] = {"ad_key": "old", "doc": {}}
        self.assertFalse(store.matches_database(sample(), transport=self.db))   # an ad only the database has
        self.assertFalse(store.matches_database(None, transport=self.db))
        self.assertFalse(store.matches_database({}, transport=self.db))

    def test_an_error_is_never_a_match(self):
        def boom(*a):
            raise RuntimeError("supabase HTTP 500")
        self.assertFalse(store.matches_database(sample(), transport=boom))

    def test_the_check_reads_no_history(self):
        self.db.calls.clear()
        store.matches_database(sample(), transport=self.db)
        self.assertEqual(len(self.db.calls), 3)
        self.assertTrue(all("limit=1" in c[2] or "stamp:" in c[2] for c in self.db.calls))

    def test_load_bundle_asks_only_for_the_columns_it_uses(self):
        self.db.calls.clear()
        store.load_bundle(transport=self.db)
        paths = [c[2] for c in self.db.calls]
        self.assertTrue(all("select=*" not in p for p in paths))
        self.assertIn("select=ad_key,platform,status,live,preview_url,video,doc", paths[0])


if __name__ == "__main__":
    unittest.main()
