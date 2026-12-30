// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import App from "../src/App";
import { getPublicSharedReport } from "../src/features/share/api";

vi.mock("../src/features/share/api", () => ({
  getPublicSharedReport: vi.fn().mockRejectedValue(new Error("Expired")),
}));

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
  vi.unstubAllGlobals();
});

it("can leave a shared report and revisit it with browser navigation", async () => {
  vi.stubGlobal("scrollTo", vi.fn());
  const path = "/shared/reports/example-token";
  window.history.replaceState(null, "", path);
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: /run an audit/i }));
  expect(window.location.pathname).toBe("/");
  expect(await screen.findByLabelText("Website URL")).toBeTruthy();

  act(() => {
    window.history.replaceState(null, "", path);
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  expect(await screen.findByRole("heading", { name: /no longer available/i })).toBeTruthy();
  expect(getPublicSharedReport).toHaveBeenCalledTimes(2);
});
