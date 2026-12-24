import type { z } from "zod";
import type { cartOutput, menuOutput, orderOutput, placeOutput, previewOutput, searchOutput } from "../mcp/outputs";

type Dish = z.infer<typeof menuOutput>["dishes"][number] | z.infer<typeof searchOutput>["restaurants"][number]["matching_dishes"][number];

const dish = (d: Dish) =>
  `${d.id} ${d.name}: ₹${d.price}, ${d.veg_type}${d.jain_friendly ? ", Jain" : ""}, spice ${d.spice_level}/5, ${d.eta_minutes} min, rated ${d.rating}, allergens: ${
    d.allergens === null ? "unknown" : d.allergens.join(", ") || "none listed"}`;
const lines = (items: z.infer<typeof cartOutput>["items"]) => items.map((i) => `${i.quantity} x ${i.name} (${i.dish_id}) ₹${i.line_total}`).join("; ");
const order = (o: z.infer<typeof orderOutput>) =>
  `Order ${o.order_id} from ${o.restaurant.name}: ${lines(o.items)}. Total ₹${o.total}. Status ${o.status}. ${o.can_cancel ? "Can" : "Can't"} be cancelled.`;

/**
 * Short versions of tool results for the model. The website still gets the full results.
 * Full JSON used over 11,000 tokens for one order, which made replies slow and costly.
 */
const SUMMARIES: Record<string, (output: never) => string> = {
  search_restaurants: (o: z.infer<typeof searchOutput>) => [
    `${o.total_restaurants} restaurants in ${o.city} match.${o.hidden_unsafe_dishes ? ` ${o.hidden_unsafe_dishes} matching dishes are hidden because they break the customer's diet or allergies.` : ""}`,
    ...(o.closed_restaurants.length > 0 ? [`CLOSED and can't take orders: ${o.closed_restaurants.join(", ")}.`] : []),
    ...o.restaurants.map((r) => [
      `${r.id} ${r.name} (${r.cuisine}, rated ${r.rating}${r.is_open ? "" : ", CLOSED"}), ${r.matching_dish_count} matching dishes:`,
      ...r.matching_dishes.slice(0, 3).map((d) => `  ${dish(d)}`),
    ].join("\n")),
  ].join("\n"),
  get_menu: (o: z.infer<typeof menuOutput>) => [
    `${o.restaurant.name} (${o.restaurant.cuisine}${o.restaurant.is_open ? "" : ", CLOSED"}${o.restaurant.delivers_to_user ? "" : ", doesn't deliver to the customer"})`,
    ...o.dishes.filter((d) => d.can_order).map((d) => `  ${dish(d)}`),
    `Can't be ordered: ${[...new Set(o.dishes.filter((d) => !d.can_order).map((d) => `${d.name.replace(/ \((Combo|Large|Regular|Special)\)$/, "")} (${d.blocked_reason})`))].join("; ") || "none"}`,
  ].join("\n"),
  add_to_cart: (o: z.infer<typeof cartOutput> & { bill?: unknown }) =>
    `${cart(o)}${o.over_budget ? ` Above their usual budget of ₹${o.budget}.` : ""}${o.bill ? " The customer can see this bill, and the app will ask them to confirm it." : ""}`,
  view_cart: cart,
  preview_order: (o: z.infer<typeof previewOutput>) =>
    `Bill shown to the customer. ${o.restaurant.name}: ${lines(o.items)}. Total ₹${o.total}, about ${o.eta_minutes} min to ${o.delivery_address}.${
      o.over_budget ? ` Above their usual budget of ₹${o.budget}.` : ""} The app will ask them to confirm it.`,
  place_order: (o: z.infer<typeof placeOutput>) => (o.placed && o.order ? `PLACED. ${order(o.order)}` : `NOT PLACED. ${o.reason}: ${o.message}`),
  track_order: order,
  cancel_order: order,
};

function cart(o: z.infer<typeof cartOutput>) {
  if (o.items.length === 0) return "The cart is empty.";
  const problems = o.problems.map((p) => ` Remove ${p.name}: ${p.reason}`).join("");
  return `Cart from ${o.restaurant?.name}: ${lines(o.items)}. Total ₹${o.total}, about ${o.eta_minutes} min.${problems}`;
}

export function summarise(tool: string, output: unknown): string {
  const { error } = output as { error?: { code: string; message: string } };
  if (error) return `${error.code}: ${error.message}`;
  const summary = SUMMARIES[tool];
  return summary ? summary(output as never) : JSON.stringify(output);
}
