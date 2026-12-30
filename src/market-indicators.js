import snapshot from "./data/market-indicators.json" with { type: "json" };
import { MARKET_INDICATORS, collectMarketIndicators } from "./market-indicators-provider.js";

const CACHE_URL = "https://ff-value-hunter-cache.local/market-indicators-v2";
const TTL = 180000;

export function createMarketIndicatorsHandler({ saved = snapshot, collect = collectMarketIndicators, now = Date.now, edgeCache = () => typeof caches !== "undefined" ? caches.default : null } = {}) {
  let memory = null, pending = null;
  async function latest() {
    const time = now();
    if (memory?.expires > time) return memory.data;
    if (pending) return pending;
    pending = (async () => {
      try {
        const entry = await (await edgeCache()?.match(CACHE_URL))?.json();
        if (entry?.expires > time) { memory = entry; return entry.data; }
        if (entry?.data?.records) memory = entry;
      } catch { /* Memory and saved observations remain available. */ }
      const data = await collect(memory?.data?.records || saved.records, fetch, time);
      memory = { data, expires: time + TTL };
      // Keep the last observations longer than the refresh interval for source outages.
      try { await edgeCache()?.put(CACHE_URL, Response.json(memory, { headers: { "cache-control": "max-age=86400" } })); } catch { /* Optional shared cache. */ }
      return data;
    })();
    try { return await pending; } finally { pending = null; }
  }
  return async request => {
    if (request.method !== "GET") return Response.json({ ok: false, error: "GET 요청만 지원합니다." }, { status: 405, headers: { allow: "GET", "cache-control": "no-store" } });
    try {
      const data = await latest(), time = now();
      const indicators = MARKET_INDICATORS.map(({ path, code, currency, ...definition }) => {
        const record = data.records[definition.id];
        return { ...definition, ...(record || {}), stale: !record || record.refreshFailed || time - Date.parse(record.fetchedAt) > 900000 || time - Date.parse(record.observedAt || record.periodAt) > 7 * 86400000 };
      });
      return Response.json({ ok: true, checkedAt: data.checkedAt, failures: data.failures.length, indicators }, { headers: { "cache-control": "no-store", "x-content-type-options": "nosniff" } });
    } catch {
      return Response.json({ ok: false, error: "시장지표 연결이 지연되고 있습니다." }, { status: 502, headers: { "cache-control": "no-store" } });
    }
  };
}
export const handleMarketIndicators = createMarketIndicatorsHandler();
