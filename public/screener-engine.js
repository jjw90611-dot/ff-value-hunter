// Shared screening definitions. Missing data never becomes zero or a passing condition.
import { number } from "./radar-engine.js";
export const FINANCIAL_TTL_MS = 6 * 60 * 60 * 1000;
export const DEFAULT_SCREEN = { market: "ALL", growthMode: "qoq", consecutive: 3, minReserve: 1000, maxDebt: 150, positiveProfit: true };
const round = value => Number.isFinite(value) ? Math.round(value * 100) / 100 : null;

export function validateScreen(input = {}) {
  const f = { ...DEFAULT_SCREEN, ...input };
  if (!["ALL", "KOSPI", "KOSDAQ"].includes(f.market) || !["qoq", "yoy"].includes(f.growthMode) || ![2, 3].includes(f.consecutive)
    || !Number.isFinite(f.minReserve) || f.minReserve < 0 || f.minReserve > 1e8 || !Number.isFinite(f.maxDebt) || f.maxDebt < 0 || f.maxDebt > 1e5 || typeof f.positiveProfit !== "boolean") throw new Error("기업 선별 조건의 입력 범위를 확인하세요.");
  return { market: f.market, growthMode: f.growthMode, consecutive: f.consecutive, minReserve: f.minReserve, maxDebt: f.maxDebt, positiveProfit: f.positiveProfit };
}

export function shiftPeriod(period, months) {
  if (!/^\d{6}$/.test(period || "") || +period.slice(4) < 1 || +period.slice(4) > 12) return null;
  const date = new Date(Date.UTC(+period.slice(0, 4), +period.slice(4) - 1 + months, 1));
  return `${date.getUTCFullYear()}${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

export function fiscalMonth(value) {
  const text = String(value ?? "").trim();
  const month = /^\d{1,2}$/.test(text) ? +text : /^\d{4}$/.test(text) ? +text.slice(0, 2) : null;
  return month >= 1 && month <= 12 ? month : null;
}

export function standaloneQuarters(raw, settlementMonth) {
  const fm = fiscalMonth(settlementMonth);
  if (!fm) return [];
  const cumulative = new Map();
  for (const row of raw || []) {
    const period = String(row.stac_yymm || "");
    if (!shiftPeriod(period, 0) || ((+period.slice(4) - fm + 12) % 3)) continue;
    cumulative.set(period, { period, revenue: number(row.sale_account), operatingIncome: number(row.bsop_prti) });
  }
  return [...cumulative.values()].sort((a, b) => a.period.localeCompare(b.period)).map(row => {
    const fiscalQuarter = ((+row.period.slice(4) - fm + 12) % 12) / 3 || 4;
    const previous = fiscalQuarter === 1 ? null : cumulative.get(shiftPeriod(row.period, -3));
    const difference = key => fiscalQuarter === 1 ? row[key] : row[key] !== null && previous?.[key] !== null && previous?.[key] !== undefined ? row[key] - previous[key] : null;
    return { period: row.period, fiscalQuarter, revenue: difference("revenue"), operatingIncome: difference("operatingIncome"), convertedFromCumulative: true };
  });
}

export function growthCheck(quarters, mode = "qoq", required = 3) {
  const rows = [...(quarters || [])].sort((a, b) => a.period.localeCompare(b.period));
  const byPeriod = new Map(rows.map(r => [r.period, r]));
  const latest = rows.at(-1);
  const comparisons = [];
  let streak = 0, complete = true;
  if (!latest) return { pass: null, streak: 0, complete: false, comparisons: [], latestPeriod: null };
  let currentPeriod = latest.period;
  for (let i = 0; i < required; i++) {
    const row = byPeriod.get(currentPeriod), prior = byPeriod.get(shiftPeriod(currentPeriod, mode === "yoy" ? -12 : -3));
    if (!row || !prior || [row.revenue, row.operatingIncome, prior.revenue, prior.operatingIncome].some(v => v === null || !Number.isFinite(v))) { complete = false; break; }
    const revenueUp = row.revenue > prior.revenue, profitUp = row.operatingIncome > prior.operatingIncome;
    comparisons.push({ period: row.period, comparedWith: prior.period, revenue: row.revenue, operatingIncome: row.operatingIncome, priorRevenue: prior.revenue, priorOperatingIncome: prior.operatingIncome,
      revenueGrowth: prior.revenue ? round((row.revenue - prior.revenue) / Math.abs(prior.revenue) * 100) : null,
      operatingGrowth: prior.operatingIncome ? round((row.operatingIncome - prior.operatingIncome) / Math.abs(prior.operatingIncome) * 100) : null, pass: revenueUp && profitUp });
    if (!revenueUp || !profitUp) return { pass: false, streak, complete: true, comparisons, latestPeriod: latest.period };
    streak++; currentPeriod = shiftPeriod(currentPeriod, -3);
  }
  return { pass: complete && streak >= required ? true : null, streak, complete, comparisons, latestPeriod: latest.period };
}

export function latestFinancialRatio(raw) {
  return (raw || []).map(row => ({ period: String(row.stac_yymm || ""), reserveRatio: number(row.rsrv_rate), debtRatio: number(row.lblt_rate), roe: number(row.roe_val) }))
    .filter(row => shiftPeriod(row.period, 0)).sort((a, b) => b.period.localeCompare(a.period))[0] || null;
}

// Compare actual full years with the same fiscal month. A gap is never a growth year.
export function annualGrowthCheck(history, field, required = 2) {
  if (!["revenue", "operatingIncome"].includes(field) || ![1, 2].includes(required)) throw new Error("연간 성장 비교 조건을 확인하세요.");
  const entries = (history || []).filter(row => shiftPeriod(row.period, 0));
  const byPeriod = new Map(entries.map(row => [row.period, row]));
  const latest = [...byPeriod.keys()].sort().at(-1);
  const periods = latest ? Array.from({ length: required + 1 }, (_, i) => shiftPeriod(latest, -12 * (required - i))) : [];
  const rows = periods.map(p => byPeriod.get(p));
  const complete = rows.length === required + 1 && rows.every(row => Number.isFinite(row?.[field]) && entries.filter(r => r.period === row.period).length === 1);
  // Loss reduction is not annual profit growth for this profitable-company screen.
  const pass = complete ? rows.every(row => row[field] > 0) && rows.slice(1).every((row, i) => row[field] > rows[i][field]) : null;
  return { pass, complete, periods, rows, latestPeriod: latest || null };
}

export function financialGate(ratio, filters) {
  if (!ratio || !Number.isFinite(ratio.reserveRatio) || !Number.isFinite(ratio.debtRatio)) return null;
  return ratio.debtRatio >= 0 && ratio.debtRatio <= filters.maxDebt && ratio.reserveRatio >= filters.minReserve;
}

export function priceRange(quote = {}) {
  const price = number(quote.stck_prpr), high52 = number(quote.w52_hgpr), low52 = number(quote.w52_lwpr);
  const valid = price > 0 && low52 > 0 && high52 > low52;
  return { price, high52: high52 > 0 ? high52 : null, low52: low52 > 0 ? low52 : null,
    quoteSource: "KIS", rangeSource: "KIS", rangeBasis: "provider",
    position52: valid ? round((price - low52) / (high52 - low52) * 100) : null,
    distanceLow: price > 0 && low52 > 0 ? round((price / low52 - 1) * 100) : null,
    quoteValuation: { per: number(quote.per), pbr: number(quote.pbr), eps: number(quote.eps), bps: number(quote.bps), source: "KIS" },
    foreignCurrent: number(quote.frgn_ntby_qty), currentChange: number(quote.prdy_ctrt), volume: number(quote.acml_vol) };
}

export function profitEvidence(record = {}) {
  const rows = [...(record.quarters || [])].sort((a, b) => a.period.localeCompare(b.period)), latest = rows.at(-1);
  const byPeriod = new Map(rows.map(row => [row.period, row]));
  const four = latest ? Array.from({ length: 4 }, (_, i) => byPeriod.get(shiftPeriod(latest.period, -3 * i))) : [];
  const total = key => four.length === 4 && four.every(row => Number.isFinite(row?.[key])) ? four.reduce((sum, row) => sum + row[key], 0) : null;
  const annual = record.annual && latest && record.annual.period <= latest.period && record.annual.period >= shiftPeriod(latest.period, -18) ? record.annual : null;
  const values = [latest?.operatingIncome, latest?.netIncome, total("operatingIncome"), total("netIncome"), annual?.operatingIncome, annual?.netIncome];
  return { quarter: latest || null, ttm: { period: latest?.period || null, operatingIncome: values[2], netIncome: values[3] }, annual, complete: values.every(Number.isFinite),
    pass: values.some(v => Number.isFinite(v) && v <= 0) ? false : values.every(v => Number.isFinite(v) && v > 0) ? true : null };
}

export function priceEvidence(record = {}) {
  const low = record.low52 > 0 ? record.low52 : null, high = record.high52 > 0 ? record.high52 : null, price = record.price > 0 ? record.price : null;
  const distanceLow = low && price ? round((price / low - 1) * 100) : null;
  const distanceHigh = high && price ? round((high - price) / high * 100) : null;
  const nearLow = distanceLow !== null && Math.abs(distanceLow) <= 10 && (distanceHigh === null || Math.abs(distanceHigh) > 10 || Math.abs(distanceLow) <= Math.abs(distanceHigh));
  const nearHigh = !nearLow && distanceHigh !== null && Math.abs(distanceHigh) <= 10;
  return { low, high, price, distanceLow, nearLow, nearHigh };
}

export function valuationEvidence(record = {}) {
  const data = record.quoteValuation || record.valuation || {};
  // Public quarter EPS is standalone EPS; its sign alone cannot invalidate a positive trailing PER.
  const perLoss = (Number.isFinite(data.per) && data.per < 0) || (Boolean(record.quoteValuation) && Number.isFinite(data.eps) && data.eps < 0);
  const capitalLoss = (Number.isFinite(data.bps) && data.bps <= 0) || (Number.isFinite(data.pbr) && data.pbr < 0);
  return { ...data, perLoss, capitalLoss, per: !perLoss && data.per > 0 ? data.per : null, pbr: !capitalLoss && data.pbr > 0 ? data.pbr : null,
    at: record.quoteValuation ? record.quoteValuationAt || record.quoteAt : data.period, source: record.quoteValuation ? data.source || "KIS" : data.source, basis: record.quoteValuation ? "quote" : "quarter" };
}

export function foreignTotals(raw, today) {
  const unique = new Map();
  for (const row of raw || []) {
    const date = String(row.stck_bsop_date || "");
    if (/^\d{8}$/.test(date) && date < today) unique.set(date, number(row.frgn_ntby_qty));
  }
  const rows = [...unique].sort((a, b) => b[0].localeCompare(a[0])).slice(0, 20);
  const total = n => rows.length >= n && rows.slice(0, n).every(r => r[1] !== null) ? rows.slice(0, n).reduce((a, r) => a + r[1], 0) : null;
  return { foreign1: total(1), foreign5: total(5), foreign20: total(20), foreignAsOf: rows[0]?.[0] || null, foreignRows: rows.length };
}

export function evaluateScreen(record, filters) {
  if (!record) return { pass: null, pending: true, reason: "미조회" };
  const financial = financialGate(record.ratio, filters);
  if (financial === false) return { pass: false, pending: false, reason: "유보율·부채비율 미충족" };
  if (financial === null) return { pass: null, pending: true, reason: "재무비율 미확인" };
  const growth = growthCheck(record.quarters, filters.growthMode, filters.consecutive);
  if (growth.pass === false) return { pass: false, pending: false, reason: "분기 성장 미충족", growth };
  if (growth.pass === null) return { pass: null, pending: !record.quartersLoaded, reason: record.quartersLoaded ? "분기 비교자료 부족" : "분기 실적 미조회", growth };
  const latest = record.quarters.at(-1);
  if (filters.positiveProfit && !(latest?.operatingIncome > 0)) return { pass: false, pending: false, reason: "최근 분기 영업흑자 미충족", growth };
  return { pass: true, pending: !record.quoteLoaded || !record.foreignLoaded, reason: record.quoteLoaded && record.foreignLoaded ? "조건 충족" : "시세·수급 일부 미조회", growth };
}

export function needsScreenFetch(record, filters, now = Date.now()) {
  if (!record || !record.ratioAt || now - new Date(record.ratioAt).getTime() > FINANCIAL_TTL_MS) return true;
  return evaluateScreen(record, filters).pending;
}

export function sortScreenRows(rows, mode = "low", foreignPeriod = "foreign5") {
  const compare = (a, b, key, ascending = false) => {
    const av = key === "reserveRatio" || key === "debtRatio" ? a.ratio?.[key] : a[key];
    const bv = key === "reserveRatio" || key === "debtRatio" ? b.ratio?.[key] : b[key];
    if (av === null || av === undefined) return bv === null || bv === undefined ? 0 : 1;
    if (bv === null || bv === undefined) return -1;
    return ascending ? av - bv : bv - av;
  };
  const normalized = rows.map(row => ({ ...row, distanceLow: priceEvidence(row).distanceLow }));
  return normalized.sort((a, b) => mode === "foreign" ? compare(a, b, foreignPeriod) || compare(a, b, "distanceLow", true)
    : mode === "reserve" ? compare(a, b, "reserveRatio") || compare(a, b, "distanceLow", true)
    : mode === "debt" ? compare(a, b, "debtRatio", true) || compare(a, b, "distanceLow", true)
    : compare(a, b, "distanceLow", true) || compare(a, b, foreignPeriod));
}
