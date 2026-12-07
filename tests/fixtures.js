// Synthetic fixtures are used ONLY by automated tests, never by the website or API fallback.
import { analyzeSnapshot } from "../public/radar-engine.js";
export function bars(count = 150, { start = "2025-01-01", growth = 0.001, base = 10000, volume = 100000 } = {}) {
  const rows = []; let date = new Date(`${start}T00:00:00Z`), price = base;
  while (rows.length < count) {
    if (![0, 6].includes(date.getUTCDay())) {
      price *= 1 + growth;
      const open = price * .998, close = price;
      rows.push({ date: date.toISOString().slice(0, 10).replaceAll("-", ""), open, close, high: price * 1.01, low: price * .99, volume, value: volume * price });
    }
    date.setUTCDate(date.getUTCDate() + 1);
  }
  return rows;
}
export function investors(rows, quantity = 500) {
  return rows.slice(-30).map(row => ({ stck_bsop_date: row.date, frgn_ntby_qty: String(quantity), orgn_ntby_qty: String(quantity / 2), prsn_ntby_qty: String(-quantity * 1.5) }));
}
export function snapshot(code = "005930", name = "테스트 기업") {
  const rows = bars();
  rows.at(-1).volume *= 2; rows.at(-1).value *= 2;
  return analyzeSnapshot({ code, name, bars: rows, investors: investors(rows), quote: { stck_prpr: "12000", prdy_ctrt: "2.5", hts_kor_isnm: name }, now: new Date("2026-12-07T00:00:00Z") });
}
export const mapping = [{ code: "005930", name: "테스트 삼성", theme: "AI 반도체" }, { code: "000660", name: "테스트 하이닉스", theme: "AI 반도체" }];
