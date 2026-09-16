'use client';

import { useState } from 'react';
import { SafeUser } from '@/lib/auth';

interface TestResult {
  status: number | string;
  ok: boolean;
  data: unknown;
}

export function TeacherStudentsList({ students }: { students: SafeUser[] }) {
  const [selectedStudent, setSelectedStudent] = useState<SafeUser | null>(null);
  const [testId, setTestId] = useState('');
  const [testResult, setTestResult] = useState<TestResult | null>(null);
  const [loadingTest, setLoadingTest] = useState(false);

  const fetchStudentDirectly = async (id: string) => {
    setLoadingTest(true);
    setTestResult(null);
    try {
      const res = await fetch(`/api/students/${id}`);
      const data = await res.json();
      setTestResult({
        status: res.status,
        ok: res.ok,
        data,
      });
      if (res.ok && data.student) {
        setSelectedStudent(data.student);
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unknown error';
      setTestResult({
        status: 'Network Error',
        ok: false,
        data: msg,
      });
    } finally {
      setLoadingTest(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Student Directory */}
      <div className="bg-neutral-900 border border-neutral-800 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-neutral-800 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-neutral-200 uppercase tracking-wider">
            Enrolled Candidates ({students.length})
          </h3>
          <span className="text-xs text-neutral-500">Filtered strictly to your institution</span>
        </div>

        {students.length === 0 ? (
          <div className="p-8 text-center text-xs text-neutral-500">
            No students enrolled in this institution yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-neutral-950/70 border-b border-neutral-800 text-neutral-400 font-medium uppercase tracking-wider">
                <tr>
                  <th className="px-6 py-3">Student Name</th>
                  <th className="px-6 py-3">Email</th>
                  <th className="px-6 py-3">Candidate ID</th>
                  <th className="px-6 py-3 text-right">Direct API Access</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-800/60 font-mono">
                {students.map((s) => (
                  <tr key={s.id} className="hover:bg-neutral-800/40 transition">
                    <td className="px-6 py-3 font-sans font-medium text-neutral-200">{s.name}</td>
                    <td className="px-6 py-3 text-neutral-300 font-sans">{s.email}</td>
                    <td className="px-6 py-3 text-neutral-500 text-[11px]">{s.id}</td>
                    <td className="px-6 py-3 text-right font-sans">
                      <button
                        onClick={() => fetchStudentDirectly(s.id)}
                        className="px-2.5 py-1 text-xs rounded bg-neutral-800 hover:bg-neutral-700 text-blue-400 border border-neutral-700 cursor-pointer transition"
                      >
                        Inspect /api/students/{'{id}'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Direct ID Manipulation Security Test Tool */}
      <div className="bg-neutral-900 border border-neutral-800 rounded-xl p-6 space-y-4">
        <div>
          <h4 className="text-sm font-semibold text-white uppercase tracking-wider">
            Interactive Security Verifier: Direct ID Manipulation (AT-04 / AT-05)
          </h4>
          <p className="text-xs text-neutral-400 mt-1">
            Test direct endpoint calls against <code className="text-blue-400 font-mono">/api/students/:id</code>.
            Enter any candidate UUID (including one from another institution) to verify that cross-tenant access is rejected with 404.
          </p>
        </div>

        <div className="flex flex-col sm:flex-row gap-2">
          <input
            type="text"
            value={testId}
            onChange={(e) => setTestId(e.target.value)}
            placeholder="Paste Student UUID (e.g. b0000000-0000-0000-0000-000000000023)"
            className="flex-1 px-3.5 py-2 text-xs bg-neutral-950 border border-neutral-800 rounded-lg text-neutral-100 font-mono focus:outline-none focus:border-blue-500"
          />
          <button
            onClick={() => fetchStudentDirectly(testId)}
            disabled={!testId || loadingTest}
            className="px-4 py-2 bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-medium rounded-lg cursor-pointer transition"
          >
            {loadingTest ? 'Querying...' : 'Execute Direct API Call'}
          </button>
        </div>

        {testResult && (
          <div
            className={`p-4 rounded-lg border text-xs font-mono space-y-2 ${
              testResult.ok
                ? 'bg-emerald-950/40 border-emerald-800/60 text-emerald-300'
                : 'bg-rose-950/40 border-rose-800/60 text-rose-300'
            }`}
          >
            <div className="flex justify-between items-center">
              <span className="font-bold">HTTP Status: {testResult.status}</span>
              <span className="text-[11px] px-2 py-0.5 rounded bg-neutral-950 text-neutral-300 border border-neutral-800">
                {testResult.ok ? 'Access Authorized (Same Tenant)' : 'Access Blocked (Tenant Isolation Enforced)'}
              </span>
            </div>
            <pre className="p-2 bg-neutral-950/80 rounded overflow-x-auto text-[11px] text-neutral-200">
              {JSON.stringify(testResult.data, null, 2)}
            </pre>
          </div>
        )}
      </div>

      {/* Candidate Inspector Modal/Panel */}
      {selectedStudent && (
        <div className="bg-neutral-900 border border-neutral-800 rounded-xl p-6">
          <div className="flex justify-between items-start mb-4">
            <div>
              <h4 className="text-sm font-semibold text-white">Inspected Candidate Record</h4>
              <p className="text-xs text-neutral-500">Verified server-side response</p>
            </div>
            <button
              onClick={() => setSelectedStudent(null)}
              className="text-xs text-neutral-400 hover:text-white cursor-pointer"
            >
              Close
            </button>
          </div>

          <div className="grid grid-cols-2 gap-4 text-xs font-mono bg-neutral-950 p-4 rounded-lg border border-neutral-800">
            <div>
              <span className="text-neutral-500 block">Name:</span>
              <span className="text-neutral-200 font-sans font-medium">{selectedStudent.name}</span>
            </div>
            <div>
              <span className="text-neutral-500 block">Email:</span>
              <span className="text-neutral-200 font-sans">{selectedStudent.email}</span>
            </div>
            <div>
              <span className="text-neutral-500 block">Student UUID:</span>
              <span className="text-neutral-300">{selectedStudent.id}</span>
            </div>
            <div>
              <span className="text-neutral-500 block">Institution ID:</span>
              <span className="text-neutral-300">{selectedStudent.institutionId}</span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
