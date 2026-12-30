import { seoulDate } from "../public/radar-engine.js";
import { validateScreen, standaloneQuarters, fiscalMonth, latestFinancialRatio, financialGate, evaluateScreen, priceRange, foreignTotals } from "../public/screener-engine.js";
import bundledUniverse from "./data/stock-universe.json" with { type: "json" };
import { kisFailure, kisRows } from "./kis-errors.js";
import { usableFinancials } from "./public-financials.js";
import { needsFinancialRefresh } from "../public/financial-data.js";
import { mergeMarketRecord, usableMarketQuote, validPrice, validRange } from "../public/market-data.js";

const memory = new Map(), pending = new Map();
const PREFIX = "https://ff-value-hunter-cache.local/full-market-v1/";
const json = (value, status = 200) => Response.json(value, { status, headers: { "cache-control": "no-store", "x-content-type-options": "nosniff" } });
const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };

async function cache(env, key, seconds, fn, refresh = false) {
  const scope = `${env.KIS_APP_KEY || ""}:${env.KRX_AUTH_KEY || ""}`;
  const hash = [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(scope)))].map(v => v.toString(16).padStart(2, "0")).join("");
  const url = `${PREFIX}${hash}/${key}`, now = Date.now();
  if (!refresh) {
    const hit = memory.get(url);
    if (hit?.expires > now) return { ...structuredClone(hit.value), cached: true };
    try {
      const res = typeof caches !== "undefined" && await caches.default?.match(new Request(url));
      if (res) {
        const stored = await res.json();
        if (stored.expires > now) { memory.set(url, stored); return { ...stored.value, cached: true }; }
      }
    } catch { /* Cache eviction or unavailability does not fabricate data. */ }
  }
  if (pending.has(url)) return { ...structuredClone(await pending.get(url)), cached: true };
  const work = (async () => {
    const data = await fn();
    const value = { data, fetchedAt: new Date().toISOString() }, entry = { value, expires: Date.now() + seconds * 1000 };
    if (data === null || (Array.isArray(data) && !data.length)) return value;
    if (memory.size >= 8000) memory.delete(memory.keys().next().value);
    memory.set(url, entry);
    try {
      if (typeof caches !== "undefined" && caches.default) await caches.default.put(new Request(url), Response.json(entry, { headers: { "cache-control": `public, max-age=${seconds}` } }));
    } catch { /* The memory cache remains available. */ }
    return value;
  })();
  pending.set(url, work);
  try { return { ...structuredClone(await work), cached: false }; } finally { pending.delete(url); }
}

async function universe(env, s) {
  return cache(env, "universe-v2", 3600, async () => {
    const warnings = [], byMarket = {}, sources = {}, snapshotMarkets = [], listAsOf = {};
    const validRows = rows => rows.filter(row => /^\d{6}$/.test(row.code) && row.name && !row.name.includes("\ufffd"));
    if (env.KRX_AUTH_KEY?.trim()) {
      try {
        const day = await s.findLatestKrxTradingDate(env);
        const results = await Promise.allSettled([s.krxKospiDaily(env, day), s.krxKosdaqDaily(env, day)]);
        for (const [i, market] of ["KOSPI", "KOSDAQ"].entries()) {
          const result = results[i];
          const rows = result.status === "fulfilled" ? result.value?.OutBlock_1 : null;
          if (Array.isArray(rows) && rows.length) {
            byMarket[market] = validRows(rows.map(row => ({ code: String(row.ISU_SRT_CD || "").trim(), name: String(row.ISU_NM || "").trim(), market, marketCap: Number(String(row.MKTCAP || "0").replaceAll(",", "")) || null })));
            sources[market] = `KRX 전체 주권 일별매매 · ${day}`;
            listAsOf[market] = day;
          } else {
            warnings.push(`KRX ${market} 목록 조회 실패. KIS 목록으로 확인합니다.`);
          }
        }
      } catch { warnings.push("KRX 전체 목록을 조회하지 못해 KIS 종목 마스터로 확인합니다."); }
    }
    const markets = ["KOSPI", "KOSDAQ"].filter(market => !byMarket[market]?.length);
    const masters = await Promise.allSettled(markets.map(market => s.loadStockUniverse(market === "KOSPI" ? "K" : "Q")));
    for (const [i, market] of markets.entries()) {
      const rows = masters[i].status === "fulfilled" ? masters[i].value : [];
      // Workers may not support EUC-KR decoding. Do not present damaged Korean names.
      if (rows?.length && !rows.some(row => String(row.name || "").includes("\ufffd"))) {
        byMarket[market] = validRows(rows.filter(row => !["Y", "1", "2", "3"].includes(String(row.flags?.etp || "").trim())
          && !["EF", "EN", "EW", "SW", "BC"].includes(row.securityGroup))
          .map(row => ({ code: row.code, name: row.name, market, marketCap: row.marketCap > 0 ? row.marketCap * 1e8 : null })));
        sources[market] = "KIS 종목 마스터 · ETF/ETN 분류 제외";
      }
    }
    for (const market of ["KOSPI", "KOSDAQ"]) {
      if (byMarket[market]?.length) continue;
      const rows = validRows(bundledUniverse.stocks.filter(row => row.market === market));
      if (!rows.length) continue;
      byMarket[market] = rows;
      const source = bundledUniverse.sources[market];
      const asOf = new Date(source.lastModified || source.downloadedAt || bundledUniverse.generatedAt).toISOString().slice(0, 10);
      sources[market] = `KIS 공식 마스터 배포 목록 · ${asOf}`;
      listAsOf[market] = asOf;
      snapshotMarkets.push(market);
      warnings.push(`${market} 실시간 목록을 확인하지 못해 ${asOf} 기준 배포 목록을 사용합니다. 이후 상장·폐지 변동은 반영되지 않을 수 있습니다.`);
    }
    const unique = new Map();
    for (const market of ["KOSPI", "KOSDAQ"]) {
      if (!byMarket[market]?.length) warnings.push(`${market} 전체 종목 목록 미확인. 이 시장의 전수 조회로 간주하지 마세요.`);
      for (const row of byMarket[market] || []) if (/^\d{6}$/.test(row.code) && row.name) unique.set(row.code, row);
    }
    const stocks = [...unique.values()].sort((a, b) => (b.marketCap || 0) - (a.marketCap || 0) || a.code.localeCompare(b.code));
    if (!stocks.length) fail("코스피·코스닥 전체 목록을 불러오지 못했습니다. KRX 연결과 KIS 종목 마스터 제공 상태를 확인하세요.", 502);
    return { stocks, total: stocks.length, counts: { KOSPI: stocks.filter(r => r.market === "KOSPI").length, KOSDAQ: stocks.filter(r => r.market === "KOSDAQ").length },
      complete: Boolean(byMarket.KOSPI?.length && byMarket.KOSDAQ?.length), sources, snapshotMarkets, listAsOf, warnings, note: "제공처 전체 주권/종목 마스터 응답 기준 · 우선주 포함 가능 · 테마 25종목 제한 없음" };
  });
}

async function scanStock(env, code, filters, services, refreshPrice, options = {}) {
  let record = mergeMarketRecord(usableMarketQuote(services.quoteSnapshot?.records?.[code]) ? services.quoteSnapshot.records[code] : {}, { code, ratio: null, quarters: [], quartersLoaded: false, errors: [], errorDetails: [], cacheHits: 0, providerReads: 0 });
  const read = async (name, seconds, fn, refresh = false) => {
    try {
      const result = await cache(env, `${name === "financials" ? "financials-v3" : name}:${code}`, seconds, () => { record.providerReads++; return fn(); }, refresh);
      if (result.cached) record.cacheHits++;
      return result;
    } catch (error) {
      const detail = name === "financials" ? { stage: name, kind: "public_financials", systemic: false, httpStatus: Number.isInteger(error.httpStatus) ? error.httpStatus : null, message: "공개 재무 연결 보류 · 저장 재무 또는 KIS 자료로 보완합니다." } : kisFailure(error, name, env);
      const label = name === "financials" ? "공개 재무" : name === "ratios" ? "재무비율" : name === "quarters" ? "분기 손익" : name === "quote" ? "시세" : name === "identity" ? "결산월" : "외국인 수급";
      record.errorDetails.push(detail);
      record.errors.push(`${label}: ${detail.message}${detail.code ? ` (${detail.code})` : ""}${detail.httpStatus ? ` [HTTP ${detail.httpStatus}]` : ""}`);
      return null;
    }
  };
  const today = seoulDate();
  let financial = services.financialSnapshot?.records?.[code];
  if (needsFinancialRefresh(financial) || !financial?.annual) {
    const latest = services.publicFinancials ? (await read("financials", 21600, () => services.publicFinancials(code)))?.data : null;
    if (usableFinancials(latest)) financial = latest;
  }
  if (!usableFinancials(financial)) financial = null;
  if (financial) {
    record.financialSource = financial.financialSource; record.financialUrl = financial.financialUrl; record.financialUnit = financial.financialUnit;
    record.financialAt = financial.financialAt;
    record.financialRefreshNeeded = needsFinancialRefresh(financial);
    record.annual = financial.annual || null; record.annualHistory = financial.annualHistory || []; record.annualAt = financial.annualAt; record.annualSource = "NAVER";
    record.valuation = financial.valuation;
    record.ratioSource = "NAVER"; record.quartersSource = "NAVER";
    record.quarters = financial.quarters || []; record.quartersLoaded = record.quarters.length > 0; record.quartersAt = financial.financialAt;
    record.ratio = financial.ratio; record.ratioAt = financial.financialAt;
    record.cacheHits++;
  }
  const hasRatio = Number.isFinite(record.ratio?.reserveRatio) && Number.isFinite(record.ratio?.debtRatio);
  const ratios = hasRatio || options.skipRatios ? null : await read("ratios", 21600, async () => {
    let res;
    try { res = await services.kisFinancialRatio(env, code, "1"); }
    catch (error) {
      if (kisFailure(error, "ratios", env).systemic) throw error;
      res = await services.kisFinancialRatio(env, code, "0"); record.ratioFallback = "annual";
    }
    const parse = data => latestFinancialRatio(kisRows(data.output).filter(row => String(row.stac_yymm || "") <= today.slice(0, 6)));
    let ratio = parse(res);
    if (record.ratioFallback !== "annual" && (!Number.isFinite(ratio?.reserveRatio) || !Number.isFinite(ratio?.debtRatio))) {
      ratio = parse(await services.kisFinancialRatio(env, code, "0")); record.ratioFallback = "annual";
    }
    return ratio;
  });
  if (ratios?.data) { record.ratio = ratios.data; record.ratioAt = ratios.fetchedAt; record.ratioSource = "KIS"; }
  if (!options.relaxed && financialGate(record.ratio, filters) !== true) return { ...record, screening: evaluateScreen(record, filters) };
  if (!options.relaxed && record.quartersLoaded && evaluateScreen(record, filters).pass === false) return { ...record, screening: evaluateScreen(record, filters) };
  if (record.errorDetails.some(detail => detail.systemic)) return { ...record, screening: evaluateScreen(record, filters) };

  const results = await Promise.allSettled([
    read("quote", 300, async () => (await services.kisCurrentPrice(env, code)).output || {}, refreshPrice),
    options.skipQuarters || record.quartersLoaded ? null : read("quarters", 21600, async () => {
      const result = await services.kisIncomeStatement(env, code, "1");
      return kisRows(result.output).filter(row => /^\d{6}$/.test(String(row.stac_yymm || "")) && row.stac_yymm <= today.slice(0, 6))
        .map(row => ({ stac_yymm: row.stac_yymm, sale_account: row.sale_account, bsop_prti: row.bsop_prti }));
    }),
    options.relaxed ? read("investors", 300, async () => foreignTotals(kisRows((await services.kisInvestor(env, code)).output), today), refreshPrice) : null,
  ]);
  const quote = results[0].status === "fulfilled" ? results[0].value : null;
  const income = results[1].status === "fulfilled" ? results[1].value : null;
  let month = fiscalMonth(quote?.data?.stac_month);
  if (!month && !record.quartersLoaded && services.kisSearchStockInfo) {
    const identity = await read("identity", 86400, async () => (await services.kisSearchStockInfo(env, code)).output);
    const info = Array.isArray(identity?.data) ? identity.data[0] : identity?.data;
    month = fiscalMonth(info?.setl_mmdd);
  }
  record.fiscalMonth = month;
  if (income && month) {
    record.quarters = standaloneQuarters(income.data, month); record.quartersLoaded = record.quarters.length > 0; record.quartersAt = income.fetchedAt;
    if (record.quartersLoaded) { record.quartersSource = "KIS"; record.financialSource = "KIS"; record.financialAt = income.fetchedAt; record.financialUrl = null; record.financialUnit = "KIS 원자료"; }
  }
  if (!month && !record.quartersLoaded) record.errors.push("결산월 미확인 · 개별 분기 환산 보류");
  if (quote) {
    const parsed = priceRange(quote.data);
    record = mergeMarketRecord(record, { ...parsed, quoteLoaded: validPrice(parsed), quoteAt: quote.fetchedAt, rangeAt: quote.fetchedAt });
  }
  if ((!validPrice(record) || !validRange(record)) && services.publicQuote) {
    const fallback = await cache(env, `public-quote-v1:${code}`, 300, () => services.publicQuote(code)).catch(() => null);
    if (fallback?.data) record = mergeMarketRecord(record, fallback.data);
  }
  const parallelInvestor = options.relaxed && results[2].status === "fulfilled" ? results[2].value : null;
  if (parallelInvestor) record = mergeMarketRecord(record, { ...parallelInvestor.data, foreignLoaded: Number.isFinite(parallelInvestor.data.foreign5), foreignAt: parallelInvestor.fetchedAt, foreignSource: "KIS" });
  if ((!options.relaxed && evaluateScreen(record, filters).pass !== true) || record.errorDetails.some(detail => detail.systemic)) return { ...record, screening: evaluateScreen(record, filters) };

  const investor = options.relaxed ? null : await read("investors", 300, async () => foreignTotals(kisRows((await services.kisInvestor(env, code)).output), today), refreshPrice);
  if (investor) record = mergeMarketRecord(record, { ...investor.data, foreignLoaded: Number.isFinite(investor.data.foreign5), foreignAt: investor.fetchedAt, foreignSource: "KIS" });
  return { ...record, screening: evaluateScreen(record, filters) };
}

export async function handleScreener(request, env, services) {
  const path = new URL(request.url).pathname.slice("/api/screener".length);
  try {
    if (path === "/discovery") {
      if (request.method !== "GET") fail("GET 요청만 지원합니다.", 405);
      const financials = services.financialSnapshot;
      const stocks = bundledUniverse.stocks.map(stock => {
        const financial = financials?.records?.[stock.code];
        const quote = services.quoteSnapshot?.records?.[stock.code];
        return { ...stock, ...(usableFinancials(financial) ? { financials: financial } : {}), ...(usableMarketQuote(quote) ? { marketQuote: quote } : {}) };
      });
      return json({ ok: true, ...bundledUniverse, stocks, financials: financials ? { generatedAt: financials.generatedAt, available: stocks.filter(s => s.financials).length, requested: financials.requested, source: financials.source } : null, quotes: services.quoteSnapshot ? { generatedAt: services.quoteSnapshot.generatedAt, available: stocks.filter(s => validPrice(s.marketQuote) && validRange(s.marketQuote)).length, requested: services.quoteSnapshot.requested, source: services.quoteSnapshot.source } : null, total: stocks.length, fetchedAt: bundledUniverse.generatedAt,
        counts: { KOSPI: stocks.filter(stock => stock.market === "KOSPI").length, KOSDAQ: stocks.filter(stock => stock.market === "KOSDAQ").length }, note: "KIS 전체 목록 + NAVER 확정 분기 재무 사전 집계 · 시세와 수급은 KIS 갱신" });
    }
    if (path === "/quotes") {
      if (request.method !== "POST") fail("POST 요청만 지원합니다.", 405);
      if (!request.headers.get("content-type")?.startsWith("application/json")) fail("JSON 요청이 필요합니다.", 415);
      const text = await request.text(); if (text.length > 2048) fail("요청 본문이 너무 큽니다.", 413);
      let input; try { input = JSON.parse(text); } catch { fail("올바른 JSON 요청이 필요합니다."); }
      if (!Array.isArray(input?.codes) || !input.codes.length || input.codes.length > 10) fail("시세 조회는 한 번에 1~10개 종목을 지정하세요.");
      if (!services.publicQuote) fail("공개 시세 연결을 사용할 수 없습니다.", 503);
      const codes = [...new Set(input.codes.map(services.normalizeCode))], records = [], failures = [];
      let next = 0;
      await Promise.all(Array.from({ length: 2 }, async () => { while (next < codes.length) {
        const code = codes[next++];
        try {
          const result = await cache(env, `public-quote-v1:${code}`, 300, () => services.publicQuote(code));
          records.push({ ...result.data, cached: result.cached });
        } catch { failures.push({ code, message: "현재가·52주 제공처 연결 보류 · 저장 자료 유지" }); }
      } }));
      return json({ ok: true, records, failures });
    }
    services.requireEnv(env, ["KIS_APP_KEY", "KIS_APP_SECRET"]);
    if (path === "/universe") {
      if (request.method !== "GET") fail("GET 요청만 지원합니다.", 405);
      const result = await universe(env, services);
      return json({ ok: true, ...result.data, fetchedAt: result.fetchedAt, cached: result.cached });
    }
    if (path === "/batch" || path === "/enrich") {
      if (request.method !== "POST") fail("POST 요청만 지원합니다.", 405);
      if (!request.headers.get("content-type")?.startsWith("application/json")) fail("JSON 요청이 필요합니다.", 415);
      const text = await request.text();
      if (text.length > 4096) fail("요청 본문이 너무 큽니다.", 413);
      let input; try { input = JSON.parse(text); } catch { fail("올바른 JSON 요청이 필요합니다."); }
      if (!input || !Array.isArray(input.codes) || !input.codes.length || input.codes.length > 2) fail("배치당 1~2개 종목을 지정하세요.");
      let filters; try { filters = validateScreen(input.filters); } catch (error) { fail(error.message); }
      const codes = [...new Set(input.codes.map(services.normalizeCode))];
      const records = [];
      // Two stocks in flight; all KIS calls still share the account's global request limiter.
      for (let i = 0; i < codes.length; i += 2) {
        const result = await Promise.allSettled(codes.slice(i, i + 2).map(code => scanStock(env, code, filters, services, input.refreshPrice === true, { relaxed: path === "/enrich", skipRatios: path === "/enrich" && input.skipRatios === true, skipQuarters: path === "/enrich" && input.skipQuarters === true })));
        for (const [j, item] of result.entries()) records.push(item.status === "fulfilled" ? item.value : {
          code: codes[i + j], errors: ["종목 자료 처리 실패"], errorDetails: [kisFailure(item.reason, "stock", env)], ratio: null, quarters: [],
        });
      }
      const systemic = records.flatMap(record => record.errorDetails || []).find(detail => detail.systemic);
      const allFailed = records.every(record => !record.ratio && record.errors?.length);
      const halt = systemic || (allFailed && path !== "/enrich" ? { kind: "financial_failure", message: `재무비율 연속 실패로 중단했습니다. ${records[0].errors[0]}` } : null);
      return json({ ok: true, records, filters, halt, fetchedAt: new Date().toISOString() });
    }
    return json({ ok: false, error: "지원하지 않는 전체시장 API입니다." }, 404);
  } catch (error) { return json({ ok: false, error: error.status ? error.message : "전체시장 조회 실패. API 연결 상태를 확인하세요." }, error.status || 502); }
}
