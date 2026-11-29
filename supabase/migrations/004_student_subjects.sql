-- StudyTrack AI: Per-student subject enrollment
-- Migration 004: students only see / are scored on the subjects they actually take.
-- Safe to run more than once.

CREATE TABLE IF NOT EXISTS public.student_subjects (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  subject_id UUID NOT NULL REFERENCES public.subjects(id) ON DELETE CASCADE,
  is_active BOOLEAN NOT NULL DEFAULT true,
  enrolled_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (student_id, subject_id)
);

CREATE INDEX IF NOT EXISTS idx_student_subjects_student
  ON public.student_subjects(student_id, is_active);

DROP TRIGGER IF EXISTS trg_student_subjects_updated_at ON public.student_subjects;
CREATE TRIGGER trg_student_subjects_updated_at
  BEFORE UPDATE ON public.student_subjects
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.student_subjects ENABLE ROW LEVEL SECURITY;

-- Students can READ their own enrollment only. They cannot insert, update or delete.
DROP POLICY IF EXISTS student_subjects_select_own_or_admin ON public.student_subjects;
CREATE POLICY student_subjects_select_own_or_admin ON public.student_subjects
  FOR SELECT USING (student_id = auth.uid() OR public.is_admin());

-- Admins have full access (service_role bypasses RLS).
DROP POLICY IF EXISTS student_subjects_admin_write ON public.student_subjects;
CREATE POLICY student_subjects_admin_write ON public.student_subjects
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

-- Extra subjects commonly chosen as second languages.
-- (The syllabus importer also creates a subject automatically if its name is new.)
INSERT INTO public.subjects (name, code, color_token) VALUES
  ('Hindi', 'HIN', 'orange'),
  ('Urdu', 'URD', 'lime'),
  ('Telugu', 'TEL', 'fuchsia')
ON CONFLICT (code) DO NOTHING;

-- Check:
-- SELECT * FROM public.student_subjects;
