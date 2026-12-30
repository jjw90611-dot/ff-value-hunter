import directory from "./data/chart-universe.json" with { type: "json" };
import snapshot from "./data/chart-summary.json" with { type: "json" };
import { chartCode, chartShard, analyzeChart, mergeChartRecord } from "../public/chart-engine.js";
import { fetchChartRecord, parseGrossFlows } from "./chart-provider.js";

const stocks = new Map(directory.stocks.map(s => [s.code, s])), live = new Map(), pending = new Map(), shards = new Map();
const json = (value, status = 200) => Response.json(value, { status, headers: { "cache-control": "no-store", "x-content-type-options": "nosniff" } });
const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };
async function inputCode(request) {
  if (!request.headers.get("content-type")?.startsWith("application/json")) fail("JSON 요청이 필요합니다.", 415);
  const reader = request.body?.getReader(); if (!reader) fail("요청 본문이 필요합니다.");
  const decoder = new TextDecoder(); let raw = "", bytes = 0;
  while (true) { const part = await reader.read(); if (part.done) break; bytes += part.value.byteLength; if (bytes > 1024) { await reader.cancel(); fail("요청이 너무 큽니다.", 413); } raw += decoder.decode(part.value, { stream: true }); }
  try { return JSON.parse(raw + decoder.decode()).code; } catch { fail("올바른 JSON 요청이 필요합니다."); }
}
async function savedRecord(code, request, env, services) {
  if (services.record) return services.record(code);
  const key = chartShard(code);
  let data = shards.get(key);
  if (!data) {
    const response = await env.ASSETS.fetch(new Request(new URL(`/chart-data/${key}`, request.url)));
    if (!response.ok) fail("저장된 상세 일봉 연결을 확인하세요.", 503);
    data = await response.json();
    if (shards.size >= 3) shards.delete(shards.keys().next().value); shards.set(key, data);
  }
  return data.records?.[code];
}
async function refresh(code, services, previous) {
  if (live.get(code)?.expires > Date.now()) return live.get(code).record;
  if (pending.has(code)) return pending.get(code);
  const work = (async () => {
    const record = mergeChartRecord(previous, await (services.fetchRecord || fetchChartRecord)(code));
    if (record?.code !== code || !Array.isArray(record.bars) || !record.bars.length) throw new Error("Invalid chart response");
    if (live.size >= 150) live.delete(live.keys().next().value);
    live.set(code, { record, expires: Date.now() + 900000 }); return record;
  })();
  pending.set(code, work); try { return await work; } finally { pending.delete(code); }
}
export async function handleCharts(request, env, services = {}) {
  const url = new URL(request.url);
  try {
    if (url.pathname === "/api/charts") {
      if (request.method !== "GET") fail("GET 요청만 지원합니다.", 405);
      return json({ ok: true, directory: services.directory || directory, snapshot: services.snapshot || snapshot, grossFlowAvailable: Boolean(env.KIS_APP_KEY && env.KIS_APP_SECRET), source: "KIS 공식 종목 목록 · NAVER 일봉·일별 순매수" });
    }
    if (!["/api/charts/stock", "/api/charts/refresh", "/api/charts/investors"].includes(url.pathname)) fail("차트 API 경로를 확인하세요.", 404);
    const isRefresh = url.pathname.endsWith("/refresh");
    if (request.method !== (isRefresh ? "POST" : "GET")) fail(`${isRefresh ? "POST" : "GET"} 요청만 지원합니다.`, 405);
    const code = isRefresh ? await inputCode(request) : url.searchParams.get("code");
    if (!chartCode(code) || !stocks.has(code)) fail("등록된 코스피·코스닥 종목을 지정하세요.");
    if (url.pathname.endsWith("/investors")) {
      if (!env.KIS_APP_KEY || !env.KIS_APP_SECRET || !services.kisInvestor) return json({ ok: true, code, available: false, rows: [], message: "총매수·총매도 원수량은 기존 KIS 연결이 필요합니다. 공개 순매수 자료는 계속 볼 수 있습니다." });
      try {
        const result = await services.kisInvestor(env, code), rows = parseGrossFlows(result.output, code, services.now?.() ?? Date.now());
        return json({ ok: true, code, available: rows.some(r => [r.foreignBuy, r.foreignSell, r.institutionBuy, r.institutionSell].every(Number.isFinite)), rows, source: "KIS 투자자별 매매동향", unit: "주", provisional: true, fetchedAt: new Date().toISOString() });
      } catch { return json({ ok: true, code, available: false, rows: [], message: "KIS 총매수·총매도 연결 보류 · 기존 순매수 자료를 유지합니다." }); }
    }
    const record = isRefresh ? await refresh(code, services, await savedRecord(code, request, env, services).catch(() => null)) : live.get(code)?.expires > Date.now() ? live.get(code).record : await savedRecord(code, request, env, services);
    if (!record || record.code !== code) fail("이 종목의 완료 일봉이 아직 확인되지 않았습니다. 새로고침으로 다시 조회할 수 있습니다.", 503);
    return json({ ok: true, stock: stocks.get(code), record, analysis: analyzeChart(record, stocks.get(code), services.now?.() ?? Date.now()), grossFlowAvailable: Boolean(env.KIS_APP_KEY && env.KIS_APP_SECRET) });
  } catch (error) { return json({ ok: false, error: error.status ? error.message : "차트 제공처 연결 지연 · 이전 일봉과 수급 자료를 유지합니다." }, error.status || 502); }
}
