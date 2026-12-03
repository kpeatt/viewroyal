-- Drop indexes with zero scans since stats reset (2026-02-12), to fit the
-- Supabase free tier (500 MB). hybrid_search_document_sections orders by a
-- window function, so it never used the HNSW index on document_sections.
-- idx_transcripts_text duplicates idx_ts_segments_fts.
DROP INDEX IF EXISTS public.idx_document_sections_embedding;
DROP INDEX IF EXISTS public.idx_transcripts_text;
DROP INDEX IF EXISTS public.idx_bylaw_chunks_embedding;
DROP INDEX IF EXISTS public.idx_meetings_embedding;
