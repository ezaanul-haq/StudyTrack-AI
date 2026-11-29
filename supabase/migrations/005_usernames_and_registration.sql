-- StudyTrack AI: usernames + self-registration (with optional admin approval)
-- Migration 005. Safe to run more than once.

-- 1. New profile columns -----------------------------------------------------
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS username TEXT;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS approval_status TEXT NOT NULL DEFAULT 'approved';

ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_approval_status_check;
ALTER TABLE public.profiles ADD CONSTRAINT profiles_approval_status_check
  CHECK (approval_status IN ('pending', 'approved', 'rejected'));

ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_username_format;
ALTER TABLE public.profiles ADD CONSTRAINT profiles_username_format
  CHECK (username IS NULL OR username ~ '^[a-z0-9_.]{3,20}$');

CREATE UNIQUE INDEX IF NOT EXISTS idx_profiles_username ON public.profiles (username) WHERE username IS NOT NULL;

-- 2. Students may never change username / approval status themselves ----------
CREATE OR REPLACE FUNCTION public.prevent_profile_tampering()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  -- Allow service_role or active admins
  IF auth.role() = 'service_role' OR public.is_admin() THEN
    RETURN NEW;
  END IF;

  IF NEW.role IS DISTINCT FROM OLD.role
     OR NEW.is_active IS DISTINCT FROM OLD.is_active
     OR NEW.class_level IS DISTINCT FROM OLD.class_level
     OR NEW.curriculum IS DISTINCT FROM OLD.curriculum
     OR NEW.secondary_school_tracking IS DISTINCT FROM OLD.secondary_school_tracking
     OR NEW.email IS DISTINCT FROM OLD.email
     OR NEW.username IS DISTINCT FROM OLD.username
     OR NEW.approval_status IS DISTINCT FROM OLD.approval_status THEN
    RAISE EXCEPTION 'Unauthorized modification of protected profile fields';
  END IF;

  RETURN NEW;
END;
$$;

-- 3. Anything created through the auth trigger starts inactive AND pending ------
--    (the server-side functions set the final state explicitly).
CREATE OR REPLACE FUNCTION public.handle_new_auth_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  meta_username TEXT := lower(NEW.raw_user_meta_data->>'username');
BEGIN
  IF meta_username IS NOT NULL AND meta_username !~ '^[a-z0-9_.]{3,20}$' THEN
    meta_username := NULL;
  END IF;

  INSERT INTO public.profiles (id, email, username, full_name, role, is_active, must_change_password, approval_status)
  VALUES (
    NEW.id,
    NEW.email,
    meta_username,
    COALESCE(NEW.raw_user_meta_data->>'full_name', split_part(NEW.email, '@', 1)),
    'student',
    false,
    true,
    'pending'
  )
  ON CONFLICT (id) DO NOTHING;
  RETURN NEW;
END;
$$;

-- 4. Registration mode setting: 'closed' | 'approval' | 'open' (default closed) ---
INSERT INTO public.system_settings (key, value) VALUES ('registration_mode', '"closed"'::jsonb)
ON CONFLICT (key) DO NOTHING;

-- The login page needs to know the mode before anyone is signed in.
CREATE OR REPLACE FUNCTION public.get_registration_mode()
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE((SELECT value #>> '{}' FROM public.system_settings WHERE key = 'registration_mode'), 'closed');
$$;

REVOKE ALL ON FUNCTION public.get_registration_mode() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_registration_mode() TO anon, authenticated;

-- 5. Username -> login email lookup (student emails are internal placeholders) ---
CREATE OR REPLACE FUNCTION public.resolve_login_identifier(p_identifier TEXT)
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT CASE
    WHEN position('@' in p_identifier) > 0 THEN trim(p_identifier)
    ELSE (SELECT email FROM public.profiles WHERE username = lower(trim(p_identifier)) LIMIT 1)
  END;
$$;

REVOKE ALL ON FUNCTION public.resolve_login_identifier(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.resolve_login_identifier(TEXT) TO anon, authenticated;

-- 6. Simple abuse protection for registration (only the service role can touch it) ---
CREATE TABLE IF NOT EXISTS public.registration_attempts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ip_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_registration_attempts_ip ON public.registration_attempts (ip_hash, created_at);
ALTER TABLE public.registration_attempts ENABLE ROW LEVEL SECURITY;  -- no policies on purpose

-- Check:
-- SELECT public.get_registration_mode();
-- SELECT column_name FROM information_schema.columns WHERE table_name = 'profiles' AND column_name IN ('username','approval_status');
