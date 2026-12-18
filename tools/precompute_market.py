#!/usr/bin/env python3
"""V27.10：每 6 小时预先下载两份「大而慢」的数据，存到网站自己的 data/ 目录。
手机打开网页时先读这里（同一网站，不用连境外接口），没有或过期才自己去取。

  data/stablecoins.json  USDT / USDC 每日流通量（DefiLlama；不通时 CoinGecko 近 365 天）+ BTC 每日价格（Bitview），约 3 年
  data/mining.json       全网算力 / 难度全部历史（mempool.space；不通时 Bitview 同格式接口）

用法：python3 tools/precompute_market.py data
"""
import json
import os
import sys
import time
import urllib.request
from datetime import datetime, timezone

SPAN = 2600
UA = {"User-Agent": "sats-garden-market/1.0", "Accept": "application/json"}


def get(url, timeout=90):
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode("utf-8"))


def day(ts_sec):
    return datetime.fromtimestamp(int(ts_sec), tz=timezone.utc).strftime("%Y-%m-%d")


def llama(sid):
    out = {}
    for x in get(f"https://stablecoins.llama.fi/stablecoincharts/all?stablecoin={sid}"):
        v = ((x.get("totalCirculatingUSD") or {}).get("peggedUSD"))
        if x.get("date") and v and v > 0:
            out[day(x["date"])] = float(v)
    if len(out) < 300:
        raise ValueError("llama short")
    return out


def llama_all():
    """全球全部稳定币每日流通总市值（美元计价，汇总 totalCirculatingUSD 全部锚定币种）。"""
    out = {}
    for x in get("https://stablecoins.llama.fi/stablecoincharts/all"):
        if not x.get("date"):
            continue
        usd_map = x.get("totalCirculatingUSD") or {}
        tot = sum(float(v) for v in usd_map.values() if isinstance(v, (int, float)) and v > 0)
        if tot > 0:
            out[day(x["date"])] = tot
    if len(out) < 300:
        raise ValueError("llama all short")
    return out


def coingecko(cid):
    j = get(f"https://api.coingecko.com/api/v3/coins/{cid}/market_chart?vs_currency=usd&days=365")
    out = {}
    for (t, mc), (_, px) in zip(j.get("market_caps", []), j.get("prices", [])):
        px = px if 0.97 < (px or 0) < 1.03 else 1.0
        if mc and mc > 1e9:
            out[day(t / 1000)] = float(mc) / px
    if len(out) < 200:
        raise ValueError("coingecko short")
    return out


def btc_prices():
    try:
        j = get(f"https://bitview.space/api/series/bulk?index=day1&series=date,price&start=-{SPAN + 5}")
        s0, s1 = int(j[0].get("start") or 0), int(j[1].get("start") or 0)
        ds, ps = j[0].get("data") or [], j[1].get("data") or []
        out = {}
        for i, d in enumerate(ds):
            k = s0 + i - s1
            if 0 <= k < len(ps) and ps[k]:
                out[str(d)] = float(ps[k])
        if len(out) >= 200:
            return out
    except Exception as e:
        print("  Bitview BTC 价格读取失败，尝试 Binance 备用源：", e)
    # 备用：Binance 公开日线（单次最多 1000 天，倒推分页拉取）
    out = {}
    end_ms = None
    for _ in range(3):
        u = "https://data-api.binance.vision/api/v3/klines?symbol=BTCUSDT&interval=1d&limit=1000"
        if end_ms is not None:
            u += f"&endTime={end_ms}"
        rows = get(u, timeout=30)
        if not isinstance(rows, list) or not rows:
            break
        for r in rows:
            if isinstance(r, list) and len(r) > 4 and float(r[4]) > 0:
                out[day(int(r[0]) // 1000)] = float(r[4])
        end_ms = int(rows[0][0]) - 1
        if len(rows) < 1000:
            break
    if not out:
        raise ValueError("btc_prices sources failed")
    return out


def stablecoins(prev_path=None):
    src = "llama"
    all_map = {}
    try:
        all_map = llama_all()
    except Exception as e:
        print("  DefiLlama 全球稳定币总市值读取失败：", e)
        if prev_path and os.path.exists(prev_path):
            try:
                old = json.load(open(prev_path, encoding="utf-8"))
                all_map = {str(d): float(v) for d, v in zip(old.get("days") or [], old.get("a") or []) if v and float(v) > 0}
            except Exception:
                all_map = {}
    try:
        u, c = llama(1), llama(2)
    except Exception as e:
        print("  DefiLlama 不通，改用 CoinGecko：", e)
        src = "coingecko"
        u = coingecko("tether")
        time.sleep(2)
        c = coingecko("usd-coin")
    try:
        p = btc_prices()
    except Exception as e:
        print("  BTC 价格读取失败：", e)
        p = {}
    if not p and prev_path and os.path.exists(prev_path):
        try:
            old = json.load(open(prev_path, encoding="utf-8"))
            p = {str(d): float(v) for d, v in zip(old.get("days") or [], old.get("p") or []) if v and float(v) > 0}
        except Exception:
            p = {}
    today = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    days = sorted(d for d in u if d in c and d >= "2020-01-01" and d < today)[-SPAN:]
    prices = [round(p[d], 2) if d in p and p[d] > 0 else 0 for d in days]
    drv = None
    try:
        oj = get("https://www.okx.com/api/v5/rubik/stat/contracts/open-interest-volume?ccy=BTC&period=1D", timeout=20)
        rows = (oj.get("data") or []) if isinstance(oj, dict) else []
        vals = [float(r[1]) for r in rows[:10] if isinstance(r, list) and len(r) > 1 and float(r[1] or 0) > 0][::-1]
        if len(vals) >= 8 and vals[-8] > 0:
            drv = {"oi7dPct": round((vals[-1] - vals[-8]) / vals[-8] * 100, 2), "oiUsd": round(vals[-1]), "src": "OKX"}
    except Exception as e:
        print("  合约 OI 读取失败：", e)
    out_obj = {"v": 1, "generated": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
               "ts": int(time.time() * 1000), "src": src, "days": days,
               "u": [round(u[d]) for d in days], "c": [round(c[d]) for d in days], "p": prices}
    if all_map:
        out_obj["a"] = [round(all_map[d]) if d in all_map else 0 for d in days]
    if drv:
        out_obj["drv"] = drv
    return out_obj


def mining():
    for url in ("https://mempool.space/api/v1/mining/hashrate/all", "https://bitview.space/api/v1/mining/hashrate/all"):
        try:
            j = get(url, timeout=120)
            if isinstance(j, dict) and len(j.get("hashrates") or []) > 100 and len(j.get("difficulty") or []) > 20:
                return {"v": 1, "generated": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
                        "ts": int(time.time() * 1000), "src": url.split("/")[2], "raw": j}
        except Exception as e:
            print("  ", url, e)
    raise ValueError("mining sources failed")


SITE = os.environ.get("SITE_URL") or "https://9992100.xyz/btc/"
STABLE_URL = SITE.rstrip("/") + "/#stableX"


def _notify():
    here = os.path.dirname(os.path.abspath(__file__))
    if here not in sys.path:
        sys.path.insert(0, here)
    import notify as _mod
    return _mod


def atomic_dump(path, obj, **kw):
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(obj, f, **kw)
    os.replace(tmp, path)


def bark(title, body, *, level="active", url=None):
    """兼容旧接口名，内部走统一多通道推送（Bark / ntfy / Telegram / Webhook）。"""
    return _notify().send_ok(title, body, group="BTC", url=url or STABLE_URL, level=level)


def _env_float(name, default):
    try:
        v = float(os.environ.get(name, "").strip())
        return v if v > 0 else default
    except Exception:
        return default


def _fmt_usd_delta(v):
    sign = "+" if v >= 0 else "−"
    av = abs(v)
    if av >= 1e9:
        return f"{sign}${av / 1e9:.2f}B"
    return f"{sign}${av / 1e6:.0f}M"


def _fmt_usd_supply(v):
    return f"${v / 1e9:.2f}B"


def _fallback_depeg_prices():
    """CoinGecko 限流时的脱锚备用检测：通过公开交易所接口检查 USDT/USD 与 USDC/USD。"""
    out = {}
    for name, urls in (
        ("USDT", ("https://api.exchange.coinbase.com/products/USDT-USD/ticker",)),
        ("USDC", ("https://data-api.binance.vision/api/v3/ticker/price?symbol=USDCUSDT",)),
    ):
        for u in urls:
            try:
                j = get(u, timeout=15)
                px = float(j.get("price") or 0)
                if px > 0:
                    out[name] = px
                    break
            except Exception:
                pass
    return out


def compute_stable_summary(stable_data):
    """从 data/stablecoins.json 计算最新 USDT / USDC / 全球稳定币供应量与 24h / 7d / 30d 变化。"""
    if not isinstance(stable_data, dict):
        return None
    days = stable_data.get("days") or []
    u = stable_data.get("u") or []
    c = stable_data.get("c") or []
    a = stable_data.get("a") or []
    n = min(len(days), len(u), len(c))
    if n < 2:
        return None
    u_now, c_now = float(u[n - 1]), float(c[n - 1])
    uc_now = u_now + c_now
    a_now = float(a[n - 1]) if len(a) >= n and a[n - 1] else None

    def delta(arr, lag):
        if len(arr) <= lag or not arr[n - 1 - lag]:
            return None
        return float(arr[n - 1]) - float(arr[n - 1 - lag])

    d1_u, d1_c = delta(u, 1), delta(c, 1)
    d7_u, d7_c = delta(u, 7), delta(c, 7)
    d30_u, d30_c = delta(u, 30), delta(c, 30)
    return {
        "day": str(days[n - 1]),
        "usdt": u_now,
        "usdc": c_now,
        "uc": uc_now,
        "all": a_now,
        "d1_u": d1_u, "d1_c": d1_c,
        "d1_uc": (d1_u + d1_c) if (d1_u is not None and d1_c is not None) else None,
        "d7_u": d7_u, "d7_c": d7_c,
        "d7_uc": (d7_u + d7_c) if (d7_u is not None and d7_c is not None) else None,
        "d30_uc": (d30_u + d30_c) if (d30_u is not None and d30_c is not None) else None,
        "d7_all": delta(a, 7) if a_now is not None else None,
    }


def stable_alert(out, stable_data=None, *, now=None, fetcher=None, sender=None):
    """稳定币变化手机推送（多通道 + 双源容错 + 冷却去重）：
    1. 12 小时盘中异动（默认 ≥ 市值 0.3%，可通过 STABLE_ALERT_12H_PCT 调整）与严重脱锚（≤$0.985 或 ≥$1.015）；
    2. 同源 DefiLlama 24 小时（默认 ≥ $1.0B，STABLE_ALERT_24H_USD）与 7 日（默认 ≥ $3.0B，STABLE_ALERT_7D_USD）大额净流预警；
    3. 设置 PUSH_STABLE_DAILY=1 时，每日 UTC 首次运行推送稳定币供应与 24h/7d/30d 摘要；
    4. 设置 PUSH_TEST=1 时，立即推送一条带真实最新数据的连通测试通知。
    """
    do_get = get if fetcher is None else fetcher
    do_send = bark if sender is None else sender
    now = time.time() if now is None else float(now)

    if stable_data is None:
        sp = os.path.join(out, "stablecoins.json")
        if os.path.exists(sp):
            try:
                stable_data = json.load(open(sp, encoding="utf-8"))
            except Exception:
                stable_data = None
    summary = compute_stable_summary(stable_data)

    path = os.path.join(out, "alert-state.json")
    try:
        st = json.load(open(path, encoding="utf-8"))
    except Exception:
        st = {}

    pct_12h = _env_float("STABLE_ALERT_12H_PCT", 0.3) / 100.0
    usd_24h = _env_float("STABLE_ALERT_24H_USD", 5e8)
    usd_7d = _env_float("STABLE_ALERT_7D_USD", 3e9)

    urgent_lines = []
    flow_lines = []
    cg_ok = 0

    # 1. CoinGecko 12 小时盘中供应 + 脱锚检查
    for cid, name in (("tether", "USDT"), ("usd-coin", "USDC")):
        try:
            j = do_get(f"https://api.coingecko.com/api/v3/coins/{cid}/market_chart?vs_currency=usd&days=1")
            cg_ok += 1
            raw_px = [px for _, px in (j.get("prices") or []) if px and px > 0]
            if raw_px and (raw_px[-1] <= 0.985 or raw_px[-1] >= 1.015):
                dk = f"{name}:depeg"
                if now - float(st.get(dk, 0)) >= 6 * 3600:
                    urgent_lines.append(f"⚠️ {name} 价格偏离锚定（${raw_px[-1]:.4f}）")
                    st[dk] = now
            pts = [(t / 1000, mc / px) for (t, mc), (_, px) in zip(j.get("market_caps") or [], j.get("prices") or []) if mc and px and 0.97 < px < 1.03]
            if not pts:
                continue
            last = pts[-1]
            base = next((p for p in reversed(pts) if p[0] <= last[0] - 12 * 3600), None)
            if not base or last[1] <= 0:
                continue
            d = last[1] - base[1]
            if abs(d) >= last[1] * pct_12h:
                k = f"{name}:12h:{'up' if d > 0 else 'down'}"
                if now - float(st.get(k, 0)) >= 12 * 3600:
                    flow_lines.append(f"{name} 12h {'增发' if d > 0 else '赎回'} {abs(d) / 1e9:.2f}B（{d / last[1] * 100:+.2f}%）")
                    st[k] = now
            if fetcher is None:
                time.sleep(2)
        except Exception as e:
            print("  稳定币 12 小时数据读取失败：", cid, e)

    # CoinGecko 全部失败时，用公开交易所实时价做脱锚兜底检测
    if cg_ok == 0 and fetcher is None:
        for name, px in _fallback_depeg_prices().items():
            if px <= 0.985 or px >= 1.015:
                dk = f"{name}:depeg"
                if now - float(st.get(dk, 0)) >= 6 * 3600:
                    urgent_lines.append(f"⚠️ {name} 实时价偏离锚定（${px:.4f}）")
                    st[dk] = now

    # 2. DefiLlama 同源日度 / 7 日净流异动（不依赖 CoinGecko，彻底规避 429）
    if summary:
        if summary["d1_uc"] is not None and abs(summary["d1_uc"]) >= usd_24h:
            direction = "up" if summary["d1_uc"] > 0 else "down"
            k = f"uc:24h:{direction}"
            if now - float(st.get(k, 0)) >= 18 * 3600:
                flow_lines.append(
                    f"USDT+USDC 日净{'流入' if summary['d1_uc'] > 0 else '流出'} {_fmt_usd_delta(summary['d1_uc'])}"
                    f"（USDT {_fmt_usd_delta(summary['d1_u'])} / USDC {_fmt_usd_delta(summary['d1_c'])}）"
                )
                st[k] = now
        if summary["d7_uc"] is not None and abs(summary["d7_uc"]) >= usd_7d:
            direction = "up" if summary["d7_uc"] > 0 else "down"
            k = f"uc:7d:{direction}"
            if now - float(st.get(k, 0)) >= 72 * 3600:
                flow_lines.append(
                    f"USDT+USDC 近7日累计{'增发' if summary['d7_uc'] > 0 else '收缩'} {_fmt_usd_delta(summary['d7_uc'])}"
                )
                st[k] = now

    pushed = []
    if urgent_lines:
        body = "；".join(urgent_lines + flow_lines)
        if do_send("稳定币脱锚预警", body, level="timeSensitive", url=STABLE_URL):
            pushed.append("depeg")
    elif flow_lines:
        tail = ""
        if summary:
            tail = f"\n当前 USDT {_fmt_usd_supply(summary['usdt'])} · USDC {_fmt_usd_supply(summary['usdc'])}（数据日 {summary['day']}）"
        if do_send("稳定币大额变化提醒", "；".join(flow_lines) + tail, level="active", url=STABLE_URL):
            pushed.append("flow")

    # 3. 可选每日稳定币变化摘要（PUSH_STABLE_DAILY=1）
    today_utc = datetime.fromtimestamp(now, tz=timezone.utc).strftime("%Y-%m-%d")
    if os.environ.get("PUSH_STABLE_DAILY") == "1" and summary and st.get("lastDailyDay") != today_utc:
        parts = [
            f"USDT {_fmt_usd_supply(summary['usdt'])}（24h {_fmt_usd_delta(summary['d1_u']) if summary['d1_u'] is not None else '--'}）",
            f"USDC {_fmt_usd_supply(summary['usdc'])}（24h {_fmt_usd_delta(summary['d1_c']) if summary['d1_c'] is not None else '--'}）",
        ]
        if summary["d7_uc"] is not None:
            parts.append(f"合计 7日 {_fmt_usd_delta(summary['d7_uc'])}")
        if summary["d30_uc"] is not None:
            parts.append(f"30日 {_fmt_usd_delta(summary['d30_uc'])}")
        if do_send(f"稳定币日报 · {summary['day']}", " · ".join(parts), level="passive", url=STABLE_URL):
            st["lastDailyDay"] = today_utc
            pushed.append("daily")

    # 4. 手动一键测试推送（PUSH_TEST=1）
    if os.environ.get("PUSH_TEST") == "1":
        if summary:
            test_body = (
                f"连通成功！当前 USDT {_fmt_usd_supply(summary['usdt'])}、USDC {_fmt_usd_supply(summary['usdc'])}，"
                f"24h {_fmt_usd_delta(summary['d1_uc']) if summary['d1_uc'] is not None else '--'}，"
                f"7日 {_fmt_usd_delta(summary['d7_uc']) if summary['d7_uc'] is not None else '--'}（{summary['day']}）。"
            )
        else:
            test_body = "连通成功！稳定币异动与站点监控推送通道已就绪。"
        if do_send("Sats Garden 稳定币推送测试", test_body, level="active", url=STABLE_URL):
            pushed.append("test")

    atomic_dump(path, st)
    return pushed


def main():
    out = sys.argv[1] if len(sys.argv) > 1 else "data"
    os.makedirs(out, exist_ok=True)
    ok = 0
    stable_data = None
    for name, fn in (("stablecoins.json", lambda: stablecoins(os.path.join(out, "stablecoins.json"))), ("mining.json", mining)):
        try:
            data = fn()
            atomic_dump(os.path.join(out, name), data, separators=(",", ":"))
            if name == "stablecoins.json":
                stable_data = data
            print("✓", name, data.get("src"), len(data.get("days") or (data.get("raw") or {}).get("hashrates") or []))
            ok += 1
        except Exception as e:
            print("✗", name, e)
    try:
        stable_alert(out, stable_data)
    except Exception as e:
        print("✗ 异动推送", e)
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
