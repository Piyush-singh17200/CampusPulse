import type { Metadata } from "next";

import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/states";
import { logoutAction } from "@/features/auth/actions";
import { AuthShell } from "@/features/auth/components/auth-shell";

export const metadata: Metadata = {
  title: "Account unavailable",
  robots: { index: false, follow: false },
};

export default function AccountDisabledPage() {
  return (
    <AuthShell
      eyebrow="Account blocked or suspended"
      title="Your account is currently blocked."
      description="You cannot perform any actions on your portal while your account is suspended or disabled. Please talk to the Super Admin to unblock your account so you can perform future actions."
      asideTitle="Access restricted by administration."
      asideDescription="An automatic notice has been sent to your inbox. Contact the Platform Super Admin or your College Administrator to review and unblock your account."
    >
      <EmptyState
        title="Talk to the Super Admin to unblock your account"
        description="Once the Super Admin reactivates your account, you will be able to sign in and continue using your portal."
        action={
          <form action={logoutAction}>
            <Button type="submit" variant="outline" size="sm">
              Sign out
            </Button>
          </form>
        }
      />
    </AuthShell>
  );
}
