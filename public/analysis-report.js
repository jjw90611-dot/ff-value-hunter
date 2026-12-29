import { shiftPeriod, profitEvidence, priceEvidence, valuationEvidence } from "./screener-engine.js";
import { mergeMarketRecord } from "./market-data.js";
import { priceCell, valuationCell } from "./stock-presentation.js";

const escape = value => String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]));
const known = Number.isFinite;
const fmt = (value, digits = 1) => known(value) ? value.toLocaleString("ko-KR", { maximumFractionDigits: digits }) : "미확인";
const pct = value => known(value) ? `${value > 0 ? "+" : ""}${fmt(value)}%` : "비교자료 없음";
const period = value => /^\d{6}$/.test(value || "") ? `${value.slice(0, 4)}.${value.slice(4)}` : "미확인";
const day = value => /^\d{8}$/.test(value || "") ? `${value.slice(0,4)}.${value.slice(4,6)}.${value.slice(6)}` : Number.isFinite(Date.parse(value)) ? new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", dateStyle: "medium" }).format(new Date(value)) : "미확인";
const stamp = value => Number.isFinite(Date.parse(value)) ? new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", dateStyle: "short", timeStyle: "short" }).format(new Date(value)) : "미확인";
const href = value => { try { const url = new URL(value); return url.protocol === "https:" ? escape(url.href) : "#"; } catch { return "#"; } };
const percentChange = (current, previous) => known(current) && known(previous) && previous > 0 ? (current / previous - 1) * 100 : null;

export function earningsChange(current, previous) {
  if (!known(current) || !known(previous)) return "비교자료 없음";
  if (previous <= 0 && current > 0) return "적자에서 흑자로 전환";
  if (previous > 0 && current <= 0) return "흑자에서 적자로 전환";
  if (previous < 0 && current < 0) return current > previous ? "적자 폭 감소" : current < previous ? "적자 폭 확대" : "적자 규모 동일";
  if (previous === 0) return current < 0 ? "손실 발생" : "동일";
  return `${pct(percentChange(current, previous))} ${current > previous ? "증가" : current < previous ? "감소" : "동일"}`;
}

export function buildDetailedAnalysis(stock, research = {}, suppliedQuote = {}) {
  const financials = research.financials || {}, quarters = [...(financials.quarters || [])].sort((a, b) => a.period.localeCompare(b.period));
  const annuals = [...(financials.annualHistory || [])].sort((a, b) => a.period.localeCompare(b.period)), latest = quarters.at(-1), annual = annuals.at(-1) || financials.annual;
  const previous = latest && quarters.find(row => row.period === shiftPeriod(latest.period, -3));
  const yearAgo = latest && quarters.find(row => row.period === shiftPeriod(latest.period, -12));
  let market = mergeMarketRecord({ code: stock.code, ...stock.marketQuote }, suppliedQuote);
  if (research.profile?.quote) market = mergeMarketRecord(market, research.profile.quote);
  if (!known(market.price) && known(stock.currentPrice) && stock.currentPrice > 0) market = { ...market, price: stock.currentPrice, quoteSource: "KIS", quoteAt: stock.fetchedAt };
  const ratio = financials.ratio || {}, margin = latest?.revenue > 0 && known(latest.operatingIncome) ? latest.operatingIncome / latest.revenue * 100 : null;
  const record = { ...financials, ...market, annual }, profits = profitEvidence(record), price = priceEvidence(market), valuation = valuationEvidence(record);
  const t = stock.technical || {}, bars = stock.series || [], recent = bars.slice(-21, -1);
  const resistance = recent.length === 20 ? Math.max(...recent.map(row => row.high)) : null, support = recent.length === 20 ? Math.min(...recent.map(row => row.low)) : null;
  const moving = known(stock.close) && known(t.ma20) && known(t.ma60), upward = moving && stock.close > t.ma20 && t.ma20 > t.ma60;
  const flow = stock.flow || {}, flowKnown = known(flow.foreign5) && known(flow.institution5), jointBuy = flowKnown && flow.foreign5 > 0 && flow.institution5 > 0;
  const fresh = !financials.stale && known(latest?.operatingIncome), warningDisclosure = (research.disclosures?.items || []).some(item => item.weight > 0);
  const overheated = known(t.rsi) && t.rsi >= 75 || known(stock.return5) && stock.return5 >= 25;
  const riskNotes = [], positiveNotes = [];
  if (jointBuy) positiveNotes.push("최근 5거래일에 외국인과 기관이 함께 순매수했습니다.");
  else if (flowKnown && flow.foreign5 < 0 && flow.institution5 < 0) riskNotes.push("외국인과 기관이 최근 5거래일에 함께 순매도했습니다.");
  if (upward) positiveNotes.push("종가가 최근 20일·60일 평균 위에 있어 가격 흐름이 위쪽입니다.");
  else if (moving && stock.close < t.ma60) riskNotes.push("종가가 60일 평균보다 낮아 중기 가격 흐름이 약합니다.");
  if (latest?.operatingIncome > 0) positiveNotes.push("최근 확정 분기에 본업에서 이익을 냈습니다.");
  else if (known(latest?.operatingIncome)) riskNotes.push("최근 확정 분기의 영업이익이 양수가 아닙니다.");
  if (known(annual?.operatingIncome) && annual.operatingIncome <= 0) riskNotes.push("최근 확정 연간 영업이익이 양수가 아닙니다. 분기 회복이 이어지는지 확인해야 합니다.");
  if (known(ratio.debtRatio) && ratio.debtRatio > 150) riskNotes.push(`부채비율이 ${fmt(ratio.debtRatio)}%로 설정한 재무 안정 기준 150%를 넘습니다.`);
  if (overheated) riskNotes.push("최근 상승 속도가 빨라 추격 매수 시 큰 가격 변동을 겪을 수 있습니다.");
  if (warningDisclosure) riskNotes.push("최근 공시 제목에서 위험 관련 항목이 확인됐습니다. 원문과 정정 공시를 확인해야 합니다.");
  if (financials.stale || financials.annualStale) riskNotes.push("최신 재무 연결이 일부 지연돼 저장된 실적이 포함되어 있습니다. 수집일을 확인하세요.");
  const short = { label: "관망", reason: "수급과 가격 흐름이 함께 좋아지는 조건을 기다리는 구간입니다.", conditions: [], invalidation: [] };
  if (!flowKnown || !moving) { short.label = "자료 보완"; short.reason = "수급 또는 이동평균 자료가 부족해 진입 판단을 보류합니다."; }
  else if (overheated) { short.label = "추격 주의"; short.reason = "상승 폭이 커진 상태입니다. 거래량을 동반한 지지 확인을 먼저 봅니다."; }
  else if (jointBuy && upward && fresh && latest.operatingIncome > 0 && research.disclosures?.available && research.news?.available && !warningDisclosure) { short.label = "분할 접근 검토"; short.reason = "수급·가격 흐름·최근 분기 이익이 함께 확인됐습니다. 지지 가격 유지와 공시 원문 확인을 조건으로 나눠 접근할지 검토할 수 있습니다."; }
  else if (jointBuy && upward) { short.label = "조건부 관찰"; short.reason = "수급과 차트는 양호하지만 실적 또는 공시 확인이 더 필요합니다."; }
  if (known(t.ma20)) { short.conditions.push(`20일 평균 ${fmt(t.ma20, 0)}원 위에서 종가가 유지되는지 확인합니다.`); short.invalidation.push(`종가가 20일 평균 ${fmt(t.ma20, 0)}원을 이탈하면 단기 상승 해석을 다시 확인합니다.`); }
  if (known(resistance)) short.conditions.push(`최근 20거래일 고가 ${fmt(resistance, 0)}원 돌파 시 평소보다 많은 거래가 붙는지 확인합니다.`);
  short.conditions.push("외국인·기관의 동반 순매수가 다음 거래일에도 이어지는지 확인합니다.");
  short.invalidation.push("동반 매수에서 동반 매도로 바뀌거나 주요 악재 공시가 나오면 판단을 다시 검토합니다.");
  const long = { label: "관망", reason: "최근 확정 연간과 최근 4분기 손익이 모두 뒷받침되는지 더 확인해야 합니다.", conditions: [], invalidation: [] };
  if (!fresh || financials.annualStale || !profits.complete) { long.label = "자료 보완"; long.reason = "최근 분기·4분기 합계·연간 손익의 최신 자료를 모두 확인하지 못해 장기 판단을 보류합니다."; }
  else if (profits.pass && known(ratio.debtRatio) && ratio.debtRatio >= 0 && ratio.debtRatio <= 150 && !warningDisclosure && research.disclosures?.available && research.news?.available) { long.label = "중장기 검토 후보"; long.reason = "분기·최근 4분기·연간 손익과 부채 기준을 확인했습니다. 다음 실적에서도 이익이 유지되는지 확인할 후보입니다."; }
  else if (profits.pass === false) long.reason = "최근 분기·4분기 합계·연간 중 손익이 양수가 아닌 구간이 있습니다. 일시 회복인지 먼저 확인해야 합니다.";
  else if (warningDisclosure) long.reason = "손익은 확인됐지만 위험 관련 공시가 있어 공시 원문과 정정 여부를 먼저 확인해야 합니다.";
  else if (known(ratio.debtRatio) && ratio.debtRatio > 150) long.reason = "손익은 확인됐지만 부채비율이 설정한 150% 기준을 넘습니다. 부채 상환과 추가 자금 조달 부담을 확인해야 합니다.";
  else if (!research.disclosures?.available || !research.news?.available || !known(ratio.debtRatio)) { long.label = "자료 보완"; long.reason = "손익 자료는 확인됐지만 공시·뉴스 또는 부채비율을 더 확인해야 합니다."; }
  long.conditions.push("다음 분기 매출과 영업이익이 전년 같은 분기보다 개선되는지 확인합니다.", "투자·수주 관련 기사가 실제 매출과 현금으로 이어지는지 공시에서 확인합니다.");
  long.invalidation.push("영업 적자가 이어지거나 부채·자금 조달 부담이 커지면 장기 검토 우선순위를 낮춥니다.");
  const financialSummary = !latest ? "분기 실적을 가져오지 못했습니다. 실적이 없다는 뜻은 아니므로 다시 조회하세요." : `최근 ${period(latest.period)} 분기 영업이익은 ${fmt(latest.operatingIncome)}억원입니다. ${latest.operatingIncome > 0 ? "본업에서 흑자를 냈습니다." : "본업의 이익 회복을 확인해야 합니다."}${annual && known(annual.operatingIncome) && annual.operatingIncome <= 0 ? " 최근 확정 연간은 적자이므로 분기 회복과 구분해서 보세요." : ""}`;
  return { stock, research, record, market, price, valuation, latest, previous, yearAgo, annual, annuals, quarters, ratio, margin, profits, support, resistance, short, long, positiveNotes, riskNotes, financialSummary };
}

const list = values => `<ul>${values.map(value => `<li>${escape(value)}</li>`).join("")}</ul>`;
const section = (n, title, content, summary) => `<section class="a-report-section"><h3><span>${n}</span>${title}</h3>${content}${summary ? `<p class="a-one-line"><b>쉽게 보면</b>${escape(summary)}</p>` : ""}</section>`;
const retry = (code, label) => `<button class="r-button r-button-quiet a-research-retry" data-research-retry="${escape(code)}">${label} 다시 조회</button>`;
function financialTable(rows) {
  if (!rows.length) return "<p>확정 실적 자료를 가져오지 못했습니다.</p>";
  return `<div class="r-table-wrap"><table class="r-table a-financial-table"><thead><tr><th>확정 기간</th><th>매출액</th><th>영업이익</th><th>순이익</th><th>영업이익률</th></tr></thead><tbody>${rows.map(row => `<tr><td>${period(row.period)}</td>${[row.revenue, row.operatingIncome, row.netIncome].map(value => `<td class="${value < 0 ? "r-profit-loss" : ""}">${fmt(value)}</td>`).join("")}<td>${row.revenue > 0 && known(row.operatingIncome) ? `${fmt(row.operatingIncome / row.revenue * 100)}%` : "미확인"}</td></tr>`).join("")}</tbody></table></div>`;
}
function overview(d) {
  return section(1, "종목 기본정보와 가격", `<div class="a-overview-grid"><div><b>${escape(d.research.profile?.name || d.stock.name)}</b><p>${escape(d.stock.code)} · ${escape(d.research.profile?.market || d.stock.market || "시장 미확인")}</p><p>업종: ${escape(d.stock.industry || "제공처 업종명 미확인")}</p><p>시가총액 ${known(d.stock.marketCap) ? `${fmt(d.stock.marketCap / 1e8, 0)}억원` : "미확인"}</p></div><div>${priceCell(d.market).replaceAll("data-discover-quote", "data-research-retry")}</div><div>${valuationCell(d.record)}<p class="r-footnote">PER은 이익 대비 주가, PBR은 순자산 대비 주가입니다. 배수가 낮아도 적자·사업 악화 여부를 함께 봐야 합니다.</p></div></div><p class="r-footnote">현재가 조회 ${stamp(d.market.quoteAt)} · 분석 일봉 기준 ${day(d.stock.asOf)}</p>`);
}
function financials(d) {
  const latest = d.latest;
  return section(2, "실적과 재무 상태", `<h4>확정 분기 실적 <small>단위: 억원 · 예상치 제외</small></h4>${financialTable(d.quarters.slice(-5))}<div class="a-comparison-grid"><p><b>직전 분기와 비교</b>매출 ${pct(percentChange(latest?.revenue, d.previous?.revenue))}<br>영업이익 ${earningsChange(latest?.operatingIncome, d.previous?.operatingIncome)}</p><p><b>전년 같은 분기와 비교</b>매출 ${pct(percentChange(latest?.revenue, d.yearAgo?.revenue))}<br>영업이익 ${earningsChange(latest?.operatingIncome, d.yearAgo?.operatingIncome)}</p></div><h4>확정 연간 실적 <small>단위: 억원</small></h4>${financialTable(d.annuals)}${d.research.financials?.annualStale ? `<p class="r-footnote">연간 실적 연결 지연 · 저장된 연간 자료 사용 · 수집 ${stamp(d.research.financials.annualAt)}</p>` : ""}<div class="a-ratio-grid">${[["부채비율", d.ratio.debtRatio, "%"], ["유보율", d.ratio.reserveRatio, "%"], ["ROE · 자본 대비 순이익", d.ratio.roe, "%"], ["최근 분기 영업이익률", d.margin, "%"]].map(([label, value, unit]) => `<p><b>${label}</b>${known(value) ? `${fmt(value)}${unit}` : "미확인"}</p>`).join("")}</div><p class="r-footnote">ROE는 주주 자본으로 얼마의 순이익을 냈는지, 영업이익률은 매출에서 본업 이익이 차지하는 비중입니다. 유보율은 쌓인 잉여금의 자본금 대비 비율이며 현금 보유량과 다릅니다.</p><p class="r-footnote">${escape(d.research.sources?.financials?.source || "NAVER")} 확정 실적 · 수집 ${stamp(d.research.financials?.financialAt)}${d.research.financials?.stale ? " · 최신 연결 실패로 저장 자료 사용" : ""} · 연결/별도 범위는 제공처 원문 확인</p>${!latest || d.research.financials?.stale || d.research.financials?.annualStale ? retry(d.stock.code, "실적") : ""}`, d.financialSummary);
}
export function newsMarkup(research, code) {
  const news = research.news, disclosures = research.disclosures;
  const articleItems = news?.items || [], filings = disclosures?.items || [];
  const articles = !news?.available ? `<div class="a-source-error"><b>뉴스 제공처 연결에 실패했습니다.</b><p>${escape(news?.message || "다시 조회를 눌러주세요.")}</p>${retry(code, "뉴스")}</div>` : articleItems.length ? `<ol class="a-news-list">${articleItems.slice(0, 12).map(item => `<li><div><span class="r-tag">${escape(item.topic || "기업 동향")}</span><small>${escape(item.publisher || item.source)} · ${day(item.pubDate)}</small></div><a href="${href(item.link)}" target="_blank" rel="noopener noreferrer">${escape(item.title)}</a>${item.excerpt ? `<p>${escape(item.excerpt)}</p>` : ""}<p class="a-news-meaning"><b>확인할 점</b> ${escape(item.interpretation || "기사 원문과 공시에서 확인하세요.")}</p></li>`).join("")}</ol>` : `<p>${escape(news.message || "조회 범위 내 관련 뉴스 없음")}</p>`;
  const filingsHtml = !disclosures?.available ? `<div class="a-source-error"><b>공시 자료를 확인하지 못했습니다.</b><p>${escape(disclosures?.message || "공시 연결 상태를 확인하세요.")}</p>${disclosures?.status !== "unconfigured" ? retry(code, "공시") : ""}</div>` : filings.length ? `<ul class="a-filing-list">${filings.slice(0, 15).map(item => `<li><span>${day(item.date)}</span><a href="${href(item.link)}" target="_blank" rel="noopener noreferrer">${escape(item.title)}</a>${item.weight > 0 ? `<b class="r-profit-loss">${escape(item.category)}</b>` : ""}</li>`).join("")}</ul><p class="r-footnote">OpenDART · 최근 90일 공시 ${filings.length}/${fmt(disclosures.total, 0)}건${disclosures.truncated ? " · 최신 100건만 조회" : ""} · 공시 목록과 위험 단어 분류이며 본문 판단은 원문 확인 필요</p>` : `<p>OpenDART 최근 90일 조회 결과 공시가 없습니다.</p>`;
  const summary = !news?.available ? "뉴스를 못 가져온 상태이므로 호재나 악재가 없다고 판단할 수 없습니다." : `관련 기사 ${articleItems.length}건을 확인했습니다. 제목과 제공 요약으로 분류했으며, 계약·실적 같은 내용은 공시 원문과 함께 보세요.`;
  return section(3, "최근 뉴스·공시와 투자에 미칠 영향", `<h4>최근 90일 이내 기업 뉴스</h4><p class="r-footnote">${escape(news?.scope || "종목명과 직접 관련된 최신 기사 확인")}${news?.partial ? " · 일부 페이지 연결 실패" : ""} · 조회 ${stamp(news?.fetchedAt)}</p>${articles}<details class="a-filings" open><summary>최근 3개월 공시</summary>${filingsHtml}</details>`, summary);
}
function themes(d, mapping, snapshots) {
  const names = [...new Set(mapping.filter(row => row.code === d.stock.code).map(row => row.theme))], peers = d.research.profile?.peers || [];
  const themeHtml = names.length ? names.map(name => {
    const codes = new Set(mapping.filter(row => row.theme === name).map(row => row.code)), members = snapshots.filter(row => codes.has(row.code) && row.asOf === d.stock.asOf && known(row.value)).sort((a,b) => b.value-a.value);
    const leader = members.length >= 2 ? members[0] : null;
    return `<p><b>${escape(name)}</b> · ${leader ? `동일 날짜에 조회한 ${members.length}개 구성종목 중 거래대금 ${leader.code === d.stock.code ? "1위 · 대장 후보" : `1위 ${escape(leader.name)}`}` : "다른 구성종목 비교자료가 부족해 대장 여부는 보류합니다."}</p>`;
  }).join("") : "<p>등록된 테마 연결이 없습니다. 기사에 나온 단어만으로 수혜주를 확정하지 않습니다.</p>";
  const peerHtml = peers.length ? `<div class="a-peer-list">${peers.map(peer => `<a href="https://stock.naver.com/domestic/stock/${escape(peer.code)}/total" target="_blank" rel="noopener noreferrer"><b>${escape(peer.name)}</b><span>${pct(peer.change)}</span></a>`).join("")}</div><p class="r-footnote">NAVER 비교 기업의 조회 시점 등락률입니다. 동일 날짜 종가 기준의 업종 전체 추세와는 다릅니다.</p>` : "<p>현재 연결된 비교 기업 자료가 없습니다.</p>";
  return section(4, "관련 테마와 비교 기업", `${themeHtml}<h4>제공처가 함께 제시한 비교 기업</h4>${peerHtml}`, "테마 이름보다 회사의 실제 사업과 계약·매출 연결을 먼저 확인하세요. 테마 순위는 이번에 조회된 종목 범위 안에서만 비교합니다.");
}
function flowSection(d) {
  const f = d.stock.flow || {};
  const rows = [1, 5, 20].map(days => `<tr><td>최근 ${days}거래일</td>${["foreign", "institution", "individual"].map(key => `<td class="${f[`${key}${days}`] < 0 ? "r-down" : f[`${key}${days}`] > 0 ? "r-up" : ""}">${known(f[`${key}${days}`]) ? `${fmt(f[`${key}${days}`],0)}주` : "미확인"}</td>`).join("")}</tr>`).join("");
  const pair = [f.foreign5, f.institution5];
  const summary = pair.every(known) ? pair.every(value => value > 0) ? "외국인과 기관이 함께 사는 쪽입니다. 매수 흐름이 다음 거래일에도 이어지는지 보세요." : pair.every(value => value < 0) ? "외국인과 기관이 함께 파는 쪽입니다. 가격 상승만 보고 따라가기보다 수급 회복을 먼저 확인하세요." : "외국인과 기관의 방향이 다릅니다. 두 주체가 함께 매수하는 상태는 아닙니다." : "수급 자료가 일부 비어 있어 큰 투자자의 매수·매도 방향을 확정할 수 없습니다.";
  return section(5, "외국인·기관은 사고 있나", `<div class="r-table-wrap"><table class="r-table a-financial-table"><thead><tr><th>기간</th><th>외국인</th><th>기관</th><th>개인</th></tr></thead><tbody>${rows}</tbody></table></div><p class="r-footnote">KIS 일별 잠정 수급 · 기준 ${day(f.asOf || d.stock.asOf)} · 양수는 순매수, 음수는 순매도 · 주식 수 기준입니다. 외국인 지분율 변화는 이 수량만으로 계산하지 않습니다.</p>`, summary);
}
function priceChart(stock) {
  const bars = (stock.series || []).slice(-65);
  if (bars.length < 2) return "<p>가격 차트를 그릴 일봉 자료가 부족합니다.</p>";
  const min = Math.min(...bars.map(row => row.low)), max = Math.max(...bars.map(row => row.high)), range = max-min || max*.01 || 1;
  const x = i => 20+i/Math.max(1,bars.length-1)*740, y = value => 170-(value-min)/range*140;
  const points = key => bars.map((row,i) => known(row[key]) ? `${x(i)},${y(row[key])}` : "").filter(Boolean).join(" ");
  return `<div class="a-price-chart"><svg viewBox="0 0 820 210" role="img" aria-label="${escape(stock.name)} 최근 완료 일봉 종가와 20일·60일 평균"><line x1="20" x2="760" y1="170" y2="170" class="r-gridline"/><polyline fill="none" stroke="var(--r-text)" stroke-width="2" points="${points("close")}"/><polyline fill="none" stroke="var(--r-accent)" stroke-width="1.8" points="${points("ma20")}"/><polyline fill="none" stroke="var(--r-purple)" stroke-width="1.8" points="${points("ma60")}"/><text x="765" y="32">${fmt(max,0)}</text><text x="765" y="175">${fmt(min,0)}</text><text x="20" y="202">${day(bars[0].date)}</text><text x="760" y="202" text-anchor="end">${day(bars.at(-1).date)}</text></svg></div><p class="r-footnote">흰색: 종가 · 민트: 20일 평균 · 보라: 60일 평균 · 당일을 제외한 KIS 수정주가</p>`;
}
function technical(d) {
  const t = d.stock.technical || {};
  const summary = !known(t.ma20) || !known(t.ma60) ? "평균 가격을 계산할 일봉이 부족합니다." : d.stock.close > t.ma20 && t.ma20 > t.ma60 ? "주가가 최근 평균보다 높고, 단기 평균도 중기 평균보다 높습니다. 위쪽 흐름이지만 지지 가격을 지키는지 확인하세요." : d.stock.close < t.ma60 ? "주가가 60일 평균 아래에 있습니다. 중기 가격 흐름의 회복을 기다려 볼 구간입니다." : "단기와 중기 흐름이 완전히 같은 방향은 아닙니다. 돌파나 지지 확인이 필요합니다.";
  const rsi = !known(t.rsi) ? "자료 부족" : t.rsi >= 75 ? "최근 상승 속도가 빨라 과열에 유의할 구간" : t.rsi <= 30 ? "최근 하락 속도가 빠른 구간 · 자동 반등 신호는 아님" : "현재 설정한 과열·침체 경계 사이";
  return section(6, "차트와 가격: 어디를 확인할까", `${priceChart(d.stock)}<div class="a-ratio-grid">${[["20일 평균", t.ma20], ["60일 평균", t.ma60], ["최근 20거래일 저가", d.support], ["최근 20거래일 고가", d.resistance]].map(([label, value]) => `<p><b>${label}</b>${known(value) ? `${fmt(value,0)}원` : "미확인"}</p>`).join("")}</div>${list([`거래량은 직전 20거래일 평균의 ${fmt(d.stock.volumeRatio,2)}배입니다. 같은 가격 움직임에도 거래가 늘었는지 확인합니다.`, `RSI ${fmt(t.rsi)}: ${rsi}.`, !known(t.macd) || !known(t.signal) ? "추세의 힘을 비교할 MACD 자료가 부족합니다." : t.macd > t.signal ? "최근 상승의 힘(MACD)이 비교선보다 큽니다. 평균 가격 흐름과 함께 확인합니다." : "최근 상승의 힘(MACD)이 비교선을 넘지 못했습니다. 상승 추세가 강해지는지 더 확인합니다."])}`, summary);
}
function conclusions(d) {
  const horizon = (title, result) => `<article class="a-scenario"><header><h4>${title}</h4><strong>${escape(result.label)}</strong></header><p>${escape(result.reason)}</p><h5>이 조건을 확인하세요</h5>${list(result.conditions)}<h5>생각을 바꿔야 할 신호</h5>${list(result.invalidation)}</article>`;
  return section(7, "최종 판단: 단기와 중장기를 나눠서", `<div class="a-scenario-grid">${horizon("단기 · 향후 1~4주", d.short)}${horizon("중장기 · 향후 3~12개월", d.long)}</div><div class="a-conclusion-grid"><div><h4>긍정적으로 확인한 점</h4>${d.positiveNotes.length ? list(d.positiveNotes) : "<p>현재 확보 자료에서 뚜렷한 긍정 조건을 확인하지 못했습니다.</p>"}</div><div><h4>주의해서 볼 점</h4>${d.riskNotes.length ? list(d.riskNotes) : "<p>선택한 숫자 기준에서 추가 위험 신호가 잡히지 않았습니다. 확인 못 한 자료는 아래에 별도로 표시합니다.</p>"}</div></div><p class="a-one-line"><b>종합 의견</b>${escape(`단기는 '${d.short.label}', 중장기는 '${d.long.label}'입니다. ${d.short.label === d.long.label ? "현재 자료에서 같은 방향의 판단입니다." : "단기는 가격·수급, 중장기는 이익 지속성과 재무 부담을 보므로 결론이 다를 수 있습니다."}`)}</p><p class="r-footnote">확인된 자료와 공개된 조건으로 계산한 분석입니다. 미래 목표가나 수익률을 예측한 값은 아닙니다.</p>`);
}
export function renderDetailedReport(stock, research, quote = {}, mapping = [], snapshots = []) {
  const d = buildDetailedAnalysis(stock, research, quote);
  const unavailable = [...(research.failures || []).map(item => item.message), ...(!research.news?.available ? ["뉴스 미확인"] : []), ...(!research.disclosures?.available ? ["공시 미확인"] : [])];
  return `<div class="a-detailed-report"><div class="a-report-intro"><span class="r-kicker">DETAILED STOCK REPORT</span><h2>${escape(research.profile?.name || stock.name)} 상세 분석</h2><p>실적은 확정치로, 뉴스는 제목과 제공 요약으로 확인합니다. 숫자마다 쉽게 읽을 수 있는 해석을 붙였습니다.</p><small>보고서 조회 ${stamp(research.fetchedAt)} · 일봉 기준 ${day(stock.asOf)}</small></div>${overview(d)}${financials(d)}${newsMarkup(research, stock.code)}${themes(d,mapping,snapshots)}${flowSection(d)}${technical(d)}${conclusions(d)}${unavailable.length ? `<aside class="a-source-error"><b>이번에 확인하지 못한 자료</b>${list([...new Set(unavailable)])}${retry(stock.code, "연결 자료")}</aside>` : ""}</div>`;
}
