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

# 6. On-chain real-time mint watcher tests (tools/watch_stable_mint.py)
import watch_stable_mint as wm  # noqa: E402

with tempfile.TemporaryDirectory() as td:
    sp = os.path.join(td, "mint-watch-state.json")
    alerts = []
    def mock_mint_send(title, body, **kw):
        alerts.append((title, body, kw))
        return True

    base_sup = {
        "eth_usdt": 80e9, "tron_usdt": 91e9,
        "eth_usdc": 46e9, "sol_usdc": 8e9, "base_usdc": 4e9, "arb_usdc": 2e9,
    }
    t0 = 1_797_600_000.0

    # 6a. Cold start initializes baselines without false alert
    r0 = wm.evaluate_and_alert(sp, supplies=dict(base_sup), now=t0, threshold=500e6, sender=mock_mint_send)
    check("MintWatch cold start initializes without alert", not r0["initialized"] and r0["triggered"] == [] and r0["saved"] and len(alerts) == 0)

    # 6b. Temporary Solana RPC outage -> NO baseline drop and NO false alert upon recovery
    outage_sup = {k: v for k, v in base_sup.items() if k != "sol_usdc"}
    r_out = wm.evaluate_and_alert(sp, supplies=outage_sup, errors={"sol_usdc": "timeout"}, now=t0 + 900, threshold=500e6, sender=mock_mint_send)
    r_rec = wm.evaluate_and_alert(sp, supplies=dict(base_sup), now=t0 + 1800, threshold=500e6, sender=mock_mint_send)
    check("MintWatch RPC outage + recovery causes zero false alert", r_out["triggered"] == [] and r_rec["triggered"] == [] and len(alerts) == 0)

    # 6c. Split multi-chain mint: SOL USDC +$250M then ETH USDC +$250M -> cumulative $500M fires immediately
    s1 = dict(base_sup); s1["sol_usdc"] += 250e6
    r1 = wm.evaluate_and_alert(sp, supplies=s1, now=t0 + 2700, threshold=500e6, sender=mock_mint_send)
    check("MintWatch +$250M below $500M threshold stays quiet", r1["triggered"] == [] and len(alerts) == 0)
    s2 = dict(s1); s2["eth_usdc"] += 250e6
    r2 = wm.evaluate_and_alert(sp, supplies=s2, now=t0 + 3600, threshold=500e6, sender=mock_mint_send)
    check("MintWatch split SOL+$250M + ETH+$250M triggers USDC alert", r2["triggered"] == ["USDC"] and len(alerts) == 1 and alerts[0][2]["level"] == "timeSensitive" and "SOL USDC" in alerts[0][1] and "ETH USDC" in alerts[0][1])

    # 6d. Next run at same supply does NOT re-alert (high-water baseline advanced)
    alerts.clear()
    r3 = wm.evaluate_and_alert(sp, supplies=dict(s2), now=t0 + 4500, threshold=500e6, sender=mock_mint_send)
    check("MintWatch advances baseline after alert (no repeat spam)", r3["triggered"] == [] and len(alerts) == 0)

    # 6e. Combined USDT + USDC mint ($300M TRON USDT + $200M BASE USDC = $500M) triggers COMBINED alert
    s3 = dict(s2); s3["tron_usdt"] += 300e6; s3["base_usdc"] += 200e6
    r4 = wm.evaluate_and_alert(sp, supplies=s3, now=t0 + 5400, threshold=500e6, sender=mock_mint_send)
    check("MintWatch combined USDT+USDC $500M triggers COMBINED alert", r4["triggered"] == ["COMBINED"] and len(alerts) == 1 and "USDT+USDC" in alerts[0][0])

    # 6f. Redemption lowers baseline -> subsequent $500M mint from lower base still fires
    alerts.clear()
    s4 = dict(s3); s4["eth_usdt"] -= 600e6
    wm.evaluate_and_alert(sp, supplies=s4, now=t0 + 6300, threshold=500e6, sender=mock_mint_send)
    s5 = dict(s4); s5["eth_usdt"] += 500e6
    r5 = wm.evaluate_and_alert(sp, supplies=s5, now=t0 + 7200, threshold=500e6, sender=mock_mint_send)
    check("MintWatch redemption lowers baseline so next $500M mint fires", r5["triggered"] == ["USDT"] and len(alerts) == 1)

print(f"PASS stable_alert_test.py: {passed} assertions passed")
