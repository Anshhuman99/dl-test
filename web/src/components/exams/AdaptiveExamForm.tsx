'use client';

import { useState } from 'react';
import type { FormEvent } from 'react';
import { DEFAULT_SELECTION_WINDOW, MAX_SELECTION_WINDOW } from '@/lib/adaptive-engine';
import type { ExamDetail } from '@/lib/exam-types';
import { authoringRequest, buttonClass, errorMessage, primaryClass } from './AuthoringControls';

interface Bank {
  id: string;
  title: string;
}

interface BankQuestion {
  id: string;
  text: string;
}

const fieldClass = 'block w-full rounded-lg border border-neutral-700 bg-neutral-950 px-3 py-2';

export function AdaptiveExamForm({ exam, busy, onChange }: {
  exam: ExamDetail;
  busy: boolean;
  onChange: (exam: ExamDetail) => void;
}) {
  const settings = exam.adaptiveSettings;
  const [csv, setCsv] = useState(() => settings?.items.map(item => [item.id, item.a, item.b, item.c].join(',')).join('\n') ?? '');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [banks, setBanks] = useState<Bank[] | null>(null);
  const [questions, setQuestions] = useState<BankQuestion[]>([]);
  const [bankId, setBankId] = useState('');
  const [offset, setOffset] = useState(0);
  const [total, setTotal] = useState(0);
  const [loadingBank, setLoadingBank] = useState(false);

  async function browse(id?: string, pageOffset = 0) {
    setError('');
    setLoadingBank(true);
    try {
      const root = '/api/teacher/question-banks';
      const response = await fetch(id ? `${root}/${id}/questions?limit=20&offset=${pageOffset}` : root);
      if (!response.ok) throw new Error('Could not load the question bank.');
      const data = await response.json();
      if (id) {
        setQuestions(data.questions);
        setBankId(id);
        setOffset(pageOffset);
        setTotal(data.total);
      } else {
        setBanks(data.questionBanks);
      }
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      setLoadingBank(false);
    }
  }

  async function save(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    setError('');
    setSaving(true);
    try {
      const data = event && new FormData(event.currentTarget);
      const items = data ? csv.split(/\r?\n/).filter(line => line.trim()).filter(line => line.trim() !== 'question_id,a,b,c').map((line) => {
        const parts = line.split(',').map(value => value.trim());
        if (parts.length !== 4 || parts.some(value => !value)) {
          throw new Error('Each CSV row must contain a question ID and all three calibration values.');
        }
        const [id, a, b, c] = parts;
        return { id, a: Number(a), b: Number(b), c: Number(c) };
      }) : [];
      const { exam: updated } = await authoringRequest<{ exam: ExamDetail }>(`/${exam.id}/adaptive`, 'PUT', data ? {
        scale: data.get('scale'),
        minItems: Number(data.get('minItems')),
        maxItems: Number(data.get('maxItems')),
        targetError: Number(data.get('targetError')),
        selectionWindow: Number(data.get('selectionWindow')),
        items,
      } : null);
      onChange(updated);
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      setSaving(false);
    }
  }

  if (exam.status === 'PUBLISHED' && !settings) return null;

  return (
    <section className="space-y-3 rounded-xl border border-neutral-800 bg-neutral-900 p-6">
      <h2 className="text-lg font-semibold">Assessment mode</h2>
      <p className="text-sm text-neutral-300">{settings ? `Adaptive · ${settings.scale} · ${settings.items.length} calibrated items` : 'Fixed exam'}</p>
      {settings && <p className="text-sm text-neutral-400">Adaptive delivery uses these calibrated bank items. Marks and manually authored exam questions apply to fixed delivery.</p>}
      {settings && exam.status === 'PUBLISHED' && <p className="text-sm text-neutral-400">
        Selection window {settings.selectionWindow ?? 1}
      </p>}
      {exam.status === 'DRAFT' && (
        <details>
          <summary className="cursor-pointer text-sm font-medium text-indigo-300">Configure adaptive testing</summary>
          <form className="mt-4 space-y-4 text-sm" onSubmit={save}>
            <fieldset disabled={busy || saving} className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <label>Calibration scale <input className={fieldClass} name="scale" defaultValue={settings?.scale} required maxLength={100} /></label>
                <label>Minimum items <input className={fieldClass} name="minItems" type="number" min="1" max="100" defaultValue={settings?.minItems} required /></label>
                <label>Maximum items <input className={fieldClass} name="maxItems" type="number" min="1" max="100" defaultValue={settings?.maxItems} required /></label>
                <label>Precision target <input className={fieldClass} name="targetError" type="number" step="any" min="0" max="1" defaultValue={settings?.targetError} required /></label>
              </div>
              <label className="block">
                Selection window
                <span className="block text-neutral-400">Each draw uses this many of the highest-information unused items. A larger window spreads exposure across more items.</span>
                <input className={fieldClass} name="selectionWindow" type="number" min="1" max={MAX_SELECTION_WINDOW}
                  defaultValue={settings?.selectionWindow ?? DEFAULT_SELECTION_WINDOW} required />
              </label>
              {banks ? (
                <div className="space-y-2">
                  <label>Question bank
                    <select className={fieldClass} value={bankId} disabled={loadingBank} onChange={event => void browse(event.target.value)}>
                      <option value="" disabled>Select a bank</option>
                      {banks.map(bank => <option key={bank.id} value={bank.id}>{bank.title}</option>)}
                    </select>
                  </label>
                  {questions.map(question => (
                    <div key={question.id} className="flex items-start justify-between gap-2">
                      <span>{question.text}</span>
                      <button type="button" className={buttonClass} onClick={() => setCsv(value => `${value.trimEnd()}${value.trim() ? '\n' : ''}${question.id},,,`)}>Add ID</button>
                    </div>
                  ))}
                  {offset > 0 && <button type="button" className={buttonClass} disabled={loadingBank} onClick={() => void browse(bankId, offset - 20)}>Previous items</button>}
                  {offset + questions.length < total && <button type="button" className={buttonClass} disabled={loadingBank} onClick={() => void browse(bankId, offset + 20)}>Next items</button>}
                </div>
              ) : <button className={buttonClass} type="button" disabled={loadingBank} onClick={() => void browse()}>Browse bank items</button>}
              <label className="block">Calibration CSV
                <span className="block text-neutral-400">Enter one row per item with question ID, discrimination (a), difficulty (b), and guessing (c). Use parameters from the same calibration scale.</span>
                <textarea className={fieldClass} rows={5} value={csv} onChange={event => setCsv(event.target.value)} placeholder="question_id,a,b,c" required />
              </label>
              <button className={primaryClass} type="submit">Save adaptive settings</button>
              {settings && <button className={`${buttonClass} ml-2`} type="button" onClick={() => void save()}>Switch to fixed exam</button>}
            </fieldset>
          </form>
          {error && <p role="alert" className="mt-2 text-sm text-rose-300">{error}</p>}
        </details>
      )}
    </section>
  );
}
