import { toNextJsHandler } from "better-auth/next-js";

import { isGoogleOAuthConfigured } from "@/config/env";
import { auth } from "@/server/auth/auth";
import { RATE_LIMITS, consumeRateLimit } from "@/server/auth/rate-limit";
import { getRequestIdentity } from "@/server/auth/request-context";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const { GET: authGET, POST: authPOST } = toNextJsHandler(auth);

function finalizeAuthResponse(request: Request, response: Response): Response {
  const headers = new Headers(response.headers);
  if (!headers.has("Cache-Control")) {
    headers.set("Cache-Control", "no-store, max-age=0");
  }

  const subpath = getAuthSubpath(request);
  const location = headers.get("location");
  if (
    subpath.startsWith("/callback/") &&
    response.status >= 300 &&
    response.status < 400 &&
    location
  ) {
    try {
      const target = new URL(location, request.url);
      if (
        target.pathname === "/login" &&
        target.searchParams.get("error") === "onboarding_required"
      ) {
        headers.set("Location", "/onboarding");
      }
    } catch {
      // Preserve Better Auth's redirect target if URL parsing fails.
    }
  }

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function getAuthSubpath(request: Request): string {
  const pathname = new URL(request.url).pathname;
  return pathname.replace(/^\/api\/auth/, "") || "/";
}

async function applyAuthRouteGuards(request: Request): Promise<Response | null> {
  const subpath = getAuthSubpath(request);
  const isOAuthRoute = subpath === "/sign-in/social" || subpath.startsWith("/callback/");
  const isEmailSignIn = subpath === "/sign-in/email";

  if (isOAuthRoute && !isGoogleOAuthConfigured()) {
    if (request.method === "GET") {
      const loginUrl = new URL("/login?error=google_not_configured", request.url);
      return Response.redirect(loginUrl, 302);
    }

    return Response.json(
      {
        code: "GOOGLE_NOT_CONFIGURED",
        message: "Google sign-in is not configured in this environment yet.",
      },
      {
        status: 503,
        headers: { "Cache-Control": "no-store, max-age=0" },
      },
    );
  }

  if (isOAuthRoute || isEmailSignIn) {
    const identity = await getRequestIdentity();
    const policy = isOAuthRoute ? RATE_LIMITS.oauthIp : RATE_LIMITS.loginIp;
    const rateLimit = await consumeRateLimit(policy, identity.ip);

    if (!rateLimit.allowed) {
      if (request.method === "GET" && isOAuthRoute) {
        const loginUrl = new URL("/login?error=rate_limited", request.url);
        return Response.redirect(loginUrl, 302);
      }

      return Response.json(
        {
          code: "RATE_LIMITED",
          message: "Too many authentication attempts. Please wait a few minutes and try again.",
        },
        {
          status: 429,
          headers: {
            "Cache-Control": "no-store, max-age=0",
            "Retry-After": String(rateLimit.retryAfterSeconds),
          },
        },
      );
    }
  }

  return null;
}

export async function GET(request: Request): Promise<Response> {
  const blocked = await applyAuthRouteGuards(request);
  if (blocked) {
    return blocked;
  }

  return finalizeAuthResponse(request, await authGET(request));
}

export async function POST(request: Request): Promise<Response> {
  const blocked = await applyAuthRouteGuards(request);
  if (blocked) {
    return blocked;
  }

  return finalizeAuthResponse(request, await authPOST(request));
}
