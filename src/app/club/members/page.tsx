import type { Metadata } from "next";
import Link from "next/link";

import { ClubSwitcher } from "@/components/dashboard/club-switcher";
import { DashboardPageHeader, MetricCard, SectionCard } from "@/components/dashboard/primitives";
import { StatusBadge } from "@/components/dashboard/status-badge";
import { Badge } from "@/components/ui/badge";
import { buttonStyles } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/states";
import { addClubMemberAction, manageClubMemberAction } from "@/features/dashboards/actions";
import { ActionForm, SelectActionForm } from "@/features/dashboards/components/action-form";
import { formatDateTime, titleCase } from "@/lib/format";
import { requireDashboardRole } from "@/server/auth/page-guard";
import { getClubMembers } from "@/server/dashboards/queries";

export const metadata: Metadata = {
  title: "Club members",
  robots: { index: false, follow: false },
};

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const inputClassName =
  "mt-1.5 w-full rounded-md border border-line-strong bg-paper px-3 py-2 text-[13px] text-ink outline-none transition focus:border-forest focus:ring-2 focus:ring-forest/15";

export default async function ClubMembersPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requireDashboardRole("CLUB_ADMIN");
  const params = await searchParams;
  const clubId = typeof params.club === "string" ? params.club : undefined;
  const data = await getClubMembers(user, clubId);

  if (!data.club) {
    return (
      <div className="space-y-6">
        <DashboardPageHeader eyebrow="Members" title="No managed club found." />
        <EmptyState
          title="Club access required"
          description="Ask your college administrator to assign an active club manager membership."
        />
      </div>
    );
  }

  const isPresident = data.currentRole === "PRESIDENT";

  return (
    <div className="space-y-6">
      <DashboardPageHeader
        eyebrow="Members"
        title="A roster with clear responsibility."
        description="Add students by email, assign club roles, and suspend or remove access. The server protects the last active manager and president."
        actions={
          <Link
            href={`/club/settings?club=${data.club.id}`}
            className={buttonStyles({ variant: "outline" })}
          >
            Club settings
          </Link>
        }
      >
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="forest">{data.club.name}</Badge>
          <ClubSwitcher clubs={data.clubs} activeClubId={data.club.id} path="/club/members" />
        </div>
      </DashboardPageHeader>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <MetricCard label="Roster" value={data.counts.total} detail="Active and suspended" />
        <MetricCard
          label="Active"
          value={data.counts.active}
          detail="Can participate"
          tone="forest"
        />
        <MetricCard
          label="Managers"
          value={data.counts.managers}
          detail="Presidents and officers"
          tone="signal"
        />
        <MetricCard label="Suspended" value={data.counts.suspended} detail="Access paused" />
      </div>

      <div className="grid gap-6 xl:grid-cols-[1.4fr_0.6fr]">
        <SectionCard
          title="Club roster"
          description="Names and campus email addresses are visible only to active managers of this club."
          bodyClassName="p-0 sm:p-0"
        >
          {data.members.length ? (
            <ul className="divide-y divide-line">
              {data.members.map((member) => {
                const isSelf = member.userId === user.id;
                const canManage = !isSelf && (isPresident || member.role === "MEMBER");

                return (
                  <li key={member.id} className="space-y-4 px-5 py-5">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="text-[14px] font-bold tracking-[-0.01em] text-ink">
                            {member.user.name}
                            {isSelf ? " (you)" : ""}
                          </p>
                          <Badge variant={member.role === "MEMBER" ? "outline" : "signal"}>
                            {titleCase(member.role)}
                          </Badge>
                          <StatusBadge status={member.status} />
                        </div>
                        <p className="mt-1 break-all text-[11px] text-muted">{member.user.email}</p>
                        <p className="mt-1 text-[11px] text-muted">
                          Joined {formatDateTime(member.joinedAt)}
                          {member.user.lastSeenAt
                            ? ` · Last seen ${formatDateTime(member.user.lastSeenAt)}`
                            : ""}
                        </p>
                      </div>
                    </div>

                    {isSelf ? (
                      <p className="text-[11px] leading-5 text-muted">
                        You cannot change your own membership. Ask another president to update it.
                      </p>
                    ) : canManage ? (
                      <div className="space-y-3 rounded-lg border border-line bg-canvas/40 p-3">
                        {isPresident && member.status === "ACTIVE" ? (
                          <SelectActionForm
                            action={manageClubMemberAction}
                            fields={{
                              clubId: data.club.id,
                              userId: member.userId,
                              operation: "SET_ROLE",
                            }}
                            selectName="role"
                            label="Club role"
                            defaultValue={member.role}
                            options={[
                              { value: "MEMBER", label: "Member" },
                              { value: "OFFICER", label: "Officer" },
                              { value: "PRESIDENT", label: "President" },
                            ]}
                            submitLabel="Update role"
                            variant="outline"
                          />
                        ) : null}

                        <div className="flex flex-wrap gap-2">
                          {member.status === "ACTIVE" ? (
                            <ActionForm
                              action={manageClubMemberAction}
                              fields={{
                                clubId: data.club.id,
                                userId: member.userId,
                                operation: "SUSPEND",
                              }}
                              submitLabel="Suspend"
                              pendingLabel="Suspending…"
                              variant="outline"
                            />
                          ) : (
                            <ActionForm
                              action={manageClubMemberAction}
                              fields={{
                                clubId: data.club.id,
                                userId: member.userId,
                                operation: "RESTORE",
                              }}
                              submitLabel="Restore"
                              pendingLabel="Restoring…"
                              variant="signal"
                            />
                          )}
                          <ActionForm
                            action={manageClubMemberAction}
                            fields={{
                              clubId: data.club.id,
                              userId: member.userId,
                              operation: "REMOVE",
                            }}
                            submitLabel="Remove"
                            pendingLabel="Removing…"
                            variant="outline"
                          />
                        </div>
                      </div>
                    ) : (
                      <p className="text-[11px] leading-5 text-muted">
                        Only an active president can change a manager role or manage another
                        manager.
                      </p>
                    )}
                  </li>
                );
              })}
            </ul>
          ) : (
            <div className="p-5">
              <EmptyState
                title="No members yet"
                description="Add an active student account by email to start the roster."
              />
            </div>
          )}
        </SectionCard>

        <aside className="space-y-6">
          <SectionCard
            title="Add a member"
            description="The account must be active in your college."
          >
            <ActionForm
              action={addClubMemberAction}
              fields={{ clubId: data.club.id }}
              submitLabel="Add member"
              pendingLabel="Adding…"
              variant="signal"
            >
              <label className="block">
                <span className="text-[11px] font-semibold text-ink-soft">Campus email</span>
                <input
                  name="email"
                  type="email"
                  required
                  autoComplete="email"
                  placeholder="student@college.edu"
                  className={inputClassName}
                />
              </label>
              <p className="text-[11px] leading-5 text-muted">
                New members start with the Member role. A president can promote them to officer or
                president.
              </p>
            </ActionForm>
          </SectionCard>

          <SectionCard title="Role boundaries" description="Enforced in the service layer.">
            <ul className="space-y-3 text-[12px] leading-5 text-muted">
              <li>Officers can suspend, restore, or remove regular members.</li>
              <li>Only presidents can change roles or manage another manager.</li>
              <li>The last active manager cannot be removed or demoted.</li>
              <li>An active club must keep at least one active president.</li>
              <li>Every change is audited and the affected student is notified.</li>
            </ul>
          </SectionCard>
        </aside>
      </div>
    </div>
  );
}
