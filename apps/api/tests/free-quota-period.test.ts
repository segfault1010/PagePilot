import { afterEach, expect, it, vi } from "vitest";
import { defaultFreeSubscription } from "../src/billing/supabase-billing-store.js";

afterEach(() => { vi.useRealTimers(); });

it.each([
  ["2026-12-31T23:59:59Z", "2026-12-01", "2027-01-01"],
  ["2028-02-29T08:15:00Z", "2028-02-01", "2028-03-01"],
  ["2027-01-01T00:00:00Z", "2027-01-01", "2027-02-01"],
])("uses the database's UTC quota period on %s", (now, start, end) => {
  vi.useFakeTimers().setSystemTime(new Date(now));
  const free = defaultFreeSubscription("org");
  expect(free.currentPeriodStart).toBe(start + "T00:00:00.000Z");
  expect(free.currentPeriodEnd).toBe(end + "T00:00:00.000Z");
});
