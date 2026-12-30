import test from "node:test";
import assert from "node:assert/strict";
import { THEME_CATALOG, THEME_STOCKS } from "../src/theme-catalog.js";
import identifiers from "../src/data/theme-us-identifiers.json" with { type: "json" };
import snapshot from "../src/data/theme-closes.json" with { type: "json" };
import { parseThemeHistory, fetchThemeQuote } from "../src/theme-quotes.js";
import { handleThemes } from "../src/themes.js";
import worker from "../src/worker.js";
import { buildThemeView, filterThemeView, mergeThemeRecords, naverStockUrl, isCompletedSession, stockKey } from "../public/theme-engine.js";
import { themeNow, themeDates, themeFixture, themeRecord } from "./theme-fixtures.js";

const stock = THEME_STOCKS.find(s => s.code === "NVDA.O");
const request = (path = "/api/themes", body) => new Request(`https://test.invalid${path}`, body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {});
const raw = (date, price, change) => ({ localTradedAt: date, closePrice: price, fluctuationsRatio: change });

test("US close selection excludes the current regular session and honors New York daylight saving time", () => {
  const data = [raw("2026-12-30T15:00:00-05:00", "999", "99"), raw("2026-12-29T16:00:00-05:00", "140.11", "-1.23"), raw("2026-12-28T16:00:00-05:00", "141.85", "0.01")];
  const before = parseThemeHistory(data, stock, Date.parse("2026-12-30T20:00:00Z"));
  assert.equal(before.history[0].date, "2026-12-29"); assert.equal(before.latest.close, 140.11);
  assert.equal(before.latest.intraday, false); assert.equal(before.history[0].changePct, -1.23);
  assert.equal(parseThemeHistory(data, stock, Date.parse("2026-12-30T21:11:00Z")).history[0].date, "2026-12-30");
  assert.equal(isCompletedSession("2026-07-01", "US", Date.parse("2026-07-01T20:09:00Z")), false);
  assert.equal(isCompletedSession("2026-07-01", "US", Date.parse("2026-07-01T20:10:00Z")), true);
  assert.equal(isCompletedSession("2026-12-30", "US", Date.parse("2026-12-30T21:09:00Z")), false);
  assert.equal(isCompletedSession("2026-12-26", "US", themeNow), false);
});

test("Korean intraday observations remain separate from completed daily closes; missing returns never become zero", () => {
  const korean = THEME_STOCKS.find(s => s.market === "KR");
  const result = parseThemeHistory([raw("2026-12-30", "20,000", "2.5"), raw("2026-12-29", "19,500", "-"), raw("2026-12-28", "19,000", "0")], korean, themeNow);
  assert.equal(result.latest.intraday, true); assert.equal(result.latest.date, "2026-12-30");
  assert.equal(result.history[0].date, "2026-12-29"); assert.ok(result.history[0].changePct > 2.6);
  const partial = parseThemeHistory([raw("2026-12-29", "100", "-")], stock, themeNow);
  assert.equal(partial.history[0].changePct, null);
  assert.throws(() => parseThemeHistory([raw("2026-12-31", "100", "1"), raw("2026-02-30", "100", "1"), raw("2026-12-29", "-", "1")], stock, themeNow), /종가 없음/);
});

test("theme ranks align the session date and disclose sample coverage instead of mixing old quotes", () => {
  const fixture = themeFixture(), quantum = fixture.catalog.themes.find(t => t.id === "quantum");
  const record = fixture.snapshot.records[stockKey(quantum.us[0])]; record.history.shift();
  const view = buildThemeView(fixture.catalog, fixture.snapshot.records, themeNow);
  const result = view.themes.find(t => t.id === "quantum").US;
  assert.equal(view.sessions.US.date, themeDates[0]); assert.equal(result.count, 3); assert.equal(result.total, 4);
  assert.equal(result.mean, 8); assert.equal(result.reliable, true);
  assert.ok(Math.abs(result.rows[1].weekChange - (100 / 95 - 1) * 100) < 1e-9);
  for (const s of quantum.us.slice(1, 3)) delete fixture.snapshot.records[stockKey(s)];
  const insufficient = buildThemeView(fixture.catalog, fixture.snapshot.records, themeNow).themes.find(t => t.id === "quantum").US;
  assert.equal(insufficient.reliable, false); assert.equal(insufficient.watch, false);
});

test("one outlier and stale prices cannot produce a Korean watch signal; unknowns remain visible in the directory", () => {
  const fixture = themeFixture(), quantum = fixture.catalog.themes.find(t => t.id === "quantum");
  quantum.us.forEach((s, i) => fixture.snapshot.records[stockKey(s)].history[0].changePct = i === 0 ? 30 : -1);
  const view = buildThemeView(fixture.catalog, fixture.snapshot.records, themeNow);
  const result = view.themes.find(t => t.id === "quantum").US;
  assert.ok(result.mean > 0); assert.equal(result.watch, false);
  const old = buildThemeView(fixture.catalog, fixture.snapshot.records, themeNow + 14 * 86400000);
  assert.equal(old.signals.length, 0); assert.equal(old.themes.length, 45);
  assert.equal(buildThemeView(fixture.catalog, fixture.snapshot.records, themeNow + 37 * 3600000).signals.length, 0, "An unconfirmed next session must not reuse an old watch signal");
  const empty = buildThemeView(fixture.catalog, {}, themeNow);
  assert.equal(empty.signals.length, 0); assert.equal(empty.themes[0].US.mean, null);
  assert.equal(filterThemeView(view.themes, { search: "IONQ" })[0].id, "quantum");
  assert.equal(filterThemeView(view.themes, { sector: "반도체" }).length, 5);
});

test("partial or older quote responses preserve confirmed sessions and links use verified Naver identifiers", () => {
  const saved = themeRecord(stock), later = { ...saved, fetchedAt: new Date(themeNow + 1000).toISOString(), history: [] };
  const result = mergeThemeRecords({ [stockKey(stock)]: saved }, [later]);
  assert.equal(result[stockKey(stock)].history.length, 8);
  const older = { ...saved, fetchedAt: new Date(themeNow - 1000).toISOString(), history: [raw("2026-12-29", "0", "-")] };
  assert.equal(mergeThemeRecords(result, [older])[stockKey(stock)].fetchedAt, later.fetchedAt);
  assert.equal(naverStockUrl({ market: "US", code: "JPM" }), "https://m.stock.naver.com/worldstock/stock/JPM/total");
  assert.equal(naverStockUrl({ market: "US", code: "javascript:alert(1)" }), null);
});

test("the catalog has verified identities and the deployed snapshot covers both markets and all fields", () => {
  assert.equal(new Set(THEME_CATALOG.themes.map(t => t.id)).size, 45);
  assert.ok(THEME_STOCKS.filter(s => s.market === "US").length >= 150);
  assert.ok(THEME_STOCKS.filter(s => s.market === "KR").length >= 150);
  for (const s of THEME_STOCKS) {
    if (s.market === "KR") assert.notEqual(s.name, s.code, `Missing name for ${stockKey(s)}`);
    assert.ok(naverStockUrl(s));
    if (s.market === "US") assert.equal(identifiers[s.ticker].code, s.code);
  }
  const view = buildThemeView(THEME_CATALOG, snapshot.records, Date.parse(snapshot.generatedAt));
  assert.ok(snapshot.available >= THEME_STOCKS.length * .95);
  assert.ok(view.themes.every(t => t.US.reliable && t.KR.reliable), "Every field needs enough same-session observations");
  assert.ok(view.themes.find(t => t.id === "quantum").connection.includes("인접"));
});

test("the quote provider requests only the registered public daily URL and reports incomplete responses", async () => {
  const calls = [];
  const result = await fetchThemeQuote(stock, async url => { calls.push(url); return Response.json([raw("2026-12-29", "100", "1")]); }, themeNow);
  assert.equal(calls[0], "https://api.stock.naver.com/stock/NVDA.O/price"); assert.equal(result.history[0].close, 100);
  await assert.rejects(fetchThemeQuote(stock, async () => new Response("private provider body", { status: 403 }), themeNow), /HTTP 403/);
});

test("theme APIs retain the existing access check, validate limits and serve initial data without external calls", async t => {
  t.mock.method(globalThis, "fetch", async () => { throw new Error("Index must not make per-stock requests"); });
  assert.equal((await worker.fetch(request(), { APP_ACCESS_KEY: "fixture-private" })).status, 401);
  assert.equal((await worker.fetch(new Request("https://test.invalid/api/themes", { headers: { "x-app-key": "fixture-private" } }), { APP_ACCESS_KEY: "fixture-private" })).status, 200);
  const index = await (await handleThemes(request())).json(); assert.equal(index.catalog.themes.length, 45);
  for (const body of [{ codes: [] }, { codes: ["https://example.com"] }, { codes: Array(9).fill("US:NVDA.O") }]) assert.equal((await handleThemes(request("/api/themes/quotes", body))).status, 400);
  assert.equal((await handleThemes(request("/api/themes/quotes"))).status, 405);
  assert.equal((await handleThemes(request("/api/themes/missing"))).status, 404);
});

test("live theme refresh bounds concurrency, shares successful requests and does not leak source failures", async () => {
  let active = 0, peak = 0, calls = 0;
  const stocks = THEME_STOCKS.filter(s => s.market === "US").slice(0, 4), codes = stocks.map(stockKey);
  const services = { quote: async stock => {
    calls++; active++; peak = Math.max(peak, active);
    await new Promise(resolve => setTimeout(resolve, 5)); active--;
    if (stock.code === stocks[3].code) throw new Error("secret provider text");
    return themeRecord(stock);
  } };
  const first = await (await handleThemes(request("/api/themes/quotes", { codes }), services)).json();
  assert.equal(first.records.length, 3); assert.equal(first.failures.length, 1); assert.ok(peak <= 2);
  assert.ok(!JSON.stringify(first).includes("secret provider"));
  await handleThemes(request("/api/themes/quotes", { codes }), services);
  assert.equal(calls, 5, "Only the failed observation needs retrying");
});
