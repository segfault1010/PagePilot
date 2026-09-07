-- ============================================================================
-- PagePilot — Milestone 6 Task 6.4: Restrict Page Performance Metrics Writes
-- Migration: 20260909130000_restrict_page_performance_metrics_writes.sql
-- ============================================================================
-- Revokes direct client-accessible INSERT, UPDATE, and DELETE on
-- public.page_performance_metrics so ordinary workspace users (including
-- members, admins, and owners) cannot directly forge, overwrite, or delete
-- performance evidence through PostgREST or Supabase client.
--
-- Performance metrics are measured evidence produced exclusively by the
-- background audit engine (Inngest step 'measure-page-performance'), which persists
-- using service_role credentials (bypassing RLS).
--
-- Authenticated organization members (owners, admins, members, viewers) retain
-- SELECT access via org_members_select_performance_metrics.

DROP POLICY IF EXISTS "org_admins_insert_performance_metrics" ON public.page_performance_metrics;
DROP POLICY IF EXISTS "org_admins_update_performance_metrics" ON public.page_performance_metrics;
DROP POLICY IF EXISTS "org_admins_delete_performance_metrics" ON public.page_performance_metrics;
