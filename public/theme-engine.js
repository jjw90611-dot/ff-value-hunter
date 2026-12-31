const finite = Number.isFinite;
export const stockKey = stock => `${stock.market}:${stock.code}`;
export const naverStockUrl = stock => stock.market === "KR" && /^\d{4}[A-Z0-9]{2}$/.test(stock.code) ? `https://m.stock.naver.com/domestic/stock/${stock.code}/total`
  : stock.market === "US" && /^[A-Z][A-Z0-9-]{0,9}(?:\.[A-Z])?$/.test(stock.code) ? `https://m.stock.naver.com/worldstock/stock/${stock.code}/total` : null;

const clockFormatters = Object.fromEntries(["US", "KR"].map(market => [market, new Intl.DateTimeFormat("en-CA", { timeZone: market === "US" ? "America/New_York" : "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })]));
const clockCache = {};

export function marketClock(market, now = Date.now()) {
  if (clockCache[market]?.now === now) return clockCache[market].value;
  const parts = Object.fromEntries(clockFormatters[market].formatToParts(new Date(now)).map(p => [p.type, p.value]));
  const value = { date: `${parts.year}-${parts.month}-${parts.day}`, minutes: +parts.hour * 60 + +parts.minute };
  clockCache[market] = { now, value }; return value;
}

export function isCompletedSession(date, market, now = Date.now()) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || "") || !finite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date) return false;
  const day = new Date(date).getUTCDay(), clock = marketClock(market, now);
  return day !== 0 && day !== 6 && (date < clock.date || (date === clock.date && clock.minutes >= (market === "US" ? 970 : 940)));
}

export function mergeThemeRecords(previous = {}, incoming = []) {
  const result = { ...previous };
  for (const record of incoming) {
    if (!record || !["US", "KR"].includes(record.market) || !Array.isArray(record.history)) continue;
    const key = stockKey(record), old = result[key];
    if (old && Date.parse(old.fetchedAt) > Date.parse(record.fetchedAt)) continue;
    // A partial response cannot erase a previously confirmed session.
    const history = new Map((old?.history || []).map(row => [row.date, row]));
    for (const row of record.history) if (finite(row.close) && row.close > 0 && /^\d{4}-\d{2}-\d{2}$/.test(row.date)) history.set(row.date, row);
    result[key] = { ...old, ...record, history: [...history.values()].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 8) };
  }
  return result;
}

export function themeMarketSession(records, market, now = Date.now()) {
  const marketRecords = Object.values(records).filter(r => r.market === market);
  const dates = marketRecords.flatMap(r => (r.history || []).filter(row => isCompletedSession(row.date, market, now) && row.close > 0).map(row => row.date));
  const date = dates.sort().at(-1) || null;
  const checkedAt = Math.max(0, ...marketRecords.map(r => Date.parse(r.fetchedAt)).filter(finite));
  return { date, stale: !date || now - checkedAt > 36 * 3600000 || Date.parse(marketClock(market, now).date) - Date.parse(date) > 7 * 86400000 };
}

export function themeStockRow(stock, records, date, now = Date.now()) {
  const record = records[stockKey(stock)], history = record?.history || [];
  const close = history.find(row => row.date === date) || null;
  const index = close ? history.indexOf(close) : -1, prior = index >= 0 ? history[index + 5] : null;
  const weekChange = prior?.close > 0 && close?.close > 0 ? (close.close / prior.close - 1) * 100 : null;
  const checked = Date.parse(record?.fetchedAt), stale = !finite(checked) || now - checked > 36 * 3600000 || checked > now + 300000;
  return { ...stock, record, close, weekChange, stale, url: naverStockUrl(stock) };
}

export function themeSummary(theme, market, records, session, now = Date.now()) {
  const stocks = theme[market.toLowerCase()] || [], rows = stocks.map(s => themeStockRow(s, records, session.date, now));
  const confirmed = rows.filter(r => !r.stale && finite(r.close?.changePct));
  const changes = confirmed.map(r => r.close.changePct).sort((a, b) => a - b), count = changes.length;
  const rising = changes.filter(n => n > 0).length, falling = changes.filter(n => n < 0).length;
  const required = Math.max(2, Math.ceil(stocks.length * .6));
  const reliable = confirmed.length >= required && !session.stale;
  const mean = count ? changes.reduce((sum, change) => sum + change, 0) / count : null;
  const median = count ? (changes[Math.floor((count - 1) / 2)] + changes[Math.floor(count / 2)]) / 2 : null;
  const week = confirmed.filter(r => finite(r.weekChange));
  return { mean, median, weekMean: week.length >= required ? week.reduce((sum, r) => sum + r.weekChange, 0) / week.length : null,
    count, total: stocks.length, rising, falling, unchanged: count - rising - falling, breadth: count ? rising / count : null,
    reliable, watch: reliable && mean > 0 && median > 0 && rising / count > .5, date: session.date, stale: session.stale, rows };
}

export function buildThemeView(catalog, records, now = Date.now()) {
  const sessions = { US: themeMarketSession(records, "US", now), KR: themeMarketSession(records, "KR", now) };
  const themes = catalog.themes.map(theme => ({ ...theme, US: themeSummary(theme, "US", records, sessions.US, now), KR: themeSummary(theme, "KR", records, sessions.KR, now) }));
  return { sessions, themes, signals: themes.filter(t => t.US.watch).sort((a, b) => b.US.median - a.US.median || b.US.mean - a.US.mean) };
}

export function filterThemeView(themes, { search = "", sector = "", market = "US", sort = "rise" } = {}) {
  const term = search.trim().toLowerCase();
  const metric = sort.startsWith("mean") ? "mean" : "median", direction = sort === "fall" || sort === "meanFall" ? 1 : -1;
  return themes.filter(t => (!sector || t.sector === sector) && (!term || [t.name, t.sector, ...t.us.flatMap(s => [s.name, s.ticker]), ...t.kr.flatMap(s => [s.name, s.code])].join(" ").toLowerCase().includes(term)))
    .sort((a, b) => sort === "name" ? a.name.localeCompare(b.name, "ko") : Number(b[market].reliable) - Number(a[market].reliable)
      || (finite(a[market][metric]) && finite(b[market][metric]) ? direction * (a[market][metric] - b[market][metric]) : finite(a[market][metric]) ? -1 : finite(b[market][metric]) ? 1 : 0) || a.name.localeCompare(b.name, "ko"));
}

export function themeMembershipIndex(catalog) {
  const index = new Map();
  for (const theme of catalog.themes.filter(t => t.source)) for (const stock of [...theme.us, ...theme.kr]) {
    const key = stockKey(stock);
    if (!index.has(key)) index.set(key, { stock, themes: [] });
    const entry = index.get(key);
    if (!entry.themes.some(t => t.id === theme.id)) entry.themes.push({ id: theme.id, name: theme.name, sector: theme.sector, market: theme.source.market, kind: theme.kind });
  }
  return index;
}

export function filterThemeStocks(index, records, session, { market = "US", search = "", sector = "", kind = "", sort = "rise" } = {}, now = Date.now()) {
  const term = search.trim().toLowerCase();
  return [...index.values()].filter(entry => entry.stock.market === market).flatMap(entry => {
    const matching = entry.themes.filter(t => (!kind || t.kind === kind) && (!sector || t.sector === sector));
    if (!matching.length || (term && ![entry.stock.name, entry.stock.ticker, ...entry.themes.map(t => t.name)].join(" ").toLowerCase().includes(term))) return [];
    return [{ ...entry, row: themeStockRow(entry.stock, records, session.date, now) }];
  }).sort((a, b) => sort === "name" ? a.stock.name.localeCompare(b.stock.name, "ko") : sort === "members" ? b.themes.length - a.themes.length || a.stock.name.localeCompare(b.stock.name, "ko")
    : Number(a.row.stale) - Number(b.row.stale) || (finite(a.row.close?.changePct) && finite(b.row.close?.changePct) ? (sort === "fall" ? 1 : -1) * (a.row.close.changePct - b.row.close.changePct) : finite(a.row.close?.changePct) ? -1 : finite(b.row.close?.changePct) ? 1 : 0) || a.stock.name.localeCompare(b.stock.name, "ko"));
}

export function relatedThemes(selected, catalog, market) {
  const selectedKeys = new Set(selected[market.toLowerCase()].map(stockKey));
  return catalog.themes.filter(t => t.id !== selected.id && t.source?.market === market).flatMap(t => {
    const keys = new Set(t[market.toLowerCase()].map(stockKey)), shared = [...keys].filter(k => selectedKeys.has(k)).length;
    return shared ? [{ id: t.id, name: t.name, market, shared, total: keys.size, similarity: shared / (selectedKeys.size + keys.size - shared) }] : [];
  }).sort((a, b) => b.similarity - a.similarity || b.shared - a.shared || a.name.localeCompare(b.name, "ko"));
}
