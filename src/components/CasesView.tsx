/**
 * Cases list and creation modal for ForensicChain.
 * Provides live search, status filter tabs, and responsive table/card layout.
 */

import React, { useMemo, useState } from 'react';
import {
  Plus,
  Search,
  ChevronRight,
  FolderOpen,
  X,
  AlertCircle,
  AlertTriangle,
} from 'lucide-react';
import { apiRequest, ApiError } from '../api';
import type { CaseItem, CaseStatus } from '../types';

interface CasesViewProps {
  cases: CaseItem[];
  loading: boolean;
  error: string | null;
  onRefresh: () => void;
  onSelectCase: (caseId: string) => void;
  onCaseCreated: (created: CaseItem) => void;
}

type StatusFilter = 'All' | CaseStatus;

const STATUS_OPTIONS: StatusFilter[] = ['All', 'Open', 'Under Review', 'Closed'];

function statusTextClass(status: CaseStatus): string {
  switch (status) {
    case 'Open':
      return 'text-emerald-700 font-medium';
    case 'Under Review':
      return 'text-amber-700 font-medium';
    case 'Closed':
      return 'text-slate-500 font-medium';
  }
}

export function CasesView({
  cases,
  loading,
  error,
  onRefresh,
  onSelectCase,
  onCaseCreated,
}: CasesViewProps) {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('All');
  const [showCreateModal, setShowCreateModal] = useState(false);

  // New case form fields
  const todayStr = new Date().toISOString().slice(0, 10);
  const [caseNumber, setCaseNumber] = useState('');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [status, setStatus] = useState<CaseStatus>('Open');
  const [incidentDate, setIncidentDate] = useState(todayStr);
  const [creating, setCreating] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const filteredCases = useMemo(() => {
    const q = search.trim().toLowerCase();
    return cases.filter((c) => {
      if (statusFilter !== 'All' && c.status !== statusFilter) return false;
      if (!q) return true;
      return (
        c.caseNumber.toLowerCase().includes(q) ||
        c.title.toLowerCase().includes(q) ||
        c.description.toLowerCase().includes(q)
      );
    });
  }, [cases, search, statusFilter]);

  const totalEvidence = useMemo(
    () => cases.reduce((sum, c) => sum + (c.evidenceCount ?? 0), 0),
    [cases]
  );
  const totalTampered = useMemo(
    () => cases.reduce((sum, c) => sum + (c.tamperedCount ?? 0), 0),
    [cases]
  );
  const openCount = useMemo(
    () => cases.filter((c) => c.status === 'Open').length,
    [cases]
  );

  function openModal() {
    setFormError(null);
    setCaseNumber('');
    setTitle('');
    setDescription('');
    setStatus('Open');
    setIncidentDate(new Date().toISOString().slice(0, 10));
    setShowCreateModal(true);
  }

  async function handleCreateCase(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);
    setCreating(true);
    try {
      const res = await apiRequest<{ caseItem: CaseItem }>('/api/cases', {
        method: 'POST',
        body: JSON.stringify({
          caseNumber: caseNumber.trim(),
          title: title.trim(),
          description: description.trim(),
          status,
          incidentDate,
        }),
      });
      setShowCreateModal(false);
      onCaseCreated(res.caseItem);
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : 'Failed to create case.');
    } finally {
      setCreating(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Page heading & primary action */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Cases</h1>
          <p className="text-sm text-slate-600 mt-1">
            Create investigation cases, upload evidence files, and verify SHA-256 digests.
          </p>
        </div>
        <button
          onClick={openModal}
          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-slate-900 hover:bg-slate-800 text-white text-sm font-medium rounded-md transition-colors whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          <span>New Case</span>
        </button>
      </div>

      {/* Flat horizontal summary strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 bg-white border border-slate-200 rounded-lg divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
        <div className="p-4 sm:p-5">
          <p className="text-xs font-medium text-slate-500">Total Cases</p>
          <p className="text-2xl font-semibold text-slate-900 font-mono tabular-nums mt-1">
            {cases.length}
          </p>
        </div>
        <div className="p-4 sm:p-5 border-l border-slate-200 lg:border-l-0">
          <p className="text-xs font-medium text-slate-500">Open Cases</p>
          <p className="text-2xl font-semibold text-slate-900 font-mono tabular-nums mt-1">
            {openCount}
          </p>
        </div>
        <div className="p-4 sm:p-5">
          <p className="text-xs font-medium text-slate-500">Evidence Files</p>
          <p className="text-2xl font-semibold text-slate-900 font-mono tabular-nums mt-1">
            {totalEvidence}
          </p>
        </div>
        <div className="p-4 sm:p-5 border-l border-slate-200 lg:border-l-0">
          <p className="text-xs font-medium text-slate-500">Tampered Alerts</p>
          <p
            className={`text-2xl font-semibold font-mono tabular-nums mt-1 ${
              totalTampered > 0 ? 'text-red-600' : 'text-slate-900'
            }`}
          >
            {totalTampered}
          </p>
        </div>
      </div>

      {/* Search & segmented filter bar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by case number, title, or description"
            aria-label="Search cases"
            className="w-full pl-9 pr-3 py-2 text-sm bg-white border border-slate-200 rounded-md text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-900/10 focus:border-slate-400"
          />
        </div>

        <div
          role="tablist"
          aria-label="Filter cases by status"
          className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-md overflow-x-auto max-w-full"
        >
          {STATUS_OPTIONS.map((option) => (
            <button
              key={option}
              role="tab"
              aria-selected={statusFilter === option}
              onClick={() => setStatusFilter(option)}
              className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                statusFilter === option
                  ? 'bg-white text-slate-900 border border-slate-200'
                  : 'text-slate-600 hover:text-slate-900 border border-transparent'
              }`}
            >
              {option}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="p-4 bg-red-50 border border-red-200 rounded-lg flex items-center justify-between gap-3 text-sm text-red-800"
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
          <button
            onClick={onRefresh}
            className="text-xs font-medium underline whitespace-nowrap shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      {/* Cases Table (desktop) & Stacked Rows (mobile) */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        {loading ? (
          <div className="divide-y divide-slate-200">
            {[1, 2, 3].map((row) => (
              <div key={row} className="p-4 sm:px-5 flex items-center justify-between gap-4">
                <div className="space-y-2 flex-1">
                  <div className="h-4 w-48 bg-slate-100 rounded animate-pulse" />
                  <div className="h-3 w-72 max-w-full bg-slate-100 rounded animate-pulse" />
                </div>
                <div className="h-4 w-20 bg-slate-100 rounded animate-pulse" />
              </div>
            ))}
          </div>
        ) : filteredCases.length === 0 ? (
          <div className="px-6 py-14 text-center">
            <FolderOpen className="w-8 h-8 text-slate-300 mx-auto mb-3" strokeWidth={1.5} />
            <p className="text-sm font-semibold text-slate-900">
              {cases.length === 0 ? 'No cases recorded yet' : 'No matching cases found'}
            </p>
            <p className="text-xs text-slate-500 mt-1 max-w-sm mx-auto">
              {cases.length === 0
                ? 'Create your first investigation case to begin uploading and hashing digital evidence.'
                : 'Try adjusting your search query or switching the status filter.'}
            </p>
            {cases.length === 0 && (
              <button
                onClick={openModal}
                className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium rounded-md transition-colors whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Create First Case</span>
              </button>
            )}
          </div>
        ) : (
          <>
            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                    <th className="py-3 px-5">Case Number</th>
                    <th className="py-3 px-4">Title</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4">Incident Date</th>
                    <th className="py-3 px-4 text-right">Evidence</th>
                    <th className="py-3 px-5 w-10"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-sm">
                  {filteredCases.map((c) => (
                    <tr
                      key={c.id}
                      onClick={() => onSelectCase(c.id)}
                      className="hover:bg-slate-50 cursor-pointer transition-colors"
                    >
                      <td className="py-3.5 px-5 font-mono text-xs font-medium text-slate-900 tabular-nums whitespace-nowrap">
                        {c.caseNumber}
                      </td>
                      <td className="py-3.5 px-4">
                        <p className="font-medium text-slate-900 line-clamp-1">{c.title}</p>
                        <p className="text-xs text-slate-500 line-clamp-1 mt-0.5">
                          {c.description}
                        </p>
                      </td>
                      <td className="py-3.5 px-4 text-xs whitespace-nowrap">
                        <span className={statusTextClass(c.status)}>{c.status}</span>
                      </td>
                      <td className="py-3.5 px-4 font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap">
                        {c.incidentDate}
                      </td>
                      <td className="py-3.5 px-4 font-mono text-xs text-slate-700 tabular-nums text-right whitespace-nowrap">
                        <span>{c.evidenceCount ?? 0}</span>
                        {(c.tamperedCount ?? 0) > 0 && (
                          <span className="ml-2 inline-flex items-center gap-1 text-red-600 font-medium">
                            <AlertTriangle className="w-3.5 h-3.5" />
                            {c.tamperedCount}
                          </span>
                        )}
                      </td>
                      <td className="py-3.5 px-5 text-right text-slate-400">
                        <ChevronRight className="w-4 h-4 inline" />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Mobile Stacked List */}
            <div className="md:hidden divide-y divide-slate-200">
              {filteredCases.map((c) => (
                <button
                  key={c.id}
                  onClick={() => onSelectCase(c.id)}
                  className="w-full text-left p-4 hover:bg-slate-50 transition-colors flex items-start justify-between gap-3"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 text-xs text-slate-500">
                      <span className="font-mono font-medium text-slate-900 tabular-nums">
                        {c.caseNumber}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className={statusTextClass(c.status)}>{c.status}</span>
                    </div>
                    <p className="text-sm font-semibold text-slate-900 mt-1 truncate">{c.title}</p>
                    <p className="text-xs text-slate-500 mt-1">
                      <span className="font-mono tabular-nums">{c.incidentDate}</span>
                      <span aria-hidden="true" className="mx-1.5">·</span>
                      <span className="font-mono tabular-nums">
                        {c.evidenceCount ?? 0} {(c.evidenceCount ?? 0) === 1 ? 'file' : 'files'}
                      </span>
                      {(c.tamperedCount ?? 0) > 0 && (
                        <>
                          <span aria-hidden="true" className="mx-1.5">·</span>
                          <span className="text-red-600 font-medium">
                            {c.tamperedCount} tampered
                          </span>
                        </>
                      )}
                    </p>
                  </div>
                  <ChevronRight className="w-4 h-4 text-slate-400 mt-1 shrink-0" />
                </button>
              ))}
            </div>
          </>
        )}
      </div>

      {/* Create Case Modal */}
      {showCreateModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="create-case-heading"
        >
          <div className="bg-white border border-slate-200 rounded-lg w-full max-w-lg max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
              <h2 id="create-case-heading" className="text-base font-semibold text-slate-900">
                Create New Case
              </h2>
              <button
                onClick={() => setShowCreateModal(false)}
                aria-label="Close modal"
                className="p-1.5 text-slate-500 hover:text-slate-900 rounded-md hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateCase} className="p-6 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label
                    htmlFor="caseNumber"
                    className="block text-xs font-medium text-slate-700 mb-1.5"
                  >
                    Case Number
                  </label>
                  <input
                    id="caseNumber"
                    type="text"
                    required
                    maxLength={40}
                    value={caseNumber}
                    onChange={(e) => setCaseNumber(e.target.value)}
                    placeholder="FC-2026-001"
                    className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
                  />
                </div>
                <div>
                  <label
                    htmlFor="incidentDate"
                    className="block text-xs font-medium text-slate-700 mb-1.5"
                  >
                    Incident Date
                  </label>
                  <input
                    id="incidentDate"
                    type="date"
                    required
                    value={incidentDate}
                    onChange={(e) => setIncidentDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="caseTitle"
                  className="block text-xs font-medium text-slate-700 mb-1.5"
                >
                  Title
                </label>
                <input
                  id="caseTitle"
                  type="text"
                  required
                  maxLength={120}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Unauthorized SSH access investigation"
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
                />
              </div>

              <div>
                <label
                  htmlFor="caseStatus"
                  className="block text-xs font-medium text-slate-700 mb-1.5"
                >
                  Status
                </label>
                <select
                  id="caseStatus"
                  value={status}
                  onChange={(e) => setStatus(e.target.value as CaseStatus)}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
                >
                  <option value="Open">Open</option>
                  <option value="Under Review">Under Review</option>
                  <option value="Closed">Closed</option>
                </select>
              </div>

              <div>
                <label
                  htmlFor="caseDescription"
                  className="block text-xs font-medium text-slate-700 mb-1.5"
                >
                  Description
                </label>
                <textarea
                  id="caseDescription"
                  rows={4}
                  required
                  maxLength={2000}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Summarize the incident scope, source systems, and evidence expected."
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900 resize-y"
                />
              </div>

              {formError && (
                <div
                  role="alert"
                  className="p-3 bg-red-50 border border-red-200 rounded-md flex items-start gap-2 text-xs text-red-800"
                >
                  <AlertCircle className="w-4 h-4 shrink-0 text-red-600 mt-0.5" />
                  <span>{formError}</span>
                </div>
              )}

              <div className="flex items-center justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 rounded-md transition-colors whitespace-nowrap"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creating}
                  className="px-4 py-2 text-sm font-medium text-white bg-slate-900 hover:bg-slate-800 disabled:bg-slate-400 rounded-md transition-colors whitespace-nowrap"
                >
                  {creating ? 'Creating...' : 'Create Case'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
