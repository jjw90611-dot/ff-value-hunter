import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { parsePublicFinancials, parsePublicAnnuals, parsePublicAnnualHistory, fetchPublicFinancials, usableFinancials } from "../src/public-financials.js";
import { discoveryRecord, discoveryRank, rankedDiscovery, needsDiscoveryFetch, DISCOVERY_PRESETS } from "../public/discovery-engine.js";
import { growthCheck, annualGrowthCheck } from "../public/screener-engine.js";
import { handleScreener } from "../src/screener.js";
import { screenerServices } from "./screener-fixtures.js";

const raw = JSON.parse(await readFile(new URL("./data/naver-quarter-005930-20261209.json", import.meta.url), "utf8"));
const captured = new Date("2026-12-09T11:00:00Z");
const annualRaw = JSON.parse(await readFile(new URL("./data/naver-annual-005930-20261209.json", import.meta.url), "utf8"));
const financial = () => ({ ...parsePublicFinancials(raw, "005930", captured), annual: parsePublicAnnuals(annualRaw, "005930", captured), annualHistory: parsePublicAnnualHistory(annualRaw, "005930", captured), annualAt: captured.toISOString(), annualSource: "NAVER" });
const stock = (finance = financial()) => ({ code: "005930", name: "삼성전자", market: "KOSPI", marketCap: 10000e8, fundamentals: { operatingIncome: 1 }, financials: finance });

test("captured public financial table excludes forecasts and preserves standalone quarters and dated ratios", () => {
  const result = financial();
  assert.deepEqual(result.quarters.map(q => q.period), ["202509", "202512", "202603", "202606", "202609"]);
  assert.equal(result.quarters.at(-1).operatingIncome, 1074405);
  assert.equal(result.quarters.at(-1).revenue, 1952532);
  assert.equal(result.ratio.reserveRatio, 65323.5); assert.equal(result.ratio.debtRatio, 28.94);
  assert.equal(growthCheck(result.quarters, "qoq", 3).pass, true);
  assert.equal(usableFinancials(result, +captured), true);
  assert.equal(usableFinancials(result, +captured + 21 * 86400000), true);
});

test("missing financial values never become zero; unknown estimates and different stocks are rejected", () => {
  const data = structuredClone(raw);
  data.financeInfo.rowList.find(r => r.title === "부채비율").columns["202609"].value = "-";
  data.financeInfo.trTitleList.find(p => p.key === "202612").isConsensus = undefined;
  const result = parsePublicFinancials(data, "005930", captured);
  assert.equal(result.ratio.debtRatio, null); assert.equal(result.quarters.length, 5);
  assert.throws(() => parsePublicFinancials(data, "000660", captured), /불일치/);
});

test("annual history preserves actual years only, reaches discovery and enrichment, and needs no extra requests to filter", async t => {
  t.mock.method(Date, "now", () => +captured);
  const history = parsePublicAnnualHistory(annualRaw, "005930", captured);
  assert.deepEqual(history.map(r => r.period), ["202312", "202412", "202512"]);
  assert.equal(annualGrowthCheck(history, "revenue", 2).pass, true);
  assert.equal(annualGrowthCheck(history, "operatingIncome", 2).pass, true);
  const urls = [];
  const result = await fetchPublicFinancials("005930", async url => { urls.push(url); return Response.json(url.endsWith("annual") ? annualRaw : raw); });
  assert.equal(result.schemaVersion, 3); assert.deepEqual(result.annualHistory, history); assert.equal(urls.length, 2);
  const services = screenerServices(); services.financialSnapshot = { records: { "005930": financial() } };
  const res = await handleScreener(new Request("https://test.invalid/api/screener/enrich", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ codes: ["005930"] }) }), { KIS_APP_KEY: "annual-history-snapshot", KIS_APP_SECRET: "fixture" }, services);
  const enriched = (await res.json()).records[0]; assert.deepEqual(enriched.annualHistory, history);
  assert.equal(rankedDiscovery([stock()], new Map([["005930", enriched]]), "", { annualRevenue: "2", annualOperating: "2" }).length, 1);
  const saved = discoveryRecord(stock(), {}, +captured + 21 * 86400000); assert.deepEqual(saved.annualHistory, history);
});

test("annual growth compares consecutive full years independently and rejects gaps, missing figures, estimates, duplicates and loss reduction", t => {
  t.mock.method(Date, "now", () => +captured);
  const history = [
    { period: "202303", revenue: 100, operatingIncome: 10 },
    { period: "202403", revenue: 110, operatingIncome: 20 },
    { period: "202503", revenue: 120, operatingIncome: 15 },
  ];
  assert.equal(annualGrowthCheck(history, "revenue", 2).pass, true);
  assert.equal(annualGrowthCheck(history, "operatingIncome", 2).pass, false);
  assert.equal(annualGrowthCheck(history.slice(1), "revenue", 1).pass, true);
  assert.equal(annualGrowthCheck(history.slice(1), "revenue", 2).pass, null);
  assert.equal(annualGrowthCheck([history[0], history[2]], "revenue", 1).pass, null);
  assert.equal(annualGrowthCheck([...history, history[2]], "revenue", 1).pass, null);
  assert.equal(annualGrowthCheck(history.map(row => ({ ...row, revenue: null })), "revenue", 1).pass, null);
  assert.equal(annualGrowthCheck(history.map((row, i) => ({ ...row, operatingIncome: -30 + i * 10 })), "operatingIncome", 2).pass, false);
  assert.equal(annualGrowthCheck(history.map(row => ({ ...row, revenue: 100 })), "revenue", 2).pass, false);
  const finance = financial(); finance.annualHistory = history.map(row => ({ ...row, period: `${row.period.slice(0, 4)}12` }));
  const s = stock(finance);
  assert.equal(rankedDiscovery([s], new Map(), "", { annualRevenue: "2" }).length, 1);
  assert.equal(rankedDiscovery([s], new Map(), "", { annualOperating: "2" }).length, 0);
  assert.equal(rankedDiscovery([s], new Map(), "", { annualRevenue: "2", annualOperating: "2" }).length, 0);
});

test("all financial filters operate on the precomputed table without live records and exclude unknowns", t => {
  t.mock.method(Date, "now", () => +captured);
  const stocks = [stock(), { ...stock(), code: "000660", financials: { ...financial(), ratio: { ...financial().ratio, debtRatio: null } } }];
  const rows = rankedDiscovery(stocks, new Map(), "", DISCOVERY_PRESETS.quality);
  assert.equal(rows.length, 1); assert.equal(rows[0].code, "005930"); assert.equal(rows[0].discovery.financialQualified, true);
  assert.equal(rows[0].discovery.verified, false);
  assert.equal(rankedDiscovery(stocks, new Map(), "", { market: "KOSDAQ" }).length, 0);
  assert.equal(rankedDiscovery(stocks, new Map(), "", { margin: "20", roe: "15", cap: "1000", netProfit: true }).length, 2);
  assert.equal(rankedDiscovery(stocks, new Map(), "", { lowRise: "30", foreign: "foreign5" }).length, 0);
});

test("failed old scans cannot hide precomputed financials or mark missing stages complete for six hours", t => {
  t.mock.method(Date, "now", () => +captured);
  const saved = { ratio: null, quarters: [], discoveryAt: captured.toISOString(), price: 11000, low52: 10000, high52: 20000, quoteValuation: { per: 8, pbr: 1 }, position52: 10, foreign5: 100, quoteAt: captured.toISOString(), foreignAt: captured.toISOString() };
  assert.equal(needsDiscoveryFetch(saved, +captured), true);
  const merged = discoveryRecord(stock(), saved);
  assert.equal(merged.code, "005930"); assert.equal(merged.ratio.debtRatio, 28.94); assert.equal(merged.quarters.length, 5);
  assert.equal(needsDiscoveryFetch(merged, +captured), false);
  assert.equal(discoveryRank(stock(), merged).verified, true);
  assert.equal(needsDiscoveryFetch(merged, +captured + 301000), true);
});

test("precomputed finance skips broken KIS finance endpoints and only requests price and flow", async () => {
  const services = screenerServices(), now = new Date(), latest = now.toISOString().slice(0, 7).replace("-", "");
  const data = financial(); data.financialAt = now.toISOString();
  // Use an injected recent table so this regression remains independent of collection age.
  data.quarters.at(-1).period = latest;
  services.financialSnapshot = { records: { "005930": data } };
  services.kisFinancialRatio = services.kisIncomeStatement = async () => { throw new Error("KIS finance must not be called"); };
  const request = new Request("https://test.invalid/api/screener/enrich", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ codes: ["005930"] }) });
  const result = await (await handleScreener(request, { KIS_APP_KEY: "snapshot-only-requests", KIS_APP_SECRET: "fixture" }, services)).json();
  assert.equal(result.records[0].ratio.debtRatio, 28.94); assert.equal(result.records[0].price, 11000);
  assert.equal(result.records[0].foreign5, 500); assert.equal(result.records[0].providerReads, 2);
  assert.equal(result.records[0].errorDetails.length, 0);
});

test("collection age keeps confirmed financials available and requests a refresh instead of emptying the market", t => {
  const now = +captured + 21 * 86400000;
  t.mock.method(Date, "now", () => now);
  const saved = discoveryRecord(stock());
  assert.equal(saved.ratio.debtRatio, 28.94); assert.equal(saved.quarters.length, 5);
  assert.equal(saved.financialRefreshNeeded, true);
  assert.equal(rankedDiscovery([stock()], new Map(), "", DISCOVERY_PRESETS.all).length, 1);
  assert.equal(needsDiscoveryFetch({ ...saved, price: 11000, low52: 10000, high52: 20000, foreign5: 100, quoteValuation: { per: 8 }, quoteAt: new Date(now).toISOString(), foreignAt: new Date(now).toISOString() }), true);
});

test("invalid dates, future reports and genuinely outdated reporting periods remain excluded", () => {
  assert.equal(usableFinancials(financial(), Date.parse("2027-07-01T00:00:00Z")), false);
  assert.equal(usableFinancials({ ...financial(), financialAt: "invalid" }, +captured), false);
  assert.equal(usableFinancials({ ...financial(), financialAt: new Date(+captured + 7200000).toISOString() }, +captured), false);
  assert.equal(usableFinancials({ ...financial(), quarters: [{ period: "202703" }] }, +captured), false);
  const expired = discoveryRecord(stock(), {}, Date.parse("2027-07-01T00:00:00Z"));
  assert.equal(expired.ratio, null); assert.deepEqual(expired.quarters, []);
});

test("narrowing losses is not a profitable candidate and an actual new 52-week low remains in low-price filters", t => {
  t.mock.method(Date, "now", () => +captured);
  const loss = financial(); loss.quarters.forEach((q, i) => q.operatingIncome = -100 + i * 10);
  assert.equal(discoveryRank(stock(loss), loss).candidate, false);
  const records = new Map([["005930", { price: 9000, low52: 10000, high52: 20000, position52: -2, foreign5: 100 }]]);
  assert.equal(rankedDiscovery([stock()], records, "", DISCOVERY_PRESETS.low).length, 1);
  const missingProfit = financial(); missingProfit.quarters.at(-1).operatingIncome = null;
  assert.equal(discoveryRank(stock(missingProfit), missingProfit).candidate, false);
});

test("an older public collection cannot overwrite a newer KIS reporting quarter or expire successful KIS data", () => {
  const publicData = financial(), now = +captured + 8 * 86400000;
  const saved = { financialSource: "KIS", ratioSource: "KIS", quartersSource: "KIS", financialAt: new Date(now).toISOString(), ratioAt: new Date(now).toISOString(), quartersAt: new Date(now).toISOString(),
    ratio: { period: "202612", debtRatio: 40, reserveRatio: 2000 }, quarters: [{ period: "202612", revenue: 1000, operatingIncome: 100 }], quartersLoaded: true };
  const result = discoveryRecord(stock(publicData), saved, now);
  assert.equal(result.ratio.debtRatio, 40); assert.equal(result.quarters.at(-1).period, "202612");
  assert.equal(result.financialSource, "KIS");
});

test("an optional public-provider outage falls back to working KIS without falsely stopping all scans", async () => {
  const services = screenerServices();
  services.publicFinancials = async () => { throw Object.assign(new Error("private raw body"), { httpStatus: 503 }); };
  const request = new Request("https://test.invalid/api/screener/enrich", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ codes: ["005930"] }) });
  const result = await (await handleScreener(request, { KIS_APP_KEY: "optional-public-outage", KIS_APP_SECRET: "fixture" }, services)).json();
  assert.equal(result.halt, null); assert.equal(result.records[0].ratio.reserveRatio, 2000);
  assert.equal(result.records[0].quartersLoaded, true); assert.equal(result.records[0].foreign5, 500);
  assert.ok(result.records[0].errors[0].startsWith("공개 재무:"));
  assert.ok(!JSON.stringify(result).includes("private raw body"));
});

test("old confirmed snapshots refresh on enrichment and survive a refresh outage with their original dates", async t => {
  const now = +captured + 21 * 86400000;
  t.mock.method(Date, "now", () => now);
  const services = screenerServices();
  services.financialSnapshot = { records: { "005930": financial() } };
  services.kisFinancialRatio = services.kisIncomeStatement = async () => { throw new Error("Saved confirmed finance must remain usable"); };
  const request = () => new Request("https://test.invalid/api/screener/enrich", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ codes: ["005930"] }) });
  let reads = 0;
  services.publicFinancials = async () => { reads++; throw new Error("public provider down"); };
  const fallback = await (await handleScreener(request(), { KIS_APP_KEY: "saved-finance-refresh-failure", KIS_APP_SECRET: "fixture" }, services)).json();
  assert.equal(reads, 1); assert.equal(fallback.halt, null);
  assert.equal(fallback.records[0].ratio.debtRatio, 28.94);
  assert.equal(fallback.records[0].financialAt, captured.toISOString());
  assert.equal(fallback.records[0].financialRefreshNeeded, true);
  assert.ok(fallback.records[0].errors[0].startsWith("공개 재무:"));
  services.publicFinancials = async () => { reads++; return { ...financial(), financialAt: new Date(now).toISOString(), annualAt: new Date(now).toISOString() }; };
  const refreshed = await (await handleScreener(request(), { KIS_APP_KEY: "saved-finance-refresh-success", KIS_APP_SECRET: "fixture" }, services)).json();
  assert.equal(reads, 2); assert.equal(refreshed.records[0].financialRefreshNeeded, false);
  assert.equal(refreshed.records[0].financialAt, new Date(now).toISOString());
});
