const naver = "https://api.stock.naver.com";
const mobile = "https://m.stock.naver.com";
const tradingView = "https://scanner.tradingview.com/global/scan";

export const MARKET_INDICATORS = [
  { id: "sp500", name: "S&P 500", group: "미국 주요 지수", provider: "NAVER", code: ".INX", path: "/index/.INX/basic", unit: "pt" },
  { id: "nasdaq", name: "나스닥", group: "미국 주요 지수", provider: "NAVER", code: ".IXIC", path: "/index/.IXIC/basic", unit: "pt" },
  { id: "dow", name: "다우존스", group: "미국 주요 지수", provider: "NAVER", code: ".DJI", path: "/index/.DJI/basic", unit: "pt" },
  { id: "russell2000", name: "러셀2000", group: "미국 주요 지수", provider: "TRADINGVIEW", code: "TVC:RUT", currency: "USD", unit: "pt" },
  { id: "gold", name: "금 선물", group: "원자재 · 비트코인", provider: "TRADINGVIEW", code: "COMEX:GC1!", currency: "USD", unit: "USD/트로이온스" },
  { id: "silver", name: "은 선물", group: "원자재 · 비트코인", provider: "TRADINGVIEW", code: "COMEX:SI1!", currency: "USD", unit: "USD/트로이온스" },
  { id: "wti", name: "WTI 오일", group: "원자재 · 비트코인", provider: "TRADINGVIEW", code: "NYMEX:CL1!", currency: "USD", unit: "USD/배럴" },
  { id: "bitcoin", name: "비트코인", group: "원자재 · 비트코인", provider: "TRADINGVIEW", code: "CRYPTO:BTCUSD", currency: "USD", unit: "USD", basis: "전일 종가 대비 · UTC 일봉" },
  { id: "usdkrw", name: "원/달러", group: "환율 · 달러", provider: "NAVER", code: "FX_USDKRW", path: "/marketindex/exchange/FX_USDKRW", unit: "원/1달러" },
  { id: "usdjpy", name: "엔/달러", group: "환율 · 달러", provider: "TRADINGVIEW", code: "FX_IDC:USDJPY", currency: "JPY", unit: "엔/1달러" },
  { id: "jpykrw", name: "원/100엔", group: "환율 · 달러", provider: "NAVER", code: "FX_JPYKRW", path: "/marketindex/exchange/FX_JPYKRW", unit: "원/100엔" },
  { id: "dollar", name: "달러지수", group: "환율 · 달러", provider: "NAVER", code: ".DXY", path: "/marketindex/exchange/.DXY", unit: "pt" },
  { id: "us10y", name: "미국채 10년", group: "국채금리 · 한국 ETF", provider: "NAVER", code: "US10YT=RR", path: "/marketindex/bond/US10YT=RR", unit: "%", kind: "yield" },
  { id: "kr10y", name: "한국채 10년", group: "국채금리 · 한국 ETF", provider: "NAVER", code: "KR10YT=RR", path: "/marketindex/bond/KR10YT=RR", unit: "%", kind: "yield" },
  { id: "jp10y", name: "일본채 10년", group: "국채금리 · 한국 ETF", provider: "NAVER", code: "JP10YT=RR", path: "/marketindex/bond/JP10YT=RR", unit: "%", kind: "yield" },
  { id: "koru", name: "KORU", group: "국채금리 · 한국 ETF", provider: "NAVER", code: "KORU.K", path: "/stock/KORU.K/basic", unit: "USD", basis: "한국 주식 3배 레버리지 ETF · 정규장 기준" },
].map(item => ({ ...item, digits: item.kind === "yield" ? 3 : 2,
  url: item.provider === "TRADINGVIEW" ? `https://www.tradingview.com/symbols/${item.code.replace(":", "-")}/` : item.path.startsWith("/marketindex/") ? `${mobile}${item.path}` : `${mobile}/worldstock/${item.path.startsWith("/stock/") ? "stock" : "index"}/${item.code}/total` }));

function numeric(value) {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value !== "string" || !/^[+−-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?%?$/.test(value.trim())) return null;
  const result = Number(value.trim().replaceAll(",", "").replace("−", "-").replace("%", ""));
  return Number.isFinite(result) ? result : null;
}
function observation(time, now) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(time || "")) throw new Error("Missing observation time");
  const timestamp = Date.parse(time);
  if (!Number.isFinite(timestamp) || new Date(time.slice(0, 10)).toISOString().slice(0, 10) !== time.slice(0, 10) || timestamp > now + 300000) throw new Error("Invalid observation time");
  return new Date(timestamp).toISOString();
}
function priceCheck(value, definition) {
  if (value === null || (definition.kind !== "yield" && value <= 0)) throw new Error("Missing price");
}

export function parseNaverIndicator(data, definition, now = Date.now()) {
  const quote = data?.exchangeInfo || data;
  if (quote?.reutersCode !== definition.code) throw new Error("Indicator identity mismatch");
  const value = numeric(quote.closePrice); priceCheck(value, definition);
  const direction = quote.compareToPreviousPrice?.name || quote.fluctuationsType?.name;
  const sign = /FALLING|LOWER_LIMIT/.test(direction) ? -1 : /RISING|UPPER_LIMIT/.test(direction) ? 1 : null;
  const signed = n => n === null || sign === null ? n : Math.abs(n) * sign;
  const delay = numeric(quote.delayTime ?? quote.stockExchangeType?.delayTime);
  return { id: definition.id, value, change: signed(numeric(quote.compareToPreviousClosePrice ?? quote.fluctuations)), changePct: signed(numeric(quote.fluctuationsRatio)),
    observedAt: observation(quote.localTradedAt, now), fetchedAt: new Date(now).toISOString(), provider: "NAVER", marketStatus: ["OPEN", "CLOSE"].includes(quote.marketStatus) ? quote.marketStatus : null,
    delayMinutes: delay, priceType: quote.priceDataType || (quote.marketStatus === "CLOSE" ? "CLOSING_PRICE" : null), refreshFailed: false };
}

export function parseTradingViewIndicator(data, definition, now = Date.now()) {
  // Columns are fixed in the batch request below. "time" is the daily bar opening time,
  // not the quote timestamp; the UI must explicitly label the separate collection time.
  const row = data?.d;
  if (data?.s !== definition.code || !Array.isArray(row) || row[4] !== definition.currency) throw new Error("Indicator identity mismatch");
  const value = numeric(row[1]); priceCheck(value, definition);
  const seconds = numeric(row[6]); if (seconds === null) throw new Error("Missing observation time");
  const delay = /^delayed_streaming_(\d+)$/.exec(row[5]);
  return { id: definition.id, value, change: numeric(row[2]), changePct: numeric(row[3]), observedAt: null,
    periodAt: observation(new Date(seconds * 1000).toISOString(), now), fetchedAt: new Date(now).toISOString(), provider: "TRADINGVIEW", marketStatus: null,
    delayMinutes: delay ? +delay[1] / 60 : row[5] === "streaming" ? 0 : null, priceType: "PROVIDER_QUOTE", refreshFailed: false };
}

export async function collectMarketIndicators(previous = {}, fetcher = fetch, now = Date.now()) {
  const records = {}, failures = []; let next = 0;
  const batch = MARKET_INDICATORS.filter(d => d.provider === "TRADINGVIEW");
  const tasks = [...MARKET_INDICATORS.filter(d => d.provider === "NAVER").map(item => [item]), batch];
  const keep = (item, parsed) => {
    const old = previous[item.id];
    const outOfOrder = old?.observedAt && parsed.observedAt && Date.parse(old.observedAt) > Date.parse(parsed.observedAt)
      || old?.periodAt && parsed.periodAt && Date.parse(old.periodAt) > Date.parse(parsed.periodAt);
    records[item.id] = outOfOrder ? { ...old, refreshFailed: true } : parsed;
    if (outOfOrder) failures.push(item.id);
  };
  const preserve = (items, error) => {
    const reason = /^HTTP \d{3}$/.test(error.message) || ["Indicator identity mismatch", "Missing price", "Missing observation time", "Invalid observation time"].includes(error.message) ? error.message : error.name;
    console.warn(`Market indicators ${items.map(i => i.id).join(",")}: ${reason}`);
    for (const item of items) { failures.push(item.id); if (previous[item.id]) records[item.id] = { ...previous[item.id], refreshFailed: true }; }
  };
  await Promise.all(Array.from({ length: 4 }, async () => {
    while (next < tasks.length) {
      const items = tasks[next++], item = items[0];
      try {
        const isBatch = item.provider === "TRADINGVIEW";
        const response = await fetcher(isBatch ? tradingView : `${naver}${item.path}`, { headers: { accept: "application/json", ...(isBatch ? { "content-type": "application/json" } : {}) },
          ...(isBatch ? { method: "POST", body: JSON.stringify({ symbols: { tickers: items.map(d => d.code), query: { types: [] } }, columns: ["name", "close", "change_abs", "change", "currency", "update_mode", "time"] }) } : {}), signal: AbortSignal.timeout(6500) });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const data = await response.json();
        if (!isBatch) keep(item, parseNaverIndicator(data, item, now));
        else for (const entry of items) { try { keep(entry, parseTradingViewIndicator(data?.data?.find(r => r.s === entry.code), entry, now)); } catch (error) { preserve([entry], error); } }
      } catch (error) { preserve(items, error); }
    }
  }));
  return { version: 1, checkedAt: new Date(now).toISOString(), records, failures };
}
