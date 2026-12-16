import React from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, Spinner, useAuth } from './ui';
import { CorrectionPage, LoginPage, RegisterPage, SetPasswordPage } from './AuthPages';
import {
  CallerDailyReportsPage,
  CallerDashboard,
  CallerEarningsPage,
  CallerIdsPage,
  CallerLeadsPage,
  CallerProfilePage,
  CallerReportsPage,
  CallerShell,
} from './CallerPages';
import {
  AdminAuditPage,
  AdminCallersPage,
  AdminDashboard,
  AdminIdsPage,
  AdminLeadsPage,
  AdminMessagesPage,
  AdminPaymentsPage,
  AdminReportsPage,
  AdminShell,
} from './AdminPages';
import { OwnerAdminsPage, OwnerBackupPage, OwnerSettingsPage } from './OwnerPages';

function homeFor(role?: string) {
  if (role === 'OWNER') return '/owner';
  if (role === 'ADMIN') return '/admin';
  return '/caller';
}

function Guard({ roles, children }: { roles: string[]; children: React.ReactNode }) {
  const { user, loading } = useAuth();
  if (loading) return <Spinner />;
  if (!user) return <Navigate to="/login" replace />;
  if (!roles.includes(user.role)) return <Navigate to={homeFor(user.role)} replace />;
  return <>{children}</>;
}

function HomeRedirect() {
  const { user, loading } = useAuth();
  if (loading) return <Spinner />;
  return <Navigate to={user ? homeFor(user.role) : '/login'} replace />;
}

export default function App() {
  return (
    <AuthProvider>
      <Routes>
        <Route path="/" element={<HomeRedirect />} />
        <Route path="/login" element={<LoginPage />} />
        <Route path="/register" element={<RegisterPage />} />
        <Route path="/set-password" element={<SetPasswordPage />} />
        <Route path="/correct-registration" element={<CorrectionPage />} />

        <Route
          path="/caller"
          element={
            <Guard roles={['CALLER']}>
              <CallerShell>
                <CallerDashboard />
              </CallerShell>
            </Guard>
          }
        />
        <Route path="/caller/daily-reports" element={<Guard roles={['CALLER']}><CallerShell><CallerDailyReportsPage /></CallerShell></Guard>} />
        <Route path="/caller/leads" element={<Guard roles={['CALLER']}><CallerShell><CallerLeadsPage /></CallerShell></Guard>} />
        <Route path="/caller/ids" element={<Guard roles={['CALLER']}><CallerShell><CallerIdsPage /></CallerShell></Guard>} />
        <Route path="/caller/earnings" element={<Guard roles={['CALLER']}><CallerShell><CallerEarningsPage /></CallerShell></Guard>} />
        <Route path="/caller/reports" element={<Guard roles={['CALLER']}><CallerShell><CallerReportsPage /></CallerShell></Guard>} />
        <Route path="/caller/profile" element={<Guard roles={['CALLER']}><CallerShell><CallerProfilePage /></CallerShell></Guard>} />

        <Route path="/admin" element={<Guard roles={['ADMIN', 'OWNER']}><AdminShell><AdminDashboard /></AdminShell></Guard>} />
        <Route path="/admin/callers" element={<Guard roles={['ADMIN', 'OWNER']}><AdminShell><AdminCallersPage /></AdminShell></Guard>} />
        <Route path="/admin/leads" element={<Guard roles={['ADMIN', 'OWNER']}><AdminShell><AdminLeadsPage /></AdminShell></Guard>} />
        <Route path="/admin/ids" element={<Guard roles={['ADMIN', 'OWNER']}><AdminShell><AdminIdsPage /></AdminShell></Guard>} />
        <Route path="/admin/payments" element={<Guard roles={['ADMIN', 'OWNER']}><AdminShell><AdminPaymentsPage /></AdminShell></Guard>} />
        <Route path="/admin/reports" element={<Guard roles={['ADMIN', 'OWNER']}><AdminShell><AdminReportsPage /></AdminShell></Guard>} />
        <Route path="/admin/audit" element={<Guard roles={['ADMIN', 'OWNER']}><AdminShell><AdminAuditPage /></AdminShell></Guard>} />
        <Route path="/admin/messages" element={<Guard roles={['ADMIN', 'OWNER']}><AdminShell><AdminMessagesPage /></AdminShell></Guard>} />

        <Route path="/owner" element={<Guard roles={['OWNER']}><AdminShell><AdminDashboard /></AdminShell></Guard>} />
        <Route path="/owner/admins" element={<Guard roles={['OWNER']}><AdminShell><OwnerAdminsPage /></AdminShell></Guard>} />
        <Route path="/owner/settings" element={<Guard roles={['OWNER']}><AdminShell><OwnerSettingsPage /></AdminShell></Guard>} />
        <Route path="/owner/backup" element={<Guard roles={['OWNER']}><AdminShell><OwnerBackupPage /></AdminShell></Guard>} />

        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </AuthProvider>
  );
}
