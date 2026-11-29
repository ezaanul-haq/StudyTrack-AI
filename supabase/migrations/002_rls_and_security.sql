-- StudyTrack AI: Row Level Security (RLS), Privacy, and Storage Policies
-- Migration 002: Enforce zero client-side score/target tampering and strict student isolation

-- Helper role checks (SECURITY DEFINER avoids infinite recursion on profiles RLS)
CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid() AND role = 'admin' AND is_active = true
  );
$$;

CREATE OR REPLACE FUNCTION public.is_active_user()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid() AND is_active = true
  );
$$;

-- Prevent students from escalating role, activating self, or modifying academic profile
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
     OR NEW.email IS DISTINCT FROM OLD.email THEN
    RAISE EXCEPTION 'Unauthorized modification of protected profile fields';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_prevent_profile_tampering
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_profile_tampering();

-- Enable RLS across all tables
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subjects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.syllabi ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.syllabus_chapters ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.syllabus_topics ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.student_targets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.time_benchmarks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.submissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.submission_files ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.extracted_questions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.student_questions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.question_fingerprints ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lecture_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.student_chapter_progress ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.daily_statistics ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.weekly_statistics ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.leaderboard_scores ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.appeals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.system_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_provider_configs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_provider_usage ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_response_cache ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

-- Profiles policies
CREATE POLICY profiles_select_own_or_admin ON public.profiles
  FOR SELECT USING (id = auth.uid() OR public.is_admin());

CREATE POLICY profiles_update_own_safe ON public.profiles
  FOR UPDATE USING (id = auth.uid() AND is_active = true)
  WITH CHECK (id = auth.uid());

CREATE POLICY profiles_admin_all ON public.profiles
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

-- Reference syllabus & benchmark tables: active users read, admins write
CREATE POLICY subjects_select_active ON public.subjects
  FOR SELECT USING (public.is_active_user());
CREATE POLICY subjects_admin_write ON public.subjects
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

CREATE POLICY syllabi_select_active ON public.syllabi
  FOR SELECT USING (public.is_active_user());
CREATE POLICY syllabi_admin_write ON public.syllabi
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

CREATE POLICY chapters_select_active ON public.syllabus_chapters
  FOR SELECT USING (public.is_active_user());
CREATE POLICY chapters_admin_write ON public.syllabus_chapters
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

CREATE POLICY topics_select_active ON public.syllabus_topics
  FOR SELECT USING (public.is_active_user());
CREATE POLICY topics_admin_write ON public.syllabus_topics
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

CREATE POLICY benchmarks_select_active ON public.time_benchmarks
  FOR SELECT USING (public.is_active_user());
CREATE POLICY benchmarks_admin_write ON public.time_benchmarks
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

-- Student targets: own read, admin write
CREATE POLICY targets_select_own_or_admin ON public.student_targets
  FOR SELECT USING (student_id = auth.uid() OR public.is_admin());
CREATE POLICY targets_admin_write ON public.student_targets
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

-- Submissions & Files: students can read own and insert pending ONLY; never update scores
CREATE POLICY submissions_select_own_or_admin ON public.submissions
  FOR SELECT USING (student_id = auth.uid() OR public.is_admin());

CREATE POLICY submissions_insert_own_pending ON public.submissions
  FOR INSERT WITH CHECK (
    student_id = auth.uid()
    AND public.is_active_user()
    AND processing_status = 'pending'
    AND verification_status = 'pending'
    AND estimated_question_minutes = 0
    AND lecture_minutes = 0
    AND unique_questions_credited = 0
    AND duplicate_questions_found = 0
  );

CREATE POLICY submissions_admin_all ON public.submissions
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

CREATE POLICY files_select_own_or_admin ON public.submission_files
  FOR SELECT USING (student_id = auth.uid() OR public.is_admin());

CREATE POLICY files_insert_own ON public.submission_files
  FOR INSERT WITH CHECK (
    student_id = auth.uid()
    AND public.is_active_user()
    AND is_exact_file_duplicate = false
  );

CREATE POLICY files_admin_all ON public.submission_files
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

-- Backend-computed student records: student SELECT own ONLY, admin/service writes ONLY
CREATE POLICY eq_select_own_or_admin ON public.extracted_questions
  FOR SELECT USING (student_id = auth.uid() OR public.is_admin());
CREATE POLICY eq_admin_write ON public.extracted_questions
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

CREATE POLICY sq_select_own_or_admin ON public.student_questions
  FOR SELECT USING (student_id = auth.uid() OR public.is_admin());
CREATE POLICY sq_admin_write ON public.student_questions
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

CREATE POLICY qf_select_own_or_admin ON public.question_fingerprints
  FOR SELECT USING (student_id = auth.uid() OR public.is_admin());
CREATE POLICY qf_admin_write ON public.question_fingerprints
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

CREATE POLICY lectures_select_own_or_admin ON public.lecture_records
  FOR SELECT USING (student_id = auth.uid() OR public.is_admin());
CREATE POLICY lectures_admin_write ON public.lecture_records
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

CREATE POLICY chapter_prog_select_own_or_admin ON public.student_chapter_progress
  FOR SELECT USING (student_id = auth.uid() OR public.is_admin());
CREATE POLICY chapter_prog_admin_write ON public.student_chapter_progress
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

CREATE POLICY daily_stats_select_own_or_admin ON public.daily_statistics
  FOR SELECT USING (student_id = auth.uid() OR public.is_admin());
CREATE POLICY daily_stats_admin_write ON public.daily_statistics
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

CREATE POLICY weekly_stats_select_own_or_admin ON public.weekly_statistics
  FOR SELECT USING (student_id = auth.uid() OR public.is_admin());
CREATE POLICY weekly_stats_admin_write ON public.weekly_statistics
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

CREATE POLICY leaderboard_select_active ON public.leaderboard_scores
  FOR SELECT USING (public.is_active_user());
CREATE POLICY leaderboard_admin_write ON public.leaderboard_scores
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

-- Appeals: students read own & insert pending on own submissions; admins review
CREATE POLICY appeals_select_own_or_admin ON public.appeals
  FOR SELECT USING (student_id = auth.uid() OR public.is_admin());

CREATE POLICY appeals_insert_own ON public.appeals
  FOR INSERT WITH CHECK (
    student_id = auth.uid()
    AND public.is_active_user()
    AND status = 'pending'
    AND reviewed_by IS NULL
    AND EXISTS (
      SELECT 1 FROM public.submissions s
      WHERE s.id = submission_id AND s.student_id = auth.uid()
    )
  );

CREATE POLICY appeals_admin_all ON public.appeals
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

-- Admin-only operational tables
CREATE POLICY settings_select_active ON public.system_settings
  FOR SELECT USING (
    public.is_admin()
    OR (public.is_active_user() AND key IN ('leaderboard_weights', 'daily_submission_limit'))
  );
CREATE POLICY settings_admin_write ON public.system_settings
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

CREATE POLICY ai_cfg_admin ON public.ai_provider_configs
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());
CREATE POLICY ai_usage_admin ON public.ai_provider_usage
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());
CREATE POLICY ai_cache_admin ON public.ai_response_cache
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());
CREATE POLICY audit_logs_admin ON public.audit_logs
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

-- Private Storage Bucket for Study Evidence
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'study-evidence',
  'study-evidence',
  false,
  15728640,
  ARRAY['application/pdf', 'image/jpeg', 'image/png', 'image/webp']
)
ON CONFLICT (id) DO UPDATE SET
  public = false,
  file_size_limit = 15728640,
  allowed_mime_types = ARRAY['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];

-- Storage RLS: folder layout is "<student_uuid>/<submission_uuid>/<filename>"
CREATE POLICY storage_student_insert_own ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'study-evidence'
    AND public.is_active_user()
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

CREATE POLICY storage_student_select_own_or_admin ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'study-evidence'
    AND (
      (storage.foldername(name))[1] = auth.uid()::text
      OR public.is_admin()
    )
  );

CREATE POLICY storage_admin_delete ON storage.objects
  FOR DELETE TO authenticated
  USING (bucket_id = 'study-evidence' AND public.is_admin());
