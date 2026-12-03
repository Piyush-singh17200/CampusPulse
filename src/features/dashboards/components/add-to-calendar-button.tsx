"use client";

import { CalendarPlus, ChevronDown, Download, ExternalLink } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { buttonStyles } from "@/components/ui/button";
import { cn } from "@/lib/cn";

function toGoogleCalendarStamp(iso: string): string {
  return new Date(iso)
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}Z$/, "Z");
}

export function AddToCalendarButton({
  eventId,
  title,
  startsAtIso,
  endsAtIso,
  location,
  description,
  size = "md",
}: {
  eventId: string;
  title: string;
  startsAtIso: string;
  endsAtIso: string;
  location: string;
  description?: string | null;
  size?: "sm" | "md";
}) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    }
    window.addEventListener("mousedown", onPointerDown);
    return () => window.removeEventListener("mousedown", onPointerDown);
  }, [open]);

  const googleParams = new URLSearchParams({
    action: "TEMPLATE",
    text: title,
    dates: `${toGoogleCalendarStamp(startsAtIso)}/${toGoogleCalendarStamp(endsAtIso)}`,
    location,
    details: (description?.trim() || "CampusPulse event").slice(0, 800),
  });
  const googleUrl = `https://calendar.google.com/calendar/render?${googleParams.toString()}`;

  return (
    <div ref={containerRef} className="relative inline-block">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        aria-haspopup="menu"
        className={cn(buttonStyles({ variant: "outline", size }), "cursor-pointer gap-1.5")}
      >
        <CalendarPlus className="size-3.5" aria-hidden="true" />
        <span>Add to calendar</span>
        <ChevronDown className="size-3.5 opacity-70" aria-hidden="true" />
      </button>

      {open ? (
        <div
          role="menu"
          className="absolute right-0 z-30 mt-2 w-60 rounded-xl border border-line-strong bg-paper p-1.5 shadow-xl"
        >
          <a
            role="menuitem"
            href={googleUrl}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => setOpen(false)}
            className="flex items-center justify-between gap-2 rounded-lg px-3 py-2 text-xs font-semibold text-ink transition-colors hover:bg-forest-soft/60 hover:text-forest"
          >
            <span>Open in Google Calendar</span>
            <ExternalLink className="size-3.5 shrink-0" aria-hidden="true" />
          </a>
          <a
            role="menuitem"
            href={`/api/calendar/events/${eventId}`}
            onClick={() => setOpen(false)}
            className="flex items-center justify-between gap-2 rounded-lg px-3 py-2 text-xs font-semibold text-ink-soft transition-colors hover:bg-canvas hover:text-ink"
          >
            <span>Download .ics (Apple / Outlook)</span>
            <Download className="size-3.5 shrink-0" aria-hidden="true" />
          </a>
        </div>
      ) : null}
    </div>
  );
}
