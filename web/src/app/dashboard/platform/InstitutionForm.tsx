'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';

const inputClass = 'mt-1.5 block w-full rounded-lg border border-neutral-700 bg-neutral-950 px-3 py-2 text-neutral-100 focus:border-blue-400 focus:outline-none';

export function InstitutionForm() {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [created, setCreated] = useState('');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const form = event.currentTarget;
    const input = Object.fromEntries(new FormData(form));
    setPending(true);
    setError('');
    setCreated('');
    try {
      const response = await fetch('/api/platform/institutions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      });
      const data = await response.json();
      if (!response.ok) {
        setError(data.error ?? 'Could not create the institution.');
        return;
      }
      form.reset();
      setCreated(`${data.institution.name} was added. Its administrator can now sign in.`);
      router.refresh();
    } catch {
      setError('Could not confirm creation. Refresh the directory before trying again.');
    } finally {
      setPending(false);
    }
  }

  return (
    <form method="post" onSubmit={submit} className="space-y-4 rounded-xl border border-neutral-800 bg-neutral-900 p-5">
      <h3 className="text-lg font-semibold">Add an institution</h3>
      <fieldset disabled={pending} className="space-y-4">
        <label className="block text-sm">Institution name
          <input className={inputClass} name="name" required maxLength={255} placeholder="Example College" />
        </label>
        <label className="block text-sm">Institution slug
          <input className={inputClass} name="slug" required maxLength={100} placeholder="example-college" aria-describedby="slug-hint" />
          <span id="slug-hint" className="mt-1 block text-xs text-neutral-400">Use letters, numbers, and hyphens.</span>
        </label>
        <div className="border-t border-neutral-800 pt-4">
          <h4 className="text-sm font-semibold">First college administrator</h4>
        </div>
        <label className="block text-sm">Full name
          <input className={inputClass} name="adminName" required maxLength={255} />
        </label>
        <label className="block text-sm">Email
          <input className={inputClass} name="adminEmail" type="email" required maxLength={255} autoComplete="off" />
        </label>
        <label className="block text-sm">Initial password
          <input className={inputClass} name="adminPassword" type="password" required minLength={12} maxLength={256} autoComplete="new-password" />
        </label>
        <button className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-500 disabled:opacity-50" type="submit">
          {pending ? 'Adding institution…' : 'Add institution'}
        </button>
      </fieldset>
      {error && <p className="text-sm text-rose-300" role="alert">{error}</p>}
      {created && <p className="text-sm text-emerald-300" role="status">{created}</p>}
    </form>
  );
}
