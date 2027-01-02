#!/usr/bin/env python3
"""BTC Intelligence 构建工具（V26）

用法
  python3 tools/build.py split  源文件.html  输出目录
      把单文件网页拆成：index.html + assets/（样式、图表库、种子数据、脚本，文件名带内容哈希）
      并把资源清单写入 sw.js。内容不变的文件哈希不变，浏览器无需重新下载。
  python3 tools/build.py join   输出目录  合并后的单文件.html
      把拆分后的网站合并回单文件，便于整体修改。

只使用 Python 标准库。
"""
import hashlib, os, re, sys, shutil

def h(data): return hashlib.sha256(data.encode('utf-8')).hexdigest()[:10]

def minify_css(css):
    """V27.4：保守压缩样式——去注释；空白合并成一个空格；去掉 { } ; , 两侧的空白和 } 前多余的分号。
    不碰冒号两侧（「a :hover」与「a:hover」含义不同）、不碰 calc() 里的 + -。引号里的内容原样保留。"""
    out, i, n = [], 0, len(css)
    buf = []
    def flush():
        t = "".join(buf); buf.clear()
        t = re.sub(r"\s+", " ", t)
        t = re.sub(r"\s*([{};,])\s*", r"\1", t)
        t = t.replace(";}", "}")
        out.append(t)
    while i < n:
        c = css[i]
        if css.startswith("/*", i):
            j = css.find("*/", i + 2); i = n if j < 0 else j + 2; continue
        if c in "\"'":
            flush(); j = i + 1
            while j < n and css[j] != c:
                j += 2 if css[j] == "\\" else 1
            out.append(css[i:j + 1]); i = j + 1; continue
        buf.append(c); i += 1
    flush()
    return "".join(out).strip() + "\n"


_JS_REGEX_KW = frozenset({
    "return", "throw", "case", "delete", "void", "typeof",
    "instanceof", "in", "of", "new", "yield", "await", "else", "do",
})
_JS_STMT_PAREN_KW = frozenset({"if", "while", "for", "with", "for_await"})


def minify_js(code):
    """确定性纯标准库 JS 压缩：字符级状态机剥离单行/多行注释、折叠空行与行首行尾水平空白，
    原样保留字符串、模板字面量（含 ${...} 嵌套）、正则字面量（含 [...] 字符类）以及
    /*CYCLE_SEED*/ / /*EXT_SEP*/ 构建锚点，100% 保证 ASI 语法安全、多机哈希一致与 join 可逆。"""
    out = []
    n = len(code)
    i = 0
    if code.startswith("#!"):
        nl = code.find("\n")
        if nl < 0:
            return code + "\n"
        out.append(code[:nl + 1])
        i = nl + 1

    line_has_content = False
    pending_ws = False
    regex_allowed = True
    prev_word = ""
    prev_was_dot = False
    paren_stack = []
    tpl_brace_stack = []

    def consume_template_chunk(start):
        nonlocal line_has_content, regex_allowed, prev_word, prev_was_dot
        j = start
        while j < n:
            ch = code[j]
            if ch == "\\":
                j += 3 if (j + 2 < n and code[j + 1] == "\r" and code[j + 2] == "\n") else 2
            elif ch == "`":
                j += 1
                out.append(code[start:j])
                line_has_content = True
                regex_allowed = False
                prev_word = ""
                prev_was_dot = False
                return j
            elif ch == "$" and j + 1 < n and code[j + 1] == "{":
                j += 2
                out.append(code[start:j])
                line_has_content = True
                tpl_brace_stack.append(0)
                regex_allowed = True
                prev_word = ""
                prev_was_dot = False
                return j
            else:
                j += 1
        out.append(code[start:n])
        line_has_content = True
        return n

    while i < n:
        c = code[i]
        if c == "\n" or c == "\r":
            if c == "\r" and i + 1 < n and code[i + 1] == "\n":
                i += 2
            else:
                i += 1
            pending_ws = False
            if line_has_content:
                out.append("\n")
                line_has_content = False
            continue

        if c in (" ", "\t", "\f", "\v"):
            if line_has_content:
                pending_ws = True
            i += 1
            continue

        if c == "/" and i + 1 < n:
            nxt = code[i + 1]
            if nxt == "/":
                i += 2
                while i < n and code[i] not in ("\n", "\r"):
                    i += 1
                continue
            if nxt == "*":
                if code.startswith("/*CYCLE_SEED*/", i) or code.startswith("/*EXT_SEP*/", i):
                    marker = "/*CYCLE_SEED*/" if code.startswith("/*CYCLE_SEED*/", i) else "/*EXT_SEP*/"
                    if pending_ws:
                        out.append(" ")
                        pending_ws = False
                    out.append(marker)
                    line_has_content = True
                    i += len(marker)
                    continue
                end_c = code.find("*/", i + 2)
                body = code[i + 2 : n if end_c < 0 else end_c]
                i = n if end_c < 0 else end_c + 2
                if "\n" in body or "\r" in body:
                    pending_ws = False
                    if line_has_content:
                        out.append("\n")
                        line_has_content = False
                elif line_has_content:
                    pending_ws = True
                continue

        if c == "'" or c == '"':
            if pending_ws:
                out.append(" ")
                pending_ws = False
            j = i + 1
            while j < n:
                sc = code[j]
                if sc == "\\":
                    j += 3 if (j + 2 < n and code[j + 1] == "\r" and code[j + 2] == "\n") else 2
                elif sc == c:
                    j += 1
                    break
                else:
                    j += 1
            out.append(code[i:j])
            line_has_content = True
            regex_allowed = False
            prev_word = ""
            prev_was_dot = False
            i = j
            continue

        if c == "`":
            if pending_ws:
                out.append(" ")
                pending_ws = False
            out.append("`")
            line_has_content = True
            i = consume_template_chunk(i + 1)
            continue

        if c == "{":
            if tpl_brace_stack:
                tpl_brace_stack[-1] += 1
            if pending_ws:
                out.append(" ")
                pending_ws = False
            out.append("{")
            line_has_content = True
            regex_allowed = True
            prev_word = ""
            prev_was_dot = False
            i += 1
            continue

        if c == "}":
            if pending_ws:
                out.append(" ")
                pending_ws = False
            if tpl_brace_stack and tpl_brace_stack[-1] == 0:
                tpl_brace_stack.pop()
                out.append("}")
                line_has_content = True
                i = consume_template_chunk(i + 1)
            else:
                if tpl_brace_stack:
                    tpl_brace_stack[-1] -= 1
                out.append("}")
                line_has_content = True
                regex_allowed = True
                prev_word = ""
                prev_was_dot = False
                i += 1
            continue

        if c == "/":
            if pending_ws:
                out.append(" ")
                pending_ws = False
            if regex_allowed:
                j = i + 1
                in_cls = False
                while j < n:
                    rc = code[j]
                    if rc == "\\":
                        j += 2
                    elif rc in ("\n", "\r"):
                        break
                    elif rc == "[" and not in_cls:
                        in_cls = True
                        j += 1
                    elif rc == "]" and in_cls:
                        in_cls = False
                        j += 1
                    elif rc == "/" and not in_cls:
                        j += 1
                        while j < n and (code[j].isalnum() or code[j] in ("_", "$")):
                            j += 1
                        break
                    else:
                        j += 1
                out.append(code[i:j])
                line_has_content = True
                regex_allowed = False
                prev_word = ""
                prev_was_dot = False
                i = j
            else:
                if i + 1 < n and code[i + 1] == "=":
                    out.append("/=")
                    i += 2
                else:
                    out.append("/")
                    i += 1
                line_has_content = True
                regex_allowed = True
                prev_word = ""
                prev_was_dot = False
            continue

        if c.isdigit() or (c == "." and i + 1 < n and code[i + 1].isdigit()):
            if pending_ws:
                out.append(" ")
                pending_ws = False
            j = i + 1
            while j < n and (
                code[j].isalnum()
                or code[j] in (".", "_")
                or (code[j] in ("+", "-") and code[j - 1] in ("e", "E"))
            ):
                j += 1
            out.append(code[i:j])
            line_has_content = True
            regex_allowed = False
            prev_word = ""
            prev_was_dot = False
            i = j
            continue

        if c.isalpha() or c in ("_", "$") or ord(c) >= 0x80:
            if pending_ws:
                out.append(" ")
                pending_ws = False
            j = i + 1
            while j < n and (code[j].isalnum() or code[j] in ("_", "$") or ord(code[j]) >= 0x80):
                j += 1
            word = code[i:j]
            out.append(word)
            line_has_content = True
            if prev_was_dot:
                regex_allowed = False
                prev_word = ""
            else:
                regex_allowed = word in _JS_REGEX_KW
                prev_word = "for_await" if (prev_word == "for" and word == "await") else word
            prev_was_dot = False
            i = j
            continue

        if pending_ws:
            out.append(" ")
            pending_ws = False
        line_has_content = True

        if c == "(":
            paren_stack.append(prev_word in _JS_STMT_PAREN_KW)
            out.append("(")
            regex_allowed = True
            prev_word = ""
            prev_was_dot = False
            i += 1
        elif c == ")":
            is_stmt = paren_stack.pop() if paren_stack else False
            out.append(")")
            regex_allowed = is_stmt
            prev_word = ""
            prev_was_dot = False
            i += 1
        elif c == "[":
            out.append("[")
            regex_allowed = True
            prev_word = ""
            prev_was_dot = False
            i += 1
        elif c == "]":
            out.append("]")
            regex_allowed = False
            prev_word = ""
            prev_was_dot = False
            i += 1
        elif (c == "+" or c == "-") and i + 1 < n and code[i + 1] == c:
            out.append(c + c)
            regex_allowed = False
            prev_word = ""
            prev_was_dot = False
            i += 2
        elif c == ".":
            if code.startswith("...", i):
                out.append("...")
                regex_allowed = True
                prev_was_dot = False
                i += 3
            else:
                out.append(".")
                regex_allowed = False
                prev_was_dot = True
                i += 1
            prev_word = ""
        elif c == "?" and i + 1 < n and code[i + 1] == "." and not (i + 2 < n and code[i + 2].isdigit()):
            out.append("?.")
            regex_allowed = False
            prev_word = ""
            prev_was_dot = True
            i += 2
        else:
            out.append(c)
            regex_allowed = True
            prev_word = ""
            prev_was_dot = False
            i += 1

    res = "".join(out).strip("\n")
    return (res + "\n") if res else ""

def split(src, out):
    src_abs = os.path.abspath(src)
    src_dir = os.path.dirname(src_abs)
    repo_root = os.path.dirname(src_dir) if os.path.basename(src_dir) == 'source' else src_dir
    out_abs = os.path.abspath(out)
    s = open(src_abs, encoding='utf-8').read()
    os.makedirs(os.path.join(out, 'assets'), exist_ok=True)
    if out_abs != os.path.abspath(repo_root):
        for fn in ('apple-touch-icon.png', 'btc-logo.png', 'manifest.webmanifest', 'ahr999.html', 'old-coins.html', 'dca.html'):
            sp = os.path.join(repo_root, fn)
            if os.path.isfile(sp):
                shutil.copy2(sp, os.path.join(out, fn))
        seed = os.path.join(repo_root, 'snapshots', 'sth-density.json')
        if os.path.isfile(seed):
            os.makedirs(os.path.join(out, 'snapshots'), exist_ok=True)
            shutil.copy2(seed, os.path.join(out, 'snapshots', 'sth-density.json'))
    assets = []
    optional = []  # V26.4：按需下载、但需在版本切换时保留的资源（英文对照表）
    def emit(name, ext, data, precache=True):
        fn = f'assets/{name}.{h(data)}.{ext}'
        with open(os.path.join(out, fn), 'w', encoding='utf-8') as f: f.write(data)
        if precache: assets.append(fn)
        else: optional.append(fn)
        return fn
    # Keep the standalone ledger in sync with the canonical calculator in the main source.
    core_pattern = r'<script id="dcaLedgerCore">.*?</script>'
    core = re.search(core_pattern, s, re.S)
    ledger_page = os.path.join(out, 'dca.html') if os.path.isfile(os.path.join(out, 'dca.html')) else os.path.join(repo_root, 'dca.html')
    if core and os.path.isfile(ledger_page):
        with open(ledger_page, encoding='utf-8') as f:
            ledger_html = f.read()
        ledger_html, count = re.subn(core_pattern, lambda _: core.group(), ledger_html, flags=re.S)
        if count != 1:
            raise ValueError("Expected one shared calculator in dca.html")
        with open(os.path.join(out, 'dca.html'), 'w', encoding='utf-8') as f:
            f.write(ledger_html)
    # 1. 样式：<head> 内全部非 <noscript> 的 <style> 按顺序合并为一个文件
    head_end = s.index('</head>')
    noscript_spans = [nm.span() for nm in re.finditer(r'<noscript\b[^>]*>.*?</noscript>', s[:head_end], re.S | re.I)]
    styles = [
        m for m in re.finditer(r'<style[^>]*>(.*?)</style>\s*', s[:head_end], re.S)
        if not any(na <= m.start() < nb for na, nb in noscript_spans)
    ]
    if styles:
        css = '\n'.join(m.group(1).strip('\n') for m in styles) + '\n'
        css = minify_css(css)
        css_fn = emit('app', 'css', css)
        for i, m in enumerate(reversed(styles)):
            tag = f'<link rel="stylesheet" href="{css_fn}" data-inline="css" />\n' if i == len(styles) - 1 else ''
            s = s[:m.start()] + tag + s[m.end():]
    # 2. 图表库：原为延迟注入的 text/plain 块，改为普通脚本文件
    m = re.search(r'<script id="lwcVendor" type="text/plain">(.*?)</script>', s, re.S)
    vendor_fn = emit('lightweight-charts', 'js', m.group(1), precache=False) if m else None
    if m:
        lwc_loader = (
            f'<script data-inline="vendor">window.LWC_SRC="{vendor_fn}";'
            '(function(){var p=false;function load(){if(p||window.LightweightCharts)return;p=true;'
            'var sc=document.createElement("script");sc.src=window.LWC_SRC;sc.async=true;'
            'sc.onload=function(){window.__lwcErr=false;try{window.dispatchEvent(new Event("lwc:ready"));window.dispatchEvent(new Event("resize"))}catch(e){}};'
            'sc.onerror=function(){p=false;window.__lwcErr=true;try{sc.remove()}catch(e){}try{window.dispatchEvent(new Event("lwc:error"))}catch(e){}};'
            'document.head.appendChild(sc)}window.__loadLwc=load;'
            'function trig(){load()}["pointerdown","touchstart","keydown"].forEach(function(ev){window.addEventListener(ev,trig,{once:true,passive:true})});'
            'if(typeof requestIdleCallback==="function")requestIdleCallback(load,{timeout:1400});else setTimeout(load,1100);})();</script>'
        )
        s = s[:m.start()] + lwc_loader + s[m.end():]
    # 3. 主脚本与扩展脚本（<body> 内无属性的内联 <script>）
    body_start = s.index('<body')
    scripts = [m for m in re.finditer(r'<script>(.*?)</script>', s[body_start:], re.S)]
    pieces = []
    ext_codes = []
    ext_slot = None
    seed_fn = None
    i18n_fn = None
    for idx, m in enumerate(scripts):
        code = m.group(1)
        tags = ''
        if idx == 0:
            seed = re.search(r'\nconst CYCLE_SEED=\{.*?\};\n', code, re.S)
            if seed:
                seed_fn = emit('seed-cycle', 'js', seed.group(0).strip() + '\n', precache=False)
                code = code[:seed.start()] + '\n/*CYCLE_SEED*/\n' + code[seed.end():]  # 记下原位置，join 时放回
                tags += (
                    f'<script data-inline="seed">window.SEED_CYCLE_SRC="{seed_fn}";'
                    'window.__loadCycleSeed=function(){'
                    'if(typeof CYCLE_SEED!=="undefined")return Promise.resolve(CYCLE_SEED);'
                    'if(window.__seedCycleP)return window.__seedCycleP;'
                    'window.__seedCycleP=new Promise(function(res,rej){'
                    'var sc=document.createElement("script");sc.src=window.SEED_CYCLE_SRC;sc.async=true;'
                    'sc.onload=function(){window.dispatchEvent(new Event("sg:daily-history"));res(typeof CYCLE_SEED!=="undefined"?CYCLE_SEED:null)};'
                    'sc.onerror=function(){window.__seedCycleP=null;try{sc.remove()}catch(e){}rej(new Error("seed"))};'
                    'document.head.appendChild(sc)});return window.__seedCycleP};</script>\n'
                )
            tags += f'<script defer src="{emit("app", "js", minify_js(code))}" data-inline="app"></script>'
        elif code.lstrip().startswith('window.I18N_EN='):
            # V26.4 / V2.6.0：英文对照表只在英文模式下下载（<head> 内提前并行 preload，此处仅保留路径声明与 join 锚点）
            i18n_fn = emit("i18n-en", "js", code, precache=False)
            tags = f'<script data-inline="i18n">window.I18N_SRC="{i18n_fn}";</script>'
        elif 'window.BTCInsight={' in code:
            # 保持 BTCInsight 独立成文件，便于 tests/reliability_test.mjs 单独沙箱加载
            tags = f'<script defer src="{emit("insight", "js", minify_js(code))}" data-inline="ext"></script>'
        elif 'window.setSiteLang=' in code and 'window.i18nText=' in code:
            # V2.6.0：i18n 启动器独立成轻量 defer 脚本，首屏无需等待 800KB ext-bundle 即可完成英文翻译并解除 i18n-pending
            tags = f'<script defer src="{emit("i18n-boot", "js", minify_js(code), precache=True)}" data-inline="ext"></script>'
        else:
            # V27.12.3：合并其余扩展脚本为单个文件，减少移动端请求与 SW 预缓存开销
            ext_codes.append(code)
            ext_slot = len(pieces)
            tags = ''
        pieces.append((body_start + m.start(), body_start + m.end(), tags))
    if ext_codes and ext_slot is not None:
        ext_fn = emit("ext-bundle", "js", "\n;/*EXT_SEP*/\n".join(minify_js(c) for c in ext_codes), precache=False)
        a, b, _ = pieces[ext_slot]
        ext_loader = (
            f'<script data-inline="ext">window.EXT_SRC="{ext_fn}";'
            '(function(){var p=false;function load(){if(p)return;p=true;'
            'var sc=document.createElement("script");sc.src=window.EXT_SRC;sc.async=true;'
            'sc.onerror=function(){p=false;try{sc.remove()}catch(e){}if(!load.r){load.r=1;setTimeout(load,2500)}};document.body.appendChild(sc)}'
            'window.__loadExt=load;'
            'function arm(){'
            '["pointerdown","touchstart","keydown","hashchange"].forEach(function(ev){window.addEventListener(ev,load,{once:true,passive:true})});'
            'if(typeof requestIdleCallback==="function")requestIdleCallback(load,{timeout:600});else setTimeout(load,400);}'
            'if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",arm,{once:true});else arm();})();</script>'
        )
        pieces[ext_slot] = (a, b, ext_loader)
    for a, b, tags in reversed(pieces): s = s[:a] + tags + s[b:]
    # V28.4.1 / V2.6.0: Preload critical deferred app.js, and conditionally preload i18n-en.js in <head> when BTC_LANG==="en"
    preloads = []
    for a in assets:
        if a.startswith('assets/app.') and a.endswith('.js'):
            preloads.append(f'<link rel="preload" as="script" href="{a}" data-inline="preload" />')
    if i18n_fn:
        preloads.append(
            f'<script data-inline="i18n-preload">if(window.BTC_LANG==="en"){{var l=document.createElement("link");l.rel="preload";l.as="script";l.href="{i18n_fn}";document.head.appendChild(l)}}</script>'
        )
    if preloads:
        s = s.replace('</head>', '\n'.join(preloads) + '\n</head>', 1)
    with open(os.path.join(out, 'index.html'), 'w', encoding='utf-8') as f: f.write(s)
    # 3b. V28.2：独立页 VHE 波动增币（按需哈希资源放入 OPTIONAL_ASSETS，不增加首页冷启动体积，且不干扰 join）
    vhe_tpl = os.path.join(src_dir, 'vhe.html')
    vhe_css_p = os.path.join(src_dir, 'vhe.css')
    vhe_eng_p = os.path.join(src_dir, 'vhe-engine.js')
    vhe_ui_p = os.path.join(src_dir, 'vhe-ui.js')
    vhe_wrk_p = os.path.join(src_dir, 'vhe-worker.js')
    if all(os.path.exists(p) for p in (vhe_tpl, vhe_css_p, vhe_eng_p, vhe_ui_p)):
        vhe_css_fn = emit('vhe', 'css', minify_css(open(vhe_css_p, encoding='utf-8').read()), precache=False)
        vhe_eng_fn = emit('vhe-engine', 'js', minify_js(open(vhe_eng_p, encoding='utf-8').read()), precache=False)
        vhe_ui_fn = emit('vhe-ui', 'js', minify_js(open(vhe_ui_p, encoding='utf-8').read()), precache=False)
        vhe_wrk_fn = emit('vhe-worker', 'js', open(vhe_wrk_p, encoding='utf-8').read(), precache=False) if os.path.exists(vhe_wrk_p) else ''
        vh = open(vhe_tpl, encoding='utf-8').read()
        vh = vh.replace('__VHE_CSS__', './' + vhe_css_fn)
        vh = vh.replace('__SEED_CYCLE_JS__', './' + (seed_fn or ''))
        vh = vh.replace('__VHE_ENGINE_JS__', './' + vhe_eng_fn)
        vh = vh.replace('__VHE_UI_JS__', './' + vhe_ui_fn)
        if vhe_wrk_fn:
            vh = vh.replace('__VHE_WORKER_JS__', './' + vhe_wrk_fn)
        with open(os.path.join(out, 'vhe.html'), 'w', encoding='utf-8') as f: f.write(vh)
    # Keep the tribute page's optional historical fallback in sync with the same hashed file.
    tribute = os.path.join(out, 'ahr999.html')
    if seed_fn and os.path.isfile(tribute):
        page = open(tribute, encoding='utf-8').read()
        page = re.sub(r'assets/seed-cycle[.][0-9a-f]+[.]js',seed_fn,page)
        with open(tribute,'w',encoding='utf-8') as f: f.write(page)
    # 4. Service Worker：写入资源清单
    sw_src = os.path.join(src_dir, 'sw.js')
    if not os.path.exists(sw_src):  # 合并源码放在 source/ 时，使用仓库根目录的 sw.js
        sw_src = os.path.join(repo_root, 'sw.js')
    if not os.path.exists(sw_src):
        sw_src = os.path.join(out, 'sw.js')
    if not os.path.exists(sw_src):
        sw_src = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'sw.js')
    sw = open(sw_src, encoding='utf-8').read()
    lst = '[\n' + ''.join(f'  "./{a}",\n' for a in assets) + ']'
    sw = re.sub(r'/\*ASSETS\*/.*?/\*END\*/', '/*ASSETS*/' + lst + '/*END*/', sw, flags=re.S)
    olst = '[' + ', '.join(f'"./{a}"' for a in optional) + ']'
    sw = re.sub(r'/\*OPTIONAL\*/.*?/\*OEND\*/', '/*OPTIONAL*/' + olst + '/*OEND*/', sw, flags=re.S)
    with open(os.path.join(out, 'sw.js'), 'w', encoding='utf-8') as f: f.write(sw)
    # 5. 清理构建输出目录中旧哈希残留资源
    keep_assets = set(assets) | set(optional)
    assets_dir = os.path.join(out, 'assets')
    for fn in os.listdir(assets_dir):
        fp = os.path.join(assets_dir, fn)
        if os.path.isfile(fp) and re.match(r'^.+\.[0-9a-f]{10}\.(js|css)$', fn) and f'assets/{fn}' not in keep_assets:
            os.remove(fp)
    print('\n'.join(assets))

def join(dist, dst):
    s = open(os.path.join(dist, 'index.html'), encoding='utf-8').read()
    def read(fn): return open(os.path.join(dist, fn), encoding='utf-8').read()
    s = re.sub(r'<link rel="preload" as="script" href="[^"]+" data-inline="preload" />\n?', '', s)
    s = re.sub(r'<script[^>]*data-inline="i18n-preload"[^>]*>.*?</script>\n?', '', s, flags=re.S)
    s = re.sub(r'<link rel="stylesheet" href="([^"]+)" data-inline="css" />', lambda m: '<style>\n' + read(m.group(1)) + '</style>', s)
    s = re.sub(r'<script[^>]*data-inline="vendor"[^>]*>window\.LWC_SRC="([^"]+)".*?</script>', lambda m: '<script id="lwcVendor" type="text/plain">' + read(m.group(1)) + '</script>', s, flags=re.S)
    s = re.sub(r'<script src="([^"]+)" data-inline="vendor"></script>', lambda m: '<script id="lwcVendor" type="text/plain">' + read(m.group(1)) + '</script>', s)
    seed = re.search(r'<script[^>]*data-inline="seed"[^>]*>window\.SEED_CYCLE_SRC="([^"]+)".*?</script>\n?', s, re.S) or re.search(r'<script(?: defer)? src="([^"]+)" data-inline="seed"></script>\n', s)
    seed_code = read(seed.group(1)) if seed else ''
    if seed: s = s[:seed.start()] + s[seed.end():]
    def app(m):
        code = read(m.group(1))
        if '\n/*CYCLE_SEED*/\n' in code: return '<script>' + code.replace('\n/*CYCLE_SEED*/\n', '\n' + seed_code, 1) + '</script>'
        return '<script>\n' + seed_code + code + '</script>'
    s = re.sub(r'<script(?: defer)? src="([^"]+)" data-inline="app"></script>', app, s)
    # V26.4：英文对照表还原为内联脚本
    s = re.sub(r'<script[^>]*>window\.I18N_SRC="([^"]+)".*?</script>', lambda m: '<script>' + read(m.group(1)) + '</script>', s, flags=re.S)
    def join_ext(m):
        parts = read(m.group(1)).split('\n;/*EXT_SEP*/\n')
        return '\n'.join('<script>' + p + '</script>' for p in parts)
    s = re.sub(r'<script[^>]*data-inline="ext"[^>]*>window\.EXT_SRC="([^"]+)".*?</script>', join_ext, s, flags=re.S)
    s = re.sub(r'<script(?: defer)? src="([^"]+)" data-inline="ext"></script>', join_ext, s)
    with open(dst, 'w', encoding='utf-8') as f: f.write(s)

if __name__ == '__main__':
    mode = sys.argv[1] if len(sys.argv) > 1 else ''
    if mode == 'split': split(sys.argv[2], sys.argv[3])
    elif mode == 'join': join(sys.argv[2], sys.argv[3])
    else: print(__doc__)
