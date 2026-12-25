/**
 * ForensicChain - Root Application Shell
 * Manages in-memory session state, responsive sidebar/drawer navigation,
 * and views for Sign-in, Cases, Case Detail, Access Requests, and Audit Log.
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Shield,
  FolderOpen,
  ScrollText,
  LogOut,
  Menu,
  X,
  UserCheck,
  FileCheck2,
  Users,
} from 'lucide-react';
import { apiRequest, setAuthToken } from './api';
import { AccessRequestsView } from './components/AccessRequestsView';
import { AuditLogView } from './components/AuditLogView';
import { CaseDetailView } from './components/CaseDetailView';
import { CasesView } from './components/CasesView';
import { LoginView } from './components/LoginView';
import { RegisterView } from './components/RegisterView';
import { UsersView } from './components/UsersView';
import { VerifyReportView } from './components/VerifyReportView';
import type {
  AccessRequestItem,
  AuditLogEntry,
  AuthUser,
  CaseItem,
  HealthStatus,
  ManagedUserItem,
} from './types';

type ActiveView = 'cases' | 'case-detail' | 'requests' | 'audit' | 'verify-report' | 'users';

export default function App() {
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');
  const [activeView, setActiveView] = useState<ActiveView>('cases');
  const [selectedCaseId, setSelectedCaseId] = useState<string | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Cases state
  const [cases, setCases] = useState<CaseItem[]>([]);
  const [casesLoading, setCasesLoading] = useState(false);
  const [casesError, setCasesError] = useState<string | null>(null);

  // Access requests state (admin approval)
  const [accessRequests, setAccessRequests] = useState<AccessRequestItem[]>([]);
  const [requestsLoading, setRequestsLoading] = useState(false);
  const [requestsError, setRequestsError] = useState<string | null>(null);

  // Admin-only Users management state
  const [managedUsers, setManagedUsers] = useState<ManagedUserItem[]>([]);
  const [usersLoading, setUsersLoading] = useState(false);
  const [usersError, setUsersError] = useState<string | null>(null);

  // Audit log state
  const [auditEntries, setAuditEntries] = useState<AuditLogEntry[]>([]);
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditError, setAuditError] = useState<string | null>(null);

  // Check server/MongoDB configuration readiness on first load.
  useEffect(() => {
    fetch('/api/health')
      .then((res) => res.json())
      .then((data: HealthStatus) => setHealth(data))
      .catch(() => setHealth({ configured: false, connected: false }));
  }, []);

  const loadCases = useCallback(async () => {
    setCasesLoading(true);
    setCasesError(null);
    try {
      const data = await apiRequest<{ cases: CaseItem[] }>('/api/cases');
      setCases(data.cases);
    } catch (err) {
      setCasesError(err instanceof Error ? err.message : 'Unable to load cases.');
    } finally {
      setCasesLoading(false);
    }
  }, []);

  const loadAccessRequests = useCallback(async () => {
    setRequestsLoading(true);
    setRequestsError(null);
    try {
      const data = await apiRequest<{ requests: AccessRequestItem[] }>('/api/access-requests');
      setAccessRequests(data.requests);
    } catch (err) {
      setRequestsError(err instanceof Error ? err.message : 'Unable to load access requests.');
    } finally {
      setRequestsLoading(false);
    }
  }, []);

  const loadAuditLogs = useCallback(async () => {
    setAuditLoading(true);
    setAuditError(null);
    try {
      const data = await apiRequest<{ entries: AuditLogEntry[] }>('/api/audit-logs');
      setAuditEntries(data.entries);
    } catch (err) {
      setAuditError(err instanceof Error ? err.message : 'Unable to load audit log.');
    } finally {
      setAuditLoading(false);
    }
  }, []);

  const loadUsers = useCallback(async () => {
    setUsersLoading(true);
    setUsersError(null);
    try {
      const data = await apiRequest<{ users: ManagedUserItem[] }>('/api/users');
      setManagedUsers(data.users);
    } catch (err) {
      setUsersError(err instanceof Error ? err.message : 'Unable to load users.');
    } finally {
      setUsersLoading(false);
    }
  }, []);

  const refreshAuditIfAdmin = useCallback(() => {
    if (user?.role === 'admin') {
      loadAuditLogs();
    }
  }, [user, loadAuditLogs]);

  useEffect(() => {
    if (user) {
      loadCases();
      loadAccessRequests();
      if (user.role === 'admin') {
        loadAuditLogs();
        loadUsers();
      }
    }
  }, [user, loadCases, loadAccessRequests, loadAuditLogs, loadUsers]);

  const pendingReviewCount = useMemo(() => {
    if (!user || user.role !== 'admin') return 0;
    return accessRequests.filter((r) => r.effectiveStatus === 'PENDING').length;
  }, [accessRequests, user]);

  const pendingUsersCount = useMemo(() => {
    if (!user || user.role !== 'admin') return 0;
    return managedUsers.filter((u) => u.status === 'pending').length;
  }, [managedUsers, user]);

  function handleLoginSuccess(token: string, loggedInUser: AuthUser) {
    setAuthToken(token);
    setUser(loggedInUser);
    setActiveView('cases');
    setSelectedCaseId(null);
  }

  async function handleLogout() {
    try {
      await apiRequest('/api/auth/logout', { method: 'POST' });
    } catch {
      // Clear local session even if server logout call failed.
    } finally {
      setAuthToken(null);
      setUser(null);
      setAuthMode('login');
      setCases([]);
      setAccessRequests([]);
      setManagedUsers([]);
      setAuditEntries([]);
      setSelectedCaseId(null);
      setMobileMenuOpen(false);
    }
  }

  function navigateToCases() {
    setActiveView('cases');
    setSelectedCaseId(null);
    setMobileMenuOpen(false);
  }

  function navigateToRequests() {
    setActiveView('requests');
    setSelectedCaseId(null);
    setMobileMenuOpen(false);
    loadAccessRequests();
  }

  function navigateToAudit() {
    if (user?.role !== 'admin') return;
    setActiveView('audit');
    setSelectedCaseId(null);
    setMobileMenuOpen(false);
    loadAuditLogs();
  }

  function navigateToVerifyReport() {
    setActiveView('verify-report');
    setSelectedCaseId(null);
    setMobileMenuOpen(false);
  }

  function navigateToUsers() {
    setActiveView('users');
    setSelectedCaseId(null);
    setMobileMenuOpen(false);
    loadUsers();
  }

  function openCase(caseId: string) {
    setSelectedCaseId(caseId);
    setActiveView('case-detail');
    setMobileMenuOpen(false);
  }

  if (!user) {
    if (authMode === 'register') {
      return <RegisterView health={health} onBackToLogin={() => setAuthMode('login')} />;
    }
    return (
      <LoginView
        health={health}
        onLoginSuccess={handleLoginSuccess}
        onOpenRegister={() => setAuthMode('register')}
      />
    );
  }

  const selectedCase = cases.find((c) => c.id === selectedCaseId) || null;

  const navContent = (
    <div className="flex flex-col h-full">
      <div className="px-5 py-5 border-b border-[#162341] flex items-center justify-between">
        <div className="flex items-center gap-2.5 text-[#E6EDF7]">
          <Shield className="w-5 h-5 shrink-0 text-[#3B82F6]" strokeWidth={1.75} />
          <span className="text-base font-bold tracking-tight whitespace-nowrap">
            ForensicChain
          </span>
        </div>
        <button
          onClick={() => setMobileMenuOpen(false)}
          aria-label="Close navigation menu"
          className="lg:hidden p-1.5 text-[#94A6C8] hover:text-[#E6EDF7] rounded-md"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <nav className="flex-1 px-3 py-4 space-y-1" aria-label="Primary navigation">
        <button
          onClick={navigateToCases}
          className={`w-full flex items-center gap-2.5 px-3 py-2.5 text-sm font-medium rounded-md transition-colors whitespace-nowrap ${
            activeView === 'cases' || activeView === 'case-detail'
              ? 'bg-[#1D4ED8] text-white'
              : 'text-[#94A6C8] hover:bg-[#0F1A33] hover:text-[#E6EDF7]'
          }`}
        >
          <FolderOpen className="w-4 h-4 shrink-0" />
          <span>Cases</span>
        </button>

        <button
          onClick={navigateToRequests}
          className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 text-sm font-medium rounded-md transition-colors whitespace-nowrap ${
            activeView === 'requests'
              ? 'bg-[#1D4ED8] text-white'
              : 'text-[#94A6C8] hover:bg-[#0F1A33] hover:text-[#E6EDF7]'
          }`}
        >
          <span className="flex items-center gap-2.5">
            <UserCheck className="w-4 h-4 shrink-0" />
            <span>Access Requests</span>
          </span>
          {pendingReviewCount > 0 && (
            <span
              className={`font-mono text-xs tabular-nums ${
                activeView === 'requests' ? 'text-white' : 'text-amber-400'
              }`}
            >
              {pendingReviewCount}
            </span>
          )}
        </button>

        {user.role === 'admin' && (
          <button
            onClick={navigateToUsers}
            className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 text-sm font-medium rounded-md transition-colors whitespace-nowrap ${
              activeView === 'users'
                ? 'bg-[#1D4ED8] text-white'
                : 'text-[#94A6C8] hover:bg-[#0F1A33] hover:text-[#E6EDF7]'
            }`}
          >
            <span className="flex items-center gap-2.5">
              <Users className="w-4 h-4 shrink-0" />
              <span>Users</span>
            </span>
            {pendingUsersCount > 0 && (
              <span
                className={`font-mono text-xs tabular-nums ${
                  activeView === 'users' ? 'text-white' : 'text-amber-400'
                }`}
              >
                {pendingUsersCount}
              </span>
            )}
          </button>
        )}

        {user.role === 'admin' && (
          <button
            onClick={navigateToAudit}
            className={`w-full flex items-center gap-2.5 px-3 py-2.5 text-sm font-medium rounded-md transition-colors whitespace-nowrap ${
              activeView === 'audit'
                ? 'bg-[#1D4ED8] text-white'
                : 'text-[#94A6C8] hover:bg-[#0F1A33] hover:text-[#E6EDF7]'
            }`}
          >
            <ScrollText className="w-4 h-4 shrink-0" />
            <span>Audit Log</span>
          </button>
        )}

        <button
          onClick={navigateToVerifyReport}
          className={`w-full flex items-center gap-2.5 px-3 py-2.5 text-sm font-medium rounded-md transition-colors whitespace-nowrap ${
            activeView === 'verify-report'
              ? 'bg-[#1D4ED8] text-white'
              : 'text-[#94A6C8] hover:bg-[#0F1A33] hover:text-[#E6EDF7]'
          }`}
        >
          <FileCheck2 className="w-4 h-4 shrink-0" />
          <span>Verify report</span>
        </button>
      </nav>

      <div className="p-4 border-t border-[#162341] space-y-3">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-[#E6EDF7] truncate">{user.displayName}</p>
          <p className="text-xs text-[#94A6C8] mt-0.5 truncate">
            <span className="font-mono">{user.badgeNumber}</span>
            <span aria-hidden="true" className="mx-1.5">·</span>
            <span className="capitalize">{user.role}</span>
          </p>
        </div>

        <button
          onClick={handleLogout}
          className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-[#E6EDF7] bg-[#050914] hover:bg-[#0F1A33] border border-[#162341] rounded-md transition-colors whitespace-nowrap"
        >
          <LogOut className="w-3.5 h-3.5" />
          <span>Sign out</span>
        </button>
      </div>
    </div>
  );

  const sectionLabel =
    activeView === 'audit'
      ? 'Audit Log'
      : activeView === 'verify-report'
        ? 'Verify report'
        : activeView === 'users'
          ? 'Users'
          : activeView === 'requests'
            ? 'Access Requests'
            : 'Cases';

  return (
    <div className="min-h-screen bg-[#050914] flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-60 shrink-0 bg-[#0A1122] border-r border-[#162341] sticky top-0 h-screen">
        {navContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-[#050914]/75"
            onClick={() => setMobileMenuOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative w-64 max-w-[82vw] bg-[#0A1122] border-r border-[#162341] h-full z-10">
            {navContent}
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Breadcrumb Bar */}
        <header className="h-14 bg-[#0A1122] border-b border-[#162341] px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-4 sticky top-0 z-30">
          <div className="flex items-center gap-3 min-w-0">
            <button
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden p-1.5 -ml-1.5 text-[#94A6C8] hover:text-[#E6EDF7] rounded-md"
            >
              <Menu className="w-5 h-5" />
            </button>

            <div className="flex items-center gap-2 text-sm min-w-0 truncate">
              <span className="font-semibold text-[#E6EDF7] whitespace-nowrap lg:hidden">
                ForensicChain
              </span>
              <span aria-hidden="true" className="text-[#162341] lg:hidden">/</span>
              <button
                onClick={
                  activeView === 'audit'
                    ? navigateToAudit
                    : activeView === 'verify-report'
                      ? navigateToVerifyReport
                      : activeView === 'users'
                        ? navigateToUsers
                        : activeView === 'requests'
                          ? navigateToRequests
                          : navigateToCases
                }
                className="text-[#94A6C8] hover:text-[#E6EDF7] font-medium whitespace-nowrap"
              >
                {sectionLabel}
              </button>
              {activeView === 'case-detail' && selectedCase && (
                <>
                  <span aria-hidden="true" className="text-[#162341]">/</span>
                  <span className="font-mono text-xs font-medium text-[#E6EDF7] truncate">
                    {selectedCase.caseNumber}
                  </span>
                </>
              )}
            </div>
          </div>

          <div className="hidden sm:flex items-center gap-2 text-xs text-[#94A6C8] whitespace-nowrap shrink-0">
            <span>{user.username}</span>
            <span aria-hidden="true">·</span>
            <span className="capitalize font-medium text-[#E6EDF7]">{user.role}</span>
          </div>
        </header>

        <main className="flex-1 w-full max-w-6xl mx-auto px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
          {activeView === 'cases' && (
            <CasesView
              cases={cases}
              loading={casesLoading}
              error={casesError}
              onRefresh={loadCases}
              onSelectCase={openCase}
              onCaseCreated={(created) => {
                setCases((prev) => [created, ...prev]);
                refreshAuditIfAdmin();
                openCase(created.id);
              }}
            />
          )}

          {activeView === 'case-detail' && selectedCaseId && (
            <CaseDetailView
              caseId={selectedCaseId}
              user={user}
              onBack={navigateToCases}
              onDataChanged={() => {
                loadCases();
                loadAccessRequests();
                refreshAuditIfAdmin();
              }}
            />
          )}

          {activeView === 'requests' && (
            <AccessRequestsView
              requests={accessRequests}
              loading={requestsLoading}
              error={requestsError}
              user={user}
              onRefresh={loadAccessRequests}
              onOpenCase={openCase}
              onRequestUpdated={() => {
                loadAccessRequests();
                refreshAuditIfAdmin();
              }}
            />
          )}

          {activeView === 'audit' && user.role === 'admin' && (
            <AuditLogView
              entries={auditEntries}
              loading={auditLoading}
              error={auditError}
              onRefresh={loadAuditLogs}
            />
          )}

          {activeView === 'users' && user.role === 'admin' && (
            <UsersView
              users={managedUsers}
              loading={usersLoading}
              error={usersError}
              onRefresh={loadUsers}
              onUserActivated={() => {
                loadUsers();
                refreshAuditIfAdmin();
              }}
            />
          )}

          {activeView === 'verify-report' && (
            <VerifyReportView onVerified={refreshAuditIfAdmin} />
          )}
        </main>
      </div>
    </div>
  );
}
