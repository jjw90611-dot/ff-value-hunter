import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_SCREEN, standaloneQuarters, growthCheck, financialGate, latestFinancialRatio, priceRange, foreignTotals, evaluateScreen, needsScreenFetch, sortScreenRows, validateScreen } from "../public/screener-engine.js";
import { handleScreener } from "../src/screener.js";
import { createKisScheduler } from "../src/kis-scheduler.js";
import worker from "../src/worker.js";
import { cumulativeIncome, screenerServices } from "./screener-fixtures.js";

const request = (path, body) => new Request(`https://test.invalid/api/screener${path}`, body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {});
const env = name => ({ KIS_APP_KEY: `screener-fixture-${name}`, KIS_APP_SECRET: "not-a-real-key" });

test("annual cumulative income is converted before consecutive growth is evaluated", () => {
  const rows = standaloneQuarters(cumulativeIncome(), 12);
  assert.deepEqual(rows.slice(0, 4).map(q => q.revenue), [100, 120, 140, 160]);
  assert.deepEqual(rows.slice(0, 4).map(q => q.operatingIncome), [10, 13, 16, 19]);
  assert.equal(rows[4].revenue, 180); // new fiscal year, not annual-vs-Q4 subtraction
  assert.equal(growthCheck(rows, "qoq", 3).pass, true);
  assert.equal(growthCheck(rows, "yoy", 3).pass, true);
  const misleading = [100, 180, 240, 280].map((v, i) => ({ stac_yymm: `2025${String((i + 1) * 3).padStart(2, "0")}`, sale_account: v, bsop_prti: v / 10 }));
  assert.equal(growthCheck(standaloneQuarters(misleading, 12), "qoq", 3).pass, false);
});
test("non-December settlement, gaps, missing profits and exact quarter comparisons are respected", () => {
  const rows = standaloneQuarters([{ stac_yymm: "202406", sale_account: "100", bsop_prti: "10" }, { stac_yymm: "202409", sale_account: "230", bsop_prti: "25" }, { stac_yymm: "202412", sale_account: "400", bsop_prti: "45" }, { stac_yymm: "202503", sale_account: "600", bsop_prti: "70" }], 3);
  assert.deepEqual(rows.map(q => q.revenue), [100, 130, 170, 200]); assert.equal(growthCheck(rows, "qoq", 3).pass, true);
  assert.equal(growthCheck(rows.filter(q => q.period !== "202409"), "qoq", 3).pass, null);
  const missing = structuredClone(rows); missing.at(-1).operatingIncome = null;
  assert.equal(growthCheck(missing, "qoq", 2).pass, null);
  assert.equal(standaloneQuarters(cumulativeIncome(), null).length, 0);
});
test("debt 150 is inclusive; negative, unknown and insufficient reserve cannot pass", () => {
  assert.equal(financialGate({ debtRatio: 150, reserveRatio: 1000 }, DEFAULT_SCREEN), true);
  assert.equal(financialGate({ debtRatio: 150.01, reserveRatio: 2000 }, DEFAULT_SCREEN), false);
  assert.equal(financialGate({ debtRatio: -1, reserveRatio: 2000 }, DEFAULT_SCREEN), false);
  assert.equal(financialGate({ debtRatio: null, reserveRatio: 2000 }, DEFAULT_SCREEN), null);
  const r = latestFinancialRatio([{ stac_yymm: "202512", rsrv_rate: "", lblt_rate: "0" }]);
  assert.equal(r.reserveRatio, null); assert.equal(r.debtRatio, 0);
});
test("52-week range does not substitute 250-day or annual ranges; missing values sort last", () => {
  assert.equal(priceRange({ stck_prpr: "11000", w52_hgpr: "20000", w52_lwpr: "10000" }).position52, 10);
  assert.equal(priceRange({ stck_prpr: "11000", d250_hgpr: "20000", d250_lwpr: "10000" }).position52, null);
  const rows = [{ code: "a", price: null, low52: null, foreign5: null }, { code: "b", price: 12000, low52: 10000, foreign5: 300 }, { code: "c", price: 11000, low52: 10000, foreign5: 100 }];
  assert.deepEqual(sortScreenRows(rows).map(r => r.code), ["c", "b", "a"]);
  assert.deepEqual(sortScreenRows(rows, "foreign").map(r => r.code), ["b", "c", "a"]);
});
test("foreign sums exclude intraday data and do not replace missing quantity with zero", () => {
  const rows = Array.from({ length: 6 }, (_, i) => ({ stck_bsop_date: `2026120${7 - i}`, frgn_ntby_qty: "10" }));
  assert.equal(foreignTotals(rows, "20261207").foreign5, 50);
  rows[2].frgn_ntby_qty = "";
  assert.equal(foreignTotals(rows, "20261207").foreign5, null);
});
test("looser conditions request only missing stages; completed candidates can be reused immediately", () => {
  const record = { ratio: { reserveRatio: 2000, debtRatio: 151 }, ratioAt: new Date().toISOString(), quarters: [], quartersLoaded: false };
  assert.equal(needsScreenFetch(record, DEFAULT_SCREEN), false);
  assert.equal(needsScreenFetch(record, { ...DEFAULT_SCREEN, maxDebt: 200 }), true);
  Object.assign(record, { quarters: standaloneQuarters(cumulativeIncome(), 12), quartersLoaded: true, quoteLoaded: true, foreignLoaded: true });
  assert.equal(evaluateScreen(record, { ...DEFAULT_SCREEN, maxDebt: 200 }).pass, true);
  assert.equal(needsScreenFetch(record, { ...DEFAULT_SCREEN, maxDebt: 200 }), false);
  assert.throws(() => validateScreen({ consecutive: 10 }));
});
test("full universe includes both markets beyond the theme cap and identifies a bundled market fallback", async () => {
  const s = screenerServices();
  const result = await (await handleScreener(request("/universe"), env("universe"), s)).json();
  assert.equal(result.total, 70); assert.equal(result.complete, true); assert.equal(result.counts.KOSDAQ, 35);
  s.loadStockUniverse = async market => market === "K" ? [{ code: "005930", name: "테스트", flags: {} }] : [];
  const partial = await (await handleScreener(request("/universe"), env("partial"), s)).json();
  assert.equal(partial.complete, true); assert.deepEqual(partial.snapshotMarkets, ["KOSDAQ"]);
  assert.ok(partial.counts.KOSDAQ > 1000); assert.ok(partial.warnings.some(w => w.includes("KOSDAQ") && w.includes("기준 배포 목록")));
  assert.match(partial.listAsOf.KOSDAQ, /^\d{4}-\d{2}-\d{2}$/);
});

test("available KRX lists take precedence and invalid KRX rows fall back market by market", async () => {
  const s = screenerServices(); let masterCalls = 0;
  s.findLatestKrxTradingDate = async () => "20261204";
  s.krxKospiDaily = async () => ({ OutBlock_1: [{ ISU_SRT_CD: "005930", ISU_NM: "삼성전자", MKTCAP: "1,000" }] });
  s.krxKosdaqDaily = async () => ({ OutBlock_1: [{ ISU_SRT_CD: "000660", ISU_NM: "테스트" }] });
  s.loadStockUniverse = async () => { masterCalls++; return []; };
  const result = await (await handleScreener(request("/universe"), { ...env("krx-live"), KRX_AUTH_KEY: "fake-krx" }, s)).json();
  assert.equal(masterCalls, 0); assert.equal(result.total, 2); assert.deepEqual(result.snapshotMarkets, []);
  s.krxKosdaqDaily = async () => ({ OutBlock_1: [{ ISU_SRT_CD: "invalid", ISU_NM: "잘못된 응답" }] });
  const fallback = await (await handleScreener(request("/universe"), { ...env("krx-invalid"), KRX_AUTH_KEY: "fake-krx" }, s)).json();
  assert.equal(masterCalls, 1); assert.equal(fallback.counts.KOSPI, 1); assert.deepEqual(fallback.snapshotMarkets, ["KOSDAQ"]);
});

test("actual Worker recovers both real market directories when KRX is unauthorized and CDN returns 403", async t => {
  const urls = [];
  t.mock.method(globalThis, "fetch", async url => {
    urls.push(String(url));
    return String(url).includes(".mst.zip") ? new Response("Forbidden", { status: 403 })
      : Response.json({ error: "Unauthorized API Call" }, { status: 401 });
  });
  const authenticated = new Request(request("/universe"), { headers: { "x-app-key": "blocked-egress-access" } });
  const response = await worker.fetch(authenticated, { ...env("blocked-egress"), APP_ACCESS_KEY: "blocked-egress-access", KRX_AUTH_KEY: "fake-rejected-key" });
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.complete, true); assert.ok(result.counts.KOSPI > 500); assert.ok(result.counts.KOSDAQ > 1000);
  assert.deepEqual(result.snapshotMarkets, ["KOSPI", "KOSDAQ"]);
  assert.equal(result.stocks.find(row => row.code === "005930").name, "삼성전자");
  assert.ok(result.warnings.every(warning => !warning.includes("fake-rejected-key")));
  assert.equal(urls.filter(url => url.endsWith(".mst.zip")).length, 2);
  assert.ok(!urls.some(url => url.includes("oauth2") || url.includes("/quotations/")));
});

test("damaged Korean master names use the original official snapshot instead of corrupt text", async () => {
  const s = screenerServices();
  s.loadStockUniverse = async () => [{ code: "005930", name: "\ufffd\ufffd", flags: {} }];
  const result = await (await handleScreener(request("/universe"), env("bad-encoding"), s)).json();
  assert.deepEqual(result.snapshotMarkets, ["KOSPI", "KOSDAQ"]);
  assert.ok(result.stocks.every(stock => !stock.name.includes("\ufffd")));
});
test("financial rejection avoids downstream calls; changing criteria reuses cached components", async () => {
  const s = screenerServices(), account = env("batch");
  const first = await (await handleScreener(request("/batch", { codes: ["005930", "000660"], filters: DEFAULT_SCREEN }), account, s)).json();
  assert.equal(first.records.find(r => r.code === "005930").screening.pass, true);
  assert.deepEqual(s.calls, { ratio: 2, income: 1, quote: 1, investor: 1 });
  const second = await (await handleScreener(request("/batch", { codes: ["005930", "000660"], filters: { ...DEFAULT_SCREEN, maxDebt: 200 } }), account, s)).json();
  assert.ok(second.records.every(r => r.screening.pass));
  assert.deepEqual(s.calls, { ratio: 2, income: 2, quote: 2, investor: 2 });
  assert.ok(second.records[0].cacheHits > 0);
});
test("whole-market endpoints retain access control and reject oversized batches and malformed input", async () => {
  assert.equal((await worker.fetch(request("/universe"), { APP_ACCESS_KEY: "fake-access" })).status, 401);
  assert.equal((await handleScreener(request("/universe"), {}, screenerServices())).status, 503);
  assert.equal((await handleScreener(request("/batch", { codes: Array(5).fill("005930") }), env("validation"), screenerServices())).status, 400);
  assert.equal((await handleScreener(request("/batch", { codes: ["bad"] }), env("validation"), screenerServices())).status, 400);
});
test("global KIS scheduler spaces starts, overlaps within limits and recovers after errors", async () => {
  const schedule = createKisScheduler({ interval: 10, concurrency: 2 });
  let active = 0, peak = 0; const starts = [];
  const results = await Promise.allSettled(Array.from({ length: 6 }, (_, i) => schedule(async () => {
    starts.push(Date.now()); peak = Math.max(peak, ++active);
    await new Promise(resolve => setTimeout(resolve, 30)); active--;
    if (i === 2) throw new Error("mock failure"); return i;
  })));
  assert.equal(peak, 2); assert.equal(results.filter(r => r.status === "rejected").length, 1); assert.equal(active, 0);
  assert.ok(starts.slice(1).every((v, i) => v - starts[i] >= 8));
});
