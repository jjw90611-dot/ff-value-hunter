import { indicators, validDate } from "./radar-engine.js";
import { marketClock } from "./theme-engine.js";

export const CHART_VERSION = 1;
export const BOX_WIDTHS = [6, 8, 10, 12, 15, 20];
const finite = Number.isFinite, mean = a => a.length && a.every(finite) ? a.reduce((x, y) => x + y, 0) / a.length : null;
const round = n => finite(n) ? +n.toFixed(3) : null;
export const chartCode = code => /^\d{4}[A-Z0-9]{2}$/.test(code || "");
export const chartNaverUrl = code => chartCode(code) ? `https://m.stock.naver.com/domestic/stock/${code}/total` : null;
export const chartShard = code => `s${String([...code].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 64, 0)).padStart(2, "0")}.json`;
export function chartStale(record, now = Date.now()) {
  const checked = Date.parse(record?.fetchedAt), last = record?.asOf || record?.bars?.at(-1)?.[0];
  if (!finite(checked) || checked > now + 300000 || !validDate(last)) return true;
  const clock = marketClock("KR", now), today = clock.date, checkedDate = marketClock("KR", checked).date;
  const lastTime = Date.parse(`${last.slice(0, 4)}-${last.slice(4, 6)}-${last.slice(6)}T15:30:00+09:00`);
  if (now - lastTime > 7 * 86400000 || now - checked > 10 * 86400000) return true;
  let missed = 0;
  for (let day = Date.parse(checkedDate) + 86400000; day <= Date.parse(today); day += 86400000) {
    const date = new Date(day), weekday = date.getUTCDay(), current = date.toISOString().slice(0, 10);
    if (weekday && weekday !== 6 && (current < today || clock.minutes >= 1240)) missed++;
  }
  return missed >= 2;
}
export function mergeChartRecord(previous, incoming) {
  if (!previous) return incoming;
  if (Date.parse(previous.fetchedAt) > Date.parse(incoming.fetchedAt)) return previous;
  const bars = new Map((previous.bars || []).map(b => [b[0], b])), flows = new Map((previous.flows || []).map(r => [r[0], r]));
  for (const row of incoming.bars || []) bars.set(row[0], row);
  for (const row of incoming.flows || []) { const old = flows.get(row[0]); flows.set(row[0], [row[0], finite(row[1]) ? row[1] : old?.[1] ?? null, finite(row[2]) ? row[2] : old?.[2] ?? null]); }
  return { ...previous, ...incoming, flowFetchedAt: incoming.flows?.length ? incoming.flowFetchedAt || incoming.fetchedAt : previous.flowFetchedAt || previous.fetchedAt, bars: [...bars.values()].sort((a, b) => a[0].localeCompare(b[0])).slice(-180), flows: [...flows.values()].sort((a, b) => a[0].localeCompare(b[0])).slice(-61) };
}
export function chartDateAllowed(date, now = Date.now()) {
  if (!validDate(date)) return false;
  const clock = marketClock("KR", now), today = clock.date.replaceAll("-", ""), weekday = new Date(`${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6)}`).getUTCDay();
  return weekday !== 0 && weekday !== 6 && (date < today || (date === today && clock.minutes >= 1240));
}
export function unpackChart(record) {
  return (record?.bars || []).map(b => Array.isArray(b) ? { date: b[0], open: b[1], high: b[2], low: b[3], close: b[4], volume: b[5] } : b);
}
export function alignedFlows(record, bars = unpackChart(record), limit = 60) {
  const map = new Map((record?.flows || []).map(r => { const row = Array.isArray(r) ? { date: r[0], foreign: r[1], institution: r[2] } : r; return [row.date, row]; }));
  return bars.slice(-limit).map(b => ({ date: b.date, foreign: null, institution: null, ...(map.get(b.date) || {}) }));
}
export function flowMetrics(rows, field, periods = [5, 20, 60]) {
  const result = { asOf: rows.at(-1)?.date || null, periods: {}, streak: null };
  for (const days of periods) {
    const part = rows.slice(-days), known = part.filter(r => finite(r[field])), complete = part.length === days && known.length === days;
    result.periods[days] = { days, known: known.length, complete, net: complete ? known.reduce((s, r) => s + r[field], 0) : null,
      positiveNet: complete ? known.reduce((s, r) => s + Math.max(0, r[field]), 0) : null, negativeNet: complete ? known.reduce((s, r) => s + Math.max(0, -r[field]), 0) : null,
      buyDays: complete ? known.filter(r => r[field] > 0).length : null, sellDays: complete ? known.filter(r => r[field] < 0).length : null };
  }
  const last = rows.at(-1)?.[field];
  if (finite(last)) {
    const direction = Math.sign(last); let days = 0;
    for (const row of [...rows].reverse()) { if (!finite(row[field]) || Math.sign(row[field]) !== direction || !direction) break; days++; }
    result.streak = { direction, days, atLeast: days > 0 && days === rows.length };
  }
  return result;
}
const touches = (bars, test) => { let count = 0, prior = -10; bars.forEach((b, i) => { if (test(b) && i - prior >= 3) { count++; prior = i; } }); return count; };
export function detectBox(bars, maxWidth = 12) {
  const prior = bars.slice(0, -1).slice(-90); let best = null;
  for (let days = 20; days <= prior.length; days++) {
    const part = prior.slice(-days), support = Math.min(...part.map(b => b.low)), resistance = Math.max(...part.map(b => b.high)), widthPct = (resistance / support - 1) * 100;
    if (widthPct > maxWidth) break;
    if (widthPct < .8 || part.filter(b => b.volume > 0).length < days * .9) continue;
    const band = Math.min((resistance - support) * .18, support * .018), lowerTouches = touches(part, b => b.low <= support + band), upperTouches = touches(part, b => b.high >= resistance - band);
    const third = Math.max(3, Math.floor(days / 3)), drift = (mean(part.slice(-third).map(b => b.close)) / mean(part.slice(0, third).map(b => b.close)) - 1) * 100;
    if (Math.abs(drift) > Math.min(6, widthPct * .6) || lowerTouches < 2 || upperTouches < 2) continue;
    best = { days, support, resistance, widthPct: round(widthPct), lowerTouches, upperTouches, start: part[0].date, end: part.at(-1).date, band: round(band), driftPct: round(drift) };
  }
  return best;
}
function setupFor(box, bars, series, flows, safe) {
  if (!box) return null;
  const last = bars.at(-1), latest = series.at(-1), before = series.at(-6), last10 = bars.slice(-10), old10 = bars.slice(-20, -10), oldVolume = mean(bars.slice(-41, -21).map(b => b.volume)), boxVolume = mean(bars.slice(-21, -1).map(b => b.volume));
  const volumeRatio = boxVolume > 0 ? last.volume / boxVolume : null, position = (last.close - box.support) / (box.resistance - box.support);
  const state = last.close < box.support * .985 ? "broken" : last.close > box.resistance * 1.04 ? "extended" : last.close > box.resistance * 1.003 ? "breakout" : last.close >= box.resistance * .97 ? "upper" : last.close <= box.support * 1.03 ? "support" : "inside";
  const conditions = [
    ["box", "20거래일 이상 반복 지지·저항", true, 25],
    ["ma20Up", "20일선이 5거래일 전보다 상승", finite(before?.ma20) && latest.ma20 > before.ma20, 15],
    ["above20", "종가가 20일선 이상", finite(latest.ma20) && last.close >= latest.ma20, 10],
    ["maOrder", "20일선이 60일선 이상", finite(latest.ma60) && latest.ma20 >= latest.ma60, 10],
    ["higherLows", "최근 10일 저점이 이전 10일보다 상승", last10.length === 10 && old10.length === 10 && Math.min(...last10.map(b => b.low)) > Math.min(...old10.map(b => b.low)), 10],
    ["upper", "종가가 박스 상단 35% 이내", position >= .65 && position <= 1.15, 5],
    ["dryup", "박스 구간 거래량이 이전 20일보다 감소", oldVolume > 0 && boxVolume < oldVolume * .85, 5],
    ["foreign", "외국인 최근 5일 순매수", flows.foreign.periods[5].net > 0, 5],
    ["institution", "기관 최근 5일 순매수", flows.institution.periods[5].net > 0, 5],
    ["breakoutVolume", "박스 돌파와 거래량 1.3배 이상", state === "breakout" && volumeRatio >= 1.3, 10],
  ].map(([id, label, passed, points]) => ({ id, label, passed, points }));
  const score = conditions.reduce((s, c) => s + (c.passed ? c.points : 0), 0), upward = safe && score >= 65 && conditions[1].passed && conditions[2].passed && !["broken", "extended"].includes(state);
  return { ...box, state, score, upward, position: round(position), supportDistancePct: round((last.close / box.support - 1) * 100), resistanceDistancePct: round((box.resistance / last.close - 1) * 100), volumeRatio: round(volumeRatio), conditions };
}
export function analyzeChart(record, stock, now = Date.now()) {
  const bars = unpackChart(record).filter(b => chartDateAllowed(b.date, now)), series = indicators(bars), last = bars.at(-1), previous = bars.at(-2), rows = alignedFlows(record, bars);
  const flows = { foreign: flowMetrics(rows, "foreign"), institution: flowMetrics(rows, "institution"), asOf: last?.date || null };
  const issues = [...(record?.issues || [])];
  const stale = chartStale({ ...record, asOf: last?.date }, now);
  const discontinuity = bars.slice(-65).some((b, i, a) => i > 0 && (b.close / a[i - 1].close > 1.35 || b.close / a[i - 1].close < .65));
  if (bars.length < 65) issues.push("65거래일 이력 부족");
  if (discontinuity) issues.push("가격 불연속 · 기업행동 확인 필요");
  if (stale) issues.push("이전 자료 · 최신 확인 필요");
  if (stock.risk?.suspended || !(last?.volume > 0)) issues.push("거래정지·무거래 확인 필요");
  if (stock.risk?.managed || stock.risk?.liquidation) issues.push("관리·정리매매 확인 필요");
  const safe = bars.length >= 65 && !stale && !discontinuity && last?.volume > 0 && !stock.risk?.suspended && !stock.risk?.managed && !stock.risk?.liquidation;
  return { code: stock.code, name: stock.name, market: stock.market, risk: stock.risk, fetchedAt: record?.fetchedAt || null, asOf: last?.date || null, barsCount: bars.length,
    close: last?.close || null, changePct: previous?.close > 0 ? round((last.close / previous.close - 1) * 100) : null,
    ma20: series.at(-1)?.ma20 ?? null, ma60: series.at(-1)?.ma60 ?? null, flows, safe, stale, issues: [...new Set(issues)],
    setups: Object.fromEntries(BOX_WIDTHS.map(width => [width, setupFor(detectBox(bars, width), bars, series, flows, safe)])) };
}
export function chartRows(snapshot, directory, options = {}, now = Date.now()) {
  const { search = "", market = "", minDays = 20, width = 12, mode = "upward", flow = "", sort = "score" } = options;
  const term = search.trim().toLowerCase(), latest = Object.values(snapshot.records || {}).map(r => r.asOf || "").sort().at(-1);
  return directory.filter(s => !market || s.market === market).map(stock => {
    const record = snapshot.records?.[stock.code], setup = record?.setups?.[width] || null;
    const expired = chartStale(record, now);
    return { ...stock, ...record, setup, current: !expired && record.asOf === latest, upward: !expired && record?.asOf === latest && Boolean(setup?.upward), loaded: Boolean(record?.barsCount), url: chartNaverUrl(stock.code) };
  }).filter(r => (!term || `${r.name} ${r.code}`.toLowerCase().includes(term)) && (mode === "all" || (r.setup?.days >= +minDays && (mode !== "upward" || r.upward)))
    && (!flow || (flow === "joint" ? r.flows?.foreign.periods[20].net > 0 && r.flows?.institution.periods[20].net > 0 : flow === "foreign" ? r.flows?.foreign.streak?.direction === 1 && r.flows.foreign.streak.days >= 3 : flow === "institution" ? r.flows?.institution.streak?.direction === 1 && r.flows.institution.streak.days >= 3 : true)))
    .sort((a, b) => {
      if (sort === "name") return a.name.localeCompare(b.name, "ko");
      const value = r => sort === "days" ? r.setup?.days : sort === "foreign" ? r.flows?.foreign.periods[20].net : sort === "institution" ? r.flows?.institution.periods[20].net : r.setup?.score;
      const x = value(a), y = value(b); return finite(x) && finite(y) ? y - x || a.code.localeCompare(b.code) : finite(x) ? -1 : finite(y) ? 1 : a.code.localeCompare(b.code);
    });
}
