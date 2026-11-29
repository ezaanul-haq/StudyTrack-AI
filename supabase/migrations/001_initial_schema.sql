-- StudyTrack AI: Initial PostgreSQL Schema
-- Migration 001: Core tables, constraints, and indexes

CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- Enums
CREATE TYPE public.user_role AS ENUM ('admin', 'student');
CREATE TYPE public.curriculum_type AS ENUM ('ncert', 'jee', 'neet', 'school', 'other');
CREATE TYPE public.difficulty_level AS ENUM ('easy', 'medium', 'difficult');
CREATE TYPE public.solution_status AS ENUM ('fully_solved', 'partially_solved', 'unsolved');
CREATE TYPE public.processing_status AS ENUM ('pending', 'processing', 'queued', 'completed', 'needs_review', 'failed');
CREATE TYPE public.verification_status AS ENUM ('pending', 'verified', 'flagged', 'rejected');
CREATE TYPE public.dedup_status AS ENUM ('unique', 'exact_duplicate', 'near_duplicate', 'upgraded_completion', 'needs_review');
CREATE TYPE public.appeal_status AS ENUM ('pending', 'approved', 'rejected');
CREATE TYPE public.period_type AS ENUM ('daily', 'weekly', 'monthly', 'all_time');
CREATE TYPE public.lecture_completion_status AS ENUM ('completed', 'in_progress', 'unclear');

-- 1. Profiles
CREATE TABLE public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email TEXT NOT NULL UNIQUE,
  full_name TEXT NOT NULL CHECK (char_length(trim(full_name)) >= 2),
  role public.user_role NOT NULL DEFAULT 'student',
  is_active BOOLEAN NOT NULL DEFAULT false,
  class_level SMALLINT CHECK (class_level BETWEEN 6 AND 12),
  curriculum public.curriculum_type NOT NULL DEFAULT 'ncert',
  secondary_school_tracking BOOLEAN NOT NULL DEFAULT false,
  must_change_password BOOLEAN NOT NULL DEFAULT true,
  theme_preference TEXT NOT NULL DEFAULT 'system' CHECK (theme_preference IN ('light', 'dark', 'system')),
  consent_acknowledged_at TIMESTAMPTZ,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_profiles_role_active ON public.profiles(role, is_active);
CREATE INDEX idx_profiles_class_curriculum ON public.profiles(class_level, curriculum);

-- 2. Subjects
CREATE TABLE public.subjects (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL UNIQUE,
  code TEXT NOT NULL UNIQUE,
  color_token TEXT NOT NULL DEFAULT 'indigo',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 3. Syllabi
CREATE TABLE public.syllabi (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  class_level SMALLINT NOT NULL CHECK (class_level BETWEEN 6 AND 12),
  curriculum public.curriculum_type NOT NULL,
  subject_id UUID NOT NULL REFERENCES public.subjects(id) ON DELETE RESTRICT,
  name TEXT NOT NULL,
  board_or_exam TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  is_active BOOLEAN NOT NULL DEFAULT true,
  uploaded_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (class_level, curriculum, subject_id, version)
);

CREATE INDEX idx_syllabi_lookup ON public.syllabi(class_level, curriculum, is_active);

-- 4. Syllabus Chapters
CREATE TABLE public.syllabus_chapters (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  syllabus_id UUID NOT NULL REFERENCES public.syllabi(id) ON DELETE CASCADE,
  chapter_number INTEGER NOT NULL CHECK (chapter_number >= 1),
  title TEXT NOT NULL,
  order_index INTEGER NOT NULL DEFAULT 0,
  min_unique_questions INTEGER NOT NULL DEFAULT 15 CHECK (min_unique_questions >= 1),
  min_solved_ratio NUMERIC(4,2) NOT NULL DEFAULT 0.70 CHECK (min_solved_ratio > 0 AND min_solved_ratio <= 1.00),
  require_difficult_question BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (syllabus_id, chapter_number),
  UNIQUE (syllabus_id, title)
);

CREATE INDEX idx_chapters_syllabus_order ON public.syllabus_chapters(syllabus_id, order_index);

-- 5. Syllabus Topics
CREATE TABLE public.syllabus_topics (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  chapter_id UUID NOT NULL REFERENCES public.syllabus_chapters(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  subtopics JSONB NOT NULL DEFAULT '[]'::jsonb,
  order_index INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (chapter_id, title)
);

CREATE INDEX idx_topics_chapter ON public.syllabus_topics(chapter_id, order_index);

-- 6. Student Targets (Admin-configured and locked per competition period)
CREATE TABLE public.student_targets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  period_type public.period_type NOT NULL CHECK (period_type IN ('weekly', 'monthly')),
  period_start DATE NOT NULL,
  period_end DATE NOT NULL,
  target_study_minutes INTEGER NOT NULL DEFAULT 600 CHECK (target_study_minutes > 0),
  target_questions INTEGER NOT NULL DEFAULT 100 CHECK (target_questions > 0),
  target_difficult_questions INTEGER NOT NULL DEFAULT 15 CHECK (target_difficult_questions >= 0),
  target_lectures INTEGER NOT NULL DEFAULT 6 CHECK (target_lectures >= 0),
  is_locked BOOLEAN NOT NULL DEFAULT true,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (period_end >= period_start),
  UNIQUE (student_id, period_type, period_start)
);

CREATE INDEX idx_targets_student_period ON public.student_targets(student_id, period_type, period_start DESC);

-- 7. Time Benchmarks (Backend-controlled study-time estimation)
CREATE TABLE public.time_benchmarks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  class_level SMALLINT NOT NULL CHECK (class_level BETWEEN 6 AND 12),
  subject_id UUID REFERENCES public.subjects(id) ON DELETE CASCADE,
  difficulty public.difficulty_level NOT NULL,
  base_minutes NUMERIC(6,2) NOT NULL CHECK (base_minutes > 0 AND base_minutes <= 120),
  partial_multiplier NUMERIC(4,2) NOT NULL DEFAULT 0.50 CHECK (partial_multiplier >= 0 AND partial_multiplier <= 1),
  unsolved_multiplier NUMERIC(4,2) NOT NULL DEFAULT 0.15 CHECK (unsolved_multiplier >= 0 AND unsolved_multiplier <= 1),
  updated_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX idx_time_benchmarks_unique
  ON public.time_benchmarks (class_level, COALESCE(subject_id, '00000000-0000-0000-0000-000000000000'::uuid), difficulty);

-- 8. Submissions
CREATE TABLE public.submissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  submission_date DATE NOT NULL DEFAULT CURRENT_DATE,
  submission_type TEXT NOT NULL CHECK (submission_type IN ('questions_pdf', 'lecture_screenshot', 'mixed')),
  processing_status public.processing_status NOT NULL DEFAULT 'pending',
  verification_status public.verification_status NOT NULL DEFAULT 'pending',
  estimated_question_minutes NUMERIC(8,2) NOT NULL DEFAULT 0 CHECK (estimated_question_minutes >= 0),
  lecture_minutes NUMERIC(8,2) NOT NULL DEFAULT 0 CHECK (lecture_minutes >= 0),
  unique_questions_credited INTEGER NOT NULL DEFAULT 0 CHECK (unique_questions_credited >= 0),
  duplicate_questions_found INTEGER NOT NULL DEFAULT 0 CHECK (duplicate_questions_found >= 0),
  ai_provider_used TEXT,
  ai_raw_summary JSONB,
  calculation_breakdown JSONB,
  retry_count INTEGER NOT NULL DEFAULT 0,
  error_message TEXT,
  reviewed_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_submissions_student_date ON public.submissions(student_id, submission_date DESC, created_at DESC);
CREATE INDEX idx_submissions_status ON public.submissions(processing_status, verification_status);

-- 9. Submission Files
CREATE TABLE public.submission_files (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  submission_id UUID NOT NULL REFERENCES public.submissions(id) ON DELETE CASCADE,
  student_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  file_kind TEXT NOT NULL CHECK (file_kind IN ('pdf', 'image')),
  storage_path TEXT NOT NULL,
  original_filename TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  file_size_bytes BIGINT NOT NULL CHECK (file_size_bytes > 0 AND file_size_bytes <= 15728640),
  sha256_hash TEXT NOT NULL,
  is_exact_file_duplicate BOOLEAN NOT NULL DEFAULT false,
  ocr_text TEXT,
  ocr_confidence NUMERIC(4,3),
  page_count INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_submission_files_sha ON public.submission_files(student_id, sha256_hash);
CREATE INDEX idx_submission_files_sub ON public.submission_files(submission_id);

-- 10. Permanent Student Questions (Never expires)
CREATE TABLE public.student_questions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  first_submission_id UUID NOT NULL REFERENCES public.submissions(id) ON DELETE CASCADE,
  latest_submission_id UUID NOT NULL REFERENCES public.submissions(id) ON DELETE CASCADE,
  first_submitted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  canonical_text TEXT NOT NULL,
  raw_question_text TEXT NOT NULL,
  normalized_fingerprint TEXT NOT NULL,
  math_signature TEXT,
  token_shingles TEXT[] NOT NULL DEFAULT '{}',
  subject_id UUID REFERENCES public.subjects(id) ON DELETE SET NULL,
  syllabus_chapter_id UUID REFERENCES public.syllabus_chapters(id) ON DELETE SET NULL,
  syllabus_topic_id UUID REFERENCES public.syllabus_topics(id) ON DELETE SET NULL,
  is_unclassified BOOLEAN NOT NULL DEFAULT false,
  difficulty public.difficulty_level NOT NULL DEFAULT 'medium',
  best_solution_status public.solution_status NOT NULL,
  times_submitted INTEGER NOT NULL DEFAULT 1 CHECK (times_submitted >= 1),
  total_credited_minutes NUMERIC(8,2) NOT NULL DEFAULT 0 CHECK (total_credited_minutes >= 0),
  is_verified BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_sq_student_fingerprint ON public.student_questions(student_id, normalized_fingerprint);
CREATE INDEX idx_sq_student_math ON public.student_questions(student_id, math_signature) WHERE math_signature IS NOT NULL;
CREATE INDEX idx_sq_student_chapter ON public.student_questions(student_id, syllabus_chapter_id);
CREATE INDEX idx_sq_trgm ON public.student_questions USING gin (canonical_text gin_trgm_ops);

-- 11. Extracted Questions (Per-submission audit & breakdown)
CREATE TABLE public.extracted_questions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  submission_id UUID NOT NULL REFERENCES public.submissions(id) ON DELETE CASCADE,
  submission_file_id UUID REFERENCES public.submission_files(id) ON DELETE SET NULL,
  student_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  question_number TEXT,
  question_text TEXT NOT NULL,
  math_expressions JSONB NOT NULL DEFAULT '[]'::jsonb,
  subject_id UUID REFERENCES public.subjects(id) ON DELETE SET NULL,
  syllabus_chapter_id UUID REFERENCES public.syllabus_chapters(id) ON DELETE SET NULL,
  syllabus_topic_id UUID REFERENCES public.syllabus_topics(id) ON DELETE SET NULL,
  is_unclassified BOOLEAN NOT NULL DEFAULT false,
  difficulty public.difficulty_level NOT NULL DEFAULT 'medium',
  solution_status public.solution_status NOT NULL,
  confidence NUMERIC(4,3) NOT NULL CHECK (confidence >= 0 AND confidence <= 1),
  handwriting_unclear BOOLEAN NOT NULL DEFAULT false,
  dedup_status public.dedup_status NOT NULL DEFAULT 'unique',
  similarity_score NUMERIC(4,3),
  matched_student_question_id UUID REFERENCES public.student_questions(id) ON DELETE SET NULL,
  credited_minutes NUMERIC(8,2) NOT NULL DEFAULT 0 CHECK (credited_minutes >= 0),
  ai_metadata JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_eq_submission ON public.extracted_questions(submission_id);
CREATE INDEX idx_eq_student_dedup ON public.extracted_questions(student_id, dedup_status);

-- 12. Question Fingerprints
CREATE TABLE public.question_fingerprints (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  student_question_id UUID NOT NULL REFERENCES public.student_questions(id) ON DELETE CASCADE,
  fingerprint_type TEXT NOT NULL CHECK (fingerprint_type IN ('sha256_text', 'math_canonical', 'simhash')),
  fingerprint_value TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (student_id, student_question_id, fingerprint_type, fingerprint_value)
);

CREATE INDEX idx_qf_lookup ON public.question_fingerprints(student_id, fingerprint_type, fingerprint_value);

-- 13. Lecture Records
CREATE TABLE public.lecture_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  submission_id UUID NOT NULL REFERENCES public.submissions(id) ON DELETE CASCADE,
  submission_file_id UUID REFERENCES public.submission_files(id) ON DELETE SET NULL,
  student_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  image_sha256 TEXT NOT NULL,
  lecture_title TEXT NOT NULL,
  normalized_title TEXT NOT NULL,
  subject_id UUID REFERENCES public.subjects(id) ON DELETE SET NULL,
  platform_name TEXT,
  duration_minutes INTEGER CHECK (duration_minutes IS NULL OR (duration_minutes >= 0 AND duration_minutes <= 600)),
  completion_status public.lecture_completion_status NOT NULL DEFAULT 'unclear',
  is_duplicate BOOLEAN NOT NULL DEFAULT false,
  confidence NUMERIC(4,3) NOT NULL DEFAULT 0.500,
  verification_status public.verification_status NOT NULL DEFAULT 'pending',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_lectures_student_sha ON public.lecture_records(student_id, image_sha256);
CREATE INDEX idx_lectures_student_title ON public.lecture_records(student_id, normalized_title);

-- 14. Student Chapter Progress
CREATE TABLE public.student_chapter_progress (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  chapter_id UUID NOT NULL REFERENCES public.syllabus_chapters(id) ON DELETE CASCADE,
  unique_questions_count INTEGER NOT NULL DEFAULT 0,
  fully_solved_count INTEGER NOT NULL DEFAULT 0,
  difficult_solved_count INTEGER NOT NULL DEFAULT 0,
  completion_percentage NUMERIC(5,2) NOT NULL DEFAULT 0 CHECK (completion_percentage >= 0 AND completion_percentage <= 100),
  is_completed BOOLEAN NOT NULL DEFAULT false,
  completed_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (student_id, chapter_id)
);

-- 15. Daily & Weekly Statistics
CREATE TABLE public.daily_statistics (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  stat_date DATE NOT NULL,
  estimated_question_minutes NUMERIC(8,2) NOT NULL DEFAULT 0,
  lecture_minutes NUMERIC(8,2) NOT NULL DEFAULT 0,
  total_learning_minutes NUMERIC(8,2) NOT NULL DEFAULT 0,
  unique_questions INTEGER NOT NULL DEFAULT 0,
  difficult_questions INTEGER NOT NULL DEFAULT 0,
  lectures_completed INTEGER NOT NULL DEFAULT 0,
  duplicate_attempts INTEGER NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (student_id, stat_date)
);

CREATE TABLE public.weekly_statistics (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  week_start DATE NOT NULL,
  estimated_question_minutes NUMERIC(8,2) NOT NULL DEFAULT 0,
  lecture_minutes NUMERIC(8,2) NOT NULL DEFAULT 0,
  total_learning_minutes NUMERIC(8,2) NOT NULL DEFAULT 0,
  unique_questions INTEGER NOT NULL DEFAULT 0,
  difficult_questions INTEGER NOT NULL DEFAULT 0,
  lectures_completed INTEGER NOT NULL DEFAULT 0,
  active_days INTEGER NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (student_id, week_start)
);

-- 16. Leaderboard Scores
CREATE TABLE public.leaderboard_scores (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  period_type public.period_type NOT NULL,
  period_key TEXT NOT NULL,
  estimated_study_minutes NUMERIC(10,2) NOT NULL DEFAULT 0,
  lecture_minutes NUMERIC(10,2) NOT NULL DEFAULT 0,
  unique_questions_solved INTEGER NOT NULL DEFAULT 0,
  difficult_questions_solved INTEGER NOT NULL DEFAULT 0,
  lectures_completed INTEGER NOT NULL DEFAULT 0,
  study_hour_target_pct NUMERIC(6,2) NOT NULL DEFAULT 0,
  question_target_pct NUMERIC(6,2) NOT NULL DEFAULT 0,
  syllabus_progress_pct NUMERIC(6,2) NOT NULL DEFAULT 0,
  overall_absolute_score NUMERIC(8,2) NOT NULL DEFAULT 0,
  overall_relative_score NUMERIC(8,2) NOT NULL DEFAULT 0,
  computed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (student_id, period_type, period_key)
);

CREATE INDEX idx_leaderboard_period ON public.leaderboard_scores(period_type, period_key);

-- 17. Appeals
CREATE TABLE public.appeals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  submission_id UUID NOT NULL REFERENCES public.submissions(id) ON DELETE CASCADE,
  extracted_question_id UUID REFERENCES public.extracted_questions(id) ON DELETE SET NULL,
  student_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  reason TEXT NOT NULL CHECK (char_length(trim(reason)) >= 10),
  status public.appeal_status NOT NULL DEFAULT 'pending',
  admin_notes TEXT,
  reviewed_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_appeals_status ON public.appeals(status, created_at DESC);

-- 18. System Settings, AI Provider Config, Usage & Cache
CREATE TABLE public.system_settings (
  key TEXT PRIMARY KEY,
  value JSONB NOT NULL,
  updated_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE public.ai_provider_configs (
  id TEXT PRIMARY KEY,
  provider_name TEXT NOT NULL CHECK (provider_name IN ('gemini', 'openai', 'custom')),
  display_name TEXT NOT NULL,
  model_name TEXT NOT NULL,
  priority_order INTEGER NOT NULL DEFAULT 1,
  is_enabled BOOLEAN NOT NULL DEFAULT false,
  is_paid BOOLEAN NOT NULL DEFAULT false,
  daily_request_limit INTEGER NOT NULL DEFAULT 250,
  daily_token_limit INTEGER NOT NULL DEFAULT 500000,
  env_key_name TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE public.ai_provider_usage (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_id TEXT NOT NULL REFERENCES public.ai_provider_configs(id) ON DELETE CASCADE,
  usage_date DATE NOT NULL DEFAULT CURRENT_DATE,
  request_count INTEGER NOT NULL DEFAULT 0,
  success_count INTEGER NOT NULL DEFAULT 0,
  rate_limited_count INTEGER NOT NULL DEFAULT 0,
  error_count INTEGER NOT NULL DEFAULT 0,
  tokens_estimated INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  last_called_at TIMESTAMPTZ,
  UNIQUE (provider_id, usage_date)
);

CREATE TABLE public.ai_response_cache (
  cache_key TEXT PRIMARY KEY,
  provider_id TEXT NOT NULL,
  response_json JSONB NOT NULL,
  hit_count INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (now() + INTERVAL '30 days')
);

-- 19. Audit Logs
CREATE TABLE public.audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  action_type TEXT NOT NULL,
  target_table TEXT NOT NULL,
  target_id TEXT,
  before_state JSONB,
  after_state JSONB,
  reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_audit_logs_created ON public.audit_logs(created_at DESC);

-- Generic updated_at trigger
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_profiles_updated_at BEFORE UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER trg_syllabi_updated_at BEFORE UPDATE ON public.syllabi FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER trg_targets_updated_at BEFORE UPDATE ON public.student_targets FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER trg_submissions_updated_at BEFORE UPDATE ON public.submissions FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER trg_sq_updated_at BEFORE UPDATE ON public.student_questions FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER trg_eq_updated_at BEFORE UPDATE ON public.extracted_questions FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
