import test from "node:test";
import assert from "node:assert/strict";
import { THEME_CATALOG, THEME_STOCKS } from "../src/theme-catalog.js";
import judal from "../src/data/judal-themes.json" with { type: "json" };
import { parseThemeIndex, parseThemeMembers, pageLinks } from "../scripts/lib/judal-parser.mjs";
import identifiers from "../src/data/theme-us-identifiers.json" with { type: "json" };
import snapshot from "../src/data/theme-closes.json" with { type: "json" };
import { parseThemeHistory, fetchThemeQuote } from "../src/theme-quotes.js";
import { handleThemes } from "../src/themes.js";
import worker from "../src/worker.js";
import { buildThemeView, filterThemeView, filterThemeStocks, mergeThemeRecords, naverStockUrl, isCompletedSession, stockKey, themeMembershipIndex, relatedThemes } from "../public/theme-engine.js";
import { themeNow, themeDates, themeFixture, themeRecord, lumberNow, lumberFixture } from "./theme-fixtures.js";

const stock = THEME_STOCKS.find(s => s.code === "NVDA.O");
const request = (path = "/api/themes", body) => new Request(`https://test.invalid${path}`, body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {});
const raw = (date, price, change) => ({ localTradedAt: date, closePrice: price, fluctuationsRatio: change });

test("all Judal index themes preserve every member, including the requested battery list and unresolved tickers", () => {
  const sources = THEME_CATALOG.themes.filter(t => t.source);
  assert.equal(sources.length, judal.themes.length);
  assert.equal(sources.reduce((n, t) => n + t.us.length + t.kr.length, 0), THEME_CATALOG.sourceSummary.memberships);
  for (const theme of judal.themes) {
    const imported = sources.find(t => t.id === theme.id), members = [...imported.us, ...imported.kr];
    assert.equal(members.length, theme.members.length); assert.equal(new Set(members.map(stockKey)).size, members.length);
    assert.ok(theme.members.length >= theme.expected); assert.ok(theme.pages >= 1);
    assert.deepEqual(members.map(s => s.ticker), theme.members.map(key => judal.stocks[key].ticker));
    assert.equal(imported.source.market === "KR" ? imported.us.length : imported.kr.length, 0);
  }
  const battery = sources.find(t => t.id === "judal-kr-39");
  assert.ok(battery.kr.length >= 20); assert.ok(battery.kr.some(s => s.code === "373220")); assert.ok(battery.kr.some(s => s.code === "006400"));
  assert.ok(sources.some(t => t.us.some(s => s.resolution === "unavailable")), "Unavailable providers cannot erase original memberships");
  assert.equal(naverStockUrl({ market: "KR", code: "0197V0" }), "https://m.stock.naver.com/domestic/stock/0197V0/total");
});

test("overlap index counts a stock once and preserves same-name industry/theme classifications separately", () => {
  const index = themeMembershipIndex(THEME_CATALOG), entry = index.get("KR:006400");
  assert.equal(index.size, THEME_CATALOG.sourceSummary.stocks);
  assert.ok(entry.themes.some(t => t.id === "judal-kr-39"));
  assert.equal(new Set(entry.themes.map(t => t.id)).size, entry.themes.length);
  const semis = THEME_CATALOG.themes.filter(t => t.source?.market === "US" && t.name === "반도체");
  assert.equal(semis.length, 2); assert.deepEqual(new Set(semis.map(t => t.kind)), new Set(["산업", "테마"]));
  const battery = THEME_CATALOG.themes.find(t => t.id === "judal-kr-39"), related = relatedThemes(battery, THEME_CATALOG, "KR");
  assert.ok(related.length > 0); assert.ok(related.every(t => t.similarity > 0 && t.similarity <= 1 && t.shared <= t.total));
  assert.ok(related.every(t => t.id !== battery.id));
});

test("the complete US stock directory includes single memberships and unsupported symbols, with every energy constituent", () => {
  const index = themeMembershipIndex(THEME_CATALOG), session = { date: "2026-12-29" };
  const rows = filterThemeStocks(index, snapshot.records, session, { market: "US" }, Date.parse(snapshot.generatedAt));
  const original = Object.values(judal.stocks).filter(s => s.market === "US");
  assert.equal(rows.length, original.length);
  assert.deepEqual(new Set(rows.map(e => e.stock.ticker)), new Set(original.map(s => s.ticker)));
  assert.equal(new Set(rows.map(e => stockKey(e.stock))).size, rows.length);
  assert.ok(rows.some(e => e.themes.length === 1)); assert.ok(rows.some(e => e.stock.resolution === "unavailable"));
  const energy = THEME_CATALOG.themes.find(t => t.id === "judal-us-20831");
  assert.ok(energy.us.length >= 150); assert.equal(energy.us.length, energy.source.expected);
  assert.ok(energy.us.some(s => s.ticker === "XOM"));
  for (const stock of energy.us) assert.ok(rows.some(e => e.stock.ticker === stock.ticker && e.themes.some(t => t.id === energy.id)));
  const search = filterThemeStocks(index, snapshot.records, session, { market: "US", search: "XOM", kind: "섹터" }, themeNow);
  assert.equal(search.length, 1); assert.equal(search[0].stock.ticker, "XOM");
  const sectors = filterThemeStocks(index, {}, session, { market: "US", kind: "섹터" }, themeNow);
  assert.ok(sectors.every(e => e.themes.some(t => t.kind === "섹터")));
  const missing = filterThemeStocks(index, {}, session, { market: "US", sort: "fall" }, themeNow);
  assert.equal(missing.length, original.length); assert.ok(missing.every(e => e.row.close === null));
});

test("source parsers read table facts only and discover all pagination without importing editorial descriptions", () => {
  const html = `<a href="/usTheme/999">sidebar decoy</a><table><tbody><tr><td><a href="/usTheme/123" class="us-tk">A &amp; B</a><span class="us-badge">테마</span></td><td class="text-center">102</td></tr></tbody></table><a class="page-link" href="/usTheme/page/2">2</a>`;
  assert.deepEqual(parseThemeIndex(html, "US").map(t => [t.sourceId, t.name, t.expected]), [["123", "A & B", 102]]);
  assert.deepEqual(pageLinks(html), ["/usTheme/page/2"]);
  const detail = `<title>배터리 관련주 2종목 정리</title><table><tbody><tr><th><a href="/stock/code/006400"><b>삼성SDI</b></a><button title="do not copy editorial text">i</button></th></tr><tr><th><a href="/stock/code/0197V0"><b>스팩</b></a></th></tr></tbody></table>`;
  const parsed = parseThemeMembers(detail, "KR"); assert.equal(parsed.expected, 2); assert.equal(parsed.members.length, 2); assert.equal(parsed.members[0].name, "삼성SDI"); assert.ok(!JSON.stringify(parsed).includes("editorial"));
});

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
  assert.equal(old.signals.length, 0); assert.equal(old.themes.length, fixture.catalog.themes.length);
  assert.equal(buildThemeView(fixture.catalog, fixture.snapshot.records, themeNow + 37 * 3600000).signals.length, 0, "An unconfirmed next session must not reuse an old watch signal");
  const empty = buildThemeView(fixture.catalog, {}, themeNow);
  assert.equal(empty.signals.length, 0); assert.equal(empty.themes[0].US.mean, null);
  assert.equal(filterThemeView(view.themes, { search: "IONQ" })[0].id, "quantum");
  assert.equal(filterThemeView(view.themes.filter(t => !t.source), { sector: "반도체" }).length, 5);
});

test("one +59.30% lumber constituent cannot disguise seven decliners as a broad advance", () => {
  const fixture = lumberFixture(), view = buildThemeView(fixture.catalog, fixture.snapshot.records, lumberNow), result = view.themes[0].US;
  assert.ok(Math.abs(result.mean - 5.45625) < 1e-9); assert.ok(Math.abs(result.median + 1.46) < 1e-9);
  assert.equal(result.count, 8); assert.equal(result.rising, 1); assert.equal(result.falling, 7); assert.equal(result.unchanged, 0);
  assert.equal(result.reliable, true); assert.equal(result.watch, false); assert.equal(view.signals.length, 0);
  assert.equal(result.rows.find(r => r.code === "LPX").close.changePct, -2.11);
  assert.deepEqual(result.rows.map(r => r.code), fixture.catalog.themes[0].us.map(s => s.code), "Computing a median must preserve constituent order");
});

test("default theme rankings use the median, while explicit mean rankings retain the outlier", () => {
  const fixture = lumberFixture(), broad = { ...fixture.catalog.themes[0], id: "broad", name: "Broad advance", us: ["AA", "BB"].map(code => ({ market: "US", code, ticker: code, name: code })) };
  fixture.catalog.themes.push(broad);
  for (const stock of broad.us) fixture.snapshot.records[stockKey(stock)] = { ...fixture.snapshot.records["US:LPX"], code: stock.code, history: [{ date: "2026-12-30", close: 100, changePct: 2 }] };
  const { themes, signals } = buildThemeView(fixture.catalog, fixture.snapshot.records, lumberNow);
  assert.equal(filterThemeView(themes)[0].id, "broad"); assert.equal(filterThemeView(themes, { sort: "fall" })[0].id, "judal-us-20988");
  assert.equal(filterThemeView(themes, { sort: "meanRise" })[0].id, "judal-us-20988"); assert.equal(filterThemeView(themes, { sort: "meanFall" })[0].id, "broad");
  assert.deepEqual(signals.map(t => t.id), ["broad"]);
});

test("median and breadth exclude missing, stale and different-day returns and preserve genuine zeroes", () => {
  const fixture = lumberFixture(), records = fixture.snapshot.records;
  records["US:FBIN.K"].history[0].changePct = 0; records["US:TREX.K"].history[0].changePct = null;
  records["US:LPX"].fetchedAt = new Date(lumberNow - 40 * 3600000).toISOString();
  const even = buildThemeView(fixture.catalog, records, lumberNow).themes[0].US;
  assert.equal(even.count, 6); assert.equal(even.falling, 4); assert.equal(even.rising, 1); assert.equal(even.unchanged, 1);
  assert.ok(Math.abs(even.median + 1.3) < 1e-9);
  records["US:WFG"].history[0].date = "2026-12-29";
  const odd = buildThemeView(fixture.catalog, records, lumberNow).themes[0].US;
  assert.equal(odd.count, 5); assert.equal(odd.median, -1.13);
});

test("exactly half of constituents rising is not a majority watch signal", () => {
  const fixture = themeFixture(), quantum = fixture.catalog.themes.find(t => t.id === "quantum");
  quantum.us.forEach((s, i) => fixture.snapshot.records[stockKey(s)].history[0].changePct = i < 2 ? 10 : -1);
  const result = buildThemeView(fixture.catalog, fixture.snapshot.records, themeNow).themes.find(t => t.id === "quantum").US;
  assert.equal(result.mean, 4.5); assert.equal(result.median, 4.5); assert.equal(result.breadth, .5); assert.equal(result.watch, false);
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

test("refreshing one stock cannot make other stale quotes eligible for a theme rank", () => {
  const fixture = themeFixture(), quantum = fixture.catalog.themes.find(t => t.id === "quantum");
  for (const stock of quantum.us.slice(1)) fixture.snapshot.records[stockKey(stock)].fetchedAt = new Date(themeNow - 40 * 3600000).toISOString();
  const result = buildThemeView(fixture.catalog, fixture.snapshot.records, themeNow).themes.find(t => t.id === "quantum").US;
  assert.equal(result.count, 1); assert.equal(result.reliable, false); assert.equal(result.watch, false);
  assert.ok(result.rows[1].close, "Older prices stay visible with their dates"); assert.equal(result.rows[1].stale, true);
});

test("the catalog has verified identities and the deployed snapshot covers both markets and all fields", () => {
  assert.equal(new Set(THEME_CATALOG.themes.map(t => t.id)).size, THEME_CATALOG.themes.length);
  assert.ok(THEME_CATALOG.sourceSummary.KR >= 300); assert.ok(THEME_CATALOG.sourceSummary.US >= 250);
  assert.ok(THEME_STOCKS.filter(s => s.market === "US").length >= 5000);
  assert.ok(THEME_STOCKS.filter(s => s.market === "KR").length >= 3000);
  for (const s of THEME_STOCKS) {
    if (s.market === "KR") assert.notEqual(s.name, s.code, `Missing name for ${stockKey(s)}`);
    assert.ok(naverStockUrl(s));
    if (s.market === "US") assert.equal(identifiers[s.ticker].code, s.code);
  }
  const view = buildThemeView(THEME_CATALOG, snapshot.records, Date.parse(snapshot.generatedAt));
  assert.ok(snapshot.available >= THEME_STOCKS.length * .95);
  assert.ok(view.themes.filter(t => !t.source).every(t => t.US.reliable && t.KR.reliable), "Every bridge needs enough same-session observations");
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
  const index = await (await handleThemes(request())).json(); assert.equal(index.catalog.themes.length, judal.themes.length + 45);
  const statusResponse = await handleThemes(request("/api/themes/status")), statusText = await statusResponse.text(), status = JSON.parse(statusText);
  assert.equal(status.generatedAt, snapshot.generatedAt); assert.equal(status.catalogUpdatedAt, THEME_CATALOG.updatedAt);
  assert.equal(status.available, snapshot.available); assert.equal(status.failures, snapshot.failures.length);
  assert.ok(statusText.length < 1000); assert.equal(status.records, undefined); assert.equal(statusResponse.headers.get("cache-control"), "no-store");
  assert.equal((await worker.fetch(request("/api/themes/status"), { APP_ACCESS_KEY: "fixture-private" })).status, 401);
  assert.equal((await handleThemes(request("/api/themes/status", {}))).status, 405);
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
