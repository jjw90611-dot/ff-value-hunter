import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/worker.js";
import { authorize, aiPolicy, digest, securityCall } from "../src/security.js";
import { readJsonBody } from "../src/security-http.js";
import { testSecurityBinding } from "./security-fixtures.js";

const access = "security-regression-placeholder";
const environment = () => ({ APP_ACCESS_KEY: access, APP_SECURITY: testSecurityBinding() });
const request = (path, { cookie, key, body, origin, ip = "192.0.2.1" } = {}) => new Request(`https://audit.invalid${path}`, { method: body === undefined ? "GET" : "POST", headers: { "cf-connecting-ip": ip, ...(cookie ? { cookie } : {}), ...(key ? { "x-app-key": key } : {}), ...(body === undefined ? {} : { "content-type": "application/json" }), ...(origin ? { origin } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
async function login(env) {
  const response = await worker.fetch(request("/api/auth/login", { body: { accessKey: access } }), env);
  assert.equal(response.status, 200);
  return response.headers.get("set-cookie").split(";")[0];
}

test("missing and blank admin configuration keep protected APIs closed and health remains available", async () => {
  for (const env of [{}, { APP_ACCESS_KEY: "  " }]) {
    assert.equal((await worker.fetch(request("/api/config-status"), env)).status, 503);
    const ping = await worker.fetch(request("/api/ping"), env);
    assert.equal(ping.status, 200); assert.equal((await ping.json()).authRequired, true);
  }
});

test("admin login creates a private persistent cookie, supports another tab and revokes captured cookies on logout", async () => {
  const env = environment(), response = await worker.fetch(request("/api/auth/login", { body: { accessKey: access } }), env);
  const header = response.headers.get("set-cookie"), cookie = header.split(";")[0];
  assert.equal(response.status, 200); assert.match(header, /HttpOnly; Secure; SameSite=Strict/); assert.match(header, /Max-Age=2592000/);
  assert.ok(!header.includes(access)); assert.ok(!(await response.text()).includes(access));
  assert.equal((await worker.fetch(request("/api/config-status", { cookie }), env)).status, 200);
  const status = await worker.fetch(request("/api/auth/session", { cookie }), env); assert.equal((await status.json()).authenticated, true);
  const stored = [...env.APP_SECURITY.stores.values()][0].data;
  assert.ok(!JSON.stringify([...stored]).includes(cookie.split("=")[1])); assert.ok(!JSON.stringify([...stored]).includes(access));
  const logout = await worker.fetch(request("/api/auth/logout", { cookie, body: {} }), env);
  assert.equal(logout.status, 200); assert.match(logout.headers.get("set-cookie"), /Max-Age=0/);
  assert.equal((await worker.fetch(request("/api/config-status", { cookie }), env)).status, 401);
});

test("active admin sessions renew automatically and key rotation invalidates old sessions without resetting usage", async () => {
  const env = environment(), cookie = await login(env), stored = [...env.APP_SECURITY.stores.values()][0].data;
  const entry = [...stored].find(([key]) => key.startsWith("session:")); entry[1].expiresAt = Date.now() + 86400000;
  const response = await worker.fetch(request("/api/config-status", { cookie }), env);
  assert.equal(response.status, 200); assert.match(response.headers.get("set-cookie"), /Max-Age=2592000/);
  const quota = await securityCall(env, "/ai/reserve", { dailyLimit: 1, monthlyLimit: 1 }); await securityCall(env, "/ai/finish", { lease: quota.lease });
  const rotated = { ...env, APP_ACCESS_KEY: "rotated-placeholder" };
  assert.equal((await worker.fetch(request("/api/config-status", { cookie }), rotated)).status, 401);
  await assert.rejects(() => securityCall(rotated, "/ai/reserve", { dailyLimit: 1, monthlyLimit: 1 }), error => error.status === 429);
  assert.equal((await worker.fetch(request("/api/config-status", { cookie }), env)).status, 401);
});

test("failed login limits cannot be bypassed by a later correct guess while a valid admin session continues", async () => {
  const env = environment(), cookie = await login(env);
  for (let i = 0; i < 20; i++) assert.equal((await worker.fetch(request("/api/config-status", { key: "wrong" }), env)).status, 401);
  const limited = await worker.fetch(request("/api/auth/login", { body: { accessKey: access } }), env);
  assert.equal(limited.status, 429); assert.equal(limited.headers.get("retry-after"), "60");
  assert.equal((await worker.fetch(request("/api/config-status", { key: access }), env)).status, 429);
  assert.equal((await worker.fetch(request("/api/config-status", { cookie }), env)).status, 200);
});

test("normal full-market batches fit generous admin limits and distributed requests still share a global ceiling", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-31T02:00:00Z") });
  const env = environment();
  for (let i = 0; i < 200; i++) await authorize(request("/api/screener/batch", { key: access, body: {} }), env);
  for (const [ip, count] of [["192.0.2.2", 200], ["192.0.2.3", 200]]) for (let i = 0; i < count; i++) await authorize(request("/api/screener/batch", { key: access, body: {}, ip }), env);
  await assert.rejects(() => authorize(request("/api/screener/batch", { key: access, body: {}, ip: "192.0.2.4" }), env), error => error.status === 429);
  await authorize(request("/api/themes", { key: access }), env);
});

test("opening many tabs before first login does not consume failed-credential allowance or block the administrator", async () => {
  const env = environment();
  for (let i = 0; i < 50; i++) assert.equal((await worker.fetch(request("/api/config-status"), env)).status, 401);
  await login(env);
});

test("cross-site login and authenticated state-changing requests are rejected before work starts", async () => {
  const env = environment();
  const login = await worker.fetch(request("/api/auth/login", { origin: "https://other.invalid", body: { accessKey: access } }), env);
  assert.equal(login.status, 403); assert.equal(env.APP_SECURITY.stores.size, 0);
  await assert.rejects(() => authorize(request("/api/screener/batch", { key: access, body: {}, origin: "https://other.invalid" }), env), error => error.status === 403);
});

test("all JSON parsers count bytes, reject misleading lengths and stop oversized streamed requests early", async () => {
  const body = JSON.stringify({ text: "한".repeat(600) });
  assert.ok(body.length < 1024); assert.ok(Buffer.byteLength(body) > 1024);
  await assert.rejects(() => readJsonBody(new Request("https://audit.invalid", { method: "POST", headers: { "content-type": "application/json" }, body }), 1024), error => error.status === 413);
  await assert.rejects(() => readJsonBody(new Request("https://audit.invalid", { method: "POST", headers: { "content-type": "application/json", "content-length": "50000" }, body: "{}" }), 1024), error => error.status === 413);
  let cancelled = false;
  const stream = new ReadableStream({ pull(controller) { controller.enqueue(new Uint8Array(1025)); }, cancel() { cancelled = true; } });
  await assert.rejects(() => readJsonBody(new Request("https://audit.invalid", { method: "POST", headers: { "content-type": "application/json" }, body: stream, duplex: "half" }), 1024), error => error.status === 413);
  assert.equal(cancelled, true);
  const oversized = await worker.fetch(request("/api/loopera-advice", { key: access, body: { candidate: { code: "005930" }, padding: "x".repeat(33000) } }), { APP_ACCESS_KEY: access, KIS_APP_KEY: "placeholder", KIS_APP_SECRET: "placeholder" });
  assert.equal(oversized.status, 413);
});

test("security headers cover HTML and API errors without permitting inline scripts or framing", async () => {
  const html = await worker.fetch(new Request("https://audit.invalid/"), { ASSETS: { fetch: () => new Response("<!doctype html>", { headers: { "content-type": "text/html" } }) } });
  assert.match(html.headers.get("content-security-policy"), /script-src 'self';/); assert.match(html.headers.get("content-security-policy"), /frame-ancestors 'none'/);
  assert.equal(html.headers.get("x-frame-options"), "DENY"); assert.match(html.headers.get("strict-transport-security"), /31536000/);
  const denied = await worker.fetch(request("/api/config-status"), environment());
  assert.equal(denied.headers.get("x-content-type-options"), "nosniff"); assert.equal(denied.headers.get("cache-control"), "no-store");
});

test("paid AI is opt-in, requires durable accounting and reserves daily and monthly allowances atomically", async () => {
  const env = { ...environment(), OPENAI_API_KEY: "ai-placeholder", OPENAI_MODEL: "fixture-model" };
  assert.equal(aiPolicy(env).enabled, false); assert.equal(aiPolicy({ ...env, AI_PAID_ENABLED: "true", APP_SECURITY: null }).enabled, false);
  assert.equal(aiPolicy({ ...env, AI_PAID_ENABLED: "true" }).enabled, true);
  const results = await Promise.allSettled(Array.from({ length: 8 }, () => securityCall(env, "/ai/reserve", { dailyLimit: 2, monthlyLimit: 3 })));
  assert.equal(results.filter(r => r.status === "fulfilled").length, 2); assert.ok(results.filter(r => r.status === "rejected").every(r => r.reason.status === 429));
  for (const result of results.filter(r => r.status === "fulfilled")) await securityCall(env, "/ai/finish", { lease: result.value.lease });
  const stored = [...env.APP_SECURITY.stores.values()][0].data;
  for (const key of stored.keys()) if (key.startsWith("budget:day:")) stored.delete(key);
  const last = await securityCall(env, "/ai/reserve", { dailyLimit: 2, monthlyLimit: 3 }); await securityCall(env, "/ai/finish", { lease: last.lease });
  await assert.rejects(() => securityCall(env, "/ai/reserve", { dailyLimit: 2, monthlyLimit: 3 }), error => error.status === 429);
  await assert.rejects(() => securityCall({ APP_ACCESS_KEY: access }, "/ai/reserve", { dailyLimit: 2 }), error => error.status === 503);
});

test("at most three paid provider calls can be active across instances and expired leases recover", async () => {
  const env = environment(), leases = [];
  for (let i = 0; i < 3; i++) leases.push((await securityCall(env, "/ai/reserve", { dailyLimit: 30, monthlyLimit: 300 })).lease);
  await assert.rejects(() => securityCall(env, "/ai/reserve", { dailyLimit: 30, monthlyLimit: 300 }), error => error.status === 429);
  await securityCall(env, "/ai/finish", { lease: leases[0] });
  assert.ok((await securityCall(env, "/ai/reserve", { dailyLimit: 30, monthlyLimit: 300 })).lease);
  const stored = [...env.APP_SECURITY.stores.values()][0].data;
  for (const [key, value] of stored) if (key.startsWith("lease:")) value.expiresAt = Date.now() - 1;
  assert.ok((await securityCall(env, "/ai/reserve", { dailyLimit: 30, monthlyLimit: 300 })).lease);
});

test("upstream diagnostics redact configured credentials even when the provider echoes them without a key name", async t => {
  const env = { ...environment(), KIS_APP_KEY: "redaction-api-placeholder", KIS_APP_SECRET: "redaction-secret-placeholder" };
  t.mock.method(globalThis, "fetch", async url => String(url).includes("oauth2/tokenP")
    ? Response.json({ access_token: "redaction-token-placeholder", expires_in: 86400 })
    : Response.json({ rt_cd: "1", msg_cd: "AUDIT", msg1: `upstream echo ${env.KIS_APP_KEY} ${env.KIS_APP_SECRET}` }));
  const response = await worker.fetch(request("/api/test/kis", { key: access }), env), body = await response.text();
  assert.equal(response.status, 500); assert.ok(!body.includes(env.KIS_APP_KEY)); assert.ok(!body.includes(env.KIS_APP_SECRET));
});
