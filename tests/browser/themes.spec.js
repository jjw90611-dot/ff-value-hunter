import { test, expect } from "@playwright/test";
import { themeFixture, themeNow } from "../theme-fixtures.js";
import { THEME_CATALOG } from "../../src/theme-catalog.js";
import themeCloses from "../../src/data/theme-closes.json" with { type: "json" };

async function setup(page, { auth = false, failures = false } = {}) {
  const fixture = themeFixture(), errors = [], calls = [];
  await page.clock.install({ time: themeNow });
  page.on("pageerror", error => errors.push(error.message));
  await page.route("**/api/themes**", async route => {
    const request = route.request(); calls.push(request.url());
    if (auth && request.headers()["x-app-key"] !== "theme-access-fixture") return route.fulfill({ status: 401, json: { ok: false, error: "개인 접속키가 없거나 올바르지 않습니다." } });
    if (request.method() === "GET") return route.fulfill({ json: fixture });
    const codes = request.postDataJSON().codes;
    return route.fulfill({ json: { ok: true, records: failures ? [] : codes.map(key => fixture.snapshot.records[key]), failures: failures ? codes.map(code => ({ code, message: "제공처 연결 보류" })) : [] } });
  });
  await page.goto("/#themes");
  return { fixture, errors, calls };
}

test("the real Worker and deployed closing-price snapshot render the theme tab without a KIS key or outbound quotes", async ({ page }) => {
  const errors = [], quoteCalls = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.clock.install({ time: Date.parse(themeCloses.generatedAt) + 1000 });
  await page.route("**/api/themes/quotes", async route => { quoteCalls.push(route.request().url()); await route.fulfill({ json: { ok: true, records: [], failures: [] } }); });
  await page.setViewportSize({ width: 1400, height: 1100 });
  await page.goto("/#themes");
  await expect(page.locator("#themeDirectory .t-theme-card")).toHaveCount(45);
  await expect(page.locator("#themeStats")).toContainText("155종목");
  await expect(page.locator("#themeUsDate")).toHaveText(themeCloses.records["US:NVDA.O"].history[0].date.replaceAll("-", "."));
  await expect(page.locator("#themeDetail")).toContainText("네이버페이 증권");
  expect(quoteCalls).toEqual([]); expect(errors).toEqual([]);
  await page.locator("#themeApp").scrollIntoViewIfNeeded();
  await page.screenshot({ path: "test-results/theme-bridge-real-data.png", fullPage: false });
});

test("the new tab shows the US closing session, rising fields, Korean counterparts and direct Naver links", async ({ page }) => {
  const state = await setup(page);
  await expect(page.locator("#themesPanel")).toBeVisible(); await expect(page.locator("#valuePanel")).toBeHidden();
  await expect(page.locator("#themeUsDate")).toHaveText("2026.12.29");
  await expect(page.locator("#themeDirectory .t-theme-card")).toHaveCount(45);
  await expect(page.locator("#themeSignals")).toContainText("양자 기술");
  await page.locator('#themeDirectory [data-theme-select="quantum"]').click();
  await expect(page.locator("#themeDetail")).toContainText("국내 목록은 주로 양자보안");
  await expect(page.locator("#themeDetail .t-stock-panel")).toHaveCount(2);
  await expect(page.locator('#themeDetail a[href="https://m.stock.naver.com/worldstock/stock/IONQ.K/total"]')).toHaveAttribute("target", "_blank");
  await expect(page.locator('#themeDetail a[href="https://m.stock.naver.com/domestic/stock/356680/total"]')).toHaveAttribute("rel", "noopener noreferrer");
  await expect(page.locator("#themeDetail")).toContainText("$100.00");
  expect(state.errors).toEqual([]);
  await page.screenshot({ path: "test-results/theme-bridge-desktop.png", fullPage: false });
});

test("country views, sector and stock search, complete CSV and keyboard navigation work together", async ({ page }) => {
  const state = await setup(page);
  await expect(page.locator("#themeDirectory .t-theme-card")).toHaveCount(45);
  await page.locator('[data-theme-view="US"]').click(); await expect(page.locator("#themeSignalsSection")).toBeHidden();
  await expect(page.locator("#themeDetail .t-stock-panel")).toHaveCount(1);
  await page.locator("#themeSector").selectOption("반도체");
  await expect(page.locator("#themeDirectory .t-theme-card")).toHaveCount(5);
  await page.locator("#themeSector").selectOption(""); await page.locator("#themeSearch").fill("IONQ");
  await expect(page.locator("#themeDirectory .t-theme-card")).toHaveCount(1);
  await page.locator('[data-theme-view="KR"]').click();
  await expect(page.locator("#themeDirectoryTitle")).toContainText("한국 테마주");
  await page.locator('#themeDirectory [data-theme-select="quantum"]').click();
  await expect(page.locator("#themeDetail")).toContainText("엑스게이트");
  const download = page.waitForEvent("download"); await page.locator("#themeExport").click(); expect((await download).suggestedFilename()).toBe("theme-bridge.csv");
  await page.locator("#themesTab").focus(); await page.keyboard.press("ArrowRight");
  await expect(page.locator("#analystPanel")).toBeVisible();
  await page.locator("#themesTab").click(); await expect(page.locator("#themesPanel")).toBeVisible();
  expect(state.errors).toEqual([]);
});

test("refresh failures preserve prices and dates while showing actual progress and recover through the shared key", async ({ page }) => {
  const state = await setup(page, { auth: true, failures: true });
  await expect(page.locator(".access-drawer")).toHaveAttribute("open", "");
  await page.locator("#accessKey").fill("theme-access-fixture"); await page.locator("#saveAccess").click();
  await expect(page.locator("#themeUsDate")).toHaveText("2026.12.29");
  await page.locator("#themeRefresh").click();
  await expect(page.locator("#themeMessage")).toContainText("종가 확인 완료", { timeout: 30000 });
  await expect(page.locator("#themeMessage")).toContainText("이전 확인 자료와 날짜를 유지");
  await expect(page.locator("#themeProgressPct")).toHaveText("100%");
  await expect(page.locator("#themeDetail")).toContainText("$100.00");
  expect(state.calls.filter(url => url.endsWith("/quotes")).length).toBeGreaterThan(30);
  expect(state.errors).toEqual([]);
});

test("mobile themes and stock tables remain inside the page and country switching preserves the selection", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const state = await setup(page);
  await expect(page.locator("#themeDirectory .t-theme-card")).toHaveCount(THEME_CATALOG.themes.length);
  await page.locator('#themeDirectory [data-theme-select="ai-chips"]').click();
  await page.locator('[data-theme-view="KR"]').click(); await expect(page.locator("#themeDetail h2")).toHaveText("AI 반도체");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(391);
  await page.screenshot({ path: "test-results/theme-bridge-mobile.png", fullPage: false });
  expect(state.errors).toEqual([]);
});
