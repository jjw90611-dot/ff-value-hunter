// Synthetic data used only by tests.
const now = new Date("2026-12-29T09:00:00Z");
export function researchFixture() {
  return { fetchedAt: now.toISOString(), profile: { name: "테스트기업", market: "KOSPI", quote: { code: "005930", price: 12000, low52: 8000, high52: 15000, quoteSource: "NAVER", rangeSource: "NAVER", quoteAt: now.toISOString(), rangeAt: now.toISOString(), quoteValuation: { per: 8, pbr: .8, eps: 1500, bps: 15000, source: "NAVER" } }, peers: [] },
    financials: { financialAt: now.toISOString(), financialSource: "NAVER", ratio: { period: "202609", debtRatio: 80, reserveRatio: 2000, roe: 15 },
      quarters: [ { period: "202509", revenue: 90, operatingIncome: 8, netIncome: 5 }, { period: "202512", revenue: 95, operatingIncome: 10, netIncome: 5 }, { period: "202603", revenue: 100, operatingIncome: 12, netIncome: 6 }, { period: "202606", revenue: 110, operatingIncome: 13, netIncome: 7 }, { period: "202609", revenue: 120, operatingIncome: 15, netIncome: 8 } ],
      annualHistory: [{ period: "202312", revenue: 200, operatingIncome: 20, netIncome: 10 }, { period: "202412", revenue: 250, operatingIncome: 22, netIncome: 12 }, { period: "202512", revenue: 300, operatingIncome: 25, netIncome: 15 }] },
    news: { available: true, fetchedAt: now.toISOString(), items: [{ title: "테스트기업 계약 공시", topic: "계약·수주", interpretation: "공시 금액을 확인하세요.", link: "https://example.com/article", pubDate: now.toISOString(), publisher: "테스트 출처" }] }, disclosures: { available: true, total: 0, items: [] }, failures: [] };
}
