"use client";

import { useState } from "react";

import { authClient } from "@/lib/auth-client";

export function LinkGoogleButton() {
  const [pending, setPending] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  async function handleLinkGoogle() {
    setErrorMessage(null);
    setPending(true);

    try {
      const response = await authClient.linkSocial({
        provider: "google",
        callbackURL: "/account",
        errorCallbackURL: "/account?error=link_failed",
      });

      if (response?.error) {
        setErrorMessage(
          response.error.message || "Could not start Google account linking. Please try again.",
        );
        setPending(false);
        return;
      }

      if (response?.data?.url) {
        window.location.assign(response.data.url);
      }
    } catch {
      setErrorMessage("Could not connect to Google to link your account. Please try again.");
      setPending(false);
    }
  }

  return (
    <div className="space-y-2">
      {errorMessage ? (
        <div
          role="alert"
          className="rounded-md border border-signal/35 bg-signal-soft/75 px-3 py-2 text-xs text-ink"
        >
          {errorMessage}
        </div>
      ) : null}

      <button
        type="button"
        onClick={handleLinkGoogle}
        disabled={pending}
        className="inline-flex h-9 cursor-pointer items-center justify-center gap-2 rounded-md border border-line-strong bg-paper px-3.5 text-xs font-semibold text-ink transition-colors hover:border-ink/40 hover:bg-paper-dim focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-forest disabled:cursor-not-allowed disabled:opacity-55"
      >
        {pending ? "Connecting to Google…" : "Link Google account"}
      </button>
    </div>
  );
}
