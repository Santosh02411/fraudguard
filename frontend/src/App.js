import React from 'react';
import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import { SocketProvider } from './context/SocketContext';
import { NotificationProvider } from './context/NotificationContext';
import { DialogProvider } from './context/DialogContext';
import Navbar from './components/Navbar';
import ErrorBoundary from './components/ErrorBoundary';
import LoginPage from './pages/LoginPage';
import ResetPasswordPage from './pages/ResetPasswordPage';
import VerifyEmailPage from './pages/VerifyEmailPage';
import DashboardPage from './pages/DashboardPage';
import NewTransactionPage from './pages/NewTransactionPage';
import BulkImportPage from './pages/BulkImportPage';
import TransactionsPage from './pages/TransactionsPage';
import TransactionDetailPage from './pages/TransactionDetailPage';
import ModelPerformancePage from './pages/ModelPerformancePage';
import CasesPage from './pages/CasesPage';
import RuleLabPage from './pages/RuleLabPage';
import VerificationPage from './pages/VerificationPage';
import CustomerProfilesPage from './pages/CustomerProfilesPage';
import FeedbackPage from './pages/FeedbackPage';
import CaseDetailPage from './pages/CaseDetailPage';
import RelationshipsPage from './pages/RelationshipsPage';
import AlertsPage from './pages/AlertsPage';
import DisputesPage from './pages/DisputesPage';
import AnalyticsPage from './pages/AnalyticsPage';
import AdminPage from './pages/AdminPage';
import LiveFeedPage from './pages/LiveFeedPage';
import SettingsPage from './pages/SettingsPage';
import QueuePage from './pages/QueuePage';
import TransactionIntelligencePage from './pages/TransactionIntelligencePage';
import TransactionComparePage from './pages/TransactionComparePage';

function PrivateRoute({ children, adminOnly = false }) {
  const { user, loading } = useAuth();
  if (loading) return <div className="min-h-screen bg-[#0a0f14] flex items-center justify-center text-gray-400">Loading...</div>;
  if (!user) return <Navigate to="/login" replace />;
  if (adminOnly && user.role !== 'admin') return <Navigate to="/dashboard" replace />;
  return children;
}

function Layout({ children }) {
  const location = useLocation();
  return (
    <div className="min-h-screen bg-[#0a0f14]">
      <Navbar />
      {/* resetKey: a crash on one page recovers automatically once the
          user navigates away, instead of staying broken for the session.
          The same pathname also keys the fade-in below, so it replays on
          every navigation rather than only on first mount. */}
      <main>
        <div key={location.pathname} className="animate-page-in">
          <ErrorBoundary resetKey={location.pathname}>{children}</ErrorBoundary>
        </div>
      </main>
    </div>
  );
}

function AppRoutes() {
  const { user } = useAuth();
  return (
    <Routes>
      <Route path="/login" element={user ? <Navigate to="/dashboard" /> : <LoginPage />} />
      {/* Public — the token in the URL is itself the credential, so
          these are reachable whether or not the visitor is logged in. */}
      <Route path="/reset-password" element={<ResetPasswordPage />} />
      <Route path="/verify-email" element={<VerifyEmailPage />} />
      <Route path="/dashboard" element={<PrivateRoute><Layout><DashboardPage /></Layout></PrivateRoute>} />
      <Route path="/settings" element={<PrivateRoute><Layout><SettingsPage /></Layout></PrivateRoute>} />
      <Route path="/new-transaction" element={<PrivateRoute><Layout><NewTransactionPage /></Layout></PrivateRoute>} />
      <Route path="/bulk-import" element={<PrivateRoute><Layout><BulkImportPage /></Layout></PrivateRoute>} />
      <Route path="/transactions" element={<PrivateRoute><Layout><TransactionsPage /></Layout></PrivateRoute>} />
      <Route path="/transactions/compare" element={<PrivateRoute adminOnly><Layout><TransactionComparePage /></Layout></PrivateRoute>} />
      <Route path="/transactions/:id/intelligence" element={<PrivateRoute adminOnly><Layout><TransactionIntelligencePage /></Layout></PrivateRoute>} />
      <Route path="/queue" element={<PrivateRoute adminOnly><Layout><QueuePage /></Layout></PrivateRoute>} />
      <Route path="/transactions/:id" element={<PrivateRoute><Layout><TransactionDetailPage /></Layout></PrivateRoute>} />
      <Route path="/alerts" element={<PrivateRoute><Layout><AlertsPage /></Layout></PrivateRoute>} />
      <Route path="/disputes" element={<PrivateRoute><Layout><DisputesPage /></Layout></PrivateRoute>} />
      <Route path="/analytics" element={<PrivateRoute><Layout><AnalyticsPage /></Layout></PrivateRoute>} />
      <Route path="/live-feed" element={<PrivateRoute><Layout><LiveFeedPage /></Layout></PrivateRoute>} />
      <Route path="/customer-profiles" element={<PrivateRoute adminOnly><Layout><CustomerProfilesPage /></Layout></PrivateRoute>} />
      <Route path="/feedback" element={<PrivateRoute adminOnly><Layout><FeedbackPage /></Layout></PrivateRoute>} />
      <Route path="/verification" element={<PrivateRoute adminOnly><Layout><VerificationPage /></Layout></PrivateRoute>} />
      <Route path="/rule-lab" element={<PrivateRoute adminOnly><Layout><RuleLabPage /></Layout></PrivateRoute>} />
      <Route path="/cases" element={<PrivateRoute adminOnly><Layout><CasesPage /></Layout></PrivateRoute>} />
      <Route path="/cases/:id" element={<PrivateRoute adminOnly><Layout><CaseDetailPage /></Layout></PrivateRoute>} />
      <Route path="/relationships" element={<PrivateRoute adminOnly><Layout><RelationshipsPage /></Layout></PrivateRoute>} />
      <Route path="/model-performance" element={<PrivateRoute adminOnly><Layout><ModelPerformancePage /></Layout></PrivateRoute>} />
      <Route path="/admin" element={<PrivateRoute adminOnly><Layout><AdminPage /></Layout></PrivateRoute>} />
      <Route path="*" element={<Navigate to="/dashboard" replace />} />
    </Routes>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <NotificationProvider>
      <DialogProvider>
      <AuthProvider>
        <SocketProvider>
          <AppRoutes />
        </SocketProvider>
      </AuthProvider>
      </DialogProvider>
      </NotificationProvider>
    </BrowserRouter>
  );
}
