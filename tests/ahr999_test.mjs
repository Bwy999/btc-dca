// Offline verification suite for AHR999 Tribute Page (V2.4.2)
// Tests exact formula parity with AHR999_Gemini.md §4 reference table (2026-09-26 UTC from seed-cycle),
// homepage focusAhrHistory parity, gap handling, UTC close cutoff, intraday live trial, and zero demo data.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const ROOT = new URL("..", import.meta.url).pathname;
const read = rel => fs.readFileSync(path.join(ROOT, rel), "utf8");

const ahrHtml = read("ahr999.html");
const srcHtml = read("source/index.html");
const seedFile = fs.readdirSync(path.join(ROOT, "assets")).find(f => /^seed-cycle\.[0-9a-f]{10}\.js$/.test(f));
assert(seedFile, "seed-cycle asset must exist");
const seedJs = read(path.join("assets", seedFile));

// Load CYCLE_SEED from site asset (test-only verification, never embedded in ahr999.html)
const seedCtx = vm.createContext({});
vm.runInContext(seedJs + ";globalThis.__SEED=CYCLE_SEED;", seedCtx);
const seedRows = seedCtx.__SEED.rows;
assert(Array.isArray(seedRows) && seedRows.length > 5000, "CYCLE_SEED rows loaded");

// Extract pure calculation functions from ahr999.html without touching DOM
const scripts = [...ahrHtml.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1]);
assert.equal(scripts.length, 2, "ahr999.html should have 2 clean inline scripts");
const mainScript = scripts[1];
const startIdx = mainScript.indexOf("const DAY_MS=");
const endIdx = mainScript.indexOf("// --- Storage & IndexedDB");
assert(startIdx > 0 && endIdx > startIdx, "pure calculation block found");
const pureCode = mainScript.slice(startIdx, endIdx);
const calcCtx = vm.createContext({
  window: { BTC_LANG: "zh" },
  $: () => ({ textContent: "" }),
  localStorage: { getItem: () => null },
  finite: v => { const n = Number(v); return Number.isFinite(n) ? n : null; },
});
vm.runInContext(pureCode, calcCtx);

let passed = 0;
function check(name, fn) {
  fn();
  passed++;
  console.log("  PASS:", name);
}

// 1. No embedded demo data, relative links, build sync
check("Static hygiene: no embedded demo seed, relative links, V2.4.2 build ID", () => {
  assert(!ahrHtml.includes("const seed=[["), "must not embed design demo seed array");
  assert(!ahrHtml.includes("设计预览"), "must not contain design preview banner");
  assert(!ahrHtml.includes("非实时行情"), "must not contain 'not live' preview notice");
  assert(!ahrHtml.includes("data:image/png;base64,"), "must use ./btc-logo.png, not base64 PNG");
  assert(ahrHtml.includes('href="./index.html#ahr"'), "must link back to ./index.html#ahr");
  assert(ahrHtml.includes('src="./btc-logo.png"'), "must use ./btc-logo.png");
  assert(ahrHtml.includes('content="2.4.2-20261213"'), "must carry 2.4.2-20261213 build meta");
  assert(ahrHtml.includes('class="art"'), "must retain mountain contour SVG");
  assert(ahrHtml.includes("1<mark>AHR999</mark>Dsz1J3it2XHjKJvWsMqRaTaBchm"), "must retain tribute address");
  assert(ahrHtml.includes("https://www.coinglass.com/pro/i/ahr999"), "must retain CoinGlass reference");
  assert(ahrHtml.includes("https://gist.github.com/BitcoinWukong/9c70c5e6b67edeb1423bbcf50cf3e1e2"), "must retain Gist reference");
});

// 2. Reference sample check (2026-09-26 UTC from assets/seed-cycle.*.js, §4 table)
check("Reference table parity (2026-09-26 UTC): Refit & Classic exact numbers", () => {
  const nowAfter = Date.UTC(2026, 8, 27, 12, 0, 0);
  const { series } = calcCtx.buildCompletedSeries(seedRows, nowAfter);
  const target = series.find(r => r.date === "2026-09-26");
  assert(target, "2026-09-26 row must exist");
  assert.equal(target.p.toFixed(2), "84146.38");
  assert.equal(target.c.toFixed(2), "70258.39");
  assert.equal(target.g[0].toFixed(2), "135319.65");
  assert.equal(target.g[1].toFixed(2), "176864.34");
  assert.equal(target.v[0].toFixed(3), "0.745");
  assert.equal(target.v[1].toFixed(3), "0.570");
  assert.equal(Math.round(Math.sqrt(0.45 * target.c * target.g[0])), 65409);
  assert.equal(Math.round(Math.sqrt(0.45 * target.c * target.g[1])), 74778);
});

// 3. Exact 1:1 parity with homepage source/index.html focusAhrHistory()
check("Homepage parity: ahr999.html matches source/index.html focusAhrHistory for both models", () => {
  const hCtx = vm.createContext({ CYCLE_SEED: seedCtx.__SEED });
  const ahrConstStart = srcHtml.indexOf("const AHR_A=");
  const ahrShiftEnd = srcHtml.indexOf("function focusAhrSnapshot(", srcHtml.indexOf("function focusDailyRows("));
  assert(ahrConstStart > 0 && ahrShiftEnd > ahrConstStart);
  const lineAhr = srcHtml.slice(ahrConstStart, srcHtml.indexOf("\n", ahrConstStart));
  const fnCoinDaysIdx = srcHtml.indexOf("function ahrCoinDays(");
  const fnShiftIdx = srcHtml.indexOf("function ahrShift(");
  const fnFocusDailyIdx = srcHtml.indexOf("function focusDailyRows(");
  const focusDayLine = "const FOCUS_DAY=86400,AHR_GENESIS_MS=Date.UTC(2009,0,3);";
  const fnCoinDays = srcHtml.slice(fnCoinDaysIdx, srcHtml.indexOf("\n", fnCoinDaysIdx));
  const fnShift = srcHtml.slice(fnShiftIdx, srcHtml.indexOf("\n", fnShiftIdx));
  const fnFocusHist = srcHtml.slice(fnFocusDailyIdx, ahrShiftEnd);
  vm.runInContext([focusDayLine, lineAhr, fnCoinDays, fnShift, fnFocusHist].join("\n"), hCtx);

  const nowMs = Date.UTC(2026, 8, 27, 12, 0, 0);
  const homeRefit = hCtx.focusAhrHistory([], "refit", nowMs);
  const homeClassic = hCtx.focusAhrHistory([], "classic", nowMs);
  const pageRes = calcCtx.buildCompletedSeries(seedRows, nowMs).series;

  assert.equal(pageRes.length, homeRefit.length, "same series length");
  assert.equal(pageRes.length, homeClassic.length, "same classic series length");
  for (const i of [0, 500, 2500, pageRes.length - 10, pageRes.length - 1]) {
    assert.equal(pageRes[i].t, homeRefit[i].time, `time match at ${i}`);
    assert(Math.abs(pageRes[i].v[0] - homeRefit[i].value) < 1e-12, `refit mismatch at ${i}`);
    assert(Math.abs(pageRes[i].v[1] - homeClassic[i].value) < 1e-12, `classic mismatch at ${i}`);
  }
});

// 4. Gap handling: missing day resets 200D harmonic window (never bridges gap)
check("Gap integrity: missing day resets 200-day window without bridging", () => {
  const baseDay = Date.UTC(2025, 0, 1) / 86400000;
  const rows = [];
  for (let i = 0; i < 250; i++) {
    if (i === 150) continue; // 1-day gap!
    rows.push({ t: (baseDay + i) * 86400, c: 50000 + i * 10 });
  }
  const res = calcCtx.buildCompletedSeries(rows, Date.UTC(2026, 0, 1));
  assert.equal(res.series.length, 0, "150 days + 99 days after gap must yield 0 valid 200D rows");
});

// 5. UTC close cutoff & intraday live trial separation
check("UTC close vs intraday trial: live price never alters yesterday's close & respects gaps", () => {
  const todayDay = Math.floor(Date.UTC(2026, 8, 27, 10, 0, 0) / 86400000);
  const nowMs = Date.UTC(2026, 8, 27, 10, 0, 0);
  // Inject an unfinished today candle into raw input
  const rawWithToday = seedRows.concat([{ time: todayDay * 86400, close: 99999 }]);
  const built = calcCtx.buildCompletedSeries(rawWithToday, nowMs);
  assert.equal(built.series.at(-1).date, "2026-09-26", "today unfinished candle excluded from completed series");
  assert.equal(built.series.at(-1).p.toFixed(2), "84146.38", "yesterday close untouched by today quote");

  // Intraday trial when yesterday (2026-09-26) is continuous to today (2026-09-27)
  const trial = calcCtx.buildLiveTrial(built.completed, { price: 88000, change: 4.5, source: "Binance", ts: nowMs, cached: false }, nowMs);
  assert.equal(trial.valid, true, "continuous 199 closes + live spot produces valid intraday trial");
  assert.equal(trial.date, "2026-09-27");
  assert(trial.v[0] > 0 && trial.v[1] > 0);

  // Intraday trial when history lags by 2 days (now = 2026-09-29, last close = 2026-09-26): must NOT bridge gap
  const laggedNow = Date.UTC(2026, 8, 29, 10, 0, 0);
  const laggedTrial = calcCtx.buildLiveTrial(built.completed, { price: 88000, change: 1.0, source: "Binance", ts: laggedNow, cached: false }, laggedNow);
  assert.equal(laggedTrial.valid, false, "lagged history must not fabricate bridged 200D intraday cost");
  assert.equal(laggedTrial.p, 88000, "spot price still retained as reference");
});

console.log(`ALL ${passed} AHR999 V2.4.2 offline checks passed.`);
