import datetime, os, sys, unittest
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "mac"))
import usage_analysis as ua

TZ = datetime.timezone(datetime.timedelta(hours=8))
at = lambda d, h=12: datetime.datetime(2026, 12, d, h, tzinfo=TZ)


class T(unittest.TestCase):
    def test_rewrite(self):
        self.assertTrue(ua.is_rewrite(360, 400_000, True))
        for case in ((299, 400_000, True), (360, 99_999, True), (360, 400_000, False), (None, 400_000, True)):
            self.assertFalse(ua.is_rewrite(*case), case)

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


if __name__ == "__main__":
    unittest.main()
