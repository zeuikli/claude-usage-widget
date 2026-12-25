#!/usr/bin/env python3
"""Claude token usage from local Claude Code transcripts (~/.claude/projects/**/*.jsonl).

Writes usage-daily.csv: one row per local day, model and app (Claude Desktop Code tab or CLI) with
input (uncached), output, cache_write, cache_read and the number of replies. Each reply is counted
once (the same message id and request id can appear on several lines). Desktop chat conversations
are kept on Claude's servers and are not in these files.
"""
import csv, datetime, glob, json, os, re, signal, sys, time
from collections import defaultdict
import usage_analysis

DAYS = int(os.environ.get("USAGE_DAYS", "90"))
root = os.path.expanduser("~/.claude/projects")
out = os.path.join(os.path.dirname(os.path.abspath(__file__)), "usage-daily.csv")
now = datetime.datetime.now().astimezone()
since = (now - datetime.timedelta(days=DAYS)).replace(hour=0, minute=0, second=0, microsecond=0)
fields = ("input_tokens", "output_tokens", "cache_creation_input_tokens", "cache_read_input_tokens")
rows = defaultdict(lambda: [0, 0, 0, 0, 0])
seen = set()
# Extra detail for the widget, last 30 days only.
start30 = (now - datetime.timedelta(days=29)).replace(hour=0, minute=0, second=0, microsecond=0)
home_prefix = os.path.expanduser("~").replace("/", "-")
# Built-in fallback: API list prices per million tokens (input, output) and cache-read multiplier, from the
# claude-api skill (2026-11-03). Cache writes: 1.25x input for the 5-minute TTL, 2x for the 1-hour TTL.
# The prices actually used come from Anthropic's pricing page (see load_prices below) when it can be read.
PRICES = {"claude-fable-5-2": (8, 40, 0.025), "claude-mythos-5-2": (8, 40, 0.025), "claude-fable-5-1": (10, 50, 0.025), "claude-fable-5": (10, 50, 0.1),
          "claude-mythos-5-1": (10, 50, 0.025), "claude-mythos-5": (10, 50, 0.1), "claude-opus-5-6": (4, 20, 0.05), "claude-sonnet-5-6": (2, 10, 0.05),
          "claude-opus-5-5": (4, 20, 0.05), "claude-opus-5": (5, 25, 0.1), "claude-opus-4-8": (5, 25, 0.1),
          "claude-opus-4-7": (5, 25, 0.1), "claude-opus-4-6": (5, 25, 0.1), "claude-sonnet-5-5": (2, 10, 0.05),
          "claude-sonnet-5": (2, 10, 0.1), "claude-sonnet-4-6": (3, 15, 0.1), "claude-haiku-5-5": (0.1, 0.5, 0.1),
          "claude-haiku-4-5": (1, 5, 0.1)}
PRICE_URL = "https://platform.claude.com/docs/en/about-claude/pricing.md"
PRICE_CACHE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "api-prices.json")


def parse_prices(md):
    """The model table on the pricing page: model, input, 5m cache write, 1h cache write, cache hit, output ($/MTok).
    Returns ({model id: [input, write 5m, write 1h, cache hit, output]}, {model id: long-prompt prices}, threshold)."""
    part = md.split("## Model pricing", 1)
    if len(part) < 2:
        return {}, {}, None
    base, long_, threshold = {}, {}, None
    for line in part[1].split("\n## ", 1)[0].splitlines():
        cells = [c.strip() for c in line.strip().strip("|").split("|")]
        name = re.match(r"Claude ([A-Za-z]+) (\d+(?:\.\d+)?)\b", cells[0]) if len(cells) == 6 else None
        if not name:
            continue
        vals = [re.search(r"\$([\d.,]+)\s*/\s*MTok", c) for c in cells[1:]]
        if not all(vals):
            continue
        inp, w5, w1, hit, outp = (float(v.group(1).replace(",", "")) for v in vals)
        if not (0 < hit <= inp <= w5 <= w1 and inp <= outp):
            continue
        mid = "claude-%s-%s" % (name.group(1).lower(), name.group(2).replace(".", "-"))
        over = re.search(r"prompts over ([\d,]+) tokens", cells[0])
        if over:
            long_[mid], threshold = [inp, w5, w1, hit, outp], int(over.group(1).replace(",", ""))
        else:
            base[mid] = [inp, w5, w1, hit, outp]
    return base, long_, threshold


def load_prices():
    """Prices per model as [input, write 5m, write 1h, cache hit, output]. The pricing page is read at most once a
    day (once an hour after a failure) and kept in api-prices.json; the built-in table fills in models it lacks."""
    try:
        with open(PRICE_CACHE) as f:
            cache = json.load(f)
    except (OSError, ValueError):
        cache = {}
    def age(key):
        try:
            return (now - datetime.datetime.fromisoformat(cache[key])).total_seconds()
        except (KeyError, TypeError, ValueError):
            return float("inf")
    if os.environ.get("USAGE_WIDGET_PRICE_FETCH", "1") != "0" and age("fetched") > 86400 and age("attempted") > 3600:
        import urllib.request
        cache["attempted"] = now.isoformat(timespec="seconds")
        try:
            req = urllib.request.Request(PRICE_URL, headers={"User-Agent": "claude-usage-widget"})
            with urllib.request.urlopen(req, timeout=15) as r:
                base, long_, threshold = parse_prices(r.read().decode("utf-8", "replace"))
            if len(base) >= 5:
                cache.update(fetched=cache["attempted"], source=PRICE_URL, prices=base, long=long_,
                             long_threshold=threshold, error=None)
            else:
                cache["error"] = "the pricing table could not be read (%d models)" % len(base)
        except Exception as e:  # offline, timeout, page moved: keep the last good prices
            cache["error"] = str(e)[:200]
        try:
            with open(PRICE_CACHE + ".tmp", "w") as f:
                json.dump(cache, f, indent=1)
            os.replace(PRICE_CACHE + ".tmp", PRICE_CACHE)
        except OSError:
            pass
    prices = {k: [i, i * 1.25, i * 2, i * r, o] for k, (i, o, r) in PRICES.items()}
    prices.update(cache.get("prices") or {})
    meta = {"source": "official" if cache.get("prices") else "builtin", "fetched": cache.get("fetched"),
            "error": cache.get("error")}
    return prices, cache.get("long") or {}, cache.get("long_threshold"), meta


API_PRICES, LONG_PRICES, LONG_AT, PRICE_META = load_prices()
hours = [[0, 0] for _ in range(24)]          # replies, output tokens by local hour
weekdays = [0] * 7                           # replies by weekday (Mon=0)
projects = defaultdict(lambda: [0, 0])       # tokens, replies
apps = defaultdict(int)                      # actual tokens by app
cost = [0.0, 0.0]                            # API-price estimate with cache, and if every cached token were plain input
cost_day = defaultdict(float)                # API-price estimate per local day and per model (last 30 days)
cost_model = defaultdict(float)
unpriced = set()
longest = [0, ""]
tools = defaultdict(int)                     # tool calls by friendly name
tool_ids = set()
sessions = defaultdict(lambda: [0, "", ""])  # replies, project, last day
sub_replies = [0]                            # replies made by subagents
sess_times = defaultdict(list)               # main-thread reply times per session (last 30 days), for 時間 page
prompt_times = defaultdict(list)             # your prompts per session (last 30 days): turns run from one to the next
thinking = [0]
today_span = [None, None]                    # first and last reply today (local time)
today_iso = now.date().isoformat()
# "Insights" (last 30 days): what happens behind each reply. Counted from user/system lines too.
ins = defaultdict(int)
think_ms, compact_tokens = [], []
sub_models, versions, branches = defaultdict(int), set(), set()


def note_other(d, t):
    """Count the non-reply lines of the last 30 days: your prompts, tool results, interruptions, compactions."""
    if d.get("version"):
        versions.add(d["version"])
    if d.get("gitBranch") not in (None, "", "HEAD"):
        branches.add(d["gitBranch"])
    pd = d.get("permissionDecision")
    if isinstance(pd, dict):
        ins["perm_" + ("user" if str(pd.get("source", "")).startswith("user") else pd.get("decision", "?"))] += 1
    if d.get("type") == "system":
        st = d.get("subtype")
        if st == "compact_boundary":
            ins["compactions"] += 1
            compact_tokens.append(int((d.get("compactMetadata") or {}).get("preTokens") or 0))
        elif st == "api_error":
            ins["api_errors"] += 1
        return
    tur = d.get("toolUseResult")
    if isinstance(tur, dict):
        if tur.get("resolvedModel"):
            sub_models[tur["resolvedModel"]] += 1
        if tur.get("timedOutAfterMs"):
            ins["timeouts"] += 1
    c = (d.get("message") or {}).get("content")
    blocks = c if isinstance(c, list) else [{"type": "text", "text": c}] if isinstance(c, str) else []
    results = [b for b in blocks if isinstance(b, dict) and b.get("type") == "tool_result"]
    ins["tool_results"] += len(results)
    ins["tool_errors"] += sum(1 for b in results if b.get("is_error"))
    text = " ".join(str(b.get("text", "")) for b in blocks if isinstance(b, dict) and b.get("type") == "text")
    if "[Request interrupted" in text:
        ins["interrupts"] += 1
    elif not results and text.strip() and not text.lstrip().startswith("<") and not d.get("isMeta") \
            and not d.get("isSidechain") and not d.get("isCompactSummary"):
        ins["prompts"] += 1
        prompt_times[d.get("sessionId") or ""].append(
            datetime.datetime.fromisoformat(str(t).replace("Z", "+00:00")).timestamp())


# Speed per model (last 30 days). A reply's clock starts at the line it answers (its parent: your prompt or a tool
# result) and stops at its last line. Time to first token = until the first line, minus the thinking time Claude Code
# records; "generation" = output tokens / the rest. Thinking and tool-input speeds use the durations Claude Code logs.
speed = defaultdict(lambda: {"e2e": [], "gen": [], "ttft": [], "think": [], "tool": []})
uuid_re, ts_re = re.compile(r'"uuid":"([^"]+)"'), re.compile(r'"timestamp":"([^"]+)"')


def iso_s(x):
    return datetime.datetime.fromisoformat(x.replace("Z", "+00:00")).timestamp()


def add_speeds(reps, uuid_ts):
    for r in reps.values():
        pts = uuid_ts.get(r["parent"])
        if not pts:
            continue
        t0, first, last = iso_s(pts), min(r["ts"]), max(r["ts"])
        dur = last - t0
        if r["out"] < 200 or not 1 <= dur <= 600:
            continue
        s = speed[r["model"]]
        s["e2e"].append(r["out"] / dur)
        ttft = (first - t0) - r["think_ms"] / 1000
        if 0 < ttft < 60:
            s["ttft"].append(ttft)
            if dur - ttft > 0.5:
                s["gen"].append(r["out"] / (dur - ttft))
        if r["think_ms"] > 500 and r["think"] > 50:
            s["think"].append(r["think"] / (r["think_ms"] / 1000))
        if r["tool_ms"] > 500 and r["out"] - r["think"] > 100:
            s["tool"].append((r["out"] - r["think"]) / (r["tool_ms"] / 1000))


# The 分析 page: today and 30-day splits of the same per-reply estimate, expired-cache rewrites, hourly totals.
an = {k: defaultdict(float) for k in ("today", "last30")}
an_models = defaultdict(lambda: [0.0, 0])
an_sessions = defaultdict(float)
an_hours = defaultdict(lambda: [0.0, 0])
an_health = defaultdict(lambda: [0.0, 0.0, 0, 0, 0])  # (day, agent type): $, rewrite $, rewrites, cache read, context
week_days = [(now.date() - datetime.timedelta(days=i)).isoformat() for i in range(6, -1, -1)]


def agent_type(path):
    """Which kind of agent a transcript belongs to, from the agent-*.meta.json next to it."""
    try:
        with open(path[:-len(".jsonl")] + ".meta.json") as f:
            return str(json.load(f).get("agentType") or "其他代理")
    except (OSError, ValueError, AttributeError):
        return "其他代理"


for path in glob.glob(root + "/**/*.jsonl", recursive=True):
    if os.path.getmtime(path) < since.timestamp():
        continue
    uuid_ts, reps = {}, {}
    last_reply, idle = (None, None), {}  # (key, time) of the reply before; (idle seconds, cache lifetime) before each reply
    ttl, kind = usage_analysis.TTL_5M, None  # lifetime of the last cache write so far; agent type, read when first needed
    with open(path, errors="ignore") as f:
        for line in f:
            if '"uuid":"' in line:  # cheap: every line's time, so a reply can find when its parent was written
                mu, mt = uuid_re.search(line), ts_re.search(line)
                if mu and mt:
                    uuid_ts[mu.group(1)] = mt.group(1)
            other = '"type":"user"' in line or '"type":"system"' in line
            if '"usage"' not in line and not other:
                continue
            try:
                d = json.loads(line)
            except ValueError:
                continue
            if d.get("type") in ("user", "system"):
                ts = d.get("timestamp")
                if ts and datetime.datetime.fromisoformat(ts.replace("Z", "+00:00")) >= start30:
                    note_other(d, ts)
                continue
            m = d.get("message") or {}
            u, ts = m.get("usage"), d.get("timestamp")
            if d.get("type") != "assistant" or not u or not ts or m.get("model") in (None, "<synthetic>"):
                continue
            t = datetime.datetime.fromisoformat(ts.replace("Z", "+00:00")).astimezone()
            if t < since:
                continue
            # One reply can be split over several lines that share its id, each with other content blocks,
            # so tool calls and thinking blocks are counted per block before the reply-level dedup.
            if t >= start30:
                for b in m.get("content") or []:
                    if not isinstance(b, dict):
                        continue
                    if b.get("type") == "tool_use" and b.get("id") not in tool_ids:
                        tool_ids.add(b.get("id"))
                        name = b.get("name") or "?"
                        if not name.startswith("mcp__ccd_turn"):
                            tools[name.split("__")[-1]] += 1
                    elif b.get("type") == "thinking":
                        thinking[0] += 1
                if d.get("thinkingDurationMs"):
                    think_ms.append(int(d["thinkingDurationMs"]))
            key = (m.get("id"), d.get("requestId"))
            if key != last_reply[0]:  # before the dedup: one reply spans several lines
                if last_reply[1]:
                    idle.setdefault(key, ((t - last_reply[1]).total_seconds(), ttl))
                last_reply = (key, t)
                w_all = int(u.get("cache_creation_input_tokens") or 0)
                if w_all:  # a request that only read keeps the cache it read alive, with that cache's lifetime
                    w_1h = int((u.get("cache_creation") or {}).get("ephemeral_1h_input_tokens") or 0)
                    ttl = usage_analysis.cache_ttl(w_all - w_1h, w_1h)
            if t >= start30:  # every line of the reply, before the dedup below
                r_ = reps.setdefault(key, {"model": m["model"], "parent": d.get("parentUuid"), "ts": [], "out": 0,
                                          "think": 0, "think_ms": 0, "tool_ms": 0})
                r_["ts"].append(t.timestamp())
                r_["out"] = max(r_["out"], int(u.get("output_tokens") or 0))
                r_["think"] = max(r_["think"], int((u.get("output_tokens_details") or {}).get("thinking_tokens") or 0))
                r_["think_ms"] += int(d.get("thinkingDurationMs") or 0)
                r_["tool_ms"] += int(d.get("toolInputStreamMs") or 0)
            if key in seen:
                continue
            seen.add(key)
            app = "Desktop" if d.get("entrypoint") == "claude-desktop" else "CLI"
            r = rows[(t.date().isoformat(), m["model"], app)]
            v = [int(u.get(k) or 0) for k in fields]
            for i in range(4):
                r[i] += v[i]
            r[4] += 1
            if t >= start30:
                hours[t.hour][0] += 1
                hours[t.hour][1] += v[1]
                weekdays[t.weekday()] += 1
                proj = os.path.relpath(path, root).split(os.sep)[0]
                proj = proj[len(home_prefix):].lstrip("-") if proj.startswith(home_prefix) else proj
                proj = re.sub(r"--claude-worktrees-.*|-scratchpad-.*|-wt-.*", "", proj)  # fold worktrees into their repo
                projects[proj or "~"][0] += sum(v)
                projects[proj or "~"][1] += 1
                if d.get("isSidechain"):
                    sub_replies[0] += 1
                else:
                    sess = sessions[d.get("sessionId") or path]
                    sess[0] += 1
                    sess_times[d.get("sessionId") or path].append(t.timestamp())
                    sess[1], sess[2] = proj or "~", t.date().isoformat()
                day, context = t.date().isoformat(), v[0] + v[2] + v[3]
                rewrite = usage_analysis.is_rewrite(*idle.get(key, (None, ttl)), v[3], context)
                health = None
                if day in week_days:
                    if d.get("isSidechain"):
                        kind = kind or agent_type(path)
                    health = an_health[(day, kind if d.get("isSidechain") else usage_analysis.MAIN)]
                    health[3] += v[3]
                    health[4] += context
                ins["stop_" + str(m.get("stop_reason"))] += 1
                ins["thinking_tokens"] += int((u.get("output_tokens_details") or {}).get("thinking_tokens") or 0)
                cc = u.get("cache_creation") or {}
                ins["write_1h"] += int(cc.get("ephemeral_1h_input_tokens") or 0)
                ins["write_5m"] += int(cc.get("ephemeral_5m_input_tokens") or 0)
                if t.date().isoformat() == today_iso:
                    hm = t.strftime("%H:%M")
                    today_span[0] = min(today_span[0] or hm, hm)
                    today_span[1] = max(today_span[1] or hm, hm)
                apps[app] += v[0] + v[1]
                if v[1] > longest[0]:
                    longest[:] = [v[1], t.date().isoformat()]
                price = API_PRICES.get(m["model"])
                if price:
                    # Haiku 5.5 charges more for a request whose whole prompt (input + cache) is over the threshold.
                    if m["model"] in LONG_PRICES and LONG_AT and v[0] + v[2] + v[3] > LONG_AT:
                        price = LONG_PRICES[m["model"]]
                    pin, pw5, pw1, phit, pout = price
                    w1h = int((u.get("cache_creation") or {}).get("ephemeral_1h_input_tokens") or 0)
                    w5m = max(0, v[2] - w1h)
                    c = (v[0] * pin + v[1] * pout + w5m * pw5 + w1h * pw1 + v[3] * phit) / 1e6
                    cost[0] += c
                    side = bool(d.get("isSidechain"))
                    write_usd = (w5m * pw5 + w1h * pw1) / 1e6
                    if health:
                        health[0] += c
                        health[1] += write_usd if rewrite else 0
                        health[2] += rewrite
                    for k in ("today", "last30") if t.date().isoformat() == today_iso else ("last30",):
                        an[k]["cost"] += c
                        an[k]["sub" if side else "main"] += c
                        an[k]["write"] += write_usd
                        an[k]["read"] += v[3] * phit / 1e6
                        an[k]["output"] += v[1] * pout / 1e6
                        an[k]["rewrite_n"] += rewrite
                        an[k]["rewrite_usd"] += write_usd if rewrite else 0
                    if t.date().isoformat() == today_iso:
                        an_models[m["model"]][0] += c
                        an_models[m["model"]][1] += 1
                        an_sessions[d.get("sessionId") or path] += c
                    h = an_hours[t.replace(minute=0, second=0, microsecond=0)]
                    h[0] += c
                    h[1] += v[0] + v[1]
                    cost_day[t.date().isoformat()] += c
                    cost_model[m["model"]] += c
                    cost[1] += ((v[0] + v[2] + v[3]) * pin + v[1] * pout) / 1e6
                else:
                    unpriced.add(m["model"])
    add_speeds(reps, uuid_ts)
# Claude Code deletes transcripts after cleanupPeriodDays (30 by default), so the CSV doubles as a ledger:
# a day already counted keeps its larger value instead of shrinking when its transcripts are cleaned up.
if os.path.exists(out):
    with open(out, newline="") as f:
        for rec in csv.DictReader(f):
            key = (rec["date"], rec["model"], rec["app"])
            old = [int(rec[k]) for k in ("input", "output", "cache_write", "cache_read", "replies")]
            cur = rows.get(key)
            if cur is None or sum(old[:4]) > sum(cur[:4]):
                rows[key] = old
with open(out, "w", newline="") as f:
    w = csv.writer(f)
    w.writerow(["date", "model", "app", "input", "output", "cache_write", "cache_read", "replies"])
    for (day, model, app), r in sorted(rows.items()):
        w.writerow([day, model, app, *r])

USAGE_SOURCES = [None]  # 「What's contributing to your usage?」 from the same /usage run, set by plan_limits()


def parse_usage_sources(text):
    """The /usage breakdown: per window (Last 24h, Last 7d) the request and session counts, the share of usage
    behind each pattern (they overlap) with its hint, and the top sub-agents and MCP servers."""
    wins, cur = [], None
    for line in text.splitlines():
        m = re.match(r"\s*Last (\S+) · ([\d,]+) requests? · ([\d,]+) sessions?\s*$", line)
        if m:
            cur = {"window": m.group(1), "requests": int(m.group(2).replace(",", "")),
                   "sessions": int(m.group(3).replace(",", "")), "items": [], "subagents": [], "mcp": []}
            wins.append(cur)
            continue
        if cur is None:
            continue
        m = re.match(r"\s*Top (subagents|MCP servers): (.+?)\s*$", line)
        if m:
            cur["subagents" if m.group(1) == "subagents" else "mcp"] = [
                [n.strip(), int(v)] for n, v in re.findall(r"\s*([^,]+?) (\d+)%", m.group(2))]
            continue
        m = re.match(r"\s*(\d+)%\s+(.+?)\s*$", line)
        if m:
            title, _, hint = m.group(2).partition(" · ")
            cur["items"].append({"pct": int(m.group(1)), "title": title.strip(), "hint": hint.strip()})
    return wins


def subscribed_plan():
    try:
        with open(os.path.expanduser("~/.claude.json")) as f:
            return usage_analysis.subscription(json.load(f).get("oauthAccount"))
    except (OSError, ValueError, AttributeError):
        return None


def plan_limits():
    """5-hour and weekly plan limits, read with Claude Code's own /usage command.

    Claude Code handles its sign-in (and refreshes it) itself; this script never touches the credentials.
    --no-session-persistence keeps it from leaving a transcript every run. Returns [] when unavailable.
    """
    import subprocess
    import shutil
    # launchd starts with a bare PATH, so look in the usual install places too.
    claude = next((c for c in (os.path.expanduser("~/.local/bin/claude"), "/opt/homebrew/bin/claude", "/usr/local/bin/claude",
                               shutil.which("claude")) if c and os.path.exists(c)), None)
    if not claude:
        print("plan_limits: claude CLI not found, using Claude Desktop's last sample", file=sys.stderr)
        return desktop_limits()
    try:
        r = subprocess.run([claude, "-p", "/usage", "--no-session-persistence"], capture_output=True, text=True,
                           timeout=180, cwd=os.path.expanduser("~/.claude/token-usage"))
    except (OSError, subprocess.TimeoutExpired) as e:
        print("plan_limits:", e, file=sys.stderr)
        return recent_limits() or desktop_limits()
    try:
        USAGE_SOURCES[0] = parse_usage_sources(r.stdout) or None
    except Exception as e:  # noqa: BLE001 - the breakdown is optional
        print("usage_sources:", e, file=sys.stderr)
    out = []
    for line in r.stdout.splitlines():
        # Newer CLIs add progress fields between "used" and "resets" (「· 1h 6m of 5h」「· day 6 of 7」): skip them.
        m = re.match(r"\s*Current (session|week \(([^)]+)\)): (\d+)% used(?: · (?!resets )[^·]*?)*"
                     r"(?: · resets (.+?)(?: \(([^)]+)\))?)?\s*$", line)
        if not m:
            continue
        label = "5 小時" if m.group(1) == "session" else ("每週" if m.group(2) == "all models" else "每週 " + m.group(2))
        resets = usage_analysis.parse_reset(m.group(4), now) if m.group(4) else None
        out.append({"label": label, "percent": int(m.group(3)), "resets": resets, "resets_text": m.group(4),
                    "source": "cli", "at": now.isoformat(timespec="minutes")})
    if not out:
        print("plan_limits: no limits in /usage output (exit %s), using the last good reading or Claude Desktop's sample"
              % r.returncode, file=sys.stderr)
        return recent_limits() or desktop_limits()
    try:  # a local copy (not on iCloud Drive) for the next run to fall back on
        with open(LIMITS_CACHE + ".tmp", "w") as f:
            json.dump(out, f)
        os.replace(LIMITS_CACHE + ".tmp", LIMITS_CACHE)
    except OSError:
        pass
    return out


LIMITS_CACHE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "limits-cache.json")
RECENT_S = 1800


def recent_limits():
    """When /usage fails once, the last /usage reading is far closer to the truth than Desktop's sample, which is only
    saved when its usage card is shown and can be many hours old. Used while it is under 30 minutes old and its
    window has not reset; it keeps source "cli" and its own "at"."""
    try:
        with open(LIMITS_CACHE) as f:
            last = json.load(f)
        out = []
        for x in last:
            at = datetime.datetime.fromisoformat(x["at"])
            if (now - at).total_seconds() > RECENT_S:
                return []
            if not x.get("resets") and x.get("resets_text"):  # saved by a version that could not read it
                x["resets"] = usage_analysis.parse_reset(x["resets_text"], at)
            if x.get("resets") and datetime.datetime.fromisoformat(x["resets"]) <= now:
                continue  # that window has reset since: its percentage is no longer true
            out.append(x)
        return out
    except (OSError, ValueError, KeyError, TypeError):
        return []


def desktop_limits():
    """Fallback: the last plan-usage sample Claude Desktop saved (only when its usage card was shown)."""
    try:
        with open(os.path.expanduser("~/Library/Application Support/Claude/plan-usage-history.json")) as f:
            last = (json.load(f).get("samples") or [])[-1]
    except (OSError, ValueError, IndexError):
        return []
    t = datetime.datetime.fromtimestamp(last["t"] / 1000).astimezone()
    at = t.isoformat(timespec="minutes")
    u = last.get("u") or {}
    age = (now - t).total_seconds()
    # A 5-hour figure older than 5 hours (or a weekly one older than a week) belongs to a window that has
    # certainly reset since, so it would only mislead (for example an old 100%): leave it out.
    return [{"label": label, "percent": int(u[key]), "resets": None, "resets_text": None, "source": "desktop", "at": at}
            for key, label, life in (("fh", "5 小時", 5 * 3600), ("sd", "每週", 7 * 86400)) if key in u and age < life]


def read_savings():
    """Token-saving reference numbers (savings_snapshot.py). Refreshed at most hourly; a failure never stops the export."""
    path = os.path.expanduser(os.environ.get("USAGE_SAVINGS_OUT", "~/.claude/token-usage/savings.json"))
    try:
        if os.environ.get("USAGE_SAVINGS", "1") != "0" and (not os.path.exists(path) or time.time() - os.path.getmtime(path) > 3600):
            import subprocess
            subprocess.run([sys.executable, os.path.join(os.path.dirname(os.path.abspath(__file__)), "savings_snapshot.py")],
                           timeout=90, capture_output=True)
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except Exception as e:  # noqa: BLE001
        print("savings:", repr(e)[:120], file=sys.stderr)
        return None


def read_heartbeat():
    try:
        with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "heartbeat.json")) as f:
            hb = json.load(f)
        hb["events"] = hb.get("events", [])[-5:]
        return hb
    except (OSError, ValueError):
        return None


BG_DONE = re.compile(r"<task-id>([^<]+)</task-id>.*?<status>([^<]+)</status>")
UNREAD_HIDE_MS = 24 * 3600e3  # 「有新回覆」 older than this is no longer listed
remote = [0]  # recent sessions reachable through Remote Control, set by live_sessions()
bg_tasks, bg_recent = [], []  # running background tasks, and ones that finished in the last hour (the 背景 page)
TS = re.compile(r'"timestamp":"([^"]+)"')


def workflow_plan(script_path):
    """Phase titles a Workflow script declares in its meta block (in order), so phases not started yet show too."""
    try:
        with open(script_path, encoding="utf-8") as f:
            head = f.read(20000)
        meta = head[head.index("phases"):head.index("]", head.index("phases"))]
        return re.findall(r"title:\s*['\"]([^'\"]+)['\"]", meta)
    except (OSError, ValueError):
        return []


def workflow_progress(transcript_dir):
    """A Workflow run's progress from its journal: agents done and started, what each phase has done,
    which agents are running now (their labels) and how many returned no result. None when unreadable."""
    try:
        started, done, failed = {}, set(), 0
        with open(os.path.join(transcript_dir, "journal.jsonl")) as f:
            for line in f:
                o = json.loads(line)
                if o.get("type") == "started":
                    started[o.get("key")] = (o.get("label") or "", o.get("phase") or "")
                elif o.get("type") == "result":
                    done.add(o.get("key"))
                    if o.get("result") is None:
                        failed += 1
        phases = []
        for label, ph in started.values():
            if ph and ph not in [p["name"] for p in phases]:
                phases.append({"name": ph, "done": 0, "total": 0})
        for key, (label, ph) in started.items():
            for p in phases:
                if p["name"] == ph:
                    p["total"] += 1
                    p["done"] += key in done
        running = [label for key, (label, ph) in started.items() if key not in done]
        current = next((ph for key, (label, ph) in reversed(list(started.items())) if key not in done and ph), "")
        return {"done": len(done & set(started)), "total": len(started), "failed": failed,
                "phase": current, "phases": phases, "running": running[:8]}
    except (OSError, ValueError, TypeError):
        return None


def seen_on_phone(meta):
    """The person drives this session from the phone (Remote Control): the Mac's focus time says nothing about
    whether a reply was read, so a reply that follows their last phone message counts as seen there."""
    frame = meta.get("latestUserFrameAt") or 0
    return bool(meta.get("steeredByRemoteClient")) and frame > (meta.get("lastFocusedAt") or 0)


def display_title(title):
    """Put a fork marker first, so a title cut short on the widget still shows it is a fork."""
    t = (title or "").strip() or "（未命名）"
    if t.endswith("(fork)"):
        t = "fork・" + t[:-len("(fork)")].rstrip()
    return t


BG_CACHE_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "bg-scan-cache.json")
try:
    with open(BG_CACHE_PATH) as f:
        bg_cache = json.load(f)
except (OSError, ValueError):
    bg_cache = {}


def scan_background(tp):
    """Background tasks of one transcript, read incrementally: each run continues where the last one stopped,
    so a task launched hours (and many megabytes) ago is still known. The first read covers the last 512 MB (once per transcript)."""
    size = os.path.getsize(tp)
    c = bg_cache.get(tp)
    fresh = not c or c.get("offset", 0) > size
    if fresh:
        c = {"offset": max(0, size - 512_000_000), "bg": {}, "info": {}, "uses": {}, "recent": []}
    with open(tp, "rb") as f:
        f.seek(c["offset"])
        chunk = f.read(size - c["offset"])
    if fresh and c["offset"] > 0:
        cut = chunk.find(b"\n") + 1  # start at a whole line
        chunk, c["offset"] = chunk[cut:], c["offset"] + cut
    end = chunk.rfind(b"\n") + 1  # leave a half-written last line for the next run
    c["offset"] += end
    for raw in chunk[:end].splitlines():
        if b"<task-notification>" in raw:
            line = raw.decode("utf-8", "ignore")
            m = TS.search(line)
            for tid, st in BG_DONE.findall(line):
                if st in ("running", "started"):
                    continue
                c["bg"].pop(tid, None)
                if tid in c["info"] and m:
                    ended = datetime.datetime.fromisoformat(m.group(1).replace("Z", "+00:00")).astimezone()
                    t = {k: v for k, v in c["info"].pop(tid).items() if k not in ("dir", "script")}
                    c["recent"].append(dict(t, status=st, ended=ended.isoformat(timespec="minutes")))
        # Commands the app moves to the background on its own (long-running, or "backgroundedToDeliverMessage") were
        # launched without run_in_background, so every Bash call's description is kept to label them later.
        if b'"run_in_background":true' in raw or b'"name":"Agent"' in raw or b'"name":"Workflow"' in raw or b'"name":"Bash"' in raw:
            try:
                d = json.loads(raw)
                for b in ((d.get("message") or {}).get("content") or []):
                    if isinstance(b, dict) and b.get("type") == "tool_use":
                        inp = b.get("input") or {}
                        c["uses"][b.get("id")] = inp.get("description") or str(inp.get("command") or "")[:80]
            except (ValueError, TypeError, AttributeError):
                pass
        if b'"backgroundTaskId"' in raw or b'"isAsync":true' in raw or b'"async_launched"' in raw:
            try:
                d = json.loads(raw)
                r = d.get("toolUseResult") or {}
                tid, kind = r.get("backgroundTaskId"), "bash"
                if not tid and r.get("isAsync"):
                    tid, kind = r.get("agentId"), "agent"
                if not tid and r.get("status") == "async_launched":
                    # taskType local_workflow / local_agent / local_bash
                    tid = r.get("taskId")
                    kind = {"local_workflow": "workflow", "local_agent": "agent"}.get(r.get("taskType"), "bash")
                if not tid or d.get("isSidechain"):
                    continue
                at = datetime.datetime.fromisoformat(d["timestamp"].replace("Z", "+00:00")).astimezone()
                content = (d.get("message") or {}).get("content")
                use_id = content[0].get("tool_use_id") if isinstance(content, list) and content else None
                label = (r.get("summary") if kind == "workflow" else None) or r.get("description") \
                    or c["uses"].get(use_id) or ""
                c["bg"][tid] = kind
                c["info"][tid] = {"kind": kind, "label": " ".join(str(label).split())[:80],
                                  "started": at.isoformat(timespec="minutes"),
                                  "dir": r.get("transcriptDir") if kind == "workflow" else None,
                                  "script": r.get("scriptPath") if kind == "workflow" else None}
            except (ValueError, KeyError, TypeError, AttributeError):
                pass
    # Forget what can no longer matter: launches older than a day, finishes older than an hour, old descriptions.
    for tid in [t for t, v in c["info"].items()
                if (now - datetime.datetime.fromisoformat(v["started"])).total_seconds() > 86400]:
        c["info"].pop(tid, None)
        c["bg"].pop(tid, None)
    c["recent"] = [t for t in c["recent"] if (now - datetime.datetime.fromisoformat(t["ended"])).total_seconds() < 3600]
    c["uses"] = dict(list(c["uses"].items())[-300:])
    bg_cache[tp] = c
    return c


def agent_counts():
    """How many sub-agents ran: one transcript file (agent-*.jsonl) per agent, Agent tool and Workflow alike."""
    today0 = now.replace(hour=0, minute=0, second=0, microsecond=0).timestamp()
    t30 = (now - datetime.timedelta(days=30)).timestamp()
    out = {"today": 0, "d30": 0}
    for p in glob.glob(root + "/*/*/subagents/**/agent-*.jsonl", recursive=True):
        try:
            st = os.stat(p)
        except OSError:
            continue
        born = getattr(st, "st_birthtime", st.st_mtime)
        if born >= t30:
            out["d30"] += 1
            if born >= today0:
                out["today"] += 1
    return out


def session_times():
    """Per-session time over the last 30 days: span (first to last reply), active time (gaps of at most 15 minutes
    between replies count as working), and the longest uninterrupted stretch. Titles come from the Claude app."""
    titles, archived_ids = {}, set()
    for mp in glob.glob(os.path.expanduser("~/Library/Application Support/Claude/claude-code-sessions/*/*/local_*.json")):
        try:
            with open(mp) as f:
                m = json.load(f)
            for cli in {m.get("cliSessionId"), m.get("lastAssistantCliSessionId")} - {None, ""}:
                titles[cli] = display_title(m.get("title"))
                if m.get("isArchived"):
                    archived_ids.add(cli)
        except (OSError, ValueError):
            pass
    today0 = now.replace(hour=0, minute=0, second=0, microsecond=0).timestamp()
    rows, today_active, best_stretch = [], 0.0, (0.0, None, None)
    for sid, ts in sess_times.items():
        ts.sort()
        active, stretch, run_start = 0.0, 0.0, ts[0]
        for a, b in zip(ts, ts[1:]):
            gap = b - a
            if gap <= 900:
                active += gap
                if b >= today0:
                    today_active += gap if a >= today0 else b - today0
            else:
                stretch = max(stretch, a - run_start)
                run_start = b
        stretch = max(stretch, ts[-1] - run_start)
        title = titles.get(sid)
        proj = (sessions.get(sid) or [0, "", ""])[1]
        if stretch > best_stretch[0] and sid not in archived_ids:
            best_stretch = (stretch, title or proj, datetime.datetime.fromtimestamp(ts[-1]).astimezone().date().isoformat())
        rows.append({"id": sid, "title": title or proj or "（未命名）", "replies": len(ts),
                     "first": datetime.datetime.fromtimestamp(ts[0]).astimezone().isoformat(timespec="minutes"),
                     "last": datetime.datetime.fromtimestamp(ts[-1]).astimezone().isoformat(timespec="minutes"),
                     "span_min": round((ts[-1] - ts[0]) / 60), "active_min": round(active / 60),
                     "stretch_min": round(stretch / 60)})
    # Turns: from your prompt to Claude's last reply before your next prompt (a reply after a long silence,
    # e.g. a scheduled wake-up, is still the same turn). Only turns with at least one reply count.
    turns = []
    for sid, ps in prompt_times.items():
        rs = sorted(sess_times.get(sid) or [])
        if not rs:
            continue
        ps = sorted(ps)
        title = titles.get(sid) or (sessions.get(sid) or [0, ""])[1] or "（未命名）"
        for i, p0 in enumerate(ps):
            p1 = ps[i + 1] if i + 1 < len(ps) else float("inf")
            end = None
            for r in rs:
                if p0 <= r < p1:
                    end = r
            if end:
                turns.append((end - p0, title, p0, sid))
    turns.sort(key=lambda x: -x[0])
    durs = sorted(x[0] for x in turns)
    today_turns = [x for x in turns if x[2] >= today0]
    turn_stats = {"count": len(turns), "median_sec": round(durs[len(durs) // 2]) if durs else 0,
                  "p90_sec": round(durs[int(len(durs) * 0.9)]) if durs else 0,
                  "today_count": len(today_turns),
                  "today_longest_sec": round(max((x[0] for x in today_turns), default=0)),
                  "longest": [{"sec": round(x[0]), "title": x[1],
                               "at": datetime.datetime.fromtimestamp(x[2]).astimezone().isoformat(timespec="minutes")}
                              for x in usage_analysis.listed(turns, archived_ids, lambda x: x[3], 5)]}
    rows.sort(key=lambda r: -r["active_min"])
    act = [r["active_min"] for r in rows if r["replies"] >= 3]
    return {"top": [{k: v for k, v in r.items() if k != "id"}
                    for r in usage_analysis.listed(rows, archived_ids, lambda r: r["id"], 6)], "count": len(rows), "today_active_min": round(today_active / 60),
            "total_active_min": sum(r["active_min"] for r in rows),
            "median_active_min": sorted(act)[len(act) // 2] if act else 0,
            "longest_stretch": {"min": round(best_stretch[0] / 60), "title": best_stretch[1], "date": best_stretch[2]},
            "turns": turn_stats}


def task_alive(cli, tid, task):
    """A task counts as running while its output file exists (a restart clears the temp folder) and something
    still writes to it: a task killed without a finish notice goes quiet. A Workflow's own output file stays
    empty while it runs, so its journal is checked instead."""
    out = glob.glob("/private/tmp/claude-*/*/%s/tasks/%s.output" % (cli, tid))
    if not out:
        return False
    watch = out[0]
    if task and task.get("dir") and os.path.exists(os.path.join(task["dir"], "journal.jsonl")):
        watch = os.path.join(task["dir"], "journal.jsonl")
    try:
        quiet = now.timestamp() - max(os.path.getmtime(watch), os.path.getctime(watch))
    except OSError:
        return False
    return quiet < 3 * 3600


def live_sessions():
    """Claude Desktop Code-tab sessions that are running or waiting on the user, for the status page.

    Reads the app's own session records (an internal format that may change) and the tail of each
    session's transcript. Never raises: the status page is optional.
    """
    out = []
    remote[0] = 0
    del bg_tasks[:], bg_recent[:]
    base = os.path.expanduser("~/Library/Application Support/Claude/claude-code-sessions")
    now_ms = now.timestamp() * 1000
    for meta_path in glob.glob(base + "/*/*/local_*.json"):
        try:
            with open(meta_path) as f:
                meta = json.load(f)
            last = meta.get("lastActivityAt") or 0
            if now_ms - last > 7 * 86400e3:
                continue
            if meta.get("isArchived"):
                continue  # archived sessions are never listed
            # Remote Control: switched on for this session, or left at the default and eligible for it.
            rc = meta.get("remoteControlUserEnabled")
            if rc or (rc is None and meta.get("remoteControlAutoEligible")):
                remote[0] += 1
            cli = meta.get("cliSessionId")
            found = glob.glob(root + "/*/" + cli + ".jsonl") if cli else []
            state, ask = "idle", ""
            if found:
                tp = found[0]
                idle_min = (now.timestamp() - os.path.getmtime(tp)) / 60
                with open(tp, "rb") as f:
                    f.seek(max(0, os.path.getsize(tp) - 1_500_000))
                    lines = f.read().decode("utf-8", "ignore").splitlines()[1:]
                last_asst, pending, turn_started = None, {}, None
                context = 0
                # Background tasks come from an incremental scan of the whole transcript (a long session's launch
                # line can be far before the tail read below).
                scan = scan_background(tp)
                bg = dict(scan["bg"])
                info = {t: dict(v, session=display_title(meta.get("title"))) for t, v in scan["info"].items()}
                for t in scan["recent"]:
                    if (now - datetime.datetime.fromisoformat(t["ended"])).total_seconds() < 3600:
                        bg_recent.append(dict(t, session=display_title(meta.get("title"))))
                for line in lines:
                    if '"type":"assistant"' not in line and '"type":"user"' not in line:
                        continue
                    try:
                        d = json.loads(line)
                    except ValueError:
                        continue
                    if d.get("isSidechain"):
                        continue
                    content = (d.get("message") or {}).get("content")
                    if d.get("type") == "assistant":
                        last_asst = d["message"]
                        if last_asst.get("model") != "<synthetic>":  # an error notice, not a request
                            context = usage_analysis.context_tokens(last_asst.get("usage")) or context
                        for b in content or []:
                            if isinstance(b, dict) and b.get("type") == "tool_use":
                                pending[b.get("id")] = b
                                if b.get("name", "").endswith("wrap_up"):
                                    inp = b.get("input") or {}
                                    ask = inp.get("ask") or ""
                    elif isinstance(content, list):
                        for b in content:
                            if isinstance(b, dict) and b.get("type") == "tool_result":
                                pending.pop(b.get("tool_use_id"), None)
                    else:
                        ask = ""  # a new user prompt starts a new turn
                        if not d.get("isMeta"):
                            turn_started = d.get("timestamp")
                # A task that died with its Claude process never reports back; its output file under the
                # temp folder is gone after a restart, so only count tasks whose file is still there.
                running_bg = [t for t in bg if task_alive(cli, t, info.get(t))]
                names = [b.get("name") or "" for b in pending.values()]
                ended = last_asst is not None and last_asst.get("stop_reason") == "end_turn" and not pending
                if any(n in ("AskUserQuestion", "ExitPlanMode") for n in names):
                    state = "question"
                elif pending and idle_min > 2 and not any(n in ("Bash", "Agent", "Workflow", "Monitor") for n in names):
                    state = "approval"
                elif not ended and idle_min < 15:
                    state = "running"
                elif ended and ask:
                    state = "decide"
                elif ended and (meta.get("lastFocusedAt") or 0) < (meta.get("lastTurnEdgeAt") or 0) \
                        and not seen_on_phone(meta) \
                        and now_ms - (meta.get("lastTurnEdgeAt") or 0) < UNREAD_HIDE_MS:
                    state = "unread"  # a reply left unopened for over a day drops off the widget
            if meta.get("interruptedAwaitingPerson") and state == "idle":
                state = "decide"
            bg_n = len(running_bg) if found else 0
            if state == "idle" and bg_n:
                state = "running"  # the turn ended but background tasks are still working
            if state == "idle":
                continue
            kinds = {}
            for t in (running_bg if found else []):
                kinds[bg[t]] = kinds.get(bg[t], 0) + 1
                task = dict(info.get(t) or {"session": display_title(meta.get("title")), "kind": bg[t], "label": "",
                                            "started": None, "dir": None})
                prog = workflow_progress(task["dir"]) if task.get("dir") else None
                if prog:
                    task["agents_done"], task["agents_total"] = prog["done"], prog["total"]
                    known = [p["name"] for p in prog["phases"]]
                    for name in workflow_plan(task.get("script") or ""):
                        if name not in known:
                            prog["phases"].append({"name": name, "done": 0, "total": 0})
                    task["workflow"] = {k: prog[k] for k in ("failed", "phase", "phases", "running")}
                task.pop("dir", None)
                task.pop("script", None)
                bg_tasks.append(task)
            out.append({"title": display_title(meta.get("title")), "state": state, "ask": ask[:80], "bg": bg_n,
                        "bg_kinds": kinds, "context": context if found else 0,  # tokens the last request sent
                        # When the turn now running (or last run) began: your last prompt in the transcript tail.
                        "turn_started": datetime.datetime.fromisoformat(turn_started.replace("Z", "+00:00")).astimezone()
                        .isoformat(timespec="minutes") if found and turn_started else None,
                        "bridge": (meta.get("bridgeSessionIds") or [""])[-1] if (rc or (rc is None and meta.get("remoteControlAutoEligible"))) else "",
                        "at": datetime.datetime.fromtimestamp(last / 1000).astimezone().isoformat(timespec="minutes")})
        except Exception as e:  # noqa: BLE001 - one bad record must not stop the export
            print("live_sessions:", meta_path, e, file=sys.stderr)
    try:
        with open(BG_CACHE_PATH + ".tmp", "w") as f:
            json.dump({k: v for k, v in bg_cache.items() if os.path.exists(k)}, f)
        os.replace(BG_CACHE_PATH + ".tmp", BG_CACHE_PATH)
    except OSError as e:
        print("bg cache:", e, file=sys.stderr)
    order = {"question": 0, "approval": 1, "decide": 2, "unread": 3, "running": 4}
    return sorted(out, key=lambda x: (order[x["state"]], x["at"]), reverse=False)


# The phone's 「同步對話文字」 switch. It is a file that exists or not: under launchd, opening a file the phone wrote in
# iCloud fails ("Resource deadlock avoided"), but checking that it exists works.
TEXT_FLAG = "claude-usage-sync-text.flag"
CODEX_TEXT_FLAG = "codex-usage-sync-text.flag"  # the Codex script has its own switch
# The same switch kept on the Mac, so the backup does not depend on the phone: `touch ~/.claude/token-usage/sync-text.on`.
MAC_TEXT_FLAG = os.path.join(os.path.dirname(os.path.abspath(__file__)), "sync-text.on")


def transcript_sizes(with_text=False):
    """Recent Desktop Code sessions with the size of their transcript, for the 紀錄 page: Export refuses a transcript
    over 200 MB (decimal, the .jsonl alone), and the page warns before that. Sizes come from os.stat only.

    with_text (phone setting 「同步對話文字」, off by default): also the last few messages you and Claude wrote,
    taken from the transcript's last 1.5 MB, never tool output. Returned separately so claude-usage.json stays small.
    """
    out, texts = [], {}
    for meta_path in glob.glob(os.path.expanduser("~/Library/Application Support/Claude/claude-code-sessions")
                               + "/*/*/local_*.json"):
        try:
            with open(meta_path) as f:
                meta = json.load(f)
            if meta.get("isArchived") or now.timestamp() * 1000 - (meta.get("lastActivityAt") or 0) > 14 * 86400e3:
                continue
            clis = [c for c in dict.fromkeys([meta.get("cliSessionId"), meta.get("lastAssistantCliSessionId")]) if c]
            files = [p for c in clis for p in glob.glob(root + "/*/" + c + ".jsonl")]
            if not files:
                continue
            tp = max(files, key=os.path.getmtime)
            size = max(os.path.getsize(p) for p in files)
            sid = meta.get("sessionId") or ""
            # The app's own last-activity time: file times move when something touches every transcript at once.
            last = (meta.get("lastActivityAt") or 0) / 1000 or os.path.getmtime(tp)
            out.append({"id": sid, "title": display_title(meta.get("title")), "mb": round(size / 1e6, 1),
                        "cwd": os.path.basename(meta.get("cwd") or ""), "dir": meta.get("cwd") or "", "path": tp,
                        "at": datetime.datetime.fromtimestamp(last).astimezone().isoformat(timespec="minutes")})
            if with_text:
                texts[sid] = tail_messages(tp)
                texts[sid]["title"], texts[sid]["dir"], texts[sid]["path"] = display_title(meta.get("title")), \
                    meta.get("cwd") or "", tp
        except Exception as e:  # noqa: BLE001 - one bad record must not stop the export
            print("transcript_sizes:", meta_path, e, file=sys.stderr)
    out.sort(key=lambda x: x["at"], reverse=True)
    out = out[:20]
    keep = {x["id"] for x in out}
    return out, {k: v for k, v in texts.items() if k in keep}


def tail_messages(tp, n=12, cap=1200, report_cap=4000):
    """From the transcript's last 1.5 MB (main thread, text only): the last n messages you and Claude wrote, plus a
    handoff that works without the Mac or the skill: your last 3 instructions and Claude's last long reply."""
    with open(tp, "rb") as f:
        f.seek(max(0, os.path.getsize(tp) - 1_500_000))
        lines = f.read().decode("utf-8", "ignore").splitlines()[1:]
    full = []
    for line in lines:
        if '"type":"user"' not in line and '"type":"assistant"' not in line:
            continue
        try:
            d = json.loads(line)
        except ValueError:
            continue
        if d.get("isSidechain"):
            continue
        c = (d.get("message") or {}).get("content")
        txt = c if isinstance(c, str) else "\n".join(
            b.get("text", "") for b in (c or []) if isinstance(b, dict) and b.get("type") == "text")
        txt = txt.strip()
        if not txt or (d.get("type") == "user" and (txt.startswith("<") or "sent a message" in txt[:80]
                                                     or txt.startswith("This session is being continued"))):
            continue
        full.append({"role": "you" if d.get("type") == "user" else "claude", "at": (d.get("timestamp") or "")[:16],
                     "text": txt})
    yours = [m for m in full if m["role"] == "you"][-3:]
    reports = [m for m in full if m["role"] == "claude" and len(m["text"]) > 200]
    report = dict(reports[-1], text=reports[-1]["text"][:report_cap]) if reports else None
    short = [dict(m, text=m["text"][:cap] + ("…" if len(m["text"]) > cap else "")) for m in full[-n:]]
    return {"messages": short, "handoff": {"you": [dict(m, text=m["text"][:2000]) for m in yours], "report": report}}


# Compact summary for the iPhone widget (Scriptable reads it from iCloud Drive).
widget_dir = os.path.expanduser(os.environ.get(
    "USAGE_WIDGET_DIR", "~/Library/Mobile Documents/iCloud~dk~simonbs~Scriptable/Documents"))
if os.path.isdir(widget_dir):
    # Two independent Scriptable scripts, each with its own data file: "Claude Token 用量" (claude-usage.json) and
    # "Codex Token 用量" (codex-usage.json). If Scriptable was set up after install.sh ran, put each script there now
    # (install.sh keeps a copy here). One copy per page, named "<script>・<頁名>": in the widget's Script picker the user
    # chooses the page instead of typing a Parameter. The copies follow the main script in iCloud (also after an
    # in-app update) and are rewritten only when their content differs. USAGE_WIDGET_PAGE_SCRIPTS=0 turns this off.
    here = os.path.dirname(os.path.abspath(__file__))
    # Numbered so the Script picker lists them in this order.
    CLAUDE_PAGES = ("01 總覽", "02 額度", "03 小克", "04 背景", "05 時間", "06 紀錄", "07 費用", "08 分析", "09 來源",
                    "10 方案",
                    "11 日曆", "12 速度", "13 洞察", "14 趣味")
    CODEX_PAGES = ("01 額度", "02 紀錄", "03 費用", "04 方案")
    ANTIGRAVITY_PAGES = ("01 分析", "02 方案")
    # Page copies of earlier versions, removed once; only files that are our own script (they hold pageFromName).
    OLD_PAGES = {"Claude Token 用量": "趣味 更多 狀態 寵物 額度 日曆 洞察 速度 費用 背景 時間 流程 紀錄 來源 總覽 節省 分析 Codex".split()
                 + ["10 節省", "15 花絮"],
                 "Codex Token 用量": "分析 總覽 額度 速度 費用 日曆 洞察 紀錄".split() + ["04 日曆", "05 速度", "06 洞察"],
                 "Antigravity Token 用量": "分析 總覽 速度 日曆 洞察".split() + ["02 日曆"]}
    for name, old in OLD_PAGES.items():
        for page in old:
            copy = os.path.join(widget_dir, "%s・%s.js" % (name, page))
            try:
                with open(copy, encoding="utf-8") as f:
                    if "pageFromName" not in f.read():
                        continue
                os.remove(copy)
            except OSError:
                pass
    for name, pages in (("Claude Token 用量", CLAUDE_PAGES), ("Codex Token 用量", CODEX_PAGES),
                        ("Antigravity Token 用量", ANTIGRAVITY_PAGES)):
        script_src = os.path.join(here, name + ".js")
        script_dst = os.path.join(widget_dir, name + ".js")
        if os.path.exists(script_src) and not os.path.exists(script_dst):
            import shutil
            shutil.copyfile(script_src, script_dst)
        if os.environ.get("USAGE_WIDGET_PAGE_SCRIPTS", "1") == "0":
            continue
        main_code = None
        for src in (script_dst, script_src):
            try:
                with open(src, encoding="utf-8") as f:
                    main_code = f.read()
                if "Script.setWidget" in main_code and "pageFromName" in main_code:
                    break
                main_code = None
            except OSError:
                pass
        if main_code:
            for page in pages:
                copy = os.path.join(widget_dir, "%s・%s.js" % (name, page))
                try:
                    with open(copy, encoding="utf-8") as f:
                        if f.read() == main_code:
                            continue
                except OSError:
                    pass
                with open(copy, "w", encoding="utf-8") as f:
                    f.write(main_code)
    today = now.date()
    def total(lo, hi):
        t = [0, 0, 0, 0, 0]
        for (day, _, _), r in rows.items():
            if lo <= day <= hi:
                t = [a + b for a, b in zip(t, r)]
        return {"input": t[0], "output": t[1], "cache_write": t[2], "cache_read": t[3], "replies": t[4],
                "actual": t[0] + t[1], "cache": t[2] + t[3], "total": sum(t[:4])}
    d = lambda n: (today - datetime.timedelta(days=n)).isoformat()
    daily = []
    for n in range(29, -1, -1):
        x = total(d(n), d(n))
        daily.append({"date": d(n), "actual": x["actual"], "cache": x["cache"]})
    by_model = defaultdict(int)
    for (day, model, _), r in rows.items():
        if d(29) <= day:
            by_model[model] += sum(r[:4])
    summary = {"generated": now.isoformat(timespec="seconds"), "range": [d(29), d(0)],
               "last30": total(d(29), d(0)), "prev30": total(d(59), d(30)), "today": total(d(0), d(0)),
               "daily": daily, "models": sorted(by_model.items(), key=lambda kv: -kv[1])[:5]}
    active = {day for (day, _, _) in rows}
    streak = 0
    while d(streak) in active:
        streak += 1
    busiest = max(daily, key=lambda x: x["actual"])
    # Half a year of daily actual use for the calendar heat map (the CSV ledger keeps days whose
    # transcripts are gone), plus the longest run of active days ever recorded.
    per_day = defaultdict(int)
    for (day, _, _), r in rows.items():
        per_day[day] += r[0] + r[1]
    calendar = [[d(n), per_day.get(d(n), 0)] for n in range(181, -1, -1)]
    best, run, prev = 0, 0, None
    for day in sorted(k for k, v in per_day.items() if v):
        cur = datetime.date.fromisoformat(day)
        run = run + 1 if prev and (cur - prev).days == 1 else 1
        best, prev = max(best, run), cur
    # Monthly API-price estimate from the CSV ledger (it outlives the transcripts). The ledger does not
    # split cache writes by TTL, so they are priced with the last 30 days' share of 1-hour writes.
    w_all = ins["write_1h"] + ins["write_5m"]
    share_1h = ins["write_1h"] / w_all if w_all else 0
    months = defaultdict(lambda: [0.0, set()])
    for (day, model, _), r in rows.items():
        price = API_PRICES.get(model)
        if price:
            pin, pw5, pw1, phit, pout = price
            months[day[:7]][0] += (r[0] * pin + r[1] * pout + r[2] * (pw5 * (1 - share_1h) + pw1 * share_1h) + r[3] * phit) / 1e6
            months[day[:7]][1].add(day)
    summary["costs"] = {
        "daily": [[x["date"], round(cost_day.get(x["date"], 0), 2)] for x in daily],
        "models": [[k, round(v, 2)] for k, v in sorted(cost_model.items(), key=lambda kv: -kv[1])[:8]],
        "months": [[k, round(v[0], 2), len(v[1])] for k, v in sorted(months.items())[-6:]],
        "prices": PRICE_META,
    }
    summary.update({
        "calendar": calendar, "best_streak": best,
        "streak": streak, "active_days": sum(1 for x in daily if x["actual"] or x["cache"]),
        "busiest": busiest, "hours": hours, "weekdays": weekdays,
        "projects": sorted(([k, *v] for k, v in projects.items()), key=lambda x: -x[1])[:5],
        "apps": dict(apps), "longest_reply": longest,
        "cost_usd": round(cost[0], 2), "cost_nocache_usd": round(cost[1], 2), "unpriced_models": sorted(unpriced),
        "tools": sorted(tools.items(), key=lambda kv: -kv[1])[:8], "tool_calls": sum(tools.values()),
        "sessions": len(sessions), "longest_session": max(sessions.values(), default=[0, "", ""]),
        "subagent_replies": sub_replies[0], "thinking_blocks": thinking[0], "today_span": today_span,
        "insights": dict(ins, think_ms_median=sorted(think_ms)[len(think_ms) // 2] if think_ms else 0,
                         think_ms_p90=sorted(think_ms)[int(len(think_ms) * 0.9)] if think_ms else 0,
                         compact_tokens_median=sorted(compact_tokens)[len(compact_tokens) // 2] if compact_tokens else 0,
                         sub_models=sorted(sub_models.items(), key=lambda kv: -kv[1])[:5],
                         versions=[min(versions, key=lambda v: [int(x) for x in v.split(".") if x.isdigit()]),
                                   max(versions, key=lambda v: [int(x) for x in v.split(".") if x.isdigit()]), len(versions)]
                         if versions else [], branches=len(branches),
                         # [model, replies, end-to-end, generation, time to first token (s), thinking, tool input] — medians
                         speed=sorted(([k, len(v["e2e"])] + [round(sorted(v[x])[len(v[x]) // 2], 1) if v[x] else None
                                                              for x in ("e2e", "gen", "ttft", "think", "tool")]
                                       for k, v in speed.items() if len(v["e2e"]) >= 30), key=lambda x: -x[1])),
        "live": live_sessions(), "remote_sessions": remote[0], "agents": agent_counts(), "session_time": session_times(),
        "bg_tasks": sorted(bg_tasks, key=lambda t: t.get("started") or ""),
        "bg_recent": [{k: v for k, v in t.items() if k != "dir"} for t in sorted(bg_recent, key=lambda t: t["ended"], reverse=True)[:6]], "limits": plan_limits(), "plan": subscribed_plan(),
        "usage_sources": USAGE_SOURCES[0], "heartbeat": read_heartbeat(), "savings": read_savings()})
    weekly = next((x for x in summary["limits"] or [] if x.get("label") == "每週"), {})
    summary["analysis"] = {
        **{k: {n: round(an[k][n], 2) for n in ("cost", "main", "sub", "write", "read", "output", "rewrite_n",
                                              "rewrite_usd")} for k in an},
        "models_today": sorted(([k, round(v[0], 2), v[1]] for k, v in an_models.items()), key=lambda x: -x[1]),
        "top_session_usd": round(max(an_sessions.values(), default=0), 2),
        "cycles": usage_analysis.weekly_cycles(an_hours, weekly.get("resets"), start30, now),
        "health": usage_analysis.cache_health(an_health, week_days),
    }
    with_text = os.path.exists(os.path.join(widget_dir, TEXT_FLAG)) or os.path.exists(MAC_TEXT_FLAG)
    codex_with_text = os.path.exists(os.path.join(widget_dir, CODEX_TEXT_FLAG)) or os.path.exists(MAC_TEXT_FLAG)
    # Codex (OpenAI) usage from ~/.codex/sessions: counts only. A failure here must not stop the Claude export.
    cx = None
    try:
        sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
        import codex_usage
        cx = codex_usage.collect(now, fetch_prices=os.environ.get("USAGE_WIDGET_PRICE_FETCH", "1") != "0")
    except Exception as e:
        print("codex export failed:", repr(e)[:200], file=sys.stderr)
    # Antigravity Desktop usage and tok/s from ~/.gemini/antigravity/brain: counts only.
    ag = None
    try:
        sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
        import antigravity_usage
        ag = antigravity_usage.collect(now)
    except Exception as e:
        print("antigravity export failed:", repr(e)[:200], file=sys.stderr)
    summary["transcripts"], transcript_text = transcript_sizes(with_text)
    summary["transcript_text"] = with_text
    # Codex has its own files (codex-usage.json, codex-transcripts.json) read by its own Scriptable script; nothing
    # about it goes into claude-usage.json. Its own text switch (off by default; the Mac-side sync-text.on covers both): the 8 newest Codex sessions, text only.
    codex_text = {}
    if codex_with_text and cx:
        for x in cx.get("sessions", [])[:8]:
            try:
                tm = codex_usage.tail_messages(x["path"])
                if tm:
                    codex_text[x["id"]] = tm
            except Exception as e:  # noqa: BLE001
                print("codex text:", x["id"], repr(e)[:120], file=sys.stderr)
    # Conversation text only when the phone asked for it; otherwise remove an earlier copy.
    text_path = os.path.join(widget_dir, "claude-transcripts.json")
    signal.alarm(120)
    if with_text:
        with open(text_path, "w") as f:
            json.dump({"generated": now.isoformat(timespec="seconds"), "sessions": transcript_text}, f, ensure_ascii=False)
    elif os.path.exists(text_path):
        os.remove(text_path)
    signal.alarm(0)
    # Plan lists from the official pages, at most once a day each (see usage_analysis.load_plan_catalog).
    fetch = os.environ.get("USAGE_WIDGET_PRICE_FETCH", "1") != "0"
    summary["plan_catalog"] = usage_analysis.load_plan_catalog("claude", now, fetch=fetch)
    cx_plans, cx_plan = None, {}
    if cx:
        cx_plans = usage_analysis.load_plan_catalog("codex", now, fetch=fetch)
        try:
            found = codex_usage.subscribed_plan(cx_plans)
            cx_plan = {"plan": found} if found else {}
        except Exception as e:  # the plan is optional; the rest of the Codex file is still written
            print("codex plan failed:", repr(e)[:200], file=sys.stderr)
    ag_plans = usage_analysis.load_plan_catalog("antigravity", now, fetch=fetch) if ag else None
    # Written in place by the LaunchAgent. Under launchd, opening or renaming onto an iCloud Drive file
    # that another process (an interactive shell) created blocks indefinitely, so only the agent writes it;
    # the alarm turns such a hang into a failed run instead of a stuck job.
    signal.alarm(120)
    with open(os.path.join(widget_dir, "claude-usage.json"), "w") as f:
        json.dump(summary, f, ensure_ascii=False)
    signal.alarm(0)
    # Codex: its own file, written only when there is Codex data; an old copy is removed when there is none.
    cx_path = os.path.join(widget_dir, "codex-usage.json")
    cx_text_path = os.path.join(widget_dir, "codex-transcripts.json")
    signal.alarm(120)
    if cx:
        with open(cx_path, "w") as f:
            json.dump({"generated": summary["generated"], "heartbeat": summary.get("heartbeat"), "codex": cx,
                       "transcript_text": codex_with_text, "plan_catalog": cx_plans, **cx_plan}, f, ensure_ascii=False)
    elif os.path.exists(cx_path):
        os.remove(cx_path)
    if codex_with_text and cx:
        with open(cx_text_path, "w") as f:
            json.dump({"generated": now.isoformat(timespec="seconds"), "sessions": codex_text}, f, ensure_ascii=False)
    elif os.path.exists(cx_text_path):
        os.remove(cx_text_path)
    # Antigravity Desktop: its own file, written only when there is Antigravity data.
    ag_path = os.path.join(widget_dir, "antigravity-usage.json")
    if ag:
        with open(ag_path, "w") as f:
            json.dump({"generated": summary["generated"], "heartbeat": summary.get("heartbeat"), "antigravity": ag, "plan_catalog": ag_plans}, f, ensure_ascii=False)
    elif os.path.exists(ag_path):
        os.remove(ag_path)
    signal.alarm(0)
print(out, len(rows), "rows", len(seen), "replies", "generated", now.isoformat(timespec="seconds"))
