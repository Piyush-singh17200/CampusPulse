"use client";

import { Building2, GraduationCap, ShieldCheck, UsersRound } from "lucide-react";

import { cn } from "@/lib/cn";

export type IntendedPortalRole = "STUDENT" | "CLUB_ADMIN" | "COLLEGE_ADMIN" | "SUPER_ADMIN";

const ROLE_OPTIONS: Array<{
  role: IntendedPortalRole;
  label: string;
  portalPath: string;
  description: string;
  icon: typeof GraduationCap;
}> = [
  {
    role: "STUDENT",
    label: "Student",
    portalPath: "/student",
    description: "Discover campus events, register, save schedules, and check in with QR passes.",
    icon: GraduationCap,
  },
  {
    role: "CLUB_ADMIN",
    label: "Club Admin",
    portalPath: "/club",
    description:
      "Create & edit club events, mark attendance, manage members, and message students.",
    icon: UsersRound,
  },
  {
    role: "COLLEGE_ADMIN",
    label: "College Admin",
    portalPath: "/college",
    description: "Approve clubs & events, oversee students, moderate feedback, and view analytics.",
    icon: Building2,
  },
  {
    role: "SUPER_ADMIN",
    label: "Super Admin",
    portalPath: "/platform",
    description: "Govern colleges, college admins, platform oversight, and global broadcasts.",
    icon: ShieldCheck,
  },
];

export function SignInAsSelector({
  value,
  onChange,
  mode = "login",
}: {
  value: IntendedPortalRole;
  onChange: (role: IntendedPortalRole) => void;
  mode?: "login" | "register";
}) {
  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-muted">Sign in as</p>
        <span className="text-[11px] text-muted">Role verified by server</span>
      </div>

      <div className="grid grid-cols-2 gap-2">
        {ROLE_OPTIONS.map((option) => {
          const Icon = option.icon;
          const active = value === option.role;
          return (
            <button
              key={option.role}
              type="button"
              onClick={() => onChange(option.role)}
              aria-pressed={active}
              className={cn(
                "flex cursor-pointer flex-col items-start rounded-lg border p-2.5 text-left transition-colors",
                active
                  ? "border-forest bg-forest-soft/55 text-ink"
                  : "border-line bg-paper hover:border-line-strong hover:bg-canvas/70",
              )}
            >
              <span className="flex items-center gap-1.5 text-[12px] font-bold text-ink">
                <Icon className={cn("size-3.5", active ? "text-forest" : "text-muted")} />
                {option.label}
              </span>
              <span className="mt-1 line-clamp-2 text-[11px] leading-4 text-muted">
                {option.description}
              </span>
            </button>
          );
        })}
      </div>

      {value !== "STUDENT" ? (
        <p className="rounded-md border border-line bg-canvas px-3 py-2 text-[11px] leading-4 text-muted">
          {mode === "register"
            ? "New self-registrations always start as Student. Elevated Club, College, or Super Admin access requires an existing provisioned account."
            : "You will be routed to the selected portal if your account holds this role in CampusPulse."}
        </p>
      ) : null}
    </div>
  );
}
