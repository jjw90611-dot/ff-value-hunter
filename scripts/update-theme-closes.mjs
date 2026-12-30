import { readFile, writeFile, rename } from "node:fs/promises";
import { THEME_STOCKS, THEME_CATALOG } from "../src/theme-catalog.js";
import { fetchThemeQuote, parseThemeHistory } from "../src/theme-quotes.js";
import { stockKey, mergeThemeRecords, buildThemeView } from "../public/theme-engine.js";

const target = new URL("../src/data/theme-closes.json", import.meta.url);
let previous = { records: {} };
try { previous = JSON.parse(await readFile(target, "utf8")); } catch { /* Initial collection. */ }
let records = {}, next = 0, done = 0;
let market = {};
try { market = JSON.parse(await readFile(new URL("../node_modules/.cache/judal/naver-market.json", import.meta.url), "utf8")); } catch { /* Per-stock fallback. */ }
for (const stock of THEME_STOCKS.filter(s => s.market === "US")) {
  const raw = market[stock.ticker];
  if (raw?.reutersCode === stock.code && raw.marketStatus === "CLOSE" && Date.now() - Date.parse(raw.collectedAt) < 3600000) {
    try { records[stockKey(stock)] = { ...parseThemeHistory([raw], stock), identityVerified: true }; } catch { /* Keep per-stock fallback. */ }
  }
}
const requested = THEME_STOCKS.filter(s => !records[stockKey(s)]);
const failures = [], identityErrors = [];
await Promise.all(Array.from({ length: 6 }, async () => {
  while (next < requested.length) {
    const stock = requested[next++], key = stockKey(stock);
    try {
      if (stock.market === "KR" && stock.name === stock.code) throw new Error("한국 전체 목록에서 종목명 확인 필요");
      if (!previous.records[key]?.identityVerified) {
        const root = stock.market === "US" ? "https://api.stock.naver.com/stock/" : "https://m.stock.naver.com/api/stock/";
        const response = await fetch(`${root}${stock.code}/basic`, { signal: AbortSignal.timeout(12000) });
        if (!response.ok) throw new Error(`종목 식별 확인 HTTP ${response.status}`);
        const identity = await response.json();
        if ((identity.reutersCode || identity.itemCode) !== stock.code) throw new Error("종목 식별 불일치");
      }
      const record = await fetchThemeQuote(stock);
      records[key] = { ...record, identityVerified: true };
    } catch (error) {
      failures.push({ code: key, message: error.message });
      if (/종목|식별/.test(error.message)) identityErrors.push(key);
      if (previous.records[key]) records[key] = previous.records[key];
    }
    done++;
    if (done % 200 === 0 || done === requested.length) console.log(`${done}/${requested.length} daily histories · confirmed ${Object.keys(records).length} · held ${failures.length}`);
    await new Promise(resolve => setTimeout(resolve, 300));
  }
}));
if (identityErrors.length) console.log(`Identity check needed: ${identityErrors.join(", ")}`);
const fresh = Object.values(records).filter(r => Date.now() - Date.parse(r.fetchedAt) < 3600000);
for (const market of ["US", "KR"]) if (fresh.filter(r => r.market === market).length < THEME_STOCKS.filter(s => s.market === market).length * .85) throw new Error(`${market}: 수집 범위 부족 · 기존 배포 자료 보존`);
records = mergeThemeRecords(previous.records, Object.values(records));
const data = { version: 1, generatedAt: new Date().toISOString(), requested: THEME_STOCKS.length, available: Object.keys(records).length, source: "NAVER 공개 정규장 일별 시세", records, failures };
const temporary = new URL("../src/data/theme-closes.json.tmp", import.meta.url);
await writeFile(temporary, JSON.stringify(data) + "\n", "utf8"); await rename(temporary, target);
const view = buildThemeView(THEME_CATALOG, records);
console.log(JSON.stringify({ themes: view.themes.length, stocks: THEME_STOCKS.length, sessions: view.sessions, risingThemes: view.themes.filter(t => t.US.reliable && t.US.mean > 0).length, watchThemes: view.signals.map(t => t.name), failures }));
