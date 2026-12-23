import { getMenu } from "@/server/catalog";
import { requireUser, respond } from "@/server/http";

export const GET = (request: Request, { params }: { params: Promise<{ id: string }> }) => respond(async (db) =>
  getMenu(db, await requireUser(db, request), (await params).id));
