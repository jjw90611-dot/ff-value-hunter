import { THEME_CATALOG, THEME_STOCKS } from "../src/theme-catalog.js";
import { stockKey } from "../public/theme-engine.js";

export const themeNow = Date.parse("2026-12-30T02:00:00Z");
export const themeDates = ["2026-12-29", "2026-12-28", "2026-12-24", "2026-12-23", "2026-12-22", "2026-12-21", "2026-12-18", "2026-12-17"];
export const lumberNow = Date.parse("2026-12-31T02:40:00Z");
// Frozen regression for a positive mean with seven declining constituents.
export function lumberFixture() {
  const values = [
    ["FBIN.K", "포츈 브랜즈 홈 앤 시큐리티", 45.11, -.2], ["TREX.K", "트렉스", 50.35, -1.45],
    ["LPX", "루이지애나-퍼시픽", 67.16, -2.11], ["WFG", "웨스트 프레이저 팀버", 59.4, -1.9],
    ["UFPI.O", "UFP 인더스트리", 71.13, -1.47], ["KOP", "코퍼스 홀딩스", 30.52, -1.13],
    ["JELD.K", "젤드-웬 홀딩", .55, -7.39], ["NWGL.O", "CL 워크샵 그룹 ADR", 2.74, 59.3],
  ];
  const us = values.map(([code, name]) => ({ market: "US", code, ticker: code.split(".")[0], name }));
  const theme = { ...THEME_CATALOG.themes.find(t => t.id === "judal-us-20988"), us, kr: [] };
  const records = Object.fromEntries(us.map((stock, i) => [stockKey(stock), { market: "US", code: stock.code, fetchedAt: new Date(lumberNow).toISOString(), history: [{ date: "2026-12-30", close: values[i][2], changePct: values[i][3] }] }]));
  return { ok: true, catalog: { ...THEME_CATALOG, themes: [theme], sourceSummary: { US: 1, KR: 0, stocks: 8, memberships: 8 } }, snapshot: { generatedAt: new Date(lumberNow).toISOString(), records, failures: [] } };
}
export function themeRecord(stock, change = 1) {
  const history = themeDates.map((date, i) => ({ date, close: (stock.market === "US" ? 100 : 10000) - i, changePct: change }));
  return { market: stock.market, code: stock.code, currency: stock.market === "US" ? "USD" : "KRW", source: "NAVER", fetchedAt: new Date(themeNow).toISOString(), history, latest: { ...history[0], intraday: false } };
}
export function themeFixture() {
  const ids = new Set(["judal-kr-39", "judal-kr-214", "judal-kr-68", "judal-us-1028", "judal-us-20845", "judal-us-1529", "judal-us-1031", "judal-us-20831"]);
  const catalog = { ...THEME_CATALOG, themes: THEME_CATALOG.themes.filter(t => !t.source || ids.has(t.id)) };
  const stocks = [...new Map(catalog.themes.flatMap(t => [...t.us, ...t.kr]).map(s => [stockKey(s), s])).values()];
  catalog.sourceSummary = { ...catalog.sourceSummary, KR: catalog.themes.filter(t => t.source?.market === "KR").length, US: catalog.themes.filter(t => t.source?.market === "US").length };
  const quantum = new Set(THEME_CATALOG.themes.find(t => t.id === "quantum").us.map(stockKey));
  const cyber = new Set(THEME_CATALOG.themes.find(t => t.id === "cybersecurity").us.map(stockKey));
  const records = Object.fromEntries(stocks.map(stock => [stockKey(stock), themeRecord(stock, stock.market === "KR" ? .5 : quantum.has(stockKey(stock)) ? 8 : cyber.has(stockKey(stock)) ? 3 : -1)]));
  return { ok: true, catalog, snapshot: { version: 1, generatedAt: new Date(themeNow).toISOString(), records, failures: [] } };
}
