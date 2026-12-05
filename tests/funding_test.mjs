import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const html = fs.readFileSync(new URL("../source/index.html", import.meta.url), "utf8");
const m = html.match(/<script>\s*\(function\(\)\{\s*"use strict";\s*\/\/ V2\.0：BTC 持仓加权资金费率[\s\S]*?<\/script>/);
assert.ok(m, "Funding rate script block not found in source/index.html");
const code = m[0].replace(/^<script>/, "").replace(/<\/script>$/, "");

const sandbox = {
  window: { BTC_LANG: "zh" },
  document: {
    readyState: "complete",
    documentElement: { getAttribute: () => "light" },
    getElementById: () => null,
    addEventListener: () => {}
  },
  localStorage: { getItem: () => null, setItem: () => {} },
  Date, Math, Array, Object, Number, String, JSON, Promise,
  setTimeout: () => 0,
  clearTimeout: () => {},
  setInterval: () => 0,
  console
};
vm.runInNewContext(code, sandbox);
const api = sandbox.window.__sgFundingRate;
assert.ok(api, "__sgFundingRate API must be exposed");

// 1. All 9 time windows
const rids = Array.from(api.RANGES).map(r => r.id);
assert.deepEqual(rids, ["12h", "1d", "7d", "30d", "90d", "183d", "365d", "1095d", "all"]);

// 2. Dynamic 8H equivalent normalization (never hardcode 8h)
assert.ok(Math.abs(api.normalize8h(0.0000125, 1) - 0.0001) < 1e-12, "Hyperliquid 1H rate must multiply by 8");
assert.ok(Math.abs(api.normalize8h(0.00005, 4) - 0.0001) < 1e-12, "4H rate must multiply by 2");
assert.ok(Math.abs(api.normalize8h(-0.00015, 8) - (-0.00015)) < 1e-12, "8H rate must remain unchanged");
assert.equal(api.normalize8h(0.0001, 0), null, "Invalid 0h interval must return null");

// 3. OI-Weighted formula & missing/zero-OI exclusion
const w = api.computeWeighted([
  { exchange: "binance", rate8h: 0.0001, oiUsd: 6e9 },
  { exchange: "bybit", rate8h: -0.0002, oiUsd: 3e9 },
  { exchange: "okx", rate8h: 0.0004, oiUsd: 1e9 },
  { exchange: "hyperliquid", rate8h: 0.0005, oiUsd: 0 } // excluded
]);
// (0.0001*6 - 0.0002*3 + 0.0004*1) / 10 = 0.0004 / 10 = 0.00004
assert.ok(Math.abs(w.rate8h - 0.00004) < 1e-12, "Weighted formula must match SUM(r*oi)/SUM(oi)");
assert.equal(w.totalOiUsd, 10e9);
assert.deepEqual(Array.from(w.active), ["binance", "bybit", "okx"]);

// 4. All 5 market regimes (ZH & EN)
assert.equal(api.classifyRegime(-0.0001, false).label, "极度偏空");
assert.equal(api.classifyRegime(-0.00005, false).label, "偏空");
assert.equal(api.classifyRegime(0.0, false).label, "正常");
assert.equal(api.classifyRegime(0.0001, false).label, "正常");
assert.equal(api.classifyRegime(0.0002, false).label, "偏多");
assert.equal(api.classifyRegime(0.0003, false).label, "多头过热");
assert.equal(api.classifyRegime(-0.00015, true).label, "Extreme Bearish");
assert.equal(api.classifyRegime(0.00035, true).label, "Overheated");

// 5. Percentiles (requires >= 30 points)
assert.equal(api.computePercentiles([0.0001, 0.0002], 0.0001), null, "Must return null when < 30 samples");
const sample = Array.from({ length: 100 }, (_, i) => (i - 50) * 0.00001);
const pct = api.computePercentiles(sample, 0.00045);
assert.ok(pct && pct.p1 < pct.p5 && pct.p5 < pct.p50 && pct.p50 < pct.p95 && pct.p95 < pct.p99);
assert.ok(pct.rank > 94, "High extreme must have rank > 94");

// 6. 7D SMA smoothing & window filtering
const baseT = Date.parse("2025-01-01T00:00:00Z");
const pts = Array.from({ length: 90 }, (_, i) => ({
  t: baseT + i * 8 * 3600000,
  r: i < 45 ? 0.0001 : -0.0002,
  oi: 1e10,
  n: i < 30 ? 1 : 4,
  ex: i < 30 ? ["binance"] : ["binance", "bybit", "okx", "hyperliquid"]
}));
const sm7 = api.computeSMA(pts, 7);
assert.equal(sm7.length, pts.length);
assert.ok(Math.abs(sm7[sm7.length - 1].r - (-0.0002)) < 1e-12, "7D SMA at end of constant segment must equal -0.0002");
const w7 = api.filterWindow(pts, "7d");
assert.ok(w7.length >= 21 && w7.length <= 23, "7D window of 8H points should be ~22 points");

// 7. Formatting
assert.equal(api.fmtRate(-0.000151, true), "−0.0151%");
assert.equal(api.fmtRate(0.000125, true), "+0.0125%");
assert.equal(api.fmtOi(6.85e9), "$6.85B");

console.log("funding_test.mjs: ALL 7 SUITES PASSED");
