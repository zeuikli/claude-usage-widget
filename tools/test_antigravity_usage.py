#!/usr/bin/env python3
"""Unit tests for mac/antigravity_usage.py."""
import datetime
import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "mac"))
import antigravity_usage as ag  # noqa: E402


class TestAntigravityUsage(unittest.TestCase):
    def test_parse_and_collect(self):
        lines = [
            {"type": "USER_INPUT", "created_at": "2026-12-21T01:00:00Z"},
            {
                "type": "PLANNER_RESPONSE",
                "created_at": "2026-12-21T01:00:01Z",
                "model": "gemini-helium-medium",
                "input_tokens": 1000,
                "cache_read_tokens": 5000,
                "output_tokens": 1200,
            },
            {"type": "GENERIC", "created_at": "2026-12-21T01:00:05Z"},  # dt=4s -> 300 tok/s
            {
                "type": "PLANNER_RESPONSE",
                "created_at": "2026-12-21T01:00:10Z",
                "model": "gemini-helium-medium",
                "input_tokens": 500,
                "cache_read_tokens": 6000,
                "output_tokens": 300,
            },
            {"type": "GENERIC", "created_at": "2026-12-21T01:00:13Z"},  # dt=3s -> 100 tok/s
            {
                "type": "PLANNER_RESPONSE",
                "created_at": "2026-12-21T01:00:20Z",
                "model": "gemini-helium-medium",
                "input_tokens": 100,
                "cache_read_tokens": 6000,
                "output_tokens": 500,
            },
            {"type": "GENERIC", "created_at": "2026-12-21T01:10:00Z"},  # dt=580s -> filtered out (>300s)
        ]
        with tempfile.TemporaryDirectory() as tmp:
            log_dir = Path(tmp) / "conv-1" / ".system_generated" / "logs"
            log_dir.mkdir(parents=True)
            (log_dir / "transcript.jsonl").write_text(
                "\n".join(json.dumps(x) for x in lines) + "\n", encoding="utf-8"
            )
            now = datetime.datetime(2026, 12, 21, 10, 0, 0, tzinfo=datetime.timezone(datetime.timedelta(hours=8)))
            data = ag.collect(now=now, brain_dir=Path(tmp))
            self.assertIsNotNone(data)
            self.assertEqual(data["conversations"], 1)
            self.assertEqual(data["turns"], 3)
            self.assertEqual(data["output"], 2000)
            m = data["models"][0]
            self.assertEqual(m["model"], "gemini-helium-medium")
            self.assertEqual(m["speed"]["n"], 2)
            # weighted = (1200+300)/(4+3) = 1500/7 = 214.3
            self.assertAlmostEqual(m["speed"]["weighted"], 214.3, places=1)
            # p50 of [300, 100] = 200.0
            self.assertAlmostEqual(m["speed"]["p50"], 200.0, places=1)
            # long (>=1000 tok, >=2s): only the first turn (1200/4 = 300.0)
            self.assertEqual(m["speed"]["long_n"], 1)
            self.assertAlmostEqual(m["speed"]["long_weighted"], 300.0, places=1)

    def test_cost(self):
        self.assertAlmostEqual(ag.turn_cost("gemini-4-neon-medium", 1_000_000, 1_000_000, 1_000_000), 18.15)
        self.assertAlmostEqual(ag.turn_cost("gemini-4-hydrogen-tiered-high", 2_000_000, 0, 0), 3.0)
        self.assertIsNone(ag.turn_cost("gemini-9-unknown-high", 1, 1, 1))

    def test_missing_dir(self):
        self.assertIsNone(ag.collect(brain_dir=Path("/nonexistent/antigravity/brain")))


if __name__ == "__main__":
    unittest.main()
