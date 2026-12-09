import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/worker.js";
import { cumulativeIncome } from "./screener-fixtures.js";
import { DEFAULT_SCREEN } from "../public/screener-engine.js";

function transport(t, { expire = false, alwaysExpire = false, tokenLimit = false, objectRatio = false, objectIncome = false, blocked = false } = {}) {
  const calls = { token: [], ratios: 0, income: 0, quote: 0, investor: 0, headers: [] };
  const issued = new Map();
  t.mock.method(globalThis, "fetch", async (input, init = {}) => {
    const url = new URL(String(input));
    assert.equal(url.origin, "https://openapi.koreainvestment.com:9443");
    if (url.pathname === "/oauth2/tokenP") {
      const body = JSON.parse(init.body); calls.token.push(body.appkey);
      if (tokenLimit) return Response.json({ error_code: "EGW00133", error_description: "접근토큰 발급 잠시 후" }, { status: 403 });
      const count = (issued.get(body.appkey) || 0) + 1; issued.set(body.appkey, count);
      return Response.json({ access_token: `fixture-token-${body.appkey}-${count}`, expires_in: 86400 });
    }
    const headers = init.headers; calls.headers.push(headers);
    const key = headers.appkey;
    assert.ok(headers.authorization.includes(key), "token must belong to this app key");
    if (blocked) return new Response("Forbidden credentials must not reach the browser", { status: 403 });
    if (alwaysExpire || (expire && headers.authorization.endsWith("-1"))) return Response.json({ rt_cd: "1", msg_cd: "EGW00123", msg1: "기간이 만료된 token 입니다." });
    const code = url.searchParams.get("fid_input_iscd") || url.searchParams.get("FID_INPUT_ISCD");
    if (url.pathname.endsWith("/financial-ratio")) {
      calls.ratios++; assert.equal(headers.tr_id, "FHKST66430300");
      assert.equal(url.searchParams.get("FID_DIV_CLS_CODE"), "1");
      const row = { stac_yymm: "202606", rsrv_rate: "2000", lblt_rate: "100" };
      return Response.json({ rt_cd: "0", output: objectRatio ? row : [row] });
    }
    if (url.pathname.endsWith("/income-statement")) {
      calls.income++; assert.equal(headers.tr_id, "FHKST66430200");
      assert.equal(url.searchParams.get("FID_DIV_CLS_CODE"), "1");
      return Response.json({ rt_cd: "0", output: objectIncome ? cumulativeIncome().at(-1) : cumulativeIncome() });
    }
    if (url.pathname.endsWith("/inquire-price")) {
      calls.quote++; assert.ok(["005930", "000660"].includes(code));
      return Response.json({ rt_cd: "0", output: { stac_month: "12", stck_prpr: "11000", w52_hgpr: "20000", w52_lwpr: "10000" } });
    }
    if (url.pathname.endsWith("/inquire-investor")) {
      calls.investor++;
      return Response.json({ rt_cd: "0", output: Array.from({ length: 20 }, (_, i) => ({ stck_bsop_date: `202611${String(30 - i).padStart(2, "0")}`, frgn_ntby_qty: "100" })) });
    }
    throw new Error(`Unexpected KIS route: ${url.pathname}`);
  });
  return calls;
}
const account = id => ({ KIS_APP_KEY: `transport-${id}`, KIS_APP_SECRET: `fixture-secret-${id}`, APP_ACCESS_KEY: "fixture-app-access", SCREENER_FINANCE_MODE: "live-kis" });
async function batch(env, codes = ["005930", "000660"]) {
  const response = await worker.fetch(new Request("https://test.invalid/api/screener/batch", { method: "POST", headers: { "content-type": "application/json", "x-app-key": env.APP_ACCESS_KEY }, body: JSON.stringify({ codes, filters: DEFAULT_SCREEN }) }), env);
  assert.equal(response.status, 200);
  return response.json();
}

test("actual KIS transport accepts object ratios and runs a complete financial/price/investor scan", async t => {
  const calls = transport(t, { objectRatio: true });
  const result = await batch(account("objects"));
  assert.ok(result.records.every(row => row.screening.pass === true && row.errors.length === 0));
  assert.equal(result.halt, null); assert.equal(calls.token.length, 1);
  assert.deepEqual([calls.ratios, calls.income, calls.quote, calls.investor], [2, 2, 2, 2]);
});
test("a single income object is incomplete quarter evidence, not a parsing exception or a match", async t => {
  transport(t, { objectRatio: true, objectIncome: true });
  const result = await batch(account("single-income"), ["005930"]);
  assert.equal(result.records[0].screening.pass, null); assert.deepEqual(result.records[0].errors, []);
  assert.equal(result.halt, null);
});
test("expired tokens refresh once, concurrent stocks share renewal and credentials stay out of results", async t => {
  const calls = transport(t, { expire: true }), env = account("renew");
  const result = await batch(env);
  assert.equal(calls.token.length, 2); assert.ok(result.records.every(row => row.screening.pass));
  const text = JSON.stringify(result);
  for (const secret of [env.KIS_APP_KEY, env.KIS_APP_SECRET, "fixture-token-"]) assert.ok(!text.includes(secret));
});
test("different KIS credentials never reuse another app's token", async t => {
  const stored = new Map();
  const previous = Object.getOwnPropertyDescriptor(globalThis, "caches");
  Object.defineProperty(globalThis, "caches", { configurable: true, value: { default: {
    async match(request) { return stored.get(request.url)?.clone(); },
    async put(request, response) { stored.set(request.url, response.clone()); },
    async delete(request) { return stored.delete(request.url); },
  } } });
  t.after(() => { if (previous) Object.defineProperty(globalThis, "caches", previous); else delete globalThis.caches; });
  const calls = transport(t);
  await batch(account("scope-one"), ["005930"]); await batch(account("scope-two"), ["005930"]);
  assert.deepEqual(calls.token, ["transport-scope-one", "transport-scope-two"]);
  const tokenKeys = [...stored.keys()].filter(url => url.includes("kis-access-token-v4/"));
  assert.equal(tokenKeys.length, 2); assert.ok(tokenKeys.every(url => !url.includes("transport-scope")));
});
test("repeated expired tokens stop after one renewal instead of retrying indefinitely", async t => {
  const calls = transport(t, { alwaysExpire: true });
  const result = await batch(account("still-expired"), ["005930"]);
  assert.equal(calls.token.length, 2); assert.equal(result.halt.kind, "token");
  assert.equal(result.records[0].providerReads, 1); assert.equal(result.records[0].errorDetails[0].code, "EGW00123");
});
test("token issuance limits and HTTP denial are actionable failures, not empty successful scans", async t => {
  const calls = transport(t, { tokenLimit: true });
  const env = account("token-limited"), result = await batch(env);
  assert.equal(calls.token.length, 1); assert.equal(result.halt.kind, "token_limit");
  assert.equal(result.halt.retryAfterSeconds, 60);
  assert.ok(result.records.every(row => row.ratio === null && row.providerReads === 1 && row.errors[0].includes("EGW00133")));
  assert.ok(!JSON.stringify(result).includes("fixture-secret"));
  await batch(env);
  assert.equal(calls.token.length, 1, "a second browser request must respect the issuance cooldown");
});
test("provider HTTP 403 reports the status while withholding raw upstream bodies", async t => {
  transport(t, { blocked: true });
  const result = await batch(account("forbidden"), ["005930"]);
  assert.equal(result.halt.kind, "auth"); assert.equal(result.halt.httpStatus, 403);
  assert.ok(!JSON.stringify(result).includes("credentials must not reach"));
});
