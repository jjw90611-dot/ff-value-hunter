import { chartRows, unpackChart, alignedFlows, flowMetrics, chartNaverUrl } from "./chart-engine.js";
import { indicators, csvText } from "./radar-engine.js";

const root = document.getElementById("chartsPanel"), $ = id => root.querySelector(`#${id}`);
const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmt = (v, d = 0) => Number.isFinite(v) ? v.toLocaleString("ko-KR", { maximumFractionDigits: d }) : "미확인";
const pct = v => Number.isFinite(v) ? `${v > 0 ? "+" : ""}${v.toFixed(2)}%` : "미확인";
const signed = v => Number.isFinite(v) ? `${v > 0 ? "+" : ""}${fmt(v)}` : "미확인";
const date = v => /^\d{8}$/.test(v || "") ? `${v.slice(0, 4)}.${v.slice(4, 6)}.${v.slice(6)}` : "미확인";
const tone = v => v > 0 ? "up" : v < 0 ? "down" : "neutral";
const labels = { breakout: "박스 돌파", upper: "상단 접근", support: "지지선 근접", inside: "박스 내부", broken: "지지선 이탈", extended: "돌파 후 확장" };
const state = { directory: [], snapshot: { records: {} }, loaded: false, loading: null, rows: [], page: 1, selected: null, detail: null, sequence: 0, details: new Map(), gross: new Map(), period: 20, flowMode: "net", grossAvailable: false, refreshing: false };
const SIZE = 25;
const stockLink = stock => `<a href="${chartNaverUrl(stock.code)}" target="_blank" rel="noopener noreferrer">${esc(stock.name)} ↗</a>`;

root.innerHTML = `<div class="radar-app chart-app" id="chartApp" data-theme="dark">
  <header class="r-header"><div class="r-brand"><svg viewBox="0 0 48 48" fill="none" aria-hidden="true"><path d="M6 38h36M9 31l10-9 8 4 13-15M8 18h29"/><path d="M12 10v9m0-6h5v5h-5m15-8v15m-3-10h6v6h-6"/></svg><div><span class="r-kicker">SUPPORT · CONSOLIDATION · FLOW</span><h1>차트 분석기</h1><p>코스피·코스닥 전체에서 지지선과 박스권, 외국인·기관 수급을 확인합니다.</p></div></div><div class="r-header-tools"><button id="chartTheme" class="r-icon-button">라이트 모드</button><button id="chartReload" class="r-button r-button-primary">전체 분석 불러오기</button></div></header>
  <div class="r-content c-content">
    <div class="c-hero"><div><span class="r-kicker">KOSPI + KOSDAQ · DAILY CHART SCAN</span><h2>오래 다진 가격대에서,<br>추세가 바뀌는 단서를 찾습니다.</h2><p>20거래일 이상 박스권 · 반복 지지 · 이동평균 방향 · 누적 수급</p></div><div class="c-asof"><span>완료 일봉 기준</span><strong id="chartAsOf">확인 전</strong><small id="chartCollected">장중 일봉을 제외합니다.</small></div></div>
    <div id="chartMessage" class="r-notice" role="status" aria-live="polite">전체 종목 분석을 불러오면 가격과 수급을 함께 비교할 수 있습니다.</div>
    <div id="chartStats" class="c-stats"></div>
    <section class="c-section"><div class="r-section-head"><div><span class="r-kicker">WHOLE MARKET SCREEN</span><h2>지지선을 확인한 박스권 후보</h2><p>조건을 바꿔 전체 종목까지 탐색할 수 있습니다. 종목명은 네이버페이증권, ‘차트 보기’는 이 화면의 상세 분석으로 연결됩니다.</p></div><button id="chartExport" class="r-button" disabled>전체 검색 결과 CSV</button></div>
      <div class="c-filters"><label class="r-field c-search">종목 검색<input id="chartSearch" type="search" placeholder="종목명 · 코드" autocomplete="off"></label><label class="r-field">시장<select id="chartMarket"><option value="">코스피 + 코스닥</option><option value="KOSPI">코스피</option><option value="KOSDAQ">코스닥</option></select></label><label class="r-field">보기<select id="chartView"><option value="upward">상승 우위 후보</option><option value="box">박스권 전체</option><option value="all">전 종목 · 미확인 포함</option></select></label><label class="r-field">최소 박스 기간<select id="chartMinDays"><option value="20">20거래일</option><option value="30">30거래일</option><option value="40">40거래일</option><option value="60">60거래일</option></select></label><label class="r-field">최대 박스 폭<select id="chartWidth"><option value="6">6%</option><option value="8">8%</option><option value="10">10%</option><option value="12" selected>12%</option><option value="15">15%</option><option value="20">20%</option></select></label><label class="r-field">수급 조건<select id="chartFlowFilter"><option value="">제한 없음</option><option value="joint">외국인·기관 20일 동반 순매수</option><option value="foreign">외국인 3일 이상 연속 순매수</option><option value="institution">기관 3일 이상 연속 순매수</option></select></label><label class="r-field">정렬<select id="chartSort"><option value="score">상승 조건 점수 높은 순</option><option value="days">박스 기간 긴 순</option><option value="foreign">외국인 20일 순매수 순</option><option value="institution">기관 20일 순매수 순</option><option value="name">종목명 순</option></select></label></div>
      <p id="chartResultsMeta" class="c-meta"></p>
      <div class="r-table-wrap"><table class="r-table c-results"><thead><tr><th>종목 / 시장</th><th>종가</th><th>판별 / 점수</th><th>박스 기간</th><th>지지선</th><th>저항선</th><th>박스 폭</th><th>외국인 20일 (주)</th><th>기관 20일 (주)</th><th>연속 순매수·매도</th><th>상세</th></tr></thead><tbody id="chartRows"><tr><td colspan="11" class="r-table-empty">전체 분석을 준비합니다.</td></tr></tbody></table></div>
      <nav id="chartPagination" class="c-pagination" aria-label="차트 후보 페이지"></nav>
    </section>
    <section id="chartDetail" class="c-section c-detail" aria-label="선택 종목 차트와 수급"><div class="r-empty">‘차트 보기’를 누르면 지지선과 일별 수급을 펼칩니다.</div></section>
    <details class="r-errors c-method"><summary>박스권·상승 후보 판별 방법과 자료 기준</summary><p>최신 완료 일봉 직전의 20~90거래일에서 저가 최솟값을 지지선, 고가 최댓값을 저항선으로 잡습니다. 선택한 폭 이내이며 지지·저항을 각각 최소 2번(3거래일 간격) 확인한 가장 긴 구간을 선택합니다. 양 끝 3분의 1 구간의 평균 종가 변화가 박스 폭의 60%와 6% 중 작은 값 이내여야 합니다. 가격이 고정된 무거래 구간과 박스 폭 0.8% 미만은 제외합니다.</p><p>점수는 박스 성립 25점, 20일선 상승 15점, 종가의 20일선 상회 10점, 20일선의 60일선 상회 10점, 최근 저점 상승 10점, 상단 접근 5점, 거래량 감소 5점, 외국인·기관 5일 순매수 각 5점, 거래량 1.3배 동반 돌파 10점입니다. 65점 이상이며 20일선이 상승하고 종가가 그 위에 있는 종목을 상승 우위 후보로 분류합니다. 지지 이탈·저항 위 4% 초과 확장·이력 부족·가격 불연속·거래정지·관리·정리매매 종목은 후보에서 제외합니다. 점수는 상승 확률이 아닙니다.</p><p>일봉과 수급은 한국시간 20:40 이후 당일 자료를 반영합니다. 제공처의 실제 거래일을 사용하며 수급은 정정될 수 있습니다. 일봉의 수정주가 적용 여부와 일봉·수급의 거래소 집계 범위는 확인되지 않았습니다. 35% 이상 가격 단절은 기업행동 확인 대상으로 표시합니다.</p><p>수급 누적은 최근 5·20·60거래일을 일봉 날짜에 맞춰 계산합니다. 하루라도 값이 없으면 해당 누적은 미확인입니다. ‘순매수일 합계·순매도일 합계’는 일별 순매수의 양수·음수 합계이며 총매수·총매도 거래량과 다릅니다. 연속 일수는 최신 완료 거래일부터 세며 0 또는 누락에서 끊습니다. KIS 원수량은 제공된 날짜 범위에서만 따로 표시합니다.</p><p id="chartCoverage"></p><div class="c-sources"><a href="https://m.stock.naver.com/" target="_blank" rel="noopener noreferrer">일봉·순매수 · 네이버페이증권 ↗</a><a href="https://apiportal.koreainvestment.com/" target="_blank" rel="noopener noreferrer">공식 종목 목록·총수량 · 한국투자증권 ↗</a></div></details>
  </div></div>`;

function notice(text, error = false) { $("chartMessage").textContent = text; $("chartMessage").classList.toggle("r-message-error", error); }
async function api(path, body) {
  const key = document.getElementById("accessKey")?.value.trim() || sessionStorage.getItem("ff_access_key") || "";
  const r = await fetch(`/api/charts${path}`, { method: body ? "POST" : "GET", headers: { ...(key ? { "x-app-key": key } : {}), ...(body ? { "content-type": "application/json" } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}), cache: "no-store", signal: AbortSignal.timeout(60000) });
  const data = await r.json().catch(() => null);
  if (!r.ok || !data?.ok) { if (r.status === 401) window.dispatchEvent(new Event("ff:access-required")); throw new Error(data?.error || `차트 연결 실패 (HTTP ${r.status})`); }
  return data;
}
const options = () => ({ search: $("chartSearch").value, market: $("chartMarket").value, mode: $("chartView").value, minDays: +$("chartMinDays").value, width: +$("chartWidth").value, flow: $("chartFlowFilter").value, sort: $("chartSort").value });
const streak = flow => !flow?.streak ? "미확인" : !flow.streak.direction ? "연속 없음" : `${flow.streak.days}${flow.streak.atLeast ? "일 이상" : "일"} 연속 ${flow.streak.direction > 0 ? "순매수" : "순매도"}`;
function renderRows() {
  if (!state.loaded) return;
  state.rows = chartRows(state.snapshot, state.directory, options()); const pages = Math.max(1, Math.ceil(state.rows.length / SIZE)); state.page = Math.min(state.page, pages);
  $("chartRows").innerHTML = state.rows.slice((state.page - 1) * SIZE, state.page * SIZE).map(r => `<tr data-chart-row="${esc(r.code)}" data-selected="${r.code === state.selected}"><td>${stockLink(r)}<small>${esc(r.code)} · ${esc(r.market)}${r.risk?.spac ? " · 스팩" : ""}</small></td><td>${fmt(r.close)}<small>${date(r.asOf)}</small></td><td><span class="c-badge ${r.upward ? "c-positive" : ""}">${r.upward ? "상승 우위" : r.setup ? labels[r.setup.state] : r.loaded ? "박스 미충족" : "일봉 미확인"}</span><small>${r.setup ? `${r.setup.score} / 100` : "—"}${!r.current && r.loaded ? " · 이전 자료" : ""}${r.issues?.length ? ` · ${esc(r.issues[0])}` : ""}</small></td><td>${r.setup ? `${r.setup.days}거래일` : "—"}</td><td>${fmt(r.setup?.support)}</td><td>${fmt(r.setup?.resistance)}</td><td>${r.setup ? `${fmt(r.setup.widthPct, 1)}%` : "—"}</td><td class="c-${tone(r.flows?.foreign.periods[20].net)}">${signed(r.flows?.foreign.periods[20].net)}</td><td class="c-${tone(r.flows?.institution.periods[20].net)}">${signed(r.flows?.institution.periods[20].net)}</td><td><small>외 ${streak(r.flows?.foreign)}</small><small>기 ${streak(r.flows?.institution)}</small></td><td><button class="r-button r-button-quiet" data-chart-select="${esc(r.code)}">차트 보기</button></td></tr>`).join("") || '<tr><td colspan="11" class="r-table-empty">조건에 맞는 종목이 없습니다. ‘박스권 전체’ 또는 ‘전 종목’에서 범위를 넓혀 보세요.</td></tr>';
  $("chartResultsMeta").textContent = `${state.directory.length.toLocaleString("ko-KR")}종목 전체 중 ${state.rows.length.toLocaleString("ko-KR")}종목 · ${state.page}/${pages}페이지 · 수급 단위 주 · 지지·저항은 직전 박스 구간 기준`;
  $("chartPagination").innerHTML = `<button data-chart-page="${state.page - 1}" ${state.page <= 1 ? "disabled" : ""}>이전</button><span>${state.page} / ${pages}</span><button data-chart-page="${state.page + 1}" ${state.page >= pages ? "disabled" : ""}>다음</button>`;
  $("chartExport").disabled = !state.rows.length;
}
function renderStats() {
  const all = chartRows(state.snapshot, state.directory, { ...options(), search: "", market: "", mode: "all", flow: "" });
  const latest = all.map(r => r.asOf || "").sort().at(-1), box = all.filter(r => r.setup?.days >= +$("chartMinDays").value), upward = box.filter(r => r.upward);
  $("chartAsOf").textContent = date(latest); $("chartCollected").textContent = state.snapshot.generatedAt ? `자료 수집 ${new Date(state.snapshot.generatedAt).toLocaleString("ko-KR", { timeZone: "Asia/Seoul" })}` : "수집일 미확인";
  $("chartStats").innerHTML = [["전체 분석 범위", fmt(state.directory.length), `코스피 ${state.directory.filter(s => s.market === "KOSPI").length} · 코스닥 ${state.directory.filter(s => s.market === "KOSDAQ").length}`], ["완료 일봉 확인", fmt(all.filter(r => r.loaded).length), `${state.snapshot.failures?.length || 0}종목 연결 보류도 목록 유지`], ["20일 이상 박스권", fmt(box.length), `선택한 폭·기간 기준`], ["상승 우위 후보", fmt(upward.length), "추세·거래량·수급 조건 점수"]].map(([a, b, c]) => `<div><span>${a}</span><b>${b}<small>종목</small></b><p>${c}</p></div>`).join("");
  $("chartCoverage").textContent = `공식 목록 ${state.directory.length}종목 모두 포함 · 시도 ${state.snapshot.attempted ?? 0}종목 · 일봉 확인 ${state.snapshot.available ?? 0}종목. 65거래일 이력이 부족한 신규 상장과 연결 실패도 전 종목 보기에서 확인할 수 있습니다. 평일 20:40 마감이 2회 지난 미갱신 자료와 거래일 7일 초과 자료는 상승 후보에서 제외하며 주말은 갱신 지연으로 세지 않습니다.`;
}

function lineSegments(points) {
  let parts = [], active = [];
  for (const p of points) { if (p) active.push(p); else if (active.length) { parts.push(active.join(" ")); active = []; } }
  if (active.length) parts.push(active.join(" ")); return parts;
}
function candles(record, setup) {
  const all = indicators(unpackChart(record)), bars = all.slice(-100); if (!bars.length) return '<div class="r-empty">일봉 없음</div>';
  const left = 22, right = 930, top = 24, bottom = 310, width = (right - left) / bars.length;
  const prices = bars.flatMap(b => [b.high, b.low]), min = Math.min(...prices) * .985, max = Math.max(...prices) * 1.015, y = n => bottom - (n - min) / (max - min || 1) * (bottom - top), x = i => left + (i + .5) * width;
  const maxVol = Math.max(...bars.map(b => b.volume), 1);
  const grid = Array.from({ length: 5 }, (_, i) => { const value = min + (max - min) * i / 4; return `<line class="c-grid" x1="${left}" y1="${y(value)}" x2="${right}" y2="${y(value)}"/><text x="${right + 10}" y="${y(value) + 4}">${fmt(value)}</text>`; }).join("");
  const rangeStart = setup ? bars.findIndex(b => b.date >= setup.start) : -1;
  const zone = setup && rangeStart >= 0 ? `<rect class="c-box-zone" x="${x(rangeStart) - width / 2}" y="${y(setup.resistance)}" width="${Math.max(width, x(bars.length - 2) - x(rangeStart) + width)}" height="${Math.max(1, y(setup.support) - y(setup.resistance))}"/>` : "";
  const levels = setup ? [[setup.support, "지지", "c-support"], [setup.resistance, "저항", "c-resistance"]].map(([value, label, css]) => `<line class="${css}" x1="${left}" x2="${right}" y1="${y(value)}" y2="${y(value)}"/><text class="${css}" x="${left + 6}" y="${y(value) - 6}">${label} ${fmt(value)}</text>`).join("") : "";
  const moving = [["ma20", "c-ma20"], ["ma60", "c-ma60"]].map(([key, css]) => lineSegments(bars.map((b, i) => Number.isFinite(b[key]) ? `${x(i)},${y(b[key])}` : null)).map(points => `<polyline class="${css}" points="${points}"/>`).join("")).join("");
  const shapes = bars.map((b, i) => `<g class="c-candle-${b.close >= b.open ? "up" : "down"}"><line x1="${x(i)}" x2="${x(i)}" y1="${y(b.high)}" y2="${y(b.low)}"/><rect x="${x(i) - width * .3}" y="${Math.min(y(b.open), y(b.close))}" width="${Math.max(1, width * .6)}" height="${Math.max(1, Math.abs(y(b.open) - y(b.close)))}"/><rect opacity=".5" x="${x(i) - width * .3}" y="${398 - b.volume / maxVol * 65}" width="${Math.max(1, width * .6)}" height="${b.volume / maxVol * 65}"/><title>${date(b.date)} 시가 ${fmt(b.open)} 고가 ${fmt(b.high)} 저가 ${fmt(b.low)} 종가 ${fmt(b.close)} 거래량 ${fmt(b.volume)}주</title></g>`).join("");
  const ticks = [0, Math.floor(bars.length / 2), bars.length - 1].map(i => `<text x="${x(i)}" y="425" text-anchor="${i === 0 ? "start" : "end"}">${date(bars[i].date)}</text>`).join("");
  return `<svg class="c-price-chart" viewBox="0 0 1040 440" role="img" aria-label="${esc(state.detail.stock.name)} 완료 일봉과 지지선·저항선·20일·60일 이동평균 및 거래량">${grid}${zone}${shapes}${moving}${levels}<text x="${left}" y="330">거래량 (주)</text>${ticks}</svg>`;
}
function flowChart(rows) {
  const paths = ["foreign", "institution"].map(field => { let value = 0, valid = true; return rows.map(r => { if (!Number.isFinite(r[field])) valid = false; return valid ? value += r[field] : null; }); });
  const values = [0, ...paths.flat().filter(Number.isFinite)], low = Math.min(...values), high = Math.max(...values), x = i => 35 + i / Math.max(1, rows.length - 1) * 850, y = n => 165 - (n - low) / (high - low || 1) * 135;
  return `<svg class="c-flow-chart" viewBox="0 0 1040 205" role="img" aria-label="${state.period}거래일 외국인과 기관 누적 순매수 수량"><line class="c-grid" x1="35" x2="885" y1="${y(0)}" y2="${y(0)}"/><text x="900" y="${y(0) + 4}">0주</text>${paths.map((part, j) => lineSegments(part.map((n, i) => Number.isFinite(n) ? `${x(i)},${y(n)}` : null)).map(points => `<polyline class="c-flow-${j ? "institution" : "foreign"}" points="${points}"/>`).join("")).join("")}<text x="35" y="195">${date(rows[0]?.date)}</text><text x="885" y="195" text-anchor="end">${date(rows.at(-1)?.date)}</text><text x="900" y="35">${fmt(high)}</text><text x="900" y="165">${fmt(low)}</text></svg>`;
}
function renderFlows() {
  if (!state.detail || !$("chartFlowContent")) return;
  const rows = alignedFlows(state.detail.record).slice(-state.period), metrics = { foreign: flowMetrics(alignedFlows(state.detail.record), "foreign"), institution: flowMetrics(alignedFlows(state.detail.record), "institution") }, gross = state.gross.get(state.selected), grossMap = new Map((gross?.rows || []).map(r => [r.date, r]));
  $("chartFlowContent").innerHTML = `<p class="c-meta">수급 기준 ${date(rows.at(-1)?.date)} · 확인 ${new Date(state.detail.record.flowFetchedAt || state.detail.record.fetchedAt).toLocaleString("ko-KR", { timeZone: "Asia/Seoul" })}</p><div class="c-flow-cards">${["foreign", "institution"].map(field => { const m = metrics[field], p = m.periods[state.period], name = field === "foreign" ? "외국인" : "기관"; return `<article><span>${name} · 최근 ${state.period}거래일</span><strong class="c-${tone(p.net)}">${signed(p.net)}<small>주 순매수</small></strong><p>${esc(streak(m))}</p><dl><div><dt>순매수일 합계</dt><dd>${fmt(p.positiveNet)}주</dd></div><div><dt>순매도일 합계</dt><dd>${fmt(p.negativeNet)}주</dd></div><div><dt>자료 확인</dt><dd>${p.known}/${state.period}거래일</dd></div></dl></article>`; }).join("")}</div><div class="c-flow-heading"><b>구간 시작일 대비 누적 순매수</b><span><i class="c-dot-foreign"></i>외국인 <i class="c-dot-institution"></i>기관</span></div><div class="r-table-wrap">${flowChart(rows)}</div><p class="c-meta">누락된 날 이후의 누적선은 표시하지 않습니다. 양수·음수 일별 순매수 합계는 총매수·총매도량과 다릅니다.</p>
    <div class="c-gross-note">${gross?.available ? `KIS 총매수·총매도 원수량 ${gross.rows.length}거래일 확인 · 정정 가능한 제공처 수량입니다.` : gross?.message || (state.grossAvailable ? "총매수·총매도 원수량은 아래 KIS 조회 버튼으로 확인할 수 있습니다." : "총매수·총매도 원수량은 기존 KIS 연결이 필요합니다. 공개 순매수량은 위에 표시됩니다.")}</div>
    ${state.flowMode === "gross" && gross?.available ? `<div class="c-gross-totals">${["foreign", "institution"].map(field => { const part = rows.map(r => grossMap.get(r.date)), complete = rows.length === state.period && part.every(r => Number.isFinite(r?.[`${field}Buy`]) && Number.isFinite(r?.[`${field}Sell`])); return `<p><b>${field === "foreign" ? "외국인" : "기관"} ${state.period}일 총수량</b> 매수 ${complete ? fmt(part.reduce((s, r) => s + r[`${field}Buy`], 0)) : "미확인"}주 · 매도 ${complete ? fmt(part.reduce((s, r) => s + r[`${field}Sell`], 0)) : "미확인"}주</p>`; }).join("")}</div>` : ""}
    <details class="c-daily-flow"><summary>일별 ${state.flowMode === "gross" ? "총매수·총매도" : "순매수"} 수량 ${rows.length}거래일 펼치기</summary><div class="r-table-wrap"><table class="r-table"><thead><tr><th>거래일</th>${state.flowMode === "gross" ? "<th>외국인 매수 (주)</th><th>외국인 매도 (주)</th><th>기관 매수 (주)</th><th>기관 매도 (주)</th>" : "<th>외국인 순매수 (주)</th><th>기관 순매수 (주)</th>"}</tr></thead><tbody>${[...rows].reverse().map(r => `<tr><td>${date(r.date)}</td>${state.flowMode === "gross" ? ["foreignBuy", "foreignSell", "institutionBuy", "institutionSell"].map(k => `<td>${fmt(grossMap.get(r.date)?.[k])}</td>`).join("") : `<td class="c-${tone(r.foreign)}">${signed(r.foreign)}</td><td class="c-${tone(r.institution)}">${signed(r.institution)}</td>`}</tr>`).join("")}</tbody></table></div></details>`;
}
function renderDetail() {
  if (!state.detail) return;
  const { stock, record, analysis } = state.detail, setup = analysis.setups[$("chartWidth").value];
  $("chartDetail").innerHTML = `<div class="r-section-head"><div><span class="r-kicker">${esc(stock.market)} · ${esc(stock.code)} · ${date(analysis.asOf)}</span><h2>${stockLink(stock)}</h2><p>${analysis.issues.length ? esc(analysis.issues.join(" · ")) : "완료 일봉과 동일 거래일 수급을 비교합니다."}</p></div><div class="r-inline"><button id="chartDetailCsv" class="r-button">일봉·수급 CSV</button><button id="chartRefreshOne" class="r-button r-button-primary" ${state.refreshing ? "disabled" : ""}>${state.refreshing ? "확인 중" : "이 종목 새로고침"}</button></div></div>
    <div class="c-detail-metrics">${[["완료 종가", `${fmt(analysis.close)}원`], ["박스 지지선", setup ? `${fmt(setup.support)}원` : "박스 미확인"], ["박스 저항선", setup ? `${fmt(setup.resistance)}원` : "박스 미확인"], ["상승 조건 점수", setup ? `${setup.score} / 100` : "집계 대상 아님"]].map(([a, b]) => `<div><span>${a}</span><strong>${b}</strong></div>`).join("")}</div>
    <div class="c-chart-legend"><span class="c-support-key">박스 지지선</span><span class="c-resistance-key">박스 저항선</span><span class="c-ma20-key">20일선</span><span class="c-ma60-key">60일선</span><small>완료 일봉 ${analysis.barsCount}개 · 최신 최대 100개 표시</small></div><div class="r-table-wrap c-chart-wrap">${candles(record, setup)}</div>
    <div class="c-conditions"><div><h3>${setup ? `${setup.days}거래일 박스 · ${labels[setup.state]}` : "현재 선택한 폭에서는 20거래일 박스권이 확인되지 않았습니다."}</h3><p>${setup ? `${date(setup.start)}~${date(setup.end)} · 폭 ${fmt(setup.widthPct, 2)}% · 지지 ${setup.lowerTouches}회 / 저항 ${setup.upperTouches}회 · 지지선까지 ${pct(setup.supportDistancePct)} · 저항선까지 ${pct(setup.resistanceDistancePct)}` : "전체 종목의 일봉과 수급은 계속 확인할 수 있습니다."}</p><p>${setup?.upward ? "추세·수급 조건을 충족한 상승 우위 관찰 후보입니다." : "상승 우위 후보 조건을 충족하지 않았거나 추가 확인이 필요한 상태입니다."}</p></div><ul>${(setup?.conditions || []).map(c => `<li data-passed="${c.passed}"><span>${c.passed ? "✓" : "·"}</span>${esc(c.label)}<b>${c.passed ? c.points : 0}/${c.points}</b></li>`).join("")}</ul></div>
    <div class="c-flow-controls"><div><span class="r-kicker">FOREIGN & INSTITUTIONAL FLOWS</span><h3>누적 수급과 연속 순매수·매도</h3></div><label>기간 <select id="chartFlowPeriod"><option value="5" ${state.period === 5 ? "selected" : ""}>5거래일</option><option value="20" ${state.period === 20 ? "selected" : ""}>20거래일</option><option value="60" ${state.period === 60 ? "selected" : ""}>60거래일</option></select></label><label>수량 구분 <select id="chartFlowMode"><option value="net" ${state.flowMode === "net" ? "selected" : ""}>순매수량</option><option value="gross" ${state.flowMode === "gross" ? "selected" : ""}>총매수·총매도(KIS)</option></select></label><button id="chartGross" class="r-button" ${!state.grossAvailable ? "disabled" : ""}>총매수·총매도량 조회</button></div><div id="chartFlowContent"></div><p class="r-footnote">기술적 조건에 따른 관찰 분류이며 미래 상승 확률을 추정하지 않습니다. 지지선 이탈 여부와 실제 수급 변화를 함께 확인하세요.</p>`;
  renderFlows();
}
async function select(code, scroll = true) {
  const sequence = ++state.sequence; state.selected = code; renderRows();
  if (state.details.has(code)) { state.detail = state.details.get(code); renderDetail(); if (scroll) $("chartDetail").scrollIntoView({ behavior: "smooth" }); return; }
  state.detail = null; $("chartDetail").innerHTML = '<div class="r-empty" role="status">저장된 일봉과 수급을 불러옵니다.</div>'; if (scroll) $("chartDetail").scrollIntoView({ behavior: "smooth" });
  try { const data = await api(`/stock?code=${encodeURIComponent(code)}`); if (sequence !== state.sequence) return; state.detail = data; state.details.set(code, data); if (state.details.size > 8) state.details.delete(state.details.keys().next().value); renderDetail(); }
  catch (error) { if (sequence === state.sequence) { state.detail = null; $("chartDetail").innerHTML = `<div class="r-empty"><b>${esc(error.message)}</b><button class="r-button" data-chart-retry="${esc(code)}">이 종목 다시 조회</button></div>`; } }
}
async function load() {
  if (state.loading) return state.loading;
  $("chartReload").disabled = true;
  state.loading = (async () => {
    try { const data = await api(""); if (state.snapshot.generatedAt !== data.snapshot.generatedAt) { state.details.clear(); state.detail = null; } state.directory = data.directory.stocks; state.snapshot = data.snapshot; state.grossAvailable = data.grossFlowAvailable; state.loaded = true; renderStats(); renderRows();
      notice(`${state.directory.length.toLocaleString("ko-KR")}종목 전체를 비교했습니다. 완료 일봉 ${state.snapshot.available.toLocaleString("ko-KR")}종목 · 연결 보류 ${state.snapshot.failures.length}종목. 박스 기간·폭과 수급 조건을 조절해 보세요.`);
      if (!state.detail && state.rows[0]) await select(state.rows[0].code, false);
    } catch (error) { notice(`${error.message} · 기존 분석과 필터를 유지합니다.`, true); }
    finally { $("chartReload").disabled = false; }
  })();
  try { await state.loading; } finally { state.loading = null; }
}
async function refreshOne(code = state.selected) {
  if (!code || state.refreshing) return;
  const sequence = ++state.sequence; state.refreshing = true; renderDetail();
  try { const data = await api("/refresh", { code }); if (sequence !== state.sequence) return; state.detail = data; state.selected = code; state.details.set(code, data); state.snapshot.records[code] = data.analysis; renderStats(); renderRows(); notice(`${data.stock.name}의 완료 일봉과 수급을 갱신했습니다.${data.record.issues.length ? ` ${data.record.issues.join(" · ")}` : ""}`); }
  catch (error) { notice(`${error.message} · 기존 가격과 수급 자료를 유지합니다.`, true); }
  finally { state.refreshing = false; if (state.detail?.stock.code === state.selected) renderDetail(); }
}
async function grossFlows() {
  const code = state.selected; if (!code || !state.grossAvailable) return;
  $("chartGross").disabled = true;
  try { const data = await api(`/investors?code=${encodeURIComponent(code)}`); state.gross.set(code, data); if (state.selected === code) { state.flowMode = "gross"; renderDetail(); } }
  catch (error) { notice(`${error.message} · 공개 순매수 자료는 유지합니다.`, true); }
  finally { if (state.selected === code && $("chartGross")) $("chartGross").disabled = !state.grossAvailable; }
}
function download(name, headers, rows) { const url = URL.createObjectURL(new Blob([csvText(headers, rows)], { type: "text/csv;charset=utf-8" })), a = document.createElement("a"); a.href = url; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); }
root.addEventListener("click", e => {
  const choice = e.target.closest("[data-chart-select]"); if (choice) select(choice.dataset.chartSelect);
  const row = e.target.closest("[data-chart-row]"); if (row && !e.target.closest("a,button")) select(row.dataset.chartRow);
  const page = e.target.closest("[data-chart-page]"); if (page && !page.disabled) { state.page = +page.dataset.chartPage; renderRows(); }
  const retry = e.target.closest("[data-chart-retry]"); if (retry) { state.selected = retry.dataset.chartRetry; refreshOne(retry.dataset.chartRetry); }
  if (e.target.closest("#chartRefreshOne")) refreshOne();
  if (e.target.closest("#chartGross")) grossFlows();
  if (e.target.closest("#chartDetailCsv") && state.detail) { const flows = new Map(alignedFlows(state.detail.record).map(r => [r.date, r])); download(`chart-${state.selected}.csv`, ["거래일", "시가", "고가", "저가", "종가", "거래량(주)", "외국인 순매수(주)", "기관 순매수(주)"], unpackChart(state.detail.record).map(b => [b.date, b.open, b.high, b.low, b.close, b.volume, flows.get(b.date)?.foreign, flows.get(b.date)?.institution])); }
});
root.addEventListener("change", e => { if (e.target.id === "chartFlowPeriod") { state.period = +e.target.value; renderFlows(); } else if (e.target.id === "chartFlowMode") { state.flowMode = e.target.value; renderFlows(); } });
for (const id of ["chartMarket", "chartView", "chartMinDays", "chartWidth", "chartFlowFilter", "chartSort"]) $(id).addEventListener("change", () => { state.page = 1; renderStats(); renderRows(); if (id === "chartWidth") renderDetail(); });
let timer; $("chartSearch").addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(() => { state.page = 1; renderRows(); }, 120); });
$("chartReload").addEventListener("click", load);
$("chartTheme").addEventListener("click", () => { const light = $("chartApp").dataset.theme === "dark"; $("chartApp").dataset.theme = light ? "light" : "dark"; $("chartTheme").textContent = light ? "다크 모드" : "라이트 모드"; });
$("chartExport").addEventListener("click", () => download("chart-screen.csv", ["시장", "종목", "코드", "완료 거래일", "종가", "분류", "점수", "박스 거래일 수", "지지선", "저항선", "박스 폭 %", "외국인 20일 순매수(주)", "기관 20일 순매수(주)", "외국인 연속", "기관 연속", "확인 사항", "네이버페이증권"], state.rows.map(r => [r.market, r.name, r.code, r.asOf, r.close, r.upward ? "상승 우위" : r.setup ? labels[r.setup.state] : "박스 미충족", r.setup?.score, r.setup?.days, r.setup?.support, r.setup?.resistance, r.setup?.widthPct, r.flows?.foreign.periods[20].net, r.flows?.institution.periods[20].net, streak(r.flows?.foreign), streak(r.flows?.institution), r.issues?.join(" / "), r.url])));
window.addEventListener("ff:charts-open", () => { if (!state.loaded) load(); });
window.addEventListener("ff:access-changed", () => { if (document.getElementById("chartsTab").getAttribute("aria-selected") === "true") load(); });
if (document.getElementById("chartsTab").getAttribute("aria-selected") === "true") load();
