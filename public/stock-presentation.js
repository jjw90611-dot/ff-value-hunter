import { priceEvidence, valuationEvidence, profitEvidence } from "./screener-engine.js";
import { validPrice, validRange } from "./market-data.js";

const fmt = (value, digits = 0) => Number.isFinite(value) ? value.toLocaleString("ko-KR", { maximumFractionDigits: digits }) : "—";
const period = value => /^\d{6}$/.test(value || "") ? `${value.slice(0, 4)}.${value.slice(4)}` : "미확인";
const dayFormat = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul" });
const day = value => Number.isFinite(Date.parse(value)) ? dayFormat.format(new Date(value)) : "미확인";
const timeFormat = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const time = value => Number.isFinite(Date.parse(value)) ? timeFormat.format(new Date(value)) : "미확인";

export function priceCell(record) {
  const p = priceEvidence(record), bold = p.nearLow || p.nearHigh;
  const source = record.quoteSource === "NAVER" ? "NAVER" : "KIS", rangeSource = record.rangeSource === "NAVER" ? "NAVER" : record.rangeSource === "KIS" ? "KIS" : source;
  const availability = validPrice(record) && validRange(record) ? "" : `<small class="r-market-missing">${validPrice(record) ? "52주 범위 제공 확인 중" : validRange(record) ? "현재가 제공 확인 중" : "시세 자동 확인 대기"}</small>${/^\d{6}$/.test(record.code || "") ? `<button class="r-button r-button-quiet r-quote-retry" data-discover-quote="${record.code}">가격 다시 확인</button>` : ""}`;
  return `<div class="r-price-range" aria-label="52주 최저가 ${fmt(p.low)}원, 현재가 ${fmt(p.price)}원, 52주 최고가 ${fmt(p.high)}원"><span><small>52주 최저</small><span class="${p.nearLow ? "r-price-emphasis" : ""}">${fmt(p.low)}</span></span><span class="r-price-current"><small>현재가</small><span class="${bold ? "r-price-emphasis" : ""}">${fmt(p.price)}</span></span><span><small>52주 최고</small><span class="${p.nearHigh ? "r-price-emphasis" : ""}">${fmt(p.high)}</span></span></div><small class="${bold ? "r-price-near" : ""}">최저가 대비 ${p.distanceLow === null ? "산출 대기" : `${p.distanceLow >= 0 ? "+" : ""}${fmt(p.distanceLow, 2)}%`}${p.nearLow ? " · 최저가 근접" : p.nearHigh ? " · 최고가 근접" : ""}</small>${validPrice(record) ? `<small>현재가 ${source} · ${time(record.quoteAsOf || record.quoteAt)} KST</small>` : ""}${validRange(record) ? `<small>52주 ${rangeSource}${record.rangeBasis === "adjusted" ? " · 수정주가" : ""} · ${day(record.rangeAt || record.quoteAt)}</small>` : ""}${availability}`;
}

export function valuationCell(record, metric = null) {
  const v = valuationEvidence(record);
  const per = v.perLoss ? '<span class="r-profit-loss">적자 · PER 해석 제외</span>' : v.per !== null ? `<span class="${v.per <= 10 ? "r-value-low" : ""}">${fmt(v.per, 2)}배</span>` : "미제공";
  const pbr = v.capitalLoss ? '<span class="r-profit-loss">자본 확인 필요</span>' : v.pbr !== null ? `<span class="${v.pbr <= 1 ? "r-value-low" : ""}">${fmt(v.pbr, 2)}배</span>` : "미제공";
  return `<div class="r-valuation${metric ? " r-valuation-single" : ""}">${metric === "per" ? per : metric === "pbr" ? pbr : `PER ${per}<br>PBR ${pbr}`}</div><small>${v.source === "KIS" ? `KIS 시세 지표 · ${day(v.at)}` : v.source === "NAVER" ? v.basis === "quote" ? `NAVER 시세 지표 · ${time(v.at)}` : `NAVER 분기 기준 · ${period(v.at)}` : "시세·지표 확인 필요"}</small>`;
}

export function annualGrowthCell(record) {
  const d = record.discovery?.annualGrowth;
  const part = (field, label) => {
    const result = d?.[field]?.[1], recent = d?.[field]?.[0];
    const rowValues = result?.rows.map(row => fmt(row?.[field], 1)).join(" → ");
    const status = result?.pass === true ? "3개년 연속 증가" : recent?.pass === true ? "최근 2개년 증가" : recent?.complete ? "최근 연간 증가 미충족" : "비교자료 부족";
    return `<b class="${recent?.pass === true ? "r-ok" : ""}">${label} · ${status}</b><small>${rowValues || "미확인"}</small>`;
  };
  const years = d?.revenue[1]?.periods.map(period).join(" → ");
  return `${part("revenue", "매출")}${part("operatingIncome", "영업이익")}<small>${years || "확정 연간 확인 필요"} · 억원</small>`;
}

export function profitCell(record) {
  const p = profitEvidence(record);
  const amounts = row => `영업 <span class="${row?.operatingIncome < 0 ? "r-profit-loss" : ""}">${fmt(row?.operatingIncome, 1)}</span> · 순익 <span class="${row?.netIncome < 0 ? "r-profit-loss" : ""}">${fmt(row?.netIncome, 1)}</span>`;
  const annualLink = /^\d{6}$/.test(record.code || "") ? `<a href="https://m.stock.naver.com/domestic/stock/${record.code}/finance/annual" target="_blank" rel="noopener noreferrer">연간 ${period(p.annual?.period)}</a>` : `연간 ${period(p.annual?.period)}`;
  return `<b class="${p.pass === true ? "r-ok" : p.pass === false ? "r-profit-loss" : ""}">${p.pass === true ? "분기·4분기·연간 흑자" : p.pass === false ? "적자·손익 확인 필요" : "손익 자료 일부 부족"}</b><small>분기 ${period(p.quarter?.period)} · ${amounts(p.quarter)}</small><small>최근 4분기 · ${amounts(p.ttm)}</small><small>${annualLink} · ${amounts(p.annual)}</small><small>${record.financialSource === "KIS" ? "분기·4분기: KIS 원자료 · 연간: 억원" : "금액 단위: 억원"}</small>`;
}
