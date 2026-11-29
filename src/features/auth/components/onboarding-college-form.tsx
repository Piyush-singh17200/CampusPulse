"use client";

import { useActionState } from "react";

import { Field, Select } from "@/components/ui/field";
import { completeGoogleOnboardingAction } from "@/features/auth/actions";
import { FormMessage, SubmitButton } from "@/features/auth/components/form-feedback";
import type { CollegeOption } from "@/features/auth/components/register-form";
import { initialAuthState } from "@/features/auth/types";

export function OnboardingCollegeForm({ colleges }: { colleges: CollegeOption[] }) {
  const [state, formAction, pending] = useActionState(
    completeGoogleOnboardingAction,
    initialAuthState,
  );
  const errors = state.fieldErrors;
  const unavailable = colleges.length === 0;

  return (
    <form action={formAction} className="space-y-5" noValidate>
      <FormMessage state={state} />

      {unavailable ? (
        <div className="rounded-md border border-line bg-paper-dim px-3.5 py-3 text-[13px] leading-5 text-muted">
          No active colleges are configured yet. Please contact your campus or platform
          administrator.
        </div>
      ) : null}

      <Field id="collegeId" label="College" error={errors?.collegeId?.[0]} required>
        <Select
          id="collegeId"
          name="collegeId"
          required
          defaultValue=""
          invalid={Boolean(errors?.collegeId)}
          aria-describedby={errors?.collegeId ? "collegeId-error" : undefined}
          disabled={unavailable}
        >
          <option value="" disabled>
            Select your college
          </option>
          {colleges.map((college) => (
            <option key={college.id} value={college.id}>
              {college.name}
              {college.shortName ? ` (${college.shortName})` : ""}
            </option>
          ))}
        </Select>
      </Field>

      <SubmitButton pending={pending || unavailable}>
        {pending ? "Finishing setup…" : "Continue to student dashboard"}
      </SubmitButton>
    </form>
  );
}
