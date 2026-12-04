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
    j = get(f"https://bitview.space/api/series/bulk?index=day1&series=date,price&start=-{SPAN + 5}")
    s0, s1 = int(j[0].get("start") or 0), int(j[1].get("start") or 0)
    ds, ps = j[0].get("data") or [], j[1].get("data") or []
    out = {}
    for i, d in enumerate(ds):
        k = s0 + i - s1
        if 0 <= k < len(ps) and ps[k]:
            out[str(d)] = float(ps[k])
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


def atomic_dump(path, obj, **kw):
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(obj, f, **kw)
    os.replace(tmp, path)


def bark(title, body):
    """仓库 Secrets 设了 BARK_KEY 才推送（使用 POST JSON 避免 % 等字符导致路径解码错误）。"""
    key = os.environ.get("BARK_KEY", "").strip()
    if not key:
        print("  BARK_KEY 未设置，跳过推送：", title)
        return False
    base = key if key.startswith("http") else f"https://api.day.app/{key}"
    payload = json.dumps({"title": title, "body": body, "group": "BTC", "url": SITE}, ensure_ascii=False).encode("utf-8")
    headers = {**UA, "Content-Type": "application/json; charset=utf-8"}
    try:
        urllib.request.urlopen(urllib.request.Request(base.rstrip("/"), data=payload, method="POST", headers=headers), timeout=20).read()
        print("  已推送：", title)
        return True
    except Exception as e:
        print("  推送失败：", e)
        return False


def stable_alert(out):
    """V27.11：稳定币 12 小时异动推送——近 12 小时供应量（市值 ÷ 价格）变化 ≥ 市值 0.3% 时推送；严重脱锚亦独立预警。"""
    path = os.path.join(out, "alert-state.json")
    try:
        st = json.load(open(path, encoding="utf-8"))
    except Exception:
        st = {}
    now = time.time()
    lines = []
    for cid, name in (("tether", "USDT"), ("usd-coin", "USDC")):
        try:
            j = get(f"https://api.coingecko.com/api/v3/coins/{cid}/market_chart?vs_currency=usd&days=1")
            raw_px = [px for _, px in (j.get("prices") or []) if px and px > 0]
            if raw_px and (raw_px[-1] <= 0.985 or raw_px[-1] >= 1.015):
                dk = f"{name}:depeg"
                if now - float(st.get(dk, 0)) >= 6 * 3600:
                    lines.append(f"{name} 价格偏离锚定（${raw_px[-1]:.4f}）")
                    st[dk] = now
            pts = [(t / 1000, mc / px) for (t, mc), (_, px) in zip(j.get("market_caps") or [], j.get("prices") or []) if mc and px and 0.97 < px < 1.03]
            if not pts:
                continue
            last = pts[-1]
            base = next((p for p in reversed(pts) if p[0] <= last[0] - 12 * 3600), None)
            if not base or last[1] <= 0:
                continue
            d = last[1] - base[1]
            if abs(d) >= last[1] * 0.003:
                k = f"{name}:{'up' if d > 0 else 'down'}"
                if now - float(st.get(k, 0)) >= 12 * 3600:
                    lines.append(f"{name} {'增发' if d > 0 else '赎回'} {abs(d) / 1e9:.2f}B（{d / last[1] * 100:+.2f}%）")
                    st[k] = now
            time.sleep(2)
        except Exception as e:
            print("  稳定币 12 小时数据读取失败：", cid, e)
    if lines:
        bark("稳定币 12 小时异动", "；".join(lines))
    atomic_dump(path, st)


def main():
    out = sys.argv[1] if len(sys.argv) > 1 else "data"
    os.makedirs(out, exist_ok=True)
    ok = 0
    for name, fn in (("stablecoins.json", lambda: stablecoins(os.path.join(out, "stablecoins.json"))), ("mining.json", mining)):
        try:
            data = fn()
            atomic_dump(os.path.join(out, name), data, separators=(",", ":"))
            print("✓", name, data.get("src"), len(data.get("days") or (data.get("raw") or {}).get("hashrates") or []))
            ok += 1
        except Exception as e:
            print("✗", name, e)
    try:
        stable_alert(out)
    except Exception as e:
        print("✗ 异动推送", e)
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
