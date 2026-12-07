import test from "node:test";
import assert from "node:assert/strict";
import { buildExpertReport } from "../src/radar-experts.js";
import { evidenceFor, validateReport } from "../src/radar.js";
import { snapshot } from "./fixtures.js";

function context() { return { snapshot: snapshot(), financials: [], disclosures: null, news: null, missing: [] }; }
function report(data, role) { const facts = evidenceFor(data); return validateReport(buildExpertReport(data, facts, role), facts); }

test("each role cites server facts and does not fabricate a company conclusion from price", () => {
  const data = context();
  assert.equal(report(data, "flow").stance, "조건부 관찰");
  assert.ok(report(data, "technical").risks.some(n => n.evidenceIds.includes("rsi")));
  const business = report(data, "business");
  assert.equal(business.stance, "분석 보류"); assert.equal(business.observations.length, 0);
  assert.ok(business.checks.some(c => c.includes("수익성 판단을 보류")));
});
test("known joint selling is a risk, whereas missing flow is unknown", () => {
  const selling = context(); selling.snapshot.flow.foreign5 = -100; selling.snapshot.flow.institution5 = -200;
  assert.equal(report(selling, "flow").stance, "위험 주의");
  const missing = context();
  Object.assign(missing.snapshot.flow, { foreign5: null, institution5: null, foreign20: null, institution20: null, complete: false });
  const result = report(missing, "flow");
  assert.equal(result.stance, "추가 확인 필요");
  assert.ok(result.observations.every(n => !n.evidenceIds.some(id => /foreign|institution/.test(id))));
});
test("technical conclusions change with actual moving averages and momentum", () => {
  const data = context();
  Object.assign(data.snapshot.technical, { rsi: 50, ma20: 9000, ma60: 8000, macd: 20, signal: 10 });
  assert.equal(report(data, "technical").stance, "조건부 관찰");
  data.snapshot.technical.ma60 = 20000;
  assert.equal(report(data, "technical").stance, "위험 주의");
});
test("risk news titles and unavailable disclosures are never treated as verified company events", () => {
  const data = context(); data.news = { available: true, headlines: [{ title: "모의 위험 뉴스", pubDate: "2026-12-07" }] };
  const result = report(data, "business");
  assert.ok(result.risks.some(n => n.evidenceIds.includes("news0") && n.text.includes("악재 사실로 확정하지")));
  assert.ok(result.checks.some(c => c.includes("공시를 확인하지 못")));
  assert.equal(result.observations.length, 0);
});
test("verified risk disclosure is elevated with exact evidence references", () => {
  const data = context(); data.disclosures = { available: true, items: [{ title: "모의 위험 공시", date: "20261207" }] };
  const result = report(data, "business");
  assert.equal(result.stance, "위험 주의"); assert.deepEqual(result.risks[0].evidenceIds, ["disclosure0"]);
});
