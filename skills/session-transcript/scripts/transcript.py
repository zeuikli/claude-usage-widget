#!/usr/bin/env python3
"""Read Claude Code session transcripts on this Mac without loading them whole.

A session is named by any of: a Claude Desktop id (local_…), a CLI session UUID (or its first 8+ chars),
or part of its title. "latest" is the most recently active session other than the one running this script
(pass --include-self to allow it).

  transcript.py list [N] [--all]          sessions with size; ⚠ ≥150 MB, ⛔ ≥200 MB (export limit)
  transcript.py users <session>           every message you typed (time + first 300 chars)
  transcript.py replies <session> [N]     last N long Claude replies (default 5)
  transcript.py grep <session> <regex> [N]  conversation text matching regex (last N hits, default 20)
  transcript.py at <session> <time-prefix>  full text of the message(s) at that ISO timestamp prefix
  transcript.py handoff <session> [out.md] [--turns N|--all]  condensed handoff file: your last N messages
                                          (default 30) with Claude's longer replies and compaction summaries

  transcript.py codex-list [N]            Codex sessions (~/.codex/sessions rollout files): id, size, last write; no export limit
  transcript.py codex-read <id|latest> [N] the last N (default 12) messages you and Codex wrote; .jsonl and .jsonl.zst
                                          (needs Python 3.14 for .zst); no tool output, no system text

  transcript.py backup [session]          the Claude usage widget's iCloud copy (claude-transcripts.json): your last
                                          instructions, Claude's last report and last 12 messages. Use it when the
                                          .jsonl cannot be read (another Mac, deleted, or this one is offline)

Only main-thread conversation text is read: tool output and subagent sidechains are skipped.
Messages relayed from other sessions or subagents are labelled [agent], not [you].
"""
import datetime, glob, json, os, re, sys

APP = os.path.expanduser("~/Library/Application Support/Claude/claude-code-sessions")
PROJECTS = os.path.expanduser("~/.claude/projects")
BACKUP = os.path.expanduser("~/Library/Mobile Documents/iCloud~dk~simonbs~Scriptable/Documents/claude-transcripts.json")
WARN_MB, LIMIT_MB = 150, 200  # export refuses a transcript over 200 MB (decimal, the .jsonl alone)
RELAYED = ("Another Claude session sent a message", "<agent-message", "<task-notification",
           "<side-sessions-event", "<ci-monitor-event", "<webhook-payload")


def mb(n):
    return n / 1e6


def jsonl_for(cli):
    return glob.glob(os.path.join(PROJECTS, "*", cli + ".jsonl")) if cli else []


def sessions(include_archived=False):
    """Desktop sessions (title known) plus CLI-only transcripts, newest first."""
    out, known = [], set()
    for mp in glob.glob(APP + "/*/*/local_*.json"):
        try:
            with open(mp) as f:
                m = json.load(f)
        except (OSError, ValueError):
            continue
        clis = [c for c in dict.fromkeys([m.get("cliSessionId"), m.get("lastAssistantCliSessionId")]) if c]
        files = [p for c in clis for p in jsonl_for(c)]
        known.update(clis)
        if m.get("isArchived") and not include_archived:
            continue
        if not files:
            continue
        out.append({"id": m.get("sessionId"), "title": (m.get("title") or "（未命名）").strip(),
                    "cwd": m.get("cwd") or "", "archived": bool(m.get("isArchived")),
                    "files": sorted(files, key=os.path.getmtime),
                    "at": (m.get("lastActivityAt") or 0) / 1000})
    for p in glob.glob(PROJECTS + "/*/*.jsonl"):
        cli = os.path.basename(p)[:-6]
        if cli in known:
            continue
        out.append({"id": cli, "title": "(CLI) " + os.path.basename(os.path.dirname(p)), "cwd": "",
                    "archived": False, "files": [p], "at": os.path.getmtime(p)})
    for s in out:
        s["size"] = max(os.path.getsize(p) for p in s["files"])  # the transcript export would send
        # The app's own last-activity time: file times move when something touches every transcript at once.
        s["at"] = s["at"] or max(os.path.getmtime(p) for p in s["files"])
    return sorted(out, key=lambda s: -s["at"])


def self_cli():
    """The transcript this script runs inside, if any: the newest jsonl written in the last minute."""
    return os.environ.get("CLAUDE_SESSION_ID") or ""


def resolve(key, include_self=False):
    all_s = sessions(include_archived=True)
    if key == "latest":
        me = self_cli()
        cands = [s for s in all_s if include_self or not any(me and me in p for p in s["files"])]
        # Without CLAUDE_SESSION_ID the newest one is usually this very session: skip it.
        if not me and not include_self and len(cands) > 1:
            cands = cands[1:]
        if not cands:
            sys.exit("找不到 session")
        return cands[0]
    k = key.lower()
    hits = [s for s in all_s if s["id"].lower() == k or s["id"].lower() == "local_" + k]
    hits = hits or [s for s in all_s if len(k) >= 8 and (s["id"].lower().startswith(k) or
                    any(os.path.basename(p).lower().startswith(k) for p in s["files"]))]
    hits = hits or [s for s in all_s if k in s["title"].lower()]
    if not hits:
        sys.exit("找不到符合「%s」的 session；用 list 看清單" % key)
    if len(hits) > 1:
        print("符合 %d 個，取最近的「%s」；其他：" % (len(hits), hits[0]["title"]), file=sys.stderr)
        for s in hits[1:6]:
            print("  %s  %s" % (s["id"], s["title"]), file=sys.stderr)
    return hits[0]


def messages(s):
    for p in s["files"]:
        with open(p, errors="ignore") as f:
            for line in f:
                if '"type":"user"' not in line and '"type":"assistant"' not in line:
                    continue
                try:
                    d = json.loads(line)
                except ValueError:
                    continue
                if d.get("isSidechain") or d.get("type") not in ("user", "assistant"):
                    continue
                c = (d.get("message") or {}).get("content")
                if isinstance(c, str):
                    txt = c
                elif isinstance(c, list):
                    txt = "\n".join(x.get("text", "") for x in c if isinstance(x, dict) and x.get("type") == "text")
                else:
                    txt = ""
                if not txt.strip():
                    continue
                if d["type"] == "assistant":
                    role = "claude"
                elif any(r in txt[:200] for r in RELAYED):
                    role = "agent"
                elif txt.startswith("This session is being continued"):
                    role = "summary"
                elif txt.lstrip().startswith("<"):
                    continue  # command / system wrapper
                else:
                    role = "you"
                yield role, d.get("timestamp", ""), txt


def flag(size):
    return "⛔" if mb(size) >= LIMIT_MB else "⚠" if mb(size) >= WARN_MB else " "


def when(ts):
    return datetime.datetime.fromtimestamp(ts).strftime("%m/%d %H:%M")


def cmd_list(args):
    show_all = "--all" in args
    nums = [a for a in args if a.isdigit()]
    n = int(nums[0]) if nums else 15
    for s in sessions(include_archived=show_all)[:n]:
        print("%s %7.1f MB  %s  %-44s %s" % (flag(s["size"]), mb(s["size"]), when(s["at"]), s["id"], s["title"][:50]))
    print("\n⚠ ≥%d MB：快到上限，建議開新 session　⛔ ≥%d MB：超過匯出上限，請開新 session" % (WARN_MB, LIMIT_MB))


def header(s):
    print("# %s\n%s · %.1f MB · %s\n%s\n" % (s["title"], s["id"], mb(s["size"]), when(s["at"]), "\n".join(s["files"])))


def cmd_backup(args):
    if not os.path.exists(BACKUP):
        sys.exit("沒有小工具的備份（%s）：iPhone 小工具設定頁打開「同步對話文字」，或在 Mac 執行 "
                 "touch ~/.claude/token-usage/sync-text.on，5 分鐘內會產生" % BACKUP)
    with open(BACKUP) as f:
        b = json.load(f)
    ss = b.get("sessions") or {}
    print("小工具備份 %s 產生（Mac 每 5 分鐘更新）\n" % (b.get("generated") or "?"))
    if not args:
        for sid, e in ss.items():
            h = (e or {}).get("handoff") or {}
            last = (h.get("report") or {}).get("at") or ""
            print("%-44s %s  %s" % (sid, last.replace("T", " "), (e or {}).get("title", "")[:50]))
        return
    k = args[0].lower()
    hits = [(sid, e) for sid, e in ss.items() if k in sid.lower() or k in (e.get("title") or "").lower()]
    if not hits:
        sys.exit("備份裡沒有符合「%s」的 session" % args[0])
    sid, e = hits[0]
    h = e.get("handoff") or {}
    print("# %s\n%s\n工作目錄：%s\n原始紀錄：%s\n" % (e.get("title", ""), sid, e.get("dir", ""), e.get("path", "")))
    print("## 最後的指示（UTC）")
    for m in h.get("you") or []:
        print("-", m["at"], m["text"])
    if h.get("report"):
        print("\n## 最後的回報（%s UTC）\n%s" % (h["report"]["at"], h["report"]["text"]))
    print("\n## 最後 %d 則對話" % len(e.get("messages") or []))
    for m in e.get("messages") or []:
        print("-----", "[%s]" % m["role"], m["at"]); print(m["text"])


CODEX = os.path.expanduser("~/.codex/sessions")


def codex_files():
    fs = glob.glob(os.path.join(CODEX, "**", "rollout-*.jsonl*"), recursive=True)
    return sorted(fs, key=os.path.getmtime, reverse=True)


def codex_id(p):
    m = re.search(r"([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\.jsonl", os.path.basename(p))
    return m.group(1) if m else os.path.basename(p)


def cmd_codex_list(rest):
    n = int(rest[0]) if rest else 15
    for p in codex_files()[:n]:
        print("%s  %7.1f MB  %s" % (datetime.datetime.fromtimestamp(os.path.getmtime(p)).strftime("%Y-%m-%d %H:%M"),
                                   mb(os.path.getsize(p)), codex_id(p)), "(.zst 為壓縮後大小)" if p.endswith(".zst") else "")


def cmd_codex_read(rest):
    if not rest:
        sys.exit("要指定 Codex session id（前 8 碼即可）或 latest")
    fs = codex_files()
    hit = fs[:1] if rest[0] == "latest" else [p for p in fs if rest[0] in codex_id(p)]
    if not hit:
        sys.exit("找不到 Codex session：" + rest[0])
    p, n = hit[0], int(rest[1]) if len(rest) > 1 else 12
    if p.endswith(".zst"):
        try:
            from compression import zstd
        except ImportError:
            sys.exit("讀 .zst 需要 Python 3.14（compression.zstd）：試 /opt/homebrew/bin/python3")
        f = zstd.open(p, "rt", encoding="utf-8", errors="ignore")
    else:
        f = open(p, encoding="utf-8", errors="ignore")
    msgs = []
    with f:
        for line in f:
            if '"type":"message"' not in line[:300] or not ('"role":"user"' in line[:400] or '"role":"assistant"' in line[:400]):
                continue
            try:
                d = json.loads(line)
                pl = d["payload"]
                t = "\n".join(b.get("text", "") for b in pl.get("content") or [] if isinstance(b, dict)).strip()
            except (ValueError, KeyError, TypeError):
                continue
            if t and not (pl.get("role") == "user" and (t.startswith("<") or t.startswith("# AGENTS.md"))):
                msgs.append((d.get("timestamp", "")[:16], "you" if pl.get("role") == "user" else "codex", t))
    print("Codex session %s（%.1f MB）%s" % (codex_id(p), mb(os.path.getsize(p)), p))
    for t, role, x in msgs[-n:]:
        print("-----", "[%s]" % role, t); print(x[:3000])


def main():
    a = sys.argv[1:]
    include_self = "--include-self" in a
    a = [x for x in a if x != "--include-self"]
    if not a or a[0] in ("-h", "--help", "help"):
        print(__doc__)
        return
    cmd, rest = a[0], a[1:]
    if cmd == "list":
        return cmd_list(rest)
    if cmd == "backup":
        return cmd_backup(rest)
    if cmd == "codex-list":
        return cmd_codex_list(rest)
    if cmd == "codex-read":
        return cmd_codex_read(rest)
    if not rest:
        sys.exit("要指定 session（id、標題片段或 latest）")
    s = resolve(rest[0], include_self)
    if cmd == "users":
        header(s)
        for role, t, x in messages(s):
            if role in ("you", "agent"):
                print(t[:16], "[%s]" % role, x[:300].replace("\n", " "))
    elif cmd == "replies":
        n = int(rest[1]) if len(rest) > 1 else 5
        header(s)
        hits = [m for m in messages(s) if m[0] == "claude" and len(m[2]) > 200]
        for _, t, x in hits[-n:]:
            print("-----", t[:16]); print(x)
    elif cmd == "grep":
        if len(rest) < 2:
            sys.exit("grep 要給 regex")
        pat, n = re.compile(rest[1]), int(rest[2]) if len(rest) > 2 else 20
        hits = [m for m in messages(s) if pat.search(m[2])]
        header(s)
        print("%d 筆符合，顯示最後 %d 筆" % (len(hits), min(n, len(hits))))
        for role, t, x in hits[-n:]:
            i = pat.search(x).start()
            print("-----", "[%s]" % role, t[:16]); print(x[max(0, i - 300): i + 700])
    elif cmd == "at":
        if len(rest) < 2:
            sys.exit("at 要給時間前綴，例如 2026-12-05T10:00")
        for role, t, x in messages(s):
            if t.startswith(rest[1]):
                print("-----", "[%s]" % role, t); print(x)
    elif cmd == "handoff":
        all_turns = "--all" in rest
        turns = 30
        if "--turns" in rest:
            turns = int(rest[rest.index("--turns") + 1])
            rest = rest[:rest.index("--turns")] + rest[rest.index("--turns") + 2:]
        rest = [x for x in rest if x != "--all"]
        out = rest[1] if len(rest) > 1 else None
        msgs = list(messages(s))
        if not all_turns:
            yours = [i for i, m in enumerate(msgs) if m[0] == "you"]
            if len(yours) > turns:
                msgs = msgs[yours[-turns]:]
        lines = ["# 接手紀錄：%s" % s["title"], "",
                 "- session：`%s`" % s["id"], "- 工作目錄：`%s`" % s["cwd"],
                 "- 原始紀錄：%s（%.1f MB）" % (", ".join("`%s`" % p for p in s["files"]), mb(s["size"])),
                 "- 產生時間：%s" % datetime.datetime.now().strftime("%Y-%m-%d %H:%M"), "",
                 "只含使用者訊息與 Claude 較長的回覆；工具輸出請用 grep／at 回原始紀錄查。", ""]
        if not all_turns:
            lines += ["（只含最後 %d 則使用者訊息起的內容；要全部加 --all）" % turns, ""]
        for role, t, x in msgs:
            if role == "you":
                lines += ["## %s 使用者" % t[:16].replace("T", " "), "", x.strip(), ""]
            elif role == "claude" and len(x) > 200:
                lines += ["### %s Claude" % t[:16].replace("T", " "), "", x.strip(), ""]
            elif role == "summary":
                lines += ["## %s （先前內容的壓縮摘要）" % t[:16].replace("T", " "), "", x.strip()[:6000], ""]
        text = "\n".join(lines)
        if out:
            with open(out, "w") as f:
                f.write(text)
            print("寫入 %s（%.1f KB）" % (out, len(text.encode()) / 1e3))
        else:
            print(text)
    else:
        sys.exit("不認得的指令：%s" % cmd)


if __name__ == "__main__":
    main()
