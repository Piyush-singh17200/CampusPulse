"use client";

import { LoaderCircle, Send } from "lucide-react";
import { useActionState, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { sendPortalMessageAction } from "@/features/dashboards/actions";
import { ActionMessage } from "@/features/dashboards/components/action-form";
import { initialDashboardActionState } from "@/features/dashboards/types";
import { notifyPortalSync } from "@/lib/portal-sync";

type ComposerRole = "STUDENT" | "CLUB_ADMIN" | "COLLEGE_ADMIN" | "SUPER_ADMIN";

export type ComposerOptions = {
  clubs: Array<{ id: string; name: string }>;
  events: Array<{ id: string; title: string }>;
  users: Array<{ id: string; name: string; email: string; role: string }>;
  colleges: Array<{ id: string; name: string }>;
};

const SCOPE_OPTIONS_BY_ROLE: Record<
  ComposerRole,
  Array<{
    value: string;
    label: string;
    needs?: keyof ComposerOptions;
    defaultCategory: "NOTICE" | "QUERY";
  }>
> = {
  STUDENT: [
    {
      value: "CLUB_LEADS",
      label: "Club Admin (specific club)",
      needs: "clubs",
      defaultCategory: "QUERY",
    },
    { value: "COLLEGE_ADMINS", label: "College Admin", defaultCategory: "QUERY" },
    {
      value: "PLATFORM_SUPPORT",
      label: "Platform Support (Super Admin)",
      defaultCategory: "QUERY",
    },
  ],
  CLUB_ADMIN: [
    {
      value: "EVENT_PARTICIPANTS",
      label: "Event Participants (notice)",
      needs: "events",
      defaultCategory: "NOTICE",
    },
    {
      value: "CLUB_MEMBERS",
      label: "Club Members (notice)",
      needs: "clubs",
      defaultCategory: "NOTICE",
    },
    { value: "COLLEGE_ADMINS", label: "College Admin (query)", defaultCategory: "QUERY" },
    { value: "PLATFORM_SUPPORT", label: "Platform Support (query)", defaultCategory: "QUERY" },
  ],
  COLLEGE_ADMIN: [
    {
      value: "COLLEGE_STUDENTS",
      label: "All Students in College (notice)",
      defaultCategory: "NOTICE",
    },
    {
      value: "COLLEGE_CLUBS",
      label: "All Club Admins in College (notice)",
      defaultCategory: "NOTICE",
    },
    {
      value: "CLUB_LEADS",
      label: "Specific Club Leads (notice)",
      needs: "clubs",
      defaultCategory: "NOTICE",
    },
    {
      value: "USER_ONE",
      label: "Specific User in College",
      needs: "users",
      defaultCategory: "NOTICE",
    },
    { value: "PLATFORM_SUPPORT", label: "Super Admin (query)", defaultCategory: "QUERY" },
  ],
  SUPER_ADMIN: [
    { value: "ALL_ADMINS", label: "All College Admins (notice)", defaultCategory: "NOTICE" },
    { value: "ALL_CLUBS", label: "All Club Admins (notice)", defaultCategory: "NOTICE" },
    { value: "ALL_STUDENTS", label: "All Students (broadcast)", defaultCategory: "NOTICE" },
    {
      value: "COLLEGE_STUDENTS",
      label: "Students of a College",
      needs: "colleges",
      defaultCategory: "NOTICE",
    },
    {
      value: "CLUB_LEADS",
      label: "Specific Club Leads",
      needs: "clubs",
      defaultCategory: "NOTICE",
    },
    { value: "USER_ONE", label: "Specific User", needs: "users", defaultCategory: "NOTICE" },
  ],
};

export function PortalMessageComposer({
  role,
  options,
}: {
  role: ComposerRole;
  options: ComposerOptions;
}) {
  const scopeOptions = SCOPE_OPTIONS_BY_ROLE[role];
  const [scope, setScope] = useState(scopeOptions[0]?.value ?? "COLLEGE_ADMINS");
  const formRef = useRef<HTMLFormElement>(null);
  const [state, formAction, pending] = useActionState(
    async (prev: typeof initialDashboardActionState, formData: FormData) => {
      const result = await sendPortalMessageAction(prev, formData);
      if (result.status === "success") {
        formRef.current?.reset();
        notifyPortalSync();
      }
      return result;
    },
    initialDashboardActionState,
  );

  const activeSpec = scopeOptions.find((item) => item.value === scope) ?? scopeOptions[0];
  const needs = activeSpec?.needs;

  return (
    <form ref={formRef} action={formAction} className="space-y-3">
      <input type="hidden" name="category" value={activeSpec?.defaultCategory ?? "NOTICE"} />

      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block">
          <span className="text-[11px] font-semibold text-ink-soft">Recipient / Audience</span>
          <select
            name="scope"
            value={scope}
            onChange={(event) => setScope(event.target.value)}
            className="mt-1 h-10 w-full rounded-md border border-line-strong bg-paper px-3 text-xs font-semibold text-ink focus:border-forest focus:outline-none"
          >
            {scopeOptions.map((item) => (
              <option key={item.value} value={item.value}>
                {item.label}
              </option>
            ))}
          </select>
        </label>

        {needs ? (
          <label className="block">
            <span className="text-[11px] font-semibold text-ink-soft">Select target</span>
            <select
              name="targetId"
              required
              defaultValue=""
              className="mt-1 h-10 w-full rounded-md border border-line-strong bg-paper px-3 text-xs text-ink focus:border-forest focus:outline-none"
            >
              <option value="" disabled>
                Choose target...
              </option>
              {needs === "clubs"
                ? options.clubs.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))
                : null}
              {needs === "events"
                ? options.events.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.title}
                    </option>
                  ))
                : null}
              {needs === "colleges"
                ? options.colleges.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))
                : null}
              {needs === "users"
                ? options.users.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name} ({u.role}) · {u.email}
                    </option>
                  ))
                : null}
            </select>
          </label>
        ) : (
          <label className="block">
            <span className="text-[11px] font-semibold text-ink-soft">Subject</span>
            <input
              name="subject"
              required
              minLength={3}
              maxLength={160}
              placeholder="e.g. Schedule update or question"
              className="mt-1 h-10 w-full rounded-md border border-line-strong bg-paper px-3 text-xs text-ink focus:border-forest focus:outline-none"
            />
          </label>
        )}
      </div>

      {needs ? (
        <label className="block">
          <span className="text-[11px] font-semibold text-ink-soft">Subject</span>
          <input
            name="subject"
            required
            minLength={3}
            maxLength={160}
            placeholder="e.g. Schedule update or question"
            className="mt-1 h-10 w-full rounded-md border border-line-strong bg-paper px-3 text-xs text-ink focus:border-forest focus:outline-none"
          />
        </label>
      ) : null}

      <label className="block">
        <span className="text-[11px] font-semibold text-ink-soft">Message</span>
        <textarea
          name="body"
          required
          rows={3}
          minLength={3}
          maxLength={2000}
          placeholder="Write your notice, message, or query..."
          className="mt-1 w-full rounded-md border border-line-strong bg-paper px-3 py-2 text-xs text-ink focus:border-forest focus:outline-none"
        />
      </label>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <ActionMessage state={state} />
        <Button type="submit" size="sm" variant="signal" disabled={pending}>
          {pending ? (
            <>
              <LoaderCircle className="size-3.5 animate-spin" />
              Sending…
            </>
          ) : (
            <>
              <Send className="size-3.5" />
              Send message
            </>
          )}
        </Button>
      </div>
    </form>
  );
}
