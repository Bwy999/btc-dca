#!/usr/bin/env python3
"""统一手机推送模块（仅使用 Python 标准库，零外部依赖）。

按环境变量自动启用已配置的通道（可同时配置多个，未配置的静默跳过）：
  1. Bark（iPhone 首推）: BARK_KEY（完整 URL 如 https://api.day.app/xxx 或纯 Key）
  2. ntfy（iPhone / Android 通用）: NTFY_URL（如 https://ntfy.sh/你的私密频道），可选 NTFY_TOKEN
  3. Telegram Bot: TG_BOT_TOKEN + TG_CHAT_ID
  4. 通用 Webhook（飞书 / 企微 / 钉钉 / Discord / PushPlus / Server酱）: PUSH_WEBHOOK_URL

手动测试：
  BARK_KEY=xxx python3 tools/notify.py --test
"""
import json
import os
import sys
import time
import urllib.parse
import urllib.request

UA = "sats-garden-notify/1.0"
DEFAULT_SITE = "https://9992100.xyz/btc/"


def _post(url, data, headers, timeout=20):
    last = None
    for attempt in range(2):
        try:
            req = urllib.request.Request(url, data=data, method="POST", headers={"User-Agent": UA, **headers})
            with urllib.request.urlopen(req, timeout=timeout) as r:
                return r.status, r.read().decode("utf-8", "replace")
        except Exception as e:
            last = e
            if attempt == 0:
                time.sleep(2)
    raise last


def build_bark_request(key, title, body, group="BTC", url=None, level="active", sound=None):
    key = key.strip()
    base = key if key.startswith(("http://", "https://")) else f"https://api.day.app/{key}"
    payload = {"title": title, "body": body, "group": group}
    if url:
        payload["url"] = url
    if level in ("active", "timeSensitive", "passive", "critical"):
        payload["level"] = level
    if sound:
        payload["sound"] = sound
    return base.rstrip("/"), json.dumps(payload, ensure_ascii=False).encode("utf-8"), {
        "Content-Type": "application/json; charset=utf-8"
    }


def _clean_header_value(val):
    return str(val).replace("\r", "").replace("\n", "").strip()


def _sanitize_click_url(raw_url):
    u = _clean_header_value(raw_url)
    if not u:
        return ""
    parts = urllib.parse.urlsplit(u)
    scheme = urllib.parse.quote(parts.scheme, safe="+-.")
    netloc = parts.netloc
    if not netloc.isascii():
        userinfo, sep, hostport = netloc.rpartition("@")
        host, colon, port = hostport.partition(":")
        try:
            ascii_host = host.encode("idna").decode("ascii")
        except Exception:
            ascii_host = urllib.parse.quote(host, safe="")
        if sep:
            ascii_user = urllib.parse.quote(userinfo, safe=":!$&'()*+,;=-._~%")
            netloc = f"{ascii_user}@{ascii_host}{colon}{port}"
        else:
            netloc = f"{ascii_host}{colon}{port}"
    safe_path = "/:@!$&'()*+,;=-._~%[]"
    safe_qf = "/?:@!$&'()*+,;=-._~%[]"
    path = urllib.parse.quote(parts.path, safe=safe_path)
    query = urllib.parse.quote(parts.query, safe=safe_qf)
    fragment = urllib.parse.quote(parts.fragment, safe=safe_qf)
    return urllib.parse.urlunsplit((scheme, netloc, path, query, fragment))


def build_ntfy_request(ntfy_url, title, body, url=None, level="active", token=None):
    ntfy_url = _clean_header_value(ntfy_url)
    if not ntfy_url.startswith(("http://", "https://")):
        ntfy_url = f"https://ntfy.sh/{ntfy_url.lstrip('/')}"
    priority = "4" if level in ("timeSensitive", "critical") else "3"
    # Use JSON publish API at server root when possible, or plain POST with UTF-8 body + RFC-safe headers.
    headers = {
        "Content-Type": "text/plain; charset=utf-8",
        "Priority": priority,
        "Tags": "coin,chart_with_upwards_trend",
    }
    if url:
        clean_click = _sanitize_click_url(url)
        if clean_click:
            headers["Click"] = clean_click
    if token:
        clean_tok = _clean_header_value(token)
        if not clean_tok.isascii():
            clean_tok = urllib.parse.quote(clean_tok, safe="!#$%&'*+-.^_`|~:")
        if clean_tok:
            headers["Authorization"] = f"Bearer {clean_tok}"
    text = f"{title}\n{body}" + (f"\n{url}" if url else "")
    return ntfy_url, text.encode("utf-8"), headers


def build_telegram_request(bot_token, chat_id, title, body, url=None):
    api_url = f"https://api.telegram.org/bot{bot_token.strip()}/sendMessage"
    lines = [f"*{title}*", body]
    if url:
        lines.append(url)
    payload = {
        "chat_id": str(chat_id).strip(),
        "text": "\n".join(lines),
        "disable_web_page_preview": True,
    }
    return api_url, json.dumps(payload, ensure_ascii=False).encode("utf-8"), {
        "Content-Type": "application/json; charset=utf-8"
    }


def build_webhook_request(webhook_url, title, body, url=None, group="BTC"):
    u = webhook_url.strip()
    low = u.lower()
    full_text = f"【{title}】\n{body}" + (f"\n{url}" if url else "")
    if "open.feishu.cn" in low or "open.larksuite.com" in low:
        payload = {"msg_type": "text", "content": {"text": full_text}}
    elif "qyapi.weixin.qq.com" in low or "oapi.dingtalk.com" in low:
        payload = {"msgtype": "text", "text": {"content": full_text}}
    elif "discord.com/api/webhooks" in low or "discordapp.com/api/webhooks" in low:
        payload = {"content": f"**{title}**\n{body}" + (f"\n{url}" if url else "")}
    elif "sctapi.ftqq.com" in low:
        form = urllib.parse.urlencode({"title": title, "desp": body + (f"\n\n{url}" if url else "")}).encode("utf-8")
        return u, form, {"Content-Type": "application/x-www-form-urlencoded; charset=utf-8"}
    elif "pushplus.plus" in low:
        payload = {"title": title, "content": body + (f"\n{url}" if url else ""), "template": "txt"}
    else:
        payload = {"title": title, "body": body, "group": group, "url": url or "", "text": full_text}
    return u, json.dumps(payload, ensure_ascii=False).encode("utf-8"), {
        "Content-Type": "application/json; charset=utf-8"
    }


def configured_channels(env=None):
    e = os.environ if env is None else env
    ch = []
    if (e.get("BARK_KEY") or "").strip():
        ch.append("bark")
    if (e.get("NTFY_URL") or "").strip():
        ch.append("ntfy")
    if (e.get("TG_BOT_TOKEN") or "").strip() and (e.get("TG_CHAT_ID") or "").strip():
        ch.append("telegram")
    if (e.get("PUSH_WEBHOOK_URL") or "").strip():
        ch.append("webhook")
    return ch


def send(title, body, *, group="BTC", url=None, level="active", sound=None, env=None, poster=None):
    e = os.environ if env is None else env
    do_post = _post if poster is None else poster
    target_url = url if url is not None else ((e.get("SITE_URL") or "").strip() or DEFAULT_SITE)
    channels = configured_channels(e)
    result = {"configured": channels, "sent": [], "failed": []}
    if not channels:
        print(f"  未配置任何推送通道（BARK_KEY / NTFY_URL / TG_BOT_TOKEN+TG_CHAT_ID / PUSH_WEBHOOK_URL），跳过推送：{title}")
        return result

    jobs = []
    if "bark" in channels:
        jobs.append(("bark", build_bark_request(e["BARK_KEY"], title, body, group=group, url=target_url, level=level, sound=sound)))
    if "ntfy" in channels:
        jobs.append(("ntfy", build_ntfy_request(e["NTFY_URL"], title, body, url=target_url, level=level, token=e.get("NTFY_TOKEN"))))
    if "telegram" in channels:
        jobs.append(("telegram", build_telegram_request(e["TG_BOT_TOKEN"], e["TG_CHAT_ID"], title, body, url=target_url)))
    if "webhook" in channels:
        jobs.append(("webhook", build_webhook_request(e["PUSH_WEBHOOK_URL"], title, body, url=target_url, group=group)))

    for name, (req_url, data, headers) in jobs:
        try:
            do_post(req_url, data, headers)
            result["sent"].append(name)
            print(f"  ✓ [{name}] 已推送：{title}")
        except Exception as ex:
            result["failed"].append((name, str(ex)))
            print(f"  ✗ [{name}] 推送失败：{ex}")
    return result


def send_ok(title, body, **kw):
    return bool(send(title, body, **kw)["sent"])


if __name__ == "__main__":
    if "--test" in sys.argv:
        title = "Sats Garden 推送连通测试"
        body = "如果你在手机上看到这条通知，说明稳定币异动与站点告警推送已配置成功。"
        r = send(title, body, group="BTC", level="active")
        print("Result:", r)
        sys.exit(0 if r["sent"] else 1)
    print(__doc__)
