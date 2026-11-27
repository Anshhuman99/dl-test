import type { AdaptiveSettings } from './adaptive-engine';
import type { AdaptiveResult } from './adaptive-service';

export type ExamStatus = 'DRAFT' | 'PUBLISHED';
export type AttemptStatus = 'IN_PROGRESS' | 'SUBMITTED' | 'EXPIRED';
export type Difficulty = 'EASY' | 'MEDIUM' | 'HARD';
export type OptionLabel = 'A' | 'B' | 'C' | 'D';

export interface OptionInput {
  label: OptionLabel;
  text: string;
  isCorrect: boolean;
}

export interface OptionDetail {
  id: string;
  label: OptionLabel;
  text: string;
  isCorrect?: boolean; // Only present in teacher authoring contexts!
}

export interface QuestionInput {
  text: string;
  marks: number;
  subject?: string;
  topic?: string;
  difficulty?: Difficulty;
  options: OptionInput[];
}

export interface QuestionDetail {
  id: string;
  position: number;
  text: string;
  marks: number;
  subject: string | null;
  topic: string | null;
  difficulty: Difficulty | null;
  options: OptionDetail[];
}

export interface ExamInput {
  title: string;
  instructions: string;
  durationMinutes: number;
  totalMarks: number;
  negativeMarking: number;
  startsAt: string | null;
  endsAt: string | null;
}

export interface ExamSummary {
  adaptive?: boolean;
  id: string;
  institutionId: string;
  createdBy: string;
  title: string;
  instructions: string;
  durationMinutes: number;
  totalMarks: number;
  negativeMarking: number;
  startsAt: string | null;
  endsAt: string | null;
  status: ExamStatus;
  questionCount: number;
  createdAt: string;
  updatedAt: string;
  publishedAt: string | null;
}

export interface ExamDetail extends ExamSummary {
  adaptiveSettings?: AdaptiveSettings | null;
  questions: QuestionDetail[];
}

// Phase 04: CBT Types
export interface StudentExamSummary {
  adaptive?: boolean;
  id: string;
  title: string;
  instructions: string;
  durationMinutes: number;
  totalMarks: number;
  negativeMarking: number;
  startsAt: string;
  endsAt: string;
  status: 'UPCOMING' | 'ACTIVE' | 'ENDED';
  attemptStatus: AttemptStatus | null;
  attemptId: string | null;
  score: number | null;
}

export interface StudentCbtOption {
  id: string;
  label: OptionLabel;
  text: string;
  // NOTE: isCorrect is NEVER included here!
}

export interface StudentCbtQuestion {
  id: string;
  position: number;
  text: string;
  marks: number;
  subject: string | null;
  topic: string | null;
  options: StudentCbtOption[];
}

export interface StudentSavedAnswer {
  questionId: string;
  selectedOptionId: string | null;
  selectedLabel: OptionLabel | null;
  isFlagged: boolean;
}

export interface AttemptDetail {
  adaptive?: { answered: number; maxItems: number };
  id: string;
  examId: string;
  examTitle: string;
  instructions: string;
  durationMinutes: number;
  totalMarks: number;
  negativeMarking: number;
  status: AttemptStatus;
  startedAt: string;
  expiresAt: string;
  isDisqualified: boolean;
  submittedAt: string | null;
  remainingSeconds: number;
  questions: StudentCbtQuestion[];
  answers: Record<string, StudentSavedAnswer>;
  score?: number | null;
}

export interface SaveAnswerInput {
  questionId: string;
  selectedOptionId: string | null;
  selectedLabel?: OptionLabel | null;
  isFlagged?: boolean;
}

// Phase 05: Evaluation Types
export interface EvaluationResult {
  attemptId: string;
  examId: string;
  examTitle: string;
  status: AttemptStatus;
  score: number | null;
  totalMarks: number | null;
  percentage: number | null;
  adaptive?: AdaptiveResult;
  correctCount: number;
  incorrectCount: number;
  unansweredCount: number;
  submittedAt: string;
}

export interface TeacherSubmissionSummary {
  adaptive?: AdaptiveResult;
  attemptId: string;
  studentId: string;
  studentName: string;
  studentEmail: string;
  status: AttemptStatus;
  startedAt: string;
  submittedAt: string | null;
  score: number | null;
  totalMarks: number;
  correctCount: number;
  incorrectCount: number;
  unansweredCount: number;
  integrityScore?: number;
  isDisqualified?: boolean;
}

// -----------------------------------------------------------------------------
// Phase 06: Results and Analytics Types
// -----------------------------------------------------------------------------
export interface ScoreDistributionBin {
  range: string;
  min: number;
  max: number;
  count: number;
  percentage: number;
}

export interface QuestionItemAnalysis {
  questionId: string;
  position: number;
  text: string;
  marks: number;
  subject: string | null;
  topic: string | null;
  difficulty: string | null;
  correctOptionLabel: OptionLabel;
  totalAttempts: number;
  correctCount: number;
  incorrectCount: number;
  unansweredCount: number;
  difficultyIndex: number; // 0.0 to 1.0 (facility value)
  discriminationIndex: number; // -1.0 to 1.0 (upper 27% vs lower 27%)
  optionDistribution: {
    A: number;
    B: number;
    C: number;
    D: number;
    unselected: number;
  };
}

export interface SubjectPerformance {
  subject: string;
  questionCount: number;
  totalMarks: number;
  averageAccuracy: number;
}

export interface ExamAnalyticsSummary {
  reliability?: { method: 'KR-20'; sampleSize: number; value: number | null };
  examId: string;
  examTitle: string;
  totalMarks: number;
  passPercentage: number;
  totalAttempts: number;
  submittedAttempts: number;
  inProgressAttempts: number;
  completionRate: number;
  averageScore: number;
  medianScore: number;
  highestScore: number;
  lowestScore: number;
  standardDeviation: number;
  passCount: number;
  failCount: number;
  passRate: number;
  scoreDistribution: ScoreDistributionBin[];
  questionItemAnalysis: QuestionItemAnalysis[];
  subjectPerformance: SubjectPerformance[];
}

export interface StudentExamHistoryItem {
  adaptive?: AdaptiveResult;
  attemptId: string;
  examId: string;
  examTitle: string;
  status: AttemptStatus;
  startedAt: string;
  submittedAt: string | null;
  score: number | null;
  totalMarks: number;
  percentage: number | null;
  rank: number | null;
  totalCandidates: number;
  passed: boolean | null;
}

export interface StudentReviewQuestion {
  questionId: string;
  position: number;
  text: string;
  marks: number;
  subject: string | null;
  topic: string | null;
  options: {
    id: string;
    label: OptionLabel;
    text: string;
    isCorrect: boolean;
  }[];
  selectedOptionId: string | null;
  selectedLabel: OptionLabel | null;
  isCorrect: boolean;
  marksAwarded: number;
}

export interface StudentAttemptReview {
  attemptId: string;
  examId: string;
  examTitle: string;
  status: AttemptStatus;
  submittedAt: string;
  score: number;
  totalMarks: number;
  percentage: number;
  rank: number;
  totalCandidates: number;
  questions: StudentReviewQuestion[];
}

// -----------------------------------------------------------------------------
// Phase 07: Face Verification Types
// -----------------------------------------------------------------------------
export type FaceVerificationStatus = 'VERIFIED' | 'MATCH' | 'MISMATCH' | 'UNCERTAIN' | 'NO_FACE' | 'MULTIPLE_FACES' | 'FAILED';
export type ReverificationPrompt = 'PERIODIC' | 'INVIGILATOR' | null;

export interface StudentFaceProfile {
  id: string;
  userId: string;
  status: 'ACTIVE' | 'PENDING' | 'SUSPENDED';
  photoData?: string;
  enrolledAt: string;
  updatedAt: string;
}

export interface FaceVerificationRecord {
  id: string;
  attemptId: string;
  userId: string;
  verificationType: 'PRE_EXAM' | 'PERIODIC' | 'POST_EXAM';
  snapshotData?: string | null;
  confidenceScore: number;
  isVerified: boolean;
  status: FaceVerificationStatus;
  verifiedAt: string;
  metadata?: Record<string, unknown>;
}

// -----------------------------------------------------------------------------
// Phase 08: Security & Anti-Cheat Events Types
// -----------------------------------------------------------------------------
export type SecurityEventType =
  | 'TAB_BLUR'
  | 'FULLSCREEN_EXIT'
  | 'CLIPBOARD_COPY'
  | 'CLIPBOARD_PASTE'
  | 'CONTEXT_MENU'
  | 'RESTRICTED_KEY'
  | 'NETWORK_DISCONNECT'
  | 'NETWORK_RECONNECT'
  | 'SUSPICIOUS_NAVIGATION'
  | 'PROCTOR_FLAG'
  | 'HEARTBEAT';

export type SecuritySeverity = 'INFO' | 'WARNING' | 'CRITICAL';

export interface ExamAuditEvent {
  id: string;
  institutionId: string;
  examId: string;
  attemptId: string;
  userId: string;
  eventType: SecurityEventType;
  severity: SecuritySeverity;
  details: Record<string, unknown>;
  ipAddress: string | null;
  userAgent: string | null;
  createdAt: string;
}

export interface AttemptSecuritySummary {
  attemptId: string;
  studentId: string;
  studentName?: string;
  integrityScore: number;
  isDisqualified: boolean;
  disqualificationReason: string | null;
  totalEvents: number;
  warningCount: number;
  criticalCount: number;
  events: ExamAuditEvent[];
}

// -----------------------------------------------------------------------------
// Phase 09: Lab Pilot & Workstations Types
// -----------------------------------------------------------------------------
export interface LabWorkstation {
  id: string;
  institutionId: string;
  labName: string;
  stationCode: string;
  ipAddress: string | null;
  status: 'ACTIVE' | 'MAINTENANCE' | 'OFFLINE';
  createdAt: string;
}

export interface ExamAllocationItem {
  id: string;
  institutionId: string;
  examId: string;
  studentId: string;
  studentName: string;
  studentEmail: string;
  workstationId: string | null;
  stationCode: string | null;
  labName: string | null;
  status: 'ALLOCATED' | 'PRESENT' | 'ABSENT' | 'DISQUALIFIED';
  createdAt: string;
}

export interface LiveProctorCandidate {
  adaptive?: boolean;
  attemptId: string | null;
  studentId: string;
  studentName: string;
  studentEmail: string;
  workstationCode: string | null;
  clientIp: string | null;
  status: 'NOT_STARTED' | 'IN_PROGRESS' | 'SUBMITTED' | 'EXPIRED' | 'DISQUALIFIED';
  answeredCount: number;
  totalQuestions: number;
  remainingSeconds: number;
  integrityScore: number;
  violationCount: number;
  faceVerified: boolean;
  faceStatus: FaceVerificationStatus | 'UNVERIFIED';
  startedAt: string | null;
  submittedAt: string | null;
}

export interface PilotReadinessReport {
  status: 'READY_FOR_PILOT' | 'DEGRADED' | 'NOT_READY';
  timestamp: string;
  database: {
    healthy: boolean;
    latencyMs: number;
    activeConnections: number;
  };
  features: {
    foundation: boolean;
    authAndTenancy: boolean;
    examAuthoring: boolean;
    cbtEngine: boolean;
    evaluationScoring: boolean;
    analyticsAndResults: boolean;
    faceVerification: boolean;
    securityEvents: boolean;
    labPilot: boolean;
  };
  diagnostics: string[];
}

// -----------------------------------------------------------------------------
// v0.5.1: Proctoring Foundation Types
// -----------------------------------------------------------------------------
export * from './proctoring-types';

