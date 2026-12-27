#!/usr/bin/env python3
"""V27.4：线上自动巡检——用真实浏览器（Chromium，iPhone 尺寸）打开正式网站，把五个分区都走一遍。

检查：页面是否空白、价格是否出来、有没有脚本错误、有没有 NaN / undefined 之类的乱码、
哪些模块显示「暂不可用」、哪些数据源失败（网络缓存层的统计），并记录打开速度。
发现问题：仓库开 Issue（同标题已开着就追加评论），本次任务以失败结束（GitHub 会发邮件）。
每个分区的截图作为附件保存 7 天，便于对照。
用法：python3 tools/patrol.py [网址] [截图目录]
"""
import asyncio
import json
import os
import sys
import time
import urllib.request

SITE = (sys.argv[1] if len(sys.argv) > 1 and sys.argv[1].strip() else "") or os.environ.get("SITE_URL") or "https://9992100.xyz/btc/"
SHOTS = sys.argv[2] if len(sys.argv) > 2 else "patrol-shots"
TABS = [("now", "行情"), ("value", "分析"), ("chain", "链上"), ("dca", "定投"), ("mine", "我的")]
IGNORE_ERR = ("runtime.sendMessage", "Extension context", "ResizeObserver loop")

# Read the displayed input directly. The dated closing price is a placeholder,
# not a current quote. Do not enable unsafe-eval or bypass the site's CSP.
PRICE_PROBE = r"""() => {
 const field = document.getElementById("bp");
 if (!field) return "missing";
 const style = getComputedStyle(field);
 if (!field.getClientRects().length || style.visibility !== "visible" || Number(style.opacity) === 0)
   return "hidden";
 const amount = text => Number(String(text || "").replace(/[,\s]/g, ""));
 const close = document.getElementById("closeStamp");
 if (!field.value && close && !close.hidden && amount(field.placeholder) > 0) return "close";
 const value = amount(field.value);
 if (!Number.isFinite(value) || value <= 0) return "empty";
 const state = typeof S === "object" ? S : null;
 if (state && state.manualPrice) return "manual";
 const target = Number(state ? state.price : field.dataset.rv);
 if (!Number.isFinite(target) || target <= 0) return "no_state";
 return Math.round(target) === value ? "shown" : "pending";
}"""

PRICE_STATES = {
    "close": "仅有历史收盘价", "empty": "价格框为空或数值无效",
    "missing": "找不到首页价格框", "hidden": "首页价格框不可见",
    "manual": "仅有手动试算价", "no_state": "报价状态未就绪",
    "pending": "显示值与报价还未同步",
}


async def check_price(page, started, timeout=45.0, interval=0.25):
    """Keep the 45 s budget after DOM readiness. Time-to-display includes navigation."""
    deadline = time.monotonic() + timeout
    state = None
    while (remaining := deadline - time.monotonic()) > 0:
        try:
            state = await asyncio.wait_for(page.evaluate(PRICE_PROBE), timeout=remaining)
            if state == "shown":
                return {"priceSec": round(time.monotonic() - started, 1), "priceStatus": state}
            if state not in PRICE_STATES:
                raise ValueError("Unexpected price probe result")
        except Exception as exc:
            # Save details in the run artifact, never post a browser traceback to an Issue.
            return {"priceSec": None, "priceStatus": "error",
                    "priceError": (type(exc).__name__ + ": " + str(exc))[:320]}
        await asyncio.sleep(min(interval, max(0, deadline - time.monotonic())))
    return {"priceSec": None, "priceStatus": state, "priceTimeoutSec": timeout}


def price_problem(rep):
    if rep.get("priceSec") is not None:
        return ""
    state = rep.get("priceStatus")
    if state == "error":
        return "价格巡检执行出错，无法判断报价是否显示。详见 report.json 的 priceError"
    if state not in PRICE_STATES:
        return "未记录价格检测结果，无法确认价格是否超时"
    return f"{rep['priceTimeoutSec']:g} 秒内未检测到首页现价（{PRICE_STATES[state]}）"


SCAN = r"""()=>{
 const vis=e=>{const r=e.getBoundingClientRect();if(r.width<2||r.height<2)return false;const c=getComputedStyle(e);return c.visibility!=='hidden'&&c.display!=='none'};
 const title=e=>{const s=e.closest('section,details,article');const h=s&&s.querySelector('.sec-title,summary b,h2,h3');return h?h.textContent.trim().slice(0,20):'?'};
 const bad=[],stale=[],junk=[];
 document.querySelectorAll('.fresh-badge').forEach(b=>{if(!vis(b))return;const t=b.textContent.trim();if(/暂不可用|Unavailable/.test(t))bad.push(title(b));else if(/滞后|Stale/.test(t))stale.push(title(b)+' '+t)});
 const w=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);let n;while(n=w.nextNode()){const t=n.nodeValue;if(/\b(NaN|undefined|Infinity)\b|\[object /.test(t)&&n.parentElement&&vis(n.parentElement)&&!n.parentElement.closest('script,style,#sgDiag'))junk.push(title(n.parentElement)+': '+t.trim().slice(0,40))}
 const secs=[...document.querySelectorAll('section.sec, .today-verdict, .aurum-hero')].filter(vis).length;
 return {bad:[...new Set(bad)],stale:[...new Set(stale)],junk:[...new Set(junk)].slice(0,10),sections:secs,textLen:document.body.innerText.length}}"""


async def run():
    from playwright.async_api import async_playwright
    os.makedirs(SHOTS, exist_ok=True)
    rep = {"site": SITE, "at": time.strftime("%Y-%m-%d %H:%M UTC", time.gmtime()), "errors": [], "tabs": {}}
    async with async_playwright() as p:
        b = await p.chromium.launch()
        ctx = await b.new_context(viewport={"width": 393, "height": 852}, device_scale_factor=2, is_mobile=True, has_touch=True, locale="zh-CN",
                                  user_agent="Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.7 Mobile/15E148 Safari/604.1")
        pg = await ctx.new_page()
        pg.on("pageerror", lambda e: rep["errors"].append(str(e)[:200]) if not any(x in str(e) for x in IGNORE_ERR) else None)
        started = time.monotonic()
        await pg.goto(SITE + ("&" if "?" in SITE else "?") + "patrol=" + str(int(time.time())), wait_until="domcontentloaded", timeout=60000)
        rep.update(await check_price(pg, started))
        rep["build"] = await pg.evaluate("()=>{const m=document.querySelector('meta[name=btc-dca-build]');return m?m.content:''}")
        rep["dclMs"] = await pg.evaluate("()=>{const n=performance.getEntriesByType('navigation')[0];return n?Math.round(n.domContentLoadedEventEnd):null}")
        for key, name in TABS:
            await pg.evaluate("(t)=>{setTab(t);document.querySelectorAll('details.module-fold').forEach(x=>{if(x.offsetParent)x.open=true})}", key)
            h = await pg.evaluate("document.documentElement.scrollHeight")
            y = 0
            while y < h:
                await pg.evaluate("(y)=>window.scrollTo({top:y,behavior:'instant'})", y)
                await pg.wait_for_timeout(250)
                y += 700
                h = await pg.evaluate("document.documentElement.scrollHeight")
            await pg.wait_for_timeout(12000)
            rep["tabs"][name] = await pg.evaluate(SCAN)
            await pg.evaluate("()=>window.scrollTo(0,0)")
            await pg.screenshot(path=os.path.join(SHOTS, f"{key}.png"), full_page=True)
        rep["dataFail"] = await pg.evaluate("()=>{const n=window.__sgNet&&window.__sgNet.stat;if(!n)return {};const f=n.fail||{},w=n.why||{},o={};Object.keys(f).forEach(h=>o[h]=f[h]+(w[h]?' ('+w[h]+')':''));return o}")
        await b.close()
    return rep


def judge(rep):
    problems = []
    problem = price_problem(rep)
    if problem:
        problems.append(problem)
    if rep["errors"]:
        problems.append("脚本错误：\n" + "\n".join(f"  - `{e}`" for e in rep["errors"][:8]))
    for name, t in rep["tabs"].items():
        if t["textLen"] < 300 or t["sections"] < 1:
            problems.append(f"「{name}」分区几乎是空白的")
        if t["junk"]:
            problems.append(f"「{name}」出现乱码：" + "；".join(t["junk"]))
        if len(t["bad"]) >= 2:
            problems.append(f"「{name}」有 {len(t['bad'])} 个模块暂不可用：" + "、".join(t["bad"]))
    return problems


def report_md(rep, problems):
    price = f"{rep['priceSec']} 秒" if rep.get("priceSec") is not None else (
        "检测异常" if rep.get("priceStatus") == "error" else PRICE_STATES.get(rep.get("priceStatus"), "结果未知"))
    lines = [f"**网址**：<{rep['site']}>  ",
             f"**构建号**：`{rep.get('build')}`　**时间**：{rep['at']}  ",
             f"**首页现价**：{price}　**DOMContentLoaded**：{rep.get('dclMs')} ms"]
    for name, t in rep["tabs"].items():
        extra = []
        if t["bad"]: extra.append("暂不可用：" + "、".join(t["bad"]))
        if t["stale"]: extra.append("滞后：" + "、".join(t["stale"][:6]))
        lines.append(f"- {name}：{t['sections']} 个模块" + ("；" + "；".join(extra) if extra else "，全部正常"))
    if rep.get("dataFail"):
        lines.append("**数据源失败**：" + "，".join(f"{h} ×{v}" for h, v in rep["dataFail"].items()))
    lines.append("\n**结论**：" + ("发现问题：\n" + "\n".join("- " + p for p in problems) if problems else "全部正常 ✅"))
    return "\n".join(lines)


def open_issue(text):
    repo, token = os.environ.get("GITHUB_REPOSITORY"), os.environ.get("GITHUB_TOKEN")
    if not (repo and token):
        return
    title = "网站巡检发现问题"
    hdr = {"Authorization": f"Bearer {token}", "Accept": "application/vnd.github+json", "Content-Type": "application/json"}
    def http(url, method="GET", data=None):
        req = urllib.request.Request(url, data=data, method=method, headers=hdr)
        with urllib.request.urlopen(req, timeout=30) as r:
            return json.loads(r.read().decode() or "null")
    try:
        issues = [x for x in (http(f"https://api.github.com/repos/{repo}/issues?state=open&per_page=50") or []) if isinstance(x, dict) and "pull_request" not in x]
        num = next((x["number"] for x in issues if x.get("title") == title), None)
        body = text + "\n\n（自动巡检。打开 Actions 里这次「Site patrol」可以下载各分区截图；把这个 Issue 截图发给 Claude。）"
        if num:
            http(f"https://api.github.com/repos/{repo}/issues/{num}/comments", "POST", json.dumps({"body": body}).encode())
        else:
            http(f"https://api.github.com/repos/{repo}/issues", "POST", json.dumps({"title": title, "body": body}).encode())
    except Exception as e:
        print("开 Issue 失败：", e)


def check_precomputed(site_url):
    """检查线上同源预计算 JSON 是否可读且在 48 小时内更新。"""
    base = site_url.rstrip("/")
    stale = []
    now = time.time()
    for rel in ("data/v28/core.json", "data/stablecoins.json"):
        try:
            req = urllib.request.Request(f"{base}/{rel}", headers={"User-Agent": "sats-garden-patrol/1.0"})
            with urllib.request.urlopen(req, timeout=20) as r:
                j = json.loads(r.read().decode("utf-8"))
            gen = j.get("generated")
            if gen:
                from datetime import datetime, timezone
                dt = datetime.strptime(gen, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)
                age_h = (now - dt.timestamp()) / 3600
                if age_h > 48:
                    stale.append(f"{rel} 已过期 {age_h:.0f}h")
        except Exception as e:
            stale.append(f"{rel} 不可读（{str(e)[:40]}）")
    return stale


def push_alert(problems):
    try:
        here = os.path.dirname(os.path.abspath(__file__))
        if here not in sys.path:
            sys.path.insert(0, here)
        import notify
        summary = "；".join(p.splitlines()[0] for p in problems[:4])
        notify.send("Sats Garden 巡检告警", summary, group="BTC-Ops", url=SITE, level="timeSensitive")
    except Exception as e:
        print("巡检推送失败：", e)


def main():
    rep = asyncio.run(run())
    rep["precomputedWarn"] = check_precomputed(SITE)
    problems = judge(rep)
    if len(rep["precomputedWarn"]) >= 2:
        problems.append("同源预计算数据异常：" + "；".join(rep["precomputedWarn"]))
    md = report_md(rep, problems)
    if rep["precomputedWarn"]:
        md += "\n**同源预计算检查**：" + "；".join(rep["precomputedWarn"])
    print(md)
    with open(os.path.join(SHOTS, "report.json"), "w", encoding="utf-8") as f:
        json.dump(rep, f, ensure_ascii=False, indent=1)
    s = os.environ.get("GITHUB_STEP_SUMMARY")
    if s:
        with open(s, "a", encoding="utf-8") as f:
            f.write("## 网站巡检\n\n" + md + "\n")
    if problems:
        open_issue(md)
        push_alert(problems)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
