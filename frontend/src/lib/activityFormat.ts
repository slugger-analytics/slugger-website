/**
 * Formatting and date-range helpers for the Site Activity page.
 */

import { seatLabel, SEATS, type AccountSeat } from "./accountPermissions";
import type { ActivityBucket } from "@/api/activity";

const DAY_MS = 24 * 60 * 60 * 1000;

export type RangePreset = "7d" | "30d" | "90d" | "1y" | "custom";

export const RANGE_PRESETS: { id: RangePreset; label: string; days: number }[] = [
  { id: "7d", label: "7 days", days: 7 },
  { id: "30d", label: "30 days", days: 30 },
  { id: "90d", label: "90 days", days: 90 },
  { id: "1y", label: "1 year", days: 365 },
];

/** yyyy-mm-dd in the viewer's local time, for <input type="date">. */
export function toDateInput(date: Date) {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Start of the first day to end of the last day, in local time, capped at now. */
export function customRange(fromInput: string, toInput: string, now = new Date()) {
  const from = new Date(`${fromInput}T00:00:00`);
  const end = new Date(`${toInput}T23:59:59.999`);
  const to = end > now ? now : end;
  return { from, to, days: Math.max(1, Math.ceil((to.getTime() - from.getTime()) / DAY_MS)) };
}

export function presetRange(days: number, now = new Date()) {
  return { from: new Date(now.getTime() - days * DAY_MS), to: now, days };
}

/** Chart axis label for a "YYYY-MM-DD" bucket from the API. */
export function bucketLabel(bucket: string, size: ActivityBucket, long = false) {
  const [y, m, d] = bucket.split("-").map(Number);
  const date = new Date(y, m - 1, d);
  if (size === "month") {
    return date.toLocaleDateString("en-US", { month: long ? "long" : "short", year: "numeric" });
  }
  const day = date.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  if (size === "week") return long ? `Week of ${day}, ${y}` : day;
  return long ? date.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric" }) : day;
}

/** Percent change from the previous period, or null when there is nothing to compare. */
export function percentChange(current: number, previous: number): number | null {
  if (previous === 0) return current === 0 ? 0 : null;
  return Math.round(((current - previous) / previous) * 100);
}

export function seatName(seat: string | null | undefined) {
  if (!seat || seat === "unknown") return "Unknown";
  return Object.values(SEATS).includes(seat as AccountSeat) ? seatLabel(seat as AccountSeat) : seat;
}

export function relativeTime(value: string | null | undefined, now = new Date()) {
  if (!value) return "Never";
  const then = new Date(value);
  if (Number.isNaN(then.getTime())) return "Unknown";
  const seconds = Math.round((now.getTime() - then.getTime()) / 1000);
  if (seconds < 60) return "Just now";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} hr ago`;
  const days = Math.round(hours / 24);
  if (days < 30) return `${days} day${days === 1 ? "" : "s"} ago`;
  return then.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

export function fullTime(value: string | null | undefined) {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? ""
    : date.toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" });
}
