'use client';

import React, { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import type { LiveProctorCandidate } from '@/lib/exam-types';
import { useProctorEvents } from './useProctorEvents';

interface ProctorMonitorClientProps {
  examId: string;
  liveEventsEnabled: boolean;
  canDeleteEvidence: boolean;
  initialData: {
    examTitle: string;
    totalMarks: number;
    candidates: LiveProctorCandidate[];
  };
}

export function ProctorMonitorClient({ examId, initialData, liveEventsEnabled, canDeleteEvidence }: ProctorMonitorClientProps) {
  const [candidates, setCandidates] = useState<LiveProctorCandidate[]>(initialData.candidates);
  const [examTitle] = useState(initialData.examTitle);
  const [isPolling, setIsPolling] = useState(true);
  const [lastRefreshed, setLastRefreshed] = useState<Date | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'IN_PROGRESS' | 'SUBMITTED' | 'DISQUALIFIED' | 'NOT_STARTED'>('ALL');
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  const [notification, setNotification] = useState<{ message: string; type: 'success' | 'error' } | null>(null);
  const { events, online } = useProctorEvents(examId, liveEventsEnabled && isPolling);
  const candidateNames = new Map(candidates.map(candidate => [candidate.attemptId, candidate.studentName]));

  const fetchLiveStatus = useCallback(async () => {
    try {
      const res = await fetch(`/api/teacher/exams/${examId}/proctor`);
      if (res.ok) {
        const data = await res.json();
        if (data && Array.isArray(data.candidates)) {
          setCandidates(data.candidates);
          setLastRefreshed(new Date());
        }
      }
    } catch (err) {
      console.error('Failed to poll proctor data:', err);
    }
  }, [examId]);

  useEffect(() => {
    if (!isPolling) return;
    const timer = setInterval(() => {
      fetchLiveStatus();
    }, 5000);
    return () => clearInterval(timer);
  }, [isPolling, fetchLiveStatus]);

  // Show temporary notification
  const showFeedback = (message: string, type: 'success' | 'error' = 'success') => {
    setNotification({ message, type });
    setTimeout(() => setNotification(null), 4000);
  };

  async function removeEvidence(id: string) {
    if (!window.confirm('Delete this saved evidence?')) return;
    setActionLoading(id);
    try {
      const response = await fetch(`/api/proctoring/evidence/${id}`, { method: 'DELETE' });
      if (!response.ok) throw new Error('Unable to delete evidence.');
      showFeedback('Evidence deleted.');
    } catch {
      showFeedback('Unable to delete evidence.', 'error');
    } finally {
      setActionLoading(null);
    }
  }

  // Time Extension
  const handleTimeExtension = async (attemptId: string, minutes: number, studentName: string) => {
    setActionLoading(`extending_${attemptId}`);
    try {
      const res = await fetch(`/api/teacher/attempts/${attemptId}/time-extension`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ extraMinutes: minutes }),
      });
      const data = await res.json();
      if (!res.ok) {
        showFeedback(data.error || 'Failed to grant time extension.', 'error');
      } else {
        showFeedback(`Granted +${minutes}m to ${studentName}. New total extra: ${data.extraMinutes}m.`);
        fetchLiveStatus();
      }
    } catch {
      showFeedback('Network error while granting time extension.', 'error');
    } finally {
      setActionLoading(null);
    }
  };

  const handleReverification = async (attemptId: string, studentName: string) => {
    setActionLoading(`reverification_${attemptId}`);
    try {
      const res = await fetch(`/api/teacher/attempts/${attemptId}/request-reverification`, {
        method: 'POST',
      });
      const data = await res.json();
      if (!res.ok) {
        showFeedback(data.error || 'Failed to request an identity check.', 'error');
        return;
      }
      showFeedback(`Requested an identity check for ${studentName}.`);
    } catch {
      showFeedback('Network error while requesting an identity check.', 'error');
    } finally {
      setActionLoading(null);
    }
  };

  // Force Submit
  const handleForceSubmit = async (attemptId: string, studentName: string) => {
    const confirmed = window.confirm(
      `Are you sure you want to FORCE-SUBMIT the examination for ${studentName}? This will immediately conclude and score their attempt.`
    );
    if (!confirmed) return;

    setActionLoading(`submitting_${attemptId}`);
    try {
      const res = await fetch(`/api/teacher/attempts/${attemptId}/force-submit`, {
        method: 'POST',
      });
      const data = await res.json();
      if (!res.ok) {
        showFeedback(data.error || 'Failed to force submit attempt.', 'error');
      } else {
        showFeedback(`Candidate ${studentName} attempt has been force-submitted.`);
        fetchLiveStatus();
      }
    } catch {
      showFeedback('Network error while force-submitting attempt.', 'error');
    } finally {
      setActionLoading(null);
    }
  };

  // Disqualify
  const handleDisqualify = async (attemptId: string, studentName: string) => {
    const reason = window.prompt(
      `DISQUALIFICATION: Enter reason for disqualifying ${studentName} (e.g., unauthorized devices, lab misconduct):`,
      'Unauthorized materials detected'
    );
    if (reason === null) return; // Cancelled

    setActionLoading(`disqualifying_${attemptId}`);
    try {
      const res = await fetch(`/api/teacher/attempts/${attemptId}/disqualify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: reason || 'Disqualified by invigilator' }),
      });
      const data = await res.json();
      if (!res.ok) {
        showFeedback(data.error || 'Failed to disqualify candidate.', 'error');
      } else {
        showFeedback(`Candidate ${studentName} has been DISQUALIFIED (Score set to 0).`, 'error');
        fetchLiveStatus();
      }
    } catch {
      showFeedback('Network error while disqualifying candidate.', 'error');
    } finally {
      setActionLoading(null);
    }
  };

  // Filter candidates
  const filteredCandidates = candidates.filter((c) => {
    if (statusFilter !== 'ALL' && c.status !== statusFilter) return false;
    if (searchQuery.trim().length > 0) {
      const q = searchQuery.toLowerCase();
      const matchName = c.studentName.toLowerCase().includes(q);
      const matchEmail = c.studentEmail.toLowerCase().includes(q);
      const matchStation = c.workstationCode?.toLowerCase().includes(q) || false;
      const matchIp = c.clientIp?.toLowerCase().includes(q) || false;
      return matchName || matchEmail || matchStation || matchIp;
    }
    return true;
  });

  // Calculate stats
  const totalEnrolled = candidates.length;
  const inProgressCount = candidates.filter((c) => c.status === 'IN_PROGRESS').length;
  const submittedCount = candidates.filter((c) => c.status === 'SUBMITTED').length;
  const disqualifiedCount = candidates.filter((c) => c.status === 'DISQUALIFIED').length;
  const totalViolations = candidates.reduce((sum, c) => sum + c.violationCount, 0);

  const formatSeconds = (sec: number) => {
    if (sec <= 0) return '00:00';
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  };

  return (
    <div className="space-y-6">
      {/* Toast Notification */}
      {notification && (
        <div
          className={`fixed top-4 right-4 z-50 rounded-lg px-4 py-3 shadow-lg text-sm font-medium transition-all ${
            notification.type === 'error'
              ? 'bg-rose-900/90 border border-rose-700 text-rose-100'
              : 'bg-emerald-900/90 border border-emerald-700 text-emerald-100'
          }`}
        >
          {notification.message}
        </div>
      )}

      {/* Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-neutral-800 pb-5">
        <div>
          <div className="flex items-center gap-3 text-xs text-neutral-400">
            <Link
              href={`/dashboard/teacher/exams/${examId}`}
              className="text-indigo-400 hover:underline"
            >
              ← Back to Exam Editor
            </Link>
            <span>•</span>
            <Link
              href={`/dashboard/teacher/exams/${examId}/submissions`}
              className="text-indigo-400 hover:underline"
            >
              Submissions
            </Link>
            <span>•</span>
            <Link
              href={`/dashboard/teacher/exams/${examId}/analytics`}
              className="text-indigo-400 hover:underline"
            >
              Analytics
            </Link>
          </div>
          <h1 className="mt-2 text-2xl font-bold text-neutral-100">
            {examTitle} — Invigilator Live Proctor
          </h1>
          <p className="text-sm text-neutral-400">
            Real-time candidate workstation surveillance, face verification checks, integrity scores & emergency controls.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <button
            onClick={() => setIsPolling(!isPolling)}
            className={`flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
              online
                ? 'bg-emerald-950/80 text-emerald-300 border border-emerald-800 hover:bg-emerald-900/50'
                : 'bg-neutral-800 text-neutral-400 border border-neutral-700 hover:bg-neutral-700'
            }`}
          >
            <span
              className={`h-2 w-2 rounded-full ${
                online ? 'bg-emerald-400' : 'bg-neutral-500'
              }`}
            />
            {!isPolling ? 'Resume updates' : online ? 'Live · Pause updates' : 'Pause updates'}
          </button>

          <button
            onClick={fetchLiveStatus}
            className="rounded-lg bg-neutral-800 px-3.5 py-2 text-xs font-semibold text-neutral-200 hover:bg-neutral-700 transition"
          >
            🔄 Refresh Now
          </button>

          <Link
            href={`/dashboard/teacher/exams/${examId}/security-events`}
            className="rounded-lg bg-neutral-800 px-3.5 py-2 text-xs font-semibold text-amber-300 hover:bg-neutral-700 transition border border-amber-500/30"
          >
            🛡️ Security Audit Log
          </Link>
        </div>
      </div>

      {/* Stats Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
        <div className="rounded-xl border border-neutral-800 bg-neutral-900/70 p-4">
          <p className="text-xs text-neutral-400 font-medium">Total Enrolled</p>
          <p className="mt-1 text-2xl font-bold text-neutral-100">{totalEnrolled}</p>
        </div>
        <div className="rounded-xl border border-blue-900/40 bg-blue-950/20 p-4">
          <p className="text-xs text-blue-300 font-medium">In Progress</p>
          <p className="mt-1 text-2xl font-bold text-blue-400">{inProgressCount}</p>
        </div>
        <div className="rounded-xl border border-emerald-900/40 bg-emerald-950/20 p-4">
          <p className="text-xs text-emerald-300 font-medium">Completed / Submitted</p>
          <p className="mt-1 text-2xl font-bold text-emerald-400">{submittedCount}</p>
        </div>
        <div className="rounded-xl border border-rose-900/40 bg-rose-950/20 p-4">
          <p className="text-xs text-rose-300 font-medium">Disqualified</p>
          <p className="mt-1 text-2xl font-bold text-rose-400">{disqualifiedCount}</p>
        </div>
        <div className="rounded-xl border border-amber-900/40 bg-amber-950/20 p-4">
          <p className="text-xs text-amber-300 font-medium">Total Violations Logged</p>
          <p className="mt-1 text-2xl font-bold text-amber-400">{totalViolations}</p>
        </div>
      </div>

      {/* Filter and Search Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-neutral-800 bg-neutral-900 p-4">
        <div className="flex flex-wrap items-center gap-2">
          {(['ALL', 'IN_PROGRESS', 'SUBMITTED', 'DISQUALIFIED', 'NOT_STARTED'] as const).map((s) => (
            <button
              key={s}
              onClick={() => setStatusFilter(s)}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                statusFilter === s
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : 'bg-neutral-800 text-neutral-300 hover:bg-neutral-700'
              }`}
            >
              {s.replace('_', ' ')}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-3">
          <input
            type="text"
            placeholder="Search candidate, station, IP..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="rounded-lg border border-neutral-700 bg-neutral-800 px-3 py-1.5 text-xs text-neutral-200 placeholder-neutral-500 focus:border-indigo-500 focus:outline-none"
          />
          {lastRefreshed && (
            <span className="text-xs text-neutral-500">
              Updated: {lastRefreshed.toLocaleTimeString()}
            </span>
          )}
        </div>
      </div>

      {liveEventsEnabled && (
        <section aria-label="Recent proctoring observations" className="rounded-xl border border-neutral-800 bg-neutral-900 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-semibold text-neutral-100">Recent observations</h2>
            <span role="status" className="text-xs text-neutral-400">
              {!isPolling ? 'Updates paused' : online ? 'Live' : 'Refreshing from history'}
            </span>
          </div>
          {events.length ? (
            <ol className="mt-3 max-h-72 divide-y divide-neutral-800 overflow-y-auto">
              {events.map(event => (
                <li key={event.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 py-2 text-sm">
                  <time dateTime={event.serverCreatedAt} className="text-xs tabular-nums text-neutral-400">
                    {new Date(event.serverCreatedAt).toLocaleTimeString()}
                  </time>
                  <span className="font-medium text-neutral-100">{candidateNames.get(event.attemptId) || 'Candidate'}</span>
                  <span className="text-neutral-300">
                    {event.eventType.replaceAll('_', ' ').toLowerCase()}{event.recovered ? ' · cleared' : ''}
                  </span>
                  <span className="text-xs text-neutral-400">{event.severity.toLowerCase()}</span>
                  {event.evidenceId && (
                    <>
                      <a href={`/api/proctoring/evidence/${event.evidenceId}`} target="_blank" rel="noreferrer"
                        className="text-xs text-indigo-300 hover:underline">View evidence</a>
                      {canDeleteEvidence && (
                        <button type="button" className="text-xs text-rose-300 hover:underline"
                          disabled={actionLoading !== null}
                          onClick={() => void removeEvidence(event.id)}>Delete evidence</button>
                      )}
                    </>
                  )}
                </li>
              ))}
            </ol>
          ) : (
            <p className="mt-2 text-sm text-neutral-400">No observations recorded.</p>
          )}
        </section>
      )}

      {/* Candidates Table */}
      {filteredCandidates.length === 0 ? (
        <div className="rounded-xl border border-neutral-800 bg-neutral-900/50 p-12 text-center text-neutral-400">
          No candidates match the selected filters or enrollment criteria.
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-neutral-800 bg-neutral-900">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-neutral-800 bg-neutral-950/70 text-xs text-neutral-400 uppercase">
              <tr>
                <th className="px-4 py-3">Candidate</th>
                <th className="px-4 py-3">Workstation / LAN IP</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Progress</th>
                <th className="px-4 py-3">Remaining Time</th>
                <th className="px-4 py-3">Face Verification</th>
                <th className="px-4 py-3">Integrity & Violations</th>
                <th className="px-4 py-3 text-right">Invigilator Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-800/60 font-sans">
              {filteredCandidates.map((candidate) => {
                const isDisq = candidate.status === 'DISQUALIFIED';
                const isWorking = candidate.status === 'IN_PROGRESS';
                const isSub = candidate.status === 'SUBMITTED';

                // Integrity badge styling
                const score = candidate.integrityScore;
                const scoreColor =
                  score >= 80
                    ? 'text-emerald-400 bg-emerald-950/50 border-emerald-800'
                    : score >= 50
                    ? 'text-amber-400 bg-amber-950/50 border-amber-800'
                    : 'text-rose-400 bg-rose-950/50 border-rose-800';

                return (
                  <tr
                    key={candidate.studentId}
                    className={`hover:bg-neutral-800/40 transition ${
                      isDisq ? 'bg-rose-950/20' : ''
                    }`}
                  >
                    {/* Candidate Identity */}
                    <td className="px-4 py-3.5">
                      <div className="font-medium text-neutral-100">{candidate.studentName}</div>
                      <div className="text-xs text-neutral-400">{candidate.studentEmail}</div>
                    </td>

                    {/* Workstation & LAN IP */}
                    <td className="px-4 py-3.5">
                      <div className="flex items-center gap-1.5 text-xs font-mono">
                        <span className="font-semibold text-neutral-300">
                          {candidate.workstationCode || 'No Station'}
                        </span>
                      </div>
                      <div className="text-xs text-neutral-500 font-mono">
                        {candidate.clientIp || '—'}
                      </div>
                    </td>

                    {/* Status */}
                    <td className="px-4 py-3.5">
                      <span
                        className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                          isDisq
                            ? 'bg-rose-900/60 text-rose-300 border border-rose-700'
                            : isWorking
                            ? 'bg-blue-900/60 text-blue-300 border border-blue-700'
                            : isSub
                            ? 'bg-emerald-900/60 text-emerald-300 border border-emerald-700'
                            : 'bg-neutral-800 text-neutral-400'
                        }`}
                      >
                        {isWorking && <span className="h-1.5 w-1.5 rounded-full bg-blue-400 animate-pulse" />}
                        {candidate.status.replace('_', ' ')}
                      </span>
                    </td>

                    {/* Progress */}
                    <td className="px-4 py-3.5">
                      <div className="text-xs font-medium text-neutral-200">
                        {candidate.answeredCount} / {candidate.totalQuestions} {candidate.adaptive ? 'max items' : 'Qs'}
                      </div>
                      <div className="mt-1 h-1.5 w-24 rounded-full bg-neutral-800 overflow-hidden">
                        <div
                          className="h-full bg-indigo-500 rounded-full transition-all duration-300"
                          style={{
                            width: `${
                              candidate.totalQuestions > 0
                                ? (candidate.answeredCount / candidate.totalQuestions) * 100
                                : 0
                            }%`,
                          }}
                        />
                      </div>
                    </td>

                    {/* Remaining Time */}
                    <td className="px-4 py-3.5">
                      {isWorking ? (
                        <span
                          className={`font-mono font-semibold text-xs ${
                            candidate.remainingSeconds < 300
                              ? 'text-rose-400 animate-pulse'
                              : 'text-neutral-200'
                          }`}
                        >
                          ⏱️ {formatSeconds(candidate.remainingSeconds)}
                        </span>
                      ) : (
                        <span className="text-xs text-neutral-500">—</span>
                      )}
                    </td>

                    {/* Face Verification */}
                    <td className="px-4 py-3.5">
                      <span
                        className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-xs font-medium ${
                          candidate.faceStatus === 'MATCH' || candidate.faceStatus === 'VERIFIED'
                            ? 'bg-emerald-950/70 text-emerald-400 border border-emerald-800'
                            : candidate.faceStatus === 'MISMATCH'
                            ? 'bg-rose-950/70 text-rose-400 border border-rose-800'
                            : 'bg-neutral-800 text-neutral-400'
                        }`}
                      >
                        {candidate.faceStatus === 'MATCH' || candidate.faceStatus === 'VERIFIED'
                          ? '✅ Verified'
                          : candidate.faceStatus === 'MISMATCH'
                          ? '❌ Face Mismatch'
                          : candidate.faceStatus === 'UNCERTAIN'
                          ? 'Needs review'
                          : '⚪ Unverified'}
                      </span>
                    </td>

                    {/* Integrity Score & Violations */}
                    <td className="px-4 py-3.5">
                      <div className="flex items-center gap-2">
                        <span
                          className={`rounded border px-1.5 py-0.5 text-xs font-mono font-bold ${scoreColor}`}
                        >
                          {score}%
                        </span>
                        {candidate.violationCount > 0 ? (
                          <span className="text-xs font-semibold text-amber-400">
                            ⚠️ {candidate.violationCount} alerts
                          </span>
                        ) : (
                          <span className="text-xs text-neutral-500">Clean</span>
                        )}
                      </div>
                    </td>

                    {/* Actions */}
                    <td className="px-4 py-3.5 text-right">
                      {candidate.attemptId ? (
                        <div className="flex items-center justify-end gap-1.5">
                          {isWorking && (
                            <>
                              <button
                                onClick={() =>
                                  handleReverification(candidate.attemptId!, candidate.studentName)
                                }
                                disabled={actionLoading !== null}
                                className="rounded bg-neutral-800 px-2 py-1 text-xs font-medium text-indigo-300 hover:bg-neutral-700 disabled:opacity-50"
                              >
                                Request identity check
                              </button>
                              <button
                                onClick={() =>
                                  handleTimeExtension(candidate.attemptId!, 5, candidate.studentName)
                                }
                                disabled={actionLoading !== null}
                                title="Grant 5 extra minutes"
                                className="rounded bg-neutral-800 px-2 py-1 text-xs font-medium text-indigo-300 hover:bg-neutral-700 disabled:opacity-50"
                              >
                                +5m
                              </button>
                              <button
                                onClick={() =>
                                  handleTimeExtension(candidate.attemptId!, 15, candidate.studentName)
                                }
                                disabled={actionLoading !== null}
                                title="Grant 15 extra minutes"
                                className="rounded bg-neutral-800 px-2 py-1 text-xs font-medium text-indigo-300 hover:bg-neutral-700 disabled:opacity-50"
                              >
                                +15m
                              </button>
                              <button
                                onClick={() =>
                                  handleForceSubmit(candidate.attemptId!, candidate.studentName)
                                }
                                disabled={actionLoading !== null}
                                title="Emergency force submit"
                                className="rounded bg-neutral-800 px-2 py-1 text-xs font-medium text-amber-300 hover:bg-neutral-700 disabled:opacity-50"
                              >
                                Submit
                              </button>
                            </>
                          )}

                          {!isDisq && (
                            <button
                              onClick={() =>
                                handleDisqualify(candidate.attemptId!, candidate.studentName)
                              }
                              disabled={actionLoading !== null}
                              title="Disqualify for misconduct"
                              className="rounded bg-rose-950/60 border border-rose-800 px-2 py-1 text-xs font-medium text-rose-300 hover:bg-rose-900 disabled:opacity-50"
                            >
                              Disqualify
                            </button>
                          )}

                          <Link
                            href={`/dashboard/teacher/attempts/${candidate.attemptId}/security-events`}
                            title="Inspect Candidate Audit Log"
                            className="rounded bg-neutral-800 px-2 py-1 text-xs font-medium text-neutral-300 hover:bg-neutral-700"
                          >
                            Audit
                          </Link>
                        </div>
                      ) : (
                        <span className="text-xs text-neutral-500 italic">Not Started</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
