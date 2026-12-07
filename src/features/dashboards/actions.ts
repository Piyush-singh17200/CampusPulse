"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { DomainError, InvalidInputError } from "@/server/errors";
import { assertSameOrigin } from "@/server/auth/csrf";
import { RATE_LIMITS, enforceRateLimit, type RateLimitPolicy } from "@/server/auth/rate-limit";
import { requireAuthenticatedUser } from "@/server/auth/session";
import { encodeEventAudienceSummary } from "@/lib/event-audience";
import { POSTER_MAX_BYTES, validatePosterImage } from "@/server/posters/image";
import {
  correctAttendance,
  issueAttendanceQr,
  issueCollegeEventCheckInQr,
  markAttendance,
  scanAttendance,
  studentScanEventCheckInQr,
} from "@/services/attendance";
import { moderateFeedback, submitFeedback, updateFeedback } from "@/services/feedback";
import { changeCollegeStatus, createCollege, updateCollegeSettings } from "@/services/colleges";
import {
  addClubMember,
  decideClub,
  manageClubMember,
  resubmitClubApplication,
  submitClubApplication,
  superAdminAssignClubAdmin,
  superAdminOverrideClubStatus,
  updateClubProfile,
} from "@/services/clubs";
import { reviewDuplicate } from "@/services/duplicate-events";
import { prepareClubAttachments, uploadClubAttachments } from "@/services/club-attachments";
import { createEventDraft, transitionEvent, updateEvent } from "@/services/events";
import {
  markAllNotificationsRead,
  markNotificationRead,
  updateNotificationPreferences,
} from "@/services/notifications";
import { applyPosterOcrReview, processPosterOcr } from "@/services/poster-ocr";
import {
  markAllPortalMessagesRead,
  markPortalMessageRead,
  replyToPortalMessage,
  sendPortalMessage,
} from "@/services/portal-messages";
import { removeEventPoster, uploadEventPoster } from "@/services/posters";
import { cancelRegistration, registerForEvent } from "@/services/registrations";
import { saveEvent, unsaveEvent } from "@/services/saved-events";
import {
  adminOverrideStudentRegistration,
  toggleStudentRegistrationPrivilege,
} from "@/services/student-controls";
import { updateStudentProfile } from "@/services/student-profile";
import { changeUserStatus } from "@/services/user-status";
import { changeUserRole } from "@/services/users";
import { sendPlatformDirectNotification } from "@/services/platform-oversight";
import type { DashboardActionState } from "@/features/dashboards/types";

function field(formData: FormData, key: string): string {
  const value = formData.get(key);
  return typeof value === "string" ? value : "";
}

function nullableField(formData: FormData, key: string): string | null {
  const value = field(formData, key).trim();
  return value ? value : null;
}

function numberOrNull(formData: FormData, key: string): number | null {
  const value = field(formData, key).trim();
  if (!value) {
    return null;
  }

  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function boolField(formData: FormData, key: string): boolean {
  return ["on", "true", "1"].includes(field(formData, key).toLowerCase());
}

function errorState(error: unknown): DashboardActionState {
  if (error instanceof DomainError) {
    return { status: "error", message: error.message };
  }

  console.error(`Dashboard action failed: ${error instanceof Error ? error.name : "unknown"}`);
  return { status: "error", message: "Something went wrong. Please try again." };
}

async function actor() {
  await assertSameOrigin();
  return requireAuthenticatedUser();
}

/**
 * Authenticates the caller and applies a PostgreSQL-backed per-user budget for
 * an expensive or abuse-prone operation. Enforcement lives at the action
 * boundary so the underlying services remain deterministic for direct tests.
 */
async function limitedActor(policy: RateLimitPolicy) {
  const user = await actor();
  await enforceRateLimit(policy, user.id);
  return user;
}

function success(message: string): DashboardActionState {
  return { status: "success", message };
}

export async function saveEventAction(
  _previous: DashboardActionState,
  formData: FormData,
): Promise<DashboardActionState> {
  try {
    const user = await limitedActor(RATE_LIMITS.registrationWriteUser);
    const eventId = field(formData, "eventId");
    await saveEvent(user, { eventId });
    revalidatePath("/student");
    revalidatePath("/student/discover");
    revalidatePath(`/student/events/${eventId}`);
    revalidatePath("/student/saved");
    return success("Event saved to your shortlist.");
  } catch (error) {
    return errorState(error);
  }
}

export async function unsaveEventAction(
  _previous: DashboardActionState,
  formData: FormData,
): Promise<DashboardActionState> {
  try {
    const user = await limitedActor(RATE_LIMITS.registrationWriteUser);
    const eventId = field(formData, "eventId");
    await unsaveEvent(user, { eventId });
    revalidatePath("/student");
    revalidatePath("/student/discover");
    revalidatePath(`/student/events/${eventId}`);
    revalidatePath("/student/saved");
    return success("Event removed from your shortlist.");
  } catch (error) {
    return errorState(error);
  }
}

export async function registerForEventAction(
  _previous: DashboardActionState,
  formData: FormData,
): Promise<DashboardActionState> {
  try {
    const user = await limitedActor(RATE_LIMITS.registrationWriteUser);
    const eventId = field(formData, "eventId");
    const result = await registerForEvent(user, { eventId });
    revalidatePath("/student");
    revalidatePath("/student/discover");
    revalidatePath(`/student/events/${eventId}`);
    revalidatePath("/student/registrations");
    revalidatePath("/student/calendar");

    if (result.waitlisted) {
      return success(
        "This event is full, so you joined the waitlist. You will be notified if a confirmed place opens.",
      );
    }

    const conflicts = result.scheduleConflicts ?? [];
    if (conflicts.length) {
      const first = conflicts[0];
      return success(
        `Your registration is confirmed. Schedule warning: this overlaps with "${first.title}"${
          conflicts.length > 1 ? ` and ${conflicts.length - 1} other event(s)` : ""
        }. Your place is still reserved.`,
      );
    }

    return success("Your registration is confirmed.");
  } catch (error) {
    return errorState(error);
  }
}

export async function cancelRegistrationAction(
  _previous: DashboardActionState,
  formData: FormData,
): Promise<DashboardActionState> {
  try {
    const user = await limitedActor(RATE_LIMITS.registrationWriteUser);
    const eventId = field(formData, "eventId");
    await cancelRegistration(user, { eventId });
    revalidatePath("/student");
    revalidatePath("/student/registrations");
    revalidatePath(`/student/events/${eventId}`);
    revalidatePath("/student/calendar");
    return success("Your registration was cancelled.");
  } catch (error) {
    return errorState(error);
  }
}

export async function markNotificationReadAction(
  _previous: DashboardActionState,
  formData: FormData,
): Promise<DashboardActionState> {
  try {
    const user = await actor();
    await markNotificationRead(user, { notificationId: field(formData, "notificationId") });
    revalidatePath("/student/notifications");
    revalidatePath("/student");
    return success("Notification marked as read.");
  } catch (error) {
    return errorState(error);
  }
}

export async function markAllNotificationsReadAction(
  _previous: DashboardActionState,
  _formData: FormData,
): Promise<DashboardActionState> {
  void _previous;
  void _formData;

  try {
    const user = await actor();
    await markAllNotificationsRead(user);
    revalidatePath("/student/notifications");
    revalidatePath("/student");
    return success("All notifications marked as read.");
  } catch (error) {
    return errorState(error);
  }
}

export async function updateStudentProfileAction(
  _previous: DashboardActionState,
  formData: FormData,
): Promise<DashboardActionState> {
  try {
    const user = await actor();
    await updateStudentProfile(user, {
      name: field(formData, "name"),
      rollNumber: nullableField(formData, "rollNumber"),
      department: nullableField(formData, "department"),
      graduationYear: numberOrNull(formData, "graduationYear"),
      bio: nullableField(formData, "bio"),
      interestIds: formData.getAll("interestIds").map(String).filter(Boolean),
    });
    revalidatePath("/student/profile");
    revalidatePath("/student");
    return success("Your profile was updated.");
  } catch (error) {
    return errorState(error);
  }
}

function parseLocalDateTimeWithOffset(value: string, tzOffsetMinutes: number | null): string {
  if (
    tzOffsetMinutes === null ||
    !Number.isInteger(tzOffsetMinutes) ||
    Math.abs(tzOffsetMinutes) > 840
  ) {
    return value;
  }

  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(value.trim());
  if (!match) {
    return value;
  }

  const [, year, month, day, hour, minute, second] = match;
  const utcMs =
    Date.UTC(
      Number(year),
      Number(month) - 1,
      Number(day),
      Number(hour),
      Number(minute),
      Number(second ?? "0"),
    ) +
    tzOffsetMinutes * 60_000;

  return new Date(utcMs).toISOString();
}

function eventInput(formData: FormData) {
  const tzOffsetMinutes = numberOrNull(formData, "tzOffsetMinutes");
  const startsAtRaw = field(formData, "startsAt");
  const endsAtRaw = field(formData, "endsAt");
  const regOpensRaw = nullableField(formData, "registrationOpensAt");
  const regDeadlineRaw = nullableField(formData, "registrationDeadline");

  return {
    title: field(formData, "title"),
    summary: encodeEventAudienceSummary(
      nullableField(formData, "summary"),
      nullableField(formData, "targetAudience"),
    ),
    description: nullableField(formData, "description"),
    startsAt: parseLocalDateTimeWithOffset(startsAtRaw, tzOffsetMinutes),
    endsAt: parseLocalDateTimeWithOffset(endsAtRaw, tzOffsetMinutes),
    registrationOpensAt: regOpensRaw
      ? parseLocalDateTimeWithOffset(regOpensRaw, tzOffsetMinutes)
      : null,
    registrationDeadline: regDeadlineRaw
      ? parseLocalDateTimeWithOffset(regDeadlineRaw, tzOffsetMinutes)
      : null,
    venueName: field(formData, "venueName"),
    venueAddress: nullableField(formData, "venueAddress"),
    isOnline: boolField(formData, "isOnline"),
    onlineUrl: nullableField(formData, "onlineUrl"),
    capacity: numberOrNull(formData, "capacity"),
    categoryIds: formData.getAll("categoryIds").map(String).filter(Boolean),
    interestIds: formData.getAll("interestIds").map(String).filter(Boolean),
  };
}

async function readPosterFile(
  formData: FormData,
): Promise<{ bytes: Uint8Array; altText: string | null } | null> {
  const value = formData.get("poster");

  if (!value || typeof value === "string" || value.size === 0) {
    return null;
  }

  if (value.size > POSTER_MAX_BYTES) {
    throw new InvalidInputError("Posters must be 4.2 MB or smaller.");
  }

  return {
    bytes: new Uint8Array(await value.arrayBuffer()),
    altText: nullableField(formData, "posterAltText"),
  };
}

export async function createEventAction(
  _previous: DashboardActionState,
  formData: FormData,
): Promise<DashboardActionState> {
  let created: { id: string; clubId: string } | null = null;
  let posterUploadFailed = false;

  try {
    const user = await limitedActor(RATE_LIMITS.eventWriteUser);
    const clubId = field(formData, "clubId");
    const submitForApproval = field(formData, "intent") !== "draft";
    const poster = await readPosterFile(formData);

    if (poster) {
      await enforceRateLimit(RATE_LIMITS.posterUploadUser, user.id);
      // Validate before creating the draft so an invalid file does not leave a
      // new event behind.
      validatePosterImage(poster.bytes);
    }

    created = await createEventDraft(user, { clubId, ...eventInput(formData) });

    if (poster) {
      try {
        await uploadEventPoster(user, { eventId: created.id, ...poster });
      } catch (error) {
        posterUploadFailed = true;
        console.error(
          `Poster upload after event creation failed: ${
            error instanceof Error ? error.name : "unknown"
          }`,
        );
      }
    }

    if (submitForApproval && !posterUploadFailed) {
      await transitionEvent(user, {
        eventId: created.id,
        to: "PENDING_APPROVAL",
      });
    }
  } catch (error) {
    return errorState(error);
  }

  if (!created) {
    return errorState(new Error("Event creation did not return an event."));
  }

  revalidatePath("/club");
  revalidatePath("/club/events");
  revalidatePath(`/club/events/${created.id}`);
  revalidatePath(`/club/events/${created.id}/edit`);
  revalidatePath("/college");
  revalidatePath("/college/approvals");
  revalidatePath("/college/events");

  if (posterUploadFailed) {
    redirect(`/club/events/${created.id}/edit?club=${created.clubId}&posterError=1`);
  }

  redirect(`/club/events/${created.id}?club=${created.clubId}`);
}

export async function uploadPosterAction(
  _previous: DashboardActionState,
  formData: FormData,
): Promise<DashboardActionState> {
  try {
    const user = await limitedActor(RATE_LIMITS.posterUploadUser);
    const eventId = field(formData, "eventId");
    const poster = await readPosterFile(formData);

    if (!poster) {
      return { status: "error", message: "Choose a poster image to upload." };
    }

    await uploadEventPoster(user, { eventId, ...poster });

    revalidatePath("/club");
    revalidatePath("/club/events");
    revalidatePath(`/club/events/${eventId}`);
    revalidatePath(`/club/events/${eventId}/edit`);
    revalidatePath("/college/events");
    revalidatePath(`/college/events/${eventId}`);
    revalidatePath("/college/approvals");
    revalidatePath("/student");
    revalidatePath("/student/discover");
    revalidatePath(`/student/events/${eventId}`);

    return success("Poster uploaded.");
  } catch (error) {
    return errorState(error);
  }
}

export async function removePosterAction(
  _previous: DashboardActionState,
  formData: FormData,
): Promise<DashboardActionState> {
  try {
    const user = await limitedActor(RATE_LIMITS.posterUploadUser);
    const eventId = field(formData, "eventId");
    const result = await removeEventPoster(user, { eventId });

    revalidatePath("/club");
    revalidatePath("/club/events");
    revalidatePath(`/club/events/${eventId}`);
    revalidatePath(`/club/events/${eventId}/edit`);
    revalidatePath("/college/events");
    revalidatePath(`/college/events/${eventId}`);
    revalidatePath("/college/approvals");
    revalidatePath("/student");
    revalidatePath("/student/discover");
    revalidatePath(`/student/events/${eventId}`);

    return success(result.removed ? "Poster removed." : "There is no poster to remove.");
  } catch (error) {
    return errorState(error);
  }
}

export async function updateEventAction(
  _previous: DashboardActionState,
  formData: FormData,
): Promise<DashboardActionState> {
  try {
    const user = await limitedActor(RATE_LIMITS.eventWriteUser);
    const eventId = field(formData, "eventId");
    await updateEvent(user, { eventId, ...eventInput(formData) });
    revalidatePath("/club");
    revalidatePath("/club/events");
    revalidatePath(`/club/events/${eventId}`);
    revalidatePath(`/club/events/${eventId}/edit`);
    revalidatePath("/college");
    revalidatePath("/college/events");
    revalidatePath(`/college/events/${eventId}`);
    revalidatePath("/college/approvals");
    revalidatePath("/student");
    revalidatePath("/student/discover");
    revalidatePath("/student/calendar");
    revalidatePath(`/student/events/${eventId}`);
    return success("Event details saved.");
  } catch (error) {
    return errorState(error);
  }
}

export async function runPosterOcrAction(
  _previous: DashboardActionState,
  formData: FormData,
): Promise<DashboardActionState> {
  try {
    const user = await limitedActor(RATE_LIMITS.posterOcrUser);
    const eventId = field(formData, "eventId");
    const result = await processPosterOcr(user, { posterId: field(formData, "posterId") });

    revalidatePath(`/club/events/${eventId}/edit`);

    if (result.status === "FAILED") {
      return { status: "error", message: result.error ?? "The poster could not be processed." };
    }
    if (result.status === "PROCESSING" || result.status === "PENDING") {
      return success("OCR is already running. Refresh the page in a moment to review it.");
    }

    return success("Poster details extracted. Review each suggestion before applying it.");
  } catch (error) {
    return errorState(error);
  }
}

export async function applyPosterOcrAction(
  _previous: DashboardActionState,
  formData: FormData,
): Promise<DashboardActionState> {
  try {
    const user = await limitedActor(RATE_LIMITS.eventWriteUser);
    const eventId = field(formData, "eventId");
    const payload = field(formData, "payload");

    let decisions: unknown;
    try {
      decisions = JSON.parse(payload);
    } catch {
      throw new InvalidInputError("The OCR review payload is not valid.");
    }

    await applyPosterOcrReview(user, {
      posterId: field(formData, "posterId"),
      eventId,
      decisions,
    });

    revalidatePath(`/club/events/${eventId}`);
    revalidatePath(`/club/events/${eventId}/edit`);
    revalidatePath("/club/events");
    revalidatePath("/college/events");
    revalidatePath(`/college/events/${eventId}`);
    revalidatePath("/student");
    revalidatePath(`/student/events/${eventId}`);

    return success("OCR review saved. Check the event details before submitting.");
  } catch (error) {
    return errorState(error);
  }
}

export async function transitionEventAction(
  _previous: DashboardActionState,
  formData: FormData,
): Promise<DashboardActionState> {
  try {
    const user = await limitedActor(RATE_LIMITS.eventWriteUser);
    const eventId = field(formData, "eventId");
    await transitionEvent(user, {
      eventId,
      to: field(formData, "to"),
      reason: nullableField(formData, "reason") ?? undefined,
    });
    revalidatePath("/club");
    revalidatePath("/club/events");
    revalidatePath(`/club/events/${eventId}`);
    revalidatePath("/college");
    revalidatePath("/college/approvals");
    revalidatePath("/college/events");
    revalidatePath(`/college/events/${eventId}`);
    return success("Event status updated.");
  } catch (error) {
    return errorState(error);
  }
}

export async function reviewDuplicateAction(
  _previous: DashboardActionState,
  formData: FormData,
): Promise<DashboardActionState> {
  try {
    const user = await limitedActor(RATE_LIMITS.eventWriteUser);
    await reviewDuplicate(user, {
      duplicateId: field(formData, "duplicateId"),
      decision: field(formData, "decision"),
    });
    revalidatePath("/college");
    revalidatePath("/college/approvals");
    revalidatePath("/college/events");
    const eventId = field(formData, "eventId");
    if (eventId) {
      revalidatePath(`/college/events/${eventId}`);
    }
    return success(
      field(formData, "decision") === "CONFIRM"
        ? "Duplicate confirmed. Both event records were left unchanged."
        : "Duplicate suggestion dismissed.",
    );
  } catch (error) {
    return errorState(error);
  }
}

export async function decideClubAction(
  _previous: DashboardActionState,
  formData: FormData,
): Promise<DashboardActionState> {
  try {
    const user = await limitedActor(RATE_LIMITS.adminWriteUser);
    await decideClub(user, {
      clubId: field(formData, "clubId"),
      decision: field(formData, "decision"),
      reason: nullableField(formData, "reason") ?? undefined,
    });
    revalidatePath("/college");
    revalidatePath("/college/approvals");
    revalidatePath("/college/clubs");
    revalidatePath("/platform/clubs");
    return success("Club decision recorded.");
  } catch (error) {
    return errorState(error);
  }
}

export async function superAdminOverrideClubStatusAction(
  _previous: DashboardActionState,
  formData: FormData,
): Promise<DashboardActionState> {
  try {
    const user = await limitedActor(RATE_LIMITS.adminWriteUser);
    const updated = await superAdminOverrideClubStatus(user, {
      clubId: field(formData, "clubId"),
      status: field(formData, "status"),
      reason: nullableField(formData, "reason") ?? undefined,
    });
    revalidatePath("/platform");
    revalidatePath("/platform/clubs");
    revalidatePath("/college");
    revalidatePath("/college/approvals");
    revalidatePath("/college/clubs");
    revalidatePath("/student/clubs");
    revalidatePath("/club");
    return success(`Club "${updated.name}" status updated to ${updated.status}.`);
  } catch (error) {
    return errorState(error);
  }
}

export async function superAdminAssignClubAdminAction(
  _previous: DashboardActionState,
  formData: FormData,
): Promise<DashboardActionState> {
  try {
    const user = await limitedActor(RATE_LIMITS.adminWriteUser);
    const result = await superAdminAssignClubAdmin(user, {
      clubId: field(formData, "clubId"),
      email: field(formData, "email"),
      role: field(formData, "role"),
    });
    revalidatePath("/platform");
    revalidatePath("/platform/clubs");
    revalidatePath("/platform/users");
    revalidatePath("/club/members");
    return success(
      result.assignedRole === "REMOVE"
        ? `Removed ${result.userName} from ${result.clubName}.`
        : `Assigned ${result.userName} as ${result.assignedRole} for ${result.clubName}.`,
    );
  } catch (error) {
    return errorState(error);
  }
}

export async function extendEventDeadlineAction(
  _previous: DashboardActionState,
  formData: FormData,
): Promise<DashboardActionState> {
  try {
    const user = await limitedActor(RATE_LIMITS.eventWriteUser);
    const tzOffsetMinutes = numberOrNull(formData, "tzOffsetMinutes");
    const deadlineRaw = field(formData, "registrationDeadline");
    const eventId = field(formData, "eventId");
    const updated = await updateEvent(user, {
      eventId,
      registrationDeadline: parseLocalDateTimeWithOffset(deadlineRaw, tzOffsetMinutes),
    });
    revalidatePath("/club");
    revalidatePath("/club/events");
    revalidatePath(`/club/events/${eventId}`);
    revalidatePath("/college/events");
    revalidatePath("/platform");
    revalidatePath("/platform/events");
    revalidatePath("/student/discover");
    revalidatePath(`/student/events/${eventId}`);
    return success(`Registration deadline updated for "${updated.title}".`);
  } catch (error) {
    return errorState(error);
  }
}

export async function updateClubProfileAction(
  _previous: DashboardActionState,
  formData: FormData,
): Promise<DashboardActionState> {
  try {
    const user = await limitedActor(RATE_LIMITS.adminWriteUser);
    await updateClubProfile(user, {
      clubId: field(formData, "clubId"),
      name: field(formData, "name"),
      description: nullableField(formData, "description"),
    });
    revalidatePath("/club");
    revalidatePath("/club/settings");
    return success("Club profile updated.");
  } catch (error) {
    return errorState(error);
  }
}

export async function submitClubApplicationAction(
  _previous: DashboardActionState,
  formData: FormData,
): Promise<DashboardActionState> {
  try {
    const user = await limitedActor(RATE_LIMITS.adminWriteUser);
    const files = formData
      .getAll("attachments")
      .filter((entry): entry is File => entry instanceof File && entry.size > 0);
    const prepared = await prepareClubAttachments(files);
    const created = await submitClubApplication(user, {
      name: field(formData, "name"),
      description: nullableField(formData, "description") ?? undefined,
    });
    if (prepared.length) {
      await uploadClubAttachments(user, created.id, files, prepared);
    }
    revalidatePath("/student");
    revalidatePath("/student/clubs");
    revalidatePath("/college");
    revalidatePath("/college/approvals");
    return success("Club application submitted for college review.");
  } catch (error) {
    return errorState(error);
  }
}

export async function resubmitClubApplicationAction(
  _previous: DashboardActionState,
  formData: FormData,
): Promise<DashboardActionState> {
  try {
    const user = await limitedActor(RATE_LIMITS.adminWriteUser);
    const clubId = field(formData, "clubId");
    const files = formData
      .getAll("attachments")
      .filter((entry): entry is File => entry instanceof File && entry.size > 0);
    const prepared = await prepareClubAttachments(files);
    await resubmitClubApplication(user, {
      clubId,
      name: field(formData, "name"),
      description: nullableField(formData, "description") ?? undefined,
    });
    if (prepared.length) {
      await uploadClubAttachments(user, clubId, files, prepared);
    }
    revalidatePath("/student/clubs");
    revalidatePath("/college");
    revalidatePath("/college/approvals");
    return success("Club application resubmitted for review.");
  } catch (error) {
    return errorState(error);
  }
}

export async function addClubMemberAction(
  _previous: DashboardActionState,
  formData: FormData,
): Promise<DashboardActionState> {
  try {
    const user = await limitedActor(RATE_LIMITS.adminWriteUser);
    await addClubMember(user, {
      clubId: field(formData, "clubId"),
      email: field(formData, "email"),
    });
    revalidatePath("/club");
    revalidatePath("/club/members");
    return success("Member added to the club roster.");
  } catch (error) {
    return errorState(error);
  }
}

export async function manageClubMemberAction(
  _previous: DashboardActionState,
  formData: FormData,
): Promise<DashboardActionState> {
  try {
    const user = await limitedActor(RATE_LIMITS.adminWriteUser);
    await manageClubMember(user, {
      clubId: field(formData, "clubId"),
      userId: field(formData, "userId"),
      operation: field(formData, "operation"),
      role: nullableField(formData, "role") ?? undefined,
    });
    revalidatePath("/club");
    revalidatePath("/club/members");
    return success("Club membership updated.");
  } catch (error) {
    return errorState(error);
  }
}

export async function markAttendanceAction(
  _previous: DashboardActionState,
  formData: FormData,
): Promise<DashboardActionState> {
  try {
    const user = await limitedActor(RATE_LIMITS.attendanceWriteUser);
    await markAttendance(user, {
      registrationId: field(formData, "registrationId"),
      status: field(formData, "status"),
    });
    revalidatePath("/club/attendance");
    revalidatePath("/club/analytics");
    return success("Attendance recorded.");
  } catch (error) {
    return errorState(error);
  }
}

export async function issueAttendanceQrAction(
  _previous: DashboardActionState,
  formData: FormData,
): Promise<DashboardActionState> {
  try {
    const user = await limitedActor(RATE_LIMITS.attendanceWriteUser);
    const registrationId = field(formData, "registrationId");
    const issued = await issueAttendanceQr(user, registrationId);
    revalidatePath("/student/registrations");
    revalidatePath(`/student/registrations/${registrationId}/attendance`);

    return {
      status: "success",
      message: "Attendance QR generated. It is valid for this event's check-in window.",
      data: {
        qr: {
          qrDataUrl: issued.qrDataUrl,
          payload: issued.payload,
          expiresAt: issued.expiresAt.toISOString(),
        },
      },
    };
  } catch (error) {
    return errorState(error);
  }
}

/**
 * Direct server action used by the scanner after a QR decode or manual code
 * submission. The scanner never supplies a student identity; the server derives
 * it from the credential and the authenticated organizer.
 */
export async function scanAttendanceAction(formData: FormData): Promise<DashboardActionState> {
  try {
    const user = await limitedActor(RATE_LIMITS.attendanceScanUser);
    const result = await scanAttendance(user, {
      eventId: field(formData, "eventId"),
      token: field(formData, "token"),
    });
    revalidatePath("/club/attendance");
    revalidatePath("/club/analytics");
    revalidatePath("/student/registrations");

    return {
      status: "success",
      message: `${result.studentName} checked in successfully.`,
      data: {
        scan: {
          studentName: result.studentName,
          rollNumber: result.rollNumber,
          eventTitle: result.eventTitle,
          checkedInAt: result.checkedInAt.toISOString(),
        },
      },
    };
  } catch (error) {
    return errorState(error);
  }
}

/**
 * Generates an event check-in QR code for College Administration so students
 * can scan it with their own device camera.
 */
export async function issueCollegeEventCheckInQrAction(
  _previous: DashboardActionState,
  formData: FormData,
): Promise<DashboardActionState> {
  try {
    const user = await limitedActor(RATE_LIMITS.attendanceWriteUser);
    const eventId = field(formData, "eventId");
    const issued = await issueCollegeEventCheckInQr(user, eventId);
    revalidatePath("/college/attendance");
    revalidatePath(`/college/events/${eventId}/attendance`);

    return {
      status: "success",
      message: "Event check-in QR generated. Students can scan this QR code with their camera.",
      data: {
        qr: {
          qrDataUrl: issued.qrDataUrl,
          payload: issued.payload,
          expiresAt: issued.expiresAt.toISOString(),
        },
      },
    };
  } catch (error) {
    return errorState(error);
  }
}

/**
 * Verifies the College Admin event check-in QR code scanned by a student's
 * camera and records the student's attendance.
 */
export async function studentScanEventCheckInAction(
  formData: FormData,
): Promise<DashboardActionState> {
  try {
    const user = await limitedActor(RATE_LIMITS.attendanceScanUser);
    const registrationId = field(formData, "registrationId");
    const result = await studentScanEventCheckInQr(user, {
      registrationId,
      token: field(formData, "token"),
    });
    revalidatePath("/student/registrations");
    revalidatePath(`/student/registrations/${registrationId}/attendance`);
    revalidatePath("/college/attendance");
    revalidatePath("/club/attendance");

    return {
      status: "success",
      message: `Checked in to ${result.eventTitle}.`,
      data: {
        scan: {
          studentName: result.studentName,
          rollNumber: result.rollNumber,
          eventTitle: result.eventTitle,
          checkedInAt: result.checkedInAt.toISOString(),
        },
      },
    };
  } catch (error) {
    return errorState(error);
  }
}

export async function correctAttendanceAction(
  _previous: DashboardActionState,
  formData: FormData,
): Promise<DashboardActionState> {
  try {
    const user = await limitedActor(RATE_LIMITS.attendanceWriteUser);
    await correctAttendance(user, {
      registrationId: field(formData, "registrationId"),
      status: field(formData, "status"),
      reason: field(formData, "reason"),
    });
    revalidatePath("/club/attendance");
    revalidatePath("/club/analytics");
    revalidatePath("/college/analytics");
    revalidatePath("/student/registrations");
    return success("Attendance correction recorded.");
  } catch (error) {
    return errorState(error);
  }
}

export async function submitFeedbackAction(
  _previous: DashboardActionState,
  formData: FormData,
): Promise<DashboardActionState> {
  try {
    const user = await limitedActor(RATE_LIMITS.feedbackWriteUser);
    await submitFeedback(user, {
      eventId: field(formData, "eventId"),
      rating: field(formData, "rating"),
      comment: nullableField(formData, "comment"),
    });
    revalidatePath("/student/feedback");
    revalidatePath("/club/feedback");
    revalidatePath("/college/analytics");
    return success("Thank you. Your feedback was submitted.");
  } catch (error) {
    return errorState(error);
  }
}

export async function updateFeedbackAction(
  _previous: DashboardActionState,
  formData: FormData,
): Promise<DashboardActionState> {
  try {
    const user = await limitedActor(RATE_LIMITS.feedbackWriteUser);
    await updateFeedback(user, {
      eventId: field(formData, "eventId"),
      rating: field(formData, "rating"),
      comment: nullableField(formData, "comment"),
    });
    revalidatePath("/student/feedback");
    revalidatePath("/club/feedback");
    revalidatePath("/college/analytics");
    return success("Your feedback was updated.");
  } catch (error) {
    return errorState(error);
  }
}

export async function moderateFeedbackAction(
  _previous: DashboardActionState,
  formData: FormData,
): Promise<DashboardActionState> {
  try {
    const user = await limitedActor(RATE_LIMITS.adminWriteUser);
    await moderateFeedback(user, {
      feedbackId: field(formData, "feedbackId"),
      decision: field(formData, "decision"),
      reason: field(formData, "reason"),
    });
    revalidatePath("/college/feedback");
    revalidatePath("/college/analytics");
    revalidatePath("/club/feedback");
    revalidatePath("/student/feedback");
    return success("Feedback moderation decision recorded.");
  } catch (error) {
    return errorState(error);
  }
}

export async function updateNotificationPreferencesAction(
  _previous: DashboardActionState,
  formData: FormData,
): Promise<DashboardActionState> {
  try {
    const user = await actor();
    await updateNotificationPreferences(user, {
      registrationUpdates: boolField(formData, "registrationUpdates"),
      attendanceUpdates: boolField(formData, "attendanceUpdates"),
      feedbackUpdates: boolField(formData, "feedbackUpdates"),
    });
    revalidatePath("/account");
    revalidatePath("/student/notifications");
    return success("Notification preferences saved.");
  } catch (error) {
    return errorState(error);
  }
}

export async function changeUserRoleAction(
  _previous: DashboardActionState,
  formData: FormData,
): Promise<DashboardActionState> {
  try {
    const user = await limitedActor(RATE_LIMITS.adminWriteUser);
    await changeUserRole(user, {
      targetUserId: field(formData, "targetUserId"),
      role: field(formData, "role"),
    });
    revalidatePath("/college/users");
    revalidatePath("/platform/users");
    return success("User role updated.");
  } catch (error) {
    return errorState(error);
  }
}

export async function changeUserStatusAction(
  _previous: DashboardActionState,
  formData: FormData,
): Promise<DashboardActionState> {
  try {
    const user = await limitedActor(RATE_LIMITS.adminWriteUser);
    await changeUserStatus(user, {
      targetUserId: field(formData, "targetUserId"),
      status: field(formData, "status"),
    });
    revalidatePath("/college/users");
    revalidatePath("/platform/users");
    return success("User status updated.");
  } catch (error) {
    return errorState(error);
  }
}

export async function updateCollegeSettingsAction(
  _previous: DashboardActionState,
  formData: FormData,
): Promise<DashboardActionState> {
  try {
    const user = await limitedActor(RATE_LIMITS.adminWriteUser);
    await updateCollegeSettings(user, {
      name: field(formData, "name"),
      shortName: nullableField(formData, "shortName"),
      timezone: field(formData, "timezone"),
    });
    revalidatePath("/college/settings");
    revalidatePath("/college");
    return success("College settings updated.");
  } catch (error) {
    return errorState(error);
  }
}

export async function changeCollegeStatusAction(
  _previous: DashboardActionState,
  formData: FormData,
): Promise<DashboardActionState> {
  try {
    const user = await limitedActor(RATE_LIMITS.adminWriteUser);
    await changeCollegeStatus(user, {
      collegeId: field(formData, "collegeId"),
      status: field(formData, "status"),
    });
    revalidatePath("/platform");
    revalidatePath("/platform/colleges");
    revalidatePath(`/platform/colleges/${field(formData, "collegeId")}`);
    return success("College status updated.");
  } catch (error) {
    return errorState(error);
  }
}

export async function createCollegeAction(
  _previous: DashboardActionState,
  formData: FormData,
): Promise<DashboardActionState> {
  try {
    const user = await limitedActor(RATE_LIMITS.adminWriteUser);
    const college = await createCollege(user, {
      name: field(formData, "name"),
      slug: field(formData, "slug"),
      shortName: nullableField(formData, "shortName"),
      primaryDomain: nullableField(formData, "primaryDomain"),
      timezone: field(formData, "timezone") || "Asia/Kolkata",
    });
    revalidatePath("/platform");
    revalidatePath("/platform/colleges");
    return success(`College "${college.name}" created successfully.`);
  } catch (error) {
    return errorState(error);
  }
}

export async function sendPlatformNotificationAction(
  _previous: DashboardActionState,
  formData: FormData,
): Promise<DashboardActionState> {
  try {
    const user = await limitedActor(RATE_LIMITS.adminWriteUser);
    const { sentCount } = await sendPlatformDirectNotification(user, {
      targetType: field(formData, "targetType"),
      targetUserId: nullableField(formData, "targetUserId") ?? undefined,
      targetCollegeId: nullableField(formData, "targetCollegeId") ?? undefined,
      targetClubId: nullableField(formData, "targetClubId") ?? undefined,
      title: field(formData, "title"),
      body: field(formData, "body"),
    });
    revalidatePath("/platform/students");
    revalidatePath("/platform/clubs");
    revalidatePath("/platform/admins");
    revalidatePath("/platform/audit-logs");
    return success(
      `Notification delivered to ${sentCount} recipient${sentCount === 1 ? "" : "s"}.`,
    );
  } catch (error) {
    return errorState(error);
  }
}

export async function sendPortalMessageAction(
  _previous: DashboardActionState,
  formData: FormData,
): Promise<DashboardActionState> {
  try {
    const user = await limitedActor(RATE_LIMITS.adminWriteUser);
    const { sentCount } = await sendPortalMessage(user, {
      scope: field(formData, "scope"),
      targetId: nullableField(formData, "targetId") ?? undefined,
      category: field(formData, "category") || "NOTICE",
      subject: field(formData, "subject"),
      body: field(formData, "body"),
    });
    revalidatePath("/platform");
    revalidatePath("/platform/messages");
    revalidatePath("/college");
    revalidatePath("/college/messages");
    revalidatePath("/club");
    revalidatePath("/club/messages");
    revalidatePath("/student");
    revalidatePath("/student/messages");
    return success(`Sent to ${sentCount} recipient${sentCount === 1 ? "" : "s"}.`);
  } catch (error) {
    return errorState(error);
  }
}

export async function replyPortalMessageAction(
  _previous: DashboardActionState,
  formData: FormData,
): Promise<DashboardActionState> {
  try {
    const user = await limitedActor(RATE_LIMITS.adminWriteUser);
    await replyToPortalMessage(user, {
      parentId: field(formData, "parentId"),
      body: field(formData, "body"),
    });
    revalidatePath("/platform/messages");
    revalidatePath("/college/messages");
    revalidatePath("/club/messages");
    revalidatePath("/student/messages");
    return success("Reply sent.");
  } catch (error) {
    return errorState(error);
  }
}

export async function markPortalMessageReadAction(
  _previous: DashboardActionState,
  formData: FormData,
): Promise<DashboardActionState> {
  try {
    const user = await limitedActor(RATE_LIMITS.registrationWriteUser);
    await markPortalMessageRead(user, field(formData, "messageId"));
    revalidatePath("/platform/messages");
    revalidatePath("/college/messages");
    revalidatePath("/club/messages");
    revalidatePath("/student/messages");
    return success("Marked as read.");
  } catch (error) {
    return errorState(error);
  }
}

export async function markAllPortalMessagesReadAction(): Promise<DashboardActionState> {
  try {
    const user = await limitedActor(RATE_LIMITS.registrationWriteUser);
    await markAllPortalMessagesRead(user);
    revalidatePath("/platform/messages");
    revalidatePath("/college/messages");
    revalidatePath("/club/messages");
    revalidatePath("/student/messages");
    return success("All messages marked as read.");
  } catch (error) {
    return errorState(error);
  }
}

export async function toggleStudentPrivilegeAction(
  _previous: DashboardActionState,
  formData: FormData,
): Promise<DashboardActionState> {
  try {
    const user = await limitedActor(RATE_LIMITS.adminWriteUser);
    const suspend = field(formData, "suspend") === "true";
    await toggleStudentRegistrationPrivilege(user, {
      studentUserId: field(formData, "studentUserId"),
      suspend,
      reason: nullableField(formData, "reason") ?? undefined,
    });
    revalidatePath("/college/student-controls");
    revalidatePath("/platform/students");
    revalidatePath("/student");
    revalidatePath("/student/discover");
    revalidatePath("/student/registrations");
    return success(
      suspend
        ? "Student registration privileges suspended."
        : "Student registration privileges restored.",
    );
  } catch (error) {
    return errorState(error);
  }
}

export async function adminOverrideRegistrationAction(
  _previous: DashboardActionState,
  formData: FormData,
): Promise<DashboardActionState> {
  try {
    const user = await limitedActor(RATE_LIMITS.adminWriteUser);
    const overrideAction = field(formData, "overrideAction") === "CANCEL" ? "CANCEL" : "ENROLL";
    await adminOverrideStudentRegistration(user, {
      studentUserId: field(formData, "studentUserId"),
      eventId: field(formData, "eventId"),
      action: overrideAction,
    });
    revalidatePath("/college/student-controls");
    revalidatePath("/platform/students");
    revalidatePath("/student");
    revalidatePath("/student/discover");
    revalidatePath("/student/calendar");
    revalidatePath("/student/registrations");
    return success(
      overrideAction === "ENROLL"
        ? "Student manually enrolled in event."
        : "Student registration cancelled.",
    );
  } catch (error) {
    return errorState(error);
  }
}
