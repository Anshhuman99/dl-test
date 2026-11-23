'use client';

import { useState } from 'react';
import type { PrivacyAuditEntry, PrivacyPolicy } from '@/lib/biometric-privacy';

export function ProctorPrivacySettings({ initialPolicy, students }: {
  initialPolicy: PrivacyPolicy;
  students: { id: string; name: string; hold: boolean }[];
}) {
  const [policy, setPolicy] = useState(initialPolicy);
  const [profiles, setProfiles] = useState(students);
  const [studentId, setStudentId] = useState('');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [audit, setAudit] = useState<PrivacyAuditEntry[] | null>(null);
  const profile = profiles.find(student => student.id === studentId);
  const inputStyle = 'rounded border border-neutral-700 bg-neutral-800 p-2 text-neutral-100';
  const buttonStyle = 'rounded border border-neutral-700 px-3 py-2 hover:bg-neutral-800 disabled:opacity-50';

  async function save(body: object, message: string, onSuccess?: () => void) {
    setBusy(true);
    setFeedback('');
    try {
      const response = await fetch('/api/admin/proctoring-privacy', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      if (!response.ok) throw new Error((await response.json()).error || 'Unable to update privacy settings.');
      onSuccess?.();
      setFeedback(message);
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : 'Unable to update privacy settings.');
    } finally {
      setBusy(false);
    }
  }

  async function loadAudit() {
    setBusy(true);
    try {
      const response = await fetch('/api/admin/proctoring-privacy?audit', { cache: 'no-store' });
      if (!response.ok) throw new Error('Unable to load the privacy audit.');
      setAudit((await response.json()).entries);
    } catch {
      setFeedback('Unable to load the privacy audit.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-label="Proctoring privacy" className="space-y-4 rounded-xl border border-neutral-800 bg-neutral-900 p-5 text-sm">
      <h2 className="text-lg font-semibold text-white">Proctoring privacy</h2>
      <form className="flex flex-wrap items-end gap-3" onSubmit={event => {
        event.preventDefault();
        void save({ action: 'policy', policy }, 'Privacy policy saved.');
      }}>
        <label className="grid gap-1">Template retention (days after exam)
          <input className={inputStyle} type="number" min={1} max={3650} required value={policy.templateDays}
            onChange={event => setPolicy({ ...policy, templateDays: Number(event.target.value) })} />
        </label>
        <label className="grid gap-1">Event and evidence retention (days)
          <input className={inputStyle} type="number" min={1} max={3650} required value={policy.eventDays}
            onChange={event => setPolicy({ ...policy, eventDays: Number(event.target.value) })} />
        </label>
        <label className="grid gap-1">Evidence level
          <select className={inputStyle} value={policy.evidenceMode}
            onChange={event => setPolicy({ ...policy, evidenceMode: event.target.value as PrivacyPolicy['evidenceMode'] })}>
            <option value="metadata">Metadata only</option>
            <option value="snapshot">Snapshots on alerts</option>
            <option value="clip">Short clips on alerts</option>
          </select>
        </label>
        <button className={buttonStyle} disabled={busy}>Save policy</button>
      </form>

      <div className="flex flex-wrap items-end gap-3 border-t border-neutral-800 pt-4">
        <label className="grid gap-1">Student face enrollment
          <select className={inputStyle} value={studentId} onChange={event => setStudentId(event.target.value)}>
            <option value="">Choose an enrollment</option>
            {profiles.map(student => <option key={student.id} value={student.id}>{student.name}{student.hold ? ' (on hold)' : ''}</option>)}
          </select>
        </label>
        <button className={buttonStyle} type="button" disabled={busy || !profile}
          onClick={() => {
            if (!profile) return;
            const hold = !profile.hold;
            void save({ action: 'hold', studentId, hold }, hold ? 'Retention hold applied.' : 'Retention hold released.',
              () => setProfiles(items => items.map(item => item.id === studentId ? { ...item, hold } : item)));
          }}>
          {profile?.hold ? 'Release hold' : 'Place on hold'}
        </button>
        <button className={buttonStyle} type="button" disabled={busy || !profile || profile.hold}
          onClick={() => {
            if (!window.confirm('Delete this face enrollment? The student will need to enroll again.')) return;
            void save({ action: 'delete', studentId }, 'Face enrollment deleted.', () => {
              setProfiles(items => items.filter(item => item.id !== studentId));
              setStudentId('');
            });
          }}>
          Delete enrollment
        </button>
      </div>

      <div className="border-t border-neutral-800 pt-4">
        <button className={buttonStyle} type="button" disabled={busy} onClick={() => void loadAudit()}>
          {audit ? 'Refresh privacy audit' : 'View recent privacy audit'}
        </button>
        {audit && (audit.length ? (
          <ul className="mt-3 max-h-60 divide-y divide-neutral-800 overflow-y-auto">
            {audit.map(entry => (
              <li key={entry.id} className="flex flex-wrap gap-x-3 gap-y-1 py-2">
                <span>{entry.action.replaceAll('_', ' ').toLowerCase()}</span>
                <span>{entry.actor}</span>
                {entry.subjectId && <span className="font-mono text-xs text-neutral-400">{entry.subjectId}</span>}
                <time dateTime={entry.createdAt} className="text-xs text-neutral-400">
                  {new Date(entry.createdAt).toLocaleString()}
                </time>
              </li>
            ))}
          </ul>
        ) : <p className="mt-3">No privacy actions recorded.</p>)}
      </div>
      {feedback && <p role="status" className="text-neutral-200">{feedback}</p>}
    </section>
  );
}
