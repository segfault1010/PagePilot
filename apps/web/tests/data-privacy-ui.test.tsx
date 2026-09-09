// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DataPrivacySettingsCard } from "../src/features/workspace/components/data-privacy-settings-card.js";
import { DeleteWorkspaceModal } from "../src/features/workspace/components/delete-workspace-modal.js";
import * as privacyApi from "../src/features/workspace/privacy-api.js";

vi.mock("../src/features/workspace/privacy-api.js");

describe("Data & Privacy UI Components", () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  const defaultProps = {
    organizationSlug: "acme-corp",
    organizationName: "Acme Corporation",
    userRole: "owner" as const,
    onWorkspaceDeleted: vi.fn(),
  };

  describe("DataPrivacySettingsCard", () => {
    it("renders export section with binary screenshot non-bundling notice and compliance copy", () => {
      render(<DataPrivacySettingsCard {...defaultProps} />);

      expect(screen.getByText("Workspace Data Export")).toBeDefined();
      expect(screen.getByText(/Binary screenshot image files are not bundled/)).toBeDefined();
      expect(screen.getByText(/GDPR Article 20 data portability/)).toBeDefined();
      expect(screen.getByText(/GDPR Article 17 right to erasure/)).toBeDefined();
    });

    it("allows owner and admin to download export archive", async () => {
      vi.mocked(privacyApi.downloadWorkspaceExport).mockResolvedValue(undefined);

      render(<DataPrivacySettingsCard {...defaultProps} userRole="admin" />);

      const downloadButton = screen.getByRole("button", {
        name: /Download Export Archive/i,
      });
      expect(downloadButton).toBeDefined();
      expect((downloadButton as HTMLButtonElement).disabled).toBe(false);

      fireEvent.click(downloadButton);

      await waitFor(() => {
        expect(privacyApi.downloadWorkspaceExport).toHaveBeenCalledWith("acme-corp");
      });
    });

    it("disables export button for member and viewer roles", () => {
      const { rerender } = render(<DataPrivacySettingsCard {...defaultProps} userRole="member" />);
      const memberBtn = screen.getByRole("button", { name: /Download Export Archive/i });
      expect((memberBtn as HTMLButtonElement).disabled).toBe(true);

      rerender(<DataPrivacySettingsCard {...defaultProps} userRole="viewer" />);
      const viewerBtn = screen.getByRole("button", { name: /Download Export Archive/i });
      expect((viewerBtn as HTMLButtonElement).disabled).toBe(true);
    });

    it("allows only owner to trigger workspace deletion", () => {
      const { rerender } = render(<DataPrivacySettingsCard {...defaultProps} userRole="owner" />);
      const ownerBtn = screen.getByRole("button", { name: /Delete Workspace\.\.\./i });
      expect((ownerBtn as HTMLButtonElement).disabled).toBe(false);

      rerender(<DataPrivacySettingsCard {...defaultProps} userRole="admin" />);
      const adminBtn = screen.getByRole("button", { name: /Delete Workspace\.\.\./i });
      expect((adminBtn as HTMLButtonElement).disabled).toBe(true);
      expect(screen.getByText("Owner permissions required")).toBeDefined();
    });
  });

  describe("DeleteWorkspaceModal", () => {
    it("enforces dual confirmation: button disabled until slug and 'DELETE WORKSPACE' match", () => {
      render(
        <DeleteWorkspaceModal
          isOpen={true}
          onClose={vi.fn()}
          organizationSlug="acme-corp"
          organizationName="Acme Corporation"
          onDeleted={vi.fn()}
        />,
      );

      const deleteSubmitBtn = screen.getByRole("button", {
        name: /Permanently Delete Workspace/i,
      }) as HTMLButtonElement;
      expect(deleteSubmitBtn.disabled).toBe(true);

      const slugInput = screen.getByLabelText(/1\. Type workspace slug/i);
      const phraseInput = screen.getByLabelText(/2\. Type/i);

      // Partial input 1
      fireEvent.change(slugInput, { target: { value: "acme-corp" } });
      expect(deleteSubmitBtn.disabled).toBe(true);

      // Lowercase phrase (must fail)
      fireEvent.change(phraseInput, { target: { value: "delete workspace" } });
      expect(deleteSubmitBtn.disabled).toBe(true);

      // Correct uppercase literal phrase
      fireEvent.change(phraseInput, { target: { value: "DELETE WORKSPACE" } });
      expect(deleteSubmitBtn.disabled).toBe(false);
    });

    it("calls deleteWorkspace and triggers onDeleted on confirmation", async () => {
      vi.mocked(privacyApi.deleteWorkspace).mockResolvedValue({
        success: true,
        status: "completed",
        jobId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        message: "Workspace deleted successfully.",
      });

      const onDeleted = vi.fn();
      render(
        <DeleteWorkspaceModal
          isOpen={true}
          onClose={vi.fn()}
          organizationSlug="acme-corp"
          organizationName="Acme Corporation"
          onDeleted={onDeleted}
        />,
      );

      const slugInput = screen.getByLabelText(/1\. Type workspace slug/i);
      const phraseInput = screen.getByLabelText(/2\. Type/i);
      const deleteSubmitBtn = screen.getByRole("button", {
        name: /Permanently Delete Workspace/i,
      });

      fireEvent.change(slugInput, { target: { value: "acme-corp" } });
      fireEvent.change(phraseInput, { target: { value: "DELETE WORKSPACE" } });
      fireEvent.click(deleteSubmitBtn);

      await waitFor(() => {
        expect(privacyApi.deleteWorkspace).toHaveBeenCalledWith({
          confirmSlug: "acme-corp",
          confirmationText: "DELETE WORKSPACE",
        });
        expect(onDeleted).toHaveBeenCalled();
      });
    });
  });
});
