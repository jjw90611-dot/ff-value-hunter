import { readFile, writeFile, rename, mkdir } from "node:fs/promises";
import { fetchPublicFinancials } from "../src/public-financials.js";

const directory = new URL("../src/data/", import.meta.url), target = new URL("market-financials.json", directory);
const universe = JSON.parse(await readFile(new URL("stock-universe.json", directory), "utf8"));
let previous = { records: {} };
try { previous = JSON.parse(await readFile(target, "utf8")); } catch { /* First collection. */ }
const records = {}, failures = [], missing = [], started = Date.now();
const stocks = universe.stocks.filter(s => !s.risk?.preferred && !s.risk?.spac);
let next = 0, done = 0;
async function worker() {
  while (next < stocks.length) {
    const stock = stocks[next++];
    let reused = false;
    try {
      const recent = previous.records[stock.code];
      // Interrupted collections can resume without downloading successful items again.
      reused = Boolean(recent?.schemaVersion === 3 && Date.now() - Date.parse(recent.financialAt) < 3600000);
      const result = reused ? recent : await fetchPublicFinancials(stock.code);
      if (result) records[stock.code] = result; else missing.push(stock.code);
    } catch (error) {
      failures.push({ code: stock.code, error: error.message });
      if (previous.records[stock.code]) records[stock.code] = previous.records[stock.code];
    }
    done++;
    if (done % 100 === 0 || done === stocks.length) console.log(`${done}/${stocks.length} (${Math.floor(done / stocks.length * 100)}%) · financials ${Object.keys(records).length} · absent ${missing.length} · failed ${failures.length}`);
    // Each company needs a quarter and annual request. Keep aggregate load bounded.
    if (!reused) await new Promise(resolve => setTimeout(resolve, 700));
  }
}
await Promise.all(Array.from({ length: 4 }, worker));
if (failures.length > stocks.length * .1 || Object.keys(records).length < stocks.length * .75) throw new Error("재무 수집 범위 부족: 기존 배포 자료를 유지합니다.");
const annualAvailable = Object.values(records).filter(r => r.annual).length;
if (annualAvailable < stocks.length * .7) throw new Error("연간 재무 수집 범위 부족: 기존 배포 자료를 유지합니다.");
const annualHistoryAvailable = Object.values(records).filter(r => r.annualHistory?.length >= 2).length;
if (annualHistoryAvailable < stocks.length * .6) throw new Error("연간 성장 비교자료 수집 범위 부족: 기존 배포 자료를 유지합니다.");
const result = { version: 3, generatedAt: new Date().toISOString(), source: "NAVER 증권 공개 연간·분기 재무 · 확정 실적만, 예상치 제외", universeTotal: universe.stocks.length, requested: stocks.length, available: Object.keys(records).length, annualAvailable, annualHistoryAvailable, missing, failures, records };
await mkdir(directory, { recursive: true });
const temporary = new URL("market-financials.json.tmp", directory);
await writeFile(temporary, JSON.stringify(result) + "\n", "utf8"); await rename(temporary, target);
console.log(`Saved ${result.available} financial records in ${Math.round((Date.now() - started) / 1000)} seconds.`);
