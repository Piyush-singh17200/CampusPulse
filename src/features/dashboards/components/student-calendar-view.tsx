"use client";

import { AlertTriangle, CalendarDays, ExternalLink, MapPin, X } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";

import { StatusBadge } from "@/components/dashboard/status-badge";
import { Button, buttonStyles } from "@/components/ui/button";
import { AddToCalendarButton } from "@/features/dashboards/components/add-to-calendar-button";
import { cn } from "@/lib/cn";

export type CalendarEventItem = {
  registrationId: string;
  status: string;
  eventId: string;
  title: string;
  startsAtIso: string;
  endsAtIso: string;
  dateKey: string;
  startTimeLabel: string;
  dateRangeLabel: string;
  clubName: string;
  venueLabel: string;
  isOnline: boolean;
  isUpcoming: boolean;
  hasConflict: boolean;
  conflictWithTitles: string[];
};

type ViewMode = "month" | "agenda" | "upcoming";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function monthTitle(year: number, monthIndex: number): string {
  return new Date(Date.UTC(year, monthIndex, 1)).toLocaleDateString("en-US", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

function buildMonthGrid(year: number, monthIndex: number) {
  const firstDay = new Date(Date.UTC(year, monthIndex, 1));
  const startOffset = (firstDay.getUTCDay() + 6) % 7; // Monday = 0
  const daysInMonth = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
  const cells: Array<{ dateKey: string | null; dayNumber: number | null }> = [];

  for (let i = 0; i < startOffset; i += 1) {
    cells.push({ dateKey: null, dayNumber: null });
  }
  for (let day = 1; day <= daysInMonth; day += 1) {
    const mm = String(monthIndex + 1).padStart(2, "0");
    const dd = String(day).padStart(2, "0");
    cells.push({ dateKey: `${year}-${mm}-${dd}`, dayNumber: day });
  }
  while (cells.length % 7 !== 0) {
    cells.push({ dateKey: null, dayNumber: null });
  }
  return cells;
}

export function StudentCalendarView({
  items,
  timezone,
}: {
  items: CalendarEventItem[];
  timezone: string;
}) {
  const initialDate = useMemo(() => {
    const firstUpcoming = items.find((i) => i.isUpcoming);
    const ref = firstUpcoming
      ? new Date(firstUpcoming.startsAtIso)
      : items[0]
        ? new Date(items[0].startsAtIso)
        : new Date("2026-01-01T00:00:00Z");
    return { year: ref.getUTCFullYear(), month: ref.getUTCMonth() };
  }, [items]);

  const [view, setView] = useState<ViewMode>("month");
  const [cursor, setCursor] = useState(initialDate);
  const [selected, setSelected] = useState<CalendarEventItem | null>(null);

  const itemsByDate = useMemo(() => {
    const map = new Map<string, CalendarEventItem[]>();
    for (const item of items) {
      const list = map.get(item.dateKey) ?? [];
      list.push(item);
      map.set(item.dateKey, list);
    }
    return map;
  }, [items]);

  const cells = useMemo(() => buildMonthGrid(cursor.year, cursor.month), [cursor]);
  const upcomingItems = useMemo(() => items.filter((item) => item.isUpcoming), [items]);

  function stepMonth(delta: number) {
    setCursor((prev) => {
      const next = new Date(Date.UTC(prev.year, prev.month + delta, 1));
      return { year: next.getUTCFullYear(), month: next.getUTCMonth() };
    });
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-paper p-3 shadow-card">
        <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Calendar view">
          {(
            [
              ["month", "Month"],
              ["agenda", "Agenda"],
              ["upcoming", "Upcoming"],
            ] as const
          ).map(([mode, label]) => (
            <button
              key={mode}
              type="button"
              role="tab"
              aria-selected={view === mode}
              onClick={() => setView(mode)}
              className={cn(
                "cursor-pointer rounded-md px-3 py-1.5 text-xs font-semibold transition-colors",
                view === mode
                  ? "bg-forest text-paper"
                  : "text-ink-soft hover:bg-canvas hover:text-ink",
              )}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2 text-xs text-muted">
          <span>Timezone: {timezone}</span>
          {view === "month" ? (
            <div className="flex items-center gap-1.5">
              <Button type="button" variant="outline" size="sm" onClick={() => stepMonth(-1)}>
                Prev
              </Button>
              <span className="min-w-28 text-center font-bold text-ink">
                {monthTitle(cursor.year, cursor.month)}
              </span>
              <Button type="button" variant="outline" size="sm" onClick={() => stepMonth(1)}>
                Next
              </Button>
            </div>
          ) : null}
        </div>
      </div>

      {view === "month" ? (
        <div className="overflow-x-auto rounded-xl border border-line bg-paper shadow-card">
          <div className="grid min-w-[720px] grid-cols-7 border-b border-line bg-canvas/60">
            {WEEKDAYS.map((day) => (
              <div
                key={day}
                className="px-3 py-2 text-[10px] font-bold uppercase tracking-[0.14em] text-muted"
              >
                {day}
              </div>
            ))}
          </div>
          <div className="grid min-w-[720px] grid-cols-7 divide-x divide-y divide-line">
            {cells.map((cell, index) => {
              const dayEvents = cell.dateKey ? (itemsByDate.get(cell.dateKey) ?? []) : [];
              return (
                <div
                  key={cell.dateKey ?? `empty-${index}`}
                  className={cn("min-h-28 p-2", cell.dateKey ? "bg-paper" : "bg-canvas/40")}
                >
                  {cell.dayNumber ? (
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-ink">{cell.dayNumber}</span>
                      {dayEvents.some((e) => e.hasConflict) ? (
                        <span
                          title="Schedule overlap detected"
                          className="inline-flex items-center gap-0.5 rounded bg-signal-soft px-1.5 py-0.5 text-[10px] font-bold text-signal"
                        >
                          <AlertTriangle className="size-2.5" />
                          Overlap
                        </span>
                      ) : null}
                    </div>
                  ) : null}
                  <div className="mt-1.5 space-y-1">
                    {dayEvents.map((ev) => (
                      <button
                        key={ev.registrationId}
                        type="button"
                        onClick={() => setSelected(ev)}
                        className={cn(
                          "block w-full cursor-pointer truncate rounded px-2 py-1 text-left text-[11px] font-semibold transition-opacity hover:opacity-85",
                          ev.status === "WAITLISTED"
                            ? "bg-signal-soft text-signal"
                            : ev.status === "ATTENDED"
                              ? "bg-ink text-paper"
                              : "bg-forest-soft text-forest",
                        )}
                      >
                        {ev.startTimeLabel} · {ev.title}
                      </button>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="divide-y divide-line rounded-xl border border-line bg-paper shadow-card">
          {(view === "upcoming" ? upcomingItems : items).length ? (
            (view === "upcoming" ? upcomingItems : items).map((ev) => (
              <div
                key={ev.registrationId}
                className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setSelected(ev)}
                      className="cursor-pointer text-left text-[14px] font-bold text-ink hover:text-forest"
                    >
                      {ev.title}
                    </button>
                    {ev.hasConflict ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-signal-soft px-2 py-0.5 text-[11px] font-semibold text-signal">
                        <AlertTriangle className="size-3" />
                        Overlaps with {ev.conflictWithTitles.join(", ")}
                      </span>
                    ) : null}
                  </div>
                  <p className="mt-1 text-xs text-muted">
                    {ev.dateRangeLabel} · {ev.clubName} · {ev.venueLabel}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <StatusBadge status={ev.status} />
                  <Button type="button" variant="outline" size="sm" onClick={() => setSelected(ev)}>
                    Inspect
                  </Button>
                </div>
              </div>
            ))
          ) : (
            <p className="p-6 text-sm text-muted">No events in this view.</p>
          )}
        </div>
      )}

      {selected ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={selected.title}
          className="fixed inset-0 z-50 flex items-end justify-center bg-ink/40 p-4 sm:items-center"
        >
          <div className="w-full max-w-lg rounded-2xl border border-line bg-paper p-6 shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-forest">
                  {selected.clubName}
                </p>
                <h2 className="mt-1 text-lg font-bold text-ink">{selected.title}</h2>
              </div>
              <button
                type="button"
                onClick={() => setSelected(null)}
                aria-label="Close event drawer"
                className="cursor-pointer rounded-md p-1.5 text-muted hover:bg-canvas hover:text-ink"
              >
                <X className="size-4" />
              </button>
            </div>

            <div className="mt-4 space-y-2.5 text-sm text-ink-soft">
              <p className="flex items-center gap-2">
                <CalendarDays className="size-4 text-forest" />
                <span>{selected.dateRangeLabel}</span>
              </p>
              <p className="flex items-center gap-2">
                <MapPin className="size-4 text-forest" />
                <span>{selected.venueLabel}</span>
              </p>
              <div className="pt-1">
                <StatusBadge status={selected.status} />
              </div>
              {selected.hasConflict ? (
                <p className="rounded-lg border border-signal/30 bg-signal-soft/70 px-3 py-2 text-xs text-ink">
                  Schedule conflict: overlaps with {selected.conflictWithTitles.join(", ")}.
                </p>
              ) : null}
            </div>

            <div className="mt-6 flex flex-wrap justify-end gap-2">
              <AddToCalendarButton
                eventId={selected.eventId}
                title={selected.title}
                startsAtIso={selected.startsAtIso}
                endsAtIso={selected.endsAtIso}
                location={selected.venueLabel}
                size="sm"
              />
              <Link
                href={`/student/events/${selected.eventId}`}
                className={buttonStyles({ size: "sm" })}
              >
                Open event
                <ExternalLink className="size-3.5" />
              </Link>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
