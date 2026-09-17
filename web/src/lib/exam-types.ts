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
  questions: QuestionDetail[];
}

// Phase 04: CBT Types
export interface StudentExamSummary {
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
  score: number;
  totalMarks: number;
  percentage: number;
  correctCount: number;
  incorrectCount: number;
  unansweredCount: number;
  submittedAt: string;
}

export interface TeacherSubmissionSummary {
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
}
