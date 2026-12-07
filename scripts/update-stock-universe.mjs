import { writeFile, rename, mkdir } from "node:fs/promises";
import { createHash } from "node:crypto";
import { fetchMasterMarket } from "../src/stock-master.js";

// Download real official KIS masters at build time, outside the Worker's egress.
// Commit the result so a blocked CDN or unavailable KRX key cannot empty the site.
const markets = await Promise.all(["kospi", "kosdaq"].map(async market => {
  let source;
  const rows = await fetchMasterMarket(market, async (url, options) => {
    const response = await fetch(url, options);
    if (response.ok) source = {
      url, downloadedAt: new Date().toISOString(), lastModified: response.headers.get("last-modified"),
      sha256: createHash("sha256").update(Buffer.from(await response.clone().arrayBuffer())).digest("hex"),
    };
    return response;
  });
  const stocks = rows.filter(row => /^\d{6}$/.test(row.code) && row.name && !row.name.includes("\ufffd")
    && !["EF", "EN", "EW", "SW", "BC"].includes(row.securityGroup)
    && !["Y", "1", "2", "3"].includes(String(row.flags?.etp || "").trim()))
    .map(row => ({ code: row.code, name: row.name, market: row.market, marketCap: row.marketCap > 0 ? row.marketCap * 1e8 : null,
      fundamentals: { period: row.refYm, revenue: row.revenue, operatingIncome: row.operatingIncome, netIncome: row.netIncome, roe: row.roe },
      risk: { suspended: row.risk?.suspended === "Y", liquidation: row.risk?.liquidation === "Y", managed: row.risk?.managed === "Y", spac: ["Y", "1"].includes(row.flags?.spac), preferred: Boolean(row.risk?.preferred && row.risk.preferred !== "0") },
    }));
  if (stocks.length < (market === "kospi" ? 500 : 1000)) throw new Error(`${market}: 전체 목록으로 보기 어려운 응답(${stocks.length}종목). 기존 파일을 보존합니다.`);
  if (new Set(stocks.map(row => row.code)).size !== stocks.length) throw new Error(`${market}: 중복 코드가 있습니다.`);
  return { market: market.toUpperCase(), stocks, source: { ...source, count: stocks.length } };
}));
const stocks = markets.flatMap(item => item.stocks).sort((a, b) => a.code.localeCompare(b.code));
if (new Set(stocks.map(row => row.code)).size !== stocks.length) throw new Error("시장 간 중복 코드가 있습니다.");
const snapshot = { version: 1, generatedAt: new Date().toISOString(), sources: Object.fromEntries(markets.map(item => [item.market, item.source])), stocks };
const target = new URL("../src/data/stock-universe.json", import.meta.url), temporary = new URL("../src/data/stock-universe.json.tmp", import.meta.url);
await mkdir(new URL("../src/data/", import.meta.url), { recursive: true });
await writeFile(temporary, JSON.stringify(snapshot, null, 2) + "\n", "utf8");
await rename(temporary, target);
for (const item of markets) console.log(`${item.market}: ${item.stocks.length}종목 · 원본 갱신 ${item.source.lastModified}`);
console.log(`전체 ${stocks.length}종목을 ${target.pathname}에 저장했습니다.`);
