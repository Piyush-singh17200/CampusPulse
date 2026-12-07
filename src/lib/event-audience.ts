export type EventAudience =
  "ALL_STUDENTS" | "STUDENTS_ONLY" | "ADMINS_STAFF_TEACHERS" | "ALL_CAMPUS";

export const EVENT_AUDIENCE_OPTIONS: Array<{
  value: EventAudience;
  label: string;
  shortLabel: string;
}> = [
  {
    value: "ALL_STUDENTS",
    label: "All students",
    shortLabel: "All Students",
  },
  {
    value: "STUDENTS_ONLY",
    label: "Students only (specific/registered)",
    shortLabel: "Students Only",
  },
  {
    value: "ADMINS_STAFF_TEACHERS",
    label: "Admins, staff & teachers",
    shortLabel: "Admins & Teachers",
  },
  {
    value: "ALL_CAMPUS",
    label: "All campus (students, teachers & admins)",
    shortLabel: "All Campus",
  },
];

const AUDIENCE_PREFIX = "[Audience:";
const AUDIENCE_REGEX =
  /^\[Audience:(ALL_STUDENTS|STUDENTS_ONLY|ADMINS_STAFF_TEACHERS|ALL_CAMPUS)\]\s*/;

export function normalizeEventAudience(value: string | null | undefined): EventAudience {
  if (
    value === "STUDENTS_ONLY" ||
    value === "ADMINS_STAFF_TEACHERS" ||
    value === "ALL_CAMPUS" ||
    value === "ALL_STUDENTS"
  ) {
    return value;
  }
  return "ALL_STUDENTS";
}

export function eventAudienceLabel(audience: EventAudience): string {
  return (
    EVENT_AUDIENCE_OPTIONS.find((item) => item.value === audience)?.shortLabel ?? "All Students"
  );
}

/**
 * Extracts target audience metadata stored cleanly at the start of an event
 * summary without requiring a breaking production database migration.
 */
export function decodeEventAudience(summary: string | null | undefined): {
  audience: EventAudience;
  cleanSummary: string;
} {
  const raw = summary ?? "";
  const match = raw.match(AUDIENCE_REGEX);
  if (!match) {
    return {
      audience: "ALL_STUDENTS",
      cleanSummary: raw,
    };
  }
  return {
    audience: normalizeEventAudience(match[1]),
    cleanSummary: raw.slice(match[0].length),
  };
}

export function encodeEventAudienceSummary(
  summary: string | null | undefined,
  audienceValue: string | null | undefined,
): string | null {
  const audience = normalizeEventAudience(audienceValue);
  const { cleanSummary } = decodeEventAudience(summary);
  const trimmed = cleanSummary.trim();
  const tag = `${AUDIENCE_PREFIX}${audience}]`;
  const combined = trimmed ? `${tag} ${trimmed}` : tag;
  return combined.slice(0, 500);
}
