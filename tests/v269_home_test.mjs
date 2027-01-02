// Regression test suite for SatsGarden V2.6.9 (2.6.9-20270102):
// 1) Rise/fall color preference (ZH default red-up, EN default green-up, persistence, valuation independence, subpages)
// 2) Homepage status de-noising + restrained grey issues icon + expandable missing-data detail tray (0 EN CJK leaks)
// 3) 24H high/low visual range bar (normal, flat high===low, clamp, missing/invalid reset, ZH/EN label rules)
// 4) AHR999 historical percentile plain-language explanation (low, mid, high, 0%/100%/near-extreme, missing, ZH/EN)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const root = process.argv[2] || '.';
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8');
const CJK_RE = /[\u4e00-\u9fff]/;

const srcHtml = read('source/index.html');
const builtHtml = read('index.html');
const appJsFile = builtHtml.match(/<script\b[^>]*\bsrc=["'](?:\.\/)?(assets\/app\.[a-f0-9]+\.js)["']/)?.[1];
const appCssFile = builtHtml.match(/<link\b[^>]*\bhref=["'](?:\.\/)?(assets\/app\.[a-f0-9]+\.css)["']/)?.[1];
const extJsFile = builtHtml.match(/window\.EXT_SRC=["'](?:\.\/)?(assets\/ext-bundle\.[a-f0-9]+\.js)["']/)?.[1];
assert.ok(appJsFile && appCssFile && extJsFile, 'Built assets must be referenced in index.html');
const appJs = read(appJsFile);
const appCss = read(appCssFile);
const extJs = read(extJsFile);

function extractFunction(code, name) {
  const marker = new RegExp(`(?:async\\s+)?function\\s+${name}\\s*\\(`);
  const m = marker.exec(code);
  assert.ok(m, `Function ${name} not found`);
  let i = code.indexOf('{', m.index);
  let depth = 0, inStr = '', inLine = false, inBlock = false;
  for (; i < code.length; i++) {
    const c = code[i], nxt = code[i + 1];
    if (inLine) { if (c === '\n') inLine = false; continue; }
    if (inBlock) { if (c === '*' && nxt === '/') { inBlock = false; i++; } continue; }
    if (inStr) { if (c === '\\') { i++; continue; } if (c === inStr) inStr = ''; continue; }
    if (c === '/' && nxt === '/') { inLine = true; i++; continue; }
    if (c === '/' && nxt === '*') { inBlock = true; i++; continue; }
    if (c === '"' || c === "'" || c === '`') { inStr = c; continue; }
    if (c === '{') depth++;
    else if (c === '}') { depth--; if (depth === 0) return code.slice(m.index, i + 1); }
  }
  throw new Error(`Unclosed function ${name}`);
}

function makeEl(id = '') {
  const attrs = {}, classes = new Set(), children = [], qsCache = new Map();
  const el = {
    id, hidden: false, textContent: '', innerHTML: '', title: '', dataset: {},
    style: { setProperty(k, v) { this[k] = v; } },
    attrs,
    children,
    setAttribute(k, v) { attrs[k] = String(v); },
    getAttribute(k) { return attrs[k] ?? null; },
    removeAttribute(k) { delete attrs[k]; },
    focus() {},
    contains(target) { return target === el; },
    classList: {
      add(c) { classes.add(c); },
      remove(c) { classes.delete(c); },
      toggle(c, on) { if (on === undefined) { classes.has(c) ? classes.delete(c) : classes.add(c); } else if (on) classes.add(c); else classes.delete(c); },
      contains(c) { return classes.has(c); },
    },
    querySelector(sel) {
      if (!qsCache.has(sel)) qsCache.set(sel, makeEl(sel));
      return qsCache.get(sel);
    },
    querySelectorAll(sel) {
      if (sel === 'b') {
        if (!el._bs) el._bs = [makeEl('b0'), makeEl('b1')];
        return el._bs;
      }
      return [];
    },
  };
  return el;
}

// =========================================================================
// 1. Rise/Fall Color Preference + Persistence + Valuation Independence
// =========================================================================
{
  const headScripts = [...builtHtml.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
  const bootScript = headScripts.find(s => s.includes('dataset.riseColor'));
  assert.ok(bootScript, 'Head init script must initialize btc_rise_color_v1');

  const runHeadBoot = (lang, storedRiseColor) => {
    const store = new Map();
    if (lang) store.set('btc_lang_v1', lang);
    if (storedRiseColor != null) store.set('btc_rise_color_v1', storedRiseColor);
    const docEl = { lang: lang === 'en' ? 'en' : 'zh-CN', dataset: {}, style: {}, classList: { add() {}, remove() {} } };
    const ctx = {
      window: { BTC_LANG: lang || 'zh', matchMedia: () => ({ matches: true }) },
      document: { documentElement: docEl },
      localStorage: { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)) },
    };
    ctx.window.window = ctx.window;
    vm.runInNewContext(bootScript, ctx);
    return { riseColor: docEl.dataset.riseColor, pinned: ctx.window.__riseColorPinned };
  };

  assert.deepEqual(runHeadBoot('zh', null), { riseColor: 'red', pinned: false }, 'ZH defaults to red-up (unpinned)');
  assert.deepEqual(runHeadBoot('en', null), { riseColor: 'green', pinned: false }, 'EN defaults to green-up (unpinned)');
  assert.deepEqual(runHeadBoot('zh', 'green'), { riseColor: 'green', pinned: true }, 'ZH respects pinned green-up');
  assert.deepEqual(runHeadBoot('en', 'red'), { riseColor: 'red', pinned: true }, 'EN respects pinned red-up');
  assert.deepEqual(runHeadBoot('zh', 'invalid'), { riseColor: 'red', pinned: false }, 'Invalid stored value falls back cleanly');

  // Test runtime applyRiseColor / setRiseColor persistence & events
  for (const [label, js] of [['source/index.html', srcHtml], [path.basename(appJsFile), appJs]]) {
    const fns = ['sgHexRgba', 'currentRiseColor', 'paintRiseColorControl', 'applyRiseColor', 'setRiseColor']
      .map(n => extractFunction(js, n)).join('\n');
    const store = new Map();
    const events = [];
    const docEl = { dataset: { riseColor: 'red', theme: 'light' } };
    const btns = [makeEl('btnRed'), makeEl('btnGreen')];
    btns[0].dataset.riseColorBtn = 'red';
    btns[1].dataset.riseColorBtn = 'green';
    const els = {};
    const ctx = {
      RISE_COLOR_KEY: 'btc_rise_color_v1',
      window: { BTC_LANG: 'zh', dispatchEvent: ev => events.push(ev.type) },
      document: {
        documentElement: docEl,
        body: { offsetHeight: 1 },
        getElementById: id => (els[id] ??= makeEl(id)),
        querySelectorAll: sel => sel === '[data-rise-color-btn]' ? btns : [],
      },
      $: id => (els[id] ??= makeEl(id)),
      localStorage: { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)) },
      Event: class { constructor(type) { this.type = type; } },
    };
    vm.runInNewContext(fns, ctx);

    ctx.setRiseColor('green');
    assert.equal(docEl.dataset.riseColor, 'green', `${label}: data-rise-color updated`);
    assert.equal(store.get('btc_rise_color_v1'), 'green', `${label}: persisted to localStorage`);
    assert.equal(ctx.window.__riseColorPinned, true, `${label}: pinned flag set`);
    assert.equal(btns[0].getAttribute('aria-pressed'), 'false');
    assert.equal(btns[1].getAttribute('aria-pressed'), 'true');
    assert.ok(events.includes('risecolorchange') && events.includes('themechange'), `${label}: dispatches both risecolorchange & themechange`);

    // Invalid input is ignored
    ctx.setRiseColor('blue');
    assert.equal(docEl.dataset.riseColor, 'green', `${label}: rejects invalid rise color`);
  }

  // Storage KEEP whitelist & PREF_KEYS include btc_rise_color_v1
  const keepMatch = srcHtml.match(/var KEEP=(\/[^;]+\/);/);
  assert.ok(keepMatch, 'KEEP regex found');
  assert.equal(vm.runInNewContext(keepMatch[1], {}).test('btc_rise_color_v1'), true, 'KEEP protects btc_rise_color_v1');
  assert.ok(srcHtml.includes('"btc_rise_color_v1"'), 'PREF_KEYS includes btc_rise_color_v1');

  // CSS contract: valuation palette is completely separate from data-rise-color swapping
  for (const [label, css] of [['source/index.html', srcHtml], [path.basename(appCssFile), appCss]]) {
    assert.ok(css.includes('--val-deep:#0A7385') && css.includes('--val-dca:#2460B2') && css.includes('--val-watch:#9E5600') && css.includes('--val-risk:#A2256B'), `${label}: light valuation palette present`);
    assert.ok(css.includes('--val-deep:#2DD4E4') && css.includes('--val-dca:#6BA8FF') && css.includes('--val-watch:#F5B041') && css.includes('--val-risk:#F472B6'), `${label}: dark valuation palette present`);
    assert.ok(css.includes('--status-ok:var(--sg-green)') && css.includes('--status-bad:var(--sg-red)'), `${label}: status colors fixed to sg-green/sg-red`);
    // Ensure :root[data-rise-color="red"] block does NOT touch --val-* or --status-*
    const redBlock = css.match(/:root\[data-rise-color="red"\][^{]*\{([^}]+)\}/);
    assert.ok(redBlock, `${label}: data-rise-color="red" block found`);
    assert.equal(/--val-|--zone-|--status-/.test(redBlock[1]), false, `${label}: rise-color red must never alter valuation or status variables`);
    // Desktop #ahr .ahr-pct-track must NOT use legacy hardcoded green/red gradient
    assert.equal(/rgba\(22,154,108/.test(css), false, `${label}: #ahr .ahr-pct-track must use valuation palette, not legacy green/red`);
    assert.equal(/rgba\(48,209,132/.test(css), false, `${label}: dark #ahr .ahr-pct-track must use valuation palette, not legacy green/red`);
  }

  // Mobile #minePrefsCard must reset .sg-pref-info flex-basis when stacked vertically (<=480px)
  assert.match(appCss, /@media\(max-width:480px\)\{[^}]*\.sg-pref-info\{[^}]*flex:\s*0\s+0\s+auto/, 'Mobile <=480px resets .sg-pref-info flex to avoid 160px empty gap');

  // Subpages sync check (version 2.6.9-20270102 + btc_rise_color_v1 + data-rise-color)
  for (const sub of ['ahr999.html', 'dca.html', 'old-coins.html', 'source/vhe.html', 'vhe.html']) {
    const html = read(sub);
    assert.ok(html.includes('2.6.9-20270102'), `${sub}: build ID upgraded to 2.6.9-20270102`);
    assert.ok(html.includes('btc_rise_color_v1') && html.includes('data-rise-color="red"'), `${sub}: rise color contract wired`);
    assert.equal(/2\.6\.8-20270101/.test(html), false, `${sub}: no stale 2.6.8 build ID`);
  }
  assert.ok(read('ahr999.html').includes('--val-deep:#0A7385') && read('ahr999.html').includes('--val-risk:#F472B6'), 'ahr999.html uses independent valuation palette');
}

// =========================================================================
// 2. Homepage Status De-noising + Grey Icon + Expandable Missing-Data Tray
// =========================================================================
{
  // Extract real SOURCE_ORDER & MODULE_HEALTH from source/index.html to verify 100% EN coverage
  const mhLine = srcHtml.match(/const MODULE_HEALTH=(\[[^\]]+\]);/)?.[1];
  const soLine = srcHtml.match(/const SOURCE_ORDER=(\[[^\]]+\]);/)?.[1];
  assert.ok(mhLine && soLine, 'MODULE_HEALTH and SOURCE_ORDER found');
  const fullSourceOrder = vm.runInNewContext(`const MODULE_HEALTH=${mhLine};${soLine}`, {});
  assert.ok(fullSourceOrder.length >= 30, 'SOURCE_ORDER populated');

  for (const [label, js] of [['source/index.html', srcHtml], [path.basename(appJsFile), appJs]]) {
    const fnList = [
      'quoteIssueSourceLabel', 'quoteIssueReasonText', 'renderQuoteIssuesTray',
      'closeQuoteIssuesTray', 'syncQuoteIssuesTray', 'toggleQuoteIssuesTray',
      'listHasIssueItems', 'renderQuoteIssues', 'cacheAge', 'setLiveStatus', 'effectiveHealthStatus',
    ];
    const code = 'let _quoteTrayBound=false;\n' + fnList.map(n => extractFunction(js, n)).join('\n');
    const els = {};
    const getEl = id => (els[id] ??= makeEl(id));
    const docListeners = {};
    const env = {
      window: { BTC_LANG: 'zh' },
      document: {
        getElementById: getEl,
        addEventListener: (t, fn) => { (docListeners[t] ??= []).push(fn); },
      },
      $: getEl,
      esc: s => String(s),
      S: { price: 49256, manualPrice: false },
      navigator: { onLine: true },
      freshnessTitle: () => '',
      syncOfflineBanner() {},
      staleLimit: () => 120000,
      SOURCE_ORDER: fullSourceOrder,
      HEALTH: {
        '价格': { status: 'ok', dataAt: Date.now() },
        '资金费率': { status: 'fail', lastError: '请求超时（8s）' },
        '概率': { status: 'fail', lastError: '接口暂不可用' },
      },
    };
    vm.runInNewContext(code, env);

    // 2a. With 2 missing items: main status stays clean (no "暂无数据"), grey badge shows "2", tray expands with both items
    getEl('quoteIssuesTray').hidden = true;
    env.setLiveStatus('ok', '09:53 · 核心 7/7 · 2项暂无数据');
    assert.equal(getEl('lupdated').textContent, '刚刚更新', `${label}: main status strips 'X项暂无数据'`);
    assert.equal(getEl('lupdated').textContent.includes('暂无数据'), false);
    assert.equal(getEl('quoteIssues').hidden, false, `${label}: grey icon visible when issues exist`);
    assert.equal(getEl('quoteIssues').querySelector('span').textContent, '2');
    assert.equal(getEl('quoteIssuesTray').hidden, true, `${label}: tray stays collapsed before tap`);

    env.toggleQuoteIssuesTray();
    assert.equal(getEl('quoteIssuesTray').hidden, false, `${label}: tap expands missing-data tray`);
    assert.equal(getEl('quoteIssues').getAttribute('aria-expanded'), 'true');
    assert.ok(getEl('quoteIssuesTitle').textContent.includes('2'), `${label}: tray header shows issue count`);
    assert.ok(getEl('quoteIssuesList').innerHTML.includes('资金费率') && getEl('quoteIssuesList').innerHTML.includes('概率'), `${label}: tray lists exact missing items`);

    // Second tap collapses cleanly
    env.toggleQuoteIssuesTray();
    assert.equal(getEl('quoteIssuesTray').hidden, true);
    assert.equal(getEl('quoteIssues').getAttribute('aria-expanded'), 'false');

    // 2b. EN mode: EVERY SINGLE SOURCE_ORDER entry must translate with 0 CJK leaks
    env.window.BTC_LANG = 'en';
    for (const srcName of fullSourceOrder) {
      const enLabel = env.quoteIssueSourceLabel(srcName, true);
      assert.equal(CJK_RE.test(enLabel), false, `${label}: EN CJK leak in quoteIssueSourceLabel(${srcName}) -> ${enLabel}`);
      const enReason = env.quoteIssueReasonText({ status: 'fail', lastError: '请求超时', sourceDetail: '中文详情' }, true);
      assert.equal(CJK_RE.test(enReason), false, `${label}: EN CJK leak in quoteIssueReasonText -> ${enReason}`);
    }
    env.HEALTH['价格共识'] = { status: 'conflict' };
    env.toggleQuoteIssuesTray();
    assert.equal(CJK_RE.test(getEl('quoteIssuesTitle').textContent), false, `${label}: EN tray title 0 CJK`);
    assert.equal(CJK_RE.test(getEl('quoteIssuesList').innerHTML), false, `${label}: EN tray list 0 CJK`);
    assert.ok(getEl('quoteIssuesList').innerHTML.includes('Conflict'), `${label}: conflict status rendered`);

    // 2c. No missing items: icon & tray both hidden, status clean
    env.HEALTH['资金费率'].status = 'ok';
    env.HEALTH['概率'].status = 'ok';
    env.HEALTH['价格共识'].status = 'ok';
    env.setLiveStatus('ok', '09:54 · 核心 7/7 · 数据可用');
    assert.equal(getEl('quoteIssues').hidden, true, `${label}: icon hidden when 0 issues`);
    assert.equal(getEl('quoteIssuesTray').hidden, true, `${label}: tray auto-closes when 0 issues`);
    assert.equal(getEl('lupdated').textContent, 'Just updated');
  }
}

// =========================================================================
// 3. 24H High / Low Visual Range Bar (#range261)
// =========================================================================
{
  for (const [label, js] of [['source/index.html', srcHtml], [path.basename(appJsFile), appJs]]) {
    const code = ['focusMoney', 'showDailyRange'].map(n => extractFunction(js, n)).join('\n');
    const els = {};
    const getEl = id => (els[id] ??= makeEl(id));
    const env = { window: { BTC_LANG: 'zh' }, document: { getElementById: getEl } };
    vm.runInNewContext(code, env);

    const box = getEl('range261');
    // Normal positioning
    env.showDailyRange({ low24: 48868, high24: 51471, price: 49256 });
    assert.equal(box.hidden, false, `${label}: normal range shown`);
    assert.equal(box.dataset.flat, 'false');
    assert.equal(box.dataset.empty, undefined);
    const pct = parseFloat(box.querySelector('.day-pin').style.left);
    assert.ok(Math.abs(pct - ((49256 - 48868) / (51471 - 48868) * 100)) < 1e-4, `${label}: accurate dot position`);
    assert.deepEqual(box.querySelectorAll('b').map(b => b.textContent), ['$51,471', '$48,868'], `${label}: DOM <b> order [high, low] preserved`);

    // high === low centered safely with no NaN
    env.showDailyRange({ low24: 50000, high24: 50000, price: 50000 });
    assert.equal(box.hidden, false);
    assert.equal(box.dataset.flat, 'true');
    assert.equal(box.querySelector('.day-pin').style.left, '50%', `${label}: flat range centers pin at 50%`);
    assert.equal(box.querySelector('.day-fill').style.width, '0%');
    assert.doesNotMatch(box.getAttribute('aria-label'), /NaN|%/);

    // Slight overshoot clamped to [0%, 100%]
    env.showDailyRange({ low24: 48868, high24: 51471, price: 51471.6 });
    assert.equal(box.hidden, false);
    assert.equal(box.querySelector('.day-pin').style.left, '100%');
    env.showDailyRange({ low24: 48868, high24: 51471, price: 48867.4 });
    assert.equal(box.hidden, false);
    assert.equal(box.querySelector('.day-pin').style.left, '0%');

    // Missing / invalid / far-out-of-range resets to "—" & hides
    for (const bad of [null, {}, { low24: 0, high24: 51471, price: 49256 }, { low24: 52000, high24: 51000, price: 51500 }, { low24: 48868, high24: 51471, price: 60000 }]) {
      env.showDailyRange(bad);
      assert.equal(box.hidden, true, `${label}: invalid range hidden`);
      assert.equal(box.dataset.empty, 'true');
      assert.deepEqual(box.querySelectorAll('b').map(b => b.textContent), ['—', '—'], `${label}: missing resets values to —`);
    }
  }

  // CSS specificity check: #range261 and .label261 must not bleed both languages or hide EN "Live index"
  assert.equal(/:is\(#range261,\.label261\)/.test(appCss), false, 'Do not mix #range261 and .label261 inside :is() (breaks .label261 specificity)');
}

// =========================================================================
// 4. AHR999 Historical Percentile Plain-Language Explanation (#ahrPctNote)
// =========================================================================
{
  for (const [label, js] of [['source/index.html', srcHtml], [path.basename(extJsFile), extJs]]) {
    const fnCode = extractFunction(js, 'plainPctNote');
    const env = {};
    vm.runInNewContext(fnCode, env);
    const fmt = env.plainPctNote;

    // Low percentile (e.g. 3.0% -> 比 97% 的历史日子都低 / Lower than 97% of history)
    assert.equal(fmt(3.0, 150, 149, 5000, false), '比 97% 的历史日子都低', `${label}: ZH 3.0%`);
    assert.equal(fmt(3.0, 150, 149, 5000, true), 'Lower than 97% of history', `${label}: EN 3.0%`);

    // Midpoint (50%)
    assert.equal(fmt(50.0, 2500, 2499, 5000, false), '比 50% 的历史日子都低', `${label}: ZH 50%`);
    assert.equal(fmt(50.0, 2500, 2499, 5000, true), 'Lower than 50% of history', `${label}: EN 50%`);

    // High percentile (85%)
    assert.equal(fmt(85.0, 4250, 4250, 5000, false), '高于 85% 的历史日子', `${label}: ZH 85%`);
    assert.equal(fmt(85.0, 4250, 4250, 5000, true), 'Higher than 85% of history', `${label}: EN 85%`);

    // Boundaries: 0% (le===0), near-0% (rounds to 100%), 100% (lt===n), near-100%
    assert.equal(fmt(0, 0, 0, 5000, false), '处于历史最低区间', `${label}: ZH 0%`);
    assert.equal(fmt(0, 0, 0, 5000, true), 'Lowest in history', `${label}: EN 0%`);
    assert.equal(fmt(0.1, 5, 4, 5000, false), '低于几乎全部历史日子', `${label}: ZH near-0%`);
    assert.equal(fmt(0.1, 5, 4, 5000, true), 'Lower than nearly all history', `${label}: EN near-0%`);
    assert.equal(fmt(100, 5000, 5000, 5000, false), '处于历史最高区间', `${label}: ZH 100%`);
    assert.equal(fmt(100, 5000, 5000, 5000, true), 'Highest in history', `${label}: EN 100%`);
    assert.equal(fmt(99.9, 4998, 4997, 5000, false), '高于几乎全部历史日子', `${label}: ZH near-100%`);
    assert.equal(fmt(99.9, 4998, 4997, 5000, true), 'Higher than nearly all history', `${label}: EN near-100%`);

    // Missing / invalid state
    assert.equal(fmt(NaN, 0, 0, 5000, false), '');
    assert.equal(fmt(3.0, 10, 9, 0, true), '');

    // Ensure 0 CJK leaks across all EN outputs
    for (const args of [
      [0, 0, 0, 5000, true],
      [0.1, 5, 4, 5000, true],
      [3.0, 150, 149, 5000, true],
      [50.0, 2500, 2499, 5000, true],
      [85.0, 4250, 4250, 5000, true],
      [99.9, 4998, 4997, 5000, true],
      [100, 5000, 5000, 5000, true],
    ]) {
      assert.equal(CJK_RE.test(fmt(...args)), false, `${label}: EN plainPctNote must have 0 CJK`);
    }
  }
}

console.log('PASS v269_home_test: rise/fall colors, valuation isolation, status tray, 24h range bar & plain AHR999 percentile');
