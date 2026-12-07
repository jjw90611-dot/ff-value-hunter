import { rankedDiscovery } from "./discovery-engine.js";
import { csvText } from "./radar-engine.js";

export function initDiscovery({ root, api, getRecords, onRecords, onUniverse, persist, onCompany, onWatch, isWatched, canStart }) {
  const $ = id => root.querySelector(`#${id}`);
  const escape = value => String(value ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fmt = (value, digits = 0) => Number.isFinite(value) ? value.toLocaleString("ko-KR", { maximumFractionDigits: digits }) : "—";
  const date = value => {
    const raw = String(value || "");
    if (/^\d{6,8}$/.test(raw)) return `${raw.slice(0, 4)}.${raw.slice(4, 6)}${raw.length === 8 ? `.${raw.slice(6)}` : ""}`;
    return Number.isFinite(Date.parse(raw)) ? new Date(raw).toISOString().slice(0, 10) : "미확인";
  };
  const state = { index: null, running: false, stopped: false, page: 0, skipRatios: false, skipQuarters: false };
  root.innerHTML = `<div class="r-section-head"><div><span class="r-kicker">QUALITY · GROWTH · VALUE · FLOW</span><h2>내 성향으로 주식 옥석 가리기</h2><p>흑자 기업에서 출발해 실적 성장·재무 안정·저가권·외국인 매수 근거를 모읍니다.</p></div></div>
    <div class="r-discovery-actions"><button id="discoverRun" class="r-button r-button-primary" disabled>내 성향으로 옥석 가리기</button><button id="discoverMore" class="r-button" disabled>다음 60기업 더 확인</button><button id="discoverStop" class="r-button" hidden>중지</button><button id="discoverExport" class="r-button r-button-quiet" disabled>후보 CSV</button></div>
    <p class="r-footnote">별도 선택 없이 시작합니다. 전체 시장의 공식 기초 실적을 먼저 비교하고, 우선 후보 60기업의 최신 근거를 확인합니다. 모든 조건을 동시에 만족해야만 보이는 방식이 아닙니다.</p>
    <div id="discoverMessage" class="r-notice" role="status" aria-live="polite">버튼을 누르면 전체 기초 후보를 먼저 표시합니다. 정밀 조회 전의 분기 성장·유보율·부채·52주·수급은 미확인입니다.</div>
    <div id="discoverStats" class="r-summary-grid"></div><p id="discoverProgress" class="r-footnote"></p>
    <div class="r-section-head"><div><h3>근거를 비교할 검토 후보</h3><p id="discoverBasis">기초 후보와 핵심 조건을 확인한 기업을 구분합니다.</p></div><label class="r-search"><input id="discoverSearch" type="search" placeholder="기업명 · 종목코드" aria-label="옥석 후보 검색"></label></div>
    <div class="r-table-wrap"><table class="r-table"><thead><tr><th>기업 / 시장</th><th>확인 점수</th><th>자료 상태 / ROE</th><th>매출·이익 성장</th><th>유보 / 부채</th><th>52주 위치 / 현재가</th><th>외국인 5일 (주)</th><th>검토 근거 / 남은 확인</th><th>기업 확인</th></tr></thead><tbody id="discoverRows"></tbody></table></div>
    <div class="r-screen-pagination"><span id="discoverPages"></span><div class="r-inline"><button id="discoverPrev" class="r-button r-button-quiet">이전</button><button id="discoverNext" class="r-button r-button-quiet">다음</button></div></div>
    <details class="r-errors"><summary>선별 기준과 자료 범위</summary><p>확인된 근거에만 가점합니다: 분기 성장 30·재무 안정 25(부채 12·유보 8·ROE 5)·52주 저가 근접 25·외국인 순매수 15·영업흑자 5. 확인율은 자료가 있는 항목의 비중이며 점수는 미확인 항목을 제외해 100점으로 환산하지 않습니다. 점수는 수익률 예측이 아닙니다.</p><p>거래정지·관리·정리매매·스팩·우선주와 음수 부채비율은 기본 후보에서 제외합니다. 기초 파일의 영업흑자·ROE는 연속 성장이나 낮은 부채를 증명하지 않습니다. 핵심 조건 확인은 2회 이상 매출·영업이익 성장·유보율 1,000% 이상·부채 150% 이하·분기 흑자와 가격/수급 자료가 모두 있을 때만 표시합니다. 52주 저가권·외국인 순매수 여부는 별도 근거로 확인하세요.</p><p id="discoverSources">기초 실적의 기준 시점과 정밀 조회 범위를 표시합니다.</p><div id="discoverErrors"></div></details>`;
  const message = (text, warning = false) => { $("discoverMessage").textContent = text; $("discoverMessage").classList.toggle("r-message-error", warning); };
  const rows = () => rankedDiscovery(state.index?.stocks || [], getRecords(), $("discoverSearch").value);
  function render() {
    const all = rankedDiscovery(state.index?.stocks || [], getRecords()), found = rows();
    state.page = Math.max(0, Math.min(state.page, Math.ceil(found.length / 40) - 1));
    const checked = (state.index?.stocks || []).filter(stock => getRecords().get(stock.code)?.discoveryAt).length;
    $("discoverStats").innerHTML = [["전체 시장", state.index?.total || 0], ["검토 후보", all.length], ["정밀 조회 시도", checked], ["핵심 조건 확인", all.filter(row => row.discovery.verified).length]].map(([label, value]) => `<div class="r-mini-card"><span>${label}</span><b>${fmt(value)}종목</b></div>`).join("");
    $("discoverBasis").textContent = `기초 후보를 포함한 ${fmt(found.length)}기업 · 미확인은 통과로 간주하지 않습니다.`;
    $("discoverRows").innerHTML = found.slice(state.page * 40, (state.page + 1) * 40).map(row => {
      const d = row.discovery;
      return `<tr><td><b>${escape(row.name)}</b><small>${row.code} · ${row.market}</small></td><td><b>${fmt(d.score, 1)} / 100</b><small>확인율 ${d.coverage}%</small></td><td><b class="${d.verified ? "r-ok" : ""}">${d.label}</b><small>ROE ${fmt(d.roe, 2)}% · 기초 ${date(row.fundamentals?.period)}</small></td><td>${d.parts.growth === null ? "미확인" : d.growth ? `${d.growth}회 동반 증가` : "연속 성장 미충족"}<small>${date(row.quarters?.at(-1)?.period)}</small></td><td>유보 ${fmt(row.ratio?.reserveRatio, 1)}%<small>부채 ${fmt(row.ratio?.debtRatio, 1)}% · ${date(row.ratio?.period)}</small></td><td>${fmt(row.position52, 2)}%<small>${fmt(row.price)}원 · ${date(row.quoteAt)}</small></td><td>${fmt(row.foreign5)}<small>기준 ${date(row.foreignAsOf)}</small></td><td>${escape(d.reasons.slice(0, 4).join(" · ") || "추가 확인 필요")}<small>${escape(d.missing.length ? `미확인: ${d.missing.join(" · ")}` : d.risks.join(" · ") || "핵심 자료 확인")}</small></td><td><button class="r-button r-button-quiet" data-discover-company="${row.code}">기업 검증</button><button class="r-star ${isWatched(row.code) ? "active" : ""}" data-discover-watch="${row.code}" aria-label="${escape(row.name)} 관심 종목">${isWatched(row.code) ? "★" : "☆"}</button></td></tr>`;
    }).join("") || '<tr><td colspan="9" class="r-table-empty">옥석 가리기를 시작하면 실제 기초 실적이 있는 후보부터 표시합니다.</td></tr>';
    $("discoverPages").textContent = `${fmt(found.length)}기업 · ${found.length ? state.page * 40 + 1 : 0}~${Math.min(found.length, (state.page + 1) * 40)} 표시`;
    $("discoverPrev").disabled = !state.page; $("discoverNext").disabled = (state.page + 1) * 40 >= found.length;
    $("discoverExport").disabled = !found.length; $("discoverMore").disabled = state.running || !state.index;
    const sources = Object.entries(state.index?.sources || {}).map(([market, source]) => `${market}: ${typeof source === "string" ? source : date(source.lastModified || source.downloadedAt)}`);
    $("discoverSources").textContent = `기초 파일 수집 ${date(state.index?.generatedAt || state.index?.fetchedAt)}. ${sources.join(" / ")}. 빠른 정밀 확인은 한 번에 60기업입니다. 전체 기업의 성장·유보·부채·가격·수급을 검증한 결과가 아닙니다.`;
  }
  const lock = value => { $("discoverRun").disabled = value; $("discoverMore").disabled = value || !state.index; $("discoverStop").hidden = !value; };
  async function start() {
    if (state.running || !canStart()) { message("진행 중인 조회를 마친 뒤 시작하세요."); return; }
    state.running = true; state.stopped = false; state.skipRatios = false; state.skipQuarters = false; lock(true);
    let done = 0, reads = 0, cache = 0, fatal = null;
    try {
      message("공식 KIS 전체 기초 실적을 불러와 검토 후보를 정리합니다.");
      state.index = await api("/discovery"); await onUniverse(state.index); render();
      const all = rankedDiscovery(state.index.stocks, getRecords());
      const queue = all.filter(stock => !(getRecords().get(stock.code)?.discoveryAt && Date.now() - new Date(getRecords().get(stock.code).discoveryAt).getTime() < 21600000)).slice(0, 60);
      if (!queue.length) { message("저장된 자료로 후보를 비교했습니다. 정밀 자료는 6시간 동안 재사용합니다."); return; }
      message(`기초 후보 ${fmt(all.length)}기업을 표시했습니다. 우선 ${queue.length}기업의 분기 실적·가격·수급을 확인합니다.`);
      $("discoverErrors").textContent = "";
      const process = async batch => {
        const result = await api("/enrich", { codes: batch.map(row => row.code), skipRatios: state.skipRatios, skipQuarters: state.skipQuarters });
        const merged = result.records.map(record => {
          const previous = getRecords().get(record.code) || {};
          if (state.skipRatios && !record.ratio) { record.ratio = previous.ratio || null; record.ratioAt = previous.ratioAt; }
          if (state.skipQuarters && !record.quartersLoaded) { record.quarters = previous.quarters || []; record.quartersLoaded = previous.quartersLoaded || false; record.quartersAt = previous.quartersAt; }
          const useful = record.ratio || record.quoteLoaded || record.quartersLoaded;
          if (useful) record.discoveryAt = new Date().toISOString();
          reads += record.providerReads || 0; cache += record.cacheHits || 0;
          return { ...previous, ...record };
        });
        if (result.records.every(record => record.errorDetails?.some(detail => detail.stage === "ratios"))) state.skipRatios = true;
        if (result.records.every(record => record.errorDetails?.some(detail => detail.stage === "quarters"))) state.skipQuarters = true;
        await onRecords(merged);
        const errors = merged.flatMap(record => record.errors || []);
        if (errors.length) $("discoverErrors").textContent = `정밀 조회 보류 사유: ${[...new Set(errors)].slice(0, 4).join(" / ")}`;
        if (result.halt) { fatal = result.halt; state.stopped = true; }
        done += batch.length;
        $("discoverProgress").textContent = `이번 정밀 조회 ${done}/${queue.length} · 캐시 ${cache} · 제공처 조회 시도 ${reads} · ${state.skipRatios ? "유보·부채 연결 보류, 다른 근거 확인 중" : "기업별 근거 수집"}`;
        render();
      };
      let next = Math.min(2, queue.length);
      if (!state.stopped) await process(queue.slice(0, next));
      const worker = async () => { while (!state.stopped && next < queue.length) { const batch = queue.slice(next, next + 2); next += batch.length; try { await process(batch); } catch (error) { state.stopped = true; fatal ||= { message: error.message }; } } };
      await Promise.all([worker(), worker()]);
      message(fatal ? `KIS 정밀 조회를 잠시 중단했습니다. ${fatal.message} 기초 후보는 계속 비교할 수 있으며 미확인 값은 빈 값으로 표시합니다.` : state.stopped ? "현재까지의 후보와 근거를 저장했습니다. 다시 시작하면 이어서 확인합니다." : `기초 후보와 이번 ${done}기업의 추가 근거를 정리했습니다.${state.skipRatios ? " 유보율·부채는 연결 보류 상태입니다. 다른 지표의 확인 여부를 함께 보세요." : ""}`, Boolean(fatal));
    } catch (error) {
      state.stopped = true;
      message(`정밀 조회를 완료하지 못했습니다. ${error.message} 기초 후보와 기존 확인 자료는 유지합니다.`, true);
    } finally { await persist(); state.running = false; lock(false); render(); }
  }
  $("discoverRun").addEventListener("click", start); $("discoverMore").addEventListener("click", start);
  $("discoverStop").addEventListener("click", () => { state.stopped = true; message("진행 중인 배치가 끝나면 저장하고 중지합니다."); });
  $("discoverSearch").addEventListener("input", () => { state.page = 0; render(); });
  $("discoverPrev").addEventListener("click", () => { state.page--; render(); }); $("discoverNext").addEventListener("click", () => { state.page++; render(); });
  $("discoverRows").addEventListener("click", event => {
    const watch = event.target.closest("[data-discover-watch]"); if (watch) { onWatch(watch.dataset.discoverWatch); render(); return; }
    const company = event.target.closest("[data-discover-company]"); if (company) { const stock = state.index.stocks.find(row => row.code === company.dataset.discoverCompany); if (stock) onCompany(stock); }
  });
  $("discoverExport").addEventListener("click", () => {
    const text = csvText(["코드", "기업", "시장", "확인점수", "확인율_%", "상태", "기초실적기간", "ROE_%", "연속성장", "유보율_%", "부채비율_%", "52주위치_%", "외국인5일_주", "수급기준일", "검토근거", "미확인"], rows().map(row => [row.code, row.name, row.market, row.discovery.score, row.discovery.coverage, row.discovery.label, row.fundamentals?.period, row.discovery.roe, row.discovery.growth, row.ratio?.reserveRatio, row.ratio?.debtRatio, row.position52, row.foreign5, row.foreignAsOf, row.discovery.reasons.join(" · "), row.discovery.missing.join(" · ")]));
    const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" })); const a = document.createElement("a"); a.href = url; a.download = "stock-discovery.csv"; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  render();
  return { isRunning: () => state.running, render, ready(index) { if (index?.stocks?.some(stock => stock.fundamentals)) state.index = index; $("discoverRun").disabled = false; render(); } };
}
