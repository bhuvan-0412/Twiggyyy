import { createEvalUser } from "@/server/auth";
import { callerIp, useLimit } from "@/server/rate-limit";
import { readBody, respond } from "@/server/http";
import { evalProfileSchema } from "@/server/validation";

/** Required by the brief: creates a fresh user with this profile and returns their MCP bearer token. */
export const POST = (request: Request) => respond(async (db) => {
  await useLimit(db, "evalToken", callerIp(request));
  const { token } = await createEvalUser(db, await readBody(request, evalProfileSchema));
  return { token };
});
