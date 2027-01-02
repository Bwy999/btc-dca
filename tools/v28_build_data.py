#!/usr/bin/env python3
"""V28 数据层：GitHub 每 6 小时把网页要用的 Bitview 数据算好，写成 data/v28/ 下的三个文件，手机只读文件、不再直接连 Bitview。

  data/v28/sth-density.json  短期持有者筹码集中度与当前成本分布
  data/v28/core.json    首页和定投页要用的「最新值」（很小，几 KB）
  data/v28/charts.json  指标页图表要用的历史序列（约 300 KB）

网页（V28）不再认识 Bitview 的序列名——以后 Bitview 再改名，只改这个脚本。
任何一组读取失败：沿用上一次文件里的那一组（标 stale），不让整个文件作废。
用法：python3 tools/v28_build_data.py data/v28
"""
import json
import os
import sys
import time
import urllib.error
import urllib.request

BASE = "https://bitview.space"
UA = {"User-Agent": "sats-garden-v28/1.0", "Accept": "application/json"}
PCT = [5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60, 65, 70, 75, 80, 85, 90, 95]
AGE_GROUPS = [("m1", ["under_1h", "1h_to_1d", "1d_to_1w", "1w_to_1m"]),
              ("m6", ["1m_to_2m", "2m_to_3m", "3m_to_4m", "4m_to_5m", "5m_to_6m"]),
              ("y1", ["6m_to_9m", "9m_to_1y"]),
              ("y2", ["1y_to_18m", "18m_to_2y"]),
              ("y5", ["2y_to_3y", "3y_to_4y", "4y_to_5y"]),
              ("old", ["5y_to_6y", "6y_to_7y", "7y_to_8y", "8y_to_10y", "10y_to_12y", "12y_to_15y", "over_15y"])]
BANDS = [b for _, bs in AGE_GROUPS for b in bs]
OLD_BANDS = ["5y_to_6y", "6y_to_7y", "7y_to_8y", "8y_to_10y", "10y_to_12y", "12y_to_15y", "over_15y"]


def get(url, tries=3):
    last = None
    for k in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=90) as r:
                return json.loads(r.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            last = e
            if e.code in (400, 404):
                raise
        except Exception as e:
            last = e
        time.sleep(2 * (k + 1))
    raise last


def _bulk_points(index, start):
    """估算返回的数据点数（Bitview 单次请求权重上限 320000：每序列每点约 16、日期列约 4）。"""
    s = str(start)
    if s.lstrip("-").isdigit():
        return abs(int(s))
    try:
        t0 = time.mktime(time.strptime(s[:10], "%Y-%m-%d"))
    except ValueError:
        t0 = time.mktime(time.strptime("2009-01-03", "%Y-%m-%d"))
    days = max(1, int((time.time() - t0) / 86400) + 1)
    per = {"day1": 1, "week1": 7, "month1": 30.44}.get(index, 1)
    return max(1, int(days / per) + 1)


def bulk(index, names, start):
    """返回 {名字: [数值…]}，第一列 date。按估算权重分批（每批最多 29 个序列），严格按 start 偏移对齐。"""
    out = {}
    ref_start = None
    pts = _bulk_points(index, start)
    size = max(1, min(29, (290000 - 4 * pts) // (16 * pts)))
    for i in range(0, len(names), size):
        part = names[i:i + size]
        r = get(f"{BASE}/api/series/bulk?index={index}&series={','.join(['date'] + part)}&start={start}")
        dates = r[0]["data"]
        s0 = int(r[0].get("start") or 0)
        out.setdefault("date", dates)
        if ref_start is None:
            ref_start = s0
        if dates != out["date"] or s0 != ref_start:
            raise ValueError("bulk parts misaligned")
        n_len = len(dates)
        for n, col in zip(part, r[1:]):
            cs = int(col.get("start") or 0)
            cd = col.get("data") or []
            out[n] = [cd[s0 + idx - cs] if 0 <= s0 + idx - cs < len(cd) else None for idx in range(n_len)]
        time.sleep(0.3)
    return out


def rnd(v, nd=2):
    return None if v is None else round(float(v), nd)


def pname(p):
    return "cost_basis_by_coin_median" if p == 50 else f"cost_basis_by_coin_p{p}"


# ---------- 各组数据（每组一个函数，互不影响） ----------
def g_daily():
    """近 3 年日度：价格、LTH_PSIL、长 / 短期持币量、长期持有者 30 天变化、成本分位带。"""
    names = ["price", "lth_supply_in_loss_share", "lth_supply", "sth_supply", "lth_supply_delta_1m"] + [pname(p) for p in (25, 40, 50, 60, 75)]
    r = bulk("day1", names, -1100)
    return {"d": r["date"], "price": [rnd(x) for x in r["price"]], "psil": [rnd(x) for x in r["lth_supply_in_loss_share"]],
            "lth": [rnd(x, 0) for x in r["lth_supply"]], "sth": [rnd(x, 0) for x in r["sth_supply"]],
            "lthDelta30": [rnd(x, 0) for x in r["lth_supply_delta_1m"]],
            **{f"p{p}": [rnd(x, 0) for x in r[pname(p)]] for p in (25, 40, 50, 60, 75)}}


def g_weekly():
    """2012 年起周度：和 daily 同样的列（成本分位只留 25 / 50 / 75），给图表的「5 年 / 全部」用。"""
    names = ["price", "lth_supply_in_loss_share", "lth_supply", "sth_supply", "lth_supply_delta_1m"] + [pname(p) for p in (25, 50, 75)]
    r = bulk("week1", names, "2012-01-01")
    return {"d": r["date"], "price": [rnd(x) for x in r["price"]], "psil": [rnd(x) for x in r["lth_supply_in_loss_share"]],
            "lth": [rnd(x, 0) for x in r["lth_supply"]], "sth": [rnd(x, 0) for x in r["sth_supply"]],
            "lthDelta30": [rnd(x, 0) for x in r["lth_supply_delta_1m"]],
            **{f"p{p}": [rnd(x, 0) for x in r[pname(p)]] for p in (25, 50, 75)}}


def g_price_all(today_utc=None):
    """全部历史日收盘（AHR999 的 200 日成本、拟合与 VHE 日频回测共用；严格仅含已收盘 UTC 日线，保留 start/v 兼容并输出显式日期 d 与缺口校验）。"""
    import math
    from datetime import date, datetime, timedelta, timezone
    today_dt = date.fromisoformat(today_utc) if today_utc else datetime.now(timezone.utc).date()
    r = bulk("day1", ["price"], "2010-07-17")
    raw_d, raw_p = r.get("date") or [], r.get("price") or []
    if not raw_d or len(raw_d) != len(raw_p):
        raise ValueError("priceAll empty or length mismatch")
    by_day, first_dt, prev_dt = {}, None, None
    for ds, px in zip(raw_d, raw_p):
        dt = date.fromisoformat(str(ds)[:10])
        if dt >= today_dt:
            continue
        if prev_dt is not None and dt <= prev_dt:
            raise ValueError(f"priceAll non-increasing or duplicate date: {ds}")
        if first_dt is None:
            first_dt = dt
        prev_dt = dt
        val = None
        if px is not None:
            fpx = float(px)
            if math.isfinite(fpx) and fpx > 0:
                val = rnd(fpx)
        by_day[dt] = val
    if first_dt is None or prev_dt is None:
        raise ValueError("priceAll has no completed UTC days")
    d0, dn = first_dt, prev_dt
    span = (dn - d0).days + 1
    grid_d, grid_v, gaps = [], [], []
    for k in range(span):
        cur = d0 + timedelta(days=k)
        iso = cur.isoformat()
        val = by_day.get(cur)
        grid_d.append(iso)
        grid_v.append(val)
        if val is None:
            gaps.append(iso)
    return {
        "schema": 2,
        "start": grid_d[0],
        "end": grid_d[-1],
        "d": grid_d,
        "v": grid_v,
        "gaps": gaps,
        "contiguous": len(gaps) == 0,
    }



def g_percentiles():
    r = bulk("day1", [pname(p) for p in PCT], -1)
    return {"day": r["date"][-1], "pct": PCT, "v": [rnd(r[pname(p)][-1], 0) for p in PCT]}


def g_cohort_weekly():
    """长期持有者分组成本（周度）：≤10 年、6 月–5 年、6 月–7 年、6 月–10 年。"""
    names = ["price", "realized_cap", "circulating_supply", "age_under_6m_realized_cap", "age_under_6m_supply"]
    for b in OLD_BANDS:
        names += [f"age_{b}_realized_cap", f"age_{b}_supply"]
    r = bulk("week1", names, "2013-01-01")
    n = len(r["date"])
    f = lambda k, i: float(r[k][i] or 0)
    out = {"d": r["date"], "price": [rnd(x) for x in r["price"]], "l10": [], "a5": [], "a7": [], "a10": []}
    q = lambda R, S: round(R / S) if S > 1e3 and R > 0 else None
    for i in range(n):
        oR = sum(f(f"age_{b}_realized_cap", i) for b in ("10y_to_12y", "12y_to_15y", "over_15y"))
        oS = sum(f(f"age_{b}_supply", i) for b in ("10y_to_12y", "12y_to_15y", "over_15y"))
        R10, S10 = f("realized_cap", i) - oR, f("circulating_supply", i) - oS
        Ra, Sa = R10 - f("age_under_6m_realized_cap", i), S10 - f("age_under_6m_supply", i)
        R7 = Ra - f("age_7y_to_8y_realized_cap", i) - f("age_8y_to_10y_realized_cap", i)
        S7 = Sa - f("age_7y_to_8y_supply", i) - f("age_8y_to_10y_supply", i)
        R5 = R7 - f("age_5y_to_6y_realized_cap", i) - f("age_6y_to_7y_realized_cap", i)
        S5 = S7 - f("age_5y_to_6y_supply", i) - f("age_6y_to_7y_supply", i)
        out["l10"].append(q(R10, S10)); out["a10"].append(q(Ra, Sa)); out["a7"].append(q(R7, S7)); out["a5"].append(q(R5, S5))
    return out


def g_age():
    """各币龄的持币成本：六组的持币量、平均成本、盈利占比 + 每组的成本分布（每 1,000 美元一档）。"""
    cols = {}
    for suf in ("supply", "realized_cap", "supply_in_profit"):
        r = bulk("day1", [f"age_{b}_{suf}" for b in BANDS], -1)
        cols[suf] = {b: float(r[f"age_{b}_{suf}"][-1] or 0) for b in BANDS}
        day = r["date"][-1]
    rows, dist = [], {}
    for k, bs in AGE_GROUPS:
        sp = sum(cols["supply"][b] for b in bs); cap = sum(cols["realized_cap"][b] for b in bs); pf = sum(cols["supply_in_profit"][b] for b in bs)
        rows.append({"k": k, "supply": round(sp), "avg": round(cap / sp) if sp > 0 else None, "profit": round(pf / sp, 4) if sp > 0 else None})
        acc, close = {}, 0.0
        for b in bs:
            j = get(f"{BASE}/api/urpd/age_{b}?agg=lin1000")
            close = float(j.get("close") or close)
            bk = j.get("buckets") or {}
            pr = [x["price_floor"] for x in bk] if isinstance(bk, list) else bk.get("price", [])
            su = [x["supply"] for x in bk] if isinstance(bk, list) else bk.get("supply", [])
            for p, s in zip(pr, su):
                if float(s) > 0:
                    acc[int(round(float(p)))] = acc.get(int(round(float(p))), 0.0) + float(s)
            time.sleep(0.2)
        xs = sorted(acc)
        dist[k] = {"x": xs, "y": [round(acc[x], 1) for x in xs], "close": close}
    tot = sum(r["supply"] for r in rows)
    if not 15e6 < tot < 22e6:
        raise ValueError(f"age supply total {tot}")
    return {"day": day, "rows": rows, "dist": dist}


def g_monthly():
    """2013 年起按月：价格与 LTH_PSIL（顶底区间图上标出历次深度底部和底部确认）。"""
    r = bulk("month1", ["price", "lth_supply_in_loss_share"], "2013-01-01")
    return {"m": [d[:7] for d in r["date"]], "price": [rnd(x, 0) for x in r["price"]], "psil": [rnd(x, 1) for x in r["lth_supply_in_loss_share"]]}


ADDR_GROUPS = [("<0.1", ["1_to_10_sats", "10_to_100_sats", "100_to_1k_sats", "1k_to_10k_sats", "10k_to_100k_sats", "100k_to_1m_sats", "1m_to_10m_sats"]),
               ("0.1–1", ["10m_to_100m_sats"]), ("1–10", ["1_to_10_btc"]), ("10–100", ["10_to_100_btc"]),
               ("100–1K", ["100_to_1k_btc"]), ("1K–10K", ["1k_to_10k_btc"]), ("≥10K", ["10k_to_100k_btc", "over_100k_btc"])]
ADDR_BANDS_12 = [
    ["1_to_10_sats", "10_to_100_sats", "100_to_1k_sats"], ["1k_to_10k_sats"], ["10k_to_100k_sats"],
    ["100k_to_1m_sats"], ["1m_to_10m_sats"], ["10m_to_100m_sats"], ["1_to_10_btc"], ["10_to_100_btc"],
    ["100_to_1k_btc"], ["1k_to_10k_btc"], ["10k_to_100k_btc"], ["over_100k_btc"],
]


def g_addr():
    """32 UTC samples for 30 day-over-day bars even if the newest day is incomplete."""
    from datetime import date
    import math

    bands = [b for bs in ADDR_BANDS_12 for b in bs]
    names = [f"balance_{b}_{suf}" for suf in ("address_count", "supply", "supply_delta_1m") for b in bands]
    r = bulk("day1", names, -32)

    def value(b, field, i):
        x = r[f"balance_{b}_{field}"][i]
        if x is None or isinstance(x, bool):
            raise ValueError("missing balance")
        x = float(x)
        if not math.isfinite(x) or (field != "supply_delta_1m" and x < 0):
            raise ValueError("invalid balance")
        if field == "address_count" and not x.is_integer():
            raise ValueError("noninteger count")
        return x

    def aggregate(bs, i):
        return {"count": sum(int(value(b, "address_count", i)) for b in bs),
                "supply": sum(round(value(b, "supply", i) * 10**8) for b in bs) / 10**8}

    days = {}
    for i, day in enumerate(r["date"]):
        try:
            if date.fromisoformat(day).isoformat() != day:
                continue
            snapshot = [aggregate(bs, i) for bs in ADDR_BANDS_12]
        except (KeyError, IndexError, TypeError, ValueError, OverflowError):
            continue
        if 19e6 < sum(x["supply"] for x in snapshot) < 21.1e6 and sum(x["count"] for x in snapshot):
            days[day] = (i, snapshot)
    if not days:
        raise ValueError("no complete address distribution")
    latest = max(days)
    idx, bands12 = days[latest]
    rows = []
    for k, bs in ADDR_GROUPS:
        row = aggregate(bs, idx)
        try:
            delta = round(sum(value(b, "supply_delta_1m", idx) for b in bs))
        except (KeyError, IndexError, TypeError, ValueError, OverflowError):
            delta = None
        rows.append({"k": k, "addrs": row["count"], "supply": round(row["supply"]), "d30": delta})
    return {"day": latest, "rows": rows, "bands12": bands12,
            "history12": [{"day": d, "bands12": days[d][1]} for d in sorted(days)]}


def ahr_all(pa):
    """AHR999 全部历史（与前端 focusAhrHistory / tools/daily_state.py 同一算法：严格连续 200 日定投成本 + 新拟合，遇缺口重置窗口）。"""
    import math
    from datetime import date, timedelta
    A, B = 5.5856, -16.1567
    d0 = date.fromisoformat(pa["start"])
    base = (d0 - date(2009, 1, 3)).days
    v, win, inv, out = pa["v"], [], 0.0, []
    for i, p in enumerate(v):
        if p and p > 0:
            win.append(p); inv += 1 / p
            if len(win) > 200:
                inv -= 1 / win.pop(0)
        else:
            win = []; inv = 0.0
            out.append(None); continue
        if len(win) < 200:
            out.append(None); continue
        out.append(round(p * p / ((200 / inv) * 10 ** (A * math.log10(base + i) + B)), 3))
    k = next((i for i, x in enumerate(out) if x is not None), len(out))
    return {"start": (d0 + timedelta(days=k)).isoformat(), "v": out[k:]}


def g_sync():
    j = get(f"{BASE}/api/server/sync")
    return {"height": j.get("computed_height") or j.get("indexed_height"), "behind": j.get("blocks_behind"), "ts": j.get("last_indexed_at_unix")}


def g_signal():
    """定投信号：AHR999（新拟合）、顶底区间、牛市后期风控——直接用 tools/daily_state.py 的算法（与 V27 网页、每日推送一致），
    再加上 V27.8 的深度底部（LTH_PSIL ≥ 42%）和 V27.9 的底部确认（冲上 42% 后回落 8 个百分点）。"""
    import importlib.util
    spec = importlib.util.spec_from_file_location("ds", os.path.join(os.path.dirname(os.path.abspath(__file__)), "daily_state.py"))
    ds = importlib.util.module_from_spec(spec); spec.loader.exec_module(ds)
    a, t = ds.ahr999(), ds.zones()
    r = bulk("month1", ["price", "lth_supply_in_loss_share"], "2013-01-01")
    ms, ps, px = [d[:7] for d in r["date"]], [x if x is None else float(x) for x in r["lth_supply_in_loss_share"]], [float(x or 0) for x in r["price"]]
    i = len(ms) - 1
    deep = ps[i] is not None and ps[i] >= 42
    confirm = None
    hit = next((q for q in range(i, max(-1, i - 25), -1) if ps[q] is not None and ps[q] >= 42), -1)
    if hit >= 0:
        st = hit
        while st > 0 and ps[st - 1] is not None and ps[st - 1] >= 42:
            st -= 1
        pk = max(range(st, hit + 1), key=lambda q: ps[q])
        cm = next((q for q in range(pk + 1, i + 1) if ps[q] is not None and ps[q] <= ps[pk] - 8), -1)
        end = i if cm < 0 else cm
        lo = min(range(st, end + 1), key=lambda q: px[q])
        confirm = {"state": "confirmed" if cm >= 0 else "inProgress", "month": ms[cm] if cm >= 0 else None, "lowMonth": ms[lo], "peak": round(ps[pk], 1), "peakMonth": ms[pk]}
    zone = "bottom" if (t["zone"] == "bottom" or deep) else t["zone"]
    return {"day": a["day"], "ahr": a["ahr"], "ahrZone": a["zone"], "month": t["month"], "zone": zone, "bottomGauge": None if t["score"] is None else round(100 - t["score"]),
            "topEvidence": t.get("topEvidence"), "risk": t["risk"], "psil": None if ps[i] is None else round(ps[i], 1), "deep": deep, "confirm": confirm}


def g_urpd():
    """精细 $1K 筹码分布（URPD）最新快照及 1日 / 7日 / 30日前对比快照，供筹码变动叠加图同源秒读。"""
    from datetime import date, timedelta
    cur = get(f"{BASE}/api/urpd/all?agg=lin1000")
    b = cur.get("buckets") or {}
    day = str(cur.get("date") or "")
    out = {
        "day": day,
        "price": [round(float(x)) for x in (b.get("price") or [])],
        "supply": [rnd(x, 2) for x in (b.get("supply") or [])],
        "rc": [None if x is None else round(float(x)) for x in (b.get("realized_cap") or [])],
        "pnl": [None if x is None else round(float(x)) for x in (b.get("unrealized_pnl") or [])],
        "prev": {},
    }
    if day:
        base_dt = date.fromisoformat(day)
        for d in (1, 7, 30):
            for off in (d, d + 1, max(1, d - 1)):
                td = (base_dt - timedelta(days=off)).isoformat()
                try:
                    pj = get(f"{BASE}/api/urpd/all/{td}?agg=lin1000")
                    pb = pj.get("buckets") or {}
                    if pb.get("price") and pb.get("supply"):
                        out["prev"][str(d)] = {
                            "day": str(pj.get("date") or td),
                            "price": [round(float(x)) for x in pb["price"]],
                            "supply": [rnd(x, 2) for x in pb["supply"]],
                        }
                        break
                except Exception:
                    continue
    return out


def g_bottoms_top():
    """Bitview Bottoms 周期底部精准榜前三名及最新线值，供首页价格关键位同源秒读。"""
    rk = get(f"{BASE}/bottoms/ranking.json")
    ranked = rk.get("ranked") or []
    if not ranked:
        raise ValueError("bottoms ranking empty")
    top3 = ranked[:3]
    ids = [x["row"]["id"] for x in top3]
    r = bulk("day1", ids, -7)
    dates = r.get("date") or []
    day_iso = ""
    top_out = []
    for item in top3:
        sid = item["row"]["id"]
        vals = r.get(sid) or []
        px, d_hit = None, ""
        for ds, v in zip(reversed(dates), reversed(vals)):
            if v is not None and float(v) > 0:
                px = rnd(v)
                d_hit = str(ds)[:10]
                break
        if d_hit and d_hit > day_iso:
            day_iso = d_hit
        top_out.append({
            "rank": int(item.get("rank") or 1),
            "id": sid,
            "worst": rnd(item.get("worst"), 4),
            "price": px,
            "misses": [rnd(a.get("miss"), 4) if isinstance(a, dict) and a.get("miss") is not None else None for a in (item["row"].get("at") or [])],
        })
    return {
        "day": day_iso,
        "rankedCount": len(ranked),
        "lows": rk.get("lows") or [],
        "top": top_out,
    }


GROUPS_CHARTS = {"daily": g_daily, "priceAll": g_price_all, "cohortWeekly": g_cohort_weekly, "age": g_age, "monthly": g_monthly, "addr": g_addr, "weekly": g_weekly, "urpd": g_urpd}
GROUPS_CORE = {"percentiles": g_percentiles, "sync": g_sync, "signal": g_signal, "bottomsTop": g_bottoms_top}


def latest(daily, cohort, age, pct):
    """core.json 里的「最新值」：首页结论和定投页只需要这些。"""
    out = {}
    if daily:
        i = len(daily["d"]) - 1
        while i > 0 and daily["price"][i] is None:
            i -= 1
        ratio = [l / s if l and s else None for l, s in zip(daily["lth"], daily["sth"])]
        peak = max((x for x in ratio[-500:] if x), default=None)
        out["price30d"] = daily["price"][i - 30] if i >= 30 else None
        out.update({"day": daily["d"][i], "price": daily["price"][i], "psil": daily["psil"][i], "lthDelta30": daily["lthDelta30"][i],
                    "lthSthRatio": rnd(ratio[i], 3), "lthSthFromPeak": rnd(ratio[i] / peak - 1, 4) if peak and ratio[i] else None,
                    "costMedian": daily["p50"][i], "costP25": daily["p25"][i], "costP75": daily["p75"][i]})
    if cohort:
        out["cohort"] = {k: next((x for x in reversed(cohort[k]) if x), None) for k in ("l10", "a5", "a7", "a10")}
    if age:
        out["newBuyers"] = next((r for r in age["rows"] if r["k"] == "m1"), None)
    if pct and out.get("price"):
        v, px, pos = pct["v"], out["price"], None
        if v and v[0] and v[0] > 0 and px < v[0]:
            pos = max(1, round(5 * px / v[0]))
        for k in range(len(v) - 1):
            if v[k] and v[k] > 0 and v[k + 1] and v[k] <= px < v[k + 1]:
                import math
                pos = PCT[k] if v[k + 1] <= v[k] else round(PCT[k] + 5 * math.log(px / v[k]) / math.log(v[k + 1] / v[k]))
        if v and v[-1] and px >= v[-1]:
            pos = 95
        out["pricePercentile"] = pos
    return out


def run(groups, old):
    res, stale = {}, []
    for name, fn in groups.items():
        try:
            res[name] = fn()
            print("✓", name)
        except Exception as e:
            print("✗", name, "：", e)
            if old.get(name) is not None:
                res[name] = old[name]; stale.append(name)
    return res, stale


def load(path):
    try:
        return json.load(open(path, encoding="utf-8"))
    except Exception:
        return {}


def main():
    out = sys.argv[1] if len(sys.argv) > 1 else "data/v28"
    os.makedirs(out, exist_ok=True)
    pc, pk = os.path.join(out, "charts.json"), os.path.join(out, "core.json")
    oldc, oldk = load(pc), load(pk)
    charts, s1 = run(GROUPS_CHARTS, oldc)
    core, s2 = run(GROUPS_CORE, oldk)
    if not charts.get("daily"):
        raise SystemExit("日度数据读取失败且没有上一次的文件，不写入")
    now = int(time.time() * 1000)
    if charts.get("priceAll"):
        try:
            charts["ahrAll"] = ahr_all(charts["priceAll"])
        except Exception as e:
            print("✗ ahrAll ：", e)
            if oldc.get("ahrAll"):
                charts["ahrAll"] = oldc["ahrAll"]
    charts.update({"v": 1, "ts": now, "stale": s1})
    hist = dict(oldk.get("zoneHistory") or {})
    sg = core.get("signal")
    if sg and sg.get("month"):
        hist[sg["month"]] = {"zone": sg["zone"], "deep": bool(sg.get("deep"))}
    core["zoneHistory"] = {k: hist[k] for k in sorted(hist)[-60:]}
    core.update({"v": 1, "ts": now, "stale": s1 + s2,
                 "latest": latest(charts.get("daily"), charts.get("cohortWeekly"), charts.get("age"), core.get("percentiles"))})
    for path, data in ((pc, charts), (pk, core)):
        tmp = path + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(data, f, separators=(",", ":"), ensure_ascii=False)
        os.replace(tmp, path)
        print(path, os.path.getsize(path) // 1024, "KB")
    try:
        if __package__:
            from .precompute_sth_density import update as update_sth
        else:
            from precompute_sth_density import update as update_sth
        update_sth(os.path.join(out, "sth-density.json"))
    except Exception as exc:
        print("::warning::STH 筹码集中度同步失败，保留上次快照。", exc)
    return 0


if __name__ == "__main__":
    sys.exit(main())
