import React from 'react';
import {
  Home,
  PlusCircle,
  Trophy,
  BookOpen,
  User,
  Moon,
  Sun,
  ShieldCheck,
  Users,
  FileSpreadsheet,
  Sliders,
  AlertTriangle,
  Cpu,
  LogOut,
} from 'lucide-react';
import { useTheme } from '../lib/theme';
import { useAuth } from '../features/auth/AuthContext';

export type StudentTab = 'home' | 'submit' | 'leaderboard' | 'progress' | 'profile';
export type AdminTab = 'overview' | 'students' | 'syllabus' | 'benchmarks' | 'reviews' | 'ai' | 'audit';

export function StudentLayout({
  activeTab,
  onTabChange,
  children,
}: {
  activeTab: StudentTab;
  onTabChange: (tab: StudentTab) => void;
  children: React.ReactNode;
}) {
  const { resolvedTheme, toggle } = useTheme();
  const { profile } = useAuth();

  const navItems: { id: StudentTab; label: string; icon: React.ReactNode }[] = [
    { id: 'home', label: 'Home', icon: <Home className="h-5 w-5" /> },
    { id: 'submit', label: 'Submit', icon: <PlusCircle className="h-5 w-5" /> },
    { id: 'leaderboard', label: 'Ranks', icon: <Trophy className="h-5 w-5" /> },
    { id: 'progress', label: 'Progress', icon: <BookOpen className="h-5 w-5" /> },
    { id: 'profile', label: 'Profile', icon: <User className="h-5 w-5" /> },
  ];

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 pb-24">
      <header className="sticky top-0 z-30 border-b border-slate-200/80 dark:border-slate-800/80 bg-white/85 dark:bg-slate-950/85 backdrop-blur-md">
        <div className="mx-auto flex max-w-2xl items-center justify-between px-4 py-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-600 to-sky-500 text-white font-bold text-sm shadow-sm">
              ST
            </div>
            <div>
              <h1 className="text-sm font-bold tracking-tight text-slate-900 dark:text-white">StudyTrack AI</h1>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {profile?.class_level ? `Class ${profile.class_level} • ${profile.curriculum.toUpperCase()}` : 'Student Portal'}
              </p>
            </div>
          </div>
          <button
            onClick={toggle}
            aria-label="Toggle theme"
            className="rounded-xl border border-slate-200 dark:border-slate-800 p-2 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            {resolvedTheme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-2xl px-4 py-4">{children}</main>

      <nav className="fixed inset-x-0 bottom-0 z-40 border-t border-slate-200/80 dark:border-slate-800/80 bg-white/95 dark:bg-slate-950/95 backdrop-blur-lg safe-bottom">
        <div className="mx-auto grid max-w-2xl grid-cols-5">
          {navItems.map((item) => {
            const active = activeTab === item.id;
            const isSubmit = item.id === 'submit';
            return (
              <button
                key={item.id}
                onClick={() => onTabChange(item.id)}
                className={`flex flex-col items-center justify-center gap-1 py-2 text-[11px] font-medium transition-colors ${
                  active
                    ? 'text-indigo-600 dark:text-indigo-400'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                <span
                  className={
                    isSubmit
                      ? `rounded-2xl px-3 py-1 transition-all ${
                          active
                            ? 'bg-indigo-600 text-white shadow-md shadow-indigo-500/25'
                            : 'bg-indigo-50 text-indigo-600 dark:bg-indigo-950/80 dark:text-indigo-300'
                        }`
                      : ''
                  }
                >
                  {item.icon}
                </span>
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}

export function AdminLayout({
  activeTab,
  onTabChange,
  children,
}: {
  activeTab: AdminTab;
  onTabChange: (tab: AdminTab) => void;
  children: React.ReactNode;
}) {
  const { resolvedTheme, toggle } = useTheme();
  const { signOut, profile } = useAuth();

  const navItems: { id: AdminTab; label: string; icon: React.ReactNode }[] = [
    { id: 'overview', label: 'Overview', icon: <ShieldCheck className="h-4 w-4" /> },
    { id: 'students', label: 'Students', icon: <Users className="h-4 w-4" /> },
    { id: 'syllabus', label: 'Syllabus', icon: <FileSpreadsheet className="h-4 w-4" /> },
    { id: 'benchmarks', label: 'Targets & Time', icon: <Sliders className="h-4 w-4" /> },
    { id: 'reviews', label: 'Reviews & Appeals', icon: <AlertTriangle className="h-4 w-4" /> },
    { id: 'ai', label: 'AI Providers', icon: <Cpu className="h-4 w-4" /> },
    { id: 'audit', label: 'Audit Logs', icon: <BookOpen className="h-4 w-4" /> },
  ];

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950">
      <header className="sticky top-0 z-30 border-b border-slate-200 dark:border-slate-800 bg-white/90 dark:bg-slate-950/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-slate-900 dark:bg-indigo-600 text-white font-bold text-sm">
              ST
            </div>
            <div>
              <h1 className="text-sm font-bold text-slate-900 dark:text-white">StudyTrack Admin</h1>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">{profile?.full_name}</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={toggle}
              aria-label="Toggle theme"
              className="rounded-xl border border-slate-200 dark:border-slate-800 p-2 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              {resolvedTheme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
            <button
              onClick={signOut}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-800 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <LogOut className="h-3.5 w-3.5" /> Sign out
            </button>
          </div>
        </div>
        <div className="mx-auto flex max-w-6xl gap-1 overflow-x-auto px-4 pb-2 no-scrollbar">
          {navItems.map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => onTabChange(item.id)}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium transition-colors ${
                  active
                    ? 'bg-indigo-600 text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                {item.icon}
                {item.label}
              </button>
            );
          })}
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-5">{children}</main>
    </div>
  );
}
