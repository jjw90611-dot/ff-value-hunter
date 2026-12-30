import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { analyzeChart, detectBox, alignedFlows, flowMetrics, chartRows, chartStale, chartDateAllowed, chartNaverUrl, chartShard, mergeChartRecord, unpackChart } from "../public/chart-engine.js";
import { parseChartPayload, fetchChartRecord, parseGrossFlows } from "../src/chart-provider.js";
import { handleCharts } from "../src/charts.js";
import directory from "../src/data/chart-universe.json" with { type: "json" };
import snapshot from "../src/data/chart-summary.json" with { type: "json" };
import { parseMasterText } from "../src/stock-master.js";
import worker from "../src/worker.js";
import { chartNow, chartRecord, chartFixture } from "./chart-fixtures.js";

const stock = { code: "005930", name: "삼성전자", market: "KOSPI", risk: {} };
const payload = record => ({ code: record.code, priceInfos: unpackChart(record).map(b => ({ localDate: b.date, openPrice: b.open, highPrice: b.high, lowPrice: b.low, closePrice: b.close, accumulatedTradingVolume: b.volume })) });
const request = (path = "", body) => new Request(`https://charts.test/api/charts${path}`, body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {});

test("daily chart cutoff waits until 20:40 Seoul and rejects future, weekend and invalid dates", () => {
  assert.equal(chartDateAllowed("20261230", Date.parse("2026-12-30T11:39:59Z")), false);
  assert.equal(chartDateAllowed("20261230", Date.parse("2026-12-30T11:40:00Z")), true);
  for (const date of ["20261231", "20261226", "20260230", "20261301"]) assert.equal(chartDateAllowed(date, chartNow), false);
});
test("parsing validates stock identity and OHLC, preserves missing flows and never maps missing values to zero", () => {
  const fixture = chartRecord(), chart = payload(fixture);
  chart.priceInfos.push({ ...chart.priceInfos[0], localDate: "20261231" }, { ...chart.priceInfos[0], localDate: "20261230", highPrice: 1 });
  const trend = [{ itemCode: "005930", bizdate: fixture.bars.at(-1)[0], foreignerPureBuyQuant: "+1,000", organPureBuyQuant: "-" }, { itemCode: "000660", bizdate: fixture.bars.at(-2)[0], foreignerPureBuyQuant: "99999", organPureBuyQuant: "2" }];
  const result = parseChartPayload(chart, trend, "005930", chartNow);
  assert.equal(result.bars.length, fixture.bars.length); assert.equal(result.flows.length, 1); assert.equal(result.flows[0][1], 1000); assert.equal(result.flows[0][2], null);
  assert.throws(() => parseChartPayload({ ...chart, code: "000660" }, trend, "005930", chartNow), /식별/);
  assert.throws(() => parseChartPayload({ code: "005930", priceInfos: [{ localDate: "20261229", openPrice: 0 }] }, [], "005930", chartNow), /완료/);
});
test("support and resistance use at least 20 prior sessions, repeated touches and no current-day lookahead", () => {
  const bars = unpackChart(chartRecord()), box = detectBox(bars, 12); assert.ok(box.days >= 20); assert.ok(box.lowerTouches >= 2 && box.upperTouches >= 2);
  const reference = bars.filter(b => b.date >= box.start && b.date <= box.end);
  assert.equal(box.support, Math.min(...reference.map(b => b.low))); assert.equal(box.resistance, Math.max(...reference.map(b => b.high)));
  assert.equal(detectBox(bars.slice(-20), 12), null);
  bars.at(-1).high = 500; assert.equal(detectBox(bars, 12).resistance, box.resistance);
  const trend = bars.map((b, i) => ({ ...b, open: 100 + i, low: 99 + i, high: 102 + i, close: 101 + i })); assert.equal(detectBox(trend, 12), null);
});
test("upward classification explains bounded points and excludes support breaks, suspensions, short histories and discontinuities", () => {
  const record = chartRecord(), analysis = analyzeChart(record, stock, chartNow), setup = analysis.setups[12]; assert.equal(setup.upward, true); assert.ok(setup.score >= 65 && setup.score <= 100);
  assert.equal(setup.conditions.reduce((sum, c) => sum + (c.passed ? c.points : 0), 0), setup.score);
  assert.equal(analyzeChart(record, { ...stock, risk: { suspended: true } }, chartNow).setups[12].upward, false);
  const short = { ...record, bars: record.bars.slice(-40) }; assert.equal(analyzeChart(short, stock, chartNow).safe, false);
  const broken = structuredClone(record); broken.bars.at(-1)[3] = 89; broken.bars.at(-1)[4] = 90;
  assert.equal(analyzeChart(broken, stock, chartNow).setups[12].state, "broken"); assert.equal(analyzeChart(broken, stock, chartNow).setups[12].upward, false);
  const jump = structuredClone(record); jump.bars.at(-1)[4] = 200; assert.equal(analyzeChart(jump, stock, chartNow).safe, false);
});
test("flow totals require all aligned sessions and current streak stops at missing or zero instead of bridging a gap", () => {
  const record = chartRecord(), rows = alignedFlows(record), complete = flowMetrics(rows, "foreign");
  assert.equal(complete.periods[20].net, 2000); assert.equal(complete.streak.days, 60); assert.equal(complete.streak.atLeast, true);
  rows.at(-3).foreign = null; const missing = flowMetrics(rows, "foreign"); assert.equal(missing.periods[5].net, null); assert.equal(missing.periods[5].known, 4); assert.equal(missing.streak.days, 2);
  rows.at(-1).foreign = 0; assert.deepEqual(flowMetrics(rows, "foreign").streak, { direction: 0, days: 0, atLeast: false });
  const example = flowMetrics([{ foreign: 100 }, { foreign: -70 }, { foreign: 20 }], "foreign", [3]);
  assert.equal(example.periods[3].net, 50); assert.equal(example.periods[3].positiveNet, 120); assert.equal(example.periods[3].negativeNet, 70);
});
test("weekends do not expire confirmed charts; two missed weekday closes and very old sessions do", () => {
  const record = { fetchedAt: "2026-12-18T12:00:00Z", asOf: "20261218" };
  assert.equal(chartStale(record, Date.parse("2026-12-20T12:00:00Z")), false);
  assert.equal(chartStale(record, Date.parse("2026-12-21T02:00:00Z")), false);
  assert.equal(chartStale(record, Date.parse("2026-12-22T12:00:00Z")), true);
  assert.equal(chartStale({ ...record, fetchedAt: new Date(chartNow).toISOString() }, chartNow), true);
});
test("partial and older refreshes retain previous observed flows and dates without inventing new daily entries", () => {
  const old = chartRecord(), partial = { ...old, fetchedAt: new Date(chartNow + 1000).toISOString(), flowFetchedAt: null, bars: old.bars.slice(-2), flows: [], issues: ["수급 미확인"] };
  const merged = mergeChartRecord(old, partial); assert.equal(merged.bars.length, 110); assert.equal(merged.flows.length, 60); assert.equal(merged.flowFetchedAt, old.flowFetchedAt);
  assert.equal(mergeChartRecord(merged, old).fetchedAt, partial.fetchedAt);
});
test("whole-market filters preserve unavailable rows, alphabetic codes, market limits and all result pages", () => {
  const fixture = chartFixture(), dir = fixture.index.directory.stocks, saved = fixture.index.snapshot;
  const all = chartRows(saved, dir, { mode: "all" }, chartNow); assert.equal(all.length, dir.length); assert.ok(all.some(r => !r.loaded));
  assert.ok(chartRows(saved, dir, { market: "KOSDAQ" }, chartNow).every(s => s.market === "KOSDAQ"));
  assert.equal(chartRows(saved, dir, { mode: "all", search: "005930" }, chartNow).length, 1);
  assert.ok(chartRows(saved, dir, { flow: "joint" }, chartNow).every(r => r.flows.foreign.periods[20].net > 0 && r.flows.institution.periods[20].net > 0));
  assert.equal(chartNaverUrl("0197V0"), "https://m.stock.naver.com/domestic/stock/0197V0/total"); assert.equal(chartNaverUrl("javascript:bad"), null);
});
test("official master supports new letter codes for charts while retaining the existing numeric-only parser contract", async () => {
  const original = await readFile(new URL("./data/kospi-master-20261207.txt", import.meta.url), "utf8"), line = original.split(/\r?\n/).find(r => r.startsWith("005930"));
  assert.ok(line); const alphabetic = "0197V0" + line.slice(6);
  assert.equal(parseMasterText(alphabetic, "KOSPI").length, 0); assert.equal(parseMasterText(alphabetic, "KOSPI", { allowAlphanumeric: true })[0].code, "0197V0");
});
test("deployed full market coverage retains every official stock and its exact shard identity", async () => {
  assert.ok(directory.stocks.length > 2700); assert.ok(directory.stocks.some(s => /[A-Z]/.test(s.code))); assert.equal(snapshot.attempted, directory.stocks.length); assert.ok(snapshot.available > directory.stocks.length * .9);
  const flowEligible = Object.values(snapshot.records).filter(r => r.barsCount >= 65 && !r.risk?.suspended);
  assert.ok(flowEligible.filter(r => r.flows.foreign.periods[20].complete && r.flows.institution.periods[20].complete).length >= flowEligible.length * .85, "Real investor-flow coverage must pass before deployment");
  const buckets = new Map(); for (const stock of directory.stocks) { const file = chartShard(stock.code); if (!buckets.has(file)) buckets.set(file, []); buckets.get(file).push(stock); }
  let total = 0;
  for (const [file, stocks] of buckets) { const saved = JSON.parse(await readFile(new URL(`../public/chart-data/${file}`, import.meta.url), "utf8")); for (const stock of stocks) { const record = saved.records[stock.code]; if (record) { total++; assert.equal(record.code, stock.code); assert.equal(record.bars.at(-1)[0], snapshot.records[stock.code].asOf); assert.ok(record.bars.every(b => b[2] >= b[4] && b[3] <= b[4])); } else assert.ok(snapshot.failures.some(f => f.code === stock.code)); } }
  assert.equal(total, snapshot.available);
});
test("public provider bounds its URLs and gross buy/sell quantities stay separate from net observations", async () => {
  const calls = [], record = chartRecord(); const fetched = await fetchChartRecord("005930", async url => { calls.push(url); return Response.json(url.includes("periodType") ? payload(record) : []); }, chartNow);
  assert.equal(calls.length, 2); assert.ok(calls.every(u => u.startsWith("https://api.stock.naver.com/") || u.startsWith("https://m.stock.naver.com/"))); assert.ok(fetched.issues.length);
  assert.ok(calls.some(u => u.endsWith("trend?page=1&pageSize=60")));
  const gross = parseGrossFlows([{ stck_bsop_date: "20261229", frgn_shnu_vol: "1,000", frgn_seln_vol: "800", orgn_shnu_vol: "-", orgn_seln_vol: "300" }], "005930", chartNow);
  assert.equal(gross[0].foreignBuy, 1000); assert.equal(gross[0].foreignSell, 800); assert.equal(gross[0].institutionBuy, null);
});
test("before the daily cutoff the 60-row provider limit uses a second page to retain 60 completed flow sessions", async () => {
  const record = chartRecord(), calls = [], row = r => ({ itemCode: record.code, bizdate: r[0], foreignerPureBuyQuant: r[1], organPureBuyQuant: r[2] });
  const first = [{ ...row(record.flows.at(-1)), bizdate: "20261230" }, ...record.flows.slice(1).reverse().map(row)];
  const result = await fetchChartRecord(record.code, async url => { calls.push(url); return Response.json(url.includes("periodType") ? payload(record) : url.includes("page=2") ? [row(record.flows[0])] : first); }, Date.parse("2026-12-30T02:00:00Z"));
  assert.equal(result.flows.length, 60); assert.ok(calls.some(url => url.includes("page=2&pageSize=60"))); assert.equal(flowMetrics(alignedFlows(result), "foreign").periods[60].net, 6000);
});
test("chart API shares access control, serves the complete scan without upstream requests, and validates endpoints", async t => {
  t.mock.method(globalThis, "fetch", async () => { throw new Error("No outbound calls for chart index"); });
  assert.equal((await worker.fetch(request(), { APP_ACCESS_KEY: "chart-private" })).status, 401);
  const authenticated = new Request("https://charts.test/api/charts", { headers: { "x-app-key": "chart-private" } });
  const response = await worker.fetch(authenticated, { APP_ACCESS_KEY: "chart-private" }); assert.equal(response.status, 200); const data = await response.json(); assert.equal(data.directory.stocks.length, directory.stocks.length);
  for (const code of ["../secret", "https://evil.test", "999999"]) assert.equal((await handleCharts(request(`/stock?code=${encodeURIComponent(code)}`), {})).status, 400);
  assert.equal((await handleCharts(request("/unknown"), {})).status, 404);
  const gross = await (await handleCharts(request("/investors?code=005930"), {})).json(); assert.equal(gross.available, false); assert.equal(gross.ok, true);
});
test("detailed chart refreshes share in-flight requests, cache successes, retain partial data and sanitize errors", async () => {
  let calls = 0; const code = "006400", record = chartRecord(code), services = { now: () => chartNow, record: async () => record, fetchRecord: async () => { calls++; await new Promise(r => setTimeout(r, 10)); return { ...record, flows: [], fetchedAt: new Date(chartNow + 1000).toISOString() }; } };
  const responses = await Promise.all([1, 2].map(() => handleCharts(request("/refresh", { code }), {}, services).then(r => r.json())));
  assert.equal(calls, 1); assert.equal(responses[0].record.flows.length, 60); assert.ok(responses.every(r => r.ok));
  await handleCharts(request("/refresh", { code }), {}, services); assert.equal(calls, 1);
  const failed = await handleCharts(request("/refresh", { code: "000660" }), {}, { record: async () => null, fetchRecord: async () => { throw new Error("private source token"); } });
  assert.equal(failed.status, 502); assert.ok(!(await failed.text()).includes("private source"));
});
