import test from "node:test";
import assert from "node:assert/strict";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { build } from "esbuild";
import { cumulativeIncome } from "./screener-fixtures.js";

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
