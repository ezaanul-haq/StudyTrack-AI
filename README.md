# StudyTrack AI

A mobile-first, installable Progressive Web App (PWA) for consistent study accountability among 12–20 students (Classes 6–12) with AI-powered evidence verification, permanent multi-level duplicate detection, syllabus-mapped progress tracking, and dual-mode (Absolute & Relative) competitive leaderboards.

---

## Architecture Overview

- **Frontend / PWA**: React + Vite + TypeScript + Tailwind CSS + Lucide icons (`vite-plugin-pwa` for Android installation & offline shell). Hosted on **Cloudflare Pages** (free tier).
- **Local Pre-Processing**: Browser computes SHA-256 hashes, extracts embedded PDF text via **PDF.js**, runs local OCR via **Tesseract.js**, and compresses handwritten/scanned pages only when needed before sending to the backend.
- **Backend & Database**: **Supabase** (PostgreSQL + Row Level Security, Auth, Private Storage bucket `study-evidence`, Edge Functions in Deno/TypeScript).
- **AI Provider Layer**: Server-side abstraction in `supabase/functions/_shared/aiProviders.ts` supporting **Google Gemini** (primary + optional secondary project) and **OpenAI** (secondary), with response caching, daily quota caps, retry/backoff, automatic queueing (`processing_status = 'queued'`), and an Admin-controlled `ALLOW PAID API USAGE: OFF` guard.

---

## Key Security & Anti-Cheating Guarantees

1. **Invitation-Controlled Accounts**: Public sign-ups are disabled (`enable_signup = false`). Only Administrators create or activate accounts and assign Class/Curriculum/Targets.
2. **Strict PostgreSQL RLS**: Students can only read their own submissions, files, and question history. Client writes cannot alter scores, estimated minutes, verification status, or locked weekly targets.
3. **Private Evidence Storage**: `study-evidence` bucket is private (`public = false`). Files are accessed only via short-lived signed URLs for the owner or Administrator.
4. **4-Level Permanent Question Deduplication**:
   - **Level 1**: SHA-256 exact file hash on PDFs and screenshots.
   - **Level 2**: Normalized question text fingerprint (ignores numbering, whitespace, boilerplate prefixes).
   - **Level 3**: Canonical mathematical expression signature (distinguishes `x² + 5x + 6 = 0` from `x² + 7x + 12 = 0` even with identical wording).
   - **Level 4**: Token-shingle Jaccard similarity (`>= 0.88` near-duplicate, `0.65–0.87` flagged for review, upgraded completion credits only the delta).
5. **Verified Syllabus Only**: AI maps exclusively to chapter/topic IDs uploaded by the Administrator via JSON/CSV or marks them `unclassified`.

---

## Project Structure

```text
studytrack-ai/
├── public/icons/               # PWA SVG & PNG icons (192x192, 512x512)
├── scripts/gen-icons.mjs       # Reproducible PWA icon generator
├── src/
│   ├── components/             # Layout shells (Student bottom nav, Admin nav), UI primitives
│   ├── features/
│   │   ├── admin/              # Student accounts, Syllabus JSON/CSV importer, Benchmarks, Reviews/Appeals, AI & Audit
│   │   ├── auth/               # AuthContext, Login, First-login password change & consent
│   │   ├── leaderboard/        # Absolute & Relative modes, Daily/Weekly/Monthly/All-time filters
│   │   └── student/            # Home dashboard, Submit progress, Syllabus & Question history, Profile/Appeals
│   ├── lib/                    # supabase client, documentPreprocessor (PDF.js + Tesseract), mathNormalizer, syllabusParser, timeEstimator, leaderboardCalculator
│   └── types/                  # TypeScript database models
├── supabase/
│   ├── config.toml
│   ├── migrations/             # 001_initial_schema.sql, 002_rls_and_security.sql, 003_functions_and_seed.sql
│   └── functions/              # process-submission, admin-actions, retry-queued-submissions, _shared/
└── tests/core.test.ts          # Vitest suite for syllabus, dedup, math, timing, leaderboards, AI JSON & RLS
```

---

## Local Development Setup

1. **Install dependencies**:
   ```bash
   npm install
   ```

2. **Configure environment variables**:
   ```bash
   cp .env.example .env
   ```
   Fill in `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` from your Supabase project settings.

3. **Run unit & integrity tests**:
   ```bash
   npm test
   ```

4. **Start local dev server**:
   ```bash
   npm run dev
   ```

---

## Supabase Setup & Migrations

1. Create a free Supabase project at [supabase.com](https://supabase.com).
2. In **Authentication → Providers → Email**, disable public sign-ups (`Allow new users to sign up` = OFF).
3. Run the three SQL migrations in `supabase/migrations/` in order (`001` → `002` → `003`) via Supabase CLI or SQL Editor:
   ```bash
   supabase link --project-ref <your-project-ref>
   supabase db push
   ```
4. **Provision the first Administrator account**:
   - Create your admin user in Supabase Auth Dashboard (Users → Add User).
   - Run this SQL once in Supabase SQL Editor:
     ```sql
     UPDATE public.profiles
     SET role = 'admin', is_active = true, must_change_password = false
     WHERE email = 'your-admin-email@example.com';
     ```
5. **Configure Edge Function Secrets & Deploy Functions**:
   ```bash
   supabase secrets set GEMINI_API_KEY_PRIMARY=your-gemini-key
   # Optional secondary project / failover:
   # supabase secrets set GEMINI_API_KEY_SECONDARY=your-second-gemini-key
   # supabase secrets set OPENAI_API_KEY=your-openai-key

   supabase functions deploy process-submission
   supabase functions deploy admin-actions
   supabase functions deploy retry-queued-submissions
   ```

---

## Cloudflare Pages Deployment

1. Push the repository to GitHub (`.env` is gitignored — never commit real keys).
2. In **Cloudflare Pages → Create a project**, connect your repository:
   - **Build command**: `npm run build`
   - **Build output directory**: `dist`
3. Add environment variables in Cloudflare Pages settings:
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_ANON_KEY`
4. Deploy. Open the `*.pages.dev` URL on Android Chrome and tap **Add to Home Screen** to install the PWA.
