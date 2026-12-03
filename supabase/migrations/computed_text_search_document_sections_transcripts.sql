-- Replace stored tsvector columns with computed fields + expression GIN indexes
-- to fit the Supabase free tier (~110 MB saved). `row.text_search` and PostgREST
-- `.textSearch("text_search", ...)` keep working via the same-named function.
-- Ranking recomputes tsvectors for matched rows, so common-term document
-- searches are slower (~0.8s -> ~2.5s on Micro); accepted for cost.
DROP INDEX IF EXISTS public.idx_document_sections_search;
DROP INDEX IF EXISTS public.idx_ts_segments_fts;
ALTER TABLE public.document_sections DROP COLUMN text_search;
ALTER TABLE public.transcript_segments DROP COLUMN text_search;

CREATE OR REPLACE FUNCTION public.text_search(public.document_sections) RETURNS tsvector
LANGUAGE sql IMMUTABLE AS $$
  SELECT to_tsvector('english'::regconfig, ((COALESCE($1.section_title, ''::text) || ' '::text) || COALESCE($1.section_text, ''::text)))
$$;
CREATE OR REPLACE FUNCTION public.text_search(public.transcript_segments) RETURNS tsvector
LANGUAGE sql IMMUTABLE AS $$
  SELECT to_tsvector('english'::regconfig, COALESCE($1.text_content, ''::text))
$$;

CREATE INDEX IF NOT EXISTS idx_document_sections_search ON public.document_sections
  USING gin (to_tsvector('english'::regconfig, ((COALESCE(section_title, ''::text) || ' '::text) || COALESCE(section_text, ''::text))));
CREATE INDEX IF NOT EXISTS idx_ts_segments_fts ON public.transcript_segments
  USING gin (to_tsvector('english'::regconfig, COALESCE(text_content, ''::text)));

NOTIFY pgrst, 'reload schema';

-- Then reclaim space (outside a transaction):
-- VACUUM FULL public.document_sections;
-- VACUUM FULL public.transcript_segments;
