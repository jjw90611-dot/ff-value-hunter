import { renderDetailedReport } from "./analysis-report.js";

const escape = value => String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]));
export function initAnalystResearch({ api, getMapping, snapshots, say }) {
  const $ = id => document.getElementById(id), saved = new Map(); let running = false;
  function shell(code) {
    return `<article class="analyst-stock-result" id="analyst-result-${code}"><div id="analyst-detailed-${code}"><p>실적·뉴스·공시를 각각 확인하고 있습니다…</p></div><details class="a-ai-extra"><summary>전문가 3개 관점의 추가 해석</summary><p class="r-footnote">위 보고서의 수치와 별개로, 연결된 모델 또는 기존 KIS 규칙으로 추가 해석합니다.</p><button class="r-button" data-extra-analysis="${code}">추가 해석 실행</button><div class="analyst-report-grid" id="analyst-extra-${code}"></div></details></article>`;
  }
  function render(code) {
    const item = saved.get(code);
    $(`analyst-detailed-${code}`).innerHTML = renderDetailedReport(item.stock, item.research, {}, getMapping(), [...snapshots.values()]);
  }
  async function resolve(value) {
    if (/^\d{6}$/.test(value)) return { code: value, name: value };
    const result = await api(`/api/search-stocks?q=${encodeURIComponent(value)}&limit=10`), items = result.items || [];
    const norm = text => String(text || "").replace(/\s/g, "").toLowerCase();
    const exact = items.find(item => norm(item.name) === norm(value) || norm(item.englishName) === norm(value));
    if (exact) return exact;
    if (items.length === 1) return items[0];
    if (items.length > 1) throw new Error(`'${value}' 검색 결과가 여러 개입니다: ${items.slice(0,4).map(item => `${item.name}(${item.code})`).join(", ")}. 원하는 종목의 코드를 입력하세요.`);
    throw new Error(`종목을 찾지 못했습니다: ${value}`);
  }
  async function run() {
    if (running) return;
    const queries = [...new Set($("analystCodes").value.split(/[\n,，;；]+/).map(value => value.trim()).filter(Boolean))];
    if (!queries.length || queries.length > 5) { say("기업명 또는 6자리 종목코드를 1~5개 입력하세요.", true); return; }
    running = true; $("analystRun").disabled = true; $("analystReports").innerHTML = ""; saved.clear(); say("");
    $("analystStockProgress").hidden = false;
    const total = queries.length * 4; let completed = 0, successful = 0, failed = 0, partial = 0;
    const progress = (text, count = completed) => {
      completed = count;
      const pct = Math.round(completed/total*100);
      $("analystStockProgressText").textContent = text; $("analystStockProgressPct").textContent = `${pct}%`; $("analystStockProgressBar").value = pct;
    };
    progress("분석 연결 확인 중", 0);
    try {
      const status = await api("/api/radar/status");
      if (!status.kis) throw new Error("KIS 연결 설정을 확인해야 합니다.");
      for (const [i, query] of queries.entries()) {
        const base = i*4;
        try {
          progress(`${query} · 종목 확인 중`, base);
          const identity = await resolve(query);
          if (saved.has(identity.code)) { progress("동일 종목 중복 입력을 건너뛰었습니다.", base+4); continue; }
          progress(`${identity.name || query} · 시세·수급·차트 확인 중`, base+1);
          const previous = snapshots.get(identity.code);
          const stock = previous && Date.now()-Date.parse(previous.fetchedAt) < 300000 ? previous : (await api(`/api/radar/stocks/${identity.code}`)).stock;
          snapshots.set(stock.code, stock);
          progress(`${stock.name} · 분기·연간 실적과 뉴스·공시를 함께 조회 중`, base+2);
          $("analystReports").insertAdjacentHTML("beforeend", shell(stock.code));
          let research;
          try { research = (await api(`/api/radar/research?code=${stock.code}`)).research; }
          catch (error) {
            if (error.status === 401) throw error;
            research = { fetchedAt: new Date().toISOString(), failures: [{ message: "기업 자료 연결에 실패했습니다. 아래 다시 조회 버튼으로 재시도할 수 있습니다." }], news: { available: false }, disclosures: { available: false } };
          }
          progress(`${stock.name} · 7단계 해석과 단기·중장기 의견 정리 중`, base+3);
          saved.set(stock.code, { stock, research }); render(stock.code);
          successful++;
          if (!research.financials || !research.news?.available || !research.disclosures?.available || research.financials?.stale || research.financials?.annualStale || research.failures?.length) partial++;
          progress(`${stock.name} 상세 보고서 작성 완료`, base+4);
        } catch (error) {
          if (error.status === 401) throw error;
          failed++;
          $("analystReports").insertAdjacentHTML("beforeend", `<div class="r-message r-message-error">${escape(query)}: ${escape(error.message)}</div>`);
          progress(`${query} · 조회 실패 · 다른 종목은 계속 확인합니다.`, base+4);
        }
      }
      progress(`분석 종료 · 보고서 ${successful}개 · 일부 자료 미확인 ${partial}개 · 실패 ${failed}개`, total);
    } catch (error) { say(error.status === 401 ? "개인 접속키를 적용한 뒤 분석을 다시 눌러주세요." : error.message, true); progress("연결 확인 필요 · 입력한 종목은 그대로 남아 있습니다."); }
    finally { running = false; $("analystRun").disabled = false; }
  }
  $("analystReports").addEventListener("click", async event => {
    const retry = event.target.closest("[data-research-retry]"), extra = event.target.closest("[data-extra-analysis]");
    if (retry) {
      const code = retry.dataset.researchRetry, item = saved.get(code); if (!item) return;
      const buttons = [...$(`analyst-result-${code}`).querySelectorAll("[data-research-retry]")];
      buttons.forEach(button => { button.disabled = true; button.textContent = "자료 다시 확인 중…"; });
      try { item.research = (await api(`/api/radar/research?code=${code}&refresh=1`)).research; render(code); }
      catch (error) { say(`자료를 다시 가져오지 못했습니다. 기존 보고서를 유지합니다. ${error.message}`, true); }
      finally { buttons.filter(button => button.isConnected).forEach(button => { button.disabled = false; button.textContent = "다시 조회"; }); }
    }
    if (extra) {
      extra.disabled = true; const code = extra.dataset.extraAnalysis, target = $(`analyst-extra-${code}`); target.innerHTML = "";
      try {
        const status = await api("/api/radar/status");
        for (const role of ["flow", "technical", "business"]) {
          extra.textContent = `${{ flow: "수급", technical: "차트", business: "기업·뉴스" }[role]} 관점 확인 중…`;
          try {
            const { analysis } = await api("/api/radar/ai", { code, role });
            const notes = values => values.length ? `<ul>${values.map(note => `<li>${escape(note.text)}</li>`).join("")}</ul>` : "<p>이 관점에서 추가로 확인된 내용이 없습니다.</p>";
            target.insertAdjacentHTML("beforeend", `<article class="r-card analyst-expert-card"><h3>${escape(analysis.title)}</h3><b class="r-tag">${escape(analysis.report.stance)}</b><h4>확인한 점</h4>${notes(analysis.report.observations)}<h4>주의할 점</h4>${notes(analysis.report.risks)}<p class="r-footnote">${analysis.method === "rules" ? "KIS 규칙 분석" : escape(analysis.model)} · 근거 숫자는 위 상세 보고서와 함께 확인하세요.</p></article>`);
          } catch (error) { target.insertAdjacentHTML("beforeend", `<p class="r-message r-message-error">${escape(error.message)}</p>`); }
          if (status.ai && role !== "business") await new Promise(resolve => setTimeout(resolve, 1700));
        }
      } catch (error) { say(error.message, true); }
      finally { extra.disabled = false; extra.textContent = "추가 해석 다시 실행"; }
    }
  });
  return { run, isRunning: () => running };
}
