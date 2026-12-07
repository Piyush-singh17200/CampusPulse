import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const ATTENDANCE_QR_PREFIX = "campuspulse-attendance:v1:";
export const EVENT_CHECKIN_QR_PREFIX = "campuspulse-event-checkin:v1:";
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type AttendanceToken = {
  token: string;
  payload: string;
  tokenHash: string;
};

export function attendanceTokenHash(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

export function attendanceQrPayload(token: string): string {
  return `${ATTENDANCE_QR_PREFIX}${token}`;
}

/**
 * Accepts either the complete QR payload or the bare token. The scanner and
 * manual entry field both use this parser so the server remains authoritative.
 */
export function parseAttendanceToken(value: string): string | null {
  const trimmed = value.trim();
  const token = trimmed.startsWith(ATTENDANCE_QR_PREFIX)
    ? trimmed.slice(ATTENDANCE_QR_PREFIX.length)
    : trimmed;

  return TOKEN_PATTERN.test(token) ? token : null;
}

export function createAttendanceToken(): AttendanceToken {
  const token = randomBytes(32).toString("base64url");

  return {
    token,
    payload: attendanceQrPayload(token),
    tokenHash: attendanceTokenHash(token),
  };
}

export type EventCheckInTokenClaims = {
  collegeId: string;
  eventId: string;
  expiresAtMs: number;
};

/**
 * Generates an HMAC-SHA256 signed event check-in QR payload issued by College
 * Administration for students to scan with their own camera.
 */
export function createEventCheckInPayload(
  claims: EventCheckInTokenClaims,
  secret: string,
): { payload: string; expiresAt: Date } {
  const body = `${claims.collegeId}.${claims.eventId}.${claims.expiresAtMs}`;
  const sig = createHmac("sha256", secret).update(body, "utf8").digest("base64url");
  return {
    payload: `${EVENT_CHECKIN_QR_PREFIX}${body}.${sig}`,
    expiresAt: new Date(claims.expiresAtMs),
  };
}

/**
 * Verifies a College Admin event check-in QR payload (or bare body.sig) and
 * ensures it has not expired.
 */
export function verifyEventCheckInPayload(
  rawValue: string,
  secret: string,
): EventCheckInTokenClaims | null {
  const trimmed = rawValue.trim();
  const stripped = trimmed.startsWith(EVENT_CHECKIN_QR_PREFIX)
    ? trimmed.slice(EVENT_CHECKIN_QR_PREFIX.length)
    : trimmed;

  const parts = stripped.split(".");
  if (parts.length !== 4) {
    return null;
  }

  const [collegeId, eventId, expiresAtRaw, sig] = parts;
  if (!UUID_PATTERN.test(collegeId) || !UUID_PATTERN.test(eventId)) {
    return null;
  }

  const expiresAtMs = Number.parseInt(expiresAtRaw, 10);
  if (!Number.isFinite(expiresAtMs) || Date.now() > expiresAtMs) {
    return null;
  }

  const body = `${collegeId}.${eventId}.${expiresAtMs}`;
  const expectedSig = createHmac("sha256", secret).update(body, "utf8").digest("base64url");
  const sigBuf = Buffer.from(sig, "utf8");
  const expectedBuf = Buffer.from(expectedSig, "utf8");
  if (sigBuf.length !== expectedBuf.length || !timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }

  return { collegeId, eventId, expiresAtMs };
}
