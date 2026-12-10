import { readFile, writeFile, rename } from "node:fs/promises";
import { fetchPublicQuote } from "../src/public-quotes.js";
import { usableMarketQuote, validPrice, validRange, mergeMarketRecord } from "../public/market-data.js";

const directory = new URL("../src/data/", import.meta.url), target = new URL("market-quotes.json", directory);
const universe = JSON.parse(await readFile(new URL("stock-universe.json", directory), "utf8"));
let previous = { records: {} };
try { previous = JSON.parse(await readFile(target, "utf8")); } catch { /* First collection. */ }
const records = {}, failures = [], started = Date.now();
let next = 0, done = 0;
async function worker() {
  while (next < universe.stocks.length) {
    const stock = universe.stocks[next++];
    try {
      const record = await fetchPublicQuote(stock.code);
      records[stock.code] = mergeMarketRecord(usableMarketQuote(previous.records[stock.code]) ? previous.records[stock.code] : {}, record);
    } catch (error) {
      failures.push({ code: stock.code, error: error.message });
      if (usableMarketQuote(previous.records[stock.code])) records[stock.code] = previous.records[stock.code];
    }
    done++;
    if (done % 100 === 0 || done === universe.stocks.length) console.log(`${done}/${universe.stocks.length} (${Math.floor(done / universe.stocks.length * 100)}%) · quotes ${Object.keys(records).length} · failures ${failures.length}`);
    await new Promise(resolve => setTimeout(resolve, 700));
  }
}
await Promise.all(Array.from({ length: 4 }, worker));
const available = Object.values(records).filter(r => validPrice(r) && validRange(r)).length;
if (available < universe.stocks.length * .95 || failures.length > universe.stocks.length * .05) throw new Error("시세 자료 범위 부족: 기존 자료를 유지합니다.");
const result = { version: 1, generatedAt: new Date().toISOString(), source: "NAVER 공개 현재가·52주 범위·완료 거래일 외국인 수급", requested: universe.stocks.length, available, failures, records };
const temporary = new URL("market-quotes.json.tmp", directory);
await writeFile(temporary, JSON.stringify(result) + "\n", "utf8"); await rename(temporary, target);
console.log(`Saved ${available} complete quotes in ${Math.round((Date.now() - started) / 1000)} seconds.`);
