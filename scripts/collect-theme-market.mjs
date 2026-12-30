import { mkdir, writeFile } from "node:fs/promises";
const stocks = {}, cache = new URL("../node_modules/.cache/judal/", import.meta.url);
await mkdir(cache, { recursive: true });
await Promise.all(["NASDAQ", "NYSE", "AMEX"].map(async exchange => {
  let total = Infinity, done = 0;
  for (let page = 1; done < total; page++) {
    const url = `https://api.stock.naver.com/stock/exchange/${exchange}/marketValue?page=${page}&pageSize=100`;
    const response = await fetch(url, { signal: AbortSignal.timeout(20000) });
    if (!response.ok) throw new Error(`${exchange} HTTP ${response.status}`);
    const data = await response.json();
    if (!data.stocks?.length) throw new Error(`${exchange} empty page ${page}`);
    total = data.totalCount;
    for (const stock of data.stocks) if (stock.symbolCode && stock.reutersCode) stocks[stock.symbolCode] = { ...stock, collectedAt: new Date().toISOString() };
    done += data.stocks.length;
    await new Promise(r => setTimeout(r, 250));
  }
  console.log(`${exchange}: ${total} identifiers and regular-session observations`);
}));
await writeFile(new URL("naver-market.json", cache), JSON.stringify(stocks));
console.log(`US public exchange catalogue: ${Object.keys(stocks).length}`);
