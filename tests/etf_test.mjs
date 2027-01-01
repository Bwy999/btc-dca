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

// V2.6.6: BTC quantity math, cumulative sum vs naive division, missing close -> null, DAILY fallback, same-row AUM BTC, buckets vBtc
const multiDays = [
  { date: "2024-03-15", netFlowUsd: 90e6, perEtfUsd: { IBIT: 60e6, FBTC: 20e6 }, btcCloseUsd: 60000, totalNetAssetsUsd: 50e9 },
  { date: "2025-05-05", netFlowUsd: 100e6, perEtfUsd: { IBIT: 70e6, FBTC: 20e6 }, btcCloseUsd: 50000, totalNetAssetsUsd: 52e9 },
  { date: "2025-05-06", netFlowUsd: 100e6, perEtfUsd: { IBIT: 60e6, FBTC: 30e6 }, btcCloseUsd: 100000, totalNetAssetsUsd: 54e9 },
  { date: "2026-12-23", netFlowUsd: 20e6, perEtfUsd: { IBIT: 10e6, FBTC: 8e6 }, btcCloseUsd: 50000, totalNetAssetsUsd: 55e9 },
  { date: "2026-12-24", netFlowUsd: 282e6, perEtfUsd: { IBIT: 136e6, FBTC: 141e6 }, btcCloseUsd: 46000, totalNetAssetsUsd: 55.2e9 },
  { date: "2026-12-28", netFlowUsd: 148e6, perEtfUsd: { IBIT: 78e6, FBTC: 68e6 }, btcCloseUsd: 48500, totalNetAssetsUsd: 55.5e9 },
  { date: "2026-12-29", netFlowUsd: -13e6, perEtfUsd: { IBIT: -5e6, FBTC: -4e6 }, btcCloseUsd: 48100, totalNetAssetsUsd: 55.6e9 },
  { date: "2026-12-30", netFlowUsd: 53150000, perEtfUsd: { IBIT: -8747000, FBTC: 56695000 }, btcCloseUsd: 48246, totalNetAssetsUsd: 55.79e9 },
];
const packedMulti = api.pack({ updatedThrough: "2026-12-30", days: multiDays });

// 9. Additive identity & true daily-summed cumulative BTC (NOT cumulative USD / last close)
const per5 = api.efPerDay(packedMulti, 5);
assert.ok(per5 && per5.btc, "efPerDay must include btc payload");
for (let j = 0; j < 5; j++) {
  const row = per5.btc.values[j];
  assert.ok(Math.abs(row.t - (row.i + row.f + row.o)) < 1e-9, `Additive identity failed on day ${j}`);
}
const lastBtcRow = per5.btc.values.at(-1);
assert.ok(Math.abs(lastBtcRow.t - 53150000 / 48246) < 1e-6, "Daily BTC must equal flowUsd / btcCloseUsd");
const expectedSum5Btc = multiDays.slice(-5).reduce((s, r) => s + r.netFlowUsd / r.btcCloseUsd, 0);
const naive5Btc = multiDays.slice(-5).reduce((s, r) => s + r.netFlowUsd, 0) / 48246;
assert.ok(Math.abs(per5.btc.totals.t - expectedSum5Btc) < 1e-6, "5D total BTC must sum daily BTC");
assert.ok(Math.abs(per5.btc.totals.t - naive5Btc) > 200, "True daily BTC sum must differ from naive USD/lastClose");

const ser5 = api.efSeries(packedMulti, 5);
assert.ok(Math.abs(ser5.btc.by.t.total - expectedSum5Btc) < 1e-6, "efSeries BTC total must match efPerDay");
for (let j = 0; j < 5; j++) {
  assert.ok(
    Math.abs(ser5.btc.by.t.acc[j] - (ser5.btc.by.i.acc[j] + ser5.btc.by.f.acc[j] + ser5.btc.by.o.acc[j])) < 1e-8,
    "efSeries cumulative BTC additive identity"
  );
}

// Price doubling check ($50k -> $100k): $100M/$50k + $100M/$100k = 3000 BTC, NOT $200M/$100k = 2000 BTC
const twoDayPack = api.pack({ updatedThrough: "2025-05-06", days: multiDays.slice(1, 3) });
assert.equal(api.efPerDay(twoDayPack, 2).btc.totals.t, 3000);
assert.equal(api.computeMetrics(twoDayPack, "t", "d", 0).cumAllBtc, 3000);

// 10. Buckets vBtc conservation across daily / weekly / monthly
const dB2 = api.buckets(packed, "t", "d");
const wB2 = api.buckets(packed, "t", "w");
const mB2 = api.buckets(packed, "t", "m");
const sumDBtc = dB2.reduce((a, x) => a + x.vBtc, 0);
const sumWBtc = wB2.reduce((a, x) => a + x.vBtc, 0);
const sumMBtc = mB2.reduce((a, x) => a + x.vBtc, 0);
assert.ok(Math.abs(sumDBtc - sumWBtc) < 1e-6, "Weekly vBtc must conserve daily BTC sum");
assert.ok(Math.abs(sumDBtc - sumMBtc) < 1e-6, "Monthly vBtc must conserve daily BTC sum");

// 11. Missing close price -> null (never 0) & propagation across totals/series/buckets/metrics
const missingPx = { ...packedMulti, p: [...packedMulti.p] };
missingPx.p[missingPx.p.length - 6] = 0; // 2025-05-06 missing close
const per5Clean = api.efPerDay(missingPx, 5);
assert.ok(Number.isFinite(per5Clean.btc.totals.t), "5D window excluding missing close must stay finite");
const per8Gap = api.efPerDay(missingPx, 8);
assert.equal(per8Gap.btc.values[2].t, null, "Missing close day BTC must be null, never 0");
assert.equal(per8Gap.btc.values[2].i, null);
assert.equal(per8Gap.btc.totals.t, null, "Window total containing missing close must be null");
assert.equal(api.efSeries(missingPx, 8).btc.by.t, null, "efSeries containing missing close must be null");
assert.equal(api.computeMetrics(missingPx, "t", "d", 0).cumAllBtc, null, "cumAllBtc with missing close must be null");
const bGap = api.buckets(missingPx, "t", "d");
assert.equal(bGap[2].vBtc, null, "Daily bucket with missing close must have vBtc = null");

// 12. Exact-date DAILY fallback (never carry-forward or interpolate)
sandbox.DAILY = [
  [Date.parse("2025-05-05T00:00:00Z"), 0, 0, 0, 50000],
  { time: Date.parse("2025-05-06T00:00:00Z") / 1000, close: 100000 },
];
const dailyFallbackPack = api.pack({
  updatedThrough: "2025-05-07",
  days: [
    { date: "2025-05-05", netFlowUsd: 100e6, perEtfUsd: { IBIT: 60e6, FBTC: 40e6 }, btcCloseUsd: 0 },
    { date: "2025-05-06", netFlowUsd: 100e6, perEtfUsd: { IBIT: 60e6, FBTC: 40e6 }, btcCloseUsd: 0 },
    { date: "2025-05-07", netFlowUsd: 100e6, perEtfUsd: { IBIT: 60e6, FBTC: 40e6 }, btcCloseUsd: 0 },
  ],
});
const fbPer = api.efPerDay(dailyFallbackPack, 3);
assert.equal(fbPer.btc.prices[0], 50000, "Exact-date array DAILY entry resolves close");
assert.equal(fbPer.btc.prices[1], 100000, "Exact-date object DAILY entry resolves close");
assert.equal(fbPer.btc.prices[2], 0, "Missing date in DAILY must NOT carry forward previous day close");
assert.equal(fbPer.btc.values[0].t, 2000);
assert.equal(fbPer.btc.values[1].t, 1000);
assert.equal(fbPer.btc.values[2].t, null, "Unmatched date BTC must be null");
delete sandbox.DAILY;

// 13. Same-row aumDate / aumPx -> aumBtc (Farside backfill without AUM must not mismatch price)
const aumBackfillDays = [
  ...multiDays,
  { date: "2026-12-31", netFlowUsd: 90e6, perEtfUsd: { IBIT: 50e6, FBTC: 40e6 }, btcCloseUsd: 90000 }, // no totalNetAssetsUsd
];
const packedAum = api.pack({ updatedThrough: "2026-12-31", days: aumBackfillDays });
assert.equal(packedAum.aumDate, "2026-12-30");
assert.equal(packedAum.aumPx, 48246);
const mAum = api.computeMetrics(packedAum, "t", "d", 90);
assert.ok(Math.abs(mAum.aumBtc - 55.79e9 / 48246) < 1e-4, "aumBtc must divide aum by same-row aumPx, not latest day price");

// 14. BTC formatters (ZH & EN, <=6 chars in cell)
sandbox.window.BTC_LANG = "zh";
assert.equal(api.fmtBtcHero(1101.5), "+1,102");
assert.equal(api.fmtBtcHero(-181.3), "−181");
assert.equal(api.fmtBtcHero(0.42), "+0.4");
assert.equal(api.fmtBtcHero(0.05, true), "+<0.1");
assert.equal(api.fmtBtcHero(0), "0");
assert.equal(api.fmtBtcHero(null), "—");
assert.equal(api.fmtBtcCell(14583, true), "+14.6k");
assert.equal(api.fmtBtcCell(-136152, true), "−136k");
assert.equal(api.fmtBtcCell(5875, true), "+5,875");
assert.ok(api.fmtBtcCell(14583, true).length <= 6 && api.fmtBtcCell(-136152, true).length <= 6);
assert.equal(api.fmtBtcUnsigned(1156359), "115.6万");
assert.equal(api.axBtc(-150000), "−150k");
assert.equal(api.axBtc(2500), "2.5k");
sandbox.window.BTC_LANG = "en";
assert.equal(api.fmtBtcUnsigned(1156359), "1.16M");
sandbox.window.BTC_LANG = "zh";

// 15. dailyCard BTC/USD toggle, context strip (450 vs 900 pre-halving), dual-line summary, 11-col CSV, EN zero CJK, #stableX isolation
function extractFn(src, name) {
  const mFn = new RegExp(`function\\s+${name}\\s*\\(`).exec(src);
  assert.ok(mFn, `Function ${name} not found`);
  let i = src.indexOf("{", mFn.index), depth = 0, str = "", lc = false, bc = false;
  for (; i < src.length; i++) {
    const c = src[i], nxt = src[i + 1];
    if (lc) { if (c === "\n") lc = false; continue; }
    if (bc) { if (c === "*" && nxt === "/") { bc = false; i++; } continue; }
    if (str) { if (c === "\\") { i++; continue; } if (c === str) str = ""; continue; }
    if (c === "/" && nxt === "/") { lc = true; i++; continue; }
    if (c === "/" && nxt === "*") { bc = true; i++; continue; }
    if (c === '"' || c === "'" || c === "`") { str = c; continue; }
    if (c === "{") depth++;
    else if (c === "}") { depth--; if (depth === 0) return src.slice(mFn.index, i + 1); }
  }
  throw new Error(`Unclosed ${name}`);
}
const dcCode = `${extractFn(html, "dayGesture")}\n${extractFn(html, "dailyCard")}`;

function runDailyCardHarness({ lang = "zh", stable = false, model, state }) {
  let renderedHtml = "";
  let capturedCsv = "";
  const nodes = new Map();
  const getNode = sel => {
    if (!nodes.has(sel)) {
      nodes.set(sel, {
        dataset: {}, style: {}, hidden: false, disabled: false, className: "",
        textContent: "", _innerHTML: "", attrs: {},
        get innerHTML() { return this._innerHTML; },
        set innerHTML(v) { this._innerHTML = String(v); this.textContent = String(v).replace(/<[^>]+>/g, "").replace(/&lt;/g, "<"); },
        clientWidth: 325, isConnected: true,
        classList: { toggle() {} },
        setAttribute(k, v) { this.attrs[k] = String(v); },
        getAttribute(k) { return this.attrs[k] ?? null; },
        querySelector: s => getNode(sel + " " + s),
        querySelectorAll: () => [],
      });
    }
    return nodes.get(sel);
  };
  const rootNode = {
    isConnected: true, onclick: null,
    querySelector: s => getNode(s),
    querySelectorAll: () => [],
    appendChild() {},
    focus() {},
  };
  const box = {
    get innerHTML() { return renderedHtml; },
    set innerHTML(v) { renderedHtml = String(v); },
    querySelector: () => rootNode,
    getBoundingClientRect: () => ({ top: 100 }),
  };
  let paintCalls = 0;
  const vmCtx = {
    en: () => lang === "en",
    pct: v => (Number.isFinite(v) ? (v * 100).toFixed(2) + "%" : "—"),
    Blob: function (parts) { capturedCsv = parts.join(""); },
    URL: { createObjectURL: () => "blob:test", revokeObjectURL: () => {} },
    document: { createElement: () => ({ click() {}, remove() {} }) },
    setTimeout: () => 0,
    Number, Math, Array, Object, Set, String,
  };
  vm.createContext(vmCtx);
  vm.runInContext(dcCode, vmCtx);
  const cfg = stable
    ? { stable: true, title: lang === "en" ? "Stablecoin caps" : "稳定币市值", names: { t: lang === "en" ? "Total" : "合计", u: "USDT", c: "USDC" }, icon: () => "", ranges: [7, 30, 180], available: 180, refresh: "", loading: false, warning: "", paint() { paintCalls++; }, trend() {} }
    : { stable: false, title: lang === "en" ? "Spot BTC ETFs" : "BTC 现货 ETF", names: { t: lang === "en" ? "All" : "合计", i: "IBIT", f: "FBTC", o: lang === "en" ? "Others" : "其他" }, sub: { i: "BlackRock", f: "Fidelity", o: "Other ETFs" }, icon: () => "", ranges: [5, 20, 60], available: 60, refresh: "", loading: false, warning: "", paint() { paintCalls++; }, trend() {} };
  vmCtx.dailyCard(box, state, model, cfg);
  return {
    renderedHtml, getNode, rootNode,
    getCsv: () => {
      rootNode.onclick({
        target: { closest: () => ({ disabled: false, id: "", dataset: {}, hasAttribute: a => a === "data-dc-export" }) },
        stopPropagation() {},
      });
      return capturedCsv;
    },
    clickUnit: u => {
      rootNode.onclick({
        target: { closest: () => ({ disabled: false, id: "", dataset: { dcUnit: u }, hasAttribute: () => false }) },
        stopPropagation() {},
      });
    },
    getPaintCalls: () => paintCalls,
  };
}

// 15a. ETF ZH default BTC mode
const etfModel5 = api.efPerDay(packedMulti, 5);
const zhBtc = runDailyCardHarness({ lang: "zh", model: etfModel5, state: { key: "t", selected: "", summary: false, help: false, unit: "btc" } });
assert.equal(zhBtc.getNode("[data-dc-value]").textContent, "+1,102BTC");
assert.equal(zhBtc.getNode("[data-dc-alt]").textContent, "+0.53 亿美元");
assert.ok(zhBtc.getNode("[data-dc-ctx]").textContent.includes("2.4 天") && zhBtc.getNode("[data-dc-ctx]").textContent.includes("$48,246"));
assert.ok(zhBtc.renderedHtml.includes('data-dc-unit="btc" aria-pressed="true"') && zhBtc.renderedHtml.includes('data-dc-unit="usd" aria-pressed="false"'));
assert.ok(zhBtc.getNode(".dc-sheet").innerHTML.includes("−181") && zhBtc.getNode(".dc-sheet").innerHTML.includes("+1,175"));
assert.ok(zhBtc.getNode('[data-dc-change="i"]').innerHTML.includes('<em class="dc-sub">−0.09亿</em>'));
// Toggle to USD via click
const toggleState = { key: "t", selected: "", summary: false, help: false, unit: "btc" };
const zhTog = runDailyCardHarness({ lang: "zh", model: etfModel5, state: toggleState });
zhTog.clickUnit("usd");
assert.equal(toggleState.unit, "usd");
assert.equal(zhTog.getPaintCalls(), 1);
const zhUsd = runDailyCardHarness({ lang: "zh", model: etfModel5, state: toggleState });
assert.equal(zhUsd.getNode("[data-dc-value]").textContent, "+0.53亿美元");
assert.equal(zhUsd.getNode("[data-dc-alt]").textContent, "+1,102 BTC");

// 15b. Pre-halving date uses 900 BTC/day benchmark (90M / 60000 = 1500 BTC -> 1500/900 = 1.7d, NOT 1500/450 = 3.3d)
const preHalving = runDailyCardHarness({ lang: "en", model: api.efPerDay(packedMulti, 8), state: { key: "t", selected: "2024-03-15", summary: false, help: false, unit: "btc" } });
assert.ok(preHalving.getNode("[data-dc-ctx]").textContent.includes("~1.7d mined"), "Pre-halving 2024-03-15 must divide by 900 BTC/day");

// 15c. EN mode: zero CJK character leaks anywhere in rendered HTML, hero, context, ledger, summary
const enBtc = runDailyCardHarness({ lang: "en", model: etfModel5, state: { key: "t", selected: "", summary: false, help: true, unit: "btc" } });
const allEnText = [
  enBtc.renderedHtml,
  enBtc.getNode("[data-dc-label]").textContent,
  enBtc.getNode("[data-dc-value]").textContent,
  enBtc.getNode("[data-dc-alt]").textContent,
  enBtc.getNode("[data-dc-ctx]").textContent,
  enBtc.getNode(".dc-sheet").innerHTML,
  enBtc.getNode('[data-dc-change="i"]').innerHTML,
  enBtc.getNode('[data-dc-change="f"]').innerHTML,
  enBtc.getNode('[data-dc-change="o"]').innerHTML,
].join("\n");
assert.ok(!/[\u4e00-\u9fff]/.test(allEnText), `Found unexpected CJK character in EN mode: ${allEnText.match(/[\u4e00-\u9fff]+/)}`);
assert.equal(enBtc.getNode("[data-dc-value]").textContent, "+1,102BTC");
assert.equal(enBtc.getNode("[data-dc-alt]").textContent, "+$53.15M");

// 15d. 11-column ETF CSV export (including blank BTC cells when close missing)
const csvMissing = runDailyCardHarness({ lang: "en", model: api.efPerDay(missingPx, 8), state: { key: "t", selected: "", summary: false, help: false, unit: "btc" } }).getCsv().replace(/^\uFEFF/, "");
const csvLines = csvMissing.split("\r\n");
assert.equal(csvLines[0], "Date (ET),IBIT USD,FBTC USD,Other ETFs USD,Net flow USD,BTC Ref Close USD,IBIT BTC (est),FBTC BTC (est),Other ETFs BTC (est),Net flow BTC (est),Status");
assert.equal(csvLines.length, 9); // header + 8 rows
const missingCsvCols = csvLines[3].split(","); // 2025-05-06 has missing close
assert.equal(missingCsvCols[0], "2025-05-06");
assert.equal(missingCsvCols[5], "", "Missing BTC Ref Close USD must export blank, not 0");
assert.equal(missingCsvCols[9], "", "Missing Net flow BTC (est) must export blank, not 0");
const latestCsvCols = csvLines[8].split(",");
assert.equal(latestCsvCols[0], "2026-12-30");
assert.equal(latestCsvCols[5], "48246");
assert.equal(latestCsvCols[9], "1101.65");

// 15e. Auto-fallback to USD when window has zero valid BTC closes
const noPxModel = { ...etfModel5, btc: { values: etfModel5.btc.values.map(() => ({ t: null, i: null, f: null, o: null })), totals: { t: null, i: null, f: null, o: null }, prices: [0, 0, 0, 0, 0] } };
const fallbackRes = runDailyCardHarness({ lang: "zh", model: noPxModel, state: { key: "t", selected: "", summary: false, help: false, unit: "btc" } });
assert.equal(fallbackRes.getNode("[data-dc-value]").textContent, "+0.53亿美元");
assert.ok(fallbackRes.renderedHtml.includes('data-dc-unit="btc" aria-pressed="false" disabled'));

// 15f. #stableX isolation: zero BTC chrome, untouched 7-column CSV
const stableModel = {
  days: ["2026-12-28", "2026-12-29", "2026-12-30"],
  values: [
    { u: 1e8, c: 2e8, t: 3e8, btc: 0.01, cap: { u: 120e9, c: 40e9 } },
    { u: -0.5e8, c: 1.5e8, t: 1e8, btc: -0.02, cap: { u: 119.95e9, c: 40.15e9 } },
    { u: 2e8, c: 1e8, t: 3e8, btc: 0.03, cap: { u: 120.15e9, c: 40.25e9 } },
  ],
  totals: { u: 2.5e8, c: 4.5e8, t: 7e8, btc: 0.02 },
};
const stRes = runDailyCardHarness({ lang: "zh", stable: true, model: stableModel, state: { key: "t", selected: "", summary: false, help: false } });
assert.ok(!stRes.renderedHtml.includes("dc-unit") && !stRes.renderedHtml.includes("dc-ctx") && !stRes.renderedHtml.includes("dc-alt") && !stRes.renderedHtml.includes('class="dc-sub"'), "#stableX must have zero ETF BTC chrome");
const stCsv = stRes.getCsv().replace(/^\uFEFF/, "").split("\r\n");
assert.equal(stCsv[0], "Date (UTC),USDT delta USD,USDC delta USD,Combined delta USD,USDT cap USD,USDC cap USD,BTC daily %");

console.log("PASS V2.6.6 ETF BTC quantity, dual-unit dailyCard, CSV export, EN i18n, and stableX isolation");
