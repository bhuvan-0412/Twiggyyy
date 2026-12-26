import { signUp } from "../src/server/auth";
import type { Db } from "../src/server/db";
import { AppError } from "../src/server/errors";
import { signupSchema } from "../src/server/validation";

/** The test logins listed in the README. They are public on purpose: these accounts hold nothing real. */
export const DEMO_PASSWORD = "twiggy-demo-2026";
export const DEMO_USERS = [
  { name: "Asha", email: "veg@twiggy.example", diet: "veg", allergens: ["peanut"], city: "Bengaluru", address: "12 MG Road, Bengaluru", budget: 500 },
  { name: "Kabir", email: "nonveg@twiggy.example", diet: "nonveg", allergens: [], city: "Mumbai", address: "7 Hill Road, Mumbai", budget: 800 },
];

/** Safe to run again: accounts that already exist are left as they are. Returns how many were new. */
export async function addDemoUsers(db: Db) {
  let added = 0;
  for (const user of DEMO_USERS) {
    try {
      await signUp(db, signupSchema.parse({ ...user, password: DEMO_PASSWORD }));
      added++;
    } catch (error) {
      if (!(error instanceof AppError && error.code === "EMAIL_TAKEN")) throw error;
    }
  }
  return added;
}
