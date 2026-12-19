#!/usr/bin/env python3
"""实时链上稳定币当日阶梯监控 + 每日定时变动日报（USDT 真实净流通量 + USDC，增发与减少双向提醒）。

核心规则：
  1. 真实净流通量口径（彻底解决 USDT 国库回收/发放时 totalSupply 不变导致漏报的问题）：
     - USDT（ETH + TRON）：直连公开只读 RPC 计算 `totalSupply() − Tether Treasury 国库未发行余额`，
       与 Tether 官方 Transparency / DefiLlama 流通量完全对齐（机构赎回转入国库、或国库向市场增发立刻感知）；
     - USDT（SOL）：读取 Tether 官方 transparency.json 的 Solana 净流通量（总发行 − 国库储备）；
     - USDC（ETH + SOL + BASE + ARB）：Circle 直接链上铸造/销毁，直连公开 RPC 查询 `totalSupply()`。
  2. 当日累计阶梯实时预警（按北京时间 UTC+8 自然日累计，增发与减少双向触发）：
     - 默认档位：$100M / $500M / $1B（1 亿 / 5 亿 / 10 亿美元，可通过 STABLE_DAILY_TIERS_USD 自定义）；
     - 单币种（USDT 或 USDC）或双币合计（USDT+USDC）当日累计净增发或净减少突破任一档位，立即发送高优先级推送；
     - 同方向每个档位当日仅推送一次（跨越多个档位合并推送最高档位，不刷屏）；零点自动开启新一日统计。
  3. 每日稳定币变动日报（默认开启，北京时间 20:00 后自动推送，且跨零点自动补发防 GitHub Actions 调度延迟漏推）：
     - 汇总 USDT / USDC 当前真实净流通总量、当日净增发/净减少、单链变动明细，并附带同源 7 日 / 30 日参考变化。
  4. 防误报设计：
     - 单链 RPC 临时超时（或 totalSupply / Treasury 任一查询失败）整链原子跳过，绝不误报；
     - 同币种跨链迁移自动对冲（Tether Chain Swap / Circle CCTP），总净流通不变时不误报。

环境变量：
  STABLE_DAILY_TIERS_USD   当日阶梯阈值列表（美元，默认 100000000,500000000,1000000000；如按人民币 1/5/10 亿可设为 14000000,70000000,140000000）
  STABLE_DAILY_REPORT      是否推送每日稳定币变动日报（默认 1 开启，设为 0 关闭）
  STABLE_DAILY_HOUR_CST    每日日报推送小时（北京时间 0-23，默认 20 即晚 20:00）
  MINT_WATCH_TEST          设为 1 时立即发送一条带当前链上实时数据的连通测试推送
  SITE_URL                 点击通知跳转地址（默认 https://9992100.xyz/btc/）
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
from datetime import datetime, timedelta, timezone

UA = {"User-Agent": "sats-garden-mint-watch/4.0", "Accept": "application/json", "Content-Type": "application/json"}
CST = timezone(timedelta(hours=8))
DEFAULT_TIERS_USD = (100_000_000.0, 500_000_000.0, 1_000_000_000.0)  # 1 亿 / 5 亿 / 10 亿美元
DEFAULT_DAILY_HOUR_CST = 20  # 北京时间 20:00 后推送每日稳定币变动日报（留足 4 小时窗口 + 零点补发）
SITE = os.environ.get("SITE_URL") or "https://9992100.xyz/btc/"
STABLE_URL = SITE.rstrip("/") + "/#stableX"

# 每条链的合约、国库扣除地址（针对 USDT）与多 RPC 备用列表（全部免费公开、免 Key）
CHAIN_SPECS = (
    {
        "key": "eth_usdt", "coin": "USDT", "label": "ETH", "kind": "evm", "decimals": 6,
        "contract": "0xdAC17F958D2ee523a2206206994597C13D831ec7",
        # Tether ETH Treasury（已授权未发行库存，扣除后即为真实净流通量）
        "treasury": "0x5754284f345afc66a98fbB0a0Afe71e0F007B949",
        "rpcs": ("https://ethereum-rpc.publicnode.com", "https://1rpc.io/eth"),
    },
    {
        "key": "tron_usdt", "coin": "USDT", "label": "TRON", "kind": "tron", "decimals": 6,
        "contract": "41a614f803b6fd780986a42c78ec9c7f77e6ded13c",
        # Tether TRON Treasury（TKHuVq1oKVruCGLvqVexFs6dawKv6fQgFs 的 20 字节 hex，ABI 64 位参数）
        "treasury_param": "00000000000000000000000066426c7ac3d98b29191063833345b6bc540d7278",
        "rpcs": ("https://api.trongrid.io/wallet/triggerconstantcontract",),
    },
    {
        "key": "sol_usdt", "coin": "USDT", "label": "SOL", "kind": "tether_transparency",
        "field": "sol",
        "rpcs": ("https://app.tether.to/transparency.json",),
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

SPECS_BY_COIN = {
    "USDT": tuple(s for s in CHAIN_SPECS if s["coin"] == "USDT"),
    "USDC": tuple(s for s in CHAIN_SPECS if s["coin"] == "USDC"),
}


def _post_json(url, payload, timeout=12):
    data = json.dumps(payload).encode("utf-8") if payload is not None else None
    req = urllib.request.Request(url, data=data, headers=UA, method="POST" if data is not None else "GET")
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode("utf-8"))


def _parse_hex_uint(res, label):
    if not isinstance(res, str) or not res.startswith("0x") or len(res) < 4:
        raise ValueError(f"bad {label} result: {res}")
    return int(res, 16)


def fetch_chain_supply(spec, requester=None):
    call = _post_json if requester is None else requester
    kind = spec["kind"]
    dec = 10 ** spec.get("decimals", 6)
    last_err = None
    for rpc in spec["rpcs"]:
        try:
            if kind == "evm":
                j = call(rpc, {"jsonrpc": "2.0", "id": 1, "method": "eth_call",
                               "params": [{"to": spec["contract"], "data": "0x18160ddd"}, "latest"]})
                total = _parse_hex_uint(j.get("result"), "evm totalSupply") / dec
                treasury_addr = spec.get("treasury")
                if treasury_addr:
                    bal_data = "0x70a08231" + treasury_addr.lower().replace("0x", "").rjust(64, "0")
                    jt = call(rpc, {"jsonrpc": "2.0", "id": 2, "method": "eth_call",
                                    "params": [{"to": spec["contract"], "data": bal_data}, "latest"]})
                    treasury_bal = _parse_hex_uint(jt.get("result"), "evm treasury") / dec
                    val = total - treasury_bal
                else:
                    val = total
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
                total = int(cr[0], 16) / dec
                t_param = spec.get("treasury_param")
                if t_param:
                    jt = call(rpc, {
                        "owner_address": "410000000000000000000000000000000000000000",
                        "contract_address": spec["contract"],
                        "function_selector": "balanceOf(address)",
                        "parameter": t_param,
                    })
                    crt = jt.get("constant_result") or []
                    if not crt:
                        raise ValueError("empty tron treasury constant_result")
                    treasury_bal = int(crt[0], 16) / dec
                    val = total - treasury_bal
                else:
                    val = total
            elif kind == "solana":
                j = call(rpc, {"jsonrpc": "2.0", "id": 1, "method": "getTokenSupply", "params": [spec["contract"]]})
                v = ((j.get("result") or {}).get("value") or {})
                val = float(v["uiAmount"]) if v.get("uiAmount") is not None else int(v["amount"]) / (10 ** int(v["decimals"]))
            elif kind == "tether_transparency":
                j = call(rpc, None)
                usdt = ((j.get("data") or {}).get("usdt") or {})
                f = spec["field"]
                tot = float(usdt.get(f"totaltokens_{f}") or 0)
                res = float(usdt.get(f"reserve_balance_{f}") or 0)
                val = tot - res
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
    av = abs(v)
    if av < 1e4:
        return "$0M"
    sign = ("+" if v >= 0 else "−") if signed else ("−" if v < 0 else "")
    if av >= 1e9:
        return f"{sign}${av / 1e9:.2f}B"
    if av >= 1e6:
        return f"{sign}${av / 1e6:.0f}M"
    return f"{sign}${av / 1e6:.2f}M"


def _fmt_tier_label(v):
    if v >= 1e8 and abs(v / 1e8 - round(v / 1e8)) < 1e-6:
        return f"{int(round(v / 1e8))} 亿"
    return _fmt_usd(v)


def _env_tiers():
    raw = (os.environ.get("STABLE_DAILY_TIERS_USD") or "").strip()
    if raw:
        parsed = []
        for part in raw.replace("，", ",").split(","):
            part = part.strip()
            if not part:
                continue
            try:
                v = float(part)
                if v >= 1e6:
                    parsed.append(v)
            except Exception:
                pass
        if parsed:
            return tuple(sorted(set(parsed)))
    return DEFAULT_TIERS_USD


def _env_daily_report_enabled():
    raw = (os.environ.get("STABLE_DAILY_REPORT") or "1").strip().lower()
    return raw not in ("0", "false", "no", "off")


def _env_daily_hour_cst():
    try:
        h = int((os.environ.get("STABLE_DAILY_HOUR_CST") or "").strip())
        if 0 <= h <= 23:
            return h
    except Exception:
        pass
    return DEFAULT_DAILY_HOUR_CST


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


def _net_coin_deltas(coin_specs, supplies, base_map):
    """计算某币种在当前可用链上的净变化，并在所有链均成功返回时自动对冲跨链迁移（Chain Swap / CCTP）。"""
    present = []
    for spec in coin_specs:
        k = spec["key"]
        if k in supplies and k in base_map:
            present.append((spec, float(supplies[k]), float(base_map[k])))
    if not present:
        return 0.0, {}, 0.0

    deltas = {spec["key"]: cur - base for spec, cur, base in present}
    swapped = 0.0
    if len(present) == len(coin_specs):
        pos_keys = [k for k, d in deltas.items() if d > 0]
        neg_keys = [k for k, d in deltas.items() if d < 0]
        pos_sum = sum(deltas[k] for k in pos_keys)
        neg_sum = sum(-deltas[k] for k in neg_keys)
        cancel = min(pos_sum, neg_sum)
        if cancel > 0:
            swapped = cancel
            for k in pos_keys:
                deltas[k] *= (pos_sum - cancel) / pos_sum
                base_map[k] = round(float(supplies[k]) - deltas[k], 2)
            for k in neg_keys:
                deltas[k] *= (neg_sum - cancel) / neg_sum
                base_map[k] = round(float(supplies[k]) - deltas[k], 2)

    return sum(deltas.values()), deltas, swapped


def _load_7d_30d_ref(state_path):
    """若同目录存在 data/stablecoins.json，读取近 7 日 / 30 日合计变动作为日报补充参考。"""
    sp = os.path.join(os.path.dirname(os.path.abspath(state_path)), "stablecoins.json")
    if not os.path.exists(sp):
        return None
    try:
        sd = json.load(open(sp, encoding="utf-8"))
        u = sd.get("u") or []
        c = sd.get("c") or []
        n = min(len(u), len(c))
        if n < 8:
            return None
        uc_now = float(u[n - 1]) + float(c[n - 1])
        d7 = uc_now - (float(u[n - 8]) + float(c[n - 8]))
        d30 = (uc_now - (float(u[n - 31]) + float(c[n - 31]))) if n >= 31 else None
        return d7, d30
    except Exception:
        return None


def _compute_by_coin(supplies, baselines, detail_min):
    by_coin = {}
    max_swap = 0.0
    for coin, specs in SPECS_BY_COIN.items():
        total = 0.0
        for spec in specs:
            cur = supplies.get(spec["key"])
            if cur is not None:
                total += float(cur)
        net, deltas, swapped = _net_coin_deltas(specs, supplies, baselines)
        if swapped > max_swap:
            max_swap = swapped
        details = [
            (spec["label"], deltas[spec["key"]], float(supplies[spec["key"]]))
            for spec in specs
            if abs(deltas.get(spec["key"], 0.0)) >= detail_min
        ]
        by_coin[coin] = {"total": total, "net": net, "deltas": deltas, "details": details}
    return by_coin, max_swap


def _format_daily_report(report_day, by_coin, state_path, *, is_catchup=False):
    net_u = by_coin["USDT"]["net"]
    net_c = by_coin["USDC"]["net"]
    net_total = net_u + net_c
    prefix = "终盘" if is_catchup else "今日"

    if abs(net_total) < 1e6:
        day_tag = f"{prefix}基本持平"
        comb_desc = f"{prefix}基本持平"
    elif net_total > 0:
        day_tag = f"{prefix} {_fmt_usd(net_total, signed=True)}"
        comb_desc = f"{prefix}净增发 {_fmt_usd(net_total, signed=True)}"
    else:
        day_tag = f"{prefix} {_fmt_usd(net_total, signed=True)}"
        comb_desc = f"{prefix}净减少 {_fmt_usd(net_total, signed=True)}"

    title = f"稳定币日报 · {report_day}（{day_tag}）"
    lines = [
        f"USDT {_fmt_usd(by_coin['USDT']['total'])}（{prefix} {_fmt_usd(net_u, signed=True)}）· "
        f"USDC {_fmt_usd(by_coin['USDC']['total'])}（{prefix} {_fmt_usd(net_c, signed=True)}）",
        f"双币净流通合计 {_fmt_usd(by_coin['USDT']['total'] + by_coin['USDC']['total'])}（{comb_desc}）",
    ]
    chain_moves = []
    for c in ("USDT", "USDC"):
        for lbl, d, _ in sorted(by_coin[c]["details"], key=lambda x: -abs(x[1])):
            chain_moves.append(f"{lbl} {c} {_fmt_usd(d, signed=True)}")
    if chain_moves:
        lines.append("单链主要变动：" + "；".join(chain_moves))
    ref = _load_7d_30d_ref(state_path)
    if ref is not None:
        d7, d30 = ref
        ref_str = f"近7日参考：{_fmt_usd(d7, signed=True)}"
        if d30 is not None:
            ref_str += f" · 近30日：{_fmt_usd(d30, signed=True)}"
        lines.append(ref_str)
    return title, "\n".join(lines)


def evaluate_and_alert(
    state_path,
    *,
    supplies=None,
    errors=None,
    now=None,
    tiers=None,
    daily_report=None,
    daily_hour_cst=None,
    sender=None,
    dry_run=False,
    test_push=False,
):
    now = time.time() if now is None else float(now)
    tier_list = tuple(sorted(set(float(x) for x in (_env_tiers() if tiers is None else tiers) if float(x) >= 1e6))) or DEFAULT_TIERS_USD
    report_enabled = _env_daily_report_enabled() if daily_report is None else bool(daily_report)
    report_hour = _env_daily_hour_cst() if daily_hour_cst is None else int(daily_hour_cst)
    detail_min = min(10_000_000.0, max(1_000_000.0, tier_list[0] * 0.05))
    swap_save_step = min(20_000_000.0, max(5_000_000.0, tier_list[0] * 0.1))

    dt_cst = datetime.fromtimestamp(now, tz=CST)
    day_key = dt_cst.strftime("%Y-%m-%d")

    if supplies is None:
        supplies, errors = fetch_all_supplies()
    errors = errors or {}

    try:
        st = json.load(open(state_path, encoding="utf-8"))
        if not isinstance(st, dict):
            st = {}
    except Exception:
        st = {}

    # v4 切换到 USDT 真实净流通量口径（totalSupply − 国库余额）；从旧版 v1/v2/v3 升级时干净重置当日基准，避免一次性口径切换误报
    is_v4 = (st.get("v") == 4 and isinstance(st.get("dayBaselines"), dict) and bool(st.get("dayKey")))
    prev_save = float(st.get("savedAt") or 0)
    prev_day = st.get("dayKey") or ""
    prev_last_supplies = dict(st.get("lastSupplies")) if isinstance(st.get("lastSupplies"), dict) else {}
    last_daily_report_day = st.get("lastDailyReportDay") or ""

    do_send = (lambda t, b, **kw: _notify().send_ok(t, b, group="BTC", url=STABLE_URL, **kw)) if sender is None else sender
    pushed = []
    triggered = []
    daily_sent = False
    day_rolled = False
    initialized = is_v4

    if not is_v4:
        day_baselines = {k: round(float(v), 2) for k, v in supplies.items()}
        fired_tiers = {"up": 0.0, "down": 0.0}
    elif prev_day != day_key:
        # 跨北京时间零点前，若昨日因 GitHub Actions 调度延迟错过了 20:00-23:59 窗口，立即补发昨日终盘日报
        if report_enabled and prev_day and last_daily_report_day != prev_day and (0 <= now - prev_save <= 36 * 3600):
            prev_bases = dict(st.get("dayBaselines") or {})
            prev_by_coin, _ = _compute_by_coin(supplies, prev_bases, detail_min)
            c_title, c_body = _format_daily_report(prev_day, prev_by_coin, state_path, is_catchup=True)
            if dry_run:
                print(f"[DRY-RUN] DAILY CATCHUP ({prev_day}): {c_title} | {c_body}")
                pushed.append("daily_catchup_dry")
            else:
                ok_c = do_send(c_title, c_body, level="active")
                if ok_c:
                    pushed.append("daily_catchup")
                    last_daily_report_day = prev_day
                    daily_sent = True
                elif not _notify().configured_channels():
                    last_daily_report_day = prev_day
                    daily_sent = True

        day_rolled = True
        day_baselines = {k: round(float(v), 2) for k, v in supplies.items()}
        fired_tiers = {"up": 0.0, "down": 0.0}
    else:
        day_baselines = dict(st.get("dayBaselines") or {})
        ft = st.get("firedTiers") if isinstance(st.get("firedTiers"), dict) else {}
        fired_tiers = {"up": float(ft.get("up") or 0.0), "down": float(ft.get("down") or 0.0)}

    baseline_changed = (not is_v4) or day_rolled
    for spec in CHAIN_SPECS:
        k = spec["key"]
        cur = supplies.get(k)
        if cur is not None and k not in day_baselines:
            day_baselines[k] = round(float(cur), 2)
            baseline_changed = True

    by_coin, max_swap = _compute_by_coin(supplies, day_baselines, detail_min)
    if max_swap >= swap_save_step:
        baseline_changed = True

    net_u = by_coin["USDT"]["net"]
    net_c = by_coin["USDC"]["net"]
    net_total = net_u + net_c

    up_u, up_c, up_comb = max(0.0, net_u), max(0.0, net_c), max(0.0, net_total)
    dn_u, dn_c, dn_comb = max(0.0, -net_u), max(0.0, -net_c), max(0.0, -net_total)

    totals_line = f"链上净流通总量：USDT {_fmt_usd(by_coin['USDT']['total'])} · USDC {_fmt_usd(by_coin['USDC']['total'])}"

    def _check_direction(direction, u_amt, c_amt, comb_amt):
        nonlocal baseline_changed
        if not initialized:
            return
        max_amt = max(u_amt, c_amt, comb_amt)
        prev_fired = float(fired_tiers.get(direction) or 0.0)
        crossed = [t for t in tier_list if max_amt >= t and t > prev_fired]
        if not crossed:
            return
        top_tier = crossed[-1]
        is_up = (direction == "up")
        verb = "增发" if is_up else "减少"
        sign_mul = 1.0 if is_up else -1.0

        both_contrib = (u_amt >= detail_min and c_amt >= detail_min)
        if both_contrib:
            scope = "USDT+USDC"
            disp_amt = comb_amt if comb_amt >= top_tier else (u_amt + c_amt)
            coins_rep = ("USDT", "USDC")
        elif u_amt >= top_tier and c_amt < detail_min:
            scope = "USDT"
            disp_amt = u_amt
            coins_rep = ("USDT",)
        elif c_amt >= top_tier and u_amt < detail_min:
            scope = "USDC"
            disp_amt = c_amt
            coins_rep = ("USDC",)
        else:
            scope = "USDT+USDC"
            disp_amt = max_amt
            coins_rep = ("USDT", "USDC")

        tier_lbl = _fmt_tier_label(top_tier)
        title = f"{scope} 今日累计{verb}超 {tier_lbl}（{_fmt_usd(sign_mul * disp_amt, signed=True)}）"

        detail_parts = []
        for c in coins_rep:
            for lbl, d, cur in sorted(by_coin[c]["details"], key=lambda x: -abs(x[1])):
                if (is_up and d > 0) or ((not is_up) and d < 0):
                    detail_parts.append(f"{lbl} {c} {_fmt_usd(d, signed=True)}（现 {_fmt_usd(cur)}）")
        day_line = f"今日净变动：USDT {_fmt_usd(net_u, signed=True)} · USDC {_fmt_usd(net_c, signed=True)}（合计 {_fmt_usd(net_total, signed=True)}）"
        lines = []
        if detail_parts:
            lines.append("；".join(detail_parts))
        lines.append(day_line)
        lines.append(totals_line)
        body = "\n".join(lines)

        tag = f"{scope}:{direction}:{int(round(top_tier / 1e6))}M"
        triggered.append(tag)
        if dry_run:
            print(f"[DRY-RUN] ALERT ({tag}): {title} | {body}")
            pushed.append(f"{direction}_dry")
            return
        ok = do_send(title, body, level="timeSensitive")
        if ok:
            pushed.append(direction)
        if ok or not _notify().configured_channels():
            fired_tiers[direction] = top_tier
            baseline_changed = True

    _check_direction("up", up_u, up_c, up_comb)
    _check_direction("down", dn_u, dn_c, dn_comb)

    # 每日稳定币变动日报（北京时间 report_hour 点后推送一次）
    if report_enabled and dt_cst.hour >= report_hour and last_daily_report_day != day_key:
        d_title, d_body = _format_daily_report(day_key, by_coin, state_path, is_catchup=False)
        if dry_run:
            print(f"[DRY-RUN] DAILY: {d_title} | {d_body}")
            pushed.append("daily_dry")
        else:
            ok_d = do_send(d_title, d_body, level="active")
            if ok_d:
                pushed.append("daily")
                last_daily_report_day = day_key
                daily_sent = True
            elif not _notify().configured_channels():
                last_daily_report_day = day_key
                daily_sent = True

    if test_push:
        tiers_text = " / ".join(_fmt_tier_label(t) for t in tier_list)
        t_title = "Sats Garden 稳定币净流通监控测试"
        t_body = (
            f"真实净流通阶梯监控已就绪（USDT 已自动扣除国库未发行余额；增发/减少超 {tiers_text} 立即提醒，每日 {report_hour:02d}:00 推日报）！\n"
            f"当前净流通 USDT {_fmt_usd(by_coin['USDT']['total'])}（今日 {_fmt_usd(net_u, signed=True)}）· "
            f"USDC {_fmt_usd(by_coin['USDC']['total'])}（今日 {_fmt_usd(net_c, signed=True)}）"
        )
        if dry_run:
            print(f"[DRY-RUN] TEST: {t_title} | {t_body}")
            pushed.append("test_dry")
        elif do_send(t_title, t_body, level="active"):
            pushed.append("test")

    merged_last_supplies = dict(prev_last_supplies)
    for k, v in supplies.items():
        merged_last_supplies[k] = round(float(v), 2)

    should_save = (not initialized) or day_rolled or bool(triggered) or daily_sent or baseline_changed or (now - prev_save >= 6 * 3600)
    if should_save and not dry_run:
        out_state = {
            "v": 4,
            "mode": "circulating",
            "dayKey": day_key,
            "updated": datetime.fromtimestamp(now, tz=timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
            "savedAt": round(now, 1),
            "tiersUsd": [round(t) for t in tier_list],
            "dayBaselines": day_baselines,
            "lastSupplies": merged_last_supplies,
            "firedTiers": fired_tiers,
            "lastDailyReportDay": last_daily_report_day,
            "lastTotals": {
                "USDT": round(by_coin["USDT"]["total"], 2),
                "USDC": round(by_coin["USDC"]["total"], 2),
            },
            "lastDayNet": {
                "USDT": round(net_u, 2),
                "USDC": round(net_c, 2),
                "COMBINED": round(net_total, 2),
            },
            "lastErrors": errors,
        }
        atomic_dump(state_path, out_state)

    return {
        "initialized": initialized,
        "dayKey": day_key,
        "dayRolled": day_rolled,
        "supplies": supplies,
        "errors": errors,
        "usdtDayNet": net_u,
        "usdcDayNet": net_c,
        "combinedDayNet": net_total,
        "firedTiers": dict(fired_tiers),
        "triggered": triggered,
        "dailySent": daily_sent,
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
        f"✓ stable-watch [{res['dayKey']}] | ok={len(res['supplies'])}/{len(CHAIN_SPECS)} "
        f"| USDT={_fmt_usd(sum(v for k, v in res['supplies'].items() if k.endswith('_usdt')))} "
        f"({_fmt_usd(res['usdtDayNet'], signed=True)}) "
        f"| USDC={_fmt_usd(sum(v for k, v in res['supplies'].items() if k.endswith('_usdc')))} "
        f"({_fmt_usd(res['usdcDayNet'], signed=True)}) "
        f"| triggered={res['triggered']} daily={res['dailySent']} pushed={res['pushed']} saved={res['saved']}"
    )
    if res["errors"]:
        print("  RPC warnings:", res["errors"])
    return 0 if res["supplies"] else 1


if __name__ == "__main__":
    sys.exit(main())
