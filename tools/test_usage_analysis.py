import datetime, os, sys, unittest
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "mac"))
import usage_analysis as ua

TZ = datetime.timezone(datetime.timedelta(hours=8))
at = lambda d, h=12: datetime.datetime(2026, 12, d, h, tzinfo=TZ)


class T(unittest.TestCase):
    def test_rewrite(self):
        m5, h1 = ua.cache_ttl(9000, 0), ua.cache_ttl(1000, 9000)
        self.assertEqual((m5, h1, ua.cache_ttl(9000, 1000)), (300, 3600, 300))
        # (idle seconds, lifetime, cache read, context)
        for case in ((301, m5, 0, 80_000), (3601, h1, 20_000, 80_000), (301, m5, 39_999, 80_000)):
            self.assertTrue(ua.is_rewrite(*case), case)
        for case in ((300, m5, 0, 80_000), (3600, h1, 0, 80_000), (301, h1, 0, 80_000),
                     (None, m5, 0, 80_000)):  # the first request of a transcript
            self.assertFalse(ua.is_rewrite(*case), case)
        # A long pause after which the cache was still there (a big new prompt, not a rewrite).
        self.assertFalse(ua.is_rewrite(9000, m5, 40_000, 80_000))

    def test_context(self):
        self.assertEqual(ua.context_tokens({"input_tokens": 5, "cache_creation_input_tokens": 20,
                                            "cache_read_input_tokens": 300, "output_tokens": 9000}), 325)
        self.assertEqual(ua.context_tokens(None), 0)

    def test_cache_health(self):
        days = ["2026-12-%02d" % i for i in range(16, 23)]
        rows = {("2026-12-15", "worker"): [1000.0, 1000.0, 9, 0, 100],  # before the window
                ("2026-12-16", ua.MAIN): [100.0, 1.0, 1, 90, 100],
                ("2026-12-22", ua.MAIN): [100.0, 0.0, 0, 95, 100],
                ("2026-12-22", "worker"): [50.0, 5.0, 2, 60, 100],
                ("2026-12-22", "helper"): [5.0, 0.0, 0, 100, 100],
                ("2026-12-22", "tiny"): [4.99, 4.0, 1, 0, 100]}
        h = ua.cache_health(rows, days)
        self.assertEqual((h["cost"], h["rewrite_usd"], h["rewrite_n"]), (259.99, 10.0, 4))
        self.assertEqual((h["hit"], h["per100"]), (69.0, 3.85))
        self.assertEqual(h["main"], [ua.MAIN, 0.5, 200.0])
        self.assertEqual(h["types"], [["worker", 10.0, 50.0], ["helper", 0.0, 5.0], ["tiny", None, 4.99]])
        self.assertEqual([x[0] for x in h["daily"]], days)
        self.assertEqual(h["daily"][0], ["2026-12-16", 90.0, 1.0])
        self.assertEqual(h["daily"][1], ["2026-12-17", None, None])
        self.assertEqual(len(ua.cache_health(rows, days, top=2)["types"]), 2)
        self.assertEqual(ua.cache_health({}, days)["hit"], None)

    def test_archived_sessions_are_not_listed(self):
        rows = [("old", 900), ("a", 50), ("b", 40), ("c", 30)]  # the archived one is the longest
        out = ua.listed(rows, {"old"}, lambda r: r[0], 2)
        self.assertEqual([r[0] for r in out], ["a", "b"])
        self.assertEqual(sum(r[1] for r in rows), 1020)  # totals still include it

    def test_cycles(self):
        hourly = {at(10, 3): [1.0, 10], at(11, 3): [2.0, 20], at(11, 4): [4.0, 40], at(18, 4): [8.0, 80]}
        got = ua.weekly_cycles(hourly, at(25, 4).isoformat(), at(3, 0), at(22))
        self.assertEqual([(c[1], c[2], c[3]) for c in got], [(3.0, 30, False), (4.0, 40, False), (8.0, 80, True)])
        self.assertEqual(ua.weekly_cycles(hourly, None, at(1), at(22)), [])

    def test_reset_times(self):
        def read(text, now):
            got = ua.parse_reset(text, datetime.datetime(*now).astimezone())
            return got and got[:16]
        dec = (2026, 12, 25, 8, 30)
        self.assertEqual(read("Jan 1, 2027 at 4am", dec), "2027-01-01T04:00")  # the year is printed across New Year
        self.assertEqual(read("Jan 2, 2027 at 3:30pm", dec), "2027-01-02T15:30")
        self.assertEqual(read("Jan 1 at 4am", dec), "2027-01-01T04:00")
        self.assertEqual(read("Dec 28 at 4am", dec), "2026-12-28T04:00")
        self.assertEqual(read("3:20pm", dec), "2026-12-25T15:20")
        self.assertEqual(read("7am", dec), "2026-12-26T07:00")
        self.assertIsNone(read("next Friday", dec))

    def test_subscription(self):
        max20 = {"organizationType": "claude_max", "organizationRateLimitTier": "default_claude_max_20x", "emailAddress": "a@b.c"}
        self.assertEqual(ua.subscription(max20), {"name": "Ultra", "usd": 200})
        self.assertEqual(ua.subscription({"organizationRateLimitTier": "default_claude_max_5x"}), {"name": "Max", "usd": 100})
        self.assertEqual(ua.subscription({"organizationType": "claude_pro"}), {"name": "Pro", "usd": 20})
        self.assertIsNone(ua.subscription({"organizationType": "claude_team"}))
        self.assertIsNone(ua.subscription(None))


if __name__ == "__main__":
    unittest.main()
