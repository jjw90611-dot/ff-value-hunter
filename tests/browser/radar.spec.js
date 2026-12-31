import { test, expect } from "@playwright/test";
import { snapshot, bars, investors, mapping } from "../fixtures.js";
import { backtest } from "../../public/radar-engine.js";
import { handleRadar } from "../../src/radar.js";

async function mockRadar(page, { slow = false, failures = false } = {}) {
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  await page.route("**/api/radar/**", async route => {
    const url = new URL(route.request().url());
    const json = data => route.fulfill({ json: { ok: true, ...data } });
    if (url.pathname.endsWith("/status")) return json({ kis: true, ai: false, dart: false });
    if (url.pathname.endsWith("/market")) return json({ markets: [{ name: "KOSPI", index: 2500, change: 1.2, up: 500, down: 300 }, { name: "KOSDAQ", index: 800, change: -1.2, up: 600, down: 800 }], errors: [], fetchedAt: "2026-12-07T00:00:00Z" });
    if (url.pathname.includes("/stocks/")) {
      if (slow) await new Promise(resolve => setTimeout(resolve, 200));
      const code = url.pathname.split("/").at(-1);
      if (failures && code === "000660") return route.fulfill({ status: 502, json: { ok: false, error: "테스트용 API 실패" } });
      return json({ stock: snapshot(code, mapping.find(r => r.code === code)?.name || `테스트 ${code}`) });
    }
    if (url.pathname.endsWith("/universe")) return json({ stocks: mapping, scope: "테스트 모의 순위" });
    if (url.pathname.endsWith("/backtest")) return json({ code: "005930", result: backtest(bars(150)), source: "테스트 모의 데이터" });
    if (url.pathname.endsWith("/context")) return json({ financials: [], disclosures: null, news: { headlines: [] }, missing: ["테스트 자료 없음"] });
    throw new Error(`Unexpected mock endpoint ${url.pathname}`);
  });
  return errors;
}

test("original site is the default, tabs support keyboard and missing keys are explicit", async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem("ff_access_key", "browser-test-access-only"));
  const errors = []; page.on("pageerror", e => errors.push(e.message));
  await page.goto("/");
  await expect(page.locator("#valuePanel")).toBeVisible();
  await expect(page.locator("#radarPanel")).toBeHidden();
  await page.locator("#valueTab").focus(); await page.keyboard.press("ArrowRight");
  await expect(page.locator("#radarPanel")).toBeVisible();
  await expect(page.locator("#radarMessage")).toContainText("KIS_APP_KEY");
  await expect(page.locator("#radarAi")).toBeDisabled();
  await page.locator("#radarScan").click();
  await expect(page.locator("#radarProgressText")).toContainText("스캔을 시작하지 못했습니다");
  await page.locator("#radarTab").focus(); await page.keyboard.press("Home");
  await expect(page.locator("#valuePanel")).toBeVisible();
  expect(errors).toEqual([]);
});

test("scan, theme filter, watchlist, chart, context, CSV, backtest and persistence", async ({ page }) => {
  const errors = await mockRadar(page);
  await page.goto("/#radar");
  await expect(page.locator("#radarMarket")).toContainText("2,500");
  await page.locator("#radarScope").selectOption("liquid");
  await page.locator("#radarScan").click();
  await expect(page.locator("#radarProgressText")).toContainText("완료 2");
  await expect(page.locator("#radarRows tr")).toHaveCount(2);
  await page.locator('[data-theme-name="AI 반도체"]').click();
  await expect(page.locator("#radarStocksMeta")).toContainText("AI 반도체");
  await page.locator("#radarClearTheme").click();
  await page.locator('[data-watch="005930"]').click();
  await expect(page.locator("#radarWatchCount")).toHaveText("1");
  await page.locator('[data-code="005930"]').click();
  await expect(page.locator("#radarDetail")).toBeVisible();
  await expect(page.locator("#radarChart svg")).toBeVisible();
  await page.locator("#radarShowMa").uncheck();
  await expect(page.locator("#radarChart .r-ma20")).toHaveCount(0);
  await page.locator("#radarContext").click();
  await expect(page.locator("#radarContextResult")).toContainText("테스트 자료 없음");
  const downloadPromise = page.waitForEvent("download"); await page.locator("#radarExport").click();
  expect((await downloadPromise).suggestedFilename()).toBe("stock-radar.csv");
  await page.locator('[data-view="backtest"]').click();
  await page.locator("#radarBtCode").fill("005930"); await page.locator("#radarBtRun").click();
  await expect(page.locator("#radarBacktestResult")).toContainText("최대 낙폭");
  await page.reload();
  await expect(page.locator("#radarRows tr")).toHaveCount(2);
  await expect(page.locator("#radarWatchCount")).toHaveText("1");
  await page.locator('[data-view="watchlist"]').click();
  await expect(page.locator("#radarRows tr")).toHaveCount(1);
  await expect(page.locator("#radarStocksTitle")).toHaveText("내 관심 종목");
  expect(errors).toEqual([]);
});

test("failed provider and cancellation retain actual completed count", async ({ page }) => {
  const errors = await mockRadar(page, { slow: true, failures: true });
  await page.goto("/#radar");
  await page.locator("#radarScope").selectOption("liquid"); await page.locator("#radarScan").click();
  await expect(page.locator("#radarProgressText")).toContainText("완료 1 · 실패 1");
  await expect(page.locator("#radarErrors")).toBeVisible();
  await page.locator("#radarScope").selectOption("themes"); await page.locator("#radarScan").click();
  await expect(page.locator("#radarProgressText")).toContainText("조회 중"); await page.locator("#radarStop").click();
  await expect(page.locator("#radarProgressText")).toContainText("중지됨");
  await expect(page.locator("#radarScan")).toBeEnabled();
  expect(errors).toEqual([]);
});

test("CSV import, multiple theme membership, unsafe text rendering and reset", async ({ page }) => {
  const errors = await mockRadar(page);
  await page.goto("/#radar");
  await page.locator('[data-view="settings"]').click();
  await page.locator("#radarImport").setInputFiles({ name: "themes.csv", mimeType: "text/csv", buffer: Buffer.from('code,name,theme\n005930,삼성전자,<img src=x onerror=alert(1)>\n005930,삼성전자,HBM\n000660,SK하이닉스,HBM\n') });
  await expect(page.locator("#radarMappingInfo")).toContainText("2개 테마 · 2개 종목");
  await page.locator('[data-view="overview"]').click(); await page.locator("#radarScan").click();
  await expect(page.locator("#radarProgressText")).toContainText("완료 2");
  await expect(page.locator("#radarThemes img")).toHaveCount(0);
  await page.locator('[data-view="settings"]').click(); await page.locator("#radarMappingReset").click();
  await expect(page.locator("#radarMappingInfo")).toContainText("8개 테마 · 25개 종목");
  await page.locator("#radarMonitorToggle").click();
  await expect(page.locator("#radarMonitorStatus")).toContainText("30분 간격");
  await page.locator("#radarMonitorToggle").click();
  await expect(page.locator("#radarMonitorStatus")).toContainText("중지됨");
  expect(errors).toEqual([]);
});

test("mobile and light mode fit the viewport; FF handoff selects the correct stock", async ({ page }) => {
  const errors = await mockRadar(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#radar");
  await page.locator("#radarThemeToggle").click();
  await expect(page.locator("#radarApp")).toHaveAttribute("data-theme", "light");
  const dimensions = await page.evaluate(() => ({ viewport: window.innerWidth, document: document.documentElement.scrollWidth }));
  expect(dimensions.document).toBeLessThanOrEqual(dimensions.viewport + 1);
  await page.locator("#radarScope").selectOption("liquid"); await page.locator("#radarScan").click();
  await expect(page.locator("#radarProgressText")).toContainText("완료 2");
  await page.locator('[data-code="005930"]').click();
  await expect(page.locator("#radarDetail")).toBeVisible();
  await page.screenshot({ path: "test-results/radar-mobile.png", fullPage: true });
  await page.locator("#radarOpenValue").click();
  await expect(page.locator("#valuePanel")).toBeVisible();
  await expect(page.locator("#stockCode")).toHaveValue("005930");
  expect(errors).toEqual([]);
});

test("desktop dark dashboard and detail fit the page without JS errors", async ({ page }) => {
  const errors = await mockRadar(page);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/#radar");
  await page.locator("#radarScope").selectOption("themes"); await page.locator("#radarScan").click();
  await expect(page.locator("#radarProgressText")).toContainText("완료 25");
  await page.locator('[data-code="005930"]').click();
  await page.screenshot({ path: "test-results/radar-desktop.png", fullPage: true });
  const dimensions = await page.evaluate(() => ({ viewport: window.innerWidth, document: document.documentElement.scrollWidth }));
  expect(dimensions.document).toBeLessThanOrEqual(dimensions.viewport + 1);
  expect(errors).toEqual([]);
});

test("AI role reports are rendered from structured data and tolerate one role failure", async ({ page }) => {
  const errors = await mockRadar(page);
  await page.route("**/api/radar/status", route => route.fulfill({ json: { ok: true, kis: true, ai: true, model: "mock-model", dart: false } }));
  await page.route("**/api/radar/ai", route => {
    const role = route.request().postDataJSON().role;
    if (role === "technical") return route.fulfill({ status: 502, json: { ok: false, error: "테스트용 모델 오류" } });
    return route.fulfill({ json: { ok: true, analysis: { title: role === "flow" ? "수급 분석가" : "기업·뉴스 분석가", model: "mock-model", asOf: "20250729", report: { stance: "추가 확인 필요", observations: [{ text: "테스트 수급 관찰", evidenceIds: ["flow"] }], risks: [], checks: ["원자료 확인"] }, facts: [{ id: "flow", label: "외국인 순매수", value: 100, unit: "주" }], missing: [], usage: { input_tokens: 100, output_tokens: 50 } } } });
  });
  await page.goto("/#radar"); await page.locator("#radarScope").selectOption("liquid"); await page.locator("#radarScan").click();
  await expect(page.locator("#radarProgressText")).toContainText("완료 2"); await page.locator('[data-code="005930"]').click(); await page.locator("#radarAi").click();
  await expect(page.locator("#radarAiResult")).toContainText("관점별 결과");
  await expect(page.locator("#radarAi-flow")).toContainText("외국인 순매수: 100주");
  await expect(page.locator("#radarAi-technical")).toContainText("테스트용 모델 오류");
  await expect(page.locator("#radarAi")).toBeEnabled();
  expect(errors).toEqual([]);
});

test("existing KIS connection enables all three expert reports without OpenAI setup", async ({ page }) => {
  const errors = await mockRadar(page);
  const history = bars(150);
  const env = { KIS_APP_KEY: "browser-fixture-key", KIS_APP_SECRET: "browser-fixture-secret" };
  const services = {
    requireEnv(env, keys) { if (keys.some(key => !env[key])) throw new Error("Missing test key"); },
    normalizeCode(code) { if (!/^\d{6}$/.test(code)) throw new Error("Invalid code"); return code; },
    async kisDailyChart() { return history; }, async kisInvestor() { return { output: investors(history) }; },
    async kisCurrentPrice() { return { output: { hts_kor_isnm: "KIS 테스트 기업", stck_prpr: "12000" } }; },
    async kisIncomeStatement() { return { output: [{ stac_yymm: "202512", bsop_prfi: "20", sale_account: "100" }, { stac_yymm: "202412", bsop_prfi: "10" }] }; },
    async fetchNewsRisk() { return { available: true, headlines: [] }; },
  };
  for (const path of ["status", "ai"]) await page.route(`**/api/radar/${path}`, async route => {
    const request = route.request();
    const response = await handleRadar(new Request(request.url(), { method: request.method(), headers: request.headers(), ...(request.postData() ? { body: request.postData() } : {}) }), env, services);
    await route.fulfill({ status: response.status, contentType: "application/json", body: await response.text() });
  });
  await page.goto("/#radar");
  await expect(page.locator("#radarConfig")).toContainText("기존 KIS 데이터 · 규칙 기반 분석");
  await expect(page.locator("#radarConfig")).not.toContainText("OPENAI_API_KEY");
  await page.locator("#radarScope").selectOption("liquid"); await page.locator("#radarScan").click();
  await expect(page.locator("#radarProgressText")).toContainText("완료 2"); await page.locator('[data-code="005930"]').click();
  await expect(page.locator("#radarAi")).toBeEnabled();
  await expect(page.locator("#radarAiHint")).toContainText("추가 API 설정 없이");
  await page.locator("#radarAi").click();
  await expect(page.locator("#radarAiResult")).toContainText("관점별 결과");
  for (const role of ["flow", "technical", "business"]) await expect(page.locator(`#radarAi-${role}`)).toContainText("KIS 데이터 · 규칙 기반 분석");
  await expect(page.locator("#radarAi-flow")).toContainText("누적 순매수");
  await expect(page.locator("#radarAi-business")).toContainText("연간 영업이익");
  await expect(page.locator("#radarAiResult")).not.toContainText("토큰");
  await expect(page.locator("#radarAiResult")).not.toContainText("생성형 AI");
  expect(errors).toEqual([]);
});
