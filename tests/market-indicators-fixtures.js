import snapshot from "../src/data/market-indicators.json" with { type: "json" };
import { MARKET_INDICATORS } from "../src/market-indicators-provider.js";

export const indicatorNow = Date.parse(snapshot.checkedAt);
export const indicatorSnapshot = snapshot;
export const indicatorFixture = () => ({ ok: true, checkedAt: snapshot.checkedAt, failures: 0,
  indicators: MARKET_INDICATORS.map(definition => ({ ...definition, ...snapshot.records[definition.id], stale: false })) });
export function indicatorSource(definition, time = indicatorNow) {
  return definition.provider === "NAVER" ? {
    reutersCode: definition.code, closePrice: "100.25", compareToPreviousClosePrice: "0.25", fluctuationsRatio: "0.25", localTradedAt: new Date(time).toISOString(), marketStatus: "CLOSE",
  } : { s: definition.code, d: [definition.code.split(":")[1], 100.25, .25, .25, definition.currency, "delayed_streaming_600", Math.floor(time / 1000)] };
}
export const definitionForUrl = url => MARKET_INDICATORS.find(d => d.provider === "NAVER" && new URL(url).pathname === d.path);
