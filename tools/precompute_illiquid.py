#!/usr/bin/env python3
"""预计算比特币非流动性供应量（Illiquid Supply，V28.4.9）

从 BGeometrics 公开接口拉取每日 illiquidSupply，精简为 [date, illiquidBtc] 数组
并原子写入 data/illiquid.json（带 v=1 与 generated 时间戳）。
前端「屯币吸收与 30 日净流入」切换到「非流动性」口径时优先秒读同源静态文件，
避免浏览器直连触发免费层速率限制；文件不存在时自动回退直连。

用法：python3 tools/precompute_illiquid.py [data/illiquid.json]
"""
import json
import os
import sys
import urllib.request
from datetime import datetime, timezone

SOURCE_URL = "https://bitcoin-data.com/v1/illiquid-supply"
DEFAULT_OUT = "data/illiquid.json"


def fetch_json(url, timeout=30):
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": "Mozilla/5.0 (compatible; Google-Agent; +https://developers.google.com/crawling/docs/crawlers-fetchers/google-agent)",
            "Accept": "application/json",
        },
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        if resp.status != 200:
            raise RuntimeError(f"HTTP {resp.status}")
        return json.loads(resp.read().decode("utf-8"))


def build_payload(raw):
    if not isinstance(raw, list) or len(raw) < 60:
        raise RuntimeError("Unexpected BGeometrics response")
    rows = []
    seen = set()
    for item in raw:
        if not isinstance(item, dict):
            continue
        d = str(item.get("d") or "")[:10]
        v = item.get("illiquidSupply")
        if len(d) != 10 or d in seen or v is None:
            continue
        try:
            fv = float(v)
        except (TypeError, ValueError):
            continue
        if fv > 0:
            seen.add(d)
            rows.append([d, round(fv, 2)])
    rows.sort(key=lambda x: x[0])
    if len(rows) < 60:
        raise RuntimeError("Too few valid rows")
    return {
        "v": 1,
        "generated": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "source": "BGeometrics",
        "rows": rows,
    }


def main():
    out_path = sys.argv[1] if len(sys.argv) > 1 else DEFAULT_OUT
    payload = build_payload(fetch_json(SOURCE_URL))
    os.makedirs(os.path.dirname(os.path.abspath(out_path)), exist_ok=True)
    tmp_path = out_path + ".tmp"
    with open(tmp_path, "w", encoding="utf-8") as f:
        json.dump(payload, f, separators=(",", ":"))
    os.replace(tmp_path, out_path)
    print(f"Wrote {out_path}: {len(payload['rows'])} days ({payload['rows'][0][0]} .. {payload['rows'][-1][0]})")


if __name__ == "__main__":
    main()
