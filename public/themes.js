import { buildThemeView, filterThemeView, mergeThemeRecords, stockKey, naverStockUrl, marketClock } from "./theme-engine.js";
import { csvText } from "./radar-engine.js";

const root = document.getElementById("themesPanel");
const $ = id => root.querySelector(`#${id}`);
const escape = value => String(value ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const pct = value => Number.isFinite(value) ? `${value > 0 ? "+" : ""}${value.toFixed(2)}%` : "미확인";
const number = (value, market) => Number.isFinite(value) ? `${market === "US" ? "$" : ""}${value.toLocaleString("ko-KR", { minimumFractionDigits: market === "US" ? 2 : 0, maximumFractionDigits: market === "US" ? 2 : 0 })}${market === "KR" ? "원" : ""}` : "—";
const date = value => value ? value.replaceAll("-", ".") : "미확인";
const tone = value => !Number.isFinite(value) ? "unknown" : value > 0 ? "up" : value < 0 ? "down" : "flat";
const link = stock => `<a href="${escape(naverStockUrl(stock))}" target="_blank" rel="noopener noreferrer">${escape(stock.name)}<span aria-hidden="true">↗</span></a>`;
const state = { catalog: null, records: {}, mode: "bridge", selected: null, loaded: false, running: false, stopped: false, refreshAt: 0, generatedAt: null };
let loading;

root.innerHTML = `<div class="radar-app theme-app" id="themeApp" data-theme="dark">
  <header class="r-header"><div class="r-brand"><svg viewBox="0 0 48 48" fill="none" aria-hidden="true"><circle cx="12" cy="24" r="8"/><circle cx="36" cy="12" r="6"/><circle cx="36" cy="36" r="6"/><path d="m19 20 12-6M19 28l12 6"/></svg><div><span class="r-kicker">GLOBAL THEME BRIDGE</span><h1>테마주 분석</h1><p>미국장의 흐름을 읽고, 같은 분야의 한국 기업을 살펴봅니다.</p></div></div><div class="r-header-tools"><button id="themeModeToggle" class="r-icon-button">라이트 모드</button><button id="themeRefresh" class="r-button r-button-primary" disabled>최신 종가 확인</button><button id="themeStop" class="r-button" hidden>중지</button></div></header>
  <div class="r-content t-content">
    <div class="t-intro"><div><span class="t-eyebrow">미국 마감 → 산업 연결 → 한국 관찰</span><h2>어젯밤의 움직임,<br>오늘 살펴볼 분야.</h2><p>같은 테마의 미국 종가와 한국 관련 종목을 한곳에서 비교합니다.</p></div><div class="t-session"><span>미국 정규장 마감 기준</span><strong id="themeUsDate">확인 중</strong><small id="themeSessionNote">시간외 가격을 제외한 일별 종가를 준비합니다.</small></div></div>
    <div id="themeMessage" class="r-notice" role="status" aria-live="polite">테마 분류와 종가 자료를 불러옵니다.</div>
    <div id="themeProgress" class="r-progress" hidden><div><b id="themeProgressText">종가 확인 준비</b><span id="themeProgressPct">0%</span></div><progress id="themeProgressBar" max="100" value="0" aria-label="테마 종가 확인 진행률"></progress></div>
    <div id="themeStats" class="t-stats"></div>
    <div class="t-view-nav" role="group" aria-label="테마 시장 선택"><button data-theme-view="bridge" aria-pressed="true">미국 → 한국 연결</button><button data-theme-view="US" aria-pressed="false">미국 테마주</button><button data-theme-view="KR" aria-pressed="false">한국 테마주</button></div>
    <section id="themeSignalsSection" class="t-section"><div class="r-section-head"><div><span class="r-kicker">OVERNIGHT SIGNALS</span><h2>미국에서 오른 분야, 한국에서 볼 기업</h2><p>같은 거래일의 종목 평균이 상승하고, 확인 종목의 절반 이상이 오른 분야입니다.</p></div></div><div id="themeSignals" class="t-signals"></div></section>
    <section id="themeDetail" class="t-section t-detail" aria-label="선택 테마의 관련 종목"><div class="r-empty">테마를 선택하면 한국·미국 종목을 함께 표시합니다.</div></section>
    <section class="t-section"><div class="r-section-head"><div><span class="r-kicker">THEME DIRECTORY</span><h2 id="themeDirectoryTitle">분야별 전체 테마</h2><p id="themeDirectoryMeta">테마나 종목명, 티커로 찾아보세요.</p></div><button id="themeExport" class="r-button r-button-quiet" disabled>목록 CSV</button></div>
    <div class="t-filters"><label class="r-field">테마 · 종목 검색<input id="themeSearch" type="search" placeholder="예: 반도체, 양자, 엔비디아, 000660" autocomplete="off"></label><label class="r-field">분야<select id="themeSector"><option value="">전체 분야</option></select></label><label class="r-field">정렬<select id="themeSort"><option value="rise">상승률 높은 순</option><option value="fall">하락률 큰 순</option><option value="name">이름 순</option></select></label></div>
    <div id="themeDirectory" class="t-directory"></div></section>
    <details class="r-errors t-method"><summary>자료 기준 · 테마 연결 방법</summary><p>등락률은 해당 국가의 동일 거래일에 확인된 대표 종목의 단순 평균입니다. 시가총액 가중 업종 지수나 전체 테마 수익률이 아닙니다. 종목은 여러 테마에 중복 포함될 수 있습니다. 순위에는 2개 이상이면서 구성 종목의 60% 이상이 확인된 테마를 사용합니다. 5일 등락은 완료된 5거래일 전 종가와 비교하며 자료가 부족하면 미확인입니다.</p><p>미국은 뉴욕시간 16:10 이후의 정규장 일별 종가만 사용합니다. 서머타임을 반영하며 조기 폐장일도 보수적으로 같은 시각 이후 반영합니다. 한국의 완료 일봉은 15:40 이후 반영하고, 별도로 확인한 장중 가격에는 장중 표시를 붙입니다. 휴장일은 제공처의 실제 거래일을 사용합니다. 36시간 이상 시세를 재확인하지 못했거나 거래일이 7일 넘게 지난 경우 이전 자료로 표시하고 관찰 신호에서 제외합니다.</p><p>테마 연결은 사업 분야·가치사슬을 기준으로 작성한 대표 목록입니다. 직접 거래·공급 계약이나 주가 동행을 뜻하지 않습니다. 양자·조선 등 사업이 다른 인접 분야는 연결 설명과 역할을 확인하세요. 한국 종목의 상승을 예측하는 매수 신호가 아닙니다.</p><p id="themeSources"></p><div class="t-source-links"><a href="https://www.judal.co.kr/" target="_blank" rel="noopener noreferrer">구성 참고 · 주달 한국테마주 ↗</a><a href="https://www.judal.co.kr/usStock" target="_blank" rel="noopener noreferrer">구성 참고 · 주달 미국테마주 ↗</a><a href="https://m.stock.naver.com/" target="_blank" rel="noopener noreferrer">시세 출처 · 네이버페이 증권 ↗</a></div></details>
  </div></div>`;

function message(text, error = false) { $("themeMessage").textContent = text; $("themeMessage").classList.toggle("r-message-error", error); }
async function api(path, payload) {
  const key = document.getElementById("accessKey")?.value.trim() || sessionStorage.getItem("ff_access_key") || "";
  const response = await fetch(path, { method: payload ? "POST" : "GET", headers: { ...(key ? { "x-app-key": key } : {}), ...(payload ? { "content-type": "application/json" } : {}) }, ...(payload ? { body: JSON.stringify(payload) } : {}), cache: "no-store", signal: AbortSignal.timeout(55000) });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data?.ok) {
    if (response.status === 401) window.dispatchEvent(new Event("ff:access-required"));
    throw Object.assign(new Error(data?.error || `테마 연결 실패 (HTTP ${response.status})`), { status: response.status });
  }
  return data;
}
function persist() { try { localStorage.setItem("ff_theme_bridge_v1", JSON.stringify({ version: 1, catalog: state.catalog, records: state.records, generatedAt: state.generatedAt })); } catch { /* The current view remains usable. */ } }
const filters = () => ({ search: $("themeSearch").value, sector: $("themeSector").value, sort: $("themeSort").value, market: state.mode === "KR" ? "KR" : "US" });

function stockTable(theme, market) {
  const summary = theme[market], now = Date.now(), clock = marketClock("KR", now);
  return `<section class="t-stock-panel"><div class="t-stock-panel-head"><h4>${market === "US" ? "미국 · 정규장 종가" : "한국 · 같은 분야의 관련 종목"}</h4><span>${date(summary.date)} · ${summary.count}/${summary.total} 확인</span></div><div class="r-table-wrap"><table class="r-table t-stock-table"><thead><tr><th>종목 / 사업 역할</th><th>${market === "US" ? "종가 (USD)" : "확인 가격 (원)"}</th><th>1일 등락</th><th>5일 등락</th></tr></thead><tbody>${summary.rows.map(row => {
    const intraday = market === "KR" && row.record?.latest?.intraday && row.record.latest.date === clock.date && now - Date.parse(row.record.fetchedAt) < 7200000;
    const quote = intraday ? row.record.latest : row.close, prior = row.record?.history?.[0];
    return `<tr><td>${link(row)}<small>${escape(row.ticker)} · ${escape(row.role)}</small></td><td><b>${number(quote?.close ?? prior?.close, market)}</b><small>${intraday ? `장중 · ${date(quote.date)}` : quote ? `${date(quote.date)} 종가` : prior ? `이전 확인 · ${date(prior.date)}` : "시세 미확인"}</small></td><td class="t-${tone(quote?.changePct)}">${pct(quote?.changePct)}</td><td class="t-${tone(row.weekChange)}">${pct(row.weekChange)}</td></tr>`;
  }).join("")}</tbody></table></div></section>`;
}

function render() {
  if (!state.catalog) return;
  const view = buildThemeView(state.catalog, state.records), market = state.mode === "KR" ? "KR" : "US", found = filterThemeView(view.themes, filters());
  const selected = found.find(t => t.id === state.selected) || (!$("themeSearch").value && !$("themeSector").value ? view.signals[0] : null) || found[0];
  if (selected) state.selected = selected.id;
  const rising = view.themes.filter(t => t.US.reliable && t.US.mean > 0).length, ranked = view.themes.filter(t => t.US.reliable).length;
  const stockCounts = Object.values(state.records).filter(r => r.market === "US" && r.history?.some(bar => bar.date === view.sessions.US.date));
  $("themeUsDate").textContent = date(view.sessions.US.date);
  $("themeSessionNote").textContent = `뉴욕 현지 거래일 · ${view.sessions.US.stale ? "이전 자료, 최신 확인 필요" : "정규장 종가"}\n한국 최근 마감 ${date(view.sessions.KR.date)}`;
  $("themeStats").innerHTML = [["미국 상승 테마", `${rising} / ${ranked}`, "동일 거래일 · 표본 충족"], ["미국 종가 확인", `${stockCounts.length}종목`, "장중·시간외 가격 제외"], ["한국 연결 관찰", `${view.signals.length}분야`, "미국 상승 · 절반 이상 동반 상승"], ["테마 사전", `${view.themes.length}분야`, `${new Set(view.themes.flatMap(t => t.kr.map(stockKey))).size}개 한국 대표 종목`]].map(([label, value, detail]) => `<div><span>${label}</span><b>${value}</b><small>${detail}</small></div>`).join("");
  root.querySelectorAll("[data-theme-view]").forEach(button => button.setAttribute("aria-pressed", String(button.dataset.themeView === state.mode)));
  $("themeSignalsSection").hidden = state.mode !== "bridge";
  $("themeSignals").innerHTML = view.signals.slice(0, 6).map((t, i) => `<article class="t-signal-card"><div class="t-signal-top"><span>0${i + 1} · ${escape(t.sector)}</span><b class="t-up">${pct(t.US.mean)}</b></div><h3>${escape(t.name)}</h3><p>미국 ${t.US.rising}/${t.US.count}종목 상승 · 표본 ${t.US.count}/${t.US.total}</p><div class="t-us-leaders">${[...t.US.rows].filter(r => r.close?.changePct > 0).sort((a, b) => b.close.changePct - a.close.changePct).slice(0, 2).map(r => `<span>${link(r)} <b class="t-up">${pct(r.close.changePct)}</b></span>`).join("")}</div><div class="t-bridge-label"><span>한국의 같은 분야</span><span aria-hidden="true">↓</span></div><div class="t-stock-links">${t.kr.slice(0, 4).map(link).join("")}</div><button class="t-compare" data-theme-select="${escape(t.id)}">사업 연결 · 종목 전체 비교 <span>→</span></button></article>`).join("") || `<div class="r-empty"><b>${view.sessions.US.stale ? "최신 미국 종가 확인이 필요합니다." : "현재 기준을 충족하는 상승 관찰 테마가 없습니다."}</b><p>테마 사전에서 분야와 종목은 계속 확인할 수 있습니다.</p></div>`;
  $("themeDirectoryTitle").textContent = state.mode === "KR" ? "한국 테마주 · 분야별 종목" : state.mode === "US" ? "미국 테마주 · 마감 성적표" : "한국·미국 분야별 테마 사전";
  $("themeDirectoryMeta").textContent = `${found.length}/${view.themes.length}분야 · ${market === "US" ? "미국" : "한국"} ${date(view.sessions[market].date)} 마감 기준 · 평균은 확인된 대표 종목의 단순 평균`;
  $("themeDirectory").innerHTML = found.map(t => `<article class="t-theme-card" data-tone="${t[market].reliable ? tone(t[market].mean) : "unknown"}" data-selected="${state.selected === t.id}"><span>${escape(t.sector)}</span><button data-theme-select="${escape(t.id)}"><b>${escape(t.name)}</b><strong class="t-${tone(t[market].mean)}">${pct(t[market].mean)}</strong></button><small>${t[market].reliable ? `상승 ${t[market].rising}/${t[market].count} · ` : "순위 보류 · "}표본 ${t[market].count}/${t[market].total}${t[market].stale ? " · 이전 자료" : ""}</small><div class="t-stock-links">${(state.mode === "KR" ? t.kr : t.us).slice(0, 3).map(link).join("")}</div></article>`).join("") || '<div class="r-empty">검색과 일치하는 테마·종목이 없습니다.</div>';
  if (selected) {
    state.selected = selected.id;
    $("themeDetail").innerHTML = `<div class="t-detail-heading"><div><span class="r-kicker">${escape(selected.sector)} · THEME CONNECTION</span><h2 tabindex="-1">${escape(selected.name)}</h2><p>${escape(selected.connection)}</p></div><div class="t-detail-return"><span>미국 대표 종목 평균</span><strong class="t-${tone(selected.US.mean)}">${pct(selected.US.mean)}</strong><small>${date(selected.US.date)} · ${selected.US.count}/${selected.US.total} 확인${selected.US.reliable ? "" : " · 순위 보류"}</small></div></div><div class="t-stock-panels ${state.mode === "bridge" ? "" : "t-single-panel"}">${state.mode !== "KR" ? stockTable(selected, "US") : ""}${state.mode !== "US" ? stockTable(selected, "KR") : ""}</div><p class="r-footnote t-detail-note">종목명을 누르면 해당 종목의 네이버페이 증권이 새 창으로 열립니다. 목록은 관련 사업의 비교 대상이며 직접 수혜나 주가 동행을 의미하지 않습니다.</p>`;
  } else $("themeDetail").innerHTML = '<div class="r-empty">검색과 일치하는 테마를 선택하면 관련 종목을 표시합니다.</div>';
  $("themeSources").textContent = `분류 작성 ${state.catalog.updatedAt} · ${state.catalog.methodology} 가격 출처: 네이버페이 증권 공개 일별 시세. 배포 자료 수집 ${state.generatedAt ? new Date(state.generatedAt).toLocaleString("ko-KR", { timeZone: "Asia/Seoul" }) + " KST" : "미확인"}. 개별 갱신 자료는 성공한 종목부터 반영하고 제공처 실패 시 이전 날짜와 값을 보존합니다.`;
  $("themeRefresh").disabled = state.running; $("themeExport").disabled = !found.length;
}

async function load() {
  if (loading) return loading;
  loading = (async () => {
    if (!state.catalog) {
      try { const saved = JSON.parse(localStorage.getItem("ff_theme_bridge_v1")); if (saved?.version === 1 && Array.isArray(saved.catalog?.themes)) { state.catalog = saved.catalog; state.records = saved.records || {}; state.generatedAt = saved.generatedAt; render(); } } catch { /* A broken saved view cannot stop a fresh load. */ }
    }
    try {
      const data = await api("/api/themes"); state.catalog = data.catalog;
      state.records = mergeThemeRecords(state.records, Object.values(data.snapshot.records)); state.generatedAt = data.snapshot.generatedAt;
      const currentSector = $("themeSector").value;
      $("themeSector").innerHTML = '<option value="">전체 분야</option>' + [...new Set(state.catalog.themes.map(t => t.sector))].map(s => `<option>${escape(s)}</option>`).join("");
      $("themeSector").value = currentSector;
      state.loaded = true; render(); persist();
      message("미국 정규장 종가와 한국 관련 기업을 준비했습니다. 테마를 선택해 사업 연결과 종목별 가격을 비교하세요.");
      const records = Object.values(state.records);
      if ((!records.length || records.some(r => Date.now() - Date.parse(r.fetchedAt) > 7200000)) && Date.now() - state.refreshAt > 300000) await refresh();
    } catch (error) { message(`${error.message}${state.catalog ? " 저장된 분류와 확인 자료를 유지합니다." : " 접속키 또는 연결을 확인한 뒤 다시 시도하세요."}`, true); }
  })();
  try { await loading; } finally { loading = null; $("themeRefresh").disabled = state.running; }
}

async function refresh() {
  if (state.running || !state.catalog) return;
  state.running = true; state.stopped = false; state.refreshAt = Date.now();
  $("themeRefresh").disabled = true; $("themeStop").hidden = false; $("themeStop").disabled = false; $("themeProgress").hidden = false;
  const stocks = [...new Map(state.catalog.themes.flatMap(t => [...t.us, ...t.kr]).map(s => [stockKey(s), s])).values()].sort((a, b) => (a.market === "US" ? 0 : 1) - (b.market === "US" ? 0 : 1));
  let next = 0, done = 0, failures = 0, fatal = null;
  const update = () => { const progress = Math.floor(done / stocks.length * 100); $("themeProgressBar").value = progress; $("themeProgressPct").textContent = `${progress}%`; $("themeProgressText").textContent = `${state.stopped ? "중지" : done === stocks.length ? "종가 확인 완료" : "미국 종가 → 한국 시세 확인"} · ${done}/${stocks.length}종목${failures ? ` · 연결 보류 ${failures}` : ""}`; };
  message("네이버페이 증권에서 최근 완료 일봉을 확인합니다. 성공한 자료부터 반영합니다."); update();
  const process = async batch => {
    const data = await api("/api/themes/quotes", { codes: batch.map(stockKey) });
    state.records = mergeThemeRecords(state.records, data.records); failures += data.failures.length; done += batch.length;
    update(); render(); persist();
  };
  try {
    next = Math.min(8, stocks.length); await process(stocks.slice(0, next));
    await Promise.all(Array.from({ length: 2 }, async () => {
      while (next < stocks.length && !state.stopped) { const batch = stocks.slice(next, next + 8); next += batch.length; try { await process(batch); } catch (error) { fatal ||= error; state.stopped = true; } }
    }));
    message(fatal ? `${fatal.message} · 확인한 가격은 유지합니다.` : state.stopped ? "현재까지 확인한 종가를 저장했습니다. 최신 종가 확인으로 다시 조회할 수 있습니다." : `종가 확인 완료 · ${done - failures}/${stocks.length}종목 성공${failures ? ` · ${failures}종목은 연결 지연으로 이전 확인 자료와 날짜를 유지합니다.` : " · 미국 장중·시간외 가격은 종가에 포함하지 않았습니다."}`, Boolean(fatal || failures));
  } catch (error) { state.stopped = true; message(`${error.message} · 기존 확인 자료를 유지합니다.`, true); }
  finally { state.running = false; update(); $("themeStop").hidden = true; render(); persist(); }
}

root.addEventListener("click", event => {
  const view = event.target.closest("[data-theme-view]"); if (view) { state.mode = view.dataset.themeView; render(); }
  const selected = event.target.closest("[data-theme-select]"); if (selected) { state.selected = selected.dataset.themeSelect; render(); $("themeDetail").scrollIntoView({ behavior: "smooth", block: "start" }); $("themeDetail").querySelector("h2")?.focus({ preventScroll: true }); }
});
$("themeSearch").addEventListener("input", render); $("themeSector").addEventListener("change", render); $("themeSort").addEventListener("change", render);
$("themeRefresh").addEventListener("click", () => state.loaded ? refresh() : load());
$("themeStop").addEventListener("click", () => { state.stopped = true; $("themeStop").disabled = true; message("현재 요청을 마치면 중지하고 확인한 자료를 저장합니다."); });
$("themeModeToggle").addEventListener("click", () => { const light = $("themeApp").dataset.theme === "dark"; $("themeApp").dataset.theme = light ? "light" : "dark"; $("themeModeToggle").textContent = light ? "다크 모드" : "라이트 모드"; });
$("themeExport").addEventListener("click", () => {
  if (!state.catalog) return;
  const view = buildThemeView(state.catalog, state.records), found = filterThemeView(view.themes, filters());
  const markets = state.mode === "bridge" ? ["US", "KR"] : [state.mode];
  const csv = csvText(["분야", "테마", "국가", "종목", "티커/코드", "사업 역할", "기준 거래일", "종가", "통화", "1일 등락률_%", "5일 등락률_%", "가격 수집일", "네이버페이 증권"], found.flatMap(t => markets.flatMap(m => t[m].rows.map(r => [t.sector, t.name, m, r.name, r.ticker, r.role, r.close?.date, r.close?.close, m === "US" ? "USD" : "KRW", r.close?.changePct, r.weekChange, r.record?.fetchedAt, r.url]))));
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" })), a = document.createElement("a"); a.href = url; a.download = "theme-bridge.csv"; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
});
window.addEventListener("ff:themes-open", () => { if (!state.loaded || Date.now() - state.refreshAt > 300000) load(); });
window.addEventListener("ff:access-changed", () => { if (state.catalog || document.getElementById("themesTab").getAttribute("aria-selected") === "true") load(); });
if (document.getElementById("themesTab").getAttribute("aria-selected") === "true") load();
