import test from "node:test";
import assert from "node:assert/strict";
import { normalizeCompanyNews, fetchCompanyNews, parseNewsRss } from "../src/company-news.js";
import { loadCompanyResearch } from "../src/company-research.js";
import { buildDetailedAnalysis, earningsChange, renderDetailedReport } from "../public/analysis-report.js";
import { snapshot } from "./fixtures.js";
import { researchFixture } from "./research-fixtures.js";

const now = new Date("2026-12-29T09:00:00Z");
test("news keeps only dated company-specific items, decodes entities, deduplicates, and rejects unsafe URLs", () => {
  const item = { title: "테스트기업 신규 공급계약 &amp; 공장 증설", body: "테스트기업의 공시를 확인하세요.", datetime: "202612291200", mobileNewsUrl: "https://n.news.naver.com/test", officeName: "테스트매체" };
  const rows = [item, { ...item }, { ...item, title: "다른기업 계약", body: "다른기업 실적" }, { ...item, datetime: "202601011200" }, { ...item, datetime: "202701011200" }, { ...item, mobileNewsUrl: "javascript:alert(1)" }];
  const result = normalizeCompanyNews(rows, "테스트기업", "005930", now);
  assert.equal(result.length, 1); assert.equal(result[0].publisher, "테스트매체"); assert.ok(result[0].title.includes(" & ")); assert.equal(result[0].topic, "계약·수주");
});
test("company news falls back to RSS for a blocked provider and distinguishes a failure from zero articles", async () => {
  const rss = '<rss><channel><item><title><![CDATA[테스트기업 매출 성장]]></title><link>https://example.com/news/1</link><pubDate>Tue, 29 Dec 2026 08:00:00 GMT</pubDate><source>테스트 출처</source></item></channel></rss>';
  assert.equal(parseNewsRss(rss)[0].publisher, "테스트 출처");
  const fetcher = async url => url.includes("news.google") ? new Response(rss) : new Response("blocked", { status: 403 });
  const result = await fetchCompanyNews("005930", "테스트기업", fetcher, now);
  assert.equal(result.available, true); assert.equal(result.items.length, 1); assert.equal(result.source, "Google News RSS");
  const failed = await fetchCompanyNews("005930", "테스트기업", async () => { throw new Error("offline"); }, now);
  assert.equal(failed.status, "unavailable"); assert.equal(failed.available, false);
  const empty = await fetchCompanyNews("005930", "테스트기업", async url => url.includes("news.google") ? new Response("<rss></rss>") : Response.json([]), now);
  assert.equal(empty.status, "empty"); assert.equal(empty.available, true);
});
test("a financial provider failure preserves dated financials while news and disclosures still succeed", async () => {
  const saved = { financialAt: "2026-12-20T00:00:00Z", quarters: [{ period: "202609", revenue: 100, operatingIncome: 10 }] };
  const research = await loadCompanyResearch({ DART_API_KEY: "test" }, "005930", { name: "테스트기업" }, {
    researchProfile: async () => ({ name: "테스트기업" }), publicFinancials: async () => { throw new Error("blocked"); },
    companyNews: async () => ({ available: true, items: [{ title: "테스트기업 기사" }] }), dartRecentDisclosures: async () => ({ available: true, items: [] }), financialSnapshot: { records: { "005930": saved } },
  });
  assert.equal(research.financials.stale, true); assert.equal(research.financials.financialAt, saved.financialAt);
  assert.equal(research.news.available, true); assert.equal(research.disclosures.available, true); assert.equal(research.failures.length, 2);
});
test("detailed opinions require verified profitability and do not promote a company on price alone", () => {
  const stock = snapshot(); Object.assign(stock.technical, { ma20: stock.close * .98, ma60: stock.close * .9, rsi: 55 }); stock.return5 = 5;
  const r = researchFixture(), d = buildDetailedAnalysis(stock, r);
  assert.equal(d.long.label, "중장기 검토 후보"); assert.equal(d.short.label, "분할 접근 검토");
  r.financials.annualHistory.at(-1).operatingIncome = -25;
  assert.equal(buildDetailedAnalysis(stock, r).long.label, "관망"); assert.match(buildDetailedAnalysis(stock,r).financialSummary, /연간은 적자/);
  r.financials.stale = true;
  assert.notEqual(buildDetailedAnalysis(stock, r).short.label, "분할 접근 검토");
  assert.equal(buildDetailedAnalysis(stock, {}).long.label, "자료 보완");
});
test("seven sections show numbers with units, loss turnarounds and news failures without unsafe HTML", () => {
  assert.equal(earningsChange(3, -10), "적자에서 흑자로 전환"); assert.equal(earningsChange(-5, -10), "적자 폭 감소");
  const r = researchFixture(); r.news = { available: false, message: "연결 실패 <img onerror=alert(1)>" };
  const html = renderDetailedReport(snapshot("005930", "<script>bad</script>"), r);
  assert.equal((html.match(/class="a-report-section"/g) || []).length, 7);
  assert.match(html, /단위: 억원/); assert.match(html, /제공처 연결에 실패/); assert.match(html, /다시 조회/);
  assert.ok(!html.includes("<img onerror")); assert.ok(!html.includes("<script>bad"));
});
