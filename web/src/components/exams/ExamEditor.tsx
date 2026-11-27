'use client';

import { LocalDateTime } from '../LocalDateTime';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { ExamDetail, ExamInput, QuestionDetail, QuestionInput } from '@/lib/exam-types';
import {
  authoringRequest,
  buttonClass,
  Confirmation,
  errorMessage,
  ErrorNotice,
  primaryClass,
} from './AuthoringControls';
import { ExamConfigurationForm } from './ExamConfigurationForm';
import { AdaptiveExamForm } from './AdaptiveExamForm';
import { QuestionForm } from './QuestionForm';

export function ExamEditor({ initialExam }: { initialExam: ExamDetail }) {
  const router = useRouter();
  const [exam, setExam] = useState<ExamDetail>(initialExam);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [editingQuestion, setEditingQuestion] = useState<QuestionDetail | null | undefined>(undefined);
  const [confirmAction, setConfirmAction] = useState<
    | { type: 'publish' }
    | { type: 'delete' }
    | { type: 'remove-question'; questionId: string; pos: number }
    | null
  >(null);

  const isPublished = exam.status === 'PUBLISHED';

  // Update Config
  const handleSaveConfig = async (input: ExamInput) => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await authoringRequest<{ exam: ExamDetail }>(`/${exam.id}`, 'PUT', input);
      setExam(res.exam);
      setNotice('Configuration saved successfully.');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  // Add or Update Question
  const handleSaveQuestion = async (input: QuestionInput) => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      if (editingQuestion) {
        const res = await authoringRequest<{ exam: ExamDetail }>(
          `/${exam.id}/questions/${editingQuestion.id}`,
          'PUT',
          input
        );
        setExam(res.exam);
        setNotice('Question updated successfully.');
      } else {
        const res = await authoringRequest<{ exam: ExamDetail }>(
          `/${exam.id}/questions`,
          'POST',
          input
        );
        setExam(res.exam);
        setNotice('Question added successfully.');
      }
      setEditingQuestion(undefined);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  // Remove Question
  const handleRemoveQuestion = async (questionId: string) => {
    setBusy(true);
    setError('');
    try {
      const res = await authoringRequest<{ exam: ExamDetail }>(
        `/${exam.id}/questions/${questionId}`,
        'DELETE'
      );
      setExam(res.exam);
      setNotice('Question removed.');
      setConfirmAction(null);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  // Reorder Question
  const handleReorder = async (index: number, direction: -1 | 1) => {
    const targetIdx = index + direction;
    if (targetIdx < 0 || targetIdx >= exam.questions.length) return;

    const reordered = [...exam.questions];
    const temp = reordered[index];
    reordered[index] = reordered[targetIdx];
    reordered[targetIdx] = temp;

    const questionIds = reordered.map((q) => q.id);

    setBusy(true);
    setError('');
    try {
      const res = await authoringRequest<{ exam: ExamDetail }>(
        `/${exam.id}/questions/reorder`,
        'POST',
        { questionIds }
      );
      setExam(res.exam);
      setNotice('Questions reordered.');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  // Publish Exam
  const handlePublish = async () => {
    setBusy(true);
    setError('');
    try {
      const res = await authoringRequest<{ exam: ExamDetail }>(`/${exam.id}/publish`, 'POST');
      setExam(res.exam);
      setNotice('Examination published successfully! Authoring is now locked.');
      setConfirmAction(null);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  // Delete Draft
  const handleDeleteDraft = async () => {
    setBusy(true);
    setError('');
    try {
      await authoringRequest(`/${exam.id}`, 'DELETE');
      router.push('/dashboard/teacher/exams');
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  };

  return (
    <div className="space-y-8 pb-12">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-neutral-800 pb-4">
        <div>
          <Link
            href="/dashboard/teacher/exams"
            className="text-xs text-indigo-400 hover:underline"
          >
            ← Back to examinations
          </Link>
          <div className="mt-2 flex flex-wrap items-center gap-3">
            <h1 className="text-2xl font-bold text-neutral-100">{exam.title}</h1>
            <span
              className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                isPublished
                  ? 'bg-emerald-950/80 text-emerald-300 border border-emerald-800'
                  : 'bg-amber-950/80 text-amber-300 border border-amber-800'
              }`}
            >
              {isPublished ? 'Published · Read-Only' : 'Draft'}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {isPublished ? (
            <Link
              href={`/dashboard/teacher/exams/${exam.id}/submissions`}
              className={primaryClass}
            >
              View Submissions & Results
            </Link>
          ) : (
            <>
              <button
                type="button"
                className={primaryClass}
                disabled={busy || editingQuestion !== undefined}
                onClick={() => setConfirmAction({ type: 'publish' })}
              >
                Publish Exam
              </button>
              <button
                type="button"
                className={`${buttonClass} text-rose-300 border-rose-800 hover:bg-rose-950/40`}
                disabled={busy}
                onClick={() => setConfirmAction({ type: 'delete' })}
              >
                Delete Draft
              </button>
            </>
          )}
        </div>
      </div>

      <ErrorNotice message={error} />
      {notice && (
        <div role="status" className="rounded-lg border border-emerald-800 bg-emerald-950/40 p-4 text-sm text-emerald-200">
          {notice}
        </div>
      )}

      <AdaptiveExamForm exam={exam} busy={busy} onChange={setExam} />

      {/* Configuration Section */}
      <section className="rounded-xl border border-neutral-800 bg-neutral-900 p-6 space-y-4">
        <h2 className="text-lg font-semibold text-neutral-100">Examination Configuration</h2>
        {isPublished ? (
          <dl className="grid gap-4 text-sm sm:grid-cols-3">
            <div className="sm:col-span-3">
              <dt className="text-neutral-400">Instructions</dt>
              <dd className="mt-1 whitespace-pre-wrap text-neutral-200">{exam.instructions}</dd>
            </div>
            <div>
              <dt className="text-neutral-400">Duration</dt>
              <dd className="font-medium text-neutral-200">{exam.durationMinutes} Minutes</dd>
            </div>
            <div>
              <dt className="text-neutral-400">Total Marks</dt>
              <dd className="font-medium text-neutral-200">{exam.totalMarks}</dd>
            </div>
            <div>
              <dt className="text-neutral-400">Negative Marking</dt>
              <dd className="font-medium text-neutral-200">{exam.negativeMarking}</dd>
            </div>
            <div>
              <dt className="text-neutral-400">Scheduled Start</dt>
              <dd className="font-medium text-neutral-200">
                {exam.startsAt ? <LocalDateTime value={exam.startsAt} /> : 'Unscheduled'}
              </dd>
            </div>
            <div>
              <dt className="text-neutral-400">Scheduled End</dt>
              <dd className="font-medium text-neutral-200">
                {exam.endsAt ? <LocalDateTime value={exam.endsAt} /> : 'Unscheduled'}
              </dd>
            </div>
            <div>
              <dt className="text-neutral-400">Published At</dt>
              <dd className="font-medium text-neutral-200">
                {exam.publishedAt ? <LocalDateTime value={exam.publishedAt} /> : '—'}
              </dd>
            </div>
          </dl>
        ) : (
          <ExamConfigurationForm
            initial={exam}
            busy={busy || editingQuestion !== undefined}
            onSave={handleSaveConfig}
            onDirty={() => {}}
          />
        )}
      </section>

      {/* Questions Section */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold text-neutral-100">
              {exam.adaptiveSettings ? 'Fixed exam questions' : 'Questions'} ({exam.questions.length})
            </h2>
            <p className="text-xs text-neutral-400">
              Configured Total Marks: {exam.totalMarks} · Current Questions Marks Sum:{' '}
              {exam.questions.reduce((sum, q) => sum + Number(q.marks), 0)}
            </p>
          </div>

          {!isPublished && editingQuestion === undefined && (
            <button
              type="button"
              className={primaryClass}
              disabled={busy}
              onClick={() => setEditingQuestion(null)}
            >
              + Add MCQ Question
            </button>
          )}
        </div>

        {!isPublished && editingQuestion !== undefined && (
          <QuestionForm
            question={editingQuestion}
            busy={busy}
            onSave={handleSaveQuestion}
            onDirty={() => {}}
            onCancel={() => setEditingQuestion(undefined)}
          />
        )}

        {exam.questions.length === 0 ? (
          <div className="rounded-xl border border-neutral-800 bg-neutral-900/50 p-8 text-center text-neutral-400">
            No questions added yet. Click &quot;+ Add MCQ Question&quot; to populate this examination.
          </div>
        ) : (
          <div className="space-y-4">
            {exam.questions.map((q, idx) => (
              <div
                key={q.id}
                className="rounded-xl border border-neutral-800 bg-neutral-900 p-5 space-y-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-neutral-800 pb-3">
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-neutral-200">Question {q.position}</span>
                    <span className="rounded bg-neutral-800 px-2 py-0.5 text-xs text-neutral-300">
                      {q.marks} Marks
                    </span>
                    {q.difficulty && (
                      <span className="rounded bg-neutral-800 px-2 py-0.5 text-xs text-neutral-400">
                        {q.difficulty}
                      </span>
                    )}
                  </div>

                  {!isPublished && editingQuestion === undefined && (
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        className={buttonClass}
                        disabled={busy}
                        onClick={() => setEditingQuestion(q)}
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        className={`${buttonClass} text-rose-300`}
                        disabled={busy}
                        onClick={() =>
                          setConfirmAction({
                            type: 'remove-question',
                            questionId: q.id,
                            pos: q.position,
                          })
                        }
                      >
                        Remove
                      </button>
                      <button
                        type="button"
                        className={buttonClass}
                        disabled={busy || idx === 0}
                        onClick={() => handleReorder(idx, -1)}
                        title="Move Up"
                      >
                        ↑
                      </button>
                      <button
                        type="button"
                        className={buttonClass}
                        disabled={busy || idx === exam.questions.length - 1}
                        onClick={() => handleReorder(idx, 1)}
                        title="Move Down"
                      >
                        ↓
                      </button>
                    </div>
                  )}
                </div>

                <p className="whitespace-pre-wrap text-sm text-neutral-200">{q.text}</p>

                <div className="grid gap-2 sm:grid-cols-2">
                  {q.options.map((opt) => (
                    <div
                      key={opt.label}
                      className={`flex items-start gap-2 rounded-lg border p-3 text-sm ${
                        opt.isCorrect
                          ? 'border-emerald-700 bg-emerald-950/30 text-emerald-200'
                          : 'border-neutral-800 bg-neutral-950 text-neutral-300'
                      }`}
                    >
                      <span className="font-bold text-neutral-400">{opt.label}.</span>
                      <span className="flex-1">{opt.text}</span>
                      {opt.isCorrect && (
                        <span className="text-xs font-semibold text-emerald-400">
                          (Correct Key)
                        </span>
                      )}
                    </div>
                  ))}
                </div>

                {(q.subject || q.topic) && (
                  <p className="text-xs text-neutral-500">
                    Subject: {q.subject || '—'} · Topic: {q.topic || '—'}
                  </p>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Confirmation Modals */}
      {confirmAction?.type === 'publish' && (
        <Confirmation
          title="Publish Examination?"
          confirmLabel="Publish Now"
          busy={busy}
          error={error}
          onCancel={() => setConfirmAction(null)}
          onConfirm={handlePublish}
        >
          <p>
            {exam.adaptiveSettings
              ? 'Publishing locks the calibrated item pool, answer keys, and adaptive settings.'
              : 'Publishing locks all questions, options, marks, and configuration.'}{' '}
            Students in your institution will be able to take the exam within the scheduled window.
          </p>
          <p className="mt-2 text-xs text-neutral-400">
            {exam.adaptiveSettings
              ? 'Check the calibration scale, instructions, and exam schedule before publishing.'
              : `Sum of question marks must equal exam total marks (${exam.totalMarks}). Instructions and a valid schedule are required.`}
          </p>
        </Confirmation>
      )}

      {confirmAction?.type === 'delete' && (
        <Confirmation
          title="Delete Draft Examination?"
          confirmLabel="Delete Draft"
          busy={busy}
          error={error}
          onCancel={() => setConfirmAction(null)}
          onConfirm={handleDeleteDraft}
        >
          <p>Are you sure you want to permanently delete this draft and all its questions?</p>
        </Confirmation>
      )}

      {confirmAction?.type === 'remove-question' && (
        <Confirmation
          title="Remove Question?"
          confirmLabel="Remove"
          busy={busy}
          error={error}
          onCancel={() => setConfirmAction(null)}
          onConfirm={() => handleRemoveQuestion(confirmAction.questionId)}
        >
          <p>
            Are you sure you want to remove Question {confirmAction.pos}? Remaining questions will be
            automatically renumbered.
          </p>
        </Confirmation>
      )}
    </div>
  );
}
