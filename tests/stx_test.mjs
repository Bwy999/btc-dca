import fs from "node:fs";
import assert from "node:assert/strict";
import vm from "node:vm";

const html = fs.readFileSync("source/index.html", "utf8");
const m = html.match(/(\(function\(\)\{\s*"use strict";\s*\/\/ 稳定币流动性（Apple Finance 7 周期[\s\S]*?\}\)\(\);)/);
assert.ok(m, "stableX IIFE not found");

const sandbox = {
  window: { BTC_LANG: "zh", addEventListener() {} },
  document: {
    readyState: "complete",
    documentElement: { dataset: {} },
    getElementById() { return null; },
    addEventListener() {}
  },
  localStorage: { getItem() { return null; }, setItem() {} },
  Date, Math, Number, String, Array, Object, JSON, URL, isFinite,
  setTimeout() {}, clearTimeout() {}, setInterval() {}
};
vm.runInNewContext(m[1], sandbox);
// init() returns early when #stableX is null, so expose directly by injecting a stub element
const stubBox = {
  innerHTML: "",
  clientWidth: 360,
  addEventListener() {},
  closest() { return null; }
};
sandbox.document.getElementById = (id) => (id === "stableX" ? stubBox : null);
sandbox.IntersectionObserver = undefined;
vm.runInNewContext(m[1], sandbox);

const api = sandbox.window.__sgStableX;
assert.ok(api, "__sgStableX exported");

// 1. Verify 7 exact periods
assert.deepEqual(Array.from(api.WINS, w => w.id), ["12h", "1d", "7d", "30d", "90d", "1y", "3y"]);

// 2. Build synthetic 1200-day deterministic dataset
const days = [], u = [], c = [], t = [], p = [];
const baseT = Date.UTC(2023, 7, 1);
for (let i = 0; i < 1200; i++) {
  days.push(new Date(baseT + i * 86400000).toISOString().slice(0, 10));
  const uv = 100e9 + i * 4e7;
  const cv = 40e9 + (i >= 1170 ? -(i - 1170) * 3e8 : i * 2e7);
  u.push(uv); c.push(cv); t.push(uv + cv);
  p.push(30000 + i * 50);
}
const D = { days, u, c, t, p };

// 3. Test all 6 daily windows for cumulative baseline consistency
for (const winId of ["1d", "7d", "30d", "90d", "1y", "3y"]) {
  for (const coin of ["t", "u", "c"]) {
    const r = api.computeDailyWindow(D, coin, winId);
    assert.equal(r.ok, true, `${winId}/${coin} ok`);
    assert.equal(r.pts[0].cum, 0, `${winId}/${coin} starts at cumulative 0`);
    assert.ok(Math.abs(r.pts[r.pts.length - 1].cum - r.dSup) < 1e-3, `${winId}/${coin} end cum equals dSup`);
    assert.equal(r.asOf, days[days.length - 1]);
    assert.ok(isFinite(r.supPct) && isFinite(r.btcPct));
  }
}

// 4. Test strict unavailability when dataset is shorter than 3Y (e.g. 365D CoinGecko fallback)
const shortD = { days: days.slice(-365), u: u.slice(-365), c: c.slice(-365), t: t.slice(-365), p: p.slice(-365) };
const r3yShort = api.computeDailyWindow(shortD, "t", "3y");
assert.equal(r3yShort.ok, false);
assert.equal(r3yShort.reason, "short");

// 5. Test 12H strict unavailability (zero synthetic fallback) & valid intraday calculation
assert.equal(api.compute12hWindow(null, "t").ok, false);
const now = Date.now();
const h12 = {
  ts: now,
  pts: Array.from({ length: 13 }, (_, i) => ({
    t: now - (12 - i) * 3600000,
    u: 150e9 + i * 5e7,
    c: 60e9 - i * 2e7,
    p: 90000 + i * 100
  }))
};
const r12 = api.compute12hWindow(h12, "t");
assert.equal(r12.ok, true);
assert.equal(r12.pts[0].cum, 0);
assert.ok(Math.abs(r12.dSup - 360e6) < 1e-3);
assert.ok(Math.abs(r12.pts[r12.pts.length - 1].cum - r12.dSup) < 1e-3);

// 6. Test conditional anomaly detection (hidden when quiet, shown when triggered)
const quietD = { days: ["2026-12-02", "2026-12-03"], u: [150e9, 150.1e9], c: [60e9, 60.05e9], p: [90000, 91000] };
assert.equal(api.detectAnomalies(quietD, null, false).length, 0, "quiet market has 0 alerts");
const hotD = { days: ["2026-12-02", "2026-12-03"], u: [150e9, 151.5e9], c: [60e9, 60e9], p: [90000, 91000] };
const hotAlerts = api.detectAnomalies(hotD, null, false);
assert.equal(hotAlerts.length, 1, "daily >= $1B triggers alert");
assert.equal(hotAlerts[0].dir, "up");

console.log("PASS stx_test: all 7-period, cumulative-baseline, zero-fabrication & anomaly assertions passed");

// Comparison always uses completed UTC dates and an exact baseline.
const cutoff=baseT+1199*86400000+9*3600000;
for(const k of [7,30,180]){
  const r=api.scWindow(D,k,cutoff);
  assert.equal(r.pts.length,k+1);
  assert.equal(r.last,days[1198]);
  assert.equal(r.start,days[1198-k]);
  assert.equal(r.pts[0].t,0);
  assert.equal(r.pts[k].u,u[1198]-u[1198-k]);
  assert.equal(r.pts[k].c,c[1198]-c[1198-k]);
  assert.equal(r.pts[k].t,r.pts[k].u+r.pts[k].c);
  assert.equal(r.pts[k].btc,p[1198]/p[1198-k]-1);
}
const holes={days,u:u.slice(),c:c.slice(),p:p.slice()};
holes.u[1195]=null;holes.c[1197]=0;holes.p[1198]=0;
const gap=api.scWindow(holes,7,cutoff);
assert.equal(gap.pts[4],null);
assert.equal(gap.pts[6],null);
assert.equal(gap.gaps,2);
assert.equal(gap.pts[7].btc,null);
holes.c[1191]=null;
assert.equal(api.scWindow(holes,7,cutoff).short,true);
assert.equal(api.scWindow(null,7,cutoff),null);
assert.equal(api.scWindow(D,30,cutoff+10*86400000).stale,true);
console.log("PASS Stablecoin comparison: 3 ranges, UTC, individual changes, totals, BTC gaps, sparse data, stale state");

for(const n of [7,30,180]){
 const bar=api.scPerDay(D,n,cutoff);
 assert.equal(bar.days.length,n);
 assert.equal(bar.days[0],days[1199-n]);
 assert.equal(bar.days.at(-1),days[1198]);
 for(const k of ["u","c","t"]){
  assert.equal(bar.values[0][k],D[k][1199-n]-D[k][1198-n]);
  assert.equal(bar.values.at(-1)[k],D[k][1198]-D[k][1197]);
  assert.equal(bar.values.reduce((a,b)=>a+b[k],0),bar.totals[k]);
 }
 assert.equal(bar.values.at(-1).btc,p[1198]/p[1197]-1);
}
const sparse=api.scPerDay(holes,7,cutoff);
assert.equal(sparse.values[0].t,null);
assert.equal(sparse.values[1].t,D.t[1193]-D.t[1192]);
assert.equal(sparse.values.at(-1).t,null);
assert.equal(sparse.values.at(-1).btc,null);
assert.equal(sparse.totals.t,null);
console.log('PASS daily stablecoin bars: endpoints, sums, no base day, gaps');
