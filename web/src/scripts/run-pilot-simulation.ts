/**
 * DI Test v0.2 — Controlled Institutional Pilot Simulation Script
 * Executes end-to-end pilot with synthetic institution, accounts, workstations,
 * network failure recovery, timer expiry auto-submission, and proctoring controls.
 */

import { Pool } from 'pg';
import { getDatabasePool, closeDatabasePool } from '../lib/db';
import { hashPassword } from '../lib/password';
import {
  createExam,
  addQuestion,
  publishExam,
  startOrResumeAttempt,
  saveStudentAnswer,
  submitExamAttempt,
  getExamAnalytics,
} from '../lib/cbt-service';
import {
  createLabWorkstation,
  allocateCandidate,
  grantTimeExtension,
} from '../lib/pilot-service';
import { enrollStudentFace, verifyAttemptFace } from '../lib/face-service';
import { loadBiometricTestFaces } from '../tests/fixtures/biometric-test-faces';
import { recordSecurityEvent } from '../lib/security-service';

export interface PilotSimulationResult {
  institutionId: string;
  institutionName: string;
  examId: string;
  totalCandidates: number;
  completedAttempts: number;
  passRate: number;
  averageScore: number;
  candidateResults: Array<{
    name: string;
    email: string;
    workstation: string;
    scenario: string;
    score: number;
    totalMarks: number;
    passed: boolean;
    integrityScore: number;
  }>;
  incidentsLogged: number;
}

export async function runPilotSimulation(poolOverride?: Pool): Promise<PilotSimulationResult> {
  const pool = poolOverride || getDatabasePool();
  console.log('\n===============================================================');
  console.log('🏛️  DI TEST v0.2: CONTROLLED INSTITUTIONAL PILOT SIMULATION');
  console.log('===============================================================\n');

  // 1. Create Pilot Institution
  console.log('1. Setting up synthetic pilot institution...');
  const instSlug = `pinnacle-pilot-${Date.now()}`;
  const instRes = await pool.query(
    `INSERT INTO institutions (name, slug)
     VALUES ($1, $2)
     RETURNING id, name`,
    ['Pinnacle Engineering College (Pilot Lab)', instSlug]
  );
  const institution = instRes.rows[0];
  const institutionId = institution.id;
  console.log(`   ✓ Institution created: ${institution.name} (ID: ${institutionId})`);

  // 2. Setup Synthetic Accounts (1 Admin, 1 Teacher, 5 Students)
  console.log('\n2. Provisioning synthetic accounts...');
  const defaultHash = await hashPassword('PilotPass2026!');

  const userRes = await pool.query(
    `INSERT INTO users (institution_id, email, name, password_hash, role)
     VALUES 
       ($1, $2, 'Dr. Sunita Sharma', $3, 'TEACHER'),
       ($1, $4, 'System Administrator', $3, 'ADMIN'),
       ($1, $5, 'Aarav Mehta', $3, 'STUDENT'),
       ($1, $6, 'Diya Patel', $3, 'STUDENT'),
       ($1, $7, 'Rohan Verma', $3, 'STUDENT'),
       ($1, $8, 'Ananya Iyer', $3, 'STUDENT'),
       ($1, $9, 'Vikram Singh', $3, 'STUDENT')
     RETURNING id, name, email, role`,
    [
      institutionId,
      `dr.sharma.${Date.now()}@pinnacle.edu`,
      defaultHash,
      `admin.${Date.now()}@pinnacle.edu`,
      `aarav.${Date.now()}@pinnacle.edu`,
      `diya.${Date.now()}@pinnacle.edu`,
      `rohan.${Date.now()}@pinnacle.edu`,
      `ananya.${Date.now()}@pinnacle.edu`,
      `vikram.${Date.now()}@pinnacle.edu`,
    ]
  );

  const teacher = userRes.rows.find((u) => u.role === 'TEACHER')!;
  const students = userRes.rows.filter((u) => u.role === 'STUDENT');
  console.log(`   ✓ Teacher provisioned: ${teacher.name} (${teacher.email})`);
  console.log(`   ✓ ${students.length} Student candidates provisioned.`);

  // 3. Setup Lab Workstations in Computer Laboratory 1
  console.log('\n3. Provisioning Computer Lab 1 workstations...');
  const workstations = [];
  for (let i = 1; i <= 5; i++) {
    const ws = await createLabWorkstation(
      institutionId,
      'Computer Lab 1',
      `WS-0${i}`,
      `192.168.1.10${i}`
    );
    workstations.push(ws);
    console.log(`   ✓ Workstation registered: ${ws.stationCode} (IP: ${ws.ipAddress})`);
  }

  // 4. Enroll Student Face Profiles
  console.log('\n4. Enrolling baseline face profiles for candidates...');
  // Valid face photo fixture
  const biometricTestFaces = loadBiometricTestFaces();
  const faceBytes = biometricTestFaces.candidateAPhoto;
  for (const s of students) {
    await enrollStudentFace(s.id, institutionId, faceBytes);
  }
  console.log('   ✓ Baseline biometric profiles enrolled for all 5 candidates.');

  // 5. Create 10-Question Diagnostic Examination
  console.log('\n5. Teacher authoring pilot diagnostic examination...');
  const exam = await createExam(institutionId, teacher.id, {
    title: 'Pinnacle Systems Engineering Pilot Diagnostic',
    instructions:
      'Official Institutional Pilot CBT. Choose the single best answer for each question. Negative marking applies (-1 per incorrect answer).',
    durationMinutes: 45,
    totalMarks: 50,
    negativeMarking: 1,
    startsAt: new Date(Date.now() - 3600000).toISOString(),
    endsAt: new Date(Date.now() + 86400000).toISOString(),
  });

  const questionDefs = [
    {
      text: 'Which CPU scheduling algorithm gives minimum average waiting time?',
      subject: 'Operating Systems',
      topic: 'Scheduling',
      options: [
        { label: 'A' as const, text: 'Shortest Job First (SJF)', isCorrect: true },
        { label: 'B' as const, text: 'First Come First Served (FCFS)', isCorrect: false },
        { label: 'C' as const, text: 'Round Robin (RR)', isCorrect: false },
        { label: 'D' as const, text: 'Priority Scheduling', isCorrect: false },
      ],
    },
    {
      text: 'Which network layer protocol provides connection-oriented, reliable byte stream transfer?',
      subject: 'Networking',
      topic: 'Transport Layer',
      options: [
        { label: 'A' as const, text: 'UDP', isCorrect: false },
        { label: 'B' as const, text: 'TCP', isCorrect: true },
        { label: 'C' as const, text: 'ICMP', isCorrect: false },
        { label: 'D' as const, text: 'IP', isCorrect: false },
      ],
    },
    {
      text: 'What is the average time complexity of QuickSort?',
      subject: 'Algorithms',
      topic: 'Sorting',
      options: [
        { label: 'A' as const, text: 'O(n)', isCorrect: false },
        { label: 'B' as const, text: 'O(n²)', isCorrect: false },
        { label: 'C' as const, text: 'O(n log n)', isCorrect: true },
        { label: 'D' as const, text: 'O(log n)', isCorrect: false },
      ],
    },
    {
      text: 'In SQL, which constraint uniquely identifies each record in a database table?',
      subject: 'Databases',
      topic: 'Relational Schema',
      options: [
        { label: 'A' as const, text: 'FOREIGN KEY', isCorrect: false },
        { label: 'B' as const, text: 'CHECK', isCorrect: false },
        { label: 'C' as const, text: 'PRIMARY KEY', isCorrect: true },
        { label: 'D' as const, text: 'DEFAULT', isCorrect: false },
      ],
    },
    {
      text: 'Which memory allocation scheme is prone to external fragmentation?',
      subject: 'Operating Systems',
      topic: 'Memory Management',
      options: [
        { label: 'A' as const, text: 'Paging', isCorrect: false },
        { label: 'B' as const, text: 'Segmentation', isCorrect: true },
        { label: 'C' as const, text: 'Virtual Memory with fixed frames', isCorrect: false },
        { label: 'D' as const, text: 'Inverted Page Table', isCorrect: false },
      ],
    },
    {
      text: 'What port is standard for HTTPS communication?',
      subject: 'Networking',
      topic: 'Web Protocols',
      options: [
        { label: 'A' as const, text: '80', isCorrect: false },
        { label: 'B' as const, text: '443', isCorrect: true },
        { label: 'C' as const, text: '8080', isCorrect: false },
        { label: 'D' as const, text: '22', isCorrect: false },
      ],
    },
    {
      text: 'Which data structure is naturally used for breadth-first traversal of a graph?',
      subject: 'Algorithms',
      topic: 'Graph Theory',
      options: [
        { label: 'A' as const, text: 'Stack', isCorrect: false },
        { label: 'B' as const, text: 'Queue', isCorrect: true },
        { label: 'C' as const, text: 'Priority Queue', isCorrect: false },
        { label: 'D' as const, text: 'Hash Table', isCorrect: false },
      ],
    },
    {
      text: 'What does ACID stand for in database transaction theory?',
      subject: 'Databases',
      topic: 'Transactions',
      options: [
        { label: 'A' as const, text: 'Atomicity, Consistency, Isolation, Durability', isCorrect: true },
        { label: 'B' as const, text: 'Accuracy, Concurrency, Integrity, Durability', isCorrect: false },
        { label: 'C' as const, text: 'Availability, Consistency, Isolation, Distribution', isCorrect: false },
        { label: 'D' as const, text: 'Atomicity, Centralization, Indexing, Decoupling', isCorrect: false },
      ],
    },
    {
      text: 'In public-key cryptography, which key is used to sign digital signatures?',
      subject: 'Security',
      topic: 'Cryptography',
      options: [
        { label: 'A' as const, text: 'Receiver public key', isCorrect: false },
        { label: 'B' as const, text: 'Sender private key', isCorrect: true },
        { label: 'C' as const, text: 'Sender public key', isCorrect: false },
        { label: 'D' as const, text: 'Certificate Authority public key', isCorrect: false },
      ],
    },
    {
      text: 'Which semaphore operation increments the semaphore value and unblocks waiting processes?',
      subject: 'Operating Systems',
      topic: 'Concurrency',
      options: [
        { label: 'A' as const, text: 'Wait() / P()', isCorrect: false },
        { label: 'B' as const, text: 'Signal() / V()', isCorrect: true },
        { label: 'C' as const, text: 'Yield()', isCorrect: false },
        { label: 'D' as const, text: 'Sleep()', isCorrect: false },
      ],
    },
  ];

  for (const q of questionDefs) {
    await addQuestion(exam.id, institutionId, {
      text: q.text,
      marks: 5,
      subject: q.subject,
      topic: q.topic,
      options: q.options,
    });
  }

  const published = await publishExam(exam.id, institutionId);
  console.log(`   ✓ Exam published: "${published.title}" (${published.questions.length} questions, 50 marks)`);

  // 6. Allocate Candidates to Workstations
  console.log('\n6. Allocating candidate roster to workstations...');
  for (let i = 0; i < 5; i++) {
    await allocateCandidate(published.id, institutionId, students[i].id, workstations[i].id);
    console.log(`   ✓ Candidate ${students[i].name} assigned to ${workstations[i].stationCode}`);
  }

  // 7. Execute Controlled Simulations
  console.log('\n7. Executing Candidate Examination Scenarios...');
  const questionsList = published.questions;
  const candidateResults = [];
  let incidentsLogged = 0;

  // Scenario 1: Aarav Mehta — Normal Top Performance
  console.log('\n--- Scenario 1: Normal Top Performer (Aarav Mehta, WS-01) ---');
  {
    const s = students[0];
    const ws = workstations[0];
    const attempt = await startOrResumeAttempt(published.id, institutionId, s.id, ws.ipAddress || undefined);
    console.log(`   [Aarav] Attempt started at ${attempt.startedAt}. Remaining: ${attempt.remainingSeconds}s`);

    // Answers all 10 correctly
    for (const q of questionsList) {
      const correctOpt = q.options.find((o) => o.isCorrect)!;
      await saveStudentAnswer(attempt.id, institutionId, s.id, {
        questionId: q.id,
        selectedOptionId: correctOpt.id,
      });
    }
    const result = await submitExamAttempt(attempt.id, institutionId, s.id);
    if (result.score === null || result.totalMarks === null) throw new Error('Expected a fixed-exam result.');
    console.log(`   [Aarav] Submitted cleanly. Score: ${result.score}/50 (${result.percentage}%) - PASS`);
    candidateResults.push({
      name: s.name,
      email: s.email,
      workstation: ws.stationCode,
      scenario: 'Normal Completion (Full marks)',
      score: result.score,
      totalMarks: result.totalMarks,
      passed: result.score >= 20,
      integrityScore: 100,
    });
  }

  // Scenario 2: Diya Patel — Standard Average Performer
  console.log('\n--- Scenario 2: Standard Candidate (Diya Patel, WS-02) ---');
  {
    const s = students[1];
    const ws = workstations[1];
    const attempt = await startOrResumeAttempt(published.id, institutionId, s.id, ws.ipAddress || undefined);

    // Answers 6 correctly, 4 incorrectly
    for (let i = 0; i < questionsList.length; i++) {
      const q = questionsList[i];
      const optToSelect = i < 6 ? q.options.find((o) => o.isCorrect)! : q.options.find((o) => !o.isCorrect)!;
      await saveStudentAnswer(attempt.id, institutionId, s.id, {
        questionId: q.id,
        selectedOptionId: optToSelect.id,
      });
    }
    const result = await submitExamAttempt(attempt.id, institutionId, s.id);
    if (result.score === null || result.totalMarks === null) throw new Error('Expected a fixed-exam result.');
    console.log(`   [Diya] Submitted. Score: ${result.score}/50 (${result.percentage}%) - PASS`);
    candidateResults.push({
      name: s.name,
      email: s.email,
      workstation: ws.stationCode,
      scenario: 'Standard Completion (6 correct, 4 incorrect with penalty)',
      score: result.score,
      totalMarks: result.totalMarks,
      passed: result.score >= 20,
      integrityScore: 100,
    });
  }

  // Scenario 3: Rohan Verma — Network Failure & Reconnection Queue
  console.log('\n--- Scenario 3: Network Interruption & Queue Replay (Rohan Verma, WS-03) ---');
  {
    const s = students[2];
    const ws = workstations[2];
    const attempt = await startOrResumeAttempt(published.id, institutionId, s.id, ws.ipAddress || undefined);

    // Initial answers (Q1 to Q4 online)
    for (let i = 0; i < 4; i++) {
      const q = questionsList[i];
      const correctOpt = q.options.find((o) => o.isCorrect)!;
      await saveStudentAnswer(attempt.id, institutionId, s.id, {
        questionId: q.id,
        selectedOptionId: correctOpt.id,
      });
    }
    console.log('   [Rohan] Answered Q1–Q4 online.');

    // Simulated network interruption: local client queues answers Q5–Q8 offline
    console.log('   [Rohan] ⚡ Network disconnected! Workstation loses connection.');
    const offlineQueue = [];
    for (let i = 4; i < 8; i++) {
      const q = questionsList[i];
      const correctOpt = q.options.find((o) => o.isCorrect)!;
      offlineQueue.push({ questionId: q.id, selectedOptionId: correctOpt.id });
    }
    console.log(`   [Rohan] Client buffered ${offlineQueue.length} answers in local storage.`);

    // Network restored: flush queued answers
    console.log('   [Rohan] 🌐 Network reconnected! Flushing offline queue to server...');
    for (const item of offlineQueue) {
      await saveStudentAnswer(attempt.id, institutionId, s.id, {
        questionId: item.questionId,
        selectedOptionId: item.selectedOptionId,
      });
    }
    console.log('   [Rohan] Offline queue successfully synced to server.');

    // Answers Q9 (correct) and Q10 (incorrect)
    const q9 = questionsList[8];
    await saveStudentAnswer(attempt.id, institutionId, s.id, {
      questionId: q9.id,
      selectedOptionId: q9.options.find((o) => o.isCorrect)!.id,
    });
    const q10 = questionsList[9];
    await saveStudentAnswer(attempt.id, institutionId, s.id, {
      questionId: q10.id,
      selectedOptionId: q10.options.find((o) => !o.isCorrect)!.id,
    });

    const result = await submitExamAttempt(attempt.id, institutionId, s.id);
    if (result.score === null || result.totalMarks === null) throw new Error('Expected a fixed-exam result.');
    console.log(`   [Rohan] Submitted. Score: ${result.score}/50 (${result.percentage}%) - PASS`);
    candidateResults.push({
      name: s.name,
      email: s.email,
      workstation: ws.stationCode,
      scenario: 'Network Interruption & Queue Replay (Recovered without data loss)',
      score: result.score,
      totalMarks: result.totalMarks,
      passed: result.score >= 20,
      integrityScore: 100,
    });
  }

  // Scenario 4: Ananya Iyer — Incomplete Exam with Timer Expiry
  console.log('\n--- Scenario 4: Timer Expiration Auto-Submit (Ananya Iyer, WS-04) ---');
  {
    const s = students[3];
    const ws = workstations[3];
    const attempt = await startOrResumeAttempt(published.id, institutionId, s.id, ws.ipAddress || undefined);

    // Answers first 3 questions only (15 marks)
    for (let i = 0; i < 3; i++) {
      const q = questionsList[i];
      const correctOpt = q.options.find((o) => o.isCorrect)!;
      await saveStudentAnswer(attempt.id, institutionId, s.id, {
        questionId: q.id,
        selectedOptionId: correctOpt.id,
      });
    }
    console.log('   [Ananya] Answered Q1–Q3. Candidate leaves seat.');

    // Simulate timer expiring
    console.log('   [Ananya] ⏰ Timer runs out. Server triggers authoritative auto-submission.');
    await pool.query(
      `UPDATE exam_attempts SET expires_at = NOW() - INTERVAL '5 seconds' WHERE id = $1`,
      [attempt.id]
    );

    // Server-side auto-submit
    const result = await submitExamAttempt(attempt.id, institutionId);
    if (result.score === null || result.totalMarks === null) throw new Error('Expected a fixed-exam result.');
    console.log(`   [Ananya] Auto-submitted. Score: ${result.score}/50 (${result.percentage}%) - FAIL (< 40%)`);
    candidateResults.push({
      name: s.name,
      email: s.email,
      workstation: ws.stationCode,
      scenario: 'Timer Expiry Auto-Submit (Partial attempt evaluated accurately)',
      score: result.score,
      totalMarks: result.totalMarks,
      passed: result.score >= 20,
      integrityScore: 100,
    });
  }

  // Scenario 5: Vikram Singh — Security Warning & Invigilator Interventions
  console.log('\n--- Scenario 5: Invigilator Interventions (Vikram Singh, WS-05) ---');
  {
    const s = students[4];
    const ws = workstations[4];
    const attempt = await startOrResumeAttempt(published.id, institutionId, s.id, ws.ipAddress || undefined);

    // 1. Candidate switches window (TAB_BLUR incident)
    console.log('   [Vikram] Candidate switches browser tab.');
    const event = await recordSecurityEvent(
      attempt.id,
      institutionId,
      s.id,
      'TAB_BLUR',
      'WARNING',
      { reason: 'candidate_alt_tabbed' },
      ws.ipAddress,
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64)'
    );
    incidentsLogged++;
    console.log(`   [Vikram] Incident logged: TAB_BLUR. Integrity Score reduced to ${event.integrityScore}%`);

    // 2. Invigilator checks candidate via biometric snapshot
    const snap = biometricTestFaces.candidateAMatchSnapshot;
    const faceCheck = await verifyAttemptFace(attempt.id, institutionId, s.id, snap, 'PERIODIC');
    console.log(`   [Vikram] Proctor periodic biometric verification: ${faceCheck.status} (${faceCheck.confidenceScore}%)`);

    // 3. Invigilator grants +10 minutes time extension
    const ext = await grantTimeExtension(attempt.id, institutionId, 10);
    console.log(`   [Vikram] Invigilator granted +10 min time extension. New expiry: ${ext.newExpiresAt}`);

    // Candidate answers 7 correct, 3 incorrect
    for (let i = 0; i < questionsList.length; i++) {
      const q = questionsList[i];
      const optToSelect = i < 7 ? q.options.find((o) => o.isCorrect)! : q.options.find((o) => !o.isCorrect)!;
      await saveStudentAnswer(attempt.id, institutionId, s.id, {
        questionId: q.id,
        selectedOptionId: optToSelect.id,
      });
    }

    const result = await submitExamAttempt(attempt.id, institutionId, s.id);
    if (result.score === null || result.totalMarks === null) throw new Error('Expected a fixed-exam result.');
    console.log(`   [Vikram] Submitted. Score: ${result.score}/50 (${result.percentage}%) - PASS`);
    candidateResults.push({
      name: s.name,
      email: s.email,
      workstation: ws.stationCode,
      scenario: 'Invigilator Controls (Security incident, biometric check, +10m time extension)',
      score: result.score,
      totalMarks: result.totalMarks,
      passed: result.score >= 20,
      integrityScore: event.integrityScore,
    });
  }

  // 8. Analyze Overall Pilot Metrics
  console.log('\n8. Computing Examination Psychometrics & Analytics...');
  const analytics = await getExamAnalytics(published.id, institutionId);

  const passedCount = candidateResults.filter((c) => c.passed).length;
  const passRate = (passedCount / candidateResults.length) * 100;
  const averageScore = Number(analytics.averageScore);

  console.log('\n===============================================================');
  console.log('📊 CONTROLLED PILOT RESULTS & PSYCHOMETRICS');
  console.log('===============================================================');
  console.log(`Total Candidates Enrolled:     ${candidateResults.length}`);
  console.log(`Submissions Received:          ${analytics.submittedAttempts} / ${analytics.totalAttempts} (100%)`);
  console.log(`Pass Rate:                     ${passRate.toFixed(1)}% (${passedCount}/5 passed)`);
  console.log(`Average Score:                 ${averageScore.toFixed(1)} / 50`);
  console.log(`Median Score:                  ${analytics.medianScore} / 50`);
  console.log(`Standard Deviation:            ${analytics.standardDeviation}`);
  console.log(`Highest Score:                 ${analytics.highestScore} / 50`);
  console.log(`Lowest Score:                  ${analytics.lowestScore} / 50`);
  console.log(`Security Incidents Recorded:   ${incidentsLogged}`);
  console.log('---------------------------------------------------------------');
  console.log('Candidate Breakdown:');
  for (const c of candidateResults) {
    console.log(
      ` • ${c.workstation.padEnd(6)} | ${c.name.padEnd(14)} | ${c.scenario.padEnd(45)} | Score: ${String(c.score).padStart(2)}/50 | ${c.passed ? 'PASS' : 'FAIL'} | Integrity: ${c.integrityScore}%`
    );
  }
  console.log('===============================================================\n');

  return {
    institutionId,
    institutionName: institution.name,
    examId: published.id,
    totalCandidates: candidateResults.length,
    completedAttempts: analytics.submittedAttempts,
    passRate,
    averageScore,
    candidateResults,
    incidentsLogged,
  };
}

// Allow CLI execution via `node --env-file=.env node_modules/.bin/tsx src/scripts/run-pilot-simulation.ts`
if (require.main === module) {
  runPilotSimulation()
    .then(() => {
      console.log('✅ Controlled Pilot simulation finished successfully.');
      return closeDatabasePool();
    })
    .catch((err) => {
      console.error('❌ Pilot simulation failed:', err);
      closeDatabasePool().finally(() => process.exit(1));
    });
}
