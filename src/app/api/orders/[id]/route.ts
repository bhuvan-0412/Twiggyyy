import { requireUser, respond } from "@/server/http";
import { trackOrder } from "@/server/orders";

export const GET = (request: Request, { params }: { params: Promise<{ id: string }> }) => respond(async (db) =>
  trackOrder(db, (await requireUser(db, request)).id, (await params).id));
