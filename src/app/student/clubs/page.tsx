import type { Metadata } from "next";
import Link from "next/link";

import { DashboardPageHeader, MetricCard, SectionCard } from "@/components/dashboard/primitives";
import { StatusBadge } from "@/components/dashboard/status-badge";
import { Badge } from "@/components/ui/badge";
import { buttonStyles } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/states";
import {
  resubmitClubApplicationAction,
  submitClubApplicationAction,
} from "@/features/dashboards/actions";
import { ActionForm } from "@/features/dashboards/components/action-form";
import { formatDateTime, titleCase } from "@/lib/format";
import { requireDashboardRole } from "@/server/auth/page-guard";
import { getStudentClubApplications } from "@/server/dashboards/queries";

export const metadata: Metadata = {
  title: "Club applications",
  robots: { index: false, follow: false },
};

const inputClassName =
  "mt-1.5 w-full rounded-md border border-line-strong bg-paper px-3 py-2 text-[13px] text-ink outline-none transition focus:border-forest focus:ring-2 focus:ring-forest/15";

export default async function StudentClubsPage() {
  const user = await requireDashboardRole("STUDENT");
  const data = await getStudentClubApplications(user);

  if (!data.profile || !data.college) {
    return (
      <div className="space-y-6">
        <DashboardPageHeader
          eyebrow="Clubs"
          title="Student clubs at your college."
          description="A student profile is required before you can apply for a new club."
        />
        <EmptyState
          title="Profile not available"
          description="Ask your college administrator to create your student profile."
          action={
            <Link href="/account" className={buttonStyles({ variant: "outline" })}>
              Open account
            </Link>
          }
        />
      </div>
    );
  }

  const pending = data.applications.find((application) => application.status === "PENDING");
  const rejected = data.applications.filter((application) => application.status === "REJECTED");
  const active = data.applications.filter((application) => application.status === "ACTIVE");

  return (
    <div className="space-y-6">
      <DashboardPageHeader
        eyebrow="Clubs"
        title="Start something students want to join."
        description="Create or apply for a new club or revise a rejected application. Every submission is sent to both your College Administrator and Platform Super Admin for approval."
        actions={
          <Link href="/student/discover" className={buttonStyles({ variant: "outline" })}>
            Browse events
          </Link>
        }
      >
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="forest">{data.college.name}</Badge>
          <Badge variant="outline">Applicant: {data.profile.user.name}</Badge>
          {pending ? <Badge variant="signal">Application in review</Badge> : null}
        </div>
      </DashboardPageHeader>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        <MetricCard label="Applications" value={data.applications.length} detail="All-time" />
        <MetricCard
          label="In review"
          value={data.applications.filter((application) => application.status === "PENDING").length}
          detail="Waiting for college review"
          tone="signal"
        />
        <MetricCard
          label="Needs changes"
          value={rejected.length}
          detail="Can be revised and resubmitted"
        />
        <MetricCard
          label="Approved"
          value={active.length}
          detail="Clubs you applied for"
          tone="forest"
        />
        <MetricCard
          label="Memberships"
          value={data.memberships.filter((membership) => membership.status === "ACTIVE").length}
          detail="Active club memberships"
        />
      </div>

      <div className="grid gap-6 xl:grid-cols-[1.35fr_0.65fr]">
        <div className="space-y-6">
          <SectionCard
            title={pending ? "Application in review" : "Apply for a new club"}
            description="The college is derived from your verified student account. Only the club name and description are submitted."
          >
            {pending ? (
              <div className="rounded-lg border border-signal/25 bg-signal/5 p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <StatusBadge status={pending.status} />
                  <p className="text-sm font-semibold text-ink">{pending.name}</p>
                </div>
                <p className="mt-2 text-xs leading-5 text-muted">
                  Submitted {formatDateTime(pending.createdAt)}. You will receive a notification
                  when a college administrator records a decision.
                </p>
              </div>
            ) : (
              <ActionForm
                action={submitClubApplicationAction}
                submitLabel="Submit club application"
                pendingLabel="Submitting…"
                variant="signal"
              >
                <label className="block">
                  <span className="text-[11px] font-semibold text-ink-soft">Club name</span>
                  <input
                    name="name"
                    required
                    minLength={2}
                    maxLength={160}
                    placeholder="e.g. Campus Robotics Collective"
                    className={inputClassName}
                  />
                </label>
                <label className="block">
                  <span className="text-[11px] font-semibold text-ink-soft">
                    What will the club do?
                  </span>
                  <textarea
                    name="description"
                    rows={5}
                    maxLength={2000}
                    placeholder="Describe the purpose, activities, and who should join."
                    className={inputClassName}
                  />
                </label>
                <label className="block">
                  <span className="text-[11px] font-semibold text-ink-soft">
                    Supporting documents &amp; media (optional)
                  </span>
                  <input
                    type="file"
                    name="attachments"
                    multiple
                    accept=".pdf,.png,.jpg,.jpeg,.webp,.txt"
                    className="mt-1.5 block w-full rounded-md border border-dashed border-line-strong bg-canvas px-3 py-2 text-xs text-ink-soft file:mr-3 file:rounded file:border-0 file:bg-forest-soft file:px-2.5 file:py-1 file:text-xs file:font-semibold file:text-forest"
                  />
                  <span className="mt-1 block text-[11px] text-muted">
                    Attach proposals, constitutions, or logos (PDF, PNG, JPEG, WebP, TXT; max 5 MB
                    each, up to 5 files).
                  </span>
                </label>
                <p className="text-[11px] leading-5 text-muted">
                  You will become the club president only if the application is approved. Until
                  then, your account keeps the student role.
                </p>
              </ActionForm>
            )}
          </SectionCard>

          <SectionCard
            title="Clubs you belong to"
            description="Active and suspended memberships added by a club manager."
            bodyClassName="p-0 sm:p-0"
          >
            {data.memberships.length ? (
              <ul className="divide-y divide-line">
                {data.memberships.map((membership) => (
                  <li key={membership.id} className="px-5 py-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="text-[14px] font-bold tracking-[-0.01em] text-ink">
                            {membership.club.name}
                          </p>
                          <Badge variant={membership.role === "MEMBER" ? "outline" : "signal"}>
                            {titleCase(membership.role)}
                          </Badge>
                          <StatusBadge status={membership.status} />
                        </div>
                        <p className="mt-1 text-[11px] text-muted">
                          Joined {formatDateTime(membership.joinedAt)} ·{" "}
                          {membership.club._count.events} published event
                          {membership.club._count.events === 1 ? "" : "s"}
                        </p>
                        {membership.club.description ? (
                          <p className="mt-2 max-w-2xl text-[12px] leading-5 text-muted">
                            {membership.club.description}
                          </p>
                        ) : null}
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="p-5">
                <EmptyState
                  title="No club memberships"
                  description="A club manager can add your campus email to their roster."
                />
              </div>
            )}
          </SectionCard>

          <SectionCard
            title="Your applications"
            description="Pending, approved, and rejected submissions from your account."
            bodyClassName="p-0 sm:p-0"
          >
            {data.applications.length ? (
              <ul className="divide-y divide-line">
                {data.applications.map((application) => (
                  <li key={application.id} className="space-y-4 px-5 py-5">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <StatusBadge status={application.status} />
                          <span className="text-[10px] font-bold uppercase tracking-[0.12em] text-muted">
                            {application._count.memberships} member
                            {application._count.memberships === 1 ? "" : "s"} ·{" "}
                            {application._count.events} event
                            {application._count.events === 1 ? "" : "s"}
                          </span>
                        </div>
                        <p className="mt-2 text-[16px] font-bold tracking-[-0.02em] text-ink">
                          {application.name}
                        </p>
                        <p className="mt-1 text-[11px] text-muted">
                          Submitted {formatDateTime(application.createdAt)}
                          {application.approvedAt
                            ? ` · Approved ${formatDateTime(application.approvedAt)}`
                            : ""}
                        </p>
                        {application.description ? (
                          <p className="mt-3 max-w-3xl text-[13px] leading-6 text-muted">
                            {application.description}
                          </p>
                        ) : null}
                        {application.statusReason ? (
                          <p className="mt-3 rounded-md border border-line bg-canvas/60 px-3 py-2 text-xs leading-5 text-ink-soft">
                            <span className="font-semibold text-ink">Reviewer note:</span>{" "}
                            {application.statusReason}
                          </p>
                        ) : null}
                      </div>
                      {application.status === "ACTIVE" ? (
                        <Badge variant="forest">Approved</Badge>
                      ) : null}
                    </div>

                    {application.status === "REJECTED" ? (
                      <details className="rounded-lg border border-line bg-canvas/40 p-4">
                        <summary className="cursor-pointer text-[12px] font-bold text-ink">
                          Revise and resubmit
                        </summary>
                        <div className="mt-4">
                          <ActionForm
                            action={resubmitClubApplicationAction}
                            fields={{ clubId: application.id }}
                            submitLabel="Resubmit for review"
                            pendingLabel="Resubmitting…"
                            variant="signal"
                          >
                            <label className="block">
                              <span className="text-[11px] font-semibold text-ink-soft">
                                Club name
                              </span>
                              <input
                                name="name"
                                required
                                minLength={2}
                                maxLength={160}
                                defaultValue={application.name}
                                className={inputClassName}
                              />
                            </label>
                            <label className="block">
                              <span className="text-[11px] font-semibold text-ink-soft">
                                Description
                              </span>
                              <textarea
                                name="description"
                                rows={4}
                                maxLength={2000}
                                defaultValue={application.description ?? ""}
                                className={inputClassName}
                              />
                            </label>
                            <label className="block">
                              <span className="text-[11px] font-semibold text-ink-soft">
                                Add supporting documents (optional)
                              </span>
                              <input
                                type="file"
                                name="attachments"
                                multiple
                                accept=".pdf,.png,.jpg,.jpeg,.webp,.txt"
                                className="mt-1.5 block w-full rounded-md border border-dashed border-line-strong bg-canvas px-3 py-2 text-xs text-ink-soft file:mr-3 file:rounded file:border-0 file:bg-forest-soft file:px-2.5 file:py-1 file:text-xs file:font-semibold file:text-forest"
                              />
                            </label>
                          </ActionForm>
                        </div>
                      </details>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : (
              <div className="p-5">
                <EmptyState
                  title="No club applications yet"
                  description="Use the form to propose a new student club for your college."
                />
              </div>
            )}
          </SectionCard>
        </div>

        <aside className="space-y-6">
          <SectionCard title="How review works" description="Server-enforced boundaries.">
            <ol className="space-y-3 text-[13px] leading-6 text-muted">
              <li>1. Submit a name and description from your verified student account.</li>
              <li>2. Active college administrators receive an in-app notification.</li>
              <li>3. Approval creates your president membership and club workspace.</li>
              <li>
                4. Rejection includes a reason and can be revised once, or as many times as needed.
              </li>
            </ol>
          </SectionCard>
          <SectionCard title="Privacy" description="What is not collected.">
            <p className="text-[13px] leading-6 text-muted">
              CampusPulse does not ask for club bank details, private documents, or a personal phone
              number in this application. Administrative decisions and membership changes are
              recorded in the college audit log.
            </p>
          </SectionCard>
        </aside>
      </div>
    </div>
  );
}
