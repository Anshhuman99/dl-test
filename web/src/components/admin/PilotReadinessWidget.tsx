'use client';

import React, { useState } from 'react';
import type { PilotReadinessReport } from '@/lib/exam-types';

interface PilotReadinessWidgetProps {
  initialReport: PilotReadinessReport;
}

export function PilotReadinessWidget({ initialReport }: PilotReadinessWidgetProps) {
  const [report, setReport] = useState<PilotReadinessReport>(initialReport);
  const [loading, setLoading] = useState(false);
  const [expanded, setExpanded] = useState(false);

  const runDiagnostics = async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/admin/pilot-readiness');
      if (res.ok) {
        const data = await res.json();
        setReport(data);
      }
    } catch (err) {
      console.error('Failed to run diagnostics:', err);
    } finally {
      setLoading(false);
    }
  };

  const isReady = report.status === 'READY_FOR_PILOT';

  const phaseList = [
    { name: 'Phase 01: Platform Foundation & Next.js Baseline', ready: report.features.foundation },
    { name: 'Phase 02: Multi-Tenant Architecture & RBAC Isolation', ready: report.features.authAndTenancy },
    { name: 'Phase 03: Exam Authoring & Question Bank Engine', ready: report.features.examAuthoring },
    { name: 'Phase 04: Secure CBT Engine & Anti-Tamper Clock', ready: report.features.cbtEngine },
    { name: 'Phase 05: Evaluation, Negative Marking & Scoring', ready: report.features.evaluationScoring },
    { name: 'Phase 06: Results Publishing & Analytics Dashboard', ready: report.features.analyticsAndResults },
    { name: 'Phase 07: Biometric Face Verification System', ready: report.features.faceVerification },
    { name: 'Phase 08: Client Security Surveillance & Audit Events', ready: report.features.securityEvents },
    { name: 'Phase 09: Computer Laboratory Pilot & Live Proctoring', ready: report.features.labPilot },
  ];

  return (
    <div className="rounded-xl border border-neutral-800 bg-neutral-900 p-6 space-y-5">
      {/* Title & Status */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="text-base font-bold text-white">Institutional Pilot Readiness Diagnostic</span>
            <span
              className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                isReady
                  ? 'bg-emerald-950 text-emerald-300 border border-emerald-700'
                  : 'bg-rose-950 text-rose-300 border border-rose-700'
              }`}
            >
              {isReady ? 'READY FOR LAB PILOT' : 'ACTION REQUIRED'}
            </span>
          </div>
          <p className="text-xs text-neutral-400 mt-1">
            End-to-end verification of multi-tenant database clusters, biometric microservices, LAN security, and all 9 platform subsystems.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <button
            onClick={() => setExpanded(!expanded)}
            className="rounded-lg bg-neutral-800 px-3 py-1.5 text-xs font-medium text-neutral-300 hover:bg-neutral-700 transition"
          >
            {expanded ? 'Hide Diagnostics' : 'View Diagnostics'}
          </button>
          <button
            onClick={runDiagnostics}
            disabled={loading}
            className="rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50 transition"
          >
            {loading ? 'Validating...' : '🔄 Run Full Diagnostic'}
          </button>
        </div>
      </div>

      {/* Latency & Connectivity Bar */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="rounded-lg border border-neutral-800 bg-neutral-950/60 p-3">
          <span className="text-xs text-neutral-400">PostgreSQL Status</span>
          <p className="mt-1 text-sm font-semibold text-emerald-400">
            {report.database.healthy ? '● Operational & Connected' : '✕ Connection Failure'}
          </p>
        </div>
        <div className="rounded-lg border border-neutral-800 bg-neutral-950/60 p-3">
          <span className="text-xs text-neutral-400">Database Query Latency</span>
          <p className="mt-1 text-sm font-mono font-semibold text-neutral-200">
            ⚡ {report.database.latencyMs} ms
          </p>
        </div>
        <div className="rounded-lg border border-neutral-800 bg-neutral-950/60 p-3">
          <span className="text-xs text-neutral-400">Active DB Connections</span>
          <p className="mt-1 text-sm font-mono font-semibold text-neutral-200">
            🏊 {report.database.activeConnections} pool sessions
          </p>
        </div>
      </div>

      {/* 9-Phase Readiness Checklist */}
      <div className="rounded-lg border border-neutral-800/80 bg-neutral-950/40 p-4">
        <h4 className="text-xs font-semibold uppercase tracking-wider text-neutral-400 mb-3">
          Platform Architecture & Phase Verification Matrix (Phases 01 – 09)
        </h4>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-2 text-xs">
          {phaseList.map((item, idx) => (
            <div
              key={idx}
              className="flex items-center gap-2 rounded bg-neutral-900/60 px-2.5 py-2 border border-neutral-800/50"
            >
              <span className={item.ready ? 'text-emerald-400' : 'text-rose-400'}>
                {item.ready ? '✓' : '✕'}
              </span>
              <span className="text-neutral-300 font-medium truncate">{item.name}</span>
            </div>
          ))}
        </div>
      </div>

      {/* Diagnostics Logs Drawer */}
      {expanded && (
        <div className="rounded-lg border border-neutral-800 bg-neutral-950 p-4 space-y-2">
          <h4 className="text-xs font-mono uppercase text-neutral-400">
            System Diagnostics Trace ({new Date(report.timestamp).toLocaleTimeString()})
          </h4>
          <div className="max-h-40 overflow-y-auto space-y-1 font-mono text-xs text-neutral-300">
            {report.diagnostics.map((diag, i) => (
              <div key={i} className="flex items-center gap-2">
                <span className="text-emerald-500">›</span>
                <span>{diag}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
