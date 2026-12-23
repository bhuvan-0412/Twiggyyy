import { mkdir } from "node:fs/promises";
import path from "node:path";
import type { ExtractTablesWithRelations } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import * as schema from "./schema";
import { seed } from "./seed";

export type Db = PgDatabase<PgQueryResultHKT, typeof schema, ExtractTablesWithRelations<typeof schema>>;

const migrationsFolder = path.join(process.cwd(), "drizzle");

/** A real Postgres running inside this process. Pass no folder for a throwaway in-memory database. */
export async function createLocalDb(folder?: string): Promise<Db> {
  const { PGlite } = await import("@electric-sql/pglite");
  const { drizzle } = await import("drizzle-orm/pglite");
  const { migrate } = await import("drizzle-orm/pglite/migrator");
  if (folder) await mkdir(folder, { recursive: true });
  const db = drizzle(folder ? new PGlite(folder) : new PGlite(), { schema });
  await migrate(db, { migrationsFolder });
  await seed(db as unknown as Db);
  return db as unknown as Db;
}

async function connect(): Promise<Db> {
  const url = process.env.DATABASE_URL;
  if (url) {
    const { Pool } = await import("pg");
    const { drizzle } = await import("drizzle-orm/node-postgres");
    return drizzle(new Pool({ connectionString: url, max: 5 }), { schema }) as unknown as Db;
  }
  if (process.env.VERCEL) throw new Error("DATABASE_URL must be set in the deployed app.");
  return createLocalDb(path.join(process.cwd(), ".data", "postgres"));
}

// Kept on globalThis so hot reloads in development reuse one connection.
const store = globalThis as typeof globalThis & { __twiggyDb?: Promise<Db> };

export function getDb(): Promise<Db> {
  store.__twiggyDb ??= connect().catch((error) => {
    store.__twiggyDb = undefined;
    throw error;
  });
  return store.__twiggyDb;
}
