# PagePilot — Current Status

**Last Updated:** September 2026  
**Current Milestone:** Milestone 7 — Commercial & Enterprise (Tasks 7.1, 7.2, 7.3 & 7.4 COMPLETE & FULLY VERIFIED; Task 7.5 Planned)  
**Previous Milestones:** 
- Milestone 0 — Product Foundation & Monorepo Setup (Complete & Verified)
- Milestone 1 — Core Audit MVP (Complete & Verified)
- Milestone 2 — Accounts & Projects (Complete & Verified on live Supabase instance `qzlffxlmrhqfjeohsnkm`)
- Milestone 3 — Continuous Monitoring & Alerts (Tasks 3.1–3.6 Complete & Verified; Live Supabase Schema & Delivery Tables Verified)
- Milestone 4 — Collaboration & Prioritization (Tasks 4.1–4.4 Complete & Verified; Live Supabase Schema & Public Share RPC Verified)
- Milestone 5 — Integrations & Measurement (Tasks 5.1–5.4 Complete & Verified; Live Supabase Analytics Schema & RLS Verified)
- Milestone 6 — Deep Analysis Pipeline (Tasks 6.1–6.5 Complete & Verified; Playwright Screenshots, Gemini Vision, Visual Regression, PageSpeed Insights, axe-core Accessibility)

---

## 1. Verified Current State

The PagePilot monorepo architecture, core landing-page audit MVP, multi-tenant persistence foundation, workspace UI, continuous monitoring workflows & alerts, collaboration & prioritization backlog, read-only shared reports, Slack / Webhook integrations with full management UI and interactive test ping interface, RFC 4180-compliant memory-safe CSV export streams with formula-injection defense, page-level analytics context import with deterministic business impact prioritization, the Playwright screenshot capture foundation (Task 6.1), the Vision-Assisted Visual Hierarchy Review (Task 6.2), the Visual Regression & Perceptual Change Detection engine (Task 6.3), the Lighthouse / PageSpeed Insights Performance measurement pipeline (Task 6.4), the Automated axe-core Accessibility Evaluation engine (Task 6.5), the Commercial Controls, Stripe Billing & Server-Enforced Plan Limits (Task 7.1), the Tenant Audit Logging & Security Operations (Task 7.2), the Workspace Data Export & GDPR Deletion Compliance (Task 7.3), and the **Programmatic API Keys & Usage Governance (Task 7.4)** are **fully implemented and verified**.

### Implementation & Verification Status Breakdown:
1. **Programmatic API Keys & Usage Governance (Task 7.4):** `COMPLETE & VERIFIED`
   - **API Key Lifecycle & Cryptographic Security:** 32-byte cryptographic random entropy with live prefix (`pp_live_...`), SHA-256 pre-hash DB lookup, `timingSafeEqual` constant-time verification, one-time plaintext key reveal, expiration options (`30`, `90`, `365` days, or `never`), and revocation timestamps. Plaintext secret keys are never persisted anywhere.
   - **Forced RLS & Role Gating:** Multi-tenant table `public.api_keys` with forced RLS and zero client write policies. Key creation, listing, and revocation strictly restricted to workspace `owner` and `admin` roles via `/api/workspace/api-keys`.
   - **Granular Scopes:** Strict least-privilege scopes (`audits:trigger`, `audits:read`, `projects:read`) enforced via `requireApiKeyScope` middleware.
   - **Programmatic API Contract (`/api/v1`):** Authenticated via `Authorization: Bearer pp_live_...`.
     - `POST /api/v1/audits`: Asynchronous by default (`202 Accepted` returning `auditRunId` and `statusUrl`), with optional synchronous opt-in (`?sync=true` or `Prefer: wait=25`) bounded to 25s HTTP execution.
     - `GET /api/v1/audits/:auditRunId`: Observational run status retrieval.
     - `GET /api/v1/audits`: Filterable, paginated audit run index.
     - `GET /api/v1/projects`: Project and active monitored page listing.
   - **Atomic PostgreSQL RPC (`claim_and_create_programmatic_audit_atomic`):**
     - Single-transaction execution under subscription lock (`FOR UPDATE`).
     - Idempotency key checked first with deterministic SHA-256 `request_fingerprint`. Identical request returns existing run with 0 additional page/monthly quota consumption (`is_idempotent_replay: true`). Mismatched fingerprint raises `IDEMPOTENCY_KEY_REUSE_WITH_DIFFERENT_PARAMS` (PostgreSQL `P0409` / HTTP 409).
     - Authoritatively derives tier quota limits directly from `subscriptions.plan_id` inside the `SECURITY DEFINER` function (zero client/application quota spoofing).
     - Enforces project tenant ownership inside PostgreSQL (`projects.id = p_project_id AND projects.organization_id = p_org_id`), returning safe `PROJECT_NOT_FOUND` (PostgreSQL `P0404` / HTTP 404).
     - Reuses and composes Task 7.1 atomic primitive `create_monitored_page_atomic` for page quota enforcement and creation.
     - Atomically reserves monthly audit quota on new runs.
   - **Strict Sync Lifecycle & Idempotent Replays:**
     - For new sync audits: creates transactional run with `execution_mode: 'sync'`, atomically claims `status: queued -> running` before invoking `analyzeTarget()`, persists results via `persist_completed_audit_report`, and transitions to terminal `completed` or `failed`.
     - Sync replays: returns 202 if currently `running` (`isIdempotentReplay: true`), 200 with completed report if `completed`, or 200/failed. Never enqueued into Inngest.
   - **Durable Inngest Queued Audit Reconciliation:**
     - Scheduled workflow `reconcile-queued-audits` discovers stale async runs (`execution_mode = 'async'`, `status = 'queued'`, older than 2 minutes) and dispatches Inngest events with idempotency anchors.
     - Strictly excludes synchronous runs.
     - Orphaned sync crash cleaner discovers crashed sync runs (`execution_mode = 'sync'`, `status IN ('queued', 'running')`, older than 3 minutes) and marks them `failed` with `error_code = 'PROCESS_CRASHED'`, guaranteeing no zombie queued runs.
   - **Tenant Audit Logging (Task 7.2 Integration):** Key management logs `api_key.created` and `api_key.revoked` with actor user ID and role. Programmatic audit invocations log `actor_role = 'system'`, `authMethod = 'api_key'`, and `apiKeyId`, with zero keys, hashes, or bearer tokens logged.
   - **Workspace Lifecycle & GDPR (Task 7.3 Integration):** `public.api_keys` classified as Table 26; included in streaming export (`GET /api/workspace/export`, excluding `key_hash`), and cascaded in workspace purge (`purge_workspace_atomic`).
   - **Web UI:** `<ApiKeyManager />` under dedicated "API Keys" tab in `WorkspaceShell` (visible only to `owner` and `admin`), with creation modal, expiration dropdown, scope checkboxes, one-time secret revelation modal with clipboard copy and warning, and revocation modal.
   - **Live Supabase Verification:** Verified live against dedicated project `qzlffxlmrhqfjeohsnkm` (`api-key-runtime-smoke.test.ts` passing all live assertions).
2. **Workspace Data Export & GDPR Deletion Compliance (Task 7.3):** `COMPLETE & VERIFIED`
   - **Complete 28-Table Classification:** Audited and classified all 28 tables: 25 tenant-owned tables included in export & cascaded in purge; 1 transient outbox queue (`tenant_audit_log_outbox`) excluded from export and cascaded in purge; 1 global identity table (`profiles`) preserved; 1 platform financial ledger (`stripe_webhook_events`) excluded from export and preserved.
   - **Versioned Direct-Streaming Export:** `WORKSPACE_EXPORT_SCHEMA_VERSION = "1.0.0"` streaming JSON endpoint `GET /api/workspace/export` operating in bounded cursor batches with chunked HTTP transfer encoding and $O(\text{batch})$ memory footprint (zero whole-payload buffering).
   - **Secret & Binary Exclusion:** Explicit omission of secrets (`token_hash` from `report_share_links`, `encrypted_credentials` from `integration_connections`). Binary screenshot files in Supabase Storage are explicitly noted as not bundled in the JSON export archive.
   - **Owner-Only Deletion & Dual Confirmation:** `DELETE /api/workspace` strictly gated to `owner` role (admin/member/viewer return HTTP 403). Requires matching workspace slug and literal phrase `"DELETE WORKSPACE"`.
   - **PostgreSQL Atomic Purge RPC (`public.purge_workspace_atomic`):** `SECURITY DEFINER` function with fixed `search_path`, internal owner check on actor user ID derived from session JWT, strict PostgreSQL-level enforcement of confirmation phrase `"DELETE WORKSPACE"` (rejects missing, null, or mismatched phrases), and transaction-local `pagepilot.allow_tenant_purge = 'on'` setting to bypass Task 7.2 audit log immutability trigger during authorized purge.
   - **Durable Deletion State Machine with Lease Fencing:** Table `public.workspace_deletion_jobs` coordinates `pending` $\to$ `canceling_billing` $\to$ `purging_database` $\to$ `cleaning_storage` $\to$ `completed`. Every state advance enforces matching `lease_token UUID`, rejecting stale workers. Crash-safe reclamation on worker restart.
   - **Stripe-First Cancellation Ordering:** Stripe subscription cancellation occurs BEFORE database purge. If Stripe throws, database purge is aborted and job is marked `failed`.
   - **Authoritative Recursive Storage Cleanup:** Recursively lists and removes all files under prefix `orgs/<organizationId>/` in bucket `audit-screenshots`, purging both tracked and orphaned screenshots.
   - **Web UI & Session Invalidation:** `<DataPrivacySettingsCard />` in workspace shell under "Data & Privacy" tab with streaming download state, privacy standards copy, and danger zone; `<DeleteWorkspaceModal />` with dual confirmation; immediate session invalidation and redirect to login upon deletion.
   - **Live Supabase Verification:** Verified live against dedicated project `qzlffxlmrhqfjeohsnkm` (`workspace-lifecycle-runtime-smoke.test.ts` passing all live assertions, including direct owner call with correct slug but missing/wrong confirmation phrase rejected).
2. **Tenant Audit Logging & Security Operations (Task 7.2):** `COMPLETE & VERIFIED`
   - **Append-Only Immutable Ledger:** Table `public.tenant_audit_logs` created with multi-tenant indexes and forced RLS. Captures 15 standardized security actions (`member.invited`, `member.removed`, `project.created`, `project.deleted`, `page.created`, `page.deleted`, `integration.created`, `integration.deleted`, `share_link.created`, `share_link.revoked`, `api_key.created`, `api_key.revoked`, `billing.subscription_changed`, `workspace.exported`, `workspace.deletion_requested`) with actor user ID, role, entity type/id, timestamp, IP address, user agent, and sanitized details.
   - **Database Engine-Level Immutability:** Trigger `trg_tenant_audit_logs_immutability` executing `public.enforce_tenant_audit_logs_immutability()` unconditionally forbids `UPDATE` (raising SQLSTATE `27000`), and blocks `DELETE` (raising SQLSTATE `27000`) unless explicitly running inside an authorized workspace purge transaction where `current_setting('pagepilot.allow_tenant_purge', true) = 'on'`.
   - **Zero Client Write Policies:** RLS completely withholds `INSERT`, `UPDATE`, and `DELETE` client policies. All writes execute server-side via service role.
   - **Non-Blocking Mutation Guarantee & Durable Outbox:** Failed audit log writes are caught without failing the user mutation, and are durably persisted to `public.tenant_audit_log_outbox`. Concurrency-safe atomic stored procedure `public.claim_audit_log_outbox_events` uses `FOR UPDATE SKIP LOCKED` to prevent duplicate worker claiming during outbox drains.
   - **Deep Secret Sanitization:** Recursive redaction of sensitive keys (`token`, `secret`, `api_key`, `password`, `authorization`, `cookie`, `credential`) before both direct and outbox persistence.
   - **Workspace Route Instrumentation:** Existing routes in `projects`, `integrations`, `share`, `billing`, and workspace member endpoints instrumented without duplicate business logic.
   - **API & Streaming RFC 4180 CSV Export:** Paginated `GET /api/workspace/audit-logs` endpoint with action/date/entity filters, role gating (`owner`/`admin`), and formula-safe CSV streaming with UTF-8 BOM.
   - **Web UI:** `<AuditLogViewer />` integrated into `WorkspaceShell` with action filter, date range, table, JSON details inspector modal, and role-based gating.
   - **Live Supabase Verification:** Verified live against dedicated project `qzlffxlmrhqfjeohsnkm` (`audit-logs-runtime-smoke.test.ts` passing all 4 tests).
3. **Commercial Controls, Stripe Billing & Plan Limits (Task 7.1):** `COMPLETE & VERIFIED`
   - **Plan Tiers & Quotas:** Bounded tiers (`free`, `pro`, `team`, `enterprise`) defined in `@pagepilot/contracts` with approved limits for active monitored pages (`free`: 1, `pro`: 5, `team`: 25, `enterprise`: custom) and monthly audits (`free`: 10, `pro`: 100, `team`: 500, `enterprise`: custom).
   - **Race-Safe Atomic Monitored Page Quota:** PostgreSQL stored procedure `create_monitored_page_atomic` locks the organization row (`FOR UPDATE`), evaluates active pages against plan limits, and atomically creates the page or raises `PAGE_QUOTA_EXCEEDED` (mapped to HTTP 402 `PAYMENT_REQUIRED`). Verified live on Supabase with 5 concurrent requests resulting in exactly 1 success and 4 rejections.
   - **Race-Safe Atomic Monthly Audit Reservation:** Stored procedure `create_audit_run_atomic` atomically locks subscription and usage records, checks monthly audit limits, reserves quota on `audit_run` creation, and provides idempotency protection (replays and retries of existing `audit_run_id` consume 0 additional quota). Verified live on Supabase with 5 concurrent requests with 1 slot remaining resulting in exactly 1 success and 4 rejections.
   - **Downstream Analysis Failure Retention:** Downstream analysis errors retain the reserved audit quota, preventing unmetered retry abuse while preserving historical runs.
   - **Crash-Safe Stripe Webhook Event Ledger:** Table `public.stripe_webhook_events` with stored procedures `claim_stripe_webhook_event`, `finalize_stripe_webhook_event`, and `apply_stripe_subscription_update_atomic`. Provides bounded 60-second worker leases, crashed worker reclamation, monotonic timestamp out-of-order suppression, duplicate event skipping, and HTTP 500 retry signaling on unapplied mutations. (Tested via deterministic integration test suite with cryptographic HMAC-SHA256 signature verification; no live Stripe CLI delivery claimed).
   - **Server-Owned State & Strict RLS:** `FORCE ROW LEVEL SECURITY` on `subscriptions`, `usage_records`, and `stripe_webhook_events`. SELECT-only policies for verified organization members; zero client write policies. All billing mutations use service-role privileges through `SupabaseBillingStore`.
   - **Production Fail-Closed Configuration:** `resolveBillingMode(env)` enforces `BILLING_MODE = "enforce"` in production. If `NODE_ENV === "production"` and `BILLING_MODE === "bypass"`, the server throws `ConfigurationError` and refuses to boot.
   - **Non-Destructive Downgrade Auto-Pausing:** When an organization downgrades or cancels, pages exceeding the new tier limit are marked `is_active = false` (paused) rather than deleted. Historical audit runs, reports, and evidence remain 100% intact and renderable.
   - **Stripe Checkout & Customer Portal:** Self-serve subscription checkout and billing portal management via `StripeBillingProvider` and deterministic `MockBillingProvider` with role-based authorization gating (`owner` and `admin` only).
   - **Billing Settings UI & Quota Modal:** `<BillingSettingsCard />` in workspace settings with plan badges, usage progress bars, grace period alert banner, upgrade CTA cards (Pro, Team, Enterprise contact), and role-based action gating; `<QuotaLimitModal />` for seamless HTTP 402 recovery.
   - **Static Audit Invariance:** Public one-off audit pipeline (`POST /api/analyze`) remains 100% open, anonymous, and unconstrained.
4. **Application / Contracts / Tests / Build:** `COMPLETE & VERIFIED` (1055 tests passing across 122 test files, 1 skipped, 0 typecheck errors, production build verified).
5. **Dedicated PagePilot Supabase Project & Storage:** `COMPLETE & VERIFIED` (Project ref `qzlffxlmrhqfjeohsnkm` active, 17 migrations applied, 29 tables operational with RLS enabled and forced, private storage bucket `audit-screenshots` created with 10MB limit and MIME-type restrictions, indexes, foreign keys, constraints, and atomic RPC functions verified).
6. **Automated axe-core Accessibility Evaluation (Task 6.5):** `COMPLETE & VERIFIED` (Pluggable `AccessibilityAuditProvider`, WCAG 2.1 AA checks in sandboxed Chromium, dual mobile & desktop, impact normalization, canonical selectors, bounded payloads, SELECT-only RLS, Step 8 Inngest workflow, REST API, Web UI card, static score invariance).
7. **Lighthouse / PageSpeed Insights Performance (Task 6.4 & Write-Policy Lockdown):** `COMPLETE & VERIFIED` (PSI v5 API, dual mobile/desktop, CruX field data vs synthetic lab separation, INP field-only, TBT surrogate, write-policy lockdown, Step 7 Inngest workflow, REST API, Web UI scorecard, static score invariance).
8. **Visual Regression & Perceptual Change Detection (Task 6.3):** `COMPLETE & VERIFIED` (Pure deterministic 32-block dHash + luminance diff engine, zero-download precomputed hashes, Hero/Body/Footer aggregation, Step 6 Inngest workflow, REST API, Web UI card, static score invariance).
9. **Vision-Assisted Visual Hierarchy Review (Task 6.2):** `COMPLETE & VERIFIED` (Multimodal Gemini Vision provider, 7 visual dimensions, Step 5 Inngest workflow, REST API, Web UI card, static score invariance).
10. **Playwright Screenshot Capture Foundation & Secure Browser Pipeline (Task 6.1):** `COMPLETE & VERIFIED` (Sandboxed Chromium, SSRF interception, dual-viewport capture, private bucket with forced RLS, 15-minute signed URLs, Step 4 Inngest workflow, preview card).
11. **Integration Foundation & Security (Tasks 5.1 & 5.2):** `COMPLETE & VERIFIED` (AES-256-GCM encryption, SSRF protection, HMAC-SHA256 signatures, management UI, test ping interface).
12. **CSV Export for Findings & Recommendation Backlogs (Task 5.3):** `COMPLETE & VERIFIED` (RFC 4180-compliant streaming, formula injection defense, batch queries, UI export actions).
13. **Page-Level Analytics Import & Context Visualization (Task 5.4):** `COMPLETE & VERIFIED` (Business metrics ingestion, provenance labels, exposure tiers, business impact prioritization).
14. **Multi-Channel Alert Delivery:** `COMPLETE & VERIFIED` (Email, Slack Block Kit, Webhook dispatch with `buildAlertDeliveryKey` deduplication).
15. **Supabase Auth & Tenant Isolation Runtime:** `COMPLETE & VERIFIED` (Auth flows, workspace auto-provisioning, RBAC, tenant isolation, cross-tenant 404s).
16. **Secret Leakage:** `COMPLETE & VERIFIED` (0 occurrences of secrets in `apps/web/dist`).

### Monorepo Structure (`pnpm`)
- `supabase/migrations/`: Multi-tenant schema migrations (18 applied to `qzlffxlmrhqfjeohsnkm`: `20260827120000_init_multi_tenant_schema.sql` through `20260914120000_api_keys.sql`) defining 30 tables, private Supabase Storage bucket `audit-screenshots`, assignee organization membership trigger `trg_check_work_item_assignee`, partial unique indexes, unique token hash index, unique idempotency key index, isolated `SECURITY DEFINER` public report resolver, 10 atomic PostgreSQL RPCs, and explicit RLS policies for 4 roles (`owner`, `admin`, `member`, `viewer`).
- `packages/contracts/` (`@pagepilot/contracts`): Shared Zod schemas, TypeScript types, API key contracts (`api-key-types.ts`), workspace lifecycle contracts (`workspace-lifecycle-types.ts`), audit log types (`audit-log-types.ts`), billing contracts (`billing-types.ts`), feature flags & billing mode resolver (`feature-flags.ts`), CSV serialization, analytics contracts, screenshot contracts, visual analysis types, visual regression types, performance contracts, accessibility contracts, `API_ERROR_CODES`, `enforceUrlPolicy`, `normalizeDomain`, `getWeeklyWindow`, database entity contracts, version constants. 288 tests passing across 24 test files.
- `packages/audit-engine/` (`@pagepilot/audit-engine`): SSRF-safe fetch, Cheerio snapshot extraction, deterministic checks, structured Gemini audit, server-side scoring, static diff engine, visual diff engine, browser capture pipeline, multimodal visual review provider, performance provider, and accessibility provider. 201 tests passing across 16 test files.
- `packages/workflows/` (`@pagepilot/workflows`): Focused Inngest durable workflows package owning workflow definitions (`execute-audit-workflow` with Steps 4-8, `weekly-audit-scheduler`, `deliver-alert-notification`, `reconcile-queued-audits`), notification templates, notification providers, alert evaluation engine, and workflow store interfaces. 70 tests passing across 13 test files.
- `apps/web/` (`@pagepilot/web`): Vite + React 19 + TypeScript + Tailwind CSS v4 client application with `<ApiKeyManager />`, `<DataPrivacySettingsCard />`, `<DeleteWorkspaceModal />`, `<AuditLogViewer />`, `<BillingSettingsCard />`, `<QuotaLimitModal />`, `<AccessibilityEvidenceCard />`, `<PerformanceMetricsCard />`, `<VisualRegressionCard />`, `<VisualReviewCard />`, `<ScreenshotPreviewCard />`, `<WorkspaceShell />`, `<HistoricalReportView />`, `<ReportView />`, `<ReportComparisonView />`, and full workspace feature suites. 251 tests passing across 37 test files.
- `apps/api/` (`@pagepilot/api`): Express API on Vercel Node runtime including programmatic API router (`/api/v1`), API key management router, workspace lifecycle router (`GET /api/workspace/export`, `DELETE /api/workspace`, `GET /api/workspace/deletion-status`), audit log router, billing router, Stripe webhook handler with crash-safe ledger, atomic quota-enforced project/page routes, atomic quota-enforced audit routes, accessibility endpoint, performance endpoint, visual diff endpoint, visual analysis endpoint, screenshot endpoints, and Inngest serve handler. 298 tests passing across 40 test files (1 skipped).
- Root Vercel adapter (`api/analyze.ts`): Minimal pass-through handler delegating to `@pagepilot/api`.
- Total workspace test suite: **1108 tests passing across 130 test files (1 skipped)**.

---

## 2. Quality Gates & Verification Evidence

| Quality Gate | Command | Result | Status |
|---|---|---|---|
| **Workspace Typecheck** | `pnpm run typecheck` | 0 errors across all workspace projects | **PASS** |
| **Contracts Tests** | `pnpm vitest run packages/contracts/tests/` | 288 tests passing across 24 test files | **PASS** |
| **Audit Engine Tests** | `pnpm vitest run packages/audit-engine/tests/` | 201 tests passing across 16 test files | **PASS** |
| **Workflows Tests** | `pnpm vitest run packages/workflows/tests/` | 70 tests passing across 13 test files | **PASS** |
| **Web App Tests** | `pnpm vitest run apps/web/tests/` | 251 tests passing across 37 test files | **PASS** |
| **API Tests** | `pnpm vitest run apps/api/tests/` | 298 tests passing across 40 test files (1 skipped) | **PASS** |
| **Full Monorepo Suite** | `pnpm test` | 1108 tests passing across 130 test files (1 skipped) | **PASS** |
| **Production Build** | `pnpm run build` | Built `apps/web/dist/` (JS 895.64 kB / gzip 214.98 kB, CSS 83.62 kB / gzip 12.71 kB) | **PASS** |
| **Secret Leakage Review** | Ripgrep on `apps/web/dist/` | Zero instances of secrets or `pp_live_` or `key_hash` in client bundle | **PASS** |
| **API Key Cryptography & Hashing** | `pnpm vitest run apps/api/tests/api-key-crypto.test.ts` | 4 tests: 32-byte entropy generation with `pp_live_` prefix, SHA-256 pre-hash verification, timingSafeEqual constant-time equality, and tamper rejection | **PASS** |
| **API Key Authentication & Scope Middleware** | `pnpm vitest run apps/api/tests/api-key-auth.test.ts` | 8 tests: Bearer token parsing, invalid format rejection, unknown/revoked/expired rejection, valid key attachment, touchLastUsed invocation, and strict least-privilege scope enforcement | **PASS** |
| **API Key Management API** | `pnpm vitest run apps/api/tests/api-key-management-api.test.ts` | 7 tests: owner/admin creation with one-time plaintext key reveal, member/viewer 403 rejection, secret key omission from responses, audit logging (`actor_role = 'owner' | 'admin'`), listing without keyHash, revocation, and re-revocation rejection | **PASS** |
| **Programmatic Audits API & Invariants** | `pnpm vitest run apps/api/tests/programmatic-audits-api.test.ts` | 12 tests: async default (202 Accepted + statusUrl + Inngest dispatch), required Idempotency-Key validation, identical replay zero-consumption invariants, 409 on fingerprint mismatch, cross-tenant project 404s, sync opt-in lifecycle (queued -> running atomic claim, analysis, terminal report persistence), and sync replay semantics | **PASS** |
| **Queued Audit Reconciliation Workflow** | `pnpm vitest run packages/workflows/tests/queued-audit-reconciliation.test.ts` | 3 tests: discovers stale async queued runs (>2m) and redispatches with idempotency anchors, strictly ignores synchronous audits, and cleans up orphaned crashed sync audits (>3m) as `PROCESS_CRASHED` | **PASS** |
| **API Key Manager Web UI** | `pnpm vitest run apps/web/tests/api-key-manager.test.tsx` | 4 tests: key listing with prefix/scopes/expiry badges, create modal with scope selection, one-time secret display modal with clipboard copy warning, and revocation modal | **PASS** |
| **Live Supabase API Key Runtime Smoke** | `pnpm vitest run apps/api/tests/api-key-runtime-smoke.test.ts` | Verified live against dedicated project `qzlffxlmrhqfjeohsnkm`: `public.api_keys` with forced RLS, client write rejection (`42501`), `claim_and_create_programmatic_audit_atomic` RPC execution, replay idempotency, 409 fingerprint mismatch rejection, cross-tenant project 404 rejection, key revocation, and secret scan | **PASS** |
| **Workspace Data Direct-Streaming Export** | `pnpm vitest run apps/api/tests/workspace-export.test.ts` | 4 tests: owner/admin streaming all 26 tables, member/viewer 403 rejection, exclusion of `token_hash`, `encrypted_credentials`, and `key_hash`, non-bundling metadata notice, and audit log recording | **PASS** |
| **Workspace GDPR Deletion & Crash Recovery** | `pnpm vitest run apps/api/tests/workspace-deletion.test.ts` | 8 tests: owner-only access, dual confirmation validation, direct `purgeWorkspaceAtomic` confirmation phrase mismatch rejection, Stripe-first failure ordering, lease fencing rejection of stale workers, concurrent deletion idempotency, and crash recovery | **PASS** |
| **Data & Privacy Web UI** | `pnpm vitest run apps/web/tests/data-privacy-ui.test.tsx` | 6 tests: export download trigger, non-bundling notice, owner-only danger zone, double confirmation validation, and session invalidation | **PASS** |
| **Live Supabase Workspace Lifecycle Runtime Smoke** | `pnpm vitest run apps/api/tests/workspace-lifecycle-runtime-smoke.test.ts` | 9 assertions: table `workspace_deletion_jobs` with forced RLS, Task 7.2 immutability trigger block, non-owner rejection, slug mismatch rejection, direct owner call with wrong/missing phrase rejection, stale worker lease fencing, atomic purge execution with immutability bypass, storage cleanup of tracked + orphaned files, and job completion on dedicated project `qzlffxlmrhqfjeohsnkm` | **PASS** |
| **Tenant Audit Logging & Outbox Durability** | `pnpm vitest run apps/api/tests/audit-logger-service.test.ts apps/api/tests/audit-instrumentation.test.ts` | 11 tests: non-blocking logger errors, durable outbox queuing on write failure, sensitive key redaction, concurrency-safe `drainOutbox()`, and route instrumentation across projects, pages, and members | **PASS** |
| **Tenant Audit Logs API & CSV Streaming** | `pnpm vitest run apps/api/tests/audit-logs-api.test.ts` | 7 tests: owner/admin retrieval, member/viewer 403 rejection, filtering, pagination, tenant isolation, and RFC 4180 streaming CSV export with formula defense | **PASS** |
| **Audit Log Viewer Web UI** | `pnpm vitest run apps/web/tests/audit-log-viewer.test.tsx` | 5 tests: role restriction display, record rendering, action filtering, details inspection modal, and CSV export trigger | **PASS** |
| **Live Supabase Audit Logging Runtime Smoke** | `pnpm vitest run apps/api/tests/audit-logs-runtime-smoke.test.ts` | 4 tests: verified live Supabase `tenant_audit_logs` & `tenant_audit_log_outbox` tables with forced RLS, client write rejections (`42501`), immutability trigger blocking direct `UPDATE` & `DELETE` (SQLSTATE `27000`), controlled tenant purge via `allow_tenant_purge='on'`, and atomic outbox claim RPC on dedicated project `qzlffxlmrhqfjeohsnkm` | **PASS** |
| **Billing Concurrency & Race Safety** | `pnpm vitest run apps/api/tests/billing-concurrency.test.ts` | 5 tests: atomic page creation under 1-page quota, concurrent 3-page quota, concurrent audit quota reservation, 0 quota on replay, quota retention on downstream failure | **PASS** |
| **Stripe Webhook Crash-Safe Ledger** | `pnpm vitest run apps/api/tests/stripe-webhook.test.ts` | 7 deterministic integration tests: HMAC-SHA256 signature verification, atomic claim and processing, duplicate event suppression, 503 on active lease, crashed worker reclamation (60s), out-of-order monotonic guard, 500 on mutation failure | **PASS** |
| **Live Supabase Billing Runtime Smoke** | `pnpm vitest run apps/api/tests/billing-runtime-smoke.test.ts` | 4 tests: verified live Supabase `subscriptions`, `usage_records`, and `stripe_webhook_events` tables & forced RLS, client write rejections (`42501`), all 5 atomic stored procedures, live Supabase concurrency & race-safe quota enforcement (concurrent page creation exactly 1 success / 4 rejected; concurrent audit creation exactly 1 success / 4 rejected; idempotent replay zero consumption), and secret scan on dedicated project `qzlffxlmrhqfjeohsnkm` | **PASS** |
| **Live PageSpeed Runtime Smoke** | `pnpm vitest run apps/api/tests/performance-runtime-smoke.test.ts` | 6 tests: verified live Supabase `page_performance_metrics` table & forced RLS, real Google PageSpeed Insights evaluation of `example.com`, static score invariance, failure isolation, API RBAC, and secret scan | **PASS** |
| **Live Visual Regression Smoke** | `pnpm vitest run apps/api/tests/visual-regression-runtime-smoke.test.ts` | 5 tests: verified live Supabase `visual_diff_results` table & forced RLS, real Playwright dual capture of `example.com` with 32-block hashing, static score invariance, failure isolation, and secret scan | **PASS** |
| **Live Browser, Storage & Vision Smoke** | `pnpm vitest run apps/api/tests/visual-analysis-runtime-smoke.test.ts` | Verified live Supabase table & forced RLS, real Playwright capture of `example.com`, real Gemini Vision generation, byte-for-byte static score invariance, forced failure isolation, and cross-tenant 404s | **PASS** |
| **Static Supabase Schema & SQL RLS Verification** | `pnpm vitest run packages/contracts/tests/migration-schema.test.ts` | 28 tests validating table definitions, RLS forced policies, foreign keys, indexes, triggers, storage buckets, and atomic RPC functions | **PASS** |
| **Runtime PagePilot Dedicated Database & Storage Verification** | Live Supabase Instance `qzlffxlmrhqfjeohsnkm` | All 17 migrations applied; 29 tables created with forced RLS; private storage bucket `audit-screenshots` operational; live auth, workspace auto-provisioning, RBAC, analytics, screenshots, visual reviews, visual diff results, performance metrics, accessibility evaluations, billing subscriptions, immutable audit logs, purge RPCs, and tenant isolation verified | **PASS** |
| **Runtime Inngest Cloud Workflow Execution** | Staging Inngest Server | Multi-channel serve endpoint introspection & mock execution verified; live Inngest cloud dispatch ready | **READY** |
| **Real Transactional Email Notification Dispatch** | Staging Transactional Provider | HTML/plain-text rendering & mock/console providers verified; live external SMTP/transactional dispatch ready | **READY** |

---

## 3. Current Architecture & Workspace Status

- **Package Manager:** `pnpm` (v11.10.0, Node v24.14.1) initialized via `packageManager: "pnpm@11.10.0"` in `package.json`.
- **Workspace Config:** `pnpm-workspace.yaml` active targeting `apps/*` and `packages/*` with `protobufjs: true` build script approved.
- **Monorepo Layout:**
  - `supabase/migrations/`: Database migrations (17 applied to `qzlffxlmrhqfjeohsnkm`: `20260827120000_init_multi_tenant_schema.sql` through `20260913120000_workspace_lifecycle_and_purge.sql`) defining 29 tables, private Supabase Storage bucket `audit-screenshots`, assignee organization membership trigger `trg_check_work_item_assignee`, partial unique indexes, unique token hash index, isolated `SECURITY DEFINER` public report resolver, 9 atomic PostgreSQL RPCs, and explicit RLS policies for 4 roles (`owner`, `admin`, `member`, `viewer`).
  - `packages/contracts/` (`@pagepilot/contracts`): Shared Zod schemas, TypeScript types, workspace lifecycle contracts (`workspace-lifecycle-types.ts`), audit log types (`audit-log-types.ts`), billing contracts (`billing-types.ts`), feature flags (`feature-flags.ts`), CSV serialization, analytics contracts, screenshot contracts, visual analysis contracts, visual regression types, performance contracts, accessibility contracts, `API_ERROR_CODES`, `enforceUrlPolicy`, `normalizeDomain`, `getWeeklyWindow`, database entity contracts, version constants.
  - `packages/audit-engine/` (`@pagepilot/audit-engine`): SSRF-safe fetch, Cheerio snapshot extraction, deterministic checks, structured Gemini audit, server-side scoring, static diff engine, visual diff engine, browser capture pipeline, multimodal Gemini vision provider, performance provider, and accessibility provider.
  - `packages/workflows/` (`@pagepilot/workflows`): Focused Inngest durable workflows package owning workflow definitions (`execute-audit-workflow` with Steps 4-8, `weekly-audit-scheduler`, `deliver-alert-notification`), notification templates, notification providers, alert evaluation engine, and workflow store interfaces.
  - `apps/web/` (`@pagepilot/web`): Vite + React 19 + TypeScript + Tailwind CSS v4 client application with `<DataPrivacySettingsCard />`, `<DeleteWorkspaceModal />`, `<AuditLogViewer />`, `<BillingSettingsCard />`, `<QuotaLimitModal />`, `<AccessibilityEvidenceCard />`, `<PerformanceMetricsCard />`, `<VisualRegressionCard />`, `<VisualReviewCard />`, `<ScreenshotPreviewCard />`, `<WorkspaceShell />`, `<HistoricalReportView />`, `<ReportView />`, `<ReportComparisonView />`, and full workspace feature suites.
  - `apps/api/` (`@pagepilot/api`): Express API on Vercel Node runtime including workspace lifecycle router (`GET /api/workspace/export`, `DELETE /api/workspace`, `GET /api/workspace/deletion-status`), audit log router, billing router, Stripe webhook handler with crash-safe ledger, atomic quota-enforced project/page routes, atomic quota-enforced audit routes, accessibility endpoint, performance endpoint, visual diff endpoint, visual analysis endpoint, screenshot endpoints, and Inngest serve handler.
  - Root Vercel adapter (`api/analyze.ts`): Minimal pass-through handler delegating to `@pagepilot/api`.
- **Dependency Flow:**
  - `apps/web` $\rightarrow$ `@pagepilot/contracts`
  - `apps/api` $\rightarrow$ `@pagepilot/contracts`, `@pagepilot/audit-engine`, `@pagepilot/workflows`
  - `packages/workflows` $\rightarrow$ `@pagepilot/contracts`, `@pagepilot/audit-engine`
  - `packages/audit-engine` $\rightarrow$ `@pagepilot/contracts`
  - `packages/contracts` $\rightarrow$ zero workspace dependencies
- **Lockfile:** `pnpm-lock.yaml` active and synchronized.
- **Deployment:** Vercel project serving Vite static output (`apps/web/dist/`) and Express serverless function (`/api/analyze` + `/api/inngest`).

---

## 4. Known Issues & Operational Notes

- **Dedicated PagePilot Supabase Project Active:** Dedicated Supabase project `qzlffxlmrhqfjeohsnkm` is fully configured and runtime verified. All 17 migrations applied, 29 tables + private bucket `audit-screenshots` operational, RLS active and forced, atomic RPCs verified.
- **Deletion Lease Fencing & Stale Worker Protection:** Every state transition on `workspace_deletion_jobs` enforces matching `lease_token UUID`. If a worker's 60s lease expires and another worker claims the job, the stale worker's next advance call returns `false` and halts immediately.
- **Audit Log Immutability Bypass Scope:** The Task 7.2 immutability trigger (`trg_tenant_audit_logs_immutability`) is bypassed strictly within the transaction of `public.purge_workspace_atomic` via `set_config('pagepilot.allow_tenant_purge', 'on', true)`. Outside of an authenticated owner-verified purge transaction, deletes and updates on `tenant_audit_logs` remain unconditionally blocked with SQLSTATE `27000`.
- **Production Billing Mode Safeguard:** Centralized `resolveBillingMode(env)` enforces `BILLING_MODE = "enforce"` in production environments. If configured with `bypass` under `NODE_ENV === "production"`, the server throws `ConfigurationError` and halts boot.
- **Non-Destructive Downgrades:** Downgrading plans automatically pauses excess active pages (`is_active = false`) without deleting records or historical reports.
- **Audit Quota Reservation Semantics:** Quotas are consumed when `audit_run` records are accepted/created. Replays or retries of an existing `audit_run_id` consume 0 additional quota. Failed downstream analysis retains the reservation.
- **Google PageSpeed API Key & Anonymous Quota:** The PageSpeed Insights API uses `PAGESPEED_API_KEY` or `GOOGLE_PAGESPEED_API_KEY` (server-side only). If anonymous quota returns 429, `GooglePageSpeedProvider` retries with exponential backoff and gracefully captures failure states without aborting the audit.
- **INP Field-Only Availability & TBT Surrogate:** INP is field-only in CrUX; synthetic lab runs report `null`/unavailable. TBT serves as the lab surrogate for responsiveness.
- **Performance & Visual Regression Alert Invariance:** Performance and visual regression measurements do NOT trigger outbound email/Slack/webhook alerts.
- **Zero-Download Visual Comparison:** Perceptual and 32-block hashes stored in `public.audit_screenshots` allow image comparison without downloads.
- **Gemini API JSON Schema Bounds Stripping:** Google Generative Language API strictly rejects JSON schema bounds keywords (`minLength`, `maxLength`, `minItems`, `maxItems`). `geminiVisionResponseJsonSchema` strips these for wire dispatch, while domain Zod schemas enforce validation post-parse.
- **Gemini Vision Latency & Retry:** Multimodal image evaluation uses a 60-second timeout with automated exponential backoff on transient 503/429 errors.
- **Playwright Chromium Sandboxing & System Fallback:** Headless Chromium falls back to installed Google Chrome or Microsoft Edge binaries when dedicated Playwright headless shell binaries are unavailable.
- **Test Worker Threading on Windows:** Vitest root config and `package.json` use `--pool=threads` with 20s timeouts to ensure rock-solid, deterministic test execution across all test files on Windows.

---

## 5. Exact Next Task

- **Completed Milestones & Tasks:**
  - Milestone 0 — Product Foundation & Monorepo Setup (Tasks 0.1, 0.2, 0.3, 0.4, 0.5) **COMPLETE & VERIFIED**
  - Milestone 1 — Core Audit MVP **COMPLETE & VERIFIED**
  - Milestone 2 — Accounts & Projects (Tasks 2.1–2.5) **COMPLETE & FULLY VERIFIED ON LIVE SUPABASE**
  - Milestone 3 — Continuous Monitoring & Alerts (Tasks 3.1–3.6) **COMPLETE & FULLY VERIFIED ON LIVE SUPABASE**
  - Milestone 4 — Collaboration & Prioritization (Tasks 4.1–4.4) **COMPLETE & FULLY VERIFIED ON LIVE SUPABASE**
  - Milestone 5 — Integrations & Measurement — Tasks 5.1, 5.2, 5.3, 5.4 **COMPLETE & FULLY VERIFIED ON LIVE SUPABASE**
  - Milestone 6 — Deep Analysis Pipeline — Tasks 6.1–6.5 **COMPLETE & FULLY VERIFIED**
  - Milestone 7 — Commercial & Enterprise — Task 7.1: Commercial Controls, Stripe Billing & Server-Enforced Plan Limits **COMPLETE & FULLY VERIFIED**
  - Milestone 7 — Commercial & Enterprise — Task 7.2: Tenant Audit Logging & Security Operations **COMPLETE & FULLY VERIFIED**
  - Milestone 7 — Commercial & Enterprise — Task 7.3: Workspace Data Export & GDPR Deletion Compliance **COMPLETE & FULLY VERIFIED**
  - Milestone 7 — Commercial & Enterprise — Task 7.4: Programmatic API Keys & Usage Governance **COMPLETE & FULLY VERIFIED**
- **Exact Next Task:** Milestone 7: Commercial & Enterprise — Task 7.5: SAML / SSO Assessment & Enterprise Readiness.
