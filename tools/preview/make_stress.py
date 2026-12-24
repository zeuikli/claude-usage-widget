#!/usr/bin/env python3
"""Builds the worst-case audit fixtures from sample.json (synthetic data only; no real names):
  stress.json          Claude at its longest + Codex at 100% with big numbers, long model names, 6-day reset
  stress-expired.json  same, but both Codex windows already reset ("已重置")
  stress-nocodex.json  the same Claude data with no Codex block
Dates written as "@+4h" / "@+6d" / "@-1h" are resolved against the current time by index.html when it loads a fixture."""
import copy, json, os

here = os.path.dirname(os.path.abspath(__file__))
d = json.load(open(os.path.join(here, "sample.json")))
d.pop("codex", None)
LONG = "範例工作階段名稱非常非常長用來測試小工具截斷與版面是否會超出邊界 %d"
# Usage sources at their longest: 100%, six-digit request counts, an unknown pattern left in English, long sub-agent names.
d["usage_sources"] = [
    {"window": w, "requests": 999999, "sessions": 9999, "items": [
        {"pct": 100, "title": "Review sessions active over many hours", "hint": "whole sessions with requests in 8 or more separate hours"},
        {"pct": 100, "title": "Start fresh when you switch tasks", "hint": "run /clear"},
        {"pct": 100, "title": "Check which model \"very-long-subagent-name-for-testing\" subagents use", "hint": ""},
        {"pct": 100, "title": "Trim ~/example/a-very-long-instruction-file-name-for-testing.md", "hint": "99k tokens per request"},
        {"pct": 100, "title": "Some brand new pattern the widget does not know about yet", "hint": "with a long hint text"}],
     "subagents": [["very-long-subagent-name-for-testing", 100], ["another-long-subagent-name", 100]],
     "mcp": [["A Very Long MCP Server Name For Testing", 100]]} for w in ("24h", "7d")]


def big(x, k):
    return {a: (b * k if isinstance(b, int) else b) for a, b in x.items()}


for key in ("last30", "prev30", "today"):
    d[key] = big(d[key], 40)
for x in d["daily"]:
    x["actual"] *= 40
    x["cache"] *= 40
d["cost_usd"], d["cost_nocache_usd"] = 99999.99, 999999.99
for i, x in enumerate(d["live"]):
    x["title"] = LONG % i
    x["ask"] = "這是一個很長的提問內容用來測試等待回應的顯示是否會被截斷或超出小工具邊界 " * 2
    x["context"] = 1000000
for k in ("today", "last30"):
    d["analysis"][k].update(cost=99999.99, sub=99999.99, write=99999.99, read=99999.99, output=99999.99, rewrite_n=9999, rewrite_usd=99999.99)
d["analysis"]["health"].update(hit=99.9, per100=100.0, main=["主對話", 100.0, 99999.99],
                               types=[["very-long-subagent-name-for-testing", 100.0, 99999.99]] * 3 + [["another-long-subagent-name", None, 4.99]],
                               daily=[[x[0], 99.9, 100.0] for x in d["analysis"]["health"]["daily"]])
for i, x in enumerate(d.get("transcripts", [])):
    x["title"] = LONG % i
    x["mb"] = [199.9, 150.3, 12.4, 8.0, 1.0][i % 5]
    x["cwd"] = "a-very-long-example-folder-name-for-testing"
for x in d.get("bg_tasks", []):
    x["session"], x["label"] = LONG % 1, "很長的背景工作標題用來測試截斷 " * 3
for x in d["limits"]:
    x["percent"] = 100
    x["resets"] = "@+6d" if x["label"].startswith("每週") else "@+4h"
d["generated"] = "@-1m"
nocodex = copy.deepcopy(d)


def z(i, c, o, r, n):
    return {"input": i, "cached": c, "output": o, "reasoning": r, "total": i + o, "actual": i - c + o, "responses": n}


names = ["gpt-6.2-astra-codex-max-preview", "gpt-6.1-terra", "gpt-5.5-pro", "gpt-6-luna", "gpt-example-unpriced-model"]
models = []
for i, n in enumerate(names):
    t = z(1234567890, 1000000000, 9876543, 1000, 99999)
    w7, w30 = z(12345678901, 10000000000, 98765432, 9999, 999999), z(123456789012, 100000000000, 987654321, 99999, 9999999)
    priced = i != 4
    models.append({"model": n, "today": t, "last7": w7, "last30": w30, "priced": priced,
                   "cost": {"today": 9999.99, "last7": 9999.99, "last30": 9999.99} if priced else {"today": None, "last7": None, "last30": None},
                   "speed": {"p50": 123.4 if i != 3 else 1234.5, "n": 99999} if i != 2 else None})
codex = {"generated": "@-1m", "speed_method": "synthetic", "price_source": "official", "prices": {"source": "official"},
         "unpriced_models": [names[4]],
         "tokens": {"today": z(1234567890, 1000000000, 9876543, 1000, 99999), "last7": z(12345678901, 10000000000, 98765432, 9999, 999999),
                    "last30": z(123456789012, 100000000000, 987654321, 99999, 9999999)},
         "cost_usd": {"today": 9999.99, "last7": 9999.99, "last30": 9999.99},
         "daily_cost": [], "daily_actual": [[x["date"], 5000000000 if i % 3 else 0] for i, x in enumerate(d["daily"])], "models": models,
         "sessions": [{"id": "00000000-0000-4000-8000-00000000000%d" % i, "mb": 9999.9, "path": "/example/rollout-%d.jsonl.zst" % i,
                       "at": "2026-11-27T01:%02d" % (10 - i), "model": names[i], "actual": 123456789012, "responses": 9999999} for i in range(3)],
         "limits": {"as_of": "@-1m", "five_hour": {"percent": 100.0, "window_minutes": 300, "resets": "@+4h", "expired": False},
                    "weekly": {"percent": 100.0, "window_minutes": 10080, "resets": "@+6d", "expired": False}}}
stress = dict(copy.deepcopy(d), codex=codex)
expired = copy.deepcopy(stress)
expired["codex"]["limits"]["five_hour"].update(resets="@-1h", expired=True)
expired["codex"]["limits"]["weekly"].update(resets="@-1h", expired=True)
for name, obj in (("stress", stress), ("stress-expired", expired), ("stress-nocodex", nocodex)):
    with open(os.path.join(here, name + ".json"), "w") as f:
        json.dump(obj, f, ensure_ascii=False, indent=1)
        f.write("\n")
print("wrote stress.json, stress-expired.json, stress-nocodex.json")
