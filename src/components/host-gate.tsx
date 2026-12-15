"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { GoldButton, Logo, Stage } from "@/components/stage";

/**
 * Asks for the host password before showing a host page. The children mount only
 * after sign-in, so their socket connects with the session cookie. The server
 * checks that cookie itself; this component is only the form.
 */
export function HostGate({ children }: { children: ReactNode }) {
  const [allowed, setAllowed] = useState<boolean | null>(null);
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/host/login", { signal: controller.signal })
      .then((response) => response.json())
      .then((body: { allowed?: boolean }) => {
        setAllowed(body.allowed === true);
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setAllowed(false);
        }
      });
    return () => {
      controller.abort();
    };
  }, []);

  if (allowed) {
    return children;
  }

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSending(true);
    setError(null);
    try {
      const response = await fetch("/api/host/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      });
      if (response.ok) {
        setAllowed(true);
        return;
      }
      const body = (await response.json()) as { error?: string };
      setError(body.error ?? "Couldn’t sign in.");
    } catch {
      setError("Couldn’t sign in.");
    }
    setSending(false);
  }

  return (
    <Stage variant="join">
      <main className="relative z-1 mx-auto flex min-h-dvh w-full flex-col items-center justify-center px-4 py-8 text-center">
        <Logo className="sh-logo-join" priority />
        <h1 className="sr-only">Host sign in</h1>
        {allowed === null ? (
          <p role="status" className="sh-status">
            Loading…
          </p>
        ) : (
          <form onSubmit={signIn} className="sh-card sh-card-nick">
            <label htmlFor="host-password" className="sr-only">
              Host password
            </label>
            <input
              id="host-password"
              type="password"
              value={password}
              onChange={(event) => {
                setPassword(event.target.value);
              }}
              placeholder="Host password"
              autoComplete="current-password"
              enterKeyHint="go"
              maxLength={200}
              autoFocus
              aria-invalid={error ? true : undefined}
              className="sh-field"
            />
            {error ? (
              <p role="alert" className="sh-error">
                {error}
              </p>
            ) : null}
            <GoldButton type="submit" className="sh-gold-join" disabled={sending || !password}>
              Sign in
            </GoldButton>
          </form>
        )}
        <Link href="/" className="sh-quiet-link">
          Join a game
        </Link>
      </main>
    </Stage>
  );
}
