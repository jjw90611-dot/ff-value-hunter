import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { parsePublicFinancials, parsePublicAnnuals } from "../src/public-financials.js";
import { profitEvidence, priceEvidence, valuationEvidence, priceRange } from "../public/screener-engine.js";
import { discoveryRank, rankedDiscovery } from "../public/discovery-engine.js";
import { priceCell, valuationCell, profitCell } from "../public/stock-presentation.js";

const captured = new Date("2026-12-09T11:00:00Z");
const load = async type => JSON.parse(await readFile(new URL(`./data/naver-${type}-389020-20261209.json`, import.meta.url), "utf8"));
const zaram = { ...parsePublicFinancials(await load("quarter"), "389020", captured), annual: parsePublicAnnuals(await load("annual"), "389020", captured), annualAt: captured.toISOString() };
const stock = { code: "389020", name: "자람테크놀로지", market: "KOSDAQ", financials: zaram };

test("actual Zaram data cannot pass sound-profit screening merely because quarterly operating profit turned positive", t => {
  t.mock.method(Date, "now", () => +captured);
  const p = profitEvidence(zaram);
  assert.equal(p.quarter.operatingIncome, 3); assert.equal(p.quarter.netIncome, -2);
  assert.equal(p.ttm.operatingIncome, -38); assert.equal(p.ttm.netIncome, -25);
  assert.equal(p.annual.period, "202512"); assert.equal(p.annual.operatingIncome, -71); assert.equal(p.annual.netIncome, -68);
  assert.equal(p.pass, false);
  assert.equal(rankedDiscovery([stock], new Map(), "", { profitability: "sound" }).length, 0);
  const turn = rankedDiscovery([stock], new Map(), "", { profitability: "quarter" });
  assert.equal(turn.length, 1); assert.equal(turn[0].discovery.financialQualified, false); assert.equal(turn[0].discovery.verified, false);
  assert.ok(profitCell({ ...zaram, code: "389020" }).includes("-71"));
  assert.ok(discoveryRank(stock, zaram).risks.includes("최근 4분기 적자"));
});

test("profit verification requires both profits for exact consecutive quarters and actual annual results", () => {
  const record = { quarters: ["202512", "202603", "202606", "202609"].map(period => ({ period, operatingIncome: 10, netIncome: 5 })), annual: { period: "202512", operatingIncome: 40, netIncome: 20 } };
  assert.equal(profitEvidence(record).pass, true);
  const missing = structuredClone(record); missing.quarters.splice(1, 1);
  assert.equal(profitEvidence(missing).ttm.operatingIncome, null); assert.equal(profitEvidence(missing).pass, null);
  const annualLoss = structuredClone(record); annualLoss.annual.netIncome = -1;
  assert.equal(profitEvidence(annualLoss).pass, false);
  const future = structuredClone(record); future.annual.period = "202612";
  assert.equal(profitEvidence(future).annual, null); assert.equal(profitEvidence(future).pass, null);
});

test("52-week price presentation shows three prices and actual rise from the low, with endpoint emphasis", () => {
  const r = { low52: 8600, price: 11190, high52: 64900 };
  assert.equal(priceEvidence(r).distanceLow, 30.12);
  const html = priceCell(r);
  assert.ok(html.indexOf("8,600") < html.indexOf("11,190")); assert.ok(html.indexOf("11,190") < html.indexOf("64,900"));
  assert.ok(html.includes("+30.12%")); assert.ok(!html.includes("4.6%"));
  assert.equal(priceEvidence({ ...r, price: 9000 }).nearLow, true);
  assert.equal(priceEvidence({ ...r, price: 64000 }).nearHigh, true);
  assert.ok(priceCell({ ...r, price: 9000 }).includes('class="r-price-emphasis"'));
  assert.equal(priceEvidence({ ...r, low52: null }).distanceLow, null);
});

test("current KIS PER/PBR supersede dated public ratios without another quote request", () => {
  const record = { ...priceRange({ stck_prpr: "11000", w52_lwpr: "10000", w52_hgpr: "20000", per: "8.50", pbr: "0.80", eps: "1200", bps: "13750" }), quoteAt: captured.toISOString(), valuation: { per: 20, pbr: 2, source: "NAVER", period: "202609" } };
  const value = valuationEvidence(record);
  assert.equal(value.source, "KIS"); assert.equal(value.per, 8.5); assert.equal(value.pbr, .8);
  assert.ok(valuationCell(record).includes("8.5배")); assert.ok(valuationCell(record).includes("KIS 시세 지표"));
  assert.ok(valuationCell({ valuation: record.valuation }).includes("2026.09"));
  assert.equal(valuationEvidence({ valuation: { per: 8, pbr: 1, eps: -1, source: "NAVER" } }).per, 8, "standalone quarterly EPS is not trailing EPS");
});

test("negative or meaningless PER and nonpositive book values cannot become cheap-value filter matches", t => {
  t.mock.method(Date, "now", () => +captured);
  const loss = { quoteValuation: { per: -40, pbr: 1.2, eps: -27, bps: 8737 } };
  assert.equal(valuationEvidence(loss).per, null); assert.equal(valuationEvidence(loss).perLoss, true);
  assert.ok(valuationCell(loss).includes("적자 · PER 해석 제외"));
  assert.equal(valuationEvidence({ quoteValuation: { per: 8, eps: -1, pbr: 0, bps: 0 } }).per, null);
  assert.equal(valuationEvidence({ quoteValuation: { per: 0, pbr: -1, bps: -100 } }).pbr, null);
  const records = new Map([[stock.code, loss]]);
  assert.equal(rankedDiscovery([stock], records, "", { profitability: "quarter", per: "10" }).length, 0);
});
