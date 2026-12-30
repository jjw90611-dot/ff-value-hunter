import test from "node:test";
import assert from "node:assert/strict";
import { discoveryRank, rankedDiscovery, discoveryFetchQueue } from "../public/discovery-engine.js";
import { standaloneQuarters } from "../public/screener-engine.js";
import { handleScreener } from "../src/screener.js";
import worker from "../src/worker.js";
import { cumulativeIncome, screenerServices } from "./screener-fixtures.js";
import { parseMasterText } from "../src/stock-master.js";
import { readFile } from "node:fs/promises";

const stock = { code: "005930", name: "테스트", market: "KOSPI", fundamentals: { period: "20260930", operatingIncome: 100, revenue: 1000, roe: 15 }, risk: {} };
const complete = () => ({ ratio: { period: "202606", reserveRatio: 1500, debtRatio: 50, roe: 15 }, quarters: standaloneQuarters(cumulativeIncome(), 12).map(q => ({ ...q, netIncome: q.operatingIncome * .8 })), annual: { period: "202512", operatingIncome: 100, netIncome: 80 }, price: 11000, low52: 10000, high52: 20000, position52: 10, foreign1: 10, foreign5: 100, foreign20: 400 });
const request = (path, codes = ["005930"], extra = {}) => new Request(`https://test.invalid/api/screener${path}`, path === "/discovery" ? {} : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ codes, ...extra }) });
const env = name => ({ KIS_APP_KEY: `discovery-${name}`, KIS_APP_SECRET: "fixture-discovery-secret" });

test("official decimal ROE in the KIS master is a percent and must not be divided by 100", async () => {
  const raw = await readFile(new URL("./data/kospi-master-20261207.txt", import.meta.url), "utf8");
  const [company] = parseMasterText(raw, "KOSPI");
  assert.equal(company.code, "005930"); assert.equal(company.name, "삼성전자");
  assert.equal(company.roe, 42.26); assert.equal(company.refYm, "20260930");
});

test("real official fundamentals are available without per-stock API requests or new credentials", async t => {
  t.mock.method(globalThis, "fetch", async () => { throw new Error("No outbound call is expected"); });
  const result = await (await handleScreener(request("/discovery"), {}, screenerServices())).json();
  assert.ok(result.total > 2000); assert.ok(result.stocks.find(row => row.code === "005930").fundamentals.operatingIncome > 0);
  assert.ok(result.stocks.find(row => row.code === "005930").fundamentals.roe > 1);
  const ranked = rankedDiscovery(result.stocks);
  assert.ok(ranked.length > 500); assert.ok(ranked.every(row => !row.discovery.verified));
  assert.equal((await worker.fetch(request("/discovery"), { APP_ACCESS_KEY: "fixture-access" })).status, 401);
});
test("base profit and ROE are preliminary evidence, never proof of growth or low debt", () => {
  const result = discoveryRank(stock);
  assert.equal(result.score, 5); assert.equal(result.coverage, 5); assert.equal(result.parts.growth, null);
  assert.equal(result.candidate, true); assert.equal(result.verified, false);
  assert.ok(result.missing.includes("부채비율"));
});
test("complete growth stability price and foreign evidence scores within 100 and verifies core criteria", () => {
  const result = discoveryRank(stock, complete());
  assert.equal(result.coverage, 100); assert.equal(result.growth, 3); assert.equal(result.verified, true);
  assert.ok(result.score > 90 && result.score <= 100);
  const partial = complete(); partial.ratio = null;
  assert.equal(discoveryRank(stock, partial).verified, false);
});
test("soft ranking retains useful companies with one unmet preference and excludes default hard risks", () => {
  const record = complete(); record.ratio.debtRatio = 200;
  assert.equal(discoveryRank(stock, record).candidate, true); assert.equal(discoveryRank(stock, record).verified, false);
  record.ratio.debtRatio = -1; assert.equal(discoveryRank(stock, record).candidate, false);
  assert.equal(discoveryRank({ ...stock, risk: { managed: true } }).candidate, false);
  assert.equal(discoveryRank({ ...stock, risk: { preferred: true } }).candidate, false);
});

test("missing selected financial metrics can be fetched without passing result filters or retrying known failures", () => {
  const stocks = [stock, { ...stock, code: "000660", market: "KOSDAQ" }, { ...stock, code: "000001", risk: { suspended: true } }];
  const filters = { profitability: "sound", market: "KOSPI", reserve: "1000", debt: "150", annualRevenue: "2" };
  assert.equal(rankedDiscovery(stocks, new Map(), "", filters).length, 0);
  assert.deepEqual(discoveryFetchQueue(stocks, new Map(), "", filters).map(r => r.code), ["005930"]);
  const records = new Map([[stock.code, { ...complete(), ratio: { reserveRatio: 1500, debtRatio: 200 } }]]);
  assert.equal(discoveryFetchQueue(stocks, records, "", filters).length, 0, "A known debt failure is not missing evidence");
  records.set(stock.code, { ...complete(), annual: null, quoteValuation: { per: 8 }, quoteAt: new Date().toISOString(), foreignAt: new Date().toISOString() });
  assert.deepEqual(discoveryFetchQueue([stock], records, "", { profitability: "sound" }).map(r => r.code), [stock.code]);
  records.get(stock.code).discoveryAttemptAt = new Date().toISOString();
  assert.equal(discoveryFetchQueue([stock], records, "", { profitability: "sound" }).length, 0, "Missing optional annual data respects the retry interval");
});

test("PER PBR ROE and operating margin sort in both directions with invalid or missing figures always last", () => {
  const stocks = [1, 2, 3, 4].map(i => ({ ...stock, code: String(i).padStart(6, "0"), fundamentals: {} }));
  const records = new Map(stocks.map((s, i) => [s.code, { quarters: [{ period: "202609", revenue: i < 2 ? 100 : null, operatingIncome: i === 0 ? 30 : 10 }],
    ratio: { roe: i < 2 ? i === 0 ? 20 : 5 : null },
    quoteValuation: i < 2 ? { per: i === 0 ? 12 : 5, pbr: i === 0 ? 2 : .5 } : i === 2 ? { per: -10, pbr: 0, eps: -1 } : {} }]));
  for (const sort of ["per", "pbr", "roe", "margin"]) {
    for (const sortDirection of ["asc", "desc"]) {
      const rows = rankedDiscovery(stocks, records, "", { sort, sortDirection });
      assert.deepEqual(rows.slice(0, 2).map(r => r.code), sortDirection === "asc" ? ["000002", "000001"] : ["000001", "000002"], `${sort} ${sortDirection}`);
      assert.ok(rows.slice(2).every(r => ["000003", "000004"].includes(r.code)));
    }
  }
  assert.equal(rankedDiscovery(stocks, records, "", { sort: "per" })[0].code, "000002");
  assert.equal(rankedDiscovery(stocks, records, "", { sort: "roe" })[0].code, "000001");
});
test("quarterly ratio failure falls back to annual data and retains the actual annual period", async () => {
  const services = screenerServices(), attempted = [];
  services.kisFinancialRatio = async (_env, _code, period) => {
    attempted.push(period); if (period === "1") throw new Error("unsupported quarter report");
    return { output: [{ stac_yymm: "202512", rsrv_rate: "2000", lblt_rate: "100" }] };
  };
  const result = await (await handleScreener(request("/enrich"), env("annual"), services)).json();
  assert.deepEqual(attempted, ["1", "0"]); assert.equal(result.records[0].ratio.period, "202512"); assert.equal(result.halt, null);
});
test("unavailable ratios do not block verified quote quarterly earnings and foreign flow", async () => {
  const services = screenerServices();
  services.kisFinancialRatio = async () => { throw Object.assign(new Error("report unavailable"), { providerCode: "MCA00001", providerMessage: "해당 보고서 조회 불가" }); };
  const result = await (await handleScreener(request("/enrich"), env("partial"), services)).json();
  const record = result.records[0];
  assert.equal(result.halt, null); assert.equal(record.ratio, null); assert.equal(record.price, 11000); assert.equal(record.foreign5, 500);
  assert.equal(record.quartersLoaded, true); assert.equal(discoveryRank(stock, record).candidate, true); assert.equal(discoveryRank(stock, record).verified, false);
  const strict = await (await handleScreener(request("/batch"), env("strict-failure"), services)).json();
  assert.ok(strict.halt.message.includes("MCA00001")); assert.ok(strict.halt.message.includes("해당 보고서"));
});
test("diagnostic provider messages redact actual credentials", async () => {
  const services = screenerServices(), account = env("redact");
  services.kisFinancialRatio = async () => { throw Object.assign(new Error("report unavailable"), { providerCode: "MCA00001", providerMessage: `invalid ${account.KIS_APP_SECRET}` }); };
  const result = await (await handleScreener(request("/batch"), account, services)).json();
  assert.ok(!JSON.stringify(result).includes(account.KIS_APP_SECRET)); assert.ok(result.halt.message.includes("[숨김]"));
});
