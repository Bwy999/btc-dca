#!/usr/bin/env python3
"""预计算美国现货比特币 ETF 每日资金流（TFTC + Farside 双源自动补齐）

1. 主底表：从 TFTC「The Commoner Bitcoin ETF Tracker」拉取公开 JSON（CC BY 4.0），
   提供 2024 年至今完整历史、单只 ETF 明细、BTC 收盘价与总资产规模（AUM）。
2. 增量补齐：从 Farside Investors（https://farside.co.uk/btc/）解析最新美股交易日表格；
   若 Farside 已发布比 TFTC 更新的交易日，则自动补齐该日净流入（含 IBIT / FBTC），
   并从公开行情接口补齐对应交易日的 BTC 日线收盘价。
3. 仅使用 Python 标准库；单源失败自动降级，全失败时保留已有文件不覆盖。

用法：python3 tools/precompute_etf.py [data/etf-flows.json]
"""
from datetime import datetime, timezone
from html.parser import HTMLParser
import json
import os
import re
import sys
import urllib.request

TFTC_URL = "https://www.tftc.io/bitcoin-etf-flows/data.json"
FARSIDE_URL = "https://farside.co.uk/btc/"
BINANCE_KLINES_URL = "https://api.binance.com/api/v3/klines?symbol=BTCUSDT&interval=1d&limit=14"
COINBASE_CANDLES_URL = "https://api.exchange.coinbase.com/products/BTC-USD/candles?granularity=86400"
DEFAULT_OUT = "data/etf-flows.json"
UA = "Mozilla/5.0 (compatible; Google-Agent; +https://developers.google.com/crawling/docs/crawlers-fetchers/google-agent)"


def fetch_text(url, accept="*/*", timeout=25):
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": accept})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        if resp.status != 200:
            raise RuntimeError(f"HTTP {resp.status}")
        return resp.read().decode("utf-8", errors="replace")


def fetch_json(url, timeout=25):
    return json.loads(fetch_text(url, accept="application/json", timeout=timeout))


def compact_days(raw_days):
    out = []
    for x in raw_days or []:
        if not isinstance(x, dict) or not x.get("date"):
            continue
        nf = x.get("netFlowUsd")
        if not isinstance(nf, (int, float)):
            continue
        per = x.get("perEtfUsd") or {}
        row = {
            "date": str(x["date"]),
            "netFlowUsd": round(nf),
            "perEtfUsd": {},
            **({"provisional": True} if x.get("provisional") else {}),
        }
        if isinstance(per.get("IBIT"), (int, float)):
            row["perEtfUsd"]["IBIT"] = round(per["IBIT"])
        if isinstance(per.get("FBTC"), (int, float)):
            row["perEtfUsd"]["FBTC"] = round(per["FBTC"])
        close = x.get("btcCloseUsd")
        if isinstance(close, (int, float)) and close > 0:
            row["btcCloseUsd"] = round(close, 2)
        aum = x.get("totalNetAssetsUsd")
        if isinstance(aum, (int, float)) and aum > 0:
            row["totalNetAssetsUsd"] = round(aum)
        out.append(row)
    return out


class _TableParser(HTMLParser):
    def __init__(self):
        super().__init__()
        self.tables = []
        self._in_table = 0
        self._cur_table = None
        self._cur_row = None
        self._in_cell = False
        self._cell_buf = []

    def handle_starttag(self, tag, attrs):
        t = tag.lower()
        if t == "table":
            self._in_table += 1
            if self._in_table == 1:
                self._cur_table = []
        elif t == "tr" and self._in_table == 1:
            self._cur_row = []
        elif t in ("td", "th") and self._in_table == 1 and self._cur_row is not None:
            self._in_cell = True
            self._cell_buf = []

    def handle_endtag(self, tag):
        t = tag.lower()
        if t in ("td", "th") and self._in_cell:
            self._in_cell = False
            text = re.sub(r"\s+", " ", "".join(self._cell_buf)).strip()
            if self._cur_row is not None:
                self._cur_row.append(text)
        elif t == "tr" and self._in_table == 1 and self._cur_row is not None:
            if self._cur_row:
                self._cur_table.append(self._cur_row)
            self._cur_row = None
        elif t == "table" and self._in_table > 0:
            if self._in_table == 1 and self._cur_table is not None:
                self.tables.append(self._cur_table)
                self._cur_table = None
            self._in_table -= 1

    def handle_data(self, data):
        if self._in_cell:
            self._cell_buf.append(data)


def parse_farside_num_m(cell):
    """Parse Farside US$m cell like '340.4', '(119.6)', '-12.3', '0.0', '-'."""
    s = (cell or "").strip().replace(",", "").replace("$", "")
    if not s or s in ("-", "—", "–", "N/A", "n/a"):
        return None
    neg = False
    if s.startswith("(") and s.endswith(")"):
        neg = True
        s = s[1:-1].strip()
    try:
        v = float(s)
    except ValueError:
        return None
    if neg:
        v = -abs(v)
    return round(v * 1_000_000)


def parse_farside_date(cell):
    """Parse Farside date cell like '07 Dec 2026' or '2026-12-07' -> 'YYYY-MM-DD'."""
    s = (cell or "").strip()
    for fmt in ("%d %b %Y", "%d %B %Y", "%Y-%m-%d", "%b %d, %Y"):
        try:
            return datetime.strptime(s, fmt).strftime("%Y-%m-%d")
        except ValueError:
            continue
    return None


def parse_farside_html(html):
    parser = _TableParser()
    parser.feed(html)
    target = None
    header_idx = -1
    col_map = {}

    for tbl in parser.tables:
        if len(tbl) < 4:
            continue
        merged = {}
        last_hdr = -1
        for i, row in enumerate(tbl[:4]):
            for idx, cell in enumerate(row):
                u = cell.strip().upper()
                if u in ("DATE", "IBIT", "FBTC", "TOTAL", "TOTALS"):
                    merged[u] = idx
                    if i > last_hdr:
                        last_hdr = i
        total_col = merged.get("TOTAL", merged.get("TOTALS"))
        if "IBIT" in merged and "FBTC" in merged and total_col is not None:
            target = tbl
            header_idx = last_hdr
            col_map = {
                "DATE": merged.get("DATE", 0),
                "IBIT": merged["IBIT"],
                "FBTC": merged["FBTC"],
                "TOTAL": total_col,
            }
            break

    if target is None or "TOTAL" not in col_map:
        return []

    rows = []
    for row in target[header_idx + 1:]:
        if len(row) <= col_map["TOTAL"]:
            continue
        iso = parse_farside_date(row[col_map["DATE"]])
        if not iso:
            continue
        total_usd = parse_farside_num_m(row[col_map["TOTAL"]])
        if total_usd is None:
            continue
        per = {}
        ibit = parse_farside_num_m(row[col_map["IBIT"]]) if len(row) > col_map["IBIT"] else None
        fbtc = parse_farside_num_m(row[col_map["FBTC"]]) if len(row) > col_map["FBTC"] else None
        if ibit is not None:
            per["IBIT"] = ibit
        if fbtc is not None:
            per["FBTC"] = fbtc
        # Guard against empty provisional row where all tickers are '-' and Total is 0.0
        ticker_cells = [
            parse_farside_num_m(row[k])
            for k in range(1, col_map["TOTAL"])
            if k < len(row)
        ]
        if not any(v is not None for v in ticker_cells):
            continue
        rows.append({
            "date": iso,
            "netFlowUsd": total_usd,
            "perEtfUsd": per,
            "provisional": any(x is None for x in ticker_cells),
        })
    rows.sort(key=lambda r: r["date"])
    return rows


def fetch_recent_btc_closes():
    """Fetch recent daily BTC/USD close prices keyed by YYYY-MM-DD (UTC)."""
    closes = {}
    try:
        klines = fetch_json(BINANCE_KLINES_URL, timeout=15)
        for k in klines or []:
            if isinstance(k, list) and len(k) >= 5:
                dt = datetime.fromtimestamp(int(k[0]) / 1000, tz=timezone.utc).strftime("%Y-%m-%d")
                closes[dt] = round(float(k[4]), 2)
        if closes:
            return closes
    except Exception:
        pass
    try:
        candles = fetch_json(COINBASE_CANDLES_URL, timeout=15)
        for c in candles or []:
            if isinstance(c, list) and len(c) >= 5:
                dt = datetime.fromtimestamp(int(c[0]), tz=timezone.utc).strftime("%Y-%m-%d")
                closes[dt] = round(float(c[4]), 2)
    except Exception:
        pass
    return closes


def load_existing_days(out_path):
    if not os.path.exists(out_path):
        return []
    try:
        with open(out_path, "r", encoding="utf-8") as f:
            prev = json.load(f)
        return compact_days(prev.get("days"))
    except Exception:
        return []


def main():
    out_path = sys.argv[1] if len(sys.argv) > 1 else DEFAULT_OUT
    days = []
    tftc_ok = False
    try:
        raw = fetch_json(TFTC_URL)
        days = compact_days(raw.get("days"))
        if len(days) > 20:
            tftc_ok = True
    except Exception as e:
        print(f"WARN: TFTC fetch failed ({e}); falling back to existing cache", file=sys.stderr)

    if not tftc_ok:
        days = load_existing_days(out_path)
        if len(days) <= 20:
            raise RuntimeError("TFTC fetch failed and no valid existing cache available")

    days.sort(key=lambda r: r["date"])
    last_base_date = days[-1]["date"]

    # Backfill strictly newer trading days from Farside Investors
    added = 0
    try:
        f_html = fetch_text(FARSIDE_URL, accept="text/html", timeout=25)
        f_rows = [r for r in parse_farside_html(f_html) if r["date"] > last_base_date or (r["date"] == last_base_date and days[-1].get("provisional"))]
        if f_rows:
            closes = fetch_recent_btc_closes()
            for r in f_rows:
                px = closes.get(r["date"])
                if px and px > 0:
                    r["btcCloseUsd"] = round(px, 2)
                days.append(r)
                added += 1
    except Exception as e:
        print(f"WARN: Farside backfill skipped ({e})", file=sys.stderr)

    # Do not lose later sessions if the primary lags or Farside is temporarily down.
    old = load_existing_days(out_path)
    known = {r["date"]: r for r in days}
    for r in old:
        latest = known.get(r["date"])
        if latest is None or (latest.get("provisional") and not r.get("provisional") and len(r["perEtfUsd"]) == 2):
            known[r["date"]] = r
    days = sorted(known.values(), key=lambda r: r["date"])
    source_str = (
        "TFTC · The Commoner Bitcoin ETF Tracker (CC BY 4.0) + Farside Investors"
        if added > 0 or any(r["date"] > last_base_date for r in days)
        else "TFTC · The Commoner Bitcoin ETF Tracker (CC BY 4.0)"
    )

    payload = {
        "v": 1,
        "generated": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "source": source_str,
        "updatedThrough": days[-1]["date"],
        "days": days,
    }

    os.makedirs(os.path.dirname(os.path.abspath(out_path)), exist_ok=True)
    tmp_path = out_path + ".tmp"
    with open(tmp_path, "w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False, separators=(",", ":"))
    os.replace(tmp_path, out_path)
    print(
        f"OK: wrote {len(days)} sessions (through {payload['updatedThrough']}, "
        f"farside_backfill={added}) -> {out_path}"
    )


if __name__ == "__main__":
    try:
        main()
    except Exception as e:
        print(f"ERROR: {e}", file=sys.stderr)
        sys.exit(1)
