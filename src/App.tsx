import { useState } from 'react';
import { AuthProvider, useAuth } from './features/auth/AuthContext';
import { ForcePasswordChangeView, InactiveAccountView, LoginView } from './features/auth/LoginView';
import { ThemeProvider } from './lib/theme';
import { AdminLayout, StudentLayout, type AdminTab, type StudentTab } from './components/Layout';
import { HomeDashboard } from './features/student/HomeDashboard';
import { SubmitProgressPage } from './features/student/SubmitProgressPage';
import { ProgressAndHistoryPage } from './features/student/ProgressAndHistoryPage';
import { ProfileAndAppealsPage } from './features/student/ProfileAndAppealsPage';
import { LeaderboardPage } from './features/leaderboard/LeaderboardPage';
import { AdminOverviewPanel } from './features/admin/AdminOverviewPanel';
import { AdminStudentsPanel } from './features/admin/AdminStudentsPanel';
import { AdminSyllabusPanel } from './features/admin/AdminSyllabusPanel';
import { AdminBenchmarksAndTargetsPanel } from './features/admin/AdminBenchmarksAndTargetsPanel';
import { AdminReviewsAndAppealsPanel } from './features/admin/AdminReviewsAndAppealsPanel';
import { AdminAiPanel, AdminAuditLogsPanel } from './features/admin/AdminAiAndAuditPanel';

function AppShell() {
  const { session, profile, loading } = useAuth();
  const [studentTab, setStudentTab] = useState<StudentTab>('home');
  const [adminTab, setAdminTab] = useState<AdminTab>('overview');

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 dark:bg-slate-950">
        <div className="flex flex-col items-center gap-3">
          <div className="h-10 w-10 animate-pulse rounded-2xl bg-indigo-600" />
          <p className="text-xs font-medium text-slate-500">Loading StudyTrack AI...</p>
        </div>
      </div>
    );
  }

  if (!session) return <LoginView />;
  if (!profile || !profile.is_active) return <InactiveAccountView />;
  if (profile.must_change_password) return <ForcePasswordChangeView />;

  if (profile.role === 'admin') {
    return (
      <AdminLayout activeTab={adminTab} onTabChange={setAdminTab}>
        {adminTab === 'overview' && <AdminOverviewPanel onNavigate={(t) => setAdminTab(t)} />}
        {adminTab === 'students' && <AdminStudentsPanel />}
        {adminTab === 'syllabus' && <AdminSyllabusPanel />}
        {adminTab === 'benchmarks' && <AdminBenchmarksAndTargetsPanel />}
        {adminTab === 'reviews' && <AdminReviewsAndAppealsPanel />}
        {adminTab === 'ai' && <AdminAiPanel />}
        {adminTab === 'audit' && <AdminAuditLogsPanel />}
      </AdminLayout>
    );
  }

  return (
    <StudentLayout activeTab={studentTab} onTabChange={setStudentTab}>
      {studentTab === 'home' && (
        <HomeDashboard
          onGoToSubmit={() => setStudentTab('submit')}
          onGoToLeaderboard={() => setStudentTab('leaderboard')}
        />
      )}
      {studentTab === 'submit' && <SubmitProgressPage onDone={() => setStudentTab('home')} />}
      {studentTab === 'leaderboard' && <LeaderboardPage />}
      {studentTab === 'progress' && <ProgressAndHistoryPage />}
      {studentTab === 'profile' && <ProfileAndAppealsPage />}
    </StudentLayout>
  );
}

export default function App() {
  return (
    <ThemeProvider>
      <AuthProvider>
        <AppShell />
      </AuthProvider>
    </ThemeProvider>
  );
}
