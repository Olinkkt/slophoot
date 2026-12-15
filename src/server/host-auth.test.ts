import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isHostAllowed, sessionCookie } from "./host-auth";

describe("host password", () => {
  const cookie = sessionCookie("secret", false).split(";", 1)[0] as string;

  it("allows everyone when no password is set", () => {
    assert.equal(isHostAllowed(undefined, ""), true);
  });

  it("accepts only a session for the current password", () => {
    assert.equal(isHostAllowed(`other=1; ${cookie}`, "secret"), true);
    assert.equal(isHostAllowed(cookie, "changed"), false);
    assert.equal(isHostAllowed("slophoot_host=secret", "secret"), false);
    assert.equal(isHostAllowed(null, "secret"), false);
  });

  it("marks the cookie Secure behind HTTPS", () => {
    assert.match(sessionCookie("secret", true), /HttpOnly; SameSite=Strict.*; Secure$/);
  });
});
