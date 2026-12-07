// Return a useful diagnosis without echoing provider bodies, URLs or credentials.
export function kisFailure(error, stage, env = {}) {
  const raw = String(error?.message || "");
  const candidate = String(error?.providerCode || raw.match(/\b(?:EGW|IGW|APBK|OPSQ)\d{4,8}\b/i)?.[0] || "").toUpperCase();
  const code = /^[A-Z]{2,6}\d{4,8}$/.test(candidate) ? candidate : null;
  const httpStatus = Number(error?.httpStatus) || Number(raw.match(/HTTP\s+(\d{3})/i)?.[1]) || null;
  let kind = "provider", message = "KIS 조회에 실패했습니다. 연결 상태와 제공처 응답을 확인하세요.", systemic = false, retryAfterSeconds = null;
  if (code === "EGW00133" || /1분당 1회|접근토큰 발급 잠시 후/.test(raw)) {
    kind = "token_limit"; message = "KIS 토큰 발급 제한입니다. 60초 후 다시 조회하세요."; systemic = true; retryAfterSeconds = 60;
  } else if (code === "EGW00201" || httpStatus === 429 || /초당 거래건수|rate.?limit/i.test(raw)) {
    kind = "rate_limit"; message = "KIS 호출 한도를 초과했습니다. 잠시 후 이어서 조회하세요."; systemic = true; retryAfterSeconds = 60;
  } else if (["EGW00121", "EGW00123"].includes(code) || /만료.*token|유효하지.*token|invalid.*token|expired.*token/i.test(raw)) {
    kind = "token"; message = "KIS 접근토큰이 유효하지 않습니다. 토큰 갱신 후 다시 조회하세요."; systemic = true;
  } else if (httpStatus === 401 || httpStatus === 403 || /appkey|appsecret|인증|권한/i.test(raw)) {
    kind = "auth"; message = "KIS 인증 또는 접근이 거부되었습니다. 기존 키의 실전 환경·권한·허용 설정을 확인하세요."; systemic = true;
  } else if (/점검|maintenance/i.test(raw)) {
    kind = "maintenance"; message = "KIS 점검 응답입니다. 제공처 정상화 후 이어서 조회하세요."; systemic = true;
  } else if (error?.name === "TimeoutError" || /시간.?초과|timeout|timed out/i.test(raw)) {
    kind = "timeout"; message = "KIS 응답 시간이 초과되었습니다. 잠시 후 이어서 조회하세요."; systemic = true;
  } else if (/네트워크|fetch failed|network|ENOTFOUND|ECONN/i.test(raw) || (httpStatus && httpStatus >= 500)) {
    kind = "network"; message = "KIS 서버에 연결하지 못했습니다. 잠시 후 이어서 조회하세요."; systemic = true;
  } else if (error?.name === "TypeError" || /응답 형식|JSON이 아닌/.test(raw)) {
    kind = "response"; message = "KIS 응답 형식을 해석하지 못했습니다. 응답 필드와 형식을 확인해야 합니다.";
  }
  const clean = value => {
    let text = String(value || "");
    for (const secret of Object.values(env)) if (typeof secret === "string" && secret.length >= 8) text = text.replaceAll(secret, "[숨김]");
    return text.replace(/Bearer\s+\S+/gi, "Bearer [숨김]").replace(/https?:\/\/\S+/g, "[주소]").replace(/[A-Za-z0-9_.\/-]{24,}/g, "[숨김]").replace(/[\r\n\t]/g, " ").slice(0, 180);
  };
  const exception = ["ReferenceError", "TypeError", "SyntaxError", "RangeError", "TimeoutError"].includes(error?.name) ? error.name : "Error";
  const cause = clean(error?.providerMessage || (["ReferenceError", "TypeError", "SyntaxError"].includes(exception) ? raw : ""));
  if (cause && !systemic) message += ` 원인: ${cause}`;
  return { stage, code, httpStatus, kind, message, cause: cause || null, exception, systemic, retryAfterSeconds };
}

export function kisRows(output) {
  if (Array.isArray(output)) return output;
  if (output && typeof output === "object") return [output];
  if (output === null || output === undefined) return [];
  throw new TypeError("KIS 응답 형식이 배열 또는 객체가 아닙니다.");
}
