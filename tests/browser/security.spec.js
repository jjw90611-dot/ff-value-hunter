import { test, expect } from "@playwright/test";

const access = "browser-test-access-only";
async function open(page) {
  await page.route("**/api/market-indicators", route => route.fulfill({ json: { ok: true, checkedAt: new Date().toISOString(), indicators: [], failures: 0 } }));
  await page.goto("/#themes");
}

test("one admin login persists across reloads, tabs and a restored browser without storing the access key", async ({ page, context, browser }) => {
  await open(page);
  await page.locator(".access-drawer").evaluate(element => element.open = true);
  await page.locator("#accessKey").fill(access); await page.locator("#saveAccess").click();
  await expect(page.locator("#accessMsg")).toContainText("30일간 유지");
  await expect(page.locator("#themeStats")).toContainText("종목");
  await expect(page.locator("#accessKey")).toHaveValue("");
  const cookies = await context.cookies(), session = cookies.find(cookie => cookie.name === "__Host-ff_admin");
  expect(session.httpOnly).toBe(true); expect(session.secure).toBe(true); expect(session.sameSite).toBe("Strict");
  expect(session.expires * 1000).toBeGreaterThan(Date.now() + 29 * 86400000);
  expect(await page.evaluate(() => sessionStorage.getItem("ff_access_key"))).toBeNull();
  expect(await page.evaluate(() => document.cookie)).not.toContain("__Host-ff_admin");
  await page.reload(); await expect(page.locator("#themeStats")).toContainText("종목"); await expect(page.locator("#accessMsg")).toContainText("관리자로 로그인");
  const saved = await context.storageState();
  const restored = await browser.newContext({ storageState: saved });
  try {
    const next = await restored.newPage(); await open(next);
    await expect(next.locator("#themeStats")).toContainText("종목"); await expect(next.locator("#accessMsg")).toContainText("관리자로 로그인");
    expect(await next.evaluate(() => sessionStorage.getItem("ff_access_key"))).toBeNull();
  } finally { await restored.close(); }
});

test("existing session-only access keys migrate automatically and logout revokes the old cookie", async ({ page, context }) => {
  await page.addInitScript(value => sessionStorage.setItem("ff_access_key", value), access);
  await open(page);
  await expect(page.locator("#accessMsg")).toContainText("관리자로 로그인");
  expect(await page.evaluate(() => sessionStorage.getItem("ff_access_key"))).toBeNull();
  const cookie = (await context.cookies()).find(cookie => cookie.name === "__Host-ff_admin");
  await page.locator(".access-drawer").evaluate(element => element.open = true);
  await page.locator("#logoutAccess").click(); await expect(page.locator("#accessMsg")).toHaveText("로그아웃했습니다.");
  expect((await context.cookies()).some(cookie => cookie.name === "__Host-ff_admin")).toBe(false);
  const replay = await page.request.get("/api/config-status", { headers: { cookie: `${cookie.name}=${cookie.value}` } });
  expect(replay.status()).toBe(401);
});

test("static pages enforce script and frame policies while the mobile admin form stays usable", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const response = await page.goto("/");
  expect(response.headers()["content-security-policy"]).toContain("script-src 'self'");
  expect(response.headers()["x-frame-options"]).toBe("DENY");
  await page.locator(".access-drawer").evaluate(element => element.open = true);
  await page.locator("#accessKey").fill(access); await page.locator("#saveAccess").click();
  await expect(page.locator("#accessMsg")).toContainText("관리자로 로그인");
  await page.locator(".access-drawer").evaluate(element => element.open = true);
  await expect(page.locator("#logoutAccess")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(391);
  await page.locator(".access-drawer").screenshot({ path: "test-results/security-admin-mobile.png" });
});
