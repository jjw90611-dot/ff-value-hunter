export function cumulativeIncome() {
  let revenue = 0, profit = 0;
  return Array.from({ length: 10 }, (_, i) => {
    const year = 2024 + Math.floor(i / 4), month = (i % 4 + 1) * 3;
    if (month === 3) { revenue = 0; profit = 0; }
    revenue += 100 + i * 20; profit += 10 + i * 3;
    return { stac_yymm: `${year}${String(month).padStart(2, "0")}`, sale_account: String(revenue), bsop_prti: String(profit) };
  });
}
export function screenerServices() {
  const calls = { ratio: 0, income: 0, quote: 0, investor: 0 };
  return {
    calls,
    requireEnv(env, keys) { if (keys.some(k => !env[k])) throw Object.assign(new Error("필수 키 미설정"), { status: 503 }); },
    normalizeCode(code) { if (typeof code !== "string" || !/^\d{6}$/.test(code)) throw Object.assign(new Error("종목코드 오류"), { status: 400 }); return code; },
    async loadStockUniverse(market) { return Array.from({ length: 35 }, (_, i) => ({ code: String((market === "K" ? 100000 : 200000) + i), name: `모의 기업 ${i}`, flags: {}, marketCap: i + 1 })); },
    async kisFinancialRatio(_env, code) { calls.ratio++; return { output: [{ stac_yymm: "202606", rsrv_rate: "2000", lblt_rate: code === "000660" ? "151" : "100" }] }; },
    async kisIncomeStatement() { calls.income++; return { output: cumulativeIncome() }; },
    async kisCurrentPrice() { calls.quote++; return { output: { stac_month: "12", stck_prpr: "11000", w52_hgpr: "20000", w52_lwpr: "10000", d250_hgpr: "90000", frgn_ntby_qty: "100" } }; },
    async kisInvestor() { calls.investor++; return { output: Array.from({ length: 20 }, (_, i) => ({ stck_bsop_date: `202611${String(30 - i).padStart(2, "0")}`, frgn_ntby_qty: "100" })) }; },
  };
}
