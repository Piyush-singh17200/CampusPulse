import { headers } from "next/headers";

import { env } from "@/config/env";
import { RATE_LIMITS, enforceRateLimit } from "@/server/auth/rate-limit";
import { getClientIp } from "@/server/auth/request-context";
import { getCurrentUser } from "@/server/auth/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_AUDIO_BYTES = 8 * 1024 * 1024;

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) {
    return Response.json({ error: "Authentication required" }, { status: 401 });
  }

  const hdrs = await headers();
  const ip = getClientIp(hdrs);
  await enforceRateLimit(RATE_LIMITS.registrationWriteUser, `${user.id}:${ip}`);

  const groqApiKey = process.env.GROQ_API_KEY?.trim() || env.GROQ_API_KEY?.trim();
  if (!groqApiKey) {
    return Response.json(
      { error: "Voice transcription requires GROQ_API_KEY in this environment." },
      { status: 503 },
    );
  }

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return Response.json({ error: "Invalid audio form data." }, { status: 400 });
  }

  const audioFile = formData.get("audio");
  if (!(audioFile instanceof File) || audioFile.size === 0) {
    return Response.json({ error: "No audio recording was provided." }, { status: 400 });
  }

  if (audioFile.size > MAX_AUDIO_BYTES) {
    return Response.json({ error: "Audio clip must be 8 MB or smaller." }, { status: 400 });
  }

  for (const model of ["whisper-large-v3-turbo", "whisper-large-v3"]) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15_000);
    try {
      const groqForm = new FormData();
      groqForm.append("file", audioFile, audioFile.name || "voice.webm");
      groqForm.append("model", model);
      groqForm.append("response_format", "json");

      const response = await fetch("https://api.groq.com/openai/v1/audio/transcriptions", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${groqApiKey}`,
        },
        body: groqForm,
        signal: controller.signal,
      });

      if (!response.ok) {
        continue;
      }

      const payload = (await response.json()) as { text?: string };
      const text = payload.text?.trim() ?? "";
      if (text) {
        return Response.json({ text }, { status: 200 });
      }
    } catch {
      continue;
    } finally {
      clearTimeout(timer);
    }
  }

  return Response.json(
    { error: "Could not transcribe audio. Please try speaking again or type your question." },
    { status: 502 },
  );
}
