import { buildThemeView, filterThemeView, filterThemeStocks, mergeThemeRecords, stockKey, naverStockUrl, marketClock, themeMembershipIndex, relatedThemes, themeStockRow } from "./theme-engine.js";
import { csvText } from "./radar-engine.js";

const root = document.getElementById("themesPanel"), $ = id => root.querySelector(`#${id}`);
const escape = value => String(value ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const pct = n => Number.isFinite(n) ? `${n > 0 ? "+" : ""}${n.toFixed(2)}%` : "미확인";
const number = (n, m) => Number.isFinite(n) ? `${m === "US" ? "$" : ""}${n.toLocaleString("ko-KR", { minimumFractionDigits: m === "US" ? 2 : 0, maximumFractionDigits: m === "US" ? 2 : 0 })}${m === "KR" ? "원" : ""}` : "—";
const date = n => n ? n.slice(0, 10).replaceAll("-", ".") : "미확인";
const tone = n => !Number.isFinite(n) ? "unknown" : n > 0 ? "up" : n < 0 ? "down" : "flat";
const link = s => naverStockUrl(s) ? `<a href="${escape(naverStockUrl(s))}" target="_blank" rel="noopener noreferrer">${escape(s.name)}<span aria-hidden="true"> ↗</span></a>` : `<span>${escape(s.name)} <small>네이버 연결 미지원</small></span>`;
const summaryStats = s => `<div class="t-summary-stats"><p>단순평균 <b class="t-${tone(s.mean)}">${pct(s.mean)}</b></p><p>상승 ${s.rising} · 하락 ${s.falling} · 보합 ${s.unchanged}</p>${s.count && ((s.mean > 0 && s.falling > s.count / 2) || (s.mean < 0 && s.rising > s.count / 2)) ? `<p class="t-distribution-note">평균은 ${s.mean > 0 ? "상승 · 확인 종목 과반 하락" : "하락 · 확인 종목 과반 상승"}</p>` : ""}</div>`;
const constituentPreview = row => `<div class="t-constituent">${link(row)}<span><b class="t-${tone(row.close?.changePct)}">${pct(row.close?.changePct)}</b>${row.stale && row.close ? " <small>이전 확인</small>" : ""}</span></div>`;
const PAGE_SIZE = 24, MEMBER_PAGE_SIZE = 40;
const state = { catalog: null, records: {}, mode: "US", directoryView: "themes", selected: null, memberSearch: "", loaded: false, running: false, stopped: false, refreshAt: 0, generatedAt: null, lastCheckedAt: 0, checkError: false, page: 1, memberPages: { US: 1, KR: 1 }, memberships: new Map(), view: null };
let loading, checking, searchTimer;
const updatedTime = value => Number.isFinite(Date.parse(value)) ? new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(value)) + " KST" : "미확인";

root.innerHTML = `<div class="radar-app theme-app" id="themeApp" data-theme="dark">
  <header class="r-header"><div class="r-brand"><svg viewBox="0 0 48 48" fill="none" aria-hidden="true"><circle cx="12" cy="24" r="8"/><circle cx="36" cy="12" r="6"/><circle cx="36" cy="36" r="6"/><path d="m19 20 12-6M19 28l12 6"/></svg><div><span class="r-kicker">GLOBAL THEME BRIDGE</span><h1>테마주 분석</h1><p>전체 테마를 탐색하고, 겹치는 종목과 미국 마감 흐름을 확인합니다.</p></div></div><div class="r-header-tools"><button id="themeModeToggle" class="r-icon-button">라이트 모드</button><button id="themeReload" class="r-button">최신 자료 확인</button><button id="themeRefresh" class="r-button r-button-primary" title="테마를 선택하면 해당 종목의 시세를 갱신합니다." disabled>선택 테마 시세 갱신</button><button id="themeStop" class="r-button" hidden>중지</button></div></header>
  <div class="r-content t-content">
    <div class="t-intro"><div><span class="t-eyebrow">전체 테마 사전 · 종목 중복 지도</span><h2>한국·미국 테마주,<br>전체 구성 한눈에.</h2><p>테마·섹터·산업의 모든 종목과 미국 마감 흐름을 확인합니다.</p></div><div class="t-session"><span>미국 정규장 마감 기준</span><strong id="themeUsDate">확인 중</strong><small id="themeSessionNote">장중·시간외 가격과 완료 종가를 구분합니다.</small></div></div>
    <div class="t-sync"><div><span>전체 시세 자료 갱신 · 한국시간</span><strong id="themeUpdatedAt">확인 중</strong><small id="themeLastChecked" role="status" aria-live="polite"></small></div><p>미국 장 마감 후 전체 종가를 자동 수집합니다. 휴장일에는 마지막 거래일을 유지합니다.<br>이 화면은 5분마다 새 자료를 확인하며, 새 자료가 있으면 자동으로 반영합니다.</p></div>
    <div id="themeMessage" class="r-notice" role="status" aria-live="polite">전체 테마와 시세 자료를 불러옵니다.</div>
    <div id="themeProgress" class="r-progress" hidden><div><b id="themeProgressText">시세 확인 준비</b><span id="themeProgressPct">0%</span></div><progress id="themeProgressBar" max="100" value="0" aria-label="테마 시세 확인 진행률"></progress></div>
    <div id="themeStats" class="t-stats"></div>
    <div class="t-view-nav" role="group" aria-label="테마 보기"><button data-theme-view="US" aria-pressed="true">미국 전체 테마·종목</button><button data-theme-view="KR" aria-pressed="false">한국 전체 테마·종목</button><button data-theme-view="bridge" aria-pressed="false">미국 → 한국 연결</button><button data-theme-view="overlap" aria-pressed="false">겹치는 종목</button></div>
    <section id="themeSignalsSection" class="t-section"><div class="r-section-head"><div><span class="r-kicker">OVERNIGHT SIGNALS</span><h2>미국에서 상승이 확산된 분야, 한국의 관련 기업</h2><p>동일 거래일의 단순평균·중앙값이 모두 양수이고 확인 종목의 과반이 상승한 분야입니다. 한국 연결은 별도 산업 분류입니다.</p></div></div><div id="themeSignals" class="t-signals"></div></section>
    <section class="t-section"><div class="r-section-head"><div><span class="r-kicker">COMPLETE THEME DIRECTORY</span><h2 id="themeDirectoryTitle">전체 테마 사전</h2><p id="themeDirectoryMeta"></p></div><button id="themeExport" class="r-button r-button-quiet" disabled>전체 검색 결과 CSV</button></div>
      <div id="themeCountryOptions" class="t-country-options"><div class="t-directory-switch" role="group" aria-label="목록 표시"><button data-directory-view="themes" aria-pressed="true">테마·섹터·산업 전체</button><button data-directory-view="stocks" aria-pressed="false">전체 종목 · 중복 제거</button></div><label>분류 <select id="themeKind"><option value="">전체 분류</option><option>테마</option><option>섹터</option><option>산업</option></select></label></div>
      <div id="themeSectorShortcuts" class="t-sector-shortcuts" aria-label="미국 전체 섹터 바로가기"></div>
      <div class="t-filters"><label class="r-field">테마 · 종목 검색<input id="themeSearch" type="search" placeholder="예: 에너지, XOM, 2차전지, 삼성SDI" autocomplete="off"></label><label class="r-field">분야<select id="themeSector"><option value="">전체 분야</option></select></label><label class="r-field">정렬<select id="themeSort"><option value="rise">중앙값 높은 순</option><option value="fall">중앙값 낮은 순</option><option value="meanRise">단순평균 높은 순</option><option value="meanFall">단순평균 낮은 순</option><option value="name">이름 순</option><option value="members">구성 종목·소속 많은 순</option></select></label></div>
      <p id="themeMetricNote" class="t-metric-note">큰 숫자는 확인 종목 등락률의 중앙값입니다. 단순평균·상승/하락 종목 수와 개별 등락을 함께 비교하세요.</p>
      <div id="themeOverlapOptions" class="t-overlap-options" hidden><label>시장 <select id="themeOverlapMarket"><option value="KR">한국</option><option value="US">미국</option></select></label><label><input id="themeIncludeBroad" type="checkbox"> 미국 섹터·산업 분류도 포함</label><span>종목당 한 번만 표시하고 소속 테마를 묶습니다.</span></div>
      <div id="themeDirectory" class="t-directory"></div><nav id="themePagination" class="t-pagination" aria-label="테마 목록 페이지"></nav>
    </section>
    <section id="themeDetail" class="t-section t-detail" aria-label="선택 테마 구성 종목" hidden></section>
    <section class="t-section"><div class="r-section-head"><div><span class="r-kicker">WEB RESEARCH</span><h2>웹 검색으로 확인한 보완 자료</h2><p id="themeResearchMeta"></p></div></div><div id="themeResearch" class="t-research"></div></section>
    <details class="r-errors t-method"><summary>전체 목록 출처 · 집계 기준</summary><p id="themeSources"></p><p>같은 이름의 미국 ‘테마’와 ‘산업’은 별도 원문 분류로 유지합니다. 같은 테마 안의 중복 종목은 제거하고, 여러 테마에 속한 관계는 보존합니다. ‘겹치는 종목’에서는 섹터·산업을 기본 제외합니다. 유사도는 공통 종목 수 ÷ 두 목록의 합집합 종목 수입니다.</p><p>테마 카드의 큰 숫자와 기본 정렬은 같은 완료 거래일에 확인된 종목 등락률의 중앙값입니다. 중앙값은 등락률을 정렬한 가운데 값이며 짝수 종목이면 가운데 두 값의 평균입니다. 단순평균은 모든 확인 등락률의 합 ÷ 확인 종목 수로, 소수 종목 급등락의 영향을 크게 받을 수 있습니다. 두 지표와 상승·하락·보합 수를 함께 표시합니다. 구성 종목 미리보기는 원문 순서이며 각 종목의 개별 등락을 표시합니다.</p><p>전체 구성의 60% 이상이면서 최소 2종목이 확인돼야 순위와 관찰 신호에 사용합니다. 미국→한국 관찰 분야는 단순평균·중앙값이 모두 양수이고 확인 종목 과반이 상승해야 합니다. 1종목 테마도 목록과 가격은 표시합니다. 5일 등락은 5거래일 전 종가가 확인된 경우만 표시합니다.</p><p>미국은 뉴욕시간 16:10 이후 정규장 일별 종가를 사용하고 시간외 가격은 제외합니다. 한국은 15:40 이후 완료 종가를 반영하고 장중 가격은 별도로 표시합니다. 휴장일은 제공처 실제 거래일을 사용합니다. 가격 확인이 36시간 넘게 지연되거나 거래일이 7일 넘게 지난 자료는 관찰 신호에서 제외합니다. 미지원·연결 실패 종목도 전체 구성에서 삭제하지 않습니다.</p><p>미국→한국 연결은 공통 산업 분야를 비교하기 위한 분류입니다. 개별 공급 관계, 주가 동행, 향후 수익을 의미하지 않습니다.</p><div class="t-source-links"><a href="https://www.judal.co.kr/?view=themeList" target="_blank" rel="noopener noreferrer">주달 한국 전체 테마 ↗</a><a href="https://www.judal.co.kr/usTheme" target="_blank" rel="noopener noreferrer">주달 미국 전체 테마 ↗</a><a href="https://m.stock.naver.com/" target="_blank" rel="noopener noreferrer">가격 · 네이버페이 증권 ↗</a></div></details>
  </div></div>`;

function message(text, error = false) { $("themeMessage").textContent = text; $("themeMessage").classList.toggle("r-message-error", error); }
async function api(path, payload) {
  const key = document.getElementById("accessKey")?.value.trim() || sessionStorage.getItem("ff_access_key") || "";
  const response = await fetch(path, { method: payload ? "POST" : "GET", headers: { ...(key ? { "x-app-key": key } : {}), ...(payload ? { "content-type": "application/json" } : {}) }, ...(payload ? { body: JSON.stringify(payload) } : {}), cache: "no-store", signal: AbortSignal.timeout(55000) });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data?.ok) { if (response.status === 401) window.dispatchEvent(new Event("ff:access-required")); throw Object.assign(new Error(data?.error || `테마 연결 실패 (HTTP ${response.status})`), { status: response.status }); }
  return data;
}
function persist() { try { localStorage.setItem("ff_theme_quotes_v2", JSON.stringify({ records: Object.fromEntries(Object.entries(state.records).sort((a, b) => Date.parse(b[1].fetchedAt) - Date.parse(a[1].fetchedAt)).slice(0, 1200)) })); } catch { /* Optional cache. */ } }
const currentView = () => state.view ||= buildThemeView(state.catalog, state.records);
const market = () => ["KR", "US"].includes(state.mode) ? state.mode : state.mode === "overlap" ? $("themeOverlapMarket").value : "US";
const filters = () => ({ search: $("themeSearch").value, sector: $("themeSector").value, sort: $("themeSort").value, market: market() });
function foundThemes() {
  const candidates = currentView().themes.filter(t => state.mode === "bridge" ? !t.source : t.source?.market === state.mode && (!$("themeKind").value || t.kind === $("themeKind").value)), found = filterThemeView(candidates, filters());
  return $("themeSort").value === "members" ? found.sort((a, b) => b[market()].total - a[market()].total || a.name.localeCompare(b.name, "ko")) : found;
}
const stockDirectory = () => ["US", "KR"].includes(state.mode) && state.directoryView === "stocks";
const allStocks = () => filterThemeStocks(state.memberships, state.records, currentView().sessions[market()], { ...filters(), kind: $("themeKind").value });
function foundStocks() {
  const term = $("themeSearch").value.trim().toLowerCase(), sector = $("themeSector").value;
  return [...state.memberships.values()].filter(e => e.stock.market === market()).map(e => ({ ...e, themes: e.themes.filter(t => $("themeIncludeBroad").checked || t.kind === "테마") })).filter(e => e.themes.length > 1 && (!sector || e.themes.some(t => t.sector === sector)) && (!term || [e.stock.name, e.stock.ticker, ...e.themes.map(t => t.name)].join(" ").toLowerCase().includes(term))).sort((a, b) => b.themes.length - a.themes.length || a.stock.name.localeCompare(b.stock.name, "ko"));
}
const themeButton = t => `<button class="t-membership-chip" data-theme-select="${escape(t.id)}">${escape(t.name)}${t.kind && t.kind !== "테마" ? ` <small>${escape(t.kind)}</small>` : ""}</button>`;
function memberships(stock) {
  const themes = state.memberships.get(stockKey(stock))?.themes || [];
  return themes.length ? `<details class="t-memberships"><summary>소속 ${themes.length}개 · 겹침 보기</summary><div>${themes.map(themeButton).join("")}</div></details>` : "";
}
function pager(total, current, scope, size = PAGE_SIZE) {
  const pages = Math.ceil(total / size);
  return pages > 1 ? `<button data-page-scope="${scope}" data-page="${current - 1}" ${current <= 1 ? "disabled" : ""}>이전</button><span>${current} / ${pages} 페이지 · 전체 ${total.toLocaleString("ko-KR")}개 중 ${((current - 1) * size + 1).toLocaleString("ko-KR")}–${Math.min(current * size, total).toLocaleString("ko-KR")} 표시</span><button data-page-scope="${scope}" data-page="${current + 1}" ${current >= pages ? "disabled" : ""}>다음</button>${pages > 2 ? `<button data-page-scope="${scope}" data-page="${pages}" ${current >= pages ? "disabled" : ""}>마지막</button>` : ""}` : `<span>${total.toLocaleString("ko-KR")}개 전체 표시</span>`;
}
function quoteTable(rows, country) {
  const now = Date.now(), clock = marketClock("KR", now);
  return `<div class="r-table-wrap"><table class="r-table t-stock-table"><thead><tr><th>종목 / 소속 테마</th><th>${country === "US" ? "종가 (USD)" : "확인 가격 (원)"}</th><th>1일 등락</th><th>5일 등락</th></tr></thead><tbody>${rows.map(row => {
    const intraday = country === "KR" && row.record?.latest?.intraday && row.record.latest.date === clock.date && now - Date.parse(row.record.fetchedAt) < 7200000;
    const quote = intraday ? row.record.latest : row.close, prior = row.record?.history?.[0];
    return `<tr><td>${link(row)}<small>${escape(row.ticker)}${row.role ? ` · ${escape(row.role)}` : ""}</small>${memberships(row)}</td><td><b>${number(quote?.close ?? prior?.close, country)}</b><small>${intraday ? `장중 · ${date(quote.date)}` : quote ? `${date(quote.date)} 종가` : prior ? `이전 확인 · ${date(prior.date)}` : "시세 미확인"}${row.stale && quote ? " · 최신 확인 필요" : ""}</small></td><td class="t-${tone(quote?.changePct)}">${pct(quote?.changePct)}</td><td class="t-${tone(row.weekChange)}">${pct(row.weekChange)}</td></tr>`;
  }).join("") || '<tr><td colspan="4">일치하는 종목이 없습니다.</td></tr>'}</tbody></table></div>`;
}
function stockTable(theme, country) {
  const summary = theme[country], term = state.memberSearch.trim().toLowerCase(), rows = summary.rows.filter(r => !term || `${r.name} ${r.ticker}`.toLowerCase().includes(term)), total = rows.length;
  const page = state.memberPages[country] = Math.max(1, Math.min(state.memberPages[country], Math.ceil(total / MEMBER_PAGE_SIZE) || 1));
  const pagination = pager(total, page, country, MEMBER_PAGE_SIZE);
  return `<section class="t-stock-panel"><div class="t-stock-panel-head"><h4>${country === "US" ? "미국 · 정규장 종가" : "한국 · 구성 종목"} · 전체 ${summary.total.toLocaleString("ko-KR")}종목</h4><span>${date(summary.date)} · ${summary.count}/${summary.total} 시세 확인${term ? ` · 검색 ${total}종목` : ""}</span></div><nav class="t-pagination" aria-label="${country} 구성 종목 페이지 상단">${pagination}</nav>${quoteTable(rows.slice((page - 1) * MEMBER_PAGE_SIZE, page * MEMBER_PAGE_SIZE), country)}<nav class="t-pagination" aria-label="${country} 구성 종목 페이지">${pagination}</nav></section>`;
}
function renderDetail() {
  $("themeDetail").hidden = state.mode === "overlap" || !state.selected; if ($("themeDetail").hidden) return;
  const selected = currentView().themes.find(t => t.id === state.selected);
  if (!selected) { $("themeDetail").innerHTML = '<div class="r-empty">일치하는 테마가 없습니다.</div>'; return; }
  const country = market(), countries = state.mode === "bridge" ? ["US", "KR"] : [country], source = selected.source;
  const related = countries.flatMap(m => relatedThemes(selected, state.catalog, m).slice(0, 4));
  $("themeDetail").innerHTML = `<div class="t-detail-heading"><div><span class="r-kicker">${escape(selected.sector)} · ${source ? `주달 ${escape(selected.kind)} 전체 구성` : "산업 연결 지도"}</span><h2 tabindex="-1">${escape(selected.name)}</h2><p>${escape(selected.connection)}</p>${source ? `<a class="t-origin" href="${escape(source.url)}" target="_blank" rel="noopener noreferrer">원문 전체 구성 ↗</a><small> · 수집 ${date(source.checkedAt)} · ${source.pages}페이지 대조${source.countMismatch ? ` · 원문 제목 ${source.countMismatch.advertised}개 / 실제 표 ${source.countMismatch.actual}개 모두 보존` : ""}</small>` : ""}</div><div class="t-detail-return"><span>${country === "US" ? "미국" : "한국"} 확인 종목 중앙값</span><strong class="t-${tone(selected[country].median)}">${pct(selected[country].median)}</strong>${summaryStats(selected[country])}<small>${date(selected[country].date)} · ${selected[country].count}/${selected[country].total} 확인${selected[country].reliable ? "" : " · 순위 보류"}</small></div></div><div class="t-stock-panels ${countries.length === 1 ? "t-single-panel" : ""}">${countries.map(m => stockTable(selected, m)).join("")}</div>${related.length ? `<div class="t-related"><h4>구성이 겹치는 테마</h4><p>공통 종목 / 상대 테마 전체 · 구성 유사도(합집합 기준)</p><div>${related.map(t => `<button data-theme-select="${escape(t.id)}"><b>${t.market === "KR" ? "한국" : "미국"} · ${escape(t.name)}</b><span>공통 ${t.shared}/${t.total}종목 · 유사도 ${(t.similarity * 100).toFixed(1)}%</span></button>`).join("")}</div></div>` : ""}<p class="r-footnote t-detail-note">종목명을 누르면 해당 종목의 네이버페이 증권이 새 창으로 열립니다. 원문 구성은 모두 보존하며 가격 미확인 종목은 수익률 집계에서 제외합니다.</p>`;
  $("themeDetail").querySelector(".t-stock-panels").insertAdjacentHTML("beforebegin", `<div class="t-member-tools"><label class="r-field">이 테마의 전체 구성에서 종목 검색<input id="themeMemberSearch" type="search" value="${escape(state.memberSearch)}" placeholder="종목명 또는 티커" autocomplete="off"></label><button id="themeMemberExport" class="r-button r-button-quiet">선택 테마 전체 종목 CSV</button></div>`);
  if (source?.market === "US") {
    const keys = new Set(selected.us.map(stockKey));
    const bridges = state.catalog.themes.filter(t => !t.source && t.kr.length).map(t => { const shared = t.us.filter(s => keys.has(stockKey(s))).length; return { theme: t, shared, score: shared / (keys.size + t.us.length - shared) }; }).filter(t => t.shared).sort((a, b) => b.score - a.score || b.shared - a.shared).slice(0, 3);
    if (bridges.length) $("themeDetail").insertAdjacentHTML("beforeend", `<div class="t-related t-country-bridges"><h4>한국 종목으로 연결해 보기</h4><p>미국 구성 종목이 겹치는 산업 연결 지도입니다. 한국 주가의 동행을 뜻하지 않습니다.</p><div>${bridges.map(({ theme: t, shared }) => `<article><b>${escape(t.name)}</b><small>미국 공통 ${shared}종목</small><div class="t-stock-links">${t.kr.slice(0, 3).map(link).join("")}</div><button data-theme-select="${escape(t.id)}">연결 지도 · 한국 종목 전체 →</button></article>`).join("")}</div></div>`);
  }
}
function themeCard(theme, country) {
  const summary = theme[country];
  return `<article class="t-theme-card" data-tone="${summary.reliable ? tone(summary.median) : "unknown"}" data-selected="${state.selected === theme.id}"><span>${escape(theme.sector)} · ${escape(theme.kind || "연결 지도")}</span><button data-theme-select="${escape(theme.id)}"><b>${escape(theme.name)}</b><span class="t-card-return"><small>중앙값</small><strong class="t-${tone(summary.median)}">${pct(summary.median)}</strong></span></button>${summaryStats(summary)}<small>구성 ${summary.total}종목 · 확인 ${summary.count}${summary.reliable ? "" : " · 순위 보류"}${summary.stale ? " · 이전 자료" : ""}<br>${date(summary.date)} 완료 종가 기준</small><div class="t-constituents"><small>구성 종목 · 개별 등락</small>${summary.rows.slice(0, 3).map(constituentPreview).join("")}</div></article>`;
}
function renderDirectory() {
  const individual = stockDirectory() || state.mode === "overlap", sort = $("themeSort");
  sort.disabled = state.mode === "overlap";
  for (const option of sort.options) {
    if (option.value.startsWith("mean")) { option.hidden = individual; option.disabled = individual; }
    if (option.value === "rise") option.textContent = individual ? "개별 등락률 높은 순" : "중앙값 높은 순";
    if (option.value === "fall") option.textContent = individual ? "개별 등락률 낮은 순" : "중앙값 낮은 순";
  }
  if (individual && sort.value.startsWith("mean")) sort.value = "rise";
  $("themeMetricNote").hidden = individual;
  const overlap = state.mode === "overlap", stocks = stockDirectory(), found = stocks ? allStocks() : overlap ? foundStocks() : foundThemes(), country = market(), size = stocks ? MEMBER_PAGE_SIZE : PAGE_SIZE;
  const total = overlap || stocks ? [...state.memberships.values()].filter(e => e.stock.market === country).length : currentView().themes.filter(t => state.mode === "bridge" ? !t.source : t.source?.market === state.mode).length;
  state.page = Math.max(1, Math.min(state.page, Math.ceil(found.length / size) || 1));
  $("themeDirectoryTitle").textContent = overlap ? "여러 테마에 겹치는 종목" : state.mode === "bridge" ? "미국 → 한국 산업 연결 지도" : `${country === "KR" ? "한국 테마주" : "미국 테마주"} · ${stocks ? "전체 종목" : "주달 전체 목록"}`;
  $("themeDirectoryMeta").textContent = overlap || stocks ? `${country === "KR" ? "한국" : "미국"} ${total.toLocaleString("ko-KR")}개 고유 종목 중 ${found.length.toLocaleString("ko-KR")}개 검색 결과 · 중복 행 없이 소속을 묶어 표시` : `${found.length}/${total}개 분류 · 전체 구성 보존 · 중앙값·단순평균은 ${date(currentView().sessions[country].date)} 확인 종목 기준`;
  $("themeOverlapOptions").hidden = !overlap;
  $("themeCountryOptions").hidden = !["US", "KR"].includes(state.mode);
  root.querySelectorAll("[data-directory-view]").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.directoryView === state.directoryView)));
  $("themeSectorShortcuts").hidden = state.mode !== "US";
  const us = state.catalog.themes.filter(t => t.source?.market === "US");
  $("themeSectorShortcuts").innerHTML = `<p>미국 전체 ${us.filter(t => t.kind === "테마").length}테마 · ${us.filter(t => t.kind === "섹터").length}섹터 · ${us.filter(t => t.kind === "산업").length}산업 · ${[...state.memberships.values()].filter(e => e.stock.market === "US").length.toLocaleString("ko-KR")}종목</p><div>${us.filter(t => t.kind === "섹터").map(t => `<button data-theme-select="${escape(t.id)}">${escape(t.name)} <small>${t.us.length.toLocaleString("ko-KR")}종목</small></button>`).join("")}</div>`;
  $("themeDirectory").classList.toggle("t-stock-directory", stocks);
  const page = found.slice((state.page - 1) * size, state.page * size);
  if (stocks) {
    $("themeDirectory").innerHTML = quoteTable(page.map(e => e.row), country);
    $("themePagination").innerHTML = pager(found.length, state.page, "directory", size); $("themeExport").disabled = !found.length;
    return;
  }
  $("themeDirectory").innerHTML = (overlap ? page.map(e => { const r = themeStockRow(e.stock, state.records, currentView().sessions[country].date); return `<article class="t-theme-card t-overlap-card"><span>${e.themes.length}개 분류에 소속 · ${escape(e.stock.ticker)}</span><h3>${link(e.stock)}</h3><p class="t-${tone(r.close?.changePct)}">${number(r.close?.close, country)} · ${pct(r.close?.changePct)}</p><div class="t-stock-links">${e.themes.slice(0, 3).map(themeButton).join("")}</div><details class="t-memberships"><summary>소속 ${e.themes.length}개 전체 보기</summary><div>${e.themes.map(themeButton).join("")}</div></details></article>`; }) : page.map(t => themeCard(t, country))).join("") || '<div class="r-empty">검색과 일치하는 테마·종목이 없습니다.</div>';
  $("themePagination").innerHTML = pager(found.length, state.page, "directory"); $("themeExport").disabled = !found.length;
}
function render() {
  if (!state.catalog) return;
  const view = currentView(), summary = state.catalog.sourceSummary;
  if (state.mode === "bridge") { const found = foundThemes(); if (!found.some(t => t.id === state.selected)) { state.selected = found[0]?.id; state.memberPages = { US: 1, KR: 1 }; } }
  $("themeUsDate").textContent = date(view.sessions.US.date);
  const koreanCloseDate = view.sessions.US.date ? new Date(Date.parse(view.sessions.US.date + "T00:00:00Z") + 86400000).toISOString().slice(0, 10) : null;
  $("themeSessionNote").textContent = `미국 현지 거래일 · 한국시간 ${date(koreanCloseDate)} 새벽 마감분\n한국 최근 마감 ${date(view.sessions.KR.date)}${view.sessions.US.stale ? "\n이전 자료 · 최신 확인 필요" : ""}`;
  const confirmed = Object.values(state.records).filter(r => r.market === "US" && r.history?.some(bar => bar.date === view.sessions.US.date)).length;
  $("themeStats").innerHTML = [["한국 전체 분류", `${summary?.KR ?? 0}개`, "테마별 구성 전체"], ["미국 전체 분류", `${summary?.US ?? 0}개`, "테마 · 산업 · 섹터 구분"], ["중복 제외 원문 종목", `${(summary?.stocks ?? 0).toLocaleString("ko-KR")}종목`, `${(summary?.memberships ?? 0).toLocaleString("ko-KR")}건의 테마 소속 관계`], ["미국 종가 확인", `${confirmed.toLocaleString("ko-KR")}종목`, `${view.themes.filter(t => t.source?.market === "US" && t.US.reliable && t.US.breadth > .5).length}개 분류에서 과반 상승`]].map(([label, value, detail]) => `<div><span>${label}</span><b>${value}</b><small>${detail}</small></div>`).join("");
  root.querySelectorAll("[data-theme-view]").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.themeView === state.mode)));
  $("themeSignalsSection").hidden = state.mode !== "bridge";
  $("themeSignals").innerHTML = view.signals.filter(t => !t.source && t.kr.length).slice(0, 6).map((t, i) => `<article class="t-signal-card"><div class="t-signal-top"><span>0${i + 1} · ${escape(t.sector)}</span><b class="t-up">중앙값 ${pct(t.US.median)}</b></div><h3>${escape(t.name)}</h3>${summaryStats(t.US)}<p>${date(t.US.date)} · 미국 확인 ${t.US.count}/${t.US.total}종목</p><div class="t-us-leaders">${[...t.US.rows].filter(r => !r.stale && r.close?.changePct > 0).sort((a, b) => b.close.changePct - a.close.changePct).slice(0, 2).map(r => `<span>${link(r)} <b class="t-up">${pct(r.close.changePct)}</b></span>`).join("")}</div><div class="t-bridge-label"><span>한국의 같은 분야</span><span aria-hidden="true">↘</span></div><div class="t-stock-links">${t.kr.slice(0, 4).map(link).join("")}</div><button class="t-compare" data-theme-select="${escape(t.id)}">산업 연결 · 종목 전체 비교 →</button></article>`).join("") || '<div class="r-empty">현재 기준에 맞는 최신 상승 관찰 분야가 없습니다. 전체 테마는 계속 탐색할 수 있습니다.</div>';
  renderDetail(); renderDirectory();
  $("themeResearchMeta").textContent = `${date(state.catalog.research?.checkedAt)} 확인 · ${state.catalog.research?.methodology || ""}`;
  $("themeResearch").innerHTML = (state.catalog.research?.items || []).map(item => `<article><span>${escape(item.publisher)}${item.publishedAt ? ` · ${date(item.publishedAt)}` : ""}</span><h3><a href="${escape(item.url)}" target="_blank" rel="noopener noreferrer">${escape(item.title)} ↗</a></h3><p>${escape(item.summary)}</p><div>${item.themeIds.map(id => state.catalog.themes.find(t => t.id === id)).filter(Boolean).map(themeButton).join("")}</div></article>`).join("");
  $("themeSources").textContent = `전체 목록 수집 ${date(summary?.checkedAt)} · ${state.catalog.methodology} 가격 자료 수집 ${state.generatedAt ? new Date(state.generatedAt).toLocaleString("ko-KR", { timeZone: "Asia/Seoul" }) + " KST" : "미확인"}. 원문 제목과 실제 표의 종목 수가 다르면 차이를 상세에 표시합니다.`;
  $("themeRefresh").disabled = state.running || state.mode === "overlap" || !state.selected;
  renderSync();
}
function renderSync() {
  $("themeUpdatedAt").textContent = updatedTime(state.generatedAt);
  $("themeLastChecked").textContent = state.checkError ? "최신 자료 확인 지연 · 기존 자료와 기준일 유지" : state.lastCheckedAt ? `이 화면의 최근 확인: ${updatedTime(new Date(state.lastCheckedAt).toISOString())}` : "";
  $("themeLastChecked").classList.toggle("t-sync-error", state.checkError);
}
const updateReload = () => { $("themeReload").disabled = Boolean(loading || checking || state.running); };
async function load({ refreshSelected = true } = {}) {
  if (loading) return loading;
  $("themeReload").disabled = true;
  loading = (async () => {
    try {
      try { const saved = JSON.parse(localStorage.getItem("ff_theme_quotes_v2") || "null"); if (saved?.records) state.records = mergeThemeRecords(state.records, Object.values(saved.records)); } catch { /* Ignore broken cache. */ }
      const data = await api("/api/themes"); state.catalog = data.catalog; state.memberships = themeMembershipIndex(state.catalog);
      state.records = mergeThemeRecords(state.records, Object.values(data.snapshot.records)); state.generatedAt = data.snapshot.generatedAt; state.view = null;
      const selectedSector = $("themeSector").value;
      $("themeSector").innerHTML = '<option value="">전체 분야</option>' + [...new Set(state.catalog.themes.map(t => t.sector))].sort((a, b) => a.localeCompare(b, "ko")).map(s => `<option>${escape(s)}</option>`).join("");
      $("themeSector").value = [...$("themeSector").options].some(o => o.value === selectedSector) ? selectedSector : "";
      state.loaded = true; state.lastCheckedAt = Date.now(); state.checkError = false; render();
      const usCount = [...state.memberships.values()].filter(e => e.stock.market === "US").length;
      message(`미국 ${state.catalog.sourceSummary?.US ?? 0}개 분류 · ${usCount.toLocaleString("ko-KR")}종목, 한국 ${state.catalog.sourceSummary?.KR ?? 0}개 테마의 전체 구성을 준비했습니다. 네이버 연결 미지원 ${state.catalog.sourceSummary?.unavailable ?? 0}종목 · 시세 연결 보류 ${data.snapshot.failures?.length ?? 0}종목도 목록에 보존했습니다.`);
      const selected = currentView().themes.find(t => t.id === state.selected), stocks = selected ? [...selected.us, ...selected.kr] : [];
      if (refreshSelected && stocks.some(s => s.resolution !== "unavailable" && (!state.records[stockKey(s)] || Date.now() - Date.parse(state.records[stockKey(s)].fetchedAt) > 7200000)) && Date.now() - state.refreshAt > 300000) await refresh(true);
    } catch (error) { state.checkError = true; renderSync(); message(`${error.message} · 기존 확인 자료는 유지합니다.`, true); }
  })();
  try { await loading; } finally { loading = null; updateReload(); }
}
async function checkForUpdates({ manual = false } = {}) {
  if (!state.loaded) return load();
  if (loading || checking || state.running) return;
  $("themeReload").disabled = true;
  checking = (async () => {
    try {
      const status = await api("/api/themes/status");
      if (Date.parse(status.generatedAt) > Date.parse(state.generatedAt) || status.catalogUpdatedAt !== state.catalog.updatedAt) await load({ refreshSelected: false });
      else {
        state.lastCheckedAt = Date.now(); state.checkError = false; renderSync();
        if (manual) message(`현재 배포된 최신 전체 자료입니다. 전체 시세 자료 갱신: ${updatedTime(state.generatedAt)}. 위 미국 날짜는 현지 거래일입니다.`);
      }
    } catch (error) { state.checkError = true; renderSync(); if (manual || error.status === 401) message(`${error.message} · 기존 확인 자료와 날짜를 유지합니다.`, true); }
  })();
  try { await checking; } finally { checking = null; updateReload(); }
}
async function refresh(staleOnly = false) {
  if (state.running || !state.catalog || state.mode === "overlap") return;
  const selected = currentView().themes.find(t => t.id === state.selected); if (!selected) return;
  const countries = state.mode === "bridge" ? ["US", "KR"] : [state.mode];
  const stocks = [...new Map(countries.flatMap(m => selected[m.toLowerCase()]).filter(s => naverStockUrl(s) && (!staleOnly || !state.records[stockKey(s)] || Date.now() - Date.parse(state.records[stockKey(s)].fetchedAt) > 7200000)).map(s => [stockKey(s), s])).values()];
  if (!stocks.length) return;
  state.running = true; state.stopped = false; state.refreshAt = Date.now();
  updateReload();
  $("themeRefresh").disabled = true; $("themeStop").hidden = false; $("themeStop").disabled = false; $("themeProgress").hidden = false;
  let next = 0, done = 0, failures = 0, fatal = null;
  const update = () => { const progress = Math.floor(done / stocks.length * 100); $("themeProgressBar").value = progress; $("themeProgressPct").textContent = `${progress}%`; $("themeProgressText").textContent = `${state.stopped ? "중지" : done === stocks.length ? "종가 확인 완료" : "선택 테마 시세 확인"} · ${done}/${stocks.length}종목 · 연결 보류 ${failures}`; };
  message(`${selected.name}의 시세를 갱신합니다. 전체 테마 구성은 계속 탐색할 수 있습니다.`); update();
  const process = async batch => { const data = await api("/api/themes/quotes", { codes: batch.map(stockKey) }); state.records = mergeThemeRecords(state.records, data.records); state.view = null; failures += data.failures.length; done += batch.length; update(); };
  try {
    await process(stocks.slice(0, 8)); next = 8;
    await Promise.all(Array.from({ length: 2 }, async () => { while (next < stocks.length && !state.stopped && !fatal) { const start = next; next += 8; try { await process(stocks.slice(start, next)); } catch (error) { fatal = error; } } }));
    if (fatal) throw fatal;
    message(`${state.stopped ? "시세 확인 중지" : "종가 확인 완료"} · ${done}/${stocks.length}종목 · 연결 보류 ${failures}개. 실패한 종목은 이전 확인 자료와 날짜를 유지합니다.`);
  } catch (error) { message(`${error.message} · 기존 확인 자료를 유지합니다.`, true); }
  finally { state.running = false; update(); $("themeStop").hidden = true; render(); updateReload(); persist(); }
}
function selectTheme(id) {
  const selected = state.catalog?.themes.find(t => t.id === id); if (!selected) return;
  state.mode = selected.source?.market || "bridge"; state.directoryView = "themes"; state.selected = id; state.memberSearch = ""; state.memberPages = { US: 1, KR: 1 }; state.page = 1;
  $("themeSearch").value = ""; $("themeSector").value = ""; $("themeKind").value = ""; render(); $("themeDetail").scrollIntoView({ behavior: "smooth", block: "start" }); $("themeDetail").querySelector("h2")?.focus({ preventScroll: true });
}
root.addEventListener("click", event => {
  const view = event.target.closest("[data-theme-view]"); if (view) { state.mode = view.dataset.themeView; state.directoryView = "themes"; state.selected = null; state.page = 1; state.memberSearch = ""; state.memberPages = { US: 1, KR: 1 }; $("themeSearch").value = ""; $("themeSector").value = ""; $("themeKind").value = ""; render(); }
  const display = event.target.closest("[data-directory-view]"); if (display) { state.directoryView = display.dataset.directoryView; state.selected = null; state.page = 1; render(); }
  const selected = event.target.closest("[data-theme-select]"); if (selected) selectTheme(selected.dataset.themeSelect);
  const page = event.target.closest("[data-page-scope]"); if (page && !page.disabled) { if (page.dataset.pageScope === "directory") { state.page = +page.dataset.page; renderDirectory(); $("themeDirectoryTitle").scrollIntoView({ block: "start" }); } else { state.memberPages[page.dataset.pageScope] = +page.dataset.page; renderDetail(); } }
  if (event.target.closest("#themeMemberExport")) { const selected = currentView().themes.find(t => t.id === state.selected); if (selected) downloadCsv(themesCsv([selected]), "selected-theme-all-stocks.csv"); }
});
root.addEventListener("input", event => { if (event.target.id === "themeMemberSearch") { state.memberSearch = event.target.value; clearTimeout(searchTimer); searchTimer = setTimeout(() => { state.memberPages = { US: 1, KR: 1 }; renderDetail(); $("themeMemberSearch")?.focus({ preventScroll: true }); }, 180); } });
$("themeSearch").addEventListener("input", () => { clearTimeout(searchTimer); searchTimer = setTimeout(() => { state.page = 1; render(); }, 120); });
for (const id of ["themeSector", "themeSort", "themeKind", "themeOverlapMarket", "themeIncludeBroad"]) $(id).addEventListener("change", () => { state.page = 1; render(); });
$("themeRefresh").addEventListener("click", () => state.loaded ? refresh() : load());
$("themeReload").addEventListener("click", () => checkForUpdates({ manual: true }));
$("themeStop").addEventListener("click", () => { state.stopped = true; $("themeStop").disabled = true; message("진행 중인 요청을 마치면 중지하고 확인 자료를 보존합니다."); });
$("themeModeToggle").addEventListener("click", () => { const light = $("themeApp").dataset.theme === "dark"; $("themeApp").dataset.theme = light ? "light" : "dark"; $("themeModeToggle").textContent = light ? "다크 모드" : "라이트 모드"; });
function downloadCsv(csv, filename) {
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" })), a = document.createElement("a"); a.href = url; a.download = filename; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function themesCsv(themes) {
  const countries = state.mode === "bridge" ? ["US", "KR"] : [state.mode];
  return csvText(["분야", "테마", "분류", "국가", "종목", "티커/코드", "기준 거래일", "종가", "1일 등락률 %", "5일 등락률 %", "소속 테마 전체", "원문 출처", "구성 확인일", "네이버페이 증권"], themes.flatMap(t => countries.flatMap(m => t[m].rows.map(r => [t.sector, t.name, t.kind || "연결 지도", m, r.name, r.ticker, r.close?.date, r.close?.close, r.close?.changePct, r.weekChange, state.memberships.get(stockKey(r))?.themes.map(x => x.name).join(" / "), t.source?.url, t.source?.checkedAt, r.url]))));
}
$("themeExport").addEventListener("click", () => {
  if (!state.catalog) return;
  let csv;
  if (state.mode === "overlap") csv = csvText(["국가", "종목", "코드", "소속 수", "소속 테마 전체", "네이버페이 증권"], foundStocks().map(e => [e.stock.market, e.stock.name, e.stock.ticker, e.themes.length, e.themes.map(t => `${t.name}(${t.kind})`).join(" / "), naverStockUrl(e.stock)]));
  else if (stockDirectory()) csv = csvText(["국가", "종목", "티커/코드", "기준 거래일", "종가", "1일 등락률 %", "5일 등락률 %", "소속 수", "소속 분류 전체", "네이버페이 증권"], allStocks().map(e => [e.stock.market, e.stock.name, e.stock.ticker, e.row.close?.date, e.row.close?.close, e.row.close?.changePct, e.row.weekChange, e.themes.length, e.themes.map(t => `${t.name}(${t.kind})`).join(" / "), naverStockUrl(e.stock)]));
  else csv = themesCsv(foundThemes());
  downloadCsv(csv, stockDirectory() ? "theme-all-stocks.csv" : state.mode === "overlap" ? "theme-overlaps.csv" : "theme-directory.csv");
});
const isOpen = () => document.getElementById("themesTab").getAttribute("aria-selected") === "true";
const checkIfDue = () => { if (isOpen() && document.visibilityState === "visible" && (!state.loaded || Date.now() - state.lastCheckedAt >= 300000)) checkForUpdates(); };
window.addEventListener("ff:themes-open", checkIfDue);
setInterval(checkIfDue, 300000);
window.addEventListener("focus", checkIfDue);
document.addEventListener("visibilitychange", checkIfDue);
window.addEventListener("ff:access-changed", () => { if (state.catalog || document.getElementById("themesTab").getAttribute("aria-selected") === "true") load(); });
if (document.getElementById("themesTab").getAttribute("aria-selected") === "true") load();
