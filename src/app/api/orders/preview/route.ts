import { requireUser, respond } from "@/server/http";
import { previewOrder } from "@/server/orders";

export const POST = (request: Request) => respond(async (db) => previewOrder(db, (await requireUser(db, request)).id));
