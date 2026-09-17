'use client';

import { useEffect, useState } from 'react';
import type { Difficulty, OptionLabel, QuestionDetail, QuestionInput } from '@/lib/exam-types';
import { buttonClass, inputClass, primaryClass } from './AuthoringControls';

export function QuestionForm({
  question,
  busy,
  onSave,
  onDirty,
  onCancel,
}: {
  question: QuestionDetail | null;
  busy: boolean;
  onSave: (input: QuestionInput) => Promise<void>;
  onDirty: (dirty: boolean) => void;
  onCancel: () => void;
}) {
  const [text, setText] = useState(question?.text || '');
  const [marks, setMarks] = useState(String(question?.marks ?? 5));
  const [subject, setSubject] = useState(question?.subject || '');
  const [topic, setTopic] = useState(question?.topic || '');
  const [difficulty, setDifficulty] = useState<Difficulty>((question?.difficulty as Difficulty) || 'EASY');

  const [options, setOptions] = useState<Record<OptionLabel, { text: string; isCorrect: boolean }>>(() => {
    const defaultOpts: Record<OptionLabel, { text: string; isCorrect: boolean }> = {
      A: { text: '', isCorrect: true },
      B: { text: '', isCorrect: false },
      C: { text: '', isCorrect: false },
      D: { text: '', isCorrect: false },
    };

    if (question?.options) {
      for (const opt of question.options) {
        defaultOpts[opt.label] = {
          text: opt.text,
          isCorrect: Boolean(opt.isCorrect),
        };
      }
    }
    return defaultOpts;
  });

  const [error, setError] = useState('');

  // Dirty detection
  useEffect(() => {
    onDirty(true);
    return () => onDirty(false);
  }, [text, marks, subject, topic, difficulty, options, onDirty]);

  const updateOptionText = (label: OptionLabel, optText: string) => {
    setOptions((prev) => ({
      ...prev,
      [label]: { ...prev[label], text: optText },
    }));
  };

  const setCorrectOption = (label: OptionLabel) => {
    setOptions((prev) => {
      const updated = { ...prev };
      for (const k of ['A', 'B', 'C', 'D'] as OptionLabel[]) {
        updated[k] = { ...updated[k], isCorrect: k === label };
      }
      return updated;
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (!text.trim()) {
      setError('Question text is required.');
      return;
    }

    const numMarks = Number(marks);
    if (!numMarks || numMarks <= 0) {
      setError('Marks must be a positive number.');
      return;
    }

    const opts = (['A', 'B', 'C', 'D'] as OptionLabel[]).map((label) => ({
      label,
      text: options[label].text.trim(),
      isCorrect: options[label].isCorrect,
    }));

    for (const opt of opts) {
      if (!opt.text) {
        setError(`Please enter text for Option ${opt.label}.`);
        return;
      }
    }

    const hasCorrect = opts.some((o) => o.isCorrect);
    if (!hasCorrect) {
      setError('Select which option is the correct answer.');
      return;
    }

    try {
      await onSave({
        text: text.trim(),
        marks: numMarks,
        subject: subject.trim() || undefined,
        topic: topic.trim() || undefined,
        difficulty,
        options: opts,
      });
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to save question.');
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4 rounded-xl border border-neutral-700 bg-neutral-900 p-5">
      <h3 className="text-lg font-semibold text-neutral-100">
        {question ? `Edit Question ${question.position}` : 'Add MCQ Question'}
      </h3>

      {error && (
        <div role="alert" className="rounded-lg border border-rose-800 bg-rose-950/40 p-3 text-sm text-rose-200">
          {error}
        </div>
      )}

      <div>
        <label className="mb-1 block text-sm font-medium">Question Text</label>
        <textarea
          rows={3}
          required
          maxLength={10000}
          className={inputClass}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Enter question prompt..."
        />
      </div>

      <div className="grid gap-4 sm:grid-cols-4">
        <div>
          <label className="mb-1 block text-sm font-medium">Marks</label>
          <input
            type="number"
            step="0.01"
            min="0.01"
            required
            className={inputClass}
            value={marks}
            onChange={(e) => setMarks(e.target.value)}
          />
        </div>

        <div>
          <label className="mb-1 block text-sm font-medium">Subject (Optional)</label>
          <input
            className={inputClass}
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            placeholder="e.g. Mathematics"
          />
        </div>

        <div>
          <label className="mb-1 block text-sm font-medium">Topic (Optional)</label>
          <input
            className={inputClass}
            value={topic}
            onChange={(e) => setTopic(e.target.value)}
            placeholder="e.g. Algebra"
          />
        </div>

        <div>
          <label className="mb-1 block text-sm font-medium">Difficulty</label>
          <select
            className={inputClass}
            value={difficulty}
            onChange={(e) => setDifficulty(e.target.value as Difficulty)}
          >
            <option value="EASY">EASY</option>
            <option value="MEDIUM">MEDIUM</option>
            <option value="HARD">HARD</option>
          </select>
        </div>
      </div>

      <div className="space-y-3 pt-2">
        <label className="block text-sm font-medium text-neutral-200">
          Options (Select the radio button for the correct answer key)
        </label>

        {(['A', 'B', 'C', 'D'] as OptionLabel[]).map((label) => (
          <div
            key={label}
            className={`flex items-center gap-3 rounded-lg border p-3 ${
              options[label].isCorrect ? 'border-emerald-600 bg-emerald-950/20' : 'border-neutral-800 bg-neutral-950'
            }`}
          >
            <input
              type="radio"
              id={`opt-${label}`}
              name="correct-option"
              checked={options[label].isCorrect}
              onChange={() => setCorrectOption(label)}
              className="h-4 w-4 text-emerald-500 focus:ring-emerald-400"
            />
            <label htmlFor={`opt-${label}`} className="font-bold text-sm w-6 text-neutral-300">
              {label}.
            </label>
            <input
              type="text"
              required
              maxLength={2000}
              className={inputClass}
              value={options[label].text}
              onChange={(e) => updateOptionText(label, e.target.value)}
              placeholder={`Text for Option ${label}`}
            />
            {options[label].isCorrect && (
              <span className="text-xs font-semibold text-emerald-400 shrink-0">Correct Key</span>
            )}
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-3 pt-3">
        <button type="submit" disabled={busy} className={primaryClass}>
          {busy ? 'Saving…' : question ? 'Update Question' : 'Add Question'}
        </button>
        <button type="button" disabled={busy} className={buttonClass} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
