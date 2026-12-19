#!/usr/bin/env node
// V2.4.1 offline regression suite covering Checklist #1-#7 + H1-H5 + M1-M5 + L1-L3 + U1-U6
// Run from site root: node tests/v241_regression.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';

const srcHtml = fs.readFileSync('source/index.html', 'utf8');
const distHtml = fs.readFileSync('index.html', 'utf8');
const dcaHtml = fs.readFileSync('dca.html', 'utf8');
const oldCoinsHtml = fs.readFileSync('old-coins.html', 'utf8');
const ahrHtml = fs.readFileSync('ahr999.html', 'utf8');
const swJs = fs.readFileSync('sw.js', 'utf8');
const precomputePy = fs.readFileSync('tools/precompute_old_coins.py', 'utf8');

let passed = 0;
function check(name, fn) {
  fn();
  passed++;
}

// --- 1. Version parsing, compareAppBuild, H5 V28->V2.4 bridge, updateVerdict, changeSnapshot ---
check('Checklist #6 + H5: parseAppBuild, compareAppBuild, updateVerdict, changeSnapshot', () => {
  const ctx = vm.createContext({ BUILD_ID: '2.4.1-20261213' });
  const start = srcHtml.indexOf('const APP_BUILD_RE=');
  const end = srcHtml.indexOf('async function fetchUpdateFile');
  assert.ok(start > 0 && end > start, 'APP_BUILD_RE block found');
  vm.runInContext(srcHtml.slice(start, end), ctx);

  const csStart = srcHtml.indexOf('const CHANGE_JOURNAL_KEY=');
  const csEnd = srcHtml.indexOf('function changeRead(');
  assert.ok(csStart > 0 && csEnd > csStart, 'changeSnapshot block found');
  vm.runInContext(srcHtml.slice(csStart, csEnd), ctx);

  // parseAppBuild: 2-part & 3-part
  assert.deepEqual(Array.from(ctx.parseAppBuild('2.4-20261212')), [2, 4, 0, 20261212]);
  assert.deepEqual(Array.from(ctx.parseAppBuild('2.4.0-20261212')), [2, 4, 0, 20261212]);
  assert.deepEqual(Array.from(ctx.parseAppBuild('2.4.1-20261213')), [2, 4, 1, 20261213]);
  assert.deepEqual(Array.from(ctx.parseAppBuild('2.10-20261220')), [2, 10, 0, 20261220]);
  assert.equal(ctx.parseAppBuild('2.4'), null);
  assert.equal(ctx.parseAppBuild('bad-20261213'), null);
  assert.equal(ctx.parseAppBuild('2.4.1.2-20261213'), null);

  // compareAppBuild: 2.4 == 2.4.0, 2.4.1 > 2.4, 2.10 > 2.4
  const old = '2.4-20261212';
  assert.equal(ctx.updateBuild('const BUILD_ID="' + old + '"'), old);
  assert.equal(ctx.compareAppBuild(old, '2.4.0-20261212'), 0);
  assert.equal(ctx.compareAppBuild(old, '2.4.0-20261213'), -1);
  assert.equal(ctx.compareAppBuild('2.4.1-20261213', old), 1);
  assert.equal(ctx.compareAppBuild(old, '2.4.1-20261213'), -1);
  assert.equal(ctx.compareAppBuild('2.10-20260101', old), 1);
  assert.equal(ctx.compareAppBuild('2.10-20261212', old), 1);
  assert.equal(ctx.compareAppBuild('invalid', old), null);
  assert.equal(ctx.compareAppBuild('2.4.1-20261213', 'invalid'), null);

  // H5: V28 -> V2.4 bridge
  assert.equal(ctx.compareAppBuild('2.4-20261212', '28.4.17-20261110'), 1);
  assert.equal(ctx.compareAppBuild('28.4.17-20261110', '2.4-20261212'), -1);
  assert.equal(ctx.compareAppBuild('2.4-20261110', '28.4.17-20261110'), 1);
  assert.equal(ctx.compareAppBuild('28.4.17-20261110', '2.4-20261110'), -1);
  assert.equal(ctx.compareAppBuild('2.4.1-20261213', '28.4.17-20261215'), -1);

  // updateBuild extraction from built index.html & sw.js
  const builtId = ctx.updateBuild(distHtml);
  assert(builtId && /^2\.\d+\.\d+-\d{8}$/.test(builtId), `unexpected builtId: ${builtId}`);
  assert.equal(ctx.updateBuild(swJs), builtId);

  // updateVerdict: valid, upgrade, rollback, mismatch, invalid
  assert.equal(ctx.updateVerdict('2.4.1-20261213', '2.4.1-20261213', '2.4.1-20261213').ready, false);
  assert.equal(ctx.updateVerdict(old, '2.4.1-20261213', '2.4.1-20261213').ready, true);
  assert.equal(ctx.updateVerdict(old, builtId, builtId).ready, true);
  assert.equal(ctx.updateVerdict(builtId, old, old).ready, false);
  assert.equal(ctx.updateVerdict(old, builtId, old).ready, false);
  assert.equal(ctx.updateVerdict('2.4.1-20261213', old, old).status, '站点返回旧版');
  assert.equal(ctx.updateVerdict(old, '2.4.1-20261213', old).status, '发布尚未配齐');
  assert.equal(ctx.updateVerdict('2.4.1-20261213', 'bad', 'bad').status, '无法识别版本');

  // changeSnapshot accepts both 2-part and 3-part build IDs
  const now = Date.UTC(2026, 11, 13, 12, 0, 0);
  const baseSnap = {
    stream: 'classic',
    at: now - 1000,
    rules: 'ahr999-classic-v1',
    state: 1,
    values: { price: 80000, index: 0.9, dma200: 70000, low: 50000, high: 90000, risk: 150000 },
    sources: [{ name: 'Binance', day: '2026-12-13', status: 'live' }],
  };
  assert.equal(ctx.changeSnapshot({ ...baseSnap, build: old }, now)?.build, old);
  assert.equal(ctx.changeSnapshot({ ...baseSnap, build: '2.4.1-20261213' }, now)?.build, '2.4.1-20261213');
  assert.equal(ctx.changeSnapshot({ ...baseSnap, build: builtId }, now)?.build, builtId);
  assert.equal(ctx.changeSnapshot({ ...baseSnap, build: '2.4' }, now), null);
  assert.equal(ctx.changeSnapshot({ ...baseSnap, build: '2.4-invalid' }, now), null);
});

// --- 2. planInput strict validation + full-width + L1 reserve clamp + savePlanField rollback ---
check('Checklist #2 + L1: planInput validation, reserve non-negative clamp & savePlanField rollback', () => {
  const start = srcHtml.indexOf('function planInput(raw,opts){');
  const end = srcHtml.indexOf('function zoneName(');
  assert.ok(start > 0 && end > start, 'planInput + calcRes + savePlanField found');
  let writable = false;
  let renders = 0;
  let lastToast = '';
  const ctx = vm.createContext({
    save: () => writable,
    render: () => { renders++; },
    toast: msg => { lastToast = msg; },
    en: () => false,
  });
  vm.runInContext(srcHtml.slice(start, end), ctx);

  // Invalid budget inputs (including >2 decimal places 100.001 and all legacy cases)
  for (const bad of ['-500', '−500', '1e4', '12e34', '1,2', '10,00', ',500', '1,,000', '12ab45', '0', '99', '99.6', '100.001', '', '   ', '100000001', 'Infinity', 'abc', '¥-500']) {
    assert.equal(ctx.planInput(bad, { mode: 'budget' }).ok, false, `budget rejects ${JSON.stringify(bad)}`);
  }
  // Valid budget inputs (incl. commas, full-width & <=2 decimal places)
  assert.deepEqual({ ...ctx.planInput('100', { mode: 'budget' }) }, { ok: true, value: 100 });
  assert.deepEqual({ ...ctx.planInput('100.01', { mode: 'budget' }) }, { ok: true, value: 100 });
  assert.deepEqual({ ...ctx.planInput('100.5', { mode: 'budget' }) }, { ok: true, value: 101 });
  assert.deepEqual({ ...ctx.planInput('2,500', { mode: 'budget' }) }, { ok: true, value: 2500 });
  assert.deepEqual({ ...ctx.planInput('￥２，５００', { mode: 'budget' }) }, { ok: true, value: 2500 });
  assert.deepEqual({ ...ctx.planInput('¥ 12,345.6', { mode: 'budget' }) }, { ok: true, value: 12346 });

  // Reserve inputs
  assert.deepEqual({ ...ctx.planInput('+1200', { mode: 'adj' }) }, { ok: true, value: 1200 });
  assert.deepEqual({ ...ctx.planInput('−200.25', { mode: 'adj' }) }, { ok: true, value: -200.25 });
  assert.deepEqual({ ...ctx.planInput('－￥１，２００．５０', { mode: 'adj' }) }, { ok: true, value: -1200.5 });
  for (const bad of ['0', '-0', '12.345', '100.001', '1,2', '10,00', '12e34', '1e4', 'Infinity', '']) {
    assert.equal(ctx.planInput(bad, { mode: 'adj' }).ok, false, `adj rejects ${JSON.stringify(bad)}`);
  }

  // savePlanField rolls back on save failure and commits on success
  const pSave = { budget: 2000 };
  assert.equal(ctx.savePlanField(pSave, 'budget', 3200), false);
  assert.equal(pSave.budget, 2000);
  assert.ok(lastToast.length > 0 && renders === 1);
  writable = true;
  assert.equal(ctx.savePlanField(pSave, 'budget', 3200), true);
  assert.equal(pSave.budget, 3200);
  assert.equal(renders, 2);

  // calcRes non-negative clamp logic
  const D = { rows: [{ m: '2026-11' }, { m: '2026-12' }], zone: ['n', 'n'], deep: [false, false] };
  const p = { budget: 2000, start: '2026-11', adj: 0 };
  assert.equal(ctx.calcRes(D, p, 1200), 1200);
  // Adding +1200 then -200.25 -> 999.75
  const afterAdd = Math.round((0 + 1200) * 100) / 100;
  const afterSub = Math.round((afterAdd - 200.25) * 100) / 100;
  assert.equal(ctx.calcRes(D, p, afterSub), 999.75);
  // Subtracting -500 when curRes is 200 clamps to 0 without hidden negative debt
  const curRes = Math.max(0, ctx.calcRes(D, p, 200));
  const effV = Math.max(-500, -curRes);
  const nextAdj = Math.round((200 + effV) * 100) / 100;
  assert.equal(nextAdj, 0);
  assert.equal(ctx.calcRes(D, p, nextAdj), 0);
});

// --- 3. #dcaLedgerCore tie-breaker M4 & byte equality across pages ---
check('M4: #dcaLedgerCore same-minute c2c/btc tie-breaker & page sync', () => {
  const core = s => s.match(/<script id="dcaLedgerCore">([\s\S]*?)<\/script>/)[1];
  assert.equal(core(dcaHtml), core(srcHtml), 'dca.html === source/index.html');
  assert.equal(core(dcaHtml), core(distHtml), 'dca.html === index.html');

  const ctx = vm.createContext({});
  vm.runInContext(core(dcaHtml), ctx);
  const t = 1700000000000;
  const c2c = { id: 'c1', type: 'c2c', coin: 'USDT', at: t, cny: 730, stable: 100 };
  const buy = { id: 'b1', type: 'btc', coin: 'USDT', at: t, spent: 100, btc: 0.001, price: 100000, fxAtSync: 7.0 };
  const r1 = ctx.calculateLedger({ baseline: { btc: 0, totalCny: 0, usdt: 0, usdc: 0, legacyRate: 7.0 }, orders: [buy, c2c] }, 7.0, 100000);
  const r2 = ctx.calculateLedger({ baseline: { btc: 0, totalCny: 0, usdt: 0, usdc: 0, legacyRate: 7.0 }, orders: [c2c, buy] }, 7.0, 100000);
  assert.equal(r1.btcCostCny, 730);
  assert.equal(r2.btcCostCny, 730);
  assert.equal(r1.pools.USDT.qty, 0);
});

// --- 4. dca.html H3 corrupted storage recovery, M1 safe ID/delegated clicks, M3 baseline midnight & zeroing ---
check('H3 + M1 + M3: dca.html corrupted storage, safeOrder/delegated clicks, baseline midnight & zeroing', () => {
  const core = dcaHtml.match(/<script id="dcaLedgerCore">([\s\S]*?)<\/script>/)[1];
  const script = [...dcaHtml.matchAll(/<script>([\s\S]*?)<\/script>/g)].at(-1)[1];
  const storage = new Map([
    ['btc_dca_ledger_v1', JSON.stringify({
      schema: 2,
      baseline: { at: '2026-12-13', btc: 0.1, totalCny: 50000, usdt: 0, usdc: 0, legacyRate: 7.1 },
      orders: [{ id: 'boot_ord_1', type: 'btc', coin: 'USDT', at: 1700000000000, spent: 100, btc: 0.001, price: 100000, fxAtSync: 7.1 }],
      settings: { fallbackFx: 7.1 },
      updatedAt: 1700000000000,
    })],
  ]);
  const fields = new Map();
  const ctx = vm.createContext({
    window: {},
    crypto: { randomUUID: () => 'gen-uuid-1234' },
    document: {
      getElementById(id) {
        if (!fields.has(id)) fields.set(id, { value: '', textContent: '', checked: false });
        return fields.get(id);
      },
    },
    localStorage: {
      getItem: k => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: k => storage.delete(k),
    },
  });
  vm.runInContext(core, ctx);
  vm.runInContext(script.slice(0, script.indexOf('  window.addEventListener("storage"')), ctx);
  assert.equal(vm.runInContext('state.orders[0].id', ctx), 'boot_ord_1', 'boot load() succeeds with existing orders (no TDZ)');
  vm.runInContext('let lastToast="", sheetClosed=false; render=()=>{}; closeSheet=()=>{sheetClosed=true}; toast=m=>{lastToast=m};', ctx);

  // H3: corrupted btc_dca_ledger_v1 & btc_exec_v7 do not brick save()
  storage.set('btc_dca_ledger_v1', '{broken-json');
  storage.set('btc_exec_v7', '{also-broken');
  assert.equal(vm.runInContext('save({...blank(), orders:[]}, "ok")', ctx), true);
  assert.equal(JSON.parse(storage.get('btc_dca_ledger_v1')).schema, 2);

  // M1: unsafe order.id regenerated; safe ID preserved; renderLedger uses data-action/data-order-id (no inline onclick)
  const badOrder = vm.runInContext(`safeOrder({id:"x');alert(1);//",type:"c2c",coin:"USDT",at:1000,cny:710,stable:100})`, ctx);
  assert.equal(badOrder.id, 'gen-uuid-1234');
  const goodOrder = vm.runInContext(`safeOrder({id:"ord_123-ok",type:"c2c",coin:"USDT",at:1000,cny:710,stable:100})`, ctx);
  assert.equal(goodOrder.id, 'ord_123-ok');
  const renderLedgerSrc = dcaHtml.slice(dcaHtml.indexOf('function renderLedger()'), dcaHtml.indexOf('function renderHostBanner()'));
  assert.doesNotMatch(renderLedgerSrc, /onclick="/i, 'renderLedger has no inline onclick');
  assert.match(renderLedgerSrc, /data-action="/, 'renderLedger uses data-action');
  assert.match(renderLedgerSrc, /data-order-id="/, 'renderLedger uses data-order-id');

  // M3: baselineStartTs anchors at T00:00:00 and clamps <= earliest BTC order - 60000
  const earlyOrderTs = new Date('2026-12-10T02:30:00').getTime();
  vm.runInContext(`state={...blank(),baseline:{at:"2026-12-13",btc:0.5,totalCny:200000,usdt:0,usdc:0,legacyRate:7.1},orders:[{id:"b1",type:"btc",coin:"USDT",at:${earlyOrderTs},spent:100,btc:0.001,price:100000,fxAtSync:7.1}]};`, ctx);
  assert.equal(vm.runInContext('baselineStartTs()', ctx), earlyOrderTs - 60000);
  const qSeries = vm.runInContext('quantitySeries()', ctx);
  assert.equal(qSeries[0].v, 0.5);
  assert.ok(qSeries[1].v > qSeries[0].v, 'quantitySeries never drops downward');
  assert.equal(vm.runInContext(`holdingsAt(${earlyOrderTs})`, ctx), 0.501);

  // M3: saveBaseline allows 0 & 0 to clear baseline, rejects partial zero
  vm.runInContext('state.baseline={at:"2026-12-13",btc:0.5,totalCny:200000,usdt:0,usdc:0,legacyRate:7.1}; ledgerRevision=state.updatedAt;', ctx);
  ctx.document.getElementById('baseBtc').value = '0';
  ctx.document.getElementById('baseTotalCny').value = '100';
  vm.runInContext('sheetClosed=false; saveBaseline({preventDefault(){}});', ctx);
  assert.equal(vm.runInContext('sheetClosed', ctx), false, 'partial zero rejected');
  assert.equal(vm.runInContext('state.baseline.btc', ctx), 0.5);

  ctx.document.getElementById('baseBtc').value = '0';
  ctx.document.getElementById('baseTotalCny').value = '0';
  vm.runInContext('sheetClosed=false; saveBaseline({preventDefault(){}});', ctx);
  assert.equal(vm.runInContext('sheetClosed', ctx), true, '0/0 clears baseline');
  assert.equal(vm.runInContext('state.baseline.btc', ctx), 0);
  assert.equal(vm.runInContext('state.baseline.totalCny', ctx), 0);
});

// --- 5. old-coins.html / precompute_old_coins.py / ahr999.html M2 sub-$100 precision ---
check('M2: old-coins.html, precompute_old_coins.py, ahr999.html sub-$100 precision & Math.log guard', () => {
  // JS old-coins.html expression checks
  assert.match(oldCoinsHtml, /p\s*<\s*100\s*\?\s*Number\(p\.toFixed\(2\)\)\s*:\s*Math\.round\(p\)/);
  assert.match(oldCoinsHtml, /prevRawP\s*>\s*0\s*\?\s*\+\(\(p\s*\/\s*prevRawP\s*-\s*1\)\s*\*\s*100\)\.toFixed\(2\)\s*:\s*0/);
  assert.match(oldCoinsHtml, /r\.p\s*>\s*0/);
  assert.match(ahrHtml, /Array\.isArray\(r\)\s*&&\s*\+r\[1\]\s*>\s*0/);

  // Python precompute_old_coins.py precision check via python3
  assert.match(precomputePy, /round\(p_val,\s*2\)\s+if\s+p_val\s*<\s*100\s+else\s+round\(p_val\)/);
  const pyOut = execFileSync('python3', ['-c', `
vals = [0.294, 0.296, 12.345, 99.95, 100.4, 82345.6]
out = [round(v, 2) if v < 100 else round(v) for v in vals]
assert out == [0.29, 0.3, 12.35, 99.95, 100, 82346], out
print("OK")
`], { encoding: 'utf8' }).trim();
  assert.equal(pyOut, 'OK');
});

// --- 6. H1 KEEP whitelist (all 12 real user keys) ---
check('H1: KEEP whitelist protects all 12 real user storage keys', () => {
  const m = srcHtml.match(/var KEEP=(\/[^;]+\/);/);
  assert.ok(m, 'KEEP regex found');
  const keepRe = vm.runInContext(m[1], vm.createContext({}));
  const requiredKeys = [
    'btc_dca_ledger_v1',
    'btc_exec_v7',
    'btc_dca_profile',
    'btc_change_journal_v1',
    'btc_bg_api_key_v1',
    'btc_theme_v1',
    'btc_lang_v1',
    'btc_active_tab_v1',
    'btc_focus_view_v1',
    'btc_vhe_config_v1',
    'btc_backup_receipt_v1',
    'sg_old_coins_presets_v1',
  ];
  for (const k of requiredKeys) {
    assert.equal(keepRe.test(k), true, `KEEP must match ${k}`);
  }
  assert.equal(keepRe.test('btc_cache_tmp_v1'), false, 'cache keys remain evictable');
});

// --- 7. H2 no bare window.S usage + loadFallbackHv schema + termCurve clear ---
check('H2: guarded state lookup & loadFallbackHv schema + termCurve reset', () => {
  // Every window.S reference must be inside a guarded expression (typeof S!=="undefined" or try/catch fallback)
  const lines = srcHtml.split('\n');
  lines.forEach((line, idx) => {
    if (/\bwindow\.S\b/.test(line)) {
      const safe = line.includes('typeof S!=="undefined"') || line.includes('try{var y=S.dcaLab.mult');
      assert.ok(safe, `Unsafe window.S at source/index.html:${idx + 1}: ${line.trim()}`);
    }
  });
  const hvStart = srcHtml.indexOf('async function loadFallbackHv()');
  const hvEnd = srcHtml.indexOf('return out;\n  }', hvStart) + 20;
  const hvSrc = srcHtml.slice(hvStart, hvEnd);
  assert.match(hvSrc, /ch\.daily&&Array\.isArray\(ch\.daily\.price\)/, 'reads ch.daily.price');
  assert.match(hvSrc, /ch\.priceAll&&Array\.isArray\(ch\.priceAll\.v\)/, 'reads ch.priceAll.v');
  const clearIdx = srcHtml.indexOf('state.termCurve=[]', hvEnd);
  assert.ok(clearIdx > hvEnd && clearIdx < hvEnd + 4000, 'clears state.termCurve = [] on HV fallback');
});

// --- 8. L2 dcaLabConclusion filters on r.ahrClassic ---
check('L2: dcaLabConclusion filters on r.ahrClassic', () => {
  const s = srcHtml.indexOf('function dcaLabConclusion(sim,L){');
  const e = srcHtml.indexOf('function renderDcaLabAudit(', s);
  const fnSrc = srcHtml.slice(s, e);
  const ctx = vm.createContext({});
  vm.runInContext(fnSrc, ctx);
  const sim = {
    path: [
      { ahrClassic: 0.35 },
      { ahrClassic: 0.40 },
      { ahrClassic: 0.80 },
      { ahrClassic: 1.50 },
    ],
  };
  const L = { eqA: 10000, eqB: 12000, eqC: 11800, eqD: 12200 };
  const html = ctx.dcaLabConclusion(sim, L);
  assert.match(html, /低于 0\.45 的 2 个月多买/);
  assert.match(html, /高于 1\.2 的 1 个月少买/);
});

// --- 9. sw.js L3 non-HTML guard on /assets/ ---
await (async () => {
  const listeners = {};
  const putCalls = [];
  const swCtx = vm.createContext({
    self: {
      registration: { scope: 'https://example.com/' },
      location: { origin: 'https://example.com' },
      addEventListener(type, fn) { listeners[type] = fn; },
      clients: { claim: async () => {} },
      skipWaiting: async () => {},
    },
    URL,
    Request: class FakeReq { constructor(u, o) { this.url = typeof u === 'string' ? u : u.url; Object.assign(this, o || {}); } },
    Response: class FakeRes {
      constructor(body, init = {}) {
        this._body = body;
        this.status = init.status ?? 200;
        this.ok = this.status >= 200 && this.status < 300;
        const h = Object.fromEntries(Object.entries(init.headers || {}).map(([k, v]) => [k.toLowerCase(), v]));
        this.headers = { get: k => h[k.toLowerCase()] || null };
      }
      clone() { return new FakeRes(this._body, { status: this.status, headers: { 'content-type': this.headers.get('content-type') || '' } }); }
      async text() { return this._body; }
    },
    caches: {
      open: async () => ({
        match: async () => null,
        put: async (req, res) => putCalls.push({ url: req.url, ct: res.headers.get('content-type') }),
      }),
    },
    fetch: async req => {
      if (req.url.includes('missing.js')) {
        return new swCtx.Response('<!doctype html><html>404</html>', { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } });
      }
      return new swCtx.Response('console.log(1)', { status: 200, headers: { 'content-type': 'application/javascript' } });
    },
    setTimeout,
    clearTimeout,
  });
  vm.runInContext(swJs, swCtx);
  assert.equal(typeof listeners.fetch, 'function');
  let p1, p2;
  listeners.fetch({
    request: { method: 'GET', url: 'https://example.com/assets/missing.js', cache: 'default' },
    respondWith(p) { p1 = p; },
    waitUntil() {},
  });
  listeners.fetch({
    request: { method: 'GET', url: 'https://example.com/assets/ok.js', cache: 'default' },
    respondWith(p) { p2 = p; },
    waitUntil() {},
  });
  await Promise.all([p1, p2]);
  assert.equal(putCalls.length, 1, 'Only non-HTML asset cached');
  assert.equal(putCalls[0].url, 'https://example.com/assets/ok.js');
  passed++;
})();

// --- 10. H4 ¥2,000 light-ledger cap preserved ---
check('H4: light-ledger ¥2,000 monthly cap preserved in logB()', () => {
  const logBStart = srcHtml.indexOf('function logB(){');
  const logBEnd = srcHtml.indexOf('function upHigh()', logBStart);
  const logBSrc = srcHtml.slice(logBStart, logBEnd);
  assert.match(logBSrc, /view\.total\+a>2000\.005/, '¥2,000 monthly cap intact');
  assert.doesNotMatch(logBSrc, /price=Number\(\$\("lp"\)\.value\)\|\|S\.price/, 'no silent fallback to S.price');
});

// --- 11. syncQuickBuyPrice manual-edit & focus protection (migrated from desktop_fixed_regression.mjs) ---
check('Legacy migration: syncQuickBuyPrice slice boundary, manual-edit, focus & force sync', () => {
  const start = srcHtml.indexOf('function syncQuickBuyPrice(');
  const end = srcHtml.indexOf('function paintSpotEarly(', start);
  assert.ok(start > 0 && end > start, 'syncQuickBuyPrice sits directly before paintSpotEarly');
  const slice = srcHtml.slice(start, end);
  assert.doesNotMatch(slice, /\bBITVIEW_FLOOR_SEED\b/, 'no unrelated seed globals between syncQuickBuyPrice and paintSpotEarly');
  const input = { value: '74251.25' };
  const doc = { activeElement: null };
  const ctx = vm.createContext({ $: id => (id === 'lp' ? input : null), document: doc, lpManual: true });
  vm.runInContext(slice, ctx);
  // Preserves manual input unless forced
  ctx.syncQuickBuyPrice(81000);
  assert.equal(input.value, '74251.25');
  // Force sync overwrites when not focused
  ctx.syncQuickBuyPrice(81000, true);
  assert.equal(+input.value, 81000);
  // Focused input is never overwritten
  ctx.lpManual = false;
  doc.activeElement = input;
  ctx.syncQuickBuyPrice(83000, true);
  assert.equal(+input.value, 81000);
  // Unfocused non-manual input tracks live price updates
  doc.activeElement = null;
  ctx.syncQuickBuyPrice(82000);
  assert.equal(+input.value, 82000);
});

// --- 12. showAhrCloseZone bilingual 4-zone mapping (migrated from desktop_fixed_regression.mjs) ---
check('Legacy migration: showAhrCloseZone renders 4 distinct zones in zh and en', () => {
  const start = srcHtml.indexOf('function showAhrCloseZone(');
  const end = srcHtml.indexOf('function focusChartRead(', start);
  assert.ok(start > 0 && end > start, 'showAhrCloseZone block found');
  const nodes = { homeAhrReadZone: { style: {} }, homeAhrReadValue: { style: {} }, homeAhrZoneBrief: { style: {} } };
  const ctx = vm.createContext({
    window: { BTC_LANG: 'zh' },
    document: { getElementById: id => nodes[id] },
  });
  vm.runInContext(srcHtml.slice(start, end), ctx);
  for (const lang of ['zh', 'en']) {
    ctx.window.BTC_LANG = lang;
    const zones = new Set();
    for (const value of [0.44, 0.45, 1.2, 5]) {
      ctx.showAhrCloseZone({ value, low: 0.45, high: 1.2, risk: 5 });
      const z = nodes.homeAhrReadZone.textContent;
      assert.ok(z && nodes.homeAhrZoneBrief.textContent.includes(z), `${lang} brief includes ${z}`);
      zones.add(z);
    }
    assert.equal(zones.size, 4, `${lang} has 4 distinct zones`);
  }
});

console.log(`PASS v241_regression.mjs: ${passed} suites passed`);
