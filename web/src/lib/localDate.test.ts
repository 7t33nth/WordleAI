import { describe, expect, it } from "vitest";
import {
  addDays,
  dayNumber,
  daysBetween,
  isValidDateKey,
  localDateKey,
  localDateKeyFromIso,
  millisecondsUntilNextLocalMidnight,
  parseDateKey,
} from "./localDate";

describe("localDateKey", () => {
  it("uses the device local calendar around local midnight", () => {
    expect(localDateKey(new Date(2026, 0, 5, 0, 0, 1))).toBe("2026-01-05");
    expect(localDateKey(new Date(2026, 0, 5, 23, 59, 59))).toBe("2026-01-05");
    expect(localDateKey(new Date(2026, 0, 6, 0, 0, 1))).toBe("2026-01-06");
  });

  it("does not use the UTC date for a local timestamp", () => {
    const local = new Date(2026, 0, 1, 0, 30);
    const iso = local.toISOString();
    expect(localDateKeyFromIso(iso)).toBe(localDateKey(local));
  });

  it("returns null for an unparsable timestamp", () => {
    expect(localDateKeyFromIso("not a date")).toBeNull();
  });
});

describe("date keys", () => {
  it("validates real calendar dates", () => {
    expect(isValidDateKey("2026-02-28")).toBe(true);
    expect(isValidDateKey("2024-02-29")).toBe(true);
    expect(isValidDateKey("2026-02-30")).toBe(false);
    expect(isValidDateKey("2026-13-01")).toBe(false);
    expect(isValidDateKey("06-01-2026")).toBe(false);
    expect(parseDateKey("2026-01-05")).toEqual({ year: 2026, month: 1, day: 5 });
  });

  it("counts civil days independently of the time zone", () => {
    expect(dayNumber("2026-01-01")).not.toBeNull();
    expect(dayNumber("2026-01-02")! - dayNumber("2026-01-01")!).toBe(1);
    expect(daysBetween("2026-01-01", "2026-01-03")).toBe(2);
  });

  it("adds days across month and year boundaries", () => {
    expect(addDays("2026-01-31", 1)).toBe("2026-02-01");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
    expect(addDays("2024-02-28", 1)).toBe("2024-02-29");
  });
});

describe("millisecondsUntilNextLocalMidnight", () => {
  it("returns a positive delay below one day", () => {
    const now = new Date(2026, 0, 5, 23, 59, 0);
    const delay = millisecondsUntilNextLocalMidnight(now);
    expect(delay).toBeGreaterThanOrEqual(1_000);
    expect(delay).toBeLessThanOrEqual(86_401_000);
    const target = new Date(now.getTime() + delay);
    expect(localDateKey(target)).toBe("2026-01-06");
  });
});
