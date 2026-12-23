import { publicProfile, updateProfile } from "@/server/auth";
import { readBody, requireUser, respond } from "@/server/http";
import { profilePatchSchema } from "@/server/validation";

export const GET = (request: Request) => respond(async (db) => ({ user: publicProfile(await requireUser(db, request)) }));

export const PATCH = (request: Request) => respond(async (db) => {
  const user = await requireUser(db, request);
  return { user: publicProfile(await updateProfile(db, user, await readBody(request, profilePatchSchema))) };
});
