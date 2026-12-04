#!/usr/bin/env python3
"""Executable policy linter replacing unstructured prose rules in docs/VHE.md and 文案规范.md.

Enforces:
1. VHE Ledger Isolation (from docs/VHE.md §1.3): VHE scripts must never write/delete btc_dca_ledger_v1 or btc_exec_v7.
2. Version Sync (from README.md / build process): README.md badge, sw.js, and index.html build IDs must match.
3. Unified Refresh Button Placement (from V28.4.16 UI standard): .fold-refresh-btn must be a direct child of <details class="module-fold">.
4. Copywriting Lint (from 文案规范.md §C/D): checks visible <button>/<summary> labels for banned verbs/terms.
"""
import os, re, sys

ROOT = sys.argv[1] if len(sys.argv) > 1 else "."
errors = []
warnings = []

# --- Rule 1: VHE Ledger Isolation ---
FORBIDDEN_VHE_WRITE = re.compile(
    r'(?:setItem|removeItem)\s*\(\s*["\'](?:btc_dca_ledger_v1|btc_exec_v7)["\']'
)
for rel in ("source/vhe-engine.js", "source/vhe-ui.js", "source/vhe-worker.js"):
    p = os.path.join(ROOT, rel)
    if os.path.isfile(p):
        txt = open(p, encoding="utf-8").read()
        m = FORBIDDEN_VHE_WRITE.search(txt)
        if m:
            errors.append(f"[VHE隔离违规] {rel} 禁止写入真实账本键: {m.group(0)}")

# --- Rule 2: Version Sync across index.html, source/index.html, sw.js, README.md ---
def extract_ver(rel, pat):
    p = os.path.join(ROOT, rel)
    if not os.path.isfile(p):
        return None
    m = re.search(pat, open(p, encoding="utf-8").read())
    return m.group(1) if m else None

v_idx = extract_ver("index.html", r'name="btc-dca-build"\s+content="(\d+\.\d+(?:\.\d+)?)')
v_src = extract_ver("source/index.html", r'name="btc-dca-build"\s+content="(\d+\.\d+(?:\.\d+)?)')
v_sw = extract_ver("sw.js", r'SW_BUILD\s*=\s*"(\d+\.\d+(?:\.\d+)?)')
v_readme = extract_ver("README.md", r'V(\d+\.\d+(?:\.\d+)?)')
vers = {"index.html": v_idx, "source/index.html": v_src, "sw.js": v_sw, "README.md": v_readme}
uniq = {v for v in vers.values() if v}
if len(uniq) != 1:
    errors.append(f"[版本号不同步] {vers}")

# --- Rule 3: Unified Refresh Button Placement ---
src_html_p = os.path.join(ROOT, "source/index.html")
if os.path.isfile(src_html_p):
    html = open(src_html_p, encoding="utf-8").read()
    # Every fold-refresh-btn must immediately follow </summary>
    for m in re.finditer(r'<button[^>]*fold-refresh-btn[^>]*>', html):
        before = html[max(0, m.start()-40):m.start()]
        if "</summary>" not in before:
            errors.append(f"[按钮位置违规] fold-refresh-btn 未紧跟在 </summary> 后: {m.group(0)[:80]}")
    if re.search(r'class="(?:ws-btn|rs-btn)"[^>]*>\s*(?:更新|Update)', html):
        errors.append("[按钮位置违规] 存在位于底部的 ws-btn/rs-btn 更新按钮（必须统一放至右上角）")  # bottom_ws_refresh
    if 'id="ctRefreshBtn"' in html:
        errors.append("[按钮重复] 顶底评分仍存在底部重复按钮 #ctRefreshBtn")

    # --- Rule 4: Copywriting Lint (文案规范.md §C/D) on visible buttons & summaries ---
    body_start = html.find("<body")
    body_end = html.find("<script>", body_start)
    ui_html = html[body_start:body_end] if body_start >= 0 and body_end > body_start else ""
    BANNED = [
        ("单击", "点按"),
        ("轻触", "点按"),
        ("重新获取", "更新"),
        ("当前参考价", "现价"),
        ("分布日", "数据日"),
        ("数据日期", "数据日"),
    ]
    for tag in ("button", "summary"):
        for m in re.finditer(rf'<{tag}\b[^>]*>(.*?)</{tag}>', ui_html, re.S):
            text = re.sub(r'<[^>]+>', '', m.group(1)).strip()
            for bad, good in BANNED:
                if bad in text:
                    warnings.append(f"[文案规范] <{tag}> 含禁用词「{bad}」(应改为「{good}」): {text[:50]}")

    # 消融实验固化规则：Bitview / BRK 长期持有者分界为 150 天（155 天仅适用于注明 BGeometrics 来源）
    if re.search(r'Bitview[^。；\n]{0,20}155\s*天', ui_html, re.I):
        errors.append("[数据口径] source/index.html 将 Bitview 长期/短期分界写成了 155 天（应为 150 天）")

    # Check stale docs that contradict live 5-tab architecture
    v28_plan = os.path.join(ROOT, "docs/V28-plan.md")
    if os.path.isfile(v28_plan):
        warnings.append("[过时文档] docs/V28-plan.md（2026-11-11）仍宣称 5→4 分区与删除核心模块，与现网 5-Tab 架构冲突")

if errors:
    print("FAIL policy_lint:")
    for e in errors:
        print("  ❌", e)
    sys.exit(1)

print(f"PASS policy_lint: 0 项违规，{len(warnings)} 项提示（版本 {next(iter(uniq), '?')} 已全仓同步）")
for w in warnings:
    print("  ⚠️", w)
