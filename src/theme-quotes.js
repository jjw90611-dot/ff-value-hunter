import { isCompletedSession, marketClock } from "../public/theme-engine.js";

const number = value => {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  const raw = String(value ?? "").replaceAll(",", "").trim();
  return /^[+-]?\d+(?:\.\d+)?$/.test(raw) ? Number(raw) : null;
};

export function parseThemeHistory(data, stock, now = Date.now()) {
  if (!Array.isArray(data)) throw new Error("일별 시세 응답 형식 오류");
  const clock = marketClock(stock.market, now), dates = new Set();
  const rows = data.flatMap(raw => {
    const date = String(raw.localTradedAt || "").slice(0, 10), close = number(raw.closePrice);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date || date > clock.date || !(close > 0) || dates.has(date)) return [];
    dates.add(date);
    const sign = raw.compareToPreviousPrice?.name;
    let changePct = number(raw.fluctuationsRatio);
    if (changePct !== null && ["FALLING", "LOWER_LIMIT"].includes(sign)) changePct = -Math.abs(changePct);
    return [{ date, close, changePct }];
  }).sort((a, b) => b.date.localeCompare(a.date));
  for (let i = 0; i < rows.length; i++) if (rows[i].changePct === null && rows[i + 1]?.close > 0) rows[i].changePct = (rows[i].close / rows[i + 1].close - 1) * 100;
  const history = rows.filter(row => isCompletedSession(row.date, stock.market, now)).slice(0, 8);
  if (!history.length) throw new Error("확인된 정규장 종가 없음");
  // US quotes always use completed regular sessions. Korean intraday prices are labeled separately.
  const latest = stock.market === "KR" ? rows[0] : history[0];
  return { market: stock.market, code: stock.code, source: "NAVER", currency: stock.market === "US" ? "USD" : "KRW", fetchedAt: new Date(now).toISOString(), history,
    latest: { ...latest, intraday: !isCompletedSession(latest.date, stock.market, now) } };
}

export async function fetchThemeQuote(stock, fetcher = fetch, now = Date.now()) {
  const base = stock.market === "US" ? "https://api.stock.naver.com/stock/" : "https://m.stock.naver.com/api/stock/";
  const response = await fetcher(`${base}${stock.code}/price`, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(10000) });
  if (!response.ok) throw new Error(`종가 제공처 연결 지연 (HTTP ${response.status})`);
  return parseThemeHistory(await response.json(), stock, now);
}
