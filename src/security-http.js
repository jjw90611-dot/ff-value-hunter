export const failSecurity = (message, status = 400, retryAfter = null) => {
  throw Object.assign(new Error(message), { status, retryAfter });
};

export async function readJsonBody(request, maximum = 4096) {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get("content-type") || "")) failSecurity("JSON 요청이 필요합니다.", 415);
  const length = request.headers.get("content-length");
  if (length && (!/^\d+$/.test(length) || Number(length) > maximum)) failSecurity("요청 본문이 너무 큽니다.", 413);
  const reader = request.body?.getReader();
  if (!reader) failSecurity("요청 본문이 없습니다.");
  const chunks = []; let bytes = 0;
  while (true) {
    const part = await reader.read(); if (part.done) break;
    bytes += part.value.byteLength;
    if (bytes > maximum) { await reader.cancel(); failSecurity("요청 본문이 너무 큽니다.", 413); }
    chunks.push(part.value);
  }
  const buffer = new Uint8Array(bytes); let offset = 0;
  for (const chunk of chunks) { buffer.set(chunk, offset); offset += chunk.byteLength; }
  let value; try { value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(buffer)); } catch { failSecurity("올바른 JSON 요청이 필요합니다."); }
  if (!value || typeof value !== "object" || Array.isArray(value)) failSecurity("JSON 객체가 필요합니다.");
  return value;
}

export function checkRequestOrigin(request) {
  if (["GET", "HEAD", "OPTIONS"].includes(request.method)) return;
  const origin = request.headers.get("origin");
  if ((origin && origin !== new URL(request.url).origin) || request.headers.get("sec-fetch-site") === "cross-site") failSecurity("다른 사이트에서 보낸 요청은 허용하지 않습니다.", 403);
}

export const CONTENT_SECURITY_POLICY = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://hangeul.pstatic.net; font-src 'self' https://hangeul.pstatic.net; img-src 'self' data: blob: https://*.pstatic.net https://*.naver.com; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'";

export function secureResponse(response, request) {
  const headers = new Headers(response.headers);
  headers.set("x-content-type-options", "nosniff");
  headers.set("x-frame-options", "DENY");
  headers.set("referrer-policy", "strict-origin-when-cross-origin");
  headers.set("permissions-policy", "camera=(), microphone=(), geolocation=(), payment=()");
  if (new URL(request.url).protocol === "https:") headers.set("strict-transport-security", "max-age=31536000");
  if (headers.get("content-type")?.includes("text/html")) headers.set("content-security-policy", CONTENT_SECURITY_POLICY);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

const recentEvents = new Map();
export function securityEvent(event, fields = {}) {
  // Never log headers, credentials, bodies, IP addresses or provider errors.
  const now = Date.now(), key = `${event}:${fields.status || ""}`, recent = recentEvents.get(key);
  if (recent && now - recent.at < 10000) { recent.suppressed++; return; }
  recentEvents.set(key, { at: now, suppressed: 0 });
  console.warn(JSON.stringify({ type: "security", event, at: new Date(now).toISOString(), suppressed: recent?.suppressed || 0, ...Object.fromEntries(Object.entries(fields).filter(([name]) => ["status", "category", "reason"].includes(name))) }));
}
