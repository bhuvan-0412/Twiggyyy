import { lt, sql } from "drizzle-orm";
import type { Db } from "./db";
import { rateLimits } from "./db/schema";
import { AppError } from "./errors";

const MINUTE = 60_000;
const DAY = 1440 * MINUTE;

/** Generous for a person or a test script, and small enough that nobody can use up the AI quota or fill the database. */
const LIMITS = {
  chatPerMinute: { max: 12, windowMs: MINUTE, message: "You're sending messages very quickly. Wait a minute and try again." },
  chatPerDay: { max: 200, windowMs: DAY, message: "You've reached today's limit for messages to Genie. Please come back tomorrow." },
  signup: { max: 30, windowMs: 60 * MINUTE, message: "Too many accounts were created from here. Try again in an hour." },
  evalToken: { max: 300, windowMs: 60 * MINUTE, message: "Too many test tokens were created from here. Try again in an hour." },
};

/** Counts one use and refuses it if there have been too many. Kept in the database, because hosting runs many copies of the app. */
export async function useLimit(db: Db, limit: keyof typeof LIMITS, who: string, now = new Date()) {
  const { max, windowMs, message } = LIMITS[limit];
  const startsAt = new Date(Math.floor(now.getTime() / windowMs) * windowMs);
  const [row] = await db.insert(rateLimits).values({ key: `${limit}:${who}`, startsAt, count: 1 })
    .onConflictDoUpdate({ target: [rateLimits.key, rateLimits.startsAt], set: { count: sql`${rateLimits.count} + 1` } })
    .returning({ count: rateLimits.count });
  if (row!.count === 1) await db.delete(rateLimits).where(lt(rateLimits.startsAt, new Date(now.getTime() - 2 * DAY)));
  if (row!.count > max) throw new AppError("TOO_MANY_REQUESTS", message, 429);
}

/** The caller's address. Vercel sets this header itself, so a caller can't fake it there. */
export const callerIp = (request: Request) => request.headers.get("x-forwarded-for")?.split(",")[0]!.trim() || "local";
