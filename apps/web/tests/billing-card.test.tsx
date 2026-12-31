// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { BillingOverviewResponse } from "@pagepilot/contracts";
import { PLAN_LIMITS } from "@pagepilot/contracts";
import { BillingSettingsCard } from "../src/features/billing/components/billing-settings-card";
import { QuotaLimitModal } from "../src/features/billing/components/quota-limit-modal";
import * as billingApi from "../src/features/billing/api";

vi.mock("../src/features/billing/api");

describe("Billing UI Components", () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  const mockOverview: BillingOverviewResponse = {
    subscription: {
      id: "sub-uuid-1",
      organizationId: "org-uuid-1",
      stripeCustomerId: "cus_123",
      stripeSubscriptionId: "sub_123",
      planId: "free",
      status: "active",
      currentPeriodStart: "2026-09-01T00:00:00.000Z",
      currentPeriodEnd: "2026-10-01T00:00:00.000Z",
      cancelAtPeriodEnd: false,
      gracePeriodUntil: null,
      stripeEventCreatedAt: "2026-09-01T00:00:00.000Z",
      createdAt: "2026-09-01T00:00:00.000Z",
      updatedAt: "2026-09-01T00:00:00.000Z",
    },
    limits: PLAN_LIMITS.free,
    usage: {
      activePagesCount: 1,
      monthlyAuditRunsCount: 8,
      periodStart: "2026-09-01T00:00:00.000Z",
      periodEnd: "2026-10-01T00:00:00.000Z",
    },
    isPastDue: false,
    isGracePeriodActive: false,
    daysRemainingInGracePeriod: null,
  };

  describe("BillingSettingsCard", () => {
    it("renders loading skeleton initially and loads billing overview", async () => {
      vi.mocked(billingApi.getBillingOverview).mockResolvedValue(mockOverview);

      render(<BillingSettingsCard userRole="owner" />);

      expect(screen.getByTestId("billing-loading")).toBeDefined();

      await waitFor(() => {
        expect(screen.getByTestId("billing-settings-card")).toBeDefined();
      });

      // Verifies usage statistics rendered
      expect(screen.getByTestId("pages-count-text").textContent).toContain("1 / 1 active");
      expect(screen.getByTestId("audits-count-text").textContent).toContain("8 / 10 runs");
      expect(screen.getByText(/Failed audits give it back/)).toBeDefined();
      expect(screen.getByText("Select Pro Plan")).toBeDefined();
      expect(screen.getByText("Select Team Plan")).toBeDefined();
    });

    it("displays past-due warning banner when grace period is active", async () => {
      const pastDueOverview: BillingOverviewResponse = {
        ...mockOverview,
        subscription: {
          ...mockOverview.subscription,
          planId: "pro",
          status: "past_due",
        },
        limits: PLAN_LIMITS.pro,
        isPastDue: true,
        isGracePeriodActive: true,
        daysRemainingInGracePeriod: 5,
      };

      vi.mocked(billingApi.getBillingOverview).mockResolvedValue(pastDueOverview);

      render(<BillingSettingsCard userRole="owner" />);

      await waitFor(() => {
        expect(screen.getByTestId("grace-period-banner")).toBeDefined();
      });

      expect(screen.getByText(/Subscription Payment Past Due/i)).toBeDefined();
      expect(screen.getByText(/day\(s\) remaining in your grace period/i)).toBeDefined();
    });

    it("restricts billing upgrade actions for viewer role", async () => {
      vi.mocked(billingApi.getBillingOverview).mockResolvedValue(mockOverview);

      render(<BillingSettingsCard userRole="viewer" />);

      await waitFor(() => {
        expect(screen.getByTestId("billing-settings-card")).toBeDefined();
      });

      // Viewers should see the read-only notice
      expect(
        screen.getByText(/Only workspace owners and administrators can change subscription tiers/i),
      ).toBeDefined();

      // Upgrade buttons must not be present
      expect(screen.queryByText("Upgrade to Pro")).toBeNull();
    });
  });

  describe("QuotaLimitModal", () => {
    it("renders pages limit modal with upgrade CTA for admins", () => {
      const handleClose = vi.fn();
      render(
        <QuotaLimitModal
          isOpen={true}
          type="pages"
          message="Plan page limit exceeded."
          onClose={handleClose}
          canManageBilling={true}
        />,
      );

      expect(screen.getByText("Monitored Page Limit Reached")).toBeDefined();
      expect(screen.getByText("Plan page limit exceeded.")).toBeDefined();
      expect(screen.getByText("Upgrade Plan")).toBeDefined();

      fireEvent.click(screen.getByText("Close"));
      expect(handleClose).toHaveBeenCalledOnce();
    });

    it("renders audit quota modal and guidance for viewers", () => {
      render(
        <QuotaLimitModal
          isOpen={true}
          type="audits"
          message="Monthly audit limit exceeded."
          onClose={() => {}}
          canManageBilling={false}
        />,
      );

      expect(screen.getByText("Monthly Audit Quota Exhausted")).toBeDefined();
      expect(
        screen.getByText(/Only workspace owners and administrators can upgrade subscriptions/i),
      ).toBeDefined();
      expect(screen.queryByText("Upgrade Plan")).toBeNull();
    });

    it("does not render when isOpen is false", () => {
      const { container } = render(
        <QuotaLimitModal
          isOpen={false}
          type="pages"
          onClose={() => {}}
          canManageBilling={true}
        />,
      );

      expect(container.firstChild).toBeNull();
    });
  });
});
