// Shared, deterministic calculations. No network calls, secrets, or synthetic fallback data.
export const RADAR_VERSION = 1;
export const finite = (value) => value !== null && value !== undefined && String(value).trim() !== "" && Number.isFinite(Number(String(value).replaceAll(",", "")));
export const number = (value) => finite(value) ? Number(String(value).replaceAll(",", "")) : null;
const clamp = (v, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));
const round = (v, digits = 2) => Number.isFinite(v) ? Number(v.toFixed(digits)) : null;
const mean = (values) => values.length && values.every(Number.isFinite) ? values.reduce((a, b) => a + b, 0) / values.length : null;
const sum = (values) => values.every(Number.isFinite) ? values.reduce((a, b) => a + b, 0) : null;
const ratio = (a, b) => Number.isFinite(a) && b > 0 ? a / b : null;
const percent = (a, b) => b > 0 ? (a / b - 1) * 100 : null;

export function seoulDate(now = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit" }).format(now).replaceAll("-", "");
}

export function validDate(value) {
  if (!/^\d{8}$/.test(value)) return false;
  const date = new Date(`${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6)}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10).replaceAll("-", "") === value;
}

export function normalizeBars(rows, cutoff = seoulDate()) {
  const unique = new Map();
  for (const row of rows || []) {
    const bar = {
      date: String(row.stck_bsop_date ?? row.date ?? "").replaceAll("-", ""),
      open: number(row.stck_oprc ?? row.open), high: number(row.stck_hgpr ?? row.high),
      low: number(row.stck_lwpr ?? row.low), close: number(row.stck_clpr ?? row.close),
      volume: number(row.acml_vol ?? row.volume), value: number(row.acml_tr_pbmn ?? row.value),
    };
    if (!validDate(bar.date) || bar.date >= cutoff) continue;
    if (![bar.open, bar.high, bar.low, bar.close].every(v => v > 0) || !(bar.volume >= 0)) continue;
    if (bar.high < Math.max(bar.open, bar.close) || bar.low > Math.min(bar.open, bar.close) || bar.high < bar.low) continue;
    if (bar.value !== null && bar.value < 0) bar.value = null;
    unique.set(bar.date, bar);
  }
  return [...unique.values()].sort((a, b) => a.date.localeCompare(b.date));
}

function ema(values, period) {
  let current = null;
  return values.map((value, index) => {
    if (!Number.isFinite(value)) { current = null; return null; }
    if (current === null) {
      const window = values.slice(Math.max(0, index - period + 1), index + 1);
      if (window.length !== period || !window.every(Number.isFinite)) return null;
      current = mean(window);
    } else current += 2 / (period + 1) * (value - current);
    return current;
  });
}

export function indicators(bars) {
  const closes = bars.map(b => b.close);
  const macd12 = ema(closes, 12), macd26 = ema(closes, 26);
  const macd = closes.map((_, i) => macd12[i] !== null && macd26[i] !== null ? macd12[i] - macd26[i] : null);
  const signal = ema(macd, 9);
  let gain = 0, loss = 0, atr = null, obv = 0;
  return bars.map((bar, index) => {
    const prev = bars[index - 1];
    const delta = prev ? bar.close - prev.close : 0;
    if (index > 0 && index <= 14) { gain += Math.max(delta, 0) / 14; loss += Math.max(-delta, 0) / 14; }
    else if (index > 14) { gain = (gain * 13 + Math.max(delta, 0)) / 14; loss = (loss * 13 + Math.max(-delta, 0)) / 14; }
    const rsi = index < 14 ? null : gain === 0 && loss === 0 ? 50 : loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
    const tr = prev ? Math.max(bar.high - bar.low, Math.abs(bar.high - prev.close), Math.abs(bar.low - prev.close)) : bar.high - bar.low;
    if (index === 13) atr = mean(bars.slice(0, 14).map((b, i) => i ? Math.max(b.high - b.low, Math.abs(b.high - bars[i - 1].close), Math.abs(b.low - bars[i - 1].close)) : b.high - b.low));
    else if (index > 13) atr = (atr * 13 + tr) / 14;
    if (prev) obv += Math.sign(delta) * bar.volume;
    const result = { ...bar, rsi: round(rsi), macd: round(macd[index]), signal: round(signal[index]), atr: round(atr), obv };
    for (const n of [5, 10, 20, 60, 120, 200]) result[`ma${n}`] = index + 1 >= n ? round(mean(closes.slice(index + 1 - n, index + 1))) : null;
    const sample = closes.slice(Math.max(0, index - 19), index + 1);
    const deviation = sample.length === 20 ? Math.sqrt(mean(sample.map(v => (v - result.ma20) ** 2))) : null;
    result.bbUpper = deviation === null ? null : round(result.ma20 + 2 * deviation);
    result.bbLower = deviation === null ? null : round(result.ma20 - 2 * deviation);
    return result;
  });
}

export function normalizeFlows(rows, bars) {
  const lastDate = bars.at(-1)?.date;
  const byDate = new Map();
  for (const row of rows || []) {
    const date = String(row.stck_bsop_date || "");
    if (!validDate(date) || !lastDate || date > lastDate) continue;
    byDate.set(date, { date, foreign: number(row.frgn_ntby_qty), institution: number(row.orgn_ntby_qty), individual: number(row.prsn_ntby_qty) });
  }
  const aligned = bars.slice(-20).map(bar => byDate.get(bar.date) || { date: bar.date, foreign: null, institution: null, individual: null });
  const totals = {};
  for (const [key, field] of [["foreign", "foreign"], ["institution", "institution"], ["individual", "individual"]]) {
    for (const n of [1, 5, 20]) {
      const slice = aligned.slice(-n);
      totals[`${key}${n}`] = slice.length === n ? sum(slice.map(row => row[field])) : null;
    }
  }
  return { ...totals, rows: aligned, complete: aligned.length === 20 && aligned.every(row => row.foreign !== null && row.institution !== null), asOf: lastDate, unit: "주", provisional: true };
}

export function analyzeSnapshot({ code, name, bars: input, investors = [], quote = {}, now = new Date() }) {
  const bars = normalizeBars(input, seoulDate(now));
  const series = indicators(bars);
  const latest = series.at(-1);
  if (!latest) throw new Error("완료된 유효 일봉이 없습니다.");
  const prior20 = bars.slice(-21, -1), prior5 = bars.slice(-6, -1);
  const flow = normalizeFlows(investors, bars);
  const volumeRatio = prior20.length === 20 ? ratio(latest.volume, mean(prior20.map(b => b.volume))) : null;
  const valueRatio = prior20.length === 20 ? ratio(latest.value, mean(prior20.map(b => b.value))) : null;
  const valueRatio5 = prior5.length === 5 ? ratio(latest.value, mean(prior5.map(b => b.value))) : null;
  const return1 = bars.length > 1 ? percent(latest.close, bars.at(-2).close) : null;
  const return5 = bars.length > 5 ? percent(latest.close, bars.at(-6).close) : null;
  const range = latest.high - latest.low;
  const upperWick = range > 0 ? (latest.high - Math.max(latest.close, latest.open)) / range : 0;
  const risks = [];
  if (latest.rsi !== null && latest.rsi >= 75) risks.push("RSI 과열");
  if (return5 !== null && return5 >= 25) risks.push("5거래일 급등");
  if (upperWick > 0.5 && volumeRatio >= 2) risks.push("거래량 동반 긴 윗꼬리");
  if (return1 < -3 && volumeRatio >= 2) risks.push("거래량 동반 하락");
  if (latest.ma60 !== null && latest.close < latest.ma60) risks.push("60일선 하회");
  if (latest.volume === 0) risks.push("거래량 0 · 거래정지 여부 확인");
  const issues = [];
  if (bars.length < 61) issues.push("61개 이상 완료 일봉 필요");
  if (volumeRatio === null || valueRatio === null || valueRatio5 === null) issues.push("비교 가능한 실제 거래량·거래대금 부족");
  if (!flow.complete) issues.push("일봉과 일치하는 20거래일 외국인·기관 수급 부족");
  const volumes5 = sum(bars.slice(-5).map(b => b.volume));
  const parts = {
    flow: flow.complete && volumes5 > 0 ? round(
      10 * clamp(flow.foreign5 / volumes5 / 0.1) + 10 * clamp(flow.institution5 / volumes5 / 0.1)
      + 5 * (flow.rows.slice(-5).filter(row => row.foreign > 0 || row.institution > 0).length / 5)
      + (flow.foreign5 > 0 && flow.institution5 > 0 ? 5 : 0)) : null,
    trading: valueRatio !== null && volumeRatio !== null && valueRatio5 !== null ? round(10 * clamp(valueRatio / 3) + 10 * clamp(volumeRatio / 3) + 5 * clamp(valueRatio5 / 2)) : null,
    technical: bars.length >= 61 ? round(
      (latest.close > latest.ma20 ? 5 : 0) + (latest.ma20 > latest.ma60 ? 5 : 0)
      + (latest.close > Math.max(...prior20.map(b => b.high)) ? 5 : 0)
      + (latest.rsi >= 45 && latest.rsi <= 70 ? 5 : 0)
      + (latest.macd !== null && latest.signal !== null && latest.macd > latest.signal ? 5 : 0)) : null,
    theme: null,
  };
  const penalty = Math.min(30, risks.length * 5);
  return {
    code, name: name || quote.hts_kor_isnm || code, asOf: latest.date, fetchedAt: now.toISOString(), source: "한국투자증권 Open API · KRX 시장",
    priceType: "당일 제외 수정주가 일봉", flowType: "KIS 제공 일별 잠정 수급 · 확정 여부 미보장",
    close: latest.close, currentPrice: number(quote.stck_prpr), currentChange: number(quote.prdy_ctrt),
    marketCap: number(quote.hts_avls) === null ? null : number(quote.hts_avls) * 1e8,
    return1: round(return1), return5: round(return5), volume: latest.volume, value: latest.value,
    volumeRatio: round(volumeRatio), valueRatio: round(valueRatio), valueRatio5: round(valueRatio5),
    flow, technical: latest, series, parts, penalty, risks, issues, score: null, themes: [],
    partialScore: round(Math.max(0, Object.values(parts).filter(Number.isFinite).reduce((a, b) => a + b, 0) - penalty)),
    availablePoints: Object.entries(parts).reduce((n, [key, value]) => n + (value === null ? 0 : { flow: 30, trading: 25, technical: 25, theme: 20 }[key]), 0),
  };
}

export function rankThemes(snapshots, mapping, previous = []) {
  const asOf = snapshots.map(s => s.asOf).sort().at(-1) || null;
  const active = snapshots.filter(s => s.asOf === asOf);
  const themes = [...new Set(mapping.map(row => row.theme))];
  return themes.map(name => {
    const codes = new Set(mapping.filter(row => row.theme === name).map(row => row.code));
    const members = active.filter(s => codes.has(s.code));
    const complete = members.length >= 2 && members.every(s => s.flow.complete && s.value !== null && s.valueRatio !== null && s.return1 !== null);
    const change = mean(members.map(s => s.return1));
    const breadth = members.length ? members.filter(s => s.return1 > 0).length / members.length : null;
    const valueRatio = mean(members.map(s => s.valueRatio));
    const joint = members.length ? members.filter(s => s.flow.foreign5 > 0 && s.flow.institution5 > 0).length / members.length : null;
    const score = complete ? round(50 * clamp(valueRatio / 3) + 25 * breadth + 25 * joint) : null;
    const value = members.length ? sum(members.map(s => s.value)) : null;
    const concentration = value > 0 ? Math.max(...members.map(s => s.value)) / value : null;
    let status = "데이터 부족";
    if (score !== null) {
      if (members.some(s => s.risks.includes("5거래일 급등")) || change >= 8) status = "과열 주의";
      else if (joint >= 0.5 && valueRatio >= 1.5) status = "강한 수급";
      else if (valueRatio >= 1.5 && change >= 0) status = "자금 유입 관찰";
      else if (breadth >= 0.6 && change > 0) status = "상승 추세";
      else if (change < 0 && valueRatio >= 1.2) status = "자금 유출 주의";
      else status = "추가 관찰";
    }
    return { name, score, value, valueRatio: round(valueRatio), change: round(change), breadth: round(breadth === null ? null : breadth * 100), concentration: round(concentration === null ? null : concentration * 100),
      count: members.length, total: codes.size, asOf, status, leader: [...members].sort((a, b) => (b.value ?? -1) - (a.value ?? -1))[0]?.code || null,
      previousRank: previous.find(t => t.name === name)?.rank || null };
  }).sort((a, b) => (b.score ?? -1) - (a.score ?? -1) || (b.value ?? -1) - (a.value ?? -1)).map((t, i) => ({ ...t, rank: t.score === null ? null : i + 1 }));
}

export function scoreUniverse(snapshots, mapping, previous = []) {
  const themes = rankThemes(snapshots, mapping, previous);
  const asOf = snapshots.map(s => s.asOf).sort().at(-1);
  const stocks = snapshots.map(s => {
    const names = [...new Set(mapping.filter(row => row.code === s.code).map(row => row.theme))];
    const eligible = themes.filter(t => names.includes(t.name) && t.score !== null && t.asOf === s.asOf);
    const themePoints = eligible.length ? round(Math.max(...eligible.map(t => t.score)) / 5) : null;
    const parts = { ...s.parts, theme: themePoints };
    const availablePoints = Object.entries(parts).reduce((n, [key, value]) => n + (value === null ? 0 : { flow: 30, trading: 25, technical: 25, theme: 20 }[key]), 0);
    const partialScore = round(Math.max(0, Object.values(parts).filter(Number.isFinite).reduce((a, b) => a + b, 0) - s.penalty));
    const score = availablePoints === 100 && s.issues.length === 0 && s.asOf === asOf ? partialScore : null;
    let category = "추가 관찰";
    if (s.risks.length >= 2) category = "위험 주의";
    else if (eligible.some(t => t.leader === s.code) && s.return1 > 0 && s.flow.foreign5 > 0 && s.flow.institution5 > 0 && s.close > s.technical.ma20) category = "선도 후보";
    else if (s.volumeRatio >= 1.5 && s.valueRatio >= 1.5 && s.return5 < 10 && (s.flow.foreign5 > 0 || s.flow.institution5 > 0)) category = "수급 초기";
    else if (eligible.some(t => s.return1 < t.change) && s.volumeRatio >= 1.2 && (s.flow.foreign5 > 0 || s.flow.institution5 > 0)) category = "후발 관찰";
    return { ...s, themes: names, parts, availablePoints, partialScore, score, category, stale: s.asOf !== asOf };
  }).sort((a, b) => (b.score ?? -1) - (a.score ?? -1) || b.partialScore - a.partialScore);
  return { stocks, themes, asOf };
}

export function parseThemeCsv(text) {
  if (text.length > 300_000) throw new Error("CSV는 300KB 이하로 등록하세요.");
  const records = []; let row = [], cell = "", quoted = false;
  text = text.replace(/^\uFEFF/, "");
  for (let i = 0; i <= text.length; i++) {
    const c = text[i] ?? "\n";
    if (c === '"') {
      if (quoted && text[i + 1] === '"') { cell += '"'; i++; }
      else if (quoted || cell === "") quoted = !quoted;
      else throw new Error("CSV 따옴표 형식이 잘못되었습니다.");
    } else if (!quoted && (c === "," || c === "\n")) {
      row.push(cell.replace(/\r$/, "").trim()); cell = "";
      if (c === "\n") { if (row.some(Boolean)) records.push(row); row = []; }
    } else cell += c;
  }
  if (quoted) throw new Error("CSV 따옴표가 닫히지 않았습니다.");
  const header = records.shift();
  if (!header || header.join(",") !== "code,name,theme") throw new Error("CSV 헤더는 code,name,theme 순서여야 합니다.");
  if (!records.length || records.length > 1000) throw new Error("CSV는 1~1,000행이어야 합니다.");
  const seen = new Set();
  return records.map((r, i) => {
    if (r.length !== 3 || !/^\d{6}$/.test(r[0]) || !r[1] || !r[2] || r[1].length > 80 || r[2].length > 60) throw new Error(`CSV ${i + 2}행: 6자리 종목코드·종목명·테마를 확인하세요.`);
    const key = `${r[0]}:${r[2]}`;
    if (seen.has(key)) return null;
    seen.add(key);
    return { code: r[0], name: r[1], theme: r[2] };
  }).filter(Boolean);
}

export function csvText(headers, rows) {
  const escape = value => {
    let s = String(value ?? "");
    if (/^[\s]*[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = "'" + s;
    return '"' + s.replaceAll('"', '""') + '"';
  };
  return "\uFEFF" + [headers, ...rows].map(row => row.map(escape).join(",")).join("\r\n");
}

export function backtest(input, options = {}) {
  const { initial = 10_000_000, cost = 0.003, maxHold = 20, minVolumeRatio = 1.5, start = "00000000", end = "99999999" } = options;
  if (!(initial > 0 && initial <= 1e12) || !(cost >= 0 && cost <= 0.1) || !Number.isInteger(maxHold) || maxHold < 1 || maxHold > 120 || !(minVolumeRatio >= 0.5 && minVolumeRatio <= 10)) throw new Error("백테스트 입력값 범위를 확인하세요.");
  const bars = normalizeBars(input), series = indicators(bars);
  const eligible = bars.map((b, i) => i >= 61 && b.date >= start && b.date <= end ? i : -1).filter(i => i >= 0);
  if (eligible.length < 2) throw new Error("준비 구간 61일 이후, 최소 2거래일의 검증 데이터가 필요합니다.");
  let cash = initial, units = 0, entry = null, peak = initial, mdd = 0;
  const equity = [], trades = [];
  const fee = cost / 2;
  const closePosition = (bar, price, reason) => {
    const proceeds = units * price * (1 - fee);
    trades.push({ entryDate: entry.date, exitDate: bar.date, entry: entry.price, exit: price, returnPct: round((proceeds / entry.capital - 1) * 100), reason });
    cash = proceeds; units = 0; entry = null;
  };
  const first = bars[eligible[0]];
  const buyHoldUnits = first.volume > 0 ? initial / (first.open * (1 + fee)) : null;
  if (buyHoldUnits === null) throw new Error("검증 시작일 거래량이 0이라 비교전략을 체결할 수 없습니다.");
  for (const i of eligible) {
    const bar = bars[i], prev = series[i - 1];
    const averageVolume = mean(bars.slice(i - 21, i - 1).map(b => b.volume));
    const volumeRatio = ratio(prev.volume, averageVolume);
    // The signal only uses the preceding completed candle. Orders execute at this open.
    if (bar.volume > 0) {
      if (units > 0 && (prev.close < prev.ma20 || i - entry.index >= maxHold)) closePosition(bar, bar.open, prev.close < prev.ma20 ? "20일선 하회 후 다음 시가" : "최대 보유기간 후 시가");
      else if (!units && prev.close > prev.ma20 && prev.ma20 > prev.ma60 && volumeRatio >= minVolumeRatio) {
        entry = { date: bar.date, price: bar.open, index: i, capital: cash };
        units = cash / (bar.open * (1 + fee)); cash = 0;
      }
    }
    if (i === eligible.at(-1) && units && bar.volume > 0) closePosition(bar, bar.close, "검증 종료일 종가 청산");
    const value = cash + units * bar.close * (1 - fee);
    peak = Math.max(peak, value); mdd = Math.min(mdd, value / peak - 1);
    equity.push({ date: bar.date, value: round(value), buyHold: round(buyHoldUnits * bar.close * (1 - fee)) });
  }
  return { initial, final: equity.at(-1).value, returnPct: round((equity.at(-1).value / initial - 1) * 100), buyHoldPct: round((equity.at(-1).buyHold / initial - 1) * 100), mdd: round(mdd * 100),
    winRate: trades.length ? round(trades.filter(t => t.returnPct > 0).length / trades.length * 100) : null,
    trades, equity, start: first.date, end: bars[eligible.at(-1)].date, unliquidated: units > 0,
    assumptions: "수정주가 단일 종목 · 전일 MA20/60 + 거래량 신호 → 다음 거래일 시가 · 왕복비용 양방향 반영 · 종료일 종가 청산 · 소수점 수량 허용 · 가격·거래량 전략만 검증",
  };
}
