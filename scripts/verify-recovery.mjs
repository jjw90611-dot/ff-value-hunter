import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

const root = resolve(process.argv[2] || ".");
for (const name of ["stock-universe", "market-financials", "market-quotes", "theme-closes", "chart-universe", "chart-summary", "market-indicators"]) {
  const data = JSON.parse(await readFile(resolve(root, `src/data/${name}.json`), "utf8"));
  if (!(data.stocks?.length || Object.keys(data.records || {}).length)) throw new Error(`Recovery snapshot empty: ${name}`);
}
const configuration = JSON.parse(await readFile(resolve(root, "wrangler.jsonc"), "utf8"));
if (configuration.name !== "ff-value-hunter" || !configuration.durable_objects?.bindings?.some(binding => binding.name === "APP_SECURITY")) throw new Error("Recovery configuration mismatch");
for (const file of ["public/index.html", "public/admin-session.js", "public/_headers", "src/security.js", "src/security-store.js"]) if (!(await readFile(resolve(root, file))).length) throw new Error(`Recovery file empty: ${file}`);
console.log("Recovery archive verified: code, security configuration and all seven market snapshots are readable. Runtime secrets and private security state are excluded.");
