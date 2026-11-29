-- StudyTrack AI: RPC Functions, Auth Trigger, and Initial Seed Data
-- Migration 003: Safe leaderboard RPC, dashboard helper RPC, and baseline benchmarks

-- Trigger to ensure any auth.users created directly outside admin flow starts inactive & student
CREATE OR REPLACE FUNCTION public.handle_new_auth_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.profiles (id, email, full_name, role, is_active, must_change_password)
  VALUES (
    NEW.id,
    NEW.email,
    COALESCE(NEW.raw_user_meta_data->>'full_name', split_part(NEW.email, '@', 1)),
    'student',
    false,
    true
  )
  ON CONFLICT (id) DO NOTHING;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_new_auth_user();

-- Safe leaderboard RPC: exposes only student display name, class, curriculum, and verified metrics
CREATE OR REPLACE FUNCTION public.get_leaderboard(
  p_period_type public.period_type,
  p_period_key TEXT
)
RETURNS TABLE (
  student_id UUID,
  full_name TEXT,
  class_level SMALLINT,
  curriculum public.curriculum_type,
  estimated_study_minutes NUMERIC,
  lecture_minutes NUMERIC,
  unique_questions_solved INTEGER,
  difficult_questions_solved INTEGER,
  lectures_completed INTEGER,
  study_hour_target_pct NUMERIC,
  question_target_pct NUMERIC,
  syllabus_progress_pct NUMERIC,
  overall_absolute_score NUMERIC,
  overall_relative_score NUMERIC,
  target_study_minutes INTEGER,
  target_questions INTEGER,
  computed_at TIMESTAMPTZ
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    p.id AS student_id,
    p.full_name,
    p.class_level,
    p.curriculum,
    COALESCE(ls.estimated_study_minutes, 0) AS estimated_study_minutes,
    COALESCE(ls.lecture_minutes, 0) AS lecture_minutes,
    COALESCE(ls.unique_questions_solved, 0) AS unique_questions_solved,
    COALESCE(ls.difficult_questions_solved, 0) AS difficult_questions_solved,
    COALESCE(ls.lectures_completed, 0) AS lectures_completed,
    COALESCE(ls.study_hour_target_pct, 0) AS study_hour_target_pct,
    COALESCE(ls.question_target_pct, 0) AS question_target_pct,
    COALESCE(ls.syllabus_progress_pct, 0) AS syllabus_progress_pct,
    COALESCE(ls.overall_absolute_score, 0) AS overall_absolute_score,
    COALESCE(ls.overall_relative_score, 0) AS overall_relative_score,
    st.target_study_minutes,
    st.target_questions,
    ls.computed_at
  FROM public.profiles p
  LEFT JOIN public.leaderboard_scores ls
    ON ls.student_id = p.id
    AND ls.period_type = p_period_type
    AND ls.period_key = p_period_key
  LEFT JOIN LATERAL (
    SELECT t.target_study_minutes, t.target_questions
    FROM public.student_targets t
    WHERE t.student_id = p.id
    ORDER BY t.period_start DESC
    LIMIT 1
  ) st ON true
  WHERE p.role = 'student'
    AND p.is_active = true
    AND public.is_active_user()
  ORDER BY COALESCE(ls.overall_absolute_score, 0) DESC, p.full_name ASC;
$$;

-- Compute consecutive study streak for a student based on verified daily_statistics
CREATE OR REPLACE FUNCTION public.get_student_streak(p_student_id UUID)
RETURNS INTEGER
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_streak INTEGER := 0;
  v_check_date DATE := CURRENT_DATE;
  v_has_activity BOOLEAN;
BEGIN
  IF p_student_id <> auth.uid() AND NOT public.is_admin() THEN
    RAISE EXCEPTION 'Forbidden';
  END IF;

  -- If nothing today yet, allow streak to continue from yesterday
  SELECT EXISTS (
    SELECT 1 FROM public.daily_statistics
    WHERE student_id = p_student_id
      AND stat_date = CURRENT_DATE
      AND (unique_questions > 0 OR lectures_completed > 0)
  ) INTO v_has_activity;

  IF NOT v_has_activity THEN
    v_check_date := CURRENT_DATE - 1;
  END IF;

  LOOP
    SELECT EXISTS (
      SELECT 1 FROM public.daily_statistics
      WHERE student_id = p_student_id
        AND stat_date = v_check_date
        AND (unique_questions > 0 OR lectures_completed > 0)
    ) INTO v_has_activity;

    EXIT WHEN NOT v_has_activity;
    v_streak := v_streak + 1;
    v_check_date := v_check_date - 1;
  END LOOP;

  RETURN v_streak;
END;
$$;

-- Seed Baseline Subjects
INSERT INTO public.subjects (name, code, color_token) VALUES
  ('Mathematics', 'MATH', 'indigo'),
  ('Physics', 'PHYS', 'sky'),
  ('Chemistry', 'CHEM', 'emerald'),
  ('Biology', 'BIO', 'teal'),
  ('Science', 'SCI', 'cyan'),
  ('Social Science', 'SST', 'amber'),
  ('English', 'ENG', 'violet'),
  ('Computer Science', 'CS', 'rose')
ON CONFLICT (code) DO NOTHING;

-- Seed Provisional Time Benchmarks (Classes 6-12, subject-agnostic defaults: Easy 3m, Medium 7m, Difficult 15m)
INSERT INTO public.time_benchmarks (class_level, subject_id, difficulty, base_minutes, partial_multiplier, unsolved_multiplier)
SELECT cls, NULL, diff::public.difficulty_level, mins, 0.50, 0.15
FROM generate_series(6, 12) AS cls
CROSS JOIN (
  VALUES ('easy', 3.0), ('medium', 7.0), ('difficult', 15.0)
) AS d(diff, mins)
ON CONFLICT DO NOTHING;

-- Seed System Settings
INSERT INTO public.system_settings (key, value) VALUES
  ('allow_paid_api_usage', '{"enabled": false}'::jsonb),
  ('leaderboard_weights', '{"absolute": {"hours": 0.40, "questions": 0.35, "difficult": 0.25}, "relative": {"study_hours": 0.40, "questions": 0.35, "syllabus": 0.25}, "relative_cap_pct": 150}'::jsonb),
  ('daily_submission_limit', '{"max_submissions_per_day": 20, "max_files_per_submission": 8}'::jsonb)
ON CONFLICT (key) DO NOTHING;

-- Seed AI Provider Configurations (API keys stay exclusively in Edge Function Secrets)
INSERT INTO public.ai_provider_configs (id, provider_name, display_name, model_name, priority_order, is_enabled, is_paid, daily_request_limit, daily_token_limit, env_key_name) VALUES
  ('gemini_primary', 'gemini', 'Google Gemini (Primary Project)', 'gemini-2.5-flash', 1, true, false, 250, 500000, 'GEMINI_API_KEY_PRIMARY'),
  ('gemini_secondary', 'gemini', 'Google Gemini (Secondary Project)', 'gemini-2.5-flash', 2, false, false, 250, 500000, 'GEMINI_API_KEY_SECONDARY'),
  ('openai_secondary', 'openai', 'OpenAI (Secondary Failover)', 'gpt-4o-mini', 3, false, true, 100, 200000, 'OPENAI_API_KEY')
ON CONFLICT (id) DO NOTHING;
