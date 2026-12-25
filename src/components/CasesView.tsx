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
      return 'text-emerald-400 font-medium';
    case 'Under Review':
      return 'text-amber-400 font-medium';
    case 'Closed':
      return 'text-[#9FB0D0] font-medium';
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
          <h1 className="text-2xl font-bold tracking-tight text-[#E6EDF7]">Cases</h1>
          <p className="text-sm text-[#9FB0D0] mt-1">
            Create investigation cases, upload evidence files, and verify SHA-256 digests.
          </p>
        </div>
        <button
          onClick={openModal}
          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-medium rounded-md transition-colors whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          <span>New Case</span>
        </button>
      </div>

      {/* Flat horizontal summary strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 bg-[#111C3A] border border-[#1F2F5C] rounded-lg divide-y lg:divide-y-0 lg:divide-x divide-[#1F2F5C]">
        <div className="p-4 sm:p-5">
          <p className="text-xs font-medium text-[#9FB0D0]">Total Cases</p>
          <p className="text-2xl font-semibold text-[#E6EDF7] font-mono tabular-nums mt-1">
            {cases.length}
          </p>
        </div>
        <div className="p-4 sm:p-5 border-l border-[#1F2F5C] lg:border-l-0">
          <p className="text-xs font-medium text-[#9FB0D0]">Open Cases</p>
          <p className="text-2xl font-semibold text-emerald-400 font-mono tabular-nums mt-1">
            {openCount}
          </p>
        </div>
        <div className="p-4 sm:p-5">
          <p className="text-xs font-medium text-[#9FB0D0]">Evidence Files</p>
          <p className="text-2xl font-semibold text-[#E6EDF7] font-mono tabular-nums mt-1">
            {totalEvidence}
          </p>
        </div>
        <div className="p-4 sm:p-5 border-l border-[#1F2F5C] lg:border-l-0">
          <p className="text-xs font-medium text-[#9FB0D0]">Tampered Alerts</p>
          <p
            className={`text-2xl font-semibold font-mono tabular-nums mt-1 ${
              totalTampered > 0 ? 'text-red-400' : 'text-[#E6EDF7]'
            }`}
          >
            {totalTampered}
          </p>
        </div>
      </div>

      {/* Search & segmented filter bar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-[#9FB0D0] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by case number, title, or description"
            aria-label="Search cases"
            className="w-full pl-9 pr-3 py-2 text-sm bg-[#111C3A] border border-[#1F2F5C] rounded-md text-[#E6EDF7] placeholder:text-[#9FB0D0]/60 focus:outline-none focus:ring-2 focus:ring-[#2563EB]/30 focus:border-[#2563EB]"
          />
        </div>

        <div
          role="tablist"
          aria-label="Filter cases by status"
          className="inline-flex items-center gap-1 p-1 bg-[#111C3A] border border-[#1F2F5C] rounded-md overflow-x-auto max-w-full"
        >
          {STATUS_OPTIONS.map((option) => (
            <button
              key={option}
              role="tab"
              aria-selected={statusFilter === option}
              onClick={() => setStatusFilter(option)}
              className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                statusFilter === option
                  ? 'bg-[#2563EB] text-white'
                  : 'text-[#9FB0D0] hover:text-[#E6EDF7] hover:bg-[#162449]'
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
          className="p-4 bg-red-950/50 border border-red-500/40 rounded-lg flex items-center justify-between gap-3 text-sm text-red-200"
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 text-red-400" />
            <span>{error}</span>
          </div>
          <button
            onClick={onRefresh}
            className="text-xs font-medium text-red-300 underline whitespace-nowrap shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      {/* Cases Table (desktop) & Stacked Rows (mobile) */}
      <div className="bg-[#111C3A] border border-[#1F2F5C] rounded-lg overflow-hidden">
        {loading ? (
          <div className="divide-y divide-[#1F2F5C]">
            {[1, 2, 3].map((row) => (
              <div key={row} className="p-4 sm:px-5 flex items-center justify-between gap-4">
                <div className="space-y-2 flex-1">
                  <div className="h-4 w-48 bg-[#1F2F5C]/60 rounded animate-pulse" />
                  <div className="h-3 w-72 max-w-full bg-[#1F2F5C]/40 rounded animate-pulse" />
                </div>
                <div className="h-4 w-20 bg-[#1F2F5C]/50 rounded animate-pulse" />
              </div>
            ))}
          </div>
        ) : filteredCases.length === 0 ? (
          <div className="px-6 py-14 text-center">
            <FolderOpen className="w-8 h-8 text-[#9FB0D0]/50 mx-auto mb-3" strokeWidth={1.5} />
            <p className="text-sm font-semibold text-[#E6EDF7]">
              {cases.length === 0 ? 'No cases recorded yet' : 'No matching cases found'}
            </p>
            <p className="text-xs text-[#9FB0D0] mt-1 max-w-sm mx-auto">
              {cases.length === 0
                ? 'Create your first investigation case to begin uploading and hashing digital evidence.'
                : 'Try adjusting your search query or switching the status filter.'}
            </p>
            {cases.length === 0 && (
              <button
                onClick={openModal}
                className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-medium rounded-md transition-colors whitespace-nowrap"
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
                  <tr className="border-b border-[#1F2F5C] bg-[#0A1128]/50 text-xs font-medium text-[#9FB0D0]">
                    <th className="py-3 px-5">Case Number</th>
                    <th className="py-3 px-4">Title</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4">Incident Date</th>
                    <th className="py-3 px-4 text-right">Evidence</th>
                    <th className="py-3 px-5 w-10"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1F2F5C] text-sm">
                  {filteredCases.map((c) => (
                    <tr
                      key={c.id}
                      onClick={() => onSelectCase(c.id)}
                      className="hover:bg-[#162449] cursor-pointer transition-colors"
                    >
                      <td className="py-3.5 px-5 font-mono text-xs font-medium text-[#E6EDF7] tabular-nums whitespace-nowrap">
                        {c.caseNumber}
                      </td>
                      <td className="py-3.5 px-4">
                        <p className="font-medium text-[#E6EDF7] line-clamp-1">{c.title}</p>
                        <p className="text-xs text-[#9FB0D0] line-clamp-1 mt-0.5">
                          {c.description}
                        </p>
                      </td>
                      <td className="py-3.5 px-4 text-xs whitespace-nowrap">
                        <span className={statusTextClass(c.status)}>{c.status}</span>
                      </td>
                      <td className="py-3.5 px-4 font-mono text-xs text-[#9FB0D0] tabular-nums whitespace-nowrap">
                        {c.incidentDate}
                      </td>
                      <td className="py-3.5 px-4 font-mono text-xs text-[#E6EDF7] tabular-nums text-right whitespace-nowrap">
                        <span>{c.evidenceCount ?? 0}</span>
                        {(c.tamperedCount ?? 0) > 0 && (
                          <span className="ml-2 inline-flex items-center gap-1 text-red-400 font-medium">
                            <AlertTriangle className="w-3.5 h-3.5" />
                            {c.tamperedCount}
                          </span>
                        )}
                      </td>
                      <td className="py-3.5 px-5 text-right text-[#9FB0D0]">
                        <ChevronRight className="w-4 h-4 inline" />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Mobile Stacked List */}
            <div className="md:hidden divide-y divide-[#1F2F5C]">
              {filteredCases.map((c) => (
                <button
                  key={c.id}
                  onClick={() => onSelectCase(c.id)}
                  className="w-full text-left p-4 hover:bg-[#162449] transition-colors flex items-start justify-between gap-3"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 text-xs text-[#9FB0D0]">
                      <span className="font-mono font-medium text-[#E6EDF7] tabular-nums">
                        {c.caseNumber}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className={statusTextClass(c.status)}>{c.status}</span>
                    </div>
                    <p className="text-sm font-semibold text-[#E6EDF7] mt-1 truncate">{c.title}</p>
                    <p className="text-xs text-[#9FB0D0] mt-1">
                      <span className="font-mono tabular-nums">{c.incidentDate}</span>
                      <span aria-hidden="true" className="mx-1.5">·</span>
                      <span className="font-mono tabular-nums">
                        {c.evidenceCount ?? 0} {(c.evidenceCount ?? 0) === 1 ? 'file' : 'files'}
                      </span>
                      {(c.tamperedCount ?? 0) > 0 && (
                        <>
                          <span aria-hidden="true" className="mx-1.5">·</span>
                          <span className="text-red-400 font-medium">
                            {c.tamperedCount} tampered
                          </span>
                        </>
                      )}
                    </p>
                  </div>
                  <ChevronRight className="w-4 h-4 text-[#9FB0D0] mt-1 shrink-0" />
                </button>
              ))}
            </div>
          </>
        )}
      </div>

      {/* Create Case Modal */}
      {showCreateModal && (
        <div
          className="fixed inset-0 z-50 bg-[#0A1128]/75 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="create-case-heading"
        >
          <div className="bg-[#111C3A] border border-[#1F2F5C] rounded-lg w-full max-w-lg max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between px-6 py-4 border-b border-[#1F2F5C]">
              <h2 id="create-case-heading" className="text-base font-semibold text-[#E6EDF7]">
                Create New Case
              </h2>
              <button
                onClick={() => setShowCreateModal(false)}
                aria-label="Close modal"
                className="p-1.5 text-[#9FB0D0] hover:text-[#E6EDF7] rounded-md hover:bg-[#162449]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateCase} className="p-6 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label
                    htmlFor="caseNumber"
                    className="block text-xs font-medium text-[#9FB0D0] mb-1.5"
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
                    className="w-full px-3 py-2 text-sm font-mono bg-[#0A1128] border border-[#1F2F5C] rounded-md text-[#E6EDF7] placeholder:text-[#9FB0D0]/50 focus:outline-none focus:ring-2 focus:ring-[#2563EB]/40 focus:border-[#2563EB]"
                  />
                </div>
                <div>
                  <label
                    htmlFor="incidentDate"
                    className="block text-xs font-medium text-[#9FB0D0] mb-1.5"
                  >
                    Incident Date
                  </label>
                  <input
                    id="incidentDate"
                    type="date"
                    required
                    value={incidentDate}
                    onChange={(e) => setIncidentDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono bg-[#0A1128] border border-[#1F2F5C] rounded-md text-[#E6EDF7] focus:outline-none focus:ring-2 focus:ring-[#2563EB]/40 focus:border-[#2563EB]"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="caseTitle"
                  className="block text-xs font-medium text-[#9FB0D0] mb-1.5"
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
                  className="w-full px-3 py-2 text-sm bg-[#0A1128] border border-[#1F2F5C] rounded-md text-[#E6EDF7] placeholder:text-[#9FB0D0]/50 focus:outline-none focus:ring-2 focus:ring-[#2563EB]/40 focus:border-[#2563EB]"
                />
              </div>

              <div>
                <label
                  htmlFor="caseStatus"
                  className="block text-xs font-medium text-[#9FB0D0] mb-1.5"
                >
                  Status
                </label>
                <select
                  id="caseStatus"
                  value={status}
                  onChange={(e) => setStatus(e.target.value as CaseStatus)}
                  className="w-full px-3 py-2 text-sm bg-[#0A1128] border border-[#1F2F5C] rounded-md text-[#E6EDF7] focus:outline-none focus:ring-2 focus:ring-[#2563EB]/40 focus:border-[#2563EB]"
                >
                  <option value="Open">Open</option>
                  <option value="Under Review">Under Review</option>
                  <option value="Closed">Closed</option>
                </select>
              </div>

              <div>
                <label
                  htmlFor="caseDescription"
                  className="block text-xs font-medium text-[#9FB0D0] mb-1.5"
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
                  className="w-full px-3 py-2 text-sm bg-[#0A1128] border border-[#1F2F5C] rounded-md text-[#E6EDF7] placeholder:text-[#9FB0D0]/50 focus:outline-none focus:ring-2 focus:ring-[#2563EB]/40 focus:border-[#2563EB] resize-y"
                />
              </div>

              {formError && (
                <div
                  role="alert"
                  className="p-3 bg-red-950/50 border border-red-500/40 rounded-md flex items-start gap-2 text-xs text-red-200"
                >
                  <AlertCircle className="w-4 h-4 shrink-0 text-red-400 mt-0.5" />
                  <span>{formError}</span>
                </div>
              )}

              <div className="flex items-center justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
                  className="px-4 py-2 text-sm font-medium text-[#9FB0D0] hover:text-[#E6EDF7] hover:bg-[#162449] rounded-md transition-colors whitespace-nowrap"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creating}
                  className="px-4 py-2 text-sm font-medium text-white bg-[#2563EB] hover:bg-[#1D4ED8] disabled:bg-[#1F2F5C] disabled:text-[#9FB0D0] rounded-md transition-colors whitespace-nowrap"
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
