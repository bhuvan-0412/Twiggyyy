import { requireUser, respond } from "@/server/http";
import { trackOrder } from "@/server/orders";

export const maxDuration = 60;
const CHECK_EVERY_MS = 2000;
/** Closes before hosting limits do. The browser reconnects by itself. */
const CLOSE_AFTER_MS = 50_000;

/** Pushes an order's status to the chat each time it changes. */
export const GET = (request: Request, { params }: { params: Promise<{ id: string }> }) => respond(async (db) => {
  const user = await requireUser(db, request);
  const { id } = await params;
  let order = await trackOrder(db, user.id, id);
  const encoder = new TextEncoder();
  const ended = () => order.status === "DELIVERED" || order.status === "CANCELLED";

  const stream = new ReadableStream({
    async start(controller) {
      const send = () => controller.enqueue(encoder.encode(`data: ${JSON.stringify(order)}\n\n`));
      try {
        send();
        const stopAt = Date.now() + CLOSE_AFTER_MS;
        while (!ended() && Date.now() < stopAt && !request.signal.aborted) {
          await new Promise((resolve) => setTimeout(resolve, CHECK_EVERY_MS));
          const previous = order.status;
          order = await trackOrder(db, user.id, id);
          if (order.status !== previous) send();
        }
        controller.close();
      } catch { /* The browser went away. */ }
    },
  });
  return new Response(stream, { headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-store" } });
});
