import { test, expect } from "@playwright/test";
import { snapshot } from "../fixtures.js";
import { researchFixture } from "../research-fixtures.js";

async function setup(page, { failNews = false, auth = false } = {}) {
  const errors = [], calls = []; let retries = 0;
  page.on("pageerror", error => errors.push(error.message));
  await page.route("**/api/radar/**", async route => {
    const request = route.request(), url = new URL(request.url()); calls.push(url.pathname);
    if (auth && request.headers()["x-app-key"] !== "test-access-only") return route.fulfill({ status: 401, json: { ok: false, error: "개인 접속키가 없거나 올바르지 않습니다." } });
    if (url.pathname.endsWith("/status")) return route.fulfill({ json: { ok: true, kis: true, ai: false } });
    if (url.pathname.includes("/stocks/")) return route.fulfill({ json: { ok: true, stock: { ...snapshot("005930", "테스트기업"), fetchedAt: new Date().toISOString(), market: "KOSPI", industry: "테스트 업종", marketCap: 1e12 } } });
    if (url.pathname.endsWith("/research")) {
      const research = researchFixture();
      if (failNews && url.searchParams.get("refresh") !== "1") research.news = { available: false, status: "unavailable", message: "테스트 뉴스 연결 실패" };
      if (url.searchParams.get("refresh") === "1") retries++;
      return route.fulfill({ json: { ok: true, research } });
    }
    throw new Error(`Unexpected mocked request: ${url.pathname}`);
  });
  return { errors, calls, retries: () => retries };
}

test("detailed report shows seven sections, real source links, units and two horizons without paid AI calls", async ({ page }) => {
  const state = await setup(page);
  await page.goto("/#analyst"); await page.locator("#analystStepStock").click();
  await page.locator("#analystCodes").fill("005930"); await page.locator("#analystRun").click();
  await expect(page.locator(".a-report-section")).toHaveCount(7);
  await expect(page.locator(".a-detailed-report")).toContainText("단위: 억원");
  await expect(page.locator(".a-news-list")).toContainText("테스트기업 계약 공시");
  await expect(page.locator('.a-news-list a[href="https://example.com/article"]')).toHaveAttribute("target", "_blank");
  await expect(page.locator(".a-scenario")).toHaveCount(2);
  await expect(page.locator("#analystStockProgressPct")).toHaveText("100%");
  expect(state.calls.some(path => path.endsWith("/ai"))).toBe(false); expect(state.errors).toEqual([]);
  await page.screenshot({ path: "test-results/analyst-detailed-desktop.png", fullPage: true });
});
test("a news outage leaves the financial report visible and retry replaces it with working news", async ({ page }) => {
  const state = await setup(page, { failNews: true });
  await page.goto("/#analyst"); await page.locator("#analystStepStock").click();
  await page.locator("#analystCodes").fill("005930"); await page.locator("#analystRun").click();
  await expect(page.locator(".a-detailed-report")).toContainText("뉴스 제공처 연결에 실패했습니다");
  await expect(page.locator(".a-financial-table").first()).toContainText("2026.09");
  await page.getByRole("button", { name: "뉴스 다시 조회", exact: true }).click();
  await expect(page.locator(".a-news-list")).toContainText("테스트기업 계약 공시");
  expect(state.retries()).toBe(1); expect(state.errors).toEqual([]);
});
test("a 401 opens the shared access input and the same key enables the analyst", async ({ page }) => {
  const state = await setup(page, { auth: true });
  await page.goto("/#analyst");
  await expect(page.locator(".access-drawer")).toHaveAttribute("open", "");
  await expect(page.locator("#accessMsg")).toContainText("접속키를 확인하지 못했습니다");
  await page.locator("#accessKey").fill("test-access-only"); await page.locator("#saveAccess").click();
  await expect(page.locator("#analystMessage")).toBeHidden();
  await page.locator("#analystStepStock").click(); await page.locator("#analystCodes").fill("005930"); await page.locator("#analystRun").click();
  await expect(page.locator(".a-report-section")).toHaveCount(7); expect(state.errors).toEqual([]);
});
test("mobile detailed report keeps horizontal tables inside their scroll areas", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 }); const state = await setup(page);
  await page.goto("/#analyst"); await page.locator("#analystStepStock").click(); await page.locator("#analystCodes").fill("005930"); await page.locator("#analystRun").click();
  await expect(page.locator(".a-report-section")).toHaveCount(7);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
  expect(overflow).toBe(false); expect(state.errors).toEqual([]);
  await page.screenshot({ path: "test-results/analyst-detailed-mobile.png", fullPage: true });
});
