-- Prepare for Supabase Support moving PostGIS from public to extensions.
--
-- Why: the Security Advisor flags spatial_ref_sys (RLS disabled) and
-- st_estimatedextent (callable by anon). Both belong to PostGIS and are owned
-- by supabase_admin, so they can't be fixed from here. Supabase's fix is to
-- move PostGIS into the extensions schema, which the Data API doesn't expose:
-- https://supabase.com/kb/troubleshooting/security-advisor-flags-spatial_ref_sys-and-other-postgis-objects-in-the-public-schema
--
-- After the move, functions that pin their own search_path stop finding
-- ST_* functions unless extensions is on that path. These four are the only
-- ones (checked with the KB's query on Dec 15 2026). Adding extensions now is
-- harmless before the move: the schema already exists.
--
-- Not needed:
-- * Roles: anon, authenticated and service_role reach the database through
--   the Data API, which already searches extensions; postgres has it on its
--   role search_path. There are no other login roles.
-- * App code: nothing calls a PostGIS function directly over RPC. The pipeline
--   writes geo as EWKT text into typed columns, which keeps working.
-- * Database webhooks: none exist.

ALTER FUNCTION public.find_matters_near(double precision, double precision, integer, integer)
  SET search_path = public, extensions;

ALTER FUNCTION public.get_matters_with_geo()
  SET search_path = pg_catalog, public, extensions;

ALTER FUNCTION public.find_meeting_subscribers(bigint)
  SET search_path = public, extensions;

ALTER FUNCTION public.update_user_location(uuid, double precision, double precision)
  SET search_path = public, extensions;
