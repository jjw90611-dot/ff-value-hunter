import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { chartFixture, chartNow, chartRecord } from "../chart-fixtures.js";
import { analyzeChart } from "../../public/chart-engine.js";
import directory from "../../src/data/chart-universe.json" with { type: "json" };
import snapshot from "../../src/data/chart-summary.json" with { type: "json" };

async function setup(page, { auth = false, failRefresh = false } = {}) {
  const fixture = chartFixture(), calls = [], errors = [];
  await page.clock.install({ time: chartNow }); page.on("pageerror", e => errors.push(e.message));
  await page.route("**/api/charts**", async route => {
    const req = route.request(), url = new URL(req.url()); calls.push({ path: url.pathname, body: req.method() === "POST" ? req.postDataJSON() : null });
    if (auth && req.headers()["x-app-key"] !== "chart-fixture-key") return route.fulfill({ status: 401, json: { ok: false, error: "개인 접속키가 필요합니다." } });
    if (url.pathname === "/api/charts") return route.fulfill({ json: fixture.index });
    const code = req.method() === "POST" ? req.postDataJSON().code : url.searchParams.get("code");
    if (url.pathname.endsWith("/investors")) { const record = fixture.details[code]?.record; return route.fulfill({ json: { ok: true, code, available: true, rows: record.bars.slice(-30).map(b => ({ date: b[0], foreignBuy: 200, foreignSell: 50, institutionBuy: 150, institutionSell: 200 })), unit: "주" } }); }
    if (req.method() === "POST" && failRefresh) return route.fulfill({ status: 502, json: { ok: false, error: "차트 제공처 연결 지연" } });
    let detail = fixture.details[code];
    if (!detail && req.method() === "POST") { const stock = fixture.index.directory.stocks.find(s => s.code === code), record = chartRecord(code); detail = { ok: true, stock, record, analysis: analyzeChart(record, stock, chartNow), grossFlowAvailable: true }; }
    return detail ? route.fulfill({ json: detail }) : route.fulfill({ status: 503, json: { ok: false, error: "완료 일봉이 아직 확인되지 않았습니다." } });
  });
  await page.goto("/#charts"); return { fixture, calls, errors };
}

test("real Worker exposes the entire KOSPI and KOSDAQ scan and reads chart shards without upstream refreshes", async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem("ff_access_key", "browser-test-access-only"));
  const errors = [], refreshes = [];
  await page.clock.install({ time: Date.parse(snapshot.generatedAt) + 1000 }); page.on("pageerror", e => errors.push(e.message));
  await page.route("**/api/charts/refresh", async route => { refreshes.push(route.request().url()); await route.fulfill({ status: 502, json: { ok: false, error: "No outbound refresh expected" } }); });
  await page.setViewportSize({ width: 1440, height: 1100 }); await page.goto("/#charts");
  await expect(page.locator("#chartStats")).toContainText(directory.stocks.length.toLocaleString("ko-KR"));
  await expect(page.locator("#chartStats")).toContainText(snapshot.available.toLocaleString("ko-KR"));
  await expect(page.locator("#chartDetail .c-price-chart")).toBeVisible(); await expect(page.locator("#chartRows tr[data-chart-row]")).toHaveCount(25);
  await expect(page.locator("#chartDetail")).toContainText("지지선"); await expect(page.locator("#chartDetail")).toContainText("저항선");
  await expect(page.locator("#chartFlowContent")).toContainText("20/20거래일");
  expect(refreshes).toEqual([]); expect(errors).toEqual([]);
  await page.locator("#chartDetail").scrollIntoViewIfNeeded(); await page.screenshot({ path: "test-results/chart-real-desktop.png", fullPage: false });
});

test("fifth tab, keyboard navigation, direct Naver names and per-stock chart selection work", async ({ page }) => {
  const state = await setup(page); await expect(page.locator("#chartsPanel")).toBeVisible(); await expect(page.locator("#themesPanel")).toBeHidden();
  await page.locator("#chartSearch").fill("005930"); await expect(page.locator("#chartRows tr[data-chart-row]")).toHaveCount(1);
  await expect(page.locator('#chartRows a[href="https://m.stock.naver.com/domestic/stock/005930/total"]')).toHaveAttribute("target", "_blank");
  await page.locator('[data-chart-select="005930"]').click(); await expect(page.locator("#chartDetail h2")).toContainText("삼성전자");
  await expect(page.locator("#chartDetail .c-price-chart text.c-support")).toBeVisible(); await expect(page.locator("#chartDetail .c-price-chart text.c-resistance")).toBeVisible();
  await expect(page.locator("#chartDetail .c-conditions li")).toHaveCount(10);
  await page.locator("#chartsTab").focus(); await page.keyboard.press("Home"); await expect(page.locator("#valuePanel")).toBeVisible(); await page.keyboard.press("End"); await expect(page.locator("#chartsPanel")).toBeVisible();
  expect(state.errors).toEqual([]);
});

test("the full directory, market and box filters, pagination and CSV cover every matching stock", async ({ page }) => {
  const state = await setup(page); await page.locator("#chartView").selectOption("all");
  await expect(page.locator("#chartResultsMeta")).toContainText(`${state.fixture.index.directory.stocks.length}종목`);
  await page.locator('#chartPagination button').last().click(); await expect(page.locator("#chartResultsMeta")).toContainText("2/");
  const download = page.waitForEvent("download"); await page.locator("#chartExport").click(); const file = await download, csv = await readFile(await file.path(), "utf8");
  expect(csv.split(/\r?\n/).filter(Boolean)).toHaveLength(state.fixture.index.directory.stocks.length + 1);
  await page.locator("#chartMarket").selectOption("KOSDAQ"); await expect(page.locator("#chartRows")).not.toContainText("KOSPI");
  await page.locator("#chartMarket").selectOption(""); await page.locator("#chartView").selectOption("upward"); await page.locator("#chartWidth").selectOption("6");
  await expect(page.locator("#chartRows")).toContainText("조건에 맞는 종목이 없습니다");
  await page.locator("#chartWidth").selectOption("12"); await page.locator("#chartFlowFilter").selectOption("joint");
  expect(await page.locator("#chartRows tr[data-chart-row]").count()).toBeGreaterThan(0); expect(state.errors).toEqual([]);
});

test("net accumulation, sell streaks and KIS gross volumes stay correctly separated across 5, 20 and 60 days", async ({ page }) => {
  const state = await setup(page); await page.locator("#chartSearch").fill("005930"); await page.locator('[data-chart-select="005930"]').click();
  await expect(page.locator("#chartFlowContent")).toContainText("-2,000"); await expect(page.locator("#chartFlowContent")).toContainText("연속 순매도");
  await page.locator("#chartFlowPeriod").selectOption("5"); await expect(page.locator("#chartFlowContent")).toContainText("-500");
  await page.locator("#chartGross").click(); await expect(page.locator(".c-gross-totals")).toContainText("매수 1,000주 · 매도 250주");
  await page.locator("#chartFlowPeriod").selectOption("60"); await expect(page.locator(".c-gross-totals")).toContainText("미확인");
  await page.locator("#chartFlowMode").selectOption("net"); await page.locator(".c-daily-flow summary").click(); await expect(page.locator(".c-daily-flow tbody tr")).toHaveCount(60);
  expect(state.errors).toEqual([]);
});

test("shared authentication recovers and failed refreshes preserve visible prices, support levels and investor data", async ({ page }) => {
  const state = await setup(page, { auth: true, failRefresh: true }); await expect(page.locator(".access-drawer")).toHaveAttribute("open", "");
  await page.locator("#accessKey").fill("chart-fixture-key"); await page.locator("#saveAccess").click();
  await page.locator("#chartSearch").fill("005930"); await page.locator('[data-chart-select="005930"]').click();
  const before = await page.locator(".c-detail-metrics").innerText(); await page.locator("#chartRefreshOne").click();
  await expect(page.locator("#chartMessage")).toContainText("기존 가격과 수급 자료를 유지"); expect(await page.locator(".c-detail-metrics").innerText()).toBe(before);
  await expect(page.locator("#chartFlowContent")).toContainText("-2,000"); expect(state.calls.filter(c => c.path.endsWith("/refresh"))).toHaveLength(1); expect(state.errors).toEqual([]);
});

test("an unavailable official stock remains searchable and can recover through its own refresh", async ({ page }) => {
  const state = await setup(page), missing = state.fixture.index.directory.stocks.at(-1);
  await page.locator("#chartView").selectOption("all"); await page.locator("#chartSearch").fill(missing.code);
  await expect(page.locator("#chartRows")).toContainText("일봉 미확인"); await page.locator(`[data-chart-select="${missing.code}"]`).click();
  await page.locator(`[data-chart-retry="${missing.code}"]`).click(); await expect(page.locator("#chartDetail .c-price-chart")).toBeVisible(); expect(state.errors).toEqual([]);
});

test("mobile charts, wide result tables, flow controls and light mode stay within the page", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 }); const state = await setup(page);
  await expect(page.locator("#chartRows tr[data-chart-row]")).toHaveCount(25); await page.locator("#chartSearch").fill("005930"); await page.locator('[data-chart-select="005930"]').click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(391);
  await page.locator("#chartTheme").click(); await expect(page.locator("#chartApp")).toHaveAttribute("data-theme", "light");
  await page.locator("#chartDetail").scrollIntoViewIfNeeded(); await page.screenshot({ path: "test-results/chart-mobile.png", fullPage: false });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(391); expect(state.errors).toEqual([]);
});
