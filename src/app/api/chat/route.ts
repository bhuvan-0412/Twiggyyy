import { createUIMessageStreamResponse } from "ai";
import { z } from "zod";
import { clearChat, loadChat, runTurn } from "@/server/agent/genie";
import { genieModelWithBackups } from "@/server/agent/model";
import { callerIp, useLimit } from "@/server/rate-limit";
import { currentToken, readBody, requireUser, respond } from "@/server/http";

export const maxDuration = 60;

const messageSchema = z.object({ text: z.string().trim().min(1).max(1000) });

export const GET = (request: Request) => respond(async (db) => ({
  messages: await loadChat(db, (await requireUser(db, request)).id),
}));

export const POST = (request: Request) => respond(async (db) => {
  const user = await requireUser(db, request);
  const { text } = await readBody(request, messageSchema);
  await useLimit(db, "chatPerMinute", user.id);
  // By address as well, so that making new accounts doesn't give anyone more AI use.
  await useLimit(db, "chatPerDay", callerIp(request));
  const { stream } = await runTurn({ db, user, token: (await currentToken(request))!, text, model: genieModelWithBackups() });
  return createUIMessageStreamResponse({
    stream,
    // Finish and save the reply even if the user closes the page halfway through.
    consumeSseStream: async ({ stream: copy }) => { for await (const _ of copy); },
  });
});

export const DELETE = (request: Request) => respond(async (db) => {
  await clearChat(db, (await requireUser(db, request)).id);
  return { ok: true };
});
