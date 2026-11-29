import React, { useEffect, useState } from 'react';
import { Lock, User, Eye, EyeOff, ShieldAlert, KeyRound, CheckCircle2 } from 'lucide-react';
import { useAuth } from './AuthContext';
import { supabase } from '../../lib/supabase';
import { Card } from '../../components/ui';
import { normalizeUsername, validateUsername } from '../../lib/username';
import type { CurriculumType } from '../../types/database';

type RegistrationMode = 'closed' | 'approval' | 'open';

export function LoginView() {
  const { signIn, configured } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<'signin' | 'register'>('signin');
  const [regMode, setRegMode] = useState<RegistrationMode>('closed');
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!configured) return;
    supabase.rpc('get_registration_mode').then(({ data, error: rpcErr }) => {
      if (!rpcErr && (data === 'approval' || data === 'open')) setRegMode(data);
    });
  }, [configured]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim() || !password) return;
    setSubmitting(true);
    setError(null);
    const res = await signIn(email, password);
    if (res.error) setError(res.error);
    setSubmitting(false);
  };

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-gradient-to-b from-slate-50 via-indigo-50/30 to-slate-100 dark:from-slate-950 dark:via-indigo-950/20 dark:to-slate-950 px-4 py-8">
      <div className="w-full max-w-sm space-y-5">
        <div className="text-center space-y-2">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-indigo-600 to-sky-500 text-white text-xl font-extrabold shadow-lg shadow-indigo-500/25">
            ST
          </div>
          <h1 className="text-2xl font-extrabold tracking-tight text-slate-900 dark:text-white">StudyTrack AI</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Verified study tracking, syllabus mastery & fair leaderboards
          </p>
        </div>

        {!configured && (
          <Card className="border-amber-300 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 p-4">
            <div className="flex items-start gap-2.5 text-xs text-amber-800 dark:text-amber-300">
              <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold">Supabase environment not configured</p>
                <p className="mt-1 opacity-90">
                  Copy <code className="font-mono">.env.example</code> to <code className="font-mono">.env</code> and set{' '}
                  <code className="font-mono">VITE_SUPABASE_URL</code> and <code className="font-mono">VITE_SUPABASE_ANON_KEY</code>.
                </p>
              </div>
            </div>
          </Card>
        )}

        {notice && (
          <div className="rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 px-3 py-2.5 text-xs text-emerald-800 dark:text-emerald-300">
            {notice}
          </div>
        )}

        {view === 'register' ? (
          <RegisterCard
            mode={regMode}
            onBack={() => setView('signin')}
            onRegistered={async (username, password, active) => {
              setView('signin');
              if (active) {
                const res = await signIn(username, password);
                if (res.error) setError(res.error);
              } else {
                setNotice('Registration received. An administrator must approve your account before you can sign in.');
              }
            }}
          />
        ) : (
        <Card className="p-6">
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                Username or Email
              </label>
              <div className="relative">
                <User className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  required
                  autoComplete="username"
                  autoCapitalize="none"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="your.username"
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 py-2.5 pl-9 pr-3 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                />
              </div>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                Password
              </label>
              <div className="relative">
                <Lock className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  type={showPass ? 'text' : 'password'}
                  required
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 py-2.5 pl-9 pr-10 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                />
                <button
                  type="button"
                  onClick={() => setShowPass(!showPass)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                  aria-label="Toggle password visibility"
                >
                  {showPass ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            {error && (
              <div className="rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting || !configured}
              className="w-full rounded-xl bg-indigo-600 py-2.5 text-sm font-semibold text-white shadow-sm shadow-indigo-500/25 hover:bg-indigo-700 disabled:opacity-50 transition-colors"
            >
              {submitting ? 'Signing in...' : 'Sign In'}
            </button>
          </form>

          {regMode === 'closed' ? (
            <p className="mt-4 text-center text-[11px] text-slate-500 dark:text-slate-400">
              Accounts are invitation-only and provisioned by your StudyTrack Administrator.
            </p>
          ) : (
            <p className="mt-4 text-center text-[11px] text-slate-500 dark:text-slate-400">
              New student?{' '}
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setNotice(null);
                  setView('register');
                }}
                className="font-semibold text-indigo-600 dark:text-indigo-400 hover:underline"
              >
                Create an account
              </button>
              {regMode === 'approval' ? ' (an administrator will approve it)' : ''}
            </p>
          )}
        </Card>
        )}
      </div>
    </div>
  );
}

const inputCls =
  'w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2.5 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20';

function RegisterCard({
  mode,
  onBack,
  onRegistered,
}: {
  mode: RegistrationMode;
  onBack: () => void;
  onRegistered: (username: string, password: string, active: boolean) => void | Promise<void>;
}) {
  const [username, setUsername] = useState('');
  const [fullName, setFullName] = useState('');
  const [classLevel, setClassLevel] = useState(11);
  const [curriculum, setCurriculum] = useState<CurriculumType>('school');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [consent, setConsent] = useState(false);
  const [website, setWebsite] = useState(''); // honeypot, must stay empty
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleClass = (cls: number) => {
    setClassLevel(cls);
    setCurriculum(cls <= 10 ? 'ncert' : curriculum === 'ncert' ? 'school' : curriculum);
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const uname = normalizeUsername(username);
    const uErr = validateUsername(uname);
    if (uErr) return setError(uErr);
    if (fullName.trim().length < 2) return setError('Please enter your full name.');
    if (password.length < 8) return setError('Password must be at least 8 characters.');
    if (password !== confirm) return setError('Passwords do not match.');
    if (!consent) return setError('Please accept the privacy and study-verification notice.');

    setSubmitting(true);
    setError(null);
    const { data, error: fnErr } = await supabase.functions.invoke('register-student', {
      body: {
        username: uname,
        full_name: fullName.trim(),
        password,
        class_level: classLevel,
        curriculum,
        consent,
        website,
      },
    });
    setSubmitting(false);

    if (fnErr || data?.error) {
      // supabase-js hides the JSON body of non-2xx responses inside the error context.
      let message: string | undefined = data?.error;
      if (!message && fnErr && 'context' in fnErr) {
        try {
          const body = await (fnErr as { context: Response }).context.json();
          message = body?.error;
        } catch {
          /* ignore */
        }
      }
      setError(message || fnErr?.message || 'Registration failed. Please try again.');
      return;
    }
    await onRegistered(uname, password, data?.status === 'active');
  };

  return (
    <Card className="p-6">
      <form onSubmit={submit} className="space-y-3.5">
        <div>
          <h2 className="text-base font-bold text-slate-900 dark:text-white">Create your account</h2>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            {mode === 'approval'
              ? 'An administrator will review your request before you can sign in.'
              : 'Your account will be active immediately.'}
          </p>
        </div>

        <div>
          <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">Username</label>
          <input
            required
            autoCapitalize="none"
            autoComplete="username"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder="e.g. ali.khan"
            className={inputCls}
          />
          <p className="mt-1 text-[10px] text-slate-500">3-20 characters: lowercase letters, numbers, dot, underscore. You cannot change it later.</p>
        </div>

        <div>
          <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">Full Name</label>
          <input required value={fullName} onChange={(e) => setFullName(e.target.value)} className={inputCls} />
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">Class</label>
            <select value={classLevel} onChange={(e) => handleClass(Number(e.target.value))} className={inputCls}>
              {[6, 7, 8, 9, 10, 11, 12].map((c) => (
                <option key={c} value={c}>Class {c}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">Curriculum</label>
            {classLevel <= 10 ? (
              <input disabled value="NCERT" className={`${inputCls} bg-slate-100 dark:bg-slate-800 text-slate-500`} />
            ) : (
              <select value={curriculum} onChange={(e) => setCurriculum(e.target.value as CurriculumType)} className={inputCls}>
                <option value="school">School Examinations</option>
                <option value="jee">JEE</option>
                <option value="neet">NEET</option>
                <option value="other">Other</option>
              </select>
            )}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">Password</label>
            <input
              type="password"
              required
              minLength={8}
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className={inputCls}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">Confirm</label>
            <input
              type="password"
              required
              autoComplete="new-password"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              className={inputCls}
            />
          </div>
        </div>

        {/* Honeypot: hidden from people, tempting for bots */}
        <input
          tabIndex={-1}
          autoComplete="off"
          aria-hidden="true"
          value={website}
          onChange={(e) => setWebsite(e.target.value)}
          className="absolute -left-[9999px] h-0 w-0 opacity-0"
          name="website"
        />

        <label className="flex items-start gap-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 p-3 text-[11px] text-slate-600 dark:text-slate-300">
          <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="mt-0.5 rounded border-slate-300 text-indigo-600" />
          <span>
            I understand my uploaded study PDFs and lecture screenshots are private, reviewed by the Administrator, and analyzed solely to verify study progress.
          </span>
        </label>

        <p className="text-[10px] text-slate-500">
          There is no email recovery. If you forget your password, ask your administrator to reset it.
        </p>

        {error && (
          <div className="rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
            {error}
          </div>
        )}

        <button
          type="submit"
          disabled={submitting}
          className="w-full rounded-xl bg-indigo-600 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
        >
          {submitting ? 'Creating account...' : 'Create Account'}
        </button>
        <button type="button" onClick={onBack} className="w-full text-center text-xs text-slate-500 hover:text-slate-700">
          Back to sign in
        </button>
      </form>
    </Card>
  );
}

export function ForcePasswordChangeView() {
  const { profile, refreshProfile, signOut } = useAuth();
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [consentChecked, setConsentChecked] = useState(Boolean(profile?.consent_acknowledged_at));
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPassword.length < 8) {
      setError('Password must be at least 8 characters long.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    if (!consentChecked) {
      setError('Please acknowledge the privacy & study-verification policy to continue.');
      return;
    }

    setLoading(true);
    setError(null);

    const { error: pwErr } = await supabase.auth.updateUser({ password: newPassword });
    if (pwErr) {
      setError(pwErr.message);
      setLoading(false);
      return;
    }

    const { error: profErr } = await supabase
      .from('profiles')
      .update({
        must_change_password: false,
        consent_acknowledged_at: new Date().toISOString(),
      })
      .eq('id', profile!.id);

    if (profErr) {
      setError(profErr.message);
      setLoading(false);
      return;
    }

    await refreshProfile();
    setLoading(false);
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 dark:bg-slate-950 px-4">
      <Card className="w-full max-w-sm p-6 space-y-4">
        <div className="flex items-center gap-2.5">
          <div className="rounded-xl bg-indigo-50 dark:bg-indigo-950 p-2.5 text-indigo-600 dark:text-indigo-400">
            <KeyRound className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-white">Set Your Personal Password</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">Required on first sign-in</p>
          </div>
        </div>

        <form onSubmit={handleUpdate} className="space-y-3.5">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">New Password</label>
            <input
              type="password"
              required
              minLength={8}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-sm"
              placeholder="Minimum 8 characters"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">Confirm Password</label>
            <input
              type="password"
              required
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-sm"
            />
          </div>
          <label className="flex items-start gap-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 p-3 text-xs text-slate-600 dark:text-slate-300">
            <input
              type="checkbox"
              checked={consentChecked}
              onChange={(e) => setConsentChecked(e.target.checked)}
              className="mt-0.5 rounded border-slate-300 text-indigo-600"
            />
            <span>
              I understand my uploaded study PDFs and lecture screenshots are private, reviewed by the group Administrator, and analyzed solely to verify study progress.
            </span>
          </label>
          {error && <p className="text-xs text-rose-600 dark:text-rose-400">{error}</p>}
          <button
            type="submit"
            disabled={loading}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
          >
            <CheckCircle2 className="h-4 w-4" />
            {loading ? 'Updating...' : 'Save & Continue'}
          </button>
        </form>

        <button onClick={signOut} className="w-full text-center text-xs text-slate-500 hover:text-slate-700">
          Sign out
        </button>
      </Card>
    </div>
  );
}

export function InactiveAccountView() {
  const { signOut, profile } = useAuth();
  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 dark:bg-slate-950 px-4">
      <Card className="w-full max-w-sm p-6 text-center space-y-3">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-100 dark:bg-amber-950 text-amber-600">
          <ShieldAlert className="h-6 w-6" />
        </div>
        <h2 className="text-base font-bold">
          {profile?.approval_status === 'pending'
            ? 'Awaiting Approval'
            : profile?.approval_status === 'rejected'
              ? 'Registration Not Approved'
              : 'Account Deactivated'}
        </h2>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          {!profile
            ? 'No active profile was found for this login.'
            : profile.approval_status === 'pending'
              ? `Your account (${profile.username ?? profile.email}) is waiting for an administrator to approve it. Please check back later.`
              : profile.approval_status === 'rejected'
                ? 'Your registration was not approved. Please contact your administrator.'
                : `Your account (${profile.username ?? profile.email}) is currently inactive. Ask your Administrator to activate it.`}
        </p>
        <button
          onClick={signOut}
          className="w-full rounded-xl border border-slate-200 dark:border-slate-700 py-2 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-800"
        >
          Sign Out
        </button>
      </Card>
    </div>
  );
}
