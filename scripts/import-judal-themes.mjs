import { mkdir, readFile, writeFile, rename } from "node:fs/promises";
import { parseThemeIndex, parseThemeMembers, pageLinks } from "./lib/judal-parser.mjs";

const cache = new URL("../node_modules/.cache/judal/", import.meta.url);
await mkdir(cache, { recursive: true });
const force = process.argv.includes("--fresh"), checkedAt = new Date().toISOString();
async function get(url) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(25000), headers: { "User-Agent": "FF-Value-Hunter theme directory sync" } });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return await response.text();
    } catch (error) { if (attempt === 2) throw error; await new Promise(r => setTimeout(r, 1500 * (attempt + 1))); }
  }
}
const all = [];
for (const market of ["KR", "US"]) {
  const queue = [market === "KR" ? "https://www.judal.co.kr/?view=themeList" : "https://www.judal.co.kr/usTheme"], seen = new Set(), themes = new Map();
  while (queue.length) {
    const url = queue.shift(); if (seen.has(url)) continue; seen.add(url);
    const html = await get(url), parsed = parseThemeIndex(html, market);
    if (!parsed.length) throw new Error(`Empty theme index: ${url}`);
    for (const theme of parsed) themes.set(theme.id, theme);
    for (const link of pageLinks(html)) { const next = new URL(link, url); if (market === "US" && /^\/usTheme(?:\/page\/\d+)?$/.test(next.pathname) && !seen.has(next.href)) queue.push(next.href); }
  }
  console.log(`${market}: ${themes.size} themes / ${seen.size} index pages`);
  all.push(...themes.values());
}
let next = 0, done = 0;
const failures = [], completed = [];
await Promise.all(Array.from({ length: 2 }, async () => {
  while (next < all.length) {
    const theme = all[next++], path = new URL(`${theme.id}.json`, cache);
    try {
      let saved;
      try { saved = JSON.parse(await readFile(path, "utf8")); } catch { /* New theme. */ }
      if (!force && saved && Date.now() - Date.parse(saved.checkedAt) < 12 * 3600000 && (theme.expected === null || theme.expected === saved.members.length)) { completed.push(saved); done++; continue; }
      const queue = [theme.url], seen = new Set(), stocks = new Map(); let expected = theme.expected;
      while (queue.length) {
        const url = queue.shift(); if (seen.has(url)) continue; seen.add(url);
        const parsed = parseThemeMembers(await get(url), theme.market);
        if (expected === null) expected = parsed.expected;
        for (const stock of parsed.members) stocks.set(stock.ticker, stock);
        for (const link of parsed.pages) {
          const page = new URL(link, url);
          if ((theme.market === "KR" && page.searchParams.get("themeIdx") === theme.sourceId && page.searchParams.has("page")) || (theme.market === "US" && page.pathname.startsWith(`/usTheme/${theme.sourceId}/page/`))) {
            if (!seen.has(page.href)) queue.push(page.href);
          }
        }
        if (seen.size > 200) throw new Error("Unexpected pagination length");
        await new Promise(r => setTimeout(r, 250));
      }
      if (expected === null || stocks.size < expected || stocks.size > expected * 1.2 + 2) throw new Error(`Membership incomplete: ${stocks.size}/${expected}`);
      const result = { ...theme, expected, ...(stocks.size !== expected ? { countMismatch: { advertised: expected, actual: stocks.size } } : {}), checkedAt, pages: seen.size, members: [...stocks.values()] };
      await writeFile(path, JSON.stringify(result)); completed.push(result);
    } catch (error) { failures.push({ theme: theme.id, message: error.message }); }
    done++; if (done % 30 === 0 || done === all.length) console.log(`${done}/${all.length} themes; failed ${failures.length}`);
  }
}));
if (failures.length) { console.error(JSON.stringify(failures)); throw new Error("Incomplete catalogue: existing published file preserved"); }
const target = new URL("../src/data/judal-themes.json", import.meta.url);
let previous; try { previous = JSON.parse(await readFile(target, "utf8")); } catch { /* First import. */ }
if (previous && completed.length < previous.themes.length * .95) throw new Error("Unexpected theme removal; existing catalogue preserved");
const stocks = {}, themes = completed.sort((a, b) => a.id.localeCompare(b.id)).map(({ members, ...theme }) => ({ ...theme, members: members.map(stock => { const key = `${stock.market}:${stock.ticker}`; stocks[key] = stock; return key; }) }));
const data = { version: 1, checkedAt, sources: ["https://www.judal.co.kr/?view=themeList", "https://www.judal.co.kr/usTheme"], themes, stocks };
await writeFile(new URL(`${target.href}.tmp`), JSON.stringify(data) + "\n"); await rename(new URL(`${target.href}.tmp`), target);
console.log(JSON.stringify({ themes: themes.length, KR: themes.filter(t => t.market === "KR").length, US: themes.filter(t => t.market === "US").length, stocks: Object.keys(stocks).length, memberships: themes.reduce((n, t) => n + t.members.length, 0) }));
