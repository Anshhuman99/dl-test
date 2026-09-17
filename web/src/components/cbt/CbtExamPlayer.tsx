'use client';

import { useEffect, useState, useCallback, useRef } from 'react';
import { useRouter } from 'next/navigation';
import type { AttemptDetail, OptionLabel, StudentSavedAnswer, SecurityEventType } from '@/lib/exam-types';
import { Confirmation } from '../exams/AuthoringControls';

export function CbtExamPlayer({ initialAttempt }: { initialAttempt: AttemptDetail }) {
  const router = useRouter();
  const attempt = initialAttempt;
  const [currentIdx, setCurrentIdx] = useState(0);
  const [answers, setAnswers] = useState<Record<string, StudentSavedAnswer>>(initialAttempt.answers);
  const [remainingSeconds, setRemainingSeconds] = useState(initialAttempt.remainingSeconds);
  const [submitting, setSubmitting] = useState(false);
  const [savingAnswer, setSavingAnswer] = useState(false);
  const [showSubmitConfirm, setShowSubmitConfirm] = useState(false);
  const [error, setError] = useState('');
  const [securityWarning, setSecurityWarning] = useState<string | null>(null);
  const [integrityScore, setIntegrityScore] = useState<number>(100);
  const lastBlurRef = useRef<number>(0);

  const questions = attempt.questions;
  const currentQ = questions[currentIdx];

  // Report security event to server
  const reportSecurityEvent = useCallback(
    async (eventType: SecurityEventType, details: Record<string, unknown> = {}) => {
      try {
        const res = await fetch(`/api/student/attempts/${attempt.id}/security-events`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ eventType, details }),
        });
        if (res.ok) {
          const data = await res.json();
          if (data.integrityScore !== undefined) {
            setIntegrityScore(data.integrityScore);
          }
          if (eventType !== 'HEARTBEAT') {
            setSecurityWarning(
              `Security Incident Logged: ${eventType.replace(/_/g, ' ')}. Integrity Score: ${data.integrityScore}%.`
            );
          }
        }
      } catch {
        // Suppress client network errors during security reporting
      }
    },
    [attempt.id]
  );

  // Setup security listeners
  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        const now = Date.now();
        if (now - lastBlurRef.current > 3000) {
          lastBlurRef.current = now;
          reportSecurityEvent('TAB_BLUR', { reason: 'visibility_hidden' });
        }
      }
    };

    const handleBlur = () => {
      const now = Date.now();
      if (now - lastBlurRef.current > 3000) {
        lastBlurRef.current = now;
        reportSecurityEvent('TAB_BLUR', { reason: 'window_blur' });
      }
    };

    const handleFullscreen = () => {
      if (!document.fullscreenElement) {
        reportSecurityEvent('FULLSCREEN_EXIT');
      }
    };

    const handleCopy = (e: ClipboardEvent) => {
      e.preventDefault();
      reportSecurityEvent('CLIPBOARD_COPY');
    };

    const handlePaste = (e: ClipboardEvent) => {
      e.preventDefault();
      reportSecurityEvent('CLIPBOARD_PASTE');
    };

    const handleContextMenu = (e: MouseEvent) => {
      e.preventDefault();
      reportSecurityEvent('CONTEXT_MENU');
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (
        e.key === 'F12' ||
        (e.ctrlKey && e.shiftKey && (e.key === 'I' || e.key === 'J' || e.key === 'C'))
      ) {
        e.preventDefault();
        reportSecurityEvent('RESTRICTED_KEY', { key: e.key });
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('blur', handleBlur);
    document.addEventListener('fullscreenchange', handleFullscreen);
    document.addEventListener('copy', handleCopy);
    document.addEventListener('paste', handlePaste);
    document.addEventListener('contextmenu', handleContextMenu);
    window.addEventListener('keydown', handleKeyDown);

    const heartbeatInterval = setInterval(() => {
      reportSecurityEvent('HEARTBEAT', { focused: document.hasFocus() });
    }, 30000);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('blur', handleBlur);
      document.removeEventListener('fullscreenchange', handleFullscreen);
      document.removeEventListener('copy', handleCopy);
      document.removeEventListener('paste', handlePaste);
      document.removeEventListener('contextmenu', handleContextMenu);
      window.removeEventListener('keydown', handleKeyDown);
      clearInterval(heartbeatInterval);
    };
  }, [reportSecurityEvent]);

  // Auto-submit when time expires
  const handleAutoSubmit = useCallback(async () => {
    setSubmitting(true);
    try {
      await fetch(`/api/student/attempts/${attempt.id}/submit`, {
        method: 'POST',
      });
      router.push(`/dashboard/student/cbt/${attempt.id}/result`);
    } catch {
      router.push(`/dashboard/student/cbt/${attempt.id}/result`);
    }
  }, [attempt.id, router]);

  // Timer countdown
  useEffect(() => {
    if (remainingSeconds <= 0) return;

    const interval = setInterval(() => {
      setRemainingSeconds((prev) => {
        if (prev <= 1) {
          clearInterval(interval);
          handleAutoSubmit();
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    return () => clearInterval(interval);
  }, [remainingSeconds, handleAutoSubmit]);

  // Format timer HH:MM:SS
  const formatTime = (secs: number) => {
    const h = Math.floor(secs / 3600);
    const m = Math.floor((secs % 3600) / 60);
    const s = secs % 60;
    const pad = (n: number) => String(n).padStart(2, '0');
    return h > 0 ? `${pad(h)}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
  };

  // Save or Update an option selection
  const handleSelectOption = async (optionId: string, label: OptionLabel) => {
    if (!currentQ) return;
    setSavingAnswer(true);
    setError('');

    const isFlagged = Boolean(answers[currentQ.id]?.isFlagged);

    try {
      const res = await fetch(`/api/student/attempts/${attempt.id}/answers`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          questionId: currentQ.id,
          selectedOptionId: optionId,
          isFlagged,
        }),
      });

      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || 'Failed to save answer.');
      }

      setAnswers((prev) => ({
        ...prev,
        [currentQ.id]: {
          questionId: currentQ.id,
          selectedOptionId: optionId,
          selectedLabel: label,
          isFlagged,
        },
      }));
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Error saving answer.');
    } finally {
      setSavingAnswer(false);
    }
  };

  // Clear answer
  const handleClearAnswer = async () => {
    if (!currentQ) return;
    setSavingAnswer(true);
    setError('');

    const isFlagged = Boolean(answers[currentQ.id]?.isFlagged);

    try {
      const res = await fetch(`/api/student/attempts/${attempt.id}/answers`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          questionId: currentQ.id,
          selectedOptionId: null,
          isFlagged,
        }),
      });

      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || 'Failed to clear answer.');
      }

      setAnswers((prev) => ({
        ...prev,
        [currentQ.id]: {
          questionId: currentQ.id,
          selectedOptionId: null,
          selectedLabel: null,
          isFlagged,
        },
      }));
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Error clearing answer.');
    } finally {
      setSavingAnswer(false);
    }
  };

  // Toggle flag / review
  const handleToggleFlag = async () => {
    if (!currentQ) return;
    setSavingAnswer(true);
    setError('');

    const currentAns = answers[currentQ.id];
    const newFlagged = !Boolean(currentAns?.isFlagged);

    try {
      const res = await fetch(`/api/student/attempts/${attempt.id}/answers`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          questionId: currentQ.id,
          selectedOptionId: currentAns?.selectedOptionId || null,
          isFlagged: newFlagged,
        }),
      });

      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || 'Failed to update flag.');
      }

      setAnswers((prev) => ({
        ...prev,
        [currentQ.id]: {
          questionId: currentQ.id,
          selectedOptionId: currentAns?.selectedOptionId || null,
          selectedLabel: currentAns?.selectedLabel || null,
          isFlagged: newFlagged,
        },
      }));
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Error updating flag.');
    } finally {
      setSavingAnswer(false);
    }
  };

  // Manual Submit
  const handleManualSubmit = async () => {
    setSubmitting(true);
    setError('');
    try {
      const res = await fetch(`/api/student/attempts/${attempt.id}/submit`, {
        method: 'POST',
      });
      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || 'Failed to submit examination.');
      }
      router.push(`/dashboard/student/cbt/${attempt.id}/result`);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Error submitting examination.');
      setSubmitting(false);
      setShowSubmitConfirm(false);
    }
  };

  // Stats calculation
  const totalQuestions = questions.length;
  let answeredCount = 0;
  let flaggedCount = 0;

  for (const q of questions) {
    const ans = answers[q.id];
    if (ans?.selectedOptionId) answeredCount += 1;
    if (ans?.isFlagged) flaggedCount += 1;
  }
  const unansweredCount = totalQuestions - answeredCount;

  return (
    <div className="min-h-screen bg-neutral-950 text-neutral-100 flex flex-col font-sans select-none">
      {/* CBT Header */}
      <header className="border-b border-neutral-800 bg-neutral-900/80 backdrop-blur px-6 py-3 sticky top-0 z-20">
        <div className="max-w-7xl mx-auto flex items-center justify-between gap-4">
          <div>
            <h1 className="text-base font-bold text-neutral-100">{attempt.examTitle}</h1>
            <p className="text-xs text-neutral-400">
              Total Marks: {attempt.totalMarks} · Duration: {attempt.durationMinutes} Mins · Negative Marking: -{attempt.negativeMarking}
            </p>
          </div>

          <div className="flex items-center gap-6">
            {/* Countdown timer */}
            <div className="flex items-center gap-2 rounded-lg bg-neutral-950 border border-neutral-800 px-4 py-1.5">
              <span className="text-xs text-neutral-400 uppercase font-semibold">Time Remaining:</span>
              <span
                className={`font-mono font-bold text-lg ${
                  remainingSeconds < 300 ? 'text-rose-400 animate-pulse' : 'text-emerald-400'
                }`}
              >
                {formatTime(remainingSeconds)}
              </span>
            </div>

            {/* Integrity Score Badge */}
            <div className="hidden sm:flex items-center gap-1.5 rounded-lg bg-neutral-950 border border-neutral-800 px-3 py-1.5 text-xs">
              <span className="text-neutral-400">Integrity:</span>
              <span
                className={`font-mono font-bold ${
                  integrityScore >= 80
                    ? 'text-emerald-400'
                    : integrityScore >= 50
                    ? 'text-amber-400'
                    : 'text-rose-400 animate-pulse'
                }`}
              >
                {integrityScore}%
              </span>
            </div>

            <button
              type="button"
              className="rounded-lg bg-rose-600 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-500 transition shadow cursor-pointer"
              disabled={submitting}
              onClick={() => setShowSubmitConfirm(true)}
            >
              Submit Exam
            </button>
          </div>
        </div>
      </header>

      {/* Security Incident Warning Banner */}
      {securityWarning && (
        <div className="bg-rose-950/90 border-b border-rose-800 px-6 py-2.5 text-xs font-semibold text-rose-200 flex items-center justify-between z-10 sticky top-14">
          <div className="flex items-center gap-2">
            <span className="text-base">⚠️</span>
            <span>{securityWarning}</span>
          </div>
          <button
            type="button"
            onClick={() => setSecurityWarning(null)}
            className="text-rose-300 hover:text-white px-2 py-0.5 rounded border border-rose-800 bg-rose-900/50"
          >
            Acknowledge
          </button>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 max-w-7xl w-full mx-auto p-6 grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left / Main Question Area (8 cols) */}
        <main className="lg:col-span-8 flex flex-col justify-between rounded-xl border border-neutral-800 bg-neutral-900 p-6 space-y-6">
          {error && (
            <div role="alert" className="rounded-lg border border-rose-800 bg-rose-950/40 p-3 text-sm text-rose-200">
              {error}
            </div>
          )}

          {currentQ ? (
            <div className="space-y-6 flex-1">
              <div className="flex items-center justify-between border-b border-neutral-800 pb-3">
                <span className="font-bold text-neutral-200">
                  Question {currentQ.position} of {totalQuestions}
                </span>
                <div className="flex items-center gap-3">
                  <span className="rounded bg-neutral-800 px-2.5 py-1 text-xs text-neutral-300">
                    +{currentQ.marks} Marks
                  </span>
                  {attempt.negativeMarking > 0 && (
                    <span className="rounded bg-neutral-800 px-2.5 py-1 text-xs text-rose-400">
                      -{attempt.negativeMarking} Negative
                    </span>
                  )}
                  {answers[currentQ.id]?.isFlagged && (
                    <span className="rounded bg-amber-950 border border-amber-800 px-2.5 py-1 text-xs text-amber-300 font-semibold">
                      Marked for Review
                    </span>
                  )}
                </div>
              </div>

              {/* Question Text */}
              <div className="text-base text-neutral-100 whitespace-pre-wrap leading-relaxed">
                {currentQ.text}
              </div>

              {/* MCQ Options */}
              <div className="space-y-3 pt-2">
                {currentQ.options.map((opt) => {
                  const isSelected = answers[currentQ.id]?.selectedOptionId === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      disabled={savingAnswer}
                      onClick={() => handleSelectOption(opt.id, opt.label)}
                      className={`w-full text-left flex items-center gap-4 rounded-xl border p-4 transition cursor-pointer ${
                        isSelected
                          ? 'border-indigo-500 bg-indigo-950/40 text-neutral-100 ring-2 ring-indigo-500'
                          : 'border-neutral-800 bg-neutral-950/80 text-neutral-300 hover:border-neutral-700 hover:bg-neutral-800/40'
                      }`}
                    >
                      <span
                        className={`w-8 h-8 rounded-full flex items-center justify-center font-bold text-sm shrink-0 border ${
                          isSelected
                            ? 'bg-indigo-600 border-indigo-500 text-white'
                            : 'border-neutral-700 bg-neutral-800 text-neutral-300'
                        }`}
                      >
                        {opt.label}
                      </span>
                      <span className="text-sm font-medium">{opt.text}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : (
            <p className="text-neutral-400">No question selected.</p>
          )}

          {/* Bottom Action Controls */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-neutral-800 pt-4">
            <div className="flex items-center gap-2">
              <button
                type="button"
                className="rounded-lg border border-neutral-700 px-4 py-2 text-sm font-medium hover:bg-neutral-800 text-neutral-300 transition cursor-pointer disabled:opacity-40"
                disabled={!answers[currentQ?.id]?.selectedOptionId || savingAnswer}
                onClick={handleClearAnswer}
              >
                Clear Response
              </button>
              <button
                type="button"
                className={`rounded-lg border px-4 py-2 text-sm font-medium transition cursor-pointer ${
                  answers[currentQ?.id]?.isFlagged
                    ? 'border-amber-600 bg-amber-950/40 text-amber-300'
                    : 'border-neutral-700 text-neutral-300 hover:bg-neutral-800'
                }`}
                disabled={savingAnswer}
                onClick={handleToggleFlag}
              >
                {answers[currentQ?.id]?.isFlagged ? '★ Marked for Review' : '☆ Mark for Review'}
              </button>
            </div>

            <div className="flex items-center gap-3">
              <button
                type="button"
                className="rounded-lg border border-neutral-700 px-5 py-2 text-sm font-medium hover:bg-neutral-800 disabled:opacity-40 cursor-pointer"
                disabled={currentIdx === 0}
                onClick={() => setCurrentIdx((i) => Math.max(0, i - 1))}
              >
                ← Previous
              </button>
              <button
                type="button"
                className="rounded-lg bg-indigo-600 px-5 py-2 text-sm font-medium text-white hover:bg-indigo-500 disabled:opacity-40 cursor-pointer"
                disabled={currentIdx === totalQuestions - 1}
                onClick={() => setCurrentIdx((i) => Math.min(totalQuestions - 1, i + 1))}
              >
                Next →
              </button>
            </div>
          </div>
        </main>

        {/* Right / Question Palette Sidebar (4 cols) */}
        <aside className="lg:col-span-4 rounded-xl border border-neutral-800 bg-neutral-900 p-6 space-y-6">
          <h2 className="text-sm font-bold uppercase tracking-wider text-neutral-300">
            Question Palette
          </h2>

          {/* Legend */}
          <div className="grid grid-cols-2 gap-2 text-xs">
            <div className="flex items-center gap-2">
              <div className="w-3 h-3 rounded-full bg-emerald-500" />
              <span className="text-neutral-400">Answered ({answeredCount})</span>
            </div>
            <div className="flex items-center gap-2">
              <div className="w-3 h-3 rounded-full bg-neutral-800 border border-neutral-700" />
              <span className="text-neutral-400">Not Answered ({unansweredCount})</span>
            </div>
            <div className="flex items-center gap-2">
              <div className="w-3 h-3 rounded-full bg-amber-500" />
              <span className="text-neutral-400">Review Flagged ({flaggedCount})</span>
            </div>
            <div className="flex items-center gap-2">
              <div className="w-3 h-3 rounded-full ring-2 ring-indigo-400" />
              <span className="text-neutral-400">Current Question</span>
            </div>
          </div>

          {/* Palette Grid */}
          <div className="grid grid-cols-5 gap-2 pt-2 max-h-[350px] overflow-y-auto pr-1">
            {questions.map((q, idx) => {
              const ans = answers[q.id];
              const isAnswered = Boolean(ans?.selectedOptionId);
              const isFlagged = Boolean(ans?.isFlagged);
              const isCurrent = idx === currentIdx;

              let colorClass = 'bg-neutral-800/80 text-neutral-300 hover:bg-neutral-700';
              if (isFlagged) {
                colorClass = 'bg-amber-600/80 text-white font-bold hover:bg-amber-500';
              } else if (isAnswered) {
                colorClass = 'bg-emerald-600 text-white font-bold hover:bg-emerald-500';
              }

              return (
                <button
                  key={q.id}
                  type="button"
                  onClick={() => setCurrentIdx(idx)}
                  className={`h-11 rounded-lg text-xs font-semibold flex items-center justify-center transition cursor-pointer ${colorClass} ${
                    isCurrent ? 'ring-2 ring-indigo-400 ring-offset-2 ring-offset-neutral-900 scale-105' : ''
                  }`}
                >
                  {q.position}
                </button>
              );
            })}
          </div>

          <div className="border-t border-neutral-800 pt-4">
            <button
              type="button"
              className="w-full rounded-lg bg-rose-600 py-2.5 text-sm font-semibold text-white hover:bg-rose-500 transition shadow cursor-pointer"
              disabled={submitting}
              onClick={() => setShowSubmitConfirm(true)}
            >
              Submit Examination
            </button>
          </div>
        </aside>
      </div>

      {/* Submit Confirmation Modal */}
      {showSubmitConfirm && (
        <Confirmation
          title="Submit Examination?"
          confirmLabel="Yes, Submit Now"
          busy={submitting}
          error={error}
          onCancel={() => setShowSubmitConfirm(false)}
          onConfirm={handleManualSubmit}
        >
          <div className="space-y-3">
            <p>Are you sure you want to finish and submit your examination?</p>
            <div className="rounded-lg border border-neutral-800 bg-neutral-950 p-3 space-y-1.5 text-xs">
              <div className="flex justify-between">
                <span className="text-neutral-400">Total Questions:</span>
                <span className="font-semibold text-neutral-200">{totalQuestions}</span>
              </div>
              <div className="flex justify-between text-emerald-400">
                <span>Answered:</span>
                <span className="font-semibold">{answeredCount}</span>
              </div>
              <div className="flex justify-between text-rose-400">
                <span>Unanswered:</span>
                <span className="font-semibold">{unansweredCount}</span>
              </div>
              <div className="flex justify-between text-amber-400">
                <span>Marked for Review:</span>
                <span className="font-semibold">{flaggedCount}</span>
              </div>
            </div>
            <p className="text-xs text-neutral-400">
              Once submitted, your answers will be evaluated and locked permanently.
            </p>
          </div>
        </Confirmation>
      )}
    </div>
  );
}
