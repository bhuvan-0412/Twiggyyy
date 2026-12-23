import { readBody, requireUser, respond } from "@/server/http";
import { listOrders, placeOrder } from "@/server/orders";
import { placeOrderSchema } from "@/server/validation";

export const GET = (request: Request) => respond(async (db) => ({
  orders: await listOrders(db, (await requireUser(db, request)).id),
}));

export const POST = (request: Request) => respond(async (db) => {
  const user = await requireUser(db, request);
  return placeOrder(db, user.id, (await readBody(request, placeOrderSchema)).confirmation_id);
});
