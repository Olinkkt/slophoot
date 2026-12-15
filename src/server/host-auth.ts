import { createHash, createHmac, timingSafeEqual } from "node:crypto";

export const HOST_COOKIE = "slophoot_host";
const MAX_AGE_SECONDS = 12 * 60 * 60;

export function hostPassword(): string {
  return process.env.HOST_PASSWORD ?? "";
}

/** The cookie value for a password. Changing the password signs everyone out. */
function sessionToken(password: string): string {
  return createHmac("sha256", password).update("slophoot-host-session").digest("hex");
}

/** True when no password is set, or the Cookie header carries a session for it. */
export function isHostAllowed(cookieHeader: string | null | undefined, password = hostPassword()): boolean {
  if (!password) {
    return true;
  }

  const expected = createHash("sha256").update(sessionToken(password)).digest();
  return (cookieHeader ?? "").split(";").some((part) => {
    const [name, value] = part.trim().split("=");
    return name === HOST_COOKIE && timingSafeEqual(createHash("sha256").update(value ?? "").digest(), expected);
  });
}

export function sessionCookie(password: string, secure: boolean): string {
  const flags = `Path=/; HttpOnly; SameSite=Strict; Max-Age=${MAX_AGE_SECONDS}`;
  return `${HOST_COOKIE}=${sessionToken(password)}; ${flags}${secure ? "; Secure" : ""}`;
}
