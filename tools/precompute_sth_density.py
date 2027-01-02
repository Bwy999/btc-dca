#!/usr/bin/env python3
"""STH realized supply density, block age <= 155 days and prices within ±10%.

Run from the V28 publisher, or python3 tools/precompute_sth_density.py.
Prices are integer USD cents and quantities satoshis on disk and throughout
the calculation. No approximate bins, 150-day cohorts or exchange API keys.
"""
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
import gzip
import json
import math
import os
import sys
import time
import urllib.request

API = "https://bitview.space/api/"
MODEL = "block-155d-pm10-v1"
AGE = 155 * 86400
KEEP = 180
ONE = timedelta(days=1)
SEED = Path(__file__).resolve().parents[1] / "snapshots" / "sth-density.json"


def get(route):
    req = urllib.request.Request(API + route, headers={
        "User-Agent": "SatsGarden/2.6.8", "Accept-Encoding": "gzip"})
    for i in range(3):
        try:
            with urllib.request.urlopen(req, timeout=36) as resp:
                raw = resp.read()
                return json.loads(gzip.decompress(raw) if raw[:2] == b"\x1f\x8b" else raw)
        except (OSError, ValueError) as err:
            if i == 2 or getattr(err, "code", 0) in (400, 404, 429):
                raise
            time.sleep(2 + 3 * i)


def check(ok, reason):
    if not ok:
        raise ValueError(reason)


def units(x, factor):
    check(type(x) in (float, int) and math.isfinite(x) and x >= 0, "invalid price or supply")
    return round(x * factor)


def utc(ts):
    return datetime.fromtimestamp(ts, timezone.utc).date()


def block_prices(read, height, oldest_day):
    """Get an unbroken series, including a block before the oldest cutoff."""
    stop = height + 1
    boundary = int(datetime.combine(oldest_day, datetime.min.time(), timezone.utc).timestamp()) - AGE
    prices = {}
    while stop:
        start = max(0, stop - 9000)
        table = read(f"series/price,timestamp_monotonic/height/table?start={start}&end={stop}")
        cols = table["columns"]
        h, p, t = [cols.index(c) for c in ("height", "price", "timestamp_monotonic")]
        check(len(table["rows"]) == stop-start, "incomplete block range")
        last = 0
        for i, row in enumerate(table["rows"], start):
            ts, cents = row[t], units(row[p], 100)
            check(row[h] == i and cents > 0 and type(ts) is int and ts >= last, "invalid block row")
            prices[i] = ts, cents
            last = ts
        if stop in prices:
            check(last <= prices[stop][0], "non-monotonic block clock")
        if prices[start][0] < boundary:
            break
        stop = start
    return prices


def balances(snapshot, start):
    h = snapshot["height"]
    a = snapshot["origins"]["supply"]
    check(len(a) == h+1 and 0 <= start <= h and "date" not in snapshot["origins"], "expected block origins")
    return {i: units(a[i], 100_000_000) for i in range(start, h+1)}


def measure(hold, prices, height, profile=False):
    """Both bounds are inclusive, including at exactly 155 × 86400 seconds."""
    ts, spot = prices[height]
    cutoff = ts - AGE
    total = inside = 0
    costs = {}
    i = height
    while i >= 0 and prices[i][0] >= cutoff:
        at, cost = prices[i]
        sat = hold[i]
        check(type(sat) is int and sat >= 0 and cost > 0 and at <= ts, "invalid origin")
        total += sat
        if 9 * spot <= 10 * cost <= 11 * spot:
            inside += sat
        if profile and sat:
            costs[cost] = costs.get(cost, 0) + sat
        i -= 1
    check(0 < total <= 21_000_000 * 100_000_000, "empty or invalid STH supply")
    if profile:
        return {"height":height, "time":ts, "price":spot, "total":total,
                "inside":inside, "costs":sorted(costs.items())}
    return [utc(ts).isoformat(), height, spot, total, inside]


def rewind(hold, diff, target, height, start):
    """Undo one UTC day. Its new outputs disappear and previous outputs return."""
    first = diff["first"]
    check(diff["date"] == target.isoformat() and diff["last"] == height and start < first <= height,
          "non-contiguous UTXO history")
    for k in ("spent", "created"):
        data = diff[k]
        check(len(data["height"]) == len(data["supply"]) > 0, "truncated UTXO diff")
        prev = -1
        for i, qty in zip(data["height"], data["supply"]):
            check(type(i) is int and prev < i <= height, "invalid height in diff")
            prev = i
            if i < start:
                continue
            sat = units(qty, 100_000_000)
            if k == "spent":
                hold[i] += sat
            else:
                check(i >= first and hold[i] == sat, "creation amount mismatch")
    check(diff["created"]["height"] == list(range(first,height+1)), "missing blocks")
    for i in range(first, height+1):
        del hold[i]
    return first-1


def history(read, snap, prices, finish, oldest):
    check(snap["date"] == finish.isoformat(), "wrong closing snapshot")
    height, start = snap["height"], min(prices)
    hold = balances(snap, start)
    day = finish
    while day >= oldest:
        row = measure(hold, prices, height)
        check(row[0] == day.isoformat(), "block day mismatch")
        yield row
        if day == oldest:
            break
        diff = read(f"utxo-set/{day.isoformat()}/diff")
        if day == finish:
            check(diff["hash"] == snap["hash"], "closing block mismatch")
        height = rewind(hold, diff, day, height, start)
        day -= ONE


def load(path):
    try:
        obj = json.loads(path.read_bytes())
        if obj["v"] == 1 and obj["model"] == MODEL:
            return obj
    except (OSError, ValueError, KeyError, TypeError):
        pass
    return {}


def update(path, read=get, seed=SEED, max_days=12):
    """Each scheduled run needs only the current and latest completed day.
    Bound catch-up work so a missing archive cannot stall other V28 feeds.
    """
    path = Path(path)
    old, base = load(path), load(seed)
    latest = read("utxo-set")
    tipday = date.fromisoformat(latest["date"])
    end = tipday-ONE
    since = end-timedelta(days=KEEP-1)
    known = {}
    for src in (base, old):
        if src.get("tip",{}).get("height",-1) > latest["height"]:
            raise ValueError("upstream behind existing snapshot")
        for row in src.get("days",[]):
            if since <= date.fromisoformat(row[0]) <= end:
                known[row[0]] = row
    missing = [end-timedelta(days=i) for i in range(KEEP)
               if (end-timedelta(days=i)).isoformat() not in known]
    # A new publication must use the UTXO set of that block, not today's
    # cohort repriced with a historical quote.
    through = missing[0] if missing else end
    oldest = max(since,through-timedelta(days=max_days-1),missing[-1] if missing else end)
    prices = block_prices(read,latest["height"],oldest)
    tip = measure(balances(latest,min(prices)),prices,latest["height"],True)
    check(utc(tip["time"]) == tipday, "wrong latest block date")
    tip["hash"] = latest["hash"]
    if missing:
        snap = read("utxo-set/"+through.isoformat())
        for row in history(read,snap,prices,through,oldest):
            known[row[0]] = row
    rows = [known[k] for k in sorted(known)]
    check(len(rows) >= 2 and rows[-1][0] == end.isoformat(), "incomplete final day")
    payload = {"v":1,"model":MODEL,"days":rows,"tip":tip}
    path.parent.mkdir(exist_ok=True,parents=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(payload,separators=(",",":"),allow_nan=False),encoding="utf-8")
    os.replace(tmp,path)
    print("STH density",len(rows),"closed days through",rows[-1][0],"block",tip["height"],
          "%.2f%%"%(100*tip["inside"]/tip["total"]))
    return payload


if __name__ == "__main__":
    update(sys.argv[1] if len(sys.argv)>1 else "data/v28/sth-density.json")
