import { cookies } from "next/headers";
import { z } from "zod";
import { SESSION_TTL_MS, userForToken, type User } from "./auth";
import { getDb, type Db } from "./db";
import { AppError } from "./errors";

const SESSION_COOKIE = "twiggy_session";

/** Runs a handler and turns every failure into a consistent JSON error. */
export async function respond(handler: (db: Db) => Promise<unknown>, status = 200): Promise<Response> {
  try {
    const result = await handler(await getDb());
    if (result instanceof Response) return result;
    return Response.json(result, { status, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof AppError) {
      return Response.json({ error: { code: error.code, message: error.message, ...error.details } }, { status: error.status });
    }
    console.error(error);
    return Response.json({ error: { code: "INTERNAL", message: "Something went wrong on our side." } }, { status: 500 });
  }
}

export function parse<T extends z.ZodType>(schema: T, data: unknown): z.infer<T> {
  const result = schema.safeParse(data);
  if (result.success) return result.data;
  const issues = result.error.issues.map((i) => ({ field: i.path.join("."), message: i.message }));
  throw new AppError("INVALID_INPUT", issues.map((i) => (i.field ? `${i.field}: ${i.message}` : i.message)).join(" "), 400, { issues });
}

export async function readBody<T extends z.ZodType>(request: Request, schema: T): Promise<z.infer<T>> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    throw new AppError("INVALID_JSON", "The request body must be valid JSON.");
  }
  return parse(schema, body);
}

export function bearerToken(request: Request): string | null {
  return /^Bearer\s+(\S+)$/i.exec(request.headers.get("authorization") ?? "")?.[1] ?? null;
}

/** Accepts a bearer token or the website's session cookie. */
export async function currentToken(request: Request): Promise<string | null> {
  return bearerToken(request) ?? (await cookies()).get(SESSION_COOKIE)?.value ?? null;
}

export async function requireUser(db: Db, request: Request): Promise<User> {
  const token = await currentToken(request);
  const user = token ? await userForToken(db, token) : null;
  if (!user) throw new AppError("UNAUTHENTICATED", "Log in, or send a valid bearer token.", 401);
  return user;
}

/** The logged-in user of a page request, from the session cookie. */
export async function sessionUser(): Promise<User | null> {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  return token ? userForToken(await getDb(), token) : null;
}

export async function setSession(token: string) {
  (await cookies()).set(SESSION_COOKIE, token, {
    httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: SESSION_TTL_MS / 1000,
  });
}

export async function clearSession() {
  (await cookies()).delete(SESSION_COOKIE);
}

/** Turns URL parameters into the types that searchSchema expects. */
export function searchParams(url: string): Record<string, unknown> {
  const text = new Set(["query", "restaurant_name", "cuisine", "sort"]);
  return Object.fromEntries([...new URL(url).searchParams].filter(([, v]) => v !== "").map(([key, value]) => {
    if (key === "exclude_allergens") return [key, value.split(",")];
    if (text.has(key)) return [key, value];
    if (value === "true" || value === "false") return [key, value === "true"];
    return [key, Number(value)];
  }));
}
