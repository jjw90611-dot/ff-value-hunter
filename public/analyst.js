import { parseThemeCsv, scoreUniverse, number } from "./radar-engine.js";

const $ = id => document.getElementById(id);
const escape = value => String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]));
const fmt = (value, digits = 0) => number(value) === null ? "—" : Number(value).toLocaleString("ko-KR", { maximumFractionDigits: digits });
const signed = (value, suffix = "%") => number(value) === null ? "미확인" : `${value > 0 ? "+" : ""}${fmt(value, 2)}${suffix}`;
const won = value => number(value) === null ? "미확인" : `${fmt(value)}원`;
const compactWon = value => number(value) === null ? "미확인" : value >= 1e12 ? `${fmt(value / 1e12, 2)}조원` : `${fmt(value / 1e8, 0)}억원`;
const date = value => /^\d{8}$/.test(value || "") ? `${value.slice(0, 4)}.${value.slice(4, 6)}.${value.slice(6)}` : value || "미확인";
const time = value => value && Number.isFinite(new Date(value).getTime()) ? new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", dateStyle: "short", timeStyle: "short" }).format(new Date(value)) : "미확인";
const state = { initialized: false, runningScan: false, cancelScan: false, mapping: [], marketStocks: null, liquid: [], snapshots: new Map(), currentStage: "flow" };

$("analystPanel").innerHTML = `
  <div class="radar-app" id="analystApp" data-theme="dark">
    <header class="r-header"><div class="r-brand"><svg viewBox="0 0 40 40" fill="none" aria-hidden="true"><circle cx="20" cy="20" r="16"/><circle cx="20" cy="20" r="10"/><circle cx="20" cy="20" r="4"/><path d="M20 2v36M2 20h36M20 20 31 9"/></svg><div><span class="r-kicker">THEME SCANNER · STOCK ANALYST</span><h1>종목 분석기</h1><p>KIS 수급 테마를 찾고 종목별 근거를 비교합니다.</p></div></div><div class="r-header-tools"><span id="analystProvider" class="r-source">KIS 연결 확인 중</span><button class="r-icon-button" id="analystThemeToggle">라이트 모드</button></div></header>
    <div class="r-content analyst-content">
      <div class="analyst-steps" role="tablist" aria-label="종목 분석 단계"><button id="analystStepFlow" class="active" role="tab" aria-selected="true">STEP 1 · 수급 테마 검색</button><button id="analystStepStock" role="tab" aria-selected="false">STEP 2 · 종목 분석</button></div>
      <div id="analystMessage" class="r-message" role="status" aria-live="polite" hidden></div>
      <section id="analystFlowView" class="r-section analyst-stage">
        <div class="analyst-banner analyst-banner-flow"><span class="r-kicker">FOLLOW THE MONEY</span><h2>수급 테마 검색</h2><p>선택한 KIS 종목군의 완료 일봉·거래량·외국인/기관 수급을 비교합니다.</p></div>
        <div class="analyst-controls">
          <label class="r-field">스캔 범위<select id="analystScope"><option value="market">전체시장 KOSPI·KOSDAQ</option><option value="combined">등록 테마 + 거래대금 상위 30</option><option value="themes">등록 테마 종목</option><option value="liquid">거래대금 상위 30</option></select></label>
          <label class="r-field analyst-range">5거래일 상승률 최소 <b id="analystReturnLabel">0%</b><input id="analystReturnMin" type="range" min="0" max="30" step="1" value="0"></label>
          <label class="r-field analyst-range">거래량 배수 최소 <b id="analystVolumeLabel">1.5배</b><input id="analystVolumeMin" type="range" min="1" max="5" step="0.1" value="1.5"></label>
          <label class="r-field">연속 상승일 최소<select id="analystRiseDays"><option value="0">제한 없음</option><option value="1">1일</option><option value="2" selected>2일</option><option value="3">3일</option><option value="4">4일</option><option value="5">5일</option></select></label>
          <label class="r-field">시가총액 최소 (억원)<input id="analystMarketCap" type="number" min="0" max="10000000" step="100" value="1000"></label>
          <label class="r-field">5일 외국인+기관 순매수 최소 (주)<input id="analystFlowMin" type="number" min="0" max="1000000000" step="1000" value="0"></label>
          <label class="r-field">조회 종목 수 상한<input id="analystLimit" type="number" min="1" max="1200" step="50" value="1200"></label>
        </div>
        <div class="analyst-action-row"><p>전체시장 모드는 공식 KOSPI·KOSDAQ 목록에서 최대 1,200종목을 KIS로 확인합니다. 시가총액 기준으로 사전 범위를 좁힙니다. 조회 중 진행률을 표시하며 화면에는 상위 100개, CSV에는 전체 결과를 담습니다.</p><button id="analystScan" class="r-button r-button-primary">수급 테마 검색</button><button id="analystStop" class="r-button" hidden>현재 조회 후 중지</button></div>
        <div id="analystProgress" class="r-progress" hidden><div><b id="analystProgressText">스캔 준비</b><span id="analystProgressPct">0%</span></div><progress id="analystProgressBar" value="0" max="100" aria-label="수급 테마 스캔 진행률"></progress></div>
        <div class="analyst-stat-grid" id="analystStats"><div class="r-mini-card"><span>조회 후보</span><b>—</b><small>KIS 일봉 요청 전</small></div><div class="r-mini-card"><span>데이터 확인</span><b>—</b><small>완료 일봉·수급</small></div><div class="r-mini-card"><span>조건 충족</span><b>—</b><small>선택한 기준</small></div><div class="r-mini-card"><span>테마 확인</span><b>—</b><small>등록 테마 비교</small></div></div>
        <div class="r-section-head analyst-results-head"><div><span class="r-kicker">MONEY FLOW</span><h2>수급이 모인 테마</h2><p id="analystThemeMeta">스캔을 완료하면 테마별 거래대금과 상승 비중을 비교합니다.</p></div></div>
        <div id="analystThemes" class="r-theme-grid"><div class="r-empty"><b>아직 테마 스캔을 하지 않았습니다.</b><p>검색을 누르면 선택 범위에서 실제 KIS 데이터를 수집합니다.</p></div></div>
        <div class="r-section-head analyst-results-head"><div><span class="r-kicker">STOCK CANDIDATES</span><h2>대장 후보 · 관련 종목</h2><p id="analystStockMeta">테마 내 거래대금과 가격 흐름을 기준으로 후보를 정리합니다.</p></div><button id="analystExport" class="r-button r-button-quiet" disabled>후보 CSV</button></div>
        <div class="r-table-wrap"><table class="r-table analyst-table"><thead><tr><th>종목 · 테마</th><th>5일 등락</th><th>거래량 배수</th><th>연속 상승</th><th>시가총액</th><th>외국인 / 기관 5일 (주)</th><th>후보 구분</th><th>분석</th></tr></thead><tbody id="analystRows"><tr><td colspan="8" class="r-table-empty">검색 후 후보를 표시합니다.</td></tr></tbody></table></div>
        <details id="analystErrors" class="r-errors" hidden><summary>조회 오류 상세</summary><ul id="analystErrorList"></ul></details>
        <p class="r-footnote">테마 점수는 같은 조회일의 등록 종목 중 거래량 확대·상승 종목 비중·외국인/기관 동반 순매수를 요약합니다. 수급 데이터는 KIS 제공 잠정 수량이며 테마 분류와 대장 후보는 보조 기준입니다.</p>
      </section>
      <section id="analystStockView" class="r-section analyst-stage" hidden>
        <div class="analyst-banner analyst-banner-stock"><span class="r-kicker">EVIDENCE BEFORE OPINION</span><h2>종목 분석</h2><p>최근 가격·수급, 실적·공시·뉴스를 세 관점으로 나눠 근거와 함께 확인합니다.</p></div>
        <div class="analyst-input-card"><label for="analystCodes">기업명 또는 종목코드 <small>여러 종목은 쉼표나 줄바꿈으로 구분 · 한 번에 최대 5개</small></label><textarea id="analystCodes" rows="3" placeholder="예: SK이노베이션\n005930"></textarea><div class="analyst-action-row"><p>이름은 KIS 종목 검색으로 코드에 연결합니다. 연결된 AI 설정이 있으면 사용하고, 없으면 기존 KIS 근거 규칙 분석으로 실행합니다.</p><button id="analystRun" class="r-button r-button-primary">3인 분석 시작</button></div></div>
        <div id="analystStockProgress" class="r-progress" hidden><div><b id="analystStockProgressText">분석 준비</b><span id="analystStockProgressPct">0%</span></div><progress id="analystStockProgressBar" value="0" max="100" aria-label="종목 분석 진행률"></progress></div>
        <div id="analystReports" class="analyst-reports"><div class="r-empty"><b>분석할 종목을 입력하거나 STEP 1 결과에서 종목을 선택하세요.</b><p>시장·기업 자료가 확인되지 않으면 미확인으로 표시합니다.</p></div></div>
      </section>
    </div>
  </div>`;

function headers() {
  const key = document.getElementById("accessKey")?.value.trim() || sessionStorage.getItem("ff_access_key") || "";
  return key ? { "x-app-key": key } : {};
}
async function api(path, payload) {
  const init = { method: payload ? "POST" : "GET", headers: headers(), cache: "no-store", signal: AbortSignal.timeout(path === "/ai" ? 95_000 : 80_000) };
  if (payload) { init.headers["content-type"] = "application/json"; init.body = JSON.stringify(payload); }
  const response = await fetch(path, init), data = await response.json().catch(() => null);
  if (!response.ok || !data?.ok) throw new Error(data?.error || `요청 실패 (HTTP ${response.status})`);
  return data;
}
function say(text, error = false) { $("analystMessage").textContent = text; $("analystMessage").hidden = !text; $("analystMessage").classList.toggle("r-message-error", error); }
function stage(name) {
  state.currentStage = name;
  const flow = name === "flow";
  $("analystFlowView").hidden = !flow; $("analystStockView").hidden = flow;
  for (const [id, selected] of [["analystStepFlow", flow], ["analystStepStock", !flow]]) { $(id).classList.toggle("active", selected); $(id).setAttribute("aria-selected", String(selected)); }
  say("");
}
function risingStreak(stock) {
  const bars = stock.series || []; let count = 0;
  for (let i = bars.length - 1; i > 0 && bars[i].close > bars[i - 1].close; i--) count++;
  return count;
}
function filterSettings() {
  return { returnMin: Number($("analystReturnMin").value), volumeMin: Number($("analystVolumeMin").value), riseDays: Number($("analystRiseDays").value), marketCap: Number($("analystMarketCap").value || 0) * 1e8, flowMin: Number($("analystFlowMin").value || 0) };
}
function passes(stock, filter) {
  const flow = number(stock.flow?.foreign5) === null || number(stock.flow?.institution5) === null ? null : stock.flow.foreign5 + stock.flow.institution5;
  return number(stock.return5) !== null && stock.return5 >= filter.returnMin
    && number(stock.volumeRatio) !== null && stock.volumeRatio >= filter.volumeMin
    && (filter.riseDays === 0 || risingStreak(stock) >= filter.riseDays)
    && number(stock.marketCap) !== null && stock.marketCap >= filter.marketCap
    && flow !== null && flow >= filter.flowMin;
}
function enrichedRows() {
  const filter = filterSettings();
  return [...state.snapshots.values()].map(stock => {
    const themes = [...new Set(state.mapping.filter(row => row.code === stock.code).map(row => row.theme))];
    return { ...stock, themes, risingDays: risingStreak(stock), flowTotal: number(stock.flow?.foreign5) === null || number(stock.flow?.institution5) === null ? null : stock.flow.foreign5 + stock.flow.institution5, passes: passes(stock, filter) };
  }).sort((a, b) => Number(b.passes) - Number(a.passes) || (b.value ?? -1) - (a.value ?? -1));
}
function renderResults(errors = []) {
  const rows = enrichedRows(), qualified = rows.filter(row => row.passes), scored = scoreUniverse(rows, state.mapping), themes = scored.themes.filter(item => item.count).slice(0, 12);
  const leaders = new Set();
  $("analystStats").innerHTML = [["조회 후보", rows.length, "이번 스캔 범위"], ["데이터 확인", rows.filter(row => row.series?.length && row.flow?.complete).length, "일봉·20일 수급 보유"], ["조건 충족", qualified.length, "현재 설정 기준"], ["테마 확인", themes.filter(item => item.score !== null).length, "2개 이상 비교자료"]].map(([label, value, detail]) => `<div class="r-mini-card"><span>${label}</span><b>${fmt(value)}종목</b><small>${detail}</small></div>`).join("");
  $("analystThemeMeta").textContent = themes.length ? `${themes.length}개 등록 테마 · 조회 ${time(rows.at(-1)?.fetchedAt)} KST · 같은 날짜 자료를 우선 비교` : "조회된 테마 연결이 없습니다.";
  $("analystThemes").innerHTML = themes.map(theme => {
    const members = qualified.filter(row => row.themes.includes(theme.name)).sort((a, b) => (b.value ?? -1) - (a.value ?? -1));
    const leader = members[0];
    if (leader) leaders.add(leader.code);
    return `<article class="r-theme-card ${theme.change > 0 ? "r-up" : theme.change < 0 ? "r-down" : ""}"><div><span>${theme.rank ? `${theme.rank}위` : "부분 확인"}</span><small>${theme.count}/${theme.total}종목 자료</small></div><h3>${escape(theme.name)}</h3><strong>${signed(theme.change)}</strong><div class="r-theme-footer"><span>거래대금 ${compactWon(theme.value)}</span><b>${theme.score === null ? "점수 미확인" : `${fmt(theme.score, 1)}점`}</b></div><small>상승 비중 ${theme.breadth === null ? "미확인" : `${fmt(theme.breadth, 1)}%`} · 거래량 배수 ${theme.valueRatio === null ? "미확인" : `${fmt(theme.valueRatio, 2)}배`}</small><small>${leader ? `대장 후보 ${escape(leader.name)} · ${compactWon(leader.value)}` : "현재 필터 통과 대장 후보 없음"}</small>${members.length > 1 ? `<small>관련 후보 ${members.slice(1, 4).map(item => escape(item.name)).join(" · ")}</small>` : ""}</article>`;
  }).join("") || `<div class="r-empty"><b>테마별 비교자료가 부족합니다.</b><p>테마 연결 종목을 더 스캔하거나 조회 오류를 확인하세요.</p></div>`;
  const visible = rows.slice(0, 100);
  $("analystStockMeta").textContent = `${qualified.length}개 조건 충족 · ${rows.length - qualified.length}개 제외/미확인 · 상위 ${visible.length}/${rows.length}개 표시 · 거래대금 기준 대장 후보`;
  $("analystRows").innerHTML = visible.map(stock => `<tr><td><b>${escape(stock.name)}</b><small>${escape(stock.code)} · ${escape(stock.themes.join(" · ") || "등록 테마 없음")}</small></td><td class="${stock.return5 > 0 ? "r-up" : stock.return5 < 0 ? "r-down" : ""}">${signed(stock.return5)}</td><td>${stock.volumeRatio === null ? "미확인" : `${fmt(stock.volumeRatio, 2)}배`}</td><td>${fmt(stock.risingDays)}일</td><td>${compactWon(stock.marketCap)}</td><td><span class="${(stock.flowTotal ?? 0) >= 0 ? "r-up" : "r-down"}">${signed(stock.flow?.foreign5, "주")}</span><small>기관 ${signed(stock.flow?.institution5, "주")}</small></td><td><span class="r-tag ${stock.passes ? "" : "r-risk-tag"}">${stock.passes ? leaders.has(stock.code) ? "대장 후보" : stock.themes.length ? "조건 충족" : "조건 충족 · 미분류" : "조건 미충족/자료부족"}</span></td><td><button class="r-button analyst-open-stock" data-stock-code="${escape(stock.code)}" data-stock-name="${escape(stock.name)}">분석</button></td></tr>`).join("") || `<tr><td colspan="8" class="r-table-empty">검색 결과가 없습니다.</td></tr>`;
  $("analystExport").disabled = !rows.length;
  $("analystErrors").hidden = !errors.length; $("analystErrorList").innerHTML = errors.map(error => `<li>${escape(error)}</li>`).join("");
}
async function buildCandidates(mode) {
  const registered = [...new Map(state.mapping.map(item => [item.code, { code: item.code, name: item.name, source: "등록 테마" }])).values()];
  const limit = Math.max(1, Math.min(1200, Number($("analystLimit").value) || 1200));
  if (mode === "market") {
    if (!state.marketStocks) {
      $("analystProgressText").textContent = "KOSPI·KOSDAQ 전체 종목 목록 준비 중";
      const data = await api("/api/screener/discovery");
      state.marketStocks = (data.stocks || []).filter(item => ["KOSPI", "KOSDAQ"].includes(item.market) && !item.risk?.suspended && !item.risk?.liquidation && !item.risk?.managed && !item.risk?.spac && !item.risk?.preferred);
    }
    const minimum = filterSettings().marketCap;
    return [...state.marketStocks].filter(item => number(item.marketCap) === null || item.marketCap >= minimum)
      .sort((a, b) => (b.marketCap ?? -1) - (a.marketCap ?? -1) || a.code.localeCompare(b.code))
      .slice(0, limit).map(item => ({ code: item.code, name: item.name, market: item.market, marketCap: item.marketCap, source: "전체시장" }));
  }
  if (mode !== "themes" && !state.liquid.length) {
    $("analystProgressText").textContent = "KIS 거래대금 상위 종목 목록 조회 중";
    state.liquid = (await api("/api/radar/universe")).stocks;
  }
  const liquid = state.liquid;
  const source = mode === "themes" ? registered : mode === "liquid" ? liquid.map(item => ({ ...item, source: "거래대금 상위" })) : [...registered, ...liquid.map(item => ({ ...item, source: "거래대금 상위" }))];
  return [...new Map(source.map(item => [item.code, item])).values()].slice(0, limit);
}
async function scan() {
  if (state.runningScan) return;
  state.runningScan = true; state.cancelScan = false; state.snapshots.clear();
  $("analystScan").disabled = true; $("analystScope").disabled = true; $("analystStop").hidden = false; $("analystProgress").hidden = false; $("analystErrors").hidden = true;
  const errors = []; let completed = 0, fetched = 0;
  try {
    const status = await api("/api/radar/status");
    if (!status.kis) throw new Error("KIS_APP_KEY와 KIS_APP_SECRET 연결이 필요합니다.");
    const mode = $("analystScope").value;
    const queue = await buildCandidates(mode);
    if (!queue.length) throw new Error("스캔할 종목이 없습니다. 테마 구성 또는 KIS 연결을 확인하세요.");
    $("analystProgressBar").value = 0; $("analystProgressPct").textContent = "0%";
    let nextIndex = 0;
    await Promise.all(Array.from({ length: Math.min(4, queue.length) }, async () => {
      while (!state.cancelScan && nextIndex < queue.length) {
        const index = nextIndex++, candidate = queue[index];
        $("analystProgressText").textContent = `${candidate.name} (${candidate.code}) 조회 중 · ${fetched}/${queue.length}`;
        try {
          const data = await api(`/api/radar/stocks/${candidate.code}`);
          state.snapshots.set(candidate.code, { ...data.stock, name: data.stock.name === candidate.code ? candidate.name : data.stock.name });
          completed++;
        } catch (error) { errors.push(`${candidate.name} (${candidate.code}): ${error.message}`); }
        fetched++;
        const pct = Math.round(fetched / queue.length * 100);
        $("analystProgressBar").value = pct; $("analystProgressPct").textContent = `${pct}%`;
        if (fetched % 10 === 0 || fetched === queue.length) renderResults(errors);
      }
    }));
    $("analystProgressText").textContent = `${state.cancelScan ? "중지됨" : "검색 완료"} · 성공 ${completed} · 오류 ${errors.length} · 전체 ${queue.length}`;
    if (!completed) say("시세·수급 자료를 가져오지 못했습니다. 접속키와 KIS 연결 상태를 확인하세요.", true);
  } catch (error) { say(error.message, true); $("analystProgressText").textContent = "검색을 시작하지 못했습니다."; }
  finally { state.runningScan = false; $("analystScan").disabled = false; $("analystScope").disabled = false; $("analystStop").hidden = true; renderResults(errors); }
}

function normalizedName(value) { return String(value || "").replace(/\s+/g, "").toLocaleLowerCase("ko-KR"); }
async function resolveCode(value) {
  const query = value.trim();
  if (/^\d{6}$/.test(query)) return { code: query, name: query };
  const result = await api(`/api/search-stocks?q=${encodeURIComponent(query)}&limit=10`);
  const items = result.items || [], exact = items.find(item => normalizedName(item.name) === normalizedName(query) || normalizedName(item.englishName) === normalizedName(query));
  const found = exact || items[0];
  if (!found?.code) throw new Error(`종목을 찾지 못했습니다: ${query}`);
  return found;
}
function contextMarkup(data) {
  const safeHref = value => { try { const url = new URL(value); return url.protocol === "https:" ? escape(url.href) : "#"; } catch { return "#"; } };
  const earnings = (data.financials || []).map(item => `<p>${escape(date(item.period))} · 매출 ${fmt(item.revenue)} · 영업이익 ${fmt(item.operatingIncome)} · 순이익 ${fmt(item.netIncome)}</p>`).join("") || `<p>확인된 연간 손익 자료가 없습니다.</p>`;
  const disclosures = (data.disclosures?.items || []).slice(0, 5).map(item => `<p><a href="https://dart.fss.or.kr/dsaf001/main.do?rcpNo=${/^\d+$/.test(item.receiptNo || "") ? item.receiptNo : ""}" target="_blank" rel="noopener noreferrer">${escape(item.title)}</a><small>${escape(date(item.date))}</small></p>`).join("") || `<p>${escape(data.disclosures?.message || "확인된 위험 키워드 공시 없음 · 전체 공시를 의미하지 않음")}</p>`;
  const news = (data.news?.headlines || []).slice(0, 5).map(item => `<p><a href="${safeHref(item.link)}" target="_blank" rel="noopener noreferrer">${escape(item.title)}</a><small>${escape(time(item.pubDate))}</small></p>`).join("") || `<p>확인된 위험 키워드 뉴스 제목 없음 · 일반 뉴스 전체를 뜻하지 않음</p>`;
  return `<div class="analyst-context-grid"><article class="r-card"><h4>최근 연간 실적 · KIS</h4>${earnings}</article><article class="r-card"><h4>위험 키워드 공시 · OpenDART</h4>${disclosures}</article><article class="r-card"><h4>위험 키워드 뉴스 · Google News</h4>${news}</article></div><p class="r-footnote">${escape((data.missing || []).join(" · ") || "표시 자료의 전체 원문과 관련성을 별도로 확인하세요.")}</p>`;
}
function reportCard(analysis) {
  const report = analysis.report, factMap = new Map((analysis.facts || []).map(fact => [fact.id, fact]));
  const notes = values => (values || []).map(note => `<li>${escape(note.text)}<small>${(note.evidenceIds || []).map(id => { const fact = factMap.get(id); if (!fact) return "근거 확인 불가"; const value = typeof fact.value === "object" ? JSON.stringify(fact.value) : fact.value; return `${escape(fact.label)}: ${escape(value)}${escape(fact.unit || "")}`; }).join(" · ")}</small></li>`).join("") || `<li>자료가 부족해 확인된 관찰이 없습니다.</li>`;
  const angle = analysis.role === "technical" ? "단기 · 1~4주 차트" : analysis.role === "business" ? "중장기 · 기업 자료" : "수급 · 단기/중기 흐름";
  const method = analysis.method === "rules" ? "KIS 데이터 · 근거 규칙 분석" : analysis.method === "llm" ? `${escape(analysis.model || "연결 AI")} · 생성형 분석` : "분석 API 조회 실패";
  return `<article class="r-card analyst-expert-card"><div class="analyst-expert-head"><div><span class="r-kicker">${escape(angle)}</span><h3>${escape(analysis.title)}</h3></div><span class="r-tag">${escape(report.stance)}</span></div><h4>관찰 근거</h4><ul>${notes(report.observations)}</ul><h4>위험 요인</h4><ul class="analyst-risk-list">${notes(report.risks)}</ul><h4>추가 확인</h4><ul>${(report.checks || []).map(text => `<li>${escape(text)}</li>`).join("") || "<li>추가 확인 항목 없음</li>"}</ul><p class="r-footnote">${method} · 기준 ${escape(date(analysis.asOf))} · 생성 ${escape(time(analysis.generatedAt))}</p></article>`;
}
function stockShell(stock, market, quote = {}) {
  const themes = [...new Set(state.mapping.filter(item => item.code === stock.code).map(item => item.theme))];
  const price = quote.price ?? stock.currentPrice;
  const items = [["조회 시점 현재가", won(price), quote.quoteSource || "KIS"], ["52주 최저", won(quote.low52), quote.rangeSource || "미확인"], ["52주 최고", won(quote.high52), quote.rangeSource || "미확인"], ["PER", number(quote.quoteValuation?.per) === null ? "미확인" : `${fmt(quote.quoteValuation.per, 2)}배`, quote.quoteValuation?.source || "미확인"], ["PBR", number(quote.quoteValuation?.pbr) === null ? "미확인" : `${fmt(quote.quoteValuation.pbr, 2)}배`, quote.quoteValuation?.source || "미확인"], ["시가총액", compactWon(stock.marketCap), stock.source || "KIS"], ["5거래일 등락률", signed(stock.return5), "완료 일봉"], ["외국인 / 기관 5일", `${signed(stock.flow?.foreign5, "주")} / ${signed(stock.flow?.institution5, "주")}`, stock.flowType || "KIS"], ["RSI 14", fmt(stock.technical?.rsi, 1), "완료 일봉"]];
  const quoteTime = quote.quoteAt ? time(quote.quoteAt) : date(stock.asOf);
  return `<article class="analyst-stock-result" id="analyst-result-${escape(stock.code)}"><div class="r-section-head"><div><span class="r-kicker">${escape(stock.code)} · ${escape(market || "시장 미확인")}</span><h2>${escape(stock.name)}</h2><p>테마 ${escape(themes.join(" · ") || "등록 테마 연결 없음")} · 기준일 ${escape(date(stock.asOf))}</p></div></div><div class="analyst-quote-grid">${items.map(([label, value, source]) => `<div class="r-mini-card"><span>${label}</span><b>${value}</b><small>${escape(source)} · ${escape(quoteTime)}</small></div>`).join("")}</div><div class="analyst-context" id="analyst-context-${escape(stock.code)}"><p>실적·공시·뉴스 확인 중…</p></div><div class="analyst-report-grid" id="analyst-reports-${escape(stock.code)}"></div><p class="r-footnote">시세·일봉·수급은 제공처와 기준 시각이 다를 수 있습니다. PER/PBR와 52주 범위는 제공처 공개 지표입니다.</p></article>`;
}
async function analyzeStocks() {
  const queries = [...new Set($("analystCodes").value.split(/[\n,，;；]+/).map(value => value.trim()).filter(Boolean))];
  if (!queries.length) { say("기업명 또는 6자리 종목코드를 입력하세요.", true); return; }
  if (queries.length > 5) { say("한 번에 최대 5개 종목까지 분석할 수 있습니다.", true); return; }
  $("analystRun").disabled = true; $("analystReports").innerHTML = ""; $("analystStockProgress").hidden = false;
  let stepCount = 0, total = queries.length * 5;
  const progress = text => { stepCount++; const pct = Math.round(stepCount / total * 100); $("analystStockProgressText").textContent = text; $("analystStockProgressPct").textContent = `${pct}%`; $("analystStockProgressBar").value = pct; };
  try {
    const status = await api("/api/radar/status");
    if (!status.kis) throw new Error("KIS 연결을 확인할 수 없습니다.");
    for (const query of queries) {
      let item;
      try { item = await resolveCode(query); } catch (error) { $("analystReports").insertAdjacentHTML("beforeend", `<div class="r-message r-message-error">${escape(error.message)}</div>`); stepCount += 5; continue; }
      progress(`${item.name || item.code} · 기본 시세·차트 확인 중`);
      let stock = state.snapshots.get(item.code);
      try {
        if (!stock) { const result = await api(`/api/radar/stocks/${item.code}`); stock = result.stock; state.snapshots.set(item.code, stock); }
      } catch (error) {
        $("analystReports").insertAdjacentHTML("beforeend", `<div class="r-message r-message-error">${escape(item.name || item.code)} (${escape(item.code)}) · KIS 종목자료 조회 실패: ${escape(error.message)}</div>`);
        stepCount += 4; continue;
      }
      let quote = {};
      try { quote = (await api("/api/screener/quotes", { codes: [item.code] })).records?.[0] || {}; } catch { /* Valuation/range stays visibly unavailable when this provider is not configured. */ }
      $("analystReports").insertAdjacentHTML("beforeend", stockShell({ ...stock, name: item.name && item.name !== item.code ? item.name : stock.name }, item.market, quote));
      progress(`${stock.name} · 실적·공시·뉴스 조회 중`);
      try {
        const context = await api(`/api/radar/context?code=${item.code}`);
        $(`analyst-context-${item.code}`).innerHTML = contextMarkup(context);
      } catch (error) { $(`analyst-context-${item.code}`).innerHTML = `<p class="r-message r-message-error">실적·공시·뉴스 조회 실패: ${escape(error.message)}</p>`; }
      const analyses = [];
      for (const role of ["flow", "technical", "business"]) {
        progress(`${stock.name} · ${{ flow: "수급", technical: "차트", business: "기업·뉴스" }[role]} 분석 중`);
        try {
          const result = await api("/api/radar/ai", { code: item.code, role });
          analyses.push(result.analysis);
        } catch (error) {
          analyses.push({ role, title: `${{ flow: "수급", technical: "차트", business: "기업·뉴스" }[role]} 분석`, method: "unavailable", asOf: stock.asOf, generatedAt: new Date().toISOString(), report: { stance: "분석 보류", observations: [], risks: [{ text: error.message, evidenceIds: [] }], checks: ["API 연결과 조회 제한을 확인한 뒤 다시 실행하세요."] }, facts: [] });
        }
        $(`analyst-reports-${item.code}`).innerHTML = analyses.map(reportCard).join("");
        if (role !== "business" && status.ai) await new Promise(resolve => setTimeout(resolve, 1600));
      }
    }
    $("analystStockProgressText").textContent = `분석 종료 · ${queries.length}개 입력 · 요청 ${Math.min(stepCount, total)}/${total}`;
  } catch (error) { say(error.message, true); $("analystStockProgressText").textContent = `분석 중단 · ${Math.min(stepCount, total)}/${total}`; }
  finally { $("analystRun").disabled = false; }
}

async function initialize() {
  if (state.initialized) return;
  state.initialized = true;
  try {
    const csv = await fetch("/radar-themes.csv", { cache: "no-cache" });
    if (!csv.ok) throw new Error("기본 테마 구성표를 불러오지 못했습니다.");
    state.mapping = parseThemeCsv(await csv.text());
    const status = await api("/api/radar/status");
    $("analystProvider").textContent = status.ai ? `KIS · ${status.model} 연결` : status.kis ? "KIS · 규칙 기반 분석 사용 가능" : "KIS 설정 확인 필요";
    if (!status.kis) say("KIS APP 설정을 확인하세요. 기존 접속키와 KIS 연결 설정을 사용합니다.", true);
  } catch (error) { say(error.message, true); $("analystProvider").textContent = "연결 상태 확인 필요"; }
}

$("analystStepFlow").addEventListener("click", () => stage("flow"));
$("analystStepStock").addEventListener("click", () => stage("stock"));
$("analystScan").addEventListener("click", scan);
$("analystStop").addEventListener("click", () => { state.cancelScan = true; $("analystStop").disabled = true; $("analystProgressText").textContent = "현재 종목 조회가 끝나면 중지합니다."; });
$("analystRun").addEventListener("click", analyzeStocks);
$("analystRows").addEventListener("click", event => {
  const button = event.target.closest("[data-stock-code]"); if (!button) return;
  $("analystCodes").value = button.dataset.stockCode;
  stage("stock"); analyzeStocks();
});
$("analystReturnMin").addEventListener("input", event => { $("analystReturnLabel").textContent = `${event.target.value}%`; if (state.snapshots.size) renderResults(); });
$("analystVolumeMin").addEventListener("input", event => { $("analystVolumeLabel").textContent = `${Number(event.target.value).toFixed(1)}배`; if (state.snapshots.size) renderResults(); });
for (const id of ["analystRiseDays", "analystMarketCap", "analystFlowMin"]) $(id).addEventListener("change", () => { if (state.snapshots.size) renderResults(); });
$("analystThemeToggle").addEventListener("click", () => {
  const app = $("analystApp"), light = app.dataset.theme === "dark";
  app.dataset.theme = light ? "light" : "dark"; $("analystThemeToggle").textContent = light ? "다크 모드" : "라이트 모드";
});
$("analystExport").addEventListener("click", () => {
  const rows = enrichedRows();
  const quote = value => `"${String(value ?? "").replaceAll('"', '""')}"`;
  const csv = ["code,name,themes,return5,volumeRatio,risingDays,marketCap,foreign5,institution5,qualified", ...rows.map(row => [row.code, row.name, row.themes.join(" / "), row.return5, row.volumeRatio, row.risingDays, row.marketCap, row.flow?.foreign5, row.flow?.institution5, row.passes].map(quote).join(","))].join("\r\n");
  const link = document.createElement("a"), url = URL.createObjectURL(new Blob(["\ufeff", csv], { type: "text/csv;charset=utf-8" })); link.href = url; link.download = "theme-stock-candidates.csv"; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
});
window.addEventListener("ff:analyst-open", initialize);
window.addEventListener("ff:access-changed", () => { if (state.initialized) api("/api/radar/status").then(status => { $("analystProvider").textContent = status.ai ? `KIS · ${status.model} 연결` : status.kis ? "KIS · 규칙 기반 분석 사용 가능" : "KIS 설정 확인 필요"; }).catch(error => say(error.message, true)); });
if ($("analystTab").getAttribute("aria-selected") === "true") initialize();
