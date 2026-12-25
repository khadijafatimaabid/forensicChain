/**
 * ForensicChain - Root Application Shell (Phase 1)
 * Manages in-memory session state, responsive sidebar/drawer navigation,
 * and views for Sign-in, Cases, Case Detail, and Audit Log.
 */

import React, { useCallback, useEffect, useState } from 'react';
import { Shield, FolderOpen, ScrollText, LogOut, Menu, X } from 'lucide-react';
import { apiRequest, setAuthToken } from './api';
import { AuditLogView } from './components/AuditLogView';
import { CaseDetailView } from './components/CaseDetailView';
import { CasesView } from './components/CasesView';
import { LoginView } from './components/LoginView';
import type { AuditLogEntry, AuthUser, CaseItem, HealthStatus } from './types';

type ActiveView = 'cases' | 'case-detail' | 'audit';

export default function App() {
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [activeView, setActiveView] = useState<ActiveView>('cases');
  const [selectedCaseId, setSelectedCaseId] = useState<string | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Cases state
  const [cases, setCases] = useState<CaseItem[]>([]);
  const [casesLoading, setCasesLoading] = useState(false);
  const [casesError, setCasesError] = useState<string | null>(null);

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

  useEffect(() => {
    if (user) {
      loadCases();
      loadAuditLogs();
    }
  }, [user, loadCases, loadAuditLogs]);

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
      setCases([]);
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

  function navigateToAudit() {
    setActiveView('audit');
    setSelectedCaseId(null);
    setMobileMenuOpen(false);
    loadAuditLogs();
  }

  function openCase(caseId: string) {
    setSelectedCaseId(caseId);
    setActiveView('case-detail');
    setMobileMenuOpen(false);
  }

  if (!user) {
    return <LoginView health={health} onLoginSuccess={handleLoginSuccess} />;
  }

  const selectedCase = cases.find((c) => c.id === selectedCaseId) || null;

  const navContent = (
    <div className="flex flex-col h-full">
      <div className="px-5 py-5 border-b border-slate-200 flex items-center justify-between">
        <div className="flex items-center gap-2.5 text-slate-900">
          <Shield className="w-5 h-5 shrink-0" strokeWidth={1.75} />
          <span className="text-base font-bold tracking-tight whitespace-nowrap">
            ForensicChain
          </span>
        </div>
        <button
          onClick={() => setMobileMenuOpen(false)}
          aria-label="Close navigation menu"
          className="lg:hidden p-1.5 text-slate-500 hover:text-slate-900 rounded-md"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <nav className="flex-1 px-3 py-4 space-y-1" aria-label="Primary navigation">
        <button
          onClick={navigateToCases}
          className={`w-full flex items-center gap-2.5 px-3 py-2.5 text-sm font-medium rounded-md transition-colors whitespace-nowrap ${
            activeView === 'cases' || activeView === 'case-detail'
              ? 'bg-slate-900 text-white'
              : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
          }`}
        >
          <FolderOpen className="w-4 h-4 shrink-0" />
          <span>Cases</span>
        </button>

        <button
          onClick={navigateToAudit}
          className={`w-full flex items-center gap-2.5 px-3 py-2.5 text-sm font-medium rounded-md transition-colors whitespace-nowrap ${
            activeView === 'audit'
              ? 'bg-slate-900 text-white'
              : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
          }`}
        >
          <ScrollText className="w-4 h-4 shrink-0" />
          <span>Audit Log</span>
        </button>
      </nav>

      <div className="p-4 border-t border-slate-200 space-y-3">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-slate-900 truncate">{user.displayName}</p>
          <p className="text-xs text-slate-500 mt-0.5 truncate">
            <span className="font-mono">{user.badgeNumber}</span>
            <span aria-hidden="true" className="mx-1.5">·</span>
            <span className="capitalize">{user.role}</span>
          </p>
        </div>

        <button
          onClick={handleLogout}
          className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-md transition-colors whitespace-nowrap"
        >
          <LogOut className="w-3.5 h-3.5" />
          <span>Sign out</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-slate-50 flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-60 shrink-0 bg-white border-r border-slate-200 sticky top-0 h-screen">
        {navContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/40"
            onClick={() => setMobileMenuOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative w-64 max-w-[82vw] bg-white border-r border-slate-200 h-full z-10">
            {navContent}
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Breadcrumb Bar */}
        <header className="h-14 bg-white border-b border-slate-200 px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-4 sticky top-0 z-30">
          <div className="flex items-center gap-3 min-w-0">
            <button
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden p-1.5 -ml-1.5 text-slate-600 hover:text-slate-900 rounded-md"
            >
              <Menu className="w-5 h-5" />
            </button>

            <div className="flex items-center gap-2 text-sm min-w-0 truncate">
              <span className="font-semibold text-slate-900 whitespace-nowrap lg:hidden">
                ForensicChain
              </span>
              <span aria-hidden="true" className="text-slate-300 lg:hidden">/</span>
              <button
                onClick={activeView === 'audit' ? navigateToAudit : navigateToCases}
                className="text-slate-600 hover:text-slate-900 font-medium whitespace-nowrap"
              >
                {activeView === 'audit' ? 'Audit Log' : 'Cases'}
              </button>
              {activeView === 'case-detail' && selectedCase && (
                <>
                  <span aria-hidden="true" className="text-slate-300">/</span>
                  <span className="font-mono text-xs font-medium text-slate-900 truncate">
                    {selectedCase.caseNumber}
                  </span>
                </>
              )}
            </div>
          </div>

          <div className="hidden sm:flex items-center gap-2 text-xs text-slate-500 whitespace-nowrap shrink-0">
            <span>{user.username}</span>
            <span aria-hidden="true">·</span>
            <span className="capitalize font-medium text-slate-700">{user.role}</span>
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
                loadAuditLogs();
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
                loadAuditLogs();
              }}
            />
          )}

          {activeView === 'audit' && (
            <AuditLogView
              entries={auditEntries}
              loading={auditLoading}
              error={auditError}
              onRefresh={loadAuditLogs}
            />
          )}
        </main>
      </div>
    </div>
  );
}
