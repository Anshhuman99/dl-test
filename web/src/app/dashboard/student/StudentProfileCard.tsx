'use client';

import { useState } from 'react';
import { SafeUser, InstitutionSummary } from '@/lib/auth';

export function StudentProfileCard({
  user,
  institution,
}: {
  user: SafeUser;
  institution: InstitutionSummary;
}) {
  const [name, setName] = useState(user.name);
  const [tamperRole, setTamperRole] = useState(false);
  const [tamperTenant, setTamperTenant] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ text: string; success: boolean } | null>(null);
  const [loading, setLoading] = useState(false);

  const handleUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setStatusMsg(null);

    const payload: Record<string, unknown> = { name };

    // Deliberate security tampering simulation for AT-07
    if (tamperRole) {
      payload.role = 'ADMIN';
    }
    if (tamperTenant) {
      payload.institution_id = '00000000-0000-0000-0000-000000000000';
    }

    try {
      const res = await fetch(`/api/students/${user.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      const data = await res.json();

      if (!res.ok) {
        setStatusMsg({
          text: `Update rejected (${res.status}): ${data.error}`,
          success: false,
        });
      } else {
        setStatusMsg({
          text: `Profile updated successfully! Role remains: ${data.student.role}`,
          success: true,
        });
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unknown error';
      setStatusMsg({
        text: `Network error: ${msg}`,
        success: false,
      });
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Candidate Profile Details */}
      <div className="bg-neutral-900 border border-neutral-800 rounded-xl p-6 space-y-4">
        <h3 className="text-base font-semibold text-white">Candidate Registration Details</h3>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs font-mono bg-neutral-950 p-4 rounded-lg border border-neutral-800">
          <div>
            <span className="text-neutral-500 block mb-0.5">Candidate Name:</span>
            <span className="text-neutral-200 font-sans font-medium text-sm">{user.name}</span>
          </div>
          <div>
            <span className="text-neutral-500 block mb-0.5">Candidate Email:</span>
            <span className="text-neutral-200 font-sans">{user.email}</span>
          </div>
          <div>
            <span className="text-neutral-500 block mb-0.5">Assigned Institution:</span>
            <span className="text-neutral-200 font-sans">{institution.name}</span>
          </div>
          <div>
            <span className="text-neutral-500 block mb-0.5">Institution ID:</span>
            <span className="text-neutral-400">{institution.id}</span>
          </div>
          <div>
            <span className="text-neutral-500 block mb-0.5">Candidate UUID:</span>
            <span className="text-neutral-400">{user.id}</span>
          </div>
          <div>
            <span className="text-neutral-500 block mb-0.5">Account Role:</span>
            <span className="text-emerald-400 font-sans font-semibold">{user.role}</span>
          </div>
        </div>
      </div>

      {/* Security Verification & Profile Update: AT-07 Role Escalation Testing */}
      <div className="bg-neutral-900 border border-neutral-800 rounded-xl p-6 space-y-4">
        <div>
          <h4 className="text-sm font-semibold text-white uppercase tracking-wider">
            Security Verifier: Role Manipulation & Privilege Escalation (AT-07)
          </h4>
          <p className="text-xs text-neutral-400 mt-1">
            Test updating candidate profile name. You can also simulate malicious payload injection
            (e.g. attempting to send <code className="text-rose-400">role: &apos;ADMIN&apos;</code>) to verify that the server refuses privilege escalation.
          </p>
        </div>

        {statusMsg && (
          <div
            className={`p-3.5 rounded-lg text-xs font-mono ${
              statusMsg.success
                ? 'bg-emerald-950/50 border border-emerald-800/80 text-emerald-300'
                : 'bg-rose-950/50 border border-rose-800/80 text-rose-300'
            }`}
          >
            {statusMsg.text}
          </div>
        )}

        <form onSubmit={handleUpdate} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-neutral-300 mb-1">
              Candidate Display Name
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full sm:w-80 px-3.5 py-2 text-xs bg-neutral-950 border border-neutral-800 rounded-lg text-neutral-100 focus:outline-none focus:border-blue-500 font-sans"
            />
          </div>

          <div className="pt-2 border-t border-neutral-800/80 space-y-2">
            <div className="text-xs font-semibold text-neutral-400">
              Malicious Payload Simulation Options:
            </div>
            <div className="flex flex-col sm:flex-row gap-4 text-xs">
              <label className="flex items-center gap-2 cursor-pointer text-neutral-300">
                <input
                  type="checkbox"
                  checked={tamperRole}
                  onChange={(e) => setTamperRole(e.target.checked)}
                  className="rounded border-neutral-700 bg-neutral-950 text-rose-500 focus:ring-0"
                />
                <span className="text-rose-400 font-mono">Inject role=&apos;ADMIN&apos; into request body</span>
              </label>

              <label className="flex items-center gap-2 cursor-pointer text-neutral-300">
                <input
                  type="checkbox"
                  checked={tamperTenant}
                  onChange={(e) => setTamperTenant(e.target.checked)}
                  className="rounded border-neutral-700 bg-neutral-950 text-rose-500 focus:ring-0"
                />
                <span className="text-rose-400 font-mono">Inject forged institution_id</span>
              </label>
            </div>
          </div>

          <button
            type="submit"
            disabled={loading}
            className="px-4 py-2 bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium rounded-lg cursor-pointer transition disabled:opacity-50"
          >
            {loading ? 'Sending Request...' : 'Send PATCH /api/students/:id'}
          </button>
        </form>
      </div>
    </div>
  );
}
