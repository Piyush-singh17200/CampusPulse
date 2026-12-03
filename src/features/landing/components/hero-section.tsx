import { ArrowDown, ArrowUpRight, Bot, Search, ShieldCheck, Sparkles, Zap } from "lucide-react";
import Link from "next/link";

import { ButtonLink } from "@/components/ui/button";
import { Container } from "@/components/ui/container";
import type { UserRole } from "@/generated/prisma/enums";
import { ProductPreview } from "@/features/landing/components/product-preview";
import { ROLE_LABELS, dashboardPathForRole } from "@/lib/roles";

const assurances = [
  { label: "Verified Colleges", icon: ShieldCheck },
  { label: "Instant QR Check-in", icon: Zap },
  { label: "24/7 AI Assistant", icon: Bot },
];

export type HeroSectionProps = {
  user?: {
    name: string;
    role: UserRole;
  } | null;
};

export function HeroSection({ user }: HeroSectionProps = {}) {
  return (
    <section id="top" className="relative overflow-hidden border-b border-line bg-canvas">
      <div className="section-grid pointer-events-none absolute inset-0 opacity-55" />
      <div className="pointer-events-none absolute -left-32 top-12 size-[28rem] rounded-full bg-signal/10 blur-3xl" />
      <div className="pointer-events-none absolute -right-24 top-10 size-[34rem] rounded-full border border-line/70 bg-forest/5" />
      <div className="pointer-events-none absolute -right-10 top-32 size-[20rem] rounded-full border border-line/70" />

      <Container className="relative grid gap-12 py-12 sm:py-16 lg:grid-cols-[0.94fr_1.06fr] lg:items-center lg:gap-14 lg:py-20 xl:gap-20">
        <div className="min-w-0 animate-rise">
          <div className="inline-flex items-center gap-2 rounded-full border border-signal/35 bg-signal-soft/60 px-3.5 py-1.5 text-[11px] font-bold tracking-[0.04em] text-signal-dark dark:text-signal">
            <Zap className="size-3.5" aria-hidden="true" />
            <span>AI-Powered Campus Coordination</span>
          </div>

          <h1 className="mt-6 max-w-[13ch] text-balance font-display text-[clamp(3.1rem,7.2vw,5.75rem)] leading-[0.92] tracking-[-0.04em] text-ink">
            Discover Your
            <span className="mt-1 block bg-gradient-to-r from-[#e11d48] via-[#f97316] to-[#f59e0b] bg-clip-text text-transparent">
              Campus Pulse
            </span>
            <span className="mt-1 block">Today</span>
          </h1>

          <p className="mt-6 max-w-xl text-[15px] leading-7 text-muted sm:text-base">
            Real-time event discovery, instant QR check-in, and AI-powered recommendations across
            students, clubs, colleges, and platform governance.
          </p>

          <form
            action={
              user?.role === "STUDENT"
                ? "/student/discover"
                : user
                  ? dashboardPathForRole(user.role)
                  : "/register"
            }
            method="get"
            className="mt-7 flex max-w-lg flex-col gap-2.5 sm:flex-row"
          >
            <div className="relative flex-1">
              <Search
                aria-hidden="true"
                className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-muted"
              />
              <input
                type="search"
                name="q"
                placeholder="Search campus events, clubs, or workshops…"
                className="h-12 w-full rounded-xl border border-line-strong bg-paper pl-10 pr-4 text-sm text-ink shadow-card placeholder:text-muted/70 focus:border-forest focus:outline-none"
              />
            </div>
            <button
              type="submit"
              className="inline-flex h-12 cursor-pointer items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#e11d48] to-[#f97316] px-6 text-sm font-bold text-white shadow-sm transition-opacity hover:opacity-95"
            >
              <Sparkles className="size-4" aria-hidden="true" />
              <span>{user ? "Explore" : "Get Started"}</span>
            </button>
          </form>

          <div className="mt-5 flex flex-wrap items-center gap-3">
            {user ? (
              <ButtonLink href={dashboardPathForRole(user.role)} variant="outline" size="md">
                Open {ROLE_LABELS[user.role]} workspace
                <ArrowUpRight aria-hidden="true" className="size-4" />
              </ButtonLink>
            ) : (
              <ButtonLink href="/login" variant="outline" size="md">
                Sign in
                <ArrowUpRight aria-hidden="true" className="size-4" />
              </ButtonLink>
            )}
            <ButtonLink href="#platform" variant="ghost" size="md">
              See the platform
              <ArrowDown aria-hidden="true" className="size-4" />
            </ButtonLink>
          </div>

          <ul className="mt-7 flex flex-wrap gap-x-6 gap-y-2.5">
            {assurances.map(({ label, icon: Icon }) => (
              <li
                key={label}
                className="flex items-center gap-1.5 text-[12px] font-medium text-muted"
              >
                <Icon aria-hidden="true" className="size-3.5 text-signal" />
                {label}
              </li>
            ))}
          </ul>

          {user ? (
            <p className="mt-6 border-t border-line pt-4 text-[11px] leading-5 text-muted">
              Signed in as <span className="font-bold text-ink">{user.name}</span> (
              {ROLE_LABELS[user.role]}).{" "}
              <Link
                href="/account"
                className="font-bold text-ink underline decoration-line-strong underline-offset-4 transition-colors hover:text-forest"
              >
                View account
              </Link>{" "}
              or{" "}
              <Link
                href={dashboardPathForRole(user.role)}
                className="font-bold text-forest underline decoration-forest underline-offset-4 transition-colors hover:text-signal-dark"
              >
                Open {ROLE_LABELS[user.role]} workspace →
              </Link>
            </p>
          ) : null}
        </div>

        <div className="relative min-w-0 animate-rise [animation-delay:120ms]">
          <div className="mb-3 flex flex-wrap items-center justify-end gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-line-strong bg-paper/90 px-3 py-1 text-[11px] font-semibold text-ink shadow-card">
              <span className="text-amber-500">★</span> 4.9 Student Rating
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-line-strong bg-paper/90 px-3 py-1 text-[11px] font-semibold text-ink shadow-card">
              <Zap className="size-3 text-signal" aria-hidden="true" /> 4 Connected Portals
            </span>
          </div>
          <ProductPreview />
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[10px] leading-4 text-muted">
            <span>Switch roles above. The preview uses illustrative data.</span>
            <span className="font-semibold text-forest">Every signed-in view is live.</span>
          </div>
        </div>
      </Container>
    </section>
  );
}
