"use client";

import { useState } from "react";

import { authClient } from "@/lib/auth-client";

export function GoogleAuthButton({
  configured,
  callbackURL = "/auth/redirect",
  buttonLabel = "Continue with Google",
}: {
  configured: boolean;
  callbackURL?: string;
  buttonLabel?: string;
}) {
  const [pending, setPending] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  async function handleGoogleSignIn() {
    setErrorMessage(null);

    if (!configured) {
      setErrorMessage(
        "Google sign-in is not configured in this environment yet. Use email and password below.",
      );
      return;
    }

    setPending(true);

    try {
      const response = await authClient.signIn.social({
        provider: "google",
        callbackURL,
        newUserCallbackURL: callbackURL,
        errorCallbackURL: "/login",
      });

      if (response?.error) {
        setErrorMessage(
          response.error.message || "Could not start Google sign-in. Please try again.",
        );
        setPending(false);
        return;
      }

      if (response?.data?.url) {
        window.location.assign(response.data.url);
      }
    } catch {
      setErrorMessage("Could not connect to Google sign-in. Please try again.");
      setPending(false);
    }
  }

  return (
    <div className="space-y-3">
      {errorMessage ? (
        <div
          role="alert"
          className="rounded-md border border-signal/35 bg-signal-soft/75 px-3.5 py-3 text-[13px] leading-5 text-ink"
        >
          {errorMessage}
        </div>
      ) : null}

      <button
        type="button"
        onClick={handleGoogleSignIn}
        disabled={pending}
        className="inline-flex h-11 w-full cursor-pointer items-center justify-center gap-2.5 rounded-md border border-line-strong bg-paper px-5 text-[13px] font-semibold tracking-[0.01em] text-ink transition-colors duration-200 hover:border-ink/40 hover:bg-paper-dim focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-forest disabled:cursor-not-allowed disabled:opacity-55"
      >
        <svg className="size-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
          <path
            fill="#4285F4"
            d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
          />
          <path
            fill="#34A853"
            d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
          />
          <path
            fill="#FBBC05"
            d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
          />
          <path
            fill="#EA4335"
            d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
          />
        </svg>
        <span>{pending ? "Connecting to Google…" : buttonLabel}</span>
      </button>
    </div>
  );
}

export function GoogleAuthSection({
  configured,
  dividerLabel,
  callbackURL,
  buttonLabel,
}: {
  configured: boolean;
  dividerLabel: string;
  callbackURL?: string;
  buttonLabel?: string;
}) {
  return (
    <>
      <GoogleAuthButton
        configured={configured}
        callbackURL={callbackURL}
        buttonLabel={buttonLabel}
      />

      <div className="relative flex items-center py-0.5" aria-hidden="true">
        <div className="h-px flex-1 bg-line" />
        <span className="px-3 text-[11px] font-medium uppercase tracking-[0.14em] text-muted">
          {dividerLabel}
        </span>
        <div className="h-px flex-1 bg-line" />
      </div>
    </>
  );
}
