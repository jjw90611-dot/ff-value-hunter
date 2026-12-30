import { growthCheck, annualGrowthCheck, financialGate, DEFAULT_SCREEN, profitEvidence, priceEvidence, valuationEvidence } from "./screener-engine.js";
import { mergeMarketRecord, usableMarketQuote, validPrice, validRange } from "./market-data.js";
import { usableFinancialPeriod, validFinancialCollection, needsFinancialRefresh } from "./financial-data.js";

const finite = Number.isFinite;
const clamp = (value, low = 0, high = 1) => Math.min(high, Math.max(low, value));

export function discoveryRecord(stock, saved = {}, now = Date.now()) {
  const base = stock.financials || {}, result = mergeMarketRecord(usableMarketQuote(stock.marketQuote, now) ? stock.marketQuote : {}, { ...base, ...saved, code: stock.code });
  if (base.ratio && (!saved.ratio || base.ratio.period > saved.ratio.period || (base.ratio.period === saved.ratio.period && Date.parse(base.financialAt) > Date.parse(saved.ratioAt || 0)))) { result.ratio = base.ratio; result.ratioAt = base.financialAt; result.ratioSource = "NAVER"; }
  if (base.quarters?.length && (!saved.quarters?.length || base.quarters.at(-1).period > saved.quarters.at(-1).period || (base.quarters.at(-1).period === saved.quarters.at(-1).period && Date.parse(base.financialAt) > Date.parse(saved.quartersAt || 0)))) {
    result.quarters = base.quarters; result.quartersLoaded = true; result.quartersAt = base.financialAt;
    result.quartersSource = "NAVER"; result.financialAt = base.financialAt;
    result.financialSource = base.financialSource; result.financialUrl = base.financialUrl; result.financialUnit = base.financialUnit;
  }
  const publicRatio = result.ratioSource === "NAVER" || (!result.ratioSource && result.financialSource === "NAVER");
  const publicQuarters = result.quartersSource === "NAVER" || (!result.quartersSource && result.financialSource === "NAVER");
  if (publicRatio && (!validFinancialCollection(result.ratioAt || result.financialAt, now) || !usableFinancialPeriod(result.ratio?.period, now))) result.ratio = null;
  if (publicQuarters && (!validFinancialCollection(result.quartersAt || result.financialAt, now) || !usableFinancialPeriod(result.quarters?.at(-1)?.period, now))) { result.quarters = []; result.quartersLoaded = false; }
  if (base.annual && (!saved.annual || base.annual.period > saved.annual.period || (base.annual.period === saved.annual.period && Date.parse(base.annualAt) >= Date.parse(saved.annualAt || 0)))) {
    result.annual = base.annual; result.annualAt = base.annualAt; result.annualSource = "NAVER";
    result.annualHistory = base.annualHistory || [];
  }
  if (base.valuation && (!saved.valuation || base.valuation.period > saved.valuation.period || (base.valuation.period === saved.valuation.period && Date.parse(base.financialAt) >= Date.parse(saved.financialAt || 0)))) result.valuation = base.valuation;
  if (result.annualSource === "NAVER" && !validFinancialCollection(result.annualAt || result.financialAt, now)) { result.annual = null; result.annualHistory = []; }
  result.financialRefreshNeeded = (publicRatio && (!result.ratio || now - Date.parse(result.ratioAt || result.financialAt) >= 7 * 86400000))
    || (publicQuarters && needsFinancialRefresh({ ...result, financialAt: result.quartersAt || result.financialAt }, now))
    || (result.annualSource === "NAVER" && now - Date.parse(result.annualAt || result.financialAt) >= 7 * 86400000);
  return result;
}

export function needsDiscoveryFetch(record, now = Date.now()) {
  if (!record) return true;
  if (now - Date.parse(record.discoveryAttemptAt) < 60000 && record.errors?.length) return false;
  const finance = finite(record.ratio?.debtRatio) && finite(record.ratio?.reserveRatio) && growthCheck(record.quarters, "qoq", 2).complete;
  return record.financialRefreshNeeded || !finance || !validPrice(record) || !validRange(record) || !finite(record.foreign5) || !record.quoteValuation || record.quoteSource === "NAVER"
    || now - Date.parse(record.quoteAt || 0) > 300000 || now - Date.parse(record.foreignAt || 0) > 300000;
}

export function discoveryRank(stock, record = {}) {
  const base = stock.fundamentals || {}, risk = stock.risk || {};
  const latest = record.quarters?.at(-1), op = latest ? latest.operatingIncome : base.operatingIncome;
  const roe = record.ratio?.roe ?? base.roe;
  const reasons = [], missing = [], risks = [];
  const profit = profitEvidence(record), price = priceEvidence(record), valuation = valuationEvidence(record);
  if (record.financialRefreshNeeded) missing.push("최신 공시 반영 재확인");
  if (profit.quarter?.netIncome < 0) risks.push("최근 분기 순적자");
  if (profit.ttm.operatingIncome < 0 || profit.ttm.netIncome < 0) risks.push("최근 4분기 적자");
  if (profit.annual?.operatingIncome < 0 || profit.annual?.netIncome < 0) risks.push("최근 확정 연간 적자");
  if (!profit.complete) missing.push("연간·최근 4분기 손익");
  const excluded = Boolean(risk.suspended || risk.liquidation || risk.managed || risk.spac || risk.preferred || record.ratio?.debtRatio < 0);
  if (excluded) risks.push("거래정지·관리·정리매매·스팩·우선주 또는 음수 부채비율");
  const parts = { growth: null, stability: null, price: null, foreign: null, profit: null };
  let score = 0, coverage = 0, stability = 0, stabilityCoverage = 0;
  const q2 = growthCheck(record.quarters, "qoq", 2), q3 = growthCheck(record.quarters, "qoq", 3), y2 = growthCheck(record.quarters, "yoy", 2);
  if (q2.complete || y2.complete) {
    parts.growth = q3.pass ? 30 : q2.pass ? 23 : y2.pass ? 18 : 0; coverage += 30; score += parts.growth;
    if (q2.pass || y2.pass) reasons.push(q3.pass ? "매출·영업이익 3회 연속 성장" : q2.pass ? "매출·영업이익 2회 연속 성장" : "전년 동기 대비 2회 동반 성장");
    else risks.push("연속 성장 미충족");
  } else missing.push("분기 성장");
  const debt = record.ratio?.debtRatio, reserve = record.ratio?.reserveRatio;
  if (finite(debt)) { stabilityCoverage += 12; stability += debt >= 0 && debt <= 150 ? 12 * (0.5 + 0.5 * clamp(1 - debt / 150)) : 0; if (debt >= 0 && debt <= 150) reasons.push("부채 150% 이하"); else risks.push("부채 기준 초과·자본 확인 필요"); } else missing.push("부채비율");
  if (finite(reserve)) { stabilityCoverage += 8; stability += 8 * clamp(reserve / 1000); if (reserve >= 1000) reasons.push("유보율 1,000% 이상"); } else missing.push("유보율");
  if (finite(roe)) { stabilityCoverage += 5; stability += 5 * clamp(roe / 15); if (roe >= 8) reasons.push("ROE 8% 이상"); }
  if (stabilityCoverage) { parts.stability = stability; score += stability; coverage += stabilityCoverage; }
  if (finite(price.distanceLow)) { parts.price = 25 * clamp(1 - price.distanceLow / 100); score += parts.price; coverage += 25; if (price.distanceLow <= 30) reasons.push("52주 최저가 대비 30% 이내"); if (price.nearHigh) risks.push("52주 최고가 근접"); } else missing.push("52주 최저가 대비 상승률");
  if (finite(record.foreign5)) { parts.foreign = record.foreign5 > 0 ? 8 : 0; score += parts.foreign; coverage += 8; if (record.foreign5 > 0) reasons.push("외국인 5일 순매수"); if (record.foreign5 < 0) risks.push("외국인 5일 순매도"); }
  if (finite(record.foreign20)) { parts.foreign = (parts.foreign || 0) + (record.foreign20 > 0 ? 5 : 0); score += record.foreign20 > 0 ? 5 : 0; coverage += 5; }
  if (finite(record.foreign1)) { parts.foreign = (parts.foreign || 0) + (record.foreign1 > 0 ? 2 : 0); score += record.foreign1 > 0 ? 2 : 0; coverage += 2; }
  if (!finite(record.foreign5)) missing.push("외국인 수급");
  if (profit.complete) { parts.profit = profit.pass ? 5 : 0; score += parts.profit; coverage += 5; if (profit.pass) reasons.push("분기·최근 4분기·연간 모두 흑자"); }
  else if (finite(op) && op > 0) reasons.push(latest ? "최근 분기 영업흑자 · 추가 손익 확인" : "마스터 기준 영업흑자 · 개별 손익 미확인");
  const financialQualified = !excluded && q2.pass === true && financialGate(record.ratio, DEFAULT_SCREEN) === true && profit.pass === true;
  const verified = financialQualified && !record.financialRefreshNeeded && finite(record.position52) && finite(record.foreign5);
  return { score: Math.round(score * 10) / 10, coverage, parts, reasons, missing, risks, excluded, verified,
    candidate: !excluded && op > 0,
    label: excluded ? "제외 사유" : profit.pass === false ? "적자 이력 · 전환 확인" : record.financialRefreshNeeded ? "저장 재무 기준 · 재확인 필요" : verified ? "핵심 조건 확인" : financialQualified ? "재무 조건 확인 · 시세 대기" : coverage >= 60 ? "추가 검토" : "기초 후보 · 정밀 미확인", growth: q3.pass ? 3 : q2.pass ? 2 : 0, roe,
    profit, price, valuation,
    annualGrowth: Object.fromEntries(["revenue", "operatingIncome"].map(field => [field, [1, 2].map(n => annualGrowthCheck(profit.annual ? (record.annualHistory || []).filter(r => r.period <= profit.annual.period) : [], field, n))])),
    financialQualified, operatingIncome: op, netIncome: latest ? latest.netIncome : base.netIncome,
    operatingMargin: op !== null && finite(op) && (latest ? latest.revenue : base.revenue) > 0 ? op / (latest ? latest.revenue : base.revenue) * 100 : null,
  };
}

export function rankedDiscovery(stocks, records = new Map(), search = "", filters = {}) {
  const term = search.trim().toLowerCase();
  const rows = stocks.map(stock => { const record = discoveryRecord(stock, records.get(stock.code)); return { ...stock, ...record, discovery: discoveryRank(stock, record) }; })
    .filter(row => row.discovery.candidate && (!term || `${row.name} ${row.code}`.toLowerCase().includes(term)) && matchesDiscovery(row, filters));
  const metric = row => filters.sort === "low" ? row.discovery.price.distanceLow : filters.sort === "foreign" ? row.foreign5 : filters.sort === "roe" ? row.discovery.roe
    : filters.sort === "per" ? row.discovery.valuation.per : filters.sort === "pbr" ? row.discovery.valuation.pbr
    : filters.sort === "reserve" ? row.ratio?.reserveRatio : filters.sort === "debt" ? row.ratio?.debtRatio : filters.sort === "margin" ? row.discovery.operatingMargin : row.discovery.score;
  const direction = filters.sortDirection || defaultDiscoveryDirection(filters.sort);
  return rows.sort((a, b) => {
    const av = metric(a), bv = metric(b);
    const order = finite(av) && finite(bv) ? (av - bv) * (direction === "asc" ? 1 : -1) : finite(av) ? -1 : finite(bv) ? 1 : 0;
    return order || b.discovery.score - a.discovery.score || b.discovery.coverage - a.discovery.coverage || Math.min(b.discovery.roe || 0, 25) - Math.min(a.discovery.roe || 0, 25) || (b.marketCap || 0) - (a.marketCap || 0) || a.code.localeCompare(b.code);
  });
}

export const defaultDiscoveryDirection = sort => ["low", "debt", "per", "pbr"].includes(sort) ? "asc" : "desc";

export const DISCOVERY_PRESETS = {
  all: { profitability: "sound" }, quality: { profitability: "sound", growth: "2", reserve: "1000", debt: "150" }, stable: { profitability: "sound", reserve: "1000", debt: "100", roe: "8" },
  growth: { profitability: "sound", growth: "3" }, annual: { profitability: "sound", annualRevenue: "2", annualOperating: "2" }, low: { profitability: "sound", lowRise: "30", foreign: "foreign5" },
};

export function matchesDiscovery(row, f = {}, allowUnknown = false) {
  const minimum = (setting, value) => !setting || (allowUnknown && !finite(value)) || (finite(value) && value >= Number(setting));
  const maximum = (setting, value) => !setting || (allowUnknown && !finite(value)) || (finite(value) && value <= Number(setting));
  const accepted = pass => pass === true || (allowUnknown && pass == null);
  return (!f.market || f.market === row.market) && minimum(f.roe, row.discovery.roe) && minimum(f.margin, row.discovery.operatingMargin)
    && minimum(f.reserve, row.ratio?.reserveRatio) && maximum(f.debt, row.ratio?.debtRatio) && maximum(f.lowRise, row.discovery.price.distanceLow)
    && minimum(f.cap, finite(row.marketCap) ? row.marketCap / 1e8 : null) && minimum(f.coverage, allowUnknown ? null : row.discovery.coverage)
    && (!f.growth || row.discovery.growth >= Number(f.growth) || (allowUnknown && !growthCheck(row.quarters, "qoq", Number(f.growth)).complete))
    && (!f.foreign || (allowUnknown && !finite(row[f.foreign])) || (finite(row[f.foreign]) && row[f.foreign] > 0))
    && (f.profitability !== "sound" || accepted(row.discovery.profit.pass))
    && (!f.annualRevenue || accepted(row.discovery.annualGrowth.revenue[Number(f.annualRevenue) - 1]?.pass))
    && (!f.annualOperating || accepted(row.discovery.annualGrowth.operatingIncome[Number(f.annualOperating) - 1]?.pass))
    && maximum(f.per, row.discovery.valuation.per) && maximum(f.pbr, row.discovery.valuation.pbr)
    && (!f.netProfit || (allowUnknown && !finite(row.discovery.netIncome)) || (finite(row.discovery.netIncome) && row.discovery.netIncome > 0));
}

// Unknown selected metrics need fetching before they can pass the strict result filters.
export function discoveryFetchQueue(stocks, records = new Map(), search = "", filters = {}) {
  return rankedDiscovery(stocks, records, search, { sort: filters.sort, sortDirection: filters.sortDirection })
    .filter(row => {
      const missingSelected = (filters.profitability === "sound" && row.discovery.profit.pass == null)
        || (filters.annualRevenue && row.discovery.annualGrowth.revenue[Number(filters.annualRevenue) - 1]?.pass == null)
        || (filters.annualOperating && row.discovery.annualGrowth.operatingIncome[Number(filters.annualOperating) - 1]?.pass == null);
      const retryReady = !(Date.now() - Date.parse(row.discoveryAttemptAt) < 60000);
      return matchesDiscovery(row, filters, true) && (needsDiscoveryFetch(row) || (missingSelected && retryReady));
    })
    .sort((a, b) => Number(matchesDiscovery(b, filters)) - Number(matchesDiscovery(a, filters)));
}
