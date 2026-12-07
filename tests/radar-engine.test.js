import test from "node:test";
import assert from "node:assert/strict";
import { seoulDate, normalizeBars, indicators, normalizeFlows, analyzeSnapshot, scoreUniverse, rankThemes, parseThemeCsv, csvText, backtest } from "../public/radar-engine.js";
import { bars, investors, snapshot, mapping } from "./fixtures.js";

test("Korean date boundary excludes current candles, even after market close", () => {
  assert.equal(seoulDate(new Date("2026-12-06T15:01:00Z")), "20261207");
  const rows = bars(4, { start: "2026-12-04" });
  assert.deepEqual(normalizeBars(rows, "20261208").map(b => b.date), ["20261204", "20261207"]);
});
test("invalid, duplicate, future and malformed candles are excluded; missing money remains null", () => {
  const row = bars(1)[0];
  const result = normalizeBars([row, row, { ...row, date: "20250230" }, { ...row, date: "20250102", high: 1 }, { ...row, date: "20250103", value: "", volume: "0" }]);
  assert.equal(result.length, 2); assert.equal(result[1].value, null); assert.equal(result[1].volume, 0);
});
test("RSI handles rising, falling and flat prices and indicators respect warmup", () => {
  const rising = indicators(bars(70));
  assert.equal(rising[13].rsi, null); assert.equal(rising[14].rsi, 100);
  assert.equal(rising[18].ma20, null); assert.notEqual(rising[19].ma20, null);
  assert.equal(rising[32].signal, null); assert.notEqual(rising[33].signal, null);
  assert.equal(indicators(bars(70, { growth: -.001 })).at(-1).rsi, 0);
  assert.equal(indicators(bars(70, { growth: 0 })).at(-1).rsi, 50);
});
test("flow totals use exact candle dates; missing values are never zero", () => {
  const rows = bars(40), flow = normalizeFlows(investors(rows, 10), rows);
  assert.equal(flow.foreign5, 50); assert.equal(flow.institution20, 100); assert.equal(flow.complete, true);
  const data = investors(rows, 10); data.at(-1).frgn_ntby_qty = "";
  const missing = normalizeFlows(data, rows);
  assert.equal(missing.foreign5, null); assert.equal(missing.foreign20, null); assert.equal(missing.institution5, 25); assert.equal(missing.complete, false);
  const stale = normalizeFlows(investors(rows).slice(0, -1), rows);
  assert.equal(stale.foreign1, null);
});
test("future and intraday investor rows cannot change a completed-date score", () => {
  const rows = bars(80), base = investors(rows);
  const a = normalizeFlows(base, rows);
  const b = normalizeFlows([...base, { stck_bsop_date: "20261207", frgn_ntby_qty: "999999999" }], rows);
  assert.deepEqual(a, b);
});
test("missing actual traded value blocks trading and full score", () => {
  const rows = bars(100); rows.at(-1).value = null;
  const s = analyzeSnapshot({ code: "005930", bars: rows, investors: investors(rows) });
  assert.equal(s.value, null); assert.equal(s.parts.trading, null); assert.equal(s.score, null);
  assert.ok(s.issues.length);
});
test("score remains bounded, missing theme is partial, dates are not mixed", () => {
  const a = snapshot(), b = snapshot("000660"), unknown = snapshot("123456");
  const result = scoreUniverse([a, b, unknown], mapping);
  assert.equal(result.themes[0].count, 2);
  assert.ok(result.stocks.find(s => s.code === "005930").score >= 0);
  assert.ok(result.stocks.find(s => s.code === "005930").score <= 100);
  const unclassified = result.stocks.find(s => s.code === "123456");
  assert.equal(unclassified.score, null); assert.equal(unclassified.availablePoints, 80);
  assert.equal(scoreUniverse([{ ...a, asOf: "20241201" }, b], mapping).stocks.find(s => s.code === a.code).stale, true);
});
test("theme duplicate mapping does not double count stocks; partial coverage is reported", () => {
  const ranks = rankThemes([snapshot(), snapshot("000660")], [...mapping, mapping[0], { code: "123456", theme: "AI 반도체" }]);
  assert.equal(ranks[0].count, 2); assert.equal(ranks[0].total, 3);
  assert.equal(rankThemes([snapshot()], mapping)[0].score, null);
});
test("null flow cannot become a complete score and risk is capped", () => {
  const s = snapshot(); s.parts.flow = null; s.flow.complete = false;
  const result = scoreUniverse([s, snapshot("000660")], mapping);
  assert.ok(result.stocks.every(s => s.score === null));
});
test("CSV validates headers and codes, supports quoted commas and deduplicates mapping", () => {
  const csv = '\uFEFFcode,name,theme\r\n005930,"테스트, 기업",AI\r\n005930,"테스트, 기업",AI\r\n005930,기업,HBM\r\n';
  assert.equal(parseThemeCsv(csv).length, 2);
  assert.equal(parseThemeCsv(csv)[0].code, "005930");
  assert.throws(() => parseThemeCsv("code,name,theme\n5930,기업,AI"));
  assert.throws(() => parseThemeCsv('code,name,theme\n005930,"기업,AI'));
  assert.throws(() => parseThemeCsv("code,name,theme"));
});
test("CSV exports defend against spreadsheet formulas", () => {
  const text = csvText(["a", "b"], [["=WEBSERVICE(1)", "@command"], [-1, 0]]);
  assert.ok(text.includes("'=WEBSERVICE")); assert.ok(text.includes("'@command")); assert.ok(text.includes('"-1","0"'));
});
test("backtest enters on the NEXT open and charges both directions", () => {
  const rows = bars(100, { growth: .003 });
  rows[60].volume *= 10; rows[60].value *= 10;
  const r = backtest(rows, { minVolumeRatio: 2, cost: .01, maxHold: 3 });
  assert.equal(r.trades[0].entryDate, rows[61].date);
  assert.equal(r.trades[0].entry, rows[61].open);
  assert.equal(r.trades[0].exitDate, rows[64].date);
  const expected = (rows[64].open / rows[61].open * .995 / 1.005 - 1) * 100;
  assert.ok(Math.abs(r.trades[0].returnPct - expected) < .01);
  assert.ok(r.mdd <= 0);
});
test("backtest has no lookahead and does not count future signals", () => {
  const rows = bars(140, { growth: .002 }); rows[65].volume *= 10;
  const later = structuredClone(rows); for (let i = 110; i < later.length; i++) { for (const k of ["open", "high", "low", "close"]) later[i][k] *= 2; }
  const a = backtest(rows), b = backtest(later);
  assert.deepEqual(a.equity.filter(r => r.date < rows[110].date), b.equity.filter(r => r.date < rows[110].date));
});
test("backtest does not fill a zero-volume session, validates options, and reports no trades", () => {
  const rows = bars(100); rows[65].volume *= 10; rows[66].volume = 0;
  assert.ok(!backtest(rows).trades.some(t => t.entryDate === rows[66].date));
  const suspendedStart = bars(100); suspendedStart[61].volume = 0;
  assert.throws(() => backtest(suspendedStart), /시작일 거래량/);
  assert.equal(backtest(bars(100), { minVolumeRatio: 10 }).trades.length, 0);
  assert.throws(() => backtest(rows, { cost: -1 }));
  assert.throws(() => backtest(bars(50)));
});
