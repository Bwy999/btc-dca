#!/usr/bin/env python3
"""每日状态与 iPhone 推送（V26.4）

在 GitHub Actions 里每天运行一次：
  1. 用 Bitview 数据计算与网站完全相同的「今日结论」：AHR999（新拟合）、顶底区间、牛市后期风控。
  2. 写入 data/daily-state.json（含最近 120 天的每日记录）。
  3. 结论发生变化时，通过 Bark 推送到 iPhone（仓库 Secrets 里设置 BARK_KEY 才会推送）。
     设置 PUSH_DAILY=1 时，每天都推送一条摘要。

用法：python3 tools/daily_state.py data/daily-state.json
只用 Python 标准库。
"""
import json
import math
import os
import sys
import time
import urllib.parse
import urllib.request
from datetime import datetime, timezone

BULK = "https://bitview.space/api/series/bulk"
SITE = os.environ.get("SITE_URL") or "https://9992100.xyz/btc/"
AHR_A, AHR_B = 5.5856, -16.1567          # 新拟合（与网站一致）
GENESIS = datetime(2009, 1, 3, tzinfo=timezone.utc)
W, MIN = 48, 24                           # 过去 4 年分位，至少 24 个有效月


def get_json(url, tries=3):
    last = None
    for k in range(tries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "btc-intelligence-daily/1.0"})
            with urllib.request.urlopen(req, timeout=30) as r:
                return json.loads(r.read().decode("utf-8"))
        except Exception as e:
            last = e
            time.sleep(2 + 3 * k)
    raise last


def pick_col(raw, name, idx):
    if not isinstance(raw, list):
        return None
    for x in raw:
        if isinstance(x, dict) and name in (x.get("series"), x.get("name"), x.get("id")):
            return x
    return raw[idx] if len(raw) > idx and isinstance(raw[idx], dict) else None


def num(v):
    try:
        v = float(v)
        return v if math.isfinite(v) else None
    except Exception:
        return None


def bulk(series, index, start):
    # V27.11：新版 Bitview 改了部分序列名——月度请求交给 precompute_monthly 的对照表换算（先按原名，找不到再换算）
    if index == "month1" and start == "2012-01-01":
        import importlib.util
        spec = importlib.util.spec_from_file_location("pm", os.path.join(os.path.dirname(os.path.abspath(__file__)), "precompute_monthly.py"))
        pm = importlib.util.module_from_spec(spec); spec.loader.exec_module(pm)
        raw = pm.fetch_group(list(series))
    else:
        raw = get_json(f"{BULK}?index={index}&series={','.join(series)}&start={start}")
    col_objs = [pick_col(raw, n, i) or {"start": 0, "data": []} for i, n in enumerate(series)]
    base_start = int(col_objs[0].get("start") or 0)
    dates = col_objs[0].get("data") or []
    out = {}
    for i, d in enumerate(dates):
        row = {}
        for k, n in enumerate(series):
            if k == 0:
                continue
            c = col_objs[k]
            arr = c.get("data") or []
            idx = base_start + i - int(c.get("start") or 0)
            row[n] = num(arr[idx]) if 0 <= idx < len(arr) else None
        out[str(d)] = row
    return out


# ---------- AHR999（新拟合） ----------
def ahr999(today_utc=None):
    if today_utc is None:
        today_utc = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    days = bulk(["date", "price"], "day1", "-230")
    rows = [(d[:10], v["price"]) for d, v in sorted(days.items())
            if v["price"] and v["price"] > 0 and str(d)[:10] < today_utc]
    if len(rows) < 200:
        raise SystemExit("price history too short")
    win = rows[-200:]
    d_first = datetime.strptime(win[0][0], "%Y-%m-%d").replace(tzinfo=timezone.utc)
    d_last = datetime.strptime(win[-1][0], "%Y-%m-%d").replace(tzinfo=timezone.utc)
    if (d_last - d_first).days != 199:
        raise SystemExit(f"price history non-contiguous across 200d window ({win[0][0]}..{win[-1][0]})")
    day, price = win[-1]
    closes = [p for _, p in win]
    hm = 200 / sum(1 / p for p in closes)
    dg = (d_last - GENESIS).days
    pl = 10 ** (AHR_A * math.log10(dg) + AHR_B)
    v = price * price / (hm * pl)
    zone = "deep" if v < 0.45 else "value" if v < 1.2 else "warm" if v < 5 else "over"
    return {"day": day, "price": price, "ahr": round(v, 4), "zone": zone}


# ---------- 顶底区间与牛市后期风控（与网站同一规则） ----------
def rp_col(a):
    out = []
    for i in range(len(a)):
        if a[i] is None:
            out.append(None); continue
        win = [x for x in a[max(0, i - W + 1):i + 1] if x is not None]
        out.append(sum(1 for x in win if x <= a[i]) / len(win) * 100 if len(win) >= MIN else None)
    return out


def rp_plain(a, i):
    if i + 1 < MIN:
        return None
    win = a[max(0, i - W + 1):i + 1]
    return sum(1 for x in win if x <= a[i]) / len(win) * 100


def zones():
    A = bulk(["date", "lth_nupl", "lth_supply_in_loss_share", "utxos_over_1y_old_transfer_volume_sum_1m", "price", "nupl", "sth_nupl", "supply_in_profit_share", "reserve_risk"], "month1", "2012-01-01")
    try:  # 辅助序列偶发超时时不让整个任务失败（与网页一致：缺少这几项时按其余类别计算）
        B = bulk(["date", "mvrv", "puell_multiple", "price_sma_111d", "price_sma_350d_x2"], "month1", "2012-01-01")
    except Exception as e:
        print("辅助序列暂不可用：", e); B = {}
    try:  # V27.11：顶部证据②需要的长期持有者 30 天变化
        C = bulk(["date", "lth_supply_delta_1m"], "month1", "2012-01-01")
    except Exception as e:
        print("长期持有者变化暂不可用：", e); C = {}
    rows = []
    for d in sorted(A):
        a, b = A[d], B.get(d, {})
        if not (a.get("price") and a["price"] > 0 and a.get("lth_nupl") is not None):
            continue
        rr = a.get("reserve_risk")
        s111, s350 = b.get("price_sma_111d"), b.get("price_sma_350d_x2")
        rows.append({"m": d[:7], "price": a["price"], "nupl": a["lth_nupl"], "mnupl": a.get("nupl"), "snupl": a.get("sth_nupl"),
                     "sip": a.get("supply_in_profit_share"), "psil": a.get("lth_supply_in_loss_share"), "rev": a.get("utxos_over_1y_old_transfer_volume_sum_1m"),
                     "rrl": math.log10(rr) if rr and rr > 0 else None, "mvrv": b.get("mvrv"), "puell": b.get("puell_multiple"),
                     "pi": s111 / s350 if s111 and s350 and s111 > 0 and s350 > 0 else None,
                     "lth": (C.get(d) or {}).get("lth_supply_delta_1m")})
    P = {k: rp_col([r[k] for r in rows]) for k in ["mvrv", "mnupl", "nupl", "rrl", "sip", "psil", "snupl", "puell", "rev", "pi"]}
    P["psilInv"] = [None if v is None else 100 - v for v in P["psil"]]
    fams = [("value", ["mvrv", "mnupl", "nupl", "rrl", "sip", "psilInv"]), ("sth", ["snupl"]), ("miner", ["puell"]), ("old", ["rev"]), ("trend", ["pi"])]
    def month_zone(i):
        """V28：任意一个月的分区（b 底部 / t 顶部 / n 中性）和是否深度底部——定投页算储备金要用过去每个月的分区。"""
        fm = {}
        for f, ks in fams:
            xs = [P[k][i] for k in ks if P[k][i] is not None]
            fm[f] = sum(xs) / len(xs) if xs else None
        vs = [v for v in fm.values() if v is not None]
        sc = sum(vs) / len(vs) if len(vs) >= 3 else None
        e1 = P["rrl"][i] is not None and P["rrl"][i] >= 75
        lv = rows[i].get("lth")
        e2 = lv is not None and lv < 0 and sum((rows[k].get("lth") or 0) for k in range(max(0, i - 2), i + 1)) < 0
        mv = rows[i].get("mvrv")
        hp = max(r["price"] for r in rows[max(0, i - 24):i + 1])
        hm = max([r["mvrv"] for r in rows[max(0, i - 24):i] if r.get("mvrv")] or [0])
        e3 = bool(mv and mv > 1.5 and hm > 0 and rows[i]["price"] >= 0.85 * hp and mv <= 0.85 * hm)
        ps = rows[i].get("psil")
        deep = ps is not None and ps >= 42          # V27.8：深度底部
        z = "n" if sc is None and not deep else "b" if (deep or sc <= 25.0001) else "t" if (int(e1) + int(e2) + int(e3)) >= 2 else "n"
        return {"m": rows[i]["m"], "z": z, "deep": bool(deep), "price": round(rows[i]["price"], 2)}

    i = len(rows) - 1
    fam = {}
    for f, ks in fams:
        xs = [P[k][i] for k in ks if P[k][i] is not None]
        fam[f] = round(sum(xs) / len(xs), 1) if xs else None
    vals = [v for v in fam.values() if v is not None]
    score = sum(vals) / len(vals) if len(vals) >= 3 else None
    rr, pi, rev = P["rrl"][i], P["pi"][i], P["rev"][i]
    # V27.5 起的顶部规则（与网站一致）：三项证据满足两项
    #   ① Reserve Risk 4 年分位 ≥ 75 ② 长期持有者当月净减持且近 3 个月合计净减持 ③ MVRV 背离（价格在近 2 年高点 85% 以内、MVRV 比此前高点低 15% 以上、MVRV > 1.5）
    e_rr = rr is not None and rr >= 75
    lv = rows[i].get("lth")
    e_lth = lv is not None and lv < 0 and sum((rows[k].get("lth") or 0) for k in range(max(0, i - 2), i + 1)) < 0
    mv = rows[i].get("mvrv")
    hp = max(r["price"] for r in rows[max(0, i - 24):i + 1])
    hm = max([r["mvrv"] for r in rows[max(0, i - 24):i] if r.get("mvrv")] or [0])
    e_div = bool(mv and mv > 1.5 and hm > 0 and rows[i]["price"] >= 0.85 * hp and mv <= 0.85 * hm)
    cnt = int(e_rr) + int(e_lth) + int(e_div)
    top = cnt >= 2
    strong = top and ((pi or 0) >= 75 or (rev or 0) >= 75)
    psil_now = rows[i].get("psil")
    deep_now = psil_now is not None and psil_now >= 42
    zone = "bottom" if deep_now else "neutral" if score is None else "bottom" if score <= 25.0001 else ("topStrong" if strong else "top") if top else "neutral"

    # 牛市后期风控：近 12 个月 LTH NUPL 曾 ≥ 4 年 85% 分位；之后月线收盘较本轮最高回撤 20% 提示一次
    nu = [r["nupl"] for r in rows]
    nrs = [rp_plain(nu, k) for k in range(len(rows))]
    hi = hi_i = None; armed = False; state = None; fired_months = []
    for k in range(len(rows)):
        late = any((nrs[j] or 0) >= 85 for j in range(max(0, k - 12), k + 1))
        if late:
            if hi is None or rows[k]["price"] > hi:
                hi, hi_i, armed = rows[k]["price"], k, True
            dd = rows[k]["price"] / hi - 1
            if armed and dd <= -0.2:
                armed = False; fired_months.append(rows[k]["m"])
            state = {"late": True, "armed": armed, "dd": dd, "hi": hi, "hiMonth": rows[hi_i]["m"]}
        else:
            hi = None; armed = False; state = {"late": False}
    risk = "off" if not state["late"] else "watch" if state["armed"] else "fired"
    # V28：底部确认——近 24 个月里 LTH_PSIL 冲上 42% 以上，之后回落 8 个百分点以上；记下确认的月份（与网页「顶底区间」同一规则）
    confirm = None
    lo = max(0, i - 24)
    hits = [k for k in range(lo, i + 1) if rows[k].get("psil") is not None and rows[k]["psil"] >= 42]
    if hits:
        pk = max(hits, key=lambda k: rows[k]["psil"])
        for k in range(pk + 1, i + 1):
            if rows[k].get("psil") is not None and rows[k]["psil"] <= rows[pk]["psil"] - 8:
                confirm = rows[k]["m"]
                break
    return {"month": rows[i]["m"], "zone": zone, "confirm": confirm, "score": None if score is None else round(score, 1), "fam": fam,
            "rr": None if rr is None else round(rr), "risk": risk, "topEvidence": cnt,
            "deep": bool(deep_now), "psil": None if psil_now is None else round(psil_now, 2),
            "months": [month_zone(k) for k in range(max(0, len(rows) - 60), len(rows))], "riskMonths": fired_months[-6:],
            "dd": round(state.get("dd", 0), 4) if state["late"] else None}


ZN = {"deep": "深度低估", "value": "长期低估", "warm": "估值偏热", "over": "高估风险"}
TBN = {"bottom": "底部区", "top": "顶部区", "topStrong": "顶部区 · 强", "neutral": "中性区间"}
RKN = {"off": "未启动", "watch": "监控中", "fired": "已提示"}


def verdict(a, t):
    if t["risk"] == "fired":
        act = "风控已提示：按预设计划减仓"
    elif t["zone"] in ("top", "topStrong"):
        act = "顶部区域：暂停加仓，准备风控"
    elif t["zone"] == "bottom" or a["ahr"] < 0.45:
        act = "底部区域：可按计划加大定投"
    elif a["ahr"] <= 1.2:
        act = "按计划定投"
    else:
        act = "估值偏高：放慢定投"
    parts = [ZN[a["zone"]], TBN[t["zone"]]] + (["风控" + RKN[t["risk"]]] if t["risk"] != "off" else [])
    return " · ".join(parts), act


def dca_plan(a, t, budget):
    if t["risk"] == "fired":
        return 0, f"牛市风控已提示：暂停本期定投（¥0），按预设计划执行风控"
    if a["ahr"] >= 5:
        return 0, f"{ZN['over']} · {TBN[t['zone']]}：暂停本期定投（¥0，预算 ×0）"
    if t["zone"] in ("top", "topStrong"):
        return 0.5, f"{TBN[t['zone']]}：应投 ¥{budget * 0.5:,.0f}（预算 ×0.5）"
    if t["zone"] == "bottom" or a["ahr"] < 0.45:
        extra = "，储备金全部投入" if t.get("deep") else ""
        label = TBN["bottom"] if t["zone"] == "bottom" else ZN["deep"]
        return 2, f"{label}：应投 ¥{budget * 2:,.0f}（预算 ×2）{extra}"
    if a["ahr"] > 1.2:
        return 0.5, f"{ZN[a['zone']]}：放慢定投，应投 ¥{budget * 0.5:,.0f}（预算 ×0.5）"
    return 1, f"{TBN[t['zone']]}：应投 ¥{budget:,.0f}（预算 ×1）"


def bark(title, body):
    here = os.path.dirname(os.path.abspath(__file__))
    if here not in sys.path:
        sys.path.insert(0, here)
    import notify
    return notify.send_ok(title, body, group="BTC", url=SITE)


def main():
    import calendar
    out_path = sys.argv[1] if len(sys.argv) > 1 else "data/daily-state.json"
    old = {}
    if os.path.exists(out_path):
        try:
            old = json.load(open(out_path, encoding="utf-8"))
        except Exception:
            old = {}
    a, t = ahr999(), zones()
    headline, action = verdict(a, t)
    now = {"day": a["day"], "price": a["price"], "ahr": a["ahr"], "ahrZone": a["zone"], "tb": t["zone"], "score": t["score"], "risk": t["risk"], "headline": headline, "action": action,
           "topEvidence": t.get("topEvidence"), "deep": t.get("deep"), "psil": t.get("psil"), "confirm": t.get("confirm")}
    hist = [h for h in (old.get("history") or []) if h.get("day") != now["day"]] + [now]
    hist = hist[-120:]
    prev = old.get("today") or {}

    changes = []
    if prev:
        if prev.get("ahrZone") != now["ahrZone"]:
            changes.append(f"AHR999 分区：{ZN.get(prev.get('ahrZone'), '--')} → {ZN[now['ahrZone']]}")
        if prev.get("tb") != now["tb"]:
            changes.append(f"顶底区间：{TBN.get(prev.get('tb'), '--')} → {TBN[now['tb']]}")
        if prev.get("risk") != now["risk"]:
            changes.append(f"牛市风控：{RKN.get(prev.get('risk'), '--')} → {RKN[now['risk']]}")
        if prev.get("action") != now["action"] and not changes:
            changes.append(f"执行提示：{prev.get('action')} → {now['action']}")
    body_tail = f"BTC ${now['price']:,.0f} · AHR999 {now['ahr']:.3f} · 综合分 {now['score'] if now['score'] is not None else '--'}"
    pushed = False
    if changes:
        pushed = bark("BTC 今日结论有变化", "；".join(changes) + "。现在：" + action + "。" + body_tail)
    elif os.environ.get("PUSH_DAILY") == "1":
        pushed = bark("BTC 今日结论", headline + " · " + action + "。" + body_tail)

    # V28：每月定投日（默认 15 日，北京时间；若设为 29–31 日自动对齐当月最后一天）推送「本月应投」
    from datetime import timedelta
    bj = datetime.now(timezone.utc) + timedelta(hours=8)
    ym, dca_pushed = bj.strftime("%Y-%m"), old.get("dcaPushed")
    try:
        dca_day, budget = int(os.environ.get("DCA_DAY") or 15), float(os.environ.get("DCA_BUDGET") or 2000)
    except ValueError:
        dca_day, budget = 15, 2000.0
    eff_day = max(1, min(dca_day, calendar.monthrange(bj.year, bj.month)[1]))
    if bj.day == eff_day and dca_pushed != ym:
        _, plan_msg = dca_plan(a, t, budget)
        if bark("今天是定投日", f"{plan_msg}。{body_tail}"):
            dca_pushed = ym

    data = {"v": 1, "generated": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), "today": now,
            "zones": t, "changes": changes, "pushed": pushed, "history": hist, "dcaPushed": dca_pushed}
    os.makedirs(os.path.dirname(os.path.abspath(out_path)), exist_ok=True)
    tmp = out_path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, separators=(",", ":"))
    os.replace(tmp, out_path)
    print(headline, "|", action, "|", body_tail, "| changes:", changes or "无")


if __name__ == "__main__":
    main()
