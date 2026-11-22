import { describe, expect, it } from "vitest";
import {
  bucketLabel,
  customRange,
  percentChange,
  relativeTime,
  seatName,
} from "../activityFormat";

describe("activity format helpers", () => {
  it("shows percent change, and null when the previous period was empty", () => {
    expect(percentChange(15, 10)).toBe(50);
    expect(percentChange(5, 10)).toBe(-50);
    expect(percentChange(0, 0)).toBe(0);
    expect(percentChange(3, 0)).toBeNull();
  });

  it("covers whole days in a custom range and stops at now", () => {
    const now = new Date(2026, 10, 21, 12, 0, 0);
    const range = customRange("2026-11-01", "2026-11-30", now);
    expect(range.from.getDate()).toBe(1);
    expect(range.from.getHours()).toBe(0);
    expect(range.to.getTime()).toBe(now.getTime());
  });

  it("labels chart buckets", () => {
    expect(bucketLabel("2026-11-01", "month")).toBe("Nov 2026");
    expect(bucketLabel("2026-11-17", "week", true)).toBe("Week of Nov 17, 2026");
    expect(bucketLabel("2026-11-21", "day")).toBe("Nov 21");
  });

  it("names seats and unknown seats", () => {
    expect(seatName("website admin")).toBe("Website Admin");
    expect(seatName(null)).toBe("Unknown");
  });

  it("describes how long ago a sign-in was", () => {
    const now = new Date("2026-11-21T12:00:00Z");
    expect(relativeTime(null, now)).toBe("Never");
    expect(relativeTime("2026-11-21T11:30:00Z", now)).toBe("30 min ago");
    expect(relativeTime("2026-11-20T12:00:00Z", now)).toBe("1 day ago");
  });
});
