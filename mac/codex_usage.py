#!/usr/bin/env python3
"""Codex usage for the widget, read from ~/.codex/sessions/**/rollout-*.jsonl(.zst).

Only counts leave this module: tokens, speeds, cost estimates and the two rate-limit windows. No cwd, project
name, session title or prompt text is read into the output.

Events used (one JSON object per line, "timestamp" is ISO UTC):
  turn_context          payload.model                     the model of the turns that follow
  token_usage_record    payload.usage                     one model response: input_tokens (includes the cached part),
                                                          cached_input_tokens, output_tokens (includes reasoning),
                                                          reasoning_output_tokens, total_tokens = input + output
  event_msg/token_count payload.rate_limits               primary = 5-hour window, secondary = weekly window,
                                                          each used_percent, window_minutes, resets_at (epoch s)

Speed ("speed_method" in the output): a response's clock starts at the line that triggered it (your message, a tool
result or task_started: the latest such line before the response's token_usage_record) and stops at its
token_usage_record. speed = output_tokens / that time, so it includes time to first token and reasoning, like the
"end-to-end" speed of the Claude page. Responses under 100 output tokens or outside 1..600 s are left out.

Cost: an estimate at OpenAI API list prices (Standard tier) read from the official pricing page. Codex used with a
ChatGPT plan is not billed per token; this is what the same tokens would cost through the API. A model the page does
not list is "unpriced": no number is made up. Cached input is billed at the cached-input price, the rest of the input
at the input price, and a request whose input is over the long-context threshold at the long-context prices.
cache_write_input_tokens has always been 0 in the logs; if it appears it is billed at the 30-minute write price out of
the uncached input (an assumption).
"""
import datetime, glob, json, os, re, time
from collections import defaultdict

try:
    from compression import zstd  # Python 3.14+
except ImportError:  # older python: .zst files are skipped and the output says so
    zstd = None

PRICE_URL = "https://developers.openai.com/api/docs/pricing.md"
SPEED_METHOD = "output_tokens / (token_usage_record time - latest triggering line before it); output>=100, 1..600 s; p50"
PRICE_NOTE = "Estimate at OpenAI API list prices; with a ChatGPT plan Codex is not billed per token."
MIN_OUT, MIN_SEC, MAX_SEC = 100, 1, 600
HEAD = re.compile(r'"type":"(\w+)"(?:,"payload":\{"type":"(\w+)")?')


def iso_s(x):
    return datetime.datetime.fromisoformat(x.replace("Z", "+00:00")).timestamp()


def open_lines(path):
    if path.endswith(".zst"):
        if zstd is None:
            raise OSError("no compression.zstd")
        return zstd.open(path, "rt", encoding="utf-8", errors="ignore")
    return open(path, encoding="utf-8", errors="ignore")


SAME_WINDOW_S = 600  # resets_at of one window drifts by a second or two between responses


def better_window(a, b):
    """The more current of two snapshots of one limit window. Several Codex processes run at once and each logs the
    figure it last got, so a line written later can carry an older, lower percentage. Within one window the used
    percentage only grows, so: the window that resets later wins (it started after the other one); in the same window
    the higher percentage wins."""
    if not isinstance(a, dict):
        return b if isinstance(b, dict) else None
    if not isinstance(b, dict):
        return a
    ra, rb = a.get("resets_at") or 0, b.get("resets_at") or 0
    if abs(ra - rb) > SAME_WINDOW_S:
        return a if ra > rb else b
    return a if float(a.get("used_percent") or 0) >= float(b.get("used_percent") or 0) else b


def merge_limits(a, b):
    """[time, five hour, weekly] from two snapshots, each window chosen by better_window; time = the later one."""
    if not a:
        return b
    if not b:
        return a
    return [max(a[0], b[0]), better_window(a[1], b[1]), better_window(a[2], b[2])]


def parse_session(lines, since_ts=0):
    """-> (records, rate limits). A record is [ts, model, input, cached, output, reasoning, seconds or None]."""
    records, model, start, rl = [], "unknown", None, None
    for line in lines:
        m = HEAD.search(line[:300])
        if not m:
            continue
        typ, ptyp = m.group(1), m.group(2)
        try:
            if typ == "turn_context":
                model = json.loads(line)["payload"].get("model") or model
            elif typ == "token_usage_record":
                d = json.loads(line)
                u = d["payload"]["usage"]
                ts = iso_s(d["timestamp"])
                dur = round(ts - start, 2) if start is not None else None
                if ts >= since_ts:
                    records.append([round(ts, 3), model, int(u.get("input_tokens") or 0), int(u.get("cached_input_tokens") or 0),
                                    int(u.get("output_tokens") or 0), int(u.get("reasoning_output_tokens") or 0), dur,
                                    int(u.get("cache_write_input_tokens") or 0)])
            elif typ == "event_msg" and ptyp == "token_count":
                if '"rate_limits"' in line:
                    d = json.loads(line)
                    r = d["payload"].get("rate_limits")
                    if isinstance(r, dict) and (r.get("primary") or r.get("secondary")) and r.get("limit_id", "codex") == "codex":
                        # Which window is which comes from window_minutes (about 300 = 5 hours, about 10080 = a week),
                        # not from the names primary/secondary; the name is only the fallback.
                        slot = {}
                        for name, x in (("five_hour", r.get("primary")), ("weekly", r.get("secondary"))):
                            if isinstance(x, dict):
                                wm = x.get("window_minutes")
                                key = "five_hour" if isinstance(wm, (int, float)) and wm <= 1440 else "weekly" if isinstance(wm, (int, float)) else name
                                slot[key] = x
                        rl = merge_limits(rl, [iso_s(d["timestamp"]), slot.get("five_hour"), slot.get("weekly")])
            elif (typ == "event_msg" and ptyp == "task_started") or (typ == "response_item" and (
                    (ptyp or "").endswith("_output") or (ptyp == "message" and '"role":"user"' in line[:400]))):
                mt = re.match(r'\{"timestamp":"([^"]+)"', line)
                if mt:
                    start = iso_s(mt.group(1))
        except (ValueError, KeyError, TypeError, AttributeError):
            continue  # a damaged or unexpected line: skip it, keep the rest
    return records, rl


# ---- the official figures, straight from the Codex server ----
def find_codex():
    import shutil
    for c in (os.environ.get("USAGE_WIDGET_CODEX_BIN"), "/opt/homebrew/bin/codex", "/usr/local/bin/codex",
              os.path.expanduser("~/.local/bin/codex"), shutil.which("codex")):
        if c and os.path.exists(c):
            return c
    return None


def official_limits(timeout=20, codex=None):
    """The rate limits the server reports now, read with Codex's own app-server (JSON-RPC over stdio,
    account/rateLimits/read): the same numbers as ChatGPT's 用量與限制 page, also while no Codex is running.
    Codex handles its sign-in itself; this reads no credentials and uses no tokens. Returns
    ([time, five hour, weekly], reset credits) in the log format, or (None, None) when unavailable."""
    import select, subprocess
    if os.environ.get("USAGE_WIDGET_CODEX_LIVE", "1") == "0":
        return None, None
    codex = codex or find_codex()
    if not codex:
        return None, None
    try:
        # launchd starts with a bare PATH, and the npm-installed codex is a node script ("#!/usr/bin/env node"):
        # put codex's own folder and the usual install places first so node is found.
        env = dict(os.environ)
        env["PATH"] = os.pathsep.join([os.path.dirname(codex), "/opt/homebrew/bin", "/usr/local/bin",
                                       os.path.expanduser("~/.local/bin"), env.get("PATH") or "/usr/bin:/bin"])
        p = subprocess.Popen([codex, "app-server"], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                             stderr=subprocess.DEVNULL, env=env)
    except OSError:
        return None, None
    end = time.time() + timeout
    buf = b""  # read from the pipe but not used yet
    try:
        def send(o):
            p.stdin.write((json.dumps(o) + "\n").encode())
            p.stdin.flush()

        def recv(want):
            # The pipe is read directly: select() cannot see lines a buffered reader has already taken from it, so
            # with readline() an answer that arrived together with the line before it was waited for until the timeout.
            nonlocal buf
            while time.time() < end:
                if b"\n" not in buf:
                    r, _, _ = select.select([p.stdout], [], [], max(0.05, min(1, end - time.time())))
                    if not r:
                        continue
                    chunk = os.read(p.stdout.fileno(), 65536)
                    if not chunk:
                        return None
                    buf += chunk
                    continue
                line, buf = buf.split(b"\n", 1)
                try:
                    o = json.loads(line)
                except ValueError:
                    continue
                if o.get("id") == want:
                    return o
            return None
        send({"id": 1, "method": "initialize", "params": {"clientInfo": {"name": "claude-usage-widget", "version": "1"}}})
        if not recv(1):
            return None, None
        send({"method": "initialized"})
        send({"id": 2, "method": "account/rateLimits/read"})
        res = (recv(2) or {}).get("result") or {}
    except (OSError, ValueError):
        return None, None
    finally:
        try:
            p.kill()
            p.wait(timeout=5)
        except Exception:
            pass
    r = (res.get("rateLimitsByLimitId") or {}).get("codex") or res.get("rateLimits")
    if not isinstance(r, dict):
        return None, None
    slot = {}
    for name, x in (("five_hour", r.get("primary")), ("weekly", r.get("secondary"))):
        if isinstance(x, dict) and x.get("usedPercent") is not None:
            wm = x.get("windowDurationMins")
            key = "five_hour" if isinstance(wm, (int, float)) and wm <= 1440 else "weekly" if isinstance(wm, (int, float)) else name
            slot[key] = {"used_percent": x["usedPercent"], "window_minutes": wm, "resets_at": x.get("resetsAt")}
    if not slot:
        return None, None
    credits = [c for c in ((res.get("rateLimitResetCredits") or {}).get("credits") or [])
               if isinstance(c, dict) and c.get("status") == "available"]
    # Only the count and expiry dates leave: no credit ids or text.
    cr = {"available": len(credits), "expires": sorted(datetime.datetime.fromtimestamp(c["expiresAt"], datetime.timezone.utc)
                                                       .isoformat(timespec="seconds") for c in credits if c.get("expiresAt"))}
    return [time.time(), slot.get("five_hour"), slot.get("weekly")], cr


# ---- subscribed plan ----
# rate_limits.plan_type -> name. "prolite" is the entry ($100) Pro tier; "pro" alone does not say which of the higher
# tiers it is, so it has no price.
PLAN_NAMES = {"free": "Free", "go": "Go", "plus": "Plus", "prolite": "Pro", "pro": "Pro", "team": "Team",
              "business": "Business", "enterprise": "Enterprise", "edu": "Edu"}


def subscribed_plan(catalog, root=None, max_files=50):
    """{"name", "usd": number or None} from the newest rate_limits record that names a plan type, or None.
    Only these two values leave the Mac."""
    root = root or os.path.expanduser("~/.codex/sessions")
    files = []
    for p in glob.glob(os.path.join(root, "**", "rollout-*.jsonl*"), recursive=True):
        try:
            files.append((os.path.getmtime(p), p))
        except OSError:
            continue
    best_at, best = 0, None
    for mtime, p in sorted(files, reverse=True)[:max_files]:
        if best_at >= mtime:  # no record in this or an older file can be newer
            break
        try:
            with open_lines(p) as fh:
                for line in fh:
                    if '"plan_type":"' not in line or '"token_count"' not in line[:300]:
                        continue
                    try:
                        d = json.loads(line)
                        kind, at = d["payload"]["rate_limits"]["plan_type"], iso_s(d["timestamp"])
                    except (ValueError, KeyError, TypeError, AttributeError):
                        continue
                    if at > best_at and isinstance(kind, str):
                        best_at, best = at, kind
        except (OSError, EOFError):
            continue
    if best not in PLAN_NAMES:
        return None
    pro = catalog.get("pro") or [None]
    usd = {"free": 0, "plus": catalog.get("plus"), "prolite": pro[0]}.get(best)
    return {"name": PLAN_NAMES[best], "usd": usd}


# ---- prices ----
def parse_openai_prices(md):
    """The Standard table of the pricing page -> ({model: {"in","out","cached","w30","long": {...} or None}}, long threshold).
    Prices are $ per 1M tokens. A model with a long-context column set gets "long"."""
    sec = md.split("### Standard pricing data", 1)
    if len(sec) < 2:
        return {}, None
    sec = re.split(r"\n#{2,3} |\n\s*Batch\s*\n", sec[1], maxsplit=1)[0]
    th = re.search(r"Long context:\s*>\s*([\d,]+)\s*([KkMm]?)", md)
    threshold = None
    if th:
        threshold = int(th.group(1).replace(",", "")) * {"k": 1000, "m": 1000000, "": 1}[th.group(2).lower()]
    else:
        short = re.search(r"Short context:\s*[≤<=]+\s*([\d,]+)K", md)
        threshold = int(short.group(1).replace(",", "")) * 1000 if short else None
    cell = lambda c: float(re.sub(r"[^\d.]", "", c)) if re.search(r"\$\s*[\d.]", c) else None
    out = {}
    for line in sec.splitlines():
        cells = [c.strip() for c in line.strip().strip("|").split("|")]
        if not line.strip().startswith("|") or not re.match(r"^gpt-|^o\d", cells[0]):
            continue
        name = re.sub(r"\s*\(.*\)\s*$", "", cells[0])
        v = [cell(c) for c in cells[1:]]
        if len(v) >= 3 and v[0] is not None and v[1] is not None:
            e = {"in": v[0], "out": v[1], "cached": v[2], "w30": v[3] if len(v) >= 10 else None, "long": None}
            if len(v) >= 10 and v[5] is not None and v[6] is not None:  # long input, long output, long cached, long writes
                e["long"] = {"in": v[5], "out": v[6], "cached": v[7], "w30": v[8]}
            out[name] = e
    return out, threshold


def load_openai_prices(cache_path, now, fetch=True):
    """Read the pricing page at most once a day (once an hour after a failure); keep the last good table.
    source: official = read now, cache = an earlier read, none = no price known (nothing is made up)."""
    try:
        with open(cache_path) as f:
            cache = json.load(f)
    except (OSError, ValueError):
        cache = {}
    age = lambda key: (now - datetime.datetime.fromisoformat(cache[key])).total_seconds() if cache.get(key) else float("inf")
    fresh = False
    if fetch and age("fetched") > 86400 and age("attempted") > 3600:
        import urllib.request
        cache["attempted"] = now.isoformat(timespec="seconds")
        try:
            req = urllib.request.Request(PRICE_URL, headers={"User-Agent": "claude-usage-widget"})
            with urllib.request.urlopen(req, timeout=15) as r:
                prices, threshold = parse_openai_prices(r.read().decode("utf-8", "replace"))
            if len(prices) >= 5:
                cache.update(fetched=cache["attempted"], source=PRICE_URL, prices=prices, long_threshold=threshold, error=None)
                fresh = True
            else:
                cache["error"] = "the pricing table could not be read (%d models)" % len(prices)
        except Exception as e:
            cache["error"] = str(e)[:200]
        try:
            with open(cache_path + ".tmp", "w") as f:
                json.dump(cache, f, indent=1)
            os.replace(cache_path + ".tmp", cache_path)
        except OSError:
            pass
    prices = cache.get("prices") or {}
    src = "none" if not prices else "official" if fresh else "cache"
    return prices, cache.get("long_threshold"), {"source": src, "url": PRICE_URL, "fetched": cache.get("fetched"),
                                                  "error": cache.get("error"), "note": PRICE_NOTE}


def record_cost(rec, prices, threshold):
    """Dollars for one record, or None when the model has no price."""
    p = prices.get(rec[1])
    if not p:
        return None
    inp, cached, out = rec[2], rec[3], rec[4]
    write = rec[7] if len(rec) > 7 else 0
    if p.get("long") and threshold and inp > threshold:
        p = p["long"]
    cp = p.get("cached") if p.get("cached") is not None else p["in"]
    wp = p.get("w30") if p.get("w30") is not None else p["in"]
    plain = max(0, inp - cached - write)
    return (plain * p["in"] + cached * cp + write * wp + out * p["out"]) / 1e6


# ---- scan with a per-file cache ----
def scan(root, cache_path, since, budget_s=90, now_ts=None):
    """Parse new or changed session files only (mtime and size decide). Returns (records, latest rate limits, info)."""
    try:
        with open(cache_path) as f:
            cache = json.load(f)
        if cache.get("v") != 2:
            cache = {}
    except (OSError, ValueError):
        cache = {}
    files = cache.get("files", {})
    since_ts = since.timestamp()
    t0, parsed, skipped_zstd, pending = time.time(), 0, 0, 0
    live = {}
    paths = glob.glob(os.path.join(root, "**", "rollout-*.jsonl*"), recursive=True)
    # Codex moves a session you archive out of sessions/ into its sibling archived_sessions/; its usage still counts.
    stem = lambda p: os.path.basename(p).split(".jsonl")[0]
    if os.path.basename(os.path.normpath(root)) == "sessions":
        have = {stem(p) for p in paths}
        archive = os.path.join(os.path.dirname(os.path.normpath(root)), "archived_sessions")
        paths += [p for p in glob.glob(os.path.join(archive, "**", "rollout-*.jsonl*"), recursive=True) if stem(p) not in have]
    paths.sort(key=lambda p: -os.path.getmtime(p) if os.path.exists(p) else 0)
    for p in paths:
        try:
            st = os.stat(p)
        except OSError:
            continue
        if st.st_mtime < since_ts - 86400:
            continue
        old = files.get(p)
        if old and old["m"] == st.st_mtime and old["s"] == st.st_size:
            live[p] = old
            continue
        if p.endswith(".zst") and zstd is None:
            skipped_zstd += 1
            continue
        if time.time() - t0 > budget_s:  # first run on a big history: finish over the next runs
            pending += 1
            if old:
                live[p] = old
            continue
        try:
            with open_lines(p) as fh:
                recs, rl = parse_session(fh, since_ts)
        except (OSError, EOFError, ValueError):
            recs, rl = [], None
        live[p] = {"m": st.st_mtime, "s": st.st_size, "r": recs, "rl": rl}
        parsed += 1
    cache = {"v": 2, "files": live}
    if parsed or len(live) != len(files):
        try:
            with open(cache_path + ".tmp", "w") as f:
                json.dump(cache, f, separators=(",", ":"))
            os.replace(cache_path + ".tmp", cache_path)
        except OSError:
            pass
    records = [r for e in live.values() for r in e["r"] if r[0] >= since_ts]
    rls = [e["rl"] for e in live.values() if e.get("rl")]
    info = {"files": len(live), "parsed": parsed, "pending": pending, "zstd_missing": skipped_zstd}
    best = None
    for x in rls:
        best = merge_limits(best, x)
    return records, best, info, live


def p50(v):
    v = sorted(v)
    n = len(v)
    return None if not n else v[n // 2] if n % 2 else (v[n // 2 - 1] + v[n // 2]) / 2


def limit_json(x, now_ts):
    if not isinstance(x, dict):
        return None
    resets = x.get("resets_at")
    return {"percent": round(float(x.get("used_percent") or 0), 1), "window_minutes": x.get("window_minutes"),
            "resets": datetime.datetime.fromtimestamp(resets, datetime.timezone.utc).isoformat(timespec="seconds") if resets else None,
            "expired": bool(resets and resets < now_ts)}


SESSION_ID = re.compile(r"([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl")


def sessions(live, now, days=14, limit=20):
    """The 紀錄 page's Codex rows: one per rollout file used in the last `days` days, newest first. File size is the
    size on disk (a .zst file is the compressed size). Only ids, sizes, times, a model name and token counts: no title,
    cwd or text. Codex has no export size limit, so there is no 200 MB warning for these."""
    out = []
    for path, e in live.items():
        m = SESSION_ID.search(os.path.basename(path))
        if not m or not e["r"] or "archived_sessions" in path.split(os.sep):   # counted, but not listed or re-read
            continue
        last = max(r[0] for r in e["r"])
        if now.timestamp() - last > days * 86400:
            continue
        models = defaultdict(int)
        for r in e["r"]:
            models[r[1]] += r[2] - r[3] + r[4]
        out.append({"id": m.group(1), "mb": round(e["s"] / 1e6, 1), "path": path,
                    "at": datetime.datetime.fromtimestamp(last).astimezone().isoformat(timespec="minutes"),
                    "model": max(models, key=models.get), "actual": sum(models.values()), "responses": len(e["r"])})
    out.sort(key=lambda x: x["at"], reverse=True)
    return out[:limit]


def tail_messages(path, n=12, cap=1200, report_cap=4000):
    """Only used when the phone's 「同步對話文字」 (or the Mac flag file) is on: the last n messages you and Codex wrote
    (never tool output, system or developer text) plus the same handoff block the Claude sessions have."""
    from collections import deque
    full = deque(maxlen=60)
    try:
        with open_lines(path) as f:
            for line in f:
                if '"type":"message"' not in line[:300] or not ('"role":"user"' in line[:400] or '"role":"assistant"' in line[:400]):
                    continue
                try:
                    d = json.loads(line)
                    p = d["payload"]
                    txt = "\n".join(b.get("text", "") for b in p.get("content") or [] if isinstance(b, dict)).strip()
                except (ValueError, KeyError, TypeError, AttributeError):
                    continue
                if not txt or (p.get("role") == "user" and (txt.startswith("<") or txt.startswith("# AGENTS.md"))):
                    continue
                full.append({"role": "you" if p.get("role") == "user" else "claude", "at": (d.get("timestamp") or "")[:16], "text": txt})
    except (OSError, EOFError):
        return None
    full = list(full)
    yours = [m for m in full if m["role"] == "you"][-3:]
    reports = [m for m in full if m["role"] == "claude" and len(m["text"]) > 200]
    report = dict(reports[-1], text=reports[-1]["text"][:report_cap]) if reports else None
    short = [dict(m, text=m["text"][:cap] + ("…" if len(m["text"]) > cap else "")) for m in full[-n:]]
    return {"source": "codex", "messages": short, "handoff": {"you": [dict(m, text=m["text"][:2000]) for m in yours], "report": report}}


def collect(now, root=None, cache_path=None, price_cache=None, fetch_prices=True, budget_s=90, live_limits=True):
    """The "codex" block of claude-usage.json, or None when there are no Codex sessions."""
    here = os.path.dirname(os.path.abspath(__file__))
    root = root or os.path.expanduser("~/.codex/sessions")
    if not os.path.isdir(root):
        return None
    start30 = (now - datetime.timedelta(days=29)).replace(hour=0, minute=0, second=0, microsecond=0)
    records, rl, info, live = scan(root, cache_path or os.path.join(here, "codex-cache.json"), start30, budget_s)
    live_rl, credits = official_limits() if live_limits else (None, None)
    limits_source = "official" if live_rl else "logs"
    rl = live_rl or rl
    if not records and not rl:
        return None
    prices, threshold, meta = load_openai_prices(price_cache or os.path.join(here, "openai-prices.json"), now, fetch_prices)
    today = now.date()
    day = lambda n: (today - datetime.timedelta(days=n)).isoformat()
    windows = {"today": 0, "last7": 6, "last30": 29}
    zero = lambda: {"input": 0, "cached": 0, "output": 0, "reasoning": 0, "total": 0, "actual": 0, "responses": 0}
    tot = {k: zero() for k in windows}
    per = defaultdict(lambda: {k: zero() for k in windows})
    cost = {k: 0.0 for k in windows}
    mcost = defaultdict(lambda: {k: 0.0 for k in windows})
    daily = defaultdict(float)
    speeds = defaultdict(list)
    unpriced = set()
    for r in records:
        d = datetime.datetime.fromtimestamp(r[0]).astimezone().date().isoformat()
        c = record_cost(r, prices, threshold)
        if c is None:
            unpriced.add(r[1])
        if r[6] is not None and r[4] >= MIN_OUT and MIN_SEC <= r[6] <= MAX_SEC:
            speeds[r[1]].append(r[4] / r[6])
        for w, n in windows.items():
            if d >= day(n):
                for t in (tot[w], per[r[1]][w]):
                    t["input"] += r[2]; t["cached"] += r[3]; t["output"] += r[4]; t["reasoning"] += r[5]
                    t["total"] += r[2] + r[4]; t["actual"] += r[2] - r[3] + r[4]; t["responses"] += 1
                if c is not None:
                    cost[w] += c
                    mcost[r[1]][w] += c
        if c is not None:
            daily[d] += c
    daily_tokens = defaultdict(int)
    for r in records:
        daily_tokens[datetime.datetime.fromtimestamp(r[0]).astimezone().date().isoformat()] += r[2] - r[3] + r[4]
    models = []
    for m, w in per.items():
        sp = speeds.get(m, [])
        models.append({"model": m, "today": w["today"], "last7": w["last7"], "last30": w["last30"],
                       "priced": m in prices, "cost": {k: round(mcost[m][k], 4) if m in prices else None for k in windows},
                       "speed": {"p50": round(p50(sp), 1), "n": len(sp)} if sp else None})
    models.sort(key=lambda x: -x["last30"]["total"])
    out = {"generated": now.isoformat(timespec="seconds"), "speed_method": SPEED_METHOD, "price_source": meta["source"],
           "prices": meta, "scan": info, "unpriced_models": sorted(unpriced),
           "tokens": tot, "cost_usd": {k: round(v, 4) for k, v in cost.items()},
           "daily_cost": [[day(n), round(daily.get(day(n), 0), 4)] for n in range(29, -1, -1)],
           "daily_actual": [[day(n), daily_tokens.get(day(n), 0)] for n in range(29, -1, -1)], "models": models,
           "sessions": sessions(live, now)}
    if rl:
        out["limits"] = {"as_of": datetime.datetime.fromtimestamp(rl[0], datetime.timezone.utc).isoformat(timespec="seconds"),
                         "five_hour": limit_json(rl[1], now.timestamp()), "weekly": limit_json(rl[2], now.timestamp()),
                         "source": limits_source}
        if credits is not None:
            out["limits"]["reset_credits"] = credits
    return out
