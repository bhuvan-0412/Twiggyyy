import { createHash, randomBytes, scrypt, timingSafeEqual, type ScryptOptions } from "node:crypto";
import { and, count, eq, gt, lt } from "drizzle-orm";
import type { Db } from "./db";
import { loginFailures, tokens, users } from "./db/schema";
import { CITY_CENTRES } from "./domain";
import { AppError } from "./errors";
import type { EvalProfile, LoginInput, ProfilePatch, SignupInput } from "./validation";
import { distanceKm } from "./geo";

export type User = typeof users.$inferSelect;

const DAY = 86_400_000;
export const SESSION_TTL_MS = 30 * DAY;
const EVAL_TOKEN_TTL_MS = 7 * DAY;
const LOCKOUT_WINDOW_MS = 15 * 60_000;
const MAX_FAILURES = 10;
const MAX_KM_FROM_CENTRE = 50;

const SCRYPT: ScryptOptions = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const derive = (password: string, salt: Buffer) =>
  new Promise<Buffer>((resolve, reject) =>
    scrypt(password, salt, 64, SCRYPT, (error, key) => (error ? reject(error) : resolve(key))));

async function hashPassword(password: string) {
  const salt = randomBytes(16);
  return `${salt.toString("base64")}:${(await derive(password, salt)).toString("base64")}`;
}

async function verifyPassword(password: string, stored: string) {
  const [salt, key] = stored.split(":").map((part) => Buffer.from(part, "base64"));
  return timingSafeEqual(await derive(password, salt!), key!);
}

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

export async function issueToken(db: Db, userId: string, ttlMs: number, now = new Date()) {
  const token = `twg_${randomBytes(32).toString("base64url")}`;
  await db.insert(tokens).values({ hash: hashToken(token), userId, expiresAt: new Date(now.getTime() + ttlMs) });
  return token;
}

export async function userForToken(db: Db, token: string, now = new Date()): Promise<User | null> {
  const [row] = await db.select({ user: users }).from(tokens).innerJoin(users, eq(users.id, tokens.userId))
    .where(and(eq(tokens.hash, hashToken(token)), gt(tokens.expiresAt, now)));
  return row?.user ?? null;
}

export async function revokeToken(db: Db, token: string) {
  await db.delete(tokens).where(eq(tokens.hash, hashToken(token)));
}

export async function signUp(db: Db, input: SignupInput) {
  const { password, lat, lng, ...profile } = input;
  const point = resolvePoint(profile.city, lat, lng);
  const [user] = await db.insert(users)
    .values({ ...profile, ...point, passwordHash: await hashPassword(password) })
    .onConflictDoNothing({ target: users.email }).returning();
  if (!user) throw new AppError("EMAIL_TAKEN", "An account with this email already exists.", 409);
  return user;
}

export async function logIn(db: Db, { email, password }: LoginInput, now = new Date()) {
  const windowStart = new Date(now.getTime() - LOCKOUT_WINDOW_MS);
  const [failures] = await db.select({ n: count() }).from(loginFailures)
    .where(and(eq(loginFailures.email, email), gt(loginFailures.at, windowStart)));
  if (failures!.n >= MAX_FAILURES) {
    throw new AppError("TOO_MANY_ATTEMPTS", "Too many failed logins. Try again in 15 minutes.", 429);
  }
  const [user] = await db.select().from(users).where(eq(users.email, email));
  // Do the same work for unknown emails, so response time doesn't reveal which accounts exist.
  const ok = user?.passwordHash
    ? await verifyPassword(password, user.passwordHash)
    : (await derive(password, Buffer.alloc(16)), false);
  if (!user || !ok) {
    await db.insert(loginFailures).values({ email, at: now });
    await db.delete(loginFailures).where(lt(loginFailures.at, windowStart));
    throw new AppError("BAD_CREDENTIALS", "Wrong email or password.", 401);
  }
  await db.delete(loginFailures).where(eq(loginFailures.email, email));
  return user;
}

/** Creates a fresh user for the judges' automated tests. */
export async function createEvalUser(db: Db, profile: EvalProfile) {
  const [user] = await db.insert(users).values({
    ...profile, ...CITY_CENTRES[profile.city], name: "Test user", address: `City centre, ${profile.city}`,
  }).returning();
  return { user: user!, token: await issueToken(db, user!.id, EVAL_TOKEN_TTL_MS) };
}

export async function updateProfile(db: Db, user: User, patch: ProfilePatch) {
  const { lat, lng, ...rest } = patch;
  const city = rest.city ?? user.city;
  const moved = city !== user.city || lat !== undefined || lng !== undefined;
  if (city !== user.city && rest.address === undefined) {
    throw new AppError("ADDRESS_REQUIRED", "Give a new address when changing city.");
  }
  const values = { ...rest, ...(moved ? resolvePoint(city, lat, lng) : {}) };
  if (Object.keys(values).length === 0) return user;
  const [updated] = await db.update(users).set(values).where(eq(users.id, user.id)).returning();
  return updated!;
}

function resolvePoint(city: User["city"], lat?: number, lng?: number) {
  const centre = CITY_CENTRES[city];
  if (lat === undefined || lng === undefined) return { lat: centre.lat, lng: centre.lng };
  if (distanceKm(centre, { lat, lng }) > MAX_KM_FROM_CENTRE) {
    throw new AppError("LOCATION_OUTSIDE_CITY", `That location isn't in ${city}.`);
  }
  return { lat, lng };
}

export const publicProfile = (u: User) => ({
  id: u.id, email: u.email, name: u.name, diet: u.diet, allergens: u.allergens,
  city: u.city, address: u.address, lat: u.lat, lng: u.lng, budget: u.budget,
});
