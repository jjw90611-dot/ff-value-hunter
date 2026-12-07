import { growthCheck, financialGate, DEFAULT_SCREEN } from "./screener-engine.js";

const finite = Number.isFinite;
const clamp = (value, low = 0, high = 1) => Math.min(high, Math.max(low, value));

export function discoveryRank(stock, record = {}) {
  const base = stock.fundamentals || {}, risk = stock.risk || {};
  const latest = record.quarters?.at(-1), op = latest?.operatingIncome ?? base.operatingIncome;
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
  const verified = !excluded && q2.pass === true && financialGate(record.ratio, DEFAULT_SCREEN) === true && finite(record.position52) && finite(record.foreign5) && op > 0;
  return { score: Math.round(score * 10) / 10, coverage, parts, reasons, missing, risks, excluded, verified,
    candidate: !excluded && (op > 0 || q2.pass === true || y2.pass === true),
    label: excluded ? "제외 사유" : verified ? "핵심 조건 확인" : coverage >= 60 ? "추가 검토" : "기초 후보 · 정밀 미확인", growth: q3.pass ? 3 : q2.pass ? 2 : 0, roe,
  };
}

export function rankedDiscovery(stocks, records = new Map(), search = "") {
  const term = search.trim().toLowerCase();
  return stocks.map(stock => ({ ...stock, ...records.get(stock.code), discovery: discoveryRank(stock, records.get(stock.code)) }))
    .filter(row => row.discovery.candidate && (!term || `${row.name} ${row.code}`.toLowerCase().includes(term)))
    .sort((a, b) => b.discovery.score - a.discovery.score || b.discovery.coverage - a.discovery.coverage || Math.min(b.discovery.roe || 0, 25) - Math.min(a.discovery.roe || 0, 25) || (b.marketCap || 0) - (a.marketCap || 0) || a.code.localeCompare(b.code));
}
