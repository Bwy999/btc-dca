// Offline verification suite for AHR999 Tribute Page (V2.4.2-20261214)
// Covers §4 formula parity, homepage focusAhrHistory parity, and ALL 9 review fixes (高 01–04, 二.1–5).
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

const seedCtx = vm.createContext({});
vm.runInContext(seedJs + ";globalThis.__SEED=CYCLE_SEED;", seedCtx);
const seedRows = seedCtx.__SEED.rows;
assert(Array.isArray(seedRows) && seedRows.length > 5000, "CYCLE_SEED rows loaded");
const fullRows = seedRows.filter(r => r.time <= Date.UTC(2026, 8, 26) / 1000);

const scripts = [...ahrHtml.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1]);
assert.equal(scripts.length, 2, "ahr999.html should have 2 clean inline scripts");
const mainScript = scripts[1];
const startIdx = mainScript.indexOf("const DAY_MS=");
const endIdx = mainScript.indexOf("// --- Storage & IndexedDB");
assert(startIdx > 0 && endIdx > startIdx, "pure calculation block found");
const pureCode = mainScript.slice(startIdx, endIdx);

function makePureCtx() {
  const ctx = vm.createContext({
    window: { BTC_LANG: "zh" },
    $: () => ({ textContent: "" }),
    localStorage: { getItem: () => null },
  });
  vm.runInContext(pureCode, ctx);
  return ctx;
}

// Lightweight DOM harness to run the full ahr999.html script for UI/chart/gesture/loader tests
function makeDomHarness({ nowMs, lang = "zh", width = 440 } = {}) {
  let fakeNow = nowMs ?? Date.UTC(2026, 8, 27, 20, 0, 0);
  const store = new Map();
  const els = new Map();
  let clipboardText = "";
  const docListeners = new Map();
  const winListeners = new Map();

  function mkEl(id = "") {
    const attrs = new Map();
    const classes = new Set();
    let capturedId = null;
    const el = {
      id,
      tagName: "DIV",
      textContent: "",
      innerText: "",
      _innerHTML: "",
      get innerHTML() { return this._innerHTML; },
      set innerHTML(v) { this._innerHTML = String(v); this.innerText = String(v).replace(/<[^>]+>/g, " ").trim(); },
      value: "",
      hidden: false,
      disabled: false,
      title: "",
      style: {},
      dataset: {},
      children: [],
      parentNode: null,
      clientWidth: id === "plot" ? width - 32 : width,
      clientHeight: id === "plot" ? 210 : 120,
      classList: {
        add(c) { classes.add(c); },
        remove(c) { classes.delete(c); },
        toggle(c, force) { if (force === undefined) { classes.has(c) ? classes.delete(c) : classes.add(c); } else if (force) classes.add(c); else classes.delete(c); },
        contains(c) { return classes.has(c); }
      },
      setAttribute(k, v) { attrs.set(k, String(v)); },
      getAttribute(k) { return attrs.get(k) ?? null; },
      removeAttribute(k) { attrs.delete(k); },
      getBoundingClientRect() { return { left: 16, top: 100, width: this.clientWidth, height: this.clientHeight }; },
      setPointerCapture(pid) { capturedId = pid; },
      hasPointerCapture(pid) { return capturedId === pid; },
      append(...nodes) { for (const n of nodes) { n.parentNode = this; this.children.push(n); } },
      replaceChildren() { this.children = []; },
      querySelector(sel) {
        if (sel === "svg") return getEl("__svg_" + id);
        return null;
      },
      querySelectorAll() { return []; },
      select() {},
      remove() {},
    };
    return el;
  }

  function getEl(id) {
    if (!els.has(id)) els.set(id, mkEl(id));
    return els.get(id);
  }

  const docEl = mkEl("html");
  docEl.lang = lang === "en" ? "en" : "zh-CN";
  docEl.dataset.theme = "light";
  const mainEl = mkEl("main");

  const document = {
    documentElement: docEl,
    title: "",
    visibilityState: "visible",
    body: mkEl("body"),
    getElementById: getEl,
    createElement(tag) { const e = mkEl(""); e.tagName = tag.toUpperCase(); return e; },
    querySelector(sel) {
      if (sel === "main") return mainEl;
      if (sel.includes("theme-color")) return getEl("__theme_meta");
      return null;
    },
    querySelectorAll() { return []; },
    execCommand() { return true; },
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    }
  };

  const localStorage = {
    getItem(k) { return store.has(k) ? store.get(k) : null; },
    setItem(k, v) { store.set(k, String(v)); },
    removeItem(k) { store.delete(k); }
  };

  const timers = [];
  const win = {
    BTC_LANG: lang,
    document,
    localStorage,
    location: { hash: "#top", protocol: "http:" },
    navigator: {
      clipboard: { writeText: async txt => { clipboardText = txt; } }
    },
    matchMedia: () => ({ matches: width < 1000, addEventListener() {} }),
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push(fn);
    },
    setTimeout(fn, ms) { const id = timers.length + 1; timers.push({ id, fn, ms, cleared: false }); return id; },
    clearTimeout(id) { const t = timers.find(x => x.id === id); if (t) t.cleared = true; },
    fetch: async () => { throw new Error("offline"); },
    AbortController,
    Date: new Proxy(Date, {
      construct(target, args) { return args.length ? new target(...args) : new target(fakeNow); },
      get(target, prop) { return prop === "now" ? () => fakeNow : target[prop]; }
    })
  };
  win.window = win;

  // Prevent automatic initial loadData(false) before tests install mocks
  const bootNeedle = "\nloadData(false);";
  assert(mainScript.includes(bootNeedle), "boot loadData(false) line found");
  const patchedScript = mainScript.replace(bootNeedle, "\n// boot deferred for test");
  const ctx = vm.createContext(win);
  vm.runInContext(patchedScript, ctx);

  return {
    ctx,
    els,
    getEl,
    store,
    setNow(ms) { fakeNow = ms; },
    getClipboard() { return clipboardText; },
    fireDoc(type, ev = {}) { (docListeners.get(type) || []).forEach(fn => fn(ev)); },
    fireWin(type, ev = {}) { (winListeners.get(type) || []).forEach(fn => fn(ev)); },
  };
}

let passed = 0;
async function check(name, fn) {
  await fn();
  passed++;
  console.log("  PASS:", name);
}

const calcCtx = makePureCtx();

// 1. Static hygiene & 二.5 CSS
await check("Static hygiene & 二.5 CSS: build synced with site, zero demo seed, relative links, 320px EN art & touch targets", () => {
  const expectedBuild = (srcHtml.match(/const BUILD_ID="([^"]+)"/) || [])[1];
  assert(expectedBuild && /^\d+\.\d+\.\d+-\d{8}$/.test(expectedBuild), "source BUILD_ID valid");
  assert(!ahrHtml.includes("const seed=[["), "must not embed design demo seed array");
  assert(!ahrHtml.includes("设计预览"), "must not contain design preview banner");
  assert(!ahrHtml.includes("非实时行情"), "must not contain 'not live' preview notice");
  assert(!ahrHtml.includes("data:image/png;base64,"), "must use ./btc-logo.png, not base64 PNG");
  assert(ahrHtml.includes('href="./index.html#ahr"'), "must link back to ./index.html#ahr");
  assert(ahrHtml.includes('src="./btc-logo.png"'), "must use ./btc-logo.png");
  assert(ahrHtml.includes(`content="${expectedBuild}"`), `must carry ${expectedBuild} build meta`);
  assert(ahrHtml.includes(`BUILD_ID="${expectedBuild}"`), `must carry ${expectedBuild} BUILD_ID`);
  assert(ahrHtml.includes('class="art"'), "must retain mountain contour SVG");
  assert(ahrHtml.includes('id="gapNotice"'), "must include #gapNotice container");
  assert(ahrHtml.includes(".segment button:after,.tabset button:after"), "must retain touch hit-target extensions");
  assert(ahrHtml.includes("html[lang=en] .hero .art{right:-26px}"), "must nudge 320px EN hero illustration right");
  assert(ahrHtml.includes("1<mark>AHR999</mark>Dsz1J3it2XHjKJvWsMqRaTaBchm"), "must retain tribute address");
  assert(ahrHtml.includes("https://www.coinglass.com/pro/i/ahr999"), "must retain CoinGlass reference");
  assert(ahrHtml.includes("https://gist.github.com/BitcoinWukong/9c70c5e6b67edeb1423bbcf50cf3e1e2"), "must retain Gist reference");
});

// 2. Reference sample check (2026-09-26 UTC from assets/seed-cycle.*.js, §4 table)
await check("Reference table parity (2026-09-26 UTC): Refit & Classic exact numbers", () => {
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
await check("Homepage parity: ahr999.html matches source/index.html focusAhrHistory for both models", () => {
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

// 4. 高 01 — Confirmed UTC close hygiene & UTC rollover (Beijing 07:59 -> 08:01)
await check("高 01: partial intraday candle never promoted across UTC rollover; cache triggers refresh", async () => {
  const tBefore = Date.UTC(2026, 8, 27, 23, 59, 0); // Beijing 07:59
  const tAfter = Date.UTC(2026, 8, 28, 0, 1, 0);    // Beijing 08:01 (after UTC midnight)
  const sep27Day = Math.floor(tBefore / 86400000);
  const rawWithPartial = fullRows.concat([{ time: sep27Day * 86400, close: 12345 }]);

  // filterConfirmedRows strips same-day candle at write/read time
  const filtered = calcCtx.filterConfirmedRows(rawWithPartial, tBefore, tAfter);
  assert.equal(calcCtx.dayIso(filtered.at(-1).day), "2026-09-26", "Sep 27 partial candle stripped after rollover");

  // Full harness: cached at 23:59 UTC with partial candle, resumed at 00:01 UTC offline -> stays on 2026-09-26 & warns
  const h = makeDomHarness({ nowMs: tAfter });
  let savedKv = null;
  h.ctx.ahrKvGet = async key => key === "ahr999_page_history_v1" ? { rows: rawWithPartial, ts: tBefore, source: "Binance" } : null;
  h.ctx.ahrKvPut = async (key, val) => { savedKv = { key, val }; };
  h.ctx.fetchPrecomputedHistory = async () => null;
  let fetchCalled = 0;
  h.ctx.binance = async () => { fetchCalled++; throw new Error("offline"); };
  h.ctx.timedJson = async () => { throw new Error("offline"); };
  await h.ctx.loadData(false);
  assert(fetchCalled > 0, "must attempt network fetch after UTC rollover even within 12h");
  assert.equal(h.getEl("levdate").textContent, "2026-09-26", "must stay on last confirmed UTC close 2026-09-26");
  assert.equal(h.getEl("gapNotice").hidden, false, "must show rollover pending notice");
  assert(h.getEl("gapNotice").textContent.includes("2026-09-26"), "notice mentions last confirmed date");

  // Now network comes back online with confirmed 2026-09-27 close + open 2026-09-28 candle -> saves only <= 2026-09-27
  const sep28Day = sep27Day + 1;
  const liveKlines = fullRows.slice(-400).concat([
    { time: sep27Day * 86400, close: 85500 },
    { time: sep28Day * 86400, close: 99999 } // unfinished today candle!
  ]).map(r => [r.time * 1000, r.close, r.close, r.close, r.close]);
  h.ctx.binance = async pathStr => pathStr.includes("klines") ? liveKlines : { lastPrice: "86000", priceChangePercent: "0.5" };
  await h.ctx.loadData(true);
  assert.equal(h.getEl("levdate").textContent, "2026-09-27", "pulled newly confirmed 2026-09-27 close");
  assert(savedKv && savedKv.val.rows.at(-1).day === sep27Day, "saved cache excludes unfinished Sep 28 candle");
});

// 5. 高 02 — Strict live spot validation, null change, core.json unknown ts, copy snapshot
await check("高 02: reject stale/manual/unknown-ts/future/wrong-day quotes; null change never +0.00%; copy includes source & time", async () => {
  const nowMs = Date.UTC(2026, 8, 27, 20, 0, 0);
  const oldMs = nowMs - 7 * 86400000;
  const built = calcCtx.buildCompletedSeries(fullRows, nowMs);

  // Valid fresh spot with null change
  const ok = calcCtx.buildLiveTrial(built.completed, { price: 84000, change: null, source: "Binance", ts: nowMs, cached: false }, nowMs);
  assert.equal(ok.valid, true);
  assert.equal(ok.change, null, "null change must remain null (not 0)");

  // 7-day-old spot rejected
  const stale7d = calcCtx.buildLiveTrial(built.completed, { price: 12345, ts: oldMs, cached: true }, nowMs);
  assert.equal(stale7d.valid, false);
  assert.equal(stale7d.reason, "expired");
  assert.equal(stale7d.v, undefined);

  // 31-minute-old spot rejected
  const stale31m = calcCtx.buildLiveTrial(built.completed, { price: 84000, ts: nowMs - 31 * 60 * 1000, cached: true }, nowMs);
  assert.equal(stale31m.valid, false);
  assert.equal(stale31m.reason, "expired");

  // 10-minute-old spot across UTC midnight rejected (wrong UTC day)
  const afterMidnight = Date.UTC(2026, 8, 28, 0, 5, 0);
  const prevUtcSpot = Date.UTC(2026, 8, 27, 23, 55, 0);
  const built28 = calcCtx.buildCompletedSeries(fullRows.concat([{ time: Date.UTC(2026, 8, 27) / 1000, close: 85000 }]), afterMidnight);
  const wrongDay = calcCtx.buildLiveTrial(built28.completed, { price: 85000, ts: prevUtcSpot, source: "Binance", cached: false }, afterMidnight);
  assert.equal(wrongDay.valid, false);
  assert.equal(wrongDay.reason, "wrong_day");

  // Manual price, unknown ts, future ts rejected
  assert.equal(calcCtx.buildLiveTrial(built.completed, { price: 84000, ts: nowMs, manualPrice: true }, nowMs).valid, false);
  assert.equal(calcCtx.buildLiveTrial(built.completed, { price: 84000, ts: nowMs, source: "手动价格" }, nowMs).valid, false);
  assert.equal(calcCtx.buildLiveTrial(built.completed, { price: 84000, ts: 0, source: "Bitview" }, nowMs).valid, false);
  assert.equal(calcCtx.buildLiveTrial(built.completed, { price: 84000, ts: nowMs + 10 * 60 * 1000, source: "Binance" }, nowMs).valid, false);

  // Harness: core.json without ts must not invent Date.now(); manual btc_exec_v7 ignored; copy includes source & time
  const h = makeDomHarness({ nowMs });
  h.store.set("btc_exec_v7", JSON.stringify({ price: 99999, manualPrice: true }));
  assert.equal(h.ctx.readCachedPrice(), null, "manual btc_exec_v7 price must not enter live cache");
  h.ctx.binance = async () => { throw new Error("offline"); };
  h.ctx.timedJson = async url => url.includes("core.json") ? { latest: { price: 81000 } } : Promise.reject(new Error("offline"));
  const spotRes = await h.ctx.fetchSpot(true);
  assert.equal(spotRes.ts, 0, "core.json missing ts must stay 0, never Date.now()");
  assert.equal(h.ctx.buildLiveTrial(built.completed, spotRes, nowMs).valid, false);

  // Live strip with null change never renders +0.00%, and copy includes quote timestamp & source
  h.ctx.applyDataset(fullRows, { source: "Binance", ts: nowMs, cached: false }, { price: 84000, change: null, source: "Binance", ts: nowMs, cached: false }, false, false);
  assert(!h.getEl("liveStrip").innerHTML.includes("+0.00%"), "null change must not display +0.00%");
  await h.getEl("copy").onclick();
  assert(h.getClipboard().includes("数据来源: Binance"), "UTC close copy includes source");
  assert(h.getClipboard().includes("2026-09-27"), "UTC close copy includes timestamp");
});

// 6. 高 03 — Stale precomputed fallback & forced refresh toast
await check("高 03: stale precomputed fallback preserves original ts/stale flag and forced refresh toasts failure + date", async () => {
  const nowMs = Date.UTC(2026, 8, 27, 20, 0, 0);
  const oldMs = nowMs - 7 * 86400000; // 2026-09-20 20:00 UTC
  const h = makeDomHarness({ nowMs });
  let saved = null;
  h.ctx.ahrKvGet = async () => null;
  h.ctx.ahrKvPut = async (k, v) => { if (k === "ahr999_page_history_v1") saved = v; };
  h.ctx.binance = async () => { throw new Error("offline"); };
  h.ctx.timedJson = async () => { throw new Error("offline"); };
  h.ctx.fetchPrecomputedHistory = async () => ({ rows: h.ctx.normalizeRows(fullRows), fresh: false, stale: true, ts: oldMs, source: "站内预计算" });

  await h.ctx.loadData(true);
  assert(saved && saved.ts === oldMs && saved.fetchedAt === oldMs && saved.stale === true, "stale fallback must not get fresh fetchedAt/TTL");
  const noteTxt = h.getEl("note").textContent;
  assert(!noteTxt.includes("数据已更新"), "must NOT toast '数据已更新' on stale fallback");
  assert(noteTxt.includes("更新失败") && noteTxt.includes("沿用"), `expected failure fallback toast, got: ${noteTxt}`);
});

// 7. 高 04 — Day-key merge & short newer site cache
await check("高 04: day-key merge preserves newer dates & empty state shows last raw day and reason", async () => {
  const nowMs = Date.UTC(2026, 8, 27, 20, 0, 0);
  const oldMs = nowMs - 7 * 86400000;
  const merged = calcCtx.mergeRows(fullRows, fullRows.slice(0, -3));
  assert.equal(merged.at(-1).t, fullRows.at(-1).time, "mergeRows preserves newer days in base array");

  const h = makeDomHarness({ nowMs });
  h.ctx.ahrKvGet = async () => ({ rows: fullRows.slice(0, -3), ts: oldMs, source: "本机缓存" });
  h.store.set("btc_daily_v1", JSON.stringify(fullRows.slice(-1000)));
  const cached = await h.ctx.readCachedRows();
  assert.equal(cached.rows.at(-1).t, fullRows.at(-1).time, "readCachedRows keeps newer site cache tail");
  assert.equal(cached.rows[0].t, fullRows[0].time, "readCachedRows also keeps older page cache head");

  // Insufficient data empty state reports last raw date
  h.ctx.applyDataset(fullRows.slice(-50), { source: "Test", ts: nowMs, cached: false }, null, false, false);
  assert(h.getEl("emptyState").innerHTML.includes("2026-09-26"), "empty state shows last available raw date");
});

// 8. 二.1 — Touch vertical swipe never changes selected date (latest, historical, intraday); tap & scrub work
await check("二.1: touch vertical swipe + cancel preserves selected date; tap and horizontal scrub select cleanly", () => {
  const nowMs = Date.UTC(2026, 8, 27, 20, 0, 0);
  const h = makeDomHarness({ nowMs, width: 440 });
  h.ctx.applyDataset(fullRows, { source: "Binance", ts: nowMs, cached: false }, { price: 84500, change: 1.2, source: "Binance", ts: nowMs, cached: false }, false, false);
  const plot = h.getEl("plot");

  // Case A: latest close -> touch down at x=120, swipe vertically dy=80, pointercancel
  assert.equal(h.ctx.window.__AHR999__.getState().selectedDay, null);
  plot.onpointerdown({ isPrimary: true, pointerType: "touch", pointerId: 1, clientX: 120, clientY: 200 });
  assert.equal(h.ctx.window.__AHR999__.getState().selectedDay, null, "pointerdown must not immediately select date");
  plot.onpointermove({ isPrimary: true, pointerType: "touch", pointerId: 1, clientX: 122, clientY: 280 });
  plot.onpointercancel({ pointerId: 1 });
  assert.equal(h.ctx.window.__AHR999__.getState().selectedDay, null, "vertical swipe + cancel preserves latest close");

  // Case B: clean tap selects a historical date
  plot.onpointerdown({ isPrimary: true, pointerType: "touch", pointerId: 2, clientX: 120, clientY: 200 });
  plot.onpointerup({ isPrimary: true, pointerType: "touch", pointerId: 2, clientX: 122, clientY: 202 });
  const tappedDay = h.ctx.window.__AHR999__.getState().selectedDay;
  assert(tappedDay !== null, "clean tap selects date on pointerup");

  // Case C: vertical swipe from already-selected historical date preserves that date
  plot.onpointerdown({ isPrimary: true, pointerType: "touch", pointerId: 3, clientX: 300, clientY: 200 });
  plot.onpointermove({ isPrimary: true, pointerType: "touch", pointerId: 3, clientX: 302, clientY: 290 });
  plot.onpointerup({ isPrimary: true, pointerType: "touch", pointerId: 3, clientX: 302, clientY: 290 });
  assert.equal(h.ctx.window.__AHR999__.getState().selectedDay, tappedDay, "vertical swipe preserves previously selected day");

  // Case D: intraday live mode preserved on vertical swipe
  h.getEl("liveToggle").onclick();
  assert.equal(h.ctx.window.__AHR999__.getState().inspectLive, true);
  plot.onpointerdown({ isPrimary: true, pointerType: "touch", pointerId: 4, clientX: 100, clientY: 200 });
  plot.onpointermove({ isPrimary: true, pointerType: "touch", pointerId: 4, clientX: 101, clientY: 285 });
  plot.onpointercancel({ pointerId: 4 });
  assert.equal(h.ctx.window.__AHR999__.getState().inspectLive, true, "vertical swipe preserves intraday mode");

  // Case E: horizontal scrub updates date
  plot.onpointerdown({ isPrimary: true, pointerType: "touch", pointerId: 5, clientX: 200, clientY: 200 });
  plot.onpointermove({ isPrimary: true, pointerType: "touch", pointerId: 5, clientX: 260, clientY: 203 });
  plot.onpointerup({ isPrimary: true, pointerType: "touch", pointerId: 5, clientX: 260, clientY: 203 });
  assert.equal(h.ctx.window.__AHR999__.getState().inspectLive, false);
  assert(h.ctx.window.__AHR999__.getState().selectedDay !== tappedDay, "horizontal drag scrubs to new date");
});

// 9. 二.2 — Calendar-time X axis, gap-broken SVG segments & fill, trailing gap notice
await check("二.2: chart breaks stroke and fill across gaps, uses calendar X, and shows trailing gap stop reason", () => {
  const nowMs = Date.UTC(2026, 8, 27, 20, 0, 0);
  // Delete 2025-11-30 to create a 200D rebuild gap between 2025-11-29 and 2026-06-18
  const dropSec = Date.UTC(2025, 10, 30) / 1000;
  const gappedRows = fullRows.filter(r => r.time !== dropSec);
  const h = makeDomHarness({ nowMs, width: 1000 });
  h.ctx.applyDataset(gappedRows, { source: "Binance", ts: nowMs, cached: false }, null, false, false);
  // Click 1Y (365D) period button (index 2 in periodOpts: [30, 90, 365, 730, 1460, 0])
  h.getEl("periods").children[2].onclick();

  const svgHtml = h.getEl("plot").innerHTML;
  const shadeCount = (svgHtml.match(/fill="url\(#shade\)"/g) || []).length;
  assert.equal(shadeCount, 2, "must render 2 separate area fills broken across the gap");
  const primaryStrokes = (svgHtml.match(/stroke="var\(--primary\)" stroke-linecap="round"/g) || []).length;
  assert.equal(primaryStrokes, 2, "must render 2 separate primary curve paths broken across the gap");

  // Click 90D period button (index 1): slices by calendar day range (2026-06-29..2026-09-26), NOT slice(-90)
  h.getEl("periods").children[1].onclick();
  assert.equal((h.getEl("plot").innerHTML.match(/fill="url\(#shade\)"/g) || []).length, 1, "90D calendar window only shows contiguous tail");

  // Trailing gap: delete 2026-09-10 so 200D stops at 2026-09-09 while raw goes to 2026-09-26
  const trailDrop = Date.UTC(2026, 8, 10) / 1000;
  const trailGapped = fullRows.filter(r => r.time !== trailDrop);
  h.ctx.applyDataset(trailGapped, { source: "Binance", ts: nowMs, cached: false }, null, false, false);
  assert.equal(h.getEl("levdate").textContent, "2026-09-09");
  assert.equal(h.getEl("gapNotice").hidden, false, "trailing gap must show stop-calculation notice");
  assert(h.getEl("gapNotice").textContent.includes("2026-09-26") && h.getEl("gapNotice").textContent.includes("2026-09-09"));
});

// 10. 二.3 — Sub-dollar formatting in anchors, price table, and copy snapshot
await check("二.3: sub-dollar prices format accurately without $0 across anchors, table, and copy", async () => {
  const nowMs = Date.UTC(2026, 8, 27, 20, 0, 0);
  const h = makeDomHarness({ nowMs });
  const { usd } = h.ctx.window.__AHR999__;
  assert.equal(usd(84146.38), "$84,146");
  assert.equal(usd(12.345), "$12.35");
  assert.equal(usd(0.88), "$0.88");
  assert.equal(usd(0.1414569), "$0.14");
  assert.equal(usd(0.045), "$0.0450");
  assert.equal(usd(0.0023), "$0.00230");
  h.ctx.applyDataset(fullRows, { source: "Binance", ts: nowMs, cached: false }, null, false, false);
  // Click "All" period button (index 5) and press Home to jump to earliest valid day (2011-03-05)
  h.getEl("periods").children[5].onclick();
  h.getEl("plot").onkeydown({ key: "Home", preventDefault() {} });
  assert.equal(h.getEl("levdate").textContent, "2011-03-05", "Home on All jumps to 2011-03-05");
  assert(h.getEl("anchors").innerHTML.includes("$0.88"), "2011-03-05 close shows $0.88");
  assert(h.getEl("anchors").innerHTML.includes("$0.14"), "2011-03-05 200D cost shows $0.14");
  assert(!h.getEl("anchors").innerHTML.includes(">$0<"), "early anchors must not show $0");
  assert(!h.getEl("table").innerHTML.includes(">$0<"), "early price levels table must not show $0");
  await h.getEl("copy").onclick();
  assert(h.getClipboard().includes("$0.88") && h.getClipboard().includes("$0.14"), "copied snapshot uses sub-dollar usd()");
  assert(!h.getClipboard().includes("$0 "), "copied early snapshot must not show $0");
});

// 11. 二.4 — Non-blocking first paint & request sequence guard
await check("二.4: fast recent history paints immediately while deep history hangs; reqSeq blocks stale overwrite & keeps selectedDay", async () => {
  const nowMs = Date.UTC(2026, 8, 27, 20, 0, 0);
  const h = makeDomHarness({ nowMs });
  let resolveDeep;
  const deepPromise = new Promise(res => { resolveDeep = res; });

  h.ctx.ahrKvGet = async () => null;
  h.ctx.fetchHistory = async () => ({ rows: h.ctx.normalizeRows(fullRows.slice(-600)), ts: nowMs, dataTs: nowMs, fetchedAt: nowMs, source: "Binance", cached: false, stale: false, refreshed: true });
  h.ctx.fetchSpot = async () => ({ price: 84500, change: 1.0, source: "Binance", ts: nowMs, cached: false });
  h.ctx.fetchDeepHistory = () => deepPromise;

  await h.ctx.loadData(false);
  // Deep history is STILL pending, yet chart must already have 401 points & refresh button must be enabled!
  assert.equal(h.ctx.window.__AHR999__.getState().daysCount, 401, "chart renders immediately from 600 recent days");
  assert.equal(h.getEl("refresh").disabled, false, "refresh button must not be blocked by slow deep history");

  // Select a specific historical day via keyboard before deep history arrives
  h.getEl("plot").onkeydown({ key: "ArrowLeft", preventDefault() {} });
  h.getEl("plot").onkeydown({ key: "ArrowLeft", preventDefault() {} });
  const chosenDay = h.ctx.window.__AHR999__.getState().selectedDay;
  assert(chosenDay !== null, "keyboard selected a historical day");

  // Now deep history finishes -> total points expand, selectedDay preserved!
  resolveDeep(h.ctx.normalizeRows(fullRows));
  await new Promise(r => setTimeout(r, 10));
  assert(h.ctx.window.__AHR999__.getState().daysCount > 5000, "deep history merged asynchronously");
  assert.equal(h.ctx.window.__AHR999__.getState().selectedDay, chosenDay, "selectedDay preserved after async deep merge");

  // Stale superseded request must not overwrite newer result
  let resolveSlow;
  h.ctx.fetchHistory = () => new Promise(res => { resolveSlow = res; });
  h.ctx.fetchDeepHistory = async () => h.ctx.normalizeRows(fullRows);
  const p1 = h.ctx.loadData(true);
  await new Promise(r => setTimeout(r, 5));
  h.ctx.fetchHistory = async () => ({ rows: h.ctx.normalizeRows(fullRows.slice(-300)), ts: nowMs + 60000, dataTs: nowMs + 60000, fetchedAt: nowMs + 60000, source: "OKX", cached: false, stale: false, refreshed: true });
  await h.ctx.loadData(true);
  assert.equal(h.ctx.window.__AHR999__.getState().historyMeta.source, "OKX");
  resolveSlow({ rows: h.ctx.normalizeRows(fullRows.slice(-250)), ts: nowMs - 60000, dataTs: nowMs - 60000, fetchedAt: nowMs - 60000, source: "OldReq", cached: false, stale: false, refreshed: true });
  await p1;
  assert.equal(h.ctx.window.__AHR999__.getState().historyMeta.source, "OKX", "superseded request must not overwrite newer result");
});

// 12. 二.5 — Deduplicated status copy
await check("二.5: status text deduplicates '主站缓存 · 缓存' / 'Site cache · Cached'", () => {
  const h = makeDomHarness({ lang: "zh" });
  assert.equal(h.ctx.formatSourceTag("主站缓存", true, false), "主站缓存");
  assert.equal(h.ctx.formatSourceTag("本机缓存", true, false), "本机缓存");
  assert.equal(h.ctx.formatSourceTag("Binance", true, false), "Binance · 缓存");
  assert.equal(h.ctx.formatSourceTag("站内预计算", true, true), "站内预计算 · 旧缓存");

  const hEn = makeDomHarness({ lang: "en" });
  assert.equal(hEn.ctx.formatSourceTag("主站缓存", true, false), "Site cache");
  assert.equal(hEn.ctx.formatSourceTag("本机缓存", true, false), "Device cache");
  assert.equal(hEn.ctx.formatSourceTag("Binance", true, false), "Binance · Cached");
});

console.log(`ALL ${passed} AHR999 V2.4.2-20261214 offline checks passed.`);
