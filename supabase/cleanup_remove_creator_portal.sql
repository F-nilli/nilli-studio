-- Permanently removes the creator portal from the database (Dec 2026).
-- Deletes every portal table and its data: portal clients and accounts,
-- invoices (QuickBooks and manual), QuickBooks connection and tokens,
-- project details, packages, sponsorship menus/opportunities/requests,
-- diagnostics and locks. This cannot be undone.
--
-- Run AFTER the code removal is deployed. Safe to run more than once.
-- Uploaded invoice files are not deleted here: empty and delete the
-- `portal-invoice-archive` bucket in Supabase Storage (Supabase blocks
-- deleting storage files from SQL).
--
-- Kept on purpose: episodes.release_timezone (used by the production app).

BEGIN;

-- Triggers the portal installed on production tables.
DROP TRIGGER IF EXISTS portal_capture_episode_origin ON public.episodes;
DROP TRIGGER IF EXISTS portal_template_link_cleanup ON public.task_templates;

DROP VIEW IF EXISTS public.portal_project_feed CASCADE;

DROP TABLE IF EXISTS
  public.portal_sponsor_events,
  public.portal_sponsor_requests,
  public.portal_sponsor_opportunities,
  public.portal_sponsor_menus,
  public.portal_sponsor_defaults,
  public.portal_manual_invoices,
  public.portal_invoices,
  public.portal_project_details,
  public.portal_client_packages,
  public.portal_client_templates,
  public.portal_episode_origins,
  public.portal_accounts,
  public.portal_clients,
  public.portal_tokens,
  public.portal_qbo,
  public.portal_connections,
  public.portal_diagnostics,
  public.portal_locks
CASCADE;

-- Every portal_* function, whatever its arguments.
DO $$
DECLARE f record;
BEGIN
  FOR f IN
    SELECT p.oid::regprocedure AS sig
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname LIKE 'portal\_%'
  LOOP
    EXECUTE format('DROP FUNCTION IF EXISTS %s CASCADE', f.sig);
  END LOOP;
END $$;

-- Storage policy that only guarded the invoice archive bucket.
DROP POLICY IF EXISTS portal_archive_service_only ON storage.objects;

COMMIT;

NOTIFY pgrst, 'reload schema';

-- Check: should return no rows.
SELECT table_name FROM information_schema.tables
WHERE table_schema = 'public' AND table_name LIKE 'portal\_%';
