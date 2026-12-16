import React, { useEffect } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AlertCircle, AlertTriangle, Check, Info, Loader2 } from 'lucide-react';
import { Toaster } from 'sonner';
import { AppShell } from '@/components/layout/AppShell';
import { AdminPage } from '@/pages/AdminPage';
import { AppViewPage } from '@/pages/AppViewPage';
import { AuthPage } from '@/pages/AuthPage';
import { AutomationsPage } from '@/pages/AutomationsPage';
import { CalendarPage } from '@/pages/CalendarPage';
import { ChannelsPage } from '@/pages/ChannelsPage';
import { ChatPage } from '@/pages/ChatPage';
import { NotesPage } from '@/pages/NotesPage';
import { SharedChatPage } from '@/pages/SharedChatPage';
import { WorkspacePage } from '@/pages/WorkspacePage';
import { useAuthStore } from '@/stores/auth';
import { useUiStore } from '@/stores/ui';

function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const { user, loading, initialized } = useAuthStore();
  if (!initialized || loading) {
    return (
      <div
        className="flex h-dvh w-screen flex-col items-center justify-center gap-4 text-white"
        style={{
          background: 'radial-gradient(circle at 50% 48%, #1d5585 0%, #0e385f 62%, #0a2947 100%)',
        }}
      >
        <div className="flex items-center gap-2.5">
          <img src="/ibot-avatar.png" alt="iBot" className="size-10 rounded-full" draggable={false} />
          <span className="text-3xl font-bold tracking-tight">
            <span className="ibot-wordmark-i" style={{ ['--ibot-wordmark-i-stem' as string]: '#ffffff' }}>
              i
            </span>
            <span className="text-white">Bot</span>
          </span>
        </div>
        <div className="h-[1.5px] w-28 overflow-hidden rounded-full bg-white/15">
          <div className="h-full w-1/2 animate-pulse rounded-full bg-white/60" />
        </div>
      </div>
    );
  }
  if (!user) {
    return <Navigate to="/auth" replace />;
  }
  if (user.role === 'pending') {
    return <Navigate to="/auth?pending=1" replace />;
  }
  return <>{children}</>;
}

function AdminRoute({ children }: { children: React.ReactNode }) {
  const user = useAuthStore((s) => s.user);
  if (user?.role !== 'admin') {
    return <Navigate to="/" replace />;
  }
  return <>{children}</>;
}

export function App() {
  const bootstrap = useAuthStore((s) => s.bootstrap);
  const theme = useUiStore((s) => s.theme);

  useEffect(() => {
    bootstrap();
  }, [bootstrap]);

  const sonnerTheme: 'light' | 'dark' | 'system' =
    theme === 'system'
      ? 'system'
      : theme === 'dark' || theme === 'oled-dark' || theme === 'retro-terminal'
        ? 'dark'
        : 'light';

  return (
    <BrowserRouter>
      <Toaster
        position="bottom-right"
        theme={sonnerTheme}
        offset={{ bottom: 20, right: 20 }}
        gap={8}
        visibleToasts={3}
        icons={{
          success: (
            <span className="ibot-toast-badge ibot-toast-badge--success">
              <Check className="size-3" strokeWidth={2.5} />
            </span>
          ),
          info: (
            <span className="ibot-toast-badge ibot-toast-badge--info">
              <Info className="size-3" strokeWidth={2.2} />
            </span>
          ),
          warning: (
            <span className="ibot-toast-badge ibot-toast-badge--warning">
              <AlertTriangle className="size-3" strokeWidth={2.2} />
            </span>
          ),
          error: (
            <span className="ibot-toast-badge ibot-toast-badge--error">
              <AlertCircle className="size-3" strokeWidth={2.2} />
            </span>
          ),
          loading: (
            <span className="ibot-toast-badge ibot-toast-badge--info">
              <Loader2 className="size-3 animate-spin" strokeWidth={2.2} />
            </span>
          ),
        }}
        toastOptions={{
          className: 'ibot-toast',
          duration: 2200,
        }}
      />
      <Routes>
        <Route path="/auth" element={<AuthPage allowPasswordLogin={false} />} />
        <Route path="/auth/test-login" element={<AuthPage allowPasswordLogin={true} />} />
        <Route path="/s/:shareId" element={<SharedChatPage />} />

        <Route
          path="/"
          element={
            <ProtectedRoute>
              <AppShell />
            </ProtectedRoute>
          }
        >
          <Route index element={<ChatPage />} />
          <Route path="c/:chatId" element={<ChatPage />} />
          <Route path="channels" element={<ChannelsPage />} />
          <Route path="channels/:channelId" element={<ChannelsPage />} />
          <Route path="notes" element={<NotesPage />} />
          <Route path="calendar" element={<CalendarPage />} />
          <Route path="automations" element={<AutomationsPage />} />
          <Route path="apps/:appId" element={<AppViewPage />} />
          <Route path="workspace" element={<WorkspacePage />} />
          <Route path="workspace/:tab" element={<WorkspacePage />} />
          <Route
            path="admin"
            element={
              <AdminRoute>
                <AdminPage />
              </AdminRoute>
            }
          />
          <Route
            path="admin/:tab"
            element={
              <AdminRoute>
                <AdminPage />
              </AdminRoute>
            }
          />
        </Route>

        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  );
}

export default App;
