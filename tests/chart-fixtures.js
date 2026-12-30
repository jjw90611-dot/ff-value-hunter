import directory from "../src/data/chart-universe.json" with { type: "json" };
import { analyzeChart } from "../public/chart-engine.js";

export const chartNow = Date.parse("2026-12-30T12:00:00Z");
export function chartRecord(code = "005930", sign = 1) {
  const dates = []; for (let day = Date.parse("2026-12-29"); dates.length < 110; day -= 86400000) { const d = new Date(day); if (d.getUTCDay() && d.getUTCDay() !== 6) dates.unshift(d.toISOString().slice(0, 10).replaceAll("-", "")); }
  const bars = dates.map((date, i) => { const close = +(100 + Math.sin(i * Math.PI / 4) * 3 + (i >= 99 ? 2 : 0)).toFixed(2); return [date, close - .3, close + 1, close - 1, close, 1000]; });
  bars.at(-1)[1] = 103; bars.at(-1)[2] = 105.5; bars.at(-1)[3] = 102; bars.at(-1)[4] = 105; bars.at(-1)[5] = 1600;
  const flows = dates.slice(-60).map(date => [date, sign * 100, sign * 50]);
  return { code, fetchedAt: new Date(chartNow).toISOString(), flowFetchedAt: new Date(chartNow).toISOString(), source: "TEST FIXTURE", bars, flows, issues: [] };
}
export function chartFixture() {
  const stocks = [...new Map([directory.stocks.find(s => s.code === "005930"), ...directory.stocks.filter(s => s.market === "KOSPI").slice(0, 30), ...directory.stocks.filter(s => s.market === "KOSDAQ").slice(0, 30), directory.stocks.find(s => /[A-Z]/.test(s.code))].map(s => [s.code, { ...s, risk: {} }])).values()];
  const records = {}, details = {};
  stocks.forEach((stock, i) => { if (i === stocks.length - 1) return; const record = chartRecord(stock.code, i % 4 === 0 ? -1 : 1), analysis = analyzeChart(record, stock, chartNow); records[stock.code] = analysis; details[stock.code] = { ok: true, stock, record, analysis, grossFlowAvailable: true }; });
  return { index: { ok: true, grossFlowAvailable: true, directory: { version: 1, stocks }, snapshot: { version: 1, generatedAt: new Date(chartNow).toISOString(), requested: stocks.length, attempted: stocks.length, available: Object.keys(records).length, records, failures: [{ code: stocks.at(-1).code, message: "fixture unavailable" }] } }, details };
}
