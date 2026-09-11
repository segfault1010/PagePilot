import { useCallback, useEffect, useState } from "react";
import type { ApiKey, ApiKeyScope, CreateApiKeyRequest, Role } from "@pagepilot/contracts";
import { createApiKey, listApiKeys, revokeApiKey } from "../api.js";

export interface ApiKeyManagerProps {
  userRole: Role;
}

const AVAILABLE_SCOPES: { id: ApiKeyScope; label: string; desc: string }[] = [
  {
    id: "audits:trigger",
    label: "audits:trigger",
    desc: "Trigger asynchronous or synchronous programmatic audits",
  },
  {
    id: "audits:read",
    label: "audits:read",
    desc: "Query audit run status, history, and full audit reports",
  },
  {
    id: "projects:read",
    label: "projects:read",
    desc: "Read organization projects and monitored pages metadata",
  },
];

export function ApiKeyManager({ userRole }: ApiKeyManagerProps) {
  const canManage = userRole === "owner" || userRole === "admin";

  const [keys, setKeys] = useState<ApiKey[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Modal states
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [revokingKey, setRevokingKey] = useState<ApiKey | null>(null);
  const [createdSecret, setCreatedSecret] = useState<{ name: string; secretKey: string } | null>(null);

  // Form states
  const [newKeyName, setNewKeyName] = useState("");
  const [newKeyScopes, setNewKeyScopes] = useState<ApiKeyScope[]>(["audits:trigger", "audits:read"]);
  const [newKeyExpires, setNewKeyExpires] = useState<"30" | "90" | "365" | "never">("90");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isRevoking, setIsRevoking] = useState(false);
  const [copied, setCopied] = useState(false);

  const fetchKeys = useCallback(async () => {
    setIsLoading(true);
    setErrorMessage(null);
    try {
      const data = await listApiKeys();
      setKeys(data.apiKeys || []);
    } catch (err: any) {
      setErrorMessage(err.message || "Failed to load API keys.");
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchKeys();
  }, [fetchKeys]);

  const handleCreateKey = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newKeyName.trim() || newKeyScopes.length === 0) return;

    setIsSubmitting(true);
    setErrorMessage(null);
    try {
      const input: CreateApiKeyRequest = {
        name: newKeyName.trim(),
        scopes: newKeyScopes,
        expiresInDays: newKeyExpires,
      };
      const res = await createApiKey(input);
      setIsCreateModalOpen(false);
      setNewKeyName("");
      setNewKeyScopes(["audits:trigger", "audits:read"]);
      setNewKeyExpires("90");
      setCreatedSecret({ name: res.apiKey.name, secretKey: res.secretKey });
      await fetchKeys();
    } catch (err: any) {
      setErrorMessage(err.message || "Failed to create API key.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleRevokeKey = async () => {
    if (!revokingKey) return;
    setIsRevoking(true);
    setErrorMessage(null);
    try {
      await revokeApiKey(revokingKey.id);
      setRevokingKey(null);
      await fetchKeys();
    } catch (err: any) {
      setErrorMessage(err.message || "Failed to revoke API key.");
    } finally {
      setIsRevoking(false);
    }
  };

  const handleCopySecret = async () => {
    if (!createdSecret) return;
    try {
      await navigator.clipboard.writeText(createdSecret.secretKey);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Fallback
    }
  };

  const toggleScope = (scopeId: ApiKeyScope) => {
    if (newKeyScopes.includes(scopeId)) {
      if (newKeyScopes.length > 1) {
        setNewKeyScopes(newKeyScopes.filter((s) => s !== scopeId));
      }
    } else {
      setNewKeyScopes([...newKeyScopes, scopeId]);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header card */}
      <div className="flex flex-col gap-4 rounded-2xl border border-neutral-800 bg-neutral-900/40 p-6 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2.5">
            <h2 className="text-lg font-semibold text-neutral-100">Programmatic API Keys</h2>
            <span className="rounded-md border border-neutral-700 bg-neutral-800/80 px-2 py-0.5 text-[10px] font-medium text-neutral-300">
              v1 API
            </span>
          </div>
          <p className="mt-1 max-w-2xl text-xs text-neutral-400">
            Manage scoped API tokens for automated CI/CD runs, scheduled monitoring, and continuous landing-page UX intelligence.
          </p>
        </div>
        {canManage && (
          <button
            type="button"
            onClick={() => setIsCreateModalOpen(true)}
            className="inline-flex items-center justify-center rounded-lg bg-white px-4 py-2 text-xs font-semibold text-neutral-950 transition hover:bg-neutral-200"
          >
            + Create API Key
          </button>
        )}
      </div>

      {/* Error alert */}
      {errorMessage && (
        <div className="flex items-center justify-between rounded-xl border border-red-900/50 bg-red-950/40 p-4 text-xs text-red-300">
          <span>{errorMessage}</span>
          <button
            type="button"
            onClick={() => setErrorMessage(null)}
            className="rounded px-2 py-1 text-red-400 hover:text-red-200"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Keys List */}
      <div className="rounded-2xl border border-neutral-800 bg-neutral-900/30 overflow-hidden">
        {isLoading ? (
          <div className="p-12 text-center text-xs text-neutral-400">Loading API keys...</div>
        ) : keys.length === 0 ? (
          <div className="p-12 text-center">
            <div className="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-full border border-neutral-800 bg-neutral-800/50 text-neutral-400">
              🔑
            </div>
            <h3 className="text-sm font-semibold text-neutral-200">No API Keys Generated</h3>
            <p className="mt-1 text-xs text-neutral-400">
              Create an API key to trigger audits from CI/CD pipelines or query UX intelligence programmatically.
            </p>
            {canManage && (
              <button
                type="button"
                onClick={() => setIsCreateModalOpen(true)}
                className="mt-4 inline-flex items-center rounded-lg bg-white px-3.5 py-1.5 text-xs font-semibold text-neutral-950 hover:bg-neutral-200"
              >
                Create API Key
              </button>
            )}
          </div>
        ) : (
          <div className="divide-y divide-neutral-800/80">
            {keys.map((key) => {
              const isRevoked = key.status === "revoked";
              const isExpired = key.status === "expired";
              const isActive = key.status === "active";

              return (
                <div
                  key={key.id}
                  className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between transition hover:bg-neutral-900/50"
                >
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-neutral-200 truncate">{key.name}</span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                          isActive
                            ? "border border-emerald-500/30 bg-emerald-950/40 text-emerald-400"
                            : isRevoked
                            ? "border border-red-500/30 bg-red-950/40 text-red-400"
                            : "border border-amber-500/30 bg-amber-950/40 text-amber-400"
                        }`}
                      >
                        {key.status.toUpperCase()}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 font-mono text-xs text-neutral-400">
                      <span className="rounded bg-neutral-800/60 px-2 py-0.5 text-neutral-300">
                        {key.keyPrefix}••••••••
                      </span>
                      <span>•</span>
                      <span className="text-[11px] text-neutral-400">
                        Created {new Date(key.createdAt).toLocaleDateString()}
                      </span>
                      {key.lastUsedAt && (
                        <>
                          <span>•</span>
                          <span className="text-[11px] text-neutral-400">
                            Last used {new Date(key.lastUsedAt).toLocaleDateString()}
                          </span>
                        </>
                      )}
                      {key.expiresAt && !isRevoked && (
                        <>
                          <span>•</span>
                          <span className="text-[11px] text-neutral-400">
                            {isExpired ? "Expired" : "Expires"} {new Date(key.expiresAt).toLocaleDateString()}
                          </span>
                        </>
                      )}
                    </div>

                    {/* Scopes */}
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {key.scopes.map((scope) => (
                        <span
                          key={scope}
                          className="rounded border border-neutral-800 bg-neutral-950 px-2 py-0.5 text-[10px] font-medium text-neutral-400"
                        >
                          {scope}
                        </span>
                      ))}
                    </div>
                  </div>

                  {canManage && isActive && (
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => setRevokingKey(key)}
                        className="rounded-lg border border-red-900/40 bg-red-950/20 px-3 py-1.5 text-xs font-medium text-red-400 transition hover:bg-red-950/40 hover:text-red-300"
                      >
                        Revoke
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* CREATE API KEY MODAL */}
      {isCreateModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="w-full max-w-md rounded-2xl border border-neutral-800 bg-neutral-900 p-6 shadow-xl">
            <h3 className="text-base font-semibold text-neutral-100">Create Programmatic API Key</h3>
            <p className="mt-1 text-xs text-neutral-400">
              Keys provide authenticated access to the PagePilot v1 API.
            </p>

            <form onSubmit={handleCreateKey} className="mt-5 space-y-4">
              <div>
                <label className="block text-xs font-medium text-neutral-300">Key Name</label>
                <input
                  type="text"
                  required
                  maxLength={64}
                  placeholder="e.g. GitHub Actions CI"
                  value={newKeyName}
                  onChange={(e) => setNewKeyName(e.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-neutral-700 bg-neutral-950 px-3.5 py-2 text-xs text-neutral-100 focus:border-neutral-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-neutral-300 mb-1.5">Scopes & Permissions</label>
                <div className="space-y-2">
                  {AVAILABLE_SCOPES.map((scope) => {
                    const checked = newKeyScopes.includes(scope.id);
                    return (
                      <label
                        key={scope.id}
                        className={`flex items-start gap-3 rounded-lg border p-2.5 text-xs cursor-pointer transition ${
                          checked
                            ? "border-neutral-600 bg-neutral-800/40"
                            : "border-neutral-800 bg-neutral-950/50 hover:border-neutral-700"
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleScope(scope.id)}
                          className="mt-0.5 rounded border-neutral-700 text-white focus:ring-0"
                        />
                        <div className="min-w-0">
                          <div className="font-mono text-neutral-200">{scope.label}</div>
                          <div className="text-[11px] text-neutral-400">{scope.desc}</div>
                        </div>
                      </label>
                    );
                  })}
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-neutral-300">Expiration</label>
                <select
                  value={newKeyExpires}
                  onChange={(e) => setNewKeyExpires(e.target.value as any)}
                  className="mt-1.5 w-full rounded-lg border border-neutral-700 bg-neutral-950 px-3.5 py-2 text-xs text-neutral-100 focus:border-neutral-500 focus:outline-none"
                >
                  <option value="30">30 days</option>
                  <option value="90">90 days (Recommended)</option>
                  <option value="365">1 year</option>
                  <option value="never">Never expire</option>
                </select>
              </div>

              <div className="mt-6 flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setIsCreateModalOpen(false)}
                  className="rounded-lg border border-neutral-800 px-4 py-2 text-xs font-medium text-neutral-300 hover:bg-neutral-800"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting || !newKeyName.trim() || newKeyScopes.length === 0}
                  className="rounded-lg bg-white px-4 py-2 text-xs font-semibold text-neutral-950 hover:bg-neutral-200 disabled:opacity-50"
                >
                  {isSubmitting ? "Generating..." : "Generate Key"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ONE-TIME PLAINTEXT SECRET DISPLAY MODAL */}
      {createdSecret && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4">
          <div className="w-full max-w-lg rounded-2xl border border-emerald-900/60 bg-neutral-900 p-6 shadow-2xl">
            <div className="flex items-center gap-2.5 text-emerald-400 mb-2">
              <span className="text-lg">✓</span>
              <h3 className="text-base font-semibold text-neutral-100">API Key Created Successfully</h3>
            </div>
            <p className="text-xs text-neutral-400">
              For security, this token will <span className="font-semibold text-amber-300">never be shown again</span>. Please copy and store it securely now.
            </p>

            <div className="mt-4 rounded-xl border border-neutral-800 bg-neutral-950 p-3.5">
              <div className="text-[11px] font-medium text-neutral-400 mb-1.5">{createdSecret.name}</div>
              <div className="flex items-center justify-between gap-3">
                <code className="font-mono text-xs text-emerald-300 select-all break-all">
                  {createdSecret.secretKey}
                </code>
                <button
                  type="button"
                  onClick={handleCopySecret}
                  className="shrink-0 rounded-lg bg-neutral-800 px-3 py-1.5 text-xs font-medium text-neutral-200 transition hover:bg-neutral-700"
                >
                  {copied ? "Copied!" : "Copy"}
                </button>
              </div>
            </div>

            <div className="mt-4 rounded-lg border border-amber-900/40 bg-amber-950/20 p-3 text-[11px] text-amber-300">
              ⚠️ If you lose this key, you will have to revoke it and generate a new one. Never commit this token to public repositories.
            </div>

            <div className="mt-6 flex justify-end">
              <button
                type="button"
                onClick={() => setCreatedSecret(null)}
                className="rounded-lg bg-white px-4 py-2 text-xs font-semibold text-neutral-950 hover:bg-neutral-200"
              >
                I Have Saved My Key
              </button>
            </div>
          </div>
        </div>
      )}

      {/* REVOKE CONFIRMATION MODAL */}
      {revokingKey && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="w-full max-w-sm rounded-2xl border border-neutral-800 bg-neutral-900 p-6 shadow-xl">
            <h3 className="text-base font-semibold text-neutral-100">Revoke API Key?</h3>
            <p className="mt-2 text-xs text-neutral-400">
              Are you sure you want to revoke <span className="font-medium text-neutral-200">{revokingKey.name}</span>?
              Any workflows, CI pipelines, or scripts using this key will immediately be rejected.
            </p>

            <div className="mt-6 flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setRevokingKey(null)}
                className="rounded-lg border border-neutral-800 px-4 py-2 text-xs font-medium text-neutral-300 hover:bg-neutral-800"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleRevokeKey}
                disabled={isRevoking}
                className="rounded-lg bg-red-600 px-4 py-2 text-xs font-semibold text-white hover:bg-red-500 disabled:opacity-50"
              >
                {isRevoking ? "Revoking..." : "Revoke Key"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
