import { shiftPeriod } from "../public/screener-engine.js";

function financialTable(data, code, type, now) {
  if (data?.itemCode !== code || data.financePeriodType !== type) throw new Error("재무자료 종목·분기 유형 불일치");
  const info = data.financeInfo;
  if (!Array.isArray(info?.trTitleList) || !Array.isArray(info?.rowList)) return null;
  const current = now.toISOString().slice(0, 7).replace("-", "");
  const periods = [...new Set(info.trTitleList.filter(p => p.isConsensus === "N" && shiftPeriod(p.key, 0) && p.key <= current).map(p => p.key))].sort();
  const number = value => typeof value === "string" && /^[+-]?\d[\d,]*(\.\d+)?$/.test(value.trim()) ? Number(value.replaceAll(",", "")) : null;
  const value = (title, period) => number(info.rowList.find(row => row.title === title)?.columns?.[period]?.value);
  const rows = periods.map(period => ({ period, revenue: value("매출액", period), operatingIncome: value("영업이익", period), netIncome: value("당기순이익", period) }))
    .filter(row => [row.revenue, row.operatingIncome, row.netIncome].some(Number.isFinite));
  return { rows, value };
}

export function parsePublicAnnuals(data, code, now = new Date()) {
  return parsePublicAnnualHistory(data, code, now).at(-1) || null;
}

export function parsePublicAnnualHistory(data, code, now = new Date()) {
  return financialTable(data, code, "annual", now)?.rows || [];
}

// Naver's quarter table already contains standalone quarters, not cumulative KIS income.
export function parsePublicFinancials(data, code, now = new Date()) {
  const table = financialTable(data, code, "quarter", now);
  if (!table) return null;
  const { rows: quarters, value } = table;
  const period = quarters.at(-1)?.period;
  if (!period) return null;
  // Never fill a missing latest ratio with an earlier quarter without a date label.
  const ratio = { period, reserveRatio: value("유보율", period), debtRatio: value("부채비율", period), roe: value("ROE", period) };
  const valuation = { period, per: value("PER", period), pbr: value("PBR", period), eps: value("EPS", period), bps: value("BPS", period), source: "NAVER" };
  return { ratio, quarters, valuation, financialAt: now.toISOString(), financialSource: "NAVER", financialUrl: `https://m.stock.naver.com/domestic/stock/${code}/finance/quarter`, financialUnit: "억원" };
}

export async function fetchPublicFinancials(code, fetcher = fetch) {
  if (!/^\d{6}$/.test(code)) throw new Error("종목코드 오류");
  const load = async type => {
    const response = await fetcher(`https://m.stock.naver.com/api/stock/${code}/finance/${type}`, { signal: AbortSignal.timeout(12000), headers: { accept: "application/json" } });
    if (!response.ok) throw Object.assign(new Error(`공개 재무자료 HTTP ${response.status}`), { httpStatus: response.status });
    return response.json();
  };
  const [quarter, annual] = await Promise.allSettled([load("quarter"), load("annual")]);
  if (quarter.status !== "fulfilled") throw quarter.reason;
  const now = new Date(), result = parsePublicFinancials(quarter.value, code, now);
  if (!result) return null;
  const annualHistory = annual.status === "fulfilled" ? parsePublicAnnualHistory(annual.value, code, now) : [];
  const latestAnnual = annualHistory.at(-1) || null;
  return { ...result, schemaVersion: 3, annual: latestAnnual, annualHistory, annualAt: now.toISOString(), annualStatus: annual.status === "fulfilled" ? latestAnnual ? "available" : "missing" : "unavailable", annualUrl: `https://m.stock.naver.com/domestic/stock/${code}/finance/annual` };
}

export function usableFinancials(record, now = Date.now()) {
  const last = record?.quarters?.at(-1)?.period;
  return Boolean(last && last >= shiftPeriod(new Date(now).toISOString().slice(0, 7).replace("-", ""), -9)
    && now - Date.parse(record.financialAt) < 7 * 86400000 && Date.parse(record.financialAt) <= now + 3600000);
}
