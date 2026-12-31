import { checkRequestOrigin, failSecurity, readJsonBody, securityEvent } from "./security-http.js";

const COOKIE = "__Host-ff_admin", AGE = 30 * 86400;
const scopes = new Map(), localRates = new Map();
const keyValue = env => typeof env.APP_ACCESS_KEY === "string" ? env.APP_ACCESS_KEY.trim() : "";
export const digest = async text => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)))].map(value => value.toString(16).padStart(2, "0")).join("");
async function scope(env) {
  const key = keyValue(env);
  if (!key) failSecurity("관리자 접속 설정이 필요합니다. 관리자에게 문의해 주세요.", 503);
  if (!scopes.has(key)) { if (scopes.size >= 8) scopes.clear(); scopes.set(key, digest(key)); }
  return scopes.get(key);
}
const cookieToken = request => (request.headers.get("cookie") || "").split(";").map(s => s.trim()).find(s => s.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1) || "";
const cookie = (token, age = AGE) => `${COOKIE}=${token}; Path=/; Max-Age=${age}; HttpOnly; Secure; SameSite=Strict`;
const json = (body, headers = {}) => Response.json(body, { headers: { "cache-control": "no-store", ...headers } });

export async function securityCall(env, path, input) {
  await scope(env);
  if (!env.APP_SECURITY) failSecurity("보안 저장소 연결을 확인해 주세요.", 503);
  const stub = env.APP_SECURITY.get(env.APP_SECURITY.idFromName("security-v1"));
  let response;
  try { response = await stub.fetch(`https://security.internal${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input), signal: AbortSignal.timeout(10000) }); }
  catch { failSecurity("보안 확인 연결이 지연되고 있습니다. 잠시 후 다시 시도해 주세요.", 503); }
  if (!response.ok) failSecurity("보안 확인 연결이 지연되고 있습니다.", 503);
  const result = await response.json();
  if (!result.ok) {
    securityEvent(result.status === 429 ? "rate_limited" : "access_denied", { status: result.status || 503 });
    throw Object.assign(new Error(result.error || "보안 확인에 실패했습니다."), { status: result.status || 503, retryAfter: result.retryAfter, securityLogged: true });
  }
  return result;
}

async function credentials(request, env) {
  const id = await scope(env), raw = request.headers.get("x-app-key") || "", token = cookieToken(request);
  // Compare fixed-size digests without exposing credential length through comparison branches.
  const actual = await digest(raw), expected = id; let difference = 0;
  for (let i = 0; i < expected.length; i++) difference |= expected.charCodeAt(i) ^ actual.charCodeAt(i);
  return { keyScope: id, keyValid: Boolean(raw) && difference === 0, attempted: Boolean(raw || token), sessionHash: /^[A-Za-z0-9_-]{43}$/.test(token) ? await digest(token) : null, ipHash: await digest(`${id}:${request.headers.get("cf-connecting-ip") || "local"}`), token };
}

function localGuard(input) {
  // Legacy API clients remain usable without the optional durable binding in unit/local integrations.
  // Production configuration binds APP_SECURITY; cookie sessions and paid AI always require it.
  const now = Date.now(), window = Math.floor(now / 60000), id = `${window}:${input.ipHash}`;
  if (localRates.size > 2000) for (const key of localRates.keys()) if (!key.startsWith(`${window}:`)) localRates.delete(key);
  const row = localRates.get(id) || { failures: 0, requests: 0 }; localRates.set(id, row);
  if (row.failures >= 20) failSecurity("인증 요청이 잠시 몰렸습니다. 잠시 후 다시 시도해 주세요.", 429, 60);
  if (!input.keyValid) { if (input.attempted) row.failures++; failSecurity("개인 접속키가 없거나 올바르지 않습니다.", 401); }
  if (++row.requests > 1200) failSecurity("요청이 잠시 몰렸습니다.", 429, 60);
  return { ok: true, authenticated: true };
}

export async function authorize(request, env) {
  checkRequestOrigin(request);
  const input = await credentials(request, env), path = new URL(request.url).pathname;
  const saved = ["/api/themes", "/api/themes/status", "/api/charts", "/api/charts/stock", "/api/screener/discovery", "/api/radar/status", "/api/config-status", "/api/market-indicators"];
  const category = saved.includes(path) ? "read" : "expensive";
  const result = env.APP_SECURITY ? await securityCall(env, "/guard", { ...input, token: undefined, category }) : localGuard(input);
  return result.renew ? cookie(input.token) : null;
}

export async function limitEdge(request, env) {
  if (!env.APP_EDGE_LIMIT) return;
  const result = await env.APP_EDGE_LIMIT.limit({ key: request.headers.get("cf-connecting-ip") || "local" });
  if (!result.success) failSecurity("요청이 잠시 몰렸습니다. 잠시 후 다시 시도해 주세요.", 429, 60);
}

export async function handleAdminAuth(request, env) {
  const path = new URL(request.url).pathname;
  if (!path.startsWith("/api/auth/")) return null;
  checkRequestOrigin(request);
  const input = await credentials(request, env);
  if (path === "/api/auth/session" && request.method === "GET") {
    const result = await securityCall(env, "/guard", { ...input, token: undefined, category: "status" });
    return json({ ok: true, authenticated: result.authenticated, expiresAt: result.expiresAt || null }, result.renew ? { "set-cookie": cookie(input.token) } : {});
  }
  if (path === "/api/auth/login" && request.method === "POST") {
    const value = await readJsonBody(request, 1024);
    if (typeof value.accessKey !== "string" || value.accessKey.length > 512) failSecurity("접속키를 확인해 주세요.");
    const loginRequest = new Request(request.url, { headers: new Headers(request.headers) }); loginRequest.headers.set("x-app-key", value.accessKey.trim());
    const checked = await credentials(loginRequest, env);
    const token = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
    const result = await securityCall(env, "/guard", { ...checked, token: undefined, category: "login", newSessionHash: await digest(token) });
    securityEvent("admin_login", { status: 200 });
    return json({ ok: true, authenticated: true, expiresAt: result.expiresAt }, { "set-cookie": cookie(token) });
  }
  if (path === "/api/auth/logout" && request.method === "POST") {
    await readJsonBody(request, 64);
    await securityCall(env, "/logout", { sessionHash: input.sessionHash });
    securityEvent("admin_logout", { status: 200 });
    return json({ ok: true }, { "set-cookie": cookie("", 0) });
  }
  failSecurity("지원하지 않는 로그인 요청입니다.", 405);
}

export function aiPolicy(env) {
  const configured = key => typeof env[key] === "string" && Boolean(env[key].trim());
  return { enabled: env.AI_PAID_ENABLED === "true" && configured("OPENAI_API_KEY") && configured("OPENAI_MODEL") && configured("APP_ACCESS_KEY") && Boolean(env.APP_SECURITY), dailyLimit: Number(env.AI_DAILY_LIMIT ?? 30), monthlyLimit: Number(env.AI_MONTHLY_LIMIT ?? 300) };
}
