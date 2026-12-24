import { existsSync } from "node:fs";
import { expect, it } from "vitest";
import credits from "@/components/photo-credits.json";
import { DISHES, photoOf } from "@/components/photos";
import { suggestionsFor } from "@/components/suggestions";
import dishes from "../dataset/raw/twiggy_genie_v1/dishes.json";

const all = new Set(DISHES);

it.each([
  ["2026-12-24T02:30:00Z", "Good morning", "for breakfast", "Masala Dosa"], // 8:00 in India
  ["2026-12-24T07:30:00Z", "Good afternoon", "for lunch", "Hyderabadi Chicken Biryani"], // 13:00
  ["2026-12-24T11:30:00Z", "Good evening", "as a snack", "Pani Puri"], // 17:00
  ["2026-12-24T14:30:00Z", "Good evening", "for dinner", "Butter Chicken"], // 20:00
  ["2026-12-24T18:30:00Z", "Hello", "for a late-night bite", "Gulab Jamun"], // midnight
])("suits the time in India at %s", (time, greeting, phrase, dish) => {
  const s = suggestionsFor(new Date(time), all, false);
  expect([s.greeting, s.phrase, s.dishes[0]]).toEqual([greeting, phrase, dish]);
});

it("never suggests a dish the customer can't order", () => {
  expect(suggestionsFor(new Date("2026-12-24T14:30:00Z"), new Set(["Idli Sambar"]), false).dishes).toEqual(["Idli Sambar"]);
});

it("offers the usual only to returning customers", () => {
  const now = new Date("2026-12-24T14:30:00Z");
  expect(suggestionsFor(now, all, true).ideas).toContain("My usual, please");
  expect(suggestionsFor(now, all, false).ideas).not.toContain("My usual, please");
});

it("has a credited photo in both sizes for every dish in the dataset", () => {
  for (const { name } of dishes) {
    expect(photoOf(name), name).toBeDefined();
    for (const size of ["large", "small"] as const) expect(existsSync(`public${photoOf(name, size)}`), name).toBe(true);
  }
  expect(credits.map((c) => c.dish).sort()).toEqual([...DISHES].sort());
});

it("doesn't mistake one dish for another", () => {
  expect(photoOf("Mysore Masala Dosa (Large)")).toBe("/dishes/mysore-masala-dosa.webp");
  expect(photoOf("Masala Dosa")).toBe("/dishes/masala-dosa.webp");
});
