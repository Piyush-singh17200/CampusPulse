"use client";

import { LoaderCircle, Send } from "lucide-react";
import { useActionState } from "react";

import { Button } from "@/components/ui/button";
import { Field, Input, Textarea } from "@/components/ui/field";
import { ActionMessage } from "@/features/dashboards/components/action-form";
import {
  initialDashboardActionState,
  type DashboardActionState,
} from "@/features/dashboards/types";
import { notifyPortalSync } from "@/lib/portal-sync";

type SendNotificationAction = (
  previous: DashboardActionState,
  formData: FormData,
) => Promise<DashboardActionState>;

export function PlatformMessageForm({
  action,
  targetOptions,
  titlePlaceholder = "Platform announcement or notice",
  bodyPlaceholder = "Write clear information for the selected recipients…",
  submitLabel = "Send notification",
  compact = false,
}: {
  action: SendNotificationAction;
  targetOptions: {
    value: string;
    label: string;
    targetType: string;
    targetUserId?: string;
    targetCollegeId?: string;
    targetClubId?: string;
  }[];
  titlePlaceholder?: string;
  bodyPlaceholder?: string;
  submitLabel?: string;
  compact?: boolean;
}) {
  const [state, formAction, pending] = useActionState(
    async (prev: DashboardActionState, formData: FormData) => {
      const selectedKey = String(formData.get("targetKey") ?? "");
      const matched = targetOptions.find((o) => o.value === selectedKey) ?? targetOptions[0];
      if (matched) {
        formData.set("targetType", matched.targetType);
        if (matched.targetUserId) formData.set("targetUserId", matched.targetUserId);
        if (matched.targetCollegeId) formData.set("targetCollegeId", matched.targetCollegeId);
        if (matched.targetClubId) formData.set("targetClubId", matched.targetClubId);
      }
      const result = await action(prev, formData);
      if (result.status === "success") {
        notifyPortalSync();
      }
      return result;
    },
    initialDashboardActionState,
  );

  return (
    <form action={formAction} className="space-y-4">
      {targetOptions.length > 1 ? (
        <label className="block">
          <span className="text-[11px] font-semibold text-ink-soft">Recipient group</span>
          <select
            name="targetKey"
            defaultValue={targetOptions[0]?.value}
            disabled={pending}
            className="mt-1 h-10 w-full rounded-md border border-line-strong bg-paper px-3 text-[13px] font-semibold text-ink outline-none focus:border-forest focus:ring-2 focus:ring-forest/15"
          >
            {targetOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <input type="hidden" name="targetKey" value={targetOptions[0]?.value ?? ""} />
      )}

      <Field id={`msg-title-${targetOptions[0]?.value ?? "default"}`} label="Subject" required>
        <Input
          id={`msg-title-${targetOptions[0]?.value ?? "default"}`}
          name="title"
          required
          minLength={3}
          maxLength={120}
          disabled={pending}
          placeholder={titlePlaceholder}
        />
      </Field>

      <Field id={`msg-body-${targetOptions[0]?.value ?? "default"}`} label="Message" required>
        <Textarea
          id={`msg-body-${targetOptions[0]?.value ?? "default"}`}
          name="body"
          required
          minLength={5}
          maxLength={1_000}
          rows={compact ? 2 : 3}
          disabled={pending}
          placeholder={bodyPlaceholder}
        />
      </Field>

      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" variant="signal" size="sm" disabled={pending}>
          {pending ? (
            <LoaderCircle aria-hidden="true" className="size-3.5 animate-spin" />
          ) : (
            <Send aria-hidden="true" className="size-3.5" />
          )}
          {pending ? "Sending…" : submitLabel}
        </Button>
        <ActionMessage state={state} />
      </div>
    </form>
  );
}
