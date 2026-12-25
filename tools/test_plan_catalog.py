#!/usr/bin/env python3
"""Tests for the plan-list parsers, their cache and the Codex plan reader (no network). Run: python3 tools/test_plan_catalog.py"""
import datetime, json, os, sys, tempfile, unittest
from unittest import mock
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "mac"))
import codex_usage as cu
import usage_analysis as ua

NOW = datetime.datetime(2026, 12, 25, 12, 0, tzinfo=datetime.timezone.utc)


def card(name, price, mult=None):
    extra = "<li>%dx Pro usage</li>" % mult if mult else ""
    return "<h3>%s</h3><p>For work</p><b>%s</b><p>Per month</p>%s" % (name, price, extra)


CLAUDE = ("<script>var x = '$999';</script><h3>Pro</h3><p>For everyday work</p><b>$17</b><p>annual (<b>$200</b> up front).</p>"
          "<b>$20</b><p>if billed monthly.</p>" + card("Max", "$100", 5) + card("Ultra", "$200", 10)
          + "<h3>Team</h3><p>Pro</p><b>$25</b>")
CODEX = '''<PricingCard name="Plus" price="$20">
</PricingCard>
<PricingCard name="Pro" priceEyebrow="From" price="$100">
- Plans at $100, $200, or $500 USD per month
</PricingCard>
<PricingCard name="Business" price="$26">
</PricingCard>'''
AG = ("<p>For individuals</p><b>$0/month</b><h3>Google AI Pro</h3><b>$19.99</b><span>/month</span>"
      "<h3>Google AI Ultra</h3><span>From</span><b>$99.99</b><span>/month</span><p>Starting at $20 USD</p>")


class Parsers(unittest.TestCase):
    def test_good_pages(self):
        self.assertEqual(ua.parse_claude_plans(CLAUDE), ua.PLAN_BUILTIN["claude"])
        self.assertEqual(ua.parse_codex_plans(CODEX), ua.PLAN_BUILTIN["codex"])
        self.assertEqual(ua.parse_antigravity_plans(AG), ua.PLAN_BUILTIN["antigravity"])

    def test_new_prices_are_read(self):
        self.assertEqual(ua.parse_claude_plans(CLAUDE.replace("$100", "$110"))["plans"][1]["usd"], 110)
        self.assertEqual(ua.parse_codex_plans(CODEX.replace("$500", "$600"))["pro"], [100, 200, 600])
        self.assertEqual(ua.parse_antigravity_plans(AG.replace("$19.99", "$24.99"))["pro"], 24.99)

    def test_broken_pages_are_rejected(self):
        for parse in ua.PLAN_PARSERS.values():
            self.assertIsNone(parse("<html><body>Please enable JavaScript. $20</body></html>"))
        self.assertIsNone(ua.parse_claude_plans(CLAUDE.replace(card("Ultra", "$200", 10), "")))  # a plan is missing
        self.assertIsNone(ua.parse_claude_plans(CLAUDE.replace("5x Pro usage", "more usage")))  # Ultra's 10x is not Max's
        self.assertIsNone(ua.parse_claude_plans(CLAUDE.replace("$200</b><p>Per", "$90</b><p>Per")))  # not ascending
        self.assertIsNone(ua.parse_codex_plans(CODEX.replace("- Plans at $100, $200, or $500 USD per month", "")))
        self.assertIsNone(ua.parse_codex_plans(CODEX.replace('price="$20"', 'price="$0"')))
        self.assertIsNone(ua.parse_antigravity_plans(AG.replace("Google AI Ultra", "Ultra")))


class Cache(unittest.TestCase):
    def load(self, now, page, directory):
        response = mock.MagicMock()
        response.__enter__.return_value.read.return_value = page.encode()
        with mock.patch("urllib.request.urlopen", return_value=response) as opened:
            return ua.load_plan_catalog("codex", now, cache_dir=directory), opened.call_count

    def test_builtin_then_last_good(self):
        hours = lambda n: NOW + datetime.timedelta(hours=n)
        with tempfile.TemporaryDirectory() as d:
            got, calls = self.load(NOW, "broken", d)
            self.assertEqual((got["fetched"], got["plus"], calls), (None, 20, 1))
            self.assertEqual(self.load(hours(0.5), CODEX, d)[1], 0)  # not again within the hour
            got, calls = self.load(hours(2), CODEX.replace('"$20"', '"$22"'), d)
            self.assertEqual((got["plus"], calls), (22, 1))
            self.assertEqual(self.load(hours(3), CODEX, d)[1], 0)  # not again within the day
            got, calls = self.load(hours(30), "broken", d)
            self.assertEqual((got["plus"], got["fetched"], calls), (22, hours(2).isoformat(timespec="seconds"), 1))


class CodexPlan(unittest.TestCase):
    def line(self, at, kind):
        return json.dumps({"timestamp": at, "type": "event_msg", "payload": {"type": "token_count", "rate_limits": {
            "limit_id": "codex", "plan_type": kind, "account": "SECRET"}}}, separators=(",", ":")) + "\n"

    def read(self, *files):
        with tempfile.TemporaryDirectory() as d:
            for i, text in enumerate(files):
                with open(os.path.join(d, "rollout-%d.jsonl" % i), "w") as f:
                    f.write(text)
            return cu.subscribed_plan(ua.PLAN_BUILTIN["codex"], root=d)

    def test_newest_record_wins(self):
        old, new = "2026-12-01T00:00:00Z", "2026-12-24T00:00:00Z"
        self.assertEqual(self.read(self.line(new, "prolite"), self.line(old, "plus")), {"name": "Pro", "usd": 100})
        self.assertEqual(self.read(self.line(old, "prolite") + self.line(new, "plus")), {"name": "Plus", "usd": 20})
        self.assertEqual(self.read(self.line(new, "pro")), {"name": "Pro", "usd": None})

    def test_no_plan(self):
        self.assertIsNone(self.read(self.line("2026-12-24T00:00:00Z", None), "not json\n"))
        self.assertIsNone(self.read(self.line("2026-12-24T00:00:00Z", "mystery")))


if __name__ == "__main__":
    unittest.main()
