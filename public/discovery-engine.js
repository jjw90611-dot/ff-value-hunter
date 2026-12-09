import { growthCheck, financialGate, DEFAULT_SCREEN, shiftPeriod } from "./screener-engine.js";

const finite = Number.isFinite;
const clamp = (value, low = 0, high = 1) => Math.min(high, Math.max(low, value));

export function discoveryRecord(stock, saved = {}, now = Date.now()) {
  const base = stock.financials || {}, result = { ...base, ...saved, code: stock.code };
  if (base.ratio && (!saved.ratio || base.ratio.period > saved.ratio.period || (base.ratio.period === saved.ratio.period && Date.parse(base.financialAt) > Date.parse(saved.ratioAt || 0)))) { result.ratio = base.ratio; result.ratioAt = base.financialAt; result.ratioSource = "NAVER"; }
  if (base.quarters?.length && (!saved.quarters?.length || base.quarters.at(-1).period > saved.quarters.at(-1).period || (base.quarters.at(-1).period === saved.quarters.at(-1).period && Date.parse(base.financialAt) > Date.parse(saved.quartersAt || 0)))) {
    result.quarters = base.quarters; result.quartersLoaded = true; result.quartersAt = base.financialAt;
    result.quartersSource = "NAVER"; result.financialAt = base.financialAt;
    result.financialSource = base.financialSource; result.financialUrl = base.financialUrl; result.financialUnit = base.financialUnit;
  }
  const publicRatio = result.ratioSource === "NAVER" || (!result.ratioSource && result.financialSource === "NAVER");
  const publicQuarters = result.quartersSource === "NAVER" || (!result.quartersSource && result.financialSource === "NAVER");
  const oldestPeriod = shiftPeriod(new Date(now).toISOString().slice(0, 7).replace("-", ""), -9);
  if (publicRatio && (now - Date.parse(result.ratioAt || result.financialAt) >= 7 * 86400000 || !(result.ratio?.period >= oldestPeriod))) result.ratio = null;
  if (publicQuarters && (now - Date.parse(result.quartersAt || result.financialAt) >= 7 * 86400000 || !(result.quarters?.at(-1)?.period >= oldestPeriod))) { result.quarters = []; result.quartersLoaded = false; }
  return result;
}

export function needsDiscoveryFetch(record, now = Date.now()) {
  if (!record) return true;
  if (now - Date.parse(record.discoveryAttemptAt) < 60000 && record.errors?.length) return false;
  const finance = finite(record.ratio?.debtRatio) && finite(record.ratio?.reserveRatio) && growthCheck(record.quarters, "qoq", 2).complete;
  return !finance || !finite(record.position52) || !finite(record.foreign5)
    || now - Date.parse(record.quoteAt || 0) > 300000 || now - Date.parse(record.foreignAt || 0) > 300000;
}

export function discoveryRank(stock, record = {}) {
  const base = stock.fundamentals || {}, risk = stock.risk || {};
  const latest = record.quarters?.at(-1), op = latest ? latest.operatingIncome : base.operatingIncome;
  const roe = record.ratio?.roe ?? base.roe;
  const reasons = [], missing = [], risks = [];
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
  if (finite(record.position52)) { parts.price = 25 * clamp(1 - record.position52 / 100); score += parts.price; coverage += 25; if (record.position52 <= 30) reasons.push("52주 저가권"); if (record.position52 >= 70) risks.push("52주 고가권"); } else missing.push("52주 가격 위치");
  if (finite(record.foreign5)) { parts.foreign = record.foreign5 > 0 ? 8 : 0; score += parts.foreign; coverage += 8; if (record.foreign5 > 0) reasons.push("외국인 5일 순매수"); if (record.foreign5 < 0) risks.push("외국인 5일 순매도"); }
  if (finite(record.foreign20)) { parts.foreign = (parts.foreign || 0) + (record.foreign20 > 0 ? 5 : 0); score += record.foreign20 > 0 ? 5 : 0; coverage += 5; }
  if (finite(record.foreign1)) { parts.foreign = (parts.foreign || 0) + (record.foreign1 > 0 ? 2 : 0); score += record.foreign1 > 0 ? 2 : 0; coverage += 2; }
  if (!finite(record.foreign5)) missing.push("외국인 수급");
  if (finite(op)) { parts.profit = op > 0 ? 5 : 0; score += parts.profit; coverage += 5; if (op > 0) reasons.push(latest ? "최근 분기 영업흑자" : "마스터 기준 영업흑자"); else risks.push("영업적자"); }
  const financialQualified = !excluded && q2.pass === true && financialGate(record.ratio, DEFAULT_SCREEN) === true && op > 0;
  const verified = financialQualified && finite(record.position52) && finite(record.foreign5);
  return { score: Math.round(score * 10) / 10, coverage, parts, reasons, missing, risks, excluded, verified,
    candidate: !excluded && op > 0,
    label: excluded ? "제외 사유" : verified ? "핵심 조건 확인" : financialQualified ? "재무 조건 확인 · 시세 대기" : coverage >= 60 ? "추가 검토" : "기초 후보 · 정밀 미확인", growth: q3.pass ? 3 : q2.pass ? 2 : 0, roe,
    financialQualified, operatingIncome: op, netIncome: latest ? latest.netIncome : base.netIncome,
    operatingMargin: op !== null && finite(op) && (latest ? latest.revenue : base.revenue) > 0 ? op / (latest ? latest.revenue : base.revenue) * 100 : null,
  };
}

export function rankedDiscovery(stocks, records = new Map(), search = "", filters = {}) {
  const term = search.trim().toLowerCase();
  const rows = stocks.map(stock => { const record = discoveryRecord(stock, records.get(stock.code)); return { ...stock, ...record, discovery: discoveryRank(stock, record) }; })
    .filter(row => row.discovery.candidate && (!term || `${row.name} ${row.code}`.toLowerCase().includes(term)) && matchesDiscovery(row, filters));
  const metric = row => filters.sort === "low" ? (finite(row.position52) ? -row.position52 : null) : filters.sort === "foreign" ? row.foreign5 : filters.sort === "roe" ? row.discovery.roe
    : filters.sort === "reserve" ? row.ratio?.reserveRatio : filters.sort === "debt" ? (finite(row.ratio?.debtRatio) ? -row.ratio.debtRatio : null) : filters.sort === "margin" ? row.discovery.operatingMargin : row.discovery.score;
  return rows.sort((a, b) => (finite(metric(b)) ? metric(b) : -Infinity) - (finite(metric(a)) ? metric(a) : -Infinity) || b.discovery.score - a.discovery.score || b.discovery.coverage - a.discovery.coverage || Math.min(b.discovery.roe || 0, 25) - Math.min(a.discovery.roe || 0, 25) || (b.marketCap || 0) - (a.marketCap || 0) || a.code.localeCompare(b.code));
}

export const DISCOVERY_PRESETS = {
  all: {}, quality: { growth: "2", reserve: "1000", debt: "150" }, stable: { reserve: "1000", debt: "100", roe: "8" },
  growth: { growth: "3" }, low: { position: "30", foreign: "foreign5" },
};

export function matchesDiscovery(row, f = {}) {
  const minimum = (setting, value) => !setting || (finite(value) && value >= Number(setting));
  const maximum = (setting, value) => !setting || (finite(value) && value <= Number(setting));
  return (!f.market || f.market === row.market) && minimum(f.roe, row.discovery.roe) && minimum(f.margin, row.discovery.operatingMargin)
    && minimum(f.reserve, row.ratio?.reserveRatio) && maximum(f.debt, row.ratio?.debtRatio) && maximum(f.position, row.position52)
    && minimum(f.cap, finite(row.marketCap) ? row.marketCap / 1e8 : null) && minimum(f.coverage, row.discovery.coverage)
    && (!f.growth || row.discovery.growth >= Number(f.growth)) && (!f.foreign || (finite(row[f.foreign]) && row[f.foreign] > 0))
    && (!f.netProfit || (finite(row.discovery.netIncome) && row.discovery.netIncome > 0));
}
