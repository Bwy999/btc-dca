#!/usr/bin/env python3
"""离线单元测试：验证统一手机推送模块 tools/notify.py 与稳定币异动推送引擎 tools/precompute_market.py。

零网络请求、零真实密钥，验证：
  1. Bark / ntfy / Telegram / 飞书 / 企微 / 钉钉 / Discord / Server酱 / 通用 Webhook 载荷格式；
  2. 多通道并存、未配置时静默跳过、单通道失败不影响其余通道；
  3. 12 小时异动、CoinGecko 限流时 DefiLlama 24h/7d 兜底触发、严重脱锚高优先级预警；
  4. 冷却去重（alert-state.json）、每日摘要（一天一次）与 PUSH_TEST 一键测试。
"""
import json
import os
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "tools"))

import notify  # noqa: E402
import precompute_market as pm  # noqa: E402

passed = 0


def check(name, cond, detail=""):
    global passed
    if not cond:
        raise AssertionError(f"FAIL: {name}" + (f" ({detail})" if detail else ""))
    passed += 1


def make_stable_data(d1_u=0.0, d1_c=0.0, d7_u=0.0, d7_c=0.0):
    # 35 days of history ending 2026-12-16
    days = [f"2026-11-{i:02d}" for i in range(12, 31)] + [f"2026-12-{i:02d}" for i in range(1, 17)]
    n = len(days)
    base_u = 140e9
    base_c = 60e9
    u = [base_u] * n
    c = [base_c] * n
    # Apply 7d delta starting 6 days ago, and 24h delta on last day
    for i in range(n - 7, n):
        u[i] = base_u + d7_u
        c[i] = base_c + d7_c
    u[-1] = u[-2] + d1_u
    c[-1] = c[-2] + d1_c
    a = [u[i] + c[i] + 20e9 for i in range(n)]
    return {"v": 1, "days": days, "u": u, "c": c, "a": a, "p": [50000] * n}


# 1. Payload builders
u_b, d_b, h_b = notify.build_bark_request("myKey123", "标题", "正文", group="BTC", url="https://9992100.xyz/btc/#stableX", level="timeSensitive")
check("Bark pure key URL", u_b == "https://api.day.app/myKey123")
jb = json.loads(d_b.decode("utf-8"))
check("Bark JSON payload", jb["title"] == "标题" and jb["level"] == "timeSensitive" and jb["url"].endswith("#stableX"))

u_b2, _, _ = notify.build_bark_request("https://bark.example.com/abc/", "T", "B")
check("Bark custom self-hosted URL", u_b2 == "https://bark.example.com/abc")

u_n, d_n, h_n = notify.build_ntfy_request("my_secret_topic", "标题", "正文", url="https://9992100.xyz/btc/", level="timeSensitive", token="tk_1")
check("ntfy topic auto-prefix", u_n == "https://ntfy.sh/my_secret_topic")
check("ntfy priority & auth headers", h_n["Priority"] == "4" and h_n["Authorization"] == "Bearer tk_1" and "标题" in d_n.decode("utf-8"))

u_tg, d_tg, _ = notify.build_telegram_request("123:ABC", "999888", "T", "B", url="https://9992100.xyz/btc/")
check("Telegram API URL & chat_id", u_tg == "https://api.telegram.org/bot123:ABC/sendMessage" and json.loads(d_tg)["chat_id"] == "999888")

for label, wh_url, key in (
    ("Feishu", "https://open.feishu.cn/open-apis/bot/v2/hook/abc", "msg_type"),
    ("WeCom", "https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=x", "msgtype"),
    ("DingTalk", "https://oapi.dingtalk.com/robot/send?access_token=x", "msgtype"),
    ("Discord", "https://discord.com/api/webhooks/1/2", "content"),
    ("PushPlus", "https://www.pushplus.plus/send?token=x", "template"),
    ("Generic", "https://hooks.example.com/notify", "title"),
):
    _, dw, _ = notify.build_webhook_request(wh_url, "T", "B")
    check(f"Webhook {label} payload", key in json.loads(dw.decode("utf-8")))

_, ds, hs = notify.build_webhook_request("https://sctapi.ftqq.com/SCT123.send", "T", "B")
check("ServerChan form-urlencoded", "x-www-form-urlencoded" in hs["Content-Type"] and b"title=T" in ds)

# 2. Multi-channel dispatch & fault isolation
calls = []
def fake_post(url, data, headers):
    calls.append(url)
    if "telegram" in url:
        raise RuntimeError("simulated tg timeout")
    return 200, "ok"

r_empty = notify.send("T", "B", env={}, poster=fake_post)
check("Zero channels configured -> silent skip", r_empty["configured"] == [] and r_empty["sent"] == [])

r_multi = notify.send(
    "T", "B",
    env={"BARK_KEY": "k1", "NTFY_URL": "https://ntfy.sh/t1", "TG_BOT_TOKEN": "1:a", "TG_CHAT_ID": "2"},
    poster=fake_post,
)
check("Multi-channel partial failure isolated", set(r_multi["sent"]) == {"bark", "ntfy"} and len(r_multi["failed"]) == 1)

# 3. Stablecoin alert: CoinGecko 429 fallback -> DefiLlama 24h & 7d trigger + cooldown
with tempfile.TemporaryDirectory() as td:
    sent = []
    def mock_send(title, body, **kw):
        sent.append((title, body, kw))
        return True
    def cg_429(url):
        raise RuntimeError("HTTP 429 Too Many Requests")

    sd = make_stable_data(d1_u=1.2e9, d1_c=0.3e9, d7_u=2.5e9, d7_c=1.0e9)
    t0 = 1_797_500_000.0
    p1 = pm.stable_alert(td, sd, now=t0, fetcher=cg_429, sender=mock_send)
    check("DefiLlama 24h+7d triggers even when CoinGecko 429s", "flow" in p1 and len(sent) == 1)
    check("Body contains 24h & 7d flow details", "日净流入" in sent[0][1] and "近7日累计增发" in sent[0][1] and "+$1.50B" in sent[0][1])

    # Cooldown: 2 hours later -> should NOT re-push
    sent.clear()
    p2 = pm.stable_alert(td, sd, now=t0 + 2 * 3600, fetcher=cg_429, sender=mock_send)
    check("Cooldown deduplicates repeated alert within window", p2 == [] and len(sent) == 0)

    # 4. Depeg alert -> timeSensitive priority
    def cg_depeg(url):
        if "tether" in url:
            return {"prices": [[(t0 - 3600) * 1000, 0.999], [t0 * 1000, 0.981]], "market_caps": [[(t0 - 3600) * 1000, 140e9], [t0 * 1000, 140e9]]}
        return {"prices": [[(t0 - 3600) * 1000, 1.0], [t0 * 1000, 1.0]], "market_caps": [[(t0 - 3600) * 1000, 60e9], [t0 * 1000, 60e9]]}

    sent.clear()
    p3 = pm.stable_alert(td, make_stable_data(), now=t0 + 3600, fetcher=cg_depeg, sender=mock_send)
    check("Depeg triggers urgent timeSensitive alert", "depeg" in p3 and sent[0][0] == "稳定币脱锚预警" and sent[0][2]["level"] == "timeSensitive")

    # 5. Daily digest once per UTC day + PUSH_TEST
    os.environ["PUSH_STABLE_DAILY"] = "1"
    os.environ["PUSH_TEST"] = "1"
    try:
        sent.clear()
        p4 = pm.stable_alert(td, sd, now=t0 + 3600, fetcher=cg_429, sender=mock_send)
        check("Daily digest + PUSH_TEST both fire", "daily" in p4 and "test" in p4 and len(sent) == 2)
        sent.clear()
        os.environ["PUSH_TEST"] = "0"
        p5 = pm.stable_alert(td, sd, now=t0 + 7200, fetcher=cg_429, sender=mock_send)
        check("Daily digest deduplicates within same UTC day", "daily" not in p5 and len(sent) == 0)
    finally:
        os.environ.pop("PUSH_STABLE_DAILY", None)
        os.environ.pop("PUSH_TEST", None)

# 6. On-chain real-time daily tiered watcher + daily report tests (tools/watch_stable_mint.py)
import watch_stable_mint as wm  # noqa: E402
from datetime import datetime, timedelta, timezone  # noqa: E402

CST = timezone(timedelta(hours=8))

def cst_ts(y, m, d, h, mi=0):
    return datetime(y, m, d, h, mi, tzinfo=CST).timestamp()

# 6-rpc. Verify USDT Treasury subtraction (ETH & TRON) + atomic failure safety + SOL transparency parsing
eth_spec = next(s for s in wm.CHAIN_SPECS if s["key"] == "eth_usdt")
tron_spec = next(s for s in wm.CHAIN_SPECS if s["key"] == "tron_usdt")
sol_usdt_spec = next(s for s in wm.CHAIN_SPECS if s["key"] == "sol_usdt")

def mock_eth_rpc(url, payload):
    data = payload["params"][0]["data"]
    if data == "0x18160ddd":
        return {"result": hex(int(80_000_000_000 * 1e6))}
    return {"result": hex(int(2_500_000_000 * 1e6))}

check("ETH USDT subtracts Treasury balance", abs(wm.fetch_chain_supply(eth_spec, requester=mock_eth_rpc) - 77.5e9) < 1)

def mock_eth_treasury_fail(url, payload):
    if payload["params"][0]["data"] == "0x18160ddd":
        return {"result": hex(int(80_000_000_000 * 1e6))}
    raise RuntimeError("treasury rpc timeout")

eth_failed = False
try:
    wm.fetch_chain_supply(eth_spec, requester=mock_eth_treasury_fail)
except Exception:
    eth_failed = True
check("ETH USDT fails atomically if Treasury balanceOf fails", eth_failed)

def mock_tron_rpc(url, payload):
    if payload["function_selector"] == "totalSupply()":
        return {"constant_result": [hex(int(91_000_000_000 * 1e6))[2:].rjust(64, "0")]}
    return {"constant_result": [hex(int(2_000_000_000 * 1e6))[2:].rjust(64, "0")]}

check("TRON USDT subtracts Treasury balance", abs(wm.fetch_chain_supply(tron_spec, requester=mock_tron_rpc) - 89.0e9) < 1)

def mock_tether_trans(url, payload):
    return {"data": {"usdt": {"totaltokens_sol": 3.84e9, "reserve_balance_sol": 1.88e9}}}

check("SOL USDT reads net circulating from Tether transparency", abs(wm.fetch_chain_supply(sol_usdt_spec, requester=mock_tether_trans) - 1.96e9) < 1)

with tempfile.TemporaryDirectory() as td:
    sp = os.path.join(td, "mint-watch-state.json")
    with open(os.path.join(td, "stablecoins.json"), "w", encoding="utf-8") as f:
        json.dump(make_stable_data(d1_u=2e8, d1_c=1e8, d7_u=1.2e9, d7_c=0.6e9), f)

    alerts = []
    def mock_mint_send(title, body, **kw):
        alerts.append((title, body, kw))
        return True

    base_sup = {
        "eth_usdt": 77.6e9, "tron_usdt": 89.0e9, "sol_usdt": 1.96e9,
        "eth_usdc": 46e9, "sol_usdc": 8e9, "base_usdc": 4e9, "arb_usdc": 2e9,
    }

    # 6a. Cold start at 09:00 CST initializes today's baseline without alert or daily report
    r0 = wm.evaluate_and_alert(sp, supplies=dict(base_sup), now=cst_ts(2026, 12, 18, 9, 0), sender=mock_mint_send)
    check("Watch cold start initializes without alert", not r0["initialized"] and r0["triggered"] == [] and not r0["dailySent"] and r0["saved"] and len(alerts) == 0)

    # 6b. Temporary Solana RPC outage + recovery -> zero false alert
    outage_sup = {k: v for k, v in base_sup.items() if k != "sol_usdc"}
    r_out = wm.evaluate_and_alert(sp, supplies=outage_sup, errors={"sol_usdc": "timeout"}, now=cst_ts(2026, 12, 18, 9, 15), sender=mock_mint_send)
    r_rec = wm.evaluate_and_alert(sp, supplies=dict(base_sup), now=cst_ts(2026, 12, 18, 9, 30), sender=mock_mint_send)
    check("Watch RPC outage + recovery causes zero false alert", r_out["triggered"] == [] and r_rec["triggered"] == [] and len(alerts) == 0)

    # 6c. Cross-chain swap (Tether TRON -$1B -> ETH +$1B) + subsequent TRON RPC outage -> zero false alert
    swap_sup = dict(base_sup); swap_sup["tron_usdt"] -= 1e9; swap_sup["eth_usdt"] += 1e9
    r_sw = wm.evaluate_and_alert(sp, supplies=swap_sup, now=cst_ts(2026, 12, 18, 9, 45), sender=mock_mint_send)
    swap_outage = {k: v for k, v in swap_sup.items() if k != "tron_usdt"}
    r_sw_out = wm.evaluate_and_alert(sp, supplies=swap_outage, errors={"tron_usdt": "timeout"}, now=cst_ts(2026, 12, 18, 10, 0), sender=mock_mint_send)
    check("Watch cross-chain swap + subsequent RPC outage causes zero false alert", r_sw["triggered"] == [] and r_sw_out["triggered"] == [] and len(alerts) == 0)

    # 6d. Cumulative mint hits 1亿 ($120M via USDT +$60M & USDC +$60M) -> fires 1 亿 tier once
    s_100 = dict(swap_sup); s_100["eth_usdt"] += 60e6; s_100["sol_usdc"] += 60e6
    r_100 = wm.evaluate_and_alert(sp, supplies=s_100, now=cst_ts(2026, 12, 18, 10, 15), sender=mock_mint_send)
    check("Watch cumulative +$120M crosses 1亿 tier", r_100["triggered"] == ["USDT+USDC:up:100M"] and len(alerts) == 1 and "超 1 亿" in alerts[0][0] and "增发" in alerts[0][0] and alerts[0][2]["level"] == "timeSensitive")

    # 6e. Further +$80M (total +$200M, still < 5亿) does NOT repeat 1亿 alert
    alerts.clear()
    s_200 = dict(s_100); s_200["eth_usdt"] += 80e6
    r_200 = wm.evaluate_and_alert(sp, supplies=s_200, now=cst_ts(2026, 12, 18, 11, 0), sender=mock_mint_send)
    check("Watch +$200M stays quiet between 1亿 and 5亿", r_200["triggered"] == [] and len(alerts) == 0)

    # 6f. Cumulative mint reaches 5亿 (+$520M total) -> fires 5 亿 tier
    s_500 = dict(s_200); s_500["tron_usdt"] += 320e6
    r_500 = wm.evaluate_and_alert(sp, supplies=s_500, now=cst_ts(2026, 12, 18, 13, 0), sender=mock_mint_send)
    check("Watch cumulative +$520M crosses 5亿 tier", r_500["triggered"] == ["USDT+USDC:up:500M"] and len(alerts) == 1 and "超 5 亿" in alerts[0][0])

    # 6g. Cumulative mint reaches 10亿 (+$1.05B total) -> fires 10 亿 tier
    alerts.clear()
    s_1000 = dict(s_500); s_1000["eth_usdt"] += 530e6
    r_1000 = wm.evaluate_and_alert(sp, supplies=s_1000, now=cst_ts(2026, 12, 18, 15, 0), sender=mock_mint_send)
    check("Watch cumulative +$1.05B crosses 10亿 tier", r_1000["triggered"] == ["USDT+USDC:up:1000M"] and len(alerts) == 1 and "超 10 亿" in alerts[0][0])

    # 6h. Opposite direction same day: USDC reverses to -$150M net -> fires USDC 减少超 1 亿
    alerts.clear()
    s_rev = dict(s_1000); s_rev["sol_usdc"] -= 210e6
    r_rev = wm.evaluate_and_alert(sp, supplies=s_rev, now=cst_ts(2026, 12, 18, 16, 0), sender=mock_mint_send)
    check("Watch USDC -$150M fires decrease 1亿 tier independently", r_rev["triggered"] == ["USDC:down:100M"] and len(alerts) == 1 and "USDC 今日累计减少超 1 亿" in alerts[0][0])

    # 6i. Daily summary: before 20:00 CST stays quiet; at 20:05 CST pushes once; at 20:20 CST does NOT repeat
    alerts.clear()
    r_pre = wm.evaluate_and_alert(sp, supplies=dict(s_rev), now=cst_ts(2026, 12, 18, 19, 45), sender=mock_mint_send)
    check("Watch daily report waits until 20:00 CST", not r_pre["dailySent"] and len(alerts) == 0)
    r_d1 = wm.evaluate_and_alert(sp, supplies=dict(s_rev), now=cst_ts(2026, 12, 18, 20, 5), sender=mock_mint_send)
    check("Watch daily report fires at 20:05 CST with 7d ref", r_d1["dailySent"] and "daily" in r_d1["pushed"] and len(alerts) == 1 and "稳定币日报 · 2026-12-18" in alerts[0][0] and "近7日参考" in alerts[0][1])
    alerts.clear()
    r_d2 = wm.evaluate_and_alert(sp, supplies=dict(s_rev), now=cst_ts(2026, 12, 18, 20, 20), sender=mock_mint_send)
    check("Watch daily report deduplicates within same Beijing day", not r_d2["dailySent"] and len(alerts) == 0)

    # 6j. Midnight rollover after already-sent daily report does NOT duplicate report
    alerts.clear()
    r_mid = wm.evaluate_and_alert(sp, supplies=dict(s_rev), now=cst_ts(2026, 12, 19, 0, 5), sender=mock_mint_send)
    check("Watch midnight rollover resets without duplicate report", r_mid["dayRolled"] and r_mid["dayKey"] == "2026-12-19" and not r_mid["dailySent"] and len(alerts) == 0)

    # 6k. Single-jump -$1.05B USDT (e.g. Treasury redemption!) skips 1亿/5亿 and fires 10亿 directly
    s_jump = dict(s_rev); s_jump["tron_usdt"] -= 1.05e9
    r_jump = wm.evaluate_and_alert(sp, supplies=s_jump, now=cst_ts(2026, 12, 19, 10, 0), sender=mock_mint_send)
    check("Watch single-jump -$1.05B USDT fires 10亿 decrease alert", r_jump["triggered"] == ["USDT:down:1000M"] and len(alerts) == 1 and "USDT 今日累计减少超 10 亿" in alerts[0][0])

    # 6l. Midnight rollover catch-up: if GitHub Actions skipped 20:00-23:59 CST on 12-19, 12-20 01:30 CST sends catch-up final report for 12-19!
    alerts.clear()
    r_cu = wm.evaluate_and_alert(sp, supplies=dict(s_jump), now=cst_ts(2026, 12, 20, 1, 30), sender=mock_mint_send)
    check("Watch sends catch-up final daily report when evening cron was skipped", r_cu["dayRolled"] and r_cu["dailySent"] and "daily_catchup" in r_cu["pushed"] and len(alerts) == 1 and "稳定币日报 · 2026-12-19（终盘" in alerts[0][0])

    # 6m. Legacy v3 state file (totalSupply mode) upgrades cleanly to v4 (circulating mode) without false drop alert
    sp_v3 = os.path.join(td, "v3-state.json")
    with open(sp_v3, "w", encoding="utf-8") as f:
        json.dump({"v": 3, "dayKey": "2026-12-19", "savedAt": cst_ts(2026, 12, 19, 9, 0), "dayBaselines": {"eth_usdt": 80.28e9, "tron_usdt": 91.20e9}}, f)
    alerts.clear()
    r_upg = wm.evaluate_and_alert(sp_v3, supplies=dict(base_sup), now=cst_ts(2026, 12, 19, 14, 0), sender=mock_mint_send)
    check("Watch upgrades v3 totalSupply state to v4 circulating without false alert", not r_upg["initialized"] and r_upg["triggered"] == [] and r_upg["saved"] and len(alerts) == 0)

print(f"PASS stable_alert_test.py: {passed} assertions passed")
