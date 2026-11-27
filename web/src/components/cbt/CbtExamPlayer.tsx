'use client';

import { useEffect, useState, useCallback, useRef } from 'react';
import { useRouter } from 'next/navigation';
import type { AttemptDetail, OptionLabel, StudentSavedAnswer, SecurityEventType } from '@/lib/exam-types';
import { Confirmation } from '../exams/AuthoringControls';
import { FaceReverificationPrompt } from './FaceReverificationPrompt';
import { WebcamObservation } from './WebcamObservation';
import type { EvidenceMode } from '@/lib/biometric-privacy';

import { readPendingAnswers, writePendingAnswers, type QueuedAnswerAction } from '@/lib/pending-answers';

export function CbtExamPlayer({ initialAttempt, webcamIntervalMs, webcamEvidenceMode }: {
  initialAttempt: AttemptDetail;
  webcamIntervalMs?: number | null;
  webcamEvidenceMode?: EvidenceMode;
}) {
  const router = useRouter();
  const [advancedAttempt, setAdvancedAttempt] = useState<AttemptDetail | null>(null);
  const attempt = advancedAttempt && advancedAttempt.status === 'IN_PROGRESS' &&
    initialAttempt.status === 'IN_PROGRESS' && !initialAttempt.isDisqualified &&
    (advancedAttempt.adaptive?.answered ?? 0) > (initialAttempt.adaptive?.answered ?? 0)
    ? advancedAttempt : initialAttempt;
  const adaptive = attempt.adaptive;
  const isAdaptive = Boolean(adaptive);
  const committingAdaptive = useRef(false);
  const [currentIdx, setCurrentIdx] = useState(0);
  const [answers, setAnswers] = useState<Record<string, StudentSavedAnswer>>(initialAttempt.answers);
  const [remainingSeconds, setRemainingSeconds] = useState(initialAttempt.remainingSeconds);
  const [submitting, setSubmitting] = useState(false);
  const [showSubmitConfirm, setShowSubmitConfirm] = useState(false);
  const [showShortcutsModal, setShowShortcutsModal] = useState(false);
  const [error, setError] = useState('');
  const [securityWarning, setSecurityWarning] = useState<string | null>(null);
  const [integrityScore, setIntegrityScore] = useState<number>(100);

  // Network & Persistence State
  const [isOnline, setIsOnline] = useState<boolean>(true);
  const [isSyncing, setIsSyncing] = useState<boolean>(false);
  const [pendingQueueCount, setPendingQueueCount] = useState(0);
  const pendingQueue = useRef<QueuedAnswerAction[]>([]);
  const queueReady = useRef<Promise<void> | null>(null);
  const pendingWrite = useRef<Promise<void> | null>(null);
  const syncInProgress = useRef<Promise<void> | null>(null);
  const submittingRef = useRef(false);
  const attemptLocked = useRef(false);
  const lastBlurRef = useRef<number>(0);
  const monitoringStream = useRef<MediaStream | null>(null);

  const questions = attempt.questions;
  const currentQ = questions[currentIdx];

  const persistPending = useCallback((queue: QueuedAnswerAction[]) => {
    pendingQueue.current = queue;
    const write = writePendingAnswers(attempt.id, queue);
    pendingWrite.current = write;
    return write.then(() => {
      if (pendingWrite.current === write) setPendingQueueCount(queue.length);
    });
  }, [attempt.id]);

  const lockAttempt = useCallback((message: string) => {
    if (attemptLocked.current) return;
    attemptLocked.current = true;
    setError(message);
    router.refresh();
  }, [router]);

  const flushPendingQueue = useCallback(() => {
    if (syncInProgress.current) return syncInProgress.current;
    if (attemptLocked.current || !navigator.onLine || !pendingQueue.current.length) return;

    const sync = async () => {
      setIsSyncing(true);
      try {
        while (!attemptLocked.current && navigator.onLine) {
          const write = pendingWrite.current;
          await write;
          if (write !== pendingWrite.current) continue;
          const [action] = pendingQueue.current;
          if (!action) return;
          const res = await fetch(`/api/student/attempts/${attempt.id}/answers`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              questionId: action.questionId,
              selectedOptionId: action.selectedOptionId,
              isFlagged: action.isFlagged,
            }),
          });
          if (!res.ok) {
            if (res.status === 403) {
              const data = await res.json().catch(() => ({}));
              lockAttempt(data.error || 'Examination expired or locked.');
            }
            return;
          }
          // A newer selection for this question may have arrived during the request.
          await persistPending(pendingQueue.current.filter(item => item !== action));
        }
      } catch {
        // The next online event or retry will drain the persisted queue.
      } finally {
        setIsSyncing(false);
      }
    };

    syncInProgress.current = sync().finally(() => { syncInProgress.current = null; });
    return syncInProgress.current;
  }, [attempt.id, lockAttempt, persistPending]);

  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      if (!isAdaptive) void flushPendingQueue();
    };
    const handleOffline = () => setIsOnline(false);
    let active = true;
    const restore = async () => {
      const queued = isAdaptive ? [] : await readPendingAnswers(attempt.id);
      if (!active) return;
      pendingQueue.current = queued;
      setPendingQueueCount(queued.length);
      if (queued.length) {
        setAnswers(previous => ({ ...previous, ...Object.fromEntries(queued.map(action => [
          action.questionId, {
            questionId: action.questionId,
            selectedOptionId: action.selectedOptionId,
            selectedLabel: action.selectedLabel,
            isFlagged: action.isFlagged,
          },
        ])) }));
      }
      if (navigator.onLine) handleOnline();
      else handleOffline();
    };
    queueReady.current = restore();
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    const syncInterval = isAdaptive ? undefined : setInterval(() => void flushPendingQueue(), 8000);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      active = false;
      clearInterval(syncInterval);
    };
  }, [attempt.id, flushPendingQueue, isAdaptive]);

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
          if (data.isDisqualified) {
            lockAttempt('Exam attempt disqualified.');
            return;
          }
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
    [attempt.id, lockAttempt]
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
      if (isAdaptive) {
        const response = await fetch(`/api/student/attempts/${attempt.id}`, { cache: 'no-store' });
        if (!response.ok) throw new Error('Could not synchronize the exam deadline.');
        const { attempt: latest } = await response.json();
        if (latest.status === 'SUBMITTED') {
          router.replace(`/dashboard/student/cbt/${attempt.id}/result`);
        } else if (latest.isDisqualified) {
          router.refresh();
        } else {
          setAdvancedAttempt(latest);
          setRemainingSeconds(Math.max(1, latest.remainingSeconds));
          setSubmitting(false);
        }
        return;
      }
      await fetch(`/api/student/attempts/${attempt.id}/submit`, {
        method: 'POST',
      });
      router.push(`/dashboard/student/cbt/${attempt.id}/result`);
    } catch {
      if (isAdaptive) {
        setError('Check your connection to finalize your attempt.');
        setSubmitting(false);
      } else {
        router.push(`/dashboard/student/cbt/${attempt.id}/result`);
      }
    }
  }, [attempt.id, isAdaptive, router]);

  useEffect(() => {
    if (!isAdaptive || !isOnline || remainingSeconds > 0) return;
    const check = () => void handleAutoSubmit();
    const initial = setTimeout(check, 0);
    const retry = setInterval(check, 5000);
    return () => {
      clearTimeout(initial);
      clearInterval(retry);
    };
  }, [handleAutoSubmit, isAdaptive, isOnline, remainingSeconds]);

  // Timer countdown
  useEffect(() => {
    if (remainingSeconds <= 0) return;

    const interval = setInterval(() => {
      setRemainingSeconds((prev) => {
        if (prev <= 1) {
          clearInterval(interval);
          if (!isAdaptive) void handleAutoSubmit();
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    return () => clearInterval(interval);
  }, [remainingSeconds, handleAutoSubmit, isAdaptive]);

  // Format timer HH:MM:SS
  const formatTime = (secs: number) => {
    const h = Math.floor(secs / 3600);
    const m = Math.floor((secs % 3600) / 60);
    const s = secs % 60;
    const pad = (n: number) => String(n).padStart(2, '0');
    return h > 0 ? `${pad(h)}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
  };

  const enqueueAnswerAction = useCallback(async (action: QueuedAnswerAction) => {
    await queueReady.current;
    if (attemptLocked.current || submittingRef.current || committingAdaptive.current) return;
    setAnswers(previous => ({
      ...previous,
      [action.questionId]: {
        questionId: action.questionId,
        selectedOptionId: action.selectedOptionId,
        selectedLabel: action.selectedLabel,
        isFlagged: action.isFlagged,
      },
    }));

    await persistPending([...pendingQueue.current.filter(item => item.questionId !== action.questionId), action]);
    await flushPendingQueue();
  }, [flushPendingQueue, persistPending]);

  // Save or Update an option selection
  const handleSelectOption = useCallback(async (optionId: string, label: OptionLabel) => {
    if (!currentQ) return;
    setError('');
    if (adaptive) {
      setAnswers({ [currentQ.id]: { questionId: currentQ.id, selectedOptionId: optionId, selectedLabel: label, isFlagged: false } });
      return;
    }
    const isFlagged = Boolean(answers[currentQ.id]?.isFlagged);
    await enqueueAnswerAction({
      questionId: currentQ.id,
      selectedOptionId: optionId,
      selectedLabel: label,
      isFlagged,
      timestamp: Date.now(),
    });
  }, [adaptive, currentQ, answers, enqueueAnswerAction]);

  async function commitAdaptiveResponse() {
    if (!currentQ || committingAdaptive.current || submittingRef.current || !isOnline) return;
    const selectedOptionId = answers[currentQ.id]?.selectedOptionId;
    if (!selectedOptionId) return;
    committingAdaptive.current = true;
    setSubmitting(true);
    setError('');
    try {
      const response = await fetch(`/api/student/attempts/${attempt.id}/adaptive-answer`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ questionId: currentQ.id, selectedOptionId }),
      });
      const data = await response.json();
      if (!response.ok) {
        if (response.status === 409) router.refresh();
        throw new Error(data.error || 'Could not send your response.');
      }
      if (data.attempt.status === 'SUBMITTED') {
        router.replace(`/dashboard/student/cbt/${attempt.id}/result`);
        return;
      }
      setAdvancedAttempt(data.attempt);
      setAnswers({});
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Check your connection and retry the response.');
    } finally {
      committingAdaptive.current = false;
      setSubmitting(false);
    }
  }

  // Clear answer
  const handleClearAnswer = useCallback(async () => {
    if (!currentQ) return;
    setError('');
    const isFlagged = Boolean(answers[currentQ.id]?.isFlagged);
    await enqueueAnswerAction({
      questionId: currentQ.id,
      selectedOptionId: null,
      selectedLabel: null,
      isFlagged,
      timestamp: Date.now(),
    });
  }, [currentQ, answers, enqueueAnswerAction]);

  // Toggle flag / review
  const handleToggleFlag = useCallback(async () => {
    if (!currentQ) return;
    setError('');
    const currentAns = answers[currentQ.id];
    const newFlagged = !Boolean(currentAns?.isFlagged);
    await enqueueAnswerAction({
      questionId: currentQ.id,
      selectedOptionId: currentAns?.selectedOptionId || null,
      selectedLabel: currentAns?.selectedLabel || null,
      isFlagged: newFlagged,
      timestamp: Date.now(),
    });
  }, [currentQ, answers, enqueueAnswerAction]);

  // Keyboard navigation & accessibility handler
  useEffect(() => {
    if (adaptive) return;
    const handleCbtKeyNavigation = (e: KeyboardEvent) => {
      if (
        showSubmitConfirm ||
        showShortcutsModal ||
        ['INPUT', 'TEXTAREA', 'SELECT'].includes((e.target as HTMLElement)?.tagName)
      ) {
        return;
      }

      // Previous Question: ArrowLeft or P / p
      if (e.key === 'ArrowLeft' || e.key === 'p' || e.key === 'P') {
        e.preventDefault();
        setCurrentIdx((idx) => Math.max(0, idx - 1));
        return;
      }

      // Next Question: ArrowRight or N / n
      if (e.key === 'ArrowRight' || e.key === 'n' || e.key === 'N') {
        e.preventDefault();
        setCurrentIdx((idx) => Math.min(questions.length - 1, idx + 1));
        return;
      }

      // Toggle Flag / Review: M / m or F / f
      if (e.key === 'm' || e.key === 'M' || e.key === 'f' || e.key === 'F') {
        e.preventDefault();
        handleToggleFlag();
        return;
      }

      // Clear Response: C / c or Delete
      if (e.key === 'c' || e.key === 'C' || e.key === 'Delete') {
        e.preventDefault();
        handleClearAnswer();
        return;
      }

      // Select MCQ option 1-4 or A-D
      if (currentQ && currentQ.options.length > 0) {
        let targetOptIdx = -1;
        if (e.key === '1' || e.key === 'a' || e.key === 'A') targetOptIdx = 0;
        else if (e.key === '2' || e.key === 'b' || e.key === 'B') targetOptIdx = 1;
        else if (e.key === '3' || e.key === 'c' || e.key === 'C') targetOptIdx = 2;
        else if (e.key === '4' || e.key === 'd' || e.key === 'D') targetOptIdx = 3;

        if (targetOptIdx >= 0 && targetOptIdx < currentQ.options.length) {
          e.preventDefault();
          const targetOpt = currentQ.options[targetOptIdx];
          handleSelectOption(targetOpt.id, targetOpt.label);
          return;
        }
      }
    };

    window.addEventListener('keydown', handleCbtKeyNavigation);
    return () => window.removeEventListener('keydown', handleCbtKeyNavigation);
  }, [
    showSubmitConfirm,
    showShortcutsModal,
    currentQ,
    adaptive,
    questions.length,
    handleClearAnswer,
    handleSelectOption,
    handleToggleFlag,
  ]);

  // Manual Submit
  const handleManualSubmit = async () => {
    if (attemptLocked.current || submittingRef.current || committingAdaptive.current) return;
    submittingRef.current = true;
    setSubmitting(true);

    await queueReady.current;
    await flushPendingQueue();
    if (attemptLocked.current || pendingQueue.current.length) {
      submittingRef.current = false;
      setSubmitting(false);
      if (!attemptLocked.current) {
        setError('Some answers are waiting to synchronize. Check your connection before submitting.');
      }
      return;
    }

    setError('');
    try {
      const res = await fetch(`/api/student/attempts/${attempt.id}/submit`, {
        method: 'POST',
      });
      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || 'Failed to submit examination.');
      }
      try {
        localStorage.removeItem(`di_pending_${attempt.id}`);
      } catch {
        // Ignore
      }
      router.push(`/dashboard/student/cbt/${attempt.id}/result`);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Error submitting examination.');
      submittingRef.current = false;
      setSubmitting(false);
      setShowSubmitConfirm(false);
    }
  };

  // Stats calculation
  const totalQuestions = questions.length;
  let answeredCount = adaptive?.answered ?? 0;
  let flaggedCount = 0;

  for (const q of questions) {
    const ans = answers[q.id];
    if (!adaptive && ans?.selectedOptionId) answeredCount += 1;
    if (ans?.isFlagged) flaggedCount += 1;
  }
  const unansweredCount = adaptive ? totalQuestions : totalQuestions - answeredCount;

  return (
    <div className="min-h-screen bg-neutral-950 text-neutral-100 flex flex-col font-sans select-none">
      {/* CBT Header */}
      <header className="border-b border-neutral-800 bg-neutral-900/80 backdrop-blur px-6 py-3 sticky top-0 z-20">
        <div className="max-w-7xl mx-auto flex items-center justify-between gap-4">
          <div>
            <h1 className="text-base font-bold text-neutral-100">{attempt.examTitle}</h1>
            <p className="text-xs text-neutral-400">
              {adaptive ? `Adaptive exam · ${attempt.durationMinutes} min` :
                `Total Marks: ${attempt.totalMarks} · Duration: ${attempt.durationMinutes} Mins · Negative Marking: -${attempt.negativeMarking}`}
            </p>
          </div>

          <div className="flex items-center gap-4 sm:gap-6">
            {/* Network / Sync Status Indicator */}
            <div className="flex items-center gap-2">
              {!isOnline ? (
                <span className="flex items-center gap-1.5 rounded-full bg-rose-950 border border-rose-800 px-3 py-1 text-xs font-semibold text-rose-300">
                  <span className="w-2 h-2 rounded-full bg-rose-500 animate-ping" />
                  Offline{!adaptive && ` (${pendingQueueCount} queued)`}
                </span>
              ) : isSyncing || pendingQueueCount > 0 ? (
                <span className="flex items-center gap-1.5 rounded-full bg-indigo-950 border border-indigo-800 px-3 py-1 text-xs font-semibold text-indigo-300">
                  <span className="w-2 h-2 rounded-full bg-indigo-400 animate-pulse" />
                  Syncing ({pendingQueueCount})...
                </span>
              ) : (
                <span className="hidden md:flex items-center gap-1.5 rounded-full bg-neutral-900 border border-neutral-800 px-2.5 py-1 text-xs text-emerald-400">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                  Saved
                </span>
              )}
            </div>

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

            {/* Keyboard Shortcuts Button */}
            {!adaptive && <button
              type="button"
              onClick={() => setShowShortcutsModal(true)}
              className="hidden lg:flex items-center gap-1 rounded-lg border border-neutral-800 bg-neutral-950 px-2.5 py-1.5 text-xs text-neutral-400 hover:text-neutral-200 hover:border-neutral-700 cursor-pointer transition"
              title="View Keyboard Navigation Shortcuts"
            >
              ⌨ <span className="font-medium">Shortcuts</span>
            </button>}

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

      {/* Network Offline Alert Banner */}
      {!isOnline && (
        <div className="bg-amber-950/90 border-b border-amber-800 px-6 py-2 text-xs font-semibold text-amber-200 flex items-center justify-between z-10 sticky top-14">
          <div className="flex items-center gap-2">
            <span className="text-base">📡</span>
            <span>{adaptive ? 'Reconnect to confirm your response and continue.' : 'Network disconnected. Your answers are safely stored locally and will sync automatically once reconnected.'}</span>
          </div>
          {!adaptive && <span className="text-amber-300 font-mono">{pendingQueueCount} answers queued</span>}
        </div>
      )}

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

      {attempt.status === 'IN_PROGRESS' && remainingSeconds > 0 && (!submitting || Boolean(adaptive)) && (
        <>
          {webcamIntervalMs && (
            <WebcamObservation key={`webcam-${attempt.id}`} attemptId={attempt.id}
              intervalMs={webcamIntervalMs} streamRef={monitoringStream} initialEvidenceMode={webcamEvidenceMode} />
          )}
          <FaceReverificationPrompt key={`verification-${attempt.id}`} attemptId={attempt.id} monitoringStream={monitoringStream} />
        </>
      )}

      {/* Main Content Area */}
      <div className="flex-1 max-w-7xl w-full mx-auto p-6 grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left / Main Question Area (8 cols) */}
        <main className={`${adaptive ? 'lg:col-span-12' : 'lg:col-span-8'} flex flex-col justify-between rounded-xl border border-neutral-800 bg-neutral-900 p-6 space-y-6`}>
          {error && (
            <div role="alert" className="rounded-lg border border-rose-800 bg-rose-950/40 p-3 text-sm text-rose-200">
              {error}
            </div>
          )}

          {currentQ ? (
            <div className="space-y-6 flex-1">
              <div className="flex items-center justify-between border-b border-neutral-800 pb-3">
                <span className="font-bold text-neutral-200">
                  Question {currentQ.position}{adaptive ? ` · maximum ${adaptive.maxItems}` : ` of ${totalQuestions}`}
                </span>
                <div className="flex items-center gap-3">
                  {!adaptive && <span className="rounded bg-neutral-800 px-2.5 py-1 text-xs text-neutral-300">
                    +{currentQ.marks} Marks
                  </span>}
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
                {currentQ.options.map((opt, optIdx) => {
                  const isSelected = answers[currentQ.id]?.selectedOptionId === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      disabled={submitting}
                      aria-pressed={isSelected}
                      onClick={() => handleSelectOption(opt.id, opt.label)}
                      className={`w-full text-left flex items-center justify-between gap-4 rounded-xl border p-4 transition cursor-pointer ${
                        isSelected
                          ? 'border-indigo-500 bg-indigo-950/40 text-neutral-100 ring-2 ring-indigo-500'
                          : 'border-neutral-800 bg-neutral-950/80 text-neutral-300 hover:border-neutral-700 hover:bg-neutral-800/40'
                      }`}
                    >
                      <div className="flex items-center gap-4">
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
                      </div>
                      <span className="text-xs text-neutral-500 font-mono hidden sm:inline">
                        {!adaptive && `[${optIdx + 1}]`}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : (
            <p className="text-neutral-400">No question selected.</p>
          )}

          {adaptive && currentQ && (
            <div className="space-y-2 border-t border-neutral-800 pt-4">
              <p className="text-sm text-neutral-400">Your response is final once confirmed.</p>
              <button type="button" className="rounded-lg bg-indigo-600 px-5 py-2 font-medium text-white disabled:opacity-40"
                disabled={!isOnline || submitting || remainingSeconds <= 0 || !answers[currentQ.id]?.selectedOptionId}
                onClick={() => void commitAdaptiveResponse()}>
                Confirm response
              </button>
            </div>
          )}
          {/* Bottom Action Controls */}
          {!adaptive && <div className="flex flex-wrap items-center justify-between gap-3 border-t border-neutral-800 pt-4">
            <div className="flex items-center gap-2">
              <button
                type="button"
                className="rounded-lg border border-neutral-700 px-4 py-2 text-sm font-medium hover:bg-neutral-800 text-neutral-300 transition cursor-pointer disabled:opacity-40"
                disabled={!answers[currentQ?.id]?.selectedOptionId || submitting}
                onClick={handleClearAnswer}
                title="Clear selected option (C or Delete)"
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
                disabled={submitting}
                onClick={handleToggleFlag}
                title="Mark question for review (M or F)"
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
                title="Previous Question (← or P)"
              >
                ← Previous
              </button>
              <button
                type="button"
                className="rounded-lg bg-indigo-600 px-5 py-2 text-sm font-medium text-white hover:bg-indigo-500 disabled:opacity-40 cursor-pointer"
                disabled={currentIdx === totalQuestions - 1}
                onClick={() => setCurrentIdx((i) => Math.min(totalQuestions - 1, i + 1))}
                title="Next Question (→ or N)"
              >
                Next →
              </button>
            </div>
          </div>}
        </main>

        {/* Right / Question Palette Sidebar (4 cols) */}
        {!adaptive && <aside className="lg:col-span-4 rounded-xl border border-neutral-800 bg-neutral-900 p-6 space-y-6">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold uppercase tracking-wider text-neutral-300">
              Question Palette
            </h2>
            <span className="text-xs text-neutral-400 font-medium">
              {answeredCount}/{totalQuestions} Answered
            </span>
          </div>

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
              if (isFlagged && isAnswered) {
                colorClass = 'bg-purple-600 text-white font-bold hover:bg-purple-500';
              } else if (isFlagged) {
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
                  title={`Question ${q.position}${isAnswered ? ' (Answered)' : ''}${isFlagged ? ' (Flagged)' : ''}`}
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
        </aside>}
      </div>

      {/* Pre-Submission Itemized Review Modal */}
      {showSubmitConfirm && (
        <Confirmation
          title="Confirm Examination Submission"
          confirmLabel={submitting ? 'Submitting...' : 'Confirm & Finish Exam'}
          busy={submitting}
          error={error}
          onCancel={() => setShowSubmitConfirm(false)}
          onConfirm={handleManualSubmit}
        >
          <div className="space-y-4 text-sm">
            <p className="text-neutral-300">
              Please review your summary before final submission:
            </p>

            <div className="rounded-xl border border-neutral-800 bg-neutral-950 p-4 space-y-2 text-xs">
              <div className="flex justify-between pb-1 border-b border-neutral-800 font-semibold text-neutral-200">
                <span>{adaptive ? 'Maximum Items' : 'Total Exam Questions'}</span>
                <span>{adaptive?.maxItems ?? totalQuestions}</span>
              </div>
              <div className="flex justify-between text-emerald-400 font-medium">
                <span>✓ Questions Answered:</span>
                <span>{answeredCount}</span>
              </div>
              <div className="flex justify-between text-rose-400 font-medium">
                <span>✕ Questions Unanswered:</span>
                <span>{unansweredCount}</span>
              </div>
              {!adaptive && <div className="flex justify-between text-amber-400 font-medium">
                <span>★ Marked for Review:</span>
                <span>{flaggedCount}</span>
              </div>}
              {pendingQueueCount > 0 && (
                <div className="flex justify-between text-indigo-400 font-medium pt-1 border-t border-neutral-800">
                  <span>↻ Pending Cloud Sync:</span>
                  <span>{pendingQueueCount} items</span>
                </div>
              )}
            </div>

            {!adaptive && unansweredCount > 0 && (
              <div className="rounded-lg border border-amber-900/50 bg-amber-950/30 p-2.5 text-xs text-amber-200 flex items-center gap-2">
                <span>⚠️</span>
                <span>You have <strong>{unansweredCount}</strong> unanswered question(s). Unanswered questions yield zero marks.</span>
              </div>
            )}

            <p className="text-xs text-neutral-400">
              After confirming, your examination attempt will be submitted and locked immediately. You will not be able to change any answers.
            </p>
          </div>
        </Confirmation>
      )}

      {/* Keyboard Shortcuts Modal */}
      {showShortcutsModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
          <div className="max-w-md w-full rounded-xl border border-neutral-800 bg-neutral-900 p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between border-b border-neutral-800 pb-3">
              <h3 className="text-base font-bold text-neutral-100 flex items-center gap-2">
                ⌨ <span>Keyboard Navigation Shortcuts</span>
              </h3>
              <button
                type="button"
                onClick={() => setShowShortcutsModal(false)}
                className="text-neutral-400 hover:text-white text-sm"
              >
                ✕
              </button>
            </div>

            <div className="space-y-2 text-xs">
              <div className="flex justify-between py-1 border-b border-neutral-800/60">
                <span className="text-neutral-300">Previous Question</span>
                <kbd className="px-2 py-0.5 rounded bg-neutral-800 border border-neutral-700 font-mono text-neutral-200">← or P</kbd>
              </div>
              <div className="flex justify-between py-1 border-b border-neutral-800/60">
                <span className="text-neutral-300">Next Question</span>
                <kbd className="px-2 py-0.5 rounded bg-neutral-800 border border-neutral-700 font-mono text-neutral-200">→ or N</kbd>
              </div>
              <div className="flex justify-between py-1 border-b border-neutral-800/60">
                <span className="text-neutral-300">Select Option A, B, C, D</span>
                <kbd className="px-2 py-0.5 rounded bg-neutral-800 border border-neutral-700 font-mono text-neutral-200">1, 2, 3, 4 (or A, B, C, D)</kbd>
              </div>
              <div className="flex justify-between py-1 border-b border-neutral-800/60">
                <span className="text-neutral-300">Mark for Review (Toggle)</span>
                <kbd className="px-2 py-0.5 rounded bg-neutral-800 border border-neutral-700 font-mono text-neutral-200">M or F</kbd>
              </div>
              <div className="flex justify-between py-1 border-b border-neutral-800/60">
                <span className="text-neutral-300">Clear Answer Response</span>
                <kbd className="px-2 py-0.5 rounded bg-neutral-800 border border-neutral-700 font-mono text-neutral-200">C or Delete</kbd>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setShowShortcutsModal(false)}
              className="w-full rounded-lg bg-indigo-600 py-2 text-xs font-semibold text-white hover:bg-indigo-500 cursor-pointer"
            >
              Got it
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
