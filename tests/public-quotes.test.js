import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { parsePublicQuote, fetchPublicQuote } from "../src/public-quotes.js";
import { mergeMarketRecord, usableMarketQuote, needsMarketRefresh } from "../public/market-data.js";
import { discoveryRecord } from "../public/discovery-engine.js";
import { handleScreener } from "../src/screener.js";
import worker from "../src/worker.js";
import { screenerServices } from "./screener-fixtures.js";
import { priceCell, valuationCell } from "../public/stock-presentation.js";

const read = async (type, code) => JSON.parse(await readFile(new URL(`./data/naver-${type}-${code}-20261210.json`, import.meta.url), "utf8"));
const basic = await read("basic", "195500"), integration = await read("integration", "195500");
const otherBasic = await read("basic", "031820"), otherIntegration = await read("integration", "031820");
const now = new Date(+new Date(basic.localTradedAt) + 60000);
const quote = () => parsePublicQuote(basic, integration, "195500", now);

test("the missing-price companies get actual prices 52-week endpoints valuation and five completed sessions without KIS requests", () => {
  const r = quote();
  assert.equal(r.price, Number(basic.closePrice.replaceAll(",", ""))); assert.equal(r.low52, 1446); assert.equal(r.high52, 3035);
  assert.equal(r.foreign5, integration.dealTrendInfos.slice(0, 5).reduce((n, row) => n + Number(row.foreignerPureBuyQuant.replaceAll(",", "")), 0));
  assert.equal(r.foreignSource, "NAVER"); assert.equal(r.quoteSource, "NAVER"); assert.equal(r.quoteValuation.source, "NAVER");
  assert.ok(priceCell(r).includes("NAVER")); assert.ok(valuationCell(r).includes("NAVER 시세 지표"));
  assert.equal(usableMarketQuote(r, +now), true); assert.equal(usableMarketQuote(r, +now + 8 * 86400000), false);
  assert.equal(needsMarketRefresh(r, +now + 301000), true);
  assert.equal(needsMarketRefresh({ price: 100, low52: 90, high52: 120 }), true);
  assert.equal(needsMarketRefresh({ ...r, marketAttemptAt: now.toISOString() }, +now + 1000), false);
});

test("reverse-split stocks use the provider's adjusted 52-week pair without mixing it with the unadjusted low", () => {
  const r = parsePublicQuote(otherBasic, otherIntegration, "031820", new Date(+new Date(otherBasic.localTradedAt) + 60000));
  const values = Object.fromEntries(otherIntegration.totalInfos.map(r => [r.code, r.value]));
  assert.equal(r.low52, Number(values.lowPriceOf52WeeksAdjusted.replaceAll(",", "")));
  assert.equal(r.high52, Number(values.highPriceOf52WeeksAdjusted.replaceAll(",", ""))); assert.equal(r.rangeBasis, "adjusted");
  assert.notEqual(r.low52, Number(values.lowPriceOf52Weeks.replaceAll(",", "")));
  assert.ok(priceCell(r).includes("수정주가"));
  const missing = structuredClone(otherIntegration); missing.totalInfos = missing.totalInfos.filter(r => r.code !== "highPriceOf52WeeksAdjusted");
  const plain = parsePublicQuote(otherBasic, missing, "031820", now);
  assert.equal(plain.rangeBasis, "unadjusted"); assert.equal(plain.low52, Number(values.lowPriceOf52Weeks.replaceAll(",", "")));
});

test("empty and failed quote stages cannot wipe successful prices ranges ratios or completed foreign totals", () => {
  const previous = quote(), later = new Date(+now + 1000).toISOString();
  const result = mergeMarketRecord(previous, { price: 0, low52: null, high52: null, quoteAt: later, quoteValuation: { per: null, pbr: null }, foreign5: null, foreign20: null });
  assert.equal(result.price, previous.price); assert.equal(result.low52, previous.low52); assert.equal(result.quoteValuation.per, previous.quoteValuation.per); assert.equal(result.foreign5, previous.foreign5);
  const partial = mergeMarketRecord(previous, { price: 2000, high52: 9999, low52: null, quoteAt: later, quoteSource: "KIS" });
  assert.equal(partial.price, 2000); assert.equal(partial.low52, previous.low52); assert.equal(partial.high52, previous.high52); assert.equal(partial.rangeSource, "NAVER");
  assert.equal(partial.quoteValuationAt, previous.quoteAt, "A newer price cannot relabel older retained valuation as newly collected");
  const newerValuation = mergeMarketRecord({ ...previous, quoteAt: new Date(+now + 2000).toISOString() }, { quoteValuation: { per: 2, pbr: .5, source: "NAVER" }, quoteAt: later });
  assert.equal(newerValuation.quoteValuation.per, 2); assert.equal(newerValuation.quoteValuationAt, later);
  const good = mergeMarketRecord(previous, { price: 2100, low52: 1500, high52: 3000, quoteAt: later, rangeAt: later, quoteSource: "KIS", rangeSource: "KIS", foreign5: 0, foreignAt: later, foreignAsOf: previous.foreignAsOf, foreignSource: "KIS" });
  assert.equal(good.low52, 1500); assert.equal(good.foreign5, 0); assert.equal(good.quoteAsOf, later);
  const saved = discoveryRecord({ code: "195500", marketQuote: previous }, good, +now);
  assert.equal(saved.price, 2100); assert.equal(saved.rangeSource, "KIS");
});

test("a quote completing after its parallel investor request cannot discard the flow timestamp", () => {
  const earlier = new Date(+now - 1).toISOString();
  const result = mergeMarketRecord({ price: 2000, quoteAt: now.toISOString() }, { foreign5: 500, foreignAt: earlier, foreignAsOf: "20261209", foreignSource: "KIS", foreignLoaded: true });
  assert.equal(result.foreignAt, earlier); assert.equal(result.foreignAsOf, "20261209"); assert.equal(result.foreignLoaded, true);
  assert.equal(result.foreign5, 500); assert.equal(result.price, 2000);
});

test("twenty-day flow retains its own date when the fallback source only supplies five recent sessions", () => {
  const previous = { ...quote(), foreign20: 500, foreignAsOf: "20261208", foreignAt: new Date(+now - 86400000).toISOString(), foreignSource: "KIS" };
  const result = mergeMarketRecord(previous, quote());
  assert.equal(result.foreign20, 500); assert.equal(result.foreign20AsOf, "20261208"); assert.equal(result.foreign20Source, "KIS");
  assert.equal(result.foreign5AsOf, quote().foreignAsOf); assert.equal(result.foreign5Source, "NAVER");
});

test("partial provider responses stay partial; today's flow, daily highs and previous close cannot fill missing facts", async () => {
  const partial = await fetchPublicQuote("195500", async url => url.endsWith("basic") ? new Response("unavailable", { status: 503 }) : Response.json(integration));
  assert.equal(partial.price, undefined); assert.equal(partial.low52, 1446); assert.ok(partial.marketErrors.length);
  const missing = structuredClone(integration); missing.totalInfos = missing.totalInfos.filter(r => !r.code.includes("52Weeks"));
  missing.dealTrendInfos[0].bizdate = now.toISOString().slice(0, 10).replaceAll("-", "");
  const r = parsePublicQuote(basic, missing, "195500", now);
  assert.equal(r.low52, undefined); assert.equal(r.high52, undefined); assert.equal(r.foreign5, null);
  assert.throws(() => parsePublicQuote(otherBasic, integration, "195500", now), /불일치/);
});

test("quote-only API works without KIS credentials, shares caches and retains Worker access control and bounds", async () => {
  const services = screenerServices(); let reads = 0;
  services.publicQuote = async code => { reads++; return { ...quote(), code }; };
  const request = codes => new Request("https://test.invalid/api/screener/quotes", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ codes }) });
  const env = { KIS_APP_KEY: "quote-api-cache-isolation" };
  const first = await (await handleScreener(request(["195500", "195500"]), env, services)).json();
  assert.equal(first.records.length, 1); assert.equal(first.records[0].price, quote().price); assert.equal(reads, 1);
  const second = await (await handleScreener(request(["195500"]), env, services)).json(); assert.equal(reads, 1); assert.equal(second.records[0].cached, true);
  assert.equal((await handleScreener(request(Array(11).fill("195500")), env, services)).status, 400);
  assert.equal((await handleScreener(request(["invalid"]), env, services)).status, 400);
  assert.equal((await worker.fetch(request(["195500"]), { APP_ACCESS_KEY: "fixture-private" })).status, 401);
});

test("an incomplete KIS response cannot erase a complete deployed public quote", async () => {
  const services = screenerServices(), r = { ...quote(), quoteAt: new Date().toISOString() };
  services.quoteSnapshot = { records: { "195500": r } };
  services.kisCurrentPrice = async () => ({ output: { stac_month: "12", stck_prpr: "0", w52_hgpr: "0", w52_lwpr: "0" } });
  const request = new Request("https://test.invalid/api/screener/enrich", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ codes: ["195500"] }) });
  const result = await (await handleScreener(request, { KIS_APP_KEY: "partial-quote-regression", KIS_APP_SECRET: "fixture" }, services)).json();
  assert.equal(result.records[0].price, r.price); assert.equal(result.records[0].high52, r.high52); assert.equal(result.records[0].quoteSource, "NAVER");
});

test("whole-market discovery supplies existing price snapshots immediately without outbound requests", async () => {
  const services = screenerServices(), r = { ...quote(), quoteAt: new Date().toISOString() };
  services.quoteSnapshot = { generatedAt: r.quoteAt, available: 1, requested: 1, source: "NAVER", records: { "195500": r } };
  const response = await handleScreener(new Request("https://test.invalid/api/screener/discovery"), {}, services);
  const data = await response.json();
  assert.equal(data.stocks.find(s => s.code === "195500").marketQuote.price, r.price);
  assert.equal(data.quotes.available, 1); assert.deepEqual(services.calls, { ratio: 0, income: 0, quote: 0, investor: 0 });
});
