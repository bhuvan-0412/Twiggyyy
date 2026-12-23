import { createMcpHandler } from "@modelcontextprotocol/server";
import { userForToken, type User } from "@/server/auth";
import { getDb } from "@/server/db";
import { bearerToken } from "@/server/http";
import { buildMcpServer } from "@/server/mcp/server";

/** Builds a fresh server for each request, tied to the user who owns the token. */
const mcp = createMcpHandler(async ({ authInfo }) => {
  const user = authInfo?.extra?.user as User | undefined;
  if (!user) throw new Error("MCP request reached the server without a user.");
  return buildMcpServer(await getDb(), user);
});

// Only bearer tokens count here, never the website's cookie, so another site can't borrow a login.
async function handle(request: Request): Promise<Response> {
  const token = bearerToken(request);
  let user: User | null;
  try {
    user = token ? await userForToken(await getDb(), token) : null;
  } catch (error) {
    console.error(error);
    return Response.json({ error: "server_error", error_description: "Something went wrong on our side." }, { status: 500 });
  }
  if (!token || !user) {
    return Response.json(
      { error: "invalid_token", error_description: "Send a valid token in the Authorization header: Bearer <token>." },
      { status: 401, headers: { "WWW-Authenticate": 'Bearer realm="twiggy", error="invalid_token"' } },
    );
  }
  return mcp.fetch(request, { authInfo: { token, clientId: user.id, scopes: [], extra: { user } } });
}

export { handle as GET, handle as POST, handle as DELETE };
