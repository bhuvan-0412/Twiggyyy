/** Creates the tables, loads the dataset and adds the README's test logins to the database at DATABASE_URL. */
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";
import type { Db } from "../src/server/db";
import * as schema from "../src/server/db/schema";
import { seed } from "../src/server/db/seed";
import { addDemoUsers } from "./demo-users";

try { process.loadEnvFile(".env"); } catch { /* No .env file: use the environment as it is. */ }
if (!process.env.DATABASE_URL) {
  console.error("Set DATABASE_URL first. (Without it, the app sets up its own local database.)");
  process.exit(1);
}
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const db = drizzle(pool, { schema });
await migrate(db, { migrationsFolder: "drizzle" });
console.log("Database ready:", await seed(db as unknown as Db));
console.log("Test logins added:", await addDemoUsers(db as unknown as Db));
await pool.end();
