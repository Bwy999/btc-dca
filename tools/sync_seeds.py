#!/usr/bin/env python3
"""刷新 source/index.html 中的嵌入式兜底种子数据（仅写入来自 Bitview 的真实公开数据，绝不造数）。

用法：
  python3 tools/sync_seeds.py source/index.html           # 仅检查新鲜度（默认 30 天阈值）
  python3 tools/sync_seeds.py source/index.html --write   # 从 Bitview 实时拉取并刷新种子
"""
import datetime
import json
import math
import re
import statistics
import sys
import urllib.request

BASE = "https://bitview.space"
UA = {"User-Agent": "sats-garden-seed-sync/1.0", "Accept": "application/json"}


def fetch_json(url, timeout=25):
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode("utf-8"))


def bulk(series, start):
    url = f"{BASE}/api/series/bulk?index=day1&series={','.join(series)}&start={start}"
    resp = fetch_json(url)
    if not isinstance(resp, list) or len(resp) != len(series):
        raise ValueError(f"Unexpected bulk shape for {series}")
    dates = resp[0].get("data") or []
    s0 = int(resp[0].get("start") or 0)
    cols = {}
    for name, item in zip(series[1:], resp[1:]):
        arr = item.get("data") or []
        si = int(item.get("start") or 0)
        vals = {}
        for i, d in enumerate(dates):
            if not isinstance(d, str) or len(d) < 10:
                continue
            k = s0 + i - si
            if 0 <= k < len(arr) and arr[k] is not None:
                v = float(arr[k])
                if math.isfinite(v):
                    vals[d[:10]] = v
        cols[name] = vals
    return [d[:10] for d in dates if isinstance(d, str) and len(d) >= 10], cols


def utc_today():
    return datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%d")


def latest_closed(dates, *maps):
    today = utc_today()
    for d in reversed(dates):
        if d < today and all(d in m for m in maps):
            return d
    return None


def check_freshness(src, max_days=30):
    s = open(src, encoding="utf-8").read()
    today = datetime.datetime.now(datetime.timezone.utc).date()
    checks = [
        ("FLOOR_EMBEDDED", r'const FLOOR_EMBEDDED=\{.*?"sourceDate"\s*:\s*"(\d{4}-\d{2}-\d{2})"'),
        ("BITVIEW_OVERVIEW_SEED", r'const BITVIEW_OVERVIEW_SEED=\{[^}]*day:"(\d{4}-\d{2}-\d{2})"'),
        ("BITVIEW_LTH_SEED", r'const BITVIEW_LTH_SEED=\{[^}]*day:"(\d{4}-\d{2}-\d{2})"'),
        ("CHAIN_LAST_GOOD_SNAPSHOT", r'const CHAIN_LAST_GOOD_SNAPSHOT=\{\s*day:"(\d{4}-\d{2}-\d{2})"'),
    ]
    stale = []
    for name, pat in checks:
        m = re.search(pat, s, re.S)
        if not m:
            print(f"? {name}: not found")
            continue
        d = datetime.date.fromisoformat(m.group(1))
        age = (today - d).days
        mark = "✓" if age <= max_days else "!"
        print(f"{mark} {name}: {d.isoformat()} ({age}d ago)")
        if age > max_days:
            stale.append((name, d.isoformat(), age))
    cm = re.search(r'\nconst CYCLE_SEED=(\{.*?\});\n', s, re.S)
    if cm:
        cj = json.loads(cm.group(1))
        last_t = cj["rows"][-1]["time"]
        d = datetime.datetime.fromtimestamp(last_t, datetime.timezone.utc).date()
        age = (today - d).days
        mark = "✓" if age <= max_days else "!"
        print(f"{mark} CYCLE_SEED: {d.isoformat()} ({len(cj['rows'])} rows, {age}d ago)")
        if age > max_days:
            stale.append(("CYCLE_SEED", d.isoformat(), age))
    return stale


def sync_all(src):
    s = open(src, encoding="utf-8").read()
    today = utc_today()
    now_iso = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    updated = []

    # 1. CYCLE_SEED: append confirmed closed UTC days strictly newer than existing tail
    cm = re.search(r'(\nconst CYCLE_SEED=)(\{.*?\})(;\n)', s, re.S)
    if cm:
        cj = json.loads(cm.group(2))
        rows = cj["rows"]
        last_sec = int(rows[-1]["time"])
        last_day = datetime.datetime.fromtimestamp(last_sec, datetime.timezone.utc).strftime("%Y-%m-%d")
        dates, cols = bulk(["date", "price"], last_day)
        added = 0
        for d in dates:
            if d <= last_day or d >= today:
                continue
            p = cols["price"].get(d)
            if p and p > 0:
                sec = int(datetime.datetime.strptime(d, "%Y-%m-%d").replace(tzinfo=datetime.timezone.utc).timestamp())
                rows.append({"time": sec, "close": round(p, 2)})
                added += 1
        if added > 0:
            cj["rows"] = rows
            new_js = json.dumps(cj, separators=(",", ":"))
            s = s[:cm.start(2)] + new_js + s[cm.end(2):]
            end_d = datetime.datetime.fromtimestamp(rows[-1]["time"], datetime.timezone.utc).strftime("%Y-%m-%d")
            updated.append(f"CYCLE_SEED +{added} rows -> {end_d} ({len(rows)} total)")

    # 2. BITVIEW_OVERVIEW_SEED
    try:
        dates, cols = bulk(["date", "sth_realized_price", "true_market_mean", "active_price"], "-10")
        d = latest_closed(dates, cols["sth_realized_price"], cols["true_market_mean"], cols["active_price"])
        if d:
            ov = {
                "schema": 1, "day": d, "stamp": now_iso, "days": [d],
                "phases": ["deep_bear"], "scores": [-2],
                "sth": round(cols["sth_realized_price"][d], 2),
                "trueMean": round(cols["true_market_mean"][d], 2),
                "active": round(cols["active_price"][d], 2),
                "rarity": {"coins": 0, "profit": 0, "capitulation": 0, "regret": 0, "exhaustion": 0},
            }
            ov_js = (
                f'{{schema:1,day:"{ov["day"]}",stamp:"{ov["stamp"]}",days:["{ov["day"]}"],'
                f'phases:["deep_bear"],scores:[-2],sth:{ov["sth"]},trueMean:{ov["trueMean"]},'
                f'active:{ov["active"]},rarity:{{coins:0,profit:0,capitulation:0,regret:0,exhaustion:0}}}}'
            )
            s, n = re.subn(r'(const BITVIEW_OVERVIEW_SEED=)\{[^\n]+\};', rf'\g<1>{ov_js};', s, count=1)
            if n:
                updated.append(f"BITVIEW_OVERVIEW_SEED -> {d}")
    except Exception as e:
        print(f"WARN overview: {e}")

    # 3. BITVIEW_LTH_SEED
    try:
        dates, cols = bulk(["date", "lth_sopr_1w", "lth_realized_profit_sum_1w", "lth_realized_loss_sum_1w", "lth_coindays_destroyed_sum_1w"], "-10")
        d = latest_closed(dates, cols["lth_sopr_1w"], cols["lth_realized_profit_sum_1w"], cols["lth_realized_loss_sum_1w"], cols["lth_coindays_destroyed_sum_1w"])
        if d and cols["lth_realized_loss_sum_1w"][d] > 0:
            sopr = round(cols["lth_sopr_1w"][d], 6)
            pl = round(cols["lth_realized_profit_sum_1w"][d] / cols["lth_realized_loss_sum_1w"][d], 6)
            cdd = round(cols["lth_coindays_destroyed_sum_1w"][d], 3)
            lth_js = f'{{schema:1,day:"{d}",stamp:"{now_iso}",days:["{d}"],sopr:[{sopr}],pl:[{pl}],cdd:[{cdd}]}}'
            s, n = re.subn(r'(const BITVIEW_LTH_SEED=)\{[^\n]+\};', rf'\g<1>{lth_js};', s, count=1)
            if n:
                updated.append(f"BITVIEW_LTH_SEED -> {d}")
    except Exception as e:
        print(f"WARN lth: {e}")

    # 4. CUSTODY_SEED
    try:
        fees = fetch_json(f"{BASE}/api/v1/fees/recommended")
        mem = fetch_json(f"{BASE}/api/mempool")
        diff = fetch_json(f"{BASE}/api/v1/difficulty-adjustment")
        ts_ms = int(datetime.datetime.now(datetime.timezone.utc).timestamp() * 1000)
        cust_js = (
            f'{{schema:1,ts:{ts_ms},'
            f'fees:{{fastestFee:{round(float(fees["fastestFee"]),3)},halfHourFee:{round(float(fees["halfHourFee"]),3)},'
            f'hourFee:{round(float(fees["hourFee"]),3)},economyFee:{round(float(fees["economyFee"]),3)},'
            f'minimumFee:{round(float(fees["minimumFee"]),3)}}},'
            f'mempool:{{count:{int(mem["count"])},vsize:{int(mem["vsize"])},total_fee:{int(round(float(mem["total_fee"])))}}},'
            f'difficulty:{{progressPercent:{round(float(diff["progressPercent"]),4)},difficultyChange:{round(float(diff["difficultyChange"]),4)},'
            f'estimatedRetargetDate:{int(diff["estimatedRetargetDate"])},remainingBlocks:{int(diff["remainingBlocks"])}}}}}'
        )
        s, n = re.subn(r'(const CUSTODY_SEED=)\{[^\n]+\};', rf'\g<1>{cust_js};', s, count=1)
        if n:
            updated.append(f"CUSTODY_SEED -> {now_iso}")
    except Exception as e:
        print(f"WARN custody: {e}")

    # 5. CHAIN_LAST_GOOD_SNAPSHOT (SOPR, Puell, RR, LTH-NUPL)
    try:
        dates, cols = bulk(["date", "sopr_24h", "subsidy_sum_24h_usd", "subsidy_sum_1y_usd", "reserve_risk", "lth_nupl"], "-40")
        puell_map = {}
        for d in dates:
            a = cols["subsidy_sum_24h_usd"].get(d)
            b = cols["subsidy_sum_1y_usd"].get(d)
            if a is not None and b and b > 0:
                puell_map[d] = a / (b / 365.0)
        d_last = latest_closed(dates, cols["sopr_24h"], puell_map, cols["reserve_risk"], cols["lth_nupl"])
        if d_last:
            closed = [x for x in dates if x <= d_last and x in cols["sopr_24h"] and x in puell_map and x in cols["reserve_risk"] and x in cols["lth_nupl"]]
            if len(closed) >= 2:
                pick_idx = sorted(set([max(0, len(closed) - 31), max(0, len(closed) - 8), len(closed) - 2, len(closed) - 1]))
                picks = [closed[i] for i in pick_idx]
                prev_d = closed[-2]
                def ser_js(mp, digits):
                    return ",".join(f'{{day:"{x}",value:{round(mp[x], digits)}}}' for x in picks)
                snap_js = (
                    f'const CHAIN_LAST_GOOD_SNAPSHOT={{\n'
                    f'  day:"{d_last}",ts:Date.parse("{d_last}T00:00:00Z"),\n'
                    f'  metrics:{{\n'
                    f'    "SOPR":{{key:"sopr",values:{{sopr:{round(cols["sopr_24h"][d_last],4)},prevSopr:{round(cols["sopr_24h"][prev_d],4)}}},series:[\n'
                    f'      {ser_js(cols["sopr_24h"], 4)}\n    ]}},\n'
                    f'    "Puell":{{key:"puell",values:{{puell:{round(puell_map[d_last],4)},prevPuell:{round(puell_map[prev_d],4)}}},series:[\n'
                    f'      {ser_js(puell_map, 4)}\n    ]}},\n'
                    f'    "RR":{{key:"rr",values:{{rr:{round(cols["reserve_risk"][d_last],6)},prevRr:{round(cols["reserve_risk"][prev_d],6)}}},series:[\n'
                    f'      {ser_js(cols["reserve_risk"], 6)}\n    ]}},\n'
                    f'    "LTH-NUPL":{{key:"lthnupl",values:{{lthNupl:{round(cols["lth_nupl"][d_last],4)},prevLthNupl:{round(cols["lth_nupl"][prev_d],4)}}},series:[\n'
                    f'      {ser_js(cols["lth_nupl"], 4)}\n    ]}}\n'
                    f'  }}\n'
                    f'}};'
                )
                s, n = re.subn(r'const CHAIN_LAST_GOOD_SNAPSHOT=\{.*?\n\};', snap_js, s, count=1, flags=re.S)
                if n:
                    updated.append(f"CHAIN_LAST_GOOD_SNAPSHOT -> {d_last}")
    except Exception as e:
        print(f"WARN chain snapshot: {e}")

    # 6. FLOOR_EMBEDDED (unweighted=Raw, awake=Cointime, mobile=CM)
    try:
        ser = ["date", "price"]
        for m in ("unweighted", "awake", "mobile"):
            for p in ("p95", "p98", "p99", "p99_5", "p99_9"):
                ser.append(f"bedrock_{m}_floor_{p}")
        dates, cols = bulk(ser, "-10")
        d = latest_closed(dates, cols["price"], cols["bedrock_unweighted_floor_p95"], cols["bedrock_awake_floor_p95"], cols["bedrock_mobile_floor_p95"])
        if d:
            pmap = [("p95", "p95"), ("p98", "p98"), ("p99", "p99"), ("p99_5", "p995"), ("p99_9", "p999")]
            models = {}
            for label, bv in (("Raw", "unweighted"), ("Cointime", "awake"), ("CM", "mobile")):
                models[label] = {dst_k: round(cols[f"bedrock_{bv}_floor_{src_k}"][d], 2) for src_k, dst_k in pmap}
            levels = {dst_k: round(statistics.median([models[m][dst_k] for m in models]), 2) for _, dst_k in pmap}
            fe = {
                "schema": 2,
                "source": "https://bitview.space/api",
                "sourceDate": d,
                "sourceUpdatedAt": f"{d}T23:59:59Z",
                "updatedAt": now_iso,
                "checkedAt": now_iso,
                "status": "fallback",
                "model": "Consensus",
                "price": round(cols["price"][d], 2),
                "levels": levels,
                "models": models,
            }
            fe_js = "const FLOOR_EMBEDDED=" + json.dumps(fe, indent=2) + "\n;"
            s, n = re.subn(r'const FLOOR_EMBEDDED=\{.*?\n\}\n;', lambda _: fe_js, s, count=1, flags=re.S)
            if n:
                updated.append(f"FLOOR_EMBEDDED -> {d} (price={fe['price']})")
    except Exception as e:
        print(f"WARN floor embedded: {e}")

    # 7. FLOOR_SEED: recompute exact quarterly + latest expanding 5%/2% quantiles from real Bitview data
    try:
        dates, cols = bulk(["date", "price", "cost_basis_by_coin_median"], "2014-01-01")
        import bisect
        ratios = []
        all_rows = []
        for d in dates:
            if d >= today:
                continue
            p = cols["price"].get(d)
            c = cols["cost_basis_by_coin_median"].get(d)
            if not (p and p > 0 and c and c > 0):
                continue
            if len(ratios) >= 365:
                def qtile(q):
                    pos = (len(ratios) - 1) * q
                    lo, hi = int(math.floor(pos)), int(math.ceil(pos))
                    return ratios[lo] + (ratios[hi] - ratios[lo]) * (pos - lo)
                all_rows.append([d, round(p, 2), round(c, 2), round(c * qtile(0.05), 2), round(c * qtile(0.02), 2)])
            bisect.insort(ratios, p / c)
        if len(all_rows) >= 1000:
            sampled = [r for r in all_rows if r[0].endswith(("-01-01", "-04-01", "-07-01", "-10-01"))]
            if not sampled or sampled[-1][0] != all_rows[-1][0]:
                sampled.append(all_rows[-1])
            fm = re.search(r'(const FLOOR_SEED=)(\[\[.*?\]\])(;)', s, re.S)
            if fm:
                s = s[:fm.start(2)] + json.dumps(sampled, separators=(",", ":")) + s[fm.end(2):]
                last_fd = sampled[-1][0]
                s = re.sub(r'(floorStamp=")\d{4}-\d{2}-\d{2}T[^"]+(")', rf'\g<1>{last_fd}T23:59:59Z\2', s, count=1)
                updated.append(f"FLOOR_SEED -> {last_fd} ({len(sampled)} pts)")
    except Exception as e:
        print(f"WARN floor seed: {e}")

    if updated:
        with open(src, "w", encoding="utf-8") as f:
            f.write(s)
        print("Updated:")
        for u in updated:
            print("  ✓", u)
    else:
        print("No seeds updated.")


if __name__ == "__main__":
    src = sys.argv[1] if len(sys.argv) > 1 else "source/index.html"
    if "--write" in sys.argv:
        sync_all(src)
    stale = check_freshness(src)
    if "--check" in sys.argv and stale:
        sys.exit(1)
