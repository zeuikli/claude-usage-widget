#!/usr/bin/env python3
"""Token-saving reference data for the widget's 節省 page.

Writes ~/.claude/token-usage/savings.json (override with USAGE_SAVINGS_OUT). export_usage.py embeds that file as
`savings` in claude-usage.json. Only aggregates are written: no project names, paths or session titles.

Live values (recomputed every run, about a minute on a few GB of transcripts):
  context   share of main-thread requests and of context tokens per context-size bucket (last 7 days)
  images    image blocks in those transcripts, and the share of bytes they take in the 3 largest ones
  hygiene   thresholds of ~/.claude/hygiene/thresholds.json (the session-hygiene hook), if present
  subagent  CLAUDE_CODE_SUBAGENT_MODEL / _EFFORT from ~/.claude/settings.json env, if present
  disk      free GB of the home volume, size of ~/.claude
One-off measurements (a before/after you made once) live in ~/.claude/token-usage/savings-recorded.json and are copied
into `recorded` with their date, so the page can say which numbers are measured now and which were recorded.
Example of that file:
  {"measured": "2026-12-16", "start_tokens": {"before": 81471, "after": 62818}, "nags": {"before": 52, "after": 13},
   "free_gb": {"before": 393}, "instruction_kb": {"before": 58.2, "after": 18.8}, "note": "claude -p, same prompt"}
"""
import datetime, glob, json, os, shutil, sys, time

HOME = os.path.expanduser("~")
DAYS = int(os.environ.get("USAGE_SAVINGS_DAYS", "7"))
OUT = os.path.expanduser(os.environ.get("USAGE_SAVINGS_OUT", "~/.claude/token-usage/savings.json"))
RECORDED = os.path.expanduser(os.environ.get("USAGE_SAVINGS_RECORDED", "~/.claude/token-usage/savings-recorded.json"))
PROJECTS = os.path.expanduser(os.environ.get("USAGE_SAVINGS_PROJECTS", "~/.claude/projects"))
EDGES = [0, 100_000, 200_000, 300_000, 380_000, 10**12]
LABELS = ["<100k", "100–200k", "200–300k", "300–380k", ">380k"]


def parse_ts(s):
    return datetime.datetime.fromisoformat(s.replace("Z", "+00:00")).timestamp()


def scan(cut):
    """Main-thread requests per context bucket, image blocks, and the 3 largest transcripts' image byte share."""
    req, tok = [0] * 5, [0] * 5
    images, sessions, files = 0, 0, []
    for f in glob.glob(os.path.join(PROJECTS, "*", "*.jsonl")):
        try:
            if os.path.getmtime(f) < cut:
                continue
        except OSError:
            continue
        n = 0
        img_bytes = total = 0
        for raw in open(f, "rb"):
            total += len(raw)
            has_img = b'"type":"image"' in raw
            if has_img:
                images += raw.count(b'"type":"image"')
                img_bytes += len(raw)
            if b'"type":"assistant"' not in raw or b'"usage"' not in raw:
                continue
            try:
                d = json.loads(raw)
            except ValueError:
                continue
            ts = d.get("timestamp")
            if d.get("isSidechain") or not ts:
                continue
            try:
                if parse_ts(ts) < cut:
                    continue
            except ValueError:
                continue
            m = d.get("message") or {}
            if str(m.get("model") or "").startswith("<"):
                continue
            u = m.get("usage") or {}
            ctx = (u.get("input_tokens") or 0) + (u.get("cache_creation_input_tokens") or 0) + (u.get("cache_read_input_tokens") or 0)
            k = next(i for i in range(5) if EDGES[i] <= ctx < EDGES[i + 1])
            req[k] += 1
            tok[k] += ctx
            n += 1
        if n:
            sessions += 1
        files.append((total, img_bytes))
    files.sort(reverse=True)
    share = [round(b * 100 / t) for t, b in files[:3] if t]
    return req, tok, images, sessions, share


def pct(a, b):
    return round(a * 100 / b) if b else 0


def main():
    now = time.time()
    req, tok, images, sessions, share = scan(now - DAYS * 86400)
    rt, tt = sum(req), sum(tok)
    out = {"generated": datetime.datetime.fromtimestamp(now).isoformat(timespec="seconds"), "days": DAYS,
           "context": {"requests": rt, "sessions": sessions,
                       "buckets": [[LABELS[i], pct(req[i], rt), pct(tok[i], tt)] for i in range(5)]},
           "images": {"count": images, "big3_share": share}}
    try:
        th = json.load(open(os.path.join(HOME, ".claude", "hygiene", "thresholds.json"))).get("default") or {}
        out["hygiene"] = {"warn_pct": round(th.get("warn_pct", 0) * 100), "hard_pct": round(th.get("hard_pct", 0) * 100),
                          "warn_hours": th.get("warn_hours"), "hard_hours": th.get("hard_hours"), "hard_compacts": th.get("hard_compacts")}
    except (OSError, ValueError):
        pass
    try:
        env = json.load(open(os.path.join(HOME, ".claude", "settings.json"))).get("env") or {}
        sub = {k: env.get(v) for k, v in (("model", "CLAUDE_CODE_SUBAGENT_MODEL"), ("effort", "CLAUDE_CODE_SUBAGENT_EFFORT")) if env.get(v)}
        if sub:
            out["subagent"] = sub
    except (OSError, ValueError):
        pass
    du = shutil.disk_usage(HOME)
    claude_bytes = 0
    for r, _, fs in os.walk(os.path.join(HOME, ".claude")):
        for x in fs:
            try:
                claude_bytes += os.path.getsize(os.path.join(r, x))
            except OSError:
                pass
    out["disk"] = {"free_gb": round(du.free / 1e9), "claude_gb": round(claude_bytes / 1e9, 1)}
    try:
        out["recorded"] = json.load(open(RECORDED))
    except (OSError, ValueError):
        pass
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    tmp = OUT + ".tmp"
    with open(tmp, "w") as f:
        json.dump(out, f, ensure_ascii=False)
    os.replace(tmp, OUT)
    print(OUT, rt, "requests", sessions, "sessions", images, "images")


if __name__ == "__main__":
    sys.exit(main())
