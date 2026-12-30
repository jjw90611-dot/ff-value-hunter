import { shiftPeriod } from "./screener-engine.js";

export const validFinancialCollection = (at, now = Date.now()) => Number.isFinite(Date.parse(at)) && Date.parse(at) <= now + 3600000;

export function usableFinancialPeriod(period, now = Date.now()) {
  const current = new Date(now).toISOString().slice(0, 7).replace("-", "");
  return Boolean(typeof period === "string" && shiftPeriod(period, 0) && period >= shiftPeriod(current, -9) && period <= current);
}

// Confirmed quarterly reports do not expire when their collection cache needs refreshing.
export function usableFinancials(record, now = Date.now()) {
  return usableFinancialPeriod(record?.quarters?.at(-1)?.period, now) && validFinancialCollection(record?.financialAt, now);
}

export function needsFinancialRefresh(record, now = Date.now()) {
  const annualAt = record?.annualAt || record?.financialAt;
  return !usableFinancials(record, now) || now - Date.parse(record.financialAt) >= 7 * 86400000
    || Boolean(record.annual && (!validFinancialCollection(annualAt, now) || now - Date.parse(annualAt) >= 7 * 86400000));
}
