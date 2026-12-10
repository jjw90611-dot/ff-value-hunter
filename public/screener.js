import { DEFAULT_SCREEN, validateScreen, evaluateScreen, needsScreenFetch, sortScreenRows, growthCheck, valuationEvidence } from "./screener-engine.js";
import { csvText } from "./radar-engine.js";
import { initDiscovery } from "./discovery.js";
import { priceCell, valuationCell } from "./stock-presentation.js";
import { initTableNavigation } from "./table-navigation.js";
import { mergeMarketRecord } from "./market-data.js";

export function initScreener({ root, api, onCompany, onWatch, isWatched, canStart }) {
  const $ = id => root.querySelector(`#${id}`);
  const escape = value => String(value ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fmt = (v, d = 0) => v === null || v === undefined || !Number.isFinite(Number(v)) ? "—" : Number(v).toLocaleString("ko-KR", { maximumFractionDigits: d });
  const date = value => /^\d{6,8}$/.test(value || "") ? `${value.slice(0, 4)}.${value.slice(4, 6)}${value.length === 8 ? `.${value.slice(6)}` : ""}` : "—";
  const time = value => value && Number.isFinite(new Date(value).getTime()) ? new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", dateStyle: "short", timeStyle: "short" }).format(new Date(value)) : "—";
  const state = { universe: null, records: new Map(), running: false, stopped: false, halt: null, filters: { ...DEFAULT_SCREEN }, expanded: null, page: 0, storageWarning: "", ready: false };
  let dbPromise;
  const db = () => dbPromise ||= new Promise((resolve, reject) => {
    const request = indexedDB.open("ff-market-screener-v1", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("state");
    request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); request.onblocked = () => reject(new Error("브라우저 데이터 저장소가 잠겨 있습니다."));
  });
  const load = async () => {
    const database = await db();
    return new Promise((resolve, reject) => { const request = database.transaction("state").objectStore("state").get("latest"); request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
  };
  const save = async () => {
    try {
      const database = await db();
      await new Promise((resolve, reject) => { const transaction = database.transaction("state", "readwrite"); transaction.objectStore("state").put({ version: 1, universe: state.universe, records: [...state.records.values()], filters: state.filters }, "latest"); transaction.oncomplete = resolve; transaction.onerror = () => reject(transaction.error); });
    } catch { state.storageWarning = "브라우저 저장소를 사용할 수 없어 이어보기는 현재 페이지에서만 가능합니다."; }
  };

  root.innerHTML = `
    <section id="screenDiscovery"></section><details id="screenAdvanced" class="r-discovery-advanced"><summary>직접 조건 설정 · 전체 정밀 검색 (선택)</summary>
    <div class="r-section-head"><div><span class="r-kicker">WHOLE MARKET SCREENER</span><h2>코스피·코스닥 전체 기업 선별</h2><p>분기 실적과 재무 안정성을 먼저 확인하고, 52주 저가 근접도와 외국인 순매수로 정렬합니다.</p></div><button id="screenUniverse" class="r-button" disabled>전체 목록 불러오기</button></div>
    <div class="r-notice" id="screenCoverage">테마 25종목 제한 없이 제공처의 코스피·코스닥 전체 목록을 조회합니다.</div>
    <form id="screenForm" class="r-screen-form">
      <label class="r-field">시장<select id="screenMarket"><option value="ALL">코스피 + 코스닥</option><option value="KOSPI">코스피</option><option value="KOSDAQ">코스닥</option></select></label>
      <label class="r-field">성장 비교<select id="screenGrowthMode"><option value="qoq">직전 분기 대비 (QoQ)</option><option value="yoy">전년 동기 대비 (YoY)</option></select></label>
      <label class="r-field">매출·영업이익 동반 증가<select id="screenConsecutive"><option value="3">3분기 연속 증가</option><option value="2">2분기 연속 증가</option></select></label>
      <label class="r-field">최소 유보율 (%)<input id="screenReserve" type="number" min="0" max="100000000" value="1000" required></label>
      <label class="r-field">최대 부채비율 (%)<input id="screenDebt" type="number" min="0" max="100000" value="150" required></label>
      <label class="r-screen-checkbox"><input id="screenProfit" type="checkbox" checked> 최근 분기 영업흑자</label>
      <button id="screenRun" type="submit" class="r-button r-button-primary" disabled>전체 조건검색 / 이어서 조회</button><button id="screenStop" type="button" class="r-button" hidden>중지</button>
    </form>
    <p class="r-footnote">기본 조건: 매출·영업이익 모두 3회 연속 증가, 유보율 1,000% 이상, 부채비율 150% 이하, 최근 분기 영업흑자. 모두 변경할 수 있습니다. QoQ 3회 비교에는 개별 4개 분기가 필요합니다. 사전 집계한 확정 분기를 먼저 사용하며 KIS 누적 손익 보완 시 결산월로 환산합니다.</p>
    <div class="r-screen-speed"><b>전체 재무 조건 → 분기 성장 → 통과 기업 시세·수급</b><span>사전 재무 우선 · 개별 재무 6시간 캐시 · 실패 종목 재시도 · 중지 후 이어보기</span></div>
    <div id="screenMessage" class="r-message" role="status" aria-live="polite" hidden></div>
    <div id="screenProgress" class="r-progress" hidden><div><b id="screenProgressText">조회 준비</b><span id="screenProgressPct">0%</span></div><progress id="screenProgressBar" max="100" value="0" aria-label="전체시장 기업 선별 진행률"></progress></div>
    <div id="screenStats" class="r-summary-grid"></div>
    <div class="r-section-head"><div><h3>조건을 충족한 기업</h3><p id="screenResultMeta">전체 조건검색을 시작하세요. 확인된 기업부터 순차 표시합니다.</p></div><div class="r-inline"><button id="screenRefresh" class="r-button r-button-quiet" disabled>통과 기업 시세·수급 갱신</button><button id="screenExport" class="r-button r-button-quiet" disabled>결과 CSV</button></div></div>
    <div class="r-table-tools"><label class="r-search"><input id="screenSearch" type="search" placeholder="기업명 · 종목코드" aria-label="조건검색 기업 검색"></label>
      <label class="r-field">정렬<select id="screenSort"><option value="low">52주 저가 근접순 → 외국인 순매수순</option><option value="foreign">외국인 순매수 높은 순</option><option value="reserve">유보율 높은 순</option><option value="debt">부채비율 낮은 순</option></select></label>
      <label class="r-field">외국인 누적 기간<select id="screenForeign"><option value="foreign5">최근 완료 5거래일</option><option value="foreign1">최근 완료 1거래일</option><option value="foreign20">최근 완료 20거래일</option></select></label></div>
    <div class="r-table-wrap r-screen-table"><table class="r-table"><thead><tr><th>관심</th><th>기업 / 시장</th><th>52주 최저 · 현재가 · 최고 (원)</th><th>PER / PBR</th><th>연속 성장</th><th>유보율</th><th>부채비율</th><th>외국인 순매수 (주)</th><th>상세</th></tr></thead><tbody id="screenRows"></tbody></table></div>
    <div class="r-screen-pagination"><span id="screenPageInfo"></span><div class="r-inline"><button id="screenPrev" class="r-button r-button-quiet">이전</button><button id="screenNext" class="r-button r-button-quiet">다음</button></div></div>
    <details class="r-errors"><summary id="screenOtherSummary">미충족·자료 부족·오류</summary><p class="r-footnote">아래 상세는 최대 200행을 표시합니다. 조건 충족 결과는 위 표에서 모든 페이지를 조회·다운로드할 수 있습니다.</p><div class="r-table-wrap"><table class="r-table"><thead><tr><th>종목</th><th>조회 결과</th><th>추가 확인</th></tr></thead><tbody id="screenOtherRows"></tbody></table></div></details>
    <p class="r-footnote">상세 검색은 위에서 지정한 조건을 적용합니다. 연간·최근 4분기 손익까지 확인하려면 상단 기본 옥석 가리기를 사용하세요. 가격은 52주 최저·현재가·최고 순서이며 최저가 대비 상승률=(현재가÷52주 최저가−1)×100입니다. 최저·최고가의 10% 이내는 굵게 표시합니다. PER·PBR은 KIS 조회 지표이며 적자 PER을 저평가 근거로 사용하지 않습니다. 52주 값이 없으면 250거래일·연중 값으로 대체하지 않습니다. 외국인 수급은 당일을 제외한 잠정 수량이며 기업별 기준일을 확인하세요.</p></details>`;

  const tableNavigation = initTableNavigation(root.querySelector(".r-screen-table"));
  let discoveryUnsaved = 0;
  const discovery = initDiscovery({ root: $("screenDiscovery"), api, getRecords: () => state.records,
    canStart: () => !state.running && canStart(), onCompany, onWatch, isWatched,
    onUniverse: async index => {
      state.universe = { ...index, complete: true, warnings: [], sources: Object.fromEntries(Object.entries(index.sources).map(([market, source]) => [market, `KIS 공식 기초 실적 · ${new Date(source.lastModified || source.downloadedAt).toISOString().slice(0, 10)}`])) };
      await save(); if ($("screenAdvanced").open) render();
    },
    onRecords: async records => {
      for (const record of records) state.records.set(record.code, record);
      discoveryUnsaved += records.length;
      if (discoveryUnsaved >= 16) { discoveryUnsaved = 0; await save(); }
      if ($("screenAdvanced").open) render();
    },
    persist: async () => { discoveryUnsaved = 0; await save(); if ($("screenAdvanced").open) render(); },
  });
  $("screenAdvanced").addEventListener("toggle", () => { if ($("screenAdvanced").open) render(); });

  const message = (text, error = false) => { $("screenMessage").hidden = !text; $("screenMessage").textContent = text; $("screenMessage").classList.toggle("r-message-error", error); };
  const readFilters = () => validateScreen({ market: $("screenMarket").value, growthMode: $("screenGrowthMode").value, consecutive: Number($("screenConsecutive").value), minReserve: Number($("screenReserve").value), maxDebt: Number($("screenDebt").value), positiveProfit: $("screenProfit").checked });
  const members = () => (state.universe?.stocks || []).filter(stock => state.filters.market === "ALL" || stock.market === state.filters.market);
  const records = () => members().map(stock => ({ ...stock, ...(state.records.get(stock.code) || {}), evaluation: evaluateScreen(state.records.get(stock.code), state.filters) }));
  const matching = () => {
    const search = $("screenSearch").value.toLowerCase().trim();
    return sortScreenRows(records().filter(r => r.evaluation.pass === true && (!search || `${r.name} ${r.code}`.toLowerCase().includes(search))), $("screenSort").value, $("screenForeign").value);
  };
  function render() {
    const all = records(), found = matching(), scanned = all.filter(r => state.records.has(r.code));
    const incomplete = scanned.filter(r => r.evaluation.pass === null || r.errors?.length || (r.evaluation.pass === true && (r.position52 === null || r[$("screenForeign").value] === null))).length;
    const financials = scanned.filter(r => Number.isFinite(r.ratio?.reserveRatio) && Number.isFinite(r.ratio?.debtRatio)).length;
    $("screenStats").innerHTML = [["조회 대상", members().length], ["재무비율 확인", financials], ["조건 충족", all.filter(r => r.evaluation.pass === true).length], ["자료 부족 / 오류", incomplete]].map(([k, v]) => `<div class="r-mini-card"><span>${k}</span><b>${fmt(v)}종목</b></div>`).join("");
    $("screenCoverage").textContent = state.universe ? `전체 목록 ${fmt(state.universe.total)}종목 · 코스피 ${fmt(state.universe.counts.KOSPI)} · 코스닥 ${fmt(state.universe.counts.KOSDAQ)} · ${state.universe.complete ? "두 시장 목록 확인" : "일부 시장 미확인"} · 조회 ${time(state.universe.fetchedAt)} KST. ${Object.entries(state.universe.sources || {}).map(([market, source]) => `${market}: ${source}`).join(" / ")}. ${state.universe.warnings.join(" ")} ${state.storageWarning}` : "테마 25종목 제한 없이 제공처의 코스피·코스닥 전체 목록을 조회합니다.";
    state.page = Math.max(0, Math.min(state.page, Math.ceil(found.length / 100) - 1));
    const page = found.slice(state.page * 100, (state.page + 1) * 100), foreign = $("screenForeign").value;
    $("screenRows").innerHTML = page.map(row => {
      const growth = growthCheck(row.quarters, state.filters.growthMode, state.filters.consecutive);
      let text = `<tr><td><button class="r-star ${isWatched(row.code) ? "active" : ""}" data-screen-watch="${row.code}" aria-label="${escape(row.name)} 관심 종목 ${isWatched(row.code) ? "해제" : "추가"}">${isWatched(row.code) ? "★" : "☆"}</button></td><td><button class="r-stock-name" data-screen-expand="${row.code}">${escape(row.name)}</button><small>${row.code} · ${row.market}</small></td><td>${priceCell(row)}</td><td>${valuationCell(row)}</td><td><b class="r-ok">${growth.streak}회 이상</b><small>${state.filters.growthMode.toUpperCase()} · ${date(growth.latestPeriod)}</small></td><td>${fmt(row.ratio.reserveRatio, 1)}%</td><td>${fmt(row.ratio.debtRatio, 1)}%<small>${date(row.ratio.period)}</small></td><td class="${row[foreign] > 0 ? "r-up" : row[foreign] < 0 ? "r-down" : ""}">${fmt(row[foreign])}<small>${escape(row[`${foreign}Source`] || row.foreignSource || "KIS")} · ${date(row[`${foreign}AsOf`] || row.foreignAsOf)}</small></td><td><button class="r-button r-button-quiet" data-screen-company="${row.code}">기업 검증</button></td></tr>`;
      if (state.expanded === row.code) text += `<tr><td colspan="9"><div class="r-screen-evidence"><b>${escape(row.name)} · ${row.financialSource === "NAVER" ? "NAVER 확정 개별 분기 · 금액 단위 억원" : `누적 손익을 개별 분기로 환산 · ${row.fiscalMonth}월 결산`}</b><table class="r-table"><thead><tr><th>분기 결산월</th><th>개별 매출액</th><th>개별 영업이익</th></tr></thead><tbody>${row.quarters.slice(-8).reverse().map(q => `<tr><td>${date(q.period)}</td><td>${fmt(q.revenue, 2)}</td><td>${fmt(q.operatingIncome, 2)}</td></tr>`).join("")}</tbody></table><p class="r-footnote">${row.financialSource === "NAVER" ? "NAVER 공개 분기 재무" : "금액 단위는 KIS 손익 원자료 기준"}. ${escape((row.errors || []).join(" · "))}</p></div></td></tr>`;
      return text;
    }).join("") || `<tr><td colspan="9" class="r-table-empty">${scanned.length && !financials && incomplete ? "재무자료 조회 실패·부족으로 조건을 판단할 수 없습니다. 아래 오류를 확인한 뒤 다시 조회하세요." : "아직 확인된 조건 충족 기업이 없습니다. 전체 조건검색을 시작하거나 조건과 실적 기준을 확인하세요."}</td></tr>`;
    $("screenPageInfo").textContent = `${fmt(found.length)}종목 · ${found.length ? state.page * 100 + 1 : 0}~${Math.min((state.page + 1) * 100, found.length)} 표시`;
    $("screenPrev").disabled = state.page === 0; $("screenNext").disabled = (state.page + 1) * 100 >= found.length;
    $("screenResultMeta").textContent = `${state.filters.consecutive}회 연속 ${state.filters.growthMode.toUpperCase()} 동반 증가 · 유보율 ${fmt(state.filters.minReserve)}% 이상 · 부채비율 ${fmt(state.filters.maxDebt)}% 이하${state.filters.positiveProfit ? " · 최근 영업흑자" : ""}`;
    $("screenExport").disabled = !found.length; $("screenRefresh").disabled = state.running || !found.length;
    const others = scanned.filter(r => r.evaluation.pass !== true);
    $("screenOtherSummary").textContent = `미충족 ${scanned.filter(r => r.evaluation.pass === false).length} · 자료 부족 ${incomplete} · 미조회 ${members().length - scanned.length}종목`;
    $("screenOtherRows").innerHTML = others.slice(0, 200).map(row => `<tr><td>${escape(row.name)} ${row.code}</td><td>${escape(row.evaluation.reason)}</td><td>${escape((row.errors || []).join(" · "))}</td></tr>`).join("") || '<tr><td colspan="3">조회 후 표시합니다.</td></tr>';
    tableNavigation.refresh();
  }
  async function fetchUniverse() {
    $("screenUniverse").disabled = true;
    try { message("코스피·코스닥 전체 목록을 불러오는 중입니다."); state.universe = await api("/universe"); await save(); render(); message(state.universe.complete ? "코스피·코스닥 전체 목록을 불러왔습니다. 조건검색을 시작하면 재무자료를 순서대로 확인합니다." : state.universe.warnings.join(" ")); }
    finally { $("screenUniverse").disabled = state.running; }
  }
  function lock(value) {
    for (const id of ["screenMarket", "screenGrowthMode", "screenConsecutive", "screenReserve", "screenDebt", "screenProfit", "screenUniverse", "screenRun"]) $(id).disabled = value;
    $("screenStop").hidden = !value; $("screenStop").disabled = false;
  }
  async function run(refreshPrice = false) {
    if (state.running) return;
    if (discovery.isRunning()) { message("옥석 가리기 조회가 끝난 뒤 직접 조건검색을 시작하세요."); return; }
    if (!canStart()) { message("진행 중인 테마 스캔을 마친 뒤 전체시장 조건검색을 시작하세요."); return; }
    try { state.filters = readFilters(); } catch (error) { message(error.message, true); return; }
    state.running = true; state.stopped = false; state.halt = null; lock(true);
    let done = 0, cacheHits = 0, reads = 0, errors = 0, failedBatches = 0;
    const started = Date.now();
    try {
      if (!state.universe) await fetchUniverse();
      const selected = members();
      const queue = selected.filter(stock => refreshPrice ? evaluateScreen(state.records.get(stock.code), state.filters).pass === true : needsScreenFetch(state.records.get(stock.code), state.filters));
      if (!queue.length) { render(); message("저장된 자료로 조건을 적용했습니다. 최신 가격이 필요하면 ‘통과 기업 시세·수급 갱신’을 누르세요."); return; }
      $("screenProgress").hidden = false; $("screenProgressBar").value = 0; $("screenProgressPct").textContent = "0%";
      message("처음 2종목의 KIS 연결과 재무 응답을 확인한 뒤 전체 검색을 진행합니다.");
      const halt = detail => {
        state.stopped = true; state.halt ||= detail;
        message(state.halt.message, true); root.querySelector("details.r-errors").open = true;
      };
      const processBatch = async (batch, preflight = false) => {
        try {
          const result = await api("/batch", { codes: batch.map(r => r.code), filters: state.filters, refreshPrice });
          for (const row of result.records) { state.records.set(row.code, row); cacheHits += row.cacheHits || 0; reads += row.providerReads || 0; if (row.errors?.length) errors++; }
          failedBatches = 0;
          const noFinancials = result.records.length && result.records.every(row => !row.ratio && row.errors?.length);
          if (result.halt || noFinancials) halt(result.halt || { message: "재무비율 조회가 연속 실패해 중단했습니다. 아래 오류를 확인한 뒤 다시 조회하세요." });
        } catch (error) {
          errors += batch.length; failedBatches++;
          if (preflight || [400, 401, 403, 429].includes(error.status) || failedBatches >= 2) halt({ message: `조회 연결 실패로 중단했습니다. ${error.message}` });
          else message(error.message, true);
        }
        done += batch.length;
        const percent = Math.round(done / queue.length * 100), minutes = done ? Math.ceil((Date.now() - started) / done * (queue.length - done) / 60000) : null;
        $("screenProgressBar").value = percent; $("screenProgressPct").textContent = `${percent}%`;
        $("screenProgressText").textContent = `이번 시도 ${done}/${queue.length} · 캐시 ${cacheHits} · 제공처 조회 시도 ${reads} · 오류 ${errors}${minutes && !state.stopped ? ` · 남은 시간 약 ${minutes}분` : ""}`;
        render(); if (done % 16 === 0 || done === queue.length || state.stopped) await save();
      };
      let next = 0;
      if (!state.stopped) { next = Math.min(2, queue.length); await processBatch(queue.slice(0, next), true); }
      const worker = async () => {
        while (next < queue.length && !state.stopped) {
          const batch = queue.slice(next, next + 2); next += batch.length;
          await processBatch(batch);
        }
      };
      await Promise.all([worker(), worker()]);
      $("screenProgressText").textContent = `${state.halt ? "연결 오류로 중단 · 이어서 조회 가능" : state.stopped ? "중지됨 · 이어서 조회 가능" : "조회 종료"} · 이번 시도 ${done}/${queue.length} · 캐시 ${cacheHits} · 제공처 조회 시도 ${reads} · 오류 ${errors}`;
      if (!state.halt) {
        const unknown = records().filter(row => state.records.has(row.code) && row.evaluation.pass === null).length;
        message(state.stopped ? "현재까지의 결과를 저장했습니다. 다시 조회하면 이어서 처리합니다." : errors || unknown ? `조회 종료 · 오류 ${errors}종목 · 판단 보류 ${unknown}종목. 자료가 없는 기업은 조건 미충족으로 판단하지 않습니다.` : "조회가 끝났습니다. 확인된 재무자료로 조건을 적용했습니다.", errors > 0);
      }
      await save();
    } catch (error) { state.stopped = true; message(error.message, true); }
    finally { state.running = false; lock(false); render(); }
  }
  $("screenUniverse").addEventListener("click", () => fetchUniverse().catch(error => message(error.message, true)));
  $("screenForm").addEventListener("submit", event => { event.preventDefault(); run(); });
  $("screenStop").addEventListener("click", () => { state.stopped = true; $("screenStop").disabled = true; $("screenProgressText").textContent = "현재 배치가 끝나면 중지하고 결과를 저장합니다."; });
  $("screenRefresh").addEventListener("click", () => run(true));
  for (const id of ["screenMarket", "screenGrowthMode", "screenConsecutive", "screenReserve", "screenDebt", "screenProfit"]) $(id).addEventListener("change", () => {
    try { state.filters = readFilters(); state.page = 0; render(); save(); } catch (error) { message(error.message, true); }
  });
  for (const id of ["screenSearch", "screenSort", "screenForeign"]) $(id).addEventListener(id === "screenSearch" ? "input" : "change", () => { state.page = 0; render(); });
  $("screenPrev").addEventListener("click", () => { state.page--; render(); }); $("screenNext").addEventListener("click", () => { state.page++; render(); });
  $("screenRows").addEventListener("click", async event => {
    const quote = event.target.closest("[data-discover-quote]");
    if (quote) {
      quote.disabled = true;
      try {
        const result = await api("/quotes", { codes: [quote.dataset.discoverQuote] });
        if (!result.records.length) throw new Error("시세 제공처 연결 보류 · 저장 자료를 유지합니다.");
        for (const record of result.records) state.records.set(record.code, mergeMarketRecord(state.records.get(record.code), record));
        await save(); render(); discovery.render();
      } catch (error) { message(error.message, true); }
      finally { quote.disabled = false; }
      return;
    }
    const star = event.target.closest("[data-screen-watch]"); if (star) { onWatch(star.dataset.screenWatch); render(); return; }
    const expand = event.target.closest("[data-screen-expand]"); if (expand) { state.expanded = state.expanded === expand.dataset.screenExpand ? null : expand.dataset.screenExpand; render(); return; }
    const company = event.target.closest("[data-screen-company]"); if (company) { const stock = state.universe.stocks.find(r => r.code === company.dataset.screenCompany); if (stock) onCompany(stock); }
  });
  $("screenExport").addEventListener("click", () => {
    const text = csvText(["코드", "기업", "시장", "비교", "연속증가", "실적기간", "유보율_%", "부채비율_%", "재무기간", "52주최저", "현재가", "52주최고", "최저가대비_%", "PER_배", "PBR_배", "배수출처", "배수기준", "외국인1일_주", "외국인5일_주", "외국인20일_주", "수급기준일", "시세조회시각"], matching().map(r => [r.code, r.name, r.market, state.filters.growthMode, r.evaluation.growth.streak, r.evaluation.growth.latestPeriod, r.ratio.reserveRatio, r.ratio.debtRatio, r.ratio.period, r.low52, r.price, r.high52, r.distanceLow, valuationEvidence(r).per, valuationEvidence(r).pbr, valuationEvidence(r).source, valuationEvidence(r).at, r.foreign1, r.foreign5, r.foreign20, r.foreignAsOf, r.quoteAt]));
    const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" })); const a = document.createElement("a"); a.href = url; a.download = "whole-market-screen.csv"; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  (async () => {
    try {
      const saved = await load();
      if (saved?.version === 1 && Array.isArray(saved.universe?.stocks)) {
        state.universe = saved.universe; state.records = new Map((saved.records || []).filter(r => /^\d{6}$/.test(r.code)).map(r => [r.code, r]));
        try {
          state.filters = validateScreen(saved.filters);
          $("screenMarket").value = state.filters.market; $("screenGrowthMode").value = state.filters.growthMode; $("screenConsecutive").value = state.filters.consecutive;
          $("screenReserve").value = state.filters.minReserve; $("screenDebt").value = state.filters.maxDebt; $("screenProfit").checked = state.filters.positiveProfit;
        } catch { state.filters = { ...DEFAULT_SCREEN }; }
      }
    } catch { state.storageWarning = "브라우저 저장소를 사용할 수 없어 결과는 현재 페이지에서만 유지됩니다."; }
    finally { state.ready = true; $("screenRun").disabled = false; $("screenUniverse").disabled = false; discovery.ready(state.universe); render(); }
  })();
  render();
  return { isRunning: () => state.running || discovery.isRunning(), render: () => { render(); discovery.render(); } };
}
