import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const html = fs.readFileSync("source/index.html", "utf8");
const start = html.indexOf('var LS_KEY="btc_price_prob_v1"');
assert.ok(start > 0, "Price Probability script not found in source/index.html");
const scriptStart = html.lastIndexOf("<script>", start) + "<script>".length;
const scriptEnd = html.indexOf("</script>", start);
const code = html.slice(scriptStart, scriptEnd);

const sandbox = {
  window: { addEventListener() {} },
  document: { readyState: "complete", getElementById() { return null; }, documentElement: {}, visibilityState: "visible" },
  localStorage: { _m: {}, getItem(k) { return this._m[k] ?? null; }, setItem(k, v) { this._m[k] = String(v); } },
  setInterval() { return 0; },
  console, Math, Date, Number, String, Object, Array, JSON, isFinite, parseFloat,
};
vm.createContext(sandbox);
vm.runInContext(code, sandbox);

const PP = sandbox.window.__sgPriceProb;
assert.ok(PP, "window.__sgPriceProb must be exported");

// 1. First Passage strictly > terminal N(d2) for OTM barriers, and == 1 at spot
const spot = 43543, targetUp = 52000, targetDn = 35000, sigma = 0.90, days = 30;
const T = days / 365;
const nd2Up = PP.normCdf((Math.log(spot / targetUp) - 0.5 * sigma * sigma * T) / (sigma * Math.sqrt(T)));
const fpUp = PP.firstPassageProb(spot, targetUp, days, sigma);
assert.ok(fpUp > nd2Up * 1.5, `First Passage (${fpUp}) must strictly exceed terminal N(d2) (${nd2Up})`);
assert.equal(PP.firstPassageProb(spot, spot, 30, sigma), 1, "spot == target -> prob == 1");

// 2. Inverted Deribit term structure -> total variance interpolation preserves strict time monotonicity!
const nowMs = Date.UTC(2026, 11, 5, 0, 0, 0);
const mockOpts = [
  { instrument_name: "BTC-11DEC26-43500-C", mark_iv: 135, underlying_price: 43500, open_interest: 100 },
  { instrument_name: "BTC-11DEC26-44000-C", mark_iv: 134, underlying_price: 43500, open_interest: 100 },
  { instrument_name: "BTC-25DEC26-43500-C", mark_iv: 108, underlying_price: 43500, open_interest: 200 },
  { instrument_name: "BTC-25DEC26-44000-C", mark_iv: 107, underlying_price: 43500, open_interest: 200 },
  { instrument_name: "BTC-26MAR27-44000-C", mark_iv: 80, underlying_price: 43600, open_interest: 300 },
  { instrument_name: "BTC-26MAR27-45000-C", mark_iv: 79, underlying_price: 43600, open_interest: 300 },
  { instrument_name: "BTC-24SEP27-45000-C", mark_iv: 72, underlying_price: 44600, open_interest: 300 },
  { instrument_name: "BTC-24SEP27-46000-C", mark_iv: 71, underlying_price: 44600, open_interest: 300 },
];
const curve = PP.buildDeribitTermCurve(mockOpts, nowMs);
assert.equal(curve.length, 4, "4 expiries parsed");
const horizons = [7, 30, 90, 180, 365];
let prevUp = 0, prevDn = 0;
for (const d of horizons) {
  const iv = PP.interpolateTermIv(curve, d);
  const pUp = PP.firstPassageProb(spot, targetUp, d, iv);
  const pDn = PP.firstPassageProb(spot, targetDn, d, iv);
  assert.ok(pUp >= prevUp - 1e-12, `Up prob must not decrease with horizon: ${d}d (${pUp}) < prev (${prevUp})`);
  assert.ok(pDn >= prevDn - 1e-12, `Dn prob must not decrease with horizon: ${d}d (${pDn}) < prev (${prevDn})`);
  prevUp = pUp; prevDn = pDn;
}

// 3. Distance monotonicity across arbitrary BTC price levels ($15K, $43.5K, $125K, $500K)
for (const testSpot of [15000, 43543, 125000, 500000]) {
  const lad = PP.buildLadder(testSpot, 30, 0.85);
  assert.equal(lad.length, 10, "10 dynamic levels (±5/10/20/30/50%)");
  const ups = lad.filter(r => r.dir === "up").sort((a, b) => a.price - b.price);
  const dns = lad.filter(r => r.dir === "dn").sort((a, b) => b.price - a.price);
  for (let i = 1; i < ups.length; i++) {
    assert.ok(ups[i].prob <= ups[i - 1].prob + 1e-12, `Up ladder monotone at spot ${testSpot}`);
  }
  for (let i = 1; i < dns.length; i++) {
    assert.ok(dns[i].prob <= dns[i - 1].prob + 1e-12, `Dn ladder monotone at spot ${testSpot}`);
  }
}

// 4. Invalid/extreme inputs & realized vol fallback
assert.ok(Number.isNaN(PP.firstPassageProb(spot, 0, 30, sigma)));
assert.ok(Number.isNaN(PP.firstPassageProb(spot, -100, 30, sigma)));
assert.ok(Number.isNaN(PP.firstPassageProb(0, 50000, 30, sigma)));
const fakePrices = Array.from({ length: 100 }, (_, i) => 40000 * Math.exp(0.02 * Math.sin(i / 3) + 0.001 * i));
const hv = PP.computeRealizedVol(fakePrices, 60);
assert.ok(isFinite(hv) && hv > 0.05 && hv < 3, `Realized vol reasonable: ${hv}`);

console.log("PASS prob_test: all First Passage, monotonicity, term-structure & edge assertions passed");
