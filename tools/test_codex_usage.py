#!/usr/bin/env python3
"""Tests for mac/codex_usage.py with synthetic Codex session files. Run: /opt/homebrew/bin/python3 tools/test_codex_usage.py"""
import datetime, json, os, sys, tempfile, time, unittest
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "mac"))
import codex_usage as cu

os.environ["USAGE_WIDGET_CODEX_LIVE"] = "0"  # never ask the real Codex server from a test

NOW = datetime.datetime.now().astimezone()
T0 = (NOW - datetime.timedelta(hours=1)).astimezone(datetime.timezone.utc)


def ts(sec):
    return (T0 + datetime.timedelta(seconds=sec)).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def ev(sec, typ, payload):
    return json.dumps({"timestamp": ts(sec), "type": typ, "payload": payload}, separators=(",", ":"))


def usage(i, c, o, r):
    return {"usage": {"input_tokens": i, "cached_input_tokens": c, "cache_write_input_tokens": 0, "output_tokens": o,
                      "reasoning_output_tokens": r, "total_tokens": i + o}}


def good_lines():
    return [
        ev(0, "event_msg", {"type": "task_started"}),
        ev(0.1, "turn_context", {"model": "gpt-6.1-terra", "cwd": "/secret/project"}),
        ev(0.2, "response_item", {"type": "message", "id": "m1", "role": "user", "content": [{"type": "input_text", "text": "SECRET PROMPT"}]}),
        ev(10.2, "token_usage_record", usage(100000, 60000, 500, 100)),          # 10 s, 500 out -> 50 tok/s
        ev(11, "response_item", {"type": "custom_tool_call_output", "output": "x"}),
        ev(15, "token_usage_record", usage(120000, 100000, 300, 0)),            # 4 s, 300 out -> 75 tok/s
        ev(15.1, "event_msg", {"type": "token_count", "rate_limits": {"limit_id": "codex",
            "primary": {"used_percent": 12.5, "window_minutes": 300, "resets_at": int(T0.timestamp()) + 7200},
            "secondary": {"used_percent": 3.0, "window_minutes": 10080, "resets_at": int(T0.timestamp()) + 86400}}}),
        ev(16, "response_item", {"type": "function_call_output", "output": "y"}),
        ev(21, "token_usage_record", usage(1000, 0, 50, 0)),                    # 5 s but only 50 out: counted, no speed
        ev(22, "response_item", {"type": "custom_tool_call_output", "output": "z"}),
        ev(23, "turn_context", {"model": "gpt-unlisted-9"}),
        ev(30, "token_usage_record", usage(300000, 0, 200, 0)),                 # unpriced model
    ]


def bad_lines():
    return ['not json at all', '{"timestamp":"2026-', ev(1, "token_usage_record", {"nope": 1}),
            ev(2, "token_usage_record", {"usage": {"input_tokens": "x"}}),
            ev(3, "event_msg", {"type": "token_count", "rate_limits": "oops"}), '', '[]']


PRICES = {"gpt-6.1-terra": {"in": 1.0, "out": 5.0, "cached": 0.05, "w30": 1.25,
                            "long": {"in": 2.0, "out": 7.5, "cached": 0.1, "w30": 2.5}}}
TABLE = """### Standard pricing data

| Model | Short context input | Short context output | Short context cached input | Short context 30m write | Short context 12h write | Long context input | Long context output | Long context cached input | Long context 30m write | Long context 12h write |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| gpt-6.1-terra | $1.00 | $5.00 | $0.05 | $1.25 | $2.50 | $2.00 | $7.50 | $0.10 | $2.50 | $5.00 |
| gpt-5.5 (<272K context length) | $5.00 | $30.00 | $0.50 | - | - | $10.00 | $45.00 | $1.00 | - | - |
| gpt-5.5-pro (<272K context length) | $30.00 | $180.00 | - | - | - | $60.00 | $270.00 | - | - | - |

| Model | Input | Output | Cached input |
| --- | --- | --- | --- |
| gpt-5.4-mini | $0.75 | $4.50 | $0.075 |

### Batch pricing data
| gpt-6.1-terra | $0.50 | $2.50 | $0.025 | $0.625 | $1.25 | $1.00 | $3.75 | $0.05 | $1.25 | $2.50 |
Short context: ≤272K input tokens. Long context: >272K input tokens.
"""


FAKE_SERVER = r"""#!/usr/bin/env python3
import json, sys, time
mode = %r
for line in sys.stdin:
    o = json.loads(line)
    if mode == "hang":
        time.sleep(60)
    if o.get("id") == 1:
        print(json.dumps({"id": 1, "result": {}}), flush=True)
    elif o.get("id") == 2:
        if mode != "burst":
            print("not json", flush=True)
        lim = {"limitId": "codex", "primary": {"usedPercent": 64, "windowDurationMins": 300, "resetsAt": 2000000000},
               "secondary": {"usedPercent": 14, "windowDurationMins": 10080, "resetsAt": 2000500000}}
        noise = "not json\n" if mode == "burst" else ""  # the noise and the answer in one write
        print(noise + json.dumps({"id": 2, "result": {"rateLimits": lim, "rateLimitsByLimitId": {"codex": lim},
              "rateLimitResetCredits": {"credits": [{"id": "SECRET-ID", "status": "available", "expiresAt": 1797112972, "title": "x"},
                                                    {"id": "used", "status": "redeemed", "expiresAt": 1}]}}}), flush=True)
"""


class T(unittest.TestCase):
    def test_parse(self):
        recs, rl = cu.parse_session(good_lines())
        self.assertEqual(len(recs), 4)
        self.assertEqual([r[1] for r in recs], ["gpt-6.1-terra"] * 3 + ["gpt-unlisted-9"])
        self.assertEqual(recs[0][2:7], [100000, 60000, 500, 100, 10.0])
        self.assertEqual(recs[1][6], 4.0)
        self.assertEqual(recs[2][6], 5.0)
        self.assertEqual(recs[3][6], 8.0)
        self.assertEqual(rl[1]["used_percent"], 12.5)

    def test_windows_by_minutes_not_names(self):
        swapped = ev(1, "event_msg", {"type": "token_count", "rate_limits": {"limit_id": "codex",
            "primary": {"used_percent": 40.0, "window_minutes": 10080, "resets_at": 1},
            "secondary": {"used_percent": 7.0, "window_minutes": 300, "resets_at": 2}}})
        _, rl = cu.parse_session([swapped])
        self.assertEqual((rl[1]["used_percent"], rl[2]["used_percent"]), (7.0, 40.0))
        lj = cu.limit_json(rl[1], 100.0)                     # resets_at 2 < now: expired, so the widget shows 已重置
        self.assertTrue(lj["expired"])

    def test_stale_lower_snapshot_does_not_win(self):
        # Concurrent Codex processes: a later line can carry an older, lower figure for the same window.
        r5 = int(T0.timestamp()) + 7200
        snap = lambda t, p5, pw, reset5=r5: ev(t, "event_msg", {"type": "token_count", "rate_limits": {"limit_id": "codex",
            "primary": {"used_percent": p5, "window_minutes": 300, "resets_at": reset5},
            "secondary": {"used_percent": pw, "window_minutes": 10080, "resets_at": r5 + 500000}}})
        _, rl = cu.parse_session([snap(1, 53.0, 12.0), snap(2, 40.0, 10.0, r5 + 1)])
        self.assertEqual((rl[1]["used_percent"], rl[2]["used_percent"]), (53.0, 12.0))
        # A new window (resets 5 hours later) wins even with a lower figure.
        _, rl = cu.parse_session([snap(1, 90.0, 12.0), snap(2, 3.0, 13.0, r5 + 18000)])
        self.assertEqual(rl[1]["used_percent"], 3.0)
        # Across files the same rule applies.
        a = [1.0, {"used_percent": 60.0, "resets_at": r5}, None]
        b = [2.0, {"used_percent": 40.0, "resets_at": r5}, {"used_percent": 9.0, "resets_at": r5 + 500000}]
        m = cu.merge_limits(a, b)
        self.assertEqual((m[0], m[1]["used_percent"], m[2]["used_percent"]), (2.0, 60.0, 9.0))

    def fake_codex(self, d, mode):
        path = os.path.join(d, "codex")
        with open(path, "w") as f:
            f.write(FAKE_SERVER % mode)
        os.chmod(path, 0o755)
        return path

    def test_official_limits(self):
        os.environ["USAGE_WIDGET_CODEX_LIVE"] = "1"
        try:
            with tempfile.TemporaryDirectory() as d:
                rl, cr = cu.official_limits(timeout=10, codex=self.fake_codex(d, "ok"))
                self.assertEqual((rl[1]["used_percent"], rl[1]["window_minutes"], rl[2]["used_percent"]), (64, 300, 14))
                self.assertEqual(rl[2]["resets_at"], 2000500000)
                self.assertEqual(cr["available"], 1)              # the redeemed one is not counted
                self.assertNotIn("SECRET-ID", json.dumps(cr))     # no credit ids leave
                t = time.time()
                self.assertEqual(cu.official_limits(timeout=2, codex=self.fake_codex(d, "hang")), (None, None))
                self.assertLess(time.time() - t, 8)               # a stuck server does not hold up the export
                self.assertEqual(cu.official_limits(timeout=2, codex=os.path.join(d, "missing")), (None, None))
        finally:
            os.environ["USAGE_WIDGET_CODEX_LIVE"] = "0"
        self.assertEqual(cu.official_limits(timeout=2, codex="/bin/true"), (None, None))  # switched off

    def test_official_limits_lines_arriving_together(self):
        """Two lines in one pipe read: the second one must not be left waiting in a buffer until the timeout."""
        os.environ["USAGE_WIDGET_CODEX_LIVE"] = "1"
        try:
            with tempfile.TemporaryDirectory() as d:
                rl, cr = cu.official_limits(timeout=10, codex=self.fake_codex(d, "burst"))
                self.assertIsNotNone(rl)
                self.assertEqual((rl[1]["used_percent"], rl[2]["used_percent"], cr["available"]), (64, 14, 1))
        finally:
            os.environ["USAGE_WIDGET_CODEX_LIVE"] = "0"

    def test_bad_lines_do_not_crash(self):
        recs, rl = cu.parse_session(bad_lines())
        self.assertEqual(recs, [] if True else recs)
        self.assertIsNone(rl)
        recs, rl = cu.parse_session(bad_lines() + good_lines() + bad_lines())  # damage around good data
        self.assertEqual(len(recs), 4)

    def test_price_parse(self):
        p, th = cu.parse_openai_prices(TABLE)
        self.assertEqual(th, 272000)
        self.assertEqual(p["gpt-6.1-terra"]["in"], 1.0)           # Standard, not Batch
        self.assertEqual(p["gpt-6.1-terra"]["long"]["out"], 7.5)
        self.assertEqual(p["gpt-5.5"]["cached"], 0.5)
        self.assertIsNone(p["gpt-5.5-pro"]["cached"])
        self.assertEqual(p["gpt-5.4-mini"]["out"], 4.5)
        self.assertEqual(cu.parse_openai_prices("<html>moved</html>"), ({}, None))

    def test_cost(self):
        r = [0, "gpt-6.1-terra", 100000, 60000, 500, 100, 10.0, 0]
        self.assertAlmostEqual(cu.record_cost(r, PRICES, 272000), (40000 * 1 + 60000 * 0.05 + 500 * 5) / 1e6)  # 0.0455
        big = [0, "gpt-6.1-terra", 300000, 0, 200, 0, 8.0, 0]                                                    # long context
        self.assertAlmostEqual(cu.record_cost(big, PRICES, 272000), (300000 * 2 + 200 * 7.5) / 1e6)
        self.assertIsNone(cu.record_cost([0, "gpt-unlisted-9", 1, 0, 1, 0, None, 0], PRICES, 272000))

    def test_collect_end_to_end(self):
        with tempfile.TemporaryDirectory() as d:
            root = os.path.join(d, "sessions", "2026", "12", "07")
            os.makedirs(root)
            with open(os.path.join(root, "rollout-a.jsonl.zst"), "wb") as f:
                f.write(cu.zstd.compress(("\n".join(good_lines()) + "\n").encode()))
            with open(os.path.join(root, "rollout-b.jsonl"), "w") as f:      # plain file, only damaged lines
                f.write("\n".join(bad_lines()))
            with open(os.path.join(d, "op.json"), "w") as f:
                json.dump({"fetched": NOW.isoformat(), "prices": PRICES, "long_threshold": 272000}, f)
            cache = os.path.join(d, "cc.json")
            kw = dict(root=os.path.join(d, "sessions"), cache_path=cache, price_cache=os.path.join(d, "op.json"), fetch_prices=False)
            out = cu.collect(NOW, **kw)
            self.assertEqual(out["price_source"], "official" if False else "cache")
            self.assertEqual(out["unpriced_models"], ["gpt-unlisted-9"])
            t = out["tokens"]["last30"]
            self.assertEqual((t["input"], t["cached"], t["output"], t["reasoning"], t["responses"]), (521000, 160000, 1050, 100, 4))
            self.assertEqual(t["total"], 521000 + 1050)
            self.assertEqual(t["actual"], 521000 - 160000 + 1050)
            m = {x["model"]: x for x in out["models"]}
            terra = m["gpt-6.1-terra"]
            self.assertEqual(terra["speed"], {"p50": 62.5, "n": 2})                      # p50 of 50 and 75
            exp = (40000 + 3000 + 2500 + 20000 + 5000 + 1500 + 1000 + 250) / 1e6         # 3 priced records
            exp = (100000 - 60000) * 1 + 60000 * 0.05 + 500 * 5 + (20000 * 1 + 100000 * 0.05 + 300 * 5) + 1000 * 1 + 50 * 5
            self.assertAlmostEqual(terra["cost"]["last30"], round(exp / 1e6, 4), places=6)
            self.assertIsNone(m["gpt-unlisted-9"]["cost"]["last30"])
            self.assertEqual(m["gpt-unlisted-9"]["speed"], {"p50": 25.0, "n": 1})
            self.assertEqual(out["limits"]["five_hour"]["percent"], 12.5)
            self.assertEqual(out["limits"]["weekly"]["window_minutes"], 10080)
            self.assertFalse(out["limits"]["five_hour"]["expired"])
            blob = json.dumps(out)
            for s in ("/secret", "SECRET PROMPT", "rollout"):
                self.assertNotIn(s, blob)                                                 # counts only
            # second run reads the cache, not the files
            out2 = cu.collect(NOW, **kw)
            self.assertEqual(out2["scan"]["parsed"], 0)
            self.assertEqual(out2["tokens"], out["tokens"])
            # a changed file is parsed again
            with open(os.path.join(root, "rollout-b.jsonl"), "a") as f:
                f.write("\n" + "\n".join(good_lines()))
            out3 = cu.collect(NOW, **kw)
            self.assertEqual(out3["scan"]["parsed"], 1)
            self.assertEqual(out3["tokens"]["last30"]["responses"], 8)

    def test_archived_sessions_count_once(self):
        with tempfile.TemporaryDirectory() as d:
            live, arch = os.path.join(d, "sessions"), os.path.join(d, "archived_sessions")
            os.makedirs(live)
            os.makedirs(arch)
            for path in (os.path.join(live, "rollout-a.jsonl"), os.path.join(arch, "rollout-a.jsonl"), os.path.join(arch, "rollout-b.jsonl")):
                with open(path, "w") as f:
                    f.write("\n".join(good_lines()) + "\n")
            out = cu.collect(NOW, root=live, cache_path=os.path.join(d, "c.json"), price_cache=os.path.join(d, "none.json"), fetch_prices=False, live_limits=False)
            self.assertEqual(out["tokens"]["last30"]["responses"], 8)      # a once, b once; the archived copy of a is skipped
            with open(os.path.join(arch, "rollout-x-01a25119-a73c-7311-8fc5-17f6825cda8c.jsonl"), "w") as f:
                f.write("\n".join(good_lines()) + "\n")
            out = cu.collect(NOW, root=live, cache_path=os.path.join(d, "c.json"), price_cache=os.path.join(d, "none.json"), fetch_prices=False, live_limits=False)
            self.assertEqual(out["tokens"]["last30"]["responses"], 12)     # counted
            self.assertEqual(out["sessions"], [])                          # but an archived session is not listed

    def test_sessions_and_text(self):
        sid = "01a25119-a73c-7311-8fc5-17f6825cda8c"
        chat = [ev(1, "response_item", {"type": "message", "id": "m", "role": "developer", "content": [{"type": "input_text", "text": "SYSTEM RULES"}]}),
                ev(2, "response_item", {"type": "message", "id": "m", "role": "user", "content": [{"type": "input_text", "text": "<environment_context>x</environment_context>"}]}),
                ev(3, "response_item", {"type": "message", "id": "m", "role": "user", "content": [{"type": "input_text", "text": "please fix the build"}]}),
                ev(4, "response_item", {"type": "custom_tool_call_output", "output": "TOOL OUTPUT"}),
                ev(5, "response_item", {"type": "message", "id": "m", "role": "assistant", "content": [{"type": "output_text", "text": "done: " + "x" * 300}]}),
                "{broken"]
        with tempfile.TemporaryDirectory() as d:
            root = os.path.join(d, "s", "2026", "12", "07")
            os.makedirs(root)
            path = os.path.join(root, "rollout-2026-12-07T10-00-00-%s.jsonl.zst" % sid)
            with open(path, "wb") as f:
                f.write(cu.zstd.compress(("\n".join(good_lines() + chat) + "\n").encode()))
            out = cu.collect(NOW, root=os.path.join(d, "s"), cache_path=os.path.join(d, "c.json"),
                             price_cache=os.path.join(d, "none.json"), fetch_prices=False)
            self.assertEqual([x["id"] for x in out["sessions"]], [sid])
            x = out["sessions"][0]
            self.assertEqual((x["responses"], x["model"]), (4, "gpt-unlisted-9"))
            self.assertGreaterEqual(x["mb"], 0)
            self.assertEqual(sum(v for _, v in out["daily_actual"]), 521000 - 160000 + 1050)
            tm = cu.tail_messages(path)
            self.assertEqual([m["role"] for m in tm["messages"]], ["you", "you", "claude"])
            self.assertEqual(tm["messages"][1]["text"], "please fix the build")
            blob = json.dumps(tm)
            for bad in ("SYSTEM RULES", "environment_context", "TOOL OUTPUT"):
                self.assertNotIn(bad, blob)
            self.assertIsNone(cu.tail_messages(os.path.join(d, "missing.jsonl")))

    def test_no_prices_no_invented_numbers(self):
        with tempfile.TemporaryDirectory() as d:
            root = os.path.join(d, "s")
            os.makedirs(root)
            with open(os.path.join(root, "rollout-a.jsonl"), "w") as f:
                f.write("\n".join(good_lines()))
            out = cu.collect(NOW, root=root, cache_path=os.path.join(d, "c.json"), price_cache=os.path.join(d, "none.json"), fetch_prices=False)
            self.assertEqual(out["price_source"], "none")
            self.assertEqual(out["cost_usd"]["last30"], 0)
            self.assertTrue(all(m["cost"]["last30"] is None for m in out["models"]))
            self.assertIsNone(cu.collect(NOW, root=os.path.join(d, "missing")))


if __name__ == "__main__":
    unittest.main(verbosity=2)
