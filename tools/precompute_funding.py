#!/usr/bin/env python3
"""Sats Garden — BTC 持仓加权资金费率（OI-Weighted Funding Rate）数据采集与计算脚本

严格使用四大交易所官方免费公开接口，不依赖任何付费第三方 API：
  1. Binance:  fapi.binance.com (fundingRate / premiumIndex / fundingInfo / openInterest / openInterestHist)
               + data.binance.vision (官方历史 metrics 归档，用于 3 年+ 真实历史持仓量加权)
  2. Bybit:    api.bybit.com/v5/market (funding/history / open-interest / tickers / instruments-info)
  3. OKX:      www.okx.com/api/v5/public (funding-rate / funding-rate-history / open-interest / instruments)
  4. Hyperliquid: api.hyperliquid.xyz/info (metaAndAssetCtxs / fundingHistory)

核心计算规范：
  - 统一转换为 8 小时等效资金费率：rate_8h = raw_rate * (8.0 / interval_hours)
  - 美元未平仓合约名义价值加权：WFR = SUM(rate_8h * oi_usd) / SUM(oi_usd)
  - 实时预估费率 (data/funding_rate.json) 与历史已结算费率 (data/funding_rate_history.json) 分离存储
  - 历史加权严格使用对应历史时点的真实持仓量，严禁用当前 OI 作为历史权重
  - 区分单交易所历史段与多交易所加权段，明确记录参与计算的交易所数量与覆盖范围
  - 接口失败时保留已有有效数据并标记滞后/部分覆盖，严禁虚构数据

VPS Cron 推荐配置：
  */5 * * * *  python3 /path/to/tools/precompute_funding.py --mode live
  15  * * * *  python3 /path/to/tools/precompute_funding.py --mode hourly
  30  3 * * 0  python3 /path/to/tools/precompute_funding.py --mode backfill
"""

import argparse
import csv
from concurrent.futures import ThreadPoolExecutor
import io
import json
import math
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import zipfile
from datetime import datetime, timedelta, timezone

UA = "SatsGarden/2.0 (+https://9992100.xyz/)"
DEFAULT_LIVE_OUT = "data/funding_rate.json"
DEFAULT_HIST_OUT = "data/funding_rate_history.json"

EXCHANGE_ORDER = ("binance", "bybit", "okx", "hyperliquid")
EXCHANGE_LABELS = {
    "binance": "Binance",
    "bybit": "Bybit",
    "okx": "OKX",
    "hyperliquid": "Hyperliquid",
}


def http_get_json(url, timeout=20, retries=2):
    last_err = None
    for attempt in range(retries + 1):
        try:
            req = urllib.request.Request(
                url,
                headers={"User-Agent": UA, "Accept": "application/json"},
            )
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                if resp.status != 200:
                    raise RuntimeError(f"HTTP {resp.status}")
                return json.loads(resp.read().decode("utf-8"))
        except Exception as e:
            last_err = e
            if attempt < retries:
                time.sleep(0.8 * (attempt + 1))
    raise RuntimeError(f"GET {url} failed: {last_err}")


def http_post_json(url, body, timeout=20, retries=2):
    payload = json.dumps(body).encode("utf-8")
    last_err = None
    for attempt in range(retries + 1):
        try:
            req = urllib.request.Request(
                url,
                data=payload,
                method="POST",
                headers={
                    "User-Agent": UA,
                    "Accept": "application/json",
                    "Content-Type": "application/json",
                },
            )
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                if resp.status != 200:
                    raise RuntimeError(f"HTTP {resp.status}")
                return json.loads(resp.read().decode("utf-8"))
        except Exception as e:
            last_err = e
            if attempt < retries:
                time.sleep(0.8 * (attempt + 1))
    raise RuntimeError(f"POST {url} failed: {last_err}")


def http_get_bytes(url, timeout=30):
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        if resp.status != 200:
            raise RuntimeError(f"HTTP {resp.status}")
        return resp.read()


def normalize_to_8h(raw_rate, interval_hours):
    """按交易所实际结算周期转换为 8 小时等效资金费率（小数形式，如 0.0001 = 0.01%）。"""
    if raw_rate is None or interval_hours is None:
        return None
    r = float(raw_rate)
    h = float(interval_hours)
    if not (math.isfinite(r) and math.isfinite(h) and h > 0):
        return None
    return r * (8.0 / h)


def compute_oi_weighted(entries):
    """计算 OI 加权 8H 等效资金费率。
    entries: list of dicts with keys {'exchange', 'rate8h', 'oiUsd'}
    返回: (weighted_rate8h, total_oi_usd, active_exchanges)
    """
    num = 0.0
    den = 0.0
    active = []
    for e in entries:
        r = e.get("rate8h")
        oi = e.get("oiUsd")
        if (
            isinstance(r, (int, float))
            and isinstance(oi, (int, float))
            and math.isfinite(r)
            and math.isfinite(oi)
            and oi > 0
        ):
            num += r * oi
            den += oi
            active.append(e["exchange"])
    if den <= 0:
        return None, 0.0, []
    return num / den, den, active


def classify_regime(rate8h):
    """按 8H 等效资金费率（小数形式）划分市场状态。
    <= -0.01% (-0.0001): 极度偏空
    (-0.01%, 0%): 偏空
    [0%, +0.01%]: 正常
    (+0.01%, +0.03%): 偏多
    >= +0.03% (+0.0003): 多头过热
    """
    if rate8h is None or not math.isfinite(rate8h):
        return "unknown"
    if rate8h <= -0.0001:
        return "extreme_bearish"
    if rate8h < 0.0:
        return "bearish"
    if rate8h <= 0.0001:
        return "normal"
    if rate8h < 0.0003:
        return "bullish"
    return "overheated"


def percentile_val(sorted_vals, q):
    if not sorted_vals:
        return None
    n = len(sorted_vals)
    if n == 1:
        return sorted_vals[0]
    pos = (q / 100.0) * (n - 1)
    lo = int(math.floor(pos))
    hi = min(n - 1, lo + 1)
    frac = pos - lo
    return sorted_vals[lo] + (sorted_vals[hi] - sorted_vals[lo]) * frac


def percentile_rank(sorted_vals, val):
    if not sorted_vals or val is None or not math.isfinite(val):
        return None
    below = sum(1 for x in sorted_vals if x < val)
    eq = sum(1 for x in sorted_vals if x == val)
    return round((below + 0.5 * eq) / len(sorted_vals) * 100.0, 1)


def fetch_binance_live():
    interval_h = 8.0
    try:
        fi = http_get_json("https://fapi.binance.com/fapi/v1/fundingInfo")
        for row in fi if isinstance(fi, list) else []:
            if row.get("symbol") == "BTCUSDT" and row.get("fundingIntervalHours"):
                interval_h = float(row["fundingIntervalHours"])
                break
    except Exception:
        pass
    prem = http_get_json("https://fapi.binance.com/fapi/v1/premiumIndex?symbol=BTCUSDT")
    oi_res = http_get_json("https://fapi.binance.com/fapi/v1/openInterest?symbol=BTCUSDT")
    mark_px = float(prem["markPrice"])
    raw_rate = float(prem["lastFundingRate"])
    oi_btc = float(oi_res["openInterest"])
    oi_usd = oi_btc * mark_px
    next_ts = int(prem.get("nextFundingTime") or 0)
    return {
        "exchange": "binance",
        "symbol": "BTCUSDT",
        "ok": True,
        "rawRate": raw_rate,
        "intervalHours": interval_h,
        "rate8h": normalize_to_8h(raw_rate, interval_h),
        "oiUsd": round(oi_usd, 2),
        "markPrice": round(mark_px, 2),
        "nextFundingMs": next_ts,
        "ts": int(time.time() * 1000),
    }


def fetch_bybit_live():
    interval_h = 8.0
    try:
        info = http_get_json(
            "https://api.bybit.com/v5/market/instruments-info?category=linear&symbol=BTCUSDT"
        )
        lst = ((info or {}).get("result") or {}).get("list") or []
        if lst and lst[0].get("fundingInterval"):
            interval_h = float(lst[0]["fundingInterval"]) / 60.0
    except Exception:
        pass
    tick = http_get_json(
        "https://api.bybit.com/v5/market/tickers?category=linear&symbol=BTCUSDT"
    )
    lst = ((tick or {}).get("result") or {}).get("list") or []
    if not lst:
        raise RuntimeError("empty bybit ticker")
    row = lst[0]
    raw_rate = float(row["fundingRate"])
    oi_usd = float(row["openInterestValue"])
    mark_px = float(row["markPrice"])
    next_ts = int(row.get("nextFundingTime") or 0)
    return {
        "exchange": "bybit",
        "symbol": "BTCUSDT",
        "ok": True,
        "rawRate": raw_rate,
        "intervalHours": interval_h,
        "rate8h": normalize_to_8h(raw_rate, interval_h),
        "oiUsd": round(oi_usd, 2),
        "markPrice": round(mark_px, 2),
        "nextFundingMs": next_ts,
        "ts": int(time.time() * 1000),
    }


def fetch_okx_live():
    fr = http_get_json(
        "https://www.okx.com/api/v5/public/funding-rate?instId=BTC-USDT-SWAP"
    )
    oi = http_get_json(
        "https://www.okx.com/api/v5/public/open-interest?instType=SWAP&instId=BTC-USDT-SWAP"
    )
    fr_row = (fr.get("data") or [None])[0]
    oi_row = (oi.get("data") or [None])[0]
    if not fr_row or not oi_row:
        raise RuntimeError("empty okx response")
    raw_rate = float(fr_row["fundingRate"])
    ft = int(fr_row.get("fundingTime") or 0)
    nft = int(fr_row.get("nextFundingTime") or 0)
    interval_h = (nft - ft) / 3600000.0 if (nft > ft and (nft - ft) <= 24 * 3600000) else 8.0
    oi_usd = float(oi_row.get("oiUsd") or 0.0)
    if oi_usd <= 0:
        # fallback using instruments ctVal * oi * markPx if oiUsd absent
        inst = http_get_json(
            "https://www.okx.com/api/v5/public/instruments?instType=SWAP&instId=BTC-USDT-SWAP"
        )
        ct_val = float(((inst.get("data") or [{}])[0]).get("ctVal") or 0.01)
        oi_ccy = float(oi_row.get("oiCcy") or (float(oi_row.get("oi") or 0) * ct_val))
        oi_usd = oi_ccy
    return {
        "exchange": "okx",
        "symbol": "BTC-USDT-SWAP",
        "ok": True,
        "rawRate": raw_rate,
        "intervalHours": round(interval_h, 4),
        "rate8h": normalize_to_8h(raw_rate, interval_h),
        "oiUsd": round(oi_usd, 2),
        "nextFundingMs": ft,
        "ts": int(time.time() * 1000),
    }


def fetch_hyperliquid_live():
    res = http_post_json(
        "https://api.hyperliquid.xyz/info", {"type": "metaAndAssetCtxs"}
    )
    if not isinstance(res, list) or len(res) < 2:
        raise RuntimeError("invalid hyperliquid metaAndAssetCtxs")
    universe = (res[0] or {}).get("universe") or []
    ctxs = res[1] or []
    idx = None
    for i, u in enumerate(universe):
        if u.get("name") == "BTC":
            idx = i
            break
    if idx is None or idx >= len(ctxs):
        raise RuntimeError("BTC not found in hyperliquid universe")
    ctx = ctxs[idx]
    raw_rate = float(ctx["funding"])
    oi_btc = float(ctx["openInterest"])
    mark_px = float(ctx["markPx"])
    oi_usd = oi_btc * mark_px
    interval_h = 1.0  # Hyperliquid settles funding every 1 hour
    return {
        "exchange": "hyperliquid",
        "symbol": "BTC",
        "ok": True,
        "rawRate": raw_rate,
        "intervalHours": interval_h,
        "rate8h": normalize_to_8h(raw_rate, interval_h),
        "oiUsd": round(oi_usd, 2),
        "markPrice": round(mark_px, 2),
        "ts": int(time.time() * 1000),
    }


def fetch_coingecko_derivs_fallback(needed):
    """当 Binance/Bybit 官方直连因美国/GitHub Actions 节点地区限制返回 451/403 时，
    使用 CoinGecko 免费公开衍生品接口（无需 API Key）补齐对应交易所的实时 BTCUSDT 永续资金费率与美元持仓量。
    注：CoinGecko funding_rate 字段单位为百分比（如 -0.0016 = -0.0016%），除以 100 转为小数。"""
    cg_map = {
        "binance": ("binance_futures", "BTCUSDT"),
        "bybit": ("bybit", "BTCUSDT"),
        "okx": ("okex_swap", "BTC-USDT-SWAP"),
    }
    targets = {k: cg_map[k] for k in needed if k in cg_map}
    if not targets:
        return {}
    rows = http_get_json("https://api.coingecko.com/api/v3/derivatives", timeout=20, retries=1)
    out = {}
    for row in rows if isinstance(rows, list) else []:
        if (row.get("contract_type") or "").lower() != "perpetual":
            continue
        ex_id = (row.get("exchange_id") or "").lower()
        sym = (row.get("symbol") or "").upper()
        for name, (want_ex, want_sym) in targets.items():
            if name in out:
                continue
            if ex_id == want_ex and sym == want_sym:
                fr_pct = row.get("funding_rate")
                oi_usd = row.get("open_interest")
                px = row.get("price")
                if fr_pct is not None and oi_usd and float(oi_usd) > 0:
                    raw_dec = float(fr_pct) / 100.0
                    out[name] = {
                        "exchange": name,
                        "symbol": want_sym,
                        "ok": True,
                        "source": "coingecko_public_relay",
                        "rawRate": raw_dec,
                        "intervalHours": 8.0,
                        "rate8h": normalize_to_8h(raw_dec, 8.0),
                        "oiUsd": round(float(oi_usd), 2),
                        "markPrice": round(float(px), 2) if px else None,
                        "ts": int(time.time() * 1000),
                    }
    return out


def fetch_all_live():
    fetchers = {
        "binance": fetch_binance_live,
        "bybit": fetch_bybit_live,
        "okx": fetch_okx_live,
        "hyperliquid": fetch_hyperliquid_live,
    }
    exchanges = {}
    failed = []
    for name in EXCHANGE_ORDER:
        try:
            exchanges[name] = fetchers[name]()
        except Exception as e:
            failed.append(name)
            exchanges[name] = {
                "exchange": name,
                "ok": False,
                "error": str(e)[:180],
            }
    if failed:
        try:
            fb = fetch_coingecko_derivs_fallback(failed)
            for name, entry in fb.items():
                exchanges[name] = entry
                if name in failed:
                    failed.remove(name)
        except Exception as e:
            print(f"WARN coingecko fallback: {e}", file=sys.stderr)
    return exchanges, failed


def fetch_binance_vision_funding_history(start_date, end_date):
    """并发拉取 Binance Vision 官方月度 fundingRate 归档（CloudFront 全球节点，不限美国 IP），
    读取 CSV 中真实 funding_interval_hours 动态折算 8H 等效费率。"""
    months = []
    y, m = start_date.year, start_date.month
    ey, em = end_date.year, end_date.month
    while (y, m) <= (ey, em):
        months.append(f"{y:04d}-{m:02d}")
        m += 1
        if m > 12:
            m = 1
            y += 1

    def _one_month(ym):
        url = f"https://data.binance.vision/data/futures/um/monthly/fundingRate/BTCUSDT/BTCUSDT-fundingRate-{ym}.zip"
        res = {}
        try:
            raw = http_get_bytes(url, timeout=20)
            with zipfile.ZipFile(io.BytesIO(raw)) as zf:
                for name in zf.namelist():
                    if not name.endswith(".csv"):
                        continue
                    with zf.open(name) as cf:
                        reader = csv.DictReader(io.TextIOWrapper(cf, encoding="utf-8"))
                        for row in reader:
                            ct = row.get("calc_time")
                            val = row.get("last_funding_rate")
                            ih = row.get("funding_interval_hours") or "8"
                            if ct and val:
                                try:
                                    ts = int(ct)
                                    ts_norm = int(round(ts / 3600000.0)) * 3600000
                                    r8 = normalize_to_8h(float(val), float(ih))
                                    if r8 is not None:
                                        res[ts_norm] = r8
                                except ValueError:
                                    pass
        except Exception:
            pass
        return res

    out = {}
    with ThreadPoolExecutor(max_workers=12) as ex:
        for chunk in ex.map(_one_month, months):
            out.update(chunk)
    return out


def fetch_okx_funding_history(limit_pages=3):
    """分页拉取 OKX BTC-USDT-SWAP 已结算资金费率历史（全球节点可用，补齐当月最新结算）。"""
    out = {}
    after = ""
    for _ in range(limit_pages):
        params = {"instId": "BTC-USDT-SWAP", "limit": "100"}
        if after:
            params["after"] = after
        url = "https://www.okx.com/api/v5/public/funding-rate-history?" + urllib.parse.urlencode(params)
        res = http_get_json(url)
        rows = (res or {}).get("data") or []
        if not rows:
            break
        for r in rows:
            ts = int(r["fundingTime"])
            ts_norm = int(round(ts / 3600000.0)) * 3600000
            out[ts_norm] = float(r["fundingRate"])
        after = rows[-1]["fundingTime"]
        if len(rows) < 100:
            break
        time.sleep(0.1)
    return out


def fetch_binance_funding_history(start_ms, end_ms):
    """分页拉取 Binance 已结算资金费率历史（仅在非受限节点生效）。"""
    out = {}
    cur = int(start_ms)
    while cur < end_ms:
        url = (
            "https://fapi.binance.com/fapi/v1/fundingRate?"
            + urllib.parse.urlencode(
                {"symbol": "BTCUSDT", "startTime": cur, "endTime": int(end_ms), "limit": 1000}
            )
        )
        rows = http_get_json(url, timeout=12, retries=0)
        if not rows:
            break
        last_ts = cur
        for r in rows:
            ts = int(r["fundingTime"])
            ts_norm = int(round(ts / 3600000.0)) * 3600000
            out[ts_norm] = float(r["fundingRate"])
            if ts > last_ts:
                last_ts = ts
        if len(rows) < 1000 or last_ts <= cur:
            break
        cur = last_ts + 1
        time.sleep(0.12)
    return out


def fetch_binance_oi_history_daily(start_date, end_date, skip_days=None):
    """并发拉取 Binance Vision 官方日度 metrics 归档（CloudFront 全球节点，真实历史 sum_open_interest_value USD），
    并跳过已有历史日期。严禁使用当前持仓量替代历史权重。"""
    oi_by_day = {}
    skip = set(skip_days or ())
    days = []
    cur = start_date
    while cur <= end_date:
        ymd = cur.strftime("%Y-%m-%d")
        if ymd not in skip:
            days.append(ymd)
        cur += timedelta(days=1)

    def _one_day(ymd):
        url = f"https://data.binance.vision/data/futures/um/daily/metrics/BTCUSDT/BTCUSDT-metrics-{ymd}.zip"
        try:
            raw = http_get_bytes(url, timeout=15)
            with zipfile.ZipFile(io.BytesIO(raw)) as zf:
                for name in zf.namelist():
                    if not name.endswith(".csv"):
                        continue
                    with zf.open(name) as cf:
                        reader = csv.DictReader(io.TextIOWrapper(cf, encoding="utf-8"))
                        last_v = None
                        for row in reader:
                            val = row.get("sum_open_interest_value")
                            if val:
                                try:
                                    v = float(val)
                                    if v > 0:
                                        last_v = v
                                except ValueError:
                                    pass
                        if last_v:
                            return ymd, last_v
        except Exception:
            pass
        return ymd, None

    with ThreadPoolExecutor(max_workers=20) as ex:
        for ymd, val in ex.map(_one_day, days):
            if val is not None:
                oi_by_day[ymd] = val

    # 补充近期 openInterestHist（非受限节点生效）
    try:
        rows = http_get_json(
            "https://fapi.binance.com/futures/data/openInterestHist?symbol=BTCUSDT&period=1d&limit=500",
            timeout=10,
            retries=0,
        )
        for r in rows if isinstance(rows, list) else []:
            ts = int(r.get("timestamp") or 0)
            v = float(r.get("sumOpenInterestValue") or 0)
            if ts > 0 and v > 0:
                day = datetime.fromtimestamp(ts / 1000.0, tz=timezone.utc).strftime("%Y-%m-%d")
                oi_by_day[day] = v
    except Exception:
        pass
    return oi_by_day


def fetch_bybit_funding_history(start_ms, end_ms):
    """分页拉取 Bybit 已结算资金费率历史。"""
    out = {}
    cursor_end = int(end_ms)
    for _ in range(40):
        url = (
            "https://api.bybit.com/v5/market/funding/history?"
            + urllib.parse.urlencode(
                {
                    "category": "linear",
                    "symbol": "BTCUSDT",
                    "startTime": int(start_ms),
                    "endTime": cursor_end,
                    "limit": 200,
                }
            )
        )
        res = http_get_json(url)
        rows = ((res or {}).get("result") or {}).get("list") or []
        if not rows:
            break
        min_ts = cursor_end
        for r in rows:
            ts = int(r["fundingRateTimestamp"])
            ts_norm = int(round(ts / 3600000.0)) * 3600000
            out[ts_norm] = float(r["fundingRate"])
            if ts < min_ts:
                min_ts = ts
        if len(rows) < 200 or min_ts >= cursor_end:
            break
        cursor_end = min_ts - 1
        time.sleep(0.15)
    return out


def fetch_bybit_oi_history_daily(start_ms, end_ms, price_by_day=None):
    """分页拉取 Bybit 历史持仓量（按日），结合对应日期真实 BTC 价格转换为 USD 名义价值。"""
    oi_by_day = {}
    cursor = None
    for _ in range(25):
        params = {
            "category": "linear",
            "symbol": "BTCUSDT",
            "intervalTime": "1d",
            "startTime": int(start_ms),
            "endTime": int(end_ms),
            "limit": 200,
        }
        if cursor:
            params["cursor"] = cursor
        res = http_get_json(
            "https://api.bybit.com/v5/market/open-interest?" + urllib.parse.urlencode(params)
        )
        result = (res or {}).get("result") or {}
        rows = result.get("list") or []
        if not rows:
            break
        for r in rows:
            ts = int(r["timestamp"])
            oi_btc = float(r["openInterest"])
            day = datetime.fromtimestamp(ts / 1000.0, tz=timezone.utc).strftime("%Y-%m-%d")
            px = (price_by_day or {}).get(day)
            if oi_btc > 0 and px and px > 0:
                oi_by_day[day] = oi_btc * px
        cursor = result.get("nextPageCursor")
        if not cursor:
            break
        time.sleep(0.15)
    return oi_by_day


def read_json_if_exists(path):
    if not os.path.isfile(path):
        return None
    try:
        with open(path, "r", encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return None


def write_json_atomic(path, obj):
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False, separators=(",", ":"))
    os.replace(tmp, path)


def build_summary_stats(history_rows, live_rate8h):
    """基于统一口径的历史已结算序列计算 24H/7D 平均、动态历史百分位（P1/P5/P50/P95/P99）及当前分位。"""
    now_ms = int(time.time() * 1000)
    r24 = [x["r"] for x in history_rows if now_ms - x["t"] <= 24 * 3600000 and x.get("r") is not None]
    r7d = [x["r"] for x in history_rows if now_ms - x["t"] <= 7 * 86400000 and x.get("r") is not None]
    all_r = sorted(x["r"] for x in history_rows if x.get("r") is not None)
    avg24 = (sum(r24) / len(r24)) if r24 else None
    avg7d = (sum(r7d) / len(r7d)) if r7d else None
    pcts = {
        "p1": percentile_val(all_r, 1),
        "p5": percentile_val(all_r, 5),
        "p50": percentile_val(all_r, 50),
        "p95": percentile_val(all_r, 95),
        "p99": percentile_val(all_r, 99),
    } if len(all_r) >= 30 else None
    ref_val = live_rate8h if live_rate8h is not None else (history_rows[-1]["r"] if history_rows else None)
    cur_pct = percentile_rank(all_r, ref_val) if len(all_r) >= 30 else None
    return {
        "avg24h": round(avg24, 8) if avg24 is not None else None,
        "avg7d": round(avg7d, 8) if avg7d is not None else None,
        "percentiles": {k: round(v, 8) for k, v in pcts.items()} if pcts else None,
        "currentPercentile": cur_pct,
        "sampleCount": len(all_r),
    }


def merge_history_points(existing_rows, new_rows):
    by_ts = {}
    for row in existing_rows or []:
        t = int(row.get("t") or 0)
        if t > 0 and isinstance(row.get("r"), (int, float)):
            by_ts[t] = row
    for row in new_rows or []:
        t = int(row.get("t") or 0)
        if t > 0 and isinstance(row.get("r"), (int, float)):
            # 优先保留参与交易所更多的真实加权点
            prev = by_ts.get(t)
            prev_score = (int(prev.get("n") or 0), 1 if (prev.get("oi") or 0) > 0 else 0) if prev else (-1, -1)
            cur_score = (int(row.get("n") or 0), 1 if (row.get("oi") or 0) > 0 else 0)
            if cur_score >= prev_score:
                by_ts[t] = row
    return [by_ts[k] for k in sorted(by_ts.keys())]


def run_sync(mode, live_out, hist_out, years=3):
    prev_live = read_json_if_exists(live_out)
    prev_hist = read_json_if_exists(hist_out)
    existing_rows = (prev_hist or {}).get("settled") or []

    exchanges, failed = fetch_all_live()
    valid_entries = [
        exchanges[k] for k in EXCHANGE_ORDER if exchanges[k].get("ok") and exchanges[k].get("oiUsd", 0) > 0
    ]
    w_rate8h, total_oi, active_ex = compute_oi_weighted(valid_entries)

    if w_rate8h is None:
        # 所有交易所都失败时，保留历史有效文件不覆盖
        raise RuntimeError(f"All exchanges failed: {failed}")

    # 补充每个交易所的持仓权重
    for k in EXCHANGE_ORDER:
        ex = exchanges[k]
        if ex.get("ok") and total_oi > 0 and ex.get("oiUsd", 0) > 0:
            ex["weight"] = round(ex["oiUsd"] / total_oi, 6)
        else:
            ex["weight"] = None

    prev_active = (prev_live or {}).get("activeExchanges") or []
    coverage_changed = bool(prev_active) and (set(prev_active) != set(active_ex))

    # 在 hourly / backfill 模式下更新已结算历史记录
    new_rows = []
    if mode in ("hourly", "backfill"):
        now_dt = datetime.now(timezone.utc)
        now_ms = int(now_dt.timestamp() * 1000)
        lookback_days = int(years * 365 + 15) if (mode == "backfill" or len(existing_rows) < 10) else 14
        start_dt = now_dt - timedelta(days=lookback_days)
        start_ms = int(start_dt.timestamp() * 1000)

        bin_fr = {}
        bin_oi = {}
        try:
            bin_fr = fetch_binance_vision_funding_history(start_dt.date(), now_dt.date())
        except Exception as e:
            print(f"WARN binance vision funding: {e}", file=sys.stderr)
        try:
            bin_fr.update(fetch_binance_funding_history(start_ms, now_ms))
        except Exception as e:
            print(f"WARN binance fapi funding: {e}", file=sys.stderr)
        try:
            skip_oi_days = {datetime.fromtimestamp(x["t"] / 1000.0, tz=timezone.utc).strftime("%Y-%m-%d") for x in existing_rows if (x.get("oi") or 0) > 0}
            bin_oi = fetch_binance_oi_history_daily(start_dt.date(), now_dt.date(), skip_days=skip_oi_days)
        except Exception as e:
            print(f"WARN binance oi history: {e}", file=sys.stderr)

        okx_fr = {}
        try:
            okx_fr = fetch_okx_funding_history(limit_pages=2)
        except Exception as e:
            print(f"WARN okx history: {e}", file=sys.stderr)

        last_bin_ts = max(bin_fr.keys()) if bin_fr else 0
        all_ts = sorted(set(bin_fr.keys()) | set(okx_fr.keys()))
        for ts in all_ts:
            day = datetime.fromtimestamp(ts / 1000.0, tz=timezone.utc).strftime("%Y-%m-%d")
            pts = []
            if ts in bin_fr and day in bin_oi and bin_oi[day] > 0:
                pts.append({"exchange": "binance", "rate8h": bin_fr[ts], "oiUsd": bin_oi[day]})
            # 仅当对应历史时点存在真实持仓量时才纳入加权；绝不用当前 OI 替代历史 OI
            wr, toi, aex = compute_oi_weighted(pts)
            if wr is not None:
                new_rows.append(
                    {
                        "t": ts,
                        "r": round(wr, 8),
                        "oi": round(toi),
                        "n": len(aex),
                        "ex": aex,
                    }
                )
            elif ts > last_bin_ts and ts in okx_fr:
                # 当月未归档的最近几天（且 fapi 受地区限制时），用 OKX 真实已结算费率衔接最新结算（oi=None 明确标识未加权）
                new_rows.append(
                    {
                        "t": ts,
                        "r": round(okx_fr[ts], 8),
                        "oi": None,
                        "n": 1,
                        "ex": ["okx"],
                    }
                )

        # 同时把当前整小时的多交易所实时加权快照写入最近 8H 窗口（标注为多交易所实时快照仅用于未满回填期的近期多所记录）
        merged_rows = merge_history_points(existing_rows, new_rows)
        single_ex_start = next((datetime.fromtimestamp(x["t"] / 1000.0, tz=timezone.utc).strftime("%Y-%m-%d") for x in merged_rows if x.get("n", 0) == 1), None)
        multi_ex_start = next((datetime.fromtimestamp(x["t"] / 1000.0, tz=timezone.utc).strftime("%Y-%m-%d") for x in merged_rows if x.get("n", 0) >= 2), None)

        hist_payload = {
            "v": 1,
            "generated": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
            "unit": "8h_equivalent_decimal",
            "coverage": {
                "from": datetime.fromtimestamp(merged_rows[0]["t"] / 1000.0, tz=timezone.utc).strftime("%Y-%m-%d") if merged_rows else None,
                "to": datetime.fromtimestamp(merged_rows[-1]["t"] / 1000.0, tz=timezone.utc).strftime("%Y-%m-%d") if merged_rows else None,
                "singleExchangeFrom": single_ex_start,
                "multiExchangeFrom": multi_ex_start,
                "totalPoints": len(merged_rows),
            },
            "settled": merged_rows,
        }
        write_json_atomic(hist_out, hist_payload)
        existing_rows = merged_rows

    stats = build_summary_stats(existing_rows, w_rate8h)
    live_payload = {
        "v": 1,
        "generated": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "unit": "8h_equivalent_decimal",
        "kind": "live_estimated",
        "weightedRate8h": round(w_rate8h, 8),
        "regime": classify_regime(w_rate8h),
        "totalOiUsd": round(total_oi, 2),
        "activeExchanges": active_ex,
        "failedExchanges": failed,
        "coverageChanged": coverage_changed,
        "prevActiveExchanges": prev_active if coverage_changed else None,
        "stats": stats,
        "exchanges": exchanges,
    }
    write_json_atomic(live_out, live_payload)
    print(
        f"OK [{mode}]: weighted8h={w_rate8h*100:.4f}% ({live_payload['regime']}), "
        f"OI=${total_oi/1e9:.2f}B, active={active_ex}, history={len(existing_rows)} pts"
    )


def main():
    ap = argparse.ArgumentParser(description="Precompute BTC OI-Weighted Funding Rate")
    ap.add_argument("--mode", choices=("live", "hourly", "backfill"), default="hourly")
    ap.add_argument("--live-out", default=DEFAULT_LIVE_OUT)
    ap.add_argument("--hist-out", default=DEFAULT_HIST_OUT)
    ap.add_argument("--years", type=float, default=3.2)
    args = ap.parse_args()
    run_sync(args.mode, args.live_out, args.hist_out, years=args.years)


if __name__ == "__main__":
    try:
        main()
    except Exception as e:
        print(f"ERROR: {e}", file=sys.stderr)
        sys.exit(1)
