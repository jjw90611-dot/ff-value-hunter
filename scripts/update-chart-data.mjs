import { mkdir, readFile, writeFile, rename } from "node:fs/promises";
import { fetchMasterMarket } from "../src/stock-master.js";
import { fetchChartRecord, refreshChartFlows } from "../src/chart-provider.js";
import { analyzeChart, chartCode, chartShard, mergeChartRecord } from "../public/chart-engine.js";

const cache = new URL("../node_modules/.cache/chart-records/", import.meta.url), assets = new URL("../public/chart-data/", import.meta.url), data = new URL("../src/data/", import.meta.url);
await mkdir(cache, { recursive: true }); await mkdir(assets, { recursive: true });
const markets = await Promise.all(["kospi", "kosdaq"].map(async market => {
  const stocks = (await fetchMasterMarket(market, fetch, { allowAlphanumeric: true })).filter(s => chartCode(s.code) && s.name && !s.name.includes("\ufffd") && !["EF", "EN", "EW", "SW", "BC"].includes(s.securityGroup) && !["Y", "1", "2", "3"].includes(String(s.flags?.etp || "").trim())).map(s => ({ code: s.code, name: s.name, market: s.market,
    risk: { suspended: s.risk?.suspended === "Y", liquidation: s.risk?.liquidation === "Y", managed: s.risk?.managed === "Y", spac: ["Y", "1"].includes(s.flags?.spac), preferred: Boolean(s.risk?.preferred && s.risk.preferred !== "0") } }));
  if (stocks.length < (market === "kospi" ? 500 : 1000)) throw new Error(`${market}: incomplete official directory`);
  console.log(`${market}: ${stocks.length} official stocks`); return stocks;
}));
const stocks = markets.flat().sort((a, b) => a.code.localeCompare(b.code));
if (new Set(stocks.map(s => s.code)).size !== stocks.length) throw new Error("Duplicate official codes");
const records = {}, summaries = {}, failures = []; let next = 0, done = 0, fresh = 0;
const previousShards = new Map();
async function previousAsset(code) {
  const file = chartShard(code);
  if (!previousShards.has(file)) previousShards.set(file, readFile(new URL(file, assets), "utf8").then(JSON.parse).catch(() => null));
  return (await previousShards.get(file))?.records?.[code];
}
const force = process.argv.includes("--fresh"), repairFlows = process.argv.includes("--repair-flows");
await Promise.all(Array.from({ length: repairFlows ? 6 : 4 }, async () => {
  while (next < stocks.length) {
    const stock = stocks[next++], path = new URL(`${stock.code}.json`, cache); let previous;
    try { previous = JSON.parse(await readFile(path, "utf8")); } catch { previous = await previousAsset(stock.code); }
    const reuse = !force && !repairFlows && previous?.flows?.length >= 20 && Date.now() - Date.parse(previous.fetchedAt) < 3600000;
    try {
      const record = reuse ? previous : repairFlows && previous?.bars?.length ? await refreshChartFlows(previous) : mergeChartRecord(previous, await fetchChartRecord(stock.code));
      records[stock.code] = record; await writeFile(path, JSON.stringify(record)); fresh++;
    } catch (error) { failures.push({ code: stock.code, message: error.message }); if (previous) records[stock.code] = previous; }
    if (records[stock.code]) {
      const summary = analyzeChart(records[stock.code], stock);
      for (const setup of Object.values(summary.setups)) if (setup) delete setup.conditions;
      summaries[stock.code] = summary;
    }
    done++; if (done % 200 === 0 || done === stocks.length) console.log(`${done}/${stocks.length} attempted · ${Object.keys(records).length} with bars · ${failures.length} held`);
    if (!reuse) await new Promise(r => setTimeout(r, 350));
  }
}));
if (fresh < stocks.length * .9) throw new Error("Chart coverage below 90%; existing deployed data preserved");
const flowEligible = Object.values(summaries).filter(r => r.barsCount >= 65 && !r.risk?.suspended), flow20Available = flowEligible.filter(r => r.flows.foreign.periods[20].complete && r.flows.institution.periods[20].complete).length;
if (flow20Available < flowEligible.length * .85) throw new Error("Investor-flow coverage below 85%; existing deployed data preserved");
const generatedAt = new Date().toISOString(), buckets = new Map();
async function replaceFile(temporary, target) {
  for (let attempt = 0; ; attempt++) {
    try { await rename(temporary, target); return; }
    catch (error) { if (attempt >= 20 || !["EPERM", "EACCES", "EBUSY"].includes(error.code)) throw error; await new Promise(r => setTimeout(r, 250)); }
  }
}
for (const [code, record] of Object.entries(records)) { const key = chartShard(code); if (!buckets.has(key)) buckets.set(key, {}); buckets.get(key)[code] = record; }
for (const [file, items] of buckets) { const target = new URL(file, assets), temporary = new URL(`${file}.tmp`, assets); await writeFile(temporary, JSON.stringify({ version: 1, generatedAt, records: items }) + "\n"); await replaceFile(temporary, target); }
async function save(name, value) { const target = new URL(name, data), temp = new URL(`${name}.tmp`, data); await writeFile(temp, JSON.stringify(value) + "\n"); await replaceFile(temp, target); }
await save("chart-universe.json", { version: 1, generatedAt, source: "KIS 공식 KOSPI·KOSDAQ 종목 마스터(영문 혼합 신규 코드 포함, ETF·ETN 제외)", stocks });
await save("chart-summary.json", { version: 1, generatedAt, requested: stocks.length, attempted: done, available: Object.keys(records).length, fresh, flow20Available, failures, records: summaries });
console.log(JSON.stringify({ generatedAt, total: stocks.length, available: Object.keys(records).length, eligible: Object.values(summaries).filter(r => r.safe).length, boxes: Object.values(summaries).filter(r => r.setups[12]).length, upward: Object.values(summaries).filter(r => r.setups[12]?.upward).length, failures }));
