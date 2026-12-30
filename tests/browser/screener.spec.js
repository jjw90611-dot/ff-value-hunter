import { test, expect } from "@playwright/test";
import { handleScreener } from "../../src/screener.js";
import { screenerServices } from "../screener-fixtures.js";
import bundledUniverse from "../../src/data/stock-universe.json" with { type: "json" };
import { standaloneQuarters } from "../../public/screener-engine.js";
import { cumulativeIncome } from "../screener-fixtures.js";
import { parsePublicFinancials, parsePublicAnnuals } from "../../src/public-financials.js";
import zaramQuarter from "../data/naver-quarter-389020-20261209.json" with { type: "json" };
import zaramAnnual from "../data/naver-annual-389020-20261209.json" with { type: "json" };

async function setup(page, name, delay = 0, advanced = true, quick = false, precomputed = false, market = false, financialAgeDays = 0) {
  const errors = [], requests = [], services = screenerServices();
  page.on("pageerror", e => errors.push(e.message));
  services.loadStockUniverse = async market => Array.from({ length: 60 }, (_, i) => ({ code: String((market === "K" ? 100000 : 200000) + i), name: `${market === "K" ? "코스피" : "코스닥"} 테스트${i}`, marketCap: 1000 - i, flags: {} }));
  services.kisCurrentPrice = async (_env, code) => ({ output: { stac_month: "12", stck_prpr: String(10000 + (+code % 60) * 100), w52_hgpr: "20000", w52_lwpr: "10000", per: "8.50", pbr: "0.80", eps: "1200", bps: "13750" } });
  services.kisInvestor = async (_env, code) => ({ output: Array.from({ length: 20 }, (_, i) => ({ stck_bsop_date: `202611${String(30 - i).padStart(2, "0")}`, frgn_ntby_qty: code })) });
  const env = { KIS_APP_KEY: `browser-screen-${name}`, KIS_APP_SECRET: "fixture-secret" };
  const stocks = Array.from({ length: quick ? 80 : 120 }, (_, i) => ({ code: String((i < 60 || quick ? 100000 : 199940) + i), name: `옥석 테스트${i}`, market: i < 60 || quick ? "KOSPI" : "KOSDAQ", marketCap: (1000 - i) * 1e8, fundamentals: { period: "20260930", operatingIncome: 100, revenue: 1000, roe: 12 }, risk: {} }));
  const discoveryIndex = { ok: true, stocks, total: stocks.length, counts: { KOSPI: quick ? 80 : 60, KOSDAQ: quick ? 0 : 60 }, sources: { KOSPI: { lastModified: "Mon, 07 Dec 2026 09:55:03 GMT" }, KOSDAQ: { lastModified: "Mon, 07 Dec 2026 09:55:03 GMT" } }, generatedAt: "2026-12-07T10:00:00Z" };
  if (precomputed) {
    const collectedAt = new Date(Date.now() - financialAgeDays * 86400000).toISOString();
    for (const [i, stock] of stocks.entries()) stock.financials = { financialAt: collectedAt, financialSource: "NAVER", financialUrl: `https://m.stock.naver.com/domestic/stock/${stock.code}/finance/quarter`, financialUnit: "억원", annual: { period: "202512", operatingIncome: 100, netIncome: 80 }, annualAt: collectedAt, annualSource: "NAVER", ratio: { period: "202606", reserveRatio: 2000, debtRatio: i === 79 ? null : 100, roe: i % 2 ? 6 : 15 }, quarters: standaloneQuarters(cumulativeIncome(), 12).map(q => ({ ...q, netIncome: q.operatingIncome * .8 })) };
    services.financialSnapshot = { records: Object.fromEntries(stocks.map(s => [s.code, s.financials])) };
    discoveryIndex.financials = { generatedAt: collectedAt, available: stocks.length, source: "NAVER 확정 분기" };
    services.kisFinancialRatio = services.kisIncomeStatement = async () => { throw new Error("Precomputed financials must prevent these requests"); };
  }
  if (market) {
    const old = new Date(Date.now() - 600000).toISOString();
    for (const [i, stock] of stocks.entries()) stock.marketQuote = { code: stock.code, price: 10000 + i * 100, low52: 8000, high52: 20000, quoteAt: old, quoteAsOf: old, rangeAt: old, quoteSource: "NAVER", rangeSource: "NAVER", rangeBasis: "adjusted", quoteLoaded: true,
      quoteValuation: { per: 5 + i / 100, pbr: .5, eps: 1000, bps: 20000, source: "NAVER" }, foreign5: i + 100, foreign1: 10, foreign20: null, foreignAsOf: "20261209", foreignAt: old, foreignSource: "NAVER", foreignLoaded: true };
    discoveryIndex.quotes = { available: stocks.length, requested: stocks.length, generatedAt: old, source: "NAVER 공개 시세" };
    services.quoteSnapshot = { records: Object.fromEntries(stocks.map(s => [s.code, s.marketQuote])) };
    services.publicQuote = async code => ({ ...services.quoteSnapshot.records[code], price: services.quoteSnapshot.records[code].price + 25, quoteAt: new Date().toISOString(), quoteAsOf: new Date().toISOString(), rangeAt: new Date().toISOString() });
  }
  await page.route("**/api/radar/status", route => route.fulfill({ json: { ok: true, kis: true, ai: false, dart: false } }));
  await page.route("**/api/radar/market", route => route.fulfill({ json: { ok: true, markets: [], errors: [], fetchedAt: new Date().toISOString() } }));
  await page.route("**/api/screener/**", async route => {
    const r = route.request(); requests.push(r.url());
    if (r.url().endsWith("/discovery")) { await route.fulfill({ json: discoveryIndex }); return; }
    if (delay && r.method() === "POST") await new Promise(resolve => setTimeout(resolve, delay));
    const response = await handleScreener(new Request(r.url(), { method: r.method(), headers: r.headers(), ...(r.postData() ? { body: r.postData() } : {}) }), env, services);
    await route.fulfill({ status: response.status, contentType: "application/json", body: await response.text() });
  });
  await page.goto("/#radar"); await page.locator("#radarOpenScreener").click();
  if (advanced) await page.locator("#screenAdvanced > summary").click();
  await expect(page.locator("#screenRun")).toBeEnabled();
  if (!precomputed) await page.locator("#discover-profitability").selectOption("quarter");
  return { errors, requests, services, discoveryIndex };
}

async function quickSetup(page, name) {
  return setup(page, name, 0, false, true);
}

test("one click compares base candidates before enriching 60, with more results and no required filters", async ({ page }) => {
  const { errors, requests } = await quickSetup(page, "quick-default");
  await expect(page.locator("#screenAdvanced")).not.toHaveAttribute("open", "");
  await page.locator("#discoverRun").click();
  await expect(page.locator("#discoverPages")).toContainText("80기업");
  await expect(page.locator("#discoverMessage")).toContainText("추가 근거", { timeout: 30000 });
  await expect(page.locator("#discoverRows > tr")).toHaveCount(40);
  expect(requests.filter(url => url.endsWith("/enrich"))).toHaveLength(30);
  await page.locator("#discoverMore").click();
  await expect(page.locator("#discoverMessage")).toContainText("이번 20기업", { timeout: 20000 });
  await expect(page.locator("#discoverRun")).toBeEnabled();
  expect(requests.filter(url => url.endsWith("/enrich"))).toHaveLength(40);
  const download = page.waitForEvent("download"); await page.locator("#discoverExport").click(); expect((await download).suggestedFilename()).toBe("stock-discovery.csv");
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(391);
  await page.screenshot({ path: "test-results/discovery-mobile.png", fullPage: false });
  await page.reload(); await page.locator("#radarOpenScreener").click();
  await expect(page.locator("#discoverRun")).toBeEnabled();
  await page.locator("#discover-profitability").selectOption("quarter");
  await expect(page.locator("#discoverPages")).toContainText("80기업");
  await page.locator("#discoverRun").click(); await expect(page.locator("#discoverMessage")).toContainText("저장된 자료");
  expect(requests.filter(url => url.endsWith("/enrich"))).toHaveLength(40);
  expect(errors).toEqual([]);
});

test("unavailable ratios preserve candidates, continue other evidence and stop repeating failed ratio calls", async ({ page }) => {
  const { services, requests, errors } = await quickSetup(page, "quick-partial"); let attempts = 0;
  services.kisFinancialRatio = async () => { attempts++; throw Object.assign(new Error("report unavailable"), { providerCode: "MCA00001", providerMessage: "보고서 조회 불가" }); };
  await page.locator("#discoverRun").click();
  await expect(page.locator("#discoverMessage")).toContainText("연결 보류", { timeout: 30000 });
  expect(attempts).toBe(4); expect(requests.filter(url => url.endsWith("/enrich"))).toHaveLength(30);
  await expect(page.locator("#discoverPages")).toContainText("80기업");
  await expect(page.locator("#discoverRows")).toContainText("유보율");
  await expect(page.locator("#discoverStats .r-mini-card").filter({ hasText: "성장·재무 충족" })).toContainText("0종목");
  expect(errors).toEqual([]);
});

test("a system-wide KIS failure pauses enrichment while real base candidates remain usable", async ({ page }) => {
  const { services, requests } = await quickSetup(page, "quick-offline");
  services.kisFinancialRatio = async () => { throw Object.assign(new Error("token limited"), { providerCode: "EGW00133" }); };
  await page.locator("#discoverRun").click();
  await expect(page.locator("#discoverMessage")).toContainText("기초 후보는 계속 비교");
  expect(requests.filter(url => url.endsWith("/enrich"))).toHaveLength(1);
  await expect(page.locator("#discoverPages")).toContainText("80기업");
  await expect(page.locator("#discoverRows")).toContainText("정밀 미확인");
  await expect(page.locator("#discoverPct")).toHaveText("3%");
});

test("precomputed financials load immediately; fast filters exclude unknowns without provider requests", async ({ page }) => {
  const { requests, errors } = await setup(page, "precomputed-filters", 200, false, true, true);
  await expect(page.locator("#discoverPages")).toContainText("80기업");
  await expect(page.locator("#discoverStage")).toContainText("재무 선별 준비 완료");
  expect(requests.filter(r => r.endsWith("/enrich"))).toHaveLength(0);
  await page.locator('[data-discover-preset="quality"]').click();
  await expect(page.locator("#discoverPages")).toContainText("79기업");
  await page.locator("#discover-roe").selectOption("8");
  await expect(page.locator("#discoverPages")).toContainText("40기업");
  await page.locator("#discover-market").selectOption("KOSDAQ");
  await expect(page.locator("#discoverPages")).toContainText("0기업");
  expect(requests.filter(r => r.endsWith("/enrich"))).toHaveLength(0);
  await page.locator('[data-discover-preset="quality"]').click();
  await page.locator("#discoverRun").click();
  await expect.poll(async () => Number(await page.locator("#discoverProgressBar").getAttribute("value"))).toBeGreaterThan(0);
  expect(Number(await page.locator("#discoverProgressBar").getAttribute("value"))).toBeLessThan(100);
  await expect(page.locator("#discoverRun")).toBeEnabled({ timeout: 20000 });
  await expect(page.locator("#discoverPct")).toHaveText("100%");
  await expect(page.locator("#discoverStats .r-mini-card").filter({ hasText: "성장·재무 충족" })).toContainText("79종목");
  await expect(page.locator("#discoverBasis")).toContainText("시세·수급 60기업 확인");
  await expect(page.locator("#discoverErrors")).toBeEmpty();
  const count = requests.length;
  await page.locator('[data-discover-preset="low"]').click();
  await expect(page.locator("#discoverPages")).toContainText("26기업");
  expect(requests.length).toBe(count);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(391);
  await page.screenshot({ path: "test-results/discovery-fast-filters-mobile.png", fullPage: false });
  expect(errors).toEqual([]);
});

test("three-week-old confirmed reports remain filterable and refresh through the main button", async ({ page }) => {
  const { services, requests, errors } = await setup(page, "aged-financials", 0, false, true, true, false, 21);
  let refreshes = 0;
  services.publicFinancials = async code => { refreshes++; return { ...services.financialSnapshot.records[code], financialAt: new Date().toISOString(), annualAt: new Date().toISOString() }; };
  await expect(page.locator("#discoverPages")).toContainText("80기업");
  await expect(page.locator("#discoverFinancialStatus")).toContainText("최신 공시 반영");
  await expect(page.locator("#discoverRows")).toContainText("저장 재무 기준 · 재확인 필요");
  await page.locator("#discoverRun").click();
  await expect(page.locator("#discoverMessage")).toContainText("이번 60기업의 추가 근거", { timeout: 20000 });
  expect(refreshes).toBe(60);
  expect(requests.filter(url => url.endsWith("/enrich"))).toHaveLength(30);
  await expect(page.locator("#discoverPages")).toContainText("80기업");
  expect(errors).toEqual([]);
});

test("zero financial results start real finance requests without changing the selected sound-profit filter", async ({ page }) => {
  const { services, requests, errors } = await quickSetup(page, "empty-finance-recovery");
  await page.locator("#discover-profitability").selectOption("sound");
  await expect(page.locator("#discoverPages")).toContainText("0기업");
  await expect(page.locator("#discoverPct")).toHaveText("0%");
  services.publicFinancials = async () => ({ financialAt: new Date().toISOString(), financialSource: "NAVER", annualAt: new Date().toISOString(),
    annual: { period: "202512", operatingIncome: 100, netIncome: 80 }, ratio: { period: "202606", reserveRatio: 2000, debtRatio: 100, roe: 15 },
    quarters: standaloneQuarters(cumulativeIncome(), 12).map(q => ({ ...q, netIncome: q.operatingIncome * .8 })) });
  await page.locator("#discoverRun").click();
  await expect(page.locator("#discoverMessage")).toContainText("이번 60기업의 추가 근거", { timeout: 20000 });
  await expect(page.locator("#discover-profitability")).toHaveValue("sound");
  await expect(page.locator("#discoverPages")).toContainText("60기업");
  expect(requests.filter(url => url.endsWith("/enrich"))).toHaveLength(30);
  await page.locator("#discoverMore").click();
  await expect(page.locator("#discoverMessage")).toContainText("이번 20기업의 추가 근거", { timeout: 20000 });
  await expect(page.locator("#discoverPages")).toContainText("80기업");
  expect(errors).toEqual([]);
});

test("loss-making Zaram stays out of default results; explicit turnaround view shows losses prices and valuation correctly", async ({ page }) => {
  const context = await setup(page, "zaram-regression", 0, false, true, true);
  const now = new Date();
  const financial = { ...parsePublicFinancials(zaramQuarter, "389020", now), annual: parsePublicAnnuals(zaramAnnual, "389020", now), annualAt: now.toISOString(), annualSource: "NAVER" };
  const healthy = context.discoveryIndex.stocks[0];
  context.discoveryIndex.stocks = [healthy, { code: "389020", name: "자람테크놀로지", market: "KOSDAQ", financials: financial, risk: {} }];
  context.discoveryIndex.total = 2;
  context.services.financialSnapshot.records["389020"] = financial;
  context.services.kisCurrentPrice = async (_env, code) => ({ output: code === "389020" ? { stck_prpr: "11190", w52_lwpr: "8600", w52_hgpr: "64900", per: "0", pbr: "1.28", eps: "-333", bps: "8737" }
    : { stck_prpr: "10400", w52_lwpr: "10000", w52_hgpr: "20000", per: "8.5", pbr: ".8", eps: "1200", bps: "13000" } });
  await page.reload(); await page.locator("#radarOpenScreener").click();
  await expect(page.locator("#discoverPages")).toContainText("1기업");
  await expect(page.locator("#discover-profitability")).toHaveValue("sound");
  await expect(page.locator("#discoverRows")).not.toContainText("자람테크놀로지");
  await page.locator("#discover-profitability").selectOption("quarter");
  await expect(page.locator("#discoverPages")).toContainText("2기업");
  const row = page.locator("#discoverRows > tr").filter({ hasText: "자람테크놀로지" });
  await expect(row).toContainText("적자 이력 · 전환 확인"); await expect(row).toContainText("-71"); await expect(row).toContainText("-38");
  expect(context.requests.filter(r => r.endsWith("/enrich"))).toHaveLength(0);
  await page.locator("#discoverRun").click(); await expect(page.locator("#discoverRun")).toBeEnabled();
  await expect(row.locator(".r-price-range")).toContainText("8,600");
  await expect(row.locator(".r-price-current")).toHaveText("현재가11,190");
  await expect(row.locator(".r-price-range")).toContainText("64,900");
  await expect(row).toContainText("최저가 대비 +30.12%");
  await expect(row).toContainText("적자 · PER 해석 제외"); await expect(row).toContainText("1.28배");
  await expect(row).not.toContainText("핵심 조건 확인");
  const good = page.locator("#discoverRows > tr").filter({ hasText: healthy.name });
  await expect(good.locator(".r-price-emphasis")).toHaveCount(2);
  await expect(good.locator(".r-value-low")).toHaveCount(2);
  await page.locator("#discover-per").selectOption("10");
  await expect(page.locator("#discoverRows")).not.toContainText("자람테크놀로지");
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(391);
  await page.screenshot({ path: "test-results/screener-valuation-mobile.png", fullPage: false });
  await page.reload(); await page.locator("#radarOpenScreener").click();
  await expect(page.locator("#discoverRows")).not.toContainText("자람테크놀로지");
  expect(context.errors).toEqual([]);
});

test("metric headings toggle both sort directions, keep unknowns last, and stay synchronized with the sort controls", async ({ page }) => {
  const { discoveryIndex, requests, errors } = await setup(page, "column-sorting", 0, false, true, true);
  discoveryIndex.stocks = discoveryIndex.stocks.slice(0, 3); discoveryIndex.total = 3;
  for (const [i, s] of discoveryIndex.stocks.entries()) {
    const f = s.financials; f.financialAt = new Date(Date.now() + 1000).toISOString();
    f.ratio.roe = i === 0 ? 20 : i === 1 ? 5 : null;
    f.quarters.at(-1).revenue = i < 2 ? f.quarters.at(-1).operatingIncome / (i === 0 ? .3 : .1) : null;
    f.valuation = { period: "202606", source: "NAVER", per: [12, 5, -10][i], pbr: [2, .5, 0][i] };
    if (i === 2) s.fundamentals.roe = null;
  }
  await page.reload(); await page.locator("#radarOpenScreener").click();
  await expect(page.locator("#discoverPages")).toContainText("3기업");
  const names = () => page.locator("#discoverRows > tr > td:first-child > b").allTextContents();
  for (const metric of ["per", "pbr", "roe", "margin"]) {
    const button = page.locator(`[data-discover-sort="${metric}"]`);
    const ascFirst = ["per", "pbr"].includes(metric);
    await button.click();
    await expect(button.locator("..")).toHaveAttribute("aria-sort", ascFirst ? "ascending" : "descending");
    expect(await names()).toEqual(ascFirst ? ["옥석 테스트1", "옥석 테스트0", "옥석 테스트2"] : ["옥석 테스트0", "옥석 테스트1", "옥석 테스트2"]);
    await button.click();
    await expect(button.locator("..")).toHaveAttribute("aria-sort", ascFirst ? "descending" : "ascending");
    expect(await names()).toEqual(ascFirst ? ["옥석 테스트0", "옥석 테스트1", "옥석 테스트2"] : ["옥석 테스트1", "옥석 테스트0", "옥석 테스트2"]);
    await expect(page.locator("#discoverSort")).toHaveValue(metric);
  }
  await page.locator("#discoverSort").selectOption("per"); await page.locator("#discoverDirection").selectOption("desc");
  await expect(page.locator('[data-discover-sort="per"]').locator("..")).toHaveAttribute("aria-sort", "descending");
  await page.locator('[data-discover-sort="per"]').focus(); await page.keyboard.press("Enter");
  await expect(page.locator("#discoverDirection")).toHaveValue("asc");
  expect(requests.filter(r => r.endsWith("/enrich"))).toHaveLength(0); expect(errors).toEqual([]);
});

test("annual revenue and profitable operating growth can be filtered separately or together without provider calls", async ({ page }) => {
  const { discoveryIndex, requests, errors } = await setup(page, "annual-filters", 0, false, true, true);
  discoveryIndex.stocks = discoveryIndex.stocks.slice(0, 4); discoveryIndex.total = 4;
  for (const [i, s] of discoveryIndex.stocks.entries()) {
    const f = s.financials; f.financialAt = f.annualAt = new Date(Date.now() + 1000).toISOString();
    f.annualHistory = ["202312", "202412", "202512"].map((period, j) => ({ period,
      revenue: (i === 1 ? [100, 120, 110] : [100, 110, 120])[j],
      operatingIncome: (i === 2 ? [10, 12, 11] : [10, 11, 12])[j], netIncome: 8 }));
    if (i === 3) f.annualHistory.splice(1, 1);
    f.annual = f.annualHistory.at(-1);
  }
  await page.reload(); await page.locator("#radarOpenScreener").click();
  await expect(page.locator("#discoverPages")).toContainText("4기업");
  await page.locator("#discover-annualRevenue").selectOption("2");
  await expect(page.locator("#discoverPages")).toContainText("2기업");
  await expect(page.locator("#discoverRows")).toContainText("옥석 테스트2");
  await page.locator("#discover-annualOperating").selectOption("2");
  await expect(page.locator("#discoverPages")).toContainText("1기업");
  await expect(page.locator(".r-annual-growth")).toContainText("100 → 110 → 120");
  await expect(page.locator(".r-annual-growth")).toContainText("2023.12 → 2024.12 → 2025.12");
  await page.locator("#discover-annualRevenue").selectOption("");
  await expect(page.locator("#discoverPages")).toContainText("2기업");
  await expect(page.locator("#discoverRows")).toContainText("옥석 테스트1");
  await page.locator('[data-discover-preset="annual"]').click();
  await expect(page.locator("#discoverPages")).toContainText("1기업");
  const download = page.waitForEvent("download"); await page.locator("#discoverExport").click();
  const csv = await (await import("node:fs/promises")).readFile(await (await download).path(), "utf8");
  expect(csv).toContain("매출_3개년연속증가"); expect(csv).toContain("100 → 110 → 120");
  await page.locator("#discover-annualRevenue").selectOption("1"); await page.locator("#discover-annualOperating").selectOption("");
  await expect(page.locator("#discoverPages")).toContainText("2기업");
  expect(requests.filter(r => r.endsWith("/enrich"))).toHaveLength(0); expect(errors).toEqual([]);
});

test("the top scrollbar and mouse drag scroll together while headers links and watch buttons remain usable", async ({ page }) => {
  const { errors } = await setup(page, "table-drag", 0, false, true, true);
  await expect(page.locator("#discoverRows > tr")).toHaveCount(40);
  const viewport = page.locator(".r-discovery-table"), bar = page.locator("#screenDiscovery .r-table-top-scroll");
  await expect(bar).toBeVisible();
  await bar.evaluate(e => e.scrollIntoView({ block: "start", behavior: "instant" }));
  const box = await viewport.boundingBox(), grip = await page.locator("#discoverRows .r-price-range").first().boundingBox();
  const startX = grip.x + grip.width * .6, startY = grip.y + grip.height / 2;
  await page.mouse.move(startX, startY); await page.mouse.down();
  await page.mouse.move(Math.max(box.x + 15, startX - 250), startY, { steps: 10 }); await page.mouse.up();
  await expect.poll(() => viewport.evaluate(e => e.scrollLeft)).toBeGreaterThan(100);
  await expect.poll(async () => Math.abs(await viewport.evaluate(e => e.scrollLeft) - await bar.evaluate(e => e.scrollLeft))).toBeLessThanOrEqual(1);
  await expect(viewport).not.toHaveClass(/r-table-dragging/);
  await bar.evaluate(e => { e.scrollLeft = 0; });
  await expect.poll(() => viewport.evaluate(e => e.scrollLeft)).toBe(0);
  await bar.focus(); await page.keyboard.press("ArrowRight");
  await expect.poll(() => viewport.evaluate(e => e.scrollLeft)).toBeGreaterThan(0);
  await page.locator('[data-discover-sort="per"]').click();
  await expect(page.locator("#discoverSort")).toHaveValue("per");
  const watch = page.locator("[data-discover-watch]").first(); await watch.click(); await expect(watch).toHaveClass(/active/);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(391);
  await expect(bar).toBeVisible();
  await page.screenshot({ path: "test-results/discovery-sort-scroll-mobile.png", fullPage: false });
  expect(errors).toEqual([]);
});

test("access failures preserve saved financial filtering and identify that refresh needs a valid key", async ({ page }) => {
  const { errors } = await setup(page, "cached-access-error", 0, false, true, true);
  await expect(page.locator("#discoverStage")).toContainText("준비 완료");
  await page.route("**/api/screener/discovery", route => route.fulfill({ status: 401, json: { ok: false, error: "개인 접속키가 없거나 올바르지 않습니다." } }));
  await page.reload(); await page.locator("#radarOpenScreener").click();
  await expect(page.locator("#discoverMessage")).toContainText("저장된 자료로 필터·정렬");
  await expect(page.locator("#discoverMessage")).toContainText("개인 접속키");
  await page.locator("#discover-roe").selectOption("8");
  await expect(page.locator("#discoverPages")).toContainText("40기업");
  expect(errors).toEqual([]);
});

test("every page has prices immediately and refreshes automatically with percentages, without the 60-stock KIS limit", async ({ page }) => {
  const { requests, errors } = await setup(page, "whole-market-quotes", 250, false, true, true, true);
  const prices = () => page.locator("#discoverRows .r-price-current > span").allTextContents();
  await expect(page.locator("#discoverPages")).toContainText("80기업");
  expect((await prices()).every(p => p !== "—")).toBe(true);
  await expect(page.locator("#discoverRows")).toContainText("NAVER");
  await expect(page.locator("#discoverMarketStatus")).toContainText("40/40", { timeout: 20000 });
  await expect(page.locator("#discoverMarketProgress")).toHaveAttribute("value", "100");
  await expect(page.locator("#discoverMarketRetry")).toBeEnabled();
  expect(requests.filter(r => r.endsWith("/quotes"))).toHaveLength(4);
  await page.locator("#discoverNext").click();
  expect((await prices()).every(p => p !== "—")).toBe(true);
  await expect.poll(() => requests.filter(r => r.endsWith("/quotes")).length).toBe(8);
  await expect(page.locator("#discoverMarketRetry")).toBeEnabled({ timeout: 15000 });
  await expect(page.locator("#discoverMarketStatus")).toContainText("40/40");
  await page.locator('[data-discover-sort="per"]').click();
  await expect(page.locator("#discoverRows .r-price-current")).toHaveCount(40);
  expect((await prices()).every(p => p !== "—")).toBe(true);
  expect(requests.filter(r => r.endsWith("/enrich"))).toHaveLength(0);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(391);
  await page.screenshot({ path: "test-results/discovery-all-prices-mobile.png", fullPage: false });
  expect(errors).toEqual([]);
});

test("automatic quote failures keep all saved facts and offer an explicit retry instead of blank prices", async ({ page }) => {
  const { services, requests, errors } = await setup(page, "quote-refresh-failure", 150, false, true, true, true);
  const success = services.publicQuote; services.publicQuote = async () => { throw new Error("provider unavailable"); };
  await expect(page.locator("#discoverMarketStatus")).toContainText("보류 40기업", { timeout: 15000 });
  await expect(page.locator("#discoverMarketRetry")).toBeEnabled();
  expect((await page.locator("#discoverRows .r-price-current > span").allTextContents()).every(p => p !== "—")).toBe(true);
  await expect(page.locator("#discoverPages")).toContainText("80기업");
  const count = requests.filter(r => r.endsWith("/quotes")).length;
  services.publicQuote = success; await page.locator("#discoverMarketRetry").click();
  await expect(page.locator("#discoverMarketRetry")).toBeEnabled({ timeout: 15000 });
  await expect(page.locator("#discoverMarketStatus")).not.toContainText("보류");
  expect(requests.filter(r => r.endsWith("/quotes"))).toHaveLength(count + 4);
  expect(errors).toEqual([]);
});

test("selecting an unconfirmed 20-day flow filter still allows collecting that evidence", async ({ page }) => {
  const { requests } = await setup(page, "missing-flow-condition", 0, false, true, true, true);
  await page.locator("#discover-foreign").selectOption("foreign20");
  await expect(page.locator("#discoverPages")).toContainText("0기업");
  await page.locator("#discoverRun").click();
  await expect(page.locator("#discoverRun")).toBeEnabled({ timeout: 30000 });
  await expect(page.locator("#discoverPages")).toContainText("60기업");
  expect(requests.filter(r => r.endsWith("/enrich"))).toHaveLength(30);
});

test("blocked market sources still show the official directory with a visible snapshot date", async ({ page }) => {
  const { errors, services } = await setup(page, "blocked-list");
  services.loadStockUniverse = async () => { throw new Error("HTTP 403"); };
  await page.locator("#screenUniverse").click();
  await expect(page.locator("#screenCoverage")).toContainText("기준 배포 목록");
  await expect(page.locator("#screenCoverage")).toContainText("KIS 공식 마스터 배포 목록");
  await expect(page.locator("#screenStats")).toContainText(`${bundledUniverse.stocks.length.toLocaleString("ko-KR")}종목`);
  await expect(page.locator("#screenMessage")).not.toContainText("불러오지 못했습니다");
  expect(errors).toEqual([]);
});

test("failed finance preflight stops after two stocks, shows the cause and resumes after recovery", async ({ page }) => {
  const { errors, services, requests } = await setup(page, "finance-failure");
  const ratio = services.kisFinancialRatio;
  services.kisFinancialRatio = async () => { throw Object.assign(new Error("provider secret must not be shown"), { providerCode: "EGW00133" }); };
  await page.locator("#screenRun").click();
  await expect(page.locator("#screenProgressText")).toContainText("연결 오류로 중단");
  expect(requests.filter(url => url.endsWith("/batch"))).toHaveLength(1);
  await expect(page.locator("#screenProgressText")).toContainText("2/120");
  await expect(page.locator("#screenMessage")).toContainText("60초");
  await expect(page.locator("#screenOtherRows")).toContainText("EGW00133");
  await expect(page.locator("#screenRows")).toContainText("조건을 판단할 수 없습니다");
  await expect(page.locator("#screenStats .r-mini-card").filter({ hasText: "재무비율 확인" })).toContainText("0종목");
  await expect(page.locator("#screenOtherRows")).not.toContainText("provider secret");
  services.kisFinancialRatio = ratio;
  await page.reload(); await page.locator("#radarOpenScreener").click(); await page.locator("#screenAdvanced > summary").click();
  await expect(page.locator("#screenRun")).toBeEnabled();
  await page.locator("#screenRun").click();
  await expect(page.locator("#screenProgressText")).toContainText("조회 종료", { timeout: 30000 });
  await expect(page.locator("#screenPageInfo")).toContainText("120종목");
  expect(errors).toEqual([]);
});

test("a failed HTTP batch remains unqueried and cannot become a completed full-market scan", async ({ page }) => {
  await setup(page, "batch-failure"); let batches = 0;
  await page.route("**/api/screener/batch", async route => { batches++; await route.fulfill({ status: 502, json: { ok: false, error: "KIS upstream unavailable" } }); });
  await page.locator("#screenRun").click();
  await expect(page.locator("#screenProgressText")).toContainText("연결 오류로 중단");
  expect(batches).toBe(1);
  await expect(page.locator("#screenOtherSummary")).toContainText("미조회 120종목");
  await expect(page.locator("#screenMessage")).toContainText("KIS upstream unavailable");
});

test("whole market has no 25-stock cap, filters, ranks, paginates and exports all matching companies", async ({ page }) => {
  const { errors, requests } = await setup(page, "complete");
  await page.locator("#screenUniverse").click(); await expect(page.locator("#screenCoverage")).toContainText("전체 목록 120종목");
  await page.locator("#screenRun").click(); await expect(page.locator("#screenProgressText")).toContainText("조회 종료", { timeout: 30000 });
  await expect(page.locator("#screenPageInfo")).toContainText("120종목");
  await expect(page.locator("#screenRows > tr")).toHaveCount(100);
  await page.locator("#screenNext").click(); await expect(page.locator("#screenRows > tr")).toHaveCount(20);
  await page.locator("#screenSort").selectOption("foreign");
  await expect(page.locator("#screenRows > tr").first()).toContainText("200059");
  await page.locator("#screenRows [data-screen-expand]").first().click(); await expect(page.locator(".r-screen-evidence")).toContainText("개별 분기로 환산");
  const before = requests.length;
  await page.locator("#screenDebt").fill("50"); await page.locator("#screenDebt").dispatchEvent("change");
  await expect(page.locator("#screenPageInfo")).toContainText("0종목");
  await page.locator("#screenDebt").fill("150"); await page.locator("#screenDebt").dispatchEvent("change");
  await expect(page.locator("#screenPageInfo")).toContainText("120종목"); expect(requests.length).toBe(before);
  const download = page.waitForEvent("download"); await page.locator("#screenExport").click(); expect((await download).suggestedFilename()).toBe("whole-market-screen.csv");
  await page.locator("#screenConsecutive").selectOption("2"); await page.locator("#screenGrowthMode").selectOption("yoy");
  await expect(page.locator("#screenPageInfo")).toContainText("120종목");
  await page.evaluate(() => scrollTo(0, 0));
  await page.screenshot({ path: "test-results/full-market-desktop.png", fullPage: false });
  expect(errors).toEqual([]);
});

test("stop, reload and resume restore browser data and only query unprocessed companies", async ({ page }) => {
  const { errors, requests } = await setup(page, "resume", 80);
  await page.locator("#screenRun").click();
  await expect.poll(() => requests.filter(r => r.endsWith("/batch")).length).toBeGreaterThan(0);
  await page.locator("#screenStop").click(); await expect(page.locator("#screenProgressText")).toContainText("중지됨");
  await page.reload(); await page.locator("#radarOpenScreener").click(); await page.locator("#screenAdvanced > summary").click();
  await expect(page.locator("#screenRun")).toBeEnabled(); await expect(page.locator("#screenCoverage")).toContainText("전체 목록 120종목");
  const previousCount = requests.filter(r => r.endsWith("/batch")).length;
  await page.locator("#screenRun").click(); await expect(page.locator("#screenProgressText")).toContainText("조회 종료", { timeout: 20000 });
  const resumedCount = requests.filter(r => r.endsWith("/batch")).length - previousCount;
  expect(resumedCount).toBeLessThan(60); await expect(page.locator("#screenPageInfo")).toContainText("120종목");
  expect(errors).toEqual([]);
});

test("full-market mobile layout and company handoff preserve original FF selection", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { errors } = await setup(page, "mobile");
  await page.locator("#screenMarket").selectOption("KOSDAQ");
  await page.locator("#screenRun").click(); await expect(page.locator("#screenProgressText")).toContainText("조회 종료");
  await expect(page.locator("#screenPageInfo")).toContainText("60종목");
  const dimensions = await page.evaluate(() => ({ viewport: innerWidth, document: document.documentElement.scrollWidth }));
  expect(dimensions.document).toBeLessThanOrEqual(dimensions.viewport + 1);
  await page.evaluate(() => scrollTo(0, 0));
  await page.screenshot({ path: "test-results/full-market-mobile.png", fullPage: false });
  const code = await page.locator("[data-screen-company]").first().getAttribute("data-screen-company");
  await page.locator("[data-screen-company]").first().click();
  await expect(page.locator("#valuePanel")).toBeVisible(); await expect(page.locator("#stockCode")).toHaveValue(code);
  expect(errors).toEqual([]);
});
