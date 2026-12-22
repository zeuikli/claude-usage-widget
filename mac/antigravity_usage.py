#!/usr/bin/env python3
"""Antigravity Desktop usage and tok/s collector, read from
~/.gemini/antigravity/brain/*/.system_generated/logs/transcript.jsonl.

Only counts leave this module: model names, token counts, conversation/turn counts,
and speed statistics. No prompt text, thinking text, tool outputs, or credentials
are read into the output.

Speed ("speed_method" in the output):
  Antigravity transcripts store second-precision ISO UTC timestamps (`created_at`)
  with no separate TTFT or decode-duration field. For each `PLANNER_RESPONSE`
  immediately followed by a `GENERIC` tool-call record emitted at the end of that
  model turn, elapsed time = `generic.created_at - planner_response.created_at`.
  This excludes user think time and tool execution time while still including TTFT,
  thinking, and network latency. Turns outside `1..300 s` are filtered out.

  Both weighted average (`sum(output_tokens) / sum(dt)`) and median (`p50`) are
  reported, alongside a long-output subset (`output_tokens >= 1000, dt >= 2 s`)
  that amortizes TTFT and second-rounding noise.
"""
from __future__ import annotations

import datetime
import json
import os
import re
import statistics
from collections import defaultdict
from pathlib import Path

SPEED_METHOD = (
    "output_tokens / (first_generic_tool_call_time - planner_response_time); "
    "1..300 s; weighted + p50 (+ long>=1000 tok, dt>=2 s)"
)
MIN_SEC, MAX_SEC = 1.0, 300.0
LONG_MIN_OUT, LONG_MIN_SEC = 1000, 2.0

# API list prices per 1M tokens (input, cached input, output), Standard paid tier, read on PRICES_AS_OF from
# https://aistudio.google.com/docs/pricing and https://platform.claude.com/docs/en/about-claude/pricing.
# Antigravity logs add a thinking level to the model id (-medium, -high, -tiered-high); it is assumed not to change
# the price. A model not listed here is "unpriced": no number is made up.
PRICES_AS_OF = "2026-12-22"
PRICES = {"gemini-4-neon": (3.0, 0.15, 15.0), "gemini-helium": (1.5, 0.075, 7.5), "gemini-4-hydrogen": (1.5, 0.075, 7.5),
          "claude-sonnet-5-5": (2.0, 0.10, 10.0)}
LEVEL = re.compile(r"(-tiered)?-(minimal|low|medium|high|xhigh)$")


def turn_cost(model: str, inp: int, cached: int, out: int) -> float | None:
    """Dollars for one turn at list price, or None when the model has no price."""
    p = PRICES.get(LEVEL.sub("", model))
    return None if not p else (inp * p[0] + cached * p[1] + out * p[2]) / 1e6


def default_brain_dir() -> Path:
    env = os.environ.get("ANTIGRAVITY_BRAIN_DIR")
    if env:
        return Path(env).expanduser()
    return Path.home() / ".gemini" / "antigravity" / "brain"


def iso_s(val: str | None) -> float | None:
    if not val:
        return None
    try:
        return datetime.datetime.fromisoformat(str(val).replace("Z", "+00:00")).timestamp()
    except ValueError:
        return None


def _summarize_pairs(pairs: list[tuple[int, float]]) -> dict | None:
    if not pairs:
        return None
    sum_tok = sum(t for t, _ in pairs)
    sum_dt = sum(d for _, d in pairs)
    if sum_dt <= 0:
        return None
    rates = [t / d for t, d in pairs]
    return {
        "n": len(pairs),
        "weighted": round(sum_tok / sum_dt, 1),
        "p50": round(statistics.median(rates), 1),
        "total_output": sum_tok,
        "total_seconds": round(sum_dt, 1),
    }


def parse_transcript_lines(lines) -> tuple[list[dict], list[tuple[str, int, float]]]:
    """Parse one transcript.jsonl -> (turn_records, speed_samples).

    Each turn record has: ts, day, model, input, cache_read, output.
    Each speed sample is: (model, output_tokens, dt_seconds).
    """
    rows = []
    for raw in lines:
        if '"PLANNER_RESPONSE"' not in raw and '"GENERIC"' not in raw:
            continue
        try:
            obj = json.loads(raw)
        except ValueError:
            continue
        rows.append(obj)

    turns: list[dict] = []
    samples: list[tuple[str, int, float]] = []
    for i, o in enumerate(rows):
        if o.get("type") != "PLANNER_RESPONSE":
            continue
        model = str(o.get("model") or "unknown")
        out_tok = int(o.get("output_tokens") or 0)
        in_tok = int(o.get("input_tokens") or 0)
        cache_tok = int(o.get("cache_read_tokens") or 0)
        ts = iso_s(o.get("created_at"))
        day = None
        if ts is not None:
            day = datetime.datetime.fromtimestamp(ts).astimezone().strftime("%Y-%m-%d")
        turns.append({
            "ts": ts,
            "day": day,
            "model": model,
            "input": in_tok,
            "cache_read": cache_tok,
            "output": out_tok,
        })

        if out_tok <= 0 or ts is None or i + 1 >= len(rows):
            continue
        nxt = rows[i + 1]
        if nxt.get("type") != "GENERIC":
            continue
        t1 = iso_s(nxt.get("created_at"))
        if t1 is None:
            continue
        dt = t1 - ts
        if MIN_SEC <= dt <= MAX_SEC:
            samples.append((model, out_tok, dt))
    return turns, samples


def collect(now: datetime.datetime | None = None, brain_dir: Path | None = None, days_keep: int = 30) -> dict | None:
    """Collect Antigravity Desktop usage and tok/s stats across all local conversations."""
    now = now or datetime.datetime.now().astimezone()
    bdir = Path(brain_dir) if brain_dir is not None else default_brain_dir()
    if not bdir.is_dir():
        return None
    files = sorted(bdir.glob("*/.system_generated/logs/transcript.jsonl"))
    if brain_dir is None and not os.environ.get("ANTIGRAVITY_BRAIN_DIR"):  # the CLI keeps its own logs
        cli = bdir.parent.parent / "antigravity-cli" / "brain"
        have = {f.parents[2].name for f in files}
        files += [f for f in sorted(cli.glob("*/.system_generated/logs/transcript.jsonl")) if f.parents[2].name not in have]
    if not files:
        return None

    today_str = now.astimezone().strftime("%Y-%m-%d")
    cutoff_day = (now.astimezone() - datetime.timedelta(days=days_keep)).strftime("%Y-%m-%d")

    model_turns: dict[str, int] = defaultdict(int)
    model_in: dict[str, int] = defaultdict(int)
    model_cache: dict[str, int] = defaultdict(int)
    model_out: dict[str, int] = defaultdict(int)
    model_convs: dict[str, set[str]] = defaultdict(set)
    speed_all: dict[str, list[tuple[int, float]]] = defaultdict(list)
    speed_long: dict[str, list[tuple[int, float]]] = defaultdict(list)
    daily: dict[str, dict[str, int]] = defaultdict(lambda: {"turns": 0, "input": 0, "cache_read": 0, "output": 0})
    today_models: dict[str, int] = defaultdict(int)

    model_cost: dict[str, float] = defaultdict(float)
    day_cost: dict[str, float] = defaultdict(float)
    unpriced: set[str] = set()
    total_convs = 0
    total_turns = 0
    total_in = 0
    total_cache = 0
    total_out = 0

    for fp in files:
        conv_id = fp.parents[2].name
        try:
            with fp.open("r", encoding="utf-8", errors="ignore") as fh:
                turns, samples = parse_transcript_lines(fh)
        except OSError:
            continue
        if not turns:
            continue
        total_convs += 1
        for t in turns:
            m = t["model"]
            model_turns[m] += 1
            model_in[m] += t["input"]
            model_cache[m] += t["cache_read"]
            model_out[m] += t["output"]
            model_convs[m].add(conv_id)
            total_turns += 1
            total_in += t["input"]
            total_cache += t["cache_read"]
            total_out += t["output"]
            d = t["day"]
            c = turn_cost(m, t["input"], t["cache_read"], t["output"])
            if c is None:
                unpriced.add(m)
            else:
                model_cost[m] += c
                if d:
                    day_cost[d] += c
            if d and d >= cutoff_day:
                daily[d]["turns"] += 1
                daily[d]["input"] += t["input"]
                daily[d]["cache_read"] += t["cache_read"]
                daily[d]["output"] += t["output"]
            if d == today_str:
                today_models[m] += t["output"]
        for m, out_tok, dt in samples:
            speed_all[m].append((out_tok, dt))
            if out_tok >= LONG_MIN_OUT and dt >= LONG_MIN_SEC:
                speed_long[m].append((out_tok, dt))

    if total_turns == 0:
        return None

    models_list = []
    speed_rows = []
    for m in sorted(model_turns.keys(), key=lambda x: -model_out[x]):
        sa = _summarize_pairs(speed_all[m])
        sl = _summarize_pairs(speed_long[m])
        sp = None
        if sa:
            sp = {
                "n": sa["n"],
                "weighted": sa["weighted"],
                "p50": sa["p50"],
                "total_output": sa["total_output"],
                "total_seconds": sa["total_seconds"],
                "long_n": sl["n"] if sl else 0,
                "long_weighted": sl["weighted"] if sl else None,
                "long_p50": sl["p50"] if sl else None,
            }
            speed_rows.append([
                m,
                sa["n"],
                sa["weighted"],
                sa["p50"],
                sl["n"] if sl else 0,
                sl["weighted"] if sl else None,
                sl["p50"] if sl else None,
            ])
        models_list.append({
            "model": m,
            "conversations": len(model_convs[m]),
            "turns": model_turns[m],
            "input": model_in[m],
            "cache_read": model_cache[m],
            "output": model_out[m],
            "speed": sp,
            "cost": None if m in unpriced else round(model_cost[m], 4),
        })

    today = dict(daily.get(today_str, {"turns": 0, "input": 0, "cache_read": 0, "output": 0}))
    today["models"] = dict(sorted(today_models.items(), key=lambda kv: -kv[1]))

    return {
        "generated": now.isoformat(timespec="seconds"),
        "speed_method": SPEED_METHOD,
        "conversations": total_convs,
        "turns": total_turns,
        "input": total_in,
        "cache_read": total_cache,
        "output": total_out,
        "today": today,
        "days": {k: dict(daily[k], cost=round(day_cost[k], 4)) for k in sorted(daily.keys())},
        "cost_usd": {n: round(sum(v for k, v in day_cost.items() if k >= (now.astimezone() - datetime.timedelta(days=back)).strftime("%Y-%m-%d")), 2)
                     for n, back in (("today", 0), ("last7", 6), ("last30", 29))},
        "prices_as_of": PRICES_AS_OF,
        "unpriced_models": sorted(unpriced),
        "models": models_list,
        # [model, n, weighted_tps, p50_tps, long_n, long_weighted_tps, long_p50_tps]
        "speed": speed_rows,
    }


def _main() -> None:
    data = collect()
    if not data:
        print("No Antigravity transcripts found.")
        return
    print(f"Antigravity: {data['conversations']} conversations, {data['turns']:,} turns, {data['output']:,} output tokens")
    print(f"Speed method: {data['speed_method']}\n")
    print(f"{'Model':30s} | {'Conv':>4s} {'Turns':>5s} {'Output':>10s} | {'n':>5s} {'W.Avg':>6s} {'p50':>6s} | {'Long n':>6s} {'W.Avg':>6s} {'p50':>6s}")
    print("-" * 108)
    for m in data["models"]:
        sp = m["speed"]
        if sp:
            lw = f"{sp['long_weighted']:6.1f}" if sp["long_weighted"] is not None else "     -"
            lp = f"{sp['long_p50']:6.1f}" if sp["long_p50"] is not None else "     -"
            print(
                f"{m['model']:30s} | {m['conversations']:4d} {m['turns']:5d} {m['output']:10,} | "
                f"{sp['n']:5d} {sp['weighted']:6.1f} {sp['p50']:6.1f} | {sp['long_n']:6d} {lw} {lp}"
            )
        else:
            print(f"{m['model']:30s} | {m['conversations']:4d} {m['turns']:5d} {m['output']:10,} |     -      -      - |      -      -      -")


if __name__ == "__main__":
    _main()
