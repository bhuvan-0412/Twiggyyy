import { issueToken, SESSION_TTL_MS } from "@/server/auth";
import { requireUser, respond } from "@/server/http";

/** Gives a logged-in user a token for connecting Claude, Cursor or another MCP client. */
export const POST = (request: Request) => respond(async (db) => {
  const user = await requireUser(db, request);
  return { token: await issueToken(db, user.id, SESSION_TTL_MS) };
}, 201);
