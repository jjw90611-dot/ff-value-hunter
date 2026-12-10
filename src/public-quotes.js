import { foreignTotals } from "../public/screener-engine.js";
import { mergeMarketRecord, validPrice, validRange } from "../public/market-data.js";
import { seoulDate, validDate } from "../public/radar-engine.js";

const numeric = (value, unit = "") => {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  const raw = String(value ?? "").trim().replaceAll(",", "").replace(unit, "");
  return /^[+-]?\d+(?:\.\d+)?$/.test(raw) ? Number(raw) : null;
};
const check = (data, code) => { if (data?.itemCode !== code || data?.stockEndType !== "stock") throw new Error("공개 시세 종목 불일치"); };

export function parsePublicQuote(basic, integration, code, now = new Date()) {
  const record = { code, quoteSource: "NAVER", quoteAt: now.toISOString(), rangeSource: "NAVER", rangeAt: now.toISOString() };
  if (basic) {
    check(basic, code);
    record.price = numeric(basic.closePrice); record.quoteAsOf = Number.isFinite(Date.parse(basic.localTradedAt)) && Date.parse(basic.localTradedAt) <= +now + 60000 ? basic.localTradedAt : null;
    record.marketStatus = basic.marketStatus;
  }
  if (integration) {
    check(integration, code);
    const values = new Map((integration.totalInfos || []).map(row => [row.code, row]));
    const value = (key, unit = "") => numeric(values.get(key)?.value, unit);
    const adjusted = { low52: value("lowPriceOf52WeeksAdjusted"), high52: value("highPriceOf52WeeksAdjusted") };
    const plain = { low52: value("lowPriceOf52Weeks"), high52: value("highPriceOf52Weeks") };
    if (validRange(adjusted)) { Object.assign(record, adjusted); record.rangeBasis = "adjusted"; }
    else if (validRange(plain)) { Object.assign(record, plain); record.rangeBasis = "unadjusted"; }
    record.quoteValuation = { per: value("per", "배"), pbr: value("pbr", "배"), eps: value("eps", "원"), bps: value("bps", "원"), source: "NAVER", period: values.get("per")?.valueDesc?.replaceAll(".", "") || null };
    const trend = (integration.dealTrendInfos || []).filter(row => row.itemCode === code && validDate(row.bizdate)).map(row => ({ stck_bsop_date: row.bizdate, frgn_ntby_qty: row.foreignerPureBuyQuant }));
    Object.assign(record, foreignTotals(trend, seoulDate(now)), { foreignAt: now.toISOString(), foreignSource: "NAVER" });
    record.foreignLoaded = Number.isFinite(record.foreign5);
  }
  record.quoteLoaded = validPrice(record);
  return mergeMarketRecord({}, record);
}

export async function fetchPublicQuote(code, fetcher = fetch) {
  if (!/^\d{6}$/.test(code)) throw new Error("종목코드 오류");
  const load = async type => {
    const response = await fetcher(`https://m.stock.naver.com/api/stock/${code}/${type}`, { signal: AbortSignal.timeout(10000), headers: { accept: "application/json" } });
    if (!response.ok) throw Object.assign(new Error(`공개 시세 HTTP ${response.status}`), { httpStatus: response.status });
    return response.json();
  };
  const results = await Promise.allSettled([load("basic"), load("integration")]);
  if (results.every(r => r.status === "rejected")) throw new Error("공개 시세 연결 실패");
  const record = parsePublicQuote(...results.map(r => r.status === "fulfilled" ? r.value : null), code);
  if (!validPrice(record) && !validRange(record)) throw new Error("공개 시세 가격 미제공");
  record.marketErrors = results.flatMap((r, i) => r.status === "rejected" ? [i ? "52주·수급 제공처 연결 보류" : "현재가 제공처 연결 보류"] : []);
  return record;
}
