import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const html = fs.readFileSync(new URL("../source/index.html", import.meta.url), "utf8");
const m = html.match(/<script>\s*\(function\(\)\{\s*"use strict";\s*\/\/ V2\.0：美国现货比特币 ETF 资金流[\s\S]*?<\/script>/);
assert.ok(m, "ETF script block not found in source/index.html");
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
const api = sandbox.window.__sgEtfFlow;
assert.ok(api, "__sgEtfFlow API must be exposed");

// 1. Verify all 8 unified ranges
const rangeDays = Array.from(api.RANGES).map(r => r.d);
assert.deepEqual(rangeDays, [1, 7, 30, 90, 183, 365, 1095, 0], "Must expose all 8 unified ranges");

// 2. Build realistic trading-day-only dataset (skip Sat/Sun)
const rawDays = [];
let dt = new Date("2025-01-02T00:00:00Z");
let price = 90000;
for (let i = 0; i < 420; i++) {
  const dow = dt.getUTCDay();
  if (dow !== 0 && dow !== 6) {
    const iso = dt.toISOString().slice(0, 10);
    const total = (i % 7 === 0) ? -320e6 : 180e6;
    const ibit = Math.round(total * 0.65);
    const fbtc = Math.round(total * 0.25);
    price = Math.round(price * (1 + (total > 0 ? 0.002 : -0.004)));
    rawDays.push({
      date: iso,
      netFlowUsd: total,
      perEtfUsd: { IBIT: ibit, FBTC: fbtc },
      btcCloseUsd: price,
      totalNetAssetsUsd: 61.18e9
    });
  }
  dt = new Date(dt.getTime() + 86400000);
}
// Make last 3 sessions consecutive outflow so streak = -3
for (let k = rawDays.length - 3; k < rawDays.length; k++) {
  rawDays[k].netFlowUsd = -500e6;
  rawDays[k].perEtfUsd.IBIT = -350e6;
  rawDays[k].perEtfUsd.FBTC = -120e6;
}
rawDays[rawDays.length - 1].netFlowUsd = -716e6;
rawDays[rawDays.length - 1].btcCloseUsd = 70000;
rawDays[rawDays.length - 2].btcCloseUsd = 72000;

const packed = api.pack({ updatedThrough: rawDays[rawDays.length - 1].date, days: rawDays });
assert.equal(packed.d.length, rawDays.length, "Packed count must equal real trading days (no fabricated weekends)");
assert.equal(packed.aum, 61.18e9);

// 3. Verify 1-day range returns strictly 1 real trading day and computes 1-session BTC %
const f1 = api.filterByRange(packed, "t", "d", 1);
assert.equal(f1.list.length, 1, "1D range must show strictly 1 real trading day");
const m1 = api.computeMetrics(packed, "t", "d", 1);
assert.equal(m1.latestVal, -716e6);
assert.equal(m1.status, "dn");
assert.equal(m1.streak, -3);
assert.ok(Math.abs(m1.btcPct - ((70000 - 72000) / 72000 * 100)) < 1e-6, "1D BTC % must compare vs previous trading day");

// 4. Verify target switching (IBIT vs All ETFs)
const mIbit = api.computeMetrics(packed, "i", "d", 90);
const mAll = api.computeMetrics(packed, "t", "d", 90);
assert.notEqual(mIbit.latestVal, mAll.latestVal, "IBIT latest flow must differ from All ETFs");
assert.notEqual(mIbit.rangeFlow, mAll.rangeFlow, "IBIT 90D range flow must differ from All ETFs");
assert.equal(mIbit.btcPct, mAll.btcPct, "Same-period BTC % must match across ETF targets");

// 5. Verify weekly & monthly buckets preserve total sum without data loss
const dB = api.buckets(packed, "t", "d");
const wB = api.buckets(packed, "t", "w");
const mB = api.buckets(packed, "t", "m");
const sumD = dB.reduce((a, x) => a + x.v, 0);
const sumW = wB.reduce((a, x) => a + x.v, 0);
const sumM = mB.reduce((a, x) => a + x.v, 0);
assert.equal(sumD, sumW, "Weekly aggregation must preserve exact flow sum");
assert.equal(sumD, sumM, "Monthly aggregation must preserve exact flow sum");

// 6. Verify auto-weekly aggregation when daily > 270 sessions (e.g. All range)
const fAll = api.filterByRange(packed, "t", "d", 0);
assert.equal(fAll.g, "w", "Daily bars > 270 sessions must auto-aggregate to weekly");
assert.ok(fAll.list.length < packed.d.length && fAll.list.length > 30);

// 7. Verify formatting
assert.equal(api.m$(-716e6, true), "−$716M");
assert.equal(api.m$(49.99e9, false), "$49.99B");
assert.equal(api.ax$(500e6), "$500M");
assert.equal(api.ax$(-1e9), "−$1B");
assert.equal(api.ax$(0), "0");

// 8. Verify trading-day-aware staleness (skips Sat/Sun)
assert.equal(api.isStaleTradingDay("2026-12-04", Date.parse("2026-12-06T20:00:00Z")), false, "Friday data must not be stale on Sunday");
assert.equal(api.isStaleTradingDay("2026-12-04", Date.parse("2026-12-07T20:00:00Z")), false, "Friday data must not be stale on Monday");
assert.equal(api.isStaleTradingDay("2026-12-04", Date.parse("2026-12-08T20:00:00Z")), false, "Friday data within 2 trading days is not stale");
assert.equal(api.isStaleTradingDay("2026-12-04", Date.parse("2026-12-09T20:00:00Z")), true, "Friday data missing 3+ trading days later must be stale");

console.log("etf_test.mjs: ALL 8 SUITES PASSED");

// V2.5.5: actual sessions, complete contributions and gaps.
for(const n of [5,20,60]){
  const {days,by}=api.efSeries(packed,n);
  assert.equal(days.length,n);
  assert.equal(days[0],packed.d.at(-n));
  assert.equal(by.t.total,packed.t.slice(-n).reduce((a,b)=>a+b,0));
  for(let i=0;i<n;i++){
    assert.equal(by.t.acc[i],by.i.acc[i]+by.f.acc[i]+by.o.acc[i]);
    assert.equal(by.t.vals[i],by.t.acc[i]-(by.t.acc[i-1]??0));
  }
}
const gap={...packed,i:[...packed.i]};
gap.i[gap.i.length-6]=null;
assert.ok(api.efSeries(gap,5).by.i);
const incomplete=api.efSeries(gap,20).by;
assert.equal(incomplete.i,null);
assert.equal(incomplete.o,null);
assert.ok(incomplete.f&&incomplete.t);
const zeros=api.efSeries({d:[1,2],t:[0,1],i:[0,0],f:[0,1]},2);
assert.equal(zeros.by.o.total,0);
assert.equal(api.efSeries(packed,packed.d.length+1),null);
const reordered=api.pack({days:[rawDays[1],rawDays[0],rawDays[1],{date:'2026-12-19',netFlowUsd:123},{date:'2026-12-32',netFlowUsd:1}]});
assert.deepEqual(Array.from(reordered.d),rawDays.slice(0,2).map(x=>x.date));
console.log('ETF dual chart: 5/20/60 sessions, totals, disclosure gaps, order and duplicates passed');

for(const n of [5,20,60]){
 const bar=api.efPerDay(packed,n);
 assert.equal(bar.days.length,n);
 assert.equal(bar.days[0],packed.d.at(-n));
 assert.equal(bar.values.at(-1).t,packed.t.at(-1));
 assert.equal(bar.values[0].i,packed.i.at(-n));
 assert.equal(bar.totals.t,bar.totals.i+bar.totals.f+bar.totals.o);
 assert.equal(bar.totals.t,api.efSeries(packed,n).by.t.total);
}
const partly=api.efPerDay(gap,20);
assert.equal(partly.values.at(-6).o,null);
assert.equal(partly.totals.o,null);
assert.equal(partly.values.at(-1).f,packed.f.at(-1));
console.log("PASS daily ETF flows: actual sessions, no second differencing, sparse values");

const pendingDay={...packed,provisional:packed.d.map((_,i)=>i===packed.d.length-1)};
assert.equal(api.efPerDay(pendingDay,5).values.at(-1).provisional,true);
assert.equal(api.pickReported(pendingDay,packed),packed);
assert.equal(api.pickReported(packed,pendingDay),packed);
const oldDay={...packed,d:packed.d.slice(0,-1)};
assert.equal(api.pickReported(oldDay,pendingDay),pendingDay);
assert.equal(api.pickReported(pendingDay,oldDay),pendingDay);
console.log("PASS daily ETF provisional and cache priority");
