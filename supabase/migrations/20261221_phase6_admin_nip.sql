-- =============================================================================
-- Spofy Phase 6 – Server-Backed Username + 4-Digit NIP Admin Authentication
-- File: supabase/migrations/20261221_phase6_admin_nip.sql
--
-- Security guarantees:
-- - Zero plaintext NIPs (PBKDF2-SHA256 salted hashes only, computed on server)
-- - Zero default NIP and zero public self-registration
-- - Strict RLS: anon/authenticated clients CANNOT read or write these tables;
--   all access goes exclusively through the `admin-auth` Supabase Edge Function
--   running with service_role privileges.
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.spofy_admins (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  username TEXT NOT NULL,
  username_lower TEXT NOT NULL UNIQUE,
  nip_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('owner', 'editor')) DEFAULT 'editor',
  permissions JSONB NOT NULL DEFAULT '{"upload":true,"sync":true,"manage_catalog":true,"backups":true,"diagnostics":true}'::jsonb,
  is_active BOOLEAN NOT NULL DEFAULT true,
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  lock_level INTEGER NOT NULL DEFAULT 0,
  locked_until TIMESTAMPTZ NULL,
  last_login_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.spofy_admin_sessions (
  token_hash TEXT PRIMARY KEY,
  admin_id UUID NOT NULL REFERENCES public.spofy_admins(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_spofy_admin_sessions_admin ON public.spofy_admin_sessions(admin_id);
CREATE INDEX IF NOT EXISTS idx_spofy_admin_sessions_exp ON public.spofy_admin_sessions(expires_at);

-- Lock down both tables completely from client/anon access (Edge Function service_role only)
ALTER TABLE public.spofy_admins ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.spofy_admin_sessions ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.spofy_admins FROM anon, authenticated;
REVOKE ALL ON public.spofy_admin_sessions FROM anon, authenticated;
