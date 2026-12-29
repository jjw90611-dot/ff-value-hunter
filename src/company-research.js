import { fetchCompanyNews } from "./company-news.js";
import { fetchPublicFinancials } from "./public-financials.js";
import { parsePublicQuote } from "./public-quotes.js";

export async function fetchResearchProfile(code, fetcher = fetch) {
  const load = async type => {
    const response = await fetcher(`https://m.stock.naver.com/api/stock/${code}/${type}`, { signal: AbortSignal.timeout(9000), headers: { accept: "application/json" } });
    if (!response.ok) throw new Error("기업 시세 연결 실패");
    const data = await response.json();
    if (data.itemCode !== code || data.stockEndType !== "stock") throw new Error("기업 시세 종목 불일치");
    return data;
  };
  const values = await Promise.allSettled([load("basic"), load("integration")]);
  const [basic, integration] = values.map(result => result.status === "fulfilled" ? result.value : null);
  if (!basic && !integration) throw new Error("기업 기본정보 연결 실패");
  return { name: basic?.stockName || integration?.stockName || null, market: basic?.stockExchangeType?.name || null,
    quote: parsePublicQuote(basic, integration, code),
    peers: (integration?.industryCompareInfo || []).filter(item => /^\d{6}$/.test(item.itemCode) && item.itemCode !== code).slice(0, 5).map(item => ({ code: item.itemCode, name: item.stockName, change: numeric(item.fluctuationsRatio), price: numeric(item.closePrice) })),
    source: "NAVER 종목 기본정보·비교 기업", fetchedAt: new Date().toISOString() };
}
const numeric = value => { const text = String(value ?? "").trim().replaceAll(",", ""); return /^[+-]?\d+(\.\d+)?$/.test(text) ? Number(text) : null; };

export async function loadCompanyResearch(env, code, snapshot, services) {
  const failures = [], fetchedAt = new Date().toISOString();
  const safe = async (key, label, fn) => {
    try { return await fn(); } catch { failures.push({ key, message: `${label} 연결에 실패했습니다. 해당 항목에서 다시 조회할 수 있습니다.` }); return null; }
  };
  const [profile, currentFinancials, disclosures, news] = await Promise.all([
    safe("profile", "기업 시세·비교 기업", () => (services.researchProfile || fetchResearchProfile)(code)),
    safe("financials", "최근 분기·연간 실적", () => (services.publicFinancials || fetchPublicFinancials)(code)),
    env.DART_API_KEY?.trim() && services.dartRecentDisclosures ? safe("disclosures", "최근 3개월 공시", () => services.dartRecentDisclosures(env, code)) : null,
    safe("news", "종목 뉴스", () => (services.companyNews || fetchCompanyNews)(code, snapshot.name)),
  ]);
  const saved = services.financialSnapshot?.records?.[code];
  let financials = currentFinancials || (saved ? { ...saved, stale: true } : null);
  if (currentFinancials && currentFinancials.annualStatus === "unavailable" && saved?.annualHistory?.length) {
    financials = { ...currentFinancials, annual: saved.annual, annualHistory: saved.annualHistory, annualAt: saved.annualAt || saved.financialAt, annualStale: true };
    failures.push({ key: "annual-stale", message: "연간 실적 연결이 지연돼 연간 표에 저장된 실적을 사용했습니다. 분기 실적은 최신 조회 자료입니다." });
  }
  if (financials && !currentFinancials) failures.push({ key: "financials-stale", message: "최신 실적 연결이 지연돼 저장된 실적을 표시합니다. 수집일을 확인하세요." });
  return { code, fetchedAt, profile, financials, disclosures: disclosures || { available: false, items: [], status: env.DART_API_KEY?.trim() ? "unavailable" : "unconfigured", message: env.DART_API_KEY?.trim() ? "최근 공시 연결에 실패했습니다." : "DART 연결 설정이 없어 최근 공시를 가져오지 못했습니다." },
    news: news || { available: false, status: "unavailable", items: [], message: "뉴스 연결에 실패했습니다. 다시 조회를 눌러주세요." }, failures,
    sources: { financials: financials ? { source: financials.financialSource || "NAVER", fetchedAt: financials.financialAt, stale: Boolean(financials.stale), unit: financials.financialUnit || "억원" } : null } };
}
