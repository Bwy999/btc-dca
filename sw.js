"use strict";

const SW_BUILD = "2.6.9-20270102";
const CACHE_NAME = "btc-intelligence-v" + SW_BUILD.replace(/\./g, "-");
const CACHE_PREFIX = "btc-site:" + self.registration.scope + ":";
const SCOPED_CACHE = CACHE_PREFIX + CACHE_NAME;
// 带内容哈希的静态资源。文件内容不变，文件名就不变，更新时无需重新下载。
const ASSETS = /*ASSETS*/[
  "./assets/app.b0bacfaae4.css",
  "./assets/app.f8390a45c9.js",
  "./assets/insight.ac64429960.js",
  "./assets/i18n-boot.d2d09fee52.js",
]/*END*/;
// 按需下载的资源（英文对照表与 VHE 实验室）：不预缓存，但版本切换时不删除
const OPTIONAL_ASSETS = /*OPTIONAL*/["./assets/lightweight-charts.682f74d8c4.js", "./assets/seed-cycle.f2f0ca4040.js", "./assets/i18n-en.5e93b92a0e.js", "./assets/ext-bundle.5cdbd8bd60.js", "./assets/vhe.74ed0a47cc.css", "./assets/vhe-engine.a4869f2455.js", "./assets/vhe-ui.12474cc4c1.js", "./assets/vhe-worker.866c41fc23.js"]/*OEND*/;
const ASSET_CACHE = CACHE_PREFIX + "assets";
const CORE = [
  "./",
  "./index.html",
  "./ahr999.html",
  "./old-coins.html",
  "./dca.html",
  "./vhe.html",
  "./apple-touch-icon.png",
  "./btc-logo.png",
  "./manifest.webmanifest",
];

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(SCOPED_CACHE);
    const page = await fetch(new Request("./index.html", {cache:"no-store"}));
    if (!page.ok || !(await page.clone().text()).includes('const BUILD_ID="' + SW_BUILD + '"')) {
      throw new Error("Page and worker builds differ; keep existing worker");
    }
    await cache.put("./index.html", page.clone());
    await cache.put("./", page);
    await Promise.allSettled(CORE.slice(2).map((url) => cache.add(new Request(url, { cache: "reload" }))));
    // 新版本用到的资源必须全部就绪，否则保留旧版本，避免页面引用缺失文件。
    const assetCache = await caches.open(ASSET_CACHE);
    const missing = [];
    for (const url of ASSETS) {
      if (!(await assetCache.match(url))) missing.push(url);
    }
    // 并发池预缓存（每次最多 6 个），兼顾弱网速度与完整性
    let idx = 0;
    const workers = Array.from({ length: Math.min(6, missing.length) }, async () => {
      while (idx < missing.length) {
        const url = missing[idx++];
        const res = await fetch(url);
        if (!res.ok || (res.headers.get("content-type") || "").toLowerCase().includes("text/html")) {
          throw new Error("Asset missing: " + url);
        }
        await assetCache.put(url, res);
      }
    });
    await Promise.all(workers);
    // V28.4.3：按需资源（图表库、扩展包、英文对照表）尽力预热，失败不阻塞安装；
    // 避免更新后首次离线打开时缺少扩展模块或图表组件。VHE 资源仍保持纯按需。
    const warm = OPTIONAL_ASSETS.filter((u) => /\/(lightweight-charts|ext-bundle|i18n-en|seed-cycle)\./.test(u));
    await Promise.allSettled(warm.map(async (url) => {
      if (await assetCache.match(url)) return;
      const res = await fetch(url);
      if (res.ok && !(res.headers.get("content-type") || "").toLowerCase().includes("text/html")) {
        await assetCache.put(url, res);
      }
    }));
    // An existing client keeps its worker until the user explicitly confirms.
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    // Only clean our own scope. Legacy/ledger/other-site caches are not ours to delete.
    const obsolete = keys.filter((key) => key !== SCOPED_CACHE && key !== ASSET_CACHE && key.startsWith(CACHE_PREFIX));
    await Promise.allSettled(obsolete.map((key) => caches.delete(key)));
    // 资源缓存只删除当前版本不再使用的文件
    try {
      const assetCache = await caches.open(ASSET_CACHE);
      const keep = new Set(ASSETS.concat(OPTIONAL_ASSETS).map((u) => new URL(u, self.registration.scope).href));
      for (const req of await assetCache.keys()) if (!keep.has(req.url)) await assetCache.delete(req);
    } catch (_) {}
    await self.clients.claim();
  })());
});

self.addEventListener("message", (event) => {
  if (event.data?.type === "BTC_GET_VERSION") {
    event.ports?.[0]?.postMessage({build:SW_BUILD,cache:SCOPED_CACHE});
  }
  if (event.data?.type === "BTC_ACTIVATE_UPDATE" && event.data.build === SW_BUILD) {
    event.waitUntil(self.skipWaiting());
  }
});

async function networkFirst(request, fallbackUrl, event) {
  const cache = await caches.open(SCOPED_CACHE).catch(() => null);
  // V28.4.3：带查询参数（如 ?v=…）的导航同时刷新无参数的规范缓存键，离线时总能拿到最新页面
  const store = async (response) => {
    if (!cache || !response?.ok || response.type === "opaqueredirect") return;
    try { await cache.put(request, response.clone()); } catch (_) {}
    if (fallbackUrl) try { await cache.put(fallbackUrl, response.clone()); } catch (_) {}
  };
  const network = fetch(new Request(request, { cache: "no-cache" })).then(async (response) => {
    if (response?.ok) await store(response);
    return response;
  });
  let timer = null;
  const timeout = new Promise((resolve) => { timer = setTimeout(() => resolve("timeout"), 2500); });
  try {
    const response = await Promise.race([network, timeout]);
    if (response === "timeout") {
      // 弱网：先用缓存页面秒开，网络请求继续在后台完成并更新缓存
      if (event) try { event.waitUntil(network.catch(() => null)); } catch (_) {}
      const cached = (cache ? await cache.match(request).catch(() => null) : null)
        || (cache && fallbackUrl ? await cache.match(fallbackUrl).catch(() => null) : null);
      return cached || await network;
    }
    if (timer) clearTimeout(timer);
    if (response?.type === "opaqueredirect") return response;
    if (!response?.ok) {
      if (response?.status === 404 && !fallbackUrl) return response;
      throw new Error(`HTTP ${response?.status || 0}`);
    }
    return response;
  } catch {
    if (timer) clearTimeout(timer);
    return (cache ? await cache.match(request).catch(() => null) : null)
      || (cache && fallbackUrl ? await cache.match(fallbackUrl).catch(() => null) : null)
      || Response.error();
  }
}

async function staleWhileRevalidate(request, event) {
  const cache = await caches.open(SCOPED_CACHE).catch(() => null);
  const cached = cache ? await cache.match(request).catch(() => null) : null;
  const update = fetch(request).then(async (response) => {
    if (response?.ok && cache) try { await cache.put(request, response.clone()); } catch (_) {}
    return response;
  }).catch(() => null);
  event.waitUntil(update);
  if (cached) return cached;
  return await update || Response.error();
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  const isData = url.pathname.includes("/data/") || url.pathname.endsWith("/snapshots/sth-density.json");
  // V28.4.3：手动「更新」会带 cache:"reload"/"no-store" 或 ?_btc_update；数据文件此时走网络优先并刷新缓存
  const forced = url.searchParams.has("_btc_update") || request.cache === "reload" || request.cache === "no-store";
  if ((url.searchParams.has("_btc_update") && !isData) || url.pathname.endsWith("/sw.js")) {
    event.respondWith(fetch(new Request(request, {cache:"no-store"})));
    return;
  }

  // 预先计算的数据（data/*.json）：优先取网络上的最新版本；只有合法 JSON（v === 1）才写入缓存，
  // 若服务器对缺失文件返回 SPA 网页（text/html），无缓存时直接转为 404 JSON，避免页面重复解析整份网页。
  if (isData) {
    event.respondWith((async () => {
      const key = new Request(url.origin + url.pathname);
      const c = await caches.open(SCOPED_CACHE).catch(() => null);
      const hit = c ? await c.match(key).catch(() => null) : null;
      const revalidate = (async () => {
        try {
          const res = await fetch(new Request(request, {cache:"no-store"}));
          if (res.ok) {
            const ct = (res.headers.get("content-type") || "").toLowerCase();
            if (ct.includes("text/html")) {
              return new Response("{}", {status: 404, headers: {"content-type": "application/json"}});
            }
            let valid = false;
            try { const j = JSON.parse(await res.clone().text()); valid = !!j && typeof j === "object" && j.v === 1; } catch (_) {}
            if (valid && c) try { await c.put(key, res.clone()); } catch (_) {}
            return res;
          }
          return res;
        } catch (_) { return null; }
      })();
      if (hit && !forced) {
        event.waitUntil(revalidate);
        return hit;
      }
      const fresh = await revalidate;
      // 强制更新但网络失败时，仍回退到上次有效数据（页面会标注数据日期）
      return fresh || hit || Response.error();
    })());
    return;
  }

  if (url.pathname.includes("/assets/")) {
    event.respondWith((async () => {
      const assetCache = await caches.open(ASSET_CACHE).catch(() => null);
      const hit = assetCache ? await assetCache.match(request).catch(() => null) : null;
      if (hit) return hit;
      const res = await fetch(request);
      const ct = (res.headers.get("content-type") || "").toLowerCase();
      if (res.ok && assetCache && !(ct && ct.includes("text/html"))) try { await assetCache.put(request, res.clone()); } catch (_) {}
      return res;
    })());
    return;
  }

  if (request.mode === "navigate") {
    const p = url.pathname;
    const fallback = p.endsWith("/ahr999.html")
        ? "./ahr999.html"
        : p.endsWith("/old-coins.html")
          ? "./old-coins.html"
          : p.endsWith("/dca.html")
            ? "./dca.html"
            : p.endsWith("/vhe.html")
              ? "./vhe.html"
              : (p.endsWith("/") || p.endsWith("/index.html"))
                ? "./index.html"
                : null;
    event.respondWith(networkFirst(request, fallback, event));
    return;
  }

  event.respondWith(staleWhileRevalidate(request, event));
});
