"""Numbers for the 分析 page. Pure functions: counts and dollar estimates only, no names."""
import datetime

IDLE_S, BIG_WRITE = 300, 100_000  # a subagent's prompt cache lives 5 minutes


def listed(items: list, archived: set, session_of, n: int) -> list:
    """The first n items whose session is not archived in the Claude app. Totals are computed before this."""
    return [x for x in items if session_of(x) not in archived][:n]


def is_rewrite(gap_s, cache_write, subagent):
    """A subagent that waited past its cache lifetime and then wrote its whole context again."""
    return bool(subagent and gap_s is not None and gap_s > IDLE_S and cache_write >= BIG_WRITE)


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
