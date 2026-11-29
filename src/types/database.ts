export type UserRole = 'admin' | 'student';
export type CurriculumType = 'ncert' | 'jee' | 'neet' | 'school' | 'other';
export type DifficultyLevel = 'easy' | 'medium' | 'difficult';
export type SolutionStatus = 'fully_solved' | 'partially_solved' | 'unsolved';
export type ProcessingStatus = 'pending' | 'processing' | 'queued' | 'completed' | 'needs_review' | 'failed';
export type VerificationStatus = 'pending' | 'verified' | 'flagged' | 'rejected';
export type DedupStatus = 'unique' | 'exact_duplicate' | 'near_duplicate' | 'upgraded_completion' | 'needs_review';
export type AppealStatus = 'pending' | 'approved' | 'rejected';
export type PeriodType = 'daily' | 'weekly' | 'monthly' | 'all_time';
export type LectureCompletionStatus = 'completed' | 'in_progress' | 'unclear';

export type ApprovalStatus = 'pending' | 'approved' | 'rejected';

export interface Profile {
  id: string;
  email: string;
  username: string | null;
  approval_status: ApprovalStatus;
  full_name: string;
  role: UserRole;
  is_active: boolean;
  class_level: number | null;
  curriculum: CurriculumType;
  secondary_school_tracking: boolean;
  must_change_password: boolean;
  theme_preference: 'light' | 'dark' | 'system';
  consent_acknowledged_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface Subject {
  id: string;
  name: string;
  code: string;
  color_token: string;
}

export interface Syllabus {
  id: string;
  class_level: number;
  curriculum: CurriculumType;
  subject_id: string;
  name: string;
  board_or_exam: string;
  version: number;
  is_active: boolean;
  created_at: string;
  subjects?: Subject;
}

export interface SyllabusTopic {
  id: string;
  chapter_id: string;
  title: string;
  subtopics: string[];
  order_index: number;
}

export interface SyllabusChapter {
  id: string;
  syllabus_id: string;
  chapter_number: number;
  title: string;
  order_index: number;
  min_unique_questions: number;
  min_solved_ratio: number;
  require_difficult_question: boolean;
  syllabus_topics?: SyllabusTopic[];
}

export interface StudentTarget {
  id: string;
  student_id: string;
  period_type: 'weekly' | 'monthly';
  period_start: string;
  period_end: string;
  target_study_minutes: number;
  target_questions: number;
  target_difficult_questions: number;
  target_lectures: number;
  is_locked: boolean;
}

export interface TimeBenchmark {
  id: string;
  class_level: number;
  subject_id: string | null;
  difficulty: DifficultyLevel;
  base_minutes: number;
  partial_multiplier: number;
  unsolved_multiplier: number;
}

export interface Submission {
  id: string;
  student_id: string;
  submission_date: string;
  submission_type: 'questions_pdf' | 'lecture_screenshot' | 'mixed';
  processing_status: ProcessingStatus;
  verification_status: VerificationStatus;
  estimated_question_minutes: number;
  lecture_minutes: number;
  unique_questions_credited: number;
  duplicate_questions_found: number;
  ai_provider_used: string | null;
  ai_raw_summary: Record<string, unknown> | null;
  calculation_breakdown: Record<string, unknown> | null;
  error_message: string | null;
  created_at: string;
  profiles?: Pick<Profile, 'full_name' | 'class_level' | 'curriculum'>;
}

export interface SubmissionFile {
  id: string;
  submission_id: string;
  student_id: string;
  file_kind: 'pdf' | 'image';
  storage_path: string;
  original_filename: string;
  mime_type: string;
  file_size_bytes: number;
  sha256_hash: string;
  is_exact_file_duplicate: boolean;
  ocr_confidence: number | null;
  page_count: number | null;
  created_at: string;
}

export interface ExtractedQuestion {
  id: string;
  submission_id: string;
  student_id: string;
  question_number: string | null;
  question_text: string;
  math_expressions: string[];
  subject_id: string | null;
  syllabus_chapter_id: string | null;
  syllabus_topic_id: string | null;
  is_unclassified: boolean;
  difficulty: DifficultyLevel;
  solution_status: SolutionStatus;
  confidence: number;
  handwriting_unclear: boolean;
  dedup_status: DedupStatus;
  similarity_score: number | null;
  matched_student_question_id: string | null;
  credited_minutes: number;
  created_at: string;
}

export interface StudentQuestion {
  id: string;
  student_id: string;
  first_submission_id: string;
  latest_submission_id: string;
  first_submitted_at: string;
  canonical_text: string;
  raw_question_text: string;
  normalized_fingerprint: string;
  math_signature: string | null;
  subject_id: string | null;
  syllabus_chapter_id: string | null;
  syllabus_topic_id: string | null;
  is_unclassified: boolean;
  difficulty: DifficultyLevel;
  best_solution_status: SolutionStatus;
  times_submitted: number;
  total_credited_minutes: number;
  is_verified: boolean;
  subjects?: Subject | null;
  syllabus_chapters?: Pick<SyllabusChapter, 'chapter_number' | 'title'> | null;
}

export interface LectureRecord {
  id: string;
  submission_id: string;
  student_id: string;
  lecture_title: string;
  subject_id: string | null;
  platform_name: string | null;
  duration_minutes: number | null;
  completion_status: LectureCompletionStatus;
  is_duplicate: boolean;
  confidence: number;
  verification_status: VerificationStatus;
  created_at: string;
}

export interface StudentChapterProgress {
  id: string;
  student_id: string;
  chapter_id: string;
  unique_questions_count: number;
  fully_solved_count: number;
  difficult_solved_count: number;
  completion_percentage: number;
  is_completed: boolean;
  completed_at: string | null;
}

export interface DailyStatistic {
  id: string;
  student_id: string;
  stat_date: string;
  estimated_question_minutes: number;
  lecture_minutes: number;
  total_learning_minutes: number;
  unique_questions: number;
  difficult_questions: number;
  lectures_completed: number;
  duplicate_attempts: number;
}

export interface LeaderboardEntry {
  student_id: string;
  full_name: string;
  class_level: number | null;
  curriculum: CurriculumType;
  estimated_study_minutes: number;
  lecture_minutes: number;
  unique_questions_solved: number;
  difficult_questions_solved: number;
  lectures_completed: number;
  study_hour_target_pct: number;
  question_target_pct: number;
  syllabus_progress_pct: number;
  overall_absolute_score: number;
  overall_relative_score: number;
  target_study_minutes: number | null;
  target_questions: number | null;
  computed_at: string | null;
}

export interface Appeal {
  id: string;
  submission_id: string;
  extracted_question_id: string | null;
  student_id: string;
  reason: string;
  status: AppealStatus;
  admin_notes: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  created_at: string;
  profiles?: Pick<Profile, 'full_name' | 'class_level'>;
  submissions?: Pick<Submission, 'submission_date' | 'estimated_question_minutes' | 'unique_questions_credited' | 'ai_raw_summary'>;
}

export interface AiProviderConfig {
  id: string;
  provider_name: 'gemini' | 'openai' | 'custom';
  display_name: string;
  model_name: string;
  priority_order: number;
  is_enabled: boolean;
  is_paid: boolean;
  daily_request_limit: number;
  daily_token_limit: number;
  env_key_name: string;
}

export interface AiProviderUsage {
  id: string;
  provider_id: string;
  usage_date: string;
  request_count: number;
  success_count: number;
  rate_limited_count: number;
  error_count: number;
  tokens_estimated: number;
  last_error: string | null;
  last_called_at: string | null;
}

export interface AuditLog {
  id: string;
  actor_id: string | null;
  action_type: string;
  target_table: string;
  target_id: string | null;
  before_state: Record<string, unknown> | null;
  after_state: Record<string, unknown> | null;
  reason: string | null;
  created_at: string;
}

export interface StudentSubject {
  id: string;
  student_id: string;
  subject_id: string;
  is_active: boolean;
  enrolled_at: string;
  subjects?: Subject | null;
}
