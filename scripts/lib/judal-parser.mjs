// Read identifiers and memberships only; editorial descriptions and prices are not imported.
export const text = html => html.replace(/<[^>]*>/g, " ").replace(/&#(x[\da-f]+|\d+);/gi, (_, n) => String.fromCodePoint(n[0].toLowerCase() === "x" ? parseInt(n.slice(1), 16) : +n)).replace(/&(amp|lt|gt|quot|apos|nbsp);/g, (_, n) => ({ amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " }[n])).replace(/\s+/g, " ").trim();
const body = html => html.match(/<tbody\b[^>]*>([\s\S]*?)<\/tbody>/i)?.[1] || "";
const rows = html => [...body(html).matchAll(/<tr\b[^>]*>[\s\S]*?<\/tr>/gi)].map(m => m[0]);
export const pageLinks = html => [...new Set([...html.matchAll(/<a\b[^>]*class="page-link"[^>]*href="([^"]+)"/g)].map(m => text(m[1])))];

export function parseThemeIndex(html, market) {
  return rows(html).flatMap(row => {
    const found = market === "KR" ? row.match(/<a\b[^>]*href="[^"]*view=stockList&(?:amp;)?themeIdx=(\d+)"[^>]*>([\s\S]*?)<\/a>/)
      : row.match(/<a\b[^>]*href="\/usTheme\/(\d+)"[^>]*>([\s\S]*?)<\/a>/);
    if (!found) return [];
    return [{ id: `judal-${market.toLowerCase()}-${found[1]}`, sourceId: found[1], market, name: text(found[2]), kind: market === "KR" ? "테마" : text(row.match(/us-badge">(.*?)</)?.[1] || "테마"), expected: market === "US" ? +(row.match(/<td class="text-center">([\d,]+)/)?.[1] || "0").replaceAll(",", "") : null,
      url: market === "KR" ? `https://www.judal.co.kr/?view=stockList&themeIdx=${found[1]}` : `https://www.judal.co.kr/usTheme/${found[1]}` }];
  });
}

export function parseThemeMembers(html, market) {
  const members = rows(html).flatMap(row => {
    const found = market === "KR" ? row.match(/<a\b[^>]*href="\/stock\/code\/([A-Z0-9]{6})"[^>]*>[\s\S]*?<b[^>]*>([\s\S]*?)<\/b>/)
      : row.match(/<a\b[^>]*href="\/usStock\/ticker\/([^"/]+)"[^>]*class="us-tk"[^>]*>([\s\S]*?)<\/a>/);
    if (!found) return [];
    return [{ market, ticker: decodeURIComponent(found[1]), name: text(found[2]), ...(market === "KR" ? { code: found[1] } : {}) }];
  });
  const title = text(html.match(/<title>(.*?)<\/title>/)?.[1] || "");
  const count = title.match(/(?:관련주\s*)?([\d,]+)종목/);
  return { members: [...new Map(members.map(s => [s.ticker, s])).values()], expected: count ? +count[1].replaceAll(",", "") : null, pages: pageLinks(html) };
}
