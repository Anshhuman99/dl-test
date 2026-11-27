import Link from 'next/link';
import type { AdaptiveAnalytics } from '@/lib/adaptive-reporting';

const number = (value: number | null | undefined) => value == null ? '—' : value.toFixed(2);
const percent = (value: number | null) => value === null ? '—' : `${(value * 100).toFixed(1)}%`;
const cell = 'whitespace-nowrap px-3 py-2 text-left';
const section = 'space-y-3 overflow-x-auto rounded-xl border border-neutral-800 bg-neutral-900 p-4';

export function AdaptiveAnalyticsView({ examId, report }: {
  examId: string;
  report: AdaptiveAnalytics & { examTitle: string };
}) {
  return (
    <main className="mx-auto max-w-6xl space-y-6 px-4 py-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link href={`/dashboard/teacher/exams/${examId}`} className="text-indigo-300 underline">Exam editor</Link>
        <a href={`/api/teacher/exams/${examId}/export`} className="text-indigo-300 underline" download>Export results CSV</a>
      </div>
      <div>
        <h1 className="text-2xl font-bold">{report.examTitle} — Adaptive analytics</h1>
        <p className="text-sm text-neutral-400">Scale {report.scale} · {report.submitted} of {report.totalAttempts} attempts submitted</p>
      </div>
      <section className={section}>
        <h2 className="text-lg font-semibold">Candidate performance</h2>
        {report.candidates.length ? <table className="w-full text-sm">
          <thead><tr>{['Candidate', 'Status', 'Answered', 'Ability', 'Posterior SD', 'Stop reason'].map(label => <th className={cell} key={label}>{label}</th>)}</tr></thead>
          <tbody className="divide-y divide-neutral-800">{report.candidates.map(candidate => <tr key={candidate.attemptId}>
            <td className={cell}>{candidate.name}</td><td className={cell}>{candidate.status}</td>
            <td className={cell}>{candidate.answered}</td><td className={cell}>{number(candidate.estimate?.theta)}</td>
            <td className={cell}>{number(candidate.estimate?.standardError)}</td><td className={cell}>{candidate.stopReason ?? '—'}</td>
          </tr>)}</tbody>
        </table> : <p className="text-sm text-neutral-400">No attempts yet.</p>}
      </section>
      {([['Department', report.byDepartment], ['Batch', report.byBatch]] as const).map(([title, rows]) => <section key={title} className={section}>
        <h2 className="text-lg font-semibold">Performance by {title.toLowerCase()}</h2>
        {rows.length ? <table className="w-full text-sm">
          <thead><tr>{[title, 'Started', 'Submitted', 'Scored', 'Mean ability', 'Mean posterior SD'].map(label => <th className={cell} key={label}>{label}</th>)}</tr></thead>
          <tbody className="divide-y divide-neutral-800">{rows.map(row => <tr key={row.name}>
            <td className={cell}>{row.name}</td><td className={cell}>{row.started}</td><td className={cell}>{row.submitted}</td>
            <td className={cell}>{row.estimated}</td><td className={cell}>{number(row.meanAbility)}</td><td className={cell}>{number(row.meanStandardError)}</td>
          </tr>)}</tbody>
        </table> : <p className="text-sm text-neutral-400">No cohort results yet.</p>}
      </section>)}
      <section className={section}>
        <h2 className="text-lg font-semibold">Item analysis</h2>
        <p className="text-sm text-neutral-300">
          Selection window {report.selectionWindow} · Peak opening exposure {percent(report.peakOpeningExposure)}
          {' · '}Peak overall exposure {percent(report.peakExposure)}
        </p>
        <p className="text-sm text-neutral-400">Correctness rates use committed responses to each item. The groups who see different items may have different ability levels.</p>
        <table className="w-full text-sm">
          <thead><tr>{['Item', 'Difficulty (b)', 'Discrimination (a)', 'Guessing (c)', 'Opening exposure', 'Overall exposure', 'Never assigned', 'Unanswered', 'Correct / answered', 'Choices A / B / C / D', 'Unused distractors'].map(label => <th className={cell} key={label}>{label}</th>)}</tr></thead>
          <tbody className="divide-y divide-neutral-800">{report.items.map(item => <tr key={item.id}>
            <td className="min-w-48 px-3 py-2">{item.text}</td><td className={cell}>{number(item.b)}</td>
            <td className={cell}>{number(item.a)}</td><td className={cell}>{number(item.c)}</td>
            <td className={cell}>{item.opened} ({percent(item.openingRate)})</td>
            <td className={cell}>{item.exposed} ({percent(item.exposureRate)})</td><td className={cell}>{item.notPresented}</td><td className={cell}>{item.unanswered}</td>
            <td className={cell}>{item.answered ? `${item.correct} / ${item.answered} (${Math.round(item.proportionCorrect! * 100)}%)` : 'No responses'}</td>
            <td className={cell}>{Object.values(item.optionCounts).join(' / ')}</td>
            <td className={cell}>{item.unusedDistractors.join(', ') || '—'}</td>
          </tr>)}</tbody>
        </table>
      </section>
    </main>
  );
}
