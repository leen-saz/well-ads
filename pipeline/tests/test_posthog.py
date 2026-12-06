import io, json, os, sys, tempfile, unittest, urllib.error
from datetime import date, datetime, timezone
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from posthog import client, fetch, merge, queries  # noqa: E402

TODAY = date(2026, 12, 6)
START = queries.window_start(TODAY)  # 92 days, today included
KEY = "phx_synthetic_test_key"


def activity(day, installs=0, signups=0, otp=0, bookings=0, checkouts=0, consults=0):
    return [day, installs, signups, otp, bookings, checkouts, consults]


class Sender:
    """Stands in for client.query: answers the activity query first, the payments query second."""
    def __init__(self, act, pay):
        self.act, self.pay, self.sql = act, pay, []

    def __call__(self, sql, key):
        self.sql.append(sql)
        return self.act if "Application Installed" in sql else self.pay


class QueryTests(unittest.TestCase):
    def test_window_is_92_riyadh_days_today_included(self):
        self.assertEqual(START, "2026-09-06")
        self.assertEqual((TODAY - date.fromisoformat(START)).days + 1, 92)

    def test_riyadh_day_boundary(self):
        # 22:30 UTC on the 5th is already the 6th in Riyadh (UTC+3)
        self.assertEqual(queries.riyadh_today(datetime(2026, 12, 5, 22, 30, tzinfo=timezone.utc)), date(2026, 12, 6))
        self.assertEqual(queries.riyadh_today(datetime(2026, 12, 5, 20, 59, tzinfo=timezone.utc)), date(2026, 12, 5))

    def test_every_query_excludes_the_test_cohort_and_uses_riyadh_days(self):
        for sql in (queries.activity_sql(START), queries.payments_sql(START)):
            self.assertIn("person_id NOT IN COHORT 143312", sql)
            self.assertIn("toTimeZone(timestamp, 'Asia/Riyadh')", sql)
            self.assertIn(f"toDateTime('{START} 00:00:00', 'Asia/Riyadh')", sql)

    def test_queries_select_aggregates_only(self):
        for sql in (queries.activity_sql(START), queries.payments_sql(START)):
            low = sql.lower()
            for forbidden in ("distinct_id", "email", "person.properties", "properties.$"):
                self.assertNotIn(forbidden, low)
            self.assertNotIn("limit", low)

    def test_activity_query_covers_the_agreed_events(self):
        sql = queries.activity_sql(START)
        for ev in ("Application Installed", "otp_verified", "yakeen_verified", "booking_started", "checkout_started", "consult_connected"):
            self.assertIn(f"'{ev}'", sql)

    def test_payments_are_deduplicated_by_identifier_then_uuid_and_sar_only_for_revenue(self):
        sql = queries.payments_sql(START)
        self.assertIn("event = 'payment_succeeded'", sql)
        self.assertIn("coalesce(nullIf(toString(properties.payment_id), ''), nullIf(toString(properties.order_id), ''), nullIf(toString(properties.transaction_id), ''), toString(uuid)) AS pay_key", sql)
        self.assertIn("GROUP BY pay_key", sql)
        self.assertIn("sumIf(minor, cur = 'SAR') / 100", sql)
        self.assertIn("price_minor", sql)

    def test_payment_id_props_override_is_validated(self):
        with mock.patch.dict(os.environ, {"POSTHOG_PAYMENT_ID_PROPS": "moyasar_id, order_id"}):
            self.assertEqual(queries.payment_id_props(), ["moyasar_id", "order_id"])
            self.assertIn("properties.moyasar_id", queries.payments_sql(START))
        with mock.patch.dict(os.environ, {"POSTHOG_PAYMENT_ID_PROPS": "a); DROP"}):
            with self.assertRaises(ValueError):
                queries.payment_id_props()

    def test_start_date_is_validated_before_it_reaches_the_sql(self):
        with self.assertRaises(ValueError):
            queries.activity_sql("2026-01-01' OR 1=1 --")


class BuildTests(unittest.TestCase):
    def test_rows_follow_the_contract_one_per_day_ascending_zero_filled(self):
        act = [activity("2026-12-05", installs=7, signups=3, otp=4, bookings=5, checkouts=2, consults=1)]
        pay = [["2026-12-05", 2, 450.5, 1]]
        rows, extra = merge.build(act, pay, START, TODAY)
        self.assertEqual(len(rows), 92)
        self.assertEqual([r[0] for r in rows], sorted(r[0] for r in rows))
        self.assertEqual(rows[0], [START, 0, 0, 0, 0, 0, 0.0])
        self.assertEqual([r for r in rows if r[0] == "2026-12-05"][0], ["2026-12-05", 7, 3, 5, 2, 2, 450.5])
        self.assertEqual(rows[-1][0], "2026-12-06")
        self.assertTrue(all(len(r) == 7 for r in rows))
        self.assertEqual([e for e in extra if e[0] == "2026-12-05"][0], ["2026-12-05", 4, 1, 1])

    def test_revenue_is_rounded_to_two_decimals_and_counts_are_ints(self):
        rows, _ = merge.build([], [["2026-12-05", 3.0, 100.456789, 0]], START, TODAY)
        r = [r for r in rows if r[0] == "2026-12-05"][0]
        self.assertEqual((r[5], r[6]), (3, 100.46))
        self.assertIsInstance(r[5], int)

    def test_null_values_from_posthog_count_as_zero(self):
        rows, _ = merge.build([["2026-12-05", None, None, None, None, None, None]], [["2026-12-05", None, None, None]], START, TODAY)
        self.assertEqual([r for r in rows if r[0] == "2026-12-05"][0][1:], [0, 0, 0, 0, 0, 0.0])


class CheckTests(unittest.TestCase):
    def test_clean_rows_pass(self):
        self.assertEqual(merge.check([["2026-12-05", 1, 1, 1, 1, 1, 10.0]]), ([], []))

    def test_negative_installs_or_payments_are_errors(self):
        errs, _ = merge.check([["2026-12-05", -1, 0, 0, 0, 0, 0.0], ["2026-12-06", 0, 0, 0, 0, -2, 0.0]])
        self.assertEqual(len(errs), 2)

    def test_payments_without_revenue_and_the_reverse_are_flagged(self):
        _, w = merge.check([["2026-12-04", 0, 0, 0, 0, 2, 0.0], ["2026-12-05", 0, 0, 0, 0, 0, 50.0]])
        self.assertEqual(len(w), 2)
        self.assertIn("2026-12-04", w[0])

    def test_revenue_above_the_cap_warns(self):
        _, w = merge.check([["2026-12-05", 0, 0, 0, 0, 1, merge.REVENUE_DAY_CAP_SAR + 1]])
        self.assertTrue(any("cap" in x for x in w))

    def test_unordered_days_and_bad_shapes_are_errors(self):
        self.assertTrue(merge.check([["2026-12-06", 0, 0, 0, 0, 0, 0.0], ["2026-12-05", 0, 0, 0, 0, 0, 0.0]])[0])
        self.assertTrue(merge.check([["2026-12-06", 0]])[0])
        self.assertTrue(merge.check([["2026-12-06", "x", 0, 0, 0, 0, 0.0]])[0])

    def test_messages_carry_no_figures(self):
        _, w = merge.check([["2026-12-04", 0, 0, 0, 0, 7, 0.0]])
        self.assertFalse(any(ch.isdigit() and ch != "2" for ch in w[0].replace("2026-12-04", "")))


class GuardTests(unittest.TestCase):
    full = {"synced": "x", "rows": [["2026-12-05", 1, 0, 0, 0, 0, 0.0]]}
    zeros = {"synced": "y", "rows": [["2026-12-05", 0, 0, 0, 0, 0, 0.0]]}

    def test_empty_after_non_empty_is_refused_without_a_reason(self):
        self.assertIsNotNone(merge.guard(self.full, self.zeros))
        self.assertIsNotNone(merge.guard(self.full, {"synced": "y", "rows": []}))

    def test_a_reason_allows_it(self):
        self.assertIsNone(merge.guard(self.full, self.zeros, "campaign stopped on purpose"))

    def test_first_run_and_normal_runs_pass(self):
        self.assertIsNone(merge.guard(None, self.zeros))
        self.assertIsNone(merge.guard(self.zeros, self.zeros))
        self.assertIsNone(merge.guard(self.full, self.full))


class RunTests(unittest.TestCase):
    def setUp(self):
        self.t = tempfile.TemporaryDirectory()
        self.path = os.path.join(self.t.name, "posthog-data", "app.json")
        self.logs = []
        self.log = self.logs.append

    def tearDown(self):
        self.t.cleanup()

    def run_(self, send, key=KEY, reason=""):
        return fetch.run(key, path=self.path, reason=reason, today=TODAY, send=send, log=self.log)

    def good(self):
        return Sender([activity("2026-12-05", installs=4, signups=2)], [["2026-12-05", 1, 120.0, 0]])

    def test_success_writes_the_block_and_attach_puts_it_in_the_dash(self):
        self.assertEqual(self.run_(self.good()), 0)
        data = {}
        self.assertIsNotNone(merge.attach(data, self.path))
        self.assertEqual(set(data["app"]), {"synced", "rows"})
        self.assertEqual(len(data["app"]["rows"]), 92)
        self.assertEqual(data["app_extra"]["cols"], merge.EXTRA_COLS)
        self.assertEqual(len(data["app_extra"]["rows"]), 92)

    def test_two_queries_only(self):
        s = self.good()
        self.run_(s)
        self.assertEqual(len(s.sql), 2)

    def test_no_file_means_no_app_block(self):
        data = {}
        self.assertIsNone(merge.attach(data, self.path))
        self.assertNotIn("app", data)

    def test_missing_key_skips_and_writes_nothing(self):
        self.assertEqual(self.run_(self.good(), key=""), 1)
        self.assertFalse(os.path.exists(self.path))

    def test_posthog_failure_keeps_the_previous_block(self):
        self.run_(self.good())
        before = open(self.path).read()

        def boom(sql, key):
            raise RuntimeError("HTTP 503")
        self.assertEqual(self.run_(boom), 1)
        self.assertEqual(open(self.path).read(), before)
        self.assertTrue(any("http_5xx" in l for l in self.logs))

    def test_empty_result_after_data_is_refused_then_allowed_with_a_reason(self):
        self.run_(self.good())
        before = open(self.path).read()
        empty = Sender([], [])
        self.assertEqual(self.run_(empty), 1)
        self.assertEqual(open(self.path).read(), before)
        self.assertEqual(self.run_(empty, reason="app paused on purpose"), 0)
        self.assertNotEqual(open(self.path).read(), before)

    def test_negative_numbers_are_not_published(self):
        self.assertEqual(self.run_(Sender([activity("2026-12-05", installs=-3)], [])), 1)
        self.assertFalse(os.path.exists(self.path))

    def test_the_key_never_reaches_the_log_or_the_file(self):
        self.run_(self.good())
        self.run_(lambda s, k: (_ for _ in ()).throw(RuntimeError("HTTP 401: " + k)))
        self.assertNotIn(KEY, "\n".join(self.logs))
        self.assertNotIn(KEY, open(self.path).read())

    def test_logs_carry_no_figures(self):
        self.run_(Sender([activity("2026-12-05", installs=4321)], [["2026-12-05", 987, 654321.0, 0]]))
        text = "\n".join(self.logs)
        for n in ("4321", "987", "654321"):
            self.assertNotIn(n, text)

    def test_attach_ignores_a_corrupt_stored_block(self):
        os.makedirs(os.path.dirname(self.path))
        json.dump({"synced": "x", "rows": [["2026-12-05", -1, 0, 0, 0, 0, 0.0]]}, open(self.path, "w"))
        data = {}
        self.assertIsNone(merge.attach(data, self.path))
        self.assertNotIn("app", data)

    def test_strip_removes_the_company_wide_block_from_scoped_copies(self):
        self.assertEqual(merge.strip({"app": 1, "app_extra": 2, "ads": {}}), {"ads": {}})


class FakeResponse(io.BytesIO):
    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False


class ClientTests(unittest.TestCase):
    def test_posts_the_query_with_bearer_header_to_the_project_endpoint(self):
        seen = {}

        def fake_open(req, timeout):
            seen.update(url=req.full_url, auth=req.get_header("Authorization"), body=json.loads(req.data), timeout=timeout, method=req.get_method())
            return FakeResponse(json.dumps({"results": [["a", 1]]}).encode())
        with mock.patch("urllib.request.urlopen", fake_open):
            self.assertEqual(client.query("SELECT 1", KEY), [["a", 1]])
        self.assertEqual(seen["url"], "https://eu.posthog.com/api/projects/191204/query/")
        self.assertEqual(seen["auth"], "Bearer " + KEY)
        self.assertEqual(seen["body"]["query"], {"kind": "HogQLQuery", "query": "SELECT 1"})
        self.assertEqual(seen["method"], "POST")
        self.assertLessEqual(seen["timeout"], 60)

    def test_retries_5xx_then_succeeds_and_does_not_retry_4xx(self):
        calls = []

        def flaky(url, body, key, timeout):
            calls.append(1)
            if len(calls) < 3:
                raise RuntimeError("HTTP 503")
            return {"results": []}
        self.assertEqual(client.query("q", KEY, post=flaky, sleep=lambda s: None), [])
        self.assertEqual(len(calls), 3)
        calls.clear()

        def denied(url, body, key, timeout):
            calls.append(1)
            raise RuntimeError("HTTP 403")
        with self.assertRaises(RuntimeError):
            client.query("q", KEY, post=denied, sleep=lambda s: None)
        self.assertEqual(len(calls), 1)

    def test_http_error_text_does_not_echo_the_response(self):
        def fake_open(req, timeout):
            raise urllib.error.HTTPError(req.full_url, 400, "bad", {}, io.BytesIO(b"SELECT secret FROM x " + KEY.encode()))
        with mock.patch("urllib.request.urlopen", fake_open):
            with self.assertRaises(RuntimeError) as cm:
                client.query("q", KEY)
        self.assertEqual(str(cm.exception), "HTTP 400")

    def test_no_key_and_plain_http_are_refused(self):
        with self.assertRaises(RuntimeError):
            client.query("q", "")
        with self.assertRaises(RuntimeError):
            client.query("q", KEY, host="http://eu.posthog.com")

    def test_answer_without_results_is_an_error(self):
        with self.assertRaises(RuntimeError):
            client.query("q", KEY, post=lambda *a: {"error": "x"})


if __name__ == "__main__":
    unittest.main()
