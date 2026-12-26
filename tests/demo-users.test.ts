import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { logIn } from "@/server/auth";
import { createLocalDb } from "@/server/db";
import { addDemoUsers, DEMO_PASSWORD, DEMO_USERS } from "../scripts/demo-users";

it("creates the test logins that the README lists, once", async () => {
  const db = await createLocalDb();
  expect(await addDemoUsers(db)).toBe(DEMO_USERS.length);
  expect(await addDemoUsers(db)).toBe(0);
  const readme = readFileSync("README.md", "utf8");
  expect(readme).toContain(DEMO_PASSWORD);
  for (const { email, diet, city } of DEMO_USERS) {
    expect(await logIn(db, { email, password: DEMO_PASSWORD })).toMatchObject({ diet, city });
    expect(readme).toContain(email);
  }
});
