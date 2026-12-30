const $ = id => document.getElementById(id);
const escape = value => String(value ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const validNumber = value => typeof value === "number" && Number.isFinite(value);
const format = (value, digits = 2, signed = false) => validNumber(value) ? `${signed && value > 0 ? "+" : ""}${(Math.abs(value) < .5 * 10 ** -digits ? 0 : value).toLocaleString("ko-KR", { minimumFractionDigits: digits, maximumFractionDigits: digits })}` : "—";
const tone = value => !validNumber(value) ? "mi-unknown" : value > 0 ? "mi-up" : value < 0 ? "mi-down" : "mi-flat";
const time = (value, full = false) => Number.isFinite(Date.parse(value)) ? new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", ...(full ? { year: "numeric" } : {}), month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(value)) : "시각 미확인";
const safeUrl = value => { try { const url = new URL(value); return url.protocol === "https:" && ["m.stock.naver.com", "www.tradingview.com"].includes(url.hostname) ? url.href : null; } catch { return null; } };
const source = item => item.provider === "NAVER" ? "네이버페이 증권" : "TradingView";
let data = null, loading = null;

function render(snapshot, cached = false) {
  const groups = new Map();
  for (const item of snapshot.indicators) { if (!groups.has(item.group)) groups.set(item.group, []); groups.get(item.group).push(item); }
  $("marketIndicatorsGrid").innerHTML = [...groups].map(([name, items]) => `<section class="mi-card"><h2>${escape(name)}</h2><table aria-label="${escape(name)}"><thead><tr><th scope="col">지표 / 기준·수집</th><th scope="col">현재 값</th><th scope="col">변동폭</th><th scope="col">등락률</th></tr></thead><tbody>${items.map(item => {
    const old = cached || item.stale || !Number.isFinite(Date.parse(item.fetchedAt)) || Date.now() - Date.parse(item.fetchedAt) > 900000;
    const stamp = item.observedAt || item.fetchedAt;
    const status = old ? "이전 확인" : !item.observedAt ? "수집" : item.marketStatus === "CLOSE" ? "마감" : item.priceType === "NOTICE_ROUND" ? "고시" : item.delayMinutes > 0 ? `${item.delayMinutes}분 지연` : "";
    const title = `${source(item)} · ${time(stamp, true)} KST ${item.observedAt ? "시세 기준" : "수집 · 시세 관측시각 미제공"} · ${item.unit}${item.basis ? ` · ${item.basis}` : ""}${item.delayMinutes > 0 ? ` · ${item.delayMinutes}분 지연` : ""}`, url = safeUrl(item.url);
    return `<tr data-indicator="${escape(item.id)}"><th scope="row">${url ? `<a href="${escape(url)}" target="_blank" rel="noopener noreferrer" title="${escape(title)}">${escape(item.name)}</a>` : escape(item.name)}<small class="mi-time ${old ? "mi-stale" : ""}" title="${escape(title)}">${escape(time(stamp))}${status ? ` · ${escape(status)}` : ""}</small></th><td title="단위: ${escape(item.unit)}">${format(item.value, item.digits)}${item.kind === "yield" && validNumber(item.value) ? "%" : ""}</td><td class="${tone(item.change)}">${format(item.change, item.digits, true)}${item.kind === "yield" && validNumber(item.change) ? "%p" : ""}</td><td class="${tone(item.changePct)}">${format(item.changePct, 2, true)}${validNumber(item.changePct) ? "%" : ""}</td></tr>`;
  }).join("")}</tbody></table></section>`).join("");
  const missing = snapshot.indicators.filter(i => !validNumber(i.value)).length;
  $("marketIndicatorsStatus").textContent = cached ? "이전 확인 자료 · 최신 지표 연결 중" : `${time(snapshot.checkedAt, true)} KST 확인${snapshot.failures ? ` · ${snapshot.failures}개 연결 지연, 이전 자료 유지` : ""}${missing ? ` · ${missing}개 미확인` : ""}`;
}
function accessKey() { return $("accessKey")?.value.trim() || sessionStorage.getItem("ff_access_key") || ""; }
async function load() {
  if (loading) return loading;
  loading = (async () => {
    $("marketIndicatorsRefresh").disabled = true;
    try {
      const key = accessKey();
      const response = await fetch("/api/market-indicators", { headers: key ? { "x-app-key": key } : {}, cache: "no-store", signal: AbortSignal.timeout(35000) });
      if (response.status === 401) { $("marketIndicatorsStatus").textContent = "개인 접속키를 적용하면 최신 시장지표를 확인합니다."; return; }
      const result = await response.json();
      if (!response.ok || !result.ok || !Array.isArray(result.indicators)) throw new Error("연결 지연");
      data = result; render(data);
      try { localStorage.setItem("ff_market_indicators_v1", JSON.stringify(data)); } catch { /* Optional public quote cache. */ }
    } catch {
      if (data) render(data, true);
      $("marketIndicatorsStatus").textContent = data ? "시장지표 연결 지연 · 이전 가격과 기준시각을 유지합니다." : "시장지표 연결 지연 · 새로고침으로 다시 확인하세요.";
    } finally { $("marketIndicatorsRefresh").disabled = false; }
  })();
  try { await loading; } finally { loading = null; }
}
try {
  const cached = JSON.parse(localStorage.getItem("ff_market_indicators_v1") || "null");
  if (cached?.ok && Array.isArray(cached.indicators) && Date.now() - Date.parse(cached.checkedAt) < 7 * 86400000) { data = cached; render(data, true); }
} catch { /* Ignore damaged local data. */ }
$("marketIndicatorsRefresh").addEventListener("click", load);
window.addEventListener("ff:access-changed", async () => { if (loading) await loading; load(); });
$("marketIndicatorsDisclosure").addEventListener("toggle", () => { if ($("marketIndicatorsDisclosure").open && data && Date.now() - Date.parse(data.checkedAt) > 180000) load(); });
setInterval(() => { if (document.visibilityState === "visible" && $("marketIndicatorsDisclosure").open) load(); }, 180000);
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && $("marketIndicatorsDisclosure").open && (!data || Date.now() - Date.parse(data.checkedAt) > 180000)) load(); });
load();
