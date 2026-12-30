import { readFile, writeFile, rename } from "node:fs/promises";
import { MARKET_INDICATORS, collectMarketIndicators } from "../src/market-indicators-provider.js";

const target = new URL("../src/data/market-indicators.json", import.meta.url);
let previous = {}; try { previous = JSON.parse(await readFile(target, "utf8")).records || {}; } catch { /* First collection. */ }
const data = await collectMarketIndicators(previous);
const available = Object.keys(data.records).length, fresh = MARKET_INDICATORS.length - data.failures.length;
console.log(JSON.stringify({ available, fresh, total: MARKET_INDICATORS.length, failures: data.failures }));
if (available !== MARKET_INDICATORS.length || fresh < MARKET_INDICATORS.length * .75) throw new Error("Incomplete market indicators: existing snapshot preserved");
await writeFile(new URL(`${target.href}.tmp`), JSON.stringify(data) + "\n");
await rename(new URL(`${target.href}.tmp`), target);
