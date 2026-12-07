import { db } from "@/lib/db";

type RateLimitResult = { success: boolean; resetTime?: number; remaining: number };

/*
 * Counters live in the rate_limits table, so they survive restarts and are shared by
 * every server instance. If the table can't be reached, they fall back to this
 * process's memory so sign-in keeps working.
 */

type MemoryEntry = { count: number; resetTime: number };
const globalForLimiter = globalThis as unknown as {
  rateLimitEntries?: Map<string, MemoryEntry>;
  rateLimitWarned?: boolean;
};
const memory = (globalForLimiter.rateLimitEntries ??= new Map<string, MemoryEntry>());

function checkInMemory(identifier: string, maxAttempts: number, windowMs: number): RateLimitResult {
  const now = Date.now();
  if (memory.size > 10000) {
    for (const [key, val] of memory) if (now > val.resetTime) memory.delete(key);
  }
  const record = memory.get(identifier);
  if (!record || now > record.resetTime) {
    memory.set(identifier, { count: 1, resetTime: now + windowMs });
    return { success: true, resetTime: now + windowMs, remaining: maxAttempts - 1 };
  }
  record.count += 1;
  return {
    success: record.count <= maxAttempts,
    resetTime: record.resetTime,
    remaining: Math.max(0, maxAttempts - record.count),
  };
}

/** Counts one attempt for `identifier` and says whether it is still within the limit. */
export async function checkRateLimit(
  identifier: string,
  maxAttempts = 5,
  windowMs = 15 * 60 * 1000
): Promise<RateLimitResult> {
  try {
    // One atomic statement: starts a new window when the old one has ended.
    const rows = await db.$queryRaw<{ count: number; reset_at: Date }[]>`
      INSERT INTO rate_limits (key, count, reset_at)
      VALUES (${identifier}, 1, NOW() + ${windowMs} * INTERVAL '1 millisecond')
      ON CONFLICT (key) DO UPDATE SET
        count = CASE WHEN rate_limits.reset_at <= NOW() THEN 1 ELSE rate_limits.count + 1 END,
        reset_at = CASE WHEN rate_limits.reset_at <= NOW() THEN EXCLUDED.reset_at ELSE rate_limits.reset_at END
      RETURNING count, reset_at`;

    // Clear out expired rows now and then.
    if (Math.random() < 0.02) {
      db.$executeRaw`DELETE FROM rate_limits WHERE reset_at < NOW()`.catch(() => {});
    }

    const { count, reset_at } = rows[0];
    return {
      success: count <= maxAttempts,
      resetTime: reset_at.getTime(),
      remaining: Math.max(0, maxAttempts - count),
    };
  } catch (error) {
    if (!globalForLimiter.rateLimitWarned) {
      globalForLimiter.rateLimitWarned = true;
      console.warn("Rate limits are using server memory; the rate_limits table is unavailable:", error);
    }
    return checkInMemory(identifier, maxAttempts, windowMs);
  }
}

/** Current count for an identifier without adding an attempt. */
export async function peekRateLimit(identifier: string): Promise<number> {
  try {
    const rows = await db.$queryRaw<{ count: number }[]>`
      SELECT count FROM rate_limits WHERE key = ${identifier} AND reset_at > NOW()`;
    return rows[0]?.count ?? 0;
  } catch {
    const record = memory.get(identifier);
    return record && record.resetTime > Date.now() ? record.count : 0;
  }
}

/** Clears the counter for an identifier (e.g. after a successful login). */
export async function resetRateLimit(identifier: string): Promise<void> {
  memory.delete(identifier);
  try {
    await db.$executeRaw`DELETE FROM rate_limits WHERE key = ${identifier}`;
  } catch {
    // Nothing to clear if the table is unavailable.
  }
}

type HeaderSource = Request | { headers?: Record<string, string | string[] | undefined> };

/**
 * The visitor's IP address. Hosting proxies (Vercel, nginx) set x-real-ip to the address
 * that actually connected, which the visitor cannot change. In x-forwarded-for the
 * visitor can add entries on the left, so only the last one, added by the nearest
 * proxy, is used.
 */
export function getClientIp(source: HeaderSource | undefined): string {
  const read = (name: string): string | undefined => {
    const headers = source?.headers;
    if (!headers) return undefined;
    if (headers instanceof Headers) return headers.get(name) ?? undefined;
    const value = (headers as Record<string, string | string[] | undefined>)[name];
    return Array.isArray(value) ? value[value.length - 1] : value;
  };

  const realIp = read("x-real-ip")?.trim();
  if (realIp) return realIp;

  const forwarded = read("x-forwarded-for")
    ?.split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  if (forwarded?.length) return forwarded[forwarded.length - 1];

  return "unknown";
}
