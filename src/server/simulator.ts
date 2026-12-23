export const STATUSES = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"] as const;
export type OrderStatus = (typeof STATUSES)[number] | "CANCELLED";

/** Real seconds. Fixed, so users always have a full minute to cancel. */
const ACCEPT_AFTER = 15;
const PREPARE_AFTER = 60;

type Order = { placedAt: Date; cancelledAt: Date | null; prepMinutes: number; travelMinutes: number };

function simSpeed() {
  const speed = Number(process.env.ORDER_SIM_SPEED);
  return speed > 0 ? speed : 20;
}

/**
 * Works out an order's progress from the clock alone. There is no background job to run or lose,
 * so it behaves the same on serverless hosting and after a restart.
 */
export function simulate(order: Order, now = new Date(), speed = simSpeed()) {
  const seconds = (minutes: number) => (minutes * 60) / speed;
  const out = PREPARE_AFTER + seconds(order.prepMinutes);
  const startsAt = [0, ACCEPT_AFTER, PREPARE_AFTER, out, out + seconds(order.travelMinutes)];
  const end = order.cancelledAt ?? now;

  const history: { status: OrderStatus; at: string }[] = STATUSES
    .map((status, i) => ({ status, time: order.placedAt.getTime() + startsAt[i]! * 1000 }))
    .filter((step, i) => i === 0 || step.time <= end.getTime())
    .map((step) => ({ status: step.status, at: new Date(step.time).toISOString() }));
  if (order.cancelledAt) history.push({ status: "CANCELLED", at: order.cancelledAt.toISOString() });

  const status = history.at(-1)!.status;
  return {
    status, history,
    can_cancel: status === "PLACED" || status === "ACCEPTED",
    simulated_delivery_at: order.cancelledAt ? null
      : new Date(order.placedAt.getTime() + startsAt[4]! * 1000).toISOString(),
  };
}
