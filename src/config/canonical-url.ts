export type CanonicalOriginEnv = {
  VERCEL_ENV?: string | undefined;
  VERCEL_PROJECT_PRODUCTION_URL?: string | undefined;
  [key: string]: string | undefined;
};

const OAUTH_GOOGLE_CALLBACK_PATH = "/api/auth/callback/google";

function normalizeHostname(rawHostOrUrl: string): string | null {
  const trimmed = rawHostOrUrl.trim();
  if (!trimmed) {
    return null;
  }

  try {
    const candidate = trimmed.includes("://") ? trimmed : `https://${trimmed}`;
    const parsed = new URL(candidate);
    if (!parsed.hostname || parsed.username || parsed.password) {
      return null;
    }
    return parsed.host;
  } catch {
    return null;
  }
}

/**
 * Normalizes an application/auth URL to its canonical origin (no trailing slash
 * or accidental path). On Vercel production deployments, if the configured URL
 * points to a stale `.vercel.app` hostname, resolves to Vercel's authoritative
 * `VERCEL_PROJECT_PRODUCTION_URL` while leaving custom domains untouched.
 */
export function resolveCanonicalOrigin(
  configuredUrl: string,
  runtimeEnv: CanonicalOriginEnv = process.env,
): string {
  const parsed = new URL(configuredUrl);

  if (runtimeEnv.VERCEL_ENV === "production" && runtimeEnv.VERCEL_PROJECT_PRODUCTION_URL) {
    const vercelProductionHost = normalizeHostname(runtimeEnv.VERCEL_PROJECT_PRODUCTION_URL);
    if (
      vercelProductionHost &&
      parsed.hostname.endsWith(".vercel.app") &&
      parsed.host !== vercelProductionHost
    ) {
      return `https://${vercelProductionHost}`;
    }
  }

  return parsed.origin;
}

/**
 * Builds the exact Google OAuth Authorized Redirect URI registered for the app.
 */
export function buildGoogleCallbackUrl(baseOriginOrUrl: string): string {
  return `${new URL(baseOriginOrUrl).origin}${OAUTH_GOOGLE_CALLBACK_PATH}`;
}
