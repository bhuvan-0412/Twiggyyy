import { searchRestaurants } from "@/server/catalog";
import { parse, requireUser, respond, searchParams } from "@/server/http";
import { searchSchema } from "@/server/validation";

export const GET = (request: Request) => respond(async (db) => {
  const user = await requireUser(db, request);
  return searchRestaurants(db, user, parse(searchSchema, searchParams(request.url)));
});
