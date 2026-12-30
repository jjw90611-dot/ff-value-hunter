import { rankedDiscovery, discoveryRecord, needsDiscoveryFetch, discoveryFetchQueue, matchesDiscovery, DISCOVERY_PRESETS, defaultDiscoveryDirection } from "./discovery-engine.js";
import { csvText } from "./radar-engine.js";
import { priceCell, valuationCell, profitCell, annualGrowthCell } from "./stock-presentation.js";
import { initTableNavigation } from "./table-navigation.js";
import { mergeMarketRecord, needsMarketRefresh, validPrice, validRange } from "./market-data.js";

export function initDiscovery({ root, api, getRecords, onRecords, onUniverse, persist, onCompany, onWatch, isWatched, canStart }) {
  const $ = id => root.querySelector(`#${id}`);
  const escape = value => String(value ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fmt = (value, digits = 0) => Number.isFinite(value) ? value.toLocaleString("ko-KR", { maximumFractionDigits: digits }) : "—";
  const date = value => {
    const raw = String(value || "");
    if (/^\d{6,8}$/.test(raw)) return `${raw.slice(0, 4)}.${raw.slice(4, 6)}${raw.length === 8 ? `.${raw.slice(6)}` : ""}`;
    return Number.isFinite(Date.parse(raw)) ? new Date(raw).toISOString().slice(0, 10) : "미확인";
  };
  const fields = [
    ["profitability", "흑자 확인 기준", [["sound", "분기·4분기·연간 흑자"], ["quarter", "분기 영업흑자만 · 연간 적자 포함"]]],
    ["market", "시장", [["KOSPI", "코스피"], ["KOSDAQ", "코스닥"]]],
    ["growth", "분기 매출·영업이익 동반 성장", [["2", "2회 이상 연속"], ["3", "3회 이상 연속"]]],
    ["annualRevenue", "연간 매출액 성장", [["1", "최근 2개년 증가 · 1회 비교"], ["2", "최근 3개년 연속 증가 · 2회 비교"]]],
    ["annualOperating", "연간 영업이익 성장 (흑자)", [["1", "최근 2개년 증가 · 1회 비교"], ["2", "최근 3개년 연속 증가 · 2회 비교"]]],
    ["debt", "부채비율 상한", [["150", "150% 이하"], ["100", "100% 이하"], ["50", "50% 이하"]]],
    ["reserve", "유보율 하한", [["500", "500% 이상"], ["1000", "1,000% 이상"], ["2000", "2,000% 이상"], ["5000", "5,000% 이상"]]],
    ["roe", "ROE 하한", [["8", "8% 이상"], ["10", "10% 이상"], ["15", "15% 이상"]]],
    ["margin", "최근 분기 영업이익률", [["5", "5% 이상"], ["10", "10% 이상"], ["20", "20% 이상"]]],
    ["cap", "시가총액 하한", [["1000", "1,000억원 이상"], ["3000", "3,000억원 이상"], ["10000", "1조원 이상"]]],
    ["lowRise", "52주 최저가 대비 상승률", [["10", "+10% 이내"], ["20", "+20% 이내"], ["30", "+30% 이내"]]],
    ["foreign", "외국인 순매수", [["foreign1", "최근 1일 순매수"], ["foreign5", "최근 5일 순매수"], ["foreign20", "최근 20일 순매수"]]],
    ["coverage", "자료 확인율", [["55", "55% 이상"], ["80", "80% 이상"], ["100", "100%"]]],
    ["per", "PER 상한 (양수)", [["10", "10배 이하"], ["15", "15배 이하"], ["20", "20배 이하"]]],
    ["pbr", "PBR 상한 (양수)", [["1", "1배 이하"], ["1.5", "1.5배 이하"], ["2", "2배 이하"]]],
  ];
  const state = { index: null, running: false, stopped: false, page: 0, preset: "all", skipRatios: false, skipQuarters: false };
  let indexPromise, marketTimer, marketBusy = false;
  const marketAttempts = new Map();
  root.innerHTML = `<div class="r-section-head"><div><span class="r-kicker">QUALITY · GROWTH · VALUE · FLOW</span><h2>내 성향으로 주식 옥석 가리기</h2><p>전체 시장 재무를 먼저 비교하고, 추린 기업의 시세·수급을 KIS로 갱신합니다.</p></div></div>
    <div class="r-discovery-presets" aria-label="빠른 선별 기준">${[["all", "흑자 검증 기업"], ["quality", "내 성향 · 성장+재무"], ["stable", "재무 튼튼"], ["growth", "분기 3회 연속 성장"], ["annual", "연간 매출·이익 연속 성장"], ["low", "저가권+외국인 매수"]].map(([id, label]) => `<button class="r-button r-button-quiet" data-discover-preset="${id}" aria-pressed="${id === "all"}">${label}<small data-preset-count="${id}"></small></button>`).join("")}</div>
    <div class="r-discovery-filters">${fields.map(([id, label, options]) => `<label class="r-field">${label}<select id="discover-${id}" data-discover-filter="${id}">${id === "profitability" ? "" : '<option value="">전체</option>'}${options.map(([value, name]) => `<option value="${value}">${name}</option>`).join("")}</select></label>`).join("")}<label class="r-screen-checkbox"><input id="discoverNetProfit" type="checkbox"> 최근 분기 순이익 흑자</label><label class="r-field">정렬 지표<select id="discoverSort"><option value="score">확인 점수</option><option value="low">52주 최저가 대비 상승률</option><option value="foreign">외국인 5일 순매수</option><option value="roe">ROE</option><option value="margin">영업이익률</option><option value="reserve">유보율</option><option value="debt">부채비율</option><option value="per">양수 PER</option><option value="pbr">양수 PBR</option></select></label><label class="r-field">정렬 방향<select id="discoverDirection"><option value="desc">내림차순 · 높은 순</option><option value="asc">오름차순 · 낮은 순</option></select></label></div>
    <p class="r-footnote">조건을 바꾸면 저장된 전체 자료에 즉시 적용됩니다. 연간 매출·영업이익은 각각 선택하거나 함께 적용할 수 있습니다. 최근 3개년은 확정 연간 실적 3개를 2회 비교하며, 영업이익은 비교 연도 모두 흑자여야 합니다. 예상치·누락 연도는 통과시키지 않습니다. 52주·수급은 KIS 확인 후 적용됩니다.</p>
    <div class="r-discovery-actions"><button id="discoverRun" class="r-button r-button-primary" disabled>선별 기업 시세·수급 확인</button><button id="discoverMore" class="r-button" disabled>다음 60기업 더 확인</button><button id="discoverStop" class="r-button" hidden>중지</button><button id="discoverExport" class="r-button r-button-quiet" disabled>후보 CSV</button></div>
    <div id="discoverMessage" class="r-notice" role="status" aria-live="polite">전체 재무자료를 불러옵니다. 기본은 최근 분기·최근 4분기·최근 확정 연간의 영업이익과 순이익을 모두 확인한 흑자 기업입니다.</div>
    <p id="discoverFinancialStatus" class="r-footnote" role="status" hidden></p>
    <div class="r-progress"><div><b id="discoverStage">전체 재무자료 준비</b><span id="discoverPct">0%</span></div><progress id="discoverProgressBar" max="100" value="0" aria-label="옥석 가리기 진행률"></progress><p id="discoverProgress" class="r-footnote"></p></div>
    <div id="discoverStats" class="r-summary-grid"></div>
    <div class="r-section-head"><div><h3>근거를 비교할 검토 후보</h3><p id="discoverBasis"></p></div><label class="r-search"><input id="discoverSearch" type="search" placeholder="기업명 · 종목코드" aria-label="옥석 후보 검색"></label></div>
    <p class="r-footnote r-table-help">지표 제목을 누르면 정렬 방향이 바뀝니다. 표 안의 글자·빈 곳을 마우스로 잡아 좌우로 이동하거나 위쪽 스크롤바를 이용하세요.</p>
    <div class="r-market-refresh"><span id="discoverMarketStatus" role="status" aria-live="polite"></span><button id="discoverMarketRetry" class="r-button r-button-quiet" hidden>화면 가격 다시 확인</button><progress id="discoverMarketProgress" max="100" value="0" aria-label="화면 기업 가격 자동 갱신 진행률" hidden></progress></div>
    <div class="r-table-wrap r-discovery-table"><table class="r-table"><thead><tr><th scope="col">기업 / 시장</th><th scope="col">52주 최저 · 현재가 · 최고 (원)</th>${[["per", "PER"], ["pbr", "PBR"], ["score", "확인 점수"]].map(([id, label]) => `<th scope="col" aria-sort="none"><button class="r-column-sort" data-discover-sort="${id}" data-sort-label="${label}">${label}<span aria-hidden="true">↕</span></button></th>`).join("")}<th scope="col">자료 상태</th>${[["roe", "ROE"], ["margin", "영업이익률"]].map(([id, label]) => `<th scope="col" aria-sort="none"><button class="r-column-sort" data-discover-sort="${id}" data-sort-label="${label}">${label}<span aria-hidden="true">↕</span></button></th>`).join("")}<th scope="col">손익 검증</th><th scope="col">분기 매출·이익 성장</th><th scope="col">연간 매출·영업이익 성장</th><th scope="col">유보 / 부채</th><th scope="col">외국인 5일 (주)</th><th scope="col">검토 근거 / 남은 확인</th><th scope="col">기업 확인</th></tr></thead><tbody id="discoverRows"></tbody></table></div>
    <p class="r-footnote">최저가 대비 상승률=(현재가÷52주 최저가−1)×100. 최저·최고가의 10% 이내이면 해당 가격과 현재가를 굵게 표시합니다. PER·PBR은 배수와 출처·기준 시점을 표시하며, 적자 PER은 저평가 근거에서 제외합니다. 낮은 배수만으로 저평가가 확정되지는 않습니다.</p>
    <div class="r-screen-pagination"><span id="discoverPages"></span><div class="r-inline"><button id="discoverPrev" class="r-button r-button-quiet">이전</button><button id="discoverNext" class="r-button r-button-quiet">다음</button></div></div>
    <details class="r-errors"><summary>선별 기준과 자료 범위</summary><p>확인된 근거에만 가점합니다: 분기 성장 30·재무 안정 25(부채 12·유보 8·ROE 5)·52주 최저가 근접 25·외국인 순매수 15·분기/4분기/연간 흑자 검증 5. 확인율은 자료가 있는 항목의 비중입니다. 점수는 수익률 예측이 아닙니다.</p><p>기본 흑자 검증은 최근 분기, 정확히 이어지는 최근 4분기 합계, 최근 확정 연간의 영업이익·순이익 모두 양수여야 합니다. 전환 기업을 보려면 흑자 확인 기준을 ‘분기 영업흑자만’으로 바꾸세요. 적자 이력은 숨기지 않으며 핵심 조건 확인으로 표시하지 않습니다. 재무 조건 확인은 흑자 검증과 동반 성장 2회·유보 1,000%·부채 150% 조건이며 시세·수급 확보 여부를 추가로 구분합니다. 거래정지·관리·정리매매·스팩·우선주와 음수 부채비율은 기본 제외합니다.</p><p id="discoverSources"></p></details>
    <div id="discoverErrors" class="r-footnote" role="status"></div>`;
  const message = (text, warning = false) => { $("discoverMessage").textContent = text; $("discoverMessage").classList.toggle("r-message-error", warning); };
  const tableNavigation = initTableNavigation(root.querySelector(".r-discovery-table"));
  const filters = () => ({ ...Object.fromEntries(fields.map(([id]) => [id, $(`discover-${id}`).value])), netProfit: $("discoverNetProfit").checked, sort: $("discoverSort").value, sortDirection: $("discoverDirection").value });
  const rows = ranked => {
    const f = filters(), term = $("discoverSearch").value.trim().toLowerCase();
    return ranked ? ranked.filter(row => matchesDiscovery(row, f) && (!term || `${row.name} ${row.code}`.toLowerCase().includes(term)))
      : rankedDiscovery(state.index?.stocks || [], getRecords(), term, f);
  };
  function progress(done, total, stage, detail = "") {
    const pct = total ? Math.min(100, Math.floor(done / total * 100)) : 0;
    $("discoverStage").textContent = stage; $("discoverPct").textContent = `${pct}%`; $("discoverProgressBar").value = pct; $("discoverProgress").textContent = detail;
  }
  function render() {
    const f = filters(), all = rankedDiscovery(state.index?.stocks || [], getRecords(), "", { sort: f.sort, sortDirection: f.sortDirection }), found = rows(all);
    state.page = Math.max(0, Math.min(state.page, Math.ceil(found.length / 40) - 1));
    const financialRecords = (state.index?.stocks || []).map(s => discoveryRecord(s, getRecords().get(s.code)));
    const financialCount = financialRecords.filter(r => Number.isFinite(r.ratio?.reserveRatio) && Number.isFinite(r.ratio?.debtRatio) && r.quarters?.length).length;
    const refreshCount = financialRecords.filter(r => r.quarters?.length && r.financialRefreshNeeded).length;
    $("discoverFinancialStatus").hidden = !state.index || (financialCount > 0 && !refreshCount);
    $("discoverFinancialStatus").textContent = financialCount ? `저장 재무 ${fmt(refreshCount)}기업은 수집 후 7일이 지나 최신 공시 반영을 재확인해야 합니다. 확정 실적은 기준 분기와 함께 비교하며, 시세·수급 확인 시 선택 기업의 재무도 갱신합니다.` : "재무자료가 부족해 조건 충족 여부를 아직 판단할 수 없습니다. 시세·수급 확인을 누르면 부족한 재무부터 조회합니다.";
    $("discoverStats").innerHTML = [["전체 시장", state.index?.total || 0], ["재무 확인", financialCount], ["빠른 조건 결과", found.length], ["성장·재무 충족", all.filter(row => row.discovery.financialQualified).length]].map(([label, value]) => `<div class="r-mini-card"><span>${label}</span><b>${fmt(value)}종목</b></div>`).join("");
    for (const [name, f] of Object.entries(DISCOVERY_PRESETS)) root.querySelector(`[data-preset-count="${name}"]`).textContent = ` ${fmt(all.filter(r => matchesDiscovery(r, f)).length)}`;
    root.querySelectorAll("[data-discover-preset]").forEach(button => button.setAttribute("aria-pressed", String(button.dataset.discoverPreset === state.preset)));
    $("discoverBasis").textContent = `${fmt(found.length)}기업 · 가격·52주 ${fmt(found.filter(r => validPrice(r) && validRange(r)).length)}/${fmt(found.length)}기업 · KIS 시세·수급 ${fmt(all.filter(r => r.quoteSource !== "NAVER" && Number.isFinite(r.position52) && Number.isFinite(r.foreign5)).length)}기업 확인 · 선택 지표 미확인은 제외`;
    $("discoverRows").innerHTML = found.slice(state.page * 40, (state.page + 1) * 40).map(row => {
      const d = row.discovery;
      return `<tr><td><b>${escape(row.name)}</b><small>${row.code} · ${row.market}</small></td><td>${priceCell(row)}</td><td data-metric="per">${valuationCell(row, "per")}</td><td data-metric="pbr">${valuationCell(row, "pbr")}</td><td><b>${fmt(d.score, 1)} / 100</b><small>확인율 ${d.coverage}%</small></td><td><b class="${d.verified || d.financialQualified ? "r-ok" : ""}">${d.label}</b>${row.financialUrl ? `<a class="r-footnote" href="${escape(row.financialUrl)}" target="_blank" rel="noopener noreferrer">NAVER 확정 분기 · ${date(row.quarters?.at(-1)?.period)}</a>` : `<small>기초 ${date(row.fundamentals?.period)}</small>`}</td><td data-metric="roe"><b>${fmt(d.roe, 2)}%</b><small>${date(row.ratio?.period || row.fundamentals?.period)}</small></td><td data-metric="margin"><b>${fmt(d.operatingMargin, 2)}%</b><small>분기 ${date(row.quarters?.at(-1)?.period || row.fundamentals?.period)}</small></td><td>${profitCell(row)}</td><td>${d.parts.growth === null ? "비교자료 부족" : d.growth ? `${d.growth}회 동반 증가` : "연속 성장 미충족"}<small>${date(row.quarters?.at(-1)?.period)}</small></td><td class="r-annual-growth">${annualGrowthCell(row)}</td><td>유보 ${fmt(row.ratio?.reserveRatio, 1)}%<small>부채 ${fmt(row.ratio?.debtRatio, 1)}% · ${date(row.ratio?.period)}</small></td><td>${fmt(row.foreign5)}<small>${escape(row.foreign5Source || row.foreignSource || "KIS")} · ${date(row.foreign5AsOf || row.foreignAsOf)}</small></td><td>${escape(d.reasons.slice(0, 4).join(" · ") || "추가 확인 필요")}<small>${escape([...d.risks, ...(d.missing.length ? [`미확인: ${d.missing.join(" · ")}`] : [])].join(" · ") || "핵심 자료 확인")}</small></td><td><button class="r-button r-button-quiet" data-discover-company="${row.code}">기업 검증</button><button class="r-star ${isWatched(row.code) ? "active" : ""}" data-discover-watch="${row.code}" aria-label="${escape(row.name)} 관심 종목">${isWatched(row.code) ? "★" : "☆"}</button></td></tr>`;
    }).join("") || `<tr><td colspan="15" class="r-table-empty">${state.index ? "선택한 조건을 확인한 기업이 없습니다. 시세·수급 확인을 누르면 조건 판단에 필요한 미확인 자료도 조회합니다." : "전체 재무자료를 준비하고 있습니다."}</td></tr>`;
    $("discoverPages").textContent = `${fmt(found.length)}기업 · ${found.length ? state.page * 40 + 1 : 0}~${Math.min(found.length, (state.page + 1) * 40)} 표시`;
    $("discoverPrev").disabled = !state.page; $("discoverNext").disabled = (state.page + 1) * 40 >= found.length;
    $("discoverExport").disabled = !found.length; $("discoverMore").disabled = state.running || !state.index;
    $("discoverMarketRetry").hidden = !state.index?.quotes;
    $("discoverMarketRetry").disabled = marketBusy || state.running;
    root.querySelectorAll("[data-discover-sort]").forEach(button => {
      const active = button.dataset.discoverSort === $("discoverSort").value, ascending = $("discoverDirection").value === "asc";
      button.closest("th").setAttribute("aria-sort", active ? ascending ? "ascending" : "descending" : "none");
      button.querySelector("span").textContent = active ? ascending ? "↑" : "↓" : "↕";
      const next = active ? ascending ? "내림차순" : "오름차순" : defaultDiscoveryDirection(button.dataset.discoverSort) === "asc" ? "오름차순" : "내림차순";
      button.setAttribute("aria-label", `${button.dataset.sortLabel} · ${next}으로 정렬`);
    });
    tableNavigation.refresh();
    scheduleMarketRefresh();
    $("discoverSources").textContent = `KIS 전체 목록 수집 ${date(state.index?.generatedAt || state.index?.fetchedAt)}. 재무: ${state.index?.financials?.source || "기업별 조회 자료"}, 수집 ${date(state.index?.financials?.generatedAt)}, ${fmt(state.index?.financials?.available)}기업. 전체 가격은 NAVER 공개 시세 사전 자료 ${fmt(state.index?.quotes?.available)}기업을 먼저 사용하고 현재 페이지를 자동 갱신합니다. KIS 정밀 갱신도 그대로 사용할 수 있습니다. 현재가·52주 범위·수급의 출처와 기준 시점은 각각 표시합니다. 수정주가가 제공되면 해당 52주 범위를 사용합니다. 예상치 제외·NAVER 금액은 억원, KIS 보완 시 원자료 단위. 수집 후 7일이 지난 확정 재무는 재확인 필요로 표시하고 개별 조회 시 갱신합니다. 최근 분기가 9개월 넘게 지난 재무와 7일 넘은 사전 시세는 제외합니다.`;
  }
  function scheduleMarketRefresh() {
    clearTimeout(marketTimer);
    if (!state.index?.quotes || marketBusy || state.running || root.closest("[hidden]")) return;
    marketTimer = setTimeout(() => refreshVisibleMarket(), 250);
  }
  async function refreshVisibleMarket(requestedCodes = null) {
    if (marketBusy || state.running || (!state.index?.quotes && !requestedCodes)) return;
    const visible = rows().slice(state.page * 40, (state.page + 1) * 40);
    const queue = requestedCodes || visible.filter(row => needsMarketRefresh({ ...row, marketAttemptAt: marketAttempts.get(row.code) })).map(row => row.code);
    if (!queue.length) return;
    marketBusy = true;
    let done = 0, failures = 0, failureMessage = "";
    const update = () => {
      const pct = Math.floor(done / queue.length * 100);
      $("discoverMarketProgress").hidden = false; $("discoverMarketProgress").value = pct;
      $("discoverMarketRetry").disabled = true;
      $("discoverMarketStatus").textContent = `화면 기업 가격 자동 갱신 · ${done}/${queue.length} · ${pct}%${failures ? ` · 보류 ${failures}기업 · 저장 가격 유지${failureMessage ? ` · ${failureMessage}` : ""}` : ""}`;
    };
    try {
      update();
      for (let i = 0; i < queue.length; i += 10) {
        if (state.running) break;
        const batch = queue.slice(i, i + 10), attemptedAt = new Date().toISOString();
        for (const code of batch) marketAttempts.set(code, attemptedAt);
        try {
          const result = await api("/quotes", { codes: batch });
          await onRecords(result.records.map(record => {
            const stock = state.index.stocks.find(s => s.code === record.code);
            return mergeMarketRecord(discoveryRecord(stock || { code: record.code }, getRecords().get(record.code)), record);
          }));
          failures += result.failures?.length || 0;
        } catch (error) { failures += batch.length; failureMessage = error.message; }
        done += batch.length; update(); render();
      }
      if (failures) $("discoverMarketStatus").textContent += " · ‘화면 가격 다시 확인’으로 재시도할 수 있습니다.";
    } finally {
      await persist(); marketBusy = false;
      $("discoverMarketRetry").disabled = state.running;
      // Sorting can change when prices arrive. Check the newly visible page without looping on failures.
      scheduleMarketRefresh();
    }
  }
  const lock = value => { $("discoverRun").disabled = value; $("discoverMore").disabled = value || !state.index; $("discoverStop").hidden = !value; };
  async function loadIndex() {
    if (!indexPromise) indexPromise = (async () => {
      const index = await api("/discovery"); state.index = index;
      await onUniverse(index);
      await onRecords(index.stocks.filter(s => s.financials || s.marketQuote).map(s => discoveryRecord(s, getRecords().get(s.code))));
      render(); return index;
    })().catch(error => { indexPromise = null; throw error; });
    return indexPromise;
  }
  async function start() {
    if (state.running || !canStart()) { message("진행 중인 조회를 마친 뒤 시작하세요."); return; }
    state.running = true; state.stopped = false; state.skipRatios = false; state.skipQuarters = false; lock(true);
    let done = 0, reads = 0, cache = 0, fatal = null;
    try {
      if (!state.index) { message("전체 시장 재무자료를 불러옵니다."); progress(0, 1, "1단계 · 전체 재무자료 준비"); }
      await loadIndex();
      const all = rows();
      const f = filters();
      const queue = discoveryFetchQueue(state.index.stocks, getRecords(), $("discoverSearch").value, f).slice(0, 60);
      if (!queue.length) {
        const pending = !all.length && rankedDiscovery(state.index.stocks, getRecords(), $("discoverSearch").value).some(row => matchesDiscovery(row, f, true));
        progress(pending ? 0 : 1, 1, pending ? "미확인 자료 · 재조회 대기" : all.length ? "선별 완료 · 추가 조회 없음" : "조건 비교 완료 · 충족 기업 없음");
        message(pending ? "선택 조건에 필요한 자료를 아직 확인하지 못했습니다. 잠시 후 시세·수급 확인을 눌러 다시 조회하세요." : all.length ? "저장된 자료로 후보를 비교했습니다. 시세·수급은 5분 동안 재사용합니다." : "확인한 자료에서 선택한 조건을 충족하는 기업이 없습니다. 조건을 바꾸면 다시 비교합니다.");
        return;
      }
      message(`현재 조건 충족 ${fmt(all.length)}기업 · 이번 ${queue.length}기업의 시세·수급과 부족한 재무자료를 확인합니다. 미확인 자료는 확인 후 결과에 반영합니다.`);
      $("discoverErrors").textContent = "";
      const started = Date.now();
      const update = () => {
        const remaining = done ? Math.ceil((Date.now() - started) / done * (queue.length - done) / 1000) : null;
        progress(done, queue.length, `${state.stopped ? "중단 · 이어서 확인 가능" : done === queue.length ? "시세·수급 조회 완료" : "2단계 · 선별 기업 시세·수급 확인"}`, `이번 조회 ${done}/${queue.length}기업 · 캐시 ${cache} · 제공처 조회 시도 ${reads}${remaining && !state.stopped ? ` · 남은 시간 약 ${remaining}초` : ""} · 진행률은 조회 처리 기준입니다.`);
      };
      update();
      const process = async batch => {
        const result = await api("/enrich", { codes: batch.map(row => row.code), skipRatios: state.skipRatios, skipQuarters: state.skipQuarters });
        const merged = result.records.map(record => {
          const previous = getRecords().get(record.code) || {};
          // A failed stage cannot erase a successful saved stage, or mark missing finance complete.
          if (!record.ratio) { record.ratio = previous.ratio || null; record.ratioAt = previous.ratioAt; }
          if (!record.quartersLoaded && previous.quarters?.length) { record.quarters = previous.quarters; record.quartersLoaded = true; record.quartersAt = previous.quartersAt; }
          const combined = mergeMarketRecord(previous, { ...record, discoveryAttemptAt: new Date().toISOString() });
          if (!needsDiscoveryFetch({ ...combined, discoveryAttemptAt: null })) combined.discoveryAt = combined.discoveryAttemptAt;
          reads += record.providerReads || 0; cache += record.cacheHits || 0;
          return combined;
        });
        if (result.records.every(record => record.errorDetails?.some(detail => detail.stage === "ratios"))) state.skipRatios = true;
        if (result.records.every(record => record.errorDetails?.some(detail => detail.stage === "quarters"))) state.skipQuarters = true;
        await onRecords(merged);
        const errors = merged.flatMap(record => record.errors || []);
        if (errors.length) $("discoverErrors").textContent = `추가 조회 보류 사유: ${[...new Set(errors)].slice(0, 4).join(" / ")}`;
        if (result.halt) { fatal = result.halt; state.stopped = true; }
        done += batch.length; update(); render();
      };
      let next = Math.min(2, queue.length);
      if (!state.stopped) await process(queue.slice(0, next));
      const worker = async () => { while (!state.stopped && next < queue.length) { const batch = queue.slice(next, next + 2); next += batch.length; try { await process(batch); } catch (error) { state.stopped = true; fatal ||= { message: error.message }; } } };
      await Promise.all([worker(), worker()]); update();
      message(fatal ? `KIS 정밀 조회를 잠시 중단했습니다. ${fatal.message} 기초 후보는 계속 비교할 수 있습니다.` : state.stopped ? "현재까지의 결과를 저장했습니다. 다시 시작하면 이어서 확인합니다." : `이번 ${done}기업의 추가 근거를 정리했습니다.${state.skipRatios ? " 일부 유보율·부채는 연결 보류 상태입니다. 보류 사유를 아래에 표시했습니다." : " 빠른 조건을 바꾸면 추가 호출 없이 다시 선별합니다."}`, Boolean(fatal));
    } catch (error) {
      state.stopped = true; $("discoverStage").textContent = "연결 오류 · 이어서 확인 가능";
      message(`정밀 조회를 완료하지 못했습니다. ${error.message} 기존 확인 자료는 유지합니다.`, true);
    } finally { await persist(); state.running = false; lock(false); render(); }
  }
  $("discoverRun").addEventListener("click", start); $("discoverMore").addEventListener("click", start);
  $("discoverMarketRetry").addEventListener("click", () => refreshVisibleMarket(rows().slice(state.page * 40, (state.page + 1) * 40).map(row => row.code)));
  $("discoverStop").addEventListener("click", () => { state.stopped = true; message("진행 중인 배치가 끝나면 저장하고 중지합니다."); });
  const changed = () => { state.page = 0; state.preset = "custom"; render(); };
  root.querySelectorAll("[data-discover-filter]").forEach(input => input.addEventListener("change", changed));
  $("discoverNetProfit").addEventListener("change", changed);
  $("discoverSort").addEventListener("change", () => { $("discoverDirection").value = defaultDiscoveryDirection($("discoverSort").value); state.page = 0; render(); });
  $("discoverDirection").addEventListener("change", () => { state.page = 0; render(); });
  root.querySelectorAll("[data-discover-sort]").forEach(button => button.addEventListener("click", () => {
    const sort = button.dataset.discoverSort, active = $("discoverSort").value === sort;
    $("discoverDirection").value = active ? $("discoverDirection").value === "asc" ? "desc" : "asc" : defaultDiscoveryDirection(sort);
    $("discoverSort").value = sort; state.page = 0; render();
  }));
  root.querySelectorAll("[data-discover-preset]").forEach(button => button.addEventListener("click", () => {
    state.preset = button.dataset.discoverPreset; const preset = DISCOVERY_PRESETS[state.preset];
    for (const [key] of fields) $(`discover-${key}`).value = preset[key] || (key === "profitability" ? "sound" : "");
    $("discoverNetProfit").checked = false; state.page = 0; render();
  }));
  $("discoverSearch").addEventListener("input", () => { state.page = 0; render(); });
  $("discoverPrev").addEventListener("click", () => { state.page--; render(); }); $("discoverNext").addEventListener("click", () => { state.page++; render(); });
  $("discoverRows").addEventListener("click", event => {
    const quote = event.target.closest("[data-discover-quote]"); if (quote) { refreshVisibleMarket([quote.dataset.discoverQuote]); return; }
    const watch = event.target.closest("[data-discover-watch]"); if (watch) { onWatch(watch.dataset.discoverWatch); render(); return; }
    const company = event.target.closest("[data-discover-company]"); if (company) { const stock = state.index.stocks.find(row => row.code === company.dataset.discoverCompany); if (stock) onCompany(stock); }
  });
  $("discoverExport").addEventListener("click", () => {
    const headers = ["코드", "기업", "시장", "확인점수", "확인율_%", "상태", "재무출처", "재무기준분기", "ROE_%", "영업이익률_%", "연속성장", "유보율_%", "부채비율_%", "52주최저가", "현재가", "52주최고가", "최저가대비_%", "PER_배", "PBR_배", "배수출처", "배수기준", "최근분기순이익", "최근4분기영업이익", "최근4분기순이익", "확정연간기간", "확정연간영업이익", "확정연간순이익", "시세조회일시", "외국인5일_주", "수급기준일", "검토근거", "미확인", "연간성장_비교연도", "연간매출액_억원", "연간영업이익_억원", "매출_3개년연속증가", "영업이익_3개년연속증가", "현재가출처", "현재가시점", "52주출처", "52주기준", "52주조회시각", "외국인5일출처"];
    const growthStatus = result => result.pass === true ? "충족" : result.pass === false ? "미충족" : "미확인";
    const text = csvText(headers, rows().map(row => {
      const d = row.discovery, annual = d.annualGrowth.revenue[1];
      return [row.code, row.name, row.market, d.score, d.coverage, d.label, row.financialSource || "KIS", row.quarters?.at(-1)?.period,
        d.roe, d.operatingMargin, d.growth, row.ratio?.reserveRatio, row.ratio?.debtRatio, row.low52, row.price, row.high52, d.price.distanceLow,
        d.valuation.per, d.valuation.pbr, d.valuation.source, d.valuation.at, d.profit.quarter?.netIncome, d.profit.ttm.operatingIncome, d.profit.ttm.netIncome,
        d.profit.annual?.period, d.profit.annual?.operatingIncome, d.profit.annual?.netIncome, row.quoteAt, row.foreign5, row.foreignAsOf, d.reasons.join(" · "), d.missing.join(" · "),
        annual.periods.join(" → "), annual.rows.map(r => r?.revenue ?? "").join(" → "), annual.rows.map(r => r?.operatingIncome ?? "").join(" → "), growthStatus(annual), growthStatus(d.annualGrowth.operatingIncome[1]), row.quoteSource, row.quoteAsOf || row.quoteAt, row.rangeSource, row.rangeBasis, row.rangeAt || row.quoteAt, row.foreign5Source || row.foreignSource];
    }));
    const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" })); const a = document.createElement("a"); a.href = url; a.download = "stock-discovery.csv"; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  render();
  return { isRunning: () => state.running, render, ready(index) {
    if (index?.stocks?.some(stock => stock.fundamentals)) state.index = index;
    $("discoverRun").disabled = false; render();
    loadIndex().then(() => { if (!state.running) {
      const available = state.index.stocks.some(s => discoveryRecord(s, getRecords().get(s.code)).quarters?.length);
      progress(available ? 1 : 0, 1, available ? "1단계 · 전체 재무 선별 준비 완료" : "재무자료 보완 필요", "재무 조건은 확인된 자료에 적용됩니다. 시세·수급 확인을 누르면 부족한 재무도 조회합니다.");
      message(available ? "전체 재무자료를 준비했습니다. 빠른 조건으로 즉시 추리거나 시세·수급 확인을 시작하세요." : "전체 종목 목록을 불러왔습니다. 재무자료가 부족하므로 시세·수급 확인을 눌러 재무 조회를 시작하세요.");
    } })
      .catch(error => { if (!state.running) {
        const saved = state.index?.stocks?.length;
        $("discoverStage").textContent = saved ? "저장 자료 표시 중 · 최신 자료 연결 확인 필요" : "전체 재무자료 연결 확인 필요";
        message(`${saved ? "저장된 자료로 필터·정렬을 사용할 수 있습니다. 최신 자료·시세 갱신은 연결 확인이 필요합니다." : "전체 재무자료를 불러오지 못했습니다."} ${error.message}`, true);
      } });
  } };
}
