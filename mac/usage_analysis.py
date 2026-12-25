"""Numbers for the 分析 page. Pure functions: counts and dollar estimates, plus agent type names (e.g. a custom subagent's name); no project or session names."""
import datetime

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
