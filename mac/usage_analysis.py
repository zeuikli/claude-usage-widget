"""Numbers for the 分析 page. Pure functions: counts and dollar estimates, plus agent type names (e.g. a custom subagent's name); no project or session names."""
import datetime
import html
import json
import os
import re

TTL_5M, TTL_1H = 300, 3600  # how long a prompt cache lives without being read, by the kind it was written as
MIN_SAMPLE_USD = 5  # an agent type that cost less says nothing about its rate
MAIN = "主對話"


def listed(items: list, archived: set, session_of, n: int) -> list:
    """The first n items whose session is not archived in the Claude app. Totals are computed before this."""
    return [x for x in items if session_of(x) not in archived][:n]


def context_tokens(usage):
    """Everything one request sent: input + cache write + cache read."""
    return sum(int((usage or {}).get(k) or 0) for k in ("input_tokens", "cache_creation_input_tokens", "cache_read_input_tokens"))


def cache_ttl(write_5m, write_1h):
    """Seconds the cache written by one request lives: one hour when most of it went to the 1-hour cache."""
    return TTL_1H if write_1h > write_5m else TTL_5M


def is_rewrite(gap_s, ttl_s, cache_read, context):
    """過期重寫: a request that came after the cache of the request before it (same transcript) had expired, and read
    less than half of its context (input + cache write + cache read) from the cache."""
    return bool(gap_s is not None and gap_s > ttl_s and cache_read < context * 0.5)


def cache_health(rows, days, top=4):
    """The 快取健康 block. rows: {(local date, agent type or MAIN): [$, rewrite $, rewrites, cache read, context]};
    days: the dates to cover, oldest first. Types below MIN_SAMPLE_USD have a None rate and come after the rated ones."""
    def total(keep):
        v = [sum(x) for x in zip(*(r for k, r in rows.items() if k[0] in days and keep(k)))] or [0, 0, 0, 0, 0]
        return {"cost": round(v[0], 2), "rewrite_usd": round(v[1], 2), "rewrite_n": v[2],
                "hit": round(v[3] / v[4] * 100, 1) if v[4] else None,
                "per100": round(v[1] / v[0] * 100, 2) if v[0] else None}

    def by_type(name):
        t = total(lambda k: k[1] == name)
        return [name, t["per100"] if t["cost"] >= MIN_SAMPLE_USD else None, t["cost"]]
    names = {k[1] for k in rows if k[0] in days}
    types = sorted((by_type(n) for n in names - {MAIN}), key=lambda x: (x[1] is None, -(x[1] or 0), -x[2]))
    daily = [(day, total(lambda k: k[0] == day)) for day in days]
    return dict(total(lambda k: True), main=by_type(MAIN) if MAIN in names else None, types=types[:top],
                daily=[[day, t["hit"], t["per100"]] for day, t in daily])


def weekly_cycles(hourly, resets_iso, since, now, keep=4):
    """[[start date, $, input+output tokens, is current]] for the last weekly limit windows, oldest first.
    hourly: {hour start (aware datetime): [dollars, tokens]}. The windows are counted back from the next reset the
    plan reports; one that began before `since` is left out because its data is incomplete."""
    try:
        end = datetime.datetime.fromisoformat(resets_iso)
    except (TypeError, ValueError):
        return []
    week = datetime.timedelta(days=7)
    out = []
    while end - week >= since and len(out) < keep:
        start = end - week
        rows = [v for h, v in hourly.items() if start <= h < end]
        if start <= now:
            out.append([start.astimezone().date().isoformat(), round(sum(v[0] for v in rows), 2),
                        sum(v[1] for v in rows), now < end])
        end = start
    return out[::-1]


def parse_reset(text, now):
    """「3:20pm」「Dec 28 at 4am」, or with the year once the reset falls in the next one: 「Jan 1, 2027 at 4am」.
    The CLI prints the Mac's local time. None when the text is in none of these forms."""
    txt = text.strip().replace("\u202f", " ")
    for fmt_ in ("%b %d, %Y at %I:%M%p", "%b %d, %Y at %I%p", "%b %d at %I:%M%p", "%b %d at %I%p", "%I:%M%p", "%I%p"):
        dated, yeared = "%b" in fmt_, "%Y" in fmt_
        try:
            t = (datetime.datetime.strptime(txt, fmt_) if yeared
                 else datetime.datetime.strptime("%d %s" % (now.year, txt), "%Y " + fmt_))
        except ValueError:
            continue
        if not dated:
            t = datetime.datetime.combine(now.date(), t.time())
            if t.time() < now.time():
                t += datetime.timedelta(days=1)
        elif not yeared and t.month < now.month - 6:
            t = t.replace(year=now.year + 1)
        return t.astimezone().isoformat(timespec="minutes")
    return None


TIER_PLANS = {"default_claude_max_20x": ("Ultra", 200), "default_claude_max_5x": ("Max", 100)}


def subscription(account):
    """The subscribed plan as {"name", "usd"}, from the account block Claude Code keeps in ~/.claude.json. Only these
    two values leave the Mac. None when it is not a personal plan we know the price of."""
    account = account or {}
    plan = TIER_PLANS.get(account.get("organizationRateLimitTier"))
    if not plan and account.get("organizationType") == "claude_pro":
        plan = ("Pro", 20)
    return {"name": plan[0], "usd": plan[1]} if plan else None


# ---- subscription plan lists (names and monthly USD) from the official pages ----
# Each parser is pure and returns None unless every expected plan is found with sane prices: a list is never partial.
PLAN_URLS = {"claude": "https://claude.com/pricing", "codex": "https://learn.chatgpt.com/docs/pricing.md",
             "antigravity": "https://antigravity.google/pricing"}
PLAN_BUILTIN = {
    "claude": {"plans": [{"name": "Pro", "usd": 20, "mult": 1}, {"name": "Max", "usd": 100, "mult": 5},
                         {"name": "Ultra", "usd": 200, "mult": 10}]},
    "codex": {"plus": 20, "pro": [100, 200, 500]},
    "antigravity": {"free": 0, "pro": 19.99, "ultra": 99.99},
}


def page_text(page):
    """The visible text of an HTML page, one non-empty piece per line."""
    page = re.sub(r"(?is)<(script|style)\b.*?</\1\s*>", " ", page)
    page = html.unescape(re.sub(r"(?s)<[^>]+>", "\n", page))
    return "\n".join(x.strip() for x in page.splitlines() if x.strip()) + "\n"


def _money(s):
    v = float(s.replace(",", ""))
    return int(v) if v.is_integer() else v


def _ascending(values):
    return all(a < b for a, b in zip(values, values[1:]))


def parse_claude_plans(page):
    """The individual plan cards of claude.com/pricing (the Team seats further down have other names)."""
    text = "\n" + page_text(page)
    pro = re.search(r"\nPro\n(?:(?!Max\n).*\n)*?\$([\d,.]+)\nif billed monthly", text)
    card = r"\n%s\n(?:(?!\$).*\n){0,4}?\$([\d,.]+)\nPer month\n(?:(?!%s\n).*\n)*?(\d+)x Pro usage\n"
    top = re.search(card % ("Max", "Ultra"), text)
    ultra = re.search(card % ("Ultra", "Free"), text)
    if not (pro and top and ultra):
        return None
    plans = [{"name": "Pro", "usd": _money(pro.group(1)), "mult": 1},
             {"name": "Max", "usd": _money(top.group(1)), "mult": int(top.group(2))},
             {"name": "Ultra", "usd": _money(ultra.group(1)), "mult": int(ultra.group(2))}]
    usd, mult = [x["usd"] for x in plans], [x["mult"] for x in plans]
    return {"plans": plans} if usd[0] > 0 and _ascending(usd) and _ascending(mult) else None


def parse_codex_plans(md):
    """The first Plus and Pro cards of the Codex pricing page (the individual ones come before Business)."""
    cards = {}
    for body in re.findall(r"(?s)<PricingCard\b(.*?)</PricingCard>", md):
        name = re.search(r'\bname="([^"]*)"', body)
        price = re.search(r'\bprice="\$([\d,.]+)"', body)
        if name and price:
            cards.setdefault(name.group(1), (_money(price.group(1)), body))
    if "Plus" not in cards or "Pro" not in cards:
        return None
    line = re.search(r"Plans at (.+?) USD per month", cards["Pro"][1])
    tiers = [_money(x) for x in re.findall(r"\$(\d[\d,]*(?:\.\d+)?)", line.group(1))] if line else []
    plus = cards["Plus"][0]
    if len(tiers) < 2 or tiers[0] != cards["Pro"][0] or not (plus > 0 and _ascending([plus] + tiers)):
        return None
    return {"plus": plus, "pro": tiers}


def parse_antigravity_plans(page):
    """The individual plans of antigravity.google/pricing; team and enterprise seats are ignored."""
    text = "\n" + page_text(page)
    free = re.search(r"\nFor individuals\n\$([\d,.]+)/month\n", text)
    pro = re.search(r"\nGoogle AI Pro\n\$([\d,.]+)\n/month\n", text)
    ultra = re.search(r"\nGoogle AI Ultra\n(?:From\n)?\$([\d,.]+)\n/month\n", text)
    if not (free and pro and ultra):
        return None
    out = {"free": _money(free.group(1)), "pro": _money(pro.group(1)), "ultra": _money(ultra.group(1))}
    return out if out["free"] == 0 and _ascending(list(out.values())) else None


PLAN_PARSERS = {"claude": parse_claude_plans, "codex": parse_codex_plans, "antigravity": parse_antigravity_plans}


def load_plan_catalog(platform, now, cache_dir=None, fetch=True):
    """{"fetched": ISO or None, ...plans}. The page is read at most once a day (once an hour after a failure); the
    last good list is kept in plans-<platform>.json; without one the built-in list is used (fetched = None)."""
    path = os.path.join(cache_dir or os.path.dirname(os.path.abspath(__file__)), "plans-%s.json" % platform)
    try:
        with open(path) as f:
            cache = json.load(f)
    except (OSError, ValueError):
        cache = {}

    def age(key):
        try:
            return (now - datetime.datetime.fromisoformat(cache[key])).total_seconds()
        except (KeyError, TypeError, ValueError):
            return float("inf")
    if fetch and age("fetched") > 86400 and age("attempted") > 3600:
        import urllib.request
        cache["attempted"] = now.isoformat(timespec="seconds")
        try:
            req = urllib.request.Request(PLAN_URLS[platform], headers={"User-Agent": "claude-usage-widget"})
            with urllib.request.urlopen(req, timeout=15) as r:
                found = PLAN_PARSERS[platform](r.read().decode("utf-8", "replace"))
            if found:
                cache.update(fetched=cache["attempted"], catalog=found, error=None)
            else:
                cache["error"] = "the plan list could not be read"
        except Exception as e:  # offline, timeout, page moved: keep the last good list
            cache["error"] = str(e)[:200]
        try:
            with open(path + ".tmp", "w") as f:
                json.dump(cache, f, indent=1)
            os.replace(path + ".tmp", path)
        except OSError:
            pass
    if cache.get("catalog"):
        return {"fetched": cache.get("fetched"), **cache["catalog"]}
    return {"fetched": None, **PLAN_BUILTIN[platform]}
