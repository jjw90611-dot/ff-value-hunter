const MASTER_BASE = "https://new.real.download.dws.co.kr/common/master";

export async function fetchMasterMarket(market, fetcher = fetch, options = {}) {
  const isKospi = market === "kospi";
  const url = `${MASTER_BASE}/${market}_code.mst.zip`;
  const res = await fetcher(url, { headers: { "user-agent": "FF-Value-Hunter/1.1" }, signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`KIS ${market.toUpperCase()} 종목 마스터 다운로드 실패 HTTP ${res.status}`);
  const zipBytes = new Uint8Array(await res.arrayBuffer());
  const mstBytes = await unzipMstFile(zipBytes);
  let decoder;
  try { decoder = new TextDecoder("euc-kr"); } catch { decoder = new TextDecoder("utf-8"); }
  const text = decoder.decode(mstBytes);
  return parseMasterText(text, isKospi ? "KOSPI" : "KOSDAQ", options);
}

async function unzipMstFile(bytes) {
  // 외부 ZIP 라이브러리 없이 Worker의 DecompressionStream(deflate-raw)을 사용합니다.
  // 중앙 디렉터리를 읽어 .mst 엔트리 하나만 해제하므로 번들/빌드 의존성을 줄입니다.
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const readU16 = (offset) => view.getUint16(offset, true);
  const readU32 = (offset) => view.getUint32(offset, true);
  const EOCD = 0x06054b50;
  const CENTRAL = 0x02014b50;
  const LOCAL = 0x04034b50;
  let eocd = -1;
  const floor = Math.max(0, bytes.length - 65557);
  for (let i = bytes.length - 22; i >= floor; i--) {
    if (readU32(i) === EOCD) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error("KIS 종목 마스터 ZIP의 중앙 디렉터리를 찾지 못했습니다.");

  const totalEntries = readU16(eocd + 10);
  let pos = readU32(eocd + 16);
  const utf8 = new TextDecoder("utf-8");

  for (let entry = 0; entry < totalEntries; entry++) {
    if (pos + 46 > bytes.length || readU32(pos) !== CENTRAL) break;
    const method = readU16(pos + 10);
    const compressedSize = readU32(pos + 20);
    const fileNameLength = readU16(pos + 28);
    const extraLength = readU16(pos + 30);
    const commentLength = readU16(pos + 32);
    const localOffset = readU32(pos + 42);
    const name = utf8.decode(bytes.slice(pos + 46, pos + 46 + fileNameLength));

    if (name.toLowerCase().endsWith(".mst")) {
      if (localOffset + 30 > bytes.length || readU32(localOffset) !== LOCAL) {
        throw new Error("KIS 종목 마스터 ZIP의 로컬 헤더가 손상되었습니다.");
      }
      const localNameLength = readU16(localOffset + 26);
      const localExtraLength = readU16(localOffset + 28);
      const dataStart = localOffset + 30 + localNameLength + localExtraLength;
      const compressed = bytes.slice(dataStart, dataStart + compressedSize);
      if (method === 0) return compressed;
      if (method !== 8) throw new Error(`지원하지 않는 KIS 종목 마스터 ZIP 압축방식: ${method}`);
      const decompressed = new Blob([compressed]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
      return new Uint8Array(await new Response(decompressed).arrayBuffer());
    }
    pos += 46 + fileNameLength + extraLength + commentLength;
  }
  throw new Error("KIS 종목 마스터 ZIP 안에 .mst 파일이 없습니다.");
}

const KOSPI_WIDTHS = [
  2,1,4,4,4,
  1,1,1,1,1,
  1,1,1,1,1,
  1,1,1,1,1,
  1,1,1,1,1,
  1,1,1,1,1,
  1,9,5,5,1,
  1,1,2,1,1,
  1,2,2,2,3,
  1,3,12,12,8,
  15,21,2,7,1,
  1,1,1,1,9,
  9,9,5,9,8,
  9,3,1,1,1,
];
const KOSDAQ_WIDTHS = [
  2,1,
  4,4,4,1,1,
  1,1,1,1,1,
  1,1,1,1,1,
  1,1,1,1,1,
  1,1,1,1,9,
  5,5,1,1,1,
  2,1,1,1,2,
  2,2,3,1,3,
  12,12,8,15,21,
  2,7,1,1,1,
  1,9,9,9,5,
  9,8,9,3,1,
  1,1,
];

export function parseMasterText(text, market, options = {}) {
  const widths = market === "KOSPI" ? KOSPI_WIDTHS : KOSDAQ_WIDTHS;
  // 공식 파서는 줄바꿈을 포함해 KOSPI 228/KOSDAQ 222자를 자릅니다. 여기서는 줄바꿈 제거 후 처리하므로 실제 고정폭 합(227/221)을 사용합니다.
  const fixedLength = widths.reduce((sum, width) => sum + width, 0);
  const out = [];
  for (const rawLine of String(text || "").split(/\r?\n/)) {
    const line = rawLine.replace(/\r$/, "");
    if (line.length <= fixedLength) continue;
    const head = line.slice(0, line.length - fixedLength);
    const tail = line.slice(-fixedLength);
    const codeRaw = head.slice(0, 9).trim();
    const codeMatch = codeRaw.match(options.allowAlphanumeric ? /\d{4}[A-Z0-9]{2}/ : /\d{6}/);
    const code = codeMatch ? codeMatch[0] : "";
    if (!code) continue;
    const name = head.slice(21).trim();
    const fields = splitFixed(tail, widths);
    const item = market === "KOSPI" ? masterKospiItem(code, name, fields) : masterKosdaqItem(code, name, fields);
    if (!item) continue;
    out.push(item);
  }
  return out;
}

function splitFixed(text, widths) {
  const result = [];
  let pos = 0;
  for (const width of widths) {
    result.push(text.slice(pos, pos + width).trim());
    pos += width;
  }
  return result;
}

function masterKospiItem(code, name, f) {
  const item = baseMasterItem(code, name, "KOSPI", f[2], f[3], f[4], f[59], f[60], f[62], f[63], f[64], f[65]);
  item.securityGroup = f[0];
  item.flags = {
    auto: f[15], semiconductor: f[16], bio: f[17], bank: f[18], spac: f[19], energyChem: f[20], steel: f[21], mediaComm: f[23], construction: f[24], securities: f[26], ship: f[27], insurance: f[28], transport: f[29], etp: f[12],
  };
  item.risk = { suspended: f[34], liquidation: f[35], managed: f[36], warning: f[37], preferred: f[54] };
  return item;
}

function masterKosdaqItem(code, name, f) {
  const item = baseMasterItem(code, name, "KOSDAQ", f[2], f[3], f[4], f[53], f[54], f[56], f[57], f[58], f[59]);
  item.securityGroup = f[0];
  item.flags = {
    auto: f[10], semiconductor: f[11], bio: f[12], bank: f[13], spac: f[14], energyChem: f[15], steel: f[16], mediaComm: f[18], construction: f[19], securities: f[21], ship: f[22], insurance: f[23], transport: f[24], etp: f[8],
  };
  item.risk = { suspended: f[29], liquidation: f[30], managed: f[31], warning: f[32], preferred: f[49] };
  return item;
}

function baseMasterItem(code, name, market, large, medium, small, revenue, operatingIncome, netIncome, roe, refYm, marketCap) {
  return {
    code,
    name,
    market,
    industryLarge: String(large || "").trim(),
    industryMedium: String(medium || "").trim(),
    industrySmall: String(small || "").trim(),
    revenue: masterNumber(revenue),
    operatingIncome: masterNumber(operatingIncome),
    netIncome: masterNumber(netIncome),
    roe: masterNumber(roe),
    refYm: String(refYm || "").trim(),
    marketCap: masterNumber(marketCap),
  };
}

function masterNumber(value) {
  const s = String(value || "").replace(/,/g, "").trim();
  if (!s || !/^-?\d+(\.\d+)?$/.test(s)) return null;
  const n = Number(s);
  if (!Number.isFinite(n)) return null;
  return n;
}
