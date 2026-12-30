import test from "node:test";
import assert from "node:assert/strict";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { build } from "esbuild";
import { cumulativeIncome } from "./screener-fixtures.js";
import basic from "./data/naver-basic-195500-20261210.json" with { type: "json" };
import integration from "./data/naver-integration-195500-20261210.json" with { type: "json" };
import quoteSnapshot from "../src/data/market-quotes.json" with { type: "json" };
import themeCloses from "../src/data/theme-closes.json" with { type: "json" };

test("Cloudflare runtime keeps discovery usable with broken ratios and reuses detailed evidence cache", async () => {
  const { outputFiles } = await build({ entryPoints: ["src/worker.js"], bundle: true, write: false, format: "esm", platform: "browser", target: "es2022" });
  const calls = [];
  const mf = new Miniflare(convertV4MiniflareOptions({
    name: "stock-runtime-regression", modules: true, script: outputFiles[0].text, compatibilityDate: "2026-09-08", cf: false,
    bindings: { KIS_APP_KEY: "runtime-regression-key", KIS_APP_SECRET: "runtime-regression-secret", APP_ACCESS_KEY: "runtime-regression-access", SCREENER_FINANCE_MODE: "live-kis" },
    outboundService: async request => {
      const url = new URL(request.url); calls.push(url.pathname);
      assert.equal(url.origin, "https://openapi.koreainvestment.com:9443");
      const json = value => new Response(JSON.stringify(value), { headers: { "content-type": "application/json" } });
      const output = value => json({ rt_cd: "0", output: value });
      if (url.pathname === "/oauth2/tokenP") return json({ access_token: "runtime-regression-token", expires_in: 86400 });
      if (url.pathname.endsWith("financial-ratio")) return json({ rt_cd: "1", msg_cd: "MCA00001", msg1: "보고서 조회 불가" });
      if (url.pathname.endsWith("income-statement")) return output(cumulativeIncome());
      if (url.pathname.endsWith("inquire-price")) return output({ stac_month: "12", stck_prpr: "11000", w52_hgpr: "20000", w52_lwpr: "10000" });
      if (url.pathname.endsWith("inquire-investor")) return output(Array.from({ length: 20 }, (_, i) => ({ stck_bsop_date: `202611${String(30 - i).padStart(2, "0")}`, frgn_ntby_qty: "100" })));
      throw new Error(`Unexpected outbound request: ${url.pathname}`);
    },
  }));
  try {
    const headers = { "x-app-key": "runtime-regression-access", "content-type": "application/json" };
    const index = await (await mf.dispatchFetch("https://test.invalid/api/screener/discovery", { headers })).json();
    assert.ok(index.total > 2000); assert.equal(calls.length, 0);
    const scan = async skipRatios => {
      const response = await mf.dispatchFetch("https://test.invalid/api/screener/enrich", { method: "POST", headers, body: JSON.stringify({ codes: ["005930", "000660"], skipRatios }) });
      assert.equal(response.status, 200); return response.json();
    };
    const first = await scan(false);
    assert.equal(first.halt, null); assert.ok(first.records.every(row => row.ratio === null && row.quartersLoaded && row.price === 11000 && row.foreign5 === 500));
    assert.equal(calls.filter(path => path.endsWith("financial-ratio")).length, 4);
    const count = calls.length, cached = await scan(true);
    assert.equal(calls.length, count); assert.ok(cached.records.every(row => row.cacheHits >= 3));
    assert.ok(!JSON.stringify(first).includes("runtime-regression-secret"));
  } finally { await mf.dispose(); }
});

test("the Cloudflare theme route serves saved closes, refreshes both countries and keeps the private key off public requests", async () => {
  const { outputFiles } = await build({ entryPoints: ["src/worker.js"], bundle: true, write: false, format: "esm", platform: "browser", target: "es2022" });
  let reads = 0;
  const mf = new Miniflare(convertV4MiniflareOptions({
    name: "theme-closes-runtime", modules: true, script: outputFiles[0].text, compatibilityDate: "2026-09-08", cf: false,
    bindings: { APP_ACCESS_KEY: "theme-runtime-access" },
    outboundService: async request => {
      const url = new URL(request.url); reads++;
      assert.ok(["api.stock.naver.com", "m.stock.naver.com"].includes(url.hostname));
      assert.equal(request.headers.get("x-app-key"), null);
      const code = url.pathname.split("/").at(-2), market = code === "005930" ? "KR" : "US";
      return Response.json(themeCloses.records[`${market}:${code}`].history.map(row => ({ localTradedAt: row.date, closePrice: String(row.close), fluctuationsRatio: String(row.changePct) })));
    },
  }));
  try {
    const headers = { "x-app-key": "theme-runtime-access", "content-type": "application/json" };
    assert.equal((await mf.dispatchFetch("https://test.invalid/api/themes")).status, 401);
    const index = await (await mf.dispatchFetch("https://test.invalid/api/themes", { headers })).json();
    assert.ok(index.catalog.sourceSummary.KR >= 300); assert.ok(index.catalog.sourceSummary.US >= 250); assert.ok(index.snapshot.available >= 8000); assert.equal(reads, 0);
    const refresh = () => mf.dispatchFetch("https://test.invalid/api/themes/quotes", { method: "POST", headers, body: JSON.stringify({ codes: ["US:NVDA.O", "KR:005930"] }) });
    const first = await (await refresh()).json();
    assert.equal(first.records.length, 2); assert.equal(first.failures.length, 0); assert.equal(reads, 2);
    const second = await (await refresh()).json(); assert.equal(reads, 2); assert.ok(second.records.every(r => r.cached));
  } finally { await mf.dispose(); }
});

test("the Cloudflare quote route works with only the access key, bounds concurrency and caches all ten companies", async () => {
  const { outputFiles } = await build({ entryPoints: ["src/worker.js"], bundle: true, write: false, format: "esm", platform: "browser", target: "es2022" });
  let calls = 0, active = 0, peak = 0;
  const mf = new Miniflare(convertV4MiniflareOptions({
    name: "public-quote-runtime", modules: true, script: outputFiles[0].text, compatibilityDate: "2026-09-08", cf: false,
    bindings: { APP_ACCESS_KEY: "quote-runtime-access" },
    outboundService: async request => {
      const url = new URL(request.url); assert.equal(url.origin, "https://m.stock.naver.com");
      assert.equal(request.headers.get("x-app-key"), null);
      const code = url.pathname.split("/").at(-2); calls++; active++; peak = Math.max(peak, active);
      await new Promise(resolve => setTimeout(resolve, 5)); active--;
      const data = structuredClone(url.pathname.endsWith("basic") ? basic : integration); data.itemCode = code;
      if (data.dealTrendInfos) data.dealTrendInfos.forEach(row => row.itemCode = code);
      return Response.json(data);
    },
  }));
  try {
    const headers = { "x-app-key": "quote-runtime-access", "content-type": "application/json" };
    const codes = Array.from({ length: 10 }, (_, i) => String(100000 + i));
    const request = () => mf.dispatchFetch("https://test.invalid/api/screener/quotes", { method: "POST", headers, body: JSON.stringify({ codes }) });
    const first = await request(); assert.equal(first.status, 200);
    const data = await first.json(); assert.equal(data.records.length, 10); assert.equal(data.failures.length, 0);
    assert.ok(data.records.every(row => row.price > 0 && row.low52 > 0 && row.high52 >= row.low52));
    assert.equal(calls, 20); assert.ok(peak <= 4);
    const cached = await (await request()).json(); assert.equal(calls, 20); assert.ok(cached.records.every(row => row.cached));
    const index = await (await mf.dispatchFetch("https://test.invalid/api/screener/discovery", { headers })).json();
    if (Date.now() - Date.parse(quoteSnapshot.generatedAt) >= 8 * 86400000) {
      assert.equal(index.quotes.available, 0, "expired deployed prices must stay excluded while live quote requests still work");
      assert.equal(index.stocks.find(row => row.code === "195500").marketQuote, undefined);
    } else {
      assert.ok(index.quotes.available > 2000); assert.ok(index.stocks.find(row => row.code === "195500").marketQuote.low52 > 0);
    }
    assert.equal(calls, 20);
  } finally { await mf.dispose(); }
});
