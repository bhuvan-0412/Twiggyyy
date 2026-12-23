import { requireUser, respond } from "@/server/http";
import { cancelOrder } from "@/server/orders";

export const POST = (request: Request, { params }: { params: Promise<{ id: string }> }) => respond(async (db) =>
  cancelOrder(db, (await requireUser(db, request)).id, (await params).id));
