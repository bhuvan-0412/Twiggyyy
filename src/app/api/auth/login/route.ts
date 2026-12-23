import { issueToken, logIn, publicProfile, SESSION_TTL_MS } from "@/server/auth";
import { readBody, respond, setSession } from "@/server/http";
import { loginSchema } from "@/server/validation";

export const POST = (request: Request) => respond(async (db) => {
  const user = await logIn(db, await readBody(request, loginSchema));
  await setSession(await issueToken(db, user.id, SESSION_TTL_MS));
  return { user: publicProfile(user) };
});
