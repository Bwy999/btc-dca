#!/usr/bin/env node
// Batch 3 regression suite verifying:
// a) Dead WebGL2 Liquid Glass code & its MutationObserver are completely gone from source/index.html and assets/ext-bundle.*.js, reducing ext-bundle size significantly
// b) #priceProbCard lazy-gating: Deribit option-chain polling does NOT fire when dataset.tab === "now", and DOES fire when switching to dataset.tab === "value" (and manual #ppRefreshBtn still works)
// c) CSP <meta http-equiv="Content-Security-Policy"> is present in index.html, vhe.html, dca.html, ahr999.html, and old-coins.html with object-src 'none' and base-uri 'self'
// d) sw.js precaches/warms ASSETS and OPTIONAL_ASSETS WITHOUT { cache: "reload" } while keeping no-store on ./index.html and reload on CORE.slice(2), and checks against text/html before assetCache.put
// e) tools/build.py minify_js uses deterministic pure Python stdlib (no shutil.which("terser")), strips JS comments while preserving /*CYCLE_SEED*/ & /*EXT_SEP*/ and regex/string literals, and build.py join roundtrips cleanly
// f) CI & ops hardening: funding-rate.yaml has no ${{ github.event.inputs... }} inside run:, site-patrol.yaml caches ~/.cache/ms-playwright, precompute_illiquid.py has no Google-Agent UA, cascade_audit.py --help & check_deploy.py --help exit 0 cleanly, notify.py strips CR/LF & encodes non-ASCII Click URLs, and deploy_zip.py blocks zip-slip traversal (../evil.txt)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { execFileSync, spawnSync } from 'node:child_process';

const BATCH2_EXT_BUNDLE_BYTES = 804430;

const srcHtml = fs.readFileSync('source/index.html', 'utf8');
const distHtml = fs.readFileSync('index.html', 'utf8');
const swJs = fs.readFileSync('sw.js', 'utf8');

let passed = 0;
async function check(name, fn) {
  await fn();
  passed++;
}

function splitHeadBody(html, label) {
  const headEnd = html.indexOf('</head>');
  const bodyStart = html.indexOf('<body');
  assert.ok(headEnd > 0 && bodyStart > headEnd, `${label}: valid </head> and <body> positions`);
  return {
    head: html.slice(0, headEnd),
    body: html.slice(bodyStart),
  };
}

// ============================================================================
// Suite (a): Dead WebGL2 Liquid Glass removal & ext-bundle size reduction
// ============================================================================
await check('a) Dead WebGL2 Liquid Glass code & its MutationObserver are gone from source/index.html and ext-bundle.*.js, reducing size significantly', () => {
  const extMatch = distHtml.match(/window\.EXT_SRC="(assets\/ext-bundle\.[0-9a-f]{10}\.js)"/);
  assert.ok(extMatch, 'index.html defines window.EXT_SRC pointing to hashed ext-bundle');
  const extPath = extMatch[1];
  assert.ok(fs.existsSync(extPath), `${extPath} exists on disk`);
  const extCode = fs.readFileSync(extPath, 'utf8');

  const deadWebglMarkers = [
    '#version 300 es',
    "getContext('webgl2'",
    'getContext("webgl2"',
    'webglcontextlost',
    'UNPACK_FLIP_Y_WEBGL',
    '[liquid-glass] shader failed to compile',
    '__SG_DISABLE_WEBGL2',
    'MutationObserver(invalidateAll)',
  ];

  for (const marker of deadWebglMarkers) {
    assert.equal(srcHtml.includes(marker), false, `source/index.html must NOT contain dead WebGL2 marker: ${marker}`);
    assert.equal(extCode.includes(marker), false, `${extPath} must NOT contain dead WebGL2 marker: ${marker}`);
  }

  const extBytes = Buffer.byteLength(extCode, 'utf8');
  const savedBytes = BATCH2_EXT_BUNDLE_BYTES - extBytes;
  assert.ok(
    savedBytes >= 70000,
    `Expected ext-bundle size to drop by >= 70 KB from Batch 2 (${BATCH2_EXT_BUNDLE_BYTES} B), got ${extBytes} B (saved ${savedBytes} B)`
  );

  const extFiles = fs.readdirSync('assets').filter(f => /^ext-bundle\.[0-9a-f]{10}\.js$/.test(f));
  assert.equal(extFiles.length, 1, `Expected exactly 1 ext-bundle.*.js in assets/, found: ${extFiles.join(', ')}`);
});

// ============================================================================
// Suite (b): #priceProbCard lazy-gating on dataset.tab === "value"
// ============================================================================
await check('b) #priceProbCard lazy-gates Deribit polling off "now" tab, fetches immediately on switching to "value", and preserves manual #ppRefreshBtn', async () => {
  const markerIdx = srcHtml.indexOf('var LS_KEY="btc_price_prob_v1"');
  assert.ok(markerIdx > 0, '#priceProbCard script found in source/index.html');
  const scriptStart = srcHtml.lastIndexOf('<script>', markerIdx) + '<script>'.length;
  const scriptEnd = srcHtml.indexOf('</script>', markerIdx);
  assert.ok(scriptStart > 0 && scriptEnd > scriptStart, 'valid <script> bounds for #priceProbCard');
  const ppCode = srcHtml.slice(scriptStart, scriptEnd);

  function makeMockEl(id, tagName = 'DIV') {
    const attrs = new Map([['id', id]]);
    const listeners = new Map();
    const classes = new Set();
    const el = {
      id,
      tagName,
      nodeType: 1,
      value: '',
      min: '',
      placeholder: '',
      textContent: '',
      innerHTML: '',
      style: {},
      get className() { return [...classes].join(' '); },
      set className(v) {
        classes.clear();
        String(v || '').split(/\s+/).filter(Boolean).forEach(c => classes.add(c));
      },
      classList: {
        add(...cs) { cs.forEach(c => c && classes.add(c)); },
        remove(...cs) { cs.forEach(c => classes.delete(c)); },
        contains(c) { return classes.has(c); },
        toggle(c, force) {
          const next = force !== undefined ? !!force : !classes.has(c);
          if (next) classes.add(c); else classes.delete(c);
          return next;
        },
      },
      setAttribute(k, v) { attrs.set(k.toLowerCase(), String(v)); },
      getAttribute(k) { return attrs.has(k.toLowerCase()) ? attrs.get(k.toLowerCase()) : null; },
      removeAttribute(k) { attrs.delete(k.toLowerCase()); },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
      dispatchEvent(ev) {
        const list = listeners.get(ev.type) || [];
        for (const fn of list) fn.call(el, ev);
      },
      click() {
        this.dispatchEvent({ type: 'click', target: el, preventDefault() {}, stopPropagation() {} });
      },
      querySelector() { return null; },
      querySelectorAll() { return []; },
      closest() { return null; },
    };
    return el;
  }

  const ids = [
    'priceProbCard', 'ppRefreshBtn', 'ppPeriods', 'ppDateRow', 'ppDateInput',
    'ppTargetInput', 'ppSrcTag', 'ppStaleBar', 'ppSpotVal', 'ppLadderSub',
    'ppResDesc', 'ppResProb', 'ppResPct', 'ppResFill', 'ppResSub',
    'ppPolyRow', 'ppPolyLabel', 'ppPolyVal', 'ppLadder', 'ppFootMeta', 'ppFootTime',
  ];
  const byId = new Map(ids.map(id => [id, makeMockEl(id, id === 'ppRefreshBtn' ? 'BUTTON' : 'DIV')]));

  const docObservers = [];
  const docElAttrs = new Map([['data-tab', 'now']]);
  const notifyDocAttr = (attrName) => {
    for (const obs of docObservers) {
      if (!obs.filter || obs.filter.includes(attrName)) {
        obs.cb([{ type: 'attributes', attributeName: attrName }]);
      }
    }
  };
  const documentElement = {
    lang: 'zh-CN',
    style: {},
    getAttribute(k) { return docElAttrs.has(k) ? docElAttrs.get(k) : null; },
    setAttribute(k, v) {
      docElAttrs.set(k, String(v));
      notifyDocAttr(k);
    },
    dataset: new Proxy({}, {
      get(_, prop) {
        if (prop === 'tab') return docElAttrs.get('data-tab');
        return docElAttrs.get('data-' + String(prop));
      },
      set(_, prop, val) {
        const attr = prop === 'tab' ? 'data-tab' : 'data-' + String(prop);
        docElAttrs.set(attr, String(val));
        notifyDocAttr(attr);
        return true;
      },
    }),
  };

  const winListeners = new Map();
  const docListeners = new Map();
  const intervals = [];
  const requestedUrls = [];
  const deribitUrls = [];

  class FakeEvent {
    constructor(type, init = {}) {
      this.type = type;
      this.detail = init.detail ?? null;
    }
  }

  class FakeMutationObserver {
    constructor(cb) { this.cb = cb; this.filter = null; }
    observe(target, opts = {}) {
      if (target === documentElement) {
        this.filter = opts.attributeFilter || null;
        docObservers.push(this);
      }
    }
    disconnect() {}
  }

  const nowMs = Date.UTC(2026, 11, 25, 6, 0, 0);
  const mockDeribitOptions = [
    { instrument_name: 'BTC-29JAN27-95000-C', mark_iv: 62, underlying_price: 96000, open_interest: 250 },
    { instrument_name: 'BTC-29JAN27-96000-C', mark_iv: 61, underlying_price: 96000, open_interest: 310 },
    { instrument_name: 'BTC-26MAR27-96000-C', mark_iv: 64, underlying_price: 96500, open_interest: 420 },
    { instrument_name: 'BTC-26MAR27-98000-C', mark_iv: 63, underlying_price: 96500, open_interest: 390 },
  ];

  async function mockResponder(url) {
    const u = String(url);
    requestedUrls.push(u);
    if (u.includes('deribit.com')) deribitUrls.push(u);
    if (u.includes('get_index_price')) return { result: { index_price: 96000 } };
    if (u.includes('get_book_summary_by_currency')) return { result: mockDeribitOptions };
    if (u.includes('polymarket.com')) return [];
    return {};
  }

  const document = {
    readyState: 'complete',
    visibilityState: 'visible',
    documentElement,
    getElementById(id) { return byId.get(id) || null; },
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    dispatchEvent(ev) {
      const list = docListeners.get(ev.type) || [];
      for (const fn of list) fn.call(document, ev);
    },
  };

  const windowObj = {
    BTC_LANG: 'zh',
    document,
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push(fn);
    },
    dispatchEvent(ev) {
      const list = winListeners.get(ev.type) || [];
      for (const fn of list) fn.call(windowObj, ev);
    },
  };

  const store = new Map();
  const sandbox = vm.createContext({
    window: windowObj,
    document,
    localStorage: {
      getItem: k => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
    },
    MutationObserver: FakeMutationObserver,
    Event: FakeEvent,
    CustomEvent: FakeEvent,
    tryFetch: (url) => mockResponder(url),
    fetch: async (url) => ({
      ok: true,
      status: 200,
      json: async () => mockResponder(url),
    }),
    setInterval(fn, ms) {
      intervals.push({ fn, ms });
      return intervals.length;
    },
    clearInterval() {},
    setTimeout(fn) { return 0; },
    clearTimeout() {},
    requestAnimationFrame(fn) { fn(); return 1; },
    console, Math, Date, Number, String, Object, Array, JSON, Promise, RegExp, Error, isFinite, parseFloat, parseInt,
  });

  async function flushAsync() {
    for (let i = 0; i < 12; i++) await Promise.resolve();
  }

  vm.runInContext(ppCode, sandbox);
  await flushAsync();

  // 1) Initial load on default "now" tab MUST NOT poll Deribit
  assert.equal(deribitUrls.length, 0, `Expected 0 Deribit calls on initial "now" tab boot, got: ${deribitUrls.join(', ')}`);
  assert.ok(windowObj.__sgPriceProb && typeof windowObj.__sgPriceProb.firstPassageProb === 'function', 'window.__sgPriceProb math API preserved');

  // 2) 60s periodic timer tick while still on "now" tab MUST NOT poll Deribit
  assert.ok(intervals.length >= 1, '#priceProbCard registers 60s auto-refresh interval');
  for (const it of intervals) it.fn();
  await flushAsync();
  assert.equal(deribitUrls.length, 0, '60s interval tick on "now" tab must NOT poll Deribit');

  // 3) Switching to "value" while tab is hidden MUST NOT poll until visible
  document.visibilityState = 'hidden';
  documentElement.dataset.tab = 'value';
  windowObj.dispatchEvent(new FakeEvent('tab-navigation', { detail: { tab: 'value' } }));
  document.dispatchEvent(new FakeEvent('tab-navigation', { detail: { tab: 'value' } }));
  for (const it of intervals) it.fn();
  await flushAsync();
  assert.equal(deribitUrls.length, 0, 'Hidden document on "value" tab must NOT poll Deribit');

  // 4) Becoming visible / navigating to "value" tab while visible immediately fetches Deribit
  document.visibilityState = 'visible';
  document.dispatchEvent(new FakeEvent('visibilitychange'));
  windowObj.dispatchEvent(new FakeEvent('tab-navigation', { detail: { tab: 'value' } }));
  await flushAsync();
  assert.ok(
    deribitUrls.some(u => u.includes('get_index_price')) && deribitUrls.some(u => u.includes('get_book_summary_by_currency')),
    `Switching to visible "value" tab must fetch Deribit index + option book, got: ${deribitUrls.join(', ')}`
  );
  assert.equal(byId.get('ppSpotVal').textContent, '$96,000.00', '#priceProbCard renders live Deribit spot after switching to "value" tab');

  // 5) 60s periodic timer tick while on visible "value" tab DOES poll Deribit
  deribitUrls.length = 0;
  for (const it of intervals) it.fn();
  await flushAsync();
  assert.ok(deribitUrls.length >= 2, '60s periodic refresh on visible "value" tab polls Deribit');

  // 6) Manual #ppRefreshBtn click still works unconditionally (even if dataset.tab === "now")
  deribitUrls.length = 0;
  documentElement.dataset.tab = 'now';
  byId.get('ppRefreshBtn').click();
  await flushAsync();
  assert.ok(deribitUrls.length >= 2, 'Manual #ppRefreshBtn click must refresh Deribit unconditionally');
});

// ============================================================================
// Suite (c): Content-Security-Policy <meta> across all 5 HTML pages (+ sources)
// ============================================================================
await check('c) CSP <meta http-equiv="Content-Security-Policy"> present in index.html, vhe.html, dca.html, ahr999.html, and old-coins.html with object-src \'none\' and base-uri \'self\'', () => {
  const pages = [
    'index.html',
    'vhe.html',
    'dca.html',
    'ahr999.html',
    'old-coins.html',
    'source/index.html',
    'source/vhe.html',
  ];

  for (const page of pages) {
    assert.ok(fs.existsSync(page), `${page} exists`);
    const html = fs.readFileSync(page, 'utf8');
    const { head } = splitHeadBody(html, page);
    const metaMatch = head.match(/<meta\b[^>]*\bhttp-equiv=["']Content-Security-Policy["'][^>]*>/i);
    assert.ok(metaMatch, `${page}: <head> must contain <meta http-equiv="Content-Security-Policy">`);
    const contentMatch = metaMatch[0].match(/\bcontent=(?:"([^"]+)"|'([^']+)')/i);
    assert.ok(contentMatch, `${page}: CSP meta tag must have non-empty content attribute`);
    const csp = contentMatch[1] || contentMatch[2];

    const directives = new Map();
    for (const rawDir of csp.split(';')) {
      const parts = rawDir.trim().split(/\s+/).filter(Boolean);
      if (parts.length > 0) {
        directives.set(parts[0].toLowerCase(), parts.slice(1));
      }
    }

    assert.deepEqual(directives.get('object-src'), ["'none'"], `${page}: CSP must enforce object-src 'none'`);
    assert.deepEqual(directives.get('base-uri'), ["'self'"], `${page}: CSP must enforce base-uri 'self'`);
    assert.ok(directives.get('default-src')?.includes("'self'"), `${page}: CSP default-src must include 'self'`);
    assert.ok(
      directives.get('script-src')?.includes("'self'") && directives.get('script-src')?.includes("'unsafe-inline'"),
      `${page}: CSP script-src must allow 'self' and 'unsafe-inline'`
    );
    assert.ok(
      directives.get('style-src')?.includes("'self'") && directives.get('style-src')?.includes("'unsafe-inline'"),
      `${page}: CSP style-src must allow 'self' and 'unsafe-inline'`
    );
    assert.ok(
      directives.get('connect-src')?.includes("'self'") && directives.get('connect-src')?.includes('https:'),
      `${page}: CSP connect-src must allow 'self' and https:`
    );
  }
});

// ============================================================================
// Suite (d): sw.js HTTP-cache-friendly immutable asset precache/warm & text/html guard
// ============================================================================
await check('d) sw.js precaches/warms ASSETS and OPTIONAL_ASSETS without { cache: "reload" }, preserves no-store on index.html & reload on CORE.slice(2), and guards against text/html', async () => {
  // Execute sw.js install handler in an isolated VM to verify exact fetch cache modes and text/html rejection
  function createSwSandbox(customResponder) {
    const listeners = new Map();
    const fetchLog = [];
    const cacheBuckets = new Map();

    class MockHeaders {
      constructor(init = {}) {
        this._map = new Map();
        for (const [k, v] of Object.entries(init)) this._map.set(k.toLowerCase(), String(v));
      }
      get(k) { return this._map.get(String(k).toLowerCase()) ?? null; }
    }

    class MockRequest {
      constructor(input, init = {}) {
        if (input instanceof MockRequest) {
          this.url = input.url;
          this.cache = init.cache !== undefined ? init.cache : input.cache;
          this.method = init.method || input.method || 'GET';
          this.mode = init.mode || input.mode || 'cors';
        } else {
          this.url = String(input);
          this.cache = init.cache;
          this.method = init.method || 'GET';
          this.mode = init.mode || 'cors';
        }
      }
    }

    class MockResponse {
      constructor(body = '', init = {}) {
        this._body = String(body);
        this.status = init.status ?? 200;
        this.ok = this.status >= 200 && this.status < 300;
        this.type = init.type || 'basic';
        this.headers = init.headers instanceof MockHeaders ? init.headers : new MockHeaders(init.headers || {});
      }
      clone() {
        return new MockResponse(this._body, { status: this.status, type: this.type, headers: this.headers });
      }
      async text() { return this._body; }
      static error() { return new MockResponse('', { status: 0, type: 'error' }); }
    }

    async function mockFetch(input, init = {}) {
      const url = input instanceof MockRequest ? input.url : String(input);
      const cacheMode = init.cache !== undefined ? init.cache : (input instanceof MockRequest ? input.cache : undefined);
      fetchLog.push({ url, cacheMode });
      return customResponder(url, cacheMode, MockResponse);
    }

    class MockCache {
      constructor() { this.entries = new Map(); }
      _key(req) { return req instanceof MockRequest ? req.url : String(req); }
      async match(req) { return this.entries.get(this._key(req)) || undefined; }
      async put(req, res) { this.entries.set(this._key(req), res); }
      async add(req) {
        const res = await mockFetch(req);
        if (!res.ok) throw new Error(`cache.add failed for ${this._key(req)}`);
        await this.put(req, res);
      }
      async keys() { return [...this.entries.keys()].map(u => new MockRequest(u)); }
      async delete(req) { return this.entries.delete(this._key(req)); }
    }

    const caches = {
      async open(name) {
        if (!cacheBuckets.has(name)) cacheBuckets.set(name, new MockCache());
        return cacheBuckets.get(name);
      },
      async keys() { return [...cacheBuckets.keys()]; },
      async delete(name) { return cacheBuckets.delete(name); },
    };

    const selfObj = {
      registration: { scope: 'https://9992100.xyz/btc/' },
      location: { origin: 'https://9992100.xyz' },
      clients: { async claim() {} },
      async skipWaiting() {},
      addEventListener(type, fn) { listeners.set(type, fn); },
    };

    const ctx = vm.createContext({
      self: selfObj,
      caches,
      Request: MockRequest,
      Response: MockResponse,
      Headers: MockHeaders,
      URL,
      fetch: mockFetch,
      setTimeout,
      clearTimeout,
      Promise, Set, Map, Array, Object, String, RegExp, Error, Math, JSON,
    });
    vm.runInContext(swJs, ctx);
    return { listeners, fetchLog, cacheBuckets };
  }

  const swBuildMatch = swJs.match(/const SW_BUILD\s*=\s*"([^"]+)"/);
  assert.ok(swBuildMatch, 'SW_BUILD found in sw.js');
  const swBuild = swBuildMatch[1];

  // Run 1: Normal install — verify cache modes across ./index.html, CORE.slice(2), ASSETS, OPTIONAL_ASSETS
  const run1 = createSwSandbox((url, _mode, MockResponse) => {
    if (url === './index.html') {
      return new MockResponse(`<!doctype html><script>const BUILD_ID="${swBuild}";</script>`, {
        status: 200,
        headers: { 'content-type': 'text/html; charset=utf-8' },
      });
    }
    const ct = url.endsWith('.css')
      ? 'text/css; charset=utf-8'
      : url.endsWith('.js')
        ? 'application/javascript; charset=utf-8'
        : url.endsWith('.html')
          ? 'text/html; charset=utf-8'
          : 'application/octet-stream';
    return new MockResponse('/* ok */', { status: 200, headers: { 'content-type': ct } });
  });

  let installPromise = null;
  run1.listeners.get('install')({ waitUntil: p => { installPromise = p; } });
  assert.ok(installPromise, 'sw.js install listener called event.waitUntil');
  await installPromise;

  const indexFetch = run1.fetchLog.find(x => x.url === './index.html');
  assert.ok(indexFetch, 'install fetched ./index.html');
  assert.equal(indexFetch.cacheMode, 'no-store', './index.html must keep { cache: "no-store" }');

  for (const coreUrl of ['./ahr999.html', './old-coins.html', './dca.html', './vhe.html', './apple-touch-icon.png', './btc-logo.png', './manifest.webmanifest']) {
    const f = run1.fetchLog.find(x => x.url === coreUrl);
    assert.ok(f, `install fetched CORE entry ${coreUrl}`);
    assert.equal(f.cacheMode, 'reload', `unhashed CORE entry ${coreUrl} must keep { cache: "reload" }`);
  }

  const assetFetches = run1.fetchLog.filter(x => x.url.startsWith('./assets/'));
  assert.ok(assetFetches.length >= 8, `Expected hashed ASSETS + warm OPTIONAL_ASSETS fetches, got ${assetFetches.length}`);
  for (const af of assetFetches) {
    assert.notEqual(af.cacheMode, 'reload', `Hashed immutable asset ${af.url} must NOT use { cache: "reload" } (got: ${af.cacheMode})`);
    assert.notEqual(af.cacheMode, 'no-store', `Hashed immutable asset ${af.url} must NOT use { cache: "no-store" } (got: ${af.cacheMode})`);
  }

  // Run 2: SPA text/html fallback poisoning check during install for both OPTIONAL_ASSETS and ASSETS
  const run2 = createSwSandbox((url, _mode, MockResponse) => {
    if (url === './index.html') {
      return new MockResponse(`<!doctype html><script>const BUILD_ID="${swBuild}";</script>`, {
        status: 200,
        headers: { 'content-type': 'text/html; charset=utf-8' },
      });
    }
    if (url.includes('/ext-bundle.')) {
      // Simulate server returning 200 text/html fallback page for an optional hashed JS bundle
      return new MockResponse('<!doctype html><html>404 fallback</html>', {
        status: 200,
        headers: { 'content-type': 'text/html; charset=utf-8' },
      });
    }
    return new MockResponse('/* valid asset */', {
      status: 200,
      headers: { 'content-type': 'application/javascript; charset=utf-8' },
    });
  });

  let installP2 = null;
  run2.listeners.get('install')({ waitUntil: p => { installP2 = p; } });
  await installP2;
  const assetBucket2 = [...run2.cacheBuckets.entries()].find(([k]) => k.endsWith(':assets'))?.[1];
  assert.ok(assetBucket2, 'ASSET_CACHE opened during install');
  const poisonedExt = [...assetBucket2.entries.keys()].find(u => u.includes('/ext-bundle.'));
  assert.equal(poisonedExt, undefined, 'sw.js install MUST NOT store text/html response in ASSET_CACHE for OPTIONAL_ASSETS');

  // Run 3: Required ASSETS returning text/html MUST NOT poison ASSET_CACHE (and should fail/reject or refuse to cache)
  const run3 = createSwSandbox((url, _mode, MockResponse) => {
    if (url === './index.html') {
      return new MockResponse(`<!doctype html><script>const BUILD_ID="${swBuild}";</script>`, {
        status: 200,
        headers: { 'content-type': 'text/html; charset=utf-8' },
      });
    }
    if (url.includes('/app.') && url.endsWith('.js')) {
      return new MockResponse('<!doctype html><html>SPA fallback</html>', {
        status: 200,
        headers: { 'content-type': 'text/html; charset=utf-8' },
      });
    }
    return new MockResponse('/* valid */', {
      status: 200,
      headers: { 'content-type': 'application/javascript; charset=utf-8' },
    });
  });
  let installP3 = null;
  run3.listeners.get('install')({ waitUntil: p => { installP3 = p; } });
  let run3Rejected = false;
  try {
    await installP3;
  } catch {
    run3Rejected = true;
  }
  const assetBucket3 = [...run3.cacheBuckets.entries()].find(([k]) => k.endsWith(':assets'))?.[1];
  const poisonedApp = assetBucket3 ? [...assetBucket3.entries.keys()].find(u => u.includes('/app.') && u.endsWith('.js')) : undefined;
  assert.equal(poisonedApp, undefined, 'sw.js install MUST NOT store text/html response in ASSET_CACHE for required ASSETS');
  assert.equal(run3Rejected, true, 'sw.js install should reject when a required ASSETS fetch returns text/html instead of JS/CSS');
});

// ============================================================================
// Suite (e): tools/build.py deterministic stdlib minify_js & clean join roundtrip
// ============================================================================
await check('e) tools/build.py minify_js uses pure Python stdlib (no terser), strips JS comments while preserving markers & literals, and build.py join roundtrips cleanly', () => {
  const buildPy = fs.readFileSync('tools/build.py', 'utf8');
  assert.equal(/shutil\.which\(\s*["']terser["']\s*\)/.test(buildPy), false, 'tools/build.py must not look up external terser binary');
  assert.equal(/\bterser\b/i.test(buildPy), false, 'tools/build.py must have zero terser dependency');

  const sampleJs = [
    '// Leading line comment that must be stripped',
    '/* Leading block comment */',
    'const url1 = "https://9992100.xyz/btc/ // keep /* keep */";',
    "const url2 = 'http://example.com/a//b/*c*/';",
    'const tpl = `template // keep ${1 + /* inner comment */ 2} /* keep */`;',
    'function testRegex(s, x) {',
    '  const r1 = /^https?:\\/\\/[^/]+\\/[*a-z]+/i; // trailing comment after regex',
    '  const r2 = /[/]/g;',
    '  const div = x / 2; /* trailing block comment */',
    '  return [r1.test(s), (s.match(r2) || []).length, div];',
    '}',
    'const asiA = 10/* multiline block',
    'comment across newline must preserve ASI */const asiB = 20;',
    '/*CYCLE_SEED*/',
    '/*EXT_SEP*/',
    'window.__out = { url1, url2, tpl, res: testRegex("https://foo.com/*abc", 14), sum: asiA + asiB };',
  ].join('\n');

  const pySnippet = [
    'import sys; sys.path.insert(0, "tools")',
    'import build',
    'src = sys.stdin.read()',
    'm1 = build.minify_js(src)',
    'm2 = build.minify_js(src)',
    'assert m1 == m2, "minify_js must be 100% deterministic"',
    'sys.stdout.write(m1)',
  ].join('; ');

  const minified = execFileSync('python3', ['-c', pySnippet], {
    input: sampleJs,
    encoding: 'utf8',
  });

  assert.equal(minified.includes('Leading line comment'), false, 'single-line comments stripped');
  assert.equal(minified.includes('Leading block comment'), false, 'multi-line block comments stripped');
  assert.equal(minified.includes('trailing comment after regex'), false, 'comment after regex stripped');
  assert.equal(minified.includes('trailing block comment'), false, 'block comment after division stripped');
  assert.ok(minified.includes('/*CYCLE_SEED*/'), '/*CYCLE_SEED*/ marker preserved verbatim');
  assert.ok(minified.includes('/*EXT_SEP*/'), '/*EXT_SEP*/ marker preserved verbatim');

  // Execute the minified JS in Node VM to prove 100% runtime equivalence (strings, templates, regexes, division, ASI)
  const ctx = vm.createContext({ window: {} });
  vm.runInContext(minified, ctx);
  assert.equal(ctx.window.__out.url1, 'https://9992100.xyz/btc/ // keep /* keep */');
  assert.equal(ctx.window.__out.url2, 'http://example.com/a//b/*c*/');
  assert.equal(ctx.window.__out.tpl, 'template // keep 3 /* keep */');
  assert.deepEqual(Array.from(ctx.window.__out.res), [true, 3, 7]);
  assert.equal(ctx.window.__out.sum, 30);

  // Full split -> join roundtrip in temp dir passes check_deploy.py and syntax_check.py
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sg_b3_build_'));
  try {
    const distOut = path.join(tmpDir, 'dist');
    const joinedOut = path.join(tmpDir, 'joined.html');
    execFileSync('python3', ['tools/build.py', 'split', 'source/index.html', distOut], { encoding: 'utf8' });
    assert.equal(
      spawnSync('python3', ['tools/check_deploy.py', distOut, '--require-ledger'], { encoding: 'utf8' }).status,
      0,
      'out-of-tree split passes check_deploy.py --require-ledger'
    );
    execFileSync('python3', ['tools/build.py', 'join', distOut, joinedOut], { encoding: 'utf8' });
    const synRes = spawnSync('python3', ['tests/syntax_check.py', joinedOut], { encoding: 'utf8' });
    assert.equal(synRes.status, 0, `build.py join output failed syntax_check.py:\n${synRes.stdout}\n${synRes.stderr}`);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// ============================================================================
// Suite (f): CI & Ops Hardening (workflows, UA, CLI --help, notify.py, deploy_zip.py zip-slip)
// ============================================================================
await check('f) CI & ops hardening: funding-rate.yaml env safety, site-patrol cache, illiquid UA, CLI --help, notify.py header sanitization & deploy_zip.py zip-slip block', () => {
  // 1) funding-rate.yaml: zero ${{ github.event.inputs... }} inside run: blocks + INPUT_MODE env allowlist
  const fundingYaml = fs.readFileSync('.github/workflows/funding-rate.yaml', 'utf8');
  const runSections = fundingYaml.split(/\n\s*-\s+/).filter(step => /\brun:\s*\|?/.test(step));
  assert.ok(runSections.length >= 2, 'funding-rate.yaml contains run: steps');
  for (const step of runSections) {
    const runPart = step.slice(step.indexOf('run:'));
    assert.equal(
      /\$\{\{\s*github\.event\.inputs\b/.test(runPart),
      false,
      `funding-rate.yaml must NOT interpolate github.event.inputs inside run::\n${runPart}`
    );
  }
  assert.ok(/INPUT_MODE\s*:/.test(fundingYaml), 'funding-rate.yaml passes INPUT_MODE via env:');

  // 2) site-patrol.yaml: caches ~/.cache/ms-playwright
  const patrolYaml = fs.readFileSync('.github/workflows/site-patrol.yaml', 'utf8');
  assert.ok(patrolYaml.includes('actions/cache@v4'), 'site-patrol.yaml uses actions/cache@v4');
  assert.ok(patrolYaml.includes('~/.cache/ms-playwright'), 'site-patrol.yaml caches ~/.cache/ms-playwright');

  // 3) precompute_illiquid.py: no spoofed Google-Agent UA
  const illiquidPy = fs.readFileSync('tools/precompute_illiquid.py', 'utf8');
  assert.equal(/Google-Agent/i.test(illiquidPy), false, 'precompute_illiquid.py must not spoof Google-Agent');
  assert.equal(/developers\.google\.com\/crawling/i.test(illiquidPy), false, 'precompute_illiquid.py must not reference Google crawler docs');

  // 4) cascade_audit.py --help & check_deploy.py --help exit 0 cleanly (and no-arg cascade_audit.py does not crash with Traceback)
  for (const script of ['tools/cascade_audit.py', 'tools/check_deploy.py']) {
    const helpRes = spawnSync('python3', [script, '--help'], { encoding: 'utf8' });
    assert.equal(helpRes.status, 0, `${script} --help must exit 0 (got ${helpRes.status}): ${helpRes.stderr}`);
    assert.ok(helpRes.stdout.trim().length > 20, `${script} --help prints usage docstring`);
  }
  const emptyCascade = spawnSync('python3', ['tools/cascade_audit.py'], { encoding: 'utf8' });
  assert.equal(emptyCascade.stderr.includes('Traceback'), false, `cascade_audit.py with no args must not crash with Traceback: ${emptyCascade.stderr}`);

  // 5) notify.py strips CR/LF and percent-encodes non-ASCII Click URLs
  const notifyCheckPy = [
    'import json, sys; sys.path.insert(0, "tools")',
    'import notify',
    '_, _, h1 = notify.build_ntfy_request("mytopic", "T", "B", url="https://9992100.xyz/btc/\\r\\nX-Injected: evil", token="tok123\\r\\nX-Evil: 1")',
    '_, _, h2 = notify.build_ntfy_request("mytopic", "T", "B", url="https://9992100.xyz/btc/老币?标签=稳定币#概览")',
    'print(json.dumps({"h1": h1, "h2": h2}, ensure_ascii=False))',
  ].join('; ');
  const notifyOut = JSON.parse(execFileSync('python3', ['-c', notifyCheckPy], { encoding: 'utf8' }));
  for (const [hk, hv] of Object.entries(notifyOut.h1)) {
    assert.equal(/[\r\n]/.test(hv), false, `notify.py header ${hk} must strip CR/LF: ${JSON.stringify(hv)}`);
  }
  const clickAscii = notifyOut.h2.Click;
  assert.ok(clickAscii && clickAscii.startsWith('https://9992100.xyz/btc/'), `Expected valid Click URL, got ${clickAscii}`);
  assert.equal(/[\r\n]/.test(clickAscii), false, 'Click header has no CR/LF');
  assert.ok(/^[\x20-\x7e]+$/.test(clickAscii), `Click header must be pure ASCII (percent-encoded) for urllib/http.client, got: ${clickAscii}`);
  assert.ok(clickAscii.includes('%'), `Non-ASCII characters in Click URL must be percent-encoded, got: ${clickAscii}`);

  // 6) deploy_zip.py blocks zip-slip path traversal (../evil.txt)
  const tmpZipTest = fs.mkdtempSync(path.join(os.tmpdir(), 'sg_b3_zipslip_'));
  const evilMarkerName = `sg_zipslip_evil_${process.pid}.txt`;
  const tmpEvilGlobal = path.join(os.tmpdir(), evilMarkerName);
  try {
    fs.rmSync(tmpEvilGlobal, { force: true });
    const repoSim = path.join(tmpZipTest, 'repo');
    fs.mkdirSync(path.join(repoSim, 'tools'), { recursive: true });
    fs.copyFileSync('tools/deploy_zip.py', path.join(repoSim, 'tools', 'deploy_zip.py'));

    const makeEvilZipPy = [
      'import sys, zipfile',
      'zp, evil_name = sys.argv[1], sys.argv[2]',
      'with zipfile.ZipFile(zp, "w") as zf:',
      '    zf.writestr("SatsGarden/index.html", "<!doctype html>")',
      '    zf.writestr("SatsGarden/sw.js", "// sw")',
      '    zf.writestr("SatsGarden/assets/app.0123456789.js", "// ok")',
      '    zf.writestr("../" + evil_name, "pwned")',
    ].join('\n');
    const evilZipPath = path.join(repoSim, 'SatsGarden_malicious.zip');
    execFileSync('python3', ['-c', makeEvilZipPy, evilZipPath, evilMarkerName], { encoding: 'utf8' });

    const dzRes = spawnSync('python3', ['tools/deploy_zip.py'], { cwd: repoSim, encoding: 'utf8' });
    assert.notEqual(dzRes.status, 0, `deploy_zip.py must reject zip-slip archive with non-zero exit code (output: ${dzRes.stdout}\n${dzRes.stderr})`);
    assert.equal(fs.existsSync(tmpEvilGlobal), false, 'zip-slip payload must NEVER be extracted outside temp dir');
    assert.equal(fs.existsSync(path.join(tmpZipTest, evilMarkerName)), false, 'zip-slip payload must NEVER escape into parent dir');
    assert.equal(fs.existsSync(path.join(repoSim, 'index.html')), false, 'deploy_zip.py must abort before copying files into repo');
  } finally {
    fs.rmSync(tmpEvilGlobal, { force: true });
    fs.rmSync(tmpZipTest, { recursive: true, force: true });
  }
});

console.log(`PASS batch3_regression.mjs: ${passed} suites passed`);
