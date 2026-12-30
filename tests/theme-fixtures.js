import { THEME_CATALOG, THEME_STOCKS } from "../src/theme-catalog.js";
import { stockKey } from "../public/theme-engine.js";

export const themeNow = Date.parse("2026-12-30T02:00:00Z");
export const themeDates = ["2026-12-29", "2026-12-28", "2026-12-24", "2026-12-23", "2026-12-22", "2026-12-21", "2026-12-18", "2026-12-17"];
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
