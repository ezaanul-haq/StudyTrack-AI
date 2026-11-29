import { useState } from 'react';
import { FileText, Image as ImageIcon, UploadCloud, Trash2, CheckCircle2, AlertTriangle, Loader2 } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../auth/AuthContext';
import { preprocessStudyFile } from '../../lib/documentPreprocessor';
import { Badge, Card, formatMinutes } from '../../components/ui';

interface QueuedFile {
  id: string;
  file: File;
  mode: 'questions_pdf' | 'lecture_screenshot';
}

export function SubmitProgressPage({ onDone }: { onDone: () => void }) {
  const { profile } = useAuth();
  const [files, setFiles] = useState<QueuedFile[]>([]);
  const [submissionDate, setSubmissionDate] = useState(new Date().toISOString().slice(0, 10));
  const [submitting, setSubmitting] = useState(false);
  const [stageText, setStageText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{
    processing_status: string;
    estimated_question_minutes: number;
    lecture_minutes: number;
    unique_questions_credited: number;
    duplicate_questions_found: number;
  } | null>(null);

  const addFiles = (fileList: FileList | null, mode: 'questions_pdf' | 'lecture_screenshot') => {
    if (!fileList) return;
    const next: QueuedFile[] = [];
    for (const f of Array.from(fileList)) {
      next.push({ id: `${f.name}-${f.size}-${Math.random()}`, file: f, mode });
    }
    setFiles((prev) => [...prev, ...next].slice(0, 8));
    setError(null);
  };

  const removeFile = (id: string) => setFiles((prev) => prev.filter((f) => f.id !== id));

  const handleSubmit = async () => {
    if (!profile || files.length === 0) return;
    setSubmitting(true);
    setError(null);
    setResult(null);

    try {
      const hasPdf = files.some((f) => f.mode === 'questions_pdf');
      const hasLec = files.some((f) => f.mode === 'lecture_screenshot');
      const submissionType = hasPdf && hasLec ? 'mixed' : hasPdf ? 'questions_pdf' : 'lecture_screenshot';

      // 1. Create pending submission row (RLS allows pending with 0 scores)
      setStageText('Creating submission record...');
      const { data: subRow, error: subErr } = await supabase
        .from('submissions')
        .insert({
          student_id: profile.id,
          submission_date: submissionDate,
          submission_type: submissionType,
          processing_status: 'pending',
          verification_status: 'pending',
        })
        .select('id')
        .single();

      if (subErr || !subRow) throw new Error(subErr?.message || 'Failed to create submission');

      const submissionId = subRow.id as string;
      const edgeFilesPayload = [];

      // 2. Pre-process (SHA-256 + PDF.js + Tesseract OCR), upload to private Storage, insert submission_files
      for (let i = 0; i < files.length; i++) {
        const item = files[i];
        const processed = await preprocessStudyFile(item.file, item.mode, (msg) =>
          setStageText(`[${i + 1}/${files.length}] ${msg}`)
        );

        const safeName = item.file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
        const storagePath = `${profile.id}/${submissionId}/${Date.now()}_${safeName}`;
        setStageText(`[${i + 1}/${files.length}] Uploading securely...`);

        const { error: uploadErr } = await supabase.storage
          .from('study-evidence')
          .upload(storagePath, item.file, { contentType: item.file.type || 'application/octet-stream', upsert: false });

        if (uploadErr) throw new Error(`Upload failed for ${item.file.name}: ${uploadErr.message}`);

        const { data: fileRow, error: fileDbErr } = await supabase
          .from('submission_files')
          .insert({
            submission_id: submissionId,
            student_id: profile.id,
            file_kind: processed.fileKind,
            storage_path: storagePath,
            original_filename: item.file.name,
            mime_type: item.file.type || (processed.fileKind === 'pdf' ? 'application/pdf' : 'image/jpeg'),
            file_size_bytes: item.file.size,
            sha256_hash: processed.sha256,
            ocr_text: processed.extractedText.slice(0, 50000),
            ocr_confidence: processed.ocrConfidence,
            page_count: processed.pageCount,
          })
          .select('id')
          .single();

        if (fileDbErr || !fileRow) throw new Error(fileDbErr?.message || 'Failed to register file');

        edgeFilesPayload.push({
          submission_file_id: fileRow.id,
          file_kind: processed.fileKind,
          mode: item.mode,
          sha256: processed.sha256,
          extracted_text: processed.extractedText,
          vision_pages: processed.visionPages,
        });
      }

      // 3. Invoke server-side Edge Function for AI analysis, 4-level dedup, and benchmark timing
      setStageText('Analyzing with StudyTrack AI & checking question history...');
      const { data: fnData, error: fnErr } = await supabase.functions.invoke('process-submission', {
        body: {
          submission_id: submissionId,
          files: edgeFilesPayload,
        },
      });

      if (fnErr) throw new Error(fnErr.message);
      if (fnData?.error && !fnData?.queued) throw new Error(fnData.error);

      setResult({
        processing_status: fnData?.queued ? 'queued' : fnData.processing_status,
        estimated_question_minutes: fnData?.estimated_question_minutes ?? 0,
        lecture_minutes: fnData?.lecture_minutes ?? 0,
        unique_questions_credited: fnData?.unique_questions_credited ?? 0,
        duplicate_questions_found: fnData?.duplicate_questions_found ?? 0,
      });
      setFiles([]);
      setStageText('');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setStageText('');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-lg font-extrabold text-slate-900 dark:text-white">Submit Today&apos;s Progress</h2>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Files stay private. Local OCR runs first, and AI maps your work to your verified syllabus.
        </p>
      </div>

      <Card className="p-4 space-y-4">
        <div>
          <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">Study Date</label>
          <input
            type="date"
            max={new Date().toISOString().slice(0, 10)}
            value={submissionDate}
            onChange={(e) => setSubmissionDate(e.target.value)}
            className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-sm"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed border-indigo-200 dark:border-indigo-900 bg-indigo-50/40 dark:bg-indigo-950/20 p-5 text-center hover:border-indigo-400 transition-colors">
            <FileText className="h-7 w-7 text-indigo-600 dark:text-indigo-400" />
            <span className="mt-2 text-xs font-bold text-slate-900 dark:text-white">Solved Questions PDF</span>
            <span className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">Handwritten or digital PDF (max 12MB)</span>
            <input
              type="file"
              accept="application/pdf"
              multiple
              className="hidden"
              onChange={(e) => addFiles(e.target.files, 'questions_pdf')}
            />
          </label>

          <label className="flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed border-sky-200 dark:border-sky-900 bg-sky-50/40 dark:bg-sky-950/20 p-5 text-center hover:border-sky-400 transition-colors">
            <ImageIcon className="h-7 w-7 text-sky-600 dark:text-sky-400" />
            <span className="mt-2 text-xs font-bold text-slate-900 dark:text-white">Lecture Screenshots</span>
            <span className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">Photos/screenshots of completed lectures</span>
            <input
              type="file"
              accept="image/*"
              multiple
              className="hidden"
              onChange={(e) => addFiles(e.target.files, 'lecture_screenshot')}
            />
          </label>
        </div>

        {files.length > 0 && (
          <div className="space-y-2">
            <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">Selected Files ({files.length}/8)</p>
            {files.map((item) => (
              <div
                key={item.id}
                className="flex items-center justify-between rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 px-3 py-2"
              >
                <div className="min-w-0">
                  <p className="truncate text-xs font-medium text-slate-900 dark:text-white">{item.file.name}</p>
                  <p className="text-[11px] text-slate-500">
                    {item.mode === 'questions_pdf' ? 'Solved PDF' : 'Lecture Image'} • {(item.file.size / 1024).toFixed(0)} KB
                  </p>
                </div>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => removeFile(item.id)}
                  className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            ))}
          </div>
        )}

        {stageText && (
          <div className="flex items-center gap-2 rounded-xl bg-indigo-50 dark:bg-indigo-950/50 px-3 py-2.5 text-xs text-indigo-700 dark:text-indigo-300">
            <Loader2 className="h-4 w-4 animate-spin shrink-0" />
            <span>{stageText}</span>
          </div>
        )}

        {error && (
          <div className="flex items-start gap-2 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 px-3 py-2.5 text-xs text-rose-700 dark:text-rose-300">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        <button
          type="button"
          disabled={submitting || files.length === 0}
          onClick={handleSubmit}
          className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 py-3 text-sm font-semibold text-white shadow-sm hover:bg-indigo-700 disabled:opacity-50 transition-colors"
        >
          <UploadCloud className="h-4 w-4" />
          {submitting ? 'Processing Submission...' : 'Upload & Verify Progress'}
        </button>
      </Card>

      {result && (
        <Card className="border-emerald-300 dark:border-emerald-800 bg-emerald-50/50 dark:bg-emerald-950/20 p-4 space-y-2.5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-emerald-700 dark:text-emerald-300 font-bold text-sm">
              <CheckCircle2 className="h-5 w-5" />
              {result.processing_status === 'queued' ? 'Queued for AI Retry' : 'Verification Complete'}
            </div>
            <Badge tone={result.processing_status === 'completed' ? 'emerald' : 'amber'}>
              {result.processing_status}
            </Badge>
          </div>
          <div className="grid grid-cols-2 gap-2 text-xs">
            <div className="rounded-xl bg-white dark:bg-slate-900 p-2.5">
              <p className="text-slate-500">Estimated Solving Time</p>
              <p className="text-sm font-bold">{formatMinutes(result.estimated_question_minutes)}</p>
            </div>
            <div className="rounded-xl bg-white dark:bg-slate-900 p-2.5">
              <p className="text-slate-500">Unique Questions Credited</p>
              <p className="text-sm font-bold">{result.unique_questions_credited}</p>
            </div>
            <div className="rounded-xl bg-white dark:bg-slate-900 p-2.5">
              <p className="text-slate-500">Lecture Duration Logged</p>
              <p className="text-sm font-bold">{formatMinutes(result.lecture_minutes)}</p>
            </div>
            <div className="rounded-xl bg-white dark:bg-slate-900 p-2.5">
              <p className="text-slate-500">Duplicates Filtered</p>
              <p className="text-sm font-bold text-amber-600">{result.duplicate_questions_found}</p>
            </div>
          </div>
          <button
            onClick={onDone}
            className="w-full rounded-xl bg-slate-900 dark:bg-white py-2 text-xs font-semibold text-white dark:text-slate-900"
          >
            Back to Dashboard
          </button>
        </Card>
      )}
    </div>
  );
}
