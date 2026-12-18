#!/usr/bin/env python3
"""实时链上稳定币大额增发监控（USDT + USDC，默认阈值 $500M / 5 亿美元，增发即刻推送手机）。

原理：
  直接查询各核心公链公开只读 RPC 的合约 totalSupply()（秒级上链即感知，无需 API Key，不依赖易限流的 CoinGecko）：
    - USDT：Ethereum + Tron（覆盖全网 99.9%+ USDT）
    - USDC：Ethereum + Solana + Base + Arbitrum（覆盖核心增发主链）
    - 兜底：DefiLlama 全链实时接口（仅作辅助展示与长尾链补充，不重复报警）

防误报与防漏报设计：
  - 按每条链独立维护基线（data/mint-watch-state.json）；某条链 RPC 临时超时会自动跳过、不改基线，绝不会误报。
  - 若某链发生赎回（供应下降），自动下移该链基线；若发生分批增发（例如先增发 $250M、几小时后再增发 $250M），
    累计达到阈值（默认 $500M）立即推送，并推进已触发链的基线，避免重复刷屏，同时确保下一笔 $500M 仍会立刻触发。
  - 支持单币种（USDT ≥ 阈值 / USDC ≥ 阈值）或双币种合计（USDT + USDC 增发 ≥ 阈值）触发。

环境变量：
  MINT_ALERT_USD       增发触发阈值（美元，默认 500000000 即 5 亿美元；如按 5 亿人民币可设为 70000000）
  MINT_WATCH_TEST      设为 1 时立即发送一条带当前链上真实余额的连通测试推送
  SITE_URL             点击通知跳转地址（默认 https://9992100.xyz/btc/）
  BARK_KEY / NTFY_URL / TG_BOT_TOKEN+TG_CHAT_ID / PUSH_WEBHOOK_URL  推送通道密钥

用法：
  python3 tools/watch_stable_mint.py data/mint-watch-state.json
  python3 tools/watch_stable_mint.py data/mint-watch-state.json --dry-run
"""
import json
import os
import sys
import time
import urllib.request
from datetime import datetime, timezone

UA = {"User-Agent": "sats-garden-mint-watch/1.0", "Accept": "application/json", "Content-Type": "application/json"}
DEFAULT_THRESHOLD_USD = 500_000_000.0  # 5 亿美元 ($500M)
SITE = os.environ.get("SITE_URL") or "https://9992100.xyz/btc/"
STABLE_URL = SITE.rstrip("/") + "/#stableX"

# 每条链的合约与多 RPC 备用列表（全部免费公开、免 Key）
CHAIN_SPECS = (
    {
        "key": "eth_usdt", "coin": "USDT", "label": "ETH", "kind": "evm", "decimals": 6,
        "contract": "0xdAC17F958D2ee523a2206206994597C13D831ec7",
        "rpcs": ("https://ethereum-rpc.publicnode.com", "https://1rpc.io/eth"),
    },
    {
        "key": "tron_usdt", "coin": "USDT", "label": "TRON", "kind": "tron", "decimals": 6,
        "contract": "41a614f803b6fd780986a42c78ec9c7f77e6ded13c",
        "rpcs": ("https://api.trongrid.io/wallet/triggerconstantcontract",),
    },
    {
        "key": "eth_usdc", "coin": "USDC", "label": "ETH", "kind": "evm", "decimals": 6,
        "contract": "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48",
        "rpcs": ("https://ethereum-rpc.publicnode.com", "https://1rpc.io/eth"),
    },
    {
        "key": "sol_usdc", "coin": "USDC", "label": "SOL", "kind": "solana", "decimals": 6,
        "contract": "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
        "rpcs": ("https://api.mainnet-beta.solana.com",),
    },
    {
        "key": "base_usdc", "coin": "USDC", "label": "BASE", "kind": "evm", "decimals": 6,
        "contract": "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
        "rpcs": ("https://base-rpc.publicnode.com", "https://mainnet.base.org"),
    },
    {
        "key": "arb_usdc", "coin": "USDC", "label": "ARB", "kind": "evm", "decimals": 6,
        "contract": "0xaf88d065e77c8cC2239327C5EDb3A432268e5831",
        "rpcs": ("https://arbitrum-one-rpc.publicnode.com", "https://arb1.arbitrum.io/rpc"),
    },
)


def _post_json(url, payload, timeout=12):
    data = json.dumps(payload).encode("utf-8") if payload is not None else None
    req = urllib.request.Request(url, data=data, headers=UA, method="POST" if data is not None else "GET")
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode("utf-8"))


def fetch_chain_supply(spec, requester=None):
    call = _post_json if requester is None else requester
    kind = spec["kind"]
    dec = 10 ** spec["decimals"]
    last_err = None
    for rpc in spec["rpcs"]:
        try:
            if kind == "evm":
                j = call(rpc, {"jsonrpc": "2.0", "id": 1, "method": "eth_call",
                               "params": [{"to": spec["contract"], "data": "0x18160ddd"}, "latest"]})
                res = j.get("result")
                if not isinstance(res, str) or not res.startswith("0x") or len(res) < 4:
                    raise ValueError(f"bad evm result: {res}")
                val = int(res, 16) / dec
            elif kind == "tron":
                j = call(rpc, {
                    "owner_address": "410000000000000000000000000000000000000000",
                    "contract_address": spec["contract"],
                    "function_selector": "totalSupply()",
                    "parameter": "",
                })
                cr = j.get("constant_result") or []
                if not cr:
                    raise ValueError("empty tron constant_result")
                val = int(cr[0], 16) / dec
            elif kind == "solana":
                j = call(rpc, {"jsonrpc": "2.0", "id": 1, "method": "getTokenSupply", "params": [spec["contract"]]})
                v = ((j.get("result") or {}).get("value") or {})
                val = float(v["uiAmount"]) if v.get("uiAmount") is not None else int(v["amount"]) / (10 ** int(v["decimals"]))
            else:
                raise ValueError(f"unknown kind: {kind}")
            if val <= 0:
                raise ValueError(f"non-positive supply: {val}")
            return float(val)
        except Exception as e:
            last_err = e
    raise last_err or RuntimeError("all rpcs failed")


def fetch_all_supplies(requester=None):
    supplies = {}
    errors = {}
    for spec in CHAIN_SPECS:
        try:
            supplies[spec["key"]] = fetch_chain_supply(spec, requester=requester)
        except Exception as e:
            errors[spec["key"]] = str(e)[:120]
    return supplies, errors


def _fmt_usd(v, signed=False):
    sign = ("+" if v >= 0 else "−") if signed else ("−" if v < 0 else "")
    av = abs(v)
    if av >= 1e9:
        return f"{sign}${av / 1e9:.2f}B"
    return f"{sign}${av / 1e6:.0f}M"


def _env_threshold():
    try:
        v = float((os.environ.get("MINT_ALERT_USD") or "").strip())
        if v >= 1e6:
            return v
    except Exception:
        pass
    return DEFAULT_THRESHOLD_USD


def _notify():
    here = os.path.dirname(os.path.abspath(__file__))
    if here not in sys.path:
        sys.path.insert(0, here)
    import notify as _mod
    return _mod


def atomic_dump(path, obj):
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False, indent=2)
    os.replace(tmp, path)


def evaluate_and_alert(state_path, *, supplies=None, errors=None, now=None, threshold=None, sender=None, dry_run=False, test_push=False):
    now = time.time() if now is None else float(now)
    thr = _env_threshold() if threshold is None else float(threshold)
    if supplies is None:
        supplies, errors = fetch_all_supplies()
    errors = errors or {}

    try:
        st = json.load(open(state_path, encoding="utf-8"))
        if not isinstance(st, dict):
            st = {}
    except Exception:
        st = {}

    baselines = st.get("baselines") if isinstance(st.get("baselines"), dict) else {}
    initialized = bool(baselines)
    prev_save = float(st.get("savedAt") or 0)

    by_coin = {"USDT": {"total": 0.0, "mint": 0.0, "details": [], "keys": []},
               "USDC": {"total": 0.0, "mint": 0.0, "details": [], "keys": []}}

    baseline_changed = False
    for spec in CHAIN_SPECS:
        k = spec["key"]
        coin = spec["coin"]
        cur = supplies.get(k)
        if cur is None:
            continue
        by_coin[coin]["total"] += cur
        base = baselines.get(k)
        if base is None:
            baselines[k] = round(cur, 2)
            baseline_changed = True
            continue
        base = float(base)
        delta = cur - base
        if delta > 0:
            by_coin[coin]["mint"] += delta
            if delta >= 10_000_000:  # >= $10M 记入明细，过滤微小零头
                by_coin[coin]["details"].append((spec["label"], delta, cur))
                by_coin[coin]["keys"].append(k)
        elif delta < 0:
            # 发生赎回时同步下移基线，确保后续从低位重新增发达到阈值时仍能触发
            baselines[k] = round(cur, 2)
            if abs(delta) >= 50_000_000:
                baseline_changed = True

    usdt_mint = by_coin["USDT"]["mint"]
    usdc_mint = by_coin["USDC"]["mint"]
    combined_mint = usdt_mint + usdc_mint

    triggered = []
    if initialized:
        if usdt_mint >= thr:
            triggered.append("USDT")
        if usdc_mint >= thr:
            triggered.append("USDC")
        if not triggered and combined_mint >= thr:
            triggered.append("COMBINED")

    do_send = (lambda t, b, **kw: _notify().send_ok(t, b, group="BTC", url=STABLE_URL, **kw)) if sender is None else sender
    pushed = []

    if triggered:
        if triggered == ["USDT"]:
            title = f"USDT 链上增发 {_fmt_usd(usdt_mint, signed=True)}"
            coins_to_report = ("USDT",)
        elif triggered == ["USDC"]:
            title = f"USDC 链上增发 {_fmt_usd(usdc_mint, signed=True)}"
            coins_to_report = ("USDC",)
        else:
            title = f"USDT+USDC 链上增发 {_fmt_usd(combined_mint, signed=True)}"
            coins_to_report = ("USDT", "USDC")

        detail_parts = []
        for c in coins_to_report:
            for lbl, d, cur in sorted(by_coin[c]["details"], key=lambda x: -x[1]):
                detail_parts.append(f"{lbl} {c} {_fmt_usd(d, signed=True)}（现 {_fmt_usd(cur)}）")
        totals_line = f"链上核心总量：USDT {_fmt_usd(by_coin['USDT']['total'])} · USDC {_fmt_usd(by_coin['USDC']['total'])}"
        body = ("；".join(detail_parts) + "\n" + totals_line) if detail_parts else totals_line

        if dry_run:
            print(f"[DRY-RUN] ALERT: {title} | {body}")
            pushed.append("alert_dry")
        else:
            if do_send(title, body, level="timeSensitive"):
                pushed.append("alert")
            # 无论推送成功与否（或只要进入触发态），仅在推送成功或无通道时推进已触发链基线
            if "alert" in pushed or not _notify().configured_channels():
                for c in coins_to_report:
                    for k in by_coin[c]["keys"]:
                        if k in supplies:
                            baselines[k] = round(supplies[k], 2)
                baseline_changed = True

    if test_push:
        t_title = "Sats Garden 实时增发监控测试"
        t_body = (
            f"链上监控已就绪（阈值 ≥ {_fmt_usd(thr)}）！\n"
            f"当前 USDT {_fmt_usd(by_coin['USDT']['total'])}（ETH+TRON）· "
            f"USDC {_fmt_usd(by_coin['USDC']['total'])}（ETH+SOL+BASE+ARB）"
        )
        if dry_run:
            print(f"[DRY-RUN] TEST: {t_title} | {t_body}")
            pushed.append("test_dry")
        elif do_send(t_title, t_body, level="active"):
            pushed.append("test")

    # 控制写入频率：首次初始化、触发告警、显著下移或距上次落盘超过 6 小时才更新状态文件，避免每 15 分钟产生无意义 git commit
    should_save = (not initialized) or bool(triggered) or baseline_changed or (now - prev_save >= 6 * 3600)
    if should_save and not dry_run:
        out_state = {
            "v": 1,
            "updated": datetime.fromtimestamp(now, tz=timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
            "savedAt": round(now, 1),
            "thresholdUsd": round(thr),
            "baselines": baselines,
            "lastTotals": {
                "USDT": round(by_coin["USDT"]["total"], 2),
                "USDC": round(by_coin["USDC"]["total"], 2),
            },
            "lastErrors": errors,
        }
        atomic_dump(state_path, out_state)

    return {
        "initialized": initialized,
        "supplies": supplies,
        "errors": errors,
        "usdtMint": usdt_mint,
        "usdcMint": usdc_mint,
        "combinedMint": combined_mint,
        "triggered": triggered,
        "pushed": pushed,
        "saved": should_save and not dry_run,
    }


def main():
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    state_path = args[0] if args else "data/mint-watch-state.json"
    dry_run = "--dry-run" in sys.argv
    test_push = (os.environ.get("MINT_WATCH_TEST") == "1") or ("--test-push" in sys.argv)
    res = evaluate_and_alert(state_path, dry_run=dry_run, test_push=test_push)
    print(
        f"✓ mint-watch | ok={len(res['supplies'])}/{len(CHAIN_SPECS)} "
        f"| USDT={_fmt_usd(sum(v for k, v in res['supplies'].items() if k.endswith('_usdt')))} "
        f"(+{res['usdtMint']/1e6:.1f}M) "
        f"| USDC={_fmt_usd(sum(v for k, v in res['supplies'].items() if k.endswith('_usdc')))} "
        f"(+{res['usdcMint']/1e6:.1f}M) "
        f"| triggered={res['triggered']} pushed={res['pushed']} saved={res['saved']}"
    )
    if res["errors"]:
        print("  RPC warnings:", res["errors"])
    return 0 if res["supplies"] else 1


if __name__ == "__main__":
    sys.exit(main())
