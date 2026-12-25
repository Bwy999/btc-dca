#!/usr/bin/env node
// Batch 1 regression suite verifying:
// 1. #dcaLab fixed-threshold (k=1) 2026 Refit AHR999 backtest (no longer an algebraic clone of Classic)
// 2. reviewLedgerSnapshot UTC/local timezone safety & dca.html BTC-only baseline compatibility
// 3. initBackup unified sanitization, executionImportPair sync, VHE/profile key coverage & API key opt-in
// 4. 60KB localStorage slimming interceptor stale-<60KB eviction on threshold crossing
// 5. Python daily_state.py (intraday exclusion, 200d contiguity, dca_plan risk/AHR alignment) & v28_build_data.py (ahr_all gap reset)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';

const srcHtml = fs.readFileSync('source/index.html', 'utf8');
let passed = 0;
function check(name, fn) {
  fn();
  passed++;
}

// 1. 60KB localStorage slimming interceptor evicts stale <60KB entry when payload crosses 60,000 chars
check('60KB localStorage interceptor removes stale <60KB value on >60KB write', () => {
  const start = srcHtml.indexOf('var BIG={btc_bitview_capitalized_price_v1:1');
  const end = srcHtml.indexOf('</script>', start);
  assert.ok(start > 0 && end > start);
  const store = new Map([['btc_fgi_full_v1', '{"ts":1,"small":true}']]);
  class StorageProto {}
  StorageProto.prototype.setItem = function (k, v) { store.set(k, String(v)); };
  StorageProto.prototype.getItem = function (k) { return store.has(k) ? store.get(k) : null; };
  StorageProto.prototype.removeItem = function (k) { store.delete(k); };
  const localStorage = new StorageProto();
  const win = { indexedDB: {}, __sgNet: {}, Storage: StorageProto, localStorage };
  const ctx = vm.createContext({ window: win, Storage: StorageProto, localStorage });
  vm.runInContext('(function(){' + srcHtml.slice(start, end), ctx);

  // Small write (<60KB) still succeeds
  localStorage.setItem('btc_fgi_full_v1', '{"small":2}');
  assert.equal(localStorage.getItem('btc_fgi_full_v1'), '{"small":2}');

  // Crossing 60,000 chars skips write AND removes old <60KB stale entry
  localStorage.setItem('btc_fgi_full_v1', 'x'.repeat(60005));
  assert.equal(localStorage.getItem('btc_fgi_full_v1'), null);
});

// 2. #dcaLab fixed-threshold Refit AHR999 differs from Classic when ahrClassic < 0.45 <= ahrRefit
check('dcaLabRunRows uses fixed 0.45/1.2/5 thresholds for Refit AHR999', () => {
  const zIdx = srcHtml.indexOf('function zoneIndexOf(');
  const zLine = srcHtml.slice(zIdx, srcHtml.indexOf('\n', zIdx));
  const smoothStart = srcHtml.indexOf('function dcaSmoothMultiplier(');
  const smoothEnd = srcHtml.indexOf('function dcaLabSimulate()', smoothStart);
  const runStart = srcHtml.indexOf('function dcaLabRunRows(');
  const runEnd = srcHtml.indexOf('function dcaExpectedMonth(', runStart);
  const dateStart = srcHtml.indexOf('function dcaLabDate(');
  const dateEnd = srcHtml.indexOf('function dcaLabValid(', dateStart);
  const serialIdx = srcHtml.indexOf('function dcaLabMonthSerial(');
  const serialLine = srcHtml.slice(serialIdx, srcHtml.indexOf('\n', serialIdx));

  const ctx = vm.createContext({
    S: { fx: 7.1 },
    dcaLabParams: () => ({ monthly: 2000, fx: 7.1, feePct: 0, mult: [4, 1.5, 0.4, 0] }),
  });
  vm.runInContext([zLine, serialLine, srcHtml.slice(dateStart, dateEnd), srcHtml.slice(smoothStart, smoothEnd), srcHtml.slice(runStart, runEnd)].join('\n'), ctx);

  // Month 1: ahrClassic = 0.40 (<0.45 -> zone 0, 4x), ahrRefit = 0.52 (>=0.45 -> zone 1, 1.5x), k = 1.30
  // Month 2: ahrClassic = 1.00 (<1.20 -> zone 1, 1.5x), ahrRefit = 1.30 (>=1.20 -> zone 2, 0.4x), k = 1.30
  const rows = [
    { m: '2025-01', day: '2025-01-31', signalDay: '2025-01-30', price: 80000, ahrClassic: 0.40, ahr: 0.52, k: 1.30 },
    { m: '2025-02', day: '2025-02-28', signalDay: '2025-02-27', price: 90000, ahrClassic: 1.00, ahr: 1.30, k: 1.30 },
  ];
  const sim = ctx.dcaLabRunRows(rows);
  assert.ok(sim, 'simulation succeeded');
  assert.equal(sim.path[0].zi, 0);
  assert.equal(sim.path[0].ziRefit, 1);
  assert.equal(sim.path[1].zi, 1);
  assert.equal(sim.path[1].ziRefit, 2);
  assert.ok(sim.path.every(x => x.ziRefit >= x.zi), 'Refit is strictly at least as conservative as Classic');
  assert.notEqual(sim.last.btcB, sim.last.btcC, 'Refit and Classic accumulate different BTC amounts');
});

// 3. reviewLedgerSnapshot timezone & BTC-only baseline safety
check('reviewLedgerSnapshot accepts same-day orders across timezones and dca.html BTC baselines', () => {
  const sanStart = srcHtml.indexOf('function dcaLedgerNum');
  const sanEnd = srcHtml.indexOf('function dcaLedgerView');
  const core = srcHtml.match(/<script id="dcaLedgerCore">([\s\S]*?)<\/script>/)[1];
  const dateStart = srcHtml.indexOf('function dcaLabDate(');
  const dateEnd = srcHtml.indexOf('function dcaLabValid(', dateStart);
  const revStart = srcHtml.indexOf('function reviewLedgerSnapshot()');
  const revEnd = srcHtml.indexOf('function reviewReadPurchases(', revStart);

  const storage = new Map();
  const ctx = vm.createContext({
    DCA_LEDGER_KEY: 'btc_dca_ledger_v1',
    S: { fx: 7.1, price: 85000 },
    localStorage: { getItem: k => storage.get(k) ?? null },
  });
  vm.runInContext([core, srcHtml.slice(sanStart, sanEnd), srcHtml.slice(dateStart, dateEnd), srcHtml.slice(revStart, revEnd)].join('\n'), ctx);

  // Case A: dca.html BTC-only baseline stamped today (2026-12-22) with historical 2025 orders -> valid!
  storage.set('btc_dca_ledger_v1', JSON.stringify({
    schema: 2,
    baseline: { at: '2026-12-22', btc: 0.25, totalCny: 90000, usdt: 0, usdc: 0, legacyRate: 7.1 },
    orders: [
      { id: 'c1', type: 'c2c', coin: 'USDT', at: Date.parse('2025-05-01T02:00:00Z'), cny: 7100, stable: 1000 },
      { id: 'b1', type: 'btc', coin: 'USDT', at: Date.parse('2025-05-01T03:00:00Z'), spent: 1000, btc: 0.01, price: 100000, fxAtSync: 7.1 },
    ],
    settings: { fallbackFx: 7.1 },
    updatedAt: 100,
  }));
  assert.equal(ctx.reviewLedgerSnapshot().invalid, false, 'BTC-only baseline with earlier dated orders is valid');

  // Case B: Baseline WITH stablecoin inventory on 2025-05-01 and order at 2025-05-01T00:30:00Z (even if local TZ is UTC-8 where local midnight is 08:00Z) -> valid!
  storage.set('btc_dca_ledger_v1', JSON.stringify({
    schema: 2,
    baseline: { at: '2025-05-01', btc: 0, totalCny: 0, usdt: 1000, usdc: 0, legacyRate: 7.1 },
    orders: [
      { id: 'b1', type: 'btc', coin: 'USDT', at: Date.parse('2025-05-01T00:30:00Z'), spent: 500, btc: 0.005, price: 100000, fxAtSync: 7.1 },
    ],
    settings: { fallbackFx: 7.1 },
    updatedAt: 200,
  }));
  assert.equal(ctx.reviewLedgerSnapshot().invalid, false, 'Same-day UTC order with stablecoin baseline is valid in negative UTC offsets');

  // Case C: Baseline WITH stablecoin inventory on 2025-05-01, but order 10 days earlier (2025-04-20) -> invalid!
  storage.set('btc_dca_ledger_v1', JSON.stringify({
    schema: 2,
    baseline: { at: '2025-05-01', btc: 0, totalCny: 0, usdt: 1000, usdc: 0, legacyRate: 7.1 },
    orders: [
      { id: 'b1', type: 'btc', coin: 'USDT', at: Date.parse('2025-04-20T00:00:00Z'), spent: 500, btc: 0.005, price: 100000, fxAtSync: 7.1 },
    ],
    settings: { fallbackFx: 7.1 },
    updatedAt: 300,
  }));
  assert.equal(ctx.reviewLedgerSnapshot().invalid, true, 'Order 10 days before stablecoin baseline is flagged invalid');
});

// 4. initBackup coverage, sanitization, sync & API key confirmation
check('initBackup covers VHE/profile keys, syncs version, prompts on API key & runs executionImportPair', () => {
  const start = srcHtml.indexOf('(function initBackup(){');
  const end = srcHtml.indexOf('window.__sgResonance=', start);
  assert.ok(start > 0 && end > start);

  const store = new Map([
    ['btc_vhe_config_v1', JSON.stringify({ tradeRatio: 0.05 })],
    ['btc_dca_profile', JSON.stringify({ budget: 3000 })],
    ['btc_active_tab_v1', 'dca'],
    ['btc_bg_api_key_v1', 'secret-token-xyz'],
  ]);
  const handlers = {};
  const els = {
    rsBkStatus: { style: {}, textContent: '' },
    rsBkMeta: { textContent: '' },
    rsBkInput: { value: '' },
    rsBkExport: { addEventListener: (ev, fn) => { handlers.export = fn; } },
    rsBkApply: { addEventListener: (ev, fn) => { handlers.apply = fn; } },
  };
  let importedHost = null;
  let confirmAllow = false;
  let lastBlobText = '';
  const ctx = vm.createContext({
    BUILD_ID: '2.6.0-20261222',
    $: id => els[id] || null,
    en: () => false,
    confirm: () => confirmAllow,
    localStorage: {
      getItem: k => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: k => store.delete(k),
    },
    dcaLedgerSanitize: x => ({ ...x, sanitized: true }),
    dcaLedgerHasData: () => true,
    loadState: () => ({ hd: { d: 0.1 }, log: [] }),
    executionImportPair: h => {
      importedHost = h;
      store.set('btc_dca_ledger_v1', JSON.stringify(h.dcaLedger));
      store.set('btc_exec_v7', JSON.stringify(h));
    },
    Blob: class FakeBlob { constructor(parts) { lastBlobText = parts.join(''); } },
    URL: { createObjectURL: () => 'blob:1', revokeObjectURL: () => {} },
    document: {
      createElement: () => ({ click() {}, style: {} }),
      body: { appendChild() {}, removeChild() {} },
    },
    navigator: {},
    setTimeout: () => {},
  });
  vm.runInContext(srcHtml.slice(start, end), ctx);

  // Export with confirm=false excludes API key, includes VHE + profile + active_tab, and uses BUILD_ID
  confirmAllow = false;
  handlers.export();
  const exportedNoKey = JSON.parse(lastBlobText);
  assert.equal(exportedNoKey.v, '2.6.0-20261222');
  assert.equal(exportedNoKey.keys.btc_vhe_config_v1, '{"tradeRatio":0.05}');
  assert.equal(exportedNoKey.keys.btc_dca_profile, '{"budget":3000}');
  assert.equal(exportedNoKey.keys.btc_active_tab_v1, 'dca');
  assert.equal(exportedNoKey.keys.btc_bg_api_key_v1, undefined);

  // Export with confirm=true includes API key
  confirmAllow = true;
  handlers.export();
  assert.equal(JSON.parse(lastBlobText).keys.btc_bg_api_key_v1, 'secret-token-xyz');

  // Restore BTC-PERSONAL-DCA runs dcaLedgerSanitize + executionImportPair
  els.rsBkInput.value = JSON.stringify({ app: 'BTC-PERSONAL-DCA', state: { orders: [] } });
  handlers.apply();
  assert.ok(importedHost && importedHost.dcaLedger.sanitized === true);
});

// 5. Python daily_state.py & v28_build_data.py quantitative invariants
check('Python daily_state.py & v28_build_data.py quantitative invariants', () => {
  const pyOut = execFileSync('python3', ['-c', `
import importlib.util

def load_mod(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    return m

ds = load_mod("ds", "tools/daily_state.py")
v28 = load_mod("v28", "tools/v28_build_data.py")

# 1) dca_plan respects risk=="fired", ahr>=5, ahr>1.2, and ahr<0.45
m_risk, msg_risk = ds.dca_plan({"ahr": 0.9, "zone": "value"}, {"zone": "neutral", "risk": "fired", "deep": False}, 2000)
assert m_risk == 0 and "风控" in msg_risk, (m_risk, msg_risk)

m_over, _ = ds.dca_plan({"ahr": 5.5, "zone": "over"}, {"zone": "neutral", "risk": "off", "deep": False}, 2000)
assert m_over == 0

m_warm, _ = ds.dca_plan({"ahr": 2.1, "zone": "warm"}, {"zone": "neutral", "risk": "off", "deep": False}, 2000)
assert m_warm == 0.5

m_deep, _ = ds.dca_plan({"ahr": 0.38, "zone": "deep"}, {"zone": "neutral", "risk": "off", "deep": False}, 2000)
assert m_deep == 2

# 2) daily_state.ahr999 excludes today_utc intraday row
from datetime import date, timedelta
d0 = date(2026, 1, 1)
fake_days = {(d0 + timedelta(days=i)).isoformat(): {"price": 60000.0 + i * 10} for i in range(205)}
# Add unclosed today_utc spike that MUST NOT pollute completed close
today_iso = (d0 + timedelta(days=205)).isoformat()
fake_days[today_iso] = {"price": 999999.0}
ds.bulk = lambda series, index, start: fake_days
res = ds.ahr999(today_utc=today_iso)
assert res["day"] == (d0 + timedelta(days=204)).isoformat(), res
assert res["price"] == 60000.0 + 204 * 10, res

# 3) v28.ahr_all resets 200-day window across None gaps
vals = [50000.0] * 205 + [None] + [50000.0] * 199 + [50000.0]
pa = {"start": "2024-01-01", "v": vals}
ahr = v28.ahr_all(pa)
# start is index 199 (200th element -> offset 0 in ahr["v"])
# indices 199..204 (6 days) are valid; index 205 is None -> offset 6 is None;
# indices 206..404 (199 days) MUST ALL BE None due to window reset; index 405 (200th post-gap day) is valid again!
assert ahr["v"][5] is not None
assert ahr["v"][6] is None
assert all(x is None for x in ahr["v"][7:7+199]), "window must reset across gap"
assert ahr["v"][7+199] is not None
print("PY_OK")
`], { encoding: 'utf8' }).trim();
  assert.equal(pyOut, 'PY_OK');
});

console.log(`PASS batch1_regression.mjs: ${passed} suites passed`);
