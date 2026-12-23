import { issueToken, publicProfile, SESSION_TTL_MS, signUp } from "@/server/auth";
import { readBody, respond, setSession } from "@/server/http";
import { signupSchema } from "@/server/validation";

export const POST = (request: Request) => respond(async (db) => {
  const user = await signUp(db, await readBody(request, signupSchema));
  await setSession(await issueToken(db, user.id, SESSION_TTL_MS));
  return { user: publicProfile(user) };
}, 201);
