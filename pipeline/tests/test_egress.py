import gzip, http.server, json, os, sys, tempfile, threading, unittest
from unittest import mock
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import egress
import step_status
import supabase_store as store


class Handler(http.server.BaseHTTPRequestHandler):
    seen = []

    def do_GET(self):
        Handler.seen.append(self.headers.get("Accept-Encoding"))
        body = json.dumps([{"lead_id": f"l{i}", "status": "paid", "note": "x" * 40} for i in range(500)]).encode()
        if "gzip" in (self.headers.get("Accept-Encoding") or ""):
            body = gzip.compress(body)
            self.send_response(200); self.send_header("Content-Encoding", "gzip")
        else:
            self.send_response(200)
        self.send_header("Content-Type", "application/json"); self.send_header("Content-Length", str(len(body)))
        self.end_headers(); self.wfile.write(body)

    def log_message(self, *a):
        pass


class Egress(unittest.TestCase):
    def setUp(self):
        egress._tables.clear()
        self.srv = http.server.HTTPServer(("127.0.0.1", 0), Handler)
        threading.Thread(target=self.srv.serve_forever, daemon=True).start()
        self.addCleanup(self.srv.shutdown)
        p = mock.patch.object(store, "credentials", return_value=(f"http://127.0.0.1:{self.srv.server_port}", "k"))
        p.start(); self.addCleanup(p.stop)

    def test_request_asks_for_gzip_decodes_and_counts_wire_bytes(self):
        rows = store._request("GET", "/rest/v1/crm_leads?select=lead_id")
        self.assertEqual(len(rows), 500)
        self.assertEqual(rows[3]["lead_id"], "l3")           # same rows as the uncompressed answer
        self.assertIn("gzip", Handler.seen[-1])
        t = egress._tables["crm_leads"]
        self.assertEqual(t["requests"], 1)
        self.assertLess(t["wire"] * 5, t["decoded"])         # the wire carried far fewer bytes than the JSON

    def test_table_names(self):
        self.assertEqual(egress.table_of("/rest/v1/ad_metrics?select=*&order=day.asc"), "ad_metrics")
        self.assertEqual(egress.table_of("/rest/v1/rpc/connector_env"), "connector_env")
        self.assertEqual(egress.table_of("/auth/v1/x"), "other")

    def test_flush_adds_up_within_a_run_and_resets_for_a_new_run(self):
        with tempfile.TemporaryDirectory() as d, mock.patch.object(egress, "FILE", os.path.join(d, "e.json")), \
                mock.patch.dict(os.environ, {"GITHUB_RUN_ID": "1"}):
            egress.record("/rest/v1/ads", 1_000_000); egress.flush()
            egress.record("/rest/v1/ads", 500_000); egress.record("/rest/v1/crm_leads", 2_000_000); egress.flush()
            got = step_status.egress_of(egress.FILE)
            self.assertEqual(got["mb"], 3.5)
            self.assertEqual(got["tables"], {"crm_leads": 2.0, "ads": 1.5})
            with mock.patch.dict(os.environ, {"GITHUB_RUN_ID": "2"}):
                egress.record("/rest/v1/ads", 100_000); egress.flush()
            self.assertEqual(step_status.egress_of(egress.FILE)["mb"], 0.1)

    def test_merge_writes_egress_without_content(self):
        with tempfile.TemporaryDirectory() as d:
            f = os.path.join(d, "e.json")
            json.dump({"run": "1", "tables": {"ads": {"requests": 2, "wire": 4_000_000, "decoded": 9_000_000}}}, open(f, "w"))
            out = os.path.join(d, "o.json")
            step_status.merge(os.path.join(d, "none.json"), "", os.path.join(d, "none2.json"), out, f)
            self.assertEqual(json.load(open(out))["egress"]["tables"], {"ads": 4.0})
            step_status.merge(os.path.join(d, "none.json"), "", os.path.join(d, "none2.json"), out, None)
            self.assertNotIn("egress", json.load(open(out)))


if __name__ == "__main__":
    unittest.main()
