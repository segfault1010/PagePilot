# PagePilot — Architectural Decisions

Companion to `docs/PLAN.md`. Decisions are recorded in the order they are made; a later decision must not silently contradict an earlier one.

## D1 — Single Vercel project, no monorepo (Phase 1)

One repository deploys as one Vercel project: static frontend plus serverless API under the same routing model. No workspace/monorepo tooling. This keeps local development and deployment simple, per PLAN.md's summary.

## D2 — Frontend stack: Vite + React + TypeScript + Tailwind CSS (Phase 1)

Vite with the official React plugin and strict TypeScript. Tailwind CSS v4 is wired through `@tailwindcss/vite` (no PostCSS config, no `tailwind.config.js`). No component library, chart library, or UI framework is introduced; the score ring will be CSS/SVG per PLAN.md.

## D3 — API: Express-backed Vercel Node function at `/api/analyze` (Phase 1)

`api/analyze.ts` is a thin adapter from Vercel's Node handler to an Express app created in `src/server/http/app.ts`. All routing and error handling lives in server modules so the deployment entry point stays trivial. The function is configured with a 30-second max duration and `Cache-Control: no-store` on `/api/*` via `vercel.json`.

## D4 — Shared Zod contract (Phase 1)

`src/shared/audit-types.ts` is the single source of truth for the analyze request, report shape, and stable error envelope (`{ code, message, retryable }`). Client and server import the same schemas and inferred types. Stricter Gemini-output validation arrives in Phase 5 inside `src/server/schemas/audit.ts`, built on these shared shapes.

## D5 — Local development via `vercel dev` (Phase 1)

The canonical command is `vercel dev`, which runs the Vite dev server and the local API functions under the deployed routing model. Plain `npm run dev` (Vite only) remains available for pure-frontend work but does not exercise the API route.

## D6 — No database, auth, persistence, or background jobs (Phase 1)

MVP boundary from AGENTS.md and PLAN.md. The service is stateless; the later rate limit will be in-memory per warm instance and is explicitly not an authentication system.

## D7 — Phase 1 API behavior: controlled 501 (Phase 1)

Until the pipeline phases land, `POST /api/analyze` responds `501` with the stable envelope `{ code: "NOT_IMPLEMENTED", message, retryable: false }`. Malformed JSON yields `400 BAD_REQUEST`, unsupported methods yield `405 METHOD_NOT_ALLOWED`, unknown API routes yield `404 NOT_FOUND`. No fetching, extraction, AI calls, or scoring exist yet.

## D8 — Package manager: npm (Phase 1)

No lockfile or manifest existed when the project was initialized; npm was chosen as the lowest-friction default for a single-project Vercel deployment.

## D9 — Testing stack: Vitest + Supertest (Phase 1)

Matches PLAN.md's testing section. React Testing Library and jsdom are deferred until the first phase that renders testable UI behavior. Phase 1 ships only contract unit tests and API-shell integration tests.

## D10 — Environment variables are server-only (Phase 1)

`GEMINI_API_KEY` and `GEMINI_MODEL` are documented in `.env.example`, never prefixed with `VITE_`, never imported by client code, and never committed. Production values are set in the Vercel dashboard.

## D11 — UI testing stack activated: jsdom + Testing Library (Phase 2)

PLAN.md names React Testing Library for form/report/error rendering; jsdom and Testing Library were deferred in D9 until UI behavior existed. They are now added as dev dependencies. UI tests live in `tests/ui/`; API and contract tests stay on the node environment via a per-file environment pragma.

## D12 — Static state flow until the API is wired (Phase 2)

With no backend behavior yet, submitting a valid URL runs the presentational phases from PLAN.md ("Checking URL", "Reading page structure", "Preparing UX audit") and then shows the report view populated with the shared sample fixture, clearly labeled as sample data — it never claims to be a real analysis of the entered URL. The failure state is reachable through a footer preview affordance; Phase 3 replaces that with real API error handling. The client makes no network calls in this phase.

## D13 — Client URL normalization is cosmetic, not security (Phase 2)

Client-side validation only normalizes (scheme defaulting to https://) and checks syntax/supported protocol to give fast inline feedback. All security-relevant rules (private destinations, ports, credentials, redirects) remain server-side and arrive with Phase 3+.

## D14 — Shared URL policy, authoritative server validation, placeholder success (Phase 3)

- `src/shared/url-policy.ts` is the single source for URL rules (absolute http/https only, no credentials, scheme-matched standard ports 80/443). The client uses it for inline feedback; the server enforces it independently — client checks are never trusted.
- Every syntactic/policy URL rejection maps to `400 INVALID_URL` in this phase. `403 BLOCKED_DESTINATION` is reserved for the Phase 4 network-layer destination checks (DNS/IP), which do not exist yet.
- Oversized request bodies map to `413 REQUEST_TOO_LARGE`; wrong methods include an `Allow: POST` header. `422` stays reserved per PLAN.md. Rate limiting (429) and configuration failures (503) are deferred — nothing triggers them yet.
- Valid requests receive `200` with the static sample report from `src/shared/sample-report.ts` (moved there so API and client render identical data). The UI keeps its "sample data" labeling; no real analysis exists until Phase 4–5.
- The client (`features/analysis/api.ts`) posts same-origin to `/api/analyze` with a relative URL and schema-validates both success and error envelopes; malformed payloads and network failures become predictable retryable `ApiError`s. The Phase 2 demo failure affordance was removed now that real errors flow end-to-end.
- `AnalysisLoading` no longer self-completes on timers; it cycles the planned phases and holds, while App drives completion from the actual API response.

## D15 — Vercel runtime body handling and route alignment (Phase 3 verification)

Live `vercel dev` verification exposed two divergences from the Supertest environment:

- **Platform body pre-parsing**: the Vercel Node runtime parses JSON bodies and consumes the request stream before Express runs; its parser rejects malformed JSON with a plain `Error("Invalid JSON")` that lacks body-parser's type marker. The Express app therefore uses the platform-parsed body when present (`normalizePlatformBody`) and falls back to `express.json` for plain Node environments, classifies the platform marker as `400 BAD_REQUEST`, and enforces the 4 KB limit via `Content-Length` when its own parser is skipped. Unexpected errors are logged server-side only (name/message, never stacks) while clients keep receiving the sanitized envelope.
- **Unmatched API routes**: without help, `/api/*` paths other than `/api/analyze` never reach the function and receive Vercel's platform 404 page. A rewrite (`/api/:path*` → `/api/analyze`) routes them into the Express app so every API response uses the stable error envelope, matching tests across environments.

## D16 — Static HTML only; no JavaScript execution (Phase 4)

The pipeline fetches and parses raw HTML exclusively. Target-site JavaScript is never executed: no headless browsers, no Playwright, no screenshots. Anything JavaScript-rendered is invisible to PagePilot by design, and the UI copy must never claim otherwise.

## D17 — SSRF policy: allowlist IP ranges via ipaddr.js, all-records validation (Phase 4)

Destination addresses must be global unicast space (`ipaddr.js` range `unicast` for both IPv4 and IPv6). Loopback, unspecified, RFC1918, CGNAT, link-local/metadata-service (169.254.169.254), multicast, reserved/benchmark blocks, IPv6 loopback/link-local/unique-local, IPv4-mapped, 6to4, and Teredo are all rejected. DNS returns ALL records; if any single record is unsafe the entire destination is rejected (mixed-record rebinding defense). Hostname strings are never trusted — only resolved IPs.

## D43 — Multi-Tenant Schema, Explicit RLS Policy Model, and Report Immutability Strategy (Milestone 2)

To establish the PostgreSQL / Supabase multi-tenant persistence foundation for Milestone 2:
- **Tenant Boundary & Role Hierarchy**:
  - Four explicit organization roles: `owner`, `admin`, `member`, `viewer`.
  - Deterministic tenant ownership chain: `organization` $\rightarrow$ `project` $\rightarrow$ `monitored_page` $\rightarrow$ `audit_run` $\rightarrow$ `audit_report` $\rightarrow$ (`score_snapshots`, `findings`, `recommendations`).
  - Uniqueness constraint `UNIQUE(organization_id, user_id)` guarantees unambiguous role resolution per tenant.
- **SECURITY DEFINER Helper Functions**:
  - Created `public.is_org_member`, `public.get_org_role`, `public.is_org_admin_or_owner`, and `public.is_org_owner` with fixed `search_path = public, auth, pg_temp`.
  - These prevent recursive RLS evaluations on `memberships` and provide fast, stable authorization predicates for all downstream tables.
- **Row-Level Security (RLS) Policy Model**:
  - `ENABLE ROW LEVEL SECURITY` and `FORCE ROW LEVEL SECURITY` applied across all 10 tables: `profiles`, `organizations`, `memberships`, `projects`, `monitored_pages`, `audit_runs`, `audit_reports`, `score_snapshots`, `findings`, `recommendations`.
  - Zero use of `USING (true)` or `WITH CHECK (true)` on tenant-owned tables.
  - `viewer` role is restricted to read-only (`SELECT`) operations; mutations (`INSERT`, `UPDATE`, `DELETE`) require `member`, `admin`, or `owner` privileges according to the action.
- **Historical Report Immutability**:
  - `audit_reports` stores `schema_version` (canonical constant `"1.0.0"`), `model_identifier`, `check_version`, `scoring_version`, `summary`, `overall_score`, `score_confidence`, and the complete self-contained `report_payload` JSONB.
  - RLS strictly forbids `UPDATE` on `audit_reports`, `score_snapshots`, and `recommendations`. Completed reports represent immutable historical evidence that can never be modified or recalculated in place.
- **Deletion Cascade Semantics**:
  - Deleting a project cascades deletion through all child entities: `monitored_pages`, `audit_runs`, `audit_reports`, `score_snapshots`, `findings`, `recommendations`.
  - `monitored_pages.latest_audit_run_id` uses `ON DELETE SET NULL` to avoid circular cascade locks.
- **Data Retention & HTML Exclusion**:
  - In alignment with the 90-day compact retention model, raw target HTML is **never stored** in the database. Only normalized Cheerio snapshots, deterministic signals, and validated report JSON are retained.
- **Contracts Synchronization**:
  - Database entity schemas and TypeScript types exported from `@pagepilot/contracts` (`packages/contracts/src/database-types.ts`) guaranteeing 100% type parity between persistence and application tiers.
- **Migration & Verification Strategy**:
  - Migration created at `supabase/migrations/20260827120000_init_multi_tenant_schema.sql`.
  - Validated with static SQL assertions (`packages/contracts/tests/migration-schema.test.ts`) and type validation (`packages/contracts/tests/database-types.test.ts`). Local environment lacks Docker daemon for runtime Supabase container tests; runtime DB verification remains recorded for the live staging environment.

## D44 — Supabase Auth Integration, Browser/Server Credential Boundaries, and Idempotent Workspace Provisioning (Milestone 2)

To integrate Supabase Auth into the web and API architectures while preserving the anonymous one-off audit MVP with zero regressions:
- **Strict Credential Separation**:
  - Browser bundle (`apps/web/dist`) receives only public Supabase credentials via `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`.
  - Server secrets (`SUPABASE_SERVICE_ROLE_KEY`, `GEMINI_API_KEY`) remain strictly server-only in `apps/api` and are verified absent from client bundles.
- **Zero-Disruption Anonymous Audit Pipeline**:
  - `POST /api/analyze` remains open, unauthenticated, and 100% functional for public visitors.
  - Client applications gracefully initialize without throwing if Supabase environment variables are unconfigured.
- **Server Auth Boundary & Identity Verification**:
  - Server-side auth middleware (`apps/api/src/auth/middleware.ts`) extracts `Authorization: Bearer <token>` and verifies the JWT via Supabase Auth (`supabase.auth.getUser(token)`).
  - Client-supplied identity headers (e.g. `x-user-id`, `x-organization-id`) are ignored; user identity is derived strictly from the verified session.
  - Protected routes return safe, sanitized error envelopes (`401 UNAUTHENTICATED`, `403 FORBIDDEN`) without exposing JWT contents or database internals.
- **Idempotent First-User Workspace Provisioning**:
  - When an authenticated user signs in, `resolveOrProvisionWorkspace` checks for an existing membership in `memberships`.
  - If no membership exists, it atomically provisions an organization and an `owner` membership using database unique constraints (`UNIQUE(organization_id, user_id)`) to eliminate race conditions between concurrent requests.
- **Typed Workspace Context**:
  - Added `WorkspaceContext` and `WorkspaceResponse` schemas to `@pagepilot/contracts` (`database-types.ts`).
  - Added `GET /api/workspace/me` protected endpoint returning `{ workspace: WorkspaceContext }`.
- **Client Auth State & UI**:
  - Implemented lightweight `AuthProvider` (`apps/web/src/features/auth/auth-context.tsx`) managing session lifecycle, sign-in, sign-up, sign-out, and auto-refresh of workspace context.
  - Added accessible `<AuthModal />` (with tablist semantics, keyboard navigation, and polite aria alerts) and `<AuthNav />` header controls.

## D45 — Projects & Monitored Pages Persistence, Authoritative RLS Boundary, Explicit Role Matrix, and Domain/URL Separation (Milestone 2)

To implement persistent Projects and Monitored Pages for authenticated growth teams while upholding multi-tenant security and anonymous audit stability:
- **Authoritative RLS Security Boundary**:
  - Row-Level Security (RLS) remains the primary and authoritative database security boundary. Database operations execute using the authenticated user's verified session token (`auth.uid() = req.user.id`).
  - Application-level tenant filtering (`organization_id = req.workspace.organization.id`) provides defense-in-depth.
- **Explicit Role Matrix & Project Deletion Policy**:
  - `owner` and `admin`: full project and monitored page CRUD permissions (including project deletion).
  - `member`: permitted to create, read, and update projects, and perform monitored page CRUD; **project deletion is strictly forbidden (`403 FORBIDDEN`)** aligning with database RLS policy `projects_delete_policy`.
  - `viewer`: strictly read-only (`GET` endpoints allowed; all mutations return `403 FORBIDDEN`).
- **Duplicate Monitored Page Prevention**:
  - Migration `20260827130000_monitored_page_uniqueness.sql` introduces unique index `uq_monitored_pages_project_url` on `public.monitored_pages(project_id, canonical_url)`.
  - API endpoints catch duplicate violations and return structured `409 CONFLICT` envelopes.
- **Strict Separation: URL Policy vs Domain Normalization**:
  - `enforceUrlPolicy` (`@pagepilot/contracts`): authoritative security validation for monitored pages (absolute http/https, standard ports 80/443, no credentials, returns normalized canonical href).
  - `normalizeDomain` (`@pagepilot/contracts`): project metadata formatting only (trims whitespace, strips protocol/path, lowercases hostname). Responsibilities remain strictly separated.
- **Manipulated ID & Cross-Tenant Isolation**:
  - Cross-organization queries and mismatched nested route lookups (e.g. `/api/projects/:projectId/pages/:pageId` where `pageId` does not belong to `projectId`) return safe `404 NOT_FOUND` to prevent resource probing and cross-tenant mutation.
  - Client-supplied `x-organization-id` or body parameters are ignored; tenant context is derived strictly from verified workspace session context.
- **Web API Client Token Handling**:
  - Web client API helpers (`apps/web/src/features/projects/api.ts`) automatically obtain the active Supabase session token via `getSupabaseClient().auth.getSession()` and attach `Authorization: Bearer <token>`, eliminating manual header construction for callers.

## D46 — Historical Audit Report Persistence, Atomic Database RPC, Concurrent Idempotency, and Last Successful Report Semantics (Milestone 2)

To connect the `@pagepilot/audit-engine` analysis pipeline to authenticated, tenant-scoped persistent storage while maintaining strict multi-tenant isolation, historical immutability, and anonymous audit stability:
- **Audit Persistence Architecture**:
  - Introduced `AuditPersistenceStore` interface (`apps/api/src/audits/audit-store.ts`) and `SupabaseAuditPersistenceStore` executing queries with the user's verified session token (`auth.uid() = req.user.id`).
  - Introduced `AuditService` (`apps/api/src/audits/audit-service.ts`) orchestrating run lifecycle, safe execution of `@pagepilot/audit-engine`, and atomic persistence.
  - Mounted audit endpoints under `/api/projects/:projectId/pages/:pageId/audits` (`apps/api/src/audits/routes.ts`).
- **Atomic Report Persistence via PostgreSQL RPC**:
  - Migration `20260827140000_audit_persistence_and_idempotency.sql` introduces PostgreSQL stored function `public.persist_completed_audit_report(...)`.
  - The function runs in a single transaction to update `audit_runs` to `completed`, insert `audit_reports`, batch-insert `score_snapshots` (7 categories), batch-insert `findings` (top problems + category findings), batch-insert `recommendations` (quick wins + detailed), and update `monitored_pages` pointers.
  - All rows commit together or roll back on error, guaranteeing zero partial persistence states.
- **Concurrent Idempotency Conflict Resolution**:
  - Added unique partial index `uq_audit_runs_idempotency` ON `public.audit_runs(monitored_page_id, idempotency_key) WHERE idempotency_key IS NOT NULL`.
  - When concurrent requests with the same idempotency key arrive, the losing request catches Postgres constraint violation `23505`, fetches the existing run/report, and avoids re-executing analysis or creating duplicate records.
- **Distinct HTTP Statuses for Idempotency**:
  - Newly executed and persisted manual audits return `201 Created`.
  - Idempotent requests finding an already-completed report return `200 OK` with the existing report payload.
- **Latest Successful Audit Semantics**:
  - `monitored_pages` maintains distinct pointers: `latest_audit_run_id` (most recent run of any status) and `latest_successful_audit_run_id` (most recent completed run).
  - When an audit fails, `latest_audit_run_id` is updated, but **`latest_successful_audit_run_id` remains unchanged**, preserving the last valid historical report for monitoring and history queries.
- **Historical Immutability & Version Preservation**:
  - RLS policies disallow `UPDATE` operations on `audit_reports`, `score_snapshots`, and `recommendations`.
  - Every persisted report stores frozen version metadata (`schema_version = "1.0.0"`, `check_version = "1.0.0"`, `prompt_version = "1.0.0"`, `scoring_version = "1.0.0"`, and `model_identifier`).
- **Anonymous MVP Audit Unchanged**:
  - `POST /api/analyze` remains open, unauthenticated, stateless, and verified live with `pnpm run verify:gemini`.

## D47 — Workspace UI, Project/Page Management, Audit History, and Safe Selection Persistence (Milestone 2)

To turn the authenticated persistence and API layer into a cohesive, accessible workspace experience:
- **Component Hierarchy & Separation**:
  - Created modular workspace components under `apps/web/src/features/workspace/components/`:
    - `WorkspaceShell`: orchestrates top-level navigation, project/page selection, view level transitions, and one-off audit switching.
    - `ProjectList`: displays project cards, metadata, empty states, and role-gated creation/editing/deletion.
    - `ProjectDetail`: shows project overview, breadcrumbs, monitored page list, status badges, cadence, tags, and page management actions.
    - `PageDetail`: renders monitored page overview, latest overall score with confidence pills, last audit timestamp, failure preservation banner with "View Last Successful Audit", "Run Audit" action, and paginated audit history table.
    - `HistoricalReportView`: reuses the verified `ReportView` component (`src/features/analysis/components/report-view.tsx`) wrapped in a historical metadata header (run timestamp, model version, scoring version, and back navigation).
    - `ProjectModal`: accessible dialog with keyboard `Escape` support, validating project name, domain, timezone, and goals against `@pagepilot/contracts` schemas.
    - `MonitoredPageModal`: accessible dialog validating landing page URLs via `@pagepilot/contracts` `enforceUrlPolicy` and parsing tags.
    - `DeleteConfirmModal`: accessible confirmation dialog for destructive project and page deletions.
- **Safe Selection Persistence & Authorization Re-validation**:
  - Selected project and page IDs are saved in session storage for navigation convenience across refreshes, but **stored IDs are never treated as authorized**.
  - On mount or change, selections are re-validated through API queries (`listProjects`, `getProject`, `getMonitoredPage`). If a resource is not found (e.g. user switches accounts or resource was deleted), the stored selection is cleared immediately and the view falls back safely to the project list.
- **Role-Aware UI Visibility**:
  - `viewer`: Read-only. Mutation controls ("+ New Project", edit project, delete project, "+ Add Page", edit page, delete page, status toggles, "Run Audit") are hidden or disabled; viewing projects, pages, latest reports, and historical reports is fully supported.
  - `member`: Full project creation/editing, monitored page management (add/edit/delete/toggle status), and manual audit triggers are enabled; **project deletion is hidden** (matching D45/D46).
  - `owner` / `admin`: Full project, page, and audit management controls enabled.
- **Manual Audit Idempotency Key Lifecycle**:
  - Clicking "Run Audit" generates a client-side idempotency key for that specific action.
  - If a transient network error occurs, the key is preserved so retries avoid duplicate runs.
  - On completion or starting a fresh audit, a new idempotency key is generated.
- **Failed Run Notice & Last Successful Report Access**:
  - When the latest audit run for a page failed, an alert banner explains the failure reason while confirming that the previous successful report is preserved. A dedicated "View Last Successful Audit" button provides instant access to the valid report evidence.
- **Anonymous One-Off Audit Flow Preserved**:
  - Anonymous visitors continue to land on the public one-off auditor (`Landing` $\rightarrow$ `Analyzing` $\rightarrow$ `Report` / `Failure`) with zero friction.
  - Authenticated users can seamlessly switch between the workspace and the one-off auditor via the navigation header.

## D48 — Inngest Durable Workflows Architecture, Decoupled Workflow Package, Event Contracts, and Baseline Audit Execution (Milestone 3)

To introduce Inngest as the durable background workflow orchestration engine for continuous monitoring:
- **Modular Package Boundary (`@pagepilot/workflows`)**:
  - Established `@pagepilot/workflows` package owning durable workflow definitions without UI or Express routing concerns.
  - The package depends on `@pagepilot/contracts`, `@pagepilot/audit-engine`, and `inngest`.
  - **Decoupled Database Boundary**: `@pagepilot/workflows` does not depend on `@supabase/supabase-js`. It defines a narrow `WorkflowPersistenceStore` interface. The database implementation (`SupabaseWorkflowPersistenceStore`) lives server-side in `apps/api`.
- **Server-Only Credentials & Runtime Boundary**:
  - Inngest secrets (`INNGEST_EVENT_KEY`, `INNGEST_SIGNING_KEY`), Supabase credentials (`SUPABASE_SERVICE_ROLE_KEY`), and `GEMINI_API_KEY` remain strictly server-only within `apps/api`.
  - Browser bundles contain zero workflow package references and zero server credentials.
- **Versioned Event Contracts**:
  - Defined `audit/requested` (`AUDIT_REQUESTED_EVENT`) and companion event contracts (`audit/completed`, `audit/failed`) in `@pagepilot/contracts`.
  - Payload contract `auditRequestedPayloadSchema` includes strictly resource IDs (`auditRunId`, `organizationId`, `projectId`, `monitoredPageId`, `requestedByUserId`).
  - Raw HTML, Gemini prompts, and secrets are strictly excluded from event payloads.
- **Idempotency, DB-Backed Concurrency Lock, and Replay Safety**:
  - Every workflow execution is anchored to `audit_run.id`.
  - Step 1 (`claim-and-validate-run`):
    - Validates payload against Zod schema and enforces strict tenant isolation.
    - Idempotency check: if `status === "completed"`, returns early without re-executing analysis or creating duplicate reports.
    - Concurrency lock: atomically claims execution in PostgreSQL (`status IN ('requested', 'queued')` $\rightarrow$ `status = 'running'`). If a concurrent worker is already executing (`status === 'running'`), returns `{ state: "already_running" }` and terminates cleanly.
- **Isolated Multi-Step Execution & Failure Semantics**:
  - Step 2 (`execute-audit-engine`): calls `@pagepilot/audit-engine` (`analyzeTarget`) outside of database transactions.
  - Step 3 (`persist-audit-result`):
    - On success: commits completed report atomically via existing PostgreSQL RPC `persist_completed_audit_report` and updates latest pointers.
    - On failure: records failure metadata in `audit_runs` and updates `latest_audit_run_id` while **preserving `latest_successful_audit_run_id` intact**.
    - Non-retryable errors (e.g. `INVALID_URL`, `BLOCKED_DESTINATION`) throw `NonRetriableError` to avoid infinite retry loops.
- **API Strategy (Option A)**:
  - Existing authenticated manual audit endpoint (`POST /api/projects/:projectId/pages/:pageId/audits`) remains synchronous to prevent regressions in the workspace UI, while the durable Inngest workflow is established as a fully functional background path ready for weekly monitoring in Task 3.2.
  - Anonymous `/api/analyze` remains open, unauthenticated, and stateless.
  - Express serve handler is mounted at `/api/inngest` in `apps/api/src/http/app.ts`.

## D49 — Weekly Scheduled Audit Workflow, Timezone Handling, and Multi-Trigger Idempotency (Milestone 3)

To automate scheduled weekly landing page audits with zero duplicate runs across timezones, retries, and concurrent triggers:
- **Durable Weekly Scheduler Function (`weekly-audit-scheduler`)**:
  - Implemented in `@pagepilot/workflows` as `createWeeklyScheduler`.
  - Supports dual triggers:
    1. Cron: `0 0 * * 1` (Runs globally every Monday at 00:00 UTC).
    2. Event: `audit/schedule-weekly` (for testing, staging, and administrative triggers).
  - Registered alongside `execute-audit-workflow` in `apps/api/src/http/app.ts` under `/api/inngest`.
- **Active & Weekly Eligibility Discovery**:
  - `listEligibleWeeklyPages` strictly queries pages with `status = 'active'` and `cadence = 'weekly'`.
  - Paused and archived pages are filtered out in discovery and re-verified during execution.
  - Pages are enriched with project timezone metadata (`projects.timezone`).
- **Deterministic Timezone & Week Window Derivation**:
  - `getWeeklyWindow(date, timezone)` in `@pagepilot/contracts` formats the date into the target IANA timezone via standard `Intl.DateTimeFormat` and computes the ISO-8601 week number (`YYYY-Www`).
  - Safe fallback to UTC on invalid or missing timezones.
  - Generates deterministic window IDs (e.g. `2026-W35`) that remain constant throughout the week regardless of DST transitions, UTC hour offsets, or scheduler retry timing.
- **Deterministic Idempotency Key & Pre-Persisted Run**:
  - Each scheduled audit constructs an idempotency key: `scheduled:${page.id}:${windowId}`.
  - Before emitting any event, the scheduler pre-persists the `audit_run` in PostgreSQL with:
    - `invocation_type = 'scheduled'`
    - `triggered_by_user_id = null` (scheduled runs never impersonate interactive users)
    - `idempotency_key = scheduled:${page.id}:${windowId}`
  - If a run already exists for that `(monitored_page_id, idempotency_key)`:
    - `createScheduledAuditRun` returns `{ run: existingRun, isExisting: true }`.
    - The scheduler **suppresses event emission** when `isExisting === true`. This guarantees that multiple cron triggers, manual event dispatches, or Inngest step retries in the same week never emit duplicate `audit/requested` events.
    - PostgreSQL unique index `uq_audit_runs_idempotency` acts as the authoritative final barrier against race conditions.
- **Zero Workflow Duplication**:
  - The scheduler emits standard `audit/requested` events referencing persisted IDs only.
  - Reuses the verified `execute-audit-workflow` pipeline (SSRF-safe fetch, deterministic checks, structured Gemini audit, atomic PostgreSQL persistence RPC, and failure preservation semantics).

## D50 — Pure Deterministic Regression Diff Engine, Stable Finding Identity, and Meaningful Regression Thresholds (Milestone 3)

To compare historical audit reports and evaluate regressions for continuous landing page monitoring:
- **Pure Function & Historical Report Immutability**:
  - `computeAuditDiff(params)` is a pure, side-effect free, deterministic function in `@pagepilot/audit-engine`.
  - Zero network calls, zero database queries, zero model invocations, and zero timestamp guessing.
  - Input reports (`previousReport` and `currentReport`) are treated as immutable historical evidence and never mutated.
- **Centralized Meaningful Regression Thresholds**:
  - `MEANINGFUL_OVERALL_SCORE_DROP_THRESHOLD = 10`: an overall score drop of $\ge 10$ points is classified as a meaningful regression and added to `regressions`.
  - `MEANINGFUL_CATEGORY_SCORE_DROP_THRESHOLD = 15`: a category score drop of $\ge 15$ points is classified as a meaningful category regression and added to `regressions`.
  - Smaller score decreases still record `direction = "regressed"` but are **not included** in the meaningful `regressions` collection.
- **Stable Finding Identity Strategy**:
  - For observed findings backed by deterministic signals, `buildFindingIdentityKey` derives an identity key based on sorted signal IDs: `findingType:category:signal:sig1+sig2`. This guarantees that harmless LLM title/evidence wording changes do not cause false finding churn.
  - For inferred findings without signal IDs, `buildFindingIdentityKey` normalizes the title into a clean alphanumeric slug: `findingType:category:inferred:normalized-slug`.
  - Classifies findings into `new`, `resolved`, `changed`, and `unchanged`.
- **Severity Movement & Regression Triggers**:
  - Tracks severity movement across `low` (1), `medium` (2), `high` (3).
  - Severity increases (`low -> medium`, `medium -> high`, `low -> high`) are recorded as regressions.
  - Newly introduced `high`-severity findings trigger `hasMeaningfulRegression = true`.
- **Deterministic Signal Diffing & Neutral Unknown Rule**:
  - Tracks signal transitions: `pass -> warn` (regression), `warn -> pass` (improvement), `unknown -> pass/warn` (`became_measured`), and `pass/warn -> unknown` (`became_unknown`).
  - Transitions to or from `unknown` represent changes in evidence availability and are **never classified as regressions or penalties**.
- **First-Audit Baseline State**:
  - When `previousReport === null` (first successful audit for a page), `computeAuditDiff` returns an explicit baseline state (`isBaseline = true`, `hasPreviousReport = false`, `hasMeaningfulRegression = false`) with zero regressions.
- **Observed vs Inferred Evidence Separation**:
  - Every finding diff item, regression item, and improvement item preserves its `basis` (`"observed" | "inferred"`).
  - The summary explicitly tallies `observedRegressionsCount` and `inferredRegressionsCount` to maintain evidence transparency.

## D51 — Deterministic Alert Rules, Severity Mapping, Repeated Failure Threshold, and Deduplication Key Strategy (Milestone 3)

To evaluate regressions and detect actionable issues from audit diffs without premature notification delivery:
- **Pure Evaluation & Context-Driven Determinism**:
  - `evaluateAuditAlerts(diff, context, options)` and `evaluateScanFailureAlert(context, failureInfo)` are pure, deterministic functions in `@pagepilot/workflows`.
  - Zero side effects, zero DB queries, zero network calls, and zero external email or webhook dispatch.
  - `evaluatedAt` is supplied strictly as an input parameter via `AlertEvaluationContext`, preserving 100% determinism and eliminating non-deterministic clock access.
- **Alert Rules & Centralized Thresholds**:
  1. `overall_score_drop`: Triggered when overall score delta $\le -10$ points (`MEANINGFUL_OVERALL_SCORE_DROP_THRESHOLD`). Severity: `high`.
  2. `category_score_drop`: Triggered when a category score delta $\le -15$ points (`MEANINGFUL_CATEGORY_SCORE_DROP_THRESHOLD`). Severity: `high` if drop $\ge 25$, `medium` if $\ge 15$. Drops $< 15$ points do not trigger category alerts.
  3. `new_high_severity_finding`: Triggered when a brand new finding appears with `severity === "high"`. Severity: `high`. Low/medium findings do not trigger this alert.
  4. `finding_severity_increased`: Triggered when an existing finding's severity escalates (e.g. `low -> high`, `low -> medium`). Severity matches the new escalated level. Severity reductions (improvements) never trigger alerts.
  5. `signal_regressed`: Triggered when a deterministic signal regresses (`pass -> warn`). Severity: `medium`.
  6. `repeated_scan_failure`: Triggered when consecutive audit failures reach or exceed `DEFAULT_REPEATED_FAILURE_ALERT_THRESHOLD = 3`. Severity: `high`.
- **Deduplication Key Strategy**:
  - Format: `buildAlertDeduplicationKey` $\rightarrow$ `alert:${monitoredPageId}:${ruleType}${targetId ? `:${targetId}` : ""}`.
  - The key identifies the **logical alert condition** (the page, rule, and specific finding/signal identity) rather than the transient `auditRunId`.
  - This guarantees that repeated or consecutive runs experiencing the same ongoing regression condition generate the identical deduplication identity for 24-hour delivery deduplication in Task 3.5.
- **Baseline & Unknown State Suppression**:
  - Baseline first-ever audits (`isBaseline === true` or `hasPreviousReport === false`) generate **zero alerts**.
  - Transitions to or from `unknown` deterministic signals (`unknown -> pass/warn` or `pass/warn -> unknown`) are neutral evidence state shifts and **never generate alerts**.
- **Deterministic Priority Ordering**:
  - Multiple simultaneous alert decisions are sorted deterministically: `high` severity first, followed by `medium`, then `low`, with tie-breaking on rule priority (`overall_score_drop` $\rightarrow$ `new_high_severity_finding` $\rightarrow$ `finding_severity_increased` $\rightarrow$ `category_score_drop` $\rightarrow$ `signal_regressed` $\rightarrow$ `repeated_scan_failure`) and deduplication key.

## D52 — Alert Persistence Model, Delivery Channel Abstraction, Recipient Resolution, State-Aware 24-Hour Suppression, and Delivery Idempotency (Milestone 3)

To turn pure `AlertDecision` results into durable, idempotent persisted alerts and safely deliver notifications via Inngest background workflows:
- **Alert Persistence Model & Schema Migration**:
  - `supabase/migrations/20260829120000_alerts_and_delivery.sql` creates `public.alerts` and `public.alert_deliveries` tables.
  - `alerts` records rule type, severity, reason summary, details, category, target ID, score delta, previous/current values, logical `deduplication_key`, and `schema_version = '1.0.0'`.
  - Unique partial index `uq_alerts_run_dedup` on `(audit_run_id, deduplication_key) WHERE audit_run_id IS NOT NULL` prevents duplicate alert rows for the same run.
  - Row-Level Security (RLS) is strictly enabled and forced on both tables, restricting read/write access to organization members (`is_org_member`) and deletion to admins/owners (`is_org_admin_or_owner`).
- **State-Aware 24-Hour Suppression Window**:
  - To prevent alert spam on recurring weekly scans while allowing legitimate regressions to notify teams, `persistAlert` checks for existing alerts with the same `(monitored_page_id, deduplication_key)` within 24 hours.
  - State-awareness: if the existing alert within 24 hours reflects an **identical ongoing regression condition** (`currentValue`, `previousValue`, `scoreDelta` all match), the alert is marked `isSuppressed = true` and no notification event is emitted.
  - If the intermediate state was clean/resolved, or if the score regression deepened, it is treated as a new regression and persisted with `isSuppressed = false`.
- **Recipient Resolution**:
  - `listOrganizationRecipients(orgId)` queries `memberships` joined with `profiles` for `role IN ('owner', 'admin')`.
  - Alerts are delivered to team leads and administrators who have authority to act on UX regressions. Viewers and regular members are excluded from default transactional alert delivery.
- **Delivery Channel Abstraction & Security**:
  - Pure `NotificationProvider` interface in `@pagepilot/workflows` decoupling workflows from specific transactional email vendors (Resend/SendGrid/SES).
  - `MockEmailNotificationProvider` (with simulated retryable failure support) for automated tests, and `ConsoleEmailNotificationProvider` for local development.
  - `buildAlertEmailContent` is a pure deterministic renderer generating both semantic HTML and plain text emails with accessible score changes and severity badges.
  - Strict security boundary: user inputs, titles, and evidence are HTML-escaped; raw HTML and server secrets (`SUPABASE_SERVICE_ROLE_KEY`, `GEMINI_API_KEY`, etc.) are never leaked.
- **Delivery Idempotency & Delivery Semantics**:
  - Unique constraint `uq_alert_deliveries_key` on `alert_deliveries(delivery_key)` where `delivery_key = buildAlertDeliveryKey(alertId, "email", recipient)`.
  - Delivery semantics are explicitly documented as **at-least-once**. While the database `delivery_key` prevents duplicate delivery tracking records and suppresses resends upon workflow replay, network-level crashes between third-party provider acceptance and database commitment may result in at-least-once email transmission.
  - If an Inngest step or workflow is retried, `getOrCreateDelivery` detects existing `status === "delivered"` records and skips duplicate provider dispatch.

## D53 — Native SVG Trend Dashboard, Category Score Trajectories, and Zero Heavy Chart Dependencies (Milestone 3)

To visualize landing page UX health trajectories and category movements over time without adding heavy third-party bundle weight:
- **Zero Heavy Chart Dependencies**:
  - In accordance with `AGENTS.md` and Decision `D2`, external chart libraries (e.g. Chart.js, Recharts, D3) were avoided.
  - Built a native SVG `<ScoreTrendChart />` component in `apps/web/src/features/workspace/components/score-trend-chart.tsx`.
  - SVG polylines, area gradient fills, coordinate scaling, and responsive viewBox keeping the production bundle light, fast, and dependency-free.
- **Score History & Category Trajectory Mapping**:
  - `AuditHistoryItem` in `@pagepilot/contracts` was augmented with optional `categoryScores?: Partial<Record<AuditCategory, number>>`.
  - `listAuditHistory` in `apps/api/src/audits/audit-store.ts` extracts `categories` from `audit_reports.report_payload` alongside the run record, avoiding any additional database round-trips.
- **Baseline & Edge-Case Handling**:
  - Single audit baseline: renders a distinct radar-like baseline marker with "Baseline Established" indicator without computing false deltas.
  - Multi-audit progression: calculates overall net improvement/decline since baseline and recent delta vs previous audit.
  - Failed scans: filtered from the score line so that failed runs do not pollute historical score curves or replace last successful measurements.
  - Empty history: displays an actionable empty state prompting the team to run the first audit.
- **Interactive Tooltips & Category Trajectories Grid**:
  - Interactive hover and focus data points reveal rich metadata: date/time, score, confidence, delta vs previous, and invocation type (`scheduled` vs `manual`).
  - 7 Category Trajectory cards display current score, visual progress bar, and score delta vs previous audit for each UX dimension (`clarity`, `visualHierarchy`, `ctaEffectiveness`, `copy`, `accessibility`, `mobileUx`, `trustCredibility`).
- **Accessibility & Motion Considerations**:
  - Complete ARIA labelling: `role="region"`, `aria-label="UX Score Trend and Historical Trajectory"`, and `role="img"` on SVG with narrative description.
  - Focusable keyboard-navigable dots with `tabIndex={0}` and screen-reader accessible attributes.
  - Respects `@media (prefers-reduced-motion)` through clean CSS transitions and zero jarring animations.

## D54 — Collaboration & Prioritization Data Model, Mutable Work Items vs Immutable Evidence, Database Assignee Authorization, and Atomic Activity Trail (Milestone 4)

To turn persisted audit findings and recommendations into tenant-scoped collaborative work items without changing historical audit reports:
- **Clean Separation: Mutable Work Items vs Immutable Audit Evidence**:
  - `findings`, `recommendations`, `audit_reports`, and `score_snapshots` remain **100% immutable historical evidence**.
  - Collaborative actions create separate mutable records in `public.work_items`, linked via `source_type` (`'finding'` or `'recommendation'`), `finding_id`, and `recommendation_id`.
  - Resolving or updating a work item never mutates the underlying audit finding row.
- **Database-Level Assignee Authorization**:
  - To prevent crafted requests or direct database updates from assigning work items to cross-tenant or arbitrary users, database trigger `trg_check_work_item_assignee` and function `public.check_work_item_assignee_org()` enforce that `assignee_id` MUST be a valid member of `organization_id` in `public.memberships`.
- **Work-Item Deduplication & Unique Partial Indexes**:
  - Created unique partial indexes `uq_work_items_page_finding` on `(monitored_page_id, finding_id) WHERE finding_id IS NOT NULL` and `uq_work_items_page_recommendation` on `(monitored_page_id, recommendation_id) WHERE recommendation_id IS NOT NULL`.
  - The API explicitly catches constraint violations (Postgres code `23505`) and surfaces a structured `409 CONFLICT` envelope (`API_ERROR_CODES.conflict`) rather than an unclassified 500.
- **Atomic PostgreSQL RPCs & Activity Trail**:
  - `public.create_work_item_atomic` and `public.update_work_item_atomic` guarantee that work item mutations and corresponding `public.work_item_activities` audit records commit together in a single PostgreSQL transaction.
  - `work_item_activities` preserves an immutable append-only trail of mutations (`created`, `status_changed`, `assigned`, `unassigned`, `updated`) capturing actor, timestamp, previous/new status, and details.
- **Row-Level Security (RLS) & Role Matrix**:
  - RLS is strictly enabled and forced on `work_items` and `work_item_activities`.
  - `owner`, `admin`, `member`: full CRUD within their verified organization.
  - `viewer`: read-only access (`SELECT` allowed; mutations return `403 FORBIDDEN`).
  - Cross-tenant queries return safe `404 NOT_FOUND` to prevent resource probing.
- **Contracts Synchronization**:
  - Added `workItemSchema`, `workItemActivitySchema`, `createWorkItemSchema`, `updateWorkItemSchema`, `workItemFiltersSchema`, and responses in `@pagepilot/contracts` with strict note/tag bounds (notes $\le 5000$ chars, tags $\le 20$ items $\times 50$ chars, rationale $\le 2000$ chars).

## D55 — Collaboration Workspace UI, Filterable Backlog, Member Assignee Selection, and Historical Report Tracking (Milestone 4)

To provide an authenticated collaboration experience for growth teams prioritizing and resolving landing page UX issues without mutating immutable audit evidence:
- **Work Backlog UI & Filterable Prioritization Queue**:
  - Built `<WorkItemsBacklog />` in `apps/web/src/features/work-items/components/work-items-backlog.tsx`.
  - Multi-dimensional filtering across Status (`All`, `Open`, `In Progress`, `Resolved`, `Dismissed`), Severity (`All`, `High`, `Medium`, `Low`), Assignee (`All`, `Unassigned`, and specific members), Monitored Page, and UX Category.
  - Multi-directional sorting by Severity/Priority, Recent Updates, Status, and Title.
  - Empty states distinguish `"Nothing needs attention yet."` (zero work items) from `"No work items match these filters."` (filtered out).
- **Assignee Selection Restricted to Organization Members**:
  - Assignee selectors in creation and detail modals are strictly populated from verified organization members loaded via `GET /api/workspace/members`.
  - Freeform email entry is disallowed, upholding tenant boundary invariants established in `D54`.
- **Detail Modal, Resolution Rationale, and Append-Only Activity Trail**:
  - Built `<WorkItemDetailModal />` in `apps/web/src/features/work-items/components/work-item-detail-modal.tsx`.
  - Accessible dialog (`role="dialog"`, `aria-modal="true"`, `Escape` to close, visible focus rings) providing quick status transitions (`Start Progress`, `Resolve Issue`, `Dismiss`, `Reopen Issue`).
  - Required resolution rationale textarea when resolving (2000 character bound).
  - Note editor (5000 character bound) and interactive tag manager (max 20 tags $\le 50$ characters).
  - Activity history feed displaying chronological immutable timeline of actions (`created`, `status_changed`, `assigned`, `unassigned`, `updated`) with actors and timestamp formatting.
  - Deep links to monitored landing page and source historical audit report.
- **Creation from Audit Findings & Recommendations with 409 Conflict Handling**:
  - Added `+ Track Work Item` trigger buttons on findings and recommendations in `FindingCard`, `TopProblems`, `DetailedRecommendations`, `ReportView`, and `HistoricalReportView`.
  - `<CreateWorkItemModal />` in `apps/web/src/features/work-items/components/create-work-item-modal.tsx` pre-populates finding/recommendation titles, evidence, category, and severity.
  - Catches duplicate partial unique index violations (Postgres 409 conflict) with the exact user copy: `"That finding/recommendation already has a work item."`
- **Role-Based Permissions & Immutability**:
  - Viewer role: read-only access with interactive controls disabled (`disabled={isViewer}`) and clear helper text explaining read-only permissions.
  - Historical audit reports and database finding/recommendation rows remain 100% immutable. Tracked work items exist exclusively in `public.work_items` with separate lifecycles.
## D56 — Read-Only Shared Report Links, High-Entropy Bearer Tokens, SHA-256 Hash Persistence, Revocation, and Public Boundary (Milestone 4 — Task 4.3)

To allow workspace members to share specific historical audit reports with external stakeholders, clients, or leadership without granting workspace access or violating tenant isolation:
- **Share Model Tied Exclusively to One Immutable Historical Report**:
  - `public.report_share_links` links directly to a specific `audit_run_id` and `audit_report_id` within a verified `organization_id` and `monitored_page_id`.
  - A share token grants access to *only* that single audit report. It cannot be used to inspect monitored pages, organization projects, work items, alerts, or audit run history.
- **Cryptographic Token Architecture & Hash-Only Persistence**:
  - Unforgeable tokens are generated server-side using 256-bit cryptographically secure pseudorandom entropy (`crypto.randomBytes(32).toString("base64url")`).
  - The plaintext bearer token is returned to the creator *exactly once* upon creation and is never persisted in plaintext.
  - The database persists only the deterministic SHA-256 hash (`token_hash = sha256(token)`) backed by a unique index (`idx_report_share_links_token_hash`).
- **Strict Public Resolver Isolation & Sanitized Projection**:
  - Public token resolution is executed via a dedicated `SECURITY DEFINER` PostgreSQL RPC `public.get_shared_audit_report(p_token_hash text)` running with `SET search_path = public, pg_temp;`.
  - The function verifies token validity, expiration (`expires_at > now()`), and revocation (`revoked_at IS NULL`), and projects *only* the sanitized report payload, audit run timestamps/model metadata, score snapshots, findings, and recommendations.
  - Internal tenant identifiers (`organization_id`, member user IDs, emails, work items, alert rules) are strictly excluded from the public projection.
  - Updates `last_accessed_at` timestamp upon each successful lookup.
- **Uniform 404 Error Obfuscation & Public Rate Limiting**:
  - To prevent token enumeration, timing attacks, or state probing, all failure cases (invalid token, expired link, revoked link, non-existent share) return an identical `404 NOT_FOUND` with message `"This report link is no longer available."`.
  - Public endpoint `/api/shared/reports/:token` is safeguarded with an IP-based rate limiter (60 requests / 10 minutes per IP) returning `429 RATE_LIMITED`.
  - HTTP responses enforce strict anti-indexing and security headers: `Cache-Control: no-store, no-cache, must-revalidate`, `X-Robots-Tag: noindex, nofollow`, and `X-Content-Type-Options: nosniff`.
- **Expiration, Revocation, and Workspace Lifecycle Controls**:
  - Configurable expiration periods: 7 days, 30 days (default), 90 days, or 365 days.
  - Explicit revocation mechanism: Authenticated workspace members (owner, admin, member) can immediately revoke active share links. Revocation takes effect instantly across all sessions.
  - Viewer role: read-only access to view share status; cannot generate or revoke share links.
- **Isolated Public Report View**:
  - Standalone `<SharedReportPage />` in `apps/web/src/features/share/components/shared-report-page.tsx` renders the full rich report without workspace navigation sidebars, edit controls, or "+ Track Work Item" mutation triggers.
  - When an expired or revoked link is loaded, displays a clean, non-intrusive unavailable screen.
- **Runtime RLS Status**:
  - Full schema, RLS policies, and RPC definitions are committed in migration `20260830130000_report_share_links.sql` and verified via contracts and unit/integration test suites. Actual live runtime Supabase RLS verification remains marked `PENDING STAGING` until a dedicated PagePilot Supabase staging instance is provisioned.

## D57 — Project Prioritization Views, Historical Report Comparison, Deterministic Ranking, and Automatic Baseline Selection (Milestone 4 — Task 4.4)

To turn audit findings and monitoring streams into an actionable, explainable prioritization engine and give teams continuous visibility into UX regressions and improvements over time:
- **Pure Deterministic Historical Report Comparison**:
  - Registered `GET /api/projects/:projectId/pages/:pageId/audits/:auditRunId/diff` in `apps/api/src/audits/routes.ts`.
  - Computes pure deterministic diffs using `computeAuditDiff` from `@pagepilot/audit-engine` and returns `{ diff, currentReport, previousReport }` conforming to `auditDiffResponseSchema`.
  - Zero mutations to historical reports, findings, recommendations, score snapshots, or audit runs: historical reports remain immutable evidence.
- **Automatic Comparison Baseline vs. Explicit Comparison**:
  - When `compareRunId` is not supplied in query parameters, the server queries `getPreviousSuccessfulAudit(orgId, projectId, pageId, beforeTimestamp)`, strictly selecting the most recent audit with `status = 'completed'` created prior to the current run's timestamp (`created_at < beforeTimestamp`).
  - Failed, queued, or running audits are never used as comparison baselines.
  - When a page has only one completed audit, the server returns `isBaseline: true` with `previousReport: null`, and the UI renders a dedicated "Baseline Audit Established" notice.
  - Supports explicit `compareRunId` parameter allowing teams to compare any arbitrary pair of completed audits on that landing page.
- **Deterministic Project Prioritization Ranking**:
  - Highest-Impact Open Work in `<ProjectDetail />` ranks open and in-progress work items deterministically:
    1. Severity rank: `high` (3) > `medium` (2) > `low` (1)
    2. Recency: `updatedAt` descending
  - Explicitly rejects composite/opaque "business-impact scores" in favor of transparent, explainable ranking using verified severity, status, and recency attributes.
- **Project Prioritization Sections & Navigation**:
  - **Overview & Priorities Tab**:
    1. Summary KPI cards: Monitored Pages (active tally), Open Work Items (high-severity tally), Audited Pages count, Resolved Improvements count.
    2. **Highest-Impact Open Work**: Ranked list of open/in-progress work items with deep-link modal inspection (`<WorkItemDetailModal />`), assignee chips, and empty states.
    3. **Landing Page UX Trajectories**: Monitored pages with direct "Compare Changes" actions and management controls.
    4. **Resolved Improvements**: Verified improvements with resolution rationale, resolver info, and resolution date.
  - **Monitored Pages Tab**: Complete landing page directory with status toggles, cadence, tags, edit, and deletion modals.
- **Comprehensive Comparison Viewer (`<ReportComparisonView />`)**:
  - Score Delta Hero: Previous Score $\to$ Current Score with delta badge and meaningful regression alerts (highlighted when $\Delta \le -10$ or new high-severity findings appear).
  - 7 Category Score Changes Grid: Before $\to$ After score transitions and severity shifts for all 7 UX dimensions.
  - Filterable Tabbed Diff Views:
    - **Regressions & Issues**: Score drops, new high-severity issues, severity escalations.
    - **New Findings**: Newly detected problems with `+ Track Work Item` action for non-viewers.
    - **Resolved Findings**: Fixed problems highlighted with line-through styling and previous evidence.
    - **Changed Findings**: Material before/after changes in severity and recommendations.
    - **Deterministic Signals**: Status transitions (`pass -> warn`, `warn -> pass`, `became_measured`, `became_unknown`).
    - **Improvements**: Positive score deltas and resolved issues.
  - Compare Target Dropdown: Allows switching the comparison baseline to any historical run directly in the UI.
- **Strict Role Gating & Tenant Isolation**:
  - Viewer role has read-only access to diffs and comparison views; `+ Track Work Item` buttons and page mutation controls are hidden.
  - Cross-tenant requests return safe `404 NOT_FOUND`.

## D58 — Dedicated PagePilot Supabase Project Provisioning, Migration Application, and Live Auth/RLS Runtime Verification

To establish a dedicated, secure multi-tenant database environment for PagePilot prior to Milestone 5:
- **Dedicated Project Ref (`qzlffxlmrhqfjeohsnkm`)**:
  - Provisioned and wired exclusively for PagePilot with zero dependency on external or shared databases.
  - Public credentials (`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `SUPABASE_URL`, `SUPABASE_ANON_KEY`) and server-side secret (`SUPABASE_SERVICE_ROLE_KEY`) configured in `.env`.
- **Sequential Migration Application**:
  - Applied all 6 multi-tenant migrations in chronological order:
    1. `20260827120000_init_multi_tenant_schema.sql` (profiles, orgs, memberships, projects, pages, runs, reports, snapshots, findings, recommendations, RLS).
    2. `20260827130000_monitored_page_uniqueness.sql` (`uq_monitored_pages_project_url`).
    3. `20260827140000_audit_persistence_and_idempotency.sql` (`persist_completed_audit_report` RPC).
    4. `20260829120000_alerts_and_delivery.sql` (alerts, alert_deliveries).
    5. `20260830120000_work_items_and_collaboration.sql` (work_items, work_item_activities, `create_work_item_atomic`, `update_work_item_atomic` RPCs).
    6. `20260830130000_report_share_links.sql` (report_share_links, `has_org_role` helper, `get_shared_audit_report` RPC).
  - All 15 tables operational with Row-Level Security (RLS) enabled and forced.
- **End-to-End Runtime Auth & Tenant Isolation Verification**:
  - Verified user sign up, password authentication, and invalid password error rejection via Supabase Auth.
  - Verified automatic profile creation via Postgres trigger `handle_new_user` on `auth.users`.
  - Verified server-side JWT verification and idempotent first-user workspace auto-provisioning with owner role assignment (`GET /api/workspace/me`).
  - Verified authenticated project & monitored page CRUD with partial uniqueness constraint enforcement (`409 CONFLICT` on duplicate canonical URLs).
  - Verified strict role-based access control: `viewer` role can read projects (`200 OK`) but is blocked from mutating projects or pages (`403 FORBIDDEN`).
  - Verified cross-tenant isolation and anti-spoofing: foreign tenant users cannot access or view another organization's resources (`404 NOT_FOUND`), and client-supplied `x-organization-id` or `x-user-id` headers cannot bypass server-verified JWT identities.
  - Verified clean sign out and test user cleanup via privileged administrative endpoints.
- **Security & Non-Disruption**:
  - `SUPABASE_SERVICE_ROLE_KEY`, `GEMINI_API_KEY`, and `INNGEST_SIGNING_KEY` confirmed 100% absent from client bundle (`apps/web/dist`).
  - Anonymous MVP audits (`POST /api/analyze`) remain open and functional without requiring authentication (`pnpm run verify:gemini` PASS).

## D59 — Shared ISO-8601 Datetime Schema with Timezone Offset Support and Canonical Server Normalization

- **Problem & Root Cause**:
  - Browser verification revealed two datetime validation defects when interacting with the dedicated Supabase Postgres instance:
    1. Project and monitored page timestamps failed frontend Zod schema validation because PostgreSQL `timestamptz` columns return ISO-8601 strings with timezone offsets (e.g. `+00:00`, `+05:30`), whereas default `z.string().datetime()` strictly requires `Z`.
    2. Share link creation returned HTTP 500 when `mapShareLinkRow` parsed `created_at` from the database.
- **Architectural & Security Rules Preserved**:
  - Validation is NOT weakened to accept arbitrary strings; it is bounded to RFC 3339 / ISO-8601 compliant datetime representations with valid offsets via `z.string().datetime({ offset: true })`.
  - Authentication, RLS, audit scoring, and historical report immutability remain strictly untouched.
  - Database stores continue to persist standard PostgreSQL `timestamptz`.
- **Implementation Strategy**:
  - **Shared Contract Layer (`@pagepilot/contracts`)**:
    - Centralized `isoDateTimeSchema = z.string().datetime({ offset: true })` in `packages/contracts/src/audit-types.ts` and re-exported it across `database-types.ts`, `alert-types.ts`, `audit-diff-types.ts`, and `events.ts`.
    - Defined `sharedScoreSnapshotSchema` and `sharedFindingEntitySchema` matching the public projection returned by the `get_shared_audit_report` RPC.
  - **API Store Normalization (`apps/api`)**:
    - Implemented `toNormalizedIsoDate(val)` in `projects-store.ts`, `share-store.ts`, and `work-items-store.ts` to convert any valid date string or Date object into a canonical UTC ISO string (`toISOString()`, ending in `Z`) before returning through the API.
    - Normalized all timestamps across `rowToProject`, `rowToMonitoredPage`, `mapShareLinkRow`, and `resolvePublicSharedReport`.
- **Verification Evidence**:
  - Full test suite passes: 557 tests passing across 62 test files.
  - TypeScript build (`tsc -b`) and production bundle build succeed with 0 errors.
  - Unit regression tests verify parsing of Supabase `+00:00` strings and canonical normalization.
  - Browser verification verified in real browser: Project list renders cleanly, project creation & refresh succeeds, share link creation returns HTTP 201, and standalone public shared report view renders completely without authentication.

## D60 — Slack & Webhook Integration Foundation, Credential Encryption, and Idempotent Multi-Channel Alert Subscriptions

- **Problem & Motivation**:
  - Growth and engineering teams monitor critical landing pages but require instant alert notifications in Slack channels and through HTTP webhooks rather than email alone.
  - Integration endpoints require secure handling of untrusted destinations (SSRF defense), encryption of incoming webhook URLs and signing secrets at rest, tamper-evident signing of outbound webhooks, and idempotent dispatch across channels.
- **Architectural Decision & Scope**:
  - Implemented the full backend, persistence, security, cryptographic, and workflow engine foundations for Slack and Webhook integrations (Milestone 5, Task 5.1).
  - Scope deliberately bounded to Task 5.1 foundation; UI (Task 5.2), CSV export (Task 5.3), and analytics import (Task 5.4) remain cleanly deferred.
- **Database Architecture & Schema (`20260904120000_integration_connections.sql`)**:
  - Created `public.integration_connections`:
    - Columns: `id`, `organization_id`, `project_id` (nullable), `provider` (`slack` | `webhook`), `name`, `status` (`active` | `disabled`), `encrypted_credentials` (`text`, envelope `v1:<iv>:<tag>:<ciphertext>`), `events` (`text[]`), `config` (`jsonb`), `created_by_user_id`, `created_at`, `updated_at`.
    - Partial uniqueness: `idx_integration_connections_org_name` ensures unique integration names per organization.
    - Foreign keys with `ON DELETE CASCADE` on `organization_id` and `project_id`.
  - Row-Level Security:
    - RLS enabled and forced (`FORCE ROW LEVEL SECURITY`).
    - SELECT: `is_org_member(organization_id)` allows all org members (owners, admins, members, viewers) to view integrations.
    - INSERT/UPDATE/DELETE: `is_org_admin_or_owner(organization_id)` restricts mutations to administrative roles only.
  - Channel Expansion on `public.alert_deliveries`:
    - Dropped previous check constraint and updated `alert_deliveries_channel_check` to `CHECK (channel IN ('email', 'slack', 'webhook'))`.
    - Added `integration_connection_id UUID REFERENCES public.integration_connections(id) ON DELETE SET NULL` with index `idx_alert_deliveries_integration_id`.
- **Symmetric Encryption & Secret Masking (`apps/api/src/integrations/crypto.ts`)**:
  - AES-256-GCM authenticated encryption:
    - 96-bit random initialization vector (IV) per encryption operation.
    - 128-bit authentication tag protecting against ciphertext tampering.
    - Envelope format: `v1:<iv_hex>:<tag_hex>:<ciphertext_hex>`.
    - Tampered or truncated payloads fail authenticated decryption closed.
  - Secret Projection & Masking:
    - Raw decrypted secrets are strictly server-only and NEVER returned to the client.
    - Integration queries project `maskedTargetUrl` (e.g. `https://hooks.slack.com/services/T01***/*****/********`) and boolean `hasSigningSecret`.
- **Outbound SSRF & Destination Protection (`apps/api/src/integrations/destination-guard.ts`)**:
  - Every outbound destination is validated before integration persistence and before test ping dispatch.
  - Rejects:
    - Protocols other than `http:` and `https:`.
    - Custom ports (restricted strictly to 80 and 443).
    - Embedded user credentials (`user:pass@host`).
    - Private IP literals, loopback (`localhost`, `127.0.0.1`), RFC1918 subnets (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`).
    - Cloud instance metadata services (`169.254.169.254`).
    - Mixed-record DNS destinations (all resolved records must be publicly routable addresses via `isPubliclyRoutableAddress`).
- **Cryptographic Webhook Signatures & Anti-Replay (`packages/workflows/src/notifications/crypto.ts`)**:
  - Outbound webhooks include:
    - `X-PagePilot-Signature: sha256=<hmac_hex>` computed as `HMAC-SHA256(secret, `${timestamp}.${payload}`)`.
    - `X-PagePilot-Timestamp: <unix_seconds>`.
  - Signature verification enforces:
    - Replay protection with strict 300-second tolerance window.
    - Constant-time verification using `crypto.timingSafeEqual` preventing timing-attack vulnerabilities.
- **Multi-Channel Durable Inngest Delivery (`packages/workflows/src/functions/alert-delivery-workflow.ts`)**:
  - In `resolve-recipients`: resolves authorized email recipients alongside active subscribed Slack and Webhook integrations.
  - In `deliver-notifications`:
    - Dispatches to Slack via `SlackNotificationProvider` using rich Block Kit formatting (header, severity badge, rule details, score delta, and landing page URL).
    - Dispatches to Webhooks via `WebhookNotificationProvider` with structured JSON event envelope and HMAC signature headers.
    - Idempotency barrier: deterministic `buildAlertDeliveryKey(alert.id, channel, targetId)` claimed atomically via `getOrCreateDelivery`. Duplicate invocations skip already-delivered channels without duplicate outbound HTTP calls.
    - Error handling: provider 4xx errors marked non-retryable; transient 5xx/network errors retryable; overall alert status preserves last successful state.
- **Verification Evidence**:
  - Live Supabase project `qzlffxlmrhqfjeohsnkm`: Migration applied, forced RLS verified on `pg_class`, RLS policies verified on `pg_policies`, check constraint and foreign keys verified on `pg_constraint`.
  - Full test suite passes: 603 tests passing across 67 test files (0 failures).
  - TypeScript build (`tsc -b`) and Vite production bundle build succeed with 0 errors.

## D61 — Integrations Management UI, Scope Handling, Masked Secret Preservation, and Interactive Test Ping Interface

- **Problem & Motivation**:
  - Growth teams and workspace administrators need a clear, accessible, and secure interface to configure, test, and manage outbound alert integrations (Slack channels and HTTP webhooks) without exposing plaintext credentials or requiring manual database intervention.
  - Need to support both project-scoped integrations and organization-wide dispatchers, enforce role-based access control, provide instant test ping verification with roundtrip latency, and handle SSRF security policy rejections safely.
- **Architectural Decisions & Implementation**:
  - **Shared Contract Enhancement (`packages/contracts/src/integration-types.ts`)**:
    - Added optional `isOrganizationWide: z.boolean().optional()` to `createIntegrationConnectionSchema` to allow clients to explicitly declare organization-wide scope.
  - **Web Client API Layer (`apps/web/src/features/integrations/api.ts`)**:
    - Typed API client covering `listIntegrations`, `getIntegration`, `createIntegration`, `updateIntegration`, `deleteIntegration`, and `testIntegration`.
    - Automatically injects current Supabase session token (`Authorization: Bearer <token>`).
    - Validates all API responses with Zod schemas (`integrationListResponseSchema`, `integrationDetailResponseSchema`, `testIntegrationResponseSchema`).
    - Translates backend error envelopes into structured `IntegrationsApiClientError` preserving HTTP status and machine-readable error codes.
  - **Component Architecture (`apps/web/src/features/integrations/components/`)**:
    - `IntegrationCard`:
      - Provider branding with distinct visual styles for Slack and generic HTTP webhooks.
      - Status pill with pulsing live indicator when active; disabled state when inactive.
      - Scope badge indicating "Org-Wide" vs "Project-Scoped".
      - Masked target URL display with instant copy-to-clipboard button.
      - HMAC badge indicating tamper-evident cryptographic signing.
      - Event pills detailing all subscribed alert triggers.
      - Quick status toggle and action buttons (Edit, Delete, Test Ping).
    - `IntegrationModal`:
      - Dialog supporting creation and editing of integrations.
      - Provider card selector (Slack Webhook vs Generic Webhook).
      - Scope selector allowing project-scoped or organization-wide alerts.
      - Safe client-side URL policy checks (`http:` / `https:`, valid port, no credentials).
      - Masked credential preservation: during edit, the URL field displays the masked placeholder; submitting empty/whitespace leaves the encrypted secret unchanged.
      - Webhook signing secret field with toggleable show/hide visibility.
      - Multi-select trigger event matrix across all 6 alert rules with quick "Defaults" and "Select All" buttons.
      - Specialized SSRF error handling: catches `BLOCKED_DESTINATION` and renders a clear security warning without exposing internal infrastructure details.
    - `DeleteIntegrationModal`:
      - Confirmation dialog detailing the target endpoint and warning that alert deliveries will immediately cease.
    - `IntegrationsManager`:
      - Orchestrates data fetching, filtering by search query, provider (`all` | `slack` | `webhook`), scope (`all` | `org` | `project`), and status (`all` | `active` | `disabled`).
      - Renders interactive Test Ping feedback banner showing success/failure status, HTTP response code, and measured roundtrip latency (e.g. `118 ms`).
      - Empty states for zero integrations and zero filter matches.
  - **Workspace Integration**:
    - Added "Integrations" sub-tab to `ProjectDetail` for project-centric configuration.
    - Added "Integrations" primary section to `WorkspaceShell` header nav with project selector for organization-wide oversight.
  - **Role-Based Access Control (RBAC)**:
    - Administrative roles (`owner`, `admin`): Full access to create, edit, toggle status, delete, and trigger test pings.
    - Non-administrative roles (`member`, `viewer`): Mutation actions and "+ Add Integration" are hidden; Test Ping button is disabled with an explanatory tooltip.
  - **Security & Secret Leakage Auditing**:
    - Plaintext secrets are never stored in client state or returned from the API.
    - Audited `apps/web/dist/` production bundle using ripgrep: 0 occurrences of `SUPABASE_SERVICE_ROLE_KEY`, `GEMINI_API_KEY`, or `INNGEST_SIGNING_KEY`.
- **Verification Evidence**:
  - Full test suite passes: 622 tests passing across 69 test files (0 failures).
  - Web UI test suite: 18 integration tests pass across `integrations-api-client.test.ts` (7 tests) and `integrations-ui.test.tsx` (11 tests).
  - TypeScript build (`tsc -b`) and Vite production bundle build succeed with 0 errors.

## D62 — CSV Export Engine, RFC 4180 Streaming, Formula Injection Protection, and Viewer Read Access

- **Problem & Motivation**:
  - Growth teams and UX analysts need to export audit findings, recommendations, and prioritized work items into spreadsheet tools (Microsoft Excel, Google Sheets) and project tracking pipelines.
  - Exporting data to spreadsheet software presents security risks (Formula Injection / CSV Injection attacks) where unvalidated user input starting with `=`, `+`, `-`, `@`, `\t`, `\r`, `%` can trigger formula execution or malicious commands in spreadsheet processors.
  - Large work item backlogs can cause Node.js server memory bloat if buffered in a single gigantic string.
  - Excel default encoding on Windows frequently mishandles UTF-8 text unless a Byte Order Mark (`\uFEFF`) is present.
  - Must preserve historical audit report immutability, enforce strict tenant isolation (cross-tenant 404), and ensure the `viewer` role can read and export backlogs without mutation rights.
- **Architectural Decisions & Implementation**:
  - **Shared Contract Engine (`packages/contracts/src/csv.ts`)**:
    - RFC 4180 serializer quoting cells containing commas, double quotes (`""`), or newlines (`\n`, `\r`).
    - UTF-8 Byte Order Mark (`\uFEFF`) prepended to every export, guaranteeing seamless double-click opening in Excel and Sheets.
    - Comprehensive spreadsheet formula injection defense (`sanitizeCsvValue`): automatically prepends a single quote (`'`) to any value starting with `=`, `+`, `-`, `@`, `\t`, `\r`, or `%`, neutralizing formula execution while preserving legibility.
    - Deterministic 18-column Work Item Backlog format (`WORK_ITEMS_CSV_COLUMNS`):
      `Work Item ID`, `Project ID`, `Page ID`, `Page URL`, `Page Name`, `Type`, `Source Finding / Rec ID`, `Title`, `Description`, `Category`, `Severity`, `Effort`, `Status`, `Assignee Name`, `Assignee Email`, `Resolution Rationale`, `Created At (UTC)`, `Updated At (UTC)`.
    - Deterministic 13-column Audit Report format (`AUDIT_REPORT_CSV_COLUMNS`):
      `Audit Run ID`, `Page ID`, `Page URL`, `Audit Completed At (UTC)`, `Overall Score`, `Item Type`, `Item ID`, `Title`, `Category`, `Severity / Priority`, `Impact / Effort`, `Confidence`, `Description`.
    - Format helpers for categories, severities, effort, and ISO 8601 UTC date formatting.
  - **API Streaming & Memory-Safe Batch Pagination (`apps/api/`)**:
    - Added `exportWorkItems` to `WorkItemsStore` querying items in 250-item batches via database pagination (`.range(from, to)`).
    - Page URLs and assignee profiles are looked up and mapped in-memory without expensive N+1 queries.
    - Route `GET /api/projects/:projectId/work-items/export`: streams batch rows directly to the Express response stream with `res.write()`, keeping memory consumption constant regardless of backlog size.
    - Route `GET /api/projects/:projectId/pages/:pageId/audits/:auditRunId/export`: generates a CSV representation of findings and recommendations from the immutable report payload.
    - HTTP response headers enforce security: `Content-Type: text/csv; charset=utf-8`, `Content-Disposition: attachment; filename="..."`, and `Cache-Control: no-store, no-cache, must-revalidate`.
  - **Role-Based Access Control & Tenant Boundary**:
    - `requireOrgRole(["owner", "admin", "member", "viewer"])` applied to both export endpoints. The `viewer` role has full read and export permissions without write/mutation permissions.
    - Cross-tenant requests targeting unowned projects or audits return uniform 404 Not Found responses.
  - **Historical Audit Immutability**:
    - The report export endpoint acts as a read-only projection of the stored `audit_reports.report_payload` and does not mutate historical snapshots, scores, or metadata.
  - **Web Client UI Integration (`apps/web/`)**:
    - `exportWorkItemsCsv` and `exportAuditReportCsv` in feature API clients leverage `triggerBlobDownload` with temporary blob URLs and cleanup.
    - `<WorkItemsBacklog />`: "Export CSV" button in the header toolbar passes active filter parameters (status, severity, assignee, page, category, search) to export filtered subsets, with loading spinner and inline error banner.
    - `<HistoricalReportView />`: "Export CSV" button in the action bar with loading spinner and inline error alert.
- **Verification Evidence**:
  - Full test suite: 656 tests passing across 72 test files (0 failures, 1 skipped).
  - 34 dedicated tests:
    - `packages/contracts/tests/csv.test.ts`: 17 tests (escaping, formula injection neutralization, BOM, column schemas, data formatting).
    - `apps/api/tests/csv-export.test.ts`: 11 tests (auth, viewer export, cross-tenant 404, formula neutralization, filter queries, streaming).
    - `apps/web/tests/csv-export-ui.test.tsx`: 6 tests (WorkItemsBacklog export button, active filter propagation, loading/error states, HistoricalReportView export button).
  - TypeScript build (`tsc -b`) and Vite production bundle build succeed with 0 errors.
  - Secret scan on `apps/web/dist/` confirmed 0 leaks.

## D63 — Page-Level Analytics Ingestion, Schema, Provenance Badge Invariant, and Business Impact Prioritization

- **Problem & Motivation**:
  - Growth teams and product managers need business and traffic context (sessions, unique visitors, conversions, conversion rate %, bounce rate %, average duration) to prioritize UX recommendations and work items by actual business exposure.
  - **Critical Invariant**: External metrics must be unequivocally marked as `IMPORTED DATA`. They must never be presented as PagePilot measurements or inferences, and missing data must never be fabricated with fake zeroes.
  - Overall UX scores (0–100), category scores, findings, recommendations, and historical audit reports must remain completely immutable.
  - Strict tenant isolation: data must be scoped by organization, project, and page with RLS and RBAC. Cross-tenant queries return 404.
  - Stale warning if reporting period ended >60 days ago.
  - Safe error recovery: previous valid snapshot remains active if an update or validation fails.
- **Architectural Decisions & Implementation**:
  - **Shared Contract Layer (`packages/contracts/src/analytics-types.ts`)**:
    - `pageAnalyticsSnapshotSchema`, `createPageAnalyticsSchema`, `updatePageAnalyticsSchema`, `pageAnalyticsResponseSchema`, `pageAnalyticsHistoryResponseSchema`.
    - Mandatory provenance schema requiring literal `label: "IMPORTED DATA"` and ISO timestamp.
    - Validation for date ordering (`periodStart <= periodEnd`), metric bounds (`sessions >= 0`, `conversionRate` and `bounceRate` $\in [0, 100]$).
    - Business exposure tiers:
      - `high_exposure`: sessions $\ge 20,000$ OR conversions $\ge 500$.
      - `medium_exposure`: sessions $\ge 5,000$ OR conversions $\ge 100$.
      - `low_exposure`: sessions $< 5,000$ (with counts $> 0$).
      - `unknown`: no analytics imported.
    - Deterministic business impact prioritization mapping (UX severity $\times$ exposure tier):
      - `critical_growth`: High UX Severity on high exposure.
      - `high`: High severity on medium exposure OR Medium severity on high exposure.
      - `medium`: Medium severity on medium exposure OR Low severity on high exposure.
      - `low`: Low severity on medium/low exposure OR Low exposure.
      - Never mutates audit scores or report payloads; used solely for queue ranking and visual badge indicators.
  - **Database Migration (`supabase/migrations/20260905120000_page_analytics.sql`)**:
    - Table `public.page_analytics_snapshots` with check constraints, foreign keys with `ON DELETE CASCADE`.
    - `latest_analytics_snapshot_id` foreign key on `monitored_pages` with `ON DELETE SET NULL`.
    - `ENABLE ROW LEVEL SECURITY` and `FORCE ROW LEVEL SECURITY`.
    - RLS policies: `owner`, `admin`, `member` insert/update; `owner`, `admin` delete; all organization roles read.
    - Verified live on Supabase project `qzlffxlmrhqfjeohsnkm`.
  - **API Architecture (`apps/api/src/analytics/`)**:
    - `AnalyticsStore` and `SupabaseAnalyticsStore` with atomic update of `latest_analytics_snapshot_id` on `monitored_pages`.
    - REST routes: `GET /api/projects/:projectId/pages/:pageId/analytics`, `POST`, `DELETE`.
    - Safe 404 for cross-tenant or mismatched project/page requests.
    - Preserves previous valid snapshot when validation fails.
  - **Web Client UI (`apps/web/`)**:
    - `PageAnalyticsCard`: renders `IMPORTED DATA` badge, metrics grid, source attribution, exposure tier, and stale context warning (>60 days).
    - `ImportAnalyticsModal`: date validation, number bounds, auto-calculate conversion rate helper, and explicit data provenance notice.
    - Integrated into `PageDetail` and `ProjectDetail`.
    - `ProjectDetail`: sorts open work items by business impact priority, renders `Critical Growth` badges and traffic exposure tags.
- **Verification Evidence**:
  - Full test suite: 706 tests passing across 75 test files (1 skipped).
  - 68 focused tests passing across contracts (29), migration schema (19), API (8), UI (12).
  - Production build (`tsc -b && vite build`) succeeds with 0 errors.
  - Security audit: 0 secret leaks in `apps/web/dist`.
  - Live Supabase verification: verified table, column, and 4 RLS policies on dedicated project `qzlffxlmrhqfjeohsnkm`.

## D64 — Playwright Screenshot Capture Foundation, Browser SSRF Request Interception, Dual-Viewport Bounded Capture, Private Object Storage, and Isolated Workflow Step (Milestone 6 — Task 6.1)

- **Problem & Motivation**:
  - The static-HTML analysis engine provides fast, deterministic, security-bounded audits, but growth teams also need visual proof of how landing pages render across viewports (desktop and mobile) to verify above-the-fold layout, typography, and responsive rendering.
  - Introducing real browser rendering introduces serious SSRF risks (DNS rebinding, local network probing, cloud metadata access, malicious redirects, cross-origin subresources) and operational risks (headless browser crashes, slow renders, memory leaks, high storage costs).
  - **Critical Invariants**:
    1. Static HTML analysis remains the primary baseline; browser capture never replaces safe static fetch.
    2. Static audit scoring, deterministic signals, and categories are NOT modified.
    3. Anonymous `POST /api/analyze` remains 100% static HTML without browser capture.
    4. Screenshots are private customer data stored in a private Supabase Storage bucket (`audit-screenshots`) with forced RLS and accessed exclusively via 15-minute ephemeral signed URLs.
    5. Screenshot failures MUST NEVER fail, invalidate, or roll back an already-persisted static audit report.
    6. Browser execution remains strictly server-side with guaranteed `try/finally` resource cleanup.
    7. Initial URLs, redirects, and all intercepted browser requests must strictly enforce HTTP/HTTPS, ports 80/443, all-record DNS validation, and public routable IP policy.
- **Architectural Decisions & Implementation**:
  - **Shared Contracts (`packages/contracts/src/screenshot-types.ts`)**:
    - Defined `VISUAL_ANALYSIS_SCHEMA_VERSION = "1.0.0"`.
    - Viewport dimensions: Desktop `1280x800` (`DESKTOP_VIEWPORT`), Mobile `375x812` (`MOBILE_VIEWPORT`).
    - Constraints: `MAX_CAPTURE_HEIGHT = 4000` px, `MAX_SCREENSHOT_BYTES = 5 * 1024 * 1024` (5MB), `SIGNED_URL_EXPIRY_SECONDS = 900` (15 minutes).
    - Bucket constant: `SCREENSHOT_STORAGE_BUCKET = "audit-screenshots"`.
    - Deterministic storage key generator: `buildScreenshotStoragePath(orgId, projectId, pageId, runId, deviceType, captureType, format)` producing `orgs/:orgId/projects/:projectId/pages/:pageId/audits/:runId/:deviceType-:captureType.:format`.
    - Zod schemas: `auditScreenshotMetadataSchema`, `auditScreenshotsResponseSchema`, `signedScreenshotUrlSchema`.
  - **Browser SSRF Defense & Pre-Navigation Interception (`packages/audit-engine/src/browser/browser-security.ts`)**:
    - `validateTargetUrl(targetUrl, resolver)`: checks scheme (`http:`/`https:`), port (80/443 only), absence of credentials/userinfo, and resolves all DNS records. Rejects private, loopback, link-local, cloud metadata (`169.254.169.254`), and multi-record mixed DNS responses via `isPubliclyRoutableAddress`.
    - `createBrowserSsrfGuard({ dnsResolver })`: attaches to `page.route('**/*')`. Intercepts every outgoing browser request (navigation, redirects, subresource scripts/stylesheets/images/fonts/fetch). Verifies target URL and all-record DNS before allowing request to continue; aborts blocked destinations immediately with `'blockedbyclient'`.
  - **Sandboxed Headless Chromium Provider (`packages/audit-engine/src/browser/playwright-provider.ts`)**:
    - `PlaywrightBrowserCaptureProvider` launches hardened Chromium with sandbox and GPU flags (`--no-sandbox`, `--disable-setuid-sandbox`, `--disable-dev-shm-usage`, `--disable-gpu`, `--disable-background-networking`).
    - Graceful system browser fallback: if dedicated Playwright headless shell binaries are not installed, automatically falls back to installed Google Chrome or Microsoft Edge binaries.
    - Captures desktop (1280x800) and mobile (375x812 with iPhone UA) in isolation.
    - Dismisses dialogs and popups automatically.
    - Capped at 4000px height for full-page captures.
    - Uses Chrome DevTools Protocol (CDP) `Page.captureScreenshot` for native WebP conversion at quality 80, falling back cleanly to standard JPEG if CDP is unsupported.
    - Strict `try/finally` teardown ensuring pages, contexts, and browsers are closed even on unexpected errors.
    - `MockBrowserCaptureProvider` for fast, deterministic unit and workflow testing.
  - **Database Schema, Storage Bucket, and Forced RLS (`supabase/migrations/20260906120000_audit_screenshots.sql`)**:
    - Created `public.audit_screenshots` table referencing `organization_id`, `project_id`, `monitored_page_id`, and `audit_run_id`.
    - Unique constraint `uq_audit_screenshots_run_device_type` on `(audit_run_id, device_type, capture_type)`.
    - `FORCE ROW LEVEL SECURITY` enabled.
    - RLS policies: SELECT allowed for organization members (`is_org_member`), INSERT/UPDATE/DELETE restricted to organization admins/owners (`is_org_admin_or_owner`).
    - Private bucket `audit-screenshots` provisioned in Supabase Storage (`public = false`, `file_size_limit = 10485760`, allowed MIME types: `image/webp`, `image/png`, `image/jpeg`).
    - Storage RLS policies restricting read and write access to verified organization paths.
  - **Durable Inngest Workflow Step & Failure Isolation (`packages/workflows/src/functions/audit-workflow.ts`)**:
    - Added Step 4 `capture-page-screenshots` to `execute-audit-workflow`, running strictly AFTER Step 3 `persist-audit-result`.
    - Complete failure isolation: Step 4 is wrapped in a dedicated `try/catch`. If browser capture fails (network timeout, browser crash, oversized page), the error is logged and recorded in the workflow result (`visualStatus: "failed"`, `visualCapturesCount: 0`), while the static audit report and alert evaluation proceed with zero disruption.
    - Idempotency check: Step 4 first queries `screenshotStore.listScreenshots(run.id)`. If screenshots are already present, browser capture is skipped entirely (`visualStatus: "already_completed"`).
  - **Authenticated API & 15-Minute Signed URLs (`apps/api/src/screenshots/`)**:
    - `GET /api/projects/:projectId/pages/:pageId/audits/:auditRunId/screenshots` mounted under project routes.
    - Requires workspace authentication and organization membership.
    - Resolves screenshot records from PostgreSQL, creates 15-minute signed download URLs from Supabase Storage via `createSignedUrl`, and returns `AuditScreenshotsResponse`.
    - Cross-tenant requests return safe `404 NOT_FOUND`.
  - **Web Client UI (`apps/web/src/features/audits/components/screenshot-preview-card.tsx`)**:
    - `<ScreenshotPreviewCard />` rendering captured screenshots with Desktop (1280x800) and Mobile (375x812) switcher tabs.
    - Prominent `"BROWSER-RENDERED EVIDENCE"` badge ensuring users understand the distinction from static HTML extraction.
    - Accessible modal lightbox with keyboard `Escape` dismissal, image zoom, and ARIA dialog semantics.
    - Integrated into `<HistoricalReportView />` and `<ReportView />`.
- **Verification Evidence**:
  - Full test suite: 760 tests passing across 82 test files (1 skipped).
  - 11 screenshot contract tests (`packages/contracts/tests/screenshot-types.test.ts`).
  - 22 browser security & capture tests (`packages/audit-engine/tests/browser-security.test.ts`, `browser-capture.test.ts`).
  - 3 durable workflow visual integration & failure isolation tests (`packages/workflows/tests/audit-workflow-visual.test.ts`).
  - 4 API authentication, RBAC, and signed URL generation tests (`apps/api/tests/screenshots-api.test.ts`).
  - 8 Web UI preview, viewport switching, fallback, and lightbox tests (`apps/web/tests/screenshot-preview.test.tsx`).
  - 20 migration schema tests validating tables, storage buckets, constraints, and RLS policies (`packages/contracts/tests/migration-schema.test.ts`).
  - Runtime verification: 5 tests in `apps/api/tests/visual-runtime-smoke.test.ts` passing against real Playwright capture of `example.com`, SSRF loopback blocking, live private Supabase Storage upload + signed URL retrieval, secret scanning, and forced screenshot failure isolation.

## D65 — Multimodal Gemini Vision Architecture, Taxonomies, Score Invariance, and Failure Isolation (Milestone 6 — Task 6.2)

- **Problem & Motivation**:
  - The static HTML audit engine extracts deterministic DOM signals and runs structured LLM analysis, but cannot perceive rendered visual hierarchy, above-the-fold hero CTA visual prominence, visual clutter, contrast and legibility in rendered typography, layout spacing clarity, or viewport adaptation between desktop and mobile layouts.
  - Growth teams require visual UX intelligence derived directly from rendered screenshots without disrupting the established safe static-HTML audit baseline.
  - **Critical Invariants**:
    1. **Strict Score Invariance**: Static HTML audit scores (`audit_reports.overall_score`, `category_scores`), `score_snapshots`, deterministic checks, and findings are 100% strictly invariant. Visual analysis NEVER alters static scores.
    2. **Segregation & Additive Model**: Visual findings live exclusively in a separate dedicated table (`public.visual_analysis_reviews`). They are never merged or blended into historical deterministic findings or report payloads.
    3. **Explicit Provenance & Basis**: All visual findings are labeled with `basis: "visual_inference"` and display the prominent provenance badge `"VISION-ASSISTED AI REVIEW"`.
    4. **Failure Isolation**: Multimodal vision analysis failure (transient upstream 503, rate limiting 429, timeout, or malformed provider output) MUST NEVER roll back, fail, or invalidate the static audit report, and must not prevent alert evaluation.
    5. **No Second Screenshot Pipeline**: Uses strictly the WebP screenshots captured by the Task 6.1 Playwright pipeline.
- **Architectural Decisions & Implementation**:
  - **Shared Contract Layer (`packages/contracts/src/visual-analysis-types.ts`)**:
    - Constants:
      - `VISUAL_ANALYSIS_SCHEMA_VERSION = "1.0.0"`
      - `VISUAL_ANALYSIS_PROMPT_VERSION = "1.0.0"`
      - `VISUAL_PROVENANCE_LABEL = "VISION-ASSISTED AI REVIEW"`
    - Enums:
      - Closed set of 7 Visual Dimensions: `visual_hierarchy`, `cta_prominence`, `visual_clutter`, `contrast_legibility`, `typography_hierarchy`, `spacing_layout`, `mobile_adaptation`.
      - Dimension Rating: `strong`, `adequate`, `needs_improvement`.
      - Visual Zones: `above_the_fold`, `hero_section`, `body_content`, `header_navigation`, `footer`.
      - Viewports: `desktop`, `mobile`, `both`.
      - Severity: `high`, `medium`, `low`.
      - Basis: literal `"visual_inference"`.
    - Zod schemas:
      - `visualDimensionAssessmentSchema`: rating, score, rationale, keyObservations.
      - `visualFindingSchema`: structured finding with `observation`, `impact`, and `recommendation` (3-tier structure), severity, dimension, affectedViewport, and affectedZone.
      - `visualAnalysisReviewSchema`: top-level review payload with executiveSummary, ctaProminenceAssessment, dimensions map, and findings array.
      - `visualAnalysisResponseSchema`: API response envelope wrapping review, metadata, and provenance.
  - **Multimodal Gemini Vision Provider (`packages/audit-engine/src/ai/gemini-vision-auditor.ts`)**:
    - `VisionAuditProvider` interface decoupling visual analysis from model vendor.
    - Multimodal Gemini request: sends both desktop and mobile WebP image buffers as inline base64 parts alongside a system instruction and visual analysis prompt.
    - Wire schema vs Domain schema separation: Google Generative Language API rejects JSON Schema string/array length bounds (`minLength`, `maxLength`, `minItems`, `maxItems`) in `responseJsonSchema`. The `geminiVisionResponseJsonSchema()` helper strips these constraints for the wire config, while domain Zod schemas strictly enforce length and array bounds upon parsing (`parseGeminiVisionOutput`).
    - Anti-hallucination & uncertainty calibration: system instructions strictly command the model to only evaluate visible rendered elements in the screenshots, acknowledge that non-interactive images cannot confirm hover or scroll interactions, and reject speculative claims.
    - Robust transient retry: automatic backoff retry on transient 503 and 429 errors; 60s timeout bound.
    - `MockVisionAuditor` for fast, deterministic unit and workflow testing.
  - **Database Migration & Table (`supabase/migrations/20260907120000_visual_analysis_reviews.sql`)**:
    - Created `public.visual_analysis_reviews` table referencing `organization_id`, `project_id`, `monitored_page_id`, and `audit_run_id`.
    - Unique constraint `uq_visual_reviews_run` on `audit_run_id` guaranteeing 1:1 relationship with audit runs.
    - Columns: `schema_version`, `prompt_version`, `model_name`, `provenance`, `executive_summary`, `dimensions` (JSONB), `findings` (JSONB), `metadata` (JSONB), `created_at`, `updated_at`.
    - `FORCE ROW LEVEL SECURITY` enabled.
    - 4 role policies: SELECT for organization members; INSERT/UPDATE/DELETE restricted to organization admins/owners.
    - Applied and verified on dedicated live Supabase project `qzlffxlmrhqfjeohsnkm`.
  - **Durable Inngest Workflow Integration (`packages/workflows/src/functions/audit-workflow.ts`)**:
    - Step 5 `review-visual-hierarchy` added to `execute-audit-workflow`, running after Step 4 `capture-page-screenshots`.
    - Decoupled storage buffer download: Step 5 downloads screenshots by storage path via `downloadScreenshot(path)` rather than transmitting multi-megabyte image buffers across Inngest step boundaries.
    - Idempotency check: Step 5 queries `visualStore.getVisualReviewForAuditRun(run.id)` before running Gemini; skips cleanly if already completed (`visualReviewStatus: "already_completed"`).
    - Failure isolation: Step 5 is wrapped in a dedicated `try/catch`. If visual review fails (Gemini API error, rate limit, timeout), the failure is recorded via `recordVisualReviewFailure` and reported in step output (`visualReviewStatus: "failed"`), while the static audit report and alert evaluation proceed with zero disruption.
  - **API Architecture (`apps/api/src/visual-analysis/`)**:
    - `SupabaseVisualAnalysisStore` implementing `WorkflowVisualAnalysisStore`.
    - Route: `GET /api/projects/:projectId/pages/:pageId/audits/:auditRunId/visual-analysis`.
    - Enforces organization membership and workspace session authentication.
    - Safe 404 for cross-tenant, mismatched IDs, or runs without visual analysis.
  - **Web Client UI (`apps/web/src/features/audits/components/visual-review-card.tsx`)**:
    - `<VisualReviewCard />` component with `VISION-ASSISTED AI REVIEW` badge.
    - Executive summary and Above-the-Fold CTA Prominence card with viewport visibility pill.
    - 7 visual dimension cards with rating pills (`strong`, `adequate`, `needs_improvement`).
    - Findings list with severity badge, affected viewport/zone badges, observation, impact, and actionable recommendation.
    - Integrated into `<HistoricalReportView />` alongside `<ScreenshotPreviewCard />`.
- **Verification Evidence**:
  - 800 tests passing across 88 test files (1 skipped).
  - 7 contract tests (`packages/contracts/tests/visual-analysis-types.test.ts`).
  - 9 visual auditor tests (`packages/audit-engine/tests/gemini-vision-auditor.test.ts`).
  - 3 durable workflow visual review tests (`packages/workflows/tests/audit-workflow-visual-review.test.ts`).
  - 5 API authentication, RBAC, and visual review tests (`apps/api/tests/visual-analysis-api.test.ts`).
  - 9 Web UI visual review card tests (`apps/web/tests/visual-review-card.test.tsx`).
  - 21 migration schema tests validating tables, unique constraints, and RLS policies (`packages/contracts/tests/migration-schema.test.ts`).
  - Runtime verification: 6 tests in `apps/api/tests/visual-analysis-runtime-smoke.test.ts` verifying live Supabase table & forced RLS, real Playwright browser capture of `example.com`, real Gemini Vision `generateContent` invocation with schema validation, byte-for-byte static score invariance proof, forced vision failure isolation proof, cross-tenant 404 security, and zero server secrets in `apps/web/dist`.

## D66 — Visual Regression & Perceptual Change Detection Architecture, 32-Block Matrix, Zero-Download Hash Pre-computation, and Strict Alert Invariance (Milestone 6 — Task 6.3)

- **Problem & Motivation**:
  - Growth teams and designers need to detect layout shifts, visual alterations, and above-the-fold movements between consecutive landing-page audits or custom comparison targets without manual pixel-peeping.
  - Raw pixel diffing (such as `pixelmatch`) is bandwidth-intensive, computationally heavy, brittle against rendering anti-aliasing or compression artifacts, and requires re-downloading multi-megabyte image assets across the network on every diff calculation.
  - **Critical Invariants**:
    1. **Strict Score Invariance**: Static HTML audit scores (`overall_score`, `category_scores`), score snapshots, deterministic findings, and recommendations are 100% strictly invariant. Visual diff results never alter static audit scores.
    2. **Deterministic Diff Invariance**: Existing `computeAuditDiff` static diff logic remains pure and unmodified. A lightweight `visualDiffSummary` is optionally projected on top without modifying static diff semantics.
    3. **Alert Separation**: Visual regressions DO NOT trigger email, Slack, or webhook notifications in Task 6.3. Alerts remain strictly governed by static audit regressions ($\Delta \le -10$ points, new high-severity findings) and scan failures.
    4. **Zero-Download Optimization**: Perceptual dHash (64 hex characters) and thirty-two 16-hex character block hashes are precomputed during Task 6.1 Playwright capture and persisted in `public.audit_screenshots`. Subsequent audit comparisons evaluate diffs strictly from hashes in microseconds without downloading image buffers.
    5. **Failure Isolation**: Step 6 `detect-visual-regression` is isolated in a dedicated `try/catch`. Failures during visual comparison never invalidate or roll back the already-persisted static audit report or alert evaluation.
    6. **Historical Immutability & Privacy**: Historical screenshots and diff results are immutable. No raw pixel matrices or image buffers are persisted in `public.visual_diff_results`.
    7. **Tenant Isolation & Forced RLS**: Complete multi-tenant isolation enforced via PostgreSQL RLS and API middleware. Cross-tenant queries return safe 404 Not Found.
- **Architectural Decisions & Implementation**:
  - **Shared Contract Layer (`packages/contracts/src/visual-regression-types.ts`)**:
    - Centralized constants & versions:
      - `VISUAL_REGRESSION_SCHEMA_VERSION = "1.0.0"`
      - `VISUAL_DIFF_ALGORITHM = "dhash_luminance_32block"`
      - `TOTAL_GRID_BLOCKS = 32` (4 columns $\times$ 8 rows)
      - `BLOCK_NOISE_THRESHOLD = 12` (Hamming distance $\le 12\%$ is treated as anti-aliasing/compression noise)
      - `HERO_CHANGE_THRESHOLD = 20` (Hero section change $\ge 20\%$ marks Hero zone changed)
      - `HERO_SHIFT_THRESHOLD_PERCENT = 20` (Triggers Above-the-Fold layout shift indicator)
      - `MEANINGFUL_CHANGE_THRESHOLD = 15`
      - `MEANINGFUL_CHANGED_BLOCKS_COUNT = 8`
      - `MEANINGFUL_HEIGHT_DELTA_PX = 300`
    - Severity Tiers: `negligible` ($<5$), `minor` ($5\text{–}<15$), `moderate` ($15\text{–}<30$), `significant` ($30\text{–}<60$), `major` ($\ge 60$).
    - 3-Zone Hierarchy:
      - `hero`: Rows 0–1 (Blocks 0–7)
      - `body`: Rows 2–5 (Blocks 8–23)
      - `footer`: Rows 6–7 (Blocks 24–31)
    - Enums & Schemas: `visualChangeSeveritySchema`, `visualZoneSchema`, `visualBlockDiffSchema`, `visualZoneDiffSchema`, `visualDiffResultSchema`, `visualDiffSummarySchema`, `visualDiffResponseSchema`.
    - Extensions: Added `perceptualHash` and `blockHashes` to `auditScreenshotMetadataSchema`. Added optional `visualDiffSummary` to `auditDiffResponseSchema`.
  - **Deterministic Visual Diff Engine (`packages/audit-engine/src/visual-diff/`)**:
    - `VisualDiffEngine`: Pure deterministic diff engine with zero database or network dependencies.
    - Validates matching device (`desktop` vs `mobile`) and capture types (`viewport` vs `full_page`).
    - Evaluates all 32 blocks, filters noise using 12% Hamming threshold, and computes normalized block change percentages.
    - Aggregates block changes into Hero, Body, and Footer zone change scores.
    - Height delta metrics: Computes common-height visual diff for full-page screenshots along with explicit `heightDeltaPx` and `heightDeltaPercent`.
    - Meaningful change classification: True if `overallChangeScore >= 15` OR `heroZoneChange >= 20` OR `changedBlocksCount >= 8` OR `abs(heightDeltaPx) >= 300`.
    - Deterministic explainable reasons generation based on zone shifts, block counts, and height deltas.
    - `MockVisualDiffEngine` for deterministic testing.
  - **In-Page Canvas Downsampling & Luminance Hasher (`packages/audit-engine/src/visual-diff/perceptual-hasher.ts`)**:
    - Generates 64-hex char global perceptual dHash (16x16 gradient difference = 256 bits) and thirty-two 16-hex char block hashes (8x8 gradient difference = 64 bits each) using Rec.601 luminance coefficients ($0.299R + 0.587G + 0.114B$).
    - Integrated into `PlaywrightBrowserCaptureProvider` via lightweight in-page canvas downsampling before image upload, ensuring zero overhead during subsequent audit comparisons.
  - **Database Migration (`supabase/migrations/20260908120000_visual_diff_results.sql`)**:
    - Altered `public.audit_screenshots` to add `perceptual_hash text` and `block_hashes jsonb`.
    - Created `public.visual_diff_results` table referencing `current_audit_run_id`, `baseline_audit_run_id`, `current_screenshot_id`, and `baseline_screenshot_id`.
    - Unique constraint `uq_visual_diff_pair` on `(current_audit_run_id, baseline_audit_run_id, device_type, capture_type)` preventing duplicate comparisons.
    - Check constraints for score and percentage bounds $[0, 100]$.
    - `FORCE ROW LEVEL SECURITY` enabled with 4 role-based policies: SELECT for organization members; INSERT/UPDATE for owners, admins, members; DELETE for owners, admins.
    - Applied and verified against live dedicated Supabase project `qzlffxlmrhqfjeohsnkm`.
  - **Durable Inngest Workflow Integration (`packages/workflows/src/functions/audit-workflow.ts`)**:
    - Step 6 `detect-visual-regression` added to `execute-audit-workflow`, running after Step 5 `review-visual-hierarchy`.
    - Baseline resolution: automatically queries the previous successful audit run for the page, or uses `compareRunId` if supplied in event payload.
    - Pairs matching device (`desktop` and `mobile`) and capture types.
    - If no baseline exists (e.g. first audit run), persists explicit baseline records (`is_baseline = true`, `status = 'baseline'`) rather than fabricating fake 0-change diffs.
    - Failure isolation: Step 6 is wrapped in a dedicated `try/catch`. Visual diff errors are logged and recorded via `recordVisualDiffFailure`, while static audit completion and alert evaluation proceed uninterrupted.
    - Workflow idempotency: checks `getVisualDiffsForRun` and skips re-execution if diffs already exist.
  - **API Architecture (`apps/api/src/visual-diff/`)**:
    - `SupabaseVisualDiffStore` implementing `WorkflowVisualDiffStore` and API store interfaces.
    - REST Route: `GET /api/projects/:projectId/pages/:pageId/audits/:auditRunId/visual-diff` with optional `?compareRunId=<uuid>`.
    - Strict tenant boundary verification: validates organization, project, and page membership, returning safe 404 for mismatched or cross-tenant IDs.
    - Generates 15-minute signed URLs on-demand for before/after screenshot images.
    - Attached `visualDiffSummary` to `GET /.../diff` response for immediate overview in comparison views.
  - **Web Client UI (`apps/web/`)**:
    - `<VisualRegressionCard />`:
      - Device viewport switcher (Desktop vs Mobile) with change score badge and severity indicator.
      - Above-the-fold layout shift warning banner when Hero change $\ge 20\%$.
      - 3-Zone metrics breakdown: Hero, Body, and Footer change percentages with visual progress meters.
      - Explainable change reasons list.
      - Side-by-side Before/After screenshot comparison with BROWSER-RENDERED EVIDENCE badges and accessible lightbox zoom.
      - Explicit First Audit Baseline banner explaining that future runs will track visual shifts against this reference.
    - Integrated into `<HistoricalReportView />` in the screenshot analysis section.
    - Added "Visual Changes" tab with dynamic change score pill to `<ReportComparisonView />`.
- **Verification Evidence**:
  - 852 tests passing across 94 test files (1 skipped).
  - 9 visual regression contract tests (`packages/contracts/tests/visual-regression-types.test.ts`).
  - 14 deterministic visual diff engine tests (`packages/audit-engine/tests/visual-diff.test.ts`).
  - 4 durable workflow visual diff tests (`packages/workflows/tests/audit-workflow-visual-diff.test.ts`).
  - 8 API authentication, RBAC, and visual diff tests (`apps/api/tests/visual-diff-api.test.ts`).
  - 10 Web UI visual regression card tests (`apps/web/tests/visual-regression-card.test.tsx`).
  - 6 Web UI report comparison view tests (`apps/web/tests/report-comparison-view.test.tsx`).
  - 22 migration schema tests (`packages/contracts/tests/migration-schema.test.ts`).
  - Runtime verification (`apps/api/tests/visual-regression-runtime-smoke.test.ts`):
    - Live dedicated Supabase migration & RLS enforcement on `public.visual_diff_results` (INSERT, SELECT, UPDATE, DELETE).
    - Real Playwright browser dual capture against `example.com` generating 64-hex char perceptual hash and 32 block hashes.
    - Static audit score invariance verification: byte-for-byte serialized report payload identity before and after visual diff execution.
    - Workflow failure isolation: simulated database and storage errors isolated without affecting static audit persistence or alert evaluation.
    - Zero server secrets in production web client bundle (`apps/web/dist`).
  - Production build (`tsc -b && vite build`) passes with 0 errors.

## D67 — Lighthouse / PageSpeed Insights Performance Architecture, CruX Field Separation, and Alert Invariance (Milestone 6 — Task 6.4)

- **Problem & Motivation**:
  - Growth teams and marketers need objective, industry-standard performance benchmarks (Core Web Vitals and Lighthouse metrics) alongside PagePilot's UX heuristics to understand page speed bottlenecks impacting conversion rates.
  - Running a local Lighthouse process in serverless / containerized environments consumes heavy CPU and memory, duplicates browser infrastructure, and cannot provide real-user experience data (Field Data / CrUX).
  - **Critical Invariants**:
    1. **Strict Static Score Invariance**: The Lighthouse Performance Score is a synthetic lab metric and NOT the PagePilot UX score. It is segregated under the provenance label `"MEASURED PERFORMANCE EVIDENCE"`. Static HTML audit scores (`overall_score`, `category_scores`), score snapshots, deterministic findings, and recommendations remain 100% strictly invariant.
    2. **Field Data vs Synthetic Lab Separation**: Real-user CruX data (LCP, CLS, INP) represents real chrome user interactions over a 28-day window. In synthetic lab tests, INP cannot be measured because headless tests do not perform user interactions. Synthetic lab responsiveness uses Total Blocking Time (TBT) as a surrogate. When CruX data is unavailable for low-traffic pages, INP is explicitly `null`/unavailable (never fabricated as zero).
    3. **Alert Separation**: In Task 6.4, performance measurements DO NOT trigger outbound alerts (email, Slack, webhook). Alerts remain strictly governed by static UX regressions ($\Delta \le -10$ points, new high-severity findings) and scan failures.
    4. **Failure Isolation**: Step 7 `measure-page-performance` is isolated in a dedicated `try/catch`. 429 quota exhaustion, 503 service unavailable, timeouts, or DNS failures from external PSI APIs never invalidate or fail the static audit, nor block alert evaluation.
    5. **Security & SSRF Boundaries**: Target URLs are strictly validated via `validateTargetUrl` rejecting internal IP ranges, loopback, cloud metadata, and mixed DNS prior to making external PageSpeed requests. Provider API keys are server-only (`PAGESPEED_API_KEY` / `GOOGLE_PAGESPEED_API_KEY`) and never leaked to the client.
    6. **Pluggable Architecture**: `PerformanceAuditProvider` interface allows swapping `GooglePageSpeedProvider` for `MockPerformanceProvider` in deterministic tests or future local collectors without touching orchestration logic.
- **Architectural Decisions & Implementation**:
  - **Shared Contract Layer (`packages/contracts/src/performance-types.ts`)**:
    - Centralized constants: `PERFORMANCE_SCHEMA_VERSION = "1.0.0"`, `PERFORMANCE_PROVENANCE_LABEL = "MEASURED PERFORMANCE EVIDENCE"`, thresholds (`LCP_GOOD_THRESHOLD_MS = 2500`, `LCP_POOR_THRESHOLD_MS = 4000`, `CLS_GOOD_THRESHOLD = 0.1`, `CLS_POOR_THRESHOLD = 0.25`, `INP_GOOD_THRESHOLD_MS = 200`, `INP_POOR_THRESHOLD_MS = 500`, `FCP_GOOD_THRESHOLD_MS = 1800`, `FCP_POOR_THRESHOLD_MS = 3000`, `TBT_GOOD_THRESHOLD_MS = 200`, `TBT_POOR_THRESHOLD_MS = 600`, `TTFB_GOOD_THRESHOLD_MS = 800`, `TTFB_POOR_THRESHOLD_MS = 1800`, `SPEED_INDEX_GOOD_THRESHOLD_MS = 3400`, `SPEED_INDEX_POOR_THRESHOLD_MS = 5800`).
    - Rating helper: `ratePerformanceMetric(value, good, poor) => "good" | "needs_improvement" | "poor"`.
    - Zod schemas: `performanceMetricRatingSchema`, `singlePerformanceMetricSchema`, `labPerformanceMetricsSchema` (nullable in result to handle failures cleanly), `fieldPerformanceMetricsSchema`, `performanceOpportunitySchema`, `pagePerformanceResultSchema`, `auditPerformanceResponseSchema`.
  - **Audit Engine (`packages/audit-engine/src/performance/`)**:
    - `GooglePageSpeedProvider`:
      - Dispatches to Google PageSpeed Insights v5 REST API with query parameters `strategy=mobile|desktop`, `category=PERFORMANCE`.
      - Enforces URL policy and SSRF validation before outbound dispatch.
      - Uses bounded exponential backoff (up to 2 retries) on transient 429/503 errors.
      - Enforces 30-second request timeout via AbortController.
      - Extracts Lighthouse lab metrics (FCP, LCP, TBT, CLS, Speed Index, TTFB, performance score) and CruX field metrics (LCP, CLS, INP, FCP, TTFB).
      - Extracts top 5 actionable performance opportunities with estimated byte and millisecond savings.
    - `MockPerformanceProvider`: In-memory deterministic mock for unit and workflow testing.
  - **Database Migration (`supabase/migrations/20260909120000_page_performance_metrics.sql`)**:
    - Created `public.page_performance_metrics` with foreign keys to `organizations`, `projects`, `monitored_pages`, `audit_runs`, `audit_reports`.
    - Columns: `strategy` (`mobile` | `desktop`), `status` (`completed` | `failed` | `unavailable`), `performance_score` (0-100 check), `lab_metrics` JSONB, `field_metrics` JSONB, `opportunities` JSONB, `provenance`, `provider`, `schema_version`, `error_message`, timestamps.
    - Unique constraint `uq_page_performance_run_strategy` on `(audit_run_id, strategy)`.
    - `FORCE ROW LEVEL SECURITY` enabled with 4 role-based policies: SELECT for organization members; INSERT/UPDATE for owners, admins, members; DELETE for owners, admins.
    - Applied live and verified against dedicated Supabase project `qzlffxlmrhqfjeohsnkm`.
  - **Durable Inngest Workflow (`packages/workflows/src/functions/audit-workflow.ts`)**:
    - Step 7 `measure-page-performance` inserted into `execute-audit-workflow`, running after Step 6 `detect-visual-regression` and before Step 8 `evaluate-and-dispatch-alerts`.
    - Evaluates both `mobile` and `desktop` strategies.
    - Replay idempotency: checks `getPerformanceResultsForRun` and skips re-execution if measurements already exist.
    - Failure isolation: Wrapped in dedicated `try/catch`. Failures are recorded via `recordPerformanceFailure` without blocking static audit completion or alerts.
  - **API Architecture (`apps/api/src/performance/`)**:
    - `SupabasePerformanceStore` implementing `WorkflowPerformanceStore` and API store interfaces.
    - REST Route: `GET /api/projects/:projectId/pages/:pageId/audits/:auditRunId/performance`.
    - Strict workspace authentication and tenant boundary verification: returns safe 404 for mismatched or cross-tenant IDs.
    - Read access permitted for viewer role.
  - **Web Client UI (`apps/web/src/features/audits/components/performance-metrics-card.tsx`)**:
    - `<PerformanceMetricsCard />` component embedded into `HistoricalReportView`:
      - Mobile / Desktop switcher with Mobile default.
      - `MEASURED PERFORMANCE EVIDENCE` badge.
      - Lighthouse Performance Score circular gauge.
      - Core Web Vitals grid (LCP, CLS, INP) clearly badged as Real-User (CrUX) or Synthetic (Lab).
      - TBT surrogate callout explaining why INP is unavailable in synthetic lab environments.
      - Diagnostic metrics grid (FCP, TBT, Speed Index, TTFB).
      - Top performance opportunities list with estimated savings in ms/KB.
      - Loading, empty, and failed error states with accessible ARIA semantics.
- **Verification Evidence**:
  - 897 tests passing across 100 test files (1 skipped).
  - 12 performance contract tests (`packages/contracts/tests/performance-types.test.ts`).
  - 9 PageSpeed provider tests (`packages/audit-engine/tests/pagespeed-provider.test.ts`).
  - 3 durable workflow performance tests (`packages/workflows/tests/audit-workflow-performance.test.ts`).
  - 6 API authentication, RBAC, and performance tests (`apps/api/tests/performance-api.test.ts`).
  - 8 Web UI performance metrics card tests (`apps/web/tests/performance-metrics-card.test.tsx`).
  - 23 migration schema tests (`packages/contracts/tests/migration-schema.test.ts`).
  - Runtime smoke verification (`apps/api/tests/performance-runtime-smoke.test.ts`):
    - Live dedicated Supabase migration & RLS enforcement on `public.page_performance_metrics` (INSERT, SELECT, UPDATE, DELETE).
    - Real Google PageSpeed Insights evaluation of `https://example.com` (mobile + desktop).
    - Static audit score invariance verification: byte-for-byte serialized report payload identity before and after performance evaluation.
    - Step 7 failure isolation proof: simulated PSI failure leaves static audit completed and alert evaluation intact.
    - Zero server secrets in production web client bundle (`apps/web/dist`).
  - Production build (`tsc -b && vite build`) passes with 0 errors.

## D68 — Strict Lockdown of Server-Measured Performance Evidence (page_performance_metrics Write Policy Revocation)

- **Problem & Context**:
  - The initial Task 6.4 migration (`20260909120000_page_performance_metrics.sql`) defined `INSERT`, `UPDATE`, and `DELETE` policies granting direct table modification to `is_org_admin_or_owner(organization_id)`.
  - However, unlike user-managed resources (e.g. `projects`, `monitored_pages`, `work_items`, `page_analytics_snapshots`), `page_performance_metrics` represents objective, machine-measured lab and field performance evidence generated strictly by the backend Inngest worker workflow (`measure-page-performance`).
  - Allowing direct table writes from client-accessible paths (via the Supabase client or PostgREST) introduces a severe evidence-tampering vulnerability: workspace owners or admins could forge scores, fabricate Core Web Vitals, alter historical diagnostic metrics, or delete unflattering performance runs.
- **Security Decisions & Architecture**:
  - **Migration (`supabase/migrations/20260909130000_restrict_page_performance_metrics_writes.sql`)**:
    - Dropped all direct client write policies:
      - `DROP POLICY IF EXISTS "org_admins_insert_performance_metrics" ON public.page_performance_metrics;`
      - `DROP POLICY IF EXISTS "org_admins_update_performance_metrics" ON public.page_performance_metrics;`
      - `DROP POLICY IF EXISTS "org_admins_delete_performance_metrics" ON public.page_performance_metrics;`
    - Retained exactly one policy on `public.page_performance_metrics`:
      - `org_members_select_performance_metrics`: `FOR SELECT USING (is_org_member(organization_id))`
    - Preserved `ALTER TABLE public.page_performance_metrics FORCE ROW LEVEL SECURITY;`.
  - **Privileged Server-Side Execution Model**:
    - In Supabase PostgreSQL, the `service_role` has `rolbypassrls = true`, while `authenticated` and `anon` have `rolbypassrls = false`.
    - PostgreSQL `FORCE ROW LEVEL SECURITY` strictly applies to ordinary roles and table owners, but roles with the superuser-level `BYPASSRLS` attribute bypass RLS.
    - Server-side Inngest workers execute using `createPrivilegedSupabaseClient()` with `SUPABASE_SERVICE_ROLE_KEY`. This allows legitimate background workflow steps to insert and update performance records cleanly without exposing any client write path.
  - **No Client Write API**:
    - The API surface only exposes `GET /api/projects/:projectId/pages/:pageId/audits/:auditRunId/performance`. No `POST`, `PUT`, `PATCH`, or `DELETE` routes exist for performance metrics.
  - **Cascade Deletions Maintained**:
    - `page_performance_metrics` has foreign key constraints referencing `monitored_pages(id) ON DELETE CASCADE`, `projects(id) ON DELETE CASCADE`, and `organizations(id) ON DELETE CASCADE`.
    - Project, page, or organization deletions cascade cleanly at the database engine level without requiring manual client `DELETE` policies on child tables.
- **Verification Evidence**:
  - Migration applied live to dedicated Supabase project `qzlffxlmrhqfjeohsnkm`.
  - Verified via `pg_policies`: exactly 1 policy exists (`org_members_select_performance_metrics`).
  - Live smoke test (`apps/api/tests/performance-runtime-smoke.test.ts`):
    - Authenticated member direct `INSERT` is rejected with PostgreSQL error `42501` (`new row violates row-level security policy`).
    - Authenticated member direct `UPDATE` affects 0 rows, leaving the database score intact.
    - Authenticated member direct `DELETE` affects 0 rows, leaving the database row intact.
    - Cross-tenant member read returns 0 rows.
    - Anonymous client read returns 0 rows and direct `INSERT` is rejected (`42501`).
    - Server-side workflow persistence (`adminClient` / `service_role`) succeeds cleanly.
    - Authenticated member `SELECT` reads the persisted performance metrics.
  - 898 workspace tests passing across 100 test files (1 skipped). Production build verified.

## D69 — Automated axe-core Accessibility Evaluation and Evidence Architecture (WCAG 2.1 AA)

- **Problem & Context**:
  - Landing page conversion and user experience depend heavily on accessibility compliance (adequate color contrast, accessible interactive targets, clear form labels, landmark structures, and screen reader compatibility).
  - Growth teams require automated, machine-verified accessibility evaluation across both mobile and desktop viewports without regressing the core static-HTML audit speed, scoring algorithms, or multi-tenant security guarantees.
- **Architecture Decisions**:
  - **Pluggable Accessibility Provider Abstraction**:
    - Defined `AccessibilityAuditProvider` interface in `@pagepilot/audit-engine` with `evaluate(url, options)` and `evaluateBoth(url, options)` returning normalized `PageAccessibilityResult` and `DualAccessibilityResult`.
    - Implemented `PlaywrightAxeProvider`: launches sandboxed Chromium, navigates to the target page under strict SSRF interception, injects `axe-core`, and executes automated WCAG 2.1 AA checks (`wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa`).
    - Implemented `MockAccessibilityProvider`: deterministic mock returning customizable, predictable violation payloads for unit, integration, and CI testing.
  - **Browser Infrastructure Hardening & Reuse**:
    - Refactored common Chromium launch logic into `packages/audit-engine/src/browser/browser-launcher.ts` (`launchHardenedBrowser`, `createSandboxedPage`).
    - Shared security configurations (sandbox flags, disabled blink features, 30s timeouts, installed Chrome/Edge fallback) reused across screenshot capture (Task 6.1) and accessibility evaluation (Task 6.5).
    - Outbound SSRF protection (`page.route('**/*')`) and pre-navigation DNS validation (`blockNonRoutableIps`) strictly enforced on all initial requests and subresources.
  - **Strict Normalization & Data Model Refinements**:
    - **Impact Normalization (`normalizeAxeImpact`)**: axe-core's `impact` can return `null` or `undefined` for certain incomplete or custom rules. Normalized to `"unknown"`, ensuring 100% type safety and satisfying PostgreSQL CHECK constraints `('critical', 'serious', 'moderate', 'minor', 'unknown')`.
    - **Canonical Selector Evidence**: `nodes[].target` is established as the sole canonical selector evidence in PostgreSQL and Zod contracts. Redundant duplicate `selectors` columns were eliminated to prevent data divergence. Canonical selectors are derived deterministically using `extractSelectorsFromNodes(nodes)`.
    - **Bounded Diagnostic Payloads**: Node HTML snippets are stripped of `<script>` tags and truncated to 500 characters (`sanitizeAndTruncateNodeHtml`). Failure summaries are truncated to 1,000 characters (`truncateFailureSummary`). At most 10 diagnostic element snippets are persisted per violation rule, while `nodesCount` preserves the true total.
    - **Provenance Label**: `AUTOMATED ACCESSIBILITY EVIDENCE` is permanently affixed to all evaluations and UI views.
  - **Database Persistence & SELECT-Only Client Access**:
    - Migration `supabase/migrations/20260910120000_accessibility_evidence.sql` creating:
      - `public.accessibility_evaluations`: stores evaluation run metadata, strategy (`mobile` | `desktop`), status (`completed` | `failed`), violation counts, passes counts, incomplete counts, impact summary counts (`critical`, `serious`, `moderate`, `minor`, `unknown`, `total`), error messages, schema version (`"1.0.0"`), and provenance label.
      - `public.accessibility_evidence`: stores granular violation rules, rule ID, impact, description, help text, help URL, tags (`wcag2a`, `wcag2aa`, etc.), affected node count, and sanitized diagnostic node snippets JSONB.
    - **Forced RLS & Revocation of Direct Client Writes**:
      - `FORCE ROW LEVEL SECURITY` enabled on both tables.
      - Exactly one SELECT policy created per table: `org_members_select_accessibility_evaluations` and `org_members_select_accessibility_evidence` granting read access to verified organization members.
      - Direct client `INSERT`, `UPDATE`, and `DELETE` policies are strictly withheld to prevent evidence tampering or score fabrication.
      - Persisted exclusively server-side via `createPrivilegedSupabaseClient()` with `SUPABASE_SERVICE_ROLE_KEY` in Inngest background workers.
  - **Durable Inngest Workflow Integration (Step 8)**:
    - Added Step 8 `evaluate-page-accessibility` in `execute-audit-workflow` (`packages/workflows/src/functions/audit-workflow.ts`).
    - **Failure Isolation**: Any accessibility evaluation error (e.g. navigation timeout, browser crash, unparseable DOM) is caught and recorded in `accessibility_evaluations` as status `failed` with error message. It **never fails the static audit report or disrupts downstream alert delivery**.
    - **Replay Idempotency**: Inspects existing evaluations for the current audit run before launching browser processes.
  - **API Surface & Safe Multi-Tenant Isolation**:
    - `GET /api/projects/:projectId/pages/:pageId/audits/:auditRunId/accessibility` mounted under authenticated project routes.
    - Returns `{ accessibility: { mobile, desktop, provenance } }`.
    - Enforces organization membership and returns safe `404 Not Found` for mismatched project, page, or cross-tenant IDs.
  - **Web Client UI (`apps/web/src/features/audits/components/accessibility-evidence-card.tsx`)**:
    - `<AccessibilityEvidenceCard />` embedded into `HistoricalReportView`:
      - Viewport switcher (Mobile 375x812 default, Desktop 1280x800).
      - `AUTOMATED ACCESSIBILITY EVIDENCE` provenance badge.
      - Impact summary badge grid (Critical, Serious, Moderate, Minor, Unknown).
      - Filterable violation list with rule IDs, descriptions, WCAG tags, Deque help links, affected node count, and diagnostic element snippets with code formatting.
      - Accessible loading, empty, and failed error states.
  - **Static Score Invariance & Outbound Alerts**:
    - Static HTML audit scores, `report_payload`, `score_snapshots`, findings, diff engine, and alert evaluation remain 100% strictly invariant.
    - Zero outbound alerts triggered in Task 6.5.
- **Verification Evidence**:
  - 950 workspace tests passing across 107 test files (1 skipped).
  - 22 accessibility contract tests (`packages/contracts/tests/accessibility-types.test.ts`).
  - 6 accessibility provider tests (`packages/audit-engine/tests/accessibility-provider.test.ts`).
  - 3 durable workflow accessibility tests (`packages/workflows/tests/audit-workflow-accessibility.test.ts`).
  - 7 API authentication, RBAC, and accessibility tests (`apps/api/tests/accessibility-api.test.ts`).
  - 6 Web UI accessibility evidence card tests (`apps/web/tests/accessibility-evidence-card.test.tsx`).
  - 25 migration schema tests (`packages/contracts/tests/migration-schema.test.ts`).
  - Runtime smoke verification (`apps/api/tests/accessibility-runtime-smoke.test.ts`):
    - Live dedicated Supabase migration & RLS enforcement on `public.accessibility_evaluations` and `public.accessibility_evidence` (INSERT, SELECT, UPDATE, DELETE).
    - Client write rejection: authenticated member direct `INSERT` is rejected (`42501`), `UPDATE` affects 0 rows, `DELETE` affects 0 rows.
    - Real Playwright + axe-core execution against `https://example.com` (mobile + desktop).
    - Static audit score invariance verification: byte-for-byte serialized report payload identity before and after accessibility evaluation.
    - Step 8 failure isolation proof: simulated accessibility failure leaves static audit completed and alert evaluation intact.
    - Zero server secrets in production web client bundle (`apps/web/dist`).

## D70 — Commercial Billing, Quota Enforcement & Crash-Safe Webhook Ledger (Milestone 7 Task 7.1)

- **Problem & Context**:
  - As PagePilot transitions from an open preview platform to a commercial UX intelligence system, organizations require clear subscription tiers, automated billing, and server-enforced quotas.
  - Naive client-side checks or separate read-then-write backend validations are vulnerable to race conditions (e.g. concurrent page additions or simultaneous audit submissions exceeding quotas).
  - Stripe webhook processing must be robust against duplicate deliveries, worker crashes midway through execution, and out-of-order event arrivals from Stripe's distributed delivery network.
- **Architecture & Technical Decisions**:
  - **Plan Tiers and Limits (`@pagepilot/contracts`)**:
    - Defined `PLAN_TIERS`: `free`, `pro`, `team`, `enterprise`.
    - Defined `PLAN_LIMITS`:
      - `free`: 1 monitored page, 10 audits/month.
      - `pro`: 5 monitored pages, 100 audits/month.
      - `team`: 25 monitored pages, 500 audits/month.
      - `enterprise`: custom monitored pages, custom audits/month.
  - **Database Persistence & SELECT-Only Client Access**:
    - Migration `supabase/migrations/20260911120000_commercial_billing_and_subscriptions.sql` creating:
      - `public.subscriptions`: stores organization subscription status (`trialing`, `active`, `past_due`, `canceled`, `unpaid`, `incomplete`, `incomplete_expired`, `paused`), tier, customer ID, subscription ID, period boundaries, cancellation timestamps, and grace period markers.
      - `public.usage_records`: tracks monthly audit reservations per organization and billing period window.
      - `public.stripe_webhook_events`: persistent event ledger tracking `stripe_event_id`, event type, status (`processing`, `processed`, `failed`, `ignored`), attempt count, lease expiration timestamps, error details, and monotonic `event_created_at`.
    - **Strict Row-Level Security (RLS)**:
      - `FORCE ROW LEVEL SECURITY` enabled across all 3 tables.
      - Exactly one SELECT policy created per tenant table: `org_members_select_subscriptions` and `org_members_select_usage_records` granting read-only access to verified organization members.
      - Zero client write policies: all mutations are performed strictly server-side using `createPrivilegedSupabaseClient()` with `SUPABASE_SERVICE_ROLE_KEY`.
      - `public.stripe_webhook_events` has zero client policies (invisible to client applications).
  - **Atomic Concurrency & Race-Safe Quotas (PostgreSQL Stored Procedures)**:
    - `create_monitored_page_atomic`: Locks the organization subscription row (`FOR UPDATE`), evaluates active pages count against plan limit, inserts the new page, or raises exception `PAGE_QUOTA_EXCEEDED` (`P0402`).
    - `create_audit_run_atomic`: Locks the organization subscription and usage record (`FOR UPDATE`), checks monthly audit quota, inserts `audit_runs` with `audit_run_id`, increments usage or idempotently reuses existing audit run if already registered, or raises `AUDIT_QUOTA_EXCEEDED` (`P0402`).
    - Concurrency tests on live Supabase demonstrate that concurrent requests can never exceed page or monthly audit limits.
  - **Audit Quota Reservation Semantics**:
    - Audits are counted toward monthly quota at the moment `audit_run` is accepted/created.
    - Idempotent re-execution or retries of an existing `audit_run_id` consume 0 additional quota.
    - Superseded by D81. Terminal failures release the reservation once.
  - **Crash-Safe Stripe Webhook Event Ledger with Bounded Leases**:
    - `claim_stripe_webhook_event`: Atomically claims new events or reclaims expired `processing` events (60-second lease timeout) or retryable `failed` events; skips already `processed` or `ignored` events.
    - `apply_stripe_subscription_update_atomic`: Monotonic `event_created_at` timestamp guard prevents out-of-order older Stripe events from overwriting newer subscription state.
    - `finalize_stripe_webhook_event`: Commits final status or logs error without stranding leases.
    - Failed mutations return HTTP 500, allowing Stripe's retry mechanism to re-deliver the event while tracking failure attempts in the ledger.
  - **Production Fail-Closed Configuration (`resolveBillingMode`)**:
    - Centralized `resolveBillingMode(env)` supports `BILLING_MODE = "enforce"` (production default) and `"bypass"` (development/staging bypass).
    - If `NODE_ENV === "production"` and `BILLING_MODE === "bypass"`, the server throws `ConfigurationError` and refuses to boot, preventing accidental unmetered production deployments.
  - **Non-Destructive Downgrade Auto-Pausing**:
    - When an organization downgrades or cancels, excess active pages beyond the new plan limit are automatically paused (`is_active = false`), rather than deleted.
    - Historical audit runs, reports, visual comparisons, and performance evidence remain 100% preserved and accessible.
  - **Structured HTTP 402 Payment Required & Web UI**:
    - API endpoints return `{ code: "PAYMENT_REQUIRED", message, retryable: false }` with HTTP 402 on quota exhaustion.
    - Frontend handles 402 globally with `<QuotaLimitModal />`, directing users to the `<BillingSettingsCard />` for self-serve Stripe checkout or customer portal access.
    - Role-based gating ensures only `owner` and `admin` can initiate checkout or open the customer portal.
- **Verification Evidence**:
  - 987 workspace tests passing across 111 test files (1 skipped).
  - 14 billing contract tests (`packages/contracts/tests/billing-types.test.ts`).
  - 26 migration schema tests (`packages/contracts/tests/migration-schema.test.ts`).
  - 5 billing concurrency integration tests (`apps/api/tests/billing-concurrency.test.ts`).
  - 7 Stripe webhook deterministic integration tests (`apps/api/tests/stripe-webhook.test.ts`): signature verification, atomic event claiming, duplicate suppression, in-flight lease protection (503), lease timeout recovery (60s), monotonic out-of-order suppression, and mutation failure retry handling (500). (Note: Live Stripe delivery is intentionally verified via deterministic integration tests with real cryptographic signatures; no live Stripe CLI webhook delivery is claimed).
  - 4 live Supabase billing runtime smoke tests (`apps/api/tests/billing-runtime-smoke.test.ts`) on dedicated project `qzlffxlmrhqfjeohsnkm`:
    1. Verified forced RLS on `subscriptions`, `usage_records`, and `stripe_webhook_events`. Direct member `INSERT` rejected with PostgreSQL `42501`.
    2. Verified all 5 atomic stored procedures are deployed and callable on live Supabase.
    3. Verified live Supabase concurrency and race-safe quota enforcement:
       - 5 simultaneous page creation calls at 1-page limit: exactly 1 succeeds, 4 rejected with `PLAN_PAGE_LIMIT_EXCEEDED` (`P0402`).
       - 5 simultaneous audit creation calls with 1 slot remaining: exactly 1 succeeds, 4 rejected with `PLAN_AUDIT_QUOTA_EXCEEDED` (`P0402`).
       - Idempotent replay consumes zero additional quota (`quantity` remains 1).
    4. Verified zero server secrets in client bundle.
  - 6 Web UI billing settings card and quota modal tests (`apps/web/tests/billing-card.test.tsx`).
  - Static audit invariance verified (`apps/api/tests/analyze-api.test.ts`, `apps/api/tests/analyze-pipeline.test.ts`).
  - Client secret scan: 0 secrets leaked in `apps/web/dist`.
  - Production build (`tsc -b && vite build`) and workspace typecheck (`tsc -b`) pass with 0 errors.

## D71 — Tenant Audit Logging & Security Operations: Append-Only Immutable Ledger, Durable Outbox, Database Engine-Level Immutability Trigger, and Controlled Purge

- **Problem & Motivation**:
  - Growth and enterprise workspaces require an immutable, comprehensive audit trail of security and business-critical operations (member invitations/removals, project lifecycle, monitored page registrations/deletions, integration connections, share link lifecycles, API keys, and subscription changes).
  - Regulatory compliance requires that audit logs cannot be altered or selectively deleted by workspace users or compromised credentials.
  - Logging operations must never block or degrade primary user mutations when logging services or database replicas encounter transient failures, yet compliance events must never be silently dropped.
  - Workers processing pending or retried audit events must not race or duplicate event processing.
  - Sensitive secrets (API keys, webhook secrets, tokens, passwords) must never be retained in audit details.
  - An intentional workspace purge path (Milestone 7 Task 7.3 GDPR/tenant deletion) must be supported without compromising normal database immutability.
- **Architectural Decisions & Scope**:
  - Implemented the complete tenant audit logging architecture (Milestone 7, Task 7.2) across contracts, database migrations, backend services, API endpoints, and web UI.
  - Explicitly described as **"append-only and database-immutable"** rather than "cryptographically tamper-evident" (avoiding unsupported claims while cryptographically verifiable hash chains are not used).
  - Scope strictly bounded to Task 7.2; Task 7.3 (workspace export and deletion workflow) and Task 7.4 (programmatic API keys) remain separate.
- **Database Architecture & Immutability Trigger (`20260912120000_tenant_audit_logging.sql`)**:
  - **`public.tenant_audit_logs` Table**:
    - Columns: `id UUID PRIMARY KEY`, `organization_id UUID REFERENCES organizations(id) ON DELETE CASCADE`, `actor_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL`, `actor_role TEXT`, `action TEXT NOT NULL`, `entity_type TEXT NOT NULL`, `entity_id TEXT`, `details JSONB NOT NULL DEFAULT '{}'`, `ip_address TEXT`, `user_agent TEXT`, `created_at TIMESTAMPTZ NOT NULL DEFAULT now()`.
    - Check constraint on `action` (`AUDIT_LOG_ACTIONS`) and `entity_type` (`AUDIT_LOG_ENTITY_TYPES`).
    - Multi-tenant indexes: `(organization_id, created_at DESC)`, `(organization_id, action, created_at DESC)`, `(organization_id, entity_type, entity_id)`.
  - **Database Engine-Level Immutability Trigger (`trg_tenant_audit_logs_immutability`)**:
    - Trigger function `public.enforce_tenant_audit_logs_immutability()` executes `BEFORE UPDATE OR DELETE ON public.tenant_audit_logs`.
    - `UPDATE` operations are **unconditionally prohibited** at the PostgreSQL engine level (even for the `service_role` superuser), raising SQLSTATE `27000`: `tenant_audit_logs is append-only: updates are strictly forbidden`.
    - `DELETE` operations are **strictly prohibited** by default, raising SQLSTATE `27000`: `tenant_audit_logs is append-only: deletes are strictly forbidden`.
    - **Controlled Purge Mechanism**: `DELETE` is permitted only when running within an authorized purge transaction where `current_setting('pagepilot.allow_tenant_purge', true) = 'on'`. This ensures that normal application operations and administrative queries cannot truncate or delete audit records, while enabling Task 7.3 workspace deletion cascade transactions.
  - **Forced Row-Level Security & Zero Client Write Policies**:
    - `ALTER TABLE public.tenant_audit_logs FORCE ROW LEVEL SECURITY`.
    - `SELECT` policy grants access exclusively to organization owners and administrators: `public.is_org_admin_or_owner(organization_id)`. Members and viewers receive 0 rows.
    - Zero client write policies (`INSERT`, `UPDATE`, `DELETE` client policies are completely omitted). All writes occur via privileged server-side service-role operations.
- **Durable Outbox & Concurrency-Safe Claiming (`public.tenant_audit_log_outbox`)**:
  - In the event of primary database write failure during an audit log operation, the event is immediately written to the durable outbox table with status `'pending'`.
  - Outbox claiming is handled by atomic stored procedure `public.claim_audit_log_outbox_events(p_batch_size INT)`:
    - Uses `FOR UPDATE SKIP LOCKED` on eligible pending records (`next_retry_at <= now()`).
    - Prevents multiple concurrent workers from processing the same outbox entry simultaneously.
    - Transitions claimed entries to `'processing'` and increments `attempts`.
  - `AuditLoggerService.drainOutbox()` recovers pending outbox records into `tenant_audit_logs` and finalizes or reschedules failed attempts with exponential backoff.
- **Non-Blocking Mutation Guarantee & Deep Sanitization**:
  - `AuditLoggerService.log()` wraps all persistence in try/catch blocks. Logger errors never throw to the calling mutation route or break the HTTP transaction.
  - Deep recursive key sanitization (`sanitizeAuditDetails`) redacts sensitive fields matching regex patterns (`token`, `secret`, `api_?key`, `password`, `authorization`, `cookie`, `credential`) to `"[REDACTED]"` before both direct persistence and outbox persistence.
- **Route Instrumentation Across Workspace**:
  - Instrumented existing mutation routes in `apps/api` without creating duplicate business operations:
    - `project.created` and `project.deleted` in `apps/api/src/projects/routes.ts`.
    - `page.created` and `page.deleted` in `apps/api/src/projects/routes.ts`.
    - `integration.created` and `integration.deleted` in `apps/api/src/integrations/routes.ts`.
    - `share_link.created` and `share_link.revoked` in `apps/api/src/share/routes.ts`.
    - `billing.subscription_changed` in `apps/api/src/billing/routes.ts`.
    - `member.invited` and `member.removed` in `apps/api/src/http/app.ts`.
- **Paginated & Filterable API with Streaming CSV Export**:
  - Endpoint `GET /api/workspace/audit-logs`:
    - Protected by `requireAuth`, `requireWorkspace`, and `requireOrgRole(["owner", "admin"])`.
    - Supports filtering by `action`, `entityType`, `actorUserId`, `startDate`, `endDate`, `limit`, and `offset`.
    - Default response returns JSON envelope `{ logs, total, limit, offset }`.
    - When `?format=csv` is requested, streams RFC 4180-compliant CSV with UTF-8 BOM (`\uFEFF`) and spreadsheet formula-injection defense (cells starting with `=`, `+`, `-`, `@`, `\t`, `\r` are prefixed with single quote `'`).
- **Web UI & Role Gate (`<AuditLogViewer />`)**:
  - Component `apps/web/src/features/audit-logs/components/audit-log-viewer.tsx` integrated into `WorkspaceShell` as a dedicated navigation tab visible only to `owner` and `admin` roles.
  - Non-administrative roles (`member`, `viewer`) attempting access receive a clear "Restricted Security Resource" message and zero network requests are dispatched.
  - Features filter controls (action type dropdown, start date, end date, refresh), responsive table with action-specific badge styling, JSON metadata inspection modal, pagination bar, and CSV export trigger.
- **Verification Evidence**:
  - 1023 workspace tests passing across 117 test files (1 skipped).
  - 8 contract tests (`packages/contracts/tests/audit-log-types.test.ts`).
  - 27 migration schema tests (`packages/contracts/tests/migration-schema.test.ts`).
  - 7 service & durability tests (`apps/api/tests/audit-logger-service.test.ts`): non-blocking logger errors, durable outbox queuing, sanitization redaction, and concurrency-safe outbox recovery.
  - 7 API authorization and query tests (`apps/api/tests/audit-logs-api.test.ts`): owner/admin access, member/viewer 403 rejection, filtering, pagination, tenant isolation, and RFC 4180 CSV export streaming.
  - 4 route instrumentation and durability tests (`apps/api/tests/audit-instrumentation.test.ts`): `project.created`/`deleted`, `page.created`/`deleted`, `member.invited`/`removed`, and proof that logger failures never block the underlying mutation.
  - 5 Web UI tests (`apps/web/tests/audit-log-viewer.test.tsx`): role-based access gating, record rendering, action filtering, details inspection modal, and CSV export.
  - 4 live Supabase runtime smoke tests (`apps/api/tests/audit-logs-runtime-smoke.test.ts`) against dedicated project `qzlffxlmrhqfjeohsnkm`:
    1. Forced RLS and client write rejection (anonymous client write rejected with PostgreSQL `42501`).
    2. Immutability trigger: direct `UPDATE` rejected with SQLSTATE `27000`, direct `DELETE` rejected with SQLSTATE `27000`.
    3. Controlled purge: deletion succeeds when `pagepilot.allow_tenant_purge = 'on'`.
## D72 — Workspace Data Portability Export and Irreversible GDPR Deletion Architecture (Milestone 7 Task 7.3)

- **Problem & Motivation**:
  - Growth teams and enterprise compliance officers operating under GDPR, CCPA, and modern privacy regulations require two fundamental data governance capabilities:
    1. **Data Portability (GDPR Article 20 / CCPA)**: The ability to export all tenant-owned workspace data in a structured, commonly used, machine-readable format without memory exhaustion or data corruption.
    2. **Right to Erasure / Deletion (GDPR Article 17)**: The ability for workspace owners to permanently and irreversibly delete all tenant-scoped data, including database records across projects, pages, runs, reports, and evidence, as well as external storage assets (screenshots) and third-party subscription states (Stripe).
  - **Critical Architectural Challenges & Invariants**:
    1. **Complete Database Schema Accounting**: Every single table in the database must have an unambiguous, audited classification (tenant-owned vs platform vs transient queue vs user profile). Partial deletions or missing cascades violate data isolation and legal compliance.
    2. **Secret & Binary Exclusion**: Data exports must never leak cryptographic secrets (`token_hash` from share links, `encrypted_credentials` from integrations) or service-role metadata. Binary screenshot assets are multi-gigabyte object files residing in Supabase Storage; bundling them into a JSON payload would trigger out-of-memory crashes. Exports must contain complete structured metadata and perceptual hashes, with explicit notice that binary screenshot images are not bundled in the JSON export archive.
    3. **True Memory-Safe Streaming**: Whole-payload JSON serialization in Node.js serverless functions would exhaust heap limits on large workspaces. The export pipeline must stream table blocks in small chunks ($O(\text{batch})$ memory footprint) directly to the HTTP response stream.
    4. **Owner-Only Gated Deletion**: Only organization owners (`owner` role) are permitted to request deletion. Admins, members, and viewers must receive HTTP 403. Double explicit confirmation (matching workspace slug + literal text `"DELETE WORKSPACE"`) is required.
    5. **Database-Level Immutability Bypass Protection**: In Task 7.2, an immutability trigger (`trg_tenant_audit_logs_immutability`) was deployed to permanently block `DELETE` on `tenant_audit_logs` (SQLSTATE `27000`). Legitimate workspace deletion cascade transactions require a transaction-local setting (`pagepilot.allow_tenant_purge = 'on'`) inside an authorized `SECURITY DEFINER` function with fixed `search_path`.
    6. **Internal Owner Authorization in PostgreSQL**: The atomic purge function (`public.purge_workspace_atomic`) must not trust the caller blindly. It must receive the verified actor user ID from the session JWT and verify inside the database transaction that this actor is currently an `owner` of the target organization.
    7. **Durable Asynchronous Job Machine with Lease Fencing**: Deletion is a multi-step operation (Stripe cancellation $\to$ PostgreSQL database purge $\to$ recursive Supabase Storage prefix cleanup $\to$ completion). Using in-memory jobs risks lost state on worker restart. The job state machine must be durably persisted in `public.workspace_deletion_jobs`, use `lease_token` fencing on every single state transition to prevent stale workers from corrupting or overwriting active jobs, and enforce crash-safe recovery.
    8. **Strict Operational Ordering**: Stripe cancellation MUST occur BEFORE database purge. If Stripe throws a network or billing error, the database purge is aborted and the tenant's data remains intact for recovery. Once the database purge executes, tenant rows are permanently gone. If storage cleanup fails, the worker can safely retry without attempting to resurrect deleted database rows.
    9. **Authoritative Recursive Storage Prefix Cleanup**: Supabase Storage prefix `audit-screenshots/orgs/<organizationId>/` must be recursively cleaned, deleting both tracked screenshots and any orphaned files.
- **Architectural Decisions & Implementation**:
  - **Complete 28-Table Accounting**:
    - **25 Tenant-Owned Tables (Exported & Cascaded)**: `organizations`, `memberships`, `projects`, `monitored_pages`, `audit_runs`, `audit_reports`, `score_snapshots`, `findings`, `recommendations`, `alerts`, `alert_deliveries`, `work_items`, `work_item_activities`, `report_share_links` (token_hash excluded), `integration_connections` (encrypted_credentials excluded), `page_analytics_snapshots`, `audit_screenshots`, `visual_analysis_reviews`, `visual_diff_results`, `page_performance_metrics`, `accessibility_evaluations`, `accessibility_evidence`, `subscriptions`, `usage_records`, `tenant_audit_logs`.
    - **1 Transient Queue (Excluded from Export, Cascaded in Purge)**: `tenant_audit_log_outbox` (transient internal delivery queue; cascaded via `organization_id`).
    - **1 System Identity Table (Preserved)**: `profiles` (represents global user accounts spanning multiple workspaces; only the tenant's `memberships` rows are deleted).
    - **1 Platform Financial Ledger Table (Excluded from Export, Preserved)**: `stripe_webhook_events` (immutable platform audit trail for Stripe events; retained for compliance and reconciliation).
  - **Shared Contract Layer (`packages/contracts/src/workspace-lifecycle-types.ts`)**:
    - Schema version constant: `WORKSPACE_EXPORT_SCHEMA_VERSION = "1.0.0"`.
    - Structured export payload schema: `workspaceExportPayloadSchema` defining export metadata (exportedAt, schemaVersion, notice, organization summary) and arrays for all 25 tenant tables.
    - Deletion request/response schemas: `deleteWorkspaceRequestSchema` requiring `confirmSlug` and `confirmationPhrase: "DELETE WORKSPACE"`.
    - Job state schema: `workspaceDeletionJobSchema` with states `pending`, `canceling_billing`, `purging_database`, `cleaning_storage`, `completed`, `failed`.
    - Lease-fenced claimed job schema: `claimedWorkspaceDeletionJobSchema` with mandatory `lease_token: z.string().uuid()`.
  - **Database Migration (`supabase/migrations/20260913120000_workspace_lifecycle_and_purge.sql`)**:
    - Table `public.workspace_deletion_jobs`: tracks deletion lifecycle with `organization_id`, `requested_by_user_id`, `state`, `lease_token UUID`, `lease_expires_at TIMESTAMPTZ`, and error logs. Forced RLS with owner-only SELECT.
    - RPC `public.claim_workspace_deletion_job(p_worker_id, p_lease_seconds)`: selects earliest unclaimed/expired job using `FOR UPDATE SKIP LOCKED`, generates fresh `gen_random_uuid()` lease token, sets 60s lease, and transitions `pending` $\to$ `canceling_billing`.
    - RPC `public.advance_workspace_deletion_job(p_job_id, p_lease_token, p_next_state, p_error_message)`: enforces `WHERE id = p_job_id AND lease_token = p_lease_token`. Rejects stale workers whose lease expired or was reclaimed.
    - RPC `public.purge_workspace_atomic(p_org_id, p_actor_user_id, p_confirm_slug, p_confirmation_phrase)`:
      - `SECURITY DEFINER` with fixed `search_path = public, auth, pg_temp`.
      - Validates actor is current `owner` in `memberships`: `IF NOT EXISTS (SELECT 1 FROM memberships WHERE organization_id = p_org_id AND user_id = p_actor_user_id AND role = 'owner') THEN RAISE EXCEPTION 'UNAUTHORIZED'`.
      - Verifies confirmation phrase strictly equals `"DELETE WORKSPACE"` inside PostgreSQL engine, rejecting missing, null, or mismatched phrases.
      - Verifies organization slug matches `p_confirm_slug`.
      - Executes `PERFORM set_config('pagepilot.allow_tenant_purge', 'on', true);` for transaction scope, allowing cascade deletion through `trg_tenant_audit_logs_immutability`.
      - Deletes `organizations WHERE id = p_org_id`, triggering foreign key cascade across all tenant tables and transient outbox entries.
    - Explicit privilege hardening: `REVOKE ALL ON FUNCTION public.purge_workspace_atomic(UUID, UUID, TEXT, TEXT) FROM PUBLIC, anon; GRANT EXECUTE TO authenticated, service_role;`.
  - **API Streaming Export & Deletion State Machine (`apps/api/src/workspace/`)**:
    - `SupabaseWorkspaceStore`:
      - `streamExportToResponse`: streams chunked JSON response header, writes tables sequentially in bounded cursor batches (100–500 rows per query), and writes JSON closing brackets. Peak memory is $O(\text{batch})$.
      - Strict secret omission: `report_share_links` excludes `token_hash`; `integration_connections` excludes `encrypted_credentials`.
      - `cleanStoragePrefix`: uses recursive pagination (`storage.from('audit-screenshots').list(...)`) to list and batch-remove all files under `orgs/<orgId>/`, guaranteeing cleanup of both tracked and orphaned screenshots.
    - `WorkspaceDeletionManager`:
      - Orchestrates durable state machine with lease token fencing:
        - `canceling_billing`: cancels active Stripe subscription via `billingProvider.cancelSubscription()`. If Stripe throws, aborts before DB purge and marks job `failed`.
        - `purging_database`: calls `purgeWorkspaceAtomic` with `p_confirmation_phrase = 'DELETE WORKSPACE'`. Bypasses audit log immutability trigger via transaction-local setting.
        - `cleaning_storage`: purges storage prefix recursively.
        - `completed`: records completion timestamp and logs completion.
      - Worker lease fencing: every state advancement passes `job.lease_token`. Stale workers receive `false` and halt immediately.
      - Crash recovery: upon worker startup, scans for expired leases and reclaims from the exact step where previous worker halted.
    - Routes (`apps/api/src/workspace/routes.ts`):
      - `GET /api/workspace/export`: owner/admin only. Logs `workspace.exported` to tenant audit log. Streams `application/json` attachment.
      - `DELETE /api/workspace`: owner only. Validates dual confirmation (`confirmSlug` + `confirmationText: "DELETE WORKSPACE"`). Derives `actorUserId` strictly from verified session JWT. Logs `workspace.deletion_requested`. Queues deletion job and triggers processing.
      - `GET /api/workspace/deletion-status`: checks status of pending or completed deletion job.
  - **Web Client UI (`apps/web/src/features/workspace/`)**:
    - `<DataPrivacySettingsCard />`: integrated into `WorkspaceShell` under the dedicated "Data & Privacy" tab.
      - Portability Section: describes export contents, explicit notice that screenshot binaries are not bundled, GDPR Article 20 copy, and one-click direct streaming download button.
      - Privacy & Security Standards: summarizes RLS, encryption, 90-day retention, and server-side secret boundaries.
      - Danger Zone: visible only to `owner` role (non-owners see explicit notice that only workspace owners may delete the workspace).
    - `<DeleteWorkspaceModal />`: dual confirmation dialog requiring exact workspace slug entry and typing `"DELETE WORKSPACE"`. Irreversible warning copy. Upon completion, invalidates user session and redirects to sign-in.
- **Verification Evidence**:
  - Full workspace test suite: **1055 tests passing across 122 test files (1 skipped)**.
  - Contracts tests: 273 tests passing across 23 test files (`workspace-lifecycle-types.test.ts` 11 tests, `migration-schema.test.ts` 28 tests).
  - API export tests: 4 tests (`apps/api/tests/workspace-export.test.ts`) verifying owner/admin streaming, member/viewer 403 rejection, secret exclusion (`token_hash`, `encrypted_credentials`), and non-bundling metadata notice.
  - API deletion tests: 8 tests (`apps/api/tests/workspace-deletion.test.ts`) verifying owner-only access, dual confirmation validation, direct `purgeWorkspaceAtomic` confirmation phrase mismatch rejection, Stripe-first failure ordering, lease fencing rejection of stale workers, concurrent deletion idempotency, and crash recovery.
  - Web UI tests: 6 tests (`apps/web/tests/data-privacy-ui.test.tsx`) verifying export download trigger, non-bundling copy, owner-only danger zone, double confirmation validation, and session invalidation.
  - Live Supabase runtime smoke test: `apps/api/tests/workspace-lifecycle-runtime-smoke.test.ts` passing all live tests against dedicated project `qzlffxlmrhqfjeohsnkm`:
    1. Table `workspace_deletion_jobs` exists with forced RLS and owner-only SELECT.
    2. Task 7.2 immutability trigger blocks direct audit log deletion outside purge transaction.
    3. Non-owner rejection: non-owner actor user ID rejected with `UNAUTHORIZED`.
    4. Slug mismatch rejection: mismatched slug rejected.
    5. Direct authenticated owner call with correct slug but missing/wrong confirmation phrase rejected inside PostgreSQL.
    6. Stale worker lease fencing: worker with expired/mismatched lease token rejected (`advance_workspace_deletion_job` returns `false`).
    7. Atomic purge execution: `purge_workspace_atomic` with owner actor ID, matching slug, and exact confirmation phrase `"DELETE WORKSPACE"` successfully bypasses immutability trigger, deletes organization, and cascades across all tenant tables.
    8. Storage prefix cleanup: recursively removes both tracked and orphaned objects under `orgs/<orgId>/`.
    9. Deletion job completed successfully.
  - Production build (`tsc -b && vite build`) passes with 0 errors (`dist/assets/index-C_nGkUMx.js` 879.39 kB / gzip 212.09 kB).
  - Workspace typecheck (`tsc -b`) passes with 0 errors.
  - Secret scan: 0 secrets leaked in `apps/web/dist`.

## D73 — Programmatic API Keys, Usage Governance, and Async/Sync Execution Architecture (Milestone 7 Task 7.4)

- **Context & Motivation**:
  - Growth teams and CI/CD automation pipelines require programmatic access to trigger and monitor landing-page audits without relying on user session tokens.
  - Vercel Node serverless functions enforce a 30-second execution deadline, making long-running synchronous audits fragile under network or LLM latency. Conversely, CI/CD runners may prefer short synchronous runs with explicit timeouts.
  - Quotas and concurrency boundaries established in Task 7.1 must not be bypassed or double-spent by programmatic traffic.
- **API Key Lifecycle & Security**:
  - **Entropy & Prefix**: Keys are generated with 32 bytes of cryptographic random entropy (`crypto.randomBytes(32)`), formatted with live prefix `pp_live_<64-hex>`.
  - **One-Time Revelation**: Plaintext secret keys are revealed to the creator exactly once upon creation. Plaintext keys are never persisted anywhere in the system.
  - **Database Pre-Hash & Constant-Time Verification**: The database table `public.api_keys` stores only `key_prefix` (first 16 characters) and SHA-256 hash (`key_hash`). Lookups search by SHA-256 pre-hash and verify equality in constant time via `crypto.timingSafeEqual` to prevent timing attacks.
  - **Forced RLS & Zero Client Write Policies**: `public.api_keys` has forced RLS with SELECT-only policies for verified organization members and zero client write policies (`INSERT`, `UPDATE`, `DELETE` withheld). All key management is performed server-side via service role, gated to `owner` and `admin` roles in `/api/workspace/api-keys`.
- **Granular Scopes**:
  - Strict least-privilege scopes: `audits:trigger` (triggering audits), `audits:read` (retrieving runs and reports), and `projects:read` (listing projects and pages).
  - Enforced server-side via `requireApiKeyScope` middleware; missing scopes return HTTP 403 `FORBIDDEN`.
- **Programmatic API Contract (`/api/v1`)**:
  - `POST /api/v1/audits`: Asynchronous by default (`202 Accepted` returning `auditRunId` and `statusUrl`), with optional synchronous opt-in (`?sync=true` or `Prefer: wait=25`) bounded to 25s HTTP execution.
  - `GET /api/v1/audits/:auditRunId`: Observational run status retrieval.
  - `GET /api/v1/audits`: Filterable, paginated audit run index.
  - `GET /api/v1/projects`: Project and active monitored page listing.
- **Atomic PostgreSQL RPC (`claim_and_create_programmatic_audit_atomic`)**:
  - Executes in a single PostgreSQL transaction with subscription row lock (`FOR UPDATE`).
  - Checks idempotency key first with deterministic SHA-256 `request_fingerprint`. Identical request returns existing run with 0 additional page/monthly quota consumption (`is_idempotent_replay: true`). Mismatched fingerprint raises `IDEMPOTENCY_KEY_REUSE_WITH_DIFFERENT_PARAMS` (PostgreSQL `P0409` / HTTP 409).
  - Authoritatively derives tier quota limits directly from `subscriptions.plan_id` inside the `SECURITY DEFINER` function (zero client/application quota spoofing).
  - Enforces project tenant ownership inside PostgreSQL (`projects.id = p_project_id AND projects.organization_id = p_org_id`), returning safe `PROJECT_NOT_FOUND` (PostgreSQL `P0404` / HTTP 404).
  - Reuses and composes Task 7.1 atomic primitive `create_monitored_page_atomic` for page quota enforcement and creation.
  - Atomically reserves monthly audit quota on new runs.
- **Strict Sync Lifecycle & Idempotent Replays**:
  - For new sync audits: creates transactional run with `execution_mode: 'sync'`, atomically claims `status: queued -> running` before invoking `analyzeTarget()`, persists results via `persist_completed_audit_report`, and transitions to terminal `completed` or `failed`.
  - Sync replays: returns 202 if currently `running` (`isIdempotentReplay: true`), 200 with completed report if `completed`, or 200/failed. Never enqueued into Inngest.
- **Durable Inngest Queued Audit Reconciliation**:
  - Scheduled workflow `reconcile-queued-audits` discovers stale async runs (`execution_mode = 'async'`, `status = 'queued'`, older than 2 minutes) and dispatches Inngest events with idempotency anchors.
  - Strictly excludes synchronous runs.
  - Orphaned sync crash cleaner discovers crashed sync runs (`execution_mode = 'sync'`, `status IN ('queued', 'running')`, older than 3 minutes) and marks them `failed` with `error_code = 'PROCESS_CRASHED'`, guaranteeing no zombie queued runs.
- **Tenant Audit Logging & Workspace Lifecycle Integration**:
  - Key creation and revocation log `api_key.created` and `api_key.revoked` with actor user ID and role. Programmatic audit invocations log `actor_role = 'system'`, `authMethod = 'api_key'`, and `apiKeyId`, with zero keys, hashes, or bearer tokens logged.
  - `public.api_keys` is classified as Table 26; included in streaming export (`GET /api/workspace/export`, excluding `key_hash`), and cascaded in workspace purge (`purge_workspace_atomic`).
- **Web UI & Role Gating**:
  - `<ApiKeyManager />` integrated into `WorkspaceShell` under the dedicated "API Keys" tab, visible only to `owner` and `admin` roles.
  - Features creation modal with scope checkboxes, expiration dropdown, one-time secret key revelation modal with clipboard copy and warning, key listing with status badges, and revocation modal.
- **Verification Evidence**:
  - Full workspace test suite: **1108 tests passing across 130 test files (1 skipped)**.
  - Contracts tests: 288 tests passing across 24 test files (`api-key-types.test.ts` 14 tests, `migration-schema.test.ts` 29 tests).
  - Cryptography tests: 4 tests (`apps/api/tests/api-key-crypto.test.ts`).
  - Auth & Scope middleware tests: 8 tests (`apps/api/tests/api-key-auth.test.ts`).
  - Key management API tests: 7 tests (`apps/api/tests/api-key-management-api.test.ts`).
  - Programmatic audits API tests: 12 tests (`apps/api/tests/programmatic-audits-api.test.ts`).
  - Reconciliation workflow tests: 3 tests (`packages/workflows/tests/queued-audit-reconciliation.test.ts`).
  - Web UI tests: 4 tests (`apps/web/tests/api-key-manager.test.tsx`).
  - Live Supabase runtime smoke test: `apps/api/tests/api-key-runtime-smoke.test.ts` passing all live tests against dedicated project `qzlffxlmrhqfjeohsnkm` (table creation, forced RLS, client write rejection, RPC execution, replay idempotency, 409 fingerprint mismatch rejection, cross-tenant project 404 rejection, key revocation, and secret scan).
  - Workspace typecheck (`tsc -b`) passes with 0 errors.
  - Production build (`tsc -b && vite build`) passes with 0 errors (`dist/assets/index-BKegaF28.js` 895.64 kB / gzip 214.98 kB).
  - Secret scan: 0 secrets or `pp_live_` or `key_hash` leaked in `apps/web/dist`.

## D74 — Enterprise SAML 2.0 / SSO Readiness, Security Boundaries, and Pluggable Provider Architecture (Milestone 7 Task 7.5)

- **Context & Motivation**:
  - Growth teams using enterprise identity providers (Okta, Microsoft Entra ID / Azure AD, Google Workspace) require Single Sign-On (SSO) and SAML 2.0 readiness.
  - Task 7.5 establishes an authoritative architectural readiness assessment, shared contracts, pluggable provider abstractions, security boundaries, and deterministic mock verification suites without prematurely implementing a full identity provider, hosting protocol-level XMLDSig/ACS/SLO endpoints, or building production UI screens.
- **Authentication vs. Workspace Hydration Enforcement Boundary**:
  - PagePilot's authentication architecture authenticates users with Supabase Auth in the browser *before* any backend workspace hydration route (`resolveOrProvisionWorkspace`) executes.
  - Therefore, `enforce_sso` cannot guarantee password-session rejection merely through post-auth workspace middleware. Primary credential enforcement (blocking passwords for enterprise domains) must occur at the **authentication provider / Supabase identity layer** (via pre-auth domain discovery and identity provider configuration).
  - Workspace provisioning / JIT serves as a **secondary tenant-routing and membership boundary**, intercepting verified enterprise domain accounts to link them to the enterprise organization instead of creating an isolated personal workspace.
- **Cryptographic Secrets & DNS Challenge Lifecycle**:
  - **DNS Challenge Lifecycle**: Domain challenge generation creates a transient plaintext token (32 bytes of secure random entropy) and derives `verification_token_hash = sha256(token)` for database storage. `verification_token_hash` is the **only** persisted form in `sso_domains`. Plaintext tokens are never persisted in the database, never logged, and never included in workspace exports.
  - **Verification Boundary**: In the mock readiness provider, `verifyDomainDns()` receives the transient plaintext token from the active configuration flow and evaluates the challenge against the stored hash and an in-memory/injected resolver (`pagepilot-verification=<token>`). It never attempts to load plaintext tokens from the database. Production live DNS resolution is explicitly deferred.
  - **Public X.509 Certificates vs. Private Credentials**: `idp_certificate` and `idp_secondary_certificate` are public X.509 verification certificates (containing the IdP's public key used by the SP to verify XML signatures). They are safe to store server-side as configuration material. Private signing or decryption keys (if introduced in future phases) remain strictly server-side secrets and are never exposed or exported.
  - **Safe Client Projections**: Client API responses project safe metadata only (`ssoDomainResponseSchema`), strictly stripping `verification_token_hash` before wire transmission.
- **Hardened RLS & Role Governance**:
  - **Future-Schema & Security Requirements**: Future database tables `public.sso_connections`, `public.sso_domains`, and `public.sso_assertion_replays` (Tables 27 & 28) and the unique domain constraint (`uq_sso_domains_domain`) are specified as architectural and security requirements with forced RLS and owner/admin-only read policies (`is_org_admin_or_owner`). Direct client writes (`INSERT`, `UPDATE`, `DELETE`) are withheld. Database migrations were intentionally NOT created in Task 7.5 and are deferred to the production SAML execution milestone.
  - **JIT Role Governance**: Automatic JIT provisioning is strictly constrained to `member` or `viewer` roles (`default_role IN ('member', 'viewer')`); automatic assignment of `admin` or `owner` via JIT is strictly forbidden at both contract and database check constraint levels. Pre-invited users preserve their explicitly assigned membership role upon first login.
- **Feature Flag Fail-Closed Boundary**:
  - Centralized feature flag `FEATURE_FLAGS.SSO = 'sso'` in `@pagepilot/contracts` with `isSsoEntitled(tier)` restricting entitlement to the `enterprise` plan tier.
  - When disabled (`PAGEPILOT_ENABLE_SSO` unset), SSO endpoints fail closed with HTTP 501 `NOT_IMPLEMENTED` (`SSO_FEATURE_DISABLED`). Non-enterprise tenants or unprivileged roles receive HTTP 403 `FORBIDDEN`.
- **Pluggable Provider Abstraction (`SsoProvider`)**:
  - Interface defined in `apps/api/src/auth/sso/sso-provider.ts` and implemented in-memory in `MockSsoProvider` for deterministic testing of SP configuration generation, IdP metadata validation, DNS challenge verification, and JIT role governance.
  - `SupabaseSsoProvider` is designated as the preferred future production deployment adapter delegating SAML protocol execution to Supabase Auth / GoTrue infrastructure.
  - `CustomSamlProvider` is designated as a prospective standalone Node SAML fallback only.
- **Deferred Scope (Preserved Boundaries)**:
  - Database tables (`sso_connections`, `sso_domains`, `sso_assertion_replays`) are not migrated in Task 7.5; migrations are deferred until the first production SAML execution milestone.
  - Production DNS resolution, live SupabaseSsoProvider execution, protocol-level ACS/SLO endpoints, raw XMLDSig processing, SCIM 2.0 directory sync, and real IdP integrations remain explicitly deferred.
  - Verification is strictly scoped to the readiness contracts, abstractions, security invariants, and test suites—not live SAML authentication.
- **Verification Evidence**:
  - Monorepo full test suite: **1147 tests passing across 134 test files (1 skipped)**.
  - Contracts tests: 19 tests passing (`packages/contracts/tests/sso-types.test.ts`).
  - Provider tests: 14 tests passing (`apps/api/tests/sso-provider.test.ts`).
  - Readiness & boundary tests: 6 tests passing (`apps/api/tests/sso-readiness.test.ts`).
  - Monorepo typecheck (`pnpm run typecheck`): passes with 0 errors.
  - Monorepo production build (`pnpm run build`): clean build (`dist/assets/index-C7qAW5aS.js` 897.54 kB / gzip 215.37 kB).
  - Secret scan: 0 secrets or `verification_token_hash` leaked in `apps/web/dist`.


## D75 — Compile the Vercel API before function tracing

The production function for 1038c2f failed at startup because the workspace package pointed to an unavailable TypeScript source entry. The root build now runs Vite's server build first. It compiles internal packages into `apps/api/dist/index.js` and leaves external libraries as runtime dependencies of `@pagepilot/api`. The build imports that same package and constructs the app as a startup check. Keep runtime imports from the bundled packages represented in the API manifest when dependencies change.

The static output remains confined to `apps/web/dist`. Only shared report URLs receive a frontend rewrite. API requests still use the original Node entry and the existing no-store policy.

## D76 — Bounded Gemini failover for anonymous audits

After two production HTTP 503 responses from Gemini 3.6 Flash, the public one-off endpoint may try Gemini 3.7 Flash once for that status only. Both calls share the same deadline, serialized evidence, response schema and validation pipeline. The compatibility retry and model fallback are mutually exclusive. Quota errors, authorization failures and malformed results never trigger a model switch. Other configured models keep their original behavior. Persisted audits continue using their recorded model. The additional call can consume provider quota.

## D77 — Separate completion budget for one-off audits

Two production audits reached the previous 22-second model cutoff. For anonymous requests the provider now gets 48 seconds total, shared by both attempts. The safe fetch still gets eight seconds. The Vercel function limit is 60 seconds and the browser timeout is 65 seconds to allow a structured timeout response to arrive. The provider default for persisted and scheduled work stays at 22 seconds.

## D78 — Workspace startup after Supabase authentication

The frontend sends the site origin as the signup email redirect. Production must allow that origin in Supabase Auth. The workspace waits for the authenticated membership response before requesting projects or members. If that request fails, the signed-in user can retry without resubmitting credentials. A failed membership lookup cannot trigger a new organization, and a concurrent insert may reuse only an organization created by the verified user. The privileged key stays in the server environment.

### D79 — Preserve inactive monitoring status during creation

The existing quota RPC inserts an active page. Paused and archived requests now use an invoker-rights wrapper that calls the same quota RPC and updates the row under the existing tenant policies in one transaction. A failed status write rolls back creation. Active pages and API-key callers keep their existing signature. No new table or index is needed.

## D80 — Manual audit deadlines and retries

Manual workspace audits use the configured model for up to 100 seconds, leaving 20 seconds for fetching, authentication, scoring and saving under a 120-second function limit. Anonymous, scheduled and programmatic provider deadlines remain unchanged. A definitive provider failure refreshes history and allows the next user action to create a new run. Ambiguous network failures retain the original idempotency key to avoid duplicate usage.

## D81 — Return monthly quota on failed audits

Metered manual and API runs reserve one slot in the same transaction as run creation. The private reservation table links the run to its specific usage record. It has no client policies and is accessible only to privileged database routines. A status trigger consumes that link exactly once. Completion keeps the charge, failure returns the slot to the original period, and replays or unmetered scheduled runs cannot issue a credit. Deleting a completed report does not restore quota. Existing usage without a reservation link is unchanged. Free workspaces use UTC calendar months, matching the database.
