import { writeFile } from "node:fs/promises";
import { THEME_STOCKS } from "../src/theme-catalog.js";

const stocks = THEME_STOCKS.filter(s => s.market === "US"), identifiers = {}, failures = [];
let next = 0;
await Promise.all(Array.from({ length: 3 }, async () => {
  while (next < stocks.length) {
    const stock = stocks[next++];
    try {
      const response = await fetch(`https://ac.stock.naver.com/ac?q=${encodeURIComponent(stock.ticker)}&target=stock`, { signal: AbortSignal.timeout(12000) });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json();
      const match = data.items?.find(item => item.code === stock.ticker && item.nationCode === "USA" && item.category === "stock" && item.reutersCode);
      if (!match) throw new Error("미국 상장 종목의 정확한 티커 검색 결과 없음");
      identifiers[stock.ticker] = { code: match.reutersCode, name: match.name, exchange: match.typeCode };
    } catch (error) { failures.push({ ticker: stock.ticker, message: error.message }); }
    await new Promise(resolve => setTimeout(resolve, 250));
  }
}));
console.log(JSON.stringify({ available: Object.keys(identifiers).length, requested: stocks.length, failures, corrections: stocks.flatMap(s => identifiers[s.ticker] && identifiers[s.ticker].code !== s.code ? [{ ticker: s.ticker, code: identifiers[s.ticker].code }] : []) }));
if (failures.length) throw new Error("종목 식별자 확인 필요 · 목록은 교체하지 않습니다.");
await writeFile(new URL("../src/data/theme-us-identifiers.json", import.meta.url), JSON.stringify(identifiers, null, 2) + "\n", "utf8");
