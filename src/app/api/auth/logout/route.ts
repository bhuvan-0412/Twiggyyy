import { revokeToken } from "@/server/auth";
import { clearSession, currentToken, respond } from "@/server/http";

export const POST = (request: Request) => respond(async (db) => {
  const token = await currentToken(request);
  if (token) await revokeToken(db, token);
  await clearSession();
  return { ok: true };
});
