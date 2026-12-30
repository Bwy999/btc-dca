// Regression suite for V2.6.4 audit fixes across source and split build outputs.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const root = process.argv[2] || '.';
const assetsDir = path.join(root, 'assets');
const assetFiles = fs.readdirSync(assetsDir);
const findAsset = re => {
  const f = assetFiles.find(x => re.test(x));
  assert.ok(f, `Expected matching asset for ${re}`);
  return path.join(assetsDir, f);
};

const appJsPath = findAsset(/^app\..*\.js$/);
const appCssPath = findAsset(/^app\..*\.css$/);
const extJsPath = findAsset(/^ext-bundle\..*\.js$/);
const i18nEnPath = findAsset(/^i18n-en\..*\.js$/);
const vheUiBuiltPath = findAsset(/^vhe-ui\..*\.js$/);

function extractFunction(code, name) {
  const marker = new RegExp(`(?:async\\s+)?function\\s+${name}\\s*\\(`);
  const m = marker.exec(code);
  assert.ok(m, `Function ${name} not found`);
  let i = code.indexOf('{', m.index);
  let depth = 0;
  let inStr = '';
  let inLineComment = false;
  let inBlockComment = false;
  for (; i < code.length; i++) {
    const c = code[i];
    const nxt = code[i + 1];
    if (inLineComment) {
      if (c === '\n') inLineComment = false;
      continue;
    }
    if (inBlockComment) {
      if (c === '*' && nxt === '/') { inBlockComment = false; i++; }
      continue;
    }
    if (inStr) {
      if (c === '\\') { i++; continue; }
      if (c === inStr) inStr = '';
      continue;
    }
    if (c === '/' && nxt === '/') { inLineComment = true; i++; continue; }
    if (c === '/' && nxt === '*') { inBlockComment = true; i++; continue; }
    if (c === '"' || c === "'" || c === '`') { inStr = c; continue; }
    if (c === '{') depth++;
    else if (c === '}') {
      depth--;
      if (depth === 0) return code.slice(m.index, i + 1);
    }
  }
  throw new Error(`Unclosed function ${name}`);
}

// 1. Halving block detail sheet (/api/v1/block/, detailFetched, height-only fallback, secTimer, isNowTab, showMetrics)
for (const [label, js] of [
  ['source/index.html', fs.readFileSync(path.join(root, 'source/index.html'), 'utf8')],
  [path.basename(extJsPath), fs.readFileSync(extJsPath, 'utf8')],
]) {
  const start = js.indexOf('var STEP=210000,BLK_CACHE=');
  const end = js.indexOf('setTimeout(start,1200);', start);
  assert.ok(start > 0 && end > start, `Block rail slice missing in ${label}`);

  const fixture = h => ({
    height: h,
    id: 'hash-' + h,
    previousblockhash: 'hash-' + (h - 1),
    timestamp: 1735000000,
    tx_count: 2800,
    size: 1543210,
    extras: { medianFee: 1.541 },
  });
  const sequence = h => Array.from({ length: 10 }, (_, i) => fixture(h - i));

  let nextId = 1;
  const intervals = new Map();
  const timeouts = [];
  const fetchedUrls = [];
  const elements = {};
  const docEl = { lang: 'zh-CN', dataset: { tab: 'now' } };
  const makeEl = id => ({
    id,
    hidden: false,
    textContent: '',
    innerHTML: '',
    clientWidth: 360,
    dataset: {},
    style: { setProperty() {} },
    attrs: {},
    setAttribute(k, v) { this.attrs[k] = String(v); },
    getAttribute(k) { return this.attrs[k] ?? null; },
    append(...parts) {
      this.textContent += parts.map(p => (typeof p === 'string' ? p : p.textContent || '')).join('');
    },
    focus() {},
    addEventListener() {},
    contains: () => false,
    querySelector: () => ({ focus() {} }),
    querySelectorAll: () => [],
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    getBoundingClientRect: () => ({ height: 110, top: 200, bottom: 310 }),
  });

  const ctx = {
    window: {
      BTC_LANG: 'zh',
      innerHeight: 810,
      addEventListener() {},
      matchMedia: () => ({ matches: false }),
    },
    localStorage: { getItem: () => null, setItem() {} },
    navigator: {},
    document: {
      documentElement: docEl,
      visibilityState: 'visible',
      activeElement: null,
      addEventListener() {},
      createElement: tag => makeEl(tag),
      getElementById: id => (elements[id] ??= makeEl(id)),
    },
    requestAnimationFrame: fn => fn(),
    setTimeout: fn => { timeouts.push(fn); return timeouts.length; },
    clearTimeout: id => { if (id) timeouts[id - 1] = null; },
    setInterval: (fn, ms) => { const id = nextId++; intervals.set(id, { fn, ms }); return id; },
    clearInterval: id => { intervals.delete(id); },
    AbortController,
    fetch: async url => {
      fetchedUrls.push(url);
      if (url.includes('/api/v1/block/hash-981685')) {
        return {
          ok: true,
          json: async () => ({
            height: 981685,
            id: 'hash-981685',
            timestamp: 1735000000,
            tx_count: 2800,
            size: 1543210,
            weight: 3992100,
            extras: { medianFee: 1.541, totalFees: 14200000, reward: 326700000, pool: { name: '' } },
          }),
        };
      }
      if (url.endsWith('/api/v1/blocks')) {
        return {
          ok: true,
          json: async () => [
            ...sequence(981685),
            {
              height: 981670,
              id: 'hash-981670',
              previousblockhash: 'hash-981669',
              timestamp: 1734990000,
              tx_count: 1900,
              size: 1320000,
              weight: 3980000,
              extras: { medianFee: 2.25, totalFees: 11000000, reward: 323500000, pool: { name: 'Foundry USA' } },
            },
          ],
        };
      }
      throw new Error('Unexpected URL: ' + url);
    },
  };

  vm.createContext(ctx);
  vm.runInContext(js.slice(start, end), ctx);

  ctx.start();
  await new Promise(r => setImmediate(r));
  // Only 30s pollTimer should exist; 1s secTimer must NOT run before opening a block sheet
  assert.deepEqual([...intervals.values()].map(x => x.ms), [30000], `Idle secTimer leak in ${label}`);

  // showMetrics builds clean aria-label with spaces and without reading innerText
  Object.defineProperty(elements.hhMetrics, 'innerText', {
    get() { throw new Error('showMetrics must not read innerText'); },
  });
  ctx.showMetrics(ctx.blocks[0], false);
  assert.equal(
    elements.hhMetrics.getAttribute('aria-label'),
    '区块 #981,685 · 交易笔数 2,800 · 区块大小 1.54 MB · 费率中位数 1.54 sat/vB，查看详情'
  );
  ctx.window.BTC_LANG = 'en';
  docEl.lang = 'en';
  ctx.showMetrics(ctx.blocks[0], false);
  assert.equal(
    elements.hhMetrics.getAttribute('aria-label'),
    'Block #981,685 · Transactions 2,800 · Block size 1.54 MB · Median rate 1.54 sat/vB. Open details'
  );

  // Opening block sheet fetches /api/v1/block/<hash>, starts 1s secTimer, and caches empty poolName via detailFetched
  const beforeDetailCount = fetchedUrls.length;
  await ctx.openBlockSheetByHeight(981685);
  assert.equal(fetchedUrls.length, beforeDetailCount + 1);
  assert.equal(fetchedUrls.at(-1), 'https://mempool.space/api/v1/block/hash-981685');
  assert.ok([...intervals.values()].some(x => x.ms === 1000), 'secTimer starts while block sheet is open');

  // Re-opening same block with empty poolName must NOT re-fetch
  await ctx.openBlockSheetByHeight(981685);
  assert.equal(fetchedUrls.length, beforeDetailCount + 1, 'detailFetched stops infinite re-fetch on empty poolName');

  // Uncached height (origHash === "") falls back to /api/v1/blocks and populates detailCache["h:"+height]
  await ctx.openBlockSheetByHeight(981670);
  assert.equal(fetchedUrls.at(-1), 'https://mempool.space/api/v1/blocks');
  assert.equal(ctx.activeSheet.blockHash, 'hash-981670');
  const cached70 = ctx.findBlock(981670, '');
  assert.ok(cached70 && cached70.poolName === 'Foundry USA' && cached70.medianFee === 2.25);

  // Closing sheet stops 1s secTimer immediately
  ctx.closeSheet();
  assert.ok(![...intervals.values()].some(x => x.ms === 1000), 'closeSheet stops 1s secTimer');

  // Off-tab background poll is skipped once blocks are loaded
  docEl.dataset.tab = 'value';
  const countBeforeOffTabPoll = fetchedUrls.length;
  await ctx.poll(false);
  assert.equal(fetchedUrls.length, countBeforeOffTabPoll, 'Background poll paused off now tab');
}

// 2. Sparkline daily closes, pointer restore, 24h high/low range, mobile->desktop aria-label, and lazy funding gating
for (const [label, js] of [
  ['source/index.html', fs.readFileSync(path.join(root, 'source/index.html'), 'utf8')],
  [path.basename(appJsPath), fs.readFileSync(appJsPath, 'utf8')],
]) {
  assert.ok(
    js.includes('carryFields(result,fallback,"价格",["price","change24h","high24","low24","priceSource"])'),
    `carryFields missing high24/low24 in ${label}`
  );
  assert.ok(
    js.includes('if(!scoreBindingsHidden()||radarFoldOpen())await ensureFundingHistory()'),
    `Lazy funding history gate missing in ${label}`
  );

  const fnNames = [
    'showDailyRange',
    'renderRecentCloses',
    'renderFocusPrice',
    'paintSpotEarly',
    'scoreBindingsHidden',
    'radarFoldOpen',
    'ensureFundingHistory',
    'renderIntelligenceNow',
    'renderAction',
    'initMobile261',
  ];
  const extracted = fnNames.map(n => extractFunction(js, n)).join('\n');

  const FOCUS_DAY = 86400;
  const today = Math.floor(Date.now() / 864e5) * FOCUS_DAY;
  const closedDays = Array.from({ length: 32 }, (_, i) => ({
    time: today - (32 - i) * FOCUS_DAY,
    close: 70000 + i * 500, // latest closed close = 70000 + 31*500 = 85500
  }));

  const makeNode = (tag = 'div') => {
    const listeners = {};
    const classes = new Set();
    return {
      tagName: tag.toUpperCase(),
      id: '',
      hidden: false,
      open: false,
      textContent: '',
      innerHTML: '',
      title: '',
      dataset: {},
      style: {},
      attrs: {},
      children: [],
      _listeners: listeners,
      _rect: { left: 0, width: 300 },
      setAttribute(k, v) {
        this.attrs[k] = String(v);
        if (k === 'hidden') this.hidden = true;
      },
      removeAttribute(k) {
        delete this.attrs[k];
        if (k === 'hidden') this.hidden = false;
      },
      getAttribute(k) { return this.attrs[k] ?? null; },
      addEventListener(type, fn) { (listeners[type] ??= []).push(fn); },
      dispatch(type, ev = {}) { (listeners[type] || []).forEach(fn => fn(ev)); },
      before() {},
      after() {},
      append(...nodes) { this.children.push(...nodes); },
      remove() {},
      replaceChildren(...nodes) { this.children = nodes; },
      getBoundingClientRect() { return this._rect; },
      classList: {
        add: c => classes.add(c),
        remove: c => classes.delete(c),
        toggle: (c, on) => (on ? classes.add(c) : classes.delete(c)),
        contains: c => classes.has(c),
      },
      querySelector(sel) {
        if (sel === 'strong') return this._strong ??= makeNode('strong');
        if (sel === 'span') return this._span ??= makeNode('span');
        if (sel === 'svg') return this._svg ??= makeNode('svg');
        if (sel === 'circle') return this._circle || null;
        if (sel === 'h2') return this._h2 ??= makeNode('h2');
        if (sel === 'summary') return this._summary ??= makeNode('summary');
        if (sel === '.sg-ahr-note') return this._note ??= makeNode('p');
        if (sel === '.hero-ahr-metrics') return this._metrics ??= makeNode('div');
        if (sel === '.hero-ahr-row') return this._row ??= makeNode('div');
        if (sel === 'i') return this._i ??= makeNode('i');
        return makeNode('div');
      },
      querySelectorAll(sel) {
        if (sel === 'b') return (this._bs ??= [makeNode('b'), makeNode('b')]);
        if (sel === 'path') return (this._paths ??= [makeNode('path'), makeNode('path')]);
        return [];
      },
    };
  };

  const dom = {};
  const getEl = id => {
    if (!dom[id]) {
      dom[id] = makeNode('div');
      dom[id].id = id;
    }
    return dom[id];
  };
  getEl('scoreBindings').hidden = true;
  getEl('cycleDrawdownFold').open = false;

  let mqState = {
    matches: true,
    _cb: null,
    addEventListener(_, cb) { this._cb = cb; },
  };
  let radarCalls = 0;
  let driversCalls = 0;
  let bitviewCalls = 0;
  let fetchCalls = 0;

  const ctx = {
    FOCUS_DAY,
    S: { price: 99999, manualPrice: true, spark30: [] },
    METRIC_HISTORY: {},
    HEALTH: {},
    CORE_HEALTH: [],
    MODEL_MIN_RELIABLE: 4,
    lastTickAt: 0,
    fundingHistoryInFlight: null,
    intelligenceRaf: 0,
    focusPricePlot: null,
    focusDrawErrors: {},
    window: { BTC_LANG: 'zh' },
    document: {
      documentElement: { lang: 'zh-CN', dataset: { tab: 'now' } },
      getElementById: getEl,
      createElement: makeNode,
      createElementNS: (_, t) => makeNode(t),
      createComment: () => makeNode('comment'),
      querySelectorAll: () => [],
    },
    $: getEl,
    matchMedia: () => mqState,
    focusHistoryRows: () => closedDays,
    focusDailyRows: rows => rows,
    showClosePrice() {},
    focusMoney: v => '$' + Math.round(v).toLocaleString('en-US'),
    focusDay: ts => new Date(ts * 1000).toISOString().slice(0, 10),
    focusText: (id, txt) => { getEl(id).textContent = txt; },
    focusReadLabel: () => 'Spot',
    focusPaint: () => {},
    focusDrawChart: () => {},
    focusHistoryStatus: () => {},
    rollInput: () => {},
    syncQuickBuyPrice: () => {},
    renderPriceDelta24: () => {},
    setLiveStatus: () => {},
    renderPriceSpark: () => {},
    renderInitializedPriceViews: () => { bitviewCalls++; },
    tryFetch: async () => {
      fetchCalls++;
      return { data: [{ fundingTime: String(Date.now()), fundingRate: '0.0001' }] };
    },
    dailyAverageSeries: () => [{ day: '2026-12-28', value: 0.0001 }],
    rebuildIndicatorHistory: () => {},
    renderRadar: () => { radarCalls++; },
    renderRegimeEngine: () => {},
    renderDrivers: () => { driversCalls++; },
    renderTimeline: () => {},
    phaseContext: () => ({
      phase: { key: 'bottom', name: '筑底区', color: 'var(--green)', desc: '底部整理' },
      days: 19,
      previous: null,
    }),
    executionProject: () => {},
    decisionSnapshot: () => ({ market: {}, model: { ready: true, score: 28, reliable: 7, coverage: 7 } }),
    heroValuationState: () => 'cheap',
    renderIntelligence: () => ctx.renderIntelligenceNow(),
    renderBitviewOverview: () => { bitviewCalls++; },
    renderDailyChanges: () => {},
    moduleIsReady: () => false,
  };

  vm.createContext(ctx);
  vm.runInContext(extracted, ctx);

  // 2a. renderFocusPrice passes ONLY closed daily rows (85500), never live/manual S.price (99999), to #sparkHistory
  ctx.renderFocusPrice();
  const fig = getEl('sparkHistory');
  assert.equal(fig.hidden, false);
  assert.equal(fig._days.at(-1).close, 85500, 'sparkHistory must only contain completed UTC daily closes');
  assert.equal(fig.querySelector('strong').textContent, '收盘 $85,500');

  // 2b. initMobile261: #today aria-label sync across mobile<->desktop & zh<->en, and #sparkHistory pointer restore
  ctx.initMobile261();
  assert.equal(getEl('today').getAttribute('aria-label'), 'Bitcoin 实时行情');
  mqState.matches = false;
  mqState._cb();
  assert.equal(getEl('today').getAttribute('aria-label'), 'Bitcoin 实时行情与 AHR999 估值');
  ctx.document.documentElement.lang = 'en';
  mqState.matches = true;
  mqState._cb();
  assert.equal(getEl('today').getAttribute('aria-label'), 'Bitcoin Live Market');
  mqState.matches = false;
  mqState._cb();
  assert.equal(getEl('today').getAttribute('aria-label'), 'Bitcoin Live Market & AHR999 Valuation');

  // Zero-width guard on peek
  fig._rect = { left: 0, width: 0 };
  fig.dispatch('pointerdown', { clientX: 150 });
  assert.equal(fig.classList.contains('peek261'), false, 'b.width === 0 must not trigger peek');

  // Valid pointerdown + pointerup restores _defaultTip
  fig._rect = { left: 0, width: 300 };
  fig.dispatch('pointerdown', { clientX: 0 });
  assert.equal(fig.classList.contains('peek261'), true);
  assert.match(fig.querySelector('strong').textContent, / · \$70,500$/);
  fig.dispatch('pointerup', {});
  assert.equal(fig.classList.contains('peek261'), false);
  assert.equal(fig.querySelector('strong').textContent, '收盘 $85,500');

  // 2c. showDailyRange rounding tolerance & paintSpotEarly immediate range paint
  ctx.showDailyRange(null);
  ctx.showDailyRange({ price: 85000.4, high24: 85000, low24: 82000 });
  assert.equal(getEl('range261').hidden, false, '$1 rounding tolerance accepted');
  assert.deepEqual(getEl('range261').querySelectorAll('b').map(b => b.textContent), ['$85,000', '$82,000']);
  ctx.showDailyRange({ price: 89000, high24: 85000, low24: 82000 });
  assert.equal(getEl('range261').hidden, true, 'Out-of-range cached 24h bounds hidden');
  ctx.paintSpotEarly(84100, 1.2, 'Binance', { price: 84100, high24: 85200, low24: 82100 });
  assert.equal(getEl('range261').hidden, false, 'paintSpotEarly paints 24h high/low immediately');

  // 2d. Hidden #scoreBindings keeps #phaseName/#phaseDays & Bitview alive while skipping offscreen #radar/#todayCard
  getEl('actionTitle').textContent = 'INITIAL';
  ctx.renderAction();
  assert.equal(getEl('today').dataset.valuationState, 'cheap');
  assert.equal(getEl('phaseName').textContent, '筑底区');
  assert.equal(getEl('phaseDays').textContent, '19天');
  assert.equal(getEl('actionTitle').textContent, 'INITIAL', 'Hidden #scoreBindings DOM skipped');
  assert.equal(radarCalls, 0, 'Closed #cycleDrawdownFold skips renderRadar');
  assert.equal(driversCalls, 0, 'Hidden #scoreBindings skips renderDrivers');
  assert.ok(bitviewCalls >= 2, 'Bitview overview remains active for #homeLadder');

  // Opening #cycleDrawdownFold triggers ensureFundingHistory + renderRadar
  getEl('cycleDrawdownFold').open = true;
  await ctx.ensureFundingHistory();
  assert.equal(fetchCalls, 1);
  assert.equal(radarCalls, 1);
}

// 3. Mobile #tabBar.tabbar-pill CSS consolidation & backdrop-filter disable
for (const [label, css] of [
  ['source/index.html', fs.readFileSync(path.join(root, 'source/index.html'), 'utf8')],
  [path.basename(appCssPath), fs.readFileSync(appCssPath, 'utf8')],
]) {
  assert.ok(css.includes('backdrop-filter:none!important'), `backdrop-filter:none!important missing in ${label}`);
  assert.ok(!css.includes('bottom:calc(10px + var(--safe-bottom))!important'), `Dead overridden mobile tabBar rule still in ${label}`);
}

// 4. i18n dictionary, VHE aria-label, ahr999 nav aria-label, patrol neutrality & GitHub Actions hardening
const i18nEn = fs.readFileSync(i18nEnPath, 'utf8');
assert.ok(i18nEn.includes('"正在同步区块…":"Syncing blocks…"') || i18nEn.includes('"正在同步区块…": "Syncing blocks…"'));
assert.ok(i18nEn.includes('"后台更新":"Refreshing"') || i18nEn.includes('"后台更新": "Refreshing"'));

for (const p of [path.join(root, 'source/vhe-ui.js'), vheUiBuiltPath]) {
  const code = fs.readFileSync(p, 'utf8');
  assert.ok(code.includes('".lang-seg"'), `.lang-seg ariaMap entry missing in ${path.basename(p)}`);
}

const ahrPage = fs.readFileSync(path.join(root, 'ahr999.html'), 'utf8');
assert.ok(ahrPage.includes('T("AHR999 专页导航","AHR999 page navigation")'));

const patrolPy = fs.readFileSync(path.join(root, 'tools/patrol.py'), 'utf8');
assert.ok(!/claude/i.test(patrolPy), 'tools/patrol.py must not contain hardcoded assistant name');

const testYaml = fs.readFileSync(path.join(root, '.github/workflows/test.yaml'), 'utf8');
assert.ok(testYaml.includes('source/vhe.html'), 'test.yaml must check source/vhe.html');
assert.ok(testYaml.includes('patrol_price_test.py'), 'test.yaml must run patrol_price_test.py');
assert.ok(testYaml.includes('address_daily_test.py'), 'test.yaml must run address_daily_test.py');

const wfDir = path.join(root, '.github/workflows');
for (const wf of fs.readdirSync(wfDir).filter(f => f.endsWith('.yaml') || f.endsWith('.yml'))) {
  const lines = fs.readFileSync(path.join(wfDir, wf), 'utf8').split('\n');
  let inRunBlock = false;
  let runIndent = 0;
  for (let idx = 0; idx < lines.length; idx++) {
    const line = lines[idx];
    const trimmed = line.trim();
    const indent = line.match(/^\s*/)[0].length;
    if (inRunBlock) {
      if (trimmed && indent <= runIndent) inRunBlock = false;
      else assert.ok(!line.includes('${{'), `${wf}:${idx + 1} interpolates \${{ inside run block`);
    }
    const runMatch = line.match(/^(\s*(?:-\s+)?)run:\s*(.*)$/);
    if (runMatch) {
      const rest = runMatch[2].trim();
      if (rest === '|' || rest === '>') {
        inRunBlock = true;
        runIndent = line.indexOf('run:');
      } else {
        assert.ok(!rest.includes('${{'), `${wf}:${idx + 1} interpolates \${{ inside inline run:`);
      }
    }
  }
}

// 5. ETF & Stablecoin dailyCard Chinese unit 亿美元 (1e8, fixed 2 decimals, <0.01 floor) & nowrap table cells
for (const [label, css] of [
  ['source/index.html', fs.readFileSync(path.join(root, 'source/index.html'), 'utf8')],
  [path.basename(appCssPath), fs.readFileSync(appCssPath, 'utf8')],
]) {
  assert.ok(
    /\.dc-record span\{min-width:0;white-space:nowrap\}/.test(css),
    `.dc-record span white-space:nowrap missing in ${label}`
  );
}

for (const [label, js] of [
  ['source/index.html', fs.readFileSync(path.join(root, 'source/index.html'), 'utf8')],
  [path.basename(extJsPath), fs.readFileSync(extJsPath, 'utf8')],
]) {
  const dcFn = extractFunction(js, 'dailyCard');
  const dgFn = extractFunction(js, 'dayGesture');

  const runDailyCard = (lang) => {
    let renderedHtml = '';
    const nodes = new Map();
    const getNode = sel => {
      if (!nodes.has(sel)) {
        nodes.set(sel, {
          dataset: {},
          style: {},
          hidden: false,
          disabled: false,
          className: '',
          textContent: '',
          _innerHTML: '',
          get innerHTML() { return this._innerHTML; },
          set innerHTML(v) {
            this._innerHTML = String(v);
            this.textContent = String(v).replace(/<[^>]+>/g, '').replace(/&lt;/g, '<');
          },
          clientWidth: 325,
          isConnected: true,
          classList: { toggle() {} },
          setAttribute() {},
          querySelector: s => getNode(sel + ' ' + s),
          querySelectorAll: () => [],
        });
      }
      return nodes.get(sel);
    };
    const rootNode = {
      isConnected: true,
      onclick: null,
      querySelector: s => getNode(s),
      querySelectorAll: () => [],
    };
    const box = {
      get innerHTML() { return renderedHtml; },
      set innerHTML(v) { renderedHtml = String(v); },
      querySelector: () => rootNode,
      getBoundingClientRect: () => ({ top: 100 }),
    };
    const vmCtx = {
      en: () => lang === 'en',
      pct: v => (Number.isFinite(v) ? (v * 100).toFixed(2) + '%' : '—'),
      Number, Math, Array, Object, Set, String,
    };
    vm.createContext(vmCtx);
    vm.runInContext(`${dgFn}\n${dcFn}`, vmCtx);

    const model = {
      days: ['2026-12-21', '2026-12-24', '2026-12-27', '2026-12-28'],
      values: [
        { i: -102034200, f: -100801800, o: -13878000, t: -216714100 },
        { i: 135670900, f: 140795300, o: 5244200, t: 281710400 },
        { i: 400000, f: 0, o: null, t: 6506200 },
        { i: 78108500, f: 67612600, o: 2148500, t: 147869600 },
      ],
      totals: { i: 112145200, f: 107606100, o: -6485300, t: -698900000 },
    };
    const state = { key: 't', selected: '', summary: false, help: false };
    vmCtx.dailyCard(box, state, model, {
      stable: false,
      title: lang === 'en' ? 'Spot BTC ETFs' : 'BTC 现货 ETF',
      names: { t: lang === 'en' ? 'All' : '合计', i: 'IBIT', f: 'FBTC', o: lang === 'en' ? 'Others' : '其他' },
      sub: { i: 'BlackRock', f: 'Fidelity', o: 'Combined' },
      icon: () => '',
      ranges: [5, 20, 60],
      available: 60,
      refresh: '',
      loading: false,
      warning: '',
      paint() {},
      trend() {},
    });
    return { renderedHtml, getNode };
  };

  // Chinese mode: 亿美元 (1e8), fixed 2 decimals, <0.01 floor
  const zhRes = runDailyCard('zh');
  assert.ok(zhRes.renderedHtml.includes('亿美元') && !zhRes.renderedHtml.includes('万美元'), `Expected 亿美元 in ${label}`);
  assert.ok(zhRes.renderedHtml.includes('−6.99<small>亿美元</small>'), `Expected −6.99 亿美元 cumulative total in ${label}`);
  assert.equal(zhRes.getNode('[data-dc-value]').textContent, '+1.48亿美元');
  const sheetHtmlZh = zhRes.getNode('.dc-sheet').innerHTML;
  assert.ok(sheetHtmlZh.includes('+0.78') && sheetHtmlZh.includes('+0.68') && sheetHtmlZh.includes('+0.02') && sheetHtmlZh.includes('+1.48'));
  assert.ok(sheetHtmlZh.includes('+0.07') && sheetHtmlZh.includes('+&lt;0.01') && sheetHtmlZh.includes('>0<') && sheetHtmlZh.includes('>—<'));
  const svgHtmlZh = zhRes.getNode('.dc-chart').innerHTML;
  assert.ok(svgHtmlZh.includes('>+2.82<') && svgHtmlZh.includes('>−2.17<') && svgHtmlZh.includes('>+1.48<'), `Bar labels must be 2-decimal 亿美元 in ${label}`);

  // English mode: USD M (1e6) preserved
  const enRes = runDailyCard('en');
  assert.ok(enRes.renderedHtml.includes('USD M'), `Expected USD M in EN mode for ${label}`);
  assert.equal(enRes.getNode('[data-dc-value]').textContent, '+147.87USD M');
}

console.log('PASS v264_regression: block details, sparkline closes, 24h range, mobile a11y, lazy funding, i18n, CI & 亿美元 charts');
