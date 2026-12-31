import { readJsonBody } from "./security-http.js";

const MINUTE = 60000, DAY = 86400000;
const limitError = (retryAfter = 60) => ({ ok: false, status: 429, retryAfter, error: "요청이 잠시 몰렸습니다. 잠시 후 자동으로 다시 시도해 주세요." });

// A single private Durable Object coordinates all regions and isolates.
// Only opaque session hashes and expiring counters are stored here.
export class SecurityGate {
  constructor(ctx, env) { this.ctx = ctx; this.env = env; }

  async fetch(request) {
    if (request.method !== "POST") return Response.json({ ok: false }, { status: 405 });
    const input = await readJsonBody(request, 2048), path = new URL(request.url).pathname;
    const result = await this.ctx.storage.transaction(async storage => {
      const now = Date.now();
      if (path === "/guard") return this.guard(storage, input, now);
      if (path === "/logout") {
        if (/^[a-f0-9]{64}$/.test(input.sessionHash || "")) await storage.delete(`session:${input.sessionHash}`);
        return { ok: true };
      }
      if (path === "/ai/reserve") return this.reserveAi(storage, input, now);
      if (path === "/ai/finish") {
        if (/^[a-f0-9-]{36}$/.test(input.lease || "")) await storage.delete(`lease:${input.lease}`);
        return { ok: true };
      }
      return { ok: false, status: 404 };
    });
    if (!(await this.ctx.storage.getAlarm())) await this.ctx.storage.setAlarm(Date.now() + 3600000);
    return Response.json(result);
  }

  async count(storage, key, maximum, now) {
    const id = `rate:${Math.floor(now / MINUTE)}:${key}`, entry = await storage.get(id);
    if ((entry?.count || 0) >= maximum) return false;
    await storage.put(id, { count: (entry?.count || 0) + 1, expiresAt: now + 2 * MINUTE });
    return true;
  }

  async guard(storage, input, now) {
    if (!/^[a-f0-9]{64}$/.test(input.ipHash || "") || !/^[a-f0-9]{64}$/.test(input.keyScope || "") || !["read", "expensive", "login", "status"].includes(input.category)) return { ok: false, status: 400 };
    const previousScope = await storage.get("config:credential-scope");
    if (previousScope?.value !== input.keyScope) {
      for (const key of (await storage.list({ prefix: "session:" })).keys()) await storage.delete(key);
      await storage.put("config:credential-scope", { value: input.keyScope });
    }
    const sessionKey = /^[a-f0-9]{64}$/.test(input.sessionHash || "") ? `session:${input.sessionHash}` : null;
    let session = sessionKey ? await storage.get(sessionKey) : null;
    if (session?.expiresAt <= now) { await storage.delete(sessionKey); session = null; }
    if (!session) {
      const bad = await storage.get(`rate:${Math.floor(now / MINUTE)}:fail:${input.ipHash}`);
      if ((bad?.count || 0) >= 20) return limitError();
    }
    if (input.category === "login") {
      if (!(await this.count(storage, `login:${input.ipHash}`, 20, now))) return limitError();
      if (!input.keyValid) {
        await this.count(storage, `fail:${input.ipHash}`, 20, now);
        return { ok: false, status: 401, error: "개인 접속키가 없거나 올바르지 않습니다." };
      }
      if (!/^[a-f0-9]{64}$/.test(input.newSessionHash || "")) return { ok: false, status: 400 };
      const sessions = [...(await storage.list({ prefix: "session:" }))].sort((a, b) => a[1].createdAt - b[1].createdAt);
      for (const [key] of sessions.slice(0, Math.max(0, sessions.length - 63))) await storage.delete(key);
      const expiresAt = now + 30 * DAY;
      await storage.put(`session:${input.newSessionHash}`, { createdAt: now, expiresAt });
      return { ok: true, authenticated: true, expiresAt };
    }
    const authenticated = Boolean(session || input.keyValid);
    if (!authenticated) {
      if (input.category === "status") return { ok: true, authenticated: false };
      if (input.attempted) await this.count(storage, `fail:${input.ipHash}`, 20, now);
      return { ok: false, status: 401, error: "개인 접속키가 없거나 올바르지 않습니다." };
    }
    const expensive = input.category === "expensive", category = expensive ? "expensive" : "read";
    if (!(await this.count(storage, `${category}:${input.ipHash}`, expensive ? 300 : 1200, now)) || !(await this.count(storage, `${category}:all`, expensive ? 600 : 6000, now))) return limitError();
    const renew = Boolean(session && session.expiresAt - now < 23 * DAY);
    if (renew) { session.expiresAt = now + 30 * DAY; await storage.put(sessionKey, session); }
    return { ok: true, authenticated: true, expiresAt: session?.expiresAt || null, renew };
  }

  async reserveAi(storage, input, now) {
    const dailyLimit = Math.min(1000, Math.max(0, Math.floor(Number(input.dailyLimit) || 0)));
    const monthlyLimit = Math.min(10000, Math.max(0, Math.floor(Number(input.monthlyLimit) || 0)));
    const today = new Date(now + 9 * 3600000).toISOString().slice(0, 10), month = today.slice(0, 7);
    const dayKey = `budget:day:${today}`, monthKey = `budget:month:${month}`;
    const day = await storage.get(dayKey), monthly = await storage.get(monthKey);
    if ((day?.count || 0) >= dailyLimit || (monthly?.count || 0) >= monthlyLimit) return { ok: false, status: 429, error: "유료 AI 사용 한도에 도달했습니다. 기본 규칙 분석은 계속 사용할 수 있습니다." };
    const active = [...(await storage.list({ prefix: "lease:" })).values()].filter(value => value.expiresAt > now);
    if (active.length >= 3) return limitError(90);
    const lease = crypto.randomUUID();
    await storage.put(dayKey, { count: (day?.count || 0) + 1, expiresAt: now + 2 * DAY });
    await storage.put(monthKey, { count: (monthly?.count || 0) + 1, expiresAt: now + 63 * DAY });
    await storage.put(`lease:${lease}`, { expiresAt: now + 90000 });
    // Reservations remain charged on timeouts and failures: provider billing may already have occurred.
    return { ok: true, lease };
  }

  async alarm() {
    const entries = await this.ctx.storage.list(), now = Date.now();
    const expired = [...entries].filter(([, value]) => value.expiresAt <= now).map(([key]) => key);
    for (let i = 0; i < expired.length; i += 100) await this.ctx.storage.delete(expired.slice(i, i + 100));
    if (entries.size > expired.length) await this.ctx.storage.setAlarm(now + 3600000);
  }
}
