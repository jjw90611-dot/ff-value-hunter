import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { themeFixture, themeNow, lumberFixture, lumberNow } from "../theme-fixtures.js";
import { THEME_CATALOG } from "../../src/theme-catalog.js";
import themeCloses from "../../src/data/theme-closes.json" with { type: "json" };

async function setup(page, { auth = false, failures = false } = {}) {
  const fixture = themeFixture(), errors = [], calls = [];
  await page.clock.install({ time: themeNow }); page.on("pageerror", e => errors.push(e.message));
  await page.route("**/api/themes**", async route => {
    const request = route.request(); calls.push({ url: request.url(), body: request.method() === "POST" ? request.postDataJSON() : null });
    if (auth && request.headers()["x-app-key"] !== "theme-access-fixture") return route.fulfill({ status: 401, json: { ok: false, error: "개인 접속키가 없거나 올바르지 않습니다." } });
    if (new URL(request.url()).pathname === "/api/themes/status") return route.fulfill({ json: { ok: true, generatedAt: fixture.snapshot.generatedAt, catalogUpdatedAt: fixture.catalog.updatedAt } });
    if (request.method() === "GET") return route.fulfill({ json: fixture });
    const codes = request.postDataJSON().codes;
    return route.fulfill({ json: { ok: true, records: failures ? [] : codes.map(k => fixture.snapshot.records[k]).filter(Boolean), failures: failures ? codes.map(code => ({ code, message: "제공처 연결 보류" })) : [] } });
  });
  await page.goto("/#themes"); await expect(page.locator('[data-theme-view="US"]')).toHaveAttribute("aria-pressed", "true");
  await page.locator('[data-theme-view="bridge"]').click(); return { fixture, errors, calls };
}

test("the real Worker serves every source classification with saved closes and no per-stock fanout", async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem("ff_access_key", "browser-test-access-only"));
  const errors = [], quoteCalls = [];
  page.on("pageerror", e => errors.push(e.message)); await page.clock.install({ time: Date.parse(themeCloses.generatedAt) + 1000 });
  await page.route("**/api/themes/quotes", async route => { quoteCalls.push(route.request().url()); await route.fulfill({ json: { ok: true, records: [], failures: [] } }); });
  await page.setViewportSize({ width: 1400, height: 1100 }); await page.goto("/#themes");
  await expect(page.locator("#themeDirectory .t-theme-card")).toHaveCount(24);
  await expect(page.locator("#themeStats")).toContainText(`${THEME_CATALOG.sourceSummary.stocks.toLocaleString("ko-KR")}종목`);
  await expect(page.locator("#themeUsDate")).toHaveText(themeCloses.records["US:NVDA.O"].history[0].date.replaceAll("-", "."));
  const syncResponse = await page.request.get("/api/themes/status"), syncBody = await syncResponse.text();
  expect(syncResponse.status()).toBe(200); expect(JSON.parse(syncBody).generatedAt).toBe(themeCloses.generatedAt); expect(syncBody.length).toBeLessThan(1000);
  await page.locator('[data-theme-view="KR"]').click();
  await expect(page.locator("#themeDirectoryMeta")).toContainText(`${THEME_CATALOG.sourceSummary.KR}/${THEME_CATALOG.sourceSummary.KR}`);
  await page.locator("#themeSearch").fill("2차전지");
  await page.locator('#themeDirectory [data-theme-select="judal-kr-39"]').click();
  await expect(page.locator("#themeDetail h2")).toHaveText("2차전지");
  const battery = THEME_CATALOG.themes.find(t => t.id === "judal-kr-39");
  await expect(page.locator("#themeDetail tbody tr")).toHaveCount(battery.kr.length);
  await expect(page.locator('#themeDetail a[href="https://m.stock.naver.com/domestic/stock/373220/total"]')).toContainText("LG에너지솔루션");
  expect(quoteCalls).toEqual([]); expect(errors).toEqual([]);
  await page.screenshot({ path: "test-results/theme-full-catalog-real.png", fullPage: false });
});

test("the real US directory opens by default and exposes all energy members and every unique US stock", async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem("ff_access_key", "browser-test-access-only"));
  const errors = [], quoteCalls = [];
  page.on("pageerror", e => errors.push(e.message)); await page.clock.install({ time: Date.parse(themeCloses.generatedAt) + 1000 });
  await page.route("**/api/themes/quotes", async route => { quoteCalls.push(route.request().url()); await route.fulfill({ json: { ok: true, records: [], failures: [] } }); });
  await page.setViewportSize({ width: 1400, height: 1100 }); await page.goto("/#themes");
  await expect(page.locator('[data-theme-view="US"]')).toHaveAttribute("aria-pressed", "true");
  const us = THEME_CATALOG.themes.filter(t => t.source?.market === "US"), energy = us.find(t => t.id === "judal-us-20831");
  const all = [...new Map(us.flatMap(t => t.us).map(s => [s.ticker, s])).values()];
  await expect(page.locator("#themeSectorShortcuts button")).toHaveCount(us.filter(t => t.kind === "섹터").length);
  await expect(page.locator("#themeSectorShortcuts")).toContainText(`${all.length.toLocaleString("ko-KR")}종목`);
  await expect(page.locator("#themeDetail")).toBeHidden();
  await page.locator("#themeDirectoryTitle").scrollIntoViewIfNeeded();
  await page.screenshot({ path: "test-results/theme-us-complete-desktop.png" });
  for (const kind of ["테마", "산업", "섹터"]) {
    await page.locator("#themeKind").selectOption(kind);
    await expect(page.locator("#themeDirectoryMeta")).toContainText(`${us.filter(t => t.kind === kind).length}/${us.length}개 분류`);
  }
  await page.locator('#themeSectorShortcuts [data-theme-select="judal-us-20831"]').click();
  await expect(page.locator("#themeDetail h2")).toHaveText("에너지");
  await expect(page.locator("#themeDetail .t-stock-panel-head")).toContainText(`전체 ${energy.us.length}종목`);
  await expect(page.locator("#themeDetail tbody tr")).toHaveCount(40);
  await expect(page.locator('#themeDetail a[href="https://m.stock.naver.com/worldstock/stock/XOM/total"]')).toBeVisible();
  await page.locator('#themeDetail nav').first().getByRole("button", { name: "마지막", exact: true }).click();
  await expect(page.locator("#themeDetail tbody tr")).toHaveCount(energy.us.length % 40 || 40);
  await expect(page.locator("#themeDetail tbody")).toContainText(energy.us.at(-1).ticker);
  await page.locator("#themeMemberSearch").fill("XOM");
  await expect(page.locator("#themeDetail tbody tr")).toHaveCount(1);
  const selectedDownload = page.waitForEvent("download"); await page.locator("#themeMemberExport").click();
  expect((await readFile(await (await selectedDownload).path(), "utf8")).split(/\r?\n/).filter(Boolean)).toHaveLength(energy.us.length + 1);
  await page.locator('[data-directory-view="stocks"]').click();
  await expect(page.locator("#themeDirectoryMeta")).toContainText(`${all.length.toLocaleString("ko-KR")}개 검색 결과`);
  await expect(page.locator("#themeDirectory tbody tr")).toHaveCount(40);
  const download = page.waitForEvent("download"); await page.locator("#themeExport").click();
  const csv = await readFile(await (await download).path(), "utf8");
  expect(csv.split(/\r?\n/).filter(Boolean)).toHaveLength(all.length + 1);
  for (const stock of all) expect(csv).toContain(stock.ticker);
  const unsupported = all.find(s => s.resolution === "unavailable");
  await page.locator("#themeSearch").fill(unsupported.ticker); await expect(page.locator("#themeDirectory")).toContainText("네이버 연결 미지원");
  await page.locator("#themeSearch").fill("XOM"); await expect(page.locator("#themeDirectory tbody tr")).toHaveCount(1);
  await expect(page.locator('#themeDirectory a[href="https://m.stock.naver.com/worldstock/stock/XOM/total"]')).toHaveAttribute("target", "_blank");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator("#themeDirectoryTitle").scrollIntoViewIfNeeded();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(391);
  await page.screenshot({ path: "test-results/theme-us-complete-mobile.png" });
  expect(errors).toEqual([]); expect(quoteCalls).toEqual([]);
});

test("a positive theme mean exposes its declining majority and individual LPX and TREX returns", async ({ page }) => {
  const fixture = lumberFixture(), errors = [], quoteCalls = [];
  page.on("pageerror", e => errors.push(e.message)); await page.clock.install({ time: lumberNow });
  await page.route("**/api/themes**", async route => {
    if (route.request().method() === "POST") { quoteCalls.push(route.request().url()); return route.fulfill({ json: { ok: true, records: [], failures: [] } }); }
    return route.fulfill({ json: fixture });
  });
  await page.goto("/#themes");
  const card = page.locator("#themeDirectory .t-theme-card");
  await expect(card).toHaveAttribute("data-tone", "down");
  await expect(card.locator(".t-card-return")).toHaveText("중앙값-1.46%");
  await expect(card.locator(".t-summary-stats")).toContainText("단순평균 +5.46%");
  await expect(card.locator(".t-summary-stats")).toContainText("상승 1 · 하락 7 · 보합 0");
  await expect(card.locator(".t-distribution-note")).toHaveText("평균은 상승 · 확인 종목 과반 하락");
  await expect(card.locator(".t-constituent").filter({ hasText: "루이지애나-퍼시픽" })).toContainText("-2.11%");
  await expect(card.locator(".t-constituent").filter({ hasText: "트렉스" })).toContainText("-1.45%");
  await expect(card.locator('a[href="https://m.stock.naver.com/worldstock/stock/LPX/total"]')).toHaveAttribute("target", "_blank");
  await card.locator('[data-theme-select="judal-us-20988"]').click();
  await expect(page.locator("#themeDetail .t-detail-return")).toContainText("중앙값-1.46%");
  await expect(page.locator("#themeDetail tbody tr").filter({ hasText: "루이지애나-퍼시픽" })).toContainText("$67.16");
  await expect(page.locator("#themeDetail tbody tr").filter({ hasText: "CL 워크샵 그룹 ADR" })).toContainText("+59.30%");
  await page.locator("#themeSort").selectOption("meanRise"); await expect(card.locator(".t-card-return")).toContainText("중앙값");
  await page.locator("#themeDirectoryTitle").scrollIntoViewIfNeeded();
  await page.screenshot({ path: "test-results/theme-lumber-distribution-desktop.png" });
  await page.setViewportSize({ width: 390, height: 844 });
  await card.scrollIntoViewIfNeeded(); expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(391);
  await card.screenshot({ path: "test-results/theme-lumber-distribution-mobile.png" });
  await page.locator('[data-directory-view="stocks"]').click();
  await expect(page.locator("#themeSort")).toHaveValue("rise");
  await expect(page.locator('#themeSort option[value="rise"]')).toHaveText("개별 등락률 높은 순");
  await expect(page.locator("#themeDirectory tbody tr").first()).toContainText("CL 워크샵 그룹 ADR");
  expect(errors).toEqual([]); expect(quoteCalls).toEqual([]);
});

test("the bridge keeps completed US closes, Korean counterparts and direct Naver links", async ({ page }) => {
  const state = await setup(page);
  await expect(page.locator("#themesPanel")).toBeVisible(); await expect(page.locator("#valuePanel")).toBeHidden();
  await expect(page.locator("#themeUsDate")).toHaveText("2026.12.29");
  await page.locator('#themeDirectory [data-theme-select="quantum"]').click();
  await expect(page.locator("#themeDetail")).toContainText("국내 목록은 주로 양자보안");
  await expect(page.locator("#themeDetail .t-stock-panel")).toHaveCount(2);
  await expect(page.locator('#themeDetail a[href="https://m.stock.naver.com/worldstock/stock/IONQ.K/total"]')).toHaveAttribute("target", "_blank");
  await expect(page.locator('#themeDetail a[href="https://m.stock.naver.com/domestic/stock/356680/total"]')).toHaveAttribute("rel", "noopener noreferrer");
  await expect(page.locator("#themeDetail")).toContainText("$100.00"); expect(state.errors).toEqual([]);
});

test("country directories separate source kinds and member pagination and CSV retain the entire result", async ({ page }) => {
  const state = await setup(page);
  await page.locator('[data-theme-view="US"]').click(); await expect(page.locator("#themeSignalsSection")).toBeHidden();
  await page.locator("#themeSearch").fill("반도체");
  await expect(page.locator('#themeDirectory [data-theme-select="judal-us-1028"]')).toHaveCount(1);
  await expect(page.locator('#themeDirectory [data-theme-select="judal-us-20845"]')).toHaveCount(1);
  await expect(page.locator("#themeDirectory")).toContainText("산업"); await expect(page.locator("#themeDirectory")).toContainText("테마");
  await page.locator('#themeDirectory [data-theme-select="judal-us-1028"]').click();
  await expect(page.locator("#themeDetail .t-country-bridges")).toContainText("SK하이닉스");
  await page.locator("#themeSearch").fill("ETF");
  await page.locator('#themeDirectory [data-theme-select="judal-us-1529"]').click();
  await expect(page.locator("#themeDetail tbody tr")).toHaveCount(40);
  await page.locator('#themeDetail [data-page-scope="US"][data-page="2"]').first().click();
  await expect(page.locator('#themeDetail nav').first()).toContainText("2 /");
  await page.locator("#themeSearch").fill("ETF");
  const download = page.waitForEvent("download"); await page.locator("#themeExport").click();
  const file = await download, csv = await readFile(await file.path(), "utf8");
  const expected = state.fixture.catalog.themes.find(t => t.id === "judal-us-1529").us.length;
  expect(csv.split(/\r?\n/).filter(Boolean)).toHaveLength(expected + 1);
  await page.locator("#themesTab").focus(); await page.keyboard.press("ArrowRight"); await expect(page.locator("#analystPanel")).toBeVisible();
  expect(state.errors).toEqual([]);
});

test("stock overlaps consolidate rows, expand all memberships and navigate to their exact source theme", async ({ page }) => {
  const state = await setup(page);
  await page.locator('[data-theme-view="overlap"]').click(); await page.locator("#themeSearch").fill("삼성SDI");
  await expect(page.locator("#themeDirectory .t-overlap-card")).toHaveCount(1);
  await page.locator("#themeDirectory details summary").click();
  await expect(page.locator("#themeDirectory details")).toContainText("2차전지");
  await page.locator('#themeDirectory details [data-theme-select="judal-kr-39"]').click();
  await expect(page.locator('[data-theme-view="KR"]')).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#themeDetail h2")).toHaveText("2차전지");
  await expect(page.locator("#themeDetail .t-related")).toContainText("공통");
  await expect(page.locator("#themeResearch article")).toHaveCount(4); expect(state.errors).toEqual([]);
  await page.screenshot({ path: "test-results/theme-overlap-desktop.png", fullPage: false });
});

test("refresh only queries the selected theme and preserves failed prices through shared-key recovery", async ({ page }) => {
  const state = await setup(page, { auth: true, failures: true });
  await expect(page.locator(".access-drawer")).toHaveAttribute("open", "");
  await page.locator("#accessKey").fill("theme-access-fixture"); await page.locator("#saveAccess").click();
  await expect(page.locator("#themeUsDate")).toHaveText("2026.12.29");
  await page.locator('#themeDirectory [data-theme-select="quantum"]').click(); await page.locator("#themeRefresh").click();
  await expect(page.locator("#themeMessage")).toContainText("종가 확인 완료");
  await expect(page.locator("#themeMessage")).toContainText("이전 확인 자료와 날짜를 유지");
  await expect(page.locator("#themeProgressPct")).toHaveText("100%");
  await expect(page.locator("#themeDetail")).toContainText("$100.00");
  const requested = state.calls.filter(c => c.body).flatMap(c => c.body.codes), selected = state.fixture.catalog.themes.find(t => t.id === "quantum");
  expect(new Set(requested)).toEqual(new Set([...selected.us, ...selected.kr].map(s => `${s.market}:${s.code}`)));
  expect(state.errors).toEqual([]);
});

test("mobile full catalog, overlaps and source tables remain within the page", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 }); const state = await setup(page);
  await expect(page.locator("#themeDirectory .t-theme-card")).toHaveCount(24);
  await page.locator('[data-theme-view="KR"]').click();
  await page.locator('#themeDirectory [data-theme-select="judal-kr-39"]').click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(391);
  await page.locator('[data-theme-view="overlap"]').click(); await page.locator("#themeSearch").fill("삼성SDI");
  await expect(page.locator("#themeDirectory .t-overlap-card")).toHaveCount(1);
  await page.locator("#themeDirectory details summary").click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(391);
  await page.screenshot({ path: "test-results/theme-overlap-mobile.png", fullPage: false }); expect(state.errors).toEqual([]);
});

test("an open theme tab checks for new snapshots, displays the real collection date and preserves filters and prices on failures", async ({ page }) => {
  const now = themeNow + 86400000, initial = themeFixture(), next = structuredClone(initial), errors = [];
  page.on("pageerror", error => errors.push(error.message)); await page.clock.install({ time: now });
  for (const payload of [initial, next]) for (const record of Object.values(payload.snapshot.records)) record.fetchedAt = new Date(now).toISOString();
  initial.snapshot.generatedAt = new Date(now).toISOString(); next.snapshot.generatedAt = new Date(now + 300000).toISOString();
  for (const record of Object.values(next.snapshot.records).filter(r => r.market === "US")) { record.history.unshift({ date: "2026-12-30", close: 110, changePct: 10 }); record.fetchedAt = next.snapshot.generatedAt; }
  let active = initial, indexes = 0, checks = 0, quotes = 0, fail = false;
  await page.route("**/api/themes**", async route => {
    const request = route.request();
    if (request.method() === "POST") { quotes++; return route.fulfill({ json: { ok: true, records: [], failures: [] } }); }
    if (new URL(request.url()).pathname === "/api/themes/status") {
      checks++;
      return route.fulfill(fail ? { status: 503, json: { ok: false, error: "자료 확인 지연" } } : { json: { ok: true, generatedAt: active.snapshot.generatedAt, catalogUpdatedAt: active.catalog.updatedAt } });
    }
    indexes++; return route.fulfill({ json: active });
  });
  await page.goto("/#themes"); await expect(page.locator("#themeUsDate")).toHaveText("2026.12.29");
  await expect(page.locator("#themeUpdatedAt")).toContainText("2026. 12. 31.");
  await expect(page.locator("#themeRefresh")).toBeDisabled(); await expect(page.locator("#themeReload")).toBeEnabled();
  await page.locator('#themeSectorShortcuts [data-theme-select="judal-us-20831"]').click();
  await page.locator("#themeSector").selectOption("전력 · 에너지"); await page.locator("#themeSearch").fill("에너지");
  await page.locator('#themeDetail nav').first().getByRole("button", { name: "다음", exact: true }).click();
  active = next; await page.clock.fastForward(300001);
  await expect(page.locator("#themeUsDate")).toHaveText("2026.12.30");
  await expect(page.locator("#themeSessionNote")).toContainText("한국시간 2026.12.31 새벽 마감분");
  await expect(page.locator("#themeUpdatedAt")).toContainText("11:05");
  await expect(page.locator("#themeSector")).toHaveValue("전력 · 에너지"); await expect(page.locator("#themeSearch")).toHaveValue("에너지");
  await expect(page.locator("#themeDetail h2")).toHaveText("에너지"); await expect(page.locator("#themeDetail nav").first()).toContainText("2 /");
  expect(indexes).toBe(2); expect(checks).toBe(1); expect(quotes).toBe(0);
  await page.clock.fastForward(300001); await expect.poll(() => checks).toBe(2); expect(indexes).toBe(2);
  const collectionDate = await page.locator("#themeUpdatedAt").textContent();
  await page.locator("#themeReload").click(); await expect(page.locator("#themeMessage")).toContainText("현재 배포된 최신 전체 자료");
  fail = true; await page.locator("#themeReload").click(); await expect(page.locator("#themeLastChecked")).toContainText("기존 자료와 기준일 유지");
  await expect(page.locator("#themeUpdatedAt")).toHaveText(collectionDate); await expect(page.locator("#themeUsDate")).toHaveText("2026.12.30");
  const priorChecks = checks; fail = false;
  await page.locator("#chartsTab").click(); await page.clock.fastForward(300001); expect(checks).toBe(priorChecks);
  await page.locator("#themesTab").click(); await expect.poll(() => checks).toBe(priorChecks + 1);
  await expect(page.locator("#themeLastChecked")).toContainText("이 화면의 최근 확인"); expect(indexes).toBe(2); expect(errors).toEqual([]);
  await page.locator(".t-sync").screenshot({ path: "test-results/theme-auto-update-status.png" });
});
