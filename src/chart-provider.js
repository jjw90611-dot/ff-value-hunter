import { chartCode, chartDateAllowed } from "../public/chart-engine.js";
import { validDate } from "../public/radar-engine.js";

const numeric = v => { const s = String(v ?? "").replaceAll(",", "").trim(); return /^[+-]?\d+(?:\.\d+)?$/.test(s) ? +s : null; };
export function parseChartPayload(chart, trend, code, now = Date.now()) {
  if (!chartCode(code) || chart?.code !== code || !Array.isArray(chart.priceInfos)) throw new Error("일봉 종목 식별 불일치");
  const bars = new Map(), flows = new Map(), issues = [];
  for (const raw of chart.priceInfos) {
    const date = String(raw.localDate || ""), values = [raw.openPrice, raw.highPrice, raw.lowPrice, raw.closePrice, raw.accumulatedTradingVolume].map(numeric), [o, h, l, c, v] = values;
    if (!chartDateAllowed(date, now) || ![o, h, l, c].every(n => n > 0) || !(v >= 0) || h < Math.max(o, c) || l > Math.min(o, c) || h < l) continue;
    bars.set(date, [date, ...values]);
  }
  if (!bars.size) throw new Error("분석 가능한 완료 일봉 없음");
  for (const raw of Array.isArray(trend) ? trend : []) {
    const date = String(raw.bizdate || "");
    if (raw.itemCode !== code || !bars.has(date) || !chartDateAllowed(date, now)) continue;
    flows.set(date, [date, numeric(raw.foreignerPureBuyQuant), numeric(raw.organPureBuyQuant)]);
  }
  if (!flows.size) issues.push("외국인·기관 수급 미확인");
  return { code, fetchedAt: new Date(now).toISOString(), flowFetchedAt: flows.size ? new Date(now).toISOString() : null, source: "NAVER", priceBasis: "제공처 일봉 · 수정주가 적용 여부 미확인", flowBasis: "제공처 순매수 수량(주) · 정정 가능", bars: [...bars.values()].sort((a, b) => a[0].localeCompare(b[0])), flows: [...flows.values()].sort((a, b) => a[0].localeCompare(b[0])).slice(-60), issues };
}
export async function fetchChartRecord(code, fetcher = fetch, now = Date.now()) {
  if (!chartCode(code)) throw new Error("종목코드 오류");
  const urls = [`https://api.stock.naver.com/chart/domestic/item/${code}?periodType=dayCandle`, `https://m.stock.naver.com/api/stock/${code}/trend?page=1&pageSize=60`];
  const results = await Promise.allSettled(urls.map(async url => { const r = await fetcher(url, { signal: AbortSignal.timeout(12000), headers: { accept: "application/json" } }); if (!r.ok) throw new Error(`공개 차트 HTTP ${r.status}`); return r.json(); }));
  if (results[0].status === "rejected") throw results[0].reason;
  const trend = results[1].status === "fulfilled" && Array.isArray(results[1].value) ? results[1].value : [];
  if (trend.length === 60 && !chartDateAllowed(String(trend[0]?.bizdate || ""), now)) {
    try { const response = await fetcher(`https://m.stock.naver.com/api/stock/${code}/trend?page=2&pageSize=60`, { signal: AbortSignal.timeout(12000), headers: { accept: "application/json" } }); if (response.ok) { const more = await response.json(); if (Array.isArray(more)) trend.push(...more); } } catch { /* Missing sessions remain explicitly unknown. */ }
  }
  return parseChartPayload(results[0].value, trend, code, now);
}

export async function refreshChartFlows(previous, fetcher = fetch, now = Date.now()) {
  const code = previous.code;
  if (!chartCode(code)) throw new Error("종목코드 오류");
  const response = await fetcher(`https://m.stock.naver.com/api/stock/${code}/trend?page=1&pageSize=60`, { signal: AbortSignal.timeout(12000), headers: { accept: "application/json" } });
  if (!response.ok) throw new Error(`수급 HTTP ${response.status}`);
  const trend = await response.json();
  const chart = { code, priceInfos: previous.bars.map(b => ({ localDate: b[0], openPrice: b[1], highPrice: b[2], lowPrice: b[3], closePrice: b[4], accumulatedTradingVolume: b[5] })) };
  const parsed = parseChartPayload(chart, trend, code, now);
  return { ...previous, flows: parsed.flows, flowFetchedAt: parsed.flowFetchedAt, issues: [...new Set([...(previous.issues || []).filter(i => i !== "외국인·기관 수급 미확인"), ...parsed.issues])] };
}
export function parseGrossFlows(rows, code, now = Date.now()) {
  if (!chartCode(code)) return [];
  const map = new Map();
  for (const raw of Array.isArray(rows) ? rows : []) {
    const date = String(raw.stck_bsop_date || "");
    if (!validDate(date) || !chartDateAllowed(date, now)) continue;
    const values = [raw.frgn_shnu_vol, raw.frgn_seln_vol, raw.orgn_shnu_vol, raw.orgn_seln_vol].map(numeric);
    if (values.some(n => n !== null && n < 0)) continue;
    map.set(date, { date, foreignBuy: values[0], foreignSell: values[1], institutionBuy: values[2], institutionSell: values[3] });
  }
  return [...map.values()].sort((a, b) => a.date.localeCompare(b.date)).slice(-60);
}
