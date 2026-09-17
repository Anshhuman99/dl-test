'use client';

import { useEffect, useId, useState } from 'react';
import type { ExamInput } from '@/lib/exam-types';
import { buttonClass, inputClass, primaryClass } from './AuthoringControls';

export const emptyExam: ExamInput = {
  title: '',
  instructions: '',
  durationMinutes: 60,
  totalMarks: 10,
  negativeMarking: 0,
  startsAt: null,
  endsAt: null,
};

function localDate(iso: string | null) {
  if (!iso) return '';
  const date = new Date(iso);
  const pad = (v: number) => String(v).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
    date.getHours()
  )}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

export function ExamConfigurationForm({
  initial,
  busy,
  onSave,
  onDirty,
  onDiscard,
  creating = false,
}: {
  initial: ExamInput;
  busy: boolean;
  creating?: boolean;
  onSave: (input: ExamInput) => Promise<void>;
  onDirty: (dirty: boolean) => void;
  onDiscard?: () => void;
}) {
  const prefix = useId();
  const [baseline] = useState(() => ({
    title: initial.title,
    instructions: initial.instructions,
    durationMinutes: String(initial.durationMinutes),
    totalMarks: String(initial.totalMarks),
    negativeMarking: String(initial.negativeMarking),
    startsAt: localDate(initial.startsAt),
    endsAt: localDate(initial.endsAt),
  }));

  const [values, setValues] = useState(baseline);
  const [dateError, setDateError] = useState('');

  const dirty = JSON.stringify(values) !== JSON.stringify(baseline);
  useEffect(() => onDirty(dirty), [dirty, onDirty]);

  const update = (field: keyof typeof values, value: string) =>
    setValues((prev) => ({ ...prev, [field]: value }));

  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        setDateError('');

        const starts = values.startsAt ? new Date(values.startsAt) : null;
        const ends = values.endsAt ? new Date(values.endsAt) : null;

        if (
          (starts && Number.isNaN(starts.getTime())) ||
          (ends && Number.isNaN(ends.getTime()))
        ) {
          setDateError('Enter valid scheduled start and end dates.');
          return;
        }

        await onSave({
          title: values.title,
          instructions: values.instructions,
          durationMinutes: Number(values.durationMinutes),
          totalMarks: Number(values.totalMarks),
          negativeMarking: Number(values.negativeMarking),
          startsAt: starts?.toISOString() ?? null,
          endsAt: ends?.toISOString() ?? null,
        });
      }}
      className="space-y-4"
    >
      <fieldset disabled={busy} className="space-y-4">
        <div>
          <label htmlFor={`${prefix}-title`} className="mb-1 block text-sm font-medium">
            Title
          </label>
          <input
            id={`${prefix}-title`}
            className={inputClass}
            required
            maxLength={255}
            value={values.title}
            onChange={(e) => update('title', e.target.value)}
          />
        </div>

        <div>
          <label htmlFor={`${prefix}-instructions`} className="mb-1 block text-sm font-medium">
            Instructions
          </label>
          <textarea
            id={`${prefix}-instructions`}
            className={inputClass}
            rows={3}
            maxLength={10000}
            value={values.instructions}
            onChange={(e) => update('instructions', e.target.value)}
          />
          <p className="mt-1 text-xs text-neutral-400">
            May be left blank in drafts. Required prior to publication.
          </p>
        </div>

        <div className="grid gap-4 sm:grid-cols-3">
          <div>
            <label htmlFor={`${prefix}-duration`} className="mb-1 block text-sm font-medium">
              Duration (minutes)
            </label>
            <input
              id={`${prefix}-duration`}
              type="number"
              className={inputClass}
              required
              min={1}
              max={1440}
              step={1}
              value={values.durationMinutes}
              onChange={(e) => update('durationMinutes', e.target.value)}
            />
          </div>

          <div>
            <label htmlFor={`${prefix}-marks`} className="mb-1 block text-sm font-medium">
              Total Marks
            </label>
            <input
              id={`${prefix}-marks`}
              type="number"
              className={inputClass}
              required
              min={0.01}
              max={100000}
              step={0.01}
              value={values.totalMarks}
              onChange={(e) => update('totalMarks', e.target.value)}
            />
          </div>

          <div>
            <label htmlFor={`${prefix}-negative`} className="mb-1 block text-sm font-medium">
              Negative Marking (per wrong answer)
            </label>
            <input
              id={`${prefix}-negative`}
              type="number"
              className={inputClass}
              required
              min={0}
              max={100000}
              step={0.01}
              value={values.negativeMarking}
              onChange={(e) => update('negativeMarking', e.target.value)}
            />
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor={`${prefix}-start`} className="mb-1 block text-sm font-medium">
              Scheduled Start (Local Time)
            </label>
            <input
              id={`${prefix}-start`}
              type="datetime-local"
              step={1}
              className={inputClass}
              value={values.startsAt}
              onChange={(e) => update('startsAt', e.target.value)}
            />
          </div>

          <div>
            <label htmlFor={`${prefix}-end`} className="mb-1 block text-sm font-medium">
              Scheduled End (Local Time)
            </label>
            <input
              id={`${prefix}-end`}
              type="datetime-local"
              step={1}
              className={inputClass}
              value={values.endsAt}
              onChange={(e) => update('endsAt', e.target.value)}
            />
          </div>
        </div>

        {dateError && <p className="text-sm text-rose-300">{dateError}</p>}

        <div className="flex flex-wrap items-center gap-3 pt-2">
          <button type="submit" className={primaryClass}>
            {busy ? 'Saving…' : creating ? 'Create Draft' : 'Save Configuration'}
          </button>
          {onDiscard && (
            <button
              type="button"
              className={buttonClass}
              disabled={!dirty}
              onClick={onDiscard}
            >
              Discard Changes
            </button>
          )}
          <span className="text-xs text-neutral-400">
            {dirty ? 'Unsaved changes' : creating ? 'New draft' : 'Saved'}
          </span>
        </div>
      </fieldset>
    </form>
  );
}
