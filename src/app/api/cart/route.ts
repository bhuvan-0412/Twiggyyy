import { addToCart, viewCart } from "@/server/cart";
import { readBody, requireUser, respond } from "@/server/http";
import { addToCartSchema } from "@/server/validation";

export const GET = (request: Request) => respond(async (db) => viewCart(db, await requireUser(db, request)));

export const POST = (request: Request) => respond(async (db) => {
  const user = await requireUser(db, request);
  return addToCart(db, user, await readBody(request, addToCartSchema));
});
