// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ApiKey } from "@pagepilot/contracts";
import { ApiKeyManager } from "../src/features/api-keys/components/api-key-manager";
import * as apiKeyApi from "../src/features/api-keys/api";

vi.mock("../src/features/api-keys/api");

describe("ApiKeyManager Component", () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  const mockKeys: ApiKey[] = [
    {
      id: "key-1",
      organizationId: "org-1",
      name: "GitHub Actions CI",
      keyPrefix: "pp_live_abcd1234",
      scopes: ["audits:trigger", "audits:read"],
      createdByUserId: "user-1",
      revokedByUserId: null,
      expiresAt: null,
      revokedAt: null,
      lastUsedAt: "2026-09-14T10:00:00Z",
      createdAt: "2026-09-14T08:00:00Z",
      updatedAt: "2026-09-14T08:00:00Z",
      status: "active",
    },
    {
      id: "key-2",
      organizationId: "org-1",
      name: "Legacy CLI Key",
      keyPrefix: "pp_live_legacy99",
      scopes: ["audits:read"],
      createdByUserId: "user-1",
      revokedByUserId: "user-1",
      expiresAt: null,
      revokedAt: "2026-09-14T09:00:00Z",
      lastUsedAt: null,
      createdAt: "2026-09-10T08:00:00Z",
      updatedAt: "2026-09-14T09:00:00Z",
      status: "revoked",
    },
  ];

  it("renders API keys list with badges, prefix, and scopes", async () => {
    vi.mocked(apiKeyApi.listApiKeys).mockResolvedValue({ apiKeys: mockKeys });

    render(<ApiKeyManager userRole="admin" />);

    expect(screen.getByText("Loading API keys...")).toBeDefined();

    await waitFor(() => {
      expect(screen.getByText("GitHub Actions CI")).toBeDefined();
    });

    expect(screen.getByText("Legacy CLI Key")).toBeDefined();
    expect(screen.getByText("ACTIVE")).toBeDefined();
    expect(screen.getByText("REVOKED")).toBeDefined();
    expect(screen.getByText("pp_live_abcd1234••••••••")).toBeDefined();
    expect(screen.getByText("audits:trigger")).toBeDefined();
  });

  it("hides create and revoke buttons for viewer and member roles", async () => {
    vi.mocked(apiKeyApi.listApiKeys).mockResolvedValue({ apiKeys: mockKeys });

    render(<ApiKeyManager userRole="member" />);

    await waitFor(() => {
      expect(screen.getByText("GitHub Actions CI")).toBeDefined();
    });

    expect(screen.queryByText("+ Create API Key")).toBeNull();
    expect(screen.queryByText("Revoke")).toBeNull();

    cleanup();
    render(<ApiKeyManager userRole="viewer" />);

    await waitFor(() => {
      expect(screen.getByText("GitHub Actions CI")).toBeDefined();
    });

    expect(screen.queryByText("+ Create API Key")).toBeNull();
    expect(screen.queryByText("Revoke")).toBeNull();
  });

  it("creates a key and shows the one-time plaintext secret modal", async () => {
    vi.mocked(apiKeyApi.listApiKeys).mockResolvedValue({ apiKeys: [] });
    vi.mocked(apiKeyApi.createApiKey).mockResolvedValue({
      apiKey: {
        id: "key-new",
        organizationId: "org-1",
        name: "New Key",
        keyPrefix: "pp_live_newkey12",
        scopes: ["audits:trigger", "audits:read"],
        status: "active",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      secretKey: "pp_live_newkey1234567890abcdef1234567890abcdef",
    });

    render(<ApiKeyManager userRole="owner" />);

    await waitFor(() => {
      expect(screen.getByText("No API Keys Generated")).toBeDefined();
    });

    const createBtn = screen.getByText("+ Create API Key");
    fireEvent.click(createBtn);

    expect(screen.getByText("Create Programmatic API Key")).toBeDefined();

    const nameInput = screen.getByPlaceholderText("e.g. GitHub Actions CI");
    fireEvent.change(nameInput, { target: { value: "New Key" } });

    const submitBtn = screen.getByText("Generate Key");
    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(apiKeyApi.createApiKey).toHaveBeenCalledWith(
        expect.objectContaining({
          name: "New Key",
          scopes: ["audits:trigger", "audits:read"],
        }),
      );
    });

    // Verify one-time secret modal displays the plaintext token
    await waitFor(() => {
      expect(screen.getByText("API Key Created Successfully")).toBeDefined();
    });
    expect(screen.getByText("pp_live_newkey1234567890abcdef1234567890abcdef")).toBeDefined();
    expect(screen.getByText("never be shown again")).toBeDefined();

    // Dismiss modal
    fireEvent.click(screen.getByText("I Have Saved My Key"));
    expect(screen.queryByText("API Key Created Successfully")).toBeNull();
  });

  it("allows revoking an active API key with confirmation modal", async () => {
    vi.mocked(apiKeyApi.listApiKeys).mockResolvedValue({ apiKeys: [mockKeys[0]!] });
    vi.mocked(apiKeyApi.revokeApiKey).mockResolvedValue({
      apiKey: {
        ...mockKeys[0]!,
        status: "revoked",
        revokedAt: new Date().toISOString(),
      },
    });

    render(<ApiKeyManager userRole="admin" />);

    await waitFor(() => {
      expect(screen.getByText("GitHub Actions CI")).toBeDefined();
    });

    const revokeBtn = screen.getByText("Revoke");
    fireEvent.click(revokeBtn);

    expect(screen.getByText("Revoke API Key?")).toBeDefined();

    const confirmBtn = screen.getByText("Revoke Key");
    fireEvent.click(confirmBtn);

    await waitFor(() => {
      expect(apiKeyApi.revokeApiKey).toHaveBeenCalledWith("key-1");
    });
  });
});
