import { THEME_CATALOG, THEME_STOCKS } from "./theme-catalog.js";
import snapshot from "./data/theme-closes.json" with { type: "json" };
import { fetchThemeQuote } from "./theme-quotes.js";
import { stockKey } from "../public/theme-engine.js";

const allowed = new Map(THEME_STOCKS.map(stock => [stockKey(stock), stock]));
const memory = new Map(), pending = new Map();
const json = (data, status = 200) => Response.json(data, { status, headers: { "cache-control": "no-store", "x-content-type-options": "nosniff" } });
const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };

async function cachedQuote(stock, services) {
  const key = stockKey(stock), cacheUrl = `https://ff-value-hunter-cache.local/theme-closes-v1/${encodeURIComponent(key)}`;
  let hit = memory.get(key);
  try { if (!hit && typeof caches !== "undefined") hit = await (await caches.default?.match(cacheUrl))?.json(); } catch { /* Optional edge cache. */ }
  if (hit?.expires > Date.now()) return { ...hit.record, cached: true };
  if (pending.has(key)) return { ...await pending.get(key), cached: true };
  const work = (async () => {
    const record = await (services.quote || fetchThemeQuote)(stock, services.fetcher || fetch);
    const entry = { record, expires: Date.now() + 900000 };
    if (memory.size > 1000) memory.clear();
    memory.set(key, entry);
    try { if (typeof caches !== "undefined") await caches.default?.put(cacheUrl, Response.json(entry, { headers: { "cache-control": "max-age=900" } })); } catch { /* Memory and bundled data remain usable. */ }
    return record;
  })();
  pending.set(key, work);
  try { return await work; } finally { pending.delete(key); }
}

export async function handleThemes(request, services = {}) {
  const path = new URL(request.url).pathname;
  try {
    if (path === "/api/themes/status") {
      if (request.method !== "GET") fail("GET 요청만 지원합니다.", 405);
      const saved = services.snapshot || snapshot;
      return json({ ok: true, generatedAt: saved.generatedAt, catalogUpdatedAt: THEME_CATALOG.updatedAt, available: saved.available, failures: saved.failures?.length || 0, checkedAt: new Date().toISOString() });
    }
    if (path === "/api/themes") {
      if (request.method !== "GET") fail("GET 요청만 지원합니다.", 405);
      const saved = services.snapshot || snapshot;
      return json({ ok: true, catalog: THEME_CATALOG, snapshot: saved, source: "네이버페이 증권 공개 일별 시세", fetchedAt: new Date().toISOString() });
    }
    if (path !== "/api/themes/quotes") fail("테마 API 경로를 확인하세요.", 404);
    if (request.method !== "POST") fail("POST 요청만 지원합니다.", 405);
    if (!request.headers.get("content-type")?.startsWith("application/json")) fail("JSON 요청이 필요합니다.", 415);
    const raw = await request.text(); if (raw.length > 2048) fail("요청 본문이 너무 큽니다.", 413);
    let input; try { input = JSON.parse(raw); } catch { fail("올바른 JSON 요청이 필요합니다."); }
    if (!Array.isArray(input?.codes) || input.codes.length < 1 || input.codes.length > 8 || input.codes.some(code => !allowed.has(code))) fail("등록된 종목 1~8개를 지정하세요.");
    const codes = [...new Set(input.codes)], records = [], failures = [];
    let next = 0;
    await Promise.all(Array.from({ length: 2 }, async () => {
      while (next < codes.length) {
        const code = codes[next++];
        try { records.push(await cachedQuote(allowed.get(code), services)); }
        catch { failures.push({ code, message: "종가 연결 지연 · 저장된 확인 자료를 유지합니다." }); }
      }
    }));
    return json({ ok: true, records, failures, fetchedAt: new Date().toISOString() });
  } catch (error) { return json({ ok: false, error: error.status ? error.message : "테마 자료 연결을 확인하세요." }, error.status || 502); }
}
