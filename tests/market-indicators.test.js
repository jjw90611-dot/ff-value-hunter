import test from "node:test";
import assert from "node:assert/strict";
import { MARKET_INDICATORS, parseNaverIndicator, parseTradingViewIndicator, collectMarketIndicators } from "../src/market-indicators-provider.js";
import { createMarketIndicatorsHandler } from "../src/market-indicators.js";
import worker from "../src/worker.js";
import { indicatorNow, indicatorSnapshot, indicatorSource, definitionForUrl } from "./market-indicators-fixtures.js";

const definition = id => MARKET_INDICATORS.find(d => d.id === id);
const request = () => new Request("https://test.invalid/api/market-indicators");

test("all sixteen requested indicators have real saved observations, clear units and safe source links", () => {
  assert.equal(MARKET_INDICATORS.length, 16); assert.equal(new Set(MARKET_INDICATORS.map(d => d.id)).size, 16);
  assert.equal(new Set(MARKET_INDICATORS.map(d => d.group)).size, 4);
  for (const item of MARKET_INDICATORS) {
    assert.ok(indicatorSnapshot.records[item.id]?.value > 0);
    assert.ok(Date.parse(indicatorSnapshot.records[item.id].observedAt || indicatorSnapshot.records[item.id].periodAt) <= indicatorNow);
    assert.ok(item.url.startsWith("https://"));
  }
  assert.equal(definition("koru").code, "KORU.K");
  assert.equal(definition("jpykrw").unit, "원/100엔");
  assert.equal(definition("usdjpy").unit, "엔/1달러");
  assert.equal(definition("us10y").kind, "yield");
});

test("Naver quotes validate identity and time, preserve missing fields and distinguish yield changes from percentages", () => {
  const item = definition("us10y"), raw = { ...indicatorSource(item), closePrice: "5.0740", compareToPreviousClosePrice: "0.0100", fluctuationsRatio: "0.20" };
  const row = parseNaverIndicator(raw, item, indicatorNow);
  assert.equal(row.value, 5.074); assert.equal(row.change, .01); assert.equal(row.changePct, .2);
  const falling = parseNaverIndicator({ ...raw, fluctuationsType: { name: "FALLING" } }, item, indicatorNow);
  assert.equal(falling.change, -.01); assert.equal(falling.changePct, -.2);
  const partial = parseNaverIndicator({ ...raw, compareToPreviousClosePrice: "-", fluctuationsRatio: "-" }, item, indicatorNow);
  assert.equal(partial.change, null); assert.equal(partial.changePct, null);
  assert.equal(parseNaverIndicator({ ...raw, closePrice: "-0.100" }, item, indicatorNow).value, -.1);
  for (const data of [{ ...raw, reutersCode: "OTHER" }, { ...raw, closePrice: "-" }, { ...raw, localTradedAt: "2026-02-30T12:00:00Z" }, { ...raw, localTradedAt: new Date(indicatorNow + 600000).toISOString() }]) assert.throws(() => parseNaverIndicator(data, item, indicatorNow));
  const fx = definition("usdkrw"); assert.equal(parseNaverIndicator({ exchangeInfo: indicatorSource(fx) }, fx, indicatorNow).value, 100.25);
});

test("TradingView preserves provider changes and distinguishes daily bar time from quote and collection times", () => {
  const item = definition("bitcoin"), raw = indicatorSource(item);
  raw.d[1] = 110; raw.d[2] = 10; raw.d[3] = 10;
  const row = parseTradingViewIndicator(raw, item, indicatorNow);
  assert.equal(row.change, 10); assert.equal(row.changePct, 10);
  assert.equal(row.observedAt, null); assert.equal(Date.parse(row.periodAt), Math.floor(indicatorNow / 1000) * 1000); assert.equal(row.fetchedAt, new Date(indicatorNow).toISOString());
  assert.equal(row.delayMinutes, 10);
  raw.d[2] = null; raw.d[3] = null;
  assert.equal(parseTradingViewIndicator(raw, item, indicatorNow).change, null);
  assert.equal(parseTradingViewIndicator(raw, item, indicatorNow).changePct, null);
  raw.d[4] = "KRW"; assert.throws(() => parseTradingViewIndicator(raw, item, indicatorNow), /identity/);
  const future = indicatorSource(item, indicatorNow + 600000); assert.throws(() => parseTradingViewIndicator(future, item, indicatorNow), /time/);
});

test("collection bounds public requests and retains old values and timestamps through partial and out-of-order failures", async t => {
  const warnings = []; t.mock.method(console, "warn", text => warnings.push(text));
  let active = 0, peak = 0, count = 0;
  const saved = indicatorSnapshot.records;
  const result = await collectMarketIndicators(saved, async (url, options) => {
    assert.equal(options.headers["x-app-key"], undefined);
    assert.ok(["api.stock.naver.com", "scanner.tradingview.com"].includes(new URL(url).hostname));
    count++; active++; peak = Math.max(peak, active); await new Promise(r => setTimeout(r, 2)); active--;
    if (new URL(url).hostname === "scanner.tradingview.com") {
      assert.equal(options.method, "POST"); assert.equal(JSON.parse(options.body).symbols.tickers.length, 6);
      return Response.json({ data: MARKET_INDICATORS.filter(d => d.provider === "TRADINGVIEW" && d.id !== "gold").map(d => indicatorSource(d, d.id === "silver" ? Date.parse(saved.silver.periodAt) - 60000 : indicatorNow)) });
    }
    const item = definitionForUrl(url); assert.ok(item);
    if (item.id === "sp500") return new Response("private upstream text", { status: 503 });
    return Response.json(indicatorSource(item, indicatorNow));
  }, indicatorNow);
  assert.equal(count, 11); assert.ok(peak <= 4); assert.deepEqual(new Set(result.failures), new Set(["sp500", "gold", "silver"]));
  for (const id of ["sp500", "gold", "silver"]) { assert.equal(result.records[id].value, saved[id].value); assert.equal(result.records[id].observedAt, saved[id].observedAt); assert.equal(result.records[id].periodAt, saved[id].periodAt); assert.equal(result.records[id].fetchedAt, saved[id].fetchedAt); assert.equal(result.records[id].refreshFailed, true); }
  assert.ok(!JSON.stringify(result).includes("private upstream")); assert.ok(!warnings.join(" ").includes("private upstream"));
});

test("the market endpoint shares concurrent refreshes, caches for three minutes and keeps the existing access check", async () => {
  let time = indicatorNow, calls = 0;
  const handler = createMarketIndicatorsHandler({ saved: indicatorSnapshot, now: () => time, edgeCache: () => null, collect: async () => { calls++; await new Promise(r => setTimeout(r, 2)); return { ...indicatorSnapshot, checkedAt: new Date(time).toISOString() }; } });
  const responses = await Promise.all([handler(request()), handler(request())]);
  assert.equal(calls, 1); const result = await responses[0].json(); assert.equal(result.indicators.length, 16);
  assert.equal(result.indicators.find(r => r.id === "us10y").kind, "yield");
  await handler(request()); assert.equal(calls, 1);
  time += 180001; await handler(request()); assert.equal(calls, 2);
  assert.equal((await handler(new Request(request(), { method: "POST" }))).status, 405);
  assert.equal((await worker.fetch(request(), { APP_ACCESS_KEY: "fixture-private" })).status, 401);
});

test("edge cache expiry and partial failures never redate stale observations", async () => {
  let time = indicatorNow, calls = 0, stored;
  const handler = createMarketIndicatorsHandler({ saved: indicatorSnapshot, now: () => time, edgeCache: () => ({ match: async () => stored ? Response.json(stored) : null, put: async (_, response) => { stored = await response.json(); } }), collect: async () => {
    calls++; return { ...indicatorSnapshot, checkedAt: new Date(time).toISOString(), failures: ["gold"], records: { ...indicatorSnapshot.records, gold: { ...indicatorSnapshot.records.gold, refreshFailed: true } } };
  } });
  const result = await (await handler(request())).json();
  assert.equal(result.failures, 1); assert.equal(result.indicators.find(r => r.id === "gold").stale, true);
  assert.equal(result.indicators.find(r => r.id === "gold").observedAt, indicatorSnapshot.records.gold.observedAt);
  time += 179999; await handler(request()); assert.equal(calls, 1);
  time += 2; await handler(request()); assert.equal(calls, 2);
});
