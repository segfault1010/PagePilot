// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TenantAuditLog } from "@pagepilot/contracts";
import { AuditLogViewer } from "../src/features/audit-logs/components/audit-log-viewer";
import * as auditLogApi from "../src/features/audit-logs/api";

vi.mock("../src/features/audit-logs/api");

describe("AuditLogViewer Component", () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  const mockLogs: TenantAuditLog[] = [
    {
      id: "log-11111111-1111-4111-8111-111111111111",
      organization_id: "org-12345",
      actor_user_id: "user-owner-id",
      actor_role: "owner",
      action: "project.created",
      entity_type: "project",
      entity_id: "proj-123",
      details: { name: "Growth App", domain: "growth.app" },
      ip_address: "192.168.1.1",
      user_agent: "Mozilla/5.0 TestBrowser",
      created_at: "2026-09-08T10:00:00.000Z",
    },
    {
      id: "log-22222222-2222-4222-8222-222222222222",
      organization_id: "org-12345",
      actor_user_id: "user-admin-id",
      actor_role: "admin",
      action: "member.removed",
      entity_type: "member",
      entity_id: "mem-456",
      details: { removedUserId: "mem-456" },
      ip_address: "10.0.0.1",
      user_agent: null,
      created_at: "2026-09-08T11:00:00.000Z",
    },
  ];

  it("blocks unauthorized roles (viewer, member) with restriction message", () => {
    render(<AuditLogViewer userRole="viewer" />);
    expect(screen.getByTestId("audit-logs-unauthorized")).toBeDefined();
    expect(screen.getByText("Restricted Security Resource")).toBeDefined();
    expect(auditLogApi.fetchAuditLogs).not.toHaveBeenCalled();

    cleanup();
    render(<AuditLogViewer userRole="member" />);
    expect(screen.getByTestId("audit-logs-unauthorized")).toBeDefined();
    expect(auditLogApi.fetchAuditLogs).not.toHaveBeenCalled();
  });

  it("renders audit log records for authorized owner and admin", async () => {
    vi.mocked(auditLogApi.fetchAuditLogs).mockResolvedValue({
      logs: mockLogs,
      total: 2,
      limit: 15,
      offset: 0,
    });

    render(<AuditLogViewer userRole="owner" />);

    expect(screen.getByTestId("audit-log-viewer")).toBeDefined();

    await waitFor(() => {
      expect(screen.getByText("project.created")).toBeDefined();
      expect(screen.getByText("member.removed")).toBeDefined();
    });

    expect(screen.getByText(/showing/i).textContent).toContain("Showing 2 of 2 records");
  });

  it("filters by action type and triggers reload", async () => {
    vi.mocked(auditLogApi.fetchAuditLogs).mockResolvedValue({
      logs: mockLogs,
      total: 2,
      limit: 15,
      offset: 0,
    });

    render(<AuditLogViewer userRole="admin" />);

    await waitFor(() => {
      expect(screen.getByText("project.created")).toBeDefined();
    });

    const select = screen.getByLabelText("Filter by action type");
    fireEvent.change(select, { target: { value: "project.created" } });

    await waitFor(() => {
      expect(auditLogApi.fetchAuditLogs).toHaveBeenCalledWith(
        expect.objectContaining({ action: "project.created" }),
      );
    });
  });

  it("opens details inspector modal and closes it", async () => {
    vi.mocked(auditLogApi.fetchAuditLogs).mockResolvedValue({
      logs: mockLogs,
      total: 2,
      limit: 15,
      offset: 0,
    });

    render(<AuditLogViewer userRole="owner" />);

    await waitFor(() => {
      expect(screen.getByText("project.created")).toBeDefined();
    });

    const inspectButtons = screen.getAllByRole("button", { name: /inspect/i });
    fireEvent.click(inspectButtons[0]);

    expect(screen.getByText("Audit Record Details")).toBeDefined();
    expect(screen.getByText("log-11111111-1111-4111-8111-111111111111")).toBeDefined();
    expect(screen.getByText(/Growth App/)).toBeDefined();

    const closeBtn = screen.getByRole("button", { name: /close/i });
    fireEvent.click(closeBtn);

    expect(screen.queryByText("Audit Record Details")).toBeNull();
  });

  it("handles CSV export trigger", async () => {
    vi.mocked(auditLogApi.fetchAuditLogs).mockResolvedValue({
      logs: mockLogs,
      total: 2,
      limit: 15,
      offset: 0,
    });
    vi.mocked(auditLogApi.downloadAuditLogsCsv).mockResolvedValue(undefined);

    render(<AuditLogViewer userRole="owner" />);

    await waitFor(() => {
      expect(screen.getByText("project.created")).toBeDefined();
    });

    const exportBtn = screen.getByRole("button", { name: /export csv/i });
    fireEvent.click(exportBtn);

    await waitFor(() => {
      expect(auditLogApi.downloadAuditLogsCsv).toHaveBeenCalledTimes(1);
    });
  });
});
