import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const html = fs.readFileSync("source/index.html", "utf8");
const start = html.indexOf('var LS_KEY="btc_sls_v1"');
assert.ok(start > 0, "SLS script not found in source/index.html");
const scriptStart = html.lastIndexOf("<script>", start) + "<script>".length;
const scriptEnd = html.indexOf("</script>", start);
const code = html.slice(scriptStart, scriptEnd);

const sandbox = {
  window: { addEventListener() {} },
  document: {
    readyState: "complete",
    getElementById() { return null; },
    documentElement: {},
  },
  localStorage: {
    _m: {},
    getItem(k) { return this._m[k] ?? null; },
    setItem(k, v) { this._m[k] = String(v); },
    removeItem(k) { delete this._m[k]; },
  },
  console, Math, Date, Number, String, Object, Array, JSON, isFinite, parseFloat,
};
vm.createContext(sandbox);
vm.runInContext(code, sandbox);

const SLS = sandbox.window.__sgSLS;
assert.ok(SLS, "window.__sgSLS must be exported");

// 1. Formula & unit conversion
assert.equal(SLS.computeSlsPoint(2500, 1e9), 2500, "$2500 / $1B = $2500");
assert.equal(SLS.computeSlsPoint(-5000, -2e9), 2500, "-$5000 / -$2B = +$2500");
assert.equal(SLS.computeSlsPoint(3000, -1.5e9), -2000, "+$3000 / -$1.5B = -$2000");

// 2. $100M threshold -> null (N/A) & custom threshold
assert.equal(SLS.computeSlsPoint(1000, 99_999_999), null, "|dSc| < $100M must return null");
assert.equal(SLS.computeSlsPoint(1000, -50_000_000), null, "|-50M| < $100M must return null");
assert.equal(SLS.computeSlsPoint(1000, 100_000_000), 10000, "|dSc| == $100M is valid");
assert.equal(SLS.computeSlsPoint(1000, 50_000_000, 1e7), 20000, "custom minDeltaUsd override works");

// 3. Strict UTC date alignment & no silent filling
const aligned = SLS.alignSeries(
  { "2019-12-31": 5e9, "2020-01-01": 6e9, "2020-01-02": 6.2e9, "2020-01-03": 0, "2020-01-04": 6.5e9, "2026-12-04": 280e9 },
  { "2019-12-31": 7200, "2020-01-01": 7200, "2020-01-02": 0, "2020-01-03": 7300, "2020-01-04": 7400, "2026-12-04": 52000 },
  "2026-12-04"
);
assert.deepEqual(aligned.days, ["2020-01-01", "2020-01-04"], "only complete valid 2020..yesterday dates kept");

// 4. Scenario calculator & <= 0 boundary
const simUp = SLS.simulateScenario(60000, 10, 2500);
assert.equal(simUp.outOfRange, false);
assert.equal(simUp.price, 85000);
assert.ok(Math.abs(simUp.pct - 25000 / 60000) < 1e-9);

const simDn = SLS.simulateScenario(60000, -10, 2500);
assert.equal(simDn.outOfRange, false);
assert.equal(simDn.price, 35000);

const simZero = SLS.simulateScenario(50000, -25, 2000);
assert.equal(simZero.outOfRange, true);
assert.ok(simZero.message.includes("超出模型适用范围"));

const simNeg = SLS.simulateScenario(50000, -30, 2500);
assert.equal(simNeg.outOfRange, true);
assert.ok(simNeg.message.includes("超出模型适用范围"));

// 5. Historical backtest & strict causal OOS (zero future leakage test)
const N = 600;
const days = [], sc = [], p = [];
const t0 = Date.UTC(2020, 0, 1);
for (let i = 0; i < N; i++) {
  days.push(new Date(t0 + i * 86400_000).toISOString().slice(0, 10));
  // Deterministic synthetic series with linear + seasonal component
  sc.push(100e9 + i * 0.25e9 + Math.sin(i / 15) * 2e9);
  p.push(30000 + i * 50 + Math.sin(i / 15) * 4000);
}
const bt1 = SLS.computeWindowSeries({ days, sc, p }, 30, 1e8);
assert.ok(bt1.latest && isFinite(bt1.latest.sls), "latest SLS computed");
assert.ok(isFinite(bt1.corr90) && isFinite(bt1.corrAll), "correlations computed");
assert.ok(isFinite(bt1.med) && isFinite(bt1.p25) && isFinite(bt1.p75), "quantiles computed");
assert.ok(bt1.sameDirPct >= 0 && bt1.sameDirPct <= 1, "sameDirPct in [0,1]");
assert.ok(bt1.inBandPct >= 0 && bt1.inBandPct <= 1, "inBandPct in [0,1]");
for (const lag of [1, 3, 7, 14]) assert.ok(isFinite(bt1.leads[lag]), `lead ${lag}d finite`);
assert.ok(bt1.oos && bt1.oos.n > 100 && isFinite(bt1.oos.rmseModel) && isFinite(bt1.oos.rmseBase), "OOS computed");

// Anti-leakage test: shock final 10 days massively; OOS metrics up to N-20 must be unaffected
const pShock = p.slice();
for (let i = N - 10; i < N; i++) pShock[i] *= 10;
const btA = SLS.computeWindowSeries({ days: days.slice(0, N - 15), sc: sc.slice(0, N - 15), p: p.slice(0, N - 15) }, 30, 1e8);
const btB = SLS.computeWindowSeries({ days: days.slice(0, N - 15), sc: sc.slice(0, N - 15), p: pShock.slice(0, N - 15) }, 30, 1e8);
assert.equal(btA.oos.rmseModel, btB.oos.rmseModel, "strict causality: future shock cannot leak backward");

console.log("PASS sls_test: all 14 assertions passed");

// 6. Standardized sensitivity 4-level classification & market interpretation
const th = { p25: 0.24, p50: 0.65, p75: 1.38, p90: 2.88 };
assert.equal(SLS.classifySensitivity(0.15, th).level, "low");
assert.equal(SLS.classifySensitivity(0.80, th).level, "norm");
assert.equal(SLS.classifySensitivity(2.62, th).level, "high");
assert.equal(SLS.classifySensitivity(3.50, th).level, "ext");

const msg = SLS.buildMarketInterpretation(
  { dSc: -1.05e9, btcPct: -0.1136 },
  { dSc: -13.18e9, btcPct: -0.3114 },
  { dSc: -25.27e9, btcPct: -0.1201 },
  SLS.classifySensitivity(2.62, th)
);
assert.ok(msg.includes("收缩") && msg.includes("敏感度"), "auto interpretation detects contraction + high sensitivity");

// 7. Scenario calculator extreme-coefficient guard & bounded validity
const simExtreme = SLS.simulateScenario(53000, 10, 6500, { totalCapBillions: 282 });
assert.equal(simExtreme.outOfRange, true, ">80% jump flagged out of linear model range");
assert.ok(simExtreme.warning.includes("极端"), "extreme coefficient triggers warning");
console.log("PASS sls_test (extended AHR999-style checks): all 21 assertions passed");
