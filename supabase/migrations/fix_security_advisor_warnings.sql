-- Fix Supabase Security Advisor warnings (Dec 2026).
--
-- What this changes, and why it is safe for the site:
--
-- 1. find_meeting_subscribers returns subscriber email addresses. It was
--    callable by anyone through /rest/v1/rpc. Only the send-alerts edge
--    function calls it, with the service role key.
REVOKE EXECUTE ON FUNCTION public.find_meeting_subscribers(bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.find_meeting_subscribers(bigint) TO service_role;

-- 2. build_meeting_digest only returns public meeting data, but nothing in the
--    browser needs it: /api/digest uses the admin client and send-alerts uses
--    the service role key.
REVOKE EXECUTE ON FUNCTION public.build_meeting_digest(bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.build_meeting_digest(bigint) TO service_role;

-- 3. rls_auto_enable is the event trigger function behind "ensure_rls".
--    Event triggers fire without an EXECUTE check, so nobody needs to call it
--    over the API.
REVOKE EXECUTE ON FUNCTION public.rls_auto_enable() FROM PUBLIC, anon, authenticated;

-- 4. update_user_location already only updates the caller's own row
--    (auth.uid() = target_user_id). Running it as the caller instead of the
--    owner keeps that, and the "Users can update own profile" RLS policy on
--    user_profiles enforces the same rule. Settings and onboarding call it
--    with the signed-in user's session, so they keep working.
ALTER FUNCTION public.update_user_location(uuid, double precision, double precision) SECURITY INVOKER;

-- 5. Pin search_path on the two flagged functions that can take it safely.
--    hybrid_search_bylaw_chunks needs the vector type and operators, which
--    live in public.
ALTER FUNCTION public.hybrid_search_bylaw_chunks(text, halfvec, integer, double precision, double precision, double precision)
  SET search_path = public;
ALTER FUNCTION public.update_updated_at_column()
  SET search_path = public;

-- Deliberately left alone:
-- * text_search(document_sections) and text_search(transcript_segments):
--   these are computed columns used by full-text search. A function with a
--   SET clause can't be inlined, which can stop Postgres using the search
--   indexes. They are SECURITY INVOKER and only call pg_catalog functions,
--   so the warning carries no real risk.
-- * spatial_ref_sys and st_estimatedextent: owned by supabase_admin (PostGIS),
--   so the postgres role can't change their grants or RLS.
-- * postgis, vector, pg_trgm in public: moving postgis means dropping and
--   recreating it, which drops every geography column.
