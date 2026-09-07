# PagePilot — Current Status

**Last Updated:** September 2026  
**Current Milestone:** Milestone 7 — Commercial & Enterprise (Tasks 7.1 & 7.2 COMPLETE & FULLY VERIFIED; Task 7.3 Planned)  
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

The PagePilot monorepo architecture, core landing-page audit MVP, multi-tenant persistence foundation, workspace UI, continuous monitoring workflows & alerts, collaboration & prioritization backlog, read-only shared reports, Slack / Webhook integrations with full management UI and interactive test ping interface, RFC 4180-compliant memory-safe CSV export streams with formula-injection defense, page-level analytics context import with deterministic business impact prioritization, the Playwright screenshot capture foundation (Task 6.1), the Vision-Assisted Visual Hierarchy Review (Task 6.2), the Visual Regression & Perceptual Change Detection engine (Task 6.3), the Lighthouse / PageSpeed Insights Performance measurement pipeline (Task 6.4), the Automated axe-core Accessibility Evaluation engine (Task 6.5), the **Commercial Controls, Stripe Billing & Server-Enforced Plan Limits (Task 7.1)**, and the **Tenant Audit Logging & Security Operations (Task 7.2)** are **fully implemented and verified**.

### Implementation & Verification Status Breakdown:
1. **Tenant Audit Logging & Security Operations (Task 7.2):** `COMPLETE & VERIFIED`
   - **Append-Only Immutable Ledger:** Table `public.tenant_audit_logs` created with multi-tenant indexes and forced RLS. Captures 13 standardized security actions (`member.invited`, `member.removed`, `project.created`, `project.deleted`, `page.created`, `page.deleted`, `integration.created`, `integration.deleted`, `share_link.created`, `share_link.revoked`, `api_key.created`, `api_key.revoked`, `billing.subscription_changed`) with actor user ID, role, entity type/id, timestamp, IP address, user agent, and sanitized details.
   - **Database Engine-Level Immutability:** Trigger `trg_tenant_audit_logs_immutability` executing `public.enforce_tenant_audit_logs_immutability()` unconditionally forbids `UPDATE` (raising SQLSTATE `27000`), and blocks `DELETE` (raising SQLSTATE `27000`) unless explicitly running inside an authorized workspace purge transaction where `current_setting('pagepilot.allow_tenant_purge', true) = 'on'`.
   - **Zero Client Write Policies:** RLS completely withholds `INSERT`, `UPDATE`, and `DELETE` client policies. All writes execute server-side via service role.
   - **Non-Blocking Mutation Guarantee & Durable Outbox:** Failed audit log writes are caught without failing the user mutation, and are durably persisted to `public.tenant_audit_log_outbox`. Concurrency-safe atomic stored procedure `public.claim_audit_log_outbox_events` uses `FOR UPDATE SKIP LOCKED` to prevent duplicate worker claiming during outbox drains.
   - **Deep Secret Sanitization:** Recursive redaction of sensitive keys (`token`, `secret`, `api_key`, `password`, `authorization`, `cookie`, `credential`) before both direct and outbox persistence.
   - **Workspace Route Instrumentation:** Existing routes in `projects`, `integrations`, `share`, `billing`, and workspace member endpoints instrumented without duplicate business logic.
   - **API & Streaming RFC 4180 CSV Export:** Paginated `GET /api/workspace/audit-logs` endpoint with action/date/entity filters, role gating (`owner`/`admin`), and formula-safe CSV streaming with UTF-8 BOM.
   - **Web UI:** `<AuditLogViewer />` integrated into `WorkspaceShell` with action filter, date range, table, JSON details inspector modal, and role-based gating.
   - **Live Supabase Verification:** Verified live against dedicated project `qzlffxlmrhqfjeohsnkm` (`audit-logs-runtime-smoke.test.ts` passing all 4 tests).
2. **Commercial Controls, Stripe Billing & Plan Limits (Task 7.1):** `COMPLETE & VERIFIED`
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
3. **Application / Contracts / Tests / Build:** `COMPLETE & VERIFIED` (1023 tests passing across 117 test files, 1 skipped, 0 typecheck errors, production build verified).
4. **Dedicated PagePilot Supabase Project & Storage:** `COMPLETE & VERIFIED` (Project ref `qzlffxlmrhqfjeohsnkm` active, 16 migrations applied, 28 tables operational with RLS enabled and forced, private storage bucket `audit-screenshots` created with 10MB limit and MIME-type restrictions, indexes, foreign keys, constraints, and atomic RPC functions verified).
4. **Automated axe-core Accessibility Evaluation (Task 6.5):** `COMPLETE & VERIFIED` (Pluggable `AccessibilityAuditProvider`, WCAG 2.1 AA checks in sandboxed Chromium, dual mobile & desktop, impact normalization, canonical selectors, bounded payloads, SELECT-only RLS, Step 8 Inngest workflow, REST API, Web UI card, static score invariance).
5. **Lighthouse / PageSpeed Insights Performance (Task 6.4 & Write-Policy Lockdown):** `COMPLETE & VERIFIED` (PSI v5 API, dual mobile/desktop, CruX field data vs synthetic lab separation, INP field-only, TBT surrogate, write-policy lockdown, Step 7 Inngest workflow, REST API, Web UI scorecard, static score invariance).
6. **Visual Regression & Perceptual Change Detection (Task 6.3):** `COMPLETE & VERIFIED` (Pure deterministic 32-block dHash + luminance diff engine, zero-download precomputed hashes, Hero/Body/Footer aggregation, Step 6 Inngest workflow, REST API, Web UI card, static score invariance).
7. **Vision-Assisted Visual Hierarchy Review (Task 6.2):** `COMPLETE & VERIFIED` (Multimodal Gemini Vision provider, 7 visual dimensions, Step 5 Inngest workflow, REST API, Web UI card, static score invariance).
8. **Playwright Screenshot Capture Foundation & Secure Browser Pipeline (Task 6.1):** `COMPLETE & VERIFIED` (Sandboxed Chromium, SSRF interception, dual-viewport capture, private bucket with forced RLS, 15-minute signed URLs, Step 4 Inngest workflow, preview card).
9. **Integration Foundation & Security (Tasks 5.1 & 5.2):** `COMPLETE & VERIFIED` (AES-256-GCM encryption, SSRF protection, HMAC-SHA256 signatures, management UI, test ping interface).
10. **CSV Export for Findings & Recommendation Backlogs (Task 5.3):** `COMPLETE & VERIFIED` (RFC 4180-compliant streaming, formula injection defense, batch queries, UI export actions).
11. **Page-Level Analytics Import & Context Visualization (Task 5.4):** `COMPLETE & VERIFIED` (Business metrics ingestion, provenance labels, exposure tiers, business impact prioritization).
12. **Multi-Channel Alert Delivery:** `COMPLETE & VERIFIED` (Email, Slack Block Kit, Webhook dispatch with `buildAlertDeliveryKey` deduplication).
13. **Supabase Auth & Tenant Isolation Runtime:** `COMPLETE & VERIFIED` (Auth flows, workspace auto-provisioning, RBAC, tenant isolation, cross-tenant 404s).
14. **Secret Leakage:** `COMPLETE & VERIFIED` (0 occurrences of secrets in `apps/web/dist`).

### Monorepo Structure (`pnpm`)
- `supabase/migrations/`: Multi-tenant schema migrations (15 applied to `qzlffxlmrhqfjeohsnkm`: `20260827120000_init_multi_tenant_schema.sql` through `20260911120000_commercial_billing_and_subscriptions.sql`) defining 26 core tables, private Supabase Storage bucket `audit-screenshots`, assignee organization membership trigger `trg_check_work_item_assignee`, partial unique indexes, unique token hash index, isolated `SECURITY DEFINER` public report resolver, 5 atomic billing & quota PostgreSQL RPCs, and explicit RLS policies for 4 roles (`owner`, `admin`, `member`, `viewer`).
- `packages/contracts/` (`@pagepilot/contracts`): Shared Zod schemas, TypeScript types, billing contracts (`billing-types.ts`), feature flags & billing mode resolver (`feature-flags.ts`), CSV serialization, analytics contracts, screenshot contracts, visual analysis types, visual regression types, performance contracts, accessibility contracts, `API_ERROR_CODES`, `enforceUrlPolicy`, `normalizeDomain`, `getWeeklyWindow`, database entity contracts, version constants. 251 tests passing across 21 test files.
- `packages/audit-engine/` (`@pagepilot/audit-engine`): SSRF-safe fetch, Cheerio snapshot extraction, deterministic checks, structured Gemini audit, server-side scoring, static diff engine, visual diff engine, browser capture pipeline, multimodal visual review provider, performance provider, and accessibility provider. 201 tests passing across 16 test files.
- `packages/workflows/` (`@pagepilot/workflows`): Focused Inngest durable workflows package owning workflow definitions (`execute-audit-workflow` with Steps 4-8, `weekly-audit-scheduler`, `deliver-alert-notification`), notification templates, notification providers, alert evaluation engine, and workflow store interfaces. 67 tests passing across 12 test files.
- `apps/web/` (`@pagepilot/web`): Vite + React 19 + TypeScript + Tailwind CSS v4 client application with `<BillingSettingsCard />`, `<QuotaLimitModal />`, `<AccessibilityEvidenceCard />`, `<PerformanceMetricsCard />`, `<VisualRegressionCard />`, `<VisualReviewCard />`, `<ScreenshotPreviewCard />`, `<WorkspaceShell />`, `<HistoricalReportView />`, `<ReportView />`, `<ReportComparisonView />`, and full workspace feature suites. 236 tests passing across 34 test files.
- `apps/api/` (`@pagepilot/api`): Express API on Vercel Node runtime including billing router (`GET /overview`, `POST /checkout`, `POST /customer-portal`), Stripe webhook handler with crash-safe ledger (`POST /webhooks/stripe`), atomic quota-enforced project/page routes, atomic quota-enforced audit routes, accessibility endpoint, performance endpoint, visual diff endpoint, visual analysis endpoint, screenshot endpoints, and Inngest serve handler. 232 tests passing across 29 test files (1 skipped).
- Root Vercel adapter (`api/analyze.ts`): Minimal pass-through handler delegating to `@pagepilot/api`.
- Total workspace test suite: **1023 tests passing across 117 test files (1 skipped)**.

---

## 2. Quality Gates & Verification Evidence

| Quality Gate | Command | Result | Status |
|---|---|---|---|
| **Workspace Typecheck** | `pnpm run typecheck` | 0 errors across all workspace projects | **PASS** |
| **Contracts Tests** | `pnpm vitest run packages/contracts/tests/` | 259 tests passing across 22 test files | **PASS** |
| **Audit Engine Tests** | `pnpm vitest run packages/audit-engine/tests/` | 201 tests passing across 16 test files | **PASS** |
| **Workflows Tests** | `pnpm vitest run packages/workflows/tests/` | 67 tests passing across 12 test files | **PASS** |
| **Web App Tests** | `pnpm vitest run apps/web/tests/` | 241 tests passing across 35 test files | **PASS** |
| **API Tests** | `pnpm vitest run apps/api/tests/` | 255 tests passing across 32 test files (1 skipped) | **PASS** |
| **Full Monorepo Suite** | `pnpm test` | 1023 tests passing across 117 test files (1 skipped) | **PASS** |
| **Production Build** | `pnpm run build` | Built `apps/web/dist/` (JS 854.19 kB / gzip 207.63 kB, CSS 81.13 kB / gzip 12.51 kB) | **PASS** |
| **Secret Leakage Review** | Ripgrep on `apps/web/dist/` | Zero instances of `SUPABASE_SERVICE_ROLE_KEY`, `GEMINI_API_KEY`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `INNGEST_SIGNING_KEY`, or `PAGESPEED_API_KEY` | **PASS** |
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
| **Static Supabase Schema & SQL RLS Verification** | `pnpm vitest run packages/contracts/tests/migration-schema.test.ts` | 27 tests validating table definitions, RLS forced policies, foreign keys, indexes, triggers, storage buckets, and atomic RPC functions | **PASS** |
| **Runtime PagePilot Dedicated Database & Storage Verification** | Live Supabase Instance `qzlffxlmrhqfjeohsnkm` | All 16 migrations applied; 28 tables created with forced RLS; private storage bucket `audit-screenshots` operational; live auth, workspace auto-provisioning, RBAC, analytics, screenshots, visual reviews, visual diff results, performance metrics, accessibility evaluations, billing subscriptions, immutable audit logs, and tenant isolation verified | **PASS** |
| **Runtime Inngest Cloud Workflow Execution** | Staging Inngest Server | Multi-channel serve endpoint introspection & mock execution verified; live Inngest cloud dispatch ready | **READY** |
| **Real Transactional Email Notification Dispatch** | Staging Transactional Provider | HTML/plain-text rendering & mock/console providers verified; live external SMTP/transactional dispatch ready | **READY** |

---

## 3. Current Architecture & Workspace Status

- **Package Manager:** `pnpm` (v11.10.0, Node v24.14.1) initialized via `packageManager: "pnpm@11.10.0"` in `package.json`.
- **Workspace Config:** `pnpm-workspace.yaml` active targeting `apps/*` and `packages/*` with `protobufjs: true` build script approved.
- **Monorepo Layout:**
  - `supabase/migrations/`: Database migrations (16 applied to `qzlffxlmrhqfjeohsnkm`: `20260827120000_init_multi_tenant_schema.sql` through `20260912120000_tenant_audit_logging.sql`) defining 28 core tables, private Supabase Storage bucket `audit-screenshots`, assignee organization membership trigger `trg_check_work_item_assignee`, partial unique indexes, unique token hash index, isolated `SECURITY DEFINER` public report resolver, 6 atomic PostgreSQL RPCs, and explicit RLS policies for 4 roles (`owner`, `admin`, `member`, `viewer`).
  - `packages/contracts/` (`@pagepilot/contracts`): Shared Zod schemas, TypeScript types, audit log types (`audit-log-types.ts`), billing contracts (`billing-types.ts`), feature flags (`feature-flags.ts`), CSV serialization, analytics contracts, screenshot contracts, visual analysis contracts, visual regression types, performance contracts, accessibility contracts, `API_ERROR_CODES`, `enforceUrlPolicy`, `normalizeDomain`, `getWeeklyWindow`, database entity contracts, version constants.
  - `packages/audit-engine/` (`@pagepilot/audit-engine`): SSRF-safe fetch, Cheerio snapshot extraction, deterministic checks, structured Gemini audit, server-side scoring, static diff engine, visual diff engine, browser capture pipeline, multimodal Gemini vision provider, performance provider, and accessibility provider.
  - `packages/workflows/` (`@pagepilot/workflows`): Focused Inngest durable workflows package owning workflow definitions (`execute-audit-workflow` with Steps 4-8, `weekly-audit-scheduler`, `deliver-alert-notification`), notification templates, notification providers, alert evaluation engine, and workflow store interfaces.
  - `apps/web/` (`@pagepilot/web`): Vite + React 19 + TypeScript + Tailwind CSS v4 client application with `<AuditLogViewer />`, `<BillingSettingsCard />`, `<QuotaLimitModal />`, `<AccessibilityEvidenceCard />`, `<PerformanceMetricsCard />`, `<VisualRegressionCard />`, `<VisualReviewCard />`, `<ScreenshotPreviewCard />`, `<WorkspaceShell />`, `<HistoricalReportView />`, `<ReportView />`, `<ReportComparisonView />`, and full workspace feature suites.
  - `apps/api/` (`@pagepilot/api`): Express API on Vercel Node runtime including audit log router (`GET /api/workspace/audit-logs`), billing router, Stripe webhook handler with crash-safe ledger, atomic quota-enforced project/page routes, atomic quota-enforced audit routes, accessibility endpoint, performance endpoint, visual diff endpoint, visual analysis endpoint, screenshot endpoints, and Inngest serve handler.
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

- **Dedicated PagePilot Supabase Project Active:** Dedicated Supabase project `qzlffxlmrhqfjeohsnkm` is fully configured and runtime verified. All 16 migrations applied, 28 tables + private bucket `audit-screenshots` operational, RLS active and forced, atomic RPCs verified.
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
- **Exact Next Task:** Milestone 7: Commercial & Enterprise — Task 7.3: Enterprise Data Lifecycle & Controlled Workspace Deletion (GDPR/tenant deletion cascade, tenant data export package, retention policy enforcement, and audit ledger preservation).
