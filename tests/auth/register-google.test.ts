import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({
    get: () => undefined,
    set: () => undefined,
    delete: () => undefined,
  }),
}));

vi.mock("next/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next/server")>();
  return {
    ...actual,
    connection: async () => undefined,
  };
});

import RegisterPage from "@/app/(auth)/register/page";
import { LoginForm } from "@/features/auth/components/login-form";
import { RegisterForm } from "@/features/auth/components/register-form";
import { authClient } from "@/lib/auth-client";
import { createAuthInstance } from "@/server/auth/auth";
import { verifyPassword } from "@/server/auth/password";
import { registerStudent } from "@/server/auth/registration";
import { prisma } from "@/server/db/client";
import { resetDatabase } from "@tests/helpers/db";
import { createCollege } from "@tests/helpers/factories";

beforeEach(async () => {
  await resetDatabase();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Create Account page Google sign-up integration", () => {
  it("renders Continue with Google, OR divider, and the preserved registration form", async () => {
    const college = await createCollege({
      name: "Riverdale Institute of Technology",
      shortName: "RIT",
      status: "ACTIVE",
    });

    const pageElement = await RegisterPage();
    const html = renderToStaticMarkup(pageElement);

    const googleIndex = html.indexOf("Continue with Google");
    const dividerIndex = html.indexOf(">OR<");
    const formIndex = html.indexOf("<form");

    expect(googleIndex).toBeGreaterThan(-1);
    expect(dividerIndex).toBeGreaterThan(googleIndex);
    expect(formIndex).toBeGreaterThan(dividerIndex);

    expect(html).toContain('name="name"');
    expect(html).toContain('name="email"');
    expect(html).toContain('name="collegeId"');
    expect(html).toContain("Riverdale Institute of Technology (RIT)");
    expect(html).toContain('name="password"');
    expect(html).toContain('name="confirmPassword"');
    expect(html).toContain(
      "At least 12 characters, including upper and lowercase letters, a number, and a symbol.",
    );
    expect(html).toContain("Create student account");
    expect(html).toContain('href="/login"');
    expect(college.id).toBeTruthy();
  });

  it("reuses the identical GoogleAuthButton component between login and registration", () => {
    const colleges = [
      { id: "11111111-1111-4111-8111-111111111111", name: "Campus U", shortName: "CU" },
    ];
    const registerHtml = renderToStaticMarkup(
      React.createElement(RegisterForm, { colleges, googleConfigured: true }),
    );
    const loginHtml = renderToStaticMarkup(
      React.createElement(LoginForm, { googleConfigured: true }),
    );

    const googleButtonPattern = /<button type="button"[^>]*>.*?Continue with Google.*?<\/button>/;
    const registerButtonMatch = googleButtonPattern.exec(registerHtml);
    const loginButtonMatch = googleButtonPattern.exec(loginHtml);

    expect(registerButtonMatch?.[0]).toBeTruthy();
    expect(loginButtonMatch?.[0]).toBeTruthy();
    expect(registerButtonMatch?.[0]).toBe(loginButtonMatch?.[0]);
    expect(registerHtml).toContain(">OR<");
    expect(loginHtml).toContain("Or sign in with email");
  });

  it("initiates Google OAuth via authClient with select_account prompt and callback redirect", async () => {
    const origin = "http://localhost:3000";
    const googleAuth = createAuthInstance({
      baseURL: origin,
      google: {
        clientId: "test-google-client-id.apps.googleusercontent.com",
        clientSecret: "test-google-client-secret",
      },
    });

    const customFetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const requestUrl =
        input instanceof Request ? input.url : typeof input === "string" ? input : input.toString();
      const normalizedUrl = requestUrl.startsWith("/") ? `${origin}${requestUrl}` : requestUrl;
      const parsed = new URL(normalizedUrl);
      const headers = new Headers(input instanceof Request ? input.headers : init?.headers);
      headers.set("origin", origin);

      expect(parsed.pathname).toBe("/api/auth/sign-in/social");
      return googleAuth.handler(
        new Request(normalizedUrl, {
          method: init?.method ?? (input instanceof Request ? input.method : "POST"),
          headers,
          body: init?.body,
        }),
      );
    });

    const response = await authClient.signIn.social(
      {
        provider: "google",
        callbackURL: "/auth/redirect",
        newUserCallbackURL: "/auth/redirect",
        errorCallbackURL: "/login",
      },
      {
        customFetchImpl,
      },
    );

    expect(customFetchImpl).toHaveBeenCalledTimes(1);
    expect(response.error).toBeNull();
    expect(response.data?.url).toBeTruthy();

    const authUrl = new URL(response.data!.url!);
    expect(authUrl.origin).toBe("https://accounts.google.com");
    expect(authUrl.searchParams.get("redirect_uri")).toBe(`${origin}/api/auth/callback/google`);
    expect(authUrl.searchParams.get("prompt")).toBe("select_account");
  });

  it("preserves email/password student registration and blocks self-assigned privileged roles", async () => {
    const college = await createCollege({ primaryDomain: "students.edu" });

    const created = await registerStudent({
      name: "Priya Sharma",
      email: "priya.sharma@students.edu",
      password: "CampusPulse!2026",
      collegeId: college.id,
      role: "SUPER_ADMIN",
    });

    const dbUser = await prisma.user.findUniqueOrThrow({
      where: { id: created.user.id },
      include: { accounts: true, studentProfile: true },
    });

    expect(dbUser.role).toBe("STUDENT");
    expect(dbUser.collegeId).toBe(college.id);
    expect(dbUser.studentProfile?.collegeId).toBe(college.id);
    expect(dbUser.accounts[0]?.providerId).toBe("credential");
    await expect(verifyPassword(dbUser.accounts[0]!.password!, "CampusPulse!2026")).resolves.toBe(
      true,
    );
  });
});
