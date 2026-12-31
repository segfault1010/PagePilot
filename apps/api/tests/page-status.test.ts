import { expect, it, vi } from "vitest";
import { SupabaseProjectsStore } from "../src/projects/projects-store.js";

it.each(["active", "paused", "archived"] as const)("creates %s pages atomically", async (status) => {
  const rpc = vi.fn().mockResolvedValue({ data: { id: "page", status }, error: null });
  const subscription = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn().mockResolvedValue({ data: null }),
  };
  const store = new SupabaseProjectsStore({ rpc, from: () => subscription } as any);
  vi.spyOn(store, "getProjectById").mockResolvedValue({ id: "project" } as any);
  vi.spyOn(store, "checkMonitoredPageDuplicate").mockResolvedValue(false);
  const page = await store.createMonitoredPage("org", "project", "user", {
    canonicalUrl: "https://example.com/", status,
  });
  expect(page.status).toBe(status);
  expect(rpc).toHaveBeenCalledTimes(1);
  const [procedure, args] = rpc.mock.calls[0];
  expect(procedure).toBe(status === "active" ? "create_monitored_page_atomic" : "create_inactive_monitored_page_atomic");
  expect(args.p_status).toBe(status === "active" ? undefined : status);
});
