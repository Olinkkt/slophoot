import { connection } from "next/server";
import { createCodeGuard } from "@/server/ai-quiz";
import { hostPassword, isHostAllowed, sessionCookie } from "@/server/host-auth";

const NO_STORE = { "Cache-Control": "no-store" } as const;
const checkPassword = createCodeGuard();

function failure(message: string, status: number): Response {
  return Response.json({ error: message }, { status, headers: NO_STORE });
}

/** Tells the host pages whether this browser still needs to sign in. */
export async function GET(request: Request): Promise<Response> {
  await connection();

  return Response.json({ allowed: isHostAllowed(request.headers.get("cookie")) }, { headers: NO_STORE });
}

export async function POST(request: Request): Promise<Response> {
  await connection();

  // A JSON content type keeps other sites from posting here without a CORS preflight.
  if (!(request.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) {
    return failure("Enter the password.", 415);
  }

  const expected = hostPassword();
  if (!expected) {
    return Response.json({ allowed: true }, { headers: NO_STORE });
  }

  const body: unknown = await request.json().catch(() => null);
  const given = (body as { password?: unknown } | null)?.password;
  if (typeof given !== "string" || given.length === 0 || given.length > 200) {
    return failure("Enter the password.", 400);
  }

  const result = checkPassword(given, expected);
  if (result === "locked") {
    return failure("Too many wrong passwords. Try again in 10 minutes.", 429);
  }
  if (result !== "ok") {
    return failure("Wrong password.", 403);
  }

  const secure = request.headers.get("x-forwarded-proto") === "https";
  return Response.json(
    { allowed: true },
    { headers: { ...NO_STORE, "Set-Cookie": sessionCookie(expected, secure) } },
  );
}
