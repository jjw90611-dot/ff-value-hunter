// Public, company-specific news with bounded requests. No model or article-body scraping.
export function plainText(value) {
  return String(value ?? "").replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").replace(/<[^>]*>/g, " ")
    .replace(/&#(x[0-9a-f]+|\d+);/gi, (_, code) => { const n = code[0].toLowerCase() === "x" ? parseInt(code.slice(1), 16) : Number(code); return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : ""; })
    .replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&apos;|&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
}
const norm = value => plainText(value).replace(/주식회사|\(주\)|[^가-힣a-zA-Z0-9]/g, "").toLowerCase();
function newsDate(value) {
  const raw = String(value || "");
  const iso = /^\d{12,14}$/.test(raw) ? `${raw.slice(0,4)}-${raw.slice(4,6)}-${raw.slice(6,8)}T${raw.slice(8,10)}:${raw.slice(10,12)}:00+09:00` : raw;
  return Number.isFinite(Date.parse(iso)) ? new Date(iso).toISOString() : null;
}
export function newsTopic(title) {
  const rules = [
    [/횡령|배임|상장폐지|회생절차|감사의견|영업정지|소송|과징금/, "위험 보도", "회사 비용이나 사업 지속에 영향을 줄 수 있어 공시 원문을 함께 확인해야 합니다."],
    [/유상증자|전환사채|신주인수권|자금조달/, "자금 조달", "새 주식이 늘어나는지, 조달 자금을 어디에 쓰는지 확인할 항목입니다."],
    [/실적|매출|영업이익|순이익|흑자|적자/, "실적 변화", "일회성 이익인지 본업 개선인지 최근 분기 숫자와 비교할 항목입니다."],
    [/수주|공급계약|납품|계약체결/, "계약·수주", "계약 금액·기간과 실제 매출 반영 시점을 공시에서 확인할 항목입니다."],
    [/인수|합병|매각|사업재편|분할/, "사업 재편", "사업 구성이 바뀌는 만큼 인수 비용과 향후 수익성 변화를 확인할 항목입니다."],
    [/신제품|신기술|기술 개발|특허|임상|승인/, "기술·제품", "상용화 시점과 매출로 이어지는지를 확인할 항목입니다."],
    [/투자|증설|공장|생산/, "투자·생산", "성장 기회와 함께 투자 비용·가동률을 확인할 항목입니다."],
  ];
  const hit = rules.find(([regex]) => regex.test(title));
  return { topic: hit?.[1] || "기업 동향", interpretation: hit?.[2] || "제목과 제공된 요약만으로 회사 이익에 미치는 영향을 확정하기 어렵습니다. 원문을 열어 관련 내용을 확인하세요." };
}
export function normalizeCompanyNews(rows, name, code, now = new Date()) {
  const key = norm(name), seen = new Set(), start = +now - 90 * 86400000;
  return rows.flatMap(row => {
    const title = plainText(row.title).slice(0, 250), excerpt = plainText(row.excerpt ?? row.body).slice(0, 180), pubDate = newsDate(row.pubDate ?? row.datetime);
    const direct = key.length >= 2 && norm(`${title} ${excerpt}`).includes(key) || new RegExp(`\\b${code}\\b`).test(`${title} ${excerpt}`);
    const link = String(row.link || row.mobileNewsUrl || "");
    let url; try { url = new URL(link); } catch { return []; }
    const id = norm(title);
    if (!direct || !title || !pubDate || +new Date(pubDate) < start || +new Date(pubDate) > +now + 60000 || url.protocol !== "https:" || seen.has(id)) return [];
    seen.add(id);
    return [{ title, excerpt, pubDate, link: url.href, publisher: plainText(row.publisher || row.officeName || ""), source: row.source || "NAVER 종목 뉴스", ...newsTopic(title) }];
  }).sort((a, b) => b.pubDate.localeCompare(a.pubDate)).slice(0, 20);
}
export function parseNewsRss(xml) {
  if (!/<rss[\s>]|<feed[\s>]/i.test(xml)) throw new Error("뉴스 RSS 형식 오류");
  const tag = (block, name) => plainText((block.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${name}>`, "i")) || [])[1]);
  return [...String(xml).matchAll(/<item>([\s\S]*?)<\/item>/gi)].map(([, block]) => ({ title: tag(block, "title"), pubDate: tag(block, "pubDate"), link: tag(block, "link"), publisher: tag(block, "source"), source: "Google News RSS" }));
}
export async function fetchCompanyNews(code, name, fetcher = fetch, now = new Date()) {
  if (!/^\d{6}$/.test(code)) throw new Error("종목코드 오류");
  const outcomes = await Promise.allSettled([1, 2, 3].map(async page => {
    const res = await fetcher(`https://m.stock.naver.com/api/news/stock/${code}?pageSize=20&page=${page}`, { signal: AbortSignal.timeout(9000), headers: { accept: "application/json" } });
    if (!res.ok) throw new Error(`뉴스 연결 HTTP ${res.status}`);
    const data = await res.json();
    if (!Array.isArray(data)) throw new Error("뉴스 응답 형식 오류");
    return data.flatMap(group => Array.isArray(group.items) ? group.items : []);
  }));
  const rows = outcomes.flatMap(result => result.status === "fulfilled" ? result.value : []);
  let items = normalizeCompanyNews(rows, name, code, now), available = outcomes.some(result => result.status === "fulfilled"), fallback = false;
  if (!items.length && norm(name).length >= 2) {
    try {
      const query = `"${name}" when:90d`;
      const response = await fetcher(`https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=ko&gl=KR&ceid=KR:ko`, { signal: AbortSignal.timeout(9000), headers: { accept: "application/rss+xml,application/xml,text/xml" } });
      if (!response.ok) throw new Error("뉴스 대체 연결 실패");
      const rss = parseNewsRss(await response.text());
      items = normalizeCompanyNews(rss, name, code, now); available = true; fallback = true;
    } catch { /* Keep an explicit unavailable state instead of claiming no news. */ }
  }
  return { available, status: available ? items.length ? "available" : "empty" : "unavailable", items, fetchedAt: now.toISOString(), since: new Date(+now - 90 * 86400000).toISOString(), source: fallback ? "Google News RSS" : "NAVER 종목 뉴스", scope: "최근 90일 이내 기사 중 최신 뉴스 최대 3페이지에서 종목명이 확인된 최대 20건 · 기사 제목과 제공 요약 기준", partial: outcomes.some(result => result.status === "rejected"), message: available ? items.length ? `회사 관련 뉴스 ${items.length}건을 확인했습니다.` : "조회한 최신 기사 범위에서 회사명이 확인되는 뉴스가 없습니다." : "뉴스 제공처에 연결하지 못했습니다. 뉴스가 없는 것으로 판단하지 마세요." };
}
