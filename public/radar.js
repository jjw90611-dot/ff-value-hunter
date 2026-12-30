import { parseThemeCsv, scoreUniverse, csvText, number } from "./radar-engine.js";
import { initScreener } from "./screener.js";

const $ = id => document.getElementById(id);
const escape = value => String(value ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const format = (v, digits = 0) => number(v) === null ? "—" : Number(v).toLocaleString("ko-KR", { maximumFractionDigits: digits });
const signed = (v, suffix = "%") => number(v) === null ? "—" : `${v > 0 ? "+" : ""}${format(v, 2)}${suffix}`;
const color = v => number(v) === null || v === 0 ? "" : v > 0 ? "r-up" : "r-down";
const money = v => number(v) === null ? "—" : Math.abs(v) >= 1e12 ? `${format(v / 1e12, 2)}조` : `${format(v / 1e8, 1)}억`;
const date = v => /^\d{8}$/.test(v || "") ? `${v.slice(0, 4)}.${v.slice(4, 6)}.${v.slice(6)}` : "—";
const time = value => value && Number.isFinite(new Date(value).getTime()) ? new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", dateStyle: "short", timeStyle: "short" }).format(new Date(value)) : "—";
const storage = {
  get(key, fallback) { try { return JSON.parse(localStorage.getItem(`ff_radar_${key}`)) ?? fallback; } catch { return fallback; } },
  set(key, value) { try { localStorage.setItem(`ff_radar_${key}`, JSON.stringify(value)); return true; } catch { return false; } },
};
const savedWatch = storage.get("watch", []);
const state = { initialized: false, mapping: [], snapshots: [], stocks: [], themes: [], previous: [], watch: new Set(Array.isArray(savedWatch) ? savedWatch.filter(c => /^\d{6}$/.test(c)) : []),
  running: false, cancelled: false, errors: [], filter: "all", view: "overview", selected: null, selectionSeq: 0, aiSeq: 0, scope: "아직 스캔하지 않았습니다.", monitor: null, reports: [], startedAt: null, market: null, backtest: null, status: null };

const icon = `<svg viewBox="0 0 40 40" fill="none" aria-hidden="true"><circle cx="20" cy="20" r="16"/><circle cx="20" cy="20" r="10"/><circle cx="20" cy="20" r="4"/><path d="M20 2v36M2 20h36M20 20 31 9"/><circle class="r-signal" cx="28" cy="12" r="3"/></svg>`;

$("radarPanel").innerHTML = `
  <div class="radar-app" id="radarApp" data-theme="dark">
    <header class="r-header">
      <div class="r-brand">${icon}<div><span class="r-kicker">FOLLOW THE MONEY</span><h1>AI STOCK RADAR</h1><p>테마의 흐름에서, 다음 관찰 후보까지.</p></div></div>
      <div class="r-header-tools"><span class="r-source">한국투자증권 데이터</span><button class="r-icon-button" id="radarThemeToggle" aria-label="라이트 모드로 변경">라이트 모드</button></div>
    </header>
    <div class="r-layout">
      <nav class="r-sidebar" aria-label="레이더 메뉴">
        <span class="r-nav-label">WORKSPACE</span>
        <button data-view="overview" class="active" aria-current="page"><span>◉</span>시장 대시보드</button>
        <button data-view="screener"><span>▤</span>전체시장 선별</button>
        <button data-view="themes"><span>▦</span>수급 테마 분석</button>
        <button data-view="stocks"><span>⌁</span>종목 탐색</button>
        <button data-view="watchlist"><span>☆</span>관심 종목 <b id="radarWatchCount">0</b></button>
        <button data-view="backtest"><span>▥</span>백테스트</button>
        <button data-view="settings"><span>⚙</span>데이터 · 설정</button>
        <div class="r-sidebar-note"><b>KIS 연결을 그대로</b><p>기존 사이트의 접속키와 API 설정을 함께 사용합니다.</p><span>조회·연구 전용</span></div>
      </nav>
      <div class="r-content">
        <div id="radarMessage" class="r-message" role="status" aria-live="polite" hidden></div>
        <section class="r-dashboard" id="radarDashboard">
          <div class="r-market-entry"><div><span class="r-kicker">KOSPI + KOSDAQ</span><h3>전체 종목에서 성장·저가 후보를 찾으세요.</h3><p>매출·영업이익 연속 성장 · 높은 유보율 · 부채 150% 이하 · 52주 저가 근접</p></div><button id="radarOpenScreener" class="r-button r-button-primary">코스피·코스닥 전체 조건검색</button></div>
          <div class="r-title-row"><div><span class="r-kicker">MARKET PULSE</span><h2>시장의 돈은 어디로 향할까요?</h2><p id="radarUpdated">스캔을 시작하면 실제 데이터로 채워집니다.</p></div><button id="radarMarketRefresh" class="r-button r-button-quiet">지수 새로고침</button></div>
          <div class="r-market-grid" id="radarMarket"><div class="r-card"><span>KOSPI</span><strong>—</strong><small>지수 조회 대기</small></div><div class="r-card"><span>KOSDAQ</span><strong>—</strong><small>지수 조회 대기</small></div><div class="r-card"><span>상승 / 하락 종목</span><strong>— / —</strong><small>시장 전체 · KIS 기준</small></div></div>
          <div class="r-scan-card">
            <div class="r-scan-intro"><div class="r-scan-symbol">${icon}</div><div><span class="r-kicker">FIND YOUR NEXT WATCHLIST</span><h3>자금 흐름을 따라 후보를 좁히세요.</h3><p>거래대금·외국인·기관 수급·추세를 함께 확인합니다.</p></div></div>
            <div class="r-scan-controls"><label class="r-field">테마·수급 스캔 범위<select id="radarScope"><option value="themes">등록 테마 종목</option><option value="liquid">KIS 거래대금 상위 30</option><option value="combined">등록 테마 + 거래대금 상위</option><option value="watch">관심 종목</option></select></label><button id="radarScan" class="r-button r-button-primary">테마·수급 스캔</button><button id="radarStop" class="r-button" hidden>중지</button></div>
            <div class="r-scan-foot"><span id="radarScopeNote">등록 테마를 읽는 중입니다.</span><span>점수: 당일 제외 일봉 · 수급: KIS 잠정치</span></div>
            <div id="radarProgress" class="r-progress" hidden><div><b id="radarProgressText">스캔 준비</b><span id="radarProgressCount">0%</span></div><progress id="radarProgressBar" value="0" max="100" aria-label="시장 스캔 진행률"></progress></div>
            <details id="radarErrors" class="r-errors" hidden><summary>조회 실패 상세</summary><ul id="radarErrorList"></ul></details>
          </div>
          <div class="r-summary-grid" id="radarSummary"><div class="r-mini-card"><span>가장 강한 테마</span><b>—</b><small>스캔 후 계산</small></div><div class="r-mini-card"><span>동반 순매수</span><b>—</b><small>외국인·기관 5거래일</small></div><div class="r-mini-card"><span>거래량 급증</span><b>—</b><small>직전 20일 대비 2배 이상</small></div><div class="r-mini-card"><span>위험 관찰</span><b>—</b><small>과열·추세·윗꼬리</small></div></div>
        </section>

        <section id="radarScreenerSection" class="r-section" hidden></section>
        <section id="radarThemesSection" class="r-section">
          <div class="r-section-head"><div><span class="r-kicker">THEME FLOW</span><h2>돈이 모이는 테마</h2><p>등록 종목 중 분석된 범위입니다. 중복 테마의 거래대금은 합산하지 않습니다.</p></div><button id="radarClearTheme" class="r-button r-button-quiet" hidden>테마 필터 해제</button></div>
          <div id="radarThemes" class="r-theme-grid"><div class="r-empty"><span>▦</span><b>아직 테마를 분석하지 않았습니다.</b><p>등록 테마 스캔을 시작해 자금 흐름을 확인하세요.</p></div></div>
        </section>

        <section id="radarStocksSection" class="r-section">
          <div class="r-section-head"><div><span class="r-kicker">STOCK DISCOVERY</span><h2 id="radarStocksTitle">관찰할 종목</h2><p id="radarStocksMeta">종목을 선택하면 차트와 수급을 확인할 수 있습니다.</p></div><button id="radarExport" class="r-button r-button-quiet" disabled>CSV 다운로드</button></div>
          <div class="r-table-tools"><label class="r-search"><span>⌕</span><input id="radarSearch" type="search" placeholder="종목명 또는 6자리 코드" aria-label="종목명 또는 코드 검색"><button id="radarLookup" class="r-button r-button-quiet">조회</button></label><label class="r-field">최소 점수<select id="radarMinScore"><option value="0">전체 · 부분 분석 포함</option><option value="60">60점 이상</option><option value="70">70점 이상</option><option value="80">80점 이상</option><option value="90">90점 이상</option></select></label><label class="r-field">정렬<select id="radarSort"><option value="score">점수 높은 순</option><option value="value">거래대금 높은 순</option><option value="volumeRatio">거래량 증가 순</option><option value="return1">등락률 높은 순</option><option value="foreign5">외국인 순매수 순</option><option value="scoreAsc">점수 낮은 순</option></select></label></div>
          <div class="r-filter-row" id="radarFilters"><button class="active" data-filter="all">전체</button><button data-filter="joint">외국인·기관 동반</button><button data-filter="early">수급 초기</button><button data-filter="leader">선도 후보</button><button data-filter="risk">위험 주의</button></div>
          <div class="r-table-wrap"><table class="r-table"><thead><tr><th scope="col">관심</th><th scope="col">종목 / 테마</th><th scope="col">레이더 점수</th><th scope="col">완료 일봉 종가</th><th scope="col">등락률</th><th scope="col">거래대금</th><th scope="col">거래량 배수</th><th scope="col">외국인 5일 (주)</th><th scope="col">기관 5일 (주)</th><th scope="col">분류</th></tr></thead><tbody id="radarRows"><tr><td colspan="10" class="r-table-empty">스캔 결과가 여기에 표시됩니다.</td></tr></tbody></table></div>
          <p class="r-footnote">레이더 점수는 수급 30 + 거래 25 + 기술 25 + 테마 20 − 위험감점(최대 30)입니다. 상승 확률이 아니며 기업 가치·뉴스 점수는 포함하지 않습니다.</p>
        </section>

        <section id="radarDetail" class="r-section r-detail" hidden aria-label="선택 종목 분석">
          <div class="r-section-head"><div><span class="r-kicker">DEEPER LOOK</span><h2 id="radarDetailTitle">종목 상세</h2><p id="radarDetailMeta"></p></div><div class="r-inline"><button id="radarOpenValue" class="r-button">FF 기업 상세검증</button><button id="radarCloseDetail" class="r-icon-button" aria-label="종목 상세 닫기">닫기</button></div></div>
          <div id="radarDetailStats" class="r-detail-stats"></div>
          <div class="r-chart-head"><b>완료 일봉 · 수정주가</b><label><input type="checkbox" id="radarShowMa" checked> 이동평균선</label><span class="r-chart-legend">MA20 <i></i> MA60 <i></i></span></div>
          <div id="radarChart" class="r-chart"></div>
          <div class="r-analysis-grid"><div class="r-card"><h3>점수 구성과 위험</h3><div id="radarBreakdown"></div></div><div class="r-card"><h3>외국인·기관 수급 추이</h3><div id="radarFlowChart"></div><p class="r-footnote">수량 기준 · 일봉 날짜에 맞춘 KIS 잠정치 · 공란은 미확인</p></div></div>
          <div class="r-section-head r-ai-head"><div><h3>전문가 3인 분석</h3><p id="radarAiHint">기존 KIS 데이터를 수급·차트·기업 관점에서 분석합니다. 추가 API 설정 없이 사용할 수 있습니다.</p></div><div class="r-inline"><button id="radarContext" class="r-button">실적·위험 뉴스·공시 조회</button><button id="radarAi" class="r-button r-button-primary" disabled>전문가 3인 분석</button></div></div>
          <div id="radarContextResult"></div><div id="radarAiResult" class="r-ai-grid"></div>
        </section>

        <section id="radarBacktestSection" class="r-section" hidden>
          <div class="r-section-head"><div><span class="r-kicker">STRATEGY LAB</span><h2>과거의 가격으로 검증하세요.</h2><p>현재 테마·뉴스·수급을 과거에 소급 적용하지 않는 단일 종목 가격·거래량 전략입니다.</p></div></div>
          <form id="radarBacktestForm" class="r-backtest-form"><label class="r-field">종목코드<input id="radarBtCode" pattern="[0-9]{6}" maxlength="6" inputmode="numeric" placeholder="005930" required></label><label class="r-field">시작일 (선택)<input id="radarBtStart" type="date"></label><label class="r-field">종료일 (선택)<input id="radarBtEnd" type="date"></label><label class="r-field">초기 자금 (원)<input id="radarBtInitial" type="number" min="1" max="1000000000000" value="10000000" required></label><label class="r-field">왕복 비용 (%)<input id="radarBtCost" type="number" min="0" max="10" step="0.05" value="0.3" required></label><label class="r-field">최대 보유 (거래일)<input id="radarBtHold" type="number" min="1" max="120" value="20" required></label><label class="r-field">거래량 최소 배수<input id="radarBtVolume" type="number" min="0.5" max="10" step="0.1" value="1.5" required></label><button class="r-button r-button-primary" id="radarBtRun" type="submit">백테스트 실행</button></form>
          <div class="r-notice">전일 종가가 MA20 위이고 MA20 &gt; MA60, 거래량 조건을 만족하면 다음 거래일 시가에 진입합니다. 전일 종가의 MA20 이탈 또는 보유기간 도달 시 다음 시가에 청산합니다. 입력 비용에 수수료·세금·슬리피지를 포함하세요.</div>
          <div id="radarBacktestResult" class="r-backtest-result"></div>
          <p class="r-footnote">최근 최대 약 200개 일봉 중 준비 구간 61일을 제외합니다. 수정주가에 의한 이론 체결이며 기업행동·상장폐지·실제 호가·정수 수량·시장 충격을 완전히 재현하지 않습니다. 현재 선택 종목의 생존편향과 과최적화 가능성이 있습니다.</p>
        </section>

        <section id="radarSettingsSection" class="r-section" hidden>
          <div class="r-section-head"><div><span class="r-kicker">DATA & PREFERENCES</span><h2>데이터 범위를 알고 사용하세요.</h2><p>비밀 키는 서버 환경변수에서만 관리합니다.</p></div></div>
          <div class="r-settings-grid"><div class="r-card"><h3>테마 구성 관리</h3><p>첨부 ZIP의 수동 분류를 초기값으로 사용합니다. 사업 연관성을 재확인해 편집하세요. 한 종목을 여러 테마에 넣을 수 있습니다.</p><p id="radarMappingInfo"></p><div class="r-inline"><label class="r-button r-file-label">CSV 불러오기<input id="radarImport" type="file" accept=".csv,text/csv" hidden></label><button id="radarMappingExport" class="r-button">구성 CSV 저장</button><button id="radarMappingReset" class="r-button r-button-quiet">기본 구성 복원</button></div><small>헤더: code,name,theme · 종목코드는 6자리 유지 · 수정본은 이 브라우저에 저장</small></div>
          <div class="r-card"><h3>자동 재스캔</h3><p>이 페이지가 열려 있을 때만 실행합니다. 브라우저를 닫거나 PC를 끄면 멈춥니다. 평일 09:05~15:40 KST에 실행하며 휴장일은 별도 판별하지 않습니다.</p><div class="r-inline"><label class="r-field">간격<select id="radarMonitorInterval"><option value="15">15분</option><option value="30" selected>30분</option><option value="60">60분</option></select></label><button id="radarMonitorToggle" class="r-button">자동 재스캔 시작</button></div><p id="radarMonitorStatus">중지됨 · 서버 예약 작업과 텔레그램 발송은 연결하지 않았습니다.</p></div>
          <div class="r-card"><h3>API 연결 상태</h3><div id="radarConfig">연결 상태 확인 전입니다.</div><button id="radarStatusRefresh" class="r-button">상태 다시 확인</button></div>
          <div class="r-card"><h3>해석 기준</h3><ul class="r-notes"><li>당일 일봉은 장 마감 이후에도 다음 한국 날짜부터 분석에 포함합니다.</li><li>스캔 범위 밖 종목과 미등록 테마는 평가하지 않습니다. 유동성 상위 선정에는 현재 시점 편향이 있습니다.</li><li>수급은 주 단위입니다. 거래대금을 종가×거래량으로 대체하지 않습니다.</li><li>필수 항목이 없으면 점수를 환산하지 않고 부분 분석으로 표시합니다.</li><li>관심 종목·테마 구성·최근 결과는 이 브라우저에만 저장합니다.</li><li>전문가 분석은 연결된 API 데이터를 해석하며 점수 계산에는 사용하지 않습니다. 규칙 분석과 생성형 AI를 구분해 표시합니다.</li></ul><a class="r-doc-link" href="/radar-guide.html" target="_blank" rel="noopener">사용 방법과 점수 산식</a></div></div>
        </section>
        <p class="r-bottom-note">투자 판단을 돕는 관찰 도구입니다. 점수는 미래 수익률이나 주가 상승을 보장하지 않습니다.</p>
      </div>
    </div>
  </div>`;

async function api(path, payload, base = "/api/radar") {
  const key = $("accessKey")?.value.trim() || sessionStorage.getItem("ff_access_key") || "";
  const headers = key ? { "x-app-key": key } : {};
  if (payload) headers["content-type"] = "application/json";
  const res = await fetch(`${base}${path}`, { method: payload ? "POST" : "GET", headers, body: payload ? JSON.stringify(payload) : undefined, signal: AbortSignal.timeout(payload && path === "/ai" ? 95_000 : 80_000) });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.ok) throw Object.assign(new Error(data?.error || `요청 실패 (HTTP ${res.status})`), { status: res.status });
  return data;
}
function message(text, error = false) { $("radarMessage").textContent = text; $("radarMessage").hidden = !text; $("radarMessage").classList.toggle("r-message-error", error); }
function save(key, value) { if (!storage.set(key, value)) message("브라우저 저장공간을 사용할 수 없습니다. 현재 화면에서는 계속 사용할 수 있습니다."); }
function analysisReady() { return Boolean(state.status?.analysisAvailable ?? state.status?.kis); }
function analysisButtonText() { return state.status?.ai ? "AI 전문가 3인 분석" : "전문가 3인 분석"; }
const marketScreener = initScreener({
  root: $("radarScreenerSection"), api: (path, payload) => api(path, payload, "/api/screener"),
  canStart: () => !state.running, isWatched: code => state.watch.has(code),
  onWatch(code) { if (state.watch.has(code)) state.watch.delete(code); else state.watch.add(code); save("watch", [...state.watch]); renderTable(); },
  onCompany(stock) { showTab("value"); window.dispatchEvent(new CustomEvent("radar:open-value-stock", { detail: stock })); },
});
function showTab(tab, updateHash = true) {
  const active = ["value", "radar", "themes", "analyst", "charts"].includes(tab) ? tab : "value";
  for (const id of ["value", "radar", "themes", "analyst", "charts"]) { $(`${id}Panel`).hidden = active !== id; $(`${id}Tab`).setAttribute("aria-selected", String(id === active)); $(`${id}Tab`).tabIndex = id === active ? 0 : -1; }
  if (updateHash) history.replaceState(null, "", active === "value" ? "#top" : `#${active}`);
  if (active === "radar" && !state.initialized) { state.initialized = true; initialize().catch(error => message(error.message, true)); }
  if (active === "analyst") window.dispatchEvent(new Event("ff:analyst-open"));
  if (active === "themes") window.dispatchEvent(new Event("ff:themes-open"));
  if (active === "charts") window.dispatchEvent(new Event("ff:charts-open"));
}
$("valueTab").addEventListener("click", () => showTab("value"));
$("radarTab").addEventListener("click", () => showTab("radar"));
$("analystTab").addEventListener("click", () => showTab("analyst"));
$("themesTab").addEventListener("click", () => showTab("themes"));
$("chartsTab").addEventListener("click", () => showTab("charts"));
document.querySelector(".workspace-tabs").addEventListener("keydown", event => {
  if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
  event.preventDefault();
  const tabs = ["value", "radar", "themes", "analyst", "charts"], current = tabs.findIndex(id => $(`${id}Tab`).getAttribute("aria-selected") === "true");
  const next = event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : (current + (event.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length;
  showTab(tabs[next]); $(`${tabs[next]}Tab`).focus();
});
document.querySelectorAll('.topbar a[href^="#"], .footer-brand').forEach(link => link.addEventListener("click", () => showTab("value", false)));
window.addEventListener("hashchange", () => showTab(location.hash.slice(1), false));
window.addEventListener("ff:access-changed", () => { if (state.initialized) { message(""); refreshStatus(); } });
showTab(location.hash.slice(1), false);

async function defaultMapping() {
  const res = await fetch("/radar-themes.csv", { cache: "no-cache" });
  if (!res.ok) throw new Error("기본 테마 CSV를 읽을 수 없습니다.");
  return parseThemeCsv(await res.text());
}
async function initialize() {
  const saved = storage.get("mapping", null);
  try { state.mapping = saved ? parseThemeCsv(csvText(["code", "name", "theme"], saved.map(r => [r.code, r.name, r.theme]))) : await defaultMapping(); }
  catch { state.mapping = await defaultMapping(); }
  const last = storage.get("last", null);
  if (last?.version === 1 && Array.isArray(last.snapshots)) {
    state.snapshots = last.snapshots.filter(s => /^\d{6}$/.test(s.code) && s.parts && s.flow && Array.isArray(s.series) && Array.isArray(s.issues));
    state.previous = Array.isArray(last.previous) ? last.previous : [];
    state.scope = last.scope || "이 브라우저의 최근 스캔";
    if (state.snapshots.length) recompute();
  }
  updateMappingInfo(); renderTable();
  await refreshStatus();
  if (state.status?.kis) await refreshMarket();
}
async function refreshStatus() {
  try {
    state.status = await api("/status");
    const label = state.status.analysisLabel || (state.status.ai ? "연결된 OpenAI 모델 · KIS 데이터" : "기존 KIS 데이터 · 규칙 기반 분석");
    $("radarConfig").innerHTML = `<p>KIS <b class="${state.status.kis ? "r-ok" : "r-down"}">${state.status.kis ? "설정됨" : "미설정"}</b></p><p>전문가 분석 <b>${analysisReady() ? escape(label) : "KIS 연결 필요"}</b></p>${state.status.ai ? `<p>연결된 AI 모델 <b>${escape(state.status.model)}</b></p>` : ""}<p>DART <b>${state.status.dart ? "설정됨" : "미설정"}</b></p><small>전문가 분석은 기존 KIS 연결을 재사용합니다. 설정 여부는 실계정 통신 성공을 의미하지 않습니다.</small>`;
    $("radarAi").disabled = !analysisReady(); $("radarAi").textContent = analysisButtonText();
    if (!state.status.kis) message("기존 KIS_APP_KEY / KIS_APP_SECRET 설정을 확인하세요. 실제 데이터 연결 전에는 수치를 표시하지 않습니다.", true);
    $("radarAiHint").textContent = state.status.ai ? "연결된 OpenAI 모델이 기존 KIS 데이터를 역할별로 해석합니다. 실행 시 해당 API 사용료가 발생할 수 있습니다." : "기존 KIS 데이터를 수급·차트·기업 관점에서 규칙 기반으로 분석합니다. 추가 API 설정 없이 사용할 수 있으며, 생성형 AI 응답과 구분됩니다.";
  } catch (error) { state.status = null; $("radarAi").disabled = true; message(error.message, true); $("radarConfig").textContent = error.message; }
}
async function refreshMarket() {
  $("radarMarketRefresh").disabled = true;
  try {
    const result = await api("/market"); state.market = result;
    const up = result.markets.length === 2 && result.markets.every(m => m.up !== null) ? result.markets.reduce((v, m) => v + m.up, 0) : null;
    const down = result.markets.length === 2 && result.markets.every(m => m.down !== null) ? result.markets.reduce((v, m) => v + m.down, 0) : null;
    $("radarMarket").innerHTML = ["KOSPI", "KOSDAQ"].map(name => {
      const m = result.markets.find(m => m.name === name);
      return `<div class="r-card"><span>${name}</span><strong>${format(m?.index, 2)}</strong><small class="${color(m?.change)}">${signed(m?.change)}</small></div>`;
    }).join("") + `<div class="r-card"><span>상승 / 하락 종목</span><strong><em class="r-up">${format(up)}</em> / <em class="r-down">${format(down)}</em></strong><small>KIS 지수 조회 ${time(result.fetchedAt)} KST</small></div>`;
    if (result.errors.length) message(result.errors.join(" · "), true);
  } catch (error) { message(error.message, true); }
  finally { $("radarMarketRefresh").disabled = false; }
}
function updateMappingInfo() {
  const count = new Set(state.mapping.map(r => r.code)).size;
  $("radarMappingInfo").textContent = `${new Set(state.mapping.map(r => r.theme)).size}개 테마 · ${count}개 종목 · ${state.mapping.length}개 연결`;
  $("radarScopeNote").textContent = `등록 ${count}종목 · 유동성 상위 최대 30종목 · 전수검색 아님`;
  $("radarWatchCount").textContent = state.watch.size;
}

async function scan() {
  if (state.running) return;
  if (marketScreener.isRunning()) { message("전체시장 기업 선별을 마친 뒤 테마 스캔을 시작하세요."); return; }
  state.running = true; state.cancelled = false; state.errors = []; state.startedAt = new Date().toISOString();
  $("radarScan").disabled = true; $("radarScope").disabled = true; $("radarStop").hidden = false; $("radarStop").disabled = false;
  $("radarProgress").hidden = false; $("radarErrors").hidden = true; message("");
  let completed = 0, failed = 0, queue = [], started = false;
  const mode = $("radarScope").value;
  try {
    const status = await api("/status");
    if (!status.kis) throw new Error("기존 KIS_APP_KEY / KIS_APP_SECRET 설정이 필요합니다.");
    const registered = [...new Map(state.mapping.map(r => [r.code, { code: r.code, name: r.name }])).values()];
    if (mode === "themes" || mode === "combined") queue.push(...registered);
    if (mode === "watch") queue.push(...[...state.watch].map(code => registered.find(r => r.code === code) || { code, name: code }));
    if (mode === "liquid" || mode === "combined") {
      $("radarProgressText").textContent = "KIS 거래대금 상위 종목 조회 중";
      const data = await api("/universe"); queue.push(...data.stocks);
    }
    queue = [...new Map(queue.map(s => [s.code, s])).values()];
    if (!queue.length) throw new Error(mode === "watch" ? "먼저 종목의 별 버튼으로 관심 종목을 등록하세요." : "스캔할 종목이 없습니다.");
    if (queue.length > 80) throw new Error("한 번에 최대 80종목을 스캔할 수 있습니다. CSV 구성 또는 관심 종목을 줄여주세요.");
    if (state.cancelled) return;
    state.previous = state.themes; state.snapshots = []; started = true;
    state.selected = null; state.selectionSeq++; state.aiSeq++; $("radarDetail").hidden = true;
    state.scope = `${{ themes: "등록 테마", liquid: "KIS 거래대금 상위", combined: "등록 테마 + KIS 거래대금 상위", watch: "관심 종목" }[mode]} ${queue.length}종목`;
    for (const [index, stock] of queue.entries()) {
      if (state.cancelled) break;
      $("radarProgressText").textContent = `${stock.name} (${stock.code}) 조회 중 · 완료 ${completed} · 실패 ${failed} / ${queue.length}`;
      try {
        const data = await api(`/stocks/${stock.code}`);
        state.snapshots.push({ ...data.stock, name: data.stock.name === stock.code ? stock.name : data.stock.name }); completed++;
      } catch (error) { failed++; state.errors.push(`${stock.name} (${stock.code}): ${error.message}`); }
      const progress = Math.round((index + 1) / queue.length * 100);
      $("radarProgressBar").value = progress; $("radarProgressCount").textContent = `${progress}%`;
      recompute();
    }
    $("radarProgressText").textContent = `${state.cancelled ? "중지됨" : "스캔 종료"} · 완료 ${completed} · 실패 ${failed} · 미처리 ${queue.length - completed - failed} / ${queue.length}`;
    save("last", { version: 1, snapshots: state.snapshots, themes: state.themes, previous: state.previous, scope: `${state.scope} · 완료 ${completed} · 실패 ${failed}`, startedAt: state.startedAt });
    if (!completed && !state.cancelled) message("수집에 성공한 종목이 없습니다. 개인 접속키와 API 연결 상태를 확인하세요.", true);
  } catch (error) { message(error.message, true); $("radarProgressText").textContent = "스캔을 시작하지 못했습니다."; }
  finally {
    state.running = false; $("radarScan").disabled = false; $("radarScope").disabled = false; $("radarStop").hidden = true;
    $("radarErrors").hidden = !state.errors.length; $("radarErrorList").innerHTML = state.errors.map(error => `<li>${escape(error)}</li>`).join("");
    if (started) recompute();
  }
}
function recompute() {
  const result = scoreUniverse(state.snapshots, state.mapping, state.previous);
  state.stocks = result.stocks; state.themes = result.themes;
  const active = state.stocks.filter(s => !s.stale), top = state.themes.find(t => t.score !== null);
  $("radarUpdated").textContent = `${state.scope} · 분석 기준 ${date(result.asOf)} · 조회 ${time(state.snapshots.at(-1)?.fetchedAt)} KST`;
  $("radarSummary").innerHTML = [
    ["가장 강한 테마", top?.name || "데이터 부족", top ? `${format(top.score, 1)}점 · ${top.count}/${top.total}종목` : "동일 날짜의 유효 종목 필요"],
    ["동반 순매수", `${active.filter(s => s.flow.foreign5 > 0 && s.flow.institution5 > 0).length}종목`, "외국인·기관 5거래일"],
    ["거래량 급증", `${active.filter(s => s.volumeRatio >= 2).length}종목`, "직전 20일 평균 대비 2배 이상"],
    ["위험 관찰", `${active.filter(s => s.risks.length).length}종목`, "과열·추세·윗꼬리 신호"],
  ].map(([label, value, detail]) => `<div class="r-mini-card"><span>${label}</span><b>${escape(value)}</b><small>${escape(detail)}</small></div>`).join("");
  renderThemes(); renderTable();
}
function renderThemes() {
  if (!state.snapshots.length) return;
  $("radarThemes").innerHTML = state.themes.filter(t => t.count).map(t => {
    const rankDelta = t.previousRank && t.rank ? t.previousRank - t.rank : null;
    return `<button class="r-theme-card ${color(t.change)} ${state.filter === `theme:${t.name}` ? "selected" : ""}" data-theme-name="${escape(t.name)}" style="--r-weight:${Math.min(2, Math.max(1, (t.value || 0) / 5e11))}"><div><span>${t.rank ? `${t.rank}위` : "부분 분석"}</span><small>${rankDelta === null ? "이전 비교 없음" : signed(rankDelta, "위")}</small></div><h3>${escape(t.name)}</h3><strong>${signed(t.change)}</strong><div class="r-theme-footer"><span>${money(t.value)}원</span><b>${format(t.score, 1)}점</b></div><small>${escape(t.status)} · 분석 ${t.count}/${t.total}종목 · 상승 ${format(t.breadth)}%</small><small>거래대금 ${format(t.valueRatio, 2)}배 · 최대 종목 비중 ${format(t.concentration)}%</small></button>`;
  }).join("") || `<div class="r-empty"><b>스캔 종목에 등록된 테마가 없습니다.</b><p>테마 CSV에 종목을 연결하거나 등록 테마를 스캔하세요.</p></div>`;
}
function filteredStocks() {
  const q = $("radarSearch").value.trim().toLowerCase();
  const min = Number($("radarMinScore").value);
  const rows = state.stocks.filter(s => {
    if (state.view === "watchlist" && !state.watch.has(s.code)) return false;
    if (q && !`${s.name} ${s.code}`.toLowerCase().includes(q)) return false;
    if (min > 0 && (s.score === null || s.score < min)) return false;
    if (state.filter.startsWith("theme:") && !s.themes.includes(state.filter.slice(6))) return false;
    if (state.filter === "joint" && !(s.flow.foreign5 > 0 && s.flow.institution5 > 0)) return false;
    if (state.filter === "early" && s.category !== "수급 초기") return false;
    if (state.filter === "leader" && s.category !== "선도 후보") return false;
    if (state.filter === "risk" && !s.risks.length) return false;
    return true;
  });
  const sort = $("radarSort").value;
  return rows.sort((a, b) => sort === "scoreAsc" ? (a.score ?? Infinity) - (b.score ?? Infinity) : sort === "foreign5" ? (b.flow.foreign5 ?? -Infinity) - (a.flow.foreign5 ?? -Infinity) : (b[sort] ?? -Infinity) - (a[sort] ?? -Infinity));
}
function renderTable() {
  const rows = filteredStocks();
  $("radarExport").disabled = !rows.length;
  $("radarStocksTitle").textContent = state.view === "watchlist" ? "내 관심 종목" : "관찰할 종목";
  const unscanned = [...state.watch].filter(code => !state.stocks.some(s => s.code === code));
  $("radarStocksMeta").textContent = `${rows.length}종목 표시 · ${state.filter.startsWith("theme:") ? state.filter.slice(6) : "스캔된 범위"}${state.view === "watchlist" && unscanned.length ? ` · 미조회 관심 ${unscanned.length}종목: ${unscanned.join(", ")}` : ""}`;
  $("radarRows").innerHTML = rows.map(s => `<tr class="${state.selected === s.code ? "r-selected-row" : ""}"><td><button class="r-star ${state.watch.has(s.code) ? "active" : ""}" data-watch="${s.code}" aria-label="${escape(s.name)} 관심 종목 ${state.watch.has(s.code) ? "해제" : "추가"}" aria-pressed="${state.watch.has(s.code)}">${state.watch.has(s.code) ? "★" : "☆"}</button></td><td><button class="r-stock-name" data-code="${s.code}">${escape(s.name)}</button><small>${s.code} · ${escape(s.themes.join(" · ") || "미등록 테마")}</small></td><td>${s.score === null ? `<b class="r-partial">부분 ${format(s.partialScore, 1)}/${s.availablePoints}</b>` : `<b class="r-score">${format(s.score, 1)}<em>/100</em></b>`}<small>${s.stale ? "기준일 이전 · " : ""}${date(s.asOf)}</small></td><td>${format(s.close)}원</td><td class="${color(s.return1)}">${signed(s.return1)}</td><td>${money(s.value)}원</td><td>${format(s.volumeRatio, 2)}배</td><td class="${color(s.flow.foreign5)}">${signed(s.flow.foreign5, "")}</td><td class="${color(s.flow.institution5)}">${signed(s.flow.institution5, "")}</td><td><span class="r-tag ${s.risks.length >= 2 ? "r-risk-tag" : ""}">${escape(s.category)}</span></td></tr>`).join("") || `<tr><td colspan="10" class="r-table-empty">${state.view === "watchlist" ? "관심 종목을 추가하고 관심 종목 범위로 스캔하세요." : "현재 조건에 맞는 분석 결과가 없습니다."}</td></tr>`;
  $("radarWatchCount").textContent = state.watch.size;
}
function setView(view) {
  state.view = view; message("");
  for (const btn of document.querySelectorAll("[data-view]")) { btn.classList.toggle("active", btn.dataset.view === view); if (btn.dataset.view === view) btn.setAttribute("aria-current", "page"); else btn.removeAttribute("aria-current"); }
  $("radarDashboard").hidden = !["overview", "watchlist"].includes(view);
  $("radarThemesSection").hidden = !["overview", "themes"].includes(view);
  $("radarStocksSection").hidden = !["overview", "themes", "stocks", "watchlist"].includes(view);
  $("radarBacktestSection").hidden = view !== "backtest";
  $("radarSettingsSection").hidden = view !== "settings";
  $("radarScreenerSection").hidden = view !== "screener";
  $("radarDetail").hidden = ["backtest", "settings", "screener"].includes(view) || !state.selected;
  if (view === "screener") marketScreener.render();
  if (view === "watchlist") { state.filter = "all"; $("radarSearch").value = ""; $("radarScope").value = "watch"; }
  renderTable();
}

async function lookup() {
  const query = $("radarSearch").value.trim();
  if (!/^\d{6}$/.test(query)) { message("목록은 이름으로 검색할 수 있습니다. 새 종목 조회는 6자리 종목코드를 입력하세요."); return; }
  $("radarLookup").disabled = true;
  try {
    const data = await api(`/stocks/${query}`);
    state.snapshots = [...state.snapshots.filter(s => s.code !== query), data.stock];
    recompute(); await selectStock(query);
  } catch (error) { message(error.message, true); }
  finally { $("radarLookup").disabled = false; }
}
async function selectStock(code) {
  const stock = state.stocks.find(s => s.code === code);
  if (!stock) return;
  state.selected = code; state.selectionSeq++; state.aiSeq++; state.reports = [];
  $("radarDetail").hidden = false;
  $("radarDetailTitle").textContent = stock.name;
  $("radarDetailMeta").textContent = `${code} · 분석 기준 ${date(stock.asOf)} · 조회 ${time(stock.fetchedAt)} KST · ${stock.source}`;
  $("radarDetailStats").innerHTML = [["완료 일봉 종가", `${format(stock.close)}원`], ["조회 시점 현재가", `${format(stock.currentPrice)}원`], ["5거래일 등락률", signed(stock.return5)], ["RSI14", format(stock.technical.rsi, 1)], ["외국인 / 기관 20일 (주)", `${signed(stock.flow.foreign20, "")} / ${signed(stock.flow.institution20, "")}`]].map(([k, v]) => `<div><span>${k}</span><b>${v}</b></div>`).join("");
  $("radarBreakdown").innerHTML = Object.entries(stock.parts).map(([key, val]) => `<div class="r-score-part"><span>${{ flow: "수급", trading: "거래", technical: "기술", theme: "테마" }[key]}</span><b>${format(val, 1)} / ${{ flow: 30, trading: 25, technical: 25, theme: 20 }[key]}</b></div>`).join("") + `<div class="r-score-part"><span>위험감점</span><b>−${stock.penalty}</b></div><p class="r-footnote">${escape([...stock.risks, ...stock.issues, ...(stock.sourceErrors || []), ...(stock.parts.theme === null ? ["동일 기준일의 테마 비교자료 부족"] : [])].join(" · ") || "수치 기반 위험 신호 미감지 · 공시·재무 위험은 별도 확인" )}</p>`;
  $("radarBtCode").value = code; $("radarAiResult").innerHTML = ""; $("radarContextResult").innerHTML = "";
  $("radarAi").disabled = !analysisReady(); $("radarAi").textContent = analysisButtonText(); $("radarContext").disabled = false;
  renderChart(); renderFlows(stock); renderTable();
  $("radarDetail").scrollIntoView({ behavior: "smooth", block: "start" });
}
function renderChart() {
  const stock = state.stocks.find(s => s.code === state.selected); if (!stock) return;
  const bars = stock.series.slice(-100);
  const width = 920, height = 340, left = 12, right = 80, top = 18, priceBottom = 240, volumeBottom = 295;
  const low = Math.min(...bars.map(b => b.low)), high = Math.max(...bars.map(b => b.high));
  const padding = Math.max((high - low) * 0.06, high * 0.005);
  const min = low - padding, max = high + padding;
  const step = (width - left - right) / bars.length, x = i => left + step * (i + 0.5), y = v => top + (max - v) / (max - min) * (priceBottom - top);
  const maxVolume = Math.max(1, ...bars.map(b => b.volume));
  const grid = Array.from({ length: 5 }, (_, i) => { const v = min + (max - min) * i / 4; return `<line class="r-gridline" x1="${left}" x2="${width - right}" y1="${y(v)}" y2="${y(v)}"/><text class="r-axis" x="${width - right + 8}" y="${y(v) + 4}">${format(v)}</text>`; }).join("");
  const candles = bars.map((b, i) => `<g class="${b.close >= b.open ? "r-candle-up" : "r-candle-down"}"><title>${date(b.date)} · 시 ${format(b.open)} · 고 ${format(b.high)} · 저 ${format(b.low)} · 종 ${format(b.close)} · 거래량 ${format(b.volume)}</title><line x1="${x(i)}" x2="${x(i)}" y1="${y(b.high)}" y2="${y(b.low)}"/><rect x="${x(i) - step * 0.3}" y="${Math.min(y(b.open), y(b.close))}" width="${step * 0.6}" height="${Math.max(1, Math.abs(y(b.open) - y(b.close)))}"/><rect class="r-volume-bar" x="${x(i) - step * 0.3}" y="${volumeBottom - b.volume / maxVolume * 42}" width="${step * 0.6}" height="${b.volume / maxVolume * 42}"/></g>`).join("");
  const ma = $("radarShowMa").checked ? [20, 60].map(n => `<polyline class="r-ma${n}" points="${bars.map((b, i) => b[`ma${n}`] === null ? "" : `${x(i)},${y(b[`ma${n}`])}`).filter(Boolean).join(" ")}"/>`).join("") : "";
  $("radarChart").innerHTML = `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="${escape(stock.name)} 최근 ${bars.length}개 일봉 캔들 및 거래량"><title>캔들 위에 마우스를 올리면 가격과 날짜를 확인할 수 있습니다.</title>${grid}${candles}${ma}<text class="r-axis" x="12" y="326">${date(bars[0].date)}</text><text class="r-axis" x="${width - right}" y="326" text-anchor="end">${date(bars.at(-1).date)}</text><text class="r-axis" x="${width - right + 8}" y="278">거래량</text></svg>`;
}
function renderFlows(stock) {
  const rows = stock.flow.rows, max = Math.max(1, ...rows.flatMap(r => [Math.abs(r.foreign || 0), Math.abs(r.institution || 0)]));
  $("radarFlowChart").innerHTML = `<div class="r-flow-legend"><span>외국인</span><span>기관</span></div><svg viewBox="0 0 400 135" role="img" aria-label="최근 20거래일 외국인 기관 순매수 수량"><line class="r-gridline" x1="0" x2="400" y1="60" y2="60"/>${rows.map((r, i) => ["foreign", "institution"].map((key, j) => {
    const value = r[key]; if (value === null) return "";
    const h = Math.abs(value) / max * 45;
    return `<rect class="r-flow-${key}" x="${8 + i * 19 + j * 7}" y="${value > 0 ? 60 - h : 60}" width="6" height="${h}"><title>${date(r.date)} ${{ foreign: "외국인", institution: "기관" }[key]} ${signed(value, "주")}</title></rect>`;
  }).join("")).join("")}<text class="r-axis" x="8" y="130">${date(rows[0]?.date)}</text><text class="r-axis" x="390" y="130" text-anchor="end">${date(rows.at(-1)?.date)}</text></svg>`;
}

async function loadContext() {
  const code = state.selected, seq = state.selectionSeq;
  $("radarContext").disabled = true; $("radarContextResult").textContent = "실적·위험 뉴스·공시 조회 중…";
  try {
    const data = await api(`/context?code=${code}`); if (seq !== state.selectionSeq) return;
    const link = value => { try { const u = new URL(value); return u.protocol === "https:" ? escape(u.href) : "#"; } catch { return "#"; } };
    $("radarContextResult").innerHTML = `<div class="r-context-grid"><div class="r-card"><h3>연간 실적 · ${data.financialSource === "NAVER" ? "NAVER 확정 실적" : "KIS 원자료"}</h3><p class="r-footnote">${data.financialSource === "NAVER" ? "금액 단위: 억원." : "금액은 KIS 제공 단위 그대로입니다."} 연결/별도 및 회계기간을 확인하세요.</p>${data.financials.map(row => `<p>${escape(row.period)} · 매출 ${escape(row.revenue ?? "—")} · 영업이익 ${escape(row.operatingIncome ?? "—")} · 순이익 ${escape(row.netIncome ?? "—")}</p>`).join("") || "조회자료 없음"}</div><div class="r-card"><h3>위험 키워드 공시 · 최근 1년</h3>${(data.disclosures?.items || []).map(item => `<p><a href="https://dart.fss.or.kr/dsaf001/main.do?rcpNo=${/^\d+$/.test(item.receiptNo) ? item.receiptNo : ""}" target="_blank" rel="noopener">${escape(item.title)}</a> <small>${date(item.date)}</small></p>`).join("") || escape(data.disclosures?.message || "미확인")}</div><div class="r-card"><h3>위험 키워드 뉴스 · RSS</h3>${(data.news?.headlines || []).map(item => `<p><a href="${link(item.link)}" target="_blank" rel="noopener noreferrer">${escape(item.title)}</a><small>${time(item.pubDate)}</small></p>`).join("") || "조회된 위험 제목 없음"}<p class="r-footnote">Google News RSS 제목 기반 보조자료 · 일반 뉴스 전체나 원문 분석이 아닙니다.</p></div></div><p class="r-footnote">${escape(data.missing.join(" · "))}</p>`;
  } catch (error) { if (seq === state.selectionSeq) $("radarContextResult").textContent = error.message; }
  finally { if (seq === state.selectionSeq) $("radarContext").disabled = false; }
}
async function runAi() {
  const code = state.selected, seq = ++state.aiSeq;
  if (!code) return;
  $("radarAi").disabled = true; state.reports = [];
  $("radarAiResult").innerHTML = ["flow", "technical", "business"].map((role, i) => `<article class="r-card r-ai-card" id="radarAi-${role}"><span class="r-kicker">${["FLOW ANALYST", "CHART ANALYST", "BUSINESS ANALYST"][i]}</span><h3>${["수급 분석가", "차트 분석가", "기업·뉴스 분석가"][i]}</h3><p>분석 대기</p></article>`).join("");
  for (const role of ["flow", "technical", "business"]) {
    if (seq !== state.aiSeq) break;
    $("radarAi").textContent = `${{ flow: "수급", technical: "차트", business: "기업·뉴스" }[role]} 분석 중…`;
    try {
      const { analysis } = await api("/ai", { code, role });
      if (seq !== state.aiSeq) break;
      state.reports.push(analysis);
      const facts = new Map(analysis.facts.map(f => [f.id, f]));
      const notes = list => list.map(note => `<li>${escape(note.text)}<small>${note.evidenceIds.map(id => { const fact = facts.get(id); return fact ? `${escape(fact.label)}: ${escape(typeof fact.value === "object" ? JSON.stringify(fact.value) : fact.value)}${escape(fact.unit || "")}` : "근거 없음"; }).join(" · ")}</small></li>`).join("");
      const method = analysis.method === "rules" ? "KIS 데이터 · 규칙 기반 분석" : `${escape(analysis.model)} · 생성형 AI`;
      const usage = analysis.usage ? ` · 입력 ${format(analysis.usage.input_tokens)} / 출력 ${format(analysis.usage.output_tokens)} 토큰` : "";
      $(`radarAi-${role}`).innerHTML = `<h3>${escape(analysis.title)}</h3><span class="r-tag">${escape(analysis.report.stance)}</span><h4>관찰 근거</h4><ul>${notes(analysis.report.observations)}</ul><h4>위험</h4><ul>${notes(analysis.report.risks)}</ul><h4>추가 확인</h4><ul>${analysis.report.checks.map(c => `<li>${escape(c)}</li>`).join("")}</ul><p class="r-footnote">${method} · 기준 ${date(analysis.asOf)}${usage}<br>${escape(analysis.missing.join(" · "))}</p>`;
    } catch (error) { if (seq === state.aiSeq) $(`radarAi-${role}`).innerHTML += `<p class="r-down">${escape(error.message)}</p>`; }
    if (role !== "business" && state.status?.ai && seq === state.aiSeq) await new Promise(resolve => setTimeout(resolve, 2000));
  }
  if (seq === state.aiSeq) {
    $("radarAi").disabled = !analysisReady(); $("radarAi").textContent = analysisButtonText();
    if (state.reports.length) $("radarAiResult").insertAdjacentHTML("beforeend", `<div class="r-ai-summary"><b>관점별 결과</b><p>${state.reports.map(r => `${escape(r.title)}: ${escape(r.report.stance)}`).join(" · ")}</p><small>역할별로 같은 원자료를 해석한 결과입니다. 서로 다른 관점의 불일치는 추가 확인 대상으로 남깁니다.</small></div>`);
  }
}

function download(name, text) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a"); a.href = url; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}
async function runBacktest(event) {
  event.preventDefault(); $("radarBtRun").disabled = true; $("radarBacktestResult").textContent = "실제 KIS 일봉으로 검증 중…";
  try {
    const data = await api("/backtest", { code: $("radarBtCode").value.trim(), start: $("radarBtStart").value.replaceAll("-", ""), end: $("radarBtEnd").value.replaceAll("-", ""), initial: Number($("radarBtInitial").value), cost: Number($("radarBtCost").value) / 100, maxHold: Number($("radarBtHold").value), minVolumeRatio: Number($("radarBtVolume").value) });
    const r = data.result; state.backtest = r;
    const min = Math.min(r.initial, ...r.equity.flatMap(e => [e.value, e.buyHold])), max = Math.max(r.initial, ...r.equity.flatMap(e => [e.value, e.buyHold]));
    const points = key => r.equity.map((e, i) => `${20 + i / Math.max(1, r.equity.length - 1) * 780},${220 - (e[key] - min) / Math.max(1, max - min) * 180}`).join(" ");
    $("radarBacktestResult").innerHTML = `<div class="r-summary-grid">${[["최종 자산", `${format(r.final)}원`], ["전략 수익률", signed(r.returnPct)], ["매수 후 보유", signed(r.buyHoldPct)], ["최대 낙폭", signed(r.mdd)]].map(([k, v]) => `<div class="r-mini-card"><span>${k}</span><b>${v}</b></div>`).join("")}</div><div class="r-chart"><svg viewBox="0 0 900 260" role="img" aria-label="전략과 매수 후 보유 자산 추이"><polyline class="r-ma20" points="${points("value")}"/><polyline class="r-ma60" points="${points("buyHold")}"/><text class="r-axis" x="20" y="248">${date(r.start)}</text><text class="r-axis" x="800" y="248" text-anchor="end">${date(r.end)}</text><text class="r-axis" x="810" y="45">${money(max)}원</text><text class="r-axis" x="810" y="220">${money(min)}원</text></svg></div><p>전략(민트) · 매수 후 보유(보라) · 거래 ${r.trades.length}회 · 승률 ${format(r.winRate, 1)}%${r.unliquidated ? " · 거래량 부족으로 미청산 포지션 있음" : ""}</p><details><summary>체결 기록</summary><div class="r-table-wrap"><table class="r-table"><thead><tr><th>진입일</th><th>청산일</th><th>진입가</th><th>청산가</th><th>비용 후 수익률</th><th>사유</th></tr></thead><tbody>${r.trades.map(t => `<tr><td>${date(t.entryDate)}</td><td>${date(t.exitDate)}</td><td>${format(t.entry)}</td><td>${format(t.exit)}</td><td class="${color(t.returnPct)}">${signed(t.returnPct)}</td><td>${escape(t.reason)}</td></tr>`).join("") || '<tr><td colspan="6">체결 조건을 만족한 거래가 없습니다.</td></tr>'}</tbody></table></div></details><p class="r-footnote">${escape(r.assumptions)} · ${escape(data.source)}</p>`;
  } catch (error) { $("radarBacktestResult").textContent = error.message; }
  finally { $("radarBtRun").disabled = false; }
}

$("radarScan").addEventListener("click", scan);
$("radarOpenScreener").addEventListener("click", () => setView("screener"));
$("radarStop").addEventListener("click", () => { state.cancelled = true; $("radarStop").disabled = true; $("radarProgressText").textContent = "현재 종목 조회가 끝나면 중지합니다."; });
$("radarMarketRefresh").addEventListener("click", refreshMarket);
$("radarStatusRefresh").addEventListener("click", refreshStatus);
$("radarSearch").addEventListener("input", renderTable);
$("radarSearch").addEventListener("keydown", e => { if (e.key === "Enter") lookup(); });
$("radarLookup").addEventListener("click", lookup);
for (const id of ["radarMinScore", "radarSort"]) $(id).addEventListener("change", renderTable);
document.querySelector(".r-sidebar").addEventListener("click", event => { const btn = event.target.closest("[data-view]"); if (btn) setView(btn.dataset.view); });
$("radarFilters").addEventListener("click", event => {
  const btn = event.target.closest("[data-filter]"); if (!btn) return;
  state.filter = btn.dataset.filter; $("radarClearTheme").hidden = true;
  $("radarFilters").querySelectorAll("button").forEach(b => b.classList.toggle("active", b === btn)); renderThemes(); renderTable();
});
$("radarThemes").addEventListener("click", event => {
  const btn = event.target.closest("[data-theme-name]"); if (!btn) return;
  state.filter = `theme:${btn.dataset.themeName}`; $("radarClearTheme").hidden = false; $("radarSearch").value = "";
  $("radarFilters").querySelectorAll("button").forEach(b => b.classList.remove("active")); renderThemes(); renderTable();
});
$("radarClearTheme").addEventListener("click", () => { state.filter = "all"; $("radarClearTheme").hidden = true; $("radarFilters").querySelector('[data-filter="all"]').click(); });
$("radarRows").addEventListener("click", event => {
  const star = event.target.closest("[data-watch]");
  if (star) { const code = star.dataset.watch; if (state.watch.has(code)) state.watch.delete(code); else state.watch.add(code); save("watch", [...state.watch]); renderTable(); return; }
  const stock = event.target.closest("[data-code]"); if (stock) selectStock(stock.dataset.code);
});
$("radarShowMa").addEventListener("change", renderChart);
$("radarCloseDetail").addEventListener("click", () => { state.selected = null; state.selectionSeq++; state.aiSeq++; $("radarDetail").hidden = true; });
$("radarOpenValue").addEventListener("click", () => { const stock = state.stocks.find(s => s.code === state.selected); if (stock) { showTab("value"); window.dispatchEvent(new CustomEvent("radar:open-value-stock", { detail: { code: stock.code, name: stock.name } })); } });
$("radarContext").addEventListener("click", loadContext);
$("radarAi").addEventListener("click", runAi);
$("radarBacktestForm").addEventListener("submit", runBacktest);
$("radarExport").addEventListener("click", () => download("stock-radar.csv", csvText(["종목코드", "종목명", "테마", "기준일", "종합점수", "부분점수", "가용만점", "종가", "등락률", "실제거래대금_원", "거래량배수", "외국인5일_주", "기관5일_주", "분류", "위험"], filteredStocks().map(s => [s.code, s.name, s.themes.join(" / "), s.asOf, s.score, s.partialScore, s.availablePoints, s.close, s.return1, s.value, s.volumeRatio, s.flow.foreign5, s.flow.institution5, s.category, s.risks.join(" / ")]))));
$("radarMappingExport").addEventListener("click", () => download("radar-themes.csv", csvText(["code", "name", "theme"], state.mapping.map(r => [r.code, r.name, r.theme]))));
$("radarImport").addEventListener("change", async event => {
  const file = event.target.files[0]; if (!file) return;
  try { if (state.running) throw new Error("스캔을 마친 뒤 테마 구성을 변경하세요."); if (file.size > 300000) throw new Error("CSV는 300KB 이하로 등록하세요."); state.mapping = parseThemeCsv(await file.text()); save("mapping", state.mapping); updateMappingInfo(); recompute(); message("테마 구성을 적용했습니다. 사업 연관성과 종목코드를 확인하세요."); }
  catch (error) { message(error.message, true); } finally { event.target.value = ""; }
});
$("radarMappingReset").addEventListener("click", async () => {
  try { if (state.running) throw new Error("스캔을 마친 뒤 기본 구성을 복원하세요."); state.mapping = await defaultMapping(); save("mapping", state.mapping); updateMappingInfo(); recompute(); message("첨부 파일 기준 기본 테마 구성을 복원했습니다."); }
  catch (error) { message(error.message, true); }
});
const savedTheme = storage.get("theme", "dark");
function applyTheme(value) { $("radarApp").dataset.theme = value; $("radarThemeToggle").textContent = value === "dark" ? "라이트 모드" : "다크 모드"; $("radarThemeToggle").setAttribute("aria-label", `${value === "dark" ? "라이트" : "다크"} 모드로 변경`); }
applyTheme(savedTheme === "light" ? "light" : "dark");
$("radarThemeToggle").addEventListener("click", () => { const value = $("radarApp").dataset.theme === "dark" ? "light" : "dark"; applyTheme(value); save("theme", value); });
$("radarMonitorToggle").addEventListener("click", () => {
  if (state.monitor) { clearInterval(state.monitor); state.monitor = null; $("radarMonitorToggle").textContent = "자동 재스캔 시작"; $("radarMonitorInterval").disabled = false; $("radarMonitorStatus").textContent = "중지됨 · 서버 예약 작업과 텔레그램 발송은 연결하지 않았습니다."; return; }
  const interval = Number($("radarMonitorInterval").value);
  $("radarMonitorInterval").disabled = true; $("radarMonitorToggle").textContent = "자동 재스캔 중지";
  $("radarMonitorStatus").textContent = `${interval}분 간격 · 이 페이지가 열려 있고 평일 09:05~15:40 KST인 경우 실행 · 절전/비활성 탭에서는 지연될 수 있음`;
  state.monitor = setInterval(() => {
    const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Seoul", weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date()).map(p => [p.type, p.value]));
    const minutes = Number(parts.hour) * 60 + Number(parts.minute);
    if (!["Sat", "Sun"].includes(parts.weekday) && minutes >= 545 && minutes <= 940 && !state.running) scan();
  }, interval * 60000);
});
