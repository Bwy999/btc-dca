#!/usr/bin/env python3
"""V27.2 脚本语法检查：把页面内每一段内联脚本与引用的本地外部 .js 交给 node --check。
一段脚本有语法错误，整段都不会运行（V27.2 开发中曾因此让「顶底区间」整段失效），其他测试不一定能发现。
用法：python3 tests/syntax_check.py source/index.html
"""
import re, subprocess, sys, tempfile, os
src = sys.argv[1] if len(sys.argv) > 1 else "source/index.html"
base_dir = os.path.dirname(os.path.abspath(src))
s = open(src, encoding="utf-8").read()
bad = 0; n = 0; n_ext = 0
for i, (attrs, js) in enumerate(re.findall(r"<script(\s[^>]*)?>(.*?)</script>", s, re.S)):
    if (attrs and ("src=" in attrs or "json" in attrs or "text/plain" in attrs)) or not js.strip(): continue
    n += 1
    with tempfile.NamedTemporaryFile("w", suffix=".js", delete=False, encoding="utf-8") as f: f.write(js); path = f.name
    r = subprocess.run(["node", "--check", path], capture_output=True, text=True); os.unlink(path)
    if r.returncode:
        bad += 1; line = s[:s.find(js)].count("\n") + 1
        print("✗ 第 %d 段脚本（源文件约第 %d 行）语法错误：\n%s" % (i + 1, line, r.stderr.strip().splitlines()[-1] if r.stderr.strip() else r.stderr))

ext_refs = (
    re.findall(r'<script[^>]+src=["\']([^"\']+)["\']', s, re.I)
    + re.findall(r'(?:LWC_SRC|EXT_SRC|SEED_CYCLE_SRC|I18N_SRC|VHE_WORKER_SRC|VHE_ENGINE_SRC)=["\']([^"\']+)["\']', s)
)
seen_ext = set()
for ref in ext_refs:
    if re.match(r"^(?:https?:)?//", ref, re.I): continue
    clean = ref.split("?", 1)[0].split("#", 1)[0]
    if clean.startswith("./"): clean = clean[2:]
    if not clean.endswith(".js"): continue
    fp = os.path.normpath(os.path.join(base_dir, clean))
    if fp in seen_ext or not os.path.isfile(fp): continue
    seen_ext.add(fp)
    n_ext += 1
    r = subprocess.run(["node", "--check", fp], capture_output=True, text=True)
    if r.returncode:
        bad += 1
        print("✗ 外部脚本 %s 语法错误：\n%s" % (clean, r.stderr.strip().splitlines()[-1] if r.stderr.strip() else r.stderr))

if bad: sys.exit(1)
if n_ext:
    print("全部通过：%d 段内联脚本、%d 个外部脚本语法正确" % (n, n_ext))
else:
    print("全部通过：%d 段内联脚本语法正确" % n)
