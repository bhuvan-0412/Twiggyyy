import type { viewCart } from "@/server/cart";
import type { trackOrder } from "@/server/orders";

export type Cart = Awaited<ReturnType<typeof viewCart>>;
export type Order = Awaited<ReturnType<typeof trackOrder>>;

export const rupees = (amount: number) => `₹${amount.toLocaleString("en-IN")}`;

/** Calls our API and throws an Error with the server's own message when it fails. */
export async function api<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      method, headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new Error("You seem to be offline. Check your connection and try again.");
  }
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.error?.message ?? "Something went wrong. Please try again.");
  return data as T;
}
