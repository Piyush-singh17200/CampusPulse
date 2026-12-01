import { PrismaPg } from "@prisma/adapter-pg";

import { PrismaClient } from "@/generated/prisma/client";
import type { DatabaseConfig } from "@/server/db/config";

/**
 * Normalizes connection string SSL parameters for pg / @prisma/adapter-pg.
 * pg v8 / pg-connection-string treats 'require', 'prefer', and 'verify-ca' as aliases
 * for 'verify-full' and emits a security warning when sslmode=require is used without
 * explicit 'verify-full' or 'uselibpqcompat=true'.
 *
 * Upgrading 'require', 'prefer', or 'verify-ca' to 'verify-full' preserves the exact
 * full TLS verification behavior while resolving the deprecation warning.
 */
export function normalizeDatabaseUrlForPg(rawUrl: string): string {
  try {
    const url = new URL(rawUrl);
    const sslmode = url.searchParams.get("sslmode");

    if (sslmode === "require" || sslmode === "prefer" || sslmode === "verify-ca") {
      url.searchParams.set("sslmode", "verify-full");
      return url.toString();
    }

    return rawUrl;
  } catch {
    return rawUrl;
  }
}

/**
 * Pure client factory. Keeping this separate from the `server-only` singleton
 * lets the seed script and database tests create short-lived clients without
 * importing React/Next server-only guards.
 */
export function createDatabaseClient(config: DatabaseConfig) {
  const connectionString = normalizeDatabaseUrlForPg(config.url);

  const adapter = new PrismaPg({
    connectionString,
    max: config.poolMax,
    connectionTimeoutMillis: config.connectionTimeoutMs,
    idleTimeoutMillis: config.idleTimeoutMs,
    application_name: config.applicationName,
    // Prisma's pg adapter normalizes timestamptz values by replacing the
    // numeric offset with +00:00. Force every session to UTC so that
    // replacement preserves the actual instant even when the database server's
    // default timezone is not UTC (for example, Asia/Calcutta).
    options: "-c timezone=UTC",
    keepAlive: true,
    keepAliveInitialDelayMillis: 10_000,
    ...(config.ssl ? { ssl: { rejectUnauthorized: true } } : {}),
  });

  return new PrismaClient({
    adapter,
    log: config.logQueries ? ["query", "warn", "error"] : ["warn", "error"],
  });
}

export type DatabaseClient = ReturnType<typeof createDatabaseClient>;
