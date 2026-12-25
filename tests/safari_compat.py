#!/usr/bin/env python3
"""V27.1 Safari 兼容性检查：静态扫描源文件，找出目标 iOS 版本不支持、且没有写备用方案的脚本接口与样式功能。

用法：python3 tests/safari_compat.py source/index.html [--ios 17.0]
脚本接口：用到的地方前面 200 个字符内要有存在性判断（"X" in window / typeof X / X&&、?.），否则判为失败。
样式功能：不支持的功能只会被浏览器忽略，不会报错，列出来提示，不判失败；关键样式需同时写兼容写法。
"""
import os, re, sys

JS = {  # 名称: (正则, 最低 Safari)
    "requestIdleCallback": (r"\brequestIdleCallback\(", 99), "structuredClone": (r"\bstructuredClone\(", 15.4),
    "Object.groupBy": (r"\bObject\.groupBy\(", 17.4), "Map.groupBy": (r"\bMap\.groupBy\(", 17.4), "Promise.withResolvers": (r"Promise\.withResolvers", 17.4),
    "Array.fromAsync": (r"Array\.fromAsync", 16.4), "toSorted/toReversed/toSpliced/with": (r"\.(toSorted|toReversed|toSpliced)\(", 16.0),
    "URL.canParse": (r"URL\.canParse", 17.0), "AbortSignal.any": (r"AbortSignal\.any", 17.4), "AbortSignal.timeout": (r"AbortSignal\.timeout", 16.0),
    "Iterator helpers": (r"\.values\(\)\.(map|filter|take|drop)\(|Iterator\.from", 18.4), "Set methods": (r"\.(union|intersection|symmetricDifference|isSubsetOf)\(", 17.0),
    "scheduler.postTask": (r"\bscheduler\.postTask", 99), "crypto.randomUUID": (r"crypto\.randomUUID\(", 15.4), "navigator.share": (r"navigator\.share\(", 12.2),
}
CSS = {"field-sizing": 99, "interpolate-size": 99, "scrollbar-gutter": 99, "anchor-name": 26.0, "position-anchor": 26.0, "@starting-style": 17.5,
       "light-dark(": 17.5, "@scope": 17.4, "text-wrap:": 17.4, "::details-content": 18.4, "content-visibility": 18.0, "@container": 16.0,
       "color-mix(": 16.2, ":has(": 15.4, "dvh": 15.4, "lvh": 15.4, "svh": 15.4, "@property": 16.4}

def main():
    pos = [a for a in sys.argv[1:] if not a.startswith("--") and (sys.argv.index(a) == 0 or sys.argv[sys.argv.index(a) - 1] != "--ios")]
    src = pos[0] if pos else "source/index.html"
    ios = float(sys.argv[sys.argv.index("--ios") + 1]) if "--ios" in sys.argv else 17.0
    base_dir = os.path.dirname(os.path.abspath(src))
    s = open(src, encoding="utf-8").read()

    css_parts = re.findall(r"<style[^>]*>(.*?)</style>", s, re.S)
    css_refs = []
    for tag in re.findall(r"<link\b[^>]*>", s, re.I):
        rel_m = re.search(r'\brel=["\']([^"\']+)["\']', tag, re.I)
        href_m = re.search(r'\bhref=["\']([^"\']+)["\']', tag, re.I)
        if rel_m and href_m and "stylesheet" in rel_m.group(1).lower().split():
            css_refs.append(href_m.group(1))
    seen_css = set()
    for ref in css_refs:
        if re.match(r"^(?:https?:)?//", ref, re.I): continue
        clean = ref.split("?", 1)[0].split("#", 1)[0]
        if clean.startswith("./"): clean = clean[2:]
        fp = os.path.normpath(os.path.join(base_dir, clean))
        if fp not in seen_css and os.path.isfile(fp):
            seen_css.add(fp)
            css_parts.append(open(fp, encoding="utf-8").read())
    css = "\n".join(css_parts)

    inline_js = "\n".join(b for a, b in re.findall(r"<script(\s[^>]*)?>(.*?)</script>", s, re.S) if not (a and "src=" in a))
    js_chunks = [(src, inline_js)]
    js_refs = (
        re.findall(r'<script[^>]+src=["\']([^"\']+)["\']', s, re.I)
        + re.findall(r'(?:LWC_SRC|EXT_SRC|SEED_CYCLE_SRC|I18N_SRC|VHE_WORKER_SRC|VHE_ENGINE_SRC)=["\']([^"\']+)["\']', s)
    )
    seen_js = set()
    for ref in js_refs:
        if re.match(r"^(?:https?:)?//", ref, re.I): continue
        clean = ref.split("?", 1)[0].split("#", 1)[0]
        if clean.startswith("./"): clean = clean[2:]
        if not clean.endswith(".js"): continue
        fp = os.path.normpath(os.path.join(base_dir, clean))
        if fp not in seen_js and os.path.isfile(fp):
            seen_js.add(fp)
            js_chunks.append((clean, open(fp, encoding="utf-8").read()))

    bad = []
    for name, (rx, need) in JS.items():
        if need <= ios: continue
        word = re.escape(name.split(".")[-1].split("/")[0].split(" ")[0])
        guard_rx = re.compile(r'(["\']' + word + r'["\']\s*in\b|typeof\s+[\w.]*' + word + r'|' + word + r'\s*&&|\?\.)')
        for label, js in js_chunks:
            for m in re.finditer(rx, js):
                before = js[max(0, m.start() - 200):m.start()]
                if guard_rx.search(before): continue
                bad.append("%s [%s]（需要 Safari %s）：…%s…" % (name, label, need, js[max(0, m.start() - 60):m.start() + 40].replace("\n", " ")))
    warn = ["%s ×%d（需要 Safari %s）" % (k, css.count(k), v) for k, v in CSS.items() if v > ios and css.count(k)]
    print("目标 iOS %.1f" % ios)
    if warn: print("样式提示（不支持时只会被忽略）：" + "；".join(warn))
    if bad:
        print("✗ 没有备用方案的脚本接口："); [print("   " + x) for x in bad]; sys.exit(1)
    print("全部通过：没有目标版本不支持且缺少备用方案的脚本接口")

if __name__ == "__main__":
    main()
