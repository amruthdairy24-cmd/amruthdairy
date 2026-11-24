-- 20261124_enable_rls_newsletter_subscribers.sql
-- Enable Row Level Security (RLS) on public.newsletter_subscribers
-- Resolves Supabase Security Advisor linter warning:
-- "Table public.newsletter_subscribers is public, but RLS has not been enabled"

-- 1. Enable RLS on the table
ALTER TABLE public.newsletter_subscribers ENABLE ROW LEVEL SECURITY;

-- 2. Revoke dangerous blanket permissions from anon and authenticated roles
REVOKE ALL ON public.newsletter_subscribers FROM anon, authenticated;

-- 3. Grant table access to service_role (used by server-side Next.js adminClient)
GRANT ALL ON public.newsletter_subscribers TO service_role;

-- 4. (Optional) Allow authenticated admins to select directly if querying via userClient
DROP POLICY IF EXISTS "Admins can view newsletter subscribers" ON public.newsletter_subscribers;
CREATE POLICY "Admins can view newsletter subscribers"
  ON public.newsletter_subscribers
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.profiles
      WHERE profiles.id = auth.uid()
      AND profiles.role = 'admin'
    )
  );
