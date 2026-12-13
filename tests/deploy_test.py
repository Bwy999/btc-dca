#!/usr/bin/env python3
"""部署检查的测试（V26.4.5）

用法：python3 tests/deploy_test.py [合并源码 index.html 的路径，默认 source/index.html]
从合并源码构建到临时目录，确认 tools/check_deploy.py：
  · 对完整的构建通过；
  · 资源缺失、文件内容被改、构建号不一致、重复 id 时失败。
"""
import os
import re
import shutil
import subprocess
import sys
import tempfile

repo = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
tools = os.path.join(repo, "tools")
arg = sys.argv[1] if len(sys.argv) > 1 else os.path.join(repo, "source", "index.html")
src_index = os.path.abspath(os.path.join(arg, "index.html") if os.path.isdir(arg) else arg)
ok_count, bad = 0, []


def build(dst):
    subprocess.run([sys.executable, os.path.join(tools, "build.py"), "split", src_index, dst], check=True, capture_output=True)
    for f in ("ahr999.html", "old-coins.html", "dca.html", "apple-touch-icon.png", "btc-logo.png", "manifest.webmanifest"):
        for base in (os.path.dirname(src_index), repo):
            if os.path.exists(os.path.join(base, f)):
                shutil.copy(os.path.join(base, f), dst); break


def check(d):
    return subprocess.run([sys.executable, os.path.join(tools, "check_deploy.py"), d], capture_output=True, text=True).returncode


def expect(name, cond):
    global ok_count
    if cond:
        ok_count += 1
    else:
        bad.append(name)
        print("✗ " + name)


with tempfile.TemporaryDirectory() as tmp:
    good = os.path.join(tmp, "good")
    build(good)
    expect("完整构建通过检查", check(good) == 0)

    def variant(name, mutate):
        d = os.path.join(tmp, name)
        shutil.copytree(good, d)
        mutate(d)
        expect(name + " 时检查失败", check(d) != 0)

    def drop_asset(d):
        js = sorted(f for f in os.listdir(os.path.join(d, "assets")) if f.startswith("ext-"))[0]
        os.remove(os.path.join(d, "assets", js))

    def tamper(d):
        css = [f for f in os.listdir(os.path.join(d, "assets")) if f.endswith(".css")][0]
        with open(os.path.join(d, "assets", css), "a", encoding="utf-8") as f:
            f.write("/* changed */")

    def mismatch(d):
        p = os.path.join(d, "sw.js")
        s = open(p, encoding="utf-8").read()
        open(p, "w", encoding="utf-8").write(re.sub(r'const SW_BUILD = "[^"]+"', 'const SW_BUILD = "0.0.0-20000101"', s))

    def dup_id(d):
        p = os.path.join(d, "index.html")
        s = open(p, encoding="utf-8").read()
        open(p, "w", encoding="utf-8").write(s.replace("</body>", '<i id="ahrBig"></i></body>', 1))

    def drop_vhe_asset(d):
        js = sorted(f for f in os.listdir(os.path.join(d, "assets")) if f.startswith("vhe-engine."))[0]
        os.remove(os.path.join(d, "assets", js))

    def drop_vhe_worker(d):
        js = sorted(f for f in os.listdir(os.path.join(d, "assets")) if f.startswith("vhe-worker."))[0]
        os.remove(os.path.join(d, "assets", js))

    def vhe_mismatch(d):
        p = os.path.join(d, "vhe.html")
        s = open(p, encoding="utf-8").read()
        open(p, "w", encoding="utf-8").write(re.sub(r'<meta name="vhe-build" content="[^"]+"', '<meta name="vhe-build" content="0.0.0-20000101"', s))

    def vhe_dup_id(d):
        p = os.path.join(d, "vhe.html")
        s = open(p, encoding="utf-8").read()
        open(p, "w", encoding="utf-8").write(s.replace("</body>", '<i id="kpiGrid"></i></body>', 1))

    def drop_vhe_page(d):
        os.remove(os.path.join(d, "vhe.html"))

    variant("资源缺失", drop_asset)
    variant("VHE 资源缺失", drop_vhe_asset)
    variant("VHE Worker 资源缺失", drop_vhe_worker)
    variant("文件内容被改", tamper)
    variant("构建号不一致", mismatch)
    variant("VHE 构建号不一致", vhe_mismatch)
    variant("重复元素 id", dup_id)
    variant("VHE 重复元素 id", vhe_dup_id)
    variant("缺少 vhe.html", drop_vhe_page)

    # 验证 deploy_zip.prune_deprecated_files 自动删旧文件与安全保护
    sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "tools"))
    import deploy_zip
    td_repo = os.path.join(tmp, "dep_repo")
    td_new = os.path.join(tmp, "dep_new")
    os.makedirs(os.path.join(td_repo, "docs"), exist_ok=True)
    os.makedirs(os.path.join(td_repo, "data"), exist_ok=True)
    os.makedirs(os.path.join(td_new, "docs"), exist_ok=True)
    deprecated_all = (
        "docs/V28-plan.md",
        "docs/VHE_TEST_REPORT.md",
        "docs/VHE.md",
        "升级说明.txt",
        "文案规范.md",
        "桌面版改造说明.md",
    )
    for fn in (*deprecated_all, "docs/keep.md", "data/keep.json", "README.md"):
        open(os.path.join(td_repo, fn), "w", encoding="utf-8").write("x")
    # 场景1：新包不含废弃文件 -> 精准删除废弃文件，保留其他 docs、data 与根目录保留文件
    removed = deploy_zip.prune_deprecated_files(new_root=td_new, repo_dir=td_repo)
    if (
        set(removed) == set(deprecated_all)
        and all(not os.path.exists(os.path.join(td_repo, fn)) for fn in deprecated_all)
        and os.path.exists(os.path.join(td_repo, "docs/keep.md"))
        and os.path.exists(os.path.join(td_repo, "data/keep.json"))
        and os.path.exists(os.path.join(td_repo, "README.md"))
    ):
        ok_count += 1
    else:
        bad.append(f"废弃文件自动清理异常：{removed}")
    # 场景2：若新包主动重新包含该文件 -> 不得误删
    for keep_fn in ("docs/V28-plan.md", "升级说明.txt"):
        open(os.path.join(td_repo, keep_fn), "w", encoding="utf-8").write("old")
        open(os.path.join(td_new, keep_fn), "w", encoding="utf-8").write("new")
    removed2 = deploy_zip.prune_deprecated_files(new_root=td_new, repo_dir=td_repo)
    if not removed2 and all(os.path.exists(os.path.join(td_repo, fn)) for fn in ("docs/V28-plan.md", "升级说明.txt")):
        ok_count += 1
    else:
        bad.append(f"新包包含的同名文件被误删：{removed2}")

print(f"{'未通过' if bad else '全部通过'}：通过 {ok_count} 项，未通过 {len(bad)} 项")
sys.exit(1 if bad else 0)
