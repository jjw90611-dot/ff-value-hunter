import { test, expect } from "@playwright/test";
import { indicatorFixture, indicatorNow } from "../market-indicators-fixtures.js";

test("all sixteen indicators sit above every analysis tab, with signed changes, yield points, dates and source links", async ({ page }) => {
  const errors = [], calls = []; page.on("pageerror", e => errors.push(e.message));
  await page.clock.install({ time: indicatorNow });
  const fixture = indicatorFixture();
  Object.assign(fixture.indicators.find(i => i.id === "sp500"), { change: 12.34, changePct: .17 });
  Object.assign(fixture.indicators.find(i => i.id === "dow"), { change: -25.98, changePct: -.05 });
  Object.assign(fixture.indicators.find(i => i.id === "silver"), { change: null, changePct: null });
  await page.route("**/api/market-indicators", async route => { calls.push(route.request()); await route.fulfill({ json: fixture }); });
  await page.setViewportSize({ width: 1440, height: 1000 }); await page.goto("/");
  const board = page.locator("#marketIndicators");
  await expect(board.locator("tbody tr")).toHaveCount(16);
  expect((await board.boundingBox()).y).toBeLessThan((await page.locator(".workspace-tabs").boundingBox()).y);
  await expect(board.locator(".mi-card")).toHaveCount(4);
  await expect(board.locator('[data-indicator="sp500"] .mi-up')).toContainText(["+12.34", "+0.17%"]);
  await expect(board.locator('[data-indicator="dow"] .mi-down')).toContainText(["-25.98", "-0.05%"]);
  await expect(board.locator('[data-indicator="silver"] td').last()).toHaveText("—");
  await expect(board.locator('[data-indicator="us10y"] td').nth(1)).toContainText("%p");
  await expect(board.locator('[data-indicator="koru"] a')).toHaveAttribute("href", "https://m.stock.naver.com/worldstock/stock/KORU.K/total");
  await expect(board.locator('[data-indicator="jpykrw"] a')).toHaveAttribute("title", /원\/100엔/);
  await expect(board.locator('[data-indicator="sp500"] a')).toHaveAttribute("rel", "noopener noreferrer");
  await expect(board.locator(".mi-time").first()).not.toHaveText("시각 미확인");
  await page.screenshot({ path: "test-results/market-indicators-desktop.png" });
  for (const id of ["radarTab", "themesTab", "analystTab", "chartsTab", "valueTab"]) { await page.locator(`#${id}`).click(); await expect(board).toBeVisible(); }
  expect(calls).toHaveLength(1); expect(errors).toEqual([]);
});

test("failed refresh preserves displayed prices and observation dates, and access-key recovery reloads the common panel", async ({ page }) => {
  const fixture = indicatorFixture(); let mode = "auth", calls = 0;
  await page.clock.install({ time: indicatorNow });
  await page.route("**/api/market-indicators", async route => {
    calls++;
    if (mode === "auth" && route.request().headers()["x-app-key"] !== "market-fixture-access") return route.fulfill({ status: 401, json: { ok: false } });
    if (mode === "error") return route.fulfill({ status: 502, json: { ok: false, error: "private source body" } });
    await route.fulfill({ json: fixture });
  });
  await page.goto("/"); await expect(page.locator("#marketIndicatorsStatus")).toContainText("개인 접속키");
  await page.locator(".access-drawer summary").click(); await page.locator("#accessKey").fill("market-fixture-access"); await page.locator("#saveAccess").click();
  await expect(page.locator("#marketIndicators tbody tr")).toHaveCount(16);
  const before = await page.locator('[data-indicator="sp500"]').innerText();
  mode = "error"; await page.locator("#marketIndicatorsRefresh").click();
  await expect(page.locator("#marketIndicatorsStatus")).toContainText("이전 가격과 기준시각을 유지");
  await expect(page.locator('[data-indicator="sp500"]')).toContainText(before.split("\n")[0]);
  await expect(page.locator('[data-indicator="sp500"] .mi-time')).toContainText("이전 확인");
  await expect(page.locator("#marketIndicators")).not.toContainText("private source body"); expect(calls).toBe(3);
});

test("mobile indicators fit without horizontal overflow, support folding and automatically refresh while open", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 }); await page.clock.install({ time: indicatorNow });
  let calls = 0;
  await page.route("**/api/market-indicators", async route => { calls++; await route.fulfill({ json: indicatorFixture() }); });
  await page.goto("/"); await expect(page.locator("#marketIndicators tbody tr")).toHaveCount(16);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(391);
  await page.screenshot({ path: "test-results/market-indicators-mobile.png", fullPage: false });
  await page.locator("#marketIndicators summary").click(); await expect(page.locator("#marketIndicatorsGrid")).toBeHidden();
  await page.clock.fastForward(180001); expect(calls).toBe(1);
  await page.locator("#marketIndicators summary").click(); await expect.poll(() => calls).toBe(2);
  await page.clock.fastForward(180001); await expect.poll(() => calls).toBe(3);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(391);
});
