import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/worker.js";
import { handleRadar, validateReport } from "../src/radar.js";
import { bars, investors } from "./fixtures.js";
import { testSecurityBinding } from "./security-fixtures.js";

function services() {
  const history = bars(140);
  return {
    requireEnv(env, keys) { if (keys.some(key => !env[key])) throw Object.assign(new Error("필수 환경변수 없음"), { status: 503 }); },
    normalizeCode(code) { if (!/^\d{6}$/.test(code || "")) throw Object.assign(new Error("종목코드 오류"), { status: 400 }); return code; },
    async kisDailyChart() { return history; }, async kisInvestor() { return { output: investors(history) }; },
    async kisCurrentPrice() { return { output: { stck_prpr: "12000", hts_kor_isnm: "모의 테스트 기업" } }; },
    async kisGet() { return { output: {} }; }, async kisIncomeStatement() { return { output: [] }; },
    async fetchNewsRisk() { return { headlines: [] }; },
  };
}
const env = { KIS_APP_KEY: "test-key-not-real", KIS_APP_SECRET: "test-secret-not-real" };
function req(path, input, method) { return new Request(`https://test.invalid/api/radar${path}`, { method: method || (input ? "POST" : "GET"), ...(input ? { headers: { "content-type": "application/json" }, body: JSON.stringify(input) } : {}) }); }

test("existing health and access control cover new endpoints", async () => {
  assert.equal((await worker.fetch(new Request("https://test.invalid/api/ping"), {})).status, 200);
  const response = await worker.fetch(req("/status"), { APP_ACCESS_KEY: "fake-access" });
  assert.equal(response.status, 401);
  const allowed = await worker.fetch(new Request(req("/status"), { headers: { "x-app-key": "fake-access" } }), { APP_ACCESS_KEY: "fake-access" });
  assert.equal(allowed.status, 200); assert.equal((await allowed.json()).ai, false);
});
test("missing credentials, invalid code, method and path return explicit failures", async () => {
  assert.equal((await handleRadar(req("/stocks/005930"), {}, services())).status, 503);
  assert.equal((await handleRadar(req("/stocks/invalid"), env, services())).status, 400);
  assert.equal((await handleRadar(req("/status", {}, "POST"), env, services())).status, 405);
  assert.equal((await handleRadar(req("/unknown"), env, services())).status, 404);
});
test("snapshot requests are coalesced and cached without exposing credentials", async () => {
  const s = services(); let count = 0; s.kisDailyChart = async () => { count++; return bars(140); };
  const responses = await Promise.all([handleRadar(req("/stocks/005930"), env, s), handleRadar(req("/stocks/005930"), env, s)]);
  assert.equal(count, 1);
  const text = await responses[0].text();
  assert.ok(!text.includes(env.KIS_APP_SECRET)); assert.ok(!text.includes(env.KIS_APP_KEY));
  const data = JSON.parse(text); assert.equal(data.stock.flow.complete, true); assert.ok(data.stock.series.length);
});
test("upstream exceptions do not echo secrets; missing flow remains partial", async () => {
  const s = services(); s.kisDailyChart = async () => { throw new Error(env.KIS_APP_SECRET); };
  const res = await handleRadar(req("/stocks/000660"), env, s);
  assert.equal(res.status, 502); assert.ok(!(await res.text()).includes(env.KIS_APP_SECRET));
  const partial = services(); partial.kisInvestor = async () => { throw new Error("upstream"); };
  const payload = await (await handleRadar(req("/stocks/123456"), env, partial)).json();
  assert.equal(payload.stock.parts.flow, null); assert.equal(payload.stock.flow.foreign5, null);
});
test("backtest never accepts client-supplied prices or score and rejects invalid dates", async () => {
  const res = await handleRadar(req("/backtest", { code: "005930", initial: 10000, cost: .003, prices: [{ close: 999999 }] }), env, services());
  assert.equal(res.status, 200); const data = await res.json(); assert.ok(data.result.equity.length > 2);
  assert.equal((await handleRadar(req("/backtest", { code: "005930", start: "20260230" }), env, services())).status, 400);
});
test("JSON bodies have content-type and size limits", async () => {
  const noType = new Request("https://test.invalid/api/radar/ai", { method: "POST", body: "{}" });
  assert.equal((await handleRadar(noType, env, services())).status, 415);
  const huge = req("/ai", { x: "x".repeat(5000) });
  assert.equal((await handleRadar(huge, env, services())).status, 413);
});
test("three experts reuse existing KIS credentials without an OpenAI key or paid requests", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error("Unexpected external model request"); };
  try {
    for (const role of ["flow", "technical", "business"]) {
      const result = await handleRadar(req("/ai", { code: "005930", role }), env, services());
      assert.equal(result.status, 200);
      const { analysis } = await result.json();
      assert.equal(analysis.provider, "kis"); assert.equal(analysis.method, "rules");
      assert.equal(analysis.model, null); assert.equal(analysis.usage, null);
      validateReport(analysis.report, analysis.facts);
    }
    const configured = { ...env, OPENAI_API_KEY: "fake-key", OPENAI_MODEL: "test-model" };
    assert.equal((await handleRadar(req("/ai", { code: "005930", role: "flow" }), configured, services())).status, 200);
  } finally { globalThis.fetch = originalFetch; }
});

test("expert readiness follows existing KIS connection while identifying the actual analysis mode", async () => {
  const kis = await (await handleRadar(req("/status"), env, services())).json();
  assert.equal(kis.analysisAvailable, true); assert.equal(kis.analysisMode, "kis-rules"); assert.equal(kis.ai, false);
  const llm = await (await handleRadar(req("/status"), { ...env, APP_ACCESS_KEY: "test", OPENAI_API_KEY: "test", OPENAI_MODEL: "model", AI_PAID_ENABLED: "true", APP_SECURITY: testSecurityBinding() }, services())).json();
  assert.equal(llm.analysisMode, "openai"); assert.equal(llm.ai, true);
  const missing = await (await handleRadar(req("/status"), { KIS_APP_KEY: " ", KIS_APP_SECRET: " " }, services())).json();
  assert.equal(missing.analysisAvailable, false);
  assert.equal((await handleRadar(req("/ai", { code: "005930", role: "flow" }), {}, services())).status, 503);
  assert.equal((await handleRadar(req("/ai", { code: "005930", role: "invalid" }), env, services())).status, 400);
});

test("KIS stock identity supplies the name for news queries when price has no name", async () => {
  const s = services(); let queriedName;
  s.kisCurrentPrice = async () => ({ output: { stck_prpr: "12000" } });
  s.kisSearchStockInfo = async () => ({ output: { prdt_abrv_name: "실제 조회 기업" } });
  s.fetchNewsRisk = async name => { queriedName = name; return { available: true, headlines: [] }; };
  const isolated = { ...env, KIS_APP_KEY: "identity-test" };
  const result = await handleRadar(req("/ai", { code: "005930", role: "business" }), isolated, s);
  assert.equal(result.status, 200); assert.equal(queriedName, "실제 조회 기업");
});

test("business reports sort financial periods and preserve missing earnings as unknown", async () => {
  const s = services();
  s.kisIncomeStatement = async () => ({ output: [
    { stac_yymm: "202312", bsop_prfi: "" }, { stac_yymm: "202412", bsop_prfi: "10", sale_account: "1,000" }, { stac_yymm: "202512", bsop_prfi: "20" },
  ] });
  const isolated = { ...env, KIS_APP_KEY: "financial-test" };
  const data = await (await handleRadar(req("/ai", { code: "005930", role: "business" }), isolated, s)).json();
  const facts = data.analysis.facts.filter(f => f.id.startsWith("financial"));
  assert.equal(facts[0].value.period, "202512"); assert.equal(facts[1].value.revenue, 1000); assert.equal(facts[2].value.operatingIncome, null);
  assert.ok(data.analysis.report.observations.some(n => n.text.includes("이전 조회 기간보다 큽니다")));
});
test("AI response validation rejects fabricated evidence, numeric targets, and malformed responses", () => {
  const valid = { stance: "관찰", observations: [{ text: "관찰 가능한 수급입니다.", evidenceIds: ["foreign5"] }], risks: [], checks: ["공시를 확인하세요."] };
  assert.equal(validateReport(valid, [{ id: "foreign5" }]), valid);
  assert.throws(() => validateReport({ ...valid, observations: [{ text: "목표가 90000원", evidenceIds: ["foreign5"] }] }, [{ id: "foreign5" }]));
  assert.throws(() => validateReport(valid, []));
  assert.throws(() => validateReport({ stance: "매수" }, []));
});

test("detailed research is protected, retains independent sources, and refresh retries a failed news source", async () => {
  const denied = await worker.fetch(req("/research?code=005930"), { APP_ACCESS_KEY: "fake-access" });
  assert.equal(denied.status, 401);
  const s = services(); let newsCalls = 0, financialCalls = 0;
  s.publicFinancials = async () => { financialCalls++; return { financialAt: new Date().toISOString(), quarters: [{ period: "202609", revenue: 100, operatingIncome: 10 }], annualHistory: [] }; };
  s.researchProfile = async () => ({ name: "테스트기업", peers: [], quote: {} });
  s.companyNews = async () => { newsCalls++; return { available: newsCalls > 1, items: newsCalls > 1 ? [{ title: "테스트기업 뉴스" }] : [] }; };
  s.dartRecentDisclosures = async () => { throw new Error("test provider unavailable"); };
  const isolated = { ...env, KIS_APP_KEY: "detailed-research-test", DART_API_KEY: "test-dart-key" };
  const first = await (await handleRadar(req("/research?code=005930"), isolated, s)).json();
  assert.equal(first.research.financials.quarters.length, 1); assert.equal(first.research.news.available, false);
  assert.equal(first.research.disclosures.available, false); assert.ok(first.research.failures.some(item => item.key === "disclosures"));
  await handleRadar(req("/research?code=005930"), isolated, s);
  assert.equal(financialCalls, 1); assert.equal(newsCalls, 1);
  const retried = await (await handleRadar(req("/research?code=005930&refresh=1"), isolated, s)).json();
  assert.equal(newsCalls, 2); assert.equal(retried.research.news.available, true);
});

test("structured Responses API call uses only server evidence, caches results, and never returns API credentials", async () => {
  const originalFetch = globalThis.fetch;
  const configured = { ...env, KIS_APP_KEY: "isolated-test-ai", OPENAI_API_KEY: "test-ai-secret", OPENAI_MODEL: "fixture-model", APP_ACCESS_KEY: "fixture-access", AI_PAID_ENABLED: "true", APP_SECURITY: testSecurityBinding() };
  let calls = 0;
  globalThis.fetch = async (url, options) => {
    calls++; assert.equal(url, "https://api.openai.com/v1/responses");
    const input = JSON.parse(options.body);
    assert.equal(input.model, "fixture-model"); assert.equal(input.store, false); assert.equal(input.text.format.strict, true);
    assert.ok(JSON.parse(input.input).facts.some(f => f.id === "foreign5"));
    assert.ok(!input.input.includes("fabricated-client-evidence"));
    return Response.json({ status: "completed", output: [{ content: [{ type: "output_text", text: JSON.stringify({ stance: "관찰", observations: [{ text: "수급 흐름을 관찰할 수 있습니다.", evidenceIds: ["foreign5"] }], risks: [], checks: ["공시를 확인하세요."] }) }] }], usage: { input_tokens: 100, output_tokens: 50 } });
  };
  try {
    const request = () => req("/ai", { code: "005930", role: "flow", facts: "fabricated-client-evidence" });
    const first = await handleRadar(request(), configured, services()); assert.equal(first.status, 200);
    const data = await first.json(); assert.equal(data.analysis.report.stance, "관찰");
    assert.ok(!JSON.stringify(data).includes(configured.OPENAI_API_KEY));
    assert.equal((await handleRadar(request(), configured, services())).status, 200);
    assert.equal(calls, 1);
  } finally { globalThis.fetch = originalFetch; }
});

test("provider refusal and incomplete AI output are held instead of displayed as reports", async () => {
  const originalFetch = globalThis.fetch;
  try {
    for (const [index, payload] of [
      { status: "incomplete", output: [] },
      { status: "completed", output: [{ content: [{ type: "refusal", refusal: "fixture" }] }] },
    ].entries()) {
      globalThis.fetch = async () => Response.json(payload);
      const configured = { ...env, KIS_APP_KEY: `refusal-test-${index}`, OPENAI_API_KEY: "fake-ai", OPENAI_MODEL: "fixture-model", APP_ACCESS_KEY: "test-access", AI_PAID_ENABLED: "true", APP_SECURITY: testSecurityBinding() };
      assert.equal((await handleRadar(req("/ai", { code: "005930", role: "flow" }), configured, services())).status, 502);
    }
  } finally { globalThis.fetch = originalFetch; }
});

test("configured AI credentials do not trigger paid calls without opt-in and quota exhaustion automatically keeps rule analysis usable", async t => {
  let calls = 0; t.mock.method(globalThis, "fetch", async () => { calls++; throw new Error("No paid call expected"); });
  const configured = { ...env, KIS_APP_KEY: "rules-budget-fallback-test", OPENAI_API_KEY: "fixture-ai", OPENAI_MODEL: "fixture-model", APP_ACCESS_KEY: "fallback-test-access", APP_SECURITY: testSecurityBinding() };
  const defaultReport = await (await handleRadar(req("/ai", { code: "005930", role: "flow" }), configured, services())).json();
  assert.equal(defaultReport.analysis.provider, "kis"); assert.equal(calls, 0);
  const capped = await handleRadar(req("/ai", { code: "005930", role: "flow" }), { ...configured, AI_PAID_ENABLED: "true", AI_DAILY_LIMIT: "0" }, services());
  assert.equal(capped.status, 200); const body = await capped.json();
  assert.equal(body.analysis.provider, "kis"); assert.ok(body.analysis.missing.some(text => text.includes("유료 AI 사용 제한"))); assert.equal(calls, 0);
});
