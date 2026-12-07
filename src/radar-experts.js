// Deterministic interpretations of existing provider data. This module never calls an LLM.
// Every observation carries references to facts collected on the server.
const ROLES = { flow: "외국인·기관 수급 분석가", technical: "기술적 차트 분석가", business: "기업·뉴스·공시 분석가" };

export const expertTitle = role => ROLES[role] || null;

export function buildExpertReport(data, facts, role) {
  if (!expertTitle(role)) throw new Error("지원하지 않는 분석 역할입니다.");
  const s = data.snapshot, available = new Set(facts.map(f => f.id));
  const report = { stance: "추가 확인 필요", observations: [], risks: [], checks: [] };
  const add = (type, text, ids) => {
    const evidenceIds = ids.filter(id => available.has(id));
    if (evidenceIds.length) report[type].push({ text, evidenceIds });
  };
  const positive = value => typeof value === "number" && value > 0;
  const known = value => typeof value === "number" && Number.isFinite(value);

  if (role === "flow") {
    const f = s.flow;
    if (known(f.foreign5) && known(f.institution5)) {
      if (positive(f.foreign5) && positive(f.institution5)) {
        add("observations", "외국인과 기관의 최근 단기 누적 순매수가 함께 양수입니다. 두 주체의 매수 흐름이 같은 방향인지 관찰할 수 있습니다.", ["foreign5", "institution5"]);
        report.stance = "조건부 관찰";
      } else if (f.foreign5 < 0 && f.institution5 < 0) {
        add("risks", "외국인과 기관의 최근 단기 누적 순매수가 모두 음수입니다. 두 주체의 동반 매도 흐름을 확인해야 합니다.", ["foreign5", "institution5"]);
        report.stance = "위험 주의";
      } else {
        add("observations", "외국인과 기관의 단기 수급이 동반 순매수 조건을 충족하지 않습니다. 한 주체의 매수만으로 수급 개선을 확정하지 않습니다.", ["foreign5", "institution5"]);
      }
    } else report.checks.push("단기 누적 수급에 필요한 일별 자료를 추가 확인하세요.");
    if (known(f.foreign20) && known(f.institution20)) {
      if (positive(f.foreign20) && positive(f.institution20)) add("observations", "외국인과 기관의 중기 누적 순매수가 함께 양수입니다. 단기 흐름이 중기 누적 흐름과 일치하는지 함께 확인할 수 있습니다.", ["foreign20", "institution20"]);
      else if (f.foreign20 < 0 || f.institution20 < 0) add("risks", "외국인 또는 기관의 중기 누적 순매수가 음수입니다. 최근 매수세가 중기 매도 흐름을 충분히 바꿨는지 추가 확인이 필요합니다.", ["foreign20", "institution20"]);
    } else report.checks.push("중기 누적 수급에 필요한 거래일 자료를 추가 확인하세요.");
    if (known(s.volumeRatio) && known(s.valueRatio)) {
      if (s.volumeRatio >= 1.5 && s.valueRatio >= 1.5) add("observations", "거래량과 실제 거래대금이 모두 직전 평균보다 확대됐습니다. 수급 변화와 거래 활성화가 함께 나타나는지 관찰할 수 있습니다.", ["volumeRatio", "valueRatio"]);
      else add("observations", "거래량과 거래대금이 동시에 확대되는 조건은 충족하지 않습니다. 수급 변화의 지속성을 더 확인해야 합니다.", ["volumeRatio", "valueRatio"]);
    }
    if (!f.complete && report.stance === "조건부 관찰") report.stance = "추가 확인 필요";
    report.checks.push("수급은 KIS 제공 잠정 수량입니다. 확정 여부와 다음 거래일의 지속성을 확인하세요.");
  }

  if (role === "technical") {
    const t = s.technical;
    if (known(t.ma20) && known(t.ma60)) {
      if (s.close > t.ma20 && t.ma20 > t.ma60) {
        add("observations", "완료 일봉 종가가 단기 이동평균 위에 있고 단기 이동평균이 중기 이동평균보다 높습니다. 정의한 상승 정렬 조건을 충족합니다.", ["close", "ma20", "ma60"]);
        report.stance = "조건부 관찰";
      } else if (s.close < t.ma60) {
        add("risks", "완료 일봉 종가가 중기 이동평균보다 낮습니다. 중기 추세 회복 여부를 먼저 확인해야 합니다.", ["close", "ma60"]);
        report.stance = "위험 주의";
      } else add("observations", "종가와 단기·중기 이동평균이 모두 상승 정렬 조건을 만족하지는 않습니다. 추세 전환 여부를 추가 관찰해야 합니다.", ["close", "ma20", "ma60"]);
    } else report.checks.push("단기·중기 이동평균의 준비 기간을 충족하는 완료 일봉을 추가 확인하세요.");
    if (known(t.rsi)) {
      if (t.rsi >= 75) { add("risks", "상대강도지수가 설정한 과열 기준에 도달했습니다. 추격보다 변동성과 거래량 변화를 함께 확인해야 합니다.", ["rsi"]); report.stance = "과열 주의"; }
      else if (t.rsi <= 30) add("risks", "상대강도지수가 낮은 구간에 있습니다. 지표가 낮다는 이유만으로 반등이나 저평가를 확정하지 않습니다.", ["rsi"]);
      else add("observations", "상대강도지수가 설정한 과열·침체 경계 사이에 있습니다. 이 지표만으로 매수나 매도 시점을 판단하지 않습니다.", ["rsi"]);
    }
    if (known(t.macd) && known(t.signal)) add(t.macd > t.signal ? "observations" : "risks", t.macd > t.signal ? "추세 모멘텀 지표가 신호선보다 높습니다. 이동평균 흐름과 같은 방향인지 관찰할 수 있습니다." : "추세 모멘텀 지표가 신호선보다 높지 않습니다. 상승 모멘텀의 회복 여부를 확인해야 합니다.", ["macd", "macdSignal"]);
    if (s.risks.length && available.has("priceRisks")) add("risks", "현재 가격·거래량 규칙에서 위험 신호가 감지됐습니다. 아래 원자료의 신호를 확인하세요.", ["priceRisks"]);
    report.checks.push("분석은 당일을 제외한 수정주가 일봉 기준입니다. 장중 가격과는 기준 시점이 다릅니다.");
  }

  if (role === "business") {
    // Never infer a business, theme relationship, financial health, or news sentiment from price alone.
    const earnings = data.financials.filter(row => row.operatingIncome !== null && Number.isFinite(Number(row.operatingIncome)));
    if (earnings.length) {
      const recent = earnings[0], index = data.financials.indexOf(recent);
      add(Number(recent.operatingIncome) > 0 ? "observations" : "risks", Number(recent.operatingIncome) > 0 ? "조회된 최근 연간 자료의 영업이익이 양수입니다. 연결·별도와 회계기간을 원자료에서 확인해야 합니다." : "조회된 최근 연간 자료의 영업이익이 양수가 아닙니다. 수익성과 회계기간을 추가 확인해야 합니다.", [`financial${index}`]);
      if (earnings.length > 1) {
        const older = earnings[1], olderIndex = data.financials.indexOf(older);
        if (recent.period && older.period && recent.period > older.period) add(Number(recent.operatingIncome) > Number(older.operatingIncome) ? "observations" : "risks", Number(recent.operatingIncome) > Number(older.operatingIncome) ? "조회된 최근 연간 영업이익이 이전 조회 기간보다 큽니다. 회계 범위와 단위가 동일한지 검증한 뒤 해석하세요." : "조회된 최근 연간 영업이익이 이전 조회 기간보다 크지 않습니다. 일회성 손익과 회계 범위를 확인하세요.", [`financial${index}`, `financial${olderIndex}`]);
      }
    } else report.checks.push("조회 가능한 연간 영업이익 자료가 없어 기업 수익성 판단을 보류합니다.");
    const disclosures = data.disclosures;
    if (disclosures?.available && disclosures.items?.length) {
      add("risks", "조회된 공시 중 위험 키워드가 포함된 항목이 있습니다. 공시 원문과 정정 여부를 확인하세요.", disclosures.items.slice(0, 5).map((_, i) => `disclosure${i}`));
      report.stance = "위험 주의";
    } else if (disclosures?.available) report.checks.push("조회 범위에서 위험 키워드 공시가 감지되지 않았습니다. 기업 전체의 위험이 없다는 뜻은 아닙니다.");
    else report.checks.push("위험 공시를 확인하지 못했습니다. 기업 위험 판단을 보류합니다.");
    if (data.news?.headlines?.length) add("risks", "위험 키워드로 검색된 뉴스 제목이 있습니다. 종목 관련성·기사 시각·원문을 확인하기 전에는 악재 사실로 확정하지 않습니다.", data.news.headlines.slice(0, 5).map((_, i) => `news${i}`));
    else report.checks.push(data.news?.available ? "조회된 위험 뉴스 제목이 없습니다. 일반 뉴스 전체를 확인한 결과는 아닙니다." : "위험 뉴스를 확인하지 못했습니다. 자료 부재를 위험 없음으로 해석하지 마세요.");
    report.checks.push("기업의 실제 사업과 테마 연관성, 최신 분기 실적, 재무상태와 공시 원문을 추가 확인하세요.");
  }

  if (!report.observations.length && !report.risks.length) report.stance = "분석 보류";
  return report;
}
