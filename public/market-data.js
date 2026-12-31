const finite = Number.isFinite;
export const validPrice = row => finite(row?.price) && row.price > 0;
export const validRange = row => finite(row?.low52) && finite(row?.high52) && row.low52 > 0 && row.high52 >= row.low52;
const time = (row, key) => Date.parse(row?.[key] || row?.quoteAt || "") || 0;
const PRICE = ["price", "quoteAt", "quoteAsOf", "quoteSource", "quoteLoaded", "marketStatus"];
const RANGE = ["low52", "high52", "rangeAt", "rangeSource", "rangeBasis"];
const FLOW = ["foreignAt", "foreignAsOf", "foreignSource", "foreignLoaded", "foreignRows"];
const restore = (result, prior, keys) => { for (const key of keys) { if (key in prior) result[key] = prior[key]; else delete result[key]; } };

// Merge independent successful stages; failed/empty responses cannot erase prices or flow.
export function mergeMarketRecord(previous = {}, next = {}) {
  const result = { ...previous, ...next };
  if (!validPrice(next) || (validPrice(previous) && time(previous, "quoteAsOf") > time(next, "quoteAsOf"))) restore(result, previous, PRICE);
  else result.quoteAsOf = next.quoteAsOf || next.quoteAt || null;
  if (!validRange(next) || (validRange(previous) && time(previous, "rangeAt") > time(next, "rangeAt"))) restore(result, previous, RANGE);
  const hasValuation = data => data && [data.per, data.pbr, data.eps, data.bps].some(finite);
  if (!hasValuation(next.quoteValuation) || (hasValuation(previous.quoteValuation) && time(previous, "quoteValuationAt") > time(next, "quoteValuationAt"))) {
    if (previous.quoteValuation) result.quoteValuation = previous.quoteValuation; else delete result.quoteValuation;
    result.quoteValuationAt = previous.quoteValuationAt || previous.quoteAt;
  } else result.quoteValuationAt = next.quoteValuationAt || next.quoteAt;
  // Price and flow requests finish independently; a newer price is not newer flow.
  const flowTime = row => Date.parse(row.foreignAt || "") || 0;
  const laterFlow = (next.foreignAsOf || "") >= (previous.foreignAsOf || "") && flowTime(next) >= flowTime(previous);
  const validFlow = [1, 5, 20].some(n => finite(next[`foreign${n}`]));
  if (!validFlow || !laterFlow) restore(result, previous, FLOW);
  for (const n of [1, 5, 20]) {
    const key = `foreign${n}`;
    const priorDate = previous[`${key}AsOf`] || previous.foreignAsOf || "", nextDate = next[`${key}AsOf`] || next.foreignAsOf || "";
    if ((!finite(next[key]) || nextDate < priorDate) && finite(previous[key])) {
      result[key] = previous[key];
      for (const suffix of ["AsOf", "At", "Source"]) result[`${key}${suffix}`] = previous[`${key}${suffix}`] || previous[`foreign${suffix}`];
    } else if (finite(next[key])) {
      for (const suffix of ["AsOf", "At", "Source"]) result[`${key}${suffix}`] = next[`${key}${suffix}`] || next[`foreign${suffix}`];
    }
  }
  result.position52 = validPrice(result) && validRange(result) ? result.high52 > result.low52 ? (result.price - result.low52) / (result.high52 - result.low52) * 100 : 0 : null;
  result.distanceLow = validPrice(result) && validRange(result) ? (result.price / result.low52 - 1) * 100 : null;
  return result;
}

export function usableMarketQuote(row, now = Date.now()) {
  const age = now - Date.parse(row?.quoteAt || "");
  return Boolean((validPrice(row) || validRange(row)) && age >= -3600000 && age < 7 * 86400000);
}

export function needsMarketRefresh(row, now = Date.now()) {
  if (now - Date.parse(row?.marketAttemptAt || "") < 60000) return false;
  const quoteTime = Date.parse(row?.quoteAt || ""), rangeTime = Date.parse(row?.rangeAt || row?.quoteAt || "");
  return !validPrice(row) || !validRange(row) || !finite(quoteTime) || !finite(rangeTime) || quoteTime > now + 60000 || now - quoteTime > 300000 || now - rangeTime > 300000;
}
