'use client';

import { useState } from 'react';
import { SafeUser } from '@/lib/auth';

export function AdminUserManagement({ initialUsers }: { initialUsers: SafeUser[] }) {
  const [users, setUsers] = useState<SafeUser[]>(initialUsers);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<'TEACHER' | 'STUDENT' | 'ADMIN'>('STUDENT');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    setLoading(true);

    try {
      const res = await fetch('/api/admin/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, name, role, password }),
      });

      const data = await res.json();

      if (!res.ok) {
        setError(data.error || 'Failed to create user');
        setLoading(false);
        return;
      }

      setUsers((prev) => [...prev, data.user]);
      setSuccess(`User "${data.user.name}" (${data.user.role}) added successfully!`);
      setName('');
      setEmail('');
      setPassword('');
      setLoading(false);
    } catch {
      setError('A network error occurred while creating user');
      setLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Add User Form */}
      <div className="bg-neutral-900 border border-neutral-800 rounded-xl p-6">
        <h3 className="text-base font-semibold text-white mb-1">Provision Institution User</h3>
        <p className="text-xs text-neutral-400 mb-4">
          Add a new teacher, student, or administrator scoped strictly to your institution.
        </p>

        {error && (
          <div className="mb-4 p-3 rounded-lg bg-rose-950/80 border border-rose-800/80 text-rose-300 text-xs">
            {error}
          </div>
        )}

        {success && (
          <div className="mb-4 p-3 rounded-lg bg-emerald-950/80 border border-emerald-800/80 text-emerald-300 text-xs">
            {success}
          </div>
        )}

        <form onSubmit={handleCreateUser} className="grid grid-cols-1 md:grid-cols-5 gap-3">
          <div>
            <label className="block text-[11px] font-medium text-neutral-300 uppercase mb-1">
              Full Name
            </label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. John Doe"
              className="w-full px-3 py-2 text-xs bg-neutral-950 border border-neutral-800 rounded-lg text-neutral-100 focus:outline-none focus:border-blue-500"
            />
          </div>

          <div>
            <label className="block text-[11px] font-medium text-neutral-300 uppercase mb-1">
              Email
            </label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="e.g. user@institution.edu"
              className="w-full px-3 py-2 text-xs bg-neutral-950 border border-neutral-800 rounded-lg text-neutral-100 focus:outline-none focus:border-blue-500"
            />
          </div>

          <div>
            <label className="block text-[11px] font-medium text-neutral-300 uppercase mb-1">
              Role
            </label>
            <select
              value={role}
              onChange={(e) => setRole(e.target.value as 'TEACHER' | 'STUDENT' | 'ADMIN')}
              className="w-full px-3 py-2 text-xs bg-neutral-950 border border-neutral-800 rounded-lg text-neutral-100 focus:outline-none focus:border-blue-500"
            >
              <option value="STUDENT">STUDENT</option>
              <option value="TEACHER">TEACHER</option>
              <option value="ADMIN">ADMIN</option>
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-medium text-neutral-300 uppercase mb-1">
              Password (min 8 chars)
            </label>
            <input
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              className="w-full px-3 py-2 text-xs bg-neutral-950 border border-neutral-800 rounded-lg text-neutral-100 focus:outline-none focus:border-blue-500"
            />
          </div>

          <div className="flex items-end">
            <button
              type="submit"
              disabled={loading}
              className="w-full py-2 px-4 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-medium text-xs transition cursor-pointer disabled:opacity-50"
            >
              {loading ? 'Creating...' : '+ Add User'}
            </button>
          </div>
        </form>
      </div>

      {/* Users List */}
      <div className="bg-neutral-900 border border-neutral-800 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-neutral-800 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-neutral-200 uppercase tracking-wider">
            Institution Directory ({users.length} Users)
          </h3>
          <span className="text-xs text-neutral-500">Only members of this institution are visible</span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-neutral-950/70 border-b border-neutral-800 text-neutral-400 font-medium uppercase tracking-wider">
              <tr>
                <th className="px-6 py-3">Name</th>
                <th className="px-6 py-3">Email</th>
                <th className="px-6 py-3">Role</th>
                <th className="px-6 py-3">User ID</th>
                <th className="px-6 py-3">Created</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-800/60 font-mono">
              {users.map((u) => (
                <tr key={u.id} className="hover:bg-neutral-800/40 transition">
                  <td className="px-6 py-3 font-sans font-medium text-neutral-200">{u.name}</td>
                  <td className="px-6 py-3 text-neutral-300 font-sans">{u.email}</td>
                  <td className="px-6 py-3 font-sans">
                    <span
                      className={`px-2 py-0.5 rounded text-[11px] font-semibold border ${
                        u.role === 'ADMIN'
                          ? 'bg-amber-950/80 text-amber-300 border-amber-800/80'
                          : u.role === 'TEACHER'
                          ? 'bg-indigo-950/80 text-indigo-300 border-indigo-800/80'
                          : 'bg-emerald-950/80 text-emerald-300 border-emerald-800/80'
                      }`}
                    >
                      {u.role}
                    </span>
                  </td>
                  <td className="px-6 py-3 text-neutral-500 text-[11px]">{u.id}</td>
                  <td className="px-6 py-3 text-neutral-400 text-[11px] font-sans">
                    {new Date(u.createdAt).toLocaleDateString()}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
