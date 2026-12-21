-- =============================================================================
-- Spofy Phase 6 – Versioned Non-Destructive Security & Administration Migration
-- File: supabase/migrations/20261221_phase6_security.sql
--
-- IMPORTANT:
-- 1. First create your personal Admin account in Supabase Auth (Email + Password).
-- 2. Run this migration in Supabase SQL Editor.
-- 3. Assign your user UUID as 'admin' in public.user_roles (see STEP 5 below).
-- 4. Listeners continue reading published tracks without requiring login.
-- =============================================================================

-- STEP 1: Server-managed Roles Table (Never trust client-editable user_metadata)
CREATE TABLE IF NOT EXISTS public.user_roles (
  user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('listener', 'admin')) DEFAULT 'listener',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.user_roles ENABLE ROW LEVEL SECURITY;

-- Users can only read their own role; nobody except service_role/SQL admin can assign roles
DROP POLICY IF EXISTS "Users can read own role" ON public.user_roles;
CREATE POLICY "Users can read own role"
  ON public.user_roles FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

-- Helper function to check admin role securely in RLS policies
CREATE OR REPLACE FUNCTION public.is_spofy_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.user_roles
    WHERE user_id = auth.uid() AND role = 'admin'
  );
$$;

-- STEP 2: Official Playlists, Logical Trash & Administrative Activity Logs
CREATE TABLE IF NOT EXISTS public.official_playlists (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT DEFAULT '',
  artwork_url TEXT DEFAULT '',
  track_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  is_published BOOLEAN NOT NULL DEFAULT true,
  sort_order INTEGER NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.admin_activity_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id UUID REFERENCES auth.users(id),
  action_type TEXT NOT NULL,
  service TEXT NOT NULL DEFAULT 'spofy',
  status TEXT NOT NULL DEFAULT 'ok',
  summary TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.official_playlists ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_activity_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Anyone can read published official playlists" ON public.official_playlists;
CREATE POLICY "Anyone can read published official playlists"
  ON public.official_playlists FOR SELECT
  USING (is_published = true OR public.is_spofy_admin());

DROP POLICY IF EXISTS "Only admins manage official playlists" ON public.official_playlists;
CREATE POLICY "Only admins manage official playlists"
  ON public.official_playlists FOR ALL
  TO authenticated
  USING (public.is_spofy_admin())
  WITH CHECK (public.is_spofy_admin());

DROP POLICY IF EXISTS "Only admins access activity logs" ON public.admin_activity_logs;
CREATE POLICY "Only admins access activity logs"
  ON public.admin_activity_logs FOR ALL
  TO authenticated
  USING (public.is_spofy_admin())
  WITH CHECK (public.is_spofy_admin());

-- STEP 3: Harden public.tracks RLS (Listeners READ only; Admins WRITE)
ALTER TABLE public.tracks ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public read tracks" ON public.tracks;
DROP POLICY IF EXISTS "Public insert tracks" ON public.tracks;
DROP POLICY IF EXISTS "Public update tracks" ON public.tracks;
DROP POLICY IF EXISTS "Public delete tracks" ON public.tracks;
DROP POLICY IF EXISTS "Allow all for anon" ON public.tracks;

CREATE POLICY "Listeners can read published tracks"
  ON public.tracks FOR SELECT
  USING (true);

CREATE POLICY "Only admins can insert tracks"
  ON public.tracks FOR INSERT
  TO authenticated
  WITH CHECK (public.is_spofy_admin());

CREATE POLICY "Only admins can update tracks"
  ON public.tracks FOR UPDATE
  TO authenticated
  USING (public.is_spofy_admin())
  WITH CHECK (public.is_spofy_admin());

CREATE POLICY "Only admins can delete tracks"
  ON public.tracks FOR DELETE
  TO authenticated
  USING (public.is_spofy_admin());

-- STEP 4: Harden Storage Bucket 'audios' (Public READ; Admin-only WRITE/DELETE)
DROP POLICY IF EXISTS "Public read audios" ON storage.objects;
DROP POLICY IF EXISTS "Admin write audios" ON storage.objects;
DROP POLICY IF EXISTS "Admin delete audios" ON storage.objects;

CREATE POLICY "Public read audios"
  ON storage.objects FOR SELECT
  USING (bucket_id = 'audios');

CREATE POLICY "Admin write audios"
  ON storage.objects FOR INSERT
  TO authenticated
  WITH CHECK (bucket_id = 'audios' AND public.is_spofy_admin());

CREATE POLICY "Admin delete audios"
  ON storage.objects FOR DELETE
  TO authenticated
  USING (bucket_id = 'audios' AND public.is_spofy_admin());

-- STEP 5 (RUN MANUALLY AFTER CREATING YOUR SUPABASE AUTH ADMIN USER):
-- INSERT INTO public.user_roles (user_id, role)
-- VALUES ('<REPLACE-WITH-YOUR-AUTH-USER-UUID>', 'admin')
-- ON CONFLICT (user_id) DO UPDATE SET role = 'admin';

-- =============================================================================
-- ROLLBACK PROCEDURE (if you ever need to revert RLS temporarily):
-- DROP POLICY IF EXISTS "Only admins can insert tracks" ON public.tracks;
-- DROP POLICY IF EXISTS "Only admins can update tracks" ON public.tracks;
-- DROP POLICY IF EXISTS "Only admins can delete tracks" ON public.tracks;
-- =============================================================================
