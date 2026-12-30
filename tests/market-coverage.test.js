import test from "node:test";
import assert from "node:assert/strict";
import universe from "../src/data/stock-universe.json" with { type: "json" };
import financials from "../src/data/market-financials.json" with { type: "json" };
import quotes from "../src/data/market-quotes.json" with { type: "json" };
import { rankedDiscovery } from "../public/discovery-engine.js";
import { validPrice, validRange } from "../public/market-data.js";
import { handleScreener } from "../src/screener.js";

test("deployed market data has prices and real 52-week ranges for every screenable candidate, including the reported missing companies", t => {
  t.mock.method(Date, "now", () => Date.parse(quotes.generatedAt));
  assert.ok(quotes.available >= universe.stocks.length * .95);
  const stocks = universe.stocks.map(stock => ({ ...stock, financials: financials.records[stock.code], marketQuote: quotes.records[stock.code] }));
  const candidates = rankedDiscovery(stocks), sound = rankedDiscovery(stocks, new Map(), "", { profitability: "sound" });
  assert.ok(sound.length > 500);
  const missing = candidates.filter(row => !validPrice(row) || !validRange(row)).map(row => `${row.code} ${row.name}`);
  assert.deepEqual(missing, [], "A deploy must not silently reintroduce empty prices for eligible companies");
  for (const code of ["195500", "031820", "091340", "104480", "010770"]) {
    const row = sound.find(row => row.code === code); assert.ok(row, `${code} is present in the sound candidates`);
    assert.ok(validPrice(row) && validRange(row)); assert.ok(Number.isFinite(row.foreign5));
  }
});

test("the deployed discovery API still exposes confirmed financials three weeks after collection without outbound calls", async t => {
  t.mock.method(Date, "now", () => Date.parse(financials.generatedAt) + 21 * 86400000);
  t.mock.method(globalThis, "fetch", async () => { throw new Error("Discovery must use its bundled data"); });
  const response = await handleScreener(new Request("https://test.invalid/api/screener/discovery"), {}, { financialSnapshot: financials, quoteSnapshot: quotes });
  const index = await response.json();
  assert.equal(response.status, 200);
  assert.ok(index.financials.available > 2000);
  assert.ok(rankedDiscovery(index.stocks, new Map(), "", { profitability: "sound" }).length > 500);
  assert.equal(index.quotes.available, 0, "Expired market prices still require live refresh");
});
