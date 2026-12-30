import { readFile, writeFile } from "node:fs/promises";

const source = JSON.parse(await readFile(new URL("../src/data/judal-themes.json", import.meta.url), "utf8"));
const market = JSON.parse(await readFile(new URL("../node_modules/.cache/judal/naver-market.json", import.meta.url), "utf8"));
const target = new URL("../src/data/theme-us-identifiers.json", import.meta.url);
const identifiers = JSON.parse(await readFile(target, "utf8")), failures = [];
const stocks = Object.values(source.stocks).filter(s => s.market === "US");
for (const stock of stocks) {
  const listed = market[stock.ticker];
  if (listed) identifiers[stock.ticker] = { code: listed.reutersCode, name: listed.stockName, exchange: listed.stockExchangeType.name };
}
const missing = stocks.filter(s => !identifiers[s.ticker]);
let next = 0;
await Promise.all(Array.from({ length: 3 }, async () => {
  while (next < missing.length) {
    const stock = missing[next++];
    try {
      const response = await fetch(`https://ac.stock.naver.com/ac?q=${encodeURIComponent(stock.ticker)}&target=stock`, { signal: AbortSignal.timeout(12000) });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json();
      const match = data.items?.find(item => item.code === stock.ticker && item.nationCode === "USA" && ["stock", "etf"].includes(item.category) && item.reutersCode);
      if (!match) throw new Error("미국 상장 종목의 정확한 티커 검색 결과 없음");
      identifiers[stock.ticker] = { code: match.reutersCode, name: match.name, exchange: match.typeCode };
    } catch (error) { failures.push({ ticker: stock.ticker, message: error.message }); }
    if (next % 100 === 0) console.log(`Additional identity lookups: ${next}/${missing.length}`);
    await new Promise(resolve => setTimeout(resolve, 250));
  }
}));
console.log(JSON.stringify({ available: stocks.filter(s => identifiers[s.ticker]).length, requested: stocks.length, failures }));
// Unsupported or delisted tickers remain in the directory with an explicit status.
await writeFile(target, JSON.stringify(identifiers) + "\n", "utf8");
await writeFile(new URL("../src/data/theme-unresolved-symbols.json", import.meta.url), JSON.stringify({ checkedAt: new Date().toISOString(), failures }) + "\n");
